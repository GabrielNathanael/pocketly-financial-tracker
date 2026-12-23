/**
 * Cross-message task state for Pocky (agent plan phase 2).
 *
 * A conversation keeps at most one RUNNING task (the active one: sticky
 * intent, filled slots and the draft it produced) plus a FIFO queue of up to
 * three waiting tasks. A short follow-up ("10rb dari BCA", "yang kedua")
 * continues the active task; a brand-new action intent is queued behind it
 * instead of overwriting it, and the next task takes over when the active one
 * completes or is cancelled.
 *
 * The versioned shape lives inside the existing pocky_turn_state.slots JSONB
 * (no migration): `{ version, active, queue, checkpoint?, updatedAt }`.
 * Legacy rows written before the queue (`slots = { text, domain }` with
 * intent/draft in their columns) are read as one active task with an empty
 * queue, and v2 rows (queue, no checkpoint) keep decoding unchanged.
 *
 * Version 3 adds an optional CHECKPOINT: the steps of an unfinished task (a
 * sequential multi-action plan, a pending draft or a clarify), how many steps
 * are already confirmed/executed and what is pending next. A row carrying a
 * checkpoint lives 24 hours instead of 15 minutes, so a task can be resumed
 * the next day with a continuation message ("lanjut", "continue").
 *
 * This module is pure (no IO, no Supabase): expiry, continuation detection,
 * text merging, encoding/decoding, enqueue/advance, checkpoints and the prompt
 * block are unit-testable with node:test. The storage helpers (load/upsert/
 * clear on pocky_turn_state, migration 080) live in the orchestrator, which
 * owns the RLS client.
 */

import type { PockyDomain } from "./types.ts";

/** One waiting task of the FIFO queue: only what is needed to resume it. */
export interface PockyQueuedTask {
  /** Action family (e.g. "transfer") or router intent of the task. */
  intent: string | null;
  /** Command text accumulated for it (bounded like the active task). */
  text: string;
}

/**
 * Resume checkpoint of an unfinished task (version 3): the plan steps, how
 * many are already confirmed/executed and what to do next. Every field is
 * bounded; `savedAt` lets a reader tell how old the plan is.
 */
export interface PockyTurnCheckpoint {
  /** Short labels of the plan steps, oldest first (at most 3). */
  steps: string[];
  /** Steps already confirmed/executed (0..steps.length). */
  completed: number;
  /** Step to pick up next (null when everything is done). */
  pendingStep: string | null;
  /** pocky_messages id of the draft the pending step produced, when any. */
  draftMessageId: string | null;
  /** Short, user-safe error of the last failed step (never a raw provider error). */
  lastError: string | null;
  /** ISO timestamp of the last checkpoint write. */
  savedAt: string;
}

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
  /** Waiting tasks, oldest first (at most POCKY_TURN_STATE_QUEUE_MAX). */
  queue: PockyQueuedTask[];
  /** Resume plan of an unfinished task (version 3, optional for v1/v2). */
  checkpoint?: PockyTurnCheckpoint | null;
}

/** Version of the stored slots shape (the legacy shape has no version). */
export const POCKY_TURN_STATE_VERSION = 3;

/** Waiting tasks kept behind the active one; a full queue enqueues nothing. */
export const POCKY_TURN_STATE_QUEUE_MAX = 3;

/** How long an unfinished task survives without a new message. */
export const POCKY_TURN_STATE_TTL_MS = 15 * 60 * 1000;

/** A row carrying a checkpoint lives a day so a task can be resumed later. */
export const POCKY_TURN_STATE_CHECKPOINT_TTL_MS = 24 * 60 * 60 * 1000;

/** Upper bound for the accumulated command text kept in slots.text. */
export const POCKY_TURN_STATE_TEXT_MAX = 1_000;

/** Checkpoint bounds: at most 3 steps, each a short bounded label. */
export const POCKY_CHECKPOINT_STEPS_MAX = 3;
export const POCKY_CHECKPOINT_STEP_MAX = 120;
export const POCKY_CHECKPOINT_ERROR_MAX = 200;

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

