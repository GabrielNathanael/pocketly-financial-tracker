import test from "node:test";
import assert from "node:assert/strict";
import {
  CORE_TOOL_PRIORITY,
  TOOL_SEARCH_CORE_MAX,
  TOOL_SEARCH_MAX_RESULTS,
  TOOL_SEARCH_MAX_TOTAL,
  TOOL_SEARCH_MIN_OFFERED,
  TOOL_SEARCH_TOOL_NAME,
  mergeDiscoveredTools,
  searchTools,
  searchToolsSchema,
  selectCoreTools,
  shouldEnableToolSearch,
  tokenizeToolQuery,
} from "../src/lib/pocky/ai/tool-search.ts";
import {
  POCKY_SEARCH_TOOLS_TOOL,
  POCKY_TOOLS,
  findPockyTool,
  toGeminiFunctionDeclarations,
  toolsForDomain,
} from "../src/lib/pocky/ai/tools.ts";
import { runPockyAgentLoop } from "../src/lib/pocky/ai/agent-loop.ts";

/** Minimal catalog entry: the search only reads name, domain and description. */
function tool(name, domain, description = "A tool.") {
  return { name, domain, description, params: [] };
}

// ---------------------------------------------------------------------------
// Ranking
// ---------------------------------------------------------------------------

test("an exact tool name always ranks first", () => {
  const catalog = [
    tool("getBudgetStatus", "planning", "Budget limits versus actual spending."),
    tool("getSpendingSummary", "ledger", "Income and expense per currency."),
    tool("getReportInsights", "insight", "Period KPIs and top categories."),
  ];
  assert.equal(searchTools("getBudgetStatus", catalog)[0].name, "getBudgetStatus");
  // Separators/case do not matter, and the words alone still find it.
  assert.equal(searchTools("get budget status", catalog)[0].name, "getBudgetStatus");
});

test("the routed domain wins a tie", () => {
  const catalog = [
    tool("alphaSpending", "ledger", "Shared spending rows."),
    tool("betaSpending", "insight", "Shared spending rows."),
  ];
  // Same name/description evidence: the initial domain breaks the tie.
  assert.deepEqual(
    searchTools("spending", catalog, { initialDomain: "insight" }).map((hit) => hit.name),
    ["betaSpending", "alphaSpending"],
  );
  // No domain hint: deterministic alphabetical order.
  assert.deepEqual(
    searchTools("spending", catalog).map((hit) => hit.name),
    ["alphaSpending", "betaSpending"],
  );
});

test("a name hit outranks a description hit", () => {
  const catalog = [
    tool("getTagSummary", "insight", "Expense totals per tag."),
    tool("getReportInsights", "insight", "Period KPIs, tag counts and categories."),
  ];
  const hits = searchTools("tag", catalog);
  assert.equal(hits[0].name, "getTagSummary");
  assert.ok(hits[0].score > hits[1].score);
});

test("Indonesian words match through synonyms and domain keywords", () => {
  // saldo -> balance: a name hit on getAccountBalances.
  const saldo = searchTools("saldo", POCKY_TOOLS);
  assert.equal(saldo[0].name, "getAccountBalances");
  // kurs -> exchange/rate: the exchange tool, not a random one.
  assert.equal(searchTools("kurs", POCKY_TOOLS)[0].name, "getExchangeRates");
  // laporan -> report: an insight tool leads.
  assert.equal(searchTools("laporan", POCKY_TOOLS)[0].domain, "insight");
});

test("price words can load the asset quote tool on a general turn", () => {
  for (const query of ["harga bitcoin", "price btc", "koin kripto", "ticker saham"]) {
    const hits = searchTools(query, POCKY_TOOLS);
    assert.ok(
      hits.some((hit) => hit.name === "lookupAssetPrice"),
      `${query} -> ${hits.map((hit) => hit.name).join(", ")}`,
    );
  }
});

test("no overlap means no hits", () => {
  const catalog = [tool("getBudgetStatus", "planning", "Budget limits.")];
  assert.deepEqual(searchTools("zzzqqq", catalog), []);
  assert.deepEqual(searchTools("", catalog), []);
});

test("a search returns at most five unique tools", () => {
  assert.equal(TOOL_SEARCH_MAX_RESULTS, 5);
  const catalog = Array.from({ length: 9 }, (_, index) =>
    tool(`alphaTool${index}`, "general", "Alpha rows."),
  );
  // A duplicated catalog entry is still one tool.
  const withDuplicate = [...catalog, tool("alphaTool0", "general", "Alpha rows.")];
  const hits = searchTools("alpha", withDuplicate);
  assert.equal(hits.length, 5);
  assert.equal(new Set(hits.map((hit) => hit.name)).size, 5);
  // An explicit bigger limit is clamped to the cap.
  assert.equal(searchTools("alpha", withDuplicate, { limit: 50 }).length, 5);
});

