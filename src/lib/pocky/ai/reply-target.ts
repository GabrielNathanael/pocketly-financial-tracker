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
  /**
   * Tools the quoted assistant message executed, digested for the prompt:
   * name, ok flag, and a bounded secret-free preview of args/error/result.
   * Never the raw tool payload.
   */
  toolDigest: PockyReplyToolDigest[];
}

/** One executed tool of the quoted message, bounded and sanitized. */
export interface PockyReplyToolDigest {
  name: string;
  ok: boolean;
  /** Compact args preview (secrets redacted, capped). */
  args?: string;
  /** Compact failure text when the tool reported one. */
  error?: string;
  /** Compact result preview, only when the stored row carries result data. */
  result?: string;
}

/** Text cap for the reply target kept in the prompt/state. */
export const REPLY_TARGET_TEXT_MAX = 1_200;

/** Tools kept from one quoted message (the rest are dropped). */
export const REPLY_TARGET_TOOL_MAX = 4;
/** Characters per args/result digest. */
export const REPLY_TARGET_DIGEST_MAX = 160;
/** Characters per error line. */
export const REPLY_TARGET_ERROR_MAX = 120;
/** Card details kept in the prompt data. */
export const REPLY_TARGET_DETAILS_MAX = 6;
/** Payload keys kept in the prompt data. */
export const REPLY_TARGET_PAYLOAD_KEYS_MAX = 8;
/** Characters per detail/payload value. */
export const REPLY_TARGET_VALUE_MAX = 80;
/** Cap of the whole reply-target JSON injected into the prompt. */
export const REPLY_TARGET_PROMPT_MAX = 1_200;

/**
 * Keys whose value is never shown: a stored card or tool row could carry
 * credentials by accident, and the prompt has no use for them.
 */
const SECRET_KEY_RE =
  /(?:secret|token|password|passwd|api[_-]?key|authorization|credential|cookie|session)/i;

function truncateText(value: string, max: number): string {
  const chars = Array.from(value);
  return chars.length <= max ? value : chars.slice(0, max).join("");
}

/**
 * Deep, bounded copy of an untrusted JSON value: secret-looking keys become
 * "[redacted]", long strings are cut, arrays/objects lose their tail. Returns
 * something JSON.stringify can always handle.
 */
function sanitizeJsonValue(value: unknown, depth = 0): unknown {
  if (depth > 3) return "…";
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") return truncateText(value, REPLY_TARGET_VALUE_MAX);
  if (Array.isArray(value)) {
    return value
      .slice(0, 6)
      .map((entry) => sanitizeJsonValue(entry, depth + 1));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (count >= REPLY_TARGET_PAYLOAD_KEYS_MAX) break;
      const safeKey = truncateText(key, 40);
      out[safeKey] = SECRET_KEY_RE.test(key)
        ? "[redacted]"
        : sanitizeJsonValue(child, depth + 1);
      count += 1;
    }
    return out;
  }
  return truncateText(String(value), REPLY_TARGET_VALUE_MAX);
}

/** Masks credential-looking fragments inside free text (error lines). */
function redactSecretsInText(value: string): string {
  return value
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, "[redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._-]{8,}/gi, "Bearer [redacted]")
    .replace(
      /\b(api[_-]?key|token|secret|password)\s*[=:]\s*\S+/gi,
      (_match, key: string) => `${key}=[redacted]`,
    );
}

/** Compact JSON preview of an untrusted value, capped ("" when unreadable). */
function digestJson(value: unknown, max: number, redact = false): string {
  try {
    const json = JSON.stringify(sanitizeJsonValue(value));
    if (!json) return "";
    // Redact BEFORE truncating: a capped secret prefix would no longer match
    // the redaction patterns and would leak.
    return truncateText(redact ? redactSecretsInText(json) : json, max);
  } catch {
    return "";
  }
}

const ACTION_STATUSES = new Set<PockyActionStatus>([
  "pending",
  "confirmed",
  "cancelled",
]);

/**
 * Keys of `tool_calls` that are message bookkeeping, not executed tools.
 * They are skipped so a status string is never reported as a failed tool.
 */
const TOOL_BOOKKEEPING_KEYS = new Set(["actionCard", "actionStatus"]);

/**
 * `tool_calls` JSON -> bounded tool digest. The stored shape is normally
 * `{ toolName: { args, ok } }`; a tampered or future shape is read
 * defensively: bookkeeping keys and entries that are not tool records (an
 * object carrying a boolean `ok`) are skipped, never turned into a fabricated
 * failed tool, and unknown fields are ignored.
 */
