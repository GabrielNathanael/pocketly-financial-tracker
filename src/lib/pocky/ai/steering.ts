/**
 * Pure planning and shaping for Pocky steering (migration 083).
 *
 * While a turn runs the user can keep typing. A steering message is stored as
 * an operational row (pocky_steering) and is only consumed BETWEEN agent
 * rounds - never during one and never when the turn has no round left. Only
 * when a round actually injects it does it become a normal user message in the
 * thread. It is user text, not untrusted tool data, but it still goes through
 * the normal 1.000-character message cap.
 *
 * This module has no IO, so the pickup rules and the client tray are unit
 * tested with `node --experimental-strip-types` (tests/pocky-steering.test.mjs).
 */
import { clampPockyMessage } from "./limits.ts";

/** Same bound as a normal chat message (pocky_messages content). */
export const POCKY_STEERING_TEXT_MAX = 1_000;

/** Rows injected into one round at most; the rest wait for the next round. */
export const POCKY_STEERING_PICKUP_MAX = 3;

/** One pocky_steering row as the planner reads it. */
export interface PockySteeringRow {
  id: string;
  /** pocky_messages row created when a round delivered the text. */
  messageId: string | null;
  content: string;
  /** ISO instant of the row's creation. */
  createdAt: string;
  /** ISO instant once a round injected it; null while queued. */
  consumedAt: string | null;
}

/**
 * Validate a steering text for storage: trimmed, non-empty and at most 1.000
 * code points. Returns null when it would violate the table's CHECK.
 */
export function normalizeSteeringContent(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  if (Array.from(text).length > POCKY_STEERING_TEXT_MAX) return null;
  return text;
}

/** Defensive shape gate for a row read through the narrow table cast. */
export function parseSteeringRow(value: unknown): PockySteeringRow | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== "string" || !record.id) return null;
  if (typeof record.content !== "string" || !record.content.trim()) return null;
  if (typeof record.created_at !== "string") return null;
  return {
    id: record.id,
    messageId: typeof record.message_id === "string" ? record.message_id : null,
    content: record.content,
    createdAt: record.created_at,
    consumedAt: typeof record.consumed_at === "string" ? record.consumed_at : null,
  };
}

/**
 * Which queued rows one round may inject: still unconsumed, belonging to the
 * running turn (`since`, the turn's user message instant), oldest first, at
 * most `cap`. An empty list when no model round remains - the caller must
 * leave the rows untouched then, never poll them into a finished turn.
 */
export function planSteeringPickup(args: {
  rows: readonly PockySteeringRow[];
  /** Model rounds still available at this point; 0 means "do not poll". */
  roundsRemaining: number;
  cap?: number;
  /** Only rows strictly newer than this ISO instant belong to the turn. */
  since?: string | null;
}): PockySteeringRow[] {
  if (!(args.roundsRemaining > 0)) return [];
  const cap = Math.max(1, Math.floor(args.cap ?? POCKY_STEERING_PICKUP_MAX));
  const since = args.since ? Date.parse(args.since) : Number.NaN;
  const hasSince = Number.isFinite(since);
  return [...args.rows]
    .filter((row) => row.consumedAt === null)
    .filter((row) => {
      if (!hasSince) return true;
      const created = Date.parse(row.createdAt);
      return Number.isFinite(created) && created > since;
    })
    .sort((a, b) => {
      const byTime = Date.parse(a.createdAt) - Date.parse(b.createdAt);
      return byTime !== 0 ? byTime : a.id.localeCompare(b.id);
    })
    .slice(0, cap);
}

/**
 * User content parts for the native loop: one text part per steering row, in
 * order, each clamped to the normal message cap. Empty texts are dropped.
 */
export function steeringUserParts(texts: readonly string[]): Array<{ text: string }> {
  const parts: Array<{ text: string }> = [];
  for (const text of texts) {
    const clamped = clampPockyMessage(typeof text === "string" ? text : "");
    if (clamped) parts.push({ text: clamped });
  }
  return parts;
}

/**
 * Legacy JSON protocol: the steering lines appended to the next prompt, in
 * order. Empty string when there is nothing to inject so callers can append
 * unconditionally.
 */
export function steeringPromptBlock(texts: readonly string[]): string {
  const lines: string[] = [];
  for (const text of texts) {
    const clamped = clampPockyMessage(typeof text === "string" ? text : "");
    if (clamped) lines.push(`User steering (sent while you were working): ${clamped}`);
  }
  return lines.length > 0 ? `\n\n${lines.join("\n")}` : "";
}

// ---------------------------------------------------------------------------
// Client tray (pending input above the composer)
// ---------------------------------------------------------------------------

/**
 * Where a tray item will go:
 * - "steer": injected into the RUNNING turn at its next safe boundary (after
 *   the in-flight tools) - never an interrupt;
 * - "queue": waits for the turn to end, then is sent as the next turn.
 */
export type PockyTrayMode = "steer" | "queue";