/**
 * ISO expiry `ttlMs` from now (default: the 15-minute task TTL). A row with a
 * checkpoint passes the 24-hour TTL instead (see turnStateExpiresAtFor).
 */
export function turnStateExpiresAt(
  now = Date.now(),
  ttlMs = POCKY_TURN_STATE_TTL_MS,
): string {
  return new Date(now + ttlMs).toISOString();
}

/** TTL of a state: 24 hours while a checkpoint can be resumed, else 15 min. */
export function turnStateTtlMs(
  state: Pick<PockyTurnState, "checkpoint"> | null | undefined,
): number {
  return state?.checkpoint
    ? POCKY_TURN_STATE_CHECKPOINT_TTL_MS
    : POCKY_TURN_STATE_TTL_MS;
}

/** ISO expiry of a state, honoring the longer checkpoint TTL. */
export function turnStateExpiresAtFor(
  state: Pick<PockyTurnState, "checkpoint"> | null | undefined,
  now = Date.now(),
): string {
  return turnStateExpiresAt(now, turnStateTtlMs(state));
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

/**
 * Base command + follow-up, whitespace collapsed and capped for storage.
 *
 * The cap keeps the NEWEST text: the follow-up is the slot value the user just
 * gave, so when the merged command is too long the older part is cut (its head
 * stays, since it carries the verb and the entity) and the follow-up survives
 * whole. Truncating the tail instead would drop exactly what was just typed.
 */
export function mergeContinuationText(base: string, message: string): string {
  const older = collapse(String(base ?? "").trim()).slice(0, POCKY_TURN_STATE_TEXT_MAX);
  const newest = collapse(String(message ?? "").trim()).slice(0, POCKY_TURN_STATE_TEXT_MAX);
  if (!newest) return older;
  if (!older) return newest;
  const room = POCKY_TURN_STATE_TEXT_MAX - newest.length - 1;
  if (room <= 0) return newest;
  const keptOlder =
    older.length <= room ? older : `${older.slice(0, Math.max(0, room - 1))}…`;
  return `${keptOlder} ${newest}`;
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
 * Whole messages that only acknowledge a pending card ("iya", "oke",
 * "makasih"). They answer the card, never extend the command behind it.
 */
const THANKS_RE = /^(?:makasih|terima kasih|thanks|thank you|tq|thx)(?: ya| banyak| a lot)?$/;

export function isPendingCardReply(message: string): boolean {
  const normalized = normalizeWords(message);
  if (!normalized) return false;
  if (THANKS_RE.test(normalized)) return true;
  return CONFIRM_PHRASES.has(normalized);
}

/**
 * Whether the new message continues the running task instead of starting a
 * new one:
 * - no state, an expired state or no accumulated text -> false;
 * - a message that starts an action verb belongs to that verb's family: it
 *   continues only when it is the SAME family as the state (a "catat ..."
 *   never merges into a pending transfer);
 * - with a pending draft card, a short acknowledgment answers the card and is
 *   never merged into the command (the card's own buttons confirm/cancel it);
 * - otherwise the message must be short and carry a slot-ish token.
 */
export function isContinuationMessage(args: {
  state: PockyTurnState | null;
  message: string;
  /** Action family of a message, or null when it does not start one. */
  familyOf: (text: string) => string | null;
  now?: number;
  /** A draft card is waiting for the user's confirmation. */
  hasPendingCard?: boolean;
}): boolean {
  const { state, familyOf } = args;
  const now = args.now ?? Date.now();
  if (!state || isTurnStateExpired(state, now)) return false;
  if (!readTurnStateText(state)) return false;
  const text = String(args.message ?? "").trim();
  if (!text) return false;
  if (args.hasPendingCard === true && isPendingCardReply(text)) return false;

  const family = familyOf(text);
  if (family) return state.intent !== null && family === state.intent;

  if (text.split(/\s+/).length > MAX_CONTINUATION_WORDS) return false;
  if (text.length > MAX_CONTINUATION_CHARS) return false;
  return hasContinuationTokens(text);
}

// ---------------------------------------------------------------------------
// Versioned queue shape (stored in slots, backwards compatible with 080 rows)
// ---------------------------------------------------------------------------

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Bounded intent string, or null. */
function readIntent(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const intent = value.trim();
  return intent ? intent.slice(0, 64) : null;
}

/** Bounded task text, or null when empty/not a string. */
function readTaskText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = collapse(value);
  return text ? text.slice(0, POCKY_TURN_STATE_TEXT_MAX) : null;
}

/** Defensive queue read: drops malformed entries, caps length and count. */
function readQueue(value: unknown): PockyQueuedTask[] {
  if (!Array.isArray(value)) return [];
  const queue: PockyQueuedTask[] = [];
  for (const entry of value) {
    if (queue.length >= POCKY_TURN_STATE_QUEUE_MAX) break;
    if (!isPlainRecord(entry)) continue;
    const text = readTaskText(entry.text);
    if (!text) continue;
    queue.push({ intent: readIntent(entry.intent), text });
  }
  return queue;
}

/** Bounded checkpoint label, or null when empty/not a string. */
function readCheckpointStep(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = collapse(value);
  return text ? text.slice(0, POCKY_CHECKPOINT_STEP_MAX) : null;
}

/** Short user-safe error, or null. Never keeps more than a line. */
function readCheckpointError(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = collapse(value);
  return text ? text.slice(0, POCKY_CHECKPOINT_ERROR_MAX) : null;
}

/** A draft message id is only kept as a bounded opaque string. */
function readCheckpointDraftId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim();
  return id ? id.slice(0, 64) : null;
}

