import test from "node:test";
import assert from "node:assert/strict";
import {
  advanceTurnCheckpoint,
  clearTurnCheckpoint,
  decodeTurnState,
  encodeTurnState,
  hasTurnCheckpoint,
  isResumeMessage,
  POCKY_CHECKPOINT_ERROR_MAX,
  POCKY_CHECKPOINT_STEPS_MAX,
  POCKY_CHECKPOINT_STEP_MAX,
  POCKY_TURN_STATE_CHECKPOINT_TTL_MS,
  POCKY_TURN_STATE_TTL_MS,
  POCKY_TURN_STATE_VERSION,
  readTurnCheckpoint,
  readTurnStateText,
  resumeTurnCheckpoint,
  shouldKeepTurnState,
  checkpointStepCommands,
  turnCheckpointHint,
  turnStateExpiresAtFor,
  turnStateTtlMs,
  writeTurnCheckpoint,
} from "../src/lib/pocky/ai/turn-state.ts";

const NOW = Date.parse("2026-01-01T10:00:00.000Z");

function state(overrides = {}) {
  return {
    intent: "transfer",
    slots: { text: "transfer ke mandiri", domain: "ledger" },
    draftMessageId: null,
    expiresAt: new Date(NOW + 60_000).toISOString(),
    queue: [],
    ...overrides,
  };
}

function familyOf(text) {
  const normalized = text.toLowerCase().trim();
  if (/^(transfer|pindah)/.test(normalized)) return "transfer";
  if (/^(catat|record)/.test(normalized)) return "transaction";
  return null;
}

test("write: bounded steps (max 3, deduped, capped) and a 24h expiry", () => {
  const written = writeTurnCheckpoint(state(), {
    steps: ["a", "a", "b", "c", "d"],
    pendingStep: "b",
  }, NOW);
  assert.ok(written.checkpoint);
  assert.equal(written.checkpoint.steps.length, POCKY_CHECKPOINT_STEPS_MAX);
  assert.deepEqual(written.checkpoint.steps, ["a", "b", "c"]);
  assert.equal(written.checkpoint.completed, 0);
  assert.equal(written.checkpoint.pendingStep, "b");
  assert.equal(written.checkpoint.savedAt, new Date(NOW).toISOString());
  assert.equal(
    Date.parse(written.expiresAt) - NOW,
    POCKY_TURN_STATE_CHECKPOINT_TTL_MS,
  );

  const long = writeTurnCheckpoint(state(), { steps: ["x".repeat(500)] }, NOW);
  assert.equal(Array.from(long.checkpoint.steps[0]).length, POCKY_CHECKPOINT_STEP_MAX);
});

test("write: no steps or an already-finished plan clears the checkpoint", () => {
  const withCheckpoint = writeTurnCheckpoint(state(), { steps: ["a", "b"] }, NOW);
  assert.ok(hasTurnCheckpoint(withCheckpoint));

  const empty = writeTurnCheckpoint(withCheckpoint, { steps: [] }, NOW);
  assert.equal(hasTurnCheckpoint(empty), false);

  const done = writeTurnCheckpoint(withCheckpoint, { steps: ["a"], completed: 1 }, NOW);
  assert.equal(hasTurnCheckpoint(done), false);
});

test("write: completed is clamped and pending falls back to the next step", () => {
  const written = writeTurnCheckpoint(state(), { steps: ["a", "b", "c"], completed: 99 }, NOW);
  assert.equal(hasTurnCheckpoint(written), false);

  const second = writeTurnCheckpoint(state(), { steps: ["a", "b", "c"], completed: 1 }, NOW);
  assert.equal(second.checkpoint.completed, 1);
  assert.equal(second.checkpoint.pendingStep, "b");
});