function parseToolDigest(value: unknown): PockyReplyToolDigest[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const digest: PockyReplyToolDigest[] = [];
  for (const [rawName, entry] of Object.entries(value as Record<string, unknown>)) {
    if (digest.length >= REPLY_TARGET_TOOL_MAX) break;
    if (TOOL_BOOKKEEPING_KEYS.has(rawName)) continue;
    const name = rawName.replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 64);
    if (!name) continue;
    // A tool record is an object with a boolean ok flag. A string, array or
    // bare object is some other stored field: never digest it as a tool.
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    if (typeof record.ok !== "boolean") continue;
    const ok = record.ok;
    const args =
      record.args !== undefined
        ? digestJson(record.args, REPLY_TARGET_DIGEST_MAX, true)
        : "";
    const error =
      typeof record.error === "string"
        ? truncateText(redactSecretsInText(record.error), REPLY_TARGET_ERROR_MAX)
        : "";
    // Result digests only exist if a row kept one (older/future shape): never
    // invent data, and never echo a raw payload.
    const rawResult = record.result ?? record.data ?? record.digest;
    const result =
      rawResult !== undefined ? digestJson(rawResult, REPLY_TARGET_DIGEST_MAX, true) : "";
    digest.push({
      name,
      ok,
      ...(args ? { args } : {}),
      ...(error ? { error } : {}),
      ...(result ? { result } : {}),
    });
  }
  return digest;
}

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
  let toolDigest: PockyReplyToolDigest[] = [];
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
    // A card row has no executed tools; a data answer stores them instead.
    if (!actionCard) toolDigest = parseToolDigest(record);
  }

  return {
    messageId,
    role,
    text,
    cardKind: actionCard?.kind ?? null,
    cardStatus,
    actionCard,
    toolDigest,
  };
}

/**
 * The bounded data object the prompt shows for a reply target: identity,
 * text, card lifecycle plus details/payload summary, and the digested tools.
 * `deictic` adds the one subject line for "yang ini berapa?" questions; the
 * whole object stays inside the caller's untrusted wrapper.
 */
export function replyTargetPromptData(
  target: PockyReplyTarget,
  options?: { deictic?: boolean },
): Record<string, unknown> {
  const details = (target.actionCard?.details ?? [])
    .slice(0, REPLY_TARGET_DETAILS_MAX)
    .map((detail) => ({
      label: truncateText(detail.label, 60),
      value: truncateText(detail.value, REPLY_TARGET_VALUE_MAX),
    }))
    .filter((detail) => detail.label && detail.value);

  const payload: Record<string, string> = {};
  let payloadKeys = 0;
  for (const [key, value] of Object.entries(target.actionCard?.payload ?? {})) {
    if (payloadKeys >= REPLY_TARGET_PAYLOAD_KEYS_MAX) break;
    if (SECRET_KEY_RE.test(key)) {
      payload[truncateText(key, 40)] = "[redacted]";
      payloadKeys += 1;
      continue;
    }
    const summary =
      typeof value === "string"
        ? truncateText(value, REPLY_TARGET_VALUE_MAX)
        : typeof value === "number" || typeof value === "boolean"
          ? String(value)
          : value === null || value === undefined
            ? ""
            : digestJson(value, REPLY_TARGET_VALUE_MAX);
    if (summary) payload[truncateText(key, 40)] = summary;
    payloadKeys += 1;
  }

  return {
    messageId: target.messageId,
    role: target.role,
    text: target.text,
    ...(target.cardKind ? { cardKind: target.cardKind } : {}),
    ...(target.cardStatus ? { cardStatus: target.cardStatus } : {}),
    ...(details.length > 0 ? { cardDetails: details } : {}),
    ...(Object.keys(payload).length > 0 ? { cardPayload: payload } : {}),
    ...(target.toolDigest.length > 0 ? { tools: target.toolDigest } : {}),
    ...(options?.deictic
      ? {
          note: "The user replied to this message; treat it as the subject of the question.",
        }
      : {}),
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
/**
 * References strong enough to point at the quoted bubble on their own
 * ("yang ini", "this one", "that"). A bare "ini/itu" is often just a
 * determiner ("bulan ini"), so it only counts in a short question.
 */
const STRONG_DEICTIC_RE =
  /\b(?:yang (?:ini|itu|tadi|tersebut)|tersebut|this one|that one|this|that)\b/;
const WEAK_DEICTIC_RE = /\b(?:ini|itu)\b/;
/** Words that make a reference a data question instead of a pure pointer. */
const DATA_QUESTION_RE =
  /\b(berapa|harga|jumlah|total|nominal|saldo|sisa|kapan|tanggal|apa|what|how much|how many|when|which|where|mana|kenapa|why|detail|rincian|status)\b/;
/** A weak reference only counts in a short question (not "bulan ini ... detail"). */
const WEAK_DEICTIC_MAX_WORDS = 6;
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

/**
 * Whether a message points at the quoted bubble AND asks about its data
 * ("yang ini berapa?", "ini berapa", "yang tadi", "how much was that"). A bare
 * reference (<= 4 words) counts too: it switches the subject without naming a
 * field. Long messages need an explicit question word.
 */
export function isDeicticDataQuestion(message: string): boolean {
  const text = String(message ?? "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return false;
  const words = text.split(" ").length;
  const question = DATA_QUESTION_RE.test(text);
  if (STRONG_DEICTIC_RE.test(text)) {
    // "yang tadi", "this one": a bare strong reference is a subject switch.
    return question || words <= 4;
  }
  if (!WEAK_DEICTIC_RE.test(text)) return false;
  // "ini berapa" counts; "semua transaksi bulan ini secara detail" does not.
  return question ? words <= WEAK_DEICTIC_MAX_WORDS : words <= 4;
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
