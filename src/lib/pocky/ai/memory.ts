/**
 * Long-term Pocky memories (migration 066): short, user-editable facts such as
 * "prefers Indonesian date format". Every read/write is scoped to the owner.
 *
 * Also the automatic extraction (migration 081): after a turn, at most once
 * per few messages and 10 minutes, one Lite call extracts 0-3 durable facts and
 * stores them with source 'auto' - no review step, no UI. It reuses the same
 * table, so the prompt and the memory panel see them like any other memory.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PockyMemoryItem } from "@/lib/pocky/ai/types";
import { codePointLength, sliceCodePoints } from "./text.ts";
import {
  MEMORY_EXTRACT_MESSAGES,
  MEMORY_EXTRACT_SOURCE,
  buildMemoryExtractionPrompt,
  parseMemoryExtraction,
  selectAutoMemoryPruneIds,
  shouldExtractMemories,
} from "./memory-extract.ts";
import type { Database } from "@/types/database";

type PockySupabase = SupabaseClient<Database>;

/** Keep the injected memory block small and high-signal: at most 12 facts. */
const MAX_MEMORIES = 12;
export const MAX_MEMORY_KEY_LENGTH = 40;
export const MAX_MEMORY_VALUE_LENGTH = 200;

/** Minimal row shape the pruning selection needs (id + recency). */
export interface PockyMemorySortRow {
  id: string;
  updatedAt: string;
}

/**
 * Stable, short key for a chat-saved memory: `memo-` + 8 hex chars of an
 * FNV-1a hash of the normalized value. The same fact saved twice overwrites
 * itself through the (user_id, key) unique constraint instead of piling up.
 */
export function pockyMemoryKey(value: string): string {
  const text = value.trim().toLowerCase();
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `memo-${hash.toString(16).padStart(8, "0")}`;
}

/**
 * Ids of the oldest rows beyond `max`, newest kept. Pure so the cap is
 * unit-testable: invalid timestamps sort as oldest, ties break on id so the
 * result is deterministic.
 */
export function selectMemoriesToPrune(
  rows: readonly PockyMemorySortRow[],
  max: number,
): string[] {
  if (!Number.isFinite(max) || max < 0) return [];
  const limit = Math.floor(max);
  const ordered = [...rows].sort((a, b) => {
    const ta = Date.parse(a.updatedAt);
    const tb = Date.parse(b.updatedAt);
    const na = Number.isFinite(ta) ? ta : 0;
    const nb = Number.isFinite(tb) ? tb : 0;
    if (nb !== na) return nb - na;
    return a.id.localeCompare(b.id);
  });
  return ordered.slice(limit).map((row) => row.id);
}

export interface PockyMemoryMutationResult {
  success?: boolean;
  error?: string;
}