test("advance: moves the pending step, refreshes TTL, then reports done", () => {
  const written = writeTurnCheckpoint(state(), { steps: ["a", "b"] }, NOW);
  const first = advanceTurnCheckpoint(written, { confirmed: 1, draftMessageId: "m-1" }, NOW);
  assert.ok(first);
  assert.equal(first.done, false);
  assert.equal(first.state.checkpoint.completed, 1);
  assert.equal(first.state.checkpoint.pendingStep, "b");
  assert.equal(first.state.checkpoint.draftMessageId, "m-1");

  const second = advanceTurnCheckpoint(first.state, { confirmed: 1 }, NOW);
  assert.ok(second);
  assert.equal(second.done, true);
  assert.equal(hasTurnCheckpoint(second.state), false);

  // No checkpoint: nothing to advance.
  assert.equal(advanceTurnCheckpoint(state(), {}, NOW), null);
});

test("advance: step identity decides, never a blind count", () => {
  const written = writeTurnCheckpoint(state(), { steps: ["a", "b", "c"] }, NOW);

  // Confirming a later card must not claim the steps before it.
  const later = advanceTurnCheckpoint(written, { step: "c" }, NOW);
  assert.ok(later);
  assert.equal(later.done, false);
  assert.equal(later.state.checkpoint.completed, 0);
  assert.equal(later.state.checkpoint.pendingStep, "a");

  // The next step by identity advances exactly one step.
  const first = advanceTurnCheckpoint(written, { step: "a" }, NOW);
  assert.ok(first);
  assert.equal(first.state.checkpoint.completed, 1);
  assert.equal(first.state.checkpoint.pendingStep, "b");

  // Confirming an already-done step never moves backwards.
  const again = advanceTurnCheckpoint(first.state, { step: "a" }, NOW);
  assert.ok(again);
  assert.equal(again.state.checkpoint.completed, 1);
  assert.equal(again.state.checkpoint.pendingStep, "b");

  // The pending draft's message id is the other identity: only that id matches.
  const withDraft = writeTurnCheckpoint(
    state(),
    { steps: ["a", "b", "c"], draftMessageId: "m-b" },
    NOW,
  );
  const byMessage = advanceTurnCheckpoint(withDraft, { confirmedMessageId: "m-b" }, NOW);
  assert.ok(byMessage);
  assert.equal(byMessage.state.checkpoint.completed, 1);
  assert.equal(byMessage.state.checkpoint.pendingStep, "b");

  const foreign = advanceTurnCheckpoint(withDraft, { confirmedMessageId: "m-z" }, NOW);
  assert.ok(foreign);
  assert.equal(foreign.state.checkpoint.completed, 0);
  assert.equal(foreign.state.checkpoint.pendingStep, "a");
  // A foreign card never clears the pending draft link.
  assert.equal(foreign.state.checkpoint.draftMessageId, "m-b");

  // The legacy count is a "something happened" flag, not an offset.
  const counted = advanceTurnCheckpoint(written, { confirmed: 5 }, NOW);
  assert.ok(counted);
  assert.equal(counted.state.checkpoint.completed, 1);
  assert.equal(counted.state.checkpoint.pendingStep, "b");

  const none = advanceTurnCheckpoint(written, { confirmed: 0, lastError: "x" }, NOW);
  assert.ok(none);
  assert.equal(none.state.checkpoint.completed, 0);
  assert.equal(none.state.checkpoint.lastError, "x");
});

test("clear removes the checkpoint and returns to the 15-minute TTL", () => {
  const written = writeTurnCheckpoint(state(), { steps: ["a"] }, NOW);
  const cleared = clearTurnCheckpoint(written, NOW);
  assert.equal(hasTurnCheckpoint(cleared), false);
  assert.equal(Date.parse(cleared.expiresAt) - NOW, POCKY_TURN_STATE_TTL_MS);
});

