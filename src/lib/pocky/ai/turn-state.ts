/**
 * Cross-message task state for Pocky (agent plan phase 2).
 *
 * A conversation keeps at most one running task: the sticky intent, the slots
 * already filled (the accumulated command text) and the draft message it
 * produced. A short follow-up ("10rb dari BCA", "yang kedua") can then continue
 * the previous request instead of starting over.
 *
 * This module is pure (no IO, no Supabase): expiry, continuation detection,
 * text merging and the prompt block are unit-testable with node:test. The
 * storage helpers (load/upsert/clear on pocky_turn_state, migration 080) live in
 * the orchestrator, which owns the RLS client.
 */

import type { PockyDomain } from "./types.ts";

/** Shape of one pocky_turn_state row, as the orchestrator uses it. */
export interface PockyTurnState {
  /** Action family of the running task (e.g. "transfer") or a router intent. */
  intent: string | null;
  /**
   * Filled slots. `text` is the command accumulated so far and `domain` the
   * router domain it started in (sticky intent).
   */
  slots: Record<string, unknown>;
  /** pocky_messages id of the draft this task produced, when one exists. */
  draftMessageId: string | null;
  /** ISO timestamp after which the row is ignored (and cleared). */
  expiresAt: string | null;
}

/** How long an unfinished task survives without a new message. */
export const POCKY_TURN_STATE_TTL_MS = 15 * 60 * 1000;

/** Upper bound for the accumulated command text kept in slots.text. */
export const POCKY_TURN_STATE_TEXT_MAX = 1_000;

/** A follow-up longer than this is treated as a new request, not a slot. */
const MAX_CONTINUATION_WORDS = 8;
const MAX_CONTINUATION_CHARS = 80;

/**
 * Whole messages that only confirm / pick an option. They are continuations
 * even without a number because they answer the question Pocky just asked.
 */
const CONFIRM_PHRASES = new Set([
  "ya",
  "iya",
  "ok",
  "oke",
  "okay",
  "yes",
  "yep",
  "betul",
  "benar",
  "correct",
  "bukan",
  "no",
  "yang ini",
  "yang itu",
  "yang kedua",
  "yang pertama",
  "yang tadi",
  "ini",
  "itu",
  "this",
  "that",
  "this one",
  "that one",
  "the second one",
  "the first one",
]);

/** Leading words that make a very short message a confirmation. */
const CONFIRM_STARTS = new Set([
  "ya",
  "iya",
  "ok",
  "oke",
  "okay",
  "yes",
  "betul",
  "benar",
  "correct",
  "bukan",
]);

/** Anything that looks like a money amount or a scale suffix ("10rb"). */
const AMOUNT_RE = /\d|\b(?:rb|ribu|jt|juta|mio)\b/i;
/** A currency prefix/suffix ("Rp", "$", "usd"). */
const CURRENCY_RE = /\b(?:rp|idr|usd|sgd)\b|\$/i;
/** Date words a missing-date question expects back. */
const DATE_RE = /\b(?:hari ini|kemarin|besok|tadi|tanggal|today|yesterday|tomorrow|date)\b/i;
/** Prepositions that introduce an account or a source/destination. */
const ACCOUNT_RE = /\b(?:dari|ke|pakai|pake|from|to|using|via|dengan|with)\b/i;

function collapse(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Lowercase, punctuation stripped: only used to recognise whole messages. */
function normalizeWords(message: string): string {
  return message
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** ISO expiry `ttlMs` from now. */
export function turnStateExpiresAt(now = Date.now()): string {
  return new Date(now + POCKY_TURN_STATE_TTL_MS).toISOString();
}

/**
 * Whether a state row is stale. A row without expires_at never expires on its
 * own (it is cleared by the next completed turn); an unparsable timestamp is
 * treated as stale - a broken row must not hijack the chat.
 */
export function isTurnStateExpired(
  state: Pick<PockyTurnState, "expiresAt"> | null | undefined,
  now = Date.now(),
): boolean {
  if (!state) return true;
  if (state.expiresAt === null || state.expiresAt === undefined) return false;
  const at = Date.parse(state.expiresAt);
  if (!Number.isFinite(at)) return true;
  return at <= now;
}

/** The accumulated command text of a state, or null when it carries none. */
export function readTurnStateText(
  state: PockyTurnState | null | undefined,
): string | null {
  const value = state?.slots?.text;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

const POCKY_DOMAINS = new Set<PockyDomain>([
  "general",
  "ledger",
  "planning",
  "wealth",
  "social",
  "insight",
  "help",
]);

/** The sticky router domain stored with the task, when it is a valid one. */
export function readTurnStateDomain(
  state: PockyTurnState | null | undefined,
): PockyDomain | null {
  const value = state?.slots?.domain;
  if (typeof value !== "string") return null;
  return POCKY_DOMAINS.has(value as PockyDomain) ? (value as PockyDomain) : null;
}

/** Base command + follow-up, whitespace collapsed and capped for storage. */
export function mergeContinuationText(base: string, message: string): string {
  const merged = collapse(`${String(base ?? "").trim()} ${String(message ?? "").trim()}`);
  return merged.slice(0, POCKY_TURN_STATE_TEXT_MAX);
}

/** True when a message carries a slot-ish token (amount, account, date, yes/no). */
export function hasContinuationTokens(message: string): boolean {
  const text = String(message ?? "").trim();
  if (!text) return false;
  if (AMOUNT_RE.test(text) || CURRENCY_RE.test(text)) return true;
  if (DATE_RE.test(text)) return true;
  if (ACCOUNT_RE.test(text)) return true;
  const normalized = normalizeWords(text);
  if (CONFIRM_PHRASES.has(normalized)) return true;
  const first = normalized.split(" ")[0] ?? "";
  return normalized.split(" ").length <= 3 && CONFIRM_STARTS.has(first);
}

/**
 * Whether the new message continues the running task instead of starting a
 * new one:
 * - no state, an expired state or no accumulated text -> false;
 * - a message that starts an action verb belongs to that verb's family: it
 *   continues only when it is the SAME family as the state (a "catat ..."
 *   never merges into a pending transfer);
 * - otherwise the message must be short and carry a slot-ish token.
 */
export function isContinuationMessage(args: {
  state: PockyTurnState | null;
  message: string;
  /** Action family of a message, or null when it does not start one. */
  familyOf: (text: string) => string | null;
  now?: number;
}): boolean {
  const { state, familyOf } = args;
  const now = args.now ?? Date.now();
  if (!state || isTurnStateExpired(state, now)) return false;
  if (!readTurnStateText(state)) return false;
  const text = String(args.message ?? "").trim();
  if (!text) return false;

  const family = familyOf(text);
  if (family) return state.intent !== null && family === state.intent;

  if (text.split(/\s+/).length > MAX_CONTINUATION_WORDS) return false;
  if (text.length > MAX_CONTINUATION_CHARS) return false;
  return hasContinuationTokens(text);
}
