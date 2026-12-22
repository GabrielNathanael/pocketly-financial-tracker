import test from "node:test";
import assert from "node:assert/strict";
import {
  buildQueryTransactionsResult,
  findPockyTool,
} from "../src/lib/pocky/ai/tools.ts";

const RANGE = { from: "2026-01-01", to: "2026-03-31" };

/** One transaction as the pure grouping helper sees it. */
function tx(overrides = {}) {
  return {
    date: "2026-01-15",
    type: "expense",
    amount: 10_000,
    currency: "IDR",
    category: "Makan",
    account: "BCA",
    tags: [],
    description: "Kopi",
    ...overrides,
  };
}

function groupOf(result, key, currency) {
  const group = result.groups.find(
    (entry) => entry.key === key && entry.currency === currency,
  );
  assert.ok(group, `missing group ${key}/${currency}`);
  return group;
}

// ---------------------------------------------------------------------------
// Argument validation
// ---------------------------------------------------------------------------

test("queryTransactions requires a bounded from/to range", () => {
  const tool = findPockyTool("queryTransactions");
  assert.ok(tool);
  assert.equal(tool.domain, "ledger");

  const parsed = tool.schema.parse({ from: "2026-01-01", to: "2026-01-31" });
  assert.equal(parsed.groupBy, "none");
  assert.equal(parsed.metric, "sum");
  assert.equal(parsed.limit, 5);

  assert.throws(() => tool.schema.parse({ to: "2026-01-31" }));
  assert.throws(() => tool.schema.parse({ from: "2026-01-01" }));
  assert.throws(() => tool.schema.parse({ from: "2026-02-01", to: "2026-01-31" }));
  // 367 days is over the cap, 366 is the last accepted span.
  assert.throws(() => tool.schema.parse({ from: "2026-01-01", to: "2027-01-03" }));
  assert.doesNotThrow(() =>
    tool.schema.parse({ from: "2026-01-01", to: "2027-01-02" }),
  );
});

test("queryTransactions validates enums and clamps the limit", () => {
  const tool = findPockyTool("queryTransactions");
  assert.ok(tool);
  const base = { from: "2026-01-01", to: "2026-01-31" };

  assert.equal(tool.schema.parse({ ...base, limit: "7" }).limit, 7);
  assert.equal(tool.schema.parse({ ...base, limit: 50 }).limit, 20);
  assert.throws(() => tool.schema.parse({ ...base, limit: 0 }));
  assert.throws(() => tool.schema.parse({ ...base, limit: "abc" }));

  assert.equal(tool.schema.parse({ ...base, type: "income" }).type, "income");
  assert.throws(() => tool.schema.parse({ ...base, type: "transfer" }));
  assert.equal(tool.schema.parse({ ...base, groupBy: "month" }).groupBy, "month");
  assert.throws(() => tool.schema.parse({ ...base, groupBy: "week" }));
  assert.equal(tool.schema.parse({ ...base, metric: "max" }).metric, "max");
  assert.throws(() => tool.schema.parse({ ...base, metric: "median" }));
});

// ---------------------------------------------------------------------------
// Aggregation: per currency, group keys, metrics, limits
// ---------------------------------------------------------------------------

test("aggregates never sum across currencies", () => {
  const result = buildQueryTransactionsResult(
    [
      tx({ amount: 100 }),
      tx({ amount: 200 }),
      tx({ amount: 50, currency: "USD" }),
    ],
    { range: RANGE },
  );
  assert.equal(result.matched, 3);
  assert.equal(result.groups.length, 2);
  assert.deepEqual(groupOf(result, "all", "IDR"), {
    key: "all",
    currency: "IDR",
    count: 2,
    total: 300,
    avg: 150,
    max: 200,
    min: 100,
  });
  assert.deepEqual(groupOf(result, "all", "USD"), {
    key: "all",
    currency: "USD",
    count: 1,
    total: 50,
    avg: 50,
    max: 50,
    min: 50,
  });
});

test("groups by category, keeping one entry per currency", () => {
  const result = buildQueryTransactionsResult(
    [
      tx({ amount: 100 }),
      tx({ amount: 200 }),
      tx({ amount: 50, category: "Transport" }),
      tx({ amount: 25, category: null }),
      tx({ amount: 10, currency: "USD" }),
    ],
    { range: RANGE, groupBy: "category" },
  );
  assert.equal(result.matched, 5);
  assert.equal(groupOf(result, "Makan", "IDR").total, 300);
  assert.equal(groupOf(result, "Makan", "IDR").count, 2);
  assert.equal(groupOf(result, "Transport", "IDR").total, 50);
  assert.equal(groupOf(result, "Other", "IDR").total, 25);
  assert.equal(groupOf(result, "Makan", "USD").total, 10);
  // Highest total first.
  assert.equal(result.groups[0].key, "Makan");
  assert.equal(result.groups[0].currency, "IDR");
  assert.equal(result.rows, undefined);
});

test("groups by month using the local YYYY-MM key", () => {
  const result = buildQueryTransactionsResult(
    [
      tx({ date: "2026-01-31", amount: 10 }),
      tx({ date: "2026-02-01", amount: 20 }),
      tx({ date: "2026-02-10", amount: 5 }),
    ],
    { range: RANGE, groupBy: "month" },
  );
  assert.equal(groupOf(result, "2026-01", "IDR").count, 1);
  assert.equal(groupOf(result, "2026-02", "IDR").count, 2);
  assert.equal(groupOf(result, "2026-02", "IDR").total, 25);
});

