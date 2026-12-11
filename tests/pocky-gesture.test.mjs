import test from "node:test";
import assert from "node:assert/strict";
import {
  createPockyGestureTracker,
  pockyDragThreshold,
  updatePockyGesture,
} from "../src/lib/pocky/gesture.ts";

test("a small tap-like wiggle stays undecided", () => {
  const t = createPockyGestureTracker(100, 100, 80);
  assert.equal(updatePockyGesture(t, 106, 102, true), "undecided");
  assert.equal(updatePockyGesture(t, 101, 100, true), "undecided");
});

test("a back-and-forth stroke inside the bounds is petting", () => {
  const t = createPockyGestureTracker(100, 100, 80);
  updatePockyGesture(t, 124, 100, true);
  assert.equal(updatePockyGesture(t, 100, 100, true), "pet");
  // Intent sticks for the rest of the press.
  assert.equal(updatePockyGesture(t, 220, 100, false), "pet");
});

test("a vertical headpat stroke is petting too", () => {
  const t = createPockyGestureTracker(100, 100, 80);
  updatePockyGesture(t, 100, 126, true);
  assert.equal(updatePockyGesture(t, 100, 102, true), "pet");
});

test("straight travel far enough is a drag, not a stroke", () => {
  const t = createPockyGestureTracker(100, 100, 80);
  assert.equal(updatePockyGesture(t, 132, 100, true), "undecided");
  assert.equal(updatePockyGesture(t, 150, 100, true), "drag");
});

test("leaving the expanded bounds is a drag even with a reversal", () => {
  const t = createPockyGestureTracker(100, 100, 80);
  updatePockyGesture(t, 122, 100, true);
  assert.equal(updatePockyGesture(t, 104, 100, false), "drag");
});

test("drag threshold scales with mascot width but stays bounded", () => {
  assert.equal(pockyDragThreshold(48), 36);
  assert.equal(pockyDragThreshold(96), 48);
  assert.equal(pockyDragThreshold(256), 64);
});
