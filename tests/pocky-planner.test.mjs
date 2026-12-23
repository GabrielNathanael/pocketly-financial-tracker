import test from "node:test";
import assert from "node:assert/strict";
import { isActionIntent, PLANNER_RULES, planToolCall } from "../src/lib/pocky/ai/planner.ts";

const TODAY = "2026-12-18";

/** Shorthand: plan with the fixed test date and optional candidates. */
function plan(text, candidates) {
  return planToolCall(text, { today: TODAY, candidates });
}

test("plans balances, budgets, due items and net worth", () => {
  assert.deepEqual(plan("saldo gue berapa"), { tool: "getAccountBalances", args: {} });
  assert.deepEqual(plan("what's my balance?"), { tool: "getAccountBalances", args: {} });
  // A named category is only understood when the pool carries it (as in prod).
  assert.deepEqual(
    plan("sisa budget makan", { categories: [{ id: "cat-makan", name: "Makan" }] }),
    { tool: "getBudgetStatus", args: {} },
  );
  assert.deepEqual(plan("tagihan jatuh tempo"), {
    tool: "getDueItems",
    args: { days: 30 },
  });
  assert.deepEqual(plan("net worth sekarang"), { tool: "getNetWorthSummary", args: {} });
});

test("plans exchange rates with optional currency codes", () => {
  assert.deepEqual(plan("kurs usd ke sgd"), {
    tool: "getExchangeRates",
    args: { currencies: ["USD", "SGD"] },
  });
  assert.deepEqual(plan("nilai tukar hari ini"), {
    tool: "getExchangeRates",
    args: {},
  });
});

test("plans goals, debts, investments and split bills", () => {
  // A goal NAME is not a filter the summary can apply: the model handles it.
  assert.equal(plan("progress goal motor"), null);
  assert.deepEqual(plan("progress goal gue"), { tool: "getGoalsSummary", args: {} });
  assert.deepEqual(plan("utang gue berapa"), { tool: "getDebtsSummary", args: {} });
  assert.deepEqual(plan("portfolio saham gue"), {
    tool: "getInvestmentSummary",
    args: {},
  });
  assert.deepEqual(plan("total split bill gue"), {
    tool: "getSplitBillsSummary",
    args: {},
  });
});

test("split bill action phrasing never plans", () => {
  assert.equal(plan("buat split bill baru"), null);
  assert.equal(plan("bayar split bill kemarin"), null);
});

test("plans transfers with a resolved period", () => {
  assert.deepEqual(plan("transfer gue bulan ini"), {
    tool: "getTransfersSummary",
    args: { period: "this_month" },
  });
  assert.deepEqual(plan("transfer bulan lalu"), {
    tool: "getTransfersSummary",
    args: { period: "last_month" },
  });
  assert.deepEqual(plan("transfers this year"), {
    tool: "getTransfersSummary",
    args: { period: "this_year" },
  });
});

test("plans the utilities insight tools", () => {
  assert.deepEqual(plan("pola belanja gue"), {
    tool: "getSpendingPatterns",
    args: {},
  });
  assert.deepEqual(plan("micro spending bulan ini"), {
    tool: "getMicroSpending",
    args: {},
  });
  assert.deepEqual(plan("rasio budget 50/30/20"), {
    tool: "getBudgetRatio",
    args: {},
  });
  assert.deepEqual(plan("biaya tetap gue berapa"), {
    tool: "getFixedCostRatio",
    args: {},
  });
  assert.deepEqual(plan("aman gak buat belanja"), {
    tool: "getSafeToSpend",
    args: {},
  });
  assert.deepEqual(plan("umur uang gue"), { tool: "getAgeOfMoney", args: {} });
  assert.deepEqual(plan("kualitas data transaksi"), {
    tool: "getDataHealth",
    args: {},
  });
});

test("purchase interval extracts the item keyword", () => {
  assert.deepEqual(plan("interval beli kopi"), {
    tool: "getPurchaseInterval",
    args: { keyword: "kopi" },
  });
  assert.deepEqual(plan("berapa lama sekali beli kopi susu"), {
    tool: "getPurchaseInterval",
    args: { keyword: "kopi susu" },
  });
  assert.deepEqual(plan("kapan beli lagi kopi"), {
    tool: "getPurchaseInterval",
    args: { keyword: "kopi" },
  });
  // No item keyword -> no plan (the tool requires one).
  assert.equal(plan("interval beli"), null);
});