test("groups by account and labels a missing one", () => {
  const result = buildQueryTransactionsResult(
    [
      tx({ account: "BCA", amount: 100 }),
      tx({ account: "Mandiri", amount: 50 }),
      tx({ account: null, amount: 25 }),
    ],
    { range: RANGE, groupBy: "account" },
  );
  assert.equal(groupOf(result, "BCA", "IDR").total, 100);
  assert.equal(groupOf(result, "Mandiri", "IDR").total, 50);
  assert.equal(groupOf(result, "Unknown", "IDR").total, 25);
});

test("tag grouping counts a transaction in every tag and skips untagged ones", () => {
  const result = buildQueryTransactionsResult(
    [
      tx({ tags: ["kopi", "pagi"], amount: 100 }),
      tx({ tags: ["kopi"], amount: 50 }),
      tx({ tags: [], amount: 25 }),
    ],
    { range: RANGE, groupBy: "tag" },
  );
  assert.equal(result.matched, 3);
  assert.equal(groupOf(result, "kopi", "IDR").count, 2);
  assert.equal(groupOf(result, "kopi", "IDR").total, 150);
  assert.equal(groupOf(result, "pagi", "IDR").count, 1);
  // The untagged row is in matched but in no tag group.
  assert.equal(result.groups.length, 2);
});

test("count, total, average, max and min are all carried per group", () => {
  const result = buildQueryTransactionsResult(
    [tx({ amount: 100 }), tx({ amount: 200 }), tx({ amount: 300 })],
    { range: RANGE, metric: "avg" },
  );
  const group = groupOf(result, "all", "IDR");
  assert.equal(group.count, 3);
  assert.equal(group.total, 600);
  assert.equal(group.avg, 200);
  assert.equal(group.max, 300);
  assert.equal(group.min, 100);
});

test("the metric orders and the limit caps groups", () => {
  const rows = [
    tx({ category: "A", amount: 100 }),
    tx({ category: "B", amount: 300 }),
    tx({ category: "C", amount: 200 }),
    tx({ category: "D", amount: 50 }),
  ];
  const bySum = buildQueryTransactionsResult(rows, {
    range: RANGE,
    groupBy: "category",
    limit: 2,
  });
  assert.deepEqual(
    bySum.groups.map((entry) => entry.key),
    ["B", "C"],
  );

  const byCount = buildQueryTransactionsResult(
    [
      tx({ category: "A" }),
      tx({ category: "A" }),
      tx({ category: "B" }),
      tx({ category: "C" }),
      tx({ category: "C" }),
      tx({ category: "C" }),
    ],
    { range: RANGE, groupBy: "category", metric: "count", limit: 2 },
  );
  assert.deepEqual(
    byCount.groups.map((entry) => entry.key),
    ["C", "A"],
  );
});

test("an empty range yields no groups and no rows", () => {
  const result = buildQueryTransactionsResult([], { range: RANGE });
  assert.deepEqual(result, {
    range: RANGE,
    matched: 0,
    truncated: false,
    groups: [],
    rows: [],
  });
});

test("the truncated flag reports a capped scan", () => {
  assert.equal(
    buildQueryTransactionsResult([tx()], { range: RANGE, truncated: true }).truncated,
    true,
  );
  assert.equal(buildQueryTransactionsResult([tx()], { range: RANGE }).truncated, false);
});

test("detail mode returns the newest rows with short fields", () => {
  const result = buildQueryTransactionsResult(
    [
      tx({ date: "2026-01-10", description: "Lama", amount: 10 }),
      tx({ date: "2026-03-01", description: "Terbaru", amount: 30 }),
      tx({ date: "2026-02-01", description: "Tengah", amount: 20 }),
    ],
    { range: RANGE, limit: 2 },
  );
  assert.deepEqual(
    result.rows.map((row) => row.date),
    ["2026-03-01", "2026-02-01"],
  );
  assert.deepEqual(result.rows[0], {
    date: "2026-03-01",
    description: "Terbaru",
    amount: 30,
    currency: "IDR",
    type: "expense",
    category: "Makan",
    account: "BCA",
  });
});

test("groupBy none keeps every currency total while rows stay limited", () => {
  const result = buildQueryTransactionsResult(
    [
      tx({ amount: 100 }),
      tx({ amount: 200, currency: "USD" }),
      tx({ amount: 50, currency: "SGD" }),
    ],
    { range: RANGE, limit: 1 },
  );
  assert.equal(result.groups.length, 3);
  assert.equal(result.rows.length, 1);
  // Currency totals are ordered by total, highest first.
  assert.equal(result.groups[0].currency, "USD");
});

test("currency codes are normalized and amounts are absolute", () => {
  const result = buildQueryTransactionsResult(
    [tx({ currency: " usd ", amount: -100 })],
    { range: RANGE },
  );
  assert.equal(result.groups[0].currency, "USD");
  assert.equal(result.groups[0].total, 100);
  assert.equal(result.rows[0].amount, 100);
});