/**
 * Defensive checkpoint read: steps are bounded strings (max 3), completed is
 * clamped to their count, and a malformed value decodes to null instead of a
 * half-valid plan.
 */
export function readTurnCheckpoint(value: unknown): PockyTurnCheckpoint | null {
  if (!isPlainRecord(value)) return null;
  const steps: string[] = [];
  if (Array.isArray(value.steps)) {
    for (const entry of value.steps) {
      if (steps.length >= POCKY_CHECKPOINT_STEPS_MAX) break;
      const step = readCheckpointStep(entry);
      if (step && !steps.includes(step)) steps.push(step);
    }
  }
  if (steps.length === 0) return null;
  const rawCompleted = Number(value.completed);
  const completed = Number.isFinite(rawCompleted)
    ? Math.min(steps.length, Math.max(0, Math.floor(rawCompleted)))
    : 0;
  const pendingStep =
    readCheckpointStep(value.pendingStep) ?? steps[completed] ?? null;
  const savedAt =
    typeof value.savedAt === "string" && Number.isFinite(Date.parse(value.savedAt))
      ? value.savedAt
      : new Date(0).toISOString();
  return {
    steps,
    completed,
    pendingStep,
    draftMessageId: readCheckpointDraftId(value.draftMessageId),
    lastError: readCheckpointError(value.lastError),
    savedAt,
  };
}

/**
 * One pocky_turn_state row -> in-memory state. Three stored shapes are
 * accepted:
 * - v3: `slots = { version, active, queue, checkpoint?, updatedAt }`;
 * - v2: the same without a checkpoint (decodes unchanged);
 * - legacy (migration 080): `slots = { text, domain }` with intent/draft in
 *   their columns, read as one active task and an empty queue.
 * A versioned row whose active task is missing promotes the queue head, so a
 * half-written row can never strand tasks; null means nothing usable.
 */
