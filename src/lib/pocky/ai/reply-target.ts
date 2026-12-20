/**
 * Structured reply target for Pocky (agent plan phase 2).
 *
 * When the user quotes a bubble, the chat sends its stored message id. The
 * orchestrator loads that message user-scoped AND conversation-scoped and
 * turns it into the small, bounded shape below: role, text, and - for an
 * assistant action card - its kind and lifecycle status. The prompt receives
 * it as untrusted data, and action-targeted demands ("yang ini", "ubah
 * nominalnya", "batalkan yang ini") are classified here so the orchestrator can
 * map them onto the existing undo/update draft builders or ask a clarifying
 * question instead of guessing.
 *
 * Pure module (only a type-level import of the stored-card sanitizer) so
 * node:test can cover it without the app graph.
 */

import {
  sanitizeStoredActionCard,
  type PockyActionCard,
  type PockyActionStatus,
} from "./types.ts";

/** Bounded view of one quoted message, safe to inject into the prompt. */
export interface PockyReplyTarget {
  messageId: string;
  role: "user" | "assistant";
  /** Message text, flattened and capped (never the whole history). */
  text: string;
  /** Kind of the action card stored with the message, when there is one. */
  cardKind: string | null;
  /** Lifecycle of that card; rows written before the field read as pending. */
  cardStatus: PockyActionStatus | null;
  /** Sanitized stored card (payload included) for server-side mapping only. */
  actionCard: PockyActionCard | null;
}

/** Text cap for the reply target kept in the prompt/state. */
export const REPLY_TARGET_TEXT_MAX = 1_200;

const ACTION_STATUSES = new Set<PockyActionStatus>([
  "pending",
  "confirmed",
  "cancelled",
]);

/**
 * One stored pocky_messages row -> reply target, or null when the row is not a
 * usable user/assistant message. The card is whitelisted with the same
 * sanitizer the chat UI uses, so a malformed stored payload is dropped rather
 * than trusted.
 */
export function parseReplyTarget(
  row:
    | {
        id?: unknown;
        role?: unknown;
        content?: unknown;
        tool_calls?: unknown;
      }
    | null
    | undefined,
): PockyReplyTarget | null {
  if (!row) return null;
  const messageId = typeof row.id === "string" ? row.id : "";
  const role =
    row.role === "assistant" ? "assistant" : row.role === "user" ? "user" : null;
  if (!messageId || !role) return null;

  const rawText = typeof row.content === "string" ? row.content.trim() : "";
  const text = Array.from(rawText).slice(0, REPLY_TARGET_TEXT_MAX).join("");

  let actionCard: PockyActionCard | null = null;
  let cardStatus: PockyActionStatus | null = null;
  const stored = row.tool_calls;
  if (stored && typeof stored === "object" && !Array.isArray(stored)) {
    const record = stored as Record<string, unknown>;
    actionCard = sanitizeStoredActionCard(record.actionCard);
    const status = record.actionStatus;
    cardStatus =
      typeof status === "string" && ACTION_STATUSES.has(status as PockyActionStatus)
        ? (status as PockyActionStatus)
        : actionCard
          ? "pending"
          : null;
  }

  return {
    messageId,
    role,
    text,
    cardKind: actionCard?.kind ?? null,
    cardStatus,
    actionCard,
  };
}

/** The bounded data object the prompt shows for a reply target. */
export function replyTargetPromptData(
  target: PockyReplyTarget,
): Record<string, unknown> {
  return {
    messageId: target.messageId,
    role: target.role,
    text: target.text,
    ...(target.cardKind ? { cardKind: target.cardKind } : {}),
    ...(target.cardStatus ? { cardStatus: target.cardStatus } : {}),
  };
}

/**
 * What an action-targeted message is asking of the quoted bubble:
 * - undo: revert the quoted action ("batalkan yang ini");
 * - update: change a field of it ("ubah nominalnya jadi 30rb");
 * - delete: remove it ("hapus yang ini");
 * - reference: it just points at the bubble ("yang ini kenapa?") - context,
 *   not necessarily an action.
 */
export type PockyReplyDemand = "undo" | "update" | "delete" | "reference";

const REFERENCE_RE =
  /\b(yang ini|yang itu|ini|itu|tadi|tersebut|this one|that one|this|that)\b/;
const UNDO_RE =
  /\b(batalkan|batalin|undo|cancel|kembalikan|balikin|revert|rollback)\b/;
const UPDATE_VERB_RE = /\b(ubah|ganti|edit|update|change|perbarui)\b/;
const UPDATE_FIELD_RE =
  /\b(?:nominal|jumlah|amount|keterangan|deskripsi|description|tanggal|date|kategori|category|akun|account)(?:nya)?\b/;
const UPDATE_CONNECTOR_RE = /\b(jadi|menjadi|to|into)\b/;
const DELETE_RE = /\b(hapus|delete|buang|remove)\b/;

/** Classifies one message against the quoted bubble (never runs anything). */
export function classifyReplyDemand(message: string): PockyReplyDemand | null {
  const text = String(message ?? "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;

  const reference = REFERENCE_RE.test(text);
  if (UNDO_RE.test(text) && (reference || /\b(aksi|action)\b/.test(text))) {
    return "undo";
  }
  const field = UPDATE_FIELD_RE.test(text);
  if (field && (UPDATE_VERB_RE.test(text) || UPDATE_CONNECTOR_RE.test(text))) {
    return "update";
  }
  if (DELETE_RE.test(text) && reference) return "delete";
  if (reference) return "reference";
  return null;
}

/**
 * The value half of a follow-up update ("ubah nominalnya jadi 30rb" ->
 * "nominalnya jadi 30rb"): leading politeness, update verb and reference words
 * are stripped so the result can be parsed by parseTransactionUpdateValues
 * with a synthetic target prefix.
 */
export function replyUpdateValuesText(message: string): string {
  return String(message ?? "")
    .replace(/^\s*(?:tolong|please|coba|bisa|can|could)\s+/i, "")
    .replace(/^\s*(?:ubah|ganti|edit|update|change|perbarui)\s+/i, "")
    .replace(/^\s*(?:yang\s+(?:ini|itu)|ini|itu|tadi|this|that)\s*/i, "")
    .trim();
}

/** At most this many words can still be a targeted follow-up. */
const MAX_TARGETED_WORDS = 5;

/**
 * Whether a message clearly points at the quoted bubble: it names a reference
 * ("yang ini") or is a short follow-up ("ubah nominalnya jadi 30rb"). A long
 * message that merely mentions a field is a fresh command, not a reply.
 */
export function isTargetedReplyMessage(message: string): boolean {
  const text = String(message ?? "").trim();
  if (!text) return false;
  if (REFERENCE_RE.test(text.toLowerCase())) return true;
  return text.split(/\s+/).length <= MAX_TARGETED_WORDS;
}