test("spending uses an explicit range when one is named", () => {
  assert.deepEqual(plan("pengeluaran 3 bulan terakhir"), {
    tool: "getSpendingSummary",
    args: { from: "2026-09-19", to: TODAY },
  });
  assert.deepEqual(plan("spending last 2 weeks"), {
    tool: "getSpendingSummary",
    args: { from: "2026-12-05", to: TODAY },
  });
  assert.deepEqual(plan("pengeluaran tahun lalu"), {
    tool: "getSpendingSummary",
    args: { from: "2025-01-01", to: "2025-12-31" },
  });
});

test("an explicit period that cannot be parsed never collapses to this month", () => {
  // parseSpendingRange has no from/to for these, so the planner stays out and
  // the model can pass the range itself.
  assert.equal(plan("pengeluaran minggu lalu"), null);
  assert.equal(plan("pengeluaran kemarin"), null);
  assert.equal(plan("pengeluaran januari"), null);
  assert.equal(plan("pengeluaran sejak juni"), null);
  assert.equal(plan("transfer minggu lalu"), null);
  assert.equal(plan("transfer kemarin"), null);
  assert.equal(plan("transfer 2025"), null);
});

test("aggregate questions plan queryTransactions with the parsed range", () => {
  assert.deepEqual(plan("rata-rata pengeluaran per bulan tahun ini"), {
    tool: "queryTransactions",
    args: {
      from: "2026-01-01",
      to: TODAY,
      type: "expense",
      groupBy: "month",
      metric: "avg",
    },
  });
  assert.deepEqual(plan("total pengeluaran 3 bulan terakhir per bulan"), {
    tool: "queryTransactions",
    args: {
      from: "2026-09-19",
      to: TODAY,
      type: "expense",
      groupBy: "month",
    },
  });
  assert.deepEqual(plan("berapa kali jajan bulan ini"), {
    tool: "queryTransactions",
    args: {
      from: "2026-12-01",
      to: TODAY,
      type: "expense",
      metric: "count",
    },
  });
});

test("aggregate questions resolve account and category mentions", () => {
  const candidates = {
    accounts: [{ id: "acc-bca", name: "BCA" }],
    categories: [{ id: "cat-food", name: "Food" }],
  };
  assert.deepEqual(plan("transaksi terbesar di BCA tahun ini", candidates), {
    tool: "queryTransactions",
    args: { from: "2026-01-01", to: TODAY, accountName: "BCA", metric: "max" },
  });
  assert.deepEqual(plan("total Food bulan ini", candidates), {
    tool: "queryTransactions",
    args: { from: "2026-12-01", to: TODAY, categoryName: "Food" },
  });
});

test("aggregate phrasing never hijacks another module's rule", () => {
  assert.deepEqual(plan("total saldo gue"), { tool: "getAccountBalances", args: {} });
  assert.deepEqual(
    plan("total budget makan", { categories: [{ id: "cat-makan", name: "Makan" }] }),
    { tool: "getBudgetStatus", args: {} },
  );
  assert.deepEqual(plan("total utang gue"), { tool: "getDebtsSummary", args: {} });
  assert.deepEqual(plan("total split bill gue"), {
    tool: "getSplitBillsSummary",
    args: {},
  });
  assert.deepEqual(plan("total transfer bulan ini"), {
    tool: "getTransfersSummary",
    args: { period: "this_month" },
  });
});

test("aggregate questions with an unparsable range never collapse to this month", () => {
  assert.equal(plan("rata-rata pengeluaran minggu lalu"), null);
  assert.equal(plan("total pengeluaran kemarin"), null);
  assert.equal(plan("total pengeluaran januari"), null);
});

test("unknown filter content leaves the aggregate question to the model", () => {
  // The rule cannot resolve "kopi" to a filter, so it must not answer a broad
  // aggregate as if it were the kopi total.
  assert.equal(plan("total kopi 3 bulan terakhir per bulan"), null);
  assert.equal(plan("total kopi susu gula aren boba bulan ini"), null);
  // Plain spending without aggregate phrasing keeps the summary rule.
  assert.deepEqual(plan("pengeluaran 3 bulan terakhir"), {
    tool: "getSpendingSummary",
    args: { from: "2026-09-19", to: TODAY },
  });
});