export function decodeTurnState(row: {
  slots?: unknown;
  intent?: unknown;
  draftMessageId?: unknown;
  expiresAt?: unknown;
}): PockyTurnState | null {
  const expiresAt = typeof row.expiresAt === "string" ? row.expiresAt : null;
  const slots = isPlainRecord(row.slots) ? row.slots : {};

  if (
    typeof slots.version === "number" ||
    "active" in slots ||
    "queue" in slots
  ) {
    const active = isPlainRecord(slots.active) ? slots.active : null;
    const activeSlots = isPlainRecord(active?.slots) ? active.slots : {};
    const text = readTaskText(active?.text) ?? readTaskText(activeSlots.text);
    const queue = readQueue(slots.queue);
    const checkpoint = readTurnCheckpoint(slots.checkpoint);
    if (!active || !text) {
      const head = queue.shift();
      if (!head) return null;
      return {
        intent: head.intent,
        slots: { text: head.text },
        draftMessageId: null,
        expiresAt,
        queue,
        ...(checkpoint ? { checkpoint } : {}),
      };
    }
    return {
      intent: readIntent(active.intent),
      slots: { ...activeSlots, text },
      draftMessageId:
        typeof active.draftMessageId === "string" ? active.draftMessageId : null,
      expiresAt,
      queue,
      ...(checkpoint ? { checkpoint } : {}),
    };
  }

  // Legacy shape (migration 080): columns carry the active task's identity.
  const text = readTaskText(slots.text);
  const domain = typeof slots.domain === "string" ? slots.domain : null;
  const intent = readIntent(row.intent);
  if (!text && !intent) return null;
  return {
    intent,
    slots: {
      ...(text ? { text } : {}),
      ...(domain ? { domain } : {}),
    },
    draftMessageId:
      typeof row.draftMessageId === "string" ? row.draftMessageId : null,
    expiresAt,
    queue: [],
  };
}

/**
 * In-memory state -> the versioned object stored in slots (v3: the checkpoint
 * is written only when one exists, so v2 readers keep seeing the same shape).
 * The row's intent and draft_message_id columns are written by the caller from
 * the same active task, so an older reader still sees a consistent legacy
 * shape.
 */
export function encodeTurnState(
  state: PockyTurnState,
  now = Date.now(),
): Record<string, unknown> {
  const text = readTurnStateText(state);
  const intent = readIntent(state.intent);
  const checkpoint = readTurnCheckpoint(state.checkpoint);
  return {
    version: POCKY_TURN_STATE_VERSION,
    active:
      text || intent
        ? {
            intent,
            text,
            slots: state.slots,
            draftMessageId: state.draftMessageId,
          }
        : null,
    queue: readQueue(state.queue),
    ...(checkpoint ? { checkpoint } : {}),
    updatedAt: new Date(now).toISOString(),
  };
}

/** Outcome of an enqueue attempt (the caller only speaks up on "full"). */
export type PockyEnqueueOutcome = "queued" | "full" | "duplicate";

/**
 * Appends one task behind the active one. Never replaces anything: a full
 * queue returns the same state with outcome "full" so the caller can say so in
 * one line, and the exact same text (active or already queued) is a
 * "duplicate" instead of being stacked twice.
 */
export function enqueueTurnTask(
  state: PockyTurnState,
  task: { intent?: string | null; text: string },
): { state: PockyTurnState; outcome: PockyEnqueueOutcome } {
  const text = readTaskText(task.text);
  if (!text) return { state, outcome: "duplicate" };
  if (state.queue.length >= POCKY_TURN_STATE_QUEUE_MAX) {
    return { state, outcome: "full" };
  }
  const normalized = text.toLowerCase();
  const activeText = readTurnStateText(state);
  if (activeText && collapse(activeText).toLowerCase() === normalized) {
    return { state, outcome: "duplicate" };
  }
  if (state.queue.some((entry) => entry.text.toLowerCase() === normalized)) {
    return { state, outcome: "duplicate" };
  }
  return {
    state: {
      ...state,
      queue: [...state.queue, { intent: readIntent(task.intent), text }],
    },
    outcome: "queued",
  };
}

/**
 * Completes the active task: the FIFO head becomes the new active task, with a
 * fresh 15-minute TTL and no draft carried over. Null means the queue was
 * empty and the caller should clear the row.
 */
export function advanceTurnQueue(
  state: PockyTurnState,
  now = Date.now(),
): PockyTurnState | null {
  const [head, ...rest] = readQueue(state.queue);
  if (!head) return null;
  return {
    intent: head.intent,
    slots: { text: head.text },
    draftMessageId: null,
    expiresAt: turnStateExpiresAt(now),
    queue: rest,
  };
}

/**
 * Whether a turn with no new plan must KEEP the stored state: a resumable
 * checkpoint, a pending draft or waiting tasks are unfinished work - an
 * unrelated message must never clear them before they are really done.
 */
