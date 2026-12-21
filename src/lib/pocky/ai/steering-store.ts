/**
 * Narrow data access for pocky_steering (migration 083).
 *
 * The generated Database type does not know the table yet, so every access goes
 * through a local cast - exactly like pocky_turn_state, pocky_turn_log and
 * pocky_model_limits in orchestrate.ts. Every query carries the user_id filter,
 * so RLS and the explicit scope agree.
 *
 * No "use server": this is a plain server lib shared by the streaming
 * orchestrator (read + claim between rounds) and the steering actions
 * (insert / update / delete).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { parseSteeringRow, type PockySteeringRow } from "./steering";

type PockySupabase = SupabaseClient<Database>;

interface SteeringReadQuery {
  eq: (column: string, value: string) => SteeringReadQuery;
  is: (column: string, value: null) => SteeringReadQuery;
  gt: (column: string, value: string) => SteeringReadQuery;
  order: (column: string, options: { ascending: boolean }) => SteeringReadQuery;
  limit: (count: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>;
}

interface SteeringUpdateQuery {
  eq: (column: string, value: string) => SteeringUpdateQuery;
  is: (column: string, value: null) => SteeringUpdateQuery;
  select: (columns: string) => PromiseLike<{ data: unknown[] | null; error: unknown }>;
}

interface SteeringDeleteQuery {
  eq: (column: string, value: string) => SteeringDeleteQuery;
  is: (column: string, value: null) => SteeringDeleteQuery;
  select: (columns: string) => PromiseLike<{ data: unknown[] | null; error: unknown }>;
}

interface SteeringInsertQuery {
  select: (columns: string) => {
    single: () => PromiseLike<{ data: Record<string, unknown> | null; error: unknown }>;
  };
}

interface SteeringTable {
  select: (columns: string) => SteeringReadQuery;
  update: (value: Record<string, unknown>) => SteeringUpdateQuery;
  delete: () => SteeringDeleteQuery;
  insert: (value: Record<string, unknown>) => SteeringInsertQuery;
}

function steeringTable(supabase: PockySupabase): SteeringTable {
  return (supabase as unknown as { from: (table: string) => SteeringTable }).from(
    "pocky_steering",
  );
}

/**
 * Unconsumed steering rows of one conversation, oldest first, bounded. A read
 * failure logs and reads as "no steering": the running turn must never fail
 * because the queue could not be read.
 */
export async function listUnconsumedSteering(
  supabase: PockySupabase,
  userId: string,
  conversationId: string,
  options: { limit: number; since?: string | null },
): Promise<PockySteeringRow[]> {
  try {
    let query = steeringTable(supabase)
      .select("id, message_id, content, created_at, consumed_at")
      .eq("user_id", userId)
      .eq("conversation_id", conversationId)
      .is("consumed_at", null);
    if (options.since) query = query.gt("created_at", options.since);
    const { data, error } = await query
      .order("created_at", { ascending: true })
      .limit(Math.max(1, options.limit));
    if (error) {
      console.warn("[pocky-chat] failed to read the steering queue", error);
      return [];
    }
    return (data ?? [])
      .map(parseSteeringRow)
      .filter((row): row is PockySteeringRow => row !== null);
  } catch (error) {
    console.warn("[pocky-chat] failed to read the steering queue", error);
    return [];
  }
}

/**
 * Compare-and-set consumption: only the caller that flips consumed_at from
 * NULL wins, so a row can never be injected into two rounds. Returns whether
 * this call consumed it.
 */
export async function claimSteeringRow(
  supabase: PockySupabase,
  userId: string,
  steeringId: string,
): Promise<boolean> {
  try {
    const { data, error } = await steeringTable(supabase)
      .update({ consumed_at: new Date().toISOString() })
      .eq("id", steeringId)
      .eq("user_id", userId)
      .is("consumed_at", null)
      .select("id");
    if (error) {
      console.warn("[pocky-chat] failed to consume a steering row", error);
      return false;
    }
    return Array.isArray(data) && data.length > 0;
  } catch (error) {
    console.warn("[pocky-chat] failed to consume a steering row", error);
    return false;
  }
}

/**
 * Link the user message a round just stored for a claimed steering row. Only
 * the claim winner calls this, so a simple user-scoped update is enough.
 */
export async function setSteeringMessageId(
  supabase: PockySupabase,
  userId: string,
  steeringId: string,
  messageId: string,
): Promise<boolean> {
  try {
    const { data, error } = await steeringTable(supabase)
      .update({ message_id: messageId })
      .eq("id", steeringId)
      .eq("user_id", userId)
      .select("id");
    if (error) {
      console.warn("[pocky-chat] failed to link a steering message", error);
      return false;
    }
    return Array.isArray(data) && data.length > 0;
  } catch (error) {
    console.warn("[pocky-chat] failed to link a steering message", error);
    return false;
  }
}

/** Insert one steering row; returns its id or null (caller reports the error). */
export async function insertSteeringRow(
  supabase: PockySupabase,
  args: {
    userId: string;
    conversationId: string;
    content: string;
    /** Set only when the text already has a stored user message. */
    messageId?: string | null;
  },
): Promise<{ id: string } | null> {
  const { data, error } = await steeringTable(supabase)
    .insert({
      user_id: args.userId,
      conversation_id: args.conversationId,
      message_id: args.messageId ?? null,
      content: args.content,
    })
    .select("id")
    .single();
  if (error || !data || typeof data.id !== "string") {
    console.error("[pocky-chat] failed to store a steering row", error);
    return null;
  }
  return { id: data.id };
}

/** What a user-scoped mutation found: the row, nothing (consumed), or a failure. */
export type SteeringMutationOutcome = "done" | "missing" | "error";

/**
 * Edit the text of an unconsumed steering row. The consumed_at filter is what
 * makes this safe: a row a round already injected can never be rewritten.
 */
export async function updateSteeringContent(
  supabase: PockySupabase,
  userId: string,
  steeringId: string,
  content: string,
): Promise<SteeringMutationOutcome> {
  try {
    const { data, error } = await steeringTable(supabase)
      .update({ content })
      .eq("id", steeringId)
      .eq("user_id", userId)
      .is("consumed_at", null)
      .select("id");
    if (error) {
      console.warn("[pocky-chat] failed to update a steering row", error);
      return "error";
    }
    return Array.isArray(data) && data.length > 0 ? "done" : "missing";
  } catch (error) {
    console.warn("[pocky-chat] failed to update a steering row", error);
    return "error";
  }
}

/**
 * Delete an unconsumed steering row (tray delete / send now). Same
 * consumed_at filter: a delivered row is history, not a queued item.
 */
export async function deleteSteeringRow(
  supabase: PockySupabase,
  userId: string,
  steeringId: string,
): Promise<SteeringMutationOutcome> {
  try {
    const { data, error } = await steeringTable(supabase)
      .delete()
      .eq("id", steeringId)
      .eq("user_id", userId)
      .is("consumed_at", null)
      .select("id");
    if (error) {
      console.warn("[pocky-chat] failed to delete a steering row", error);
      return "error";
    }
    return Array.isArray(data) && data.length > 0 ? "done" : "missing";
  } catch (error) {
    console.warn("[pocky-chat] failed to delete a steering row", error);
    return "error";
  }
}
