/**
 * Wire protocol for the streaming Pocky chat entry (`POST /api/pocky/chat`).
 *
 * The route and the client worker share these types; the file is pure (types
 * only) so it can be imported from both the server and the browser.
 *
 * One event per `data: ` line, terminated by `data: [DONE]`:
 *   { type: "delta", text }                 incremental model text
 *   { type: "tool", name, status, args? }    live tool activity (no model call)
 *   { type: "steer", id, messageId?, content } a steering message was injected
 *                                           into the running turn
 *   { type: "done", ... }                  final persisted turn
 *   { type: "error", reply, error? }       safe failure message
 *
 * After the user aborts, the server stops without a `done` event; the
 * orchestrator persists the partial reply on its own.
 */
import type {
  PockyActionCard,
  PockyActionStatus,
  PockyReplySource,
  PockyToolActivity,
  PockyUsageInfo,
} from "./ai/types";

/**
 * One extra card of a sequential multi-action turn on the wire. Each is its
 * own stored assistant message with its own lifecycle, exactly like the main
 * `actionCard` of the done event.
 */
export interface PockyStreamExtraAction {
  /** Stored message id: the target of this card's confirm claim. */
  messageId: string;
  actionCard: PockyActionCard;
  /** Short content line persisted with the card ("Step 2/3 ..."). */
  reply: string;
  /** Lifecycle after the server handled it (auto mode may confirm it). */
  actionStatus?: PockyActionStatus;
  /** Why a server-side auto-confirm failed; the card stays pending. */
  actionError?: string;
  /** Undo receipt of a server-side auto-confirm, so Undo shows immediately. */
  actionReceiptId?: string;
}

export type PockyStreamEvent =
  | { type: "delta"; text: string }
  /**
   * Live tool activity: `started` right before a tool runs, `ok`/`error`
   * right after. It spends no model request; the final `done` event replaces
   * the live row with the persisted activity row.
   */
  | ({ type: "tool" } & PockyToolActivity)
  /**
   * A steering message was claimed by a round of the RUNNING turn.
   * `id` is the pocky_steering row, `messageId` the user message stored for it
   * at delivery time and `content` its text (so the client can render the
   * delivered bubble even when the message id is unknown). The event spends no
   * model request and adds no round.
   */
  | { type: "steer"; id: string; messageId?: string; content: string; consumed: true }
  | {
      type: "done";
      conversationId: string;
      messageId?: string;
      source: PockyReplySource;
      toolCalls: Record<string, unknown> | null;
      actionCard: PockyActionCard | null;
      /**
       * Card lifecycle after the server handled it. "ask" sends pending;
       * "auto"/"full" send confirmed when the draft executed server-side.
       */
      actionStatus?: PockyActionStatus;
      /** Why a server-side auto-confirm failed; the card stays pending. */
      actionError?: string;
      /** Undo receipt of a server-side auto-confirm, so Undo shows immediately. */
      actionReceiptId?: string;
      /**
       * Extra cards of a sequential multi-action turn, in order. The first
       * card stays in `actionCard`/`messageId` (older clients just ignore
       * this field and still render step one).
       */
      extraActions?: PockyStreamExtraAction[];
      stopped: boolean;
      /** Authoritative final text (also for replies that never streamed). */
      reply?: string;
      /** Remaining free-tier quota (composer hint); omitted by older servers. */
      usage?: PockyUsageInfo;
    }
  | { type: "error"; reply: string; error?: string };

/** Terminal marker of the stream (mirrors OpenAI-style SSE clients). */
export const POCKY_STREAM_DONE = "[DONE]";

export type PockyStreamTerminator = typeof POCKY_STREAM_DONE;

/** Serialize one event (or the terminator) as an SSE frame. */
export function formatPockySseEvent(event: PockyStreamEvent | PockyStreamTerminator): string {
  const payload = typeof event === "string" ? event : JSON.stringify(event);
  return `data: ${payload}\n\n`;
}

/** Parse one SSE line from the route into an event, or null when irrelevant. */
export function parsePockySseLine(line: string): PockyStreamEvent | PockyStreamTerminator | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("data:")) return null;
  const payload = trimmed.slice(5).trim();
  if (!payload) return null;
  if (payload === POCKY_STREAM_DONE) return POCKY_STREAM_DONE;
  try {
    return JSON.parse(payload) as PockyStreamEvent;
  } catch {
    return null;
  }
}