test("excluded names are never returned", () => {
  const hits = searchTools("spending", POCKY_TOOLS, { exclude: ["getSpendingSummary"] });
  assert.ok(hits.every((hit) => hit.name !== "getSpendingSummary"));
});

test("the meta-tool never returns itself", () => {
  const catalog = [...POCKY_TOOLS, POCKY_SEARCH_TOOLS_TOOL];
  for (const query of ["search tools", "search_tools", "meta tool query"]) {
    const hits = searchTools(query, catalog);
    assert.ok(
      hits.every((hit) => hit.name !== TOOL_SEARCH_TOOL_NAME),
      `${query} returned search_tools`,
    );
  }
});

test("the query tokenizer drops filler and expands synonyms", () => {
  assert.deepEqual(tokenizeToolQuery("Get Budget Status"), ["budget", "status"]);
  assert.deepEqual(tokenizeToolQuery("getAccountBalances"), ["account", "balances"]);
  assert.ok(tokenizeToolQuery("saldo").includes("balance"));
  assert.deepEqual(tokenizeToolQuery("   "), []);
});

// ---------------------------------------------------------------------------
// Core/discoverable split and the enable threshold
// ---------------------------------------------------------------------------

test("every domain has a documented core priority list", () => {
  for (const domain of ["general", "ledger", "planning", "wealth", "social", "insight", "help"]) {
    assert.ok(Array.isArray(CORE_TOOL_PRIORITY[domain]), domain);
    assert.ok(CORE_TOOL_PRIORITY[domain].length > 0, domain);
  }
});

test("core selection keeps 1-5 real domain tools, the rest is discoverable", () => {
  for (const domain of Object.keys(CORE_TOOL_PRIORITY)) {
    const domainTools = toolsForDomain(domain);
    const core = selectCoreTools(domain, domainTools);
    assert.ok(core.length >= 1 && core.length <= TOOL_SEARCH_CORE_MAX, `${domain}: ${core.length}`);
    const coreNames = new Set(core.map((entry) => entry.name));
    for (const entry of core) {
      assert.ok(
        domainTools.some((candidate) => candidate.name === entry.name),
        `${entry.name} is not a ${domain} tool`,
      );
    }
    // Everything left in the domain is still reachable through a search.
    for (const entry of domainTools) {
      if (coreNames.has(entry.name)) continue;
      const hits = searchTools(entry.name, POCKY_TOOLS, { exclude: [...coreNames] });
      assert.ok(hits.some((hit) => hit.name === entry.name), `${entry.name} not discoverable`);
    }
  }
});

test("the insight core keeps the analysis tools and snapshot", () => {
  assert.deepEqual(
    selectCoreTools("insight", toolsForDomain("insight")).map((entry) => entry.name),
    [
      "getFinancialHealthSnapshot",
      "getReportInsights",
      "getSafeToSpend",
      "getSpendingPatterns",
      "getMicroSpending",
      "queryTransactions",
      "getFixedCostRatio",
      "getBudgetRatio",
    ],
  );
});

test("web search is core in general, wealth and planning", () => {
  // A web/news question in these domains must not need a search round first.
  for (const domain of ["general", "wealth", "planning"]) {
    const core = selectCoreTools(domain, toolsForDomain(domain)).map((entry) => entry.name);
    assert.ok(core.includes("webSearch"), `${domain}: ${core.join(", ")}`);
  }
  // ...and nowhere else: the remaining domains have no web tool in core.
  for (const domain of ["ledger", "social", "insight", "help"]) {
    const core = selectCoreTools(domain, toolsForDomain(domain)).map((entry) => entry.name);
    assert.ok(!core.includes("webSearch"), `${domain}: ${core.join(", ")}`);
  }
  assert.deepEqual(
    selectCoreTools("general", toolsForDomain("general")).map((entry) => entry.name),
    [
      "getFinancialHealthSnapshot",
      "getAccountBalances",
      "getSpendingSummary",
      "getBudgetStatus",
      "getDueItems",
      "getSafeToSpend",
      "queryTransactions",
      "webSearch",
    ],
  );
});