test("expiry differs: checkpoint rows live 24h, plain rows 15 minutes", () => {
  const plain = state();
  const checkpointed = writeTurnCheckpoint(plain, { steps: ["a"] }, NOW);
  assert.equal(turnStateTtlMs(plain), POCKY_TURN_STATE_TTL_MS);
  assert.equal(turnStateTtlMs(checkpointed), POCKY_TURN_STATE_CHECKPOINT_TTL_MS);
  assert.equal(
    Date.parse(turnStateExpiresAtFor(plain, NOW)) - NOW,
    POCKY_TURN_STATE_TTL_MS,
  );
  assert.equal(
    Date.parse(turnStateExpiresAtFor(checkpointed, NOW)) - NOW,
    POCKY_TURN_STATE_CHECKPOINT_TTL_MS,
  );
});

test("roundtrip: v3 keeps the checkpoint, v1/v2 rows still decode", () => {
  const original = writeTurnCheckpoint(
    state({ queue: [{ intent: "budget", text: "buat budget makan 1jt" }] }),
    { steps: ["a", "b"], completed: 1, draftMessageId: "draft-2" },
    NOW,
  );
  const encoded = encodeTurnState(original, NOW);
  assert.equal(encoded.version, POCKY_TURN_STATE_VERSION);
  assert.equal(encoded.checkpoint.steps.length, 2);

  const decoded = decodeTurnState({ slots: encoded, expiresAt: original.expiresAt });
  assert.ok(decoded);
  assert.equal(decoded.checkpoint.completed, 1);
  assert.equal(decoded.checkpoint.pendingStep, "b");
  assert.equal(decoded.checkpoint.draftMessageId, "draft-2");
  assert.equal(decoded.queue.length, 1);

  // v2 (queue, no checkpoint) and the legacy v1 { text, domain } shape.
  const v2 = decodeTurnState({
    slots: { version: 2, active: { text: "transfer", intent: "transfer" }, queue: [] },
  });
  assert.ok(v2);
  assert.equal(hasTurnCheckpoint(v2), false);
  const v1 = decodeTurnState({
    slots: { text: "transfer ke mandiri", domain: "ledger" },
    intent: "transfer",
  });
  assert.ok(v1);
  assert.equal(readTurnStateText(v1), "transfer ke mandiri");
  assert.equal(hasTurnCheckpoint(v1), false);
});

test("decode drops a malformed checkpoint instead of a half-valid plan", () => {
  const base = {
    version: POCKY_TURN_STATE_VERSION,
    active: { text: "transfer", intent: "transfer" },
    queue: [],
  };
  for (const checkpoint of [
    "nope",
    { steps: [] },
    { steps: "a" },
    { steps: [1, 2, 3] },
  ]) {
    const decoded = decodeTurnState({ slots: { ...base, checkpoint } });
    assert.ok(decoded);
    assert.equal(hasTurnCheckpoint(decoded), false);
  }

  // Tampered values are sanitized, never trusted.
  const tampered = readTurnCheckpoint({
    steps: ["a", "b"],
    completed: 99,
    pendingStep: 42,
    draftMessageId: "d".repeat(500),
    lastError: "e".repeat(500),
    savedAt: "not-a-date",
  });
  assert.ok(tampered);
  assert.equal(tampered.completed, 2);
  assert.equal(tampered.pendingStep, null); // steps[2] does not exist
  assert.equal(Array.from(tampered.draftMessageId).length, 64);
  assert.equal(Array.from(tampered.lastError).length, POCKY_CHECKPOINT_ERROR_MAX);
});

test("resume words are recognized as whole messages only", () => {
  for (const text of [
    "lanjut",
    "Lanjutkan!",
    "lanjutin",
    "teruskan",
    "continue",
    "go on",
    "lanjut ya",
    "next step",
    "resume tugas",
  ]) {
    assert.equal(isResumeMessage(text), true, text);
  }
  for (const text of [
    "",
    "lanjutin transaksi kopi",
    "terus gimana dong",
    "makasih",
    "continue with the budget",
  ]) {
    assert.equal(isResumeMessage(text), false, text);
  }
});