test("any rule declines when the message carries content it cannot filter", () => {
  // A person, a goal name or a merchant is not silently ignored by a summary.
  assert.equal(plan("utang ke budi berapa"), null);
  assert.equal(plan("goal motor progress"), null);
  assert.equal(
    plan("transaksi kopi di BCA", { accounts: [{ id: "acc-bca", name: "BCA" }] }),
    null,
  );
  // Known words still plan.
  assert.deepEqual(plan("utang gue berapa"), { tool: "getDebtsSummary", args: {} });
});

test("action intents with a missing detail never plan a data summary", () => {
  // The draft builders could not complete these, so the model should ask for
  // the missing amount/account instead of getting an unrelated summary.
  assert.equal(plan("buat goal liburan"), null);
  assert.equal(plan("beli saham BBCA"), null);
  assert.equal(plan("beli crypto BTC"), null);
  assert.equal(plan("buat budget makan"), null);
  assert.equal(plan("bayar utang budi"), null);
  assert.equal(plan("transfer 500rb dari BCA ke Mandiri"), null);
  assert.equal(plan("tolong buat goal motor"), null);
  // Data questions with the same nouns still plan.
  assert.deepEqual(plan("progress goal gue"), { tool: "getGoalsSummary", args: {} });
  assert.deepEqual(plan("portfolio saham gue"), { tool: "getInvestmentSummary", args: {} });
  assert.deepEqual(plan("transfer gue bulan ini"), {
    tool: "getTransfersSummary",
    args: { period: "this_month" },
  });
});

test("spending falls back to this month without a range", () => {
  assert.deepEqual(plan("berapa pengeluaran gue"), {
    tool: "getSpendingSummary",
    args: { period: "this_month" },
  });
  assert.deepEqual(plan("bulan ini habis berapa"), {
    tool: "getSpendingSummary",
    args: { period: "this_month" },
  });
});

test("resolves an account mention to accountId", () => {
  const candidates = {
    accounts: [
      { id: "acc-bca-utama", name: "BCA Utama" },
      { id: "acc-mandiri", name: "Mandiri" },
    ],
  };
  assert.deepEqual(plan("transaksi di BCA Utama", candidates), {
    tool: "searchTransactions",
    args: { accountId: "acc-bca-utama" },
  });
});

test("resolves a category mention to categoryId", () => {
  const candidates = { categories: [{ id: "cat-food", name: "Food & Drinks" }] };
  assert.deepEqual(plan("transaksi Food & Drinks", candidates), {
    tool: "searchTransactions",
    args: { categoryId: "cat-food" },
  });
});

test("account mention wins over category mention", () => {
  const candidates = {
    accounts: [{ id: "acc-bca", name: "BCA" }],
    categories: [{ id: "cat-food", name: "Food" }],
  };
  assert.deepEqual(plan("transaksi BCA Food", candidates), {
    tool: "searchTransactions",
    args: { accountId: "acc-bca" },
  });
});

test("transaction search needs a resolvable entity", () => {
  assert.equal(plan("transaksi BCA"), null);
  assert.equal(plan("transaksi tanpa nama"), null);
});

test("how-to questions never plan", () => {
  for (const text of [
    "gimana cara bikin budget",
    "cara cek saldo",
    "how to split bill",
    "apa itu net worth",
    "gimana cara lihat pengeluaran 3 bulan terakhir",
    "gimana cara lihat pola belanja",
    "how to check data health",
    "cara interval beli kopi",
  ]) {
    assert.equal(plan(text), null, text);
  }
});

test("data questions phrased with 'gimana' still plan", () => {
  // First-person marker: about the user's own data, not how the app works.
  assert.deepEqual(plan("pola belanja gue gimana"), {
    tool: "getSpendingPatterns",
    args: {},
  });
  // Without a first-person marker it stays a how-to question (see above).
  assert.equal(plan("gimana cara lihat pola belanja"), null);
});

test("safe-to-spend needs a spending context", () => {
  // "aman" alone is not a safe-to-spend question.
  assert.equal(plan("apakah data aman"), null);
  assert.deepEqual(plan("aman gak buat jajan"), {
    tool: "getSafeToSpend",
    args: {},
  });
});

test("returns null when no rule matches", () => {
  assert.equal(plan("halo pocky"), null);
  assert.equal(plan(""), null);
  assert.equal(plan("mau makan siang"), null);
  assert.equal(plan("cuaca hari ini"), null);
});

