import test from "node:test";
import assert from "node:assert/strict";
import { deepEqual } from "../src/lib/utils/deep-equal.ts";

test("deepEqual: primitives compare by value", () => {
  assert.equal(deepEqual(1, 1), true);
  assert.equal(deepEqual("a", "a"), true);
  assert.equal(deepEqual(null, null), true);
  assert.equal(deepEqual(undefined, undefined), true);
  assert.equal(deepEqual(1, "1"), false);
  assert.equal(deepEqual(null, undefined), false);
  assert.equal(deepEqual(NaN, NaN), true);
});

test("deepEqual: nested objects ignore key order", () => {
  const a = { name: "Beras", price: "1000", meta: { qty: 2, tags: ["x"] } };
  const b = { meta: { tags: ["x"], qty: 2 }, price: "1000", name: "Beras" };
  assert.equal(deepEqual(a, b), true);
});

test("deepEqual: array order matters but equal contents match", () => {
  assert.equal(deepEqual([1, 2, 3], [1, 2, 3]), true);
  assert.equal(deepEqual([1, 2, 3], [3, 2, 1]), false);
  assert.equal(deepEqual([], []), true);
  assert.equal(deepEqual([], {}), false);
});

test("deepEqual: one changed draft field makes a form dirty", () => {
  const baseline = {
    amount: 50000,
    description: "Makan",
    items: [{ name: "Nasi", quantity: "1", price: "50000" }],
    tags: ["food"],
  };
  const edited = { ...baseline, amount: 55000 };
  assert.equal(deepEqual(edited, baseline), false);
  // Reverting the edit makes it clean again.
  assert.equal(deepEqual({ ...edited, amount: 50000 }, baseline), true);
});

test("deepEqual: dates compare by timestamp", () => {
  assert.equal(
    deepEqual(new Date("2026-01-01T00:00:00Z"), new Date("2026-01-01T00:00:00Z")),
    true
  );
  assert.equal(
    deepEqual(new Date("2026-01-01T00:00:00Z"), new Date("2026-01-02T00:00:00Z")),
    false
  );
});