function cleanText(value: unknown): string {
  return String(value ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .trim();
}

/**
 * Latest memories first, capped so the prompt stays bounded.
 *
 * THROWS on a database error instead of returning []: the memory panel needs
 * to tell "no memories" apart from "could not load" to show its retry state.
 * The chat prompt path catches the error and degrades to no memories.
 */
export async function getPockyMemories(
  supabase: PockySupabase,
  userId: string,
  limit: number = MAX_MEMORIES,
): Promise<PockyMemoryItem[]> {
  const cap = Number.isFinite(limit)
    ? Math.min(Math.max(Math.floor(limit), 1), 200)
    : MAX_MEMORIES;
  const { data, error } = await supabase
    .from("pocky_memories")
    .select("id, key, value, updated_at")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(cap);
  if (error) {
    console.error("[pocky-memory] list failed:", error.message);
    throw new Error("Could not load memories right now.");
  }
  return (data ?? []).map((row) => ({
    id: row.id,
    key: row.key,
    value: row.value,
    updatedAt: row.updated_at,
  }));
}

/** Insert or replace one fact (unique per user + key). */
export async function upsertPockyMemory(
  supabase: PockySupabase,
  userId: string,
  key: string,
  value: string,
  source = "chat",
): Promise<PockyMemoryMutationResult> {
  const cleanKey = cleanText(key);
  const cleanValue = cleanText(value);
  // Code points everywhere (here, the chat command and the prompt): an emoji
  // counts once, so a value accepted here is never cut differently later.
  if (!cleanKey || codePointLength(cleanKey) > MAX_MEMORY_KEY_LENGTH) {
    return { error: `Memory key must be 1-${MAX_MEMORY_KEY_LENGTH} characters.` };
  }
  if (!cleanValue || codePointLength(cleanValue) > MAX_MEMORY_VALUE_LENGTH) {
    return { error: `Memory value must be 1-${MAX_MEMORY_VALUE_LENGTH} characters.` };
  }

  const { error } = await supabase.from("pocky_memories").upsert(
    {
      user_id: userId,
      key: cleanKey,
      value: cleanValue,
      source: sliceCodePoints(cleanText(source), 40) || "chat",
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,key" },
  );
  if (error) {
    console.error("[pocky-memory] upsert failed:", error.message);
    return { error: "Could not save that memory right now." };
  }
  return { success: true };
}

/**
 * Cap the table at `max` rows per user: newest kept, oldest deleted.
 * Returns how many rows were removed (0 on any failure - pruning is
 * best-effort and must never fail the chat turn).
 */
export async function prunePockyMemories(
  supabase: PockySupabase,
  userId: string,
  max: number = MAX_MEMORIES,
): Promise<number> {
  if (!Number.isFinite(max) || max < 0) return 0;
  const { data, error } = await supabase
    .from("pocky_memories")
    .select("id, updated_at")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false });
  if (error) {
    console.error("[pocky-memory] prune read failed:", error.message);
    return 0;
  }
  const staleIds = selectMemoriesToPrune(
    (data ?? []).map((row) => ({ id: row.id, updatedAt: row.updated_at })),
    max,
  );
  // Batched so a long-id list never overflows the PostgREST URL.
  let removed = 0;
  for (let i = 0; i < staleIds.length; i += 100) {
    const batch = staleIds.slice(i, i + 100);
    const { error: deleteError } = await supabase
      .from("pocky_memories")
      .delete()
      .eq("user_id", userId)
      .in("id", batch);
    if (deleteError) {
      console.error("[pocky-memory] prune delete failed:", deleteError.message);
      return removed;
    }
    removed += batch.length;
  }
  return removed;
}

export async function deletePockyMemory(
  supabase: PockySupabase,
  userId: string,
  id: string,
): Promise<PockyMemoryMutationResult> {
  const memoryId = cleanText(id);
  if (!memoryId) return { error: "Invalid memory id." };

  const { error } = await supabase
    .from("pocky_memories")
    .delete()
    .eq("id", memoryId)
    .eq("user_id", userId);
  if (error) {
    console.error("[pocky-memory] delete failed:", error.message);
    return { error: "Could not delete that memory right now." };
  }
  return { success: true };
}

// ---------------------------------------------------------------------------
// Automatic extraction (migration 081): no review step, no UI
// ---------------------------------------------------------------------------

/**
 * Narrow view of the pocky_conversations column migration 081 adds for the
 * extraction cadence (the generated Database type does not know it yet). Every
 * query carries the user_id filter, so RLS and the explicit scope agree.
 *
 * The cadence anchor is a per-conversation optimization only: it never gates
 * the chat reply, and a lost compare-and-set just means another turn already
 * extracted.
 */
interface ExtractionAnchorQuery {
  eq: (column: string, value: string) => ExtractionAnchorQuery;
  is: (column: string, value: null) => ExtractionAnchorQuery;
  select: (columns: string) => {
    maybeSingle: () => PromiseLike<{
      data: Record<string, unknown> | null;
      error: unknown;
    }>;
  };
}

interface ConversationExtractionTable {
  select: (columns: string) => {
    eq: (column: string, value: string) => {
      eq: (column: string, value: string) => {
        maybeSingle: () => PromiseLike<{
          data: Record<string, unknown> | null;
          error: unknown;
        }>;
      };
    };
  };
  update: (value: Record<string, unknown>) => ExtractionAnchorQuery;
}

/**
 * Rows newer than the extraction anchor, oldest/newest order preserved. The
 * anchor is exclusive; an unreadable timestamp stays included (it cannot be
 * proven older, and the cadence count uses the same rule). No anchor: every
 * row, since nothing was extracted yet.
 */
export function selectMessagesAfterAnchor<T extends { created_at: string }>(
  rows: readonly T[],
  anchorAt: number | null,
): T[] {
  if (anchorAt === null) return [...rows];
  return rows.filter((row) => {
    const at = Date.parse(row.created_at);
    return !Number.isFinite(at) || at > anchorAt;
  });
}

export interface AutoMemoryExtractionResult {
  /** A Lite call actually ran this time. */
  ran: boolean;
  /** Facts stored (0 when the model found nothing durable). */
  saved: number;
  model?: string | null;
  /** Why nothing ran, for logs only. */
  skipped?: "cadence" | "no_conversation" | "failed";
}