test("rules are exported, ordered and uniquely identified", () => {
  assert.ok(Array.isArray(PLANNER_RULES));
  const ids = PLANNER_RULES.map((rule) => rule.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const rule of PLANNER_RULES) {
    assert.equal(typeof rule.plan, "function");
    assert.ok(rule.keywords.length > 0);
  }
  // Most specific first: "split bill" is handled before the generic "bill".
  assert.ok(ids.indexOf("split-bills") < ids.indexOf("due-items"));
});

test("action intent: spend verbs with an amount, with or without a lead-in", () => {
  // The regression: "beli ketoprak pakai krom 18rb" was not an action intent,
  // so no proposal tools were offered and Pocky refused.
  assert.equal(isActionIntent("beli ketoprak pakai krom 18rb"), true);
  assert.equal(isActionIntent("tadi beli ketoprak 18rb"), true);
  assert.equal(isActionIntent("kemarin jajan kopi 10rb"), true);
  assert.equal(isActionIntent("bayar parkir 5rb"), true);
  assert.equal(isActionIntent("catat kopi 10rb"), true);
  // No amount: a question, not an action.
  assert.equal(isActionIntent("bisa beli ga"), false);
  assert.equal(isActionIntent("harga bitcoin sekarang"), false);
  assert.equal(isActionIntent("berapa saldo ku"), false);
  // Module words still work on their own.
  assert.equal(isActionIntent("buat goal liburan"), true);
});

test("transaction search keeps period, amount and limit filters", () => {
  const candidates = { accounts: [{ id: "acc-bca", name: "BCA" }] };
  assert.deepEqual(plan("transaksi BCA 3 bulan terakhir", candidates), {
    tool: "searchTransactions",
    args: { accountId: "acc-bca", from: "2026-09-19", to: TODAY },
  });
  assert.deepEqual(plan("transaksi BCA 500rb", candidates), {
    tool: "searchTransactions",
    args: { accountId: "acc-bca", query: "500rb" },
  });
  assert.deepEqual(plan("top 10 transaksi BCA", candidates), {
    tool: "searchTransactions",
    args: { accountId: "acc-bca", limit: 10 },
  });
  // An explicit period that cannot be parsed never collapses to a full list.
  assert.equal(plan("transaksi BCA minggu lalu", candidates), null);
});

test("category search keeps the same filters", () => {
  const candidates = { categories: [{ id: "cat-food", name: "Food" }] };
  assert.deepEqual(plan("transaksi Food tahun lalu", candidates), {
    tool: "searchTransactions",
    args: { categoryId: "cat-food", from: "2025-01-01", to: "2025-12-31" },
  });
});

test("asset price questions plan a quote lookup, not a holding summary", () => {
  assert.deepEqual(plan("harga saham BBCA"), {
    tool: "lookupAssetPrice",
    args: { symbol: "BBCA" },
  });
  assert.deepEqual(plan("harga bitcoin"), {
    tool: "lookupAssetPrice",
    args: { symbol: "BTC", kind: "crypto" },
  });
  // All-caps sentences: "HARGA" is not a ticker.
  assert.deepEqual(plan("HARGA BBCA"), {
    tool: "lookupAssetPrice",
    args: { symbol: "BBCA" },
  });
  // A price question without a symbol declines instead of showing holdings.
  assert.equal(plan("harga saham"), null);
  // Without a price word the holding summary still plans.
  assert.deepEqual(plan("portfolio saham gue"), {
    tool: "getInvestmentSummary",
    args: {},
  });
});

test("transfer safety questions never fall through to a transfer summary", () => {
  assert.equal(plan("aman gak transfer 500rb"), null);
  assert.equal(plan("aman gak transfer"), null);
  // A plain transfer question keeps the summary.
  assert.deepEqual(plan("transfer gue bulan ini"), {
    tool: "getTransfersSummary",
    args: { period: "this_month" },
  });
});

test("a declined aggregate never falls back to the generic spending summary", () => {
  // "kopi" is an unresolved item filter: the aggregate refuses, and spending
  // must refuse too instead of totalling every expense.
  assert.equal(plan("total pengeluaran kopi bulan ini"), null);
  assert.equal(plan("pengeluaran kopi 3 bulan terakhir"), null);
  // A named category the summary cannot filter also declines.
  const candidates = { categories: [{ id: "cat-food", name: "Food" }] };
  assert.equal(plan("pengeluaran Food 3 bulan terakhir", candidates), null);
  // Plain spending without extra content still plans.
  assert.deepEqual(plan("pengeluaran 3 bulan terakhir"), {
    tool: "getSpendingSummary",
    args: { from: "2026-09-19", to: TODAY },
  });
});