test("resume promotes the pending step into the active task", () => {
  const checkpointed = writeTurnCheckpoint(
    state({ slots: { text: "transfer lama", domain: "ledger" } }),
    { steps: ["buat budget makan 1jt", "catat kopi 25rb"], completed: 1 },
    NOW,
  );
  const resumed = resumeTurnCheckpoint(checkpointed, { familyOf }, NOW);
  assert.ok(resumed);
  // A recognizable action family replaces the old command text.
  assert.equal(readTurnStateText(resumed.state), "catat kopi 25rb");
  assert.equal(resumed.state.intent, "transaction");
  assert.equal(
    Date.parse(resumed.state.expiresAt) - NOW,
    POCKY_TURN_STATE_CHECKPOINT_TTL_MS,
  );
  assert.ok(resumed.hint.includes("2/2"));
  assert.ok(resumed.hint.includes("catat kopi 25rb"));

  // Unrecognized step: merged with the current command instead of replacing.
  const merged = resumeTurnCheckpoint(
    writeTurnCheckpoint(state({ slots: { text: "transfer" } }), { steps: ["ke bca"] }, NOW),
    { familyOf },
    NOW,
  );
  assert.ok(merged);
  assert.equal(readTurnStateText(merged.state), "transfer ke bca");

  // Without a checkpoint there is nothing to resume.
  assert.equal(resumeTurnCheckpoint(state(), { familyOf }, NOW), null);
});

test("hint is short, bounded and says nothing when the plan is empty", () => {
  assert.equal(turnCheckpointHint(null), null);
  const checkpoint = { steps: ["a", "b"], completed: 0, pendingStep: "a", draftMessageId: null, lastError: null, savedAt: new Date(NOW).toISOString() };
  const hint = turnCheckpointHint(checkpoint);
  assert.ok(hint.includes("1/2"));
  assert.ok(hint.length <= 300);
  const long = turnCheckpointHint(
    { ...checkpoint, pendingStep: "x".repeat(500) },
    40,
  );
  assert.equal(Array.from(long).length, 40);
});

test("checkpoint steps are resumable commands, never card labels", () => {
  // One card: the original command.
  assert.deepEqual(
    checkpointStepCommands({ cardCount: 1, clauses: ["catat kopi 25rb"], fallback: "catat kopi 25rb" }),
    ["catat kopi 25rb"],
  );
  // Several cards of a sequential message: its clauses, one command each.
  assert.deepEqual(
    checkpointStepCommands({
      cardCount: 2,
      clauses: ["catat kopi 25rb", "transfer 100rb ke bca"],
      fallback: "catat kopi 25rb lalu transfer 100rb ke bca",
    }),
    ["catat kopi 25rb", "transfer 100rb ke bca"],
  );
  // Clauses that do not line up with the cards: the whole command, no invention.
  assert.deepEqual(
    checkpointStepCommands({
      cardCount: 2,
      clauses: ["catat kopi 25rb"],
      fallback: "catat kopi 25rb lalu transfer",
    }),
    ["catat kopi 25rb lalu transfer"],
  );
  assert.deepEqual(
    checkpointStepCommands({ cardCount: 0, clauses: [], fallback: "x" }),
    [],
  );
});

test("unfinished work keeps its turn state, a finished turn does not", () => {
  assert.equal(shouldKeepTurnState(null), false);
  assert.equal(shouldKeepTurnState(state()), false);
  assert.equal(shouldKeepTurnState(state({ draftMessageId: "msg-1" })), true);
  assert.equal(
    shouldKeepTurnState(state({ queue: [{ intent: "budget", text: "buat budget makan" }] })),
    true,
  );
  assert.equal(
    shouldKeepTurnState(
      writeTurnCheckpoint(state(), { steps: ["catat kopi 25rb"] }, NOW),
    ),
    true,
  );
});