test("tool search is enabled for every non-empty domain with discoverable tools", () => {
  assert.equal(TOOL_SEARCH_MIN_OFFERED, 1);
  assert.equal(shouldEnableToolSearch(10, 15), true);
  assert.equal(shouldEnableToolSearch(8, 1), true);
  assert.equal(shouldEnableToolSearch(TOOL_SEARCH_MIN_OFFERED, 5), true);
  assert.equal(shouldEnableToolSearch(0, 5), false);
  assert.equal(shouldEnableToolSearch(10, 0), false); // nothing to discover
  assert.equal(shouldEnableToolSearch(0, 25), false); // no core set at all

  // Real catalog: every domain can discover the rest of the catalog.
  const enabled = ["general", "ledger", "planning", "wealth", "social", "insight", "help"].filter(
    (domain) =>
      shouldEnableToolSearch(
        toolsForDomain(domain).length,
        POCKY_TOOLS.length - selectCoreTools(domain, toolsForDomain(domain)).length,
      ),
  );
  assert.deepEqual(enabled, [
    "general",
    "ledger",
    "planning",
    "wealth",
    "social",
    "insight",
    "help",
  ]);
});

// ---------------------------------------------------------------------------
// Declaration merge and the meta-tool definition
// ---------------------------------------------------------------------------

test("the declaration merge never exceeds the 18-tool cap", () => {
  assert.equal(TOOL_SEARCH_MAX_TOTAL, 18);
  const current = Array.from({ length: 18 }, (_, index) => `tool${index}`);
  assert.deepEqual(mergeDiscoveredTools(current, ["tool18", "tool0"]), current);

  const partial = mergeDiscoveredTools(current.slice(0, 16), ["a", "b", "c"]);
  assert.equal(partial.length, 18);
  assert.deepEqual(partial.slice(16), ["a", "b"]);
});

test("real declarations merged with discoveries stay within the cap", () => {
  const initial = POCKY_TOOLS.slice(0, 18).map((entry) => entry.name);
  const merged = mergeDiscoveredTools(initial, [POCKY_TOOLS[18].name]);
  assert.equal(merged.length, 18);
  const declarations = toGeminiFunctionDeclarations(
    merged.map((name) => findPockyTool(name)),
  );
  assert.equal(declarations.length, 18);
  assert.equal(new Set(declarations.map((entry) => entry.name)).size, 18);
});

test("the search_tools meta-tool validates its query and is not an executor", () => {
  assert.equal(POCKY_SEARCH_TOOLS_TOOL.name, "search_tools");
  // The description explains the follow-up contract: declare, don't run.
  assert.match(POCKY_SEARCH_TOOLS_TOOL.description, /up to 5 more tools/);
  assert.match(POCKY_SEARCH_TOOLS_TOOL.description, /once per round/);
  assert.match(POCKY_SEARCH_TOOLS_TOOL.description, /executes nothing itself/);
  assert.match(POCKY_SEARCH_TOOLS_TOOL.description, /NEXT round/);
  assert.equal(searchToolsSchema.safeParse({ query: "saldo" }).success, true);
  assert.equal(searchToolsSchema.safeParse({ query: "x".repeat(120) }).success, true);
  assert.equal(searchToolsSchema.safeParse({ query: "x".repeat(121) }).success, false);
  assert.equal(searchToolsSchema.safeParse({ query: "   " }).success, false);
  assert.equal(searchToolsSchema.safeParse({}).success, false);
  // No ledger executor is ever resolved for it.
  assert.equal(findPockyTool("search_tools"), undefined);

  const declaration = toGeminiFunctionDeclarations([POCKY_SEARCH_TOOLS_TOOL])[0];
  assert.deepEqual(declaration.parameters.required, ["query"]);
  assert.equal(declaration.parameters.properties.query.type, "string");
  assert.match(declaration.parameters.properties.query.description, /keywords/i);
  assert.match(declaration.parameters.properties.query.description, /not a sentence/i);
});

// ---------------------------------------------------------------------------
// Loop integration: discovered tools join the turn, caps hold
// ---------------------------------------------------------------------------

/** Fake model: returns the queued responses, one per call, counting calls. */
function fakeModel(responses) {
  const calls = [];
  const callModel = async (args) => {
    calls.push(args);
    const index = Math.min(calls.length - 1, responses.length - 1);
    return responses[index];
  };
  return { callModel, calls };
}

/** All functionResponse parts of one recorded model call. */
function responsesOf(call) {
  return call.contents.flatMap((turn) => turn.parts).filter((part) => part.functionResponse);
}