export function shouldKeepTurnState(
  state:
    | Pick<PockyTurnState, "queue" | "checkpoint" | "draftMessageId">
    | null
    | undefined,
): boolean {
  if (!state) return false;
  if (state.checkpoint) return true;
  if (state.draftMessageId) return true;
  return state.queue.length > 0;
}

/**
 * The pending card a cancel message targets: the quoted bubble when it is a
 * pending card, otherwise the draft the running checkpoint waits on (or the
 * legacy draft link). Null when nothing is pending.
 */
export function resolvePendingCardTarget(args: {
  state: PockyTurnState | null;
  /** Quoted bubble, when the user replied to one. */
  replyTo?: { messageId: string; cardStatus: string | null } | null;
}): string | null {
  const replyTo = args.replyTo;
  if (replyTo && replyTo.cardStatus === "pending" && replyTo.messageId) {
    return replyTo.messageId;
  }
  return args.state?.checkpoint?.draftMessageId ?? args.state?.draftMessageId ?? null;
}

/**
 * Explicit cancel of the running task ("batal tugas", "gak jadi", "never
 * mind"). A bare "batalkan" is NOT a task cancel: it stays the chat undo of
 * the last executed action.
 */
const TURN_CANCEL_RE =
  /^(?:batal(?:kan|in)? (?:tugas|task)(?: (?:ini|itu|yang tadi))?|gak jadi|ga jadi|nggak jadi|tidak jadi|cancel (?:this|the) task|never ?mind|lupakan|forget it)(?: (?:ya|aja|saja|dong|deh|please|pls))*$/;

/** Whether a whole message explicitly cancels the running task. */
export function isTurnStateCancelMessage(message: string): boolean {
  const normalized = normalizeWords(message);
  return normalized.length > 0 && TURN_CANCEL_RE.test(normalized);
}

/**
 * One prompt line about the queue: only its size, never the waiting texts
 * (the model sees the active task alone). Null when nothing waits.
 */
export function turnStateQueueNote(
  state: PockyTurnState | null | undefined,
): string | null {
  const count = state?.queue?.length ?? 0;
  if (count === 0) return null;
  return `${count} more queued task${count === 1 ? "" : "s"}; only the active task is shown.`;
}

// ---------------------------------------------------------------------------
// Resume checkpoints (version 3)
// ---------------------------------------------------------------------------

/** Whether a state carries a resumable checkpoint. */
export function hasTurnCheckpoint(
  state: PockyTurnState | null | undefined,
): boolean {
  return readTurnCheckpoint(state?.checkpoint) !== null;
}

/** What a checkpoint write carries (everything is sanitized and bounded). */
export interface PockyCheckpointInput {
  steps: readonly string[];
  completed?: number;
  pendingStep?: string | null;
  draftMessageId?: string | null;
  lastError?: string | null;
}

/**
 * Writes (or replaces) the checkpoint of a state and refreshes its expiry with
 * the 24-hour checkpoint TTL. Empty steps or a fully completed plan clear it.
 */
export function writeTurnCheckpoint(
  state: PockyTurnState,
  input: PockyCheckpointInput,
  now = Date.now(),
): PockyTurnState {
  const steps: string[] = [];
  for (const entry of input.steps ?? []) {
    if (steps.length >= POCKY_CHECKPOINT_STEPS_MAX) break;
    const step = readCheckpointStep(entry);
    if (step && !steps.includes(step)) steps.push(step);
  }
  if (steps.length === 0) return clearTurnCheckpoint(state, now);

  const rawCompleted = Number(input.completed);
  const completed = Number.isFinite(rawCompleted)
    ? Math.min(steps.length, Math.max(0, Math.floor(rawCompleted)))
    : 0;
  if (completed >= steps.length) return clearTurnCheckpoint(state, now);

  const checkpoint: PockyTurnCheckpoint = {
    steps,
    completed,
    pendingStep: readCheckpointStep(input.pendingStep) ?? steps[completed] ?? null,
    draftMessageId: readCheckpointDraftId(input.draftMessageId),
    lastError: readCheckpointError(input.lastError),
    savedAt: new Date(now).toISOString(),
  };
  return {
    ...state,
    checkpoint,
    expiresAt: turnStateExpiresAtFor({ checkpoint }, now),
  };
}

