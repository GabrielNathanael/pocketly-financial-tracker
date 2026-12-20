import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTransactionSnapshot,
  parseTransactionUpdateValues,
  readTransactionSnapshot,
  TRANSACTION_SNAPSHOT_VERSION,
} from "../src/lib/pocky/ai/transaction-update.ts";

// ---------------------------------------------------------------------------
// New-value parsing ("ubah transaksi kopi 30rb jadi 50rb")
// ---------------------------------------------------------------------------

test("an amount after 'jadi' is the new amount and the rest stays the target", () => {
  assert.deepEqual(parseTransactionUpdateValues("kopi 30rb jadi 50rb"), {
    targetText: "kopi 30rb",
    amount: 50_000,
  });
});

test("a bare number is accepted after an explicit marker", () => {
  assert.equal(parseTransactionUpdateValues("kopi menjadi 30000")?.amount, 30_000);
  assert.equal(parseTransactionUpdateValues("kopi jadi 30000")?.amount, 30_000);
  assert.equal(parseTransactionUpdateValues("kopi nominalnya 30rb")?.amount, 30_000);
  assert.equal(parseTransactionUpdateValues("kopi jumlahnya 2jt")?.amount, 2_000_000);
});

test("a description after 'keterangannya jadi' is parsed as text", () => {
  assert.deepEqual(parseTransactionUpdateValues("kopi keterangannya jadi Kopi Susu"), {
    targetText: "kopi",
    description: "Kopi Susu",
  });
});

test("a plain 'jadi <text>' is a description when it is not amount-like", () => {
  assert.deepEqual(parseTransactionUpdateValues("kopi jadi Kopi Susu"), {
    targetText: "kopi",
    description: "Kopi Susu",
  });
  // "2 orang" must never be read as an amount of 2.
  assert.deepEqual(parseTransactionUpdateValues("kopi jadi 2 orang"), {
    targetText: "kopi",
    description: "2 orang",
  });
});

test("amount and description can come from one message", () => {
  assert.deepEqual(parseTransactionUpdateValues("kopi jadi 50rb keterangannya Kopi Susu"), {
    targetText: "kopi",
    amount: 50_000,
    description: "Kopi Susu",
  });
});

test("English connectors and explicit currency work", () => {
  assert.deepEqual(parseTransactionUpdateValues("coffee to 30k"), {
    targetText: "coffee",
    amount: 30_000,
  });
  assert.equal(parseTransactionUpdateValues("coffee jadi Rp 30.000")?.amount, 30_000);
});

test("no marker or no target means no draft (the normal chat answers)", () => {
  assert.equal(parseTransactionUpdateValues("kopi 30rb"), null);
  assert.equal(parseTransactionUpdateValues("ubah transaksi"), null);
  assert.equal(parseTransactionUpdateValues("jadi 30rb"), null);
  assert.equal(parseTransactionUpdateValues(""), null);
  assert.equal(parseTransactionUpdateValues("kopi jadi"), null);
});

test("a description keeps its numbers", () => {
  assert.deepEqual(
    parseTransactionUpdateValues("kopi keterangannya jadi Makan 2 orang"),
    { targetText: "kopi", description: "Makan 2 orang" },
  );
});

// ---------------------------------------------------------------------------
// Undo snapshot whitelist
// ---------------------------------------------------------------------------

const ROW = {
  id: "11111111-1111-4111-8111-111111111111",
  type: "expense",
  amount: 50_000,
  currency: "IDR",
  category_id: "22222222-2222-4222-8222-222222222222",
  account_id: "33333333-3333-4333-8333-333333333333",
  transaction_date: "2026-12-01",
  description: "Kopi",
  tags: ["kopi", "pagi"],
  items: [{ name: "Kopi", quantity: "1", price: "50000" }],
  // Never part of the snapshot:
  user_id: "44444444-4444-4444-8444-444444444444",
  created_at: "2026-12-01T00:00:00Z",
};

test("the snapshot keeps only the restore whitelist", () => {
  const snapshot = buildTransactionSnapshot(ROW);
  assert.ok(snapshot);
  assert.deepEqual(Object.keys(snapshot).sort(), [
    "accountId",
    "amount",
    "categoryId",
    "currency",
    "description",
    "id",
    "items",
    "payments",
    "tags",
    "transactionDate",
    "type",
    "version",
  ]);
  assert.equal(snapshot.version, TRANSACTION_SNAPSHOT_VERSION);
  // Tags are kept exactly as stored (already normalized by the app).
  assert.deepEqual(snapshot.tags, ["kopi", "pagi"]);
  assert.equal(snapshot.payments, null);
});

test("split legs are sorted and whitelisted to account + amount", () => {
  const snapshot = buildTransactionSnapshot(ROW, [
    {
      account_id: "55555555-5555-4555-8555-555555555555",
      amount: 20_000,
      sort_order: 2,
    },
    {
      account_id: ROW.account_id,
      amount: 30_000,
      sort_order: 1,
      user_id: "44444444-4444-4444-8444-444444444444",
    },
  ]);
  assert.ok(snapshot);
  assert.deepEqual(snapshot.payments, [
    { accountId: ROW.account_id, amount: 30_000 },
    { accountId: "55555555-5555-4555-8555-555555555555", amount: 20_000 },
  ]);
});

