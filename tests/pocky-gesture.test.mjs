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

test("a back-and-forth stroke inside the bounds is NOT petting", () => {
  // Stroke-pet classification was removed: rubbing stays undecided
  // (a poke on release); only travel away becomes drag.
  const t = createPockyGestureTracker(100, 100, 80);
  assert.equal(updatePockyGesture(t, 124, 100, true), "undecided");
  assert.equal(updatePockyGesture(t, 100, 100, true), "undecided");
  assert.equal(updatePockyGesture(t, 76, 100, true), "undecided");
  // Extending the same press far enough still becomes drag.
  assert.equal(updatePockyGesture(t, 150, 100, true), "drag");
});

test("a vertical stroke inside the bounds is NOT petting either", () => {
  const t = createPockyGestureTracker(100, 100, 80);
  assert.equal(updatePockyGesture(t, 100, 126, true), "undecided");
  assert.equal(updatePockyGesture(t, 100, 102, true), "undecided");
});

test("straight travel far enough is a drag, not a stroke", () => {
  const t = createPockyGestureTracker(100, 100, 80);
  assert.equal(updatePockyGesture(t, 132, 100, true), "undecided");
  assert.equal(updatePockyGesture(t, 150, 100, true), "drag");
});

test("leaving the expanded bounds is a drag even when returning", () => {
  const t = createPockyGestureTracker(100, 100, 80);
  updatePockyGesture(t, 122, 100, true);
  assert.equal(updatePockyGesture(t, 104, 100, false), "drag");
});

test("drag threshold scales with mascot width but stays bounded", () => {
  assert.equal(pockyDragThreshold(48), 36);
  assert.equal(pockyDragThreshold(96), 48);
  assert.equal(pockyDragThreshold(256), 64);
});

test("a held press with realistic finger drift stays undecided (hold can fire)", () => {
  // No drift-based hold cancellation anymore: drift inside the bounds
  // and below the drag threshold must not block the hold timer. Only
  // crossing into drag (tested above) cancels it.
  const t = createPockyGestureTracker(100, 100, 80);
  assert.equal(updatePockyGesture(t, 108, 104, true), "undecided");
  assert.equal(updatePockyGesture(t, 118, 106, true), "undecided");
  assert.equal(updatePockyGesture(t, 112, 116, true), "undecided");
  assert.equal(updatePockyGesture(t, 122, 118, true), "undecided");
});