/** Drops the checkpoint and returns to the normal 15-minute TTL. */
export function clearTurnCheckpoint(
  state: PockyTurnState,
  now = Date.now(),
): PockyTurnState {
  return { ...state, checkpoint: null, expiresAt: turnStateExpiresAt(now) };
}

/**
 * Checkpoint steps for the cards of one reply. Steps are RESUMABLE COMMANDS,
 * never human card labels: a later "lanjut" feeds the pending step back into
 * the draft builders, which cannot parse "Catat transaksi: Kopi 25rb".
 *
 * One card -> the original command. Several cards of a sequential message ->
 * its clauses (one command per card). When the clauses do not line up with the
 * cards, the whole command is kept as one step instead of inventing steps.
 */
export function checkpointStepCommands(args: {
  cardCount: number;
  clauses: readonly string[];
  fallback: string;
}): string[] {
  if (args.cardCount <= 0) return [];
  const fallback = collapse(args.fallback).slice(0, POCKY_CHECKPOINT_STEP_MAX);
  if (args.cardCount === 1) return fallback ? [fallback] : [];
  const clauses = args.clauses
    .map((clause) => collapse(clause).slice(0, POCKY_CHECKPOINT_STEP_MAX))
    .filter(Boolean);
  if (clauses.length === args.cardCount) return clauses;
  return fallback ? [fallback] : [];
}

/** Identity of the step (or draft card) a checkpoint advance is about. */
export interface PockyCheckpointAdvanceInput {
  /**
   * Label of the confirmed step. When given, only that step can be advanced.
   */
  step?: string | null;
  /**
   * pocky_messages id of the confirmed draft. It only advances the plan when
   * it is the pending step's draft - a later card's id matches nothing.
   */
  confirmedMessageId?: string | null;
  /**
   * Legacy "something happened" flag: 0 only updates metadata, anything else
   * completes the pending step. It is never used as an offset.
   */
  confirmed?: number;
  /** pocky_messages id of the NEXT pending draft (null clears it). */
  draftMessageId?: string | null;
  lastError?: string | null;
}

/**
 * Advances the checkpoint by ONE step, identified rather than counted.
 *
 * `step` or `confirmedMessageId` identifies what was actually confirmed; a
 * legacy caller without either is taken to mean the pending step. Only the
 * next unfinished step can be completed: `completed` is a prefix count, so a
 * later card being confirmed must never claim the steps before it. A mismatch
 * leaves the plan where it is (the card claim already prevents a second
 * execution) and only records metadata.
 *
 * `done` means the plan finished (the checkpoint is removed; the caller
 * decides whether the queue takes over or the row is deleted). Null when there
 * was no checkpoint to advance.
 */
export function advanceTurnCheckpoint(
  state: PockyTurnState,
  input: PockyCheckpointAdvanceInput = {},
  now = Date.now(),
): { state: PockyTurnState; done: boolean } | null {
  const checkpoint = readTurnCheckpoint(state.checkpoint);
  if (!checkpoint) return null;

  const headIndex = Math.min(checkpoint.completed, checkpoint.steps.length);
  const headStep = checkpoint.steps[headIndex] ?? null;
  if (!headStep) return { state: clearTurnCheckpoint(state, now), done: true };

  const namedStep = readCheckpointStep(input.step);
  const confirmedMessageId = readCheckpointDraftId(input.confirmedMessageId);
  const requested = Math.max(0, Math.floor(Number(input.confirmed ?? 1)) || 0);
  // Identity resolution, most precise first. Without identity the pending
  // step is assumed - a count is never used as an offset.
  const confirmedStep = namedStep
    ? namedStep
    : confirmedMessageId
      ? checkpoint.draftMessageId === confirmedMessageId
        ? checkpoint.pendingStep
        : null
      : requested > 0
        ? checkpoint.pendingStep
        : null;

  if (confirmedStep !== headStep) {
    // Confirmed a step that is not the next unfinished one (or asked for no
    // advance): keep the plan, refresh its TTL and metadata only. A null
    // draft input keeps the pending draft link - we cannot know it was the
    // confirmed card.
    const nextDraft = readCheckpointDraftId(input.draftMessageId);
    const next: PockyTurnCheckpoint = {
      ...checkpoint,
      draftMessageId: nextDraft ?? checkpoint.draftMessageId,
      lastError:
        input.lastError !== undefined
          ? readCheckpointError(input.lastError)
          : checkpoint.lastError,
      savedAt: new Date(now).toISOString(),
    };
    return {
      state: {
        ...state,
        checkpoint: next,
        expiresAt: turnStateExpiresAtFor({ checkpoint: next }, now),
      },
      done: false,
    };
  }

  const completed = headIndex + 1;
  if (completed >= checkpoint.steps.length) {
    return { state: clearTurnCheckpoint(state, now), done: true };
  }
  const next: PockyTurnCheckpoint = {
    ...checkpoint,
    completed,
    pendingStep: checkpoint.steps[completed] ?? null,
    draftMessageId: readCheckpointDraftId(input.draftMessageId),
    lastError:
      input.lastError !== undefined
        ? readCheckpointError(input.lastError)
        : checkpoint.lastError,
    savedAt: new Date(now).toISOString(),
  };
  return {
    state: {
      ...state,
      checkpoint: next,
      expiresAt: turnStateExpiresAtFor({ checkpoint: next }, now),
    },
    done: false,
  };
}

