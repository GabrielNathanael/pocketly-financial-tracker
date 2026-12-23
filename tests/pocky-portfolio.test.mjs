// Portfolio manager behavior: allocation/P-L math, net-worth history stats,
// the planner mapping and the conditional portfolio prompt note.
import test from "node:test";
import assert from "node:assert/strict";
import {
  computePortfolioHoldingMetrics,
  findPockyTool,
  summarizeNetWorthHistory,
  summarizePortfolioByClass,
} from "../src/lib/pocky/ai/tools.ts";
import { planToolCall } from "../src/lib/pocky/ai/planner.ts";
import { composePockyPrompt } from "../src/lib/pocky/ai/prompt.ts";

const TODAY = "2026-12-18";

function plan(text) {
  return planToolCall(text, { today: TODAY });
}

// ---------------------------------------------------------------- allocation

test("allocation is per currency and uses market value when priced", () => {
  const metrics = computePortfolioHoldingMetrics([
    { cost: 1_000, costCurrency: "USD", marketValue: 3_000, marketCurrency: "USD" },
    { cost: 3_000, costCurrency: "USD" }, // unpriced: falls back to cost
    { cost: 2_000, costCurrency: "IDR", marketValue: 2_500, marketCurrency: "IDR" },
  ]);
  // USD bucket: 3000 market + 3000 cost -> 50/50.
  assert.equal(metrics[0].allocationBasis, "market");
  assert.equal(metrics[0].allocationPct, 50);
  assert.equal(metrics[1].allocationBasis, "cost");
  assert.equal(metrics[1].allocationPct, 50);
  // IDR is its own bucket: never mixed into the USD total.
  assert.equal(metrics[2].allocationPct, 100);
});

test("unrealized P/L only exists when cost and market share a currency", () => {
  const [same, different, zeroCost, unpriced] = computePortfolioHoldingMetrics([
    { cost: 1_000, costCurrency: "USD", marketValue: 1_250, marketCurrency: "USD" },
    { cost: 1_000, costCurrency: "USD", marketValue: 1_250, marketCurrency: "IDR" },
    { cost: 0, costCurrency: "USD", marketValue: 10, marketCurrency: "USD" },
    { cost: 500, costCurrency: "SGD" },
  ]);
  assert.equal(same.unrealizedPnl, 250);
  assert.equal(same.pnlPct, 25);
  assert.equal(different.unrealizedPnl, null);
  assert.equal(different.pnlPct, null);
  assert.equal(zeroCost.unrealizedPnl, null);
  assert.equal(unpriced.unrealizedPnl, null);
  assert.equal(unpriced.allocationBasis, "cost");
});

test("an empty portfolio has no metrics and no division by zero", () => {
  assert.deepEqual(computePortfolioHoldingMetrics([]), []);
  const [only] = computePortfolioHoldingMetrics([
    { cost: 0, costCurrency: "IDR", marketValue: 0, marketCurrency: "IDR" },
  ]);
  assert.equal(only.allocationPct, 0);
  assert.equal(only.allocationBasis, "cost");
});

test("asset-class totals keep one row per class and currency", () => {
  const classes = summarizePortfolioByClass([
    { kind: "stock", cost: 100, costCurrency: "USD", marketValue: 150, marketCurrency: "USD" },
    { kind: "stock", cost: 200, costCurrency: "IDR", marketValue: 250, marketCurrency: "IDR" },
    { kind: "stock", cost: 50, costCurrency: "USD" }, // merges into the USD stock row
    { kind: "crypto", cost: 50, costCurrency: "USD" },
  ]);
  assert.deepEqual(classes, [
    { kind: "crypto", currency: "USD", cost: 50, market: 0 },
    { kind: "stock", currency: "IDR", cost: 200, market: 250 },
    { kind: "stock", currency: "USD", cost: 150, market: 150 },
  ]);
});

// --------------------------------------------------------------- history

test("history stats: change is newest vs oldest, plus min/max", () => {
  assert.deepEqual(summarizeNetWorthHistory([150, 140, 130]), {
    change: 20,
    changePct: 15.4,
    min: 130,
    max: 150,
  });
  // One point: no change, itself as min and max.
  assert.deepEqual(summarizeNetWorthHistory([150]), {
    change: 0,
    changePct: 0,
    min: 150,
    max: 150,
  });
  // A zero base cannot give a percentage.
  assert.deepEqual(summarizeNetWorthHistory([100, 0]), {
    change: 100,
    changePct: null,
    min: 0,
    max: 100,
  });
  // Non-finite values are ignored; nothing left means null.
  assert.equal(summarizeNetWorthHistory([]), null);
  assert.equal(summarizeNetWorthHistory([Number.NaN]), null);
  assert.deepEqual(summarizeNetWorthHistory([Number.NaN, 10, 20]), {
    change: -10,
    changePct: -50,
    min: 10,
    max: 20,
  });
});

// ---------------------------------------------------------------- registry

test("getNetWorthHistory is a wealth tool with a day window", () => {
  const tool = findPockyTool("getNetWorthHistory");
  assert.ok(tool);
  assert.equal(tool.domain, "wealth");
  assert.deepEqual(tool.params, ["days?"]);
  assert.equal(tool.schema.parse({}).days, 90);
  assert.equal(tool.schema.parse({ days: 30 }).days, 30);
  assert.equal(tool.schema.parse({ days: "7" }).days, 7);
  assert.equal(tool.schema.parse({ days: 500 }).days, 365);
  assert.throws(() => tool.schema.parse({ days: 0 }));
  assert.throws(() => tool.schema.parse({ days: "abc" }));
  assert.match(tool.description, /day window/);
  assert.match(tool.description, /getNetWorthSummary/);
});

