import test from "node:test";
import assert from "node:assert/strict";
import {
  POCKY_TOOLS,
  findPockyTool,
  toolsForDomain,
} from "../src/lib/pocky/ai/tools.ts";

test("searchTransactions clamps limit and coerces strings", () => {
  const tool = findPockyTool("searchTransactions");
  assert.ok(tool);
  assert.equal(tool.schema.parse({}).limit, 5);
  assert.equal(tool.schema.parse({ limit: "7" }).limit, 7);
  assert.equal(tool.schema.parse({ limit: 50 }).limit, 20);
  assert.throws(() => tool.schema.parse({ limit: 0 }));
  assert.throws(() => tool.schema.parse({ limit: "abc" }));
});

test("searchTransactions validates dates and the from/to order", () => {
  const tool = findPockyTool("searchTransactions");
  assert.ok(tool);
  assert.doesNotThrow(() =>
    tool.schema.parse({ from: "2026-01-01", to: "2026-01-31" }),
  );
  assert.throws(() => tool.schema.parse({ from: "2026-02-01", to: "2026-01-31" }));
  assert.throws(() => tool.schema.parse({ from: "2026-02-31" }));
  assert.throws(() => tool.schema.parse({ from: "01-02-2026" }));
});

test("getDueItems clamps the horizon to 90 days and defaults to 30", () => {
  const tool = findPockyTool("getDueItems");
  assert.ok(tool);
  assert.equal(tool.schema.parse({}).days, 30);
  assert.equal(tool.schema.parse({ days: 14 }).days, 14);
  assert.equal(tool.schema.parse({ days: 500 }).days, 90);
  assert.throws(() => tool.schema.parse({ days: 0 }));
});

test("period tools reject unknown periods and default to this_month", () => {
  for (const name of ["getSpendingSummary", "getTransfersSummary", "getReportInsights"]) {
    const tool = findPockyTool(name);
    assert.ok(tool, name);
    assert.equal(tool.schema.parse({}).period, "this_month");
    assert.equal(tool.schema.parse({ period: "last_month" }).period, "last_month");
    assert.throws(() => tool.schema.parse({ period: "yesterday" }), name);
  }
});

test("getSpendingSummary accepts a bounded custom range (e.g. last 3 months)", () => {
  const tool = findPockyTool("getSpendingSummary");
  assert.ok(tool);
  const parsed = tool.schema.parse({ from: "2026-01-01", to: "2026-03-31" });
  assert.equal(parsed.from, "2026-01-01");
  assert.equal(parsed.to, "2026-03-31");
  // Partial range, reversed order and more than 366 days are rejected.
  assert.throws(() => tool.schema.parse({ from: "2026-01-01" }));
  assert.throws(() => tool.schema.parse({ to: "2026-01-31" }));
  assert.throws(() => tool.schema.parse({ from: "2026-03-01", to: "2026-01-01" }));
  assert.throws(() => tool.schema.parse({ from: "2025-01-01", to: "2026-03-01" }));
});

test("getExchangeRates normalizes currency codes and rejects invalid ones", () => {
  const tool = findPockyTool("getExchangeRates");
  assert.ok(tool);
  assert.deepEqual(tool.schema.parse({ currencies: [" idr ", "usd"] }).currencies, [
    "IDR",
    "USD",
  ]);
  assert.throws(() => tool.schema.parse({ currencies: ["RUPIAH"] }));
  assert.throws(() => tool.schema.parse({ currencies: ["12"] }));
  assert.throws(() => tool.schema.parse({ currencies: Array(11).fill("IDR") }));
});

test("utility insight tools accept no arguments", () => {
  for (const name of [
    "getSpendingPatterns",
    "getMicroSpending",
    "getBudgetRatio",
    "getFixedCostRatio",
    "getSafeToSpend",
    "getAgeOfMoney",
    "getDataHealth",
  ]) {
    const tool = findPockyTool(name);
    assert.ok(tool, name);
    assert.equal(tool.domain, "insight", name);
    assert.deepEqual(tool.schema.parse({}), {}, name);
    // Unknown keys are stripped, never forwarded to the query.
    assert.deepEqual(tool.schema.parse({ unexpected: true }), {}, name);
  }
});

