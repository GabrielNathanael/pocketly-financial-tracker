import test from "node:test";
import assert from "node:assert/strict";
import {
  mapId,
  orderCategoriesByDepth,
  reconcileCategoryIds,
  readBackupTables,
  rewriteEmbeddedIds,
  validateBackupShape,
} from "../src/lib/import/backup-mapping.ts";

test("readBackupTables: reads v2 `tables` and legacy top-level arrays", () => {
  const v2 = readBackupTables({ tables: { accounts: [{ id: "a" }], notes: "x" } });
  assert.deepEqual(v2, { accounts: [{ id: "a" }] });

  const v1 = readBackupTables({ accounts: [{ id: "b" }], categories: [{ id: "c" }], meta: 1 });
  assert.deepEqual(v1, { accounts: [{ id: "b" }], categories: [{ id: "c" }] });
});

test("readBackupTables: rejects non-object payloads and non-row entries", () => {
  assert.deepEqual(readBackupTables(null), {});
  assert.deepEqual(readBackupTables([{ id: "a" }]), {});
  assert.deepEqual(readBackupTables({ tables: { accounts: [1, { id: "a" }, null] } }), {
    accounts: [{ id: "a" }],
  });
});

test("validateBackupShape: requires accounts/categories/transactions", () => {
  const shape = validateBackupShape({ tables: { accounts: [{ id: "a" }] } });
  assert.equal(shape.ok, false);
  assert.equal(shape.errors.length, 2);
  assert.match(shape.errors.join(" "), /categories/);
  assert.match(shape.errors.join(" "), /transactions/);
});

test("validateBackupShape: warns on skipped sections and missing legs", () => {
  const shape = validateBackupShape({
    formatVersion: 2,
    exportedAt: "2026-12-01T00:00:00.000Z",
    tables: {
      accounts: [{ id: "a" }],
      categories: [{ id: "c" }],
      transactions: [{ id: "t" }],
      auditLogs: [{ id: "l" }, { id: "m" }],
    },
  });
  assert.equal(shape.ok, true);
  assert.equal(shape.formatVersion, 2);
  assert.equal(shape.exportedAt, "2026-12-01T00:00:00.000Z");
  assert.equal(shape.warnings.length, 2);
  assert.match(shape.warnings[0], /auditLogs \(2\)/);
  assert.match(shape.warnings[1], /transaction_splits/);
});

test("validateBackupShape: legs present via transactionSplits or payments embed", () => {
  const viaTable = validateBackupShape({
    tables: {
      accounts: [{ id: "a" }],
      categories: [{ id: "c" }],
      transactions: [{ id: "t" }],
      transactionSplits: [{ id: "l", transaction_id: "t" }],
    },
  });
  assert.equal(viaTable.warnings.length, 0);

  const viaEmbed = validateBackupShape({
    tables: {
      accounts: [{ id: "a" }],
      categories: [{ id: "c" }],
      transactions: [{ id: "t", payments: [{ account_id: "a", amount: 1 }] }],
    },
  });
  assert.equal(viaEmbed.warnings.length, 0);
});

test("orderCategoriesByDepth: parents before children and cycles terminate", () => {
  const rows = [
    { id: "child", parent_id: "parent" },
    { id: "parent", parent_id: null },
    { id: "grand", parent_id: "child" },
  ];
  assert.deepEqual(
    orderCategoriesByDepth(rows).map((r) => r.id),
    ["parent", "child", "grand"],
  );

  const cyclic = [
    { id: "a", parent_id: "b" },
    { id: "b", parent_id: "a" },
  ];
  assert.equal(orderCategoriesByDepth(cyclic).length, 2);
});

test("mapId: maps known ids and returns null for unknown/empty", () => {
  const map = new Map([["old", "new"]]);
  assert.equal(mapId(map, "old"), "new");
  assert.equal(mapId(map, "missing"), null);
  assert.equal(mapId(map, null), null);
  assert.equal(mapId(map, ""), null);
});

test("rewriteEmbeddedIds: rewrites every embedded old id", () => {
  const map = new Map([
    ["11111111-1111-1111-1111-111111111111", "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"],
    ["22222222-2222-2222-2222-222222222222", "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"],
  ]);
  assert.equal(
    rewriteEmbeddedIds(
      "[Ref:goal-11111111-1111-1111-1111-111111111111] Alokasi [Ref:debt-22222222-2222-2222-2222-222222222222]",
      map,
    ),
    "[Ref:goal-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa] Alokasi [Ref:debt-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb]",
  );
  assert.equal(rewriteEmbeddedIds(null, map), null);
});

test("reconcileCategoryIds: reuses default rows with the same name+type, inserts the rest", () => {
  const target = [
    { id: "default-food", name: "Food", type: "expense", is_default: true },
    { id: "default-salary", name: "Salary", type: "income", is_default: true },
    { id: "custom", name: "Food", type: "expense", is_default: false },
  ];
  const source = [
    { id: "old-food", name: "food", type: "expense" },
    { id: "old-salary", name: "Salary", type: "income" },
    { id: "old-other", name: "Other", type: "expense" },
  ];
  const { reuse, toInsert } = reconcileCategoryIds(source, target);
  assert.equal(reuse.get("old-food"), "default-food");
  assert.equal(reuse.get("old-salary"), "default-salary");
  assert.deepEqual(toInsert.map((r) => r.id), ["old-other"]);
});
