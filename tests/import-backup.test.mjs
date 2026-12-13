import test from "node:test";
import assert from "node:assert/strict";
import {
  readBackupTables,
  validateBackupShape,
  orderCategoriesByDepth,
  mapId,
  rewriteEmbeddedIds,
  reconcileCategoryIds,
} from "../src/lib/import/backup-mapping.ts";

const tx = (id, extra = {}) => ({
  id,
  user_id: "u1",
  account_id: "a1",
  category_id: "c1",
  type: "expense",
  amount: 1000,
  currency: "IDR",
  transaction_date: "2026-01-01T00:00:00Z",
  ...extra,
});

test("reads v2 payload from `tables` and legacy v1 payload from the top level", () => {
  const v2 = { formatVersion: 2, tables: { accounts: [{ id: "a", name: "A" }] } };
  assert.equal(readBackupTables(v2).accounts?.length, 1);
  const v1 = { accounts: [{ id: "a", name: "A" }], exportedAt: "x" };
  assert.equal(readBackupTables(v1).accounts?.length, 1);
  assert.equal(readBackupTables(null).accounts, undefined);
});

test("validateBackupShape requires accounts, categories and transactions", () => {
  const bad = validateBackupShape({ tables: { accounts: [{ id: "a" }] } });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 2); // categories + transactions missing

  const good = validateBackupShape({
    formatVersion: 2,
    tables: {
      accounts: [{ id: "a" }],
      categories: [{ id: "c" }],
      transactions: [tx("t1")],
      splitBills: [{ id: "s" }],
    },
  });
  assert.equal(good.ok, true);
  assert.equal(good.formatVersion, 2);
  // Unknown section is reported as skipped, not fatal.
  assert.equal(good.warnings.some((w) => w.includes("splitBills")), true);
  // No legs anywhere -> warning about single-leg restore.
  assert.equal(good.warnings.some((w) => w.includes("leg")), true);
});

test("validateBackupShape accepts legacy payload without formatVersion", () => {
  const shape = validateBackupShape({
    accounts: [{ id: "a" }],
    categories: [{ id: "c" }],
    transactions: [tx("t1", { payments: [{ account_id: "a", amount: 1000 }] })],
  });
  assert.equal(shape.ok, true);
  assert.equal(shape.formatVersion, null);
});

test("orderCategoriesByDepth puts parents before children", () => {
  const ordered = orderCategoriesByDepth([
    { id: "grand", parent_id: "child" },
    { id: "child", parent_id: "root" },
    { id: "root", parent_id: null },
  ]);
  assert.deepEqual(
    ordered.map((c) => c.id),
    ["root", "child", "grand"],
  );
});

test("orderCategoriesByDepth survives a malformed parent cycle", () => {
  const ordered = orderCategoriesByDepth([
    { id: "a", parent_id: "b" },
    { id: "b", parent_id: "a" },
  ]);
  assert.equal(ordered.length, 2);
});

test("mapId returns null for unknown or empty ids", () => {
  const map = new Map([["old", "new"]]);
  assert.equal(mapId(map, "old"), "new");
  assert.equal(mapId(map, "missing"), null);
  assert.equal(mapId(map, null), null);
});

test("rewriteEmbeddedIds updates ref tags to the restored ids", () => {
  const map = new Map([
    ["11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"],
  ]);
  const desc =
    "Alokasi Tabungan [Ref:goal-11111111-1111-1111-1111-111111111111]";
  assert.equal(
    rewriteEmbeddedIds(desc, map),
    "Alokasi Tabungan [Ref:goal-22222222-2222-2222-2222-222222222222]",
  );
  assert.equal(rewriteEmbeddedIds(null, map), null);
});

test("reconcileCategoryIds reuses target default categories by name+type", () => {
  const target = [
    { id: "existing-food", name: "Food & Drinks", type: "expense", is_default: true },
  ];
  const { reuse, toInsert } = reconcileCategoryIds(
    [
      { id: "src-food", name: "Food & Drinks", type: "expense", is_default: true },
      { id: "src-custom", name: "Kopi", type: "expense", is_default: false },
    ],
    target,
  );
  assert.equal(reuse.get("src-food"), "existing-food");
  assert.equal(toInsert.length, 1);
  assert.equal(toInsert[0].id, "src-custom");
});