test("getPurchaseInterval requires a trimmed 1-40 char keyword", () => {
  const tool = findPockyTool("getPurchaseInterval");
  assert.ok(tool);
  assert.deepEqual(tool.schema.parse({ keyword: "  kopi  " }), { keyword: "kopi" });
  assert.throws(() => tool.schema.parse({}));
  assert.throws(() => tool.schema.parse({ keyword: "" }));
  assert.throws(() => tool.schema.parse({ keyword: "   " }));
  assert.throws(() => tool.schema.parse({ keyword: "x".repeat(41) }));
  assert.doesNotThrow(() => tool.schema.parse({ keyword: "x".repeat(40) }));
});

test("lookupAssetPrice requires a 1-20 char symbol and an optional known kind", () => {
  const tool = findPockyTool("lookupAssetPrice");
  assert.ok(tool);
  assert.equal(tool.domain, "wealth");
  assert.deepEqual(tool.schema.parse({ symbol: "  bbca.jk " }), { symbol: "BBCA.JK" });
  assert.deepEqual(tool.schema.parse({ symbol: "btc", kind: "crypto" }), {
    symbol: "BTC",
    kind: "crypto",
  });
  assert.throws(() => tool.schema.parse({}));
  assert.throws(() => tool.schema.parse({ symbol: "" }));
  assert.throws(() => tool.schema.parse({ symbol: "   " }));
  assert.throws(() => tool.schema.parse({ symbol: "x".repeat(21) }));
  assert.doesNotThrow(() => tool.schema.parse({ symbol: "x".repeat(20) }));
  assert.throws(() => tool.schema.parse({ symbol: "BTC", kind: "commodity" }));
});

test("webSearch requires a trimmed 1-120 char query", () => {
  const tool = findPockyTool("webSearch");
  assert.ok(tool);
  assert.equal(tool.domain, "insight");
  assert.deepEqual(tool.schema.parse({ query: "  kurs usd  " }), { query: "kurs usd" });
  assert.throws(() => tool.schema.parse({}));
  assert.throws(() => tool.schema.parse({ query: "" }));
  assert.throws(() => tool.schema.parse({ query: "   " }));
  assert.throws(() => tool.schema.parse({ query: "x".repeat(121) }));
  assert.doesNotThrow(() => tool.schema.parse({ query: "x".repeat(120) }));
});

test("unknown tool names resolve to undefined", () => {
  assert.equal(findPockyTool("runSql"), undefined);
  assert.equal(findPockyTool("deleteAccount"), undefined);
  assert.equal(findPockyTool(""), undefined);
  assert.equal(findPockyTool(" getAccountBalances ").name, "getAccountBalances");
});

test("each domain exposes its expected tools", () => {
  const counts = {
    general: 11,
    ledger: 5,
    // 6 own planning tools plus webSearch shared from insight.
    planning: 7,
    // 5 own wealth tools plus webSearch shared from insight.
    wealth: 6,
    social: 1,
    // 12 insight tools (incl. getFinancialHealthSnapshot) plus the ledger-owned queryTransactions shared with it.
    insight: 13,
    help: 1,
  };
  for (const [domain, count] of Object.entries(counts)) {
    assert.equal(toolsForDomain(domain).length, count, domain);
  }
  assert.equal(POCKY_TOOLS.length, 30);
});

test("general exposes the core tools plus web search", () => {
  assert.deepEqual(
    toolsForDomain("general").map((tool) => tool.name),
    [
      "getFinancialHealthSnapshot",
      "getAccountBalances",
      "getSpendingSummary",
      "getBudgetStatus",
      "getDueItems",
      "getSafeToSpend",
      "queryTransactions",
      "getCreditCardStatus",
      "getDebtsSummary",
      "getAppHelp",
      "webSearch",
    ],
  );
});

