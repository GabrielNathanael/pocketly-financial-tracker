import test from "node:test";
import assert from "node:assert/strict";
import {
  clampPockyMessage,
  cooldownRemainingMs,
  isDailyLimitReached,
  isOnCooldown,
} from "../src/lib/pocky/ai/limits.ts";
import { POCKY_LIMITS } from "../src/lib/pocky/ai/types.ts";

test("no cooldown without a previous message", () => {
  assert.equal(isOnCooldown(null, 1_000_000), false);
  assert.equal(cooldownRemainingMs(null, 1_000_000), 0);
});

test("cooldown blocks inside the window and releases when it elapses", () => {
  const last = 10_000;
  // The product default is 0 (no inter-message cooldown); pin the helper
  // itself with an explicit window.
  const window = 8_000;
  assert.equal(isOnCooldown(last, last + 1, window), true);
  assert.equal(cooldownRemainingMs(last, last + 1, window), window - 1);

  assert.equal(isOnCooldown(last, last + window - 1, window), true);
  assert.equal(cooldownRemainingMs(last, last + window - 1, window), 1);

  // Exactly at the boundary the cooldown is over.
  assert.equal(isOnCooldown(last, last + window, window), false);
  assert.equal(cooldownRemainingMs(last, last + window, window), 0);

  // And it stays over afterwards.
  assert.equal(isOnCooldown(last, last + 60_000, window), false);
  assert.equal(cooldownRemainingMs(last, last + 60_000, window), 0);
});

test("the default cooldown is off", () => {
  assert.equal(POCKY_LIMITS.cooldownMs, 0);
  assert.equal(isOnCooldown(10_000, 10_001), false);
  assert.equal(cooldownRemainingMs(10_000, 10_001), 0);
});

test("cooldown accepts a custom window", () => {
  assert.equal(isOnCooldown(0, 500, 1_000), true);
  assert.equal(isOnCooldown(0, 1_000, 1_000), false);
  assert.equal(cooldownRemainingMs(0, 250, 1_000), 750);
});

test("a future timestamp (clock skew) stays on cooldown", () => {
  const window = 8_000;
  assert.equal(isOnCooldown(5_000, 4_000, window), true);
  assert.equal(cooldownRemainingMs(5_000, 4_000, window), window + 1_000);
});

test("daily limit is reached at the cap, not before", () => {
  assert.equal(isDailyLimitReached(0), false);
  assert.equal(isDailyLimitReached(POCKY_LIMITS.maxPerDay - 1), false);
  assert.equal(isDailyLimitReached(POCKY_LIMITS.maxPerDay), true);
  assert.equal(isDailyLimitReached(POCKY_LIMITS.maxPerDay + 5), true);

  assert.equal(isDailyLimitReached(9, 10), false);
  assert.equal(isDailyLimitReached(10, 10), true);
});

test("clampPockyMessage trims and caps to the default length", () => {
  assert.equal(clampPockyMessage("  hi  "), "hi");
  assert.equal(clampPockyMessage("x".repeat(1_200)).length, POCKY_LIMITS.maxMessageLength);
  assert.equal(clampPockyMessage("short"), "short");
});

test("clampPockyMessage honors a custom cap and never splits an emoji", () => {
  assert.equal(clampPockyMessage("abcdef", 3), "abc");
  assert.equal(clampPockyMessage("abc", 10), "abc");
  assert.equal(clampPockyMessage("abc", 0), "");
  assert.equal(clampPockyMessage("😀😀😀", 2), "😀😀");
});