/**
 * pending - waiting (queue: for the turn to end; steer: for a round to pick it up)
 * sending - taken by the post-turn flush; never taken a second time
 * failed  - the flush could not deliver it; it stays until the user retries
 */
export type PockyTrayStatus = "pending" | "sending" | "failed";

/**
 * One pending composer message in the tray. It is NOT a chat bubble: the
 * bubble only appears once the text was actually delivered (a `steer` event or
 * a flush that started the next turn).
 */
export interface PockyTrayItem {
  localId: string;
  content: string;
  mode: PockyTrayMode;
  /** pocky_steering row once the steer action stored it. */
  steeringId: string | null;
  /** pocky_messages row once a round delivered it. */
  messageId: string | null;
  status: PockyTrayStatus;
}

/** Build one tray item with every optional field defaulted. */
export function trayItem(args: {
  localId: string;
  content: string;
  mode: PockyTrayMode;
  steeringId?: string | null;
  messageId?: string | null;
  status?: PockyTrayStatus;
}): PockyTrayItem {
  return {
    localId: args.localId,
    content: args.content,
    mode: args.mode,
    steeringId: args.steeringId ?? null,
    messageId: args.messageId ?? null,
    status: args.status ?? "pending",
  };
}

/** Append one item, keeping FIFO order. */
export function addTrayItem(
  tray: readonly PockyTrayItem[],
  item: PockyTrayItem,
): PockyTrayItem[] {
  return [...tray, item];
}

/**
 * Attach the server ids once the steer action resolves. If the `steer` event
 * for this row already arrived (it can beat the HTTP action response), the
 * item is gone from the tray by now and this is simply a no-op.
 */
export function attachTrayIds(
  tray: readonly PockyTrayItem[],
  localId: string,
  ids: { steeringId?: string | null; messageId?: string | null },
): PockyTrayItem[] {
  return tray.map((item) =>
    item.localId === localId
      ? {
          ...item,
          steeringId: ids.steeringId ?? item.steeringId,
          messageId: ids.messageId ?? item.messageId,
        }
      : item,
  );
}

/** Replace one item's text (after its row was updated, or for a local item). */
export function editTrayItem(
  tray: readonly PockyTrayItem[],
  localId: string,
  content: string,
): PockyTrayItem[] {
  return tray.map((item) =>
    item.localId === localId ? { ...item, content } : item,
  );
}

/** Drop one item (explicit delete, or delivered). */
export function removeTrayItem(
  tray: readonly PockyTrayItem[],
  localId: string,
): PockyTrayItem[] {
  return tray.filter((item) => item.localId !== localId);
}

/**
 * One `steer` SSE event: a round of the running turn delivered the text.
 * Removes the matching item - by steering id first, by message id as the
 * fallback while the action response is still in flight - and returns it as
 * `delivered` so the caller can render the user bubble exactly once.
 */
export function consumeTrayEvent(
  tray: readonly PockyTrayItem[],
  event: { id: string; messageId?: string },
): { tray: PockyTrayItem[]; delivered: PockyTrayItem | null } {
  const delivered =
    tray.find((item) => item.steeringId === event.id) ??
    (event.messageId !== undefined
      ? tray.find((item) => item.messageId === event.messageId)
      : undefined) ??
    null;
  if (!delivered) return { tray: [...tray], delivered: null };
  return {
    tray: tray.filter((item) => item.localId !== delivered.localId),
    delivered: event.messageId
      ? { ...delivered, messageId: event.messageId }
      : delivered,
  };
}

/**
 * Take the oldest item for the post-turn flush. Only the HEAD is eligible: a
 * "sending" head is already in flight and a "failed" head must be resolved by
 * the user first, so the FIFO order is never skipped. The returned item is
 * marked `sending` in the returned tray before the network call runs, so a
 * second flush (or a late steer event) can never take it twice.
 */
export function beginTrayFlush(tray: readonly PockyTrayItem[]): {
  next: PockyTrayItem | null;
  tray: PockyTrayItem[];
} {
  const head = tray[0];
  if (!head || head.status !== "pending") return { next: null, tray: [...tray] };
  return {
    next: head,
    tray: tray.map((item) =>
      item.localId === head.localId ? { ...item, status: "sending" } : item,
    ),
  };
}

/**
 * Settle one flush. "sent" removes the item (a no-op when a steer event already
 * removed it - the text was delivered once); "failed" returns it as failed at
 * its FIFO position with the server ids cleared, because its steering row was
 * deleted before the send. Always returns a new array so the flush effect can
 * pick the next item.
 */
export function finishTrayFlush(
  tray: readonly PockyTrayItem[],
  localId: string,
  outcome: "sent" | "failed",
): PockyTrayItem[] {
  if (outcome === "sent") {
    return tray.filter((item) => item.localId !== localId);
  }
  return tray.map((item) =>
    item.localId === localId
      ? {
          ...item,
          status: "failed" as const,
          steeringId: null,
          messageId: null,
        }
      : item,
  );
}