test("a searched tool becomes callable from the next round and runs", async () => {
  const responses = [
    { text: "", functionCalls: [{ name: "search_tools", args: { query: "holdings" } }] },
    { text: "", functionCalls: [{ name: "getInvestmentSummary", args: {} }] },
    { text: "Investasi kamu aman.", functionCalls: [] },
  ];
  const offered = new Set(["getReportInsights", "search_tools"]);
  const loaded = [];
  const { callModel, calls } = fakeModel(responses);
  const outcome = await runPockyAgentLoop({
    prompt: "investasi gue",
    budget: 4,
    callModel,
    executeTool: async (call) => ({ ok: true, data: { tool: call.name } }),
    isToolOffered: (name) => offered.has(name),
    toolSearch: {
      catalog: POCKY_TOOLS,
      initialDomain: "insight",
      initialToolNames: ["getReportInsights", "search_tools"],
      onToolsDiscovered: (names) => {
        loaded.push(...names);
        for (const name of names) offered.add(name);
      },
    },
  });

  assert.equal(calls.length, 3);
  // "holdings" also hits lookupAssetPrice through its cross-reference.
  assert.deepEqual(loaded, ["getInvestmentSummary", "lookupAssetPrice"]);
  assert.equal(outcome.text, "Investasi kamu aman.");
  assert.equal(outcome.exhausted, false);
  assert.deepEqual(outcome.executed.getInvestmentSummary, { args: {}, ok: true });
  assert.deepEqual(outcome.executed.search_tools.loaded, [
    "getInvestmentSummary",
    "lookupAssetPrice",
  ]);

  // The functionResponse lists name + one-line description + domain.
  const searchResponse = responsesOf(calls[1]).find(
    (part) => part.functionResponse.name === "search_tools",
  );
  assert.ok(searchResponse);
  assert.equal(searchResponse.functionResponse.response.tools[0].name, "getInvestmentSummary");
  assert.equal(searchResponse.functionResponse.response.tools[0].domain, "wealth");
  assert.equal(typeof searchResponse.functionResponse.response.tools[0].description, "string");
});

test("a tool searched and called in the same round is only callable next round", async () => {
  const responses = [
    {
      text: "",
      functionCalls: [
        { name: "search_tools", args: { query: "investment" } },
        { name: "getInvestmentSummary", args: {} },
      ],
    },
    { text: "", functionCalls: [{ name: "getInvestmentSummary", args: {} }] },
    { text: "Sudah.", functionCalls: [] },
  ];
  const offered = new Set(["getReportInsights", "search_tools"]);
  const { callModel, calls } = fakeModel(responses);
  await runPockyAgentLoop({
    prompt: "investasi gue",
    budget: 4,
    callModel,
    executeTool: async (call) => ({ ok: true, data: { tool: call.name } }),
    isToolOffered: (name) => offered.has(name),
    toolSearch: {
      catalog: POCKY_TOOLS,
      initialDomain: "insight",
      initialToolNames: ["getReportInsights", "search_tools"],
      onToolsDiscovered: (names) => names.forEach((name) => offered.add(name)),
    },
  });

  // Round 1 rejected the not-yet-offered tool even though the search ran.
  const firstRound = responsesOf(calls[1]).find(
    (part) => part.functionResponse.name === "getInvestmentSummary",
  );
  assert.equal(firstRound.functionResponse.response.ok, false);
  assert.match(String(firstRound.functionResponse.response.error), /not offered/i);
});

test("one search per round: a second search is answered with an error", async () => {
  const responses = [
    {
      text: "",
      functionCalls: [
        { name: "search_tools", args: { query: "investment" } },
        { name: "search_tools", args: { query: "budget" } },
      ],
    },
    { text: "Selesai.", functionCalls: [] },
  ];
  const { callModel, calls } = fakeModel(responses);
  const outcome = await runPockyAgentLoop({
    prompt: "cari",
    budget: 3,
    callModel,
    executeTool: async () => ({ ok: true }),
    isToolOffered: () => true,
    toolSearch: {
      catalog: POCKY_TOOLS,
      initialDomain: "insight",
      initialToolNames: ["search_tools"],
    },
  });
  assert.equal(calls.length, 2);
  const searchParts = responsesOf(calls[1]).filter(
    (part) => part.functionResponse.name === "search_tools",
  );
  assert.equal(searchParts.length, 2);
  assert.equal(searchParts[0].functionResponse.response.ok, true);
  assert.ok(searchParts[0].functionResponse.response.tools.length > 0);
  assert.equal(searchParts[1].functionResponse.response.ok, false);
  assert.match(String(searchParts[1].functionResponse.response.error), /one tool search/i);
  assert.equal(outcome.text, "Selesai.");
});

