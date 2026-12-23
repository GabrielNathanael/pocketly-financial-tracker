/**
 * Pure helpers for Pocky's Gemini model cooldowns (migration 082).
 *
 * Gemini quota is actually per PROJECT, not per user: every user's requests
 * drain the same bucket. pocky_model_limits is stored per user only because a
 * cooldown write is attributed to the user whose request hit the 429 (and RLS
 * scopes it), so a row is a LOCAL HINT - "this model answered 429 until X for
 * someone" - never a quota ledger and never an authorization boundary. The
 * runtime is expected to merge hints across users; a missing row for the
 * current user proves nothing about the project's quota. These helpers only
 * validate and bound what one row can say: the shape, the model id and a
 * cooldown clamped to at most 24 hours. It is only ever a hint - it never
 * blocks a model permanently, because the last remaining candidate is always
 * tried.
 *
 * No imports here: this module is unit-tested directly by node --test.
 */

/** Shortest cooldown stored: a burst of requests should still rotate models. */
export const MODEL_LIMIT_MIN_MS = 15_000;
/** Longest cooldown stored: a stale row can never block a model for good. */
export const MODEL_LIMIT_MAX_MS = 24 * 60 * 60 * 1_000;
/** No retry hint at all: one minute, the old process-local default. */
export const MODEL_LIMIT_DEFAULT_MS = 60_000;
/** Stored reason is a short diagnostic, never a full provider body. */
export const MODEL_LIMIT_REASON_MAX = 200;
/** Longest accepted model id (Gemini ids are short: gemini-3.5-flash-lite). */
export const MODEL_LIMIT_MODEL_MAX = 128;

/** Free-tier quota resets at the provider's midnight, which is Pacific. */
const PACIFIC_TIME_ZONE = "America/Los_Angeles";

/** `"retryDelay":"30s"`, `retryDelay: 12.5s`, ... from the 429 detail. */
const RETRY_DELAY_RE = /retryDelay\D{0,8}?(\d+(?:\.\d+)?)\s*s/i;
/** `retry in 30s`, `Please retry in 12.3s`, ... from the 429 message. */
const RETRY_IN_RE = /retry(?:\s+again)?\s+in\s+(\d+(?:\.\d+)?)\s*s(?:ec(?:onds?)?)?/i;
/**
 * The quota that only refills the next day: the body must really name a daily
 * quota (RPD / "requests per day", also the provider's "PerDay" quota ids).
 * A bare "daily" or "per minute" is NOT enough - a per-minute 429 deserves a
 * short retry, not a wait until midnight.
 */
const DAILY_QUOTA_RE = /\b(?:rpd|requests?\s+per[\s_-]?day|per[\s_-]?day)\b/i;
/** A per-minute quota: its cooldown is never stretched to the daily reset. */
const PER_MINUTE_QUOTA_RE = /\b(?:rpm|requests?\s+per[\s_-]?minute|per[\s_-]?minute)\b/i;

/** UUID shape check (lenient on version bits: ids are opaque here). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Gemini model ids: letters/digits plus . _ : - (e.g. gemini-3.5-flash-lite). */
const MODEL_ID_RE = /^[a-z0-9][a-z0-9._:-]*$/i;
/** Stored timestamps must be ISO 8601, not any Date.parse-able prose. */
const ISO_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/** Wall-clock parts of `instant` in `timeZone` (numeric fields only). */
function zonedParts(
  instant: number,
  timeZone: string,
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(new Date(instant));
  const read = (type: string): number =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    // Some engines print midnight as "24" with hour12: false.
    hour: read("hour") % 24,
    minute: read("minute"),
    second: read("second"),
  };
}

/** Offset of `timeZone` at `instant`: local wall clock minus UTC. */
function zoneOffsetMs(instant: number, timeZone: string): number {
  const parts = zonedParts(instant, timeZone);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  // Compare at second precision: asUtc has no milliseconds.
  return asUtc - Math.floor(instant / 1_000) * 1_000;
}

/**
 * Milliseconds until the next midnight in Pacific time (the Gemini free-tier
 * daily reset), computed with Intl so DST is handled without a dependency.
 */
export function msUntilNextPacificMidnight(now: number = Date.now()): number {
  const at = Number.isFinite(now) ? now : Date.now();
  const today = zonedParts(at, PACIFIC_TIME_ZONE);
  const nextMidnightAsUtc = Date.UTC(today.year, today.month - 1, today.day + 1, 0, 0, 0);
  // First guess with the offset at `now`, then re-read the offset at the
  // candidate: a DST change between now and midnight shifts it by an hour.
  const guess = nextMidnightAsUtc - zoneOffsetMs(at, PACIFIC_TIME_ZONE);
  const target = nextMidnightAsUtc - zoneOffsetMs(guess, PACIFIC_TIME_ZONE);
  return target - at;
}