/**
 * Prunes pocky_memories to the 20-row cap, dropping the oldest `auto` entries
 * first so automatically extracted facts can never push out the user's own
 * memories while there is an auto one to drop. Best-effort: 0 on failure.
 */
async function prunePockyMemoriesPreferringAuto(
  supabase: PockySupabase,
  userId: string,
  max: number = MAX_MEMORIES,
): Promise<number> {
  const { data, error } = await supabase
    .from("pocky_memories")
    .select("id, source, updated_at")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(200);
  if (error) {
    console.error("[pocky-memory] auto prune read failed:", error.message);
    return 0;
  }
  const staleIds = selectAutoMemoryPruneIds(
    (data ?? []).map((row) => ({
      id: row.id,
      source: row.source,
      updatedAt: row.updated_at,
    })),
    max,
  );
  if (staleIds.length === 0) return 0;
  // Batched so a long id list never overflows the PostgREST URL.
  let removed = 0;
  for (let i = 0; i < staleIds.length; i += 100) {
    const batch = staleIds.slice(i, i + 100);
    const { error: deleteError } = await supabase
      .from("pocky_memories")
      .delete()
      .eq("user_id", userId)
      .in("id", batch);
    if (deleteError) {
      console.error("[pocky-memory] auto prune delete failed:", deleteError.message);
      return removed;
    }
    removed += batch.length;
  }
  return removed;
}

/**
 * Compare-and-set of the cadence anchor: the update only matches while the
 * stored value is still the one this turn read (NULL included), so two
 * overlapping turns can never both extract. "lost" means another turn already
 * moved it; "error" means the write could not be decided (no extraction).
 */
async function claimExtractionAnchor(
  table: ConversationExtractionTable,
  conversationId: string,
  userId: string,
  expected: string | null,
  value: string,
): Promise<"claimed" | "lost" | "error"> {
  try {
    const query = table
      .update({ memory_extraction_at: value })
      .eq("id", conversationId)
      .eq("user_id", userId);
    const { data, error } = await (expected === null
      ? query.is("memory_extraction_at", null)
      : query.eq("memory_extraction_at", expected)
    )
      .select("id")
      .maybeSingle();
    if (error) {
      console.warn("[pocky-memory] failed to claim the extraction anchor", error);
      return "error";
    }
    return data ? "claimed" : "lost";
  } catch (error) {
    console.warn("[pocky-memory] failed to claim the extraction anchor", error);
    return "error";
  }
}

/**
 * Puts the anchor back after a failed extraction (only if it is still the
 * value this turn claimed), so the next turn can retry instead of waiting out
 * the whole interval. Best-effort.
 */
async function releaseExtractionAnchor(
  table: ConversationExtractionTable,
  conversationId: string,
  userId: string,
  claimed: string,
  previous: string | null,
): Promise<void> {
  try {
    const query = table
      .update({ memory_extraction_at: previous })
      .eq("id", conversationId)
      .eq("user_id", userId)
      .eq("memory_extraction_at", claimed);
    const { error } = await query.select("id").maybeSingle();
    if (error) console.warn("[pocky-memory] failed to release the extraction anchor", error);
  } catch (error) {
    console.warn("[pocky-memory] failed to release the extraction anchor", error);
  }
}

/**
 * Best-effort automatic memory extraction after a completed turn.
 *
 * Runs at most once per MEMORY_EXTRACT_MIN_MESSAGES new user messages since the
 * last extraction AND at most once per MEMORY_EXTRACT_MIN_INTERVAL_MS, decided
 * from pocky_conversations.memory_extraction_at. The anchor is CLAIMED with a
 * compare-and-set before the model call, so two overlapping turns cannot both
 * extract; a failed extraction releases it again. Only the user messages newer
 * than the anchor feed the prompt. ONE Lite call extracts 0-3 durable
 * profile/preference facts (never amounts, balances, one-off events or
 * credentials); they are validated, upserted with source 'auto' (same key
 * overwrites itself) and pruned to the cap. The call is logged in
 * pocky_turn_log. A failure only logs: the chat reply is already delivered.
 */