test("an unrestorable row yields no snapshot", () => {
  assert.equal(buildTransactionSnapshot({ ...ROW, id: "not-a-uuid" }), null);
  assert.equal(buildTransactionSnapshot({ ...ROW, type: "transfer" }), null);
  assert.equal(buildTransactionSnapshot({ ...ROW, amount: 0 }), null);
  assert.equal(buildTransactionSnapshot({ ...ROW, transaction_date: "01-12-2026" }), null);
  assert.equal(buildTransactionSnapshot({ ...ROW, items: [{ name: "ok" }, "junk"] }), null);
  // Duplicate payment accounts are not trustworthy.
  assert.equal(
    buildTransactionSnapshot(ROW, [
      { account_id: ROW.account_id, amount: 10_000, sort_order: 1 },
      { account_id: ROW.account_id, amount: 40_000, sort_order: 2 },
    ]),
    null,
  );
});

test("tags that would be filtered or truncated are refused, never captured lossily", () => {
  // A non-string tag would be dropped by the restore.
  assert.equal(buildTransactionSnapshot({ ...ROW, tags: ["kopi", 7] }), null);
  // Unnormalized tags would be rewritten by the domain action.
  assert.equal(buildTransactionSnapshot({ ...ROW, tags: ["Kopi"] }), null);
  assert.equal(buildTransactionSnapshot({ ...ROW, tags: ["#kopi"] }), null);
  assert.equal(buildTransactionSnapshot({ ...ROW, tags: ["x".repeat(41)] }), null);
  // Duplicates would collapse.
  assert.equal(buildTransactionSnapshot({ ...ROW, tags: ["kopi", "kopi"] }), null);
  // More than the cap would be sliced.
  assert.equal(
    buildTransactionSnapshot({
      ...ROW,
      tags: Array.from({ length: 11 }, (_, index) => `tag${index}`),
    }),
    null,
  );
  // Not an array at all.
  assert.equal(buildTransactionSnapshot({ ...ROW, tags: "kopi" }), null);
});

test("items are whitelisted exactly like the delete snapshot", () => {
  // Unknown keys would be stripped by transactionItemSchema on restore.
  assert.equal(
    buildTransactionSnapshot({ ...ROW, items: [{ name: "Kopi", injected: "x" }] }),
    null,
  );
  // Wrong value types / bounds are refused.
  assert.equal(buildTransactionSnapshot({ ...ROW, items: [{ name: 7 }] }), null);
  assert.equal(buildTransactionSnapshot({ ...ROW, items: [{ name: "Kopi", quantity: "0" }] }), null);
  assert.equal(
    buildTransactionSnapshot({ ...ROW, items: [{ name: "Kopi", discountMode: "percent" }] }),
    null,
  );
  assert.equal(
    buildTransactionSnapshot({ ...ROW, items: [{ name: "Kopi", portion: "yes" }] }),
    null,
  );
  // updateTransaction normalizes an empty list away: [] would come back different.
  assert.equal(buildTransactionSnapshot({ ...ROW, items: [] }), null);
  assert.equal(
    buildTransactionSnapshot({ ...ROW, items: Array.from({ length: 201 }, () => ({ name: "Kopi" })) }),
    null,
  );
});

test("a stored instant is kept verbatim so Undo restores the same moment", () => {
  // transaction_date is TIMESTAMPTZ: truncating it to a date would re-anchor
  // the restore at noon and could shift the calendar day.
  const snapshot = buildTransactionSnapshot({
    ...ROW,
    transaction_date: "2026-12-01T05:30:00+00:00",
  });
  assert.ok(snapshot);
  assert.equal(snapshot.transactionDate, "2026-12-01T05:30:00+00:00");
  assert.equal(
    readTransactionSnapshot(JSON.parse(JSON.stringify(snapshot)))?.transactionDate,
    "2026-12-01T05:30:00+00:00",
  );
});

test("a stored snapshot round-trips through JSON", () => {
  const snapshot = buildTransactionSnapshot(ROW, [
    { account_id: ROW.account_id, amount: 30_000, sort_order: 1 },
    { account_id: "55555555-5555-4555-8555-555555555555", amount: 20_000, sort_order: 2 },
  ]);
  assert.ok(snapshot);
  const stored = JSON.parse(JSON.stringify(snapshot));
  assert.deepEqual(readTransactionSnapshot(stored), snapshot);
});

test("a tampered or foreign snapshot is rejected", () => {
  const snapshot = buildTransactionSnapshot(ROW);
  assert.ok(snapshot);
  assert.equal(readTransactionSnapshot(null), null);
  assert.equal(readTransactionSnapshot("junk"), null);
  assert.equal(readTransactionSnapshot({ ...snapshot, version: 99 }), null);
  assert.equal(readTransactionSnapshot({ ...snapshot, id: "not-a-uuid" }), null);
  assert.equal(readTransactionSnapshot({ ...snapshot, type: "transfer" }), null);
  assert.equal(readTransactionSnapshot({ ...snapshot, payments: ["junk"] }), null);
});