/**
 * Whole-message resume words. They only do anything when a checkpoint exists,
 * so a bare "lanjut" without an unfinished task stays an ordinary message.
 */
const RESUME_RE =
  /^(?:lanjut(?:kan|in)?|teruskan|terus|continue|resume|go on|next|next step)(?: (?:ya|aja|saja|dong|deh|please|pls|the task|tugas|tugasnya|langkah berikutnya|step))?$/;

/** Whether a message is just "resume the unfinished task". */
export function isResumeMessage(message: string): boolean {
  const normalized = normalizeWords(message);
  return normalized.length > 0 && RESUME_RE.test(normalized);
}

/**
 * Promotes the pending checkpoint step into the active task so the next turn
 * continues it: the command text becomes that step (replacing the old text
 * when it is a recognizable action family, merged otherwise), the intent
 * follows the step's family and the TTL is refreshed. Null when there is
 * nothing to resume.
 */
export function resumeTurnCheckpoint(
  state: PockyTurnState,
  options: {
    /** Action family of a text, or null (the orchestrator's verb detector). */
    familyOf?: (text: string) => string | null;
  } = {},
  now = Date.now(),
): { state: PockyTurnState; hint: string | null } | null {
  const checkpoint = readTurnCheckpoint(state.checkpoint);
  if (!checkpoint) return null;
  const pending = checkpoint.pendingStep ?? checkpoint.steps[checkpoint.completed] ?? null;
  if (!pending) return null;

  const family = options.familyOf?.(pending) ?? null;
  const current = readTurnStateText(state) ?? "";
  // The step is already the authoritative command: when it is contained in
  // the accumulated text (same command, possibly with an earlier fragment),
  // replace instead of duplicating it.
  const alreadyThere =
    current.length > 0 &&
    collapse(current).toLowerCase().includes(collapse(pending).toLowerCase());
  const text = (
    !current || family || alreadyThere
      ? pending
      : mergeContinuationText(current, pending)
  ).slice(0, POCKY_TURN_STATE_TEXT_MAX);

  return {
    state: {
      ...state,
      intent: family ?? state.intent,
      slots: { ...state.slots, text },
      expiresAt: turnStateExpiresAtFor(state, now),
    },
    hint: turnCheckpointHint(checkpoint),
  };
}

/** Short, bounded prompt hint about the resumed step (untrusted data). */
export function turnCheckpointHint(
  checkpoint: PockyTurnCheckpoint | null | undefined,
  maxChars = 300,
): string | null {
  const parsed = readTurnCheckpoint(checkpoint);
  if (!parsed) return null;
  const pending = parsed.pendingStep ?? parsed.steps[parsed.completed] ?? "";
  if (!pending) return null;
  const position = Math.min(parsed.steps.length, parsed.completed + 1);
  const text = `Resuming unfinished task: step ${position}/${parsed.steps.length} - ${pending}`;
  return text.slice(0, Math.max(1, maxChars));
}