export async function maybeExtractAutoMemories(args: {
  supabase: PockySupabase;
  userId: string;
  conversationId: string;
  /** The one Lite call (injected so this module stays testable). */
  callModel: (
    prompt: string,
  ) => Promise<{ data: Record<string, unknown>; model: string }>;
  now?: number;
}): Promise<AutoMemoryExtractionResult> {
  const now = args.now ?? Date.now();
  try {
    const conversations = (
      args.supabase as unknown as {
        from: (table: string) => ConversationExtractionTable;
      }
    ).from("pocky_conversations");
    const { data: conversation, error: conversationError } = await conversations
      .select("memory_extraction_at")
      .eq("id", args.conversationId)
      .eq("user_id", args.userId)
      .maybeSingle();
    if (conversationError || !conversation) {
      return { ran: false, saved: 0, skipped: "no_conversation" };
    }
    const storedAnchor =
      typeof conversation.memory_extraction_at === "string" &&
      conversation.memory_extraction_at.trim()
        ? conversation.memory_extraction_at
        : null;
    const lastAt = Date.parse(storedAnchor ?? "");
    const lastExtractionAt = Number.isFinite(lastAt) ? lastAt : null;

    // The last few user messages: enough to count the ones since the last
    // extraction for the cadence gate and to feed the prompt.
    const { data: recentUsers, error: messagesError } = await args.supabase
      .from("pocky_messages")
      .select("content, created_at")
      .eq("conversation_id", args.conversationId)
      .eq("user_id", args.userId)
      .eq("role", "user")
      .order("created_at", { ascending: false })
      .limit(MEMORY_EXTRACT_MESSAGES);
    if (messagesError || !recentUsers || recentUsers.length === 0) {
      return { ran: false, saved: 0, skipped: "cadence" };
    }
    // Only what the anchor does not cover yet: older messages were already
    // summarized by a previous extraction.
    const freshUsers = selectMessagesAfterAnchor(recentUsers, lastExtractionAt);
    if (
      !shouldExtractMemories({
        messagesSinceLastExtraction: freshUsers.length,
        lastExtractionAt,
        now,
      })
    ) {
      return { ran: false, saved: 0, skipped: "cadence" };
    }

    // Claim the cadence anchor BEFORE the call: the CAS makes overlapping
    // turns serialize, and the loser extracts nothing.
    const claimedAnchor = new Date(now).toISOString();
    const claim = await claimExtractionAnchor(
      conversations,
      args.conversationId,
      args.userId,
      storedAnchor,
      claimedAnchor,
    );
    if (claim !== "claimed") {
      return { ran: false, saved: 0, skipped: claim === "error" ? "failed" : "cadence" };
    }

    const startedAt = Date.now();
    // The claim is only released while nothing was extracted: once the facts
    // are stored (or the model call itself failed), the anchor stays.
    let anchorCommitted = false;
    try {
      const prompt = buildMemoryExtractionPrompt(
        freshUsers.map((row) => row.content).reverse(),
      );
      const response = await args.callModel(prompt);
      const memories = parseMemoryExtraction(response.data);

      let saved = 0;
      for (const memory of memories) {
        const result = await upsertPockyMemory(
          args.supabase,
          args.userId,
          memory.key,
          memory.value,
          MEMORY_EXTRACT_SOURCE,
        );
        if (result.success) saved += 1;
        else console.warn("[pocky-memory] auto memory upsert failed:", result.error);
      }
      // From here the facts are stored: the anchor must not be released even
      // if the best-effort pruning or logging below fails.
      anchorCommitted = true;
      await prunePockyMemoriesPreferringAuto(args.supabase, args.userId);

      // The anchor was already stored by the claim: even a call that found
      // nothing waits its turn again.

      // The background call counts in the turn log like any other model request.
      const log = args.supabase as unknown as {
        from: (table: string) => {
          insert: (row: Record<string, unknown>) => PromiseLike<{ error: unknown }>;
        };
      };
      try {
        const { error: logError } = await log.from("pocky_turn_log").insert({
          user_id: args.userId,
          message_id: null,
          models: [response.model],
          request_count: 1,
          tool_names: [],
          outcome: "memory",
          duration_ms: Date.now() - startedAt,
        });
        if (logError) console.warn("[pocky-memory] failed to log the extraction", logError);
      } catch (logError) {
        console.warn("[pocky-memory] failed to log the extraction", logError);
      }

      return { ran: true, saved, model: response.model };
    } catch (error) {
      // The extraction failed: give the anchor back so the next turn retries
      // instead of waiting out the whole interval. Never once facts are stored.
      if (!anchorCommitted) {
        await releaseExtractionAnchor(
          conversations,
          args.conversationId,
          args.userId,
          claimedAnchor,
          storedAnchor,
        );
      }
      throw error;
    }
  } catch (error) {
    console.warn("[pocky-memory] auto extraction failed", error);
    return { ran: false, saved: 0, skipped: "failed" };
  }
}
