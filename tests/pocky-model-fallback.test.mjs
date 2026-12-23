import test from "node:test";
import assert from "node:assert/strict";
import {
  availableModels,
  clearModelExhausted,
  getGeminiModelChain,
  isModelExhausted,
  markModelExhausted,
  retryBackoffMs,
} from "../src/lib/ocr/gemini.ts";

test("the default chain is all flash-lite Gemini models, no Gemma and no legacy 2.5", () => {
  const chain = getGeminiModelChain();
  assert.ok(chain.includes("gemini-3.1-flash-lite"));
  assert.ok(chain.includes("gemini-3.5-flash-lite"));
  // Every default entry speaks native function calling.
  assert.ok(!chain.includes("gemma-4-31b-it"));
  const override = process.env.GEMINI_MODEL?.trim();
  for (const legacy of ["gemini-2.5-flash", "gemini-2.5-flash-lite"]) {
    if (override === legacy) continue;
    assert.ok(!chain.includes(legacy), legacy);
  }
});

test("backoff grows exponentially, keeps jitter and caps at 2s", () => {
  assert.equal(retryBackoffMs(0, () => 0), 125);
  assert.equal(retryBackoffMs(0, () => 1), 250);
  assert.equal(retryBackoffMs(1, () => 1), 500);
  assert.equal(retryBackoffMs(2, () => 1), 1_000);
  assert.equal(retryBackoffMs(3, () => 1), 2_000);
  // Never above the cap, however many attempts already failed.
  assert.equal(retryBackoffMs(10, () => 1), 2_000);
});

test("a 429'd model is skipped until its cooldown elapses", () => {
  markModelExhausted("model-cooldown");
  try {
    assert.equal(isModelExhausted("model-cooldown"), true);
    assert.deepEqual(availableModels(["model-cooldown", "model-fresh"]), ["model-fresh"]);
    // Reading with a clock past the cooldown drops the entry.
    assert.equal(isModelExhausted("model-cooldown", Date.now() + 61_000), false);
    assert.deepEqual(availableModels(["model-cooldown"]), ["model-cooldown"]);
  } finally {
    clearModelExhausted("model-cooldown");
  }
});

test("the last remaining model is never skipped", () => {
  markModelExhausted("model-only");
  try {
    assert.deepEqual(availableModels(["model-only"]), ["model-only"]);
  } finally {
    clearModelExhausted("model-only");
  }
  assert.deepEqual(availableModels(["model-only"]), ["model-only"]);
});

test("clearing an exhausted model puts it back in front", () => {
  markModelExhausted("model-clear");
  assert.deepEqual(availableModels(["model-clear", "model-b"]), ["model-b"]);
  clearModelExhausted("model-clear");
  assert.deepEqual(availableModels(["model-clear", "model-b"]), ["model-clear", "model-b"]);
});
