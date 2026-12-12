import test from "node:test";
import assert from "node:assert/strict";
import {
  diffStringList,
  diffTransactionItems,
} from "../src/lib/utils/audit-diff.ts";

const item = (name, quantity = "1", price = "1000", extra = {}) => ({
  name,
  quantity,
  price,
  ...extra,
});

test("diffTransactionItems: one edited row out of many lists only that row", () => {
  const oldItems = [item("Beras", "1", "75000"), item("Gula", "1", "20000"), item("Kopi", "2", "5000")];
  const newItems = [item("Beras", "1", "75000"), item("Gula", "1", "25000"), item("Kopi", "2", "5000")];
  const { from, to } = diffTransactionItems(oldItems, newItems);
  assert.deepEqual(from, [oldItems[1]]);
  assert.deepEqual(to, [newItems[1]]);
});

test("diffTransactionItems: deleting a middle row does not mark its neighbours changed", () => {
  const oldItems = [item("A"), item("B"), item("C")];
  const newItems = [item("A"), item("C")];
  const { from, to } = diffTransactionItems(oldItems, newItems);
  assert.deepEqual(from, [oldItems[1]]);
  assert.deepEqual(to, []);
});

test("diffTransactionItems: inserting a middle row does not mark its neighbours changed", () => {
  const oldItems = [item("A"), item("C")];
  const newItems = [item("A"), item("B"), item("C")];
  const { from, to } = diffTransactionItems(oldItems, newItems);
  assert.deepEqual(from, []);
  assert.deepEqual(to, [newItems[1]]);
});

test("diffTransactionItems: rename in place shows old row in from, new row in to", () => {
  const oldItems = [item("Kopi"), item("Teh")];
  const newItems = [item("Kopi Susu"), item("Teh")];
  const { from, to } = diffTransactionItems(oldItems, newItems);
  assert.deepEqual(from, [oldItems[0]]);
  assert.deepEqual(to, [newItems[0]]);
});

test("diffTransactionItems: reorder alone and numeric-format-only edits are not changes", () => {
  const oldItems = [item("A", "1", "1000"), item("B", "2", "500")];
  const reordered = [item("B", "2", "500"), item("A", "1.0", "1000.00")];
  const { from, to } = diffTransactionItems(oldItems, reordered);
  assert.deepEqual(from, []);
  assert.deepEqual(to, []);
});

test("diffTransactionItems: duplicate names are matched per occurrence", () => {
  const oldItems = [item("Kopi", "1", "5000"), item("Kopi", "1", "5000"), item("Gula")];
  const newItems = [item("Kopi", "1", "5000"), item("Gula"), item("Kopi", "3", "5000")];
  const { from, to } = diffTransactionItems(oldItems, newItems);
  assert.deepEqual(from, [oldItems[1]]);
  assert.deepEqual(to, [newItems[2]]);
});

test("diffTransactionItems: share/split metadata counts as part of the row", () => {
  const oldItems = [item("Pizza", "1", "90000", { shareCount: "3" })];
  const newItems = [item("Pizza", "1", "90000", { shareCount: "2" })];
  const { from, to } = diffTransactionItems(oldItems, newItems);
  assert.deepEqual(from, oldItems);
  assert.deepEqual(to, newItems);
});

test("diffTransactionItems: empty sides (all added / all removed)", () => {
  assert.deepEqual(diffTransactionItems([], [item("A")]), {
    from: [],
    to: [item("A")],
  });
  assert.deepEqual(diffTransactionItems([item("A")], []), {
    from: [item("A")],
    to: [],
  });
});

test("diffStringList: only removed/added entries, duplicates per occurrence", () => {
  assert.deepEqual(diffStringList(["a", "b", "c"], ["a", "c", "d"]), {
    removed: ["b"],
    added: ["d"],
  });
  assert.deepEqual(diffStringList(["a", "a", "b"], ["a", "b", "b"]), {
    removed: ["a"],
    added: ["b"],
  });
  assert.deepEqual(diffStringList(["a", "b"], ["b", "a"]), {
    removed: [],
    added: [],
  });
  assert.deepEqual(diffStringList([], ["x"]), { removed: [], added: ["x"] });
});