/**
 * How long a model that answered 429 should be skipped.
 *
 * - a daily-quota hint ("per day", "RPD", the provider's "PerDay" ids) waits
 *   until the next Pacific midnight, even when a short retryDelay is also
 *   present - retrying a daily quota in 30s is pointless;
 * - a per-minute hint (RPM / "per minute") is kept short: at most one minute,
 *   never the daily reset;
 * - otherwise a parsed retryDelay ("30s", "retry in 12.3s") plus a small
 *   jitter so concurrent requests do not retry in lockstep;
 * - otherwise one minute.
 *
 * Always clamped to [15s, 24h]: a model is never blocked for long and the last
 * candidate is never skipped (see isModelSkippable).
 */
export function rateLimitRetryMs(
  errorText: string,
  now: number = Date.now(),
  random: () => number = Math.random,
): number {
  const at = Number.isFinite(now) ? now : Date.now();
  const text = typeof errorText === "string" ? errorText : "";
  let delayMs = MODEL_LIMIT_DEFAULT_MS;

  if (DAILY_QUOTA_RE.test(text)) {
    delayMs = msUntilNextPacificMidnight(at);
  } else {
    const match = RETRY_DELAY_RE.exec(text) ?? RETRY_IN_RE.exec(text);
    if (match) {
      const seconds = Number(match[1]);
      if (Number.isFinite(seconds) && seconds >= 0) {
        // Small jitter: at most one extra second.
        delayMs = seconds * 1_000 + Math.round(random() * 1_000);
      }
    }
    // A per-minute quota refills within a minute: never stretch its cooldown
    // to a long retry hint (that would only skip a healthy model).
    if (PER_MINUTE_QUOTA_RE.test(text)) {
      delayMs = Math.min(delayMs, MODEL_LIMIT_DEFAULT_MS);
    }
  }

  return Math.min(MODEL_LIMIT_MAX_MS, Math.max(MODEL_LIMIT_MIN_MS, Math.round(delayMs)));
}

/**
 * Whether a model with cooldown `until` may be dropped from the chain.
 *
 * `remainingModels` is how many candidates are still in the chain, including
 * this one. It is never skippable when that would leave zero: trying a
 * cooling-down model is better than making no request at all.
 */
export function isModelSkippable(
  model: string,
  until: number | null | undefined,
  now: number,
  remainingModels: number,
): boolean {
  if (!model) return false;
  if (typeof until !== "number" || !Number.isFinite(until) || until <= now) return false;
  if (!Number.isFinite(remainingModels) || remainingModels <= 1) return false;
  return true;
}

/** One validated row of pocky_model_limits, as the runtime consumes it. */
export interface ModelLimitRow {
  model: string;
  /** Epoch ms of exhausted_until. */
  until: number;
  reason: string | null;
}

/**
 * Validate one row read from pocky_model_limits (or any similarly shaped
 * value): uuid ids when present, a bounded model id, an ISO timestamp and a
 * capped reason. Returns null for anything malformed - a bad row is ignored,
 * never trusted.
 *
 * Shape only: the returned row says nothing about its owner (user_id is not
 * even kept) or about the project-wide quota. `until` is clamped to the same
 * 24-hour bound the runtime promises, so a stale or tampered far-future row
 * can never pin a model for longer than a day.
 */
export function parseModelLimitRow(value: unknown, now: number = Date.now()): ModelLimitRow | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;

  const id = row.id;
  if (id !== undefined && id !== null && !(typeof id === "string" && UUID_RE.test(id))) {
    return null;
  }
  const userId = row.user_id;
  if (
    userId !== undefined &&
    userId !== null &&
    !(typeof userId === "string" && UUID_RE.test(userId))
  ) {
    return null;
  }

  const model = typeof row.model === "string" ? row.model.trim() : "";
  if (!model || model.length > MODEL_LIMIT_MODEL_MAX || !MODEL_ID_RE.test(model)) return null;

  const rawUntil = row.exhausted_until ?? row.until;
  let until = Number.NaN;
  if (typeof rawUntil === "string" && ISO_TIMESTAMP_RE.test(rawUntil)) {
    until = Date.parse(rawUntil);
  } else if (typeof rawUntil === "number") {
    until = rawUntil;
  }
  if (!Number.isFinite(until)) return null;
  const at = Number.isFinite(now) ? now : Date.now();
  until = Math.min(until, at + MODEL_LIMIT_MAX_MS);

  const rawReason = typeof row.reason === "string" ? row.reason.trim() : "";
  const reason = rawReason ? rawReason.slice(0, MODEL_LIMIT_REASON_MAX) : null;

  return { model, until, reason };
}

/**
 * A short, stored diagnostic from a provider error body: whitespace collapsed,
 * credential-looking fragments redacted and capped. Null when there is
 * nothing to store. It is a diagnostic only - callers must not present it as a
 * project-wide quota state.
 */
export function modelLimitReason(errorText: string): string | null {
  const text = String(errorText ?? "")
    .replace(/\bAIza[0-9A-Za-z_-]{10,}\b/g, "[redacted-key]")
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, "[redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._-]{8,}/gi, "Bearer [redacted]")
    .replace(
      /\b(api[_-]?key|token|secret|password|passwd|authorization)\s*[=:]\s*\S+/gi,
      (_match, key: string) => `${key}=[redacted]`,
    )
    .replace(/\bkey=[^&\s"']+/gi, "key=[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  return text ? text.slice(0, MODEL_LIMIT_REASON_MAX) : null;
}
