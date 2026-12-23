import test from "node:test";
import assert from "node:assert/strict";
import {
  MODEL_LIMIT_DEFAULT_MS,
  MODEL_LIMIT_MAX_MS,
  MODEL_LIMIT_MIN_MS,
  MODEL_LIMIT_REASON_MAX,
  isModelSkippable,
  modelLimitReason,
  msUntilNextPacificMidnight,
  parseModelLimitRow,
  rateLimitRetryMs,
} from "../src/lib/pocky/ai/model-limits.ts";
import {
  applyModelLimitHints,
  availableModels,
  clearModelExhausted,
  drainModelLimitEvents,
  isModelExhausted,
  markModelExhausted,
} from "../src/lib/ocr/gemini.ts";

const NO_JITTER = () => 0;
const HOUR_MS = 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// rateLimitRetryMs: retryDelay parsing
// ---------------------------------------------------------------------------

test("retryDelay in seconds is honored, with jitter", () => {
  const now = Date.parse("2026-06-15T12:00:00.000Z");
  const body = '{"error":{"code":429,"details":[{"retryDelay":"30s"}]}}';
  assert.equal(rateLimitRetryMs(body, now, NO_JITTER), 30_000);
  // Jitter is at most one extra second.
  assert.equal(rateLimitRetryMs(body, now, () => 0.5), 30_500);
  assert.equal(rateLimitRetryMs(body, now, () => 1), 31_000);
});

test("retryDelay accepts decimals and the retry-in prose form", () => {
  const now = Date.parse("2026-06-15T12:00:00.000Z");
  assert.equal(rateLimitRetryMs('"retryDelay": "32.5s"', now, NO_JITTER), 32_500);
  assert.equal(rateLimitRetryMs("Please retry in 22.3s", now, NO_JITTER), 22_300);
  assert.equal(rateLimitRetryMs("retry again in 45s", now, NO_JITTER), 45_000);
});

test("a missing retry hint defaults to one minute", () => {
  const now = Date.parse("2026-06-15T12:00:00.000Z");
  assert.equal(rateLimitRetryMs("", now, NO_JITTER), 60_000);
  assert.equal(rateLimitRetryMs("RESOURCE_EXHAUSTED", now, NO_JITTER), 60_000);
  assert.equal(rateLimitRetryMs(undefined, now, NO_JITTER), 60_000);
});

// ---------------------------------------------------------------------------
// rateLimitRetryMs: daily quota -> next midnight Pacific
// ---------------------------------------------------------------------------

test("a daily quota waits until the next midnight Pacific (summer, PDT)", () => {
  const now = Date.parse("2026-06-15T12:00:00.000Z"); // 05:00 PDT
  assert.equal(msUntilNextPacificMidnight(now), 19 * HOUR_MS);
  assert.equal(
    rateLimitRetryMs("Quota exceeded: requests per day", now, NO_JITTER),
    19 * HOUR_MS,
  );
});

test("a daily quota waits until the next midnight Pacific (winter, PST)", () => {
  const now = Date.parse("2026-01-15T12:00:00.000Z"); // 04:00 PST
  assert.equal(msUntilNextPacificMidnight(now), 20 * HOUR_MS);
  assert.equal(rateLimitRetryMs("RPD limit hit", now, NO_JITTER), 20 * HOUR_MS);
});

test("the daily reset follows DST (spring forward)", () => {
  // 2026-03-08T08:00Z is exactly midnight PST on the spring-forward day.
  const now = Date.parse("2026-03-08T08:00:00.000Z");
  // The next midnight is PDT: 23 hours later, not 24.
  assert.equal(msUntilNextPacificMidnight(now), 23 * HOUR_MS);
});

test("a daily hint wins over a short retryDelay", () => {
  const now = Date.parse("2026-06-15T12:00:00.000Z");
  const text = 'Quota exceeded per day. {"retryDelay":"30s"}';
  assert.equal(rateLimitRetryMs(text, now, NO_JITTER), 19 * HOUR_MS);
});

// ---------------------------------------------------------------------------
// rateLimitRetryMs: clamping
// ---------------------------------------------------------------------------

