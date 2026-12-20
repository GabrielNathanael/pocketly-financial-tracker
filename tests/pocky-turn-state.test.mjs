import test from "node:test";
import assert from "node:assert/strict";
import {
  hasContinuationTokens,
  isContinuationMessage,
  isTurnStateExpired,
  mergeContinuationText,
  POCKY_TURN_STATE_TEXT_MAX,
  POCKY_TURN_STATE_TTL_MS,
  readTurnStateDomain,
  readTurnStateText,
  turnStateExpiresAt,
} from "../src/lib/pocky/ai/turn-state.ts";

const NOW = Date.parse("2026-01-01T10:00:00.000Z");
const FUTURE = new Date(NOW + 60_000).toISOString();
const PAST = new Date(NOW - 60_000).toISOString();

function state(overrides = {}) {
  return {
    intent: "transfer",
    slots: { text: "transfer ke mandiri", domain: "ledger" },
    draftMessageId: null,
    expiresAt: FUTURE,
    ...overrides,
  };
}

/** Tiny stand-in for the orchestrator's verb-family detector. */
function familyOf(text) {
  const normalized = text.toLowerCase().trim();
  if (/^transfer\b/.test(normalized)) return "transfer";
  if (/^catat\b/.test(normalized)) return "transaction";
  return null;
}

test("expiry: a row without expires_at never expires on its own", () => {
  assert.equal(isTurnStateExpired({ expiresAt: null }, NOW), false);
});

test("expiry: past and malformed timestamps are stale, future is not", () => {
  assert.equal(isTurnStateExpired({ expiresAt: PAST }, NOW), true);
  assert.equal(isTurnStateExpired({ expiresAt: FUTURE }, NOW), false);
  assert.equal(isTurnStateExpired({ expiresAt: "not-a-date" }, NOW), true);
  assert.equal(isTurnStateExpired(null, NOW), true);
});

test("expiry helper is TTL-based", () => {
  const at = Date.parse(turnStateExpiresAt(NOW));
  assert.equal(at, NOW + POCKY_TURN_STATE_TTL_MS);
});

test("readTurnStateText ignores empty or non-string slots", () => {
  assert.equal(readTurnStateText(state()), "transfer ke mandiri");
  assert.equal(readTurnStateText(state({ slots: { text: "   " } })), null);
  assert.equal(readTurnStateText(state({ slots: { text: 42 } })), null);
  assert.equal(readTurnStateText(null), null);
});

test("readTurnStateDomain only accepts a known router domain", () => {
  assert.equal(readTurnStateDomain(state()), "ledger");
  assert.equal(readTurnStateDomain(state({ slots: { domain: "nope" } })), null);
  assert.equal(readTurnStateDomain(null), null);
});

test("merge keeps the base command, collapses whitespace and caps length", () => {
  assert.equal(
    mergeContinuationText("transfer ke mandiri", "  10rb dari BCA "),
    "transfer ke mandiri 10rb dari BCA",
  );
  assert.equal(mergeContinuationText("", "10rb"), "10rb");
  assert.equal(mergeContinuationText("transfer", ""), "transfer");
  const capped = mergeContinuationText("a".repeat(900), "b".repeat(500));
  assert.equal(capped.length, POCKY_TURN_STATE_TEXT_MAX);
});

test("slot-ish tokens: amount, currency, date, account preposition, confirmation", () => {
  for (const text of [
    "10rb",
    "Rp 25.000",
    "500 usd",
    "kemarin",
    "dari BCA",
    "ke mandiri",
    "iya",
    "yang kedua",
  ]) {
    assert.equal(hasContinuationTokens(text), true, text);
  }
  for (const text of ["makasih", "makasih ya", "halo pocky", "apa kabar"]) {
    assert.equal(hasContinuationTokens(text), false, text);
  }
});

test("continuation: same-family verb continues, another family does not", () => {
  const args = { state: state(), familyOf, now: NOW };
  assert.equal(isContinuationMessage({ ...args, message: "transfer 10rb" }), true);
  assert.equal(isContinuationMessage({ ...args, message: "catat kopi 25rb" }), false);
});

test("continuation: short slot fragment continues, long or empty text does not", () => {
  const args = { state: state(), familyOf, now: NOW };
  assert.equal(isContinuationMessage({ ...args, message: "10rb dari BCA" }), true);
  assert.equal(isContinuationMessage({ ...args, message: "iya" }), true);
  assert.equal(isContinuationMessage({ ...args, message: "makasih ya" }), false);
  assert.equal(
    isContinuationMessage({
      ...args,
      message: "tolong jelasin kenapa saldo aku kemarin kok aneh banget ya",
    }),
    false,
  );
  assert.equal(isContinuationMessage({ ...args, message: "   " }), false);
});

test("continuation: expired state, missing text or no state never continues", () => {
  assert.equal(
    isContinuationMessage({ state: state({ expiresAt: PAST }), message: "10rb", familyOf, now: NOW }),
    false,
  );
  assert.equal(
    isContinuationMessage({ state: state({ slots: {} }), message: "10rb", familyOf, now: NOW }),
    false,
  );
  assert.equal(isContinuationMessage({ state: null, message: "10rb", familyOf, now: NOW }), false);
});
