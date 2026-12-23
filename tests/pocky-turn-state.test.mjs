import test from "node:test";
import assert from "node:assert/strict";
import {
  advanceTurnQueue,
  decodeTurnState,
  encodeTurnState,
  enqueueTurnTask,
  hasContinuationTokens,
  isContinuationMessage,
  isPendingCardReply,
  isTurnStateCancelMessage,
  isTurnStateExpired,
  mergeContinuationText,
  POCKY_TURN_STATE_QUEUE_MAX,
  POCKY_TURN_STATE_TEXT_MAX,
  POCKY_TURN_STATE_TTL_MS,
  POCKY_TURN_STATE_VERSION,
  readTurnStateDomain,
  readTurnStateText,
  resolvePendingCardTarget,
  turnStateExpiresAt,
  turnStateQueueNote,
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
    queue: [],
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
  // The cap drops the OLDER text: the follow-up just typed survives whole.
  const newest = "b".repeat(500);
  const capped = mergeContinuationText("a".repeat(900), newest);
  assert.equal(capped.length, POCKY_TURN_STATE_TEXT_MAX);
  assert.ok(capped.endsWith(newest));
  assert.ok(capped.startsWith("aaa"));
  // A follow-up longer than the cap is itself capped, never dropped.
  const longNewest = mergeContinuationText("transfer", "c".repeat(2_000));
  assert.equal(longNewest.length, POCKY_TURN_STATE_TEXT_MAX);
  assert.equal(longNewest, "c".repeat(POCKY_TURN_STATE_TEXT_MAX));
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

// ---------------------------------------------------------------------------
// Versioned shape: legacy read, roundtrip, enqueue, advance, cancel
// ---------------------------------------------------------------------------

test("legacy { text, domain } row reads as one active task with no queue", () => {
  const decoded = decodeTurnState({
    slots: { text: "transfer ke mandiri", domain: "ledger" },
    intent: "transfer",
    draftMessageId: "draft-1",
    expiresAt: FUTURE,
  });
  assert.ok(decoded);
  assert.equal(decoded.intent, "transfer");
  assert.equal(readTurnStateText(decoded), "transfer ke mandiri");
  assert.equal(readTurnStateDomain(decoded), "ledger");
  assert.equal(decoded.draftMessageId, "draft-1");
  assert.equal(decoded.expiresAt, FUTURE);
  assert.deepEqual(decoded.queue, []);
});

test("legacy row without text or intent decodes to nothing", () => {
  assert.equal(decodeTurnState({ slots: {}, intent: null }), null);
  assert.equal(decodeTurnState({ slots: "not-an-object" }), null);
});

test("v2 roundtrip keeps the active task, its draft and the FIFO queue", () => {
  const original = state({
    draftMessageId: "draft-9",
    queue: [
      { intent: "budget", text: "buat budget makan 1jt" },
      { intent: "transaction", text: "catat kopi 25rb" },
    ],
  });
  const encoded = encodeTurnState(original, NOW);
  assert.equal(encoded.version, POCKY_TURN_STATE_VERSION);
  assert.equal(encoded.active.text, "transfer ke mandiri");
  assert.equal(encoded.updatedAt, new Date(NOW).toISOString());
  assert.equal(encoded.queue.length, 2);

  const decoded = decodeTurnState({
    slots: encoded,
    intent: "ignored-legacy-column",
    expiresAt: FUTURE,
  });
  assert.ok(decoded);
  assert.equal(readTurnStateText(decoded), "transfer ke mandiri");
  assert.equal(readTurnStateDomain(decoded), "ledger");
  assert.equal(decoded.draftMessageId, "draft-9");
  assert.deepEqual(
    decoded.queue.map((entry) => entry.text),
    ["buat budget makan 1jt", "catat kopi 25rb"],
  );
});

test("v2 row without an active task promotes the queue head", () => {
  const decoded = decodeTurnState({
    slots: {
      version: POCKY_TURN_STATE_VERSION,
      active: null,
      queue: [
        { intent: "goal", text: "buat goal liburan 5jt" },
        { intent: "budget", text: "buat budget makan 1jt" },
      ],
    },
  });
  assert.ok(decoded);
  assert.equal(readTurnStateText(decoded), "buat goal liburan 5jt");
  assert.equal(decoded.intent, "goal");
  assert.equal(decoded.queue.length, 1);
});

test("v2 decode drops tampered queue entries and caps the count", () => {
  const decoded = decodeTurnState({
    slots: {
      version: POCKY_TURN_STATE_VERSION,
      active: { intent: "transfer", text: "transfer", slots: {} },
      queue: [
        "nope",
        null,
        { text: "" },
        { text: 42 },
        { intent: 7, text: "  satu  " },
        { text: "dua" },
        { text: "tiga" },
        { text: "empat" },
      ],
    },
  });
  assert.ok(decoded);
  assert.equal(decoded.queue.length, POCKY_TURN_STATE_QUEUE_MAX);
  assert.deepEqual(
    decoded.queue.map((entry) => entry.text),
    ["satu", "dua", "tiga"],
  );
  // A non-string intent is dropped, never coerced.
  assert.equal(decoded.queue[0].intent, null);
});

test("enqueue appends, dedupes and never replaces a full queue", () => {
  const first = enqueueTurnTask(state(), { intent: "budget", text: "buat budget makan 1jt" });
  assert.equal(first.outcome, "queued");
  assert.equal(first.state.queue.length, 1);

  // Same text as the active task (or already queued) is not stacked.
  assert.equal(
    enqueueTurnTask(first.state, { text: "transfer ke mandiri" }).outcome,
    "duplicate",
  );
  assert.equal(
    enqueueTurnTask(first.state, { text: "buat budget makan 1jt" }).outcome,
    "duplicate",
  );

  let full = first.state;
  full = enqueueTurnTask(full, { text: "dua" }).state;
  full = enqueueTurnTask(full, { text: "tiga" }).state;
  assert.equal(full.queue.length, POCKY_TURN_STATE_QUEUE_MAX);

  const rejected = enqueueTurnTask(full, { text: "empat" });
  assert.equal(rejected.outcome, "full");
  assert.equal(rejected.state, full); // same reference: nothing was replaced
  assert.deepEqual(
    rejected.state.queue.map((entry) => entry.text),
    ["buat budget makan 1jt", "dua", "tiga"],
  );
});

test("advance promotes the FIFO head, resets the draft and keeps expiry fresh", () => {
  const running = state({
    draftMessageId: "draft-1",
    queue: [
      { intent: "budget", text: "buat budget makan 1jt" },
      { intent: "goal", text: "buat goal liburan 5jt" },
    ],
  });
  const first = advanceTurnQueue(running, NOW);
  assert.ok(first);
  assert.equal(readTurnStateText(first), "buat budget makan 1jt");
  assert.equal(first.intent, "budget");
  assert.equal(first.draftMessageId, null);
  assert.equal(first.expiresAt, turnStateExpiresAt(NOW));
  assert.deepEqual(first.queue.map((entry) => entry.text), ["buat goal liburan 5jt"]);

  const second = advanceTurnQueue(first, NOW);
  assert.ok(second);
  assert.equal(readTurnStateText(second), "buat goal liburan 5jt");
  assert.deepEqual(second.queue, []);

  assert.equal(advanceTurnQueue(second, NOW), null);
  assert.equal(advanceTurnQueue(state(), NOW), null);
});

test("expiry is row-wide: a decoded row with a past expiry is stale", () => {
  const decoded = decodeTurnState({
    slots: { version: 2, active: { text: "transfer" }, queue: [{ text: "budget" }] },
    expiresAt: PAST,
  });
  assert.ok(decoded);
  assert.equal(isTurnStateExpired(decoded, NOW), true);
  assert.equal(isTurnStateExpired({ ...decoded, expiresAt: FUTURE }, NOW), false);
});

test("cancel recognises explicit task cancels, never the chat undo", () => {
  for (const text of [
    "batal tugas",
    "batalkan tugas ini",
    "gak jadi",
    "nggak jadi ya",
    "never mind",
    "lupakan",
  ]) {
    assert.equal(isTurnStateCancelMessage(text), true, text);
  }
  for (const text of [
    "batalkan",
    "batalkan transaksi kopi",
    "undo",
    "hapus yang ini",
    "buat budget makan",
  ]) {
    assert.equal(isTurnStateCancelMessage(text), false, text);
  }
});

test("queue note is a count only: the waiting texts never leak", () => {
  assert.equal(turnStateQueueNote(null), null);
  assert.equal(turnStateQueueNote(state()), null);
  const one = turnStateQueueNote(state({ queue: [{ intent: "budget", text: "rahasia satu" }] }));
  assert.equal(one, "1 more queued task; only the active task is shown.");
  const two = turnStateQueueNote(
    state({
      queue: [
        { intent: "budget", text: "rahasia satu" },
        { intent: "goal", text: "rahasia dua" },
      ],
    }),
  );
  assert.equal(two, "2 more queued tasks; only the active task is shown.");
  assert.equal(one.includes("rahasia"), false);
});

test("a pending card is answered by its buttons, never merged as a command", () => {
  for (const text of ["iya", "oke", "makasih", "thanks ya"]) {
    assert.equal(isPendingCardReply(text), true, text);
  }
  for (const text of ["10rb dari bca", "catat kopi", "batalin tugas"]) {
    assert.equal(isPendingCardReply(text), false, text);
  }
  // With a pending card a short acknowledgment is not a continuation...
  const args = {
    state: state(),
    message: "iya",
    familyOf: () => null,
    now: NOW,
  };
  assert.equal(isContinuationMessage({ ...args, hasPendingCard: false }), true);
  assert.equal(isContinuationMessage({ ...args, hasPendingCard: true }), false);
});

test("a cancel targets the pending card of the task or the quoted bubble", () => {
  assert.equal(resolvePendingCardTarget({ state: null }), null);
  assert.equal(resolvePendingCardTarget({ state: state() }), null);
  // The draft the checkpoint waits on.
  assert.equal(
    resolvePendingCardTarget({ state: state({ checkpoint: { steps: ["a"], completed: 0, pendingStep: "a", draftMessageId: "msg-1", lastError: null, savedAt: new Date(NOW).toISOString() } }) }),
    "msg-1",
  );
  // A quoted pending card wins over the running task.
  assert.equal(
    resolvePendingCardTarget({
      state: state({ draftMessageId: "msg-2" }),
      replyTo: { messageId: "msg-quoted", cardStatus: "pending" },
    }),
    "msg-quoted",
  );
  // A quoted card that already ran is not a cancel target.
  assert.equal(
    resolvePendingCardTarget({
      state: null,
      replyTo: { messageId: "msg-quoted", cardStatus: "confirmed" },
    }),
    null,
  );
});