test("the delay is clamped to 15s..24h", () => {
  const now = Date.parse("2026-06-15T12:00:00.000Z");
  assert.equal(rateLimitRetryMs('"retryDelay":"1s"', now, NO_JITTER), MODEL_LIMIT_MIN_MS);
  assert.equal(
    rateLimitRetryMs('"retryDelay":"90000s"', now, NO_JITTER),
    MODEL_LIMIT_MAX_MS,
  );
  // A real daily quota 10s before midnight is also clamped up to the floor.
  const nearMidnight = Date.parse("2026-06-16T06:59:50.000Z"); // 23:59:50 PDT
  assert.equal(rateLimitRetryMs("RPD limit", nearMidnight, NO_JITTER), MODEL_LIMIT_MIN_MS);
  // A bare "daily" names no daily quota: it keeps the one-minute default
  // instead of waiting for midnight (only RPD / "per day" means a day).
  assert.equal(rateLimitRetryMs("daily quota", nearMidnight, NO_JITTER), MODEL_LIMIT_DEFAULT_MS);
});

// ---------------------------------------------------------------------------
// isModelSkippable: the last remaining model is never skipped
// ---------------------------------------------------------------------------

test("a cooling model is skippable only while another candidate remains", () => {
  const now = 1_000_000;
  const until = now + 30_000;
  assert.equal(isModelSkippable("model-a", until, now, 2), true);
  assert.equal(isModelSkippable("model-a", until, now, 1), false);
  // Expired / missing / malformed cooldowns never skip.
  assert.equal(isModelSkippable("model-a", until, until, 2), false);
  assert.equal(isModelSkippable("model-a", null, now, 2), false);
  assert.equal(isModelSkippable("model-a", Number.NaN, now, 2), false);
  assert.equal(isModelSkippable("", until, now, 2), false);
});

test("availableModels still keeps every model when all are cooling down", () => {
  const now = Date.now();
  markModelExhausted("skip-a", now);
  markModelExhausted("skip-b", now);
  try {
    assert.deepEqual(availableModels(["skip-a", "skip-b"]), ["skip-a", "skip-b"]);
    assert.deepEqual(availableModels(["skip-a", "fresh"]), ["fresh"]);
    assert.deepEqual(availableModels(["skip-a"]), ["skip-a"]);
  } finally {
    clearModelExhausted("skip-a");
    clearModelExhausted("skip-b");
    drainModelLimitEvents();
  }
});

// ---------------------------------------------------------------------------
// Row validation
// ---------------------------------------------------------------------------

const UUID = "3f0c9a52-1b2c-4d3e-9f10-2a3b4c5d6e7f";

test("a well-formed pocky_model_limits row is parsed", () => {
  const row = parseModelLimitRow({
    id: UUID,
    user_id: UUID,
    model: "gemini-3.5-flash-lite",
    exhausted_until: "2026-06-16T07:00:00.000Z",
    reason: "x".repeat(500),
  });
  assert.ok(row);
  assert.equal(row.model, "gemini-3.5-flash-lite");
  assert.equal(row.until, Date.parse("2026-06-16T07:00:00.000Z"));
  assert.equal(row.reason.length, MODEL_LIMIT_REASON_MAX);
});

test("malformed rows are rejected", () => {
  assert.equal(parseModelLimitRow(null), null);
  assert.equal(parseModelLimitRow([]), null);
  assert.equal(parseModelLimitRow("row"), null);
});

test("row validation checks uuid, model, timestamp and reason", () => {
  const base = { model: "gemma-4-31b-it", exhausted_until: "2026-06-16T07:00:00.000Z" };
  assert.ok(parseModelLimitRow(base));
  assert.equal(parseModelLimitRow({ ...base, id: "not-a-uuid" }), null);
  assert.equal(parseModelLimitRow({ ...base, user_id: "not-a-uuid" }), null);
  assert.equal(parseModelLimitRow({ ...base, model: "" }), null);
  assert.equal(parseModelLimitRow({ ...base, model: "gemini 3" }), null);
  assert.equal(parseModelLimitRow({ ...base, model: "m".repeat(200) }), null);
  assert.equal(parseModelLimitRow({ ...base, exhausted_until: "tomorrow" }), null);
  assert.equal(parseModelLimitRow({ ...base, exhausted_until: "2026-06-16" }), null);
  const noReason = parseModelLimitRow({ ...base, reason: 42 });
  assert.ok(noReason);
  assert.equal(noReason.reason, null);
});

test("numbers are accepted as until (internal hint shape)", () => {
  const row = parseModelLimitRow({ model: "m", until: 123_456 });
  assert.ok(row);
  assert.equal(row.until, 123_456);
});