test("the investment tool describes holding value, not a quote, with cached prices", () => {
  const description = findPockyTool("getInvestmentSummary").description;
  assert.match(description, /not a public quote/);
  assert.match(description, /cached/);
  assert.match(description, /may be stale/);
  assert.match(description, /lookupAssetPrice/);
  assert.match(description, /at cost/);
  assert.match(description, /allocation/);
  assert.match(description, /unrealized P\/L/);
});

// ---------------------------------------------------------------- planner

test("planner maps net worth with a period to the history tool", () => {
  // 2026-09-19 .. 2026-12-18 inclusive = 91 days.
  assert.deepEqual(plan("net worth 3 bulan terakhir"), {
    tool: "getNetWorthHistory",
    args: { days: 91 },
  });
  assert.deepEqual(plan("kekayaan 30 hari terakhir"), {
    tool: "getNetWorthHistory",
    args: { days: 30 },
  });
  // "this year" ends today, so the window is the year to date.
  assert.deepEqual(plan("net worth tahun ini"), {
    tool: "getNetWorthHistory",
    args: { days: 352 },
  });
});

test("planner keeps the current net worth summary without a period", () => {
  assert.deepEqual(plan("net worth sekarang"), { tool: "getNetWorthSummary", args: {} });
  assert.deepEqual(plan("aset gw gimana"), { tool: "getNetWorthSummary", args: {} });
});

test("planner never collapses a past period into the history window", () => {
  // The history tool counts back from today: last year is not the last 12 months.
  assert.equal(plan("net worth tahun lalu"), null);
  assert.equal(plan("net worth 2025"), null);
  assert.equal(plan("net worth minggu lalu"), null);
});

test("planner keeps portfolio questions on the investment summary", () => {
  assert.deepEqual(plan("portfolio saham gue"), { tool: "getInvestmentSummary", args: {} });
  assert.deepEqual(plan("kinerja investasi"), { tool: "getInvestmentSummary", args: {} });
  assert.deepEqual(plan("alokasi portofolio"), { tool: "getInvestmentSummary", args: {} });
  // Buy/sell phrasing stays an action, never a summary.
  assert.equal(plan("beli saham BBCA"), null);
});

// ----------------------------------------------------------------- prompt

const PROMPT_BASE = {
  language: "id",
  domain: "wealth",
  tools: [],
  memories: [],
  history: [],
  context: {},
};

test("portfolio-shaped messages inject the portfolio playbook", () => {
  for (const message of [
    "portfolio gw gimana",
    "portofolio gue",
    "kinerja investasi",
    "net worth 3 bulan terakhir",
    "alokasi portofolio",
    "aset gw gimana",
    "my crypto holdings",
  ]) {
    const prompt = composePockyPrompt({ ...PROMPT_BASE, message });
    assert.ok(prompt.includes("Portfolio check"), message);
  }
});

test("the portfolio playbook gathers evidence, stays general and offers a refresh", () => {
  const prompt = composePockyPrompt({ ...PROMPT_BASE, message: "portfolio gw gimana" });
  assert.ok(prompt.includes("gather evidence with the available tools"));
  assert.ok(prompt.includes("investment summary"));
  assert.ok(prompt.includes("net worth (history with the requested day window"));
  assert.ok(prompt.includes("exchange rates"));
  assert.ok(prompt.includes("recurring/spending summaries"));
  assert.ok(prompt.includes("allocation and concentration"));
  assert.ok(prompt.includes("liquidity"));
  assert.ok(prompt.includes("unrealized P/L only where cost and market currency match"));
  assert.ok(prompt.includes("never a specific buy/sell pick"));
  // A possible stale price is offered as a refresh, never explained as a cache.
  assert.ok(prompt.includes("offer the price refresh in one short line"));
  assert.equal(prompt.includes("cached prices may be stale"), false);
  assert.equal(prompt.includes("end with one disclaimer line"), false);
});

test("plain and non-portfolio messages never pay for the playbook", () => {
  for (const message of [
    "halo pocky",
    "berapa saldo gw",
    "gimana keuangan gw",
    "beli saham BBCA",
    "harga bitcoin sekarang",
  ]) {
    const prompt = composePockyPrompt({ ...PROMPT_BASE, message });
    assert.ok(!prompt.includes("Portfolio check"), message);
  }
});

test("a portfolio turn stays within the analysis size cap", () => {
  const prompt = composePockyPrompt({
    ...PROMPT_BASE,
    message: "portfolio gw gimana",
    tools: [
      { name: "getInvestmentSummary", domain: "wealth", description: "Holdings.", params: [] },
      { name: "getNetWorthSummary", domain: "wealth", description: "Net worth.", params: [] },
      {
        name: "getNetWorthHistory",
        domain: "wealth",
        description: "Net worth history.",
        params: ["days?"],
      },
    ],
    nativeTools: true,
  });
  assert.ok(prompt.length <= 4_100, `prompt is ${prompt.length} chars`);
});
