/**
 * Long-term Pocky memories (migration 066): short, user-editable facts such as
 * "prefers Indonesian date format". Every read/write is scoped to the owner.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PockyMemoryItem } from "@/lib/pocky/ai/types";
import { codePointLength, sliceCodePoints } from "./text.ts";
import type { Database } from "@/types/database";

type PockySupabase = SupabaseClient<Database>;

/** Keep the injected memory block small: at most 20 facts. */
const MAX_MEMORIES = 20;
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