test("a row is a local hint: shape only, until clamped to 24h", () => {
  const now = Date.parse("2026-06-15T12:00:00.000Z");
  // A far-future (or tampered) timestamp can never pin a model for longer
  // than the documented 24-hour bound.
  const far = parseModelLimitRow(
    { model: "m", exhausted_until: "2030-01-01T00:00:00.000Z" },
    now,
  );
  assert.ok(far);
  assert.equal(far.until, now + MODEL_LIMIT_MAX_MS);
  // A normal future timestamp is kept as-is.
  const soon = parseModelLimitRow(
    { model: "m", exhausted_until: "2026-06-15T12:30:00.000Z" },
    now,
  );
  assert.equal(soon.until, now + 30 * 60 * 1000);
  // The owner is not claimed: user_id is validated but never echoed.
  const owned = parseModelLimitRow({
    model: "m",
    user_id: UUID,
    exhausted_until: "2026-06-15T12:30:00.000Z",
  });
  assert.deepEqual(Object.keys(owned).sort(), ["model", "reason", "until"]);
});

test("stored reasons are redacted and capped", () => {
  assert.equal(modelLimitReason(""), null);
  const reason = modelLimitReason(`boom key=secret123 ${"y".repeat(500)}`);
  assert.ok(reason);
  assert.ok(!reason.includes("secret123"));
  assert.equal(reason.length, MODEL_LIMIT_REASON_MAX);

  const mixed = modelLimitReason(
    "429 sk-live-abcdef123456 Bearer abcdefghijkl token=abc123 AIzaSyA1234567890",
  );
  assert.ok(mixed);
  for (const secret of ["sk-live-abcdef123456", "abcdefghijkl", "abc123", "AIzaSyA1234567890"]) {
    assert.equal(mixed.includes(secret), false, secret);
  }
  assert.ok(mixed.includes("[redacted]"));
});

// ---------------------------------------------------------------------------
// Event drain semantics (gemini.ts)
// ---------------------------------------------------------------------------

test("a 429 drains once as a limited event with its TTL", () => {
  drainModelLimitEvents();
  const now = Date.parse("2026-06-15T12:00:00.000Z");
  markModelExhausted("drain-a", now, '"retryDelay":"30s"');
  const events = drainModelLimitEvents();
  assert.equal(events.length, 1);
  assert.equal(events[0].model, "drain-a");
  assert.equal(events[0].status, "limited");
  // 30s from the error text plus at most one second of jitter.
  assert.ok(events[0].until >= now + 30_000 && events[0].until <= now + 31_000);
  assert.ok(typeof events[0].reason === "string" && events[0].reason.length > 0);
  // A drain clears: nothing is reported twice.
  assert.deepEqual(drainModelLimitEvents(), []);
});

test("a success drains as an ok event that replaces an earlier 429", () => {
  drainModelLimitEvents();
  const now = Date.now();
  markModelExhausted("drain-b", now);
  markModelExhausted("drain-b", now);
  clearModelExhausted("drain-b");
  assert.deepEqual(drainModelLimitEvents(), [{ model: "drain-b", status: "ok" }]);
  markModelExhausted("drain-b", now);
  assert.deepEqual(drainModelLimitEvents().map((event) => event.status), ["limited"]);
});

test("repeated 429s for one model are deduped to the latest event", () => {
  drainModelLimitEvents();
  const now = Date.now();
  markModelExhausted("drain-c", now);
  markModelExhausted("drain-c", now + 5_000);
  const events = drainModelLimitEvents();
  assert.equal(events.length, 1);
  assert.equal(events[0].status, "limited");
  assert.equal(events[0].until, now + 5_000 + 60_000);
});

test("hints from the DB merge into the cooldown map without shortening it", () => {
  drainModelLimitEvents();
  const now = Date.now();
  try {
    applyModelLimitHints([{ model: "hint-a", until: now + 120_000 }]);
    assert.equal(isModelExhausted("hint-a", now), true);
    assert.deepEqual(availableModels(["hint-a", "hint-fresh"]), ["hint-fresh"]);
    // A shorter hint never shortens the existing cooldown.
    applyModelLimitHints([{ model: "hint-a", until: now + 1_000 }]);
    assert.equal(isModelExhausted("hint-a", now + 2_000), true);
    // Malformed hints are ignored.
    applyModelLimitHints([{ model: "", until: now + 5_000 }, { model: "hint-b", until: Number.NaN }]);
    assert.equal(isModelExhausted("hint-b", now), false);
    // Expired hints do not skip.
    assert.equal(isModelExhausted("hint-a", now + 121_000), false);
  } finally {
    clearModelExhausted("hint-a");
    drainModelLimitEvents();
  }
});