test("domain filtering never leaks another domain (except general and shared tools)", () => {
  // Deliberate one-way sharing: queryTransactions is a ledger tool also useful
  // to insight, webSearch is an insight tool also useful to wealth and planning.
  const shared = {
    insight: new Set(["queryTransactions"]),
    wealth: new Set(["webSearch"]),
    planning: new Set(["webSearch"]),
  };
  for (const domain of ["ledger", "planning", "wealth", "social", "insight", "help"]) {
    for (const tool of toolsForDomain(domain)) {
      if (shared[domain]?.has(tool.name)) continue;
      assert.equal(tool.domain, domain, `${tool.name} in ${domain}`);
    }
  }
  // The sharing never spreads: webSearch stays out of ledger/social/help and
  // queryTransactions out of everything but ledger and insight.
  for (const domain of ["ledger", "social", "help"]) {
    assert.ok(
      !toolsForDomain(domain).some((tool) => tool.name === "webSearch"),
      `webSearch leaked into ${domain}`,
    );
  }
  for (const domain of ["planning", "wealth", "social", "help"]) {
    assert.ok(
      !toolsForDomain(domain).some((tool) => tool.name === "queryTransactions"),
      `queryTransactions leaked into ${domain}`,
    );
  }
});

test("tool registry entries are complete and uniquely named", () => {
  const names = new Set();
  for (const tool of POCKY_TOOLS) {
    assert.ok(tool.name, "name");
    assert.ok(!names.has(tool.name), `duplicate ${tool.name}`);
    names.add(tool.name);
    assert.ok(tool.description.length > 10, `${tool.name} description`);
    assert.ok(Array.isArray(tool.params), `${tool.name} params`);
    assert.ok(tool.schema, `${tool.name} schema`);
    assert.equal(typeof tool.schema.safeParse, "function", `${tool.name} schema shape`);
  }
});

test("every parameter documents itself with a describe()", () => {
  const missing = [];
  for (const tool of POCKY_TOOLS) {
    for (const [name, field] of Object.entries(tool.schema.shape ?? {})) {
      const description = field.description;
      if (!description || description.length < 8) missing.push(`${tool.name}.${name}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("bounded parameters document their enums, defaults and ranges", () => {
  const search = findPockyTool("searchTransactions").schema.shape;
  assert.match(search.limit.description, /default 5/);
  assert.match(search.limit.description, /20/);

  const due = findPockyTool("getDueItems").schema.shape;
  assert.match(due.days.description, /default 30/);
  assert.match(due.days.description, /90/);

  const summary = findPockyTool("getSpendingSummary").schema.shape;
  for (const period of ["this_month", "last_month", "this_year"]) {
    assert.match(summary.period.description, new RegExp(period));
  }
  assert.match(summary.from.description, /requires to/);
  assert.match(summary.to.description, /requires from/);

  const rates = findPockyTool("getExchangeRates").schema.shape;
  assert.match(rates.currencies.description, /ISO/);
  assert.match(rates.currencies.description, /10/);

  const lookup = findPockyTool("lookupAssetPrice").schema.shape;
  assert.match(lookup.symbol.description, /Ticker/);
  assert.match(lookup.kind.description, /crypto/);
  assert.match(lookup.kind.description, /etf/);
});

test("read tool descriptions state their boundaries", () => {
  const description = (name) => findPockyTool(name).description;
  assert.match(description("getAccountBalances"), /credit-card/i);
  assert.match(description("searchTransactions"), /raw matching rows/);
  assert.match(description("searchTransactions"), /getSpendingSummary/);
  assert.match(description("getSpendingSummary"), /arbitrary from\/to/);
  assert.match(description("queryTransactions"), /getSpendingSummary/);
  assert.match(description("queryTransactions"), /searchTransactions/);
  assert.match(description("queryTransactions"), /per currency/);
  assert.match(description("getReportInsights"), /no from\/to/);
  assert.match(description("getInvestmentSummary"), /at cost/);
  assert.match(description("getNetWorthSummary"), /missingRateCurrencies/);
  assert.match(description("getExchangeRates"), /perUsd/);
  assert.match(description("getExchangeRates"), /asOf/);
  assert.match(description("getExchangeRates"), /lookupAssetPrice/);
  assert.match(description("lookupAssetPrice"), /getInvestmentSummary/);
  assert.match(description("lookupAssetPrice"), /getExchangeRates/);
  assert.match(description("webSearch"), /getExchangeRates/);
  assert.match(description("webSearch"), /lookupAssetPrice/);
});