test("a search with no match says so and loads nothing", async () => {
  const responses = [
    { text: "", functionCalls: [{ name: "search_tools", args: { query: "zzzqqq" } }] },
    { text: "Tidak ada.", functionCalls: [] },
  ];
  let discovered = 0;
  const { callModel, calls } = fakeModel(responses);
  await runPockyAgentLoop({
    prompt: "cari",
    budget: 3,
    callModel,
    executeTool: async () => ({ ok: true }),
    isToolOffered: () => true,
    toolSearch: {
      catalog: POCKY_TOOLS,
      initialDomain: "insight",
      initialToolNames: ["search_tools"],
      onToolsDiscovered: (names) => {
        discovered += names.length;
      },
    },
  });
  assert.equal(discovered, 0);
  const part = responsesOf(calls[1]).find(
    (entry) => entry.functionResponse.name === "search_tools",
  );
  assert.deepEqual(part.functionResponse.response.tools, []);
  assert.match(String(part.functionResponse.response.message), /try other words/i);
});

test("the per-turn cap holds across searches: 18 total, never a duplicate", async () => {
  const catalog = Array.from({ length: 8 }, (_, index) =>
    tool(`alphaTool${index}`, "general", "Alpha rows."),
  );
  const responses = [
    { text: "", functionCalls: [{ name: "search_tools", args: { query: "alpha" } }] },
    { text: "", functionCalls: [{ name: "search_tools", args: { query: "alpha" } }] },
    { text: "Cukup.", functionCalls: [] },
  ];
  const initial = Array.from({ length: 15 }, (_, index) => `core${index}`);
  const offered = new Set([...initial, "search_tools"]);
  const loaded = [];
  const { callModel, calls } = fakeModel(responses);
  await runPockyAgentLoop({
    prompt: "alpha",
    budget: 4,
    callModel,
    executeTool: async () => ({ ok: true }),
    isToolOffered: (name) => offered.has(name),
    toolSearch: {
      catalog,
      initialDomain: "general",
      initialToolNames: [...initial, "search_tools"],
      onToolsDiscovered: (names) => {
        loaded.push(...names);
        for (const name of names) offered.add(name);
      },
    },
  });

  // 15 core + the meta-tool already count: only two slots were free.
  assert.equal(loaded.length, 2);
  assert.equal(new Set(loaded).size, 2);
  assert.ok(offered.size <= 18);

  // The LAST search of the third request (the first one is round 1's).
  const secondSearch = responsesOf(calls[2])
    .filter((entry) => entry.functionResponse.name === "search_tools")
    .at(-1);
  assert.deepEqual(secondSearch.functionResponse.response.tools, []);
  assert.match(String(secondSearch.functionResponse.response.message), /limit/i);
});

test("a search costs a normal round: with the last round it ends the turn", async () => {
  const { callModel, calls } = fakeModel([
    { text: "", functionCalls: [{ name: "search_tools", args: { query: "investment" } }] },
    { text: "never asked", functionCalls: [] },
  ]);
  const outcome = await runPockyAgentLoop({
    prompt: "investasi",
    budget: 1,
    callModel,
    executeTool: async () => ({ ok: true }),
    isToolOffered: () => true,
    toolSearch: {
      catalog: POCKY_TOOLS,
      initialDomain: "insight",
      initialToolNames: ["search_tools"],
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(outcome.exhausted, true);
});

test("search_tools is an unknown tool when tool search is not enabled", async () => {
  const { callModel, calls } = fakeModel([
    { text: "", functionCalls: [{ name: "search_tools", args: { query: "investment" } }] },
    { text: "Oke.", functionCalls: [] },
  ]);
  const outcome = await runPockyAgentLoop({
    prompt: "cari",
    budget: 3,
    callModel,
    executeTool: async () => ({ ok: true }),
    isToolOffered: () => false,
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(outcome.executed.search_tools, {
    args: { query: "investment" },
    ok: false,
    rejected: true,
  });
});

test("an invalid search query is a readable repair round", async () => {
  const { callModel, calls } = fakeModel([
    { text: "", functionCalls: [{ name: "search_tools", args: { query: "" } }] },
    { text: "Coba lagi nanti.", functionCalls: [] },
  ]);
  await runPockyAgentLoop({
    prompt: "cari",
    budget: 3,
    callModel,
    executeTool: async () => ({ ok: true }),
    isToolOffered: () => true,
    toolSearch: {
      catalog: POCKY_TOOLS,
      initialDomain: "insight",
      initialToolNames: ["search_tools"],
    },
  });
  const part = responsesOf(calls[1]).find(
    (entry) => entry.functionResponse.name === "search_tools",
  );
  assert.equal(part.functionResponse.response.ok, false);
  assert.match(String(part.functionResponse.response.error), /1-120/);
});
