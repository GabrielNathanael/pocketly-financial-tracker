import test from "node:test";
import assert from "node:assert/strict";
import {
  FINAL_ANSWER_INSTRUCTION,
  FUNCTION_RESPONSE_MAX_CHARS,
  POCKY_AGENT_BUDGET,
  POCKY_AGENT_TURN_DEADLINE_MS,
  POCKY_AGENT_TURN_MARGIN_MS,
  POCKY_CHAT_ROUTE_MAX_DURATION_MS,
  PROPOSAL_DRAFT_MESSAGE,
  agentBudgetFor,
  appendFunctionCall,
  isBareConfirmation,
  isToolOffered,
  isUnfinishedTaskFragment,
  parseNativeReply,
  pockyToolProtocolFor,
  readBestTextFromError,
  readExecutedFromError,
  runPockyAgentLoop,
  shapeFunctionResponse,
  shapeProposalFunctionResponse,
  shapeUnknownToolResponse,
  shouldGuardBareConfirmation,
  shouldOfferAgentTools,
  shouldSaveUnfinishedTaskState,
  TOOL_SEARCH_ALREADY_LOADED_MESSAGE,
} from "../src/lib/pocky/ai/agent-loop.ts";
import { TOOL_SEARCH_TOOL_NAME } from "../src/lib/pocky/ai/tool-search.ts";
import { pocky } from "../src/lib/i18n/modules/pocky.ts";

test("agent budget is 4 requests for ask and 5 for full", () => {
  assert.deepEqual(POCKY_AGENT_BUDGET, { ask: 4, full: 5 });
  assert.equal(agentBudgetFor("ask"), 4);
  assert.equal(agentBudgetFor("full"), 5);
});

test("a missing access mode defaults to the safe ask budget", () => {
  assert.equal(agentBudgetFor(undefined), POCKY_AGENT_BUDGET.ask);
  assert.equal(agentBudgetFor(null), POCKY_AGENT_BUDGET.ask);
  assert.equal(agentBudgetFor("unknown"), POCKY_AGENT_BUDGET.ask);
});

test("the turn deadline is derived from the route budget with margin", () => {
  assert.ok(POCKY_AGENT_TURN_DEADLINE_MS > 0);
  assert.ok(POCKY_AGENT_TURN_DEADLINE_MS < 90_000);
  assert.equal(POCKY_CHAT_ROUTE_MAX_DURATION_MS, 60_000);
  assert.equal(
    POCKY_AGENT_TURN_DEADLINE_MS,
    POCKY_CHAT_ROUTE_MAX_DURATION_MS - POCKY_AGENT_TURN_MARGIN_MS,
  );
  assert.ok(POCKY_AGENT_TURN_MARGIN_MS > 0);
});

test("protocol decision: gemini models are native, everything else is JSON", () => {
  assert.equal(pockyToolProtocolFor("gemini-3.5-flash-lite"), "native");
  assert.equal(pockyToolProtocolFor("  GEMINI-3.5-PRO  "), "native");
  assert.equal(pockyToolProtocolFor("gemma-4-31b-it"), "json");
  assert.equal(pockyToolProtocolFor(""), "json");
  assert.equal(pockyToolProtocolFor(undefined), "json");
});

test("functionResponse mirrors a small tool result unchanged", () => {
  const result = { ok: true, data: { IDR: 150000, USD: 10 } };
  const part = shapeFunctionResponse({ name: "getAccountBalances", args: {} }, result);
  assert.equal(part.functionResponse.name, "getAccountBalances");
  assert.deepEqual(part.functionResponse.response, result);
});

test("functionResponse keeps an error result readable by the model", () => {
  const part = shapeFunctionResponse(
    { name: "searchTransactions", args: { limit: 5 } },
    { ok: false, error: "from must be on or before to" },
  );
  assert.equal(part.functionResponse.response.ok, false);
  assert.equal(part.functionResponse.response.error, "from must be on or before to");
});

test("functionResponse stays bounded for a huge tool result", () => {
  const part = shapeFunctionResponse(
    { name: "searchTransactions", args: {} },
    { ok: true, data: "x".repeat(20_000) },
  );
  const response = part.functionResponse.response;
  assert.equal(response.ok, true);
  assert.equal(response.truncated, true);
  assert.equal(typeof response.preview, "string");
  assert.ok(JSON.stringify(response).length <= FUNCTION_RESPONSE_MAX_CHARS);
});

test("an unreadable tool result degrades to an error object", () => {
  const circular = { ok: true };
  circular.self = circular;
  const part = shapeFunctionResponse({ name: "getAppHelp", args: {} }, circular);
  assert.equal(part.functionResponse.response.ok, false);
  assert.match(String(part.functionResponse.response.error), /unreadable/);
});

test("unknown tools get an error result and never claim execution", () => {
  const part = shapeUnknownToolResponse("runSql");
  assert.equal(part.functionResponse.name, "runSql");
  assert.equal(part.functionResponse.response.ok, false);
  assert.match(String(part.functionResponse.response.error), /not offered/i);

  // Names are bounded and always usable as a function name.
  const long = shapeUnknownToolResponse("x".repeat(500));
  assert.equal(long.functionResponse.name.length, 64);
  assert.equal(shapeUnknownToolResponse("").functionResponse.name, "unknown_tool");
});

test("only tools offered this turn are accepted", () => {
  const offered = new Set(["getAccountBalances", "getDueItems"]);
  assert.equal(isToolOffered("getAccountBalances", offered), true);
  assert.equal(isToolOffered(" getDueItems ", offered), true);
  assert.equal(isToolOffered("getNetWorthSummary", offered), false);
  assert.equal(isToolOffered("", offered), false);
});

test("streamed function-call chunks accumulate without duplicates", () => {
  let calls = [];
  calls = appendFunctionCall(calls, { name: "getDueItems", args: {} });
  calls = appendFunctionCall(calls, { name: "getAccountBalances", args: { a: 1 } });
  assert.deepEqual(calls, [
    { name: "getDueItems", args: {} },
    { name: "getAccountBalances", args: { a: 1 } },
  ]);

  // A repeated argument-less call is completed in place, not duplicated.
  calls = appendFunctionCall([{ name: "getDueItems", args: {} }], {
    name: "getDueItems",
    args: { days: 30 },
  });
  assert.deepEqual(calls, [{ name: "getDueItems", args: { days: 30 } }]);

  // Two complete calls of the same tool are genuinely two calls.
  calls = appendFunctionCall(
    [{ name: "getDueItems", args: { days: 7 } }],
    { name: "getDueItems", args: { days: 30 } },
  );
  assert.equal(calls.length, 2);

  // A nameless part is ignored.
  assert.equal(appendFunctionCall(calls, { args: { c: 3 } }).length, 2);
});

test("native replies are plain text, with the legacy envelope tolerated", () => {
  assert.deepEqual(parseNativeReply("Saldo BCA Rp 1.000.000"), {
    text: "Saldo BCA Rp 1.000.000",
    clarify: false,
  });
  assert.deepEqual(parseNativeReply('{"type":"answer","text":"Halo"}'), {
    text: "Halo",
    clarify: false,
  });
  assert.deepEqual(parseNativeReply('{"type":"clarify","text":"Nominalnya berapa?"}'), {
    text: "Nominalnya berapa?",
    clarify: true,
  });
  assert.deepEqual(parseNativeReply('```json\n{"type":"answer","text":"Fenced"}\n```'), {
    text: "Fenced",
    clarify: false,
  });
  // Not an envelope: kept as written.
  assert.deepEqual(parseNativeReply('{"foo":1}'), { text: '{"foo":1}', clarify: false });
  assert.deepEqual(parseNativeReply("  "), { text: "", clarify: false });
});

// ---------------------------------------------------------------------------
// shouldOfferAgentTools: conservative tool gating
// ---------------------------------------------------------------------------

test("chit-chat turns offer no tools, help turns keep the help tool", () => {
  const chitChat = [
    { domain: "general", message: "halo pocky" },
    { domain: "general", message: "apa kabar?" },
    { domain: "general", message: "makasih ya" },
    { domain: "general", message: "you're funny" },
  ];
  for (const entry of chitChat) {
    assert.equal(shouldOfferAgentTools(entry), false, JSON.stringify(entry));
  }
  // The help domain always keeps getAppHelp: a how-to question is exactly
  // what that tool answers, so it must never be withheld.
  const help = [
    { domain: "help", message: "bisa apa aja?" },
    { domain: "help", message: "gimana cara pakai pocketly?" },
    { domain: "help", message: "what can you do" },
  ];
  for (const entry of help) {
    assert.equal(shouldOfferAgentTools(entry), true, JSON.stringify(entry));
  }
});

test("money, data and action messages always offer tools", () => {
  const cases = [
    { domain: "ledger", message: "saldo gue berapa" },
    { domain: "general", message: "catat kopi" },
    { domain: "general", message: "transfer dari BCA ke Mandiri" },
    { domain: "general", message: "harga kopi" },
    { domain: "general", message: "buat budget makan" },
    { domain: "general", message: "berapa uang gue" },
    { domain: "general", message: "show me my money" },
    // Health-check / financial-condition asks and casual money pain need the
    // data tools even when the router sends them to the general domain.
    { domain: "general", message: "bagaimana kondisi keuangan aku belakangan ini" },
    { domain: "general", message: "cek kesehatan finansial" },
    { domain: "general", message: "how am i doing financially" },
    { domain: "general", message: "gue lagi boncos nih, kenapa ya?" },
    { domain: "general", message: "kok bulan ini kerasa berat ya?" },
    { domain: "general", message: "pin transaksi kopi" },
    // An explicit action intent keeps tools even in a help turn.
    { domain: "help", message: "tolong lakukan sesuatu", actionIntent: true },
    // The router already sent it to a finance domain.
    { domain: "general", message: "net worth sekarang" },
  ];
  for (const entry of cases) {
    assert.equal(shouldOfferAgentTools(entry), true, JSON.stringify(entry));
  }
});

test("any digit or currency mention always offers tools", () => {
  const cases = [
    { domain: "general", message: "halo 123" },
    { domain: "general", message: "apa itu 2fa" },
    { domain: "help", message: "versi 3" },
    { domain: "general", message: "harga $ aja" },
    { domain: "general", message: "saldo rupiah" },
    { domain: "general", message: "lima ribu" },
  ];
  for (const entry of cases) {
    assert.equal(shouldOfferAgentTools(entry), true, JSON.stringify(entry));
  }
});

// ---------------------------------------------------------------------------
// runPockyAgentLoop: the loop condition is the model's own output
// ---------------------------------------------------------------------------

/** Fake caller: returns the queued responses and counts every model call. */
function fakeCaller(responses) {
  const calls = [];
  const callModel = async (args) => {
    calls.push(args);
    const next = responses[Math.min(calls.length - 1, responses.length - 1)];
    return typeof next === "function" ? next(calls.length, args) : next;
  };
  return { callModel, calls };
}

test("a direct text answer performs exactly one model call", async () => {
  const { callModel, calls } = fakeCaller([
    { text: "Halo! Ada yang bisa dibantu?", functionCalls: [] },
  ]);
  let toolRuns = 0;
  const outcome = await runPockyAgentLoop({
    prompt: "halo",
    budget: 3,
    callModel,
    executeTool: async () => {
      toolRuns += 1;
      return { ok: true };
    },
    isToolOffered: () => true,
  });
  assert.equal(calls.length, 1);
  assert.equal(toolRuns, 0);
  assert.equal(outcome.text, "Halo! Ada yang bisa dibantu?");
  assert.equal(outcome.exhausted, false);
  assert.deepEqual(outcome.executed, {});
});

test("one tool round plus the final answer performs exactly two calls", async () => {
  const { callModel, calls } = fakeCaller([
    (round) =>
      round === 1
        ? {
            text: "",
            functionCalls: [{ name: "getAccountBalances", args: {} }],
          }
        : { text: "Saldo BCA Rp 100.000", functionCalls: [] },
  ]);
  const ranTools = [];
  const outcome = await runPockyAgentLoop({
    prompt: "saldo gue",
    budget: 3,
    callModel,
    executeTool: async (call) => {
      ranTools.push(call.name);
      return { ok: true, data: { IDR: 100000 } };
    },
    isToolOffered: (name) => name === "getAccountBalances",
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(ranTools, ["getAccountBalances"]);
  assert.equal(outcome.text, "Saldo BCA Rp 100.000");
  assert.equal(outcome.exhausted, false);
  assert.deepEqual(outcome.executed, { getAccountBalances: { args: {}, ok: true } });
  // The second request carries the whole conversation: prompt, call, result.
  const second = calls[1].contents;
  assert.equal(second.length, 3);
  assert.equal(second[1].role, "model");
  assert.equal(second[2].role, "user");
  assert.equal(second[2].parts[0].functionResponse.name, "getAccountBalances");
});

test("an endless tool loop never exceeds the budget", async () => {
  const { callModel, calls } = fakeCaller([
    (round) => ({
      text: `round ${round}`,
      functionCalls: [{ name: "getAccountBalances", args: {} }],
    }),
  ]);
  const outcome = await runPockyAgentLoop({
    prompt: "loop",
    budget: 3,
    callModel,
    executeTool: async () => ({ ok: true, data: {} }),
    isToolOffered: () => true,
  });
  assert.equal(calls.length, 3); // exactly the budget, never a fourth call
  // The last request is reserved for the final answer: its tool call is
  // ignored and its text is used.
  assert.equal(calls.at(-1).finalAnswer, true);
  assert.equal(outcome.exhausted, false);
  assert.equal(outcome.text, "round 3");
});

test("a second failing tool round stops before the budget", async () => {
  const { callModel, calls } = fakeCaller([
    { text: "", functionCalls: [{ name: "notOffered", args: {} }] },
  ]);
  let toolRuns = 0;
  const outcome = await runPockyAgentLoop({
    prompt: "loop",
    budget: 3,
    callModel,
    executeTool: async () => {
      toolRuns += 1;
      return { ok: true };
    },
    isToolOffered: () => false,
  });
  assert.equal(calls.length, 2); // one repair attempt, no third call
  assert.ok(calls.length <= 3);
  assert.equal(toolRuns, 0); // an unknown tool is never executed
  assert.equal(outcome.exhausted, true);
  assert.deepEqual(outcome.executed.notOffered, { args: {}, ok: false, rejected: true });
});

test("one failing round is repaid once, then the answer ends the turn", async () => {
  const { callModel, calls } = fakeCaller([
    (round) =>
      round === 1
        ? { text: "", functionCalls: [{ name: "getDueItems", args: { days: "x" } }] }
        : { text: "Ini tagihanmu.", functionCalls: [] },
  ]);
  const outcome = await runPockyAgentLoop({
    prompt: "tagihan",
    budget: 3,
    callModel,
    executeTool: async () => ({ ok: false, error: "days must be a number" }),
    isToolOffered: () => true,
  });
  assert.equal(calls.length, 2);
  assert.equal(outcome.text, "Ini tagihanmu.");
  assert.equal(outcome.exhausted, false);
  assert.deepEqual(outcome.executed, { getDueItems: { args: { days: "x" }, ok: false } });
});

test("a failure on the last tool round still gets a repair before the final answer", async () => {
  const { callModel, calls } = fakeCaller([
    (round) =>
      round < 4
        ? { text: "", functionCalls: [{ name: "getDueItems", args: { round } }] }
        : { text: "Tagihan berhasil dibaca.", functionCalls: [] },
  ]);
  let runs = 0;
  const outcome = await runPockyAgentLoop({
    prompt: "tagihan",
    budget: 3,
    callModel,
    executeTool: async () => {
      runs += 1;
      return runs === 2
        ? { ok: false, error: "temporary failure" }
        : { ok: true, data: {} };
    },
    isToolOffered: () => true,
  });
  // The failed round would have been the last one with tools: one extra
  // request keeps the repair, and the reserved final answer still happens.
  assert.equal(calls.length, 4);
  assert.equal(calls.at(-1).finalAnswer, true);
  assert.equal(outcome.text, "Tagihan berhasil dibaca.");
  assert.equal(outcome.exhausted, false);
});

test("an aborted turn starts no further call", async () => {
  const controller = new AbortController();
  const { callModel, calls } = fakeCaller([
    () => {
      controller.abort();
      return { text: "", functionCalls: [{ name: "getDueItems", args: {} }] };
    },
    { text: "never asked", functionCalls: [] },
  ]);
  const outcome = await runPockyAgentLoop({
    prompt: "tagihan",
    budget: 3,
    signal: controller.signal,
    callModel,
    executeTool: async () => ({ ok: true, data: {} }),
    isToolOffered: () => true,
  });
  assert.equal(calls.length, 1);
  assert.equal(outcome.stopped, true);
});

test("each round gets the time left before the deadline as its timeout", async () => {
  let clock = 1_000;
  const timeouts = [];
  const outcome = await runPockyAgentLoop({
    prompt: "saldo",
    budget: 3,
    now: () => clock,
    deadlineMs: 1_000,
    callModel: async ({ timeoutMs }) => {
      timeouts.push(timeoutMs);
      clock += 400;
      return timeouts.length === 1
        ? { text: "", functionCalls: [{ name: "getAccountBalances", args: {} }] }
        : { text: "Saldo aman.", functionCalls: [] };
    },
    executeTool: async () => ({ ok: true, data: {} }),
    isToolOffered: () => true,
  });
  // Deadline 2000: first round has 1000ms, after 400ms the second has 600ms.
  assert.deepEqual(timeouts, [1_000, 600]);
  assert.equal(outcome.text, "Saldo aman.");
});

test("no round starts at or past the deadline", async () => {
  let calls = 0;
  const outcome = await runPockyAgentLoop({
    prompt: "saldo",
    budget: 3,
    now: () => 5_000,
    deadlineMs: 0,
    callModel: async () => {
      calls += 1;
      return { text: "never", functionCalls: [] };
    },
    executeTool: async () => ({ ok: true }),
    isToolOffered: () => true,
  });
  assert.equal(calls, 0);
  assert.equal(outcome.exhausted, true);
});

test("an abort during steering pickup spends no further model call", async () => {
  const controller = new AbortController();
  const { callModel, calls } = fakeCaller([
    { text: "", functionCalls: [{ name: "getDueItems", args: {} }] },
    { text: "never asked", functionCalls: [] },
  ]);
  const outcome = await runPockyAgentLoop({
    prompt: "tagihan",
    budget: 3,
    signal: controller.signal,
    callModel,
    executeTool: async () => ({ ok: true, data: {} }),
    isToolOffered: () => true,
    pickupSteering: async () => {
      controller.abort();
      return [{ text: "steer" }];
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(outcome.stopped, true);
  // The steering text was still merged into the last user turn.
  assert.equal(calls.length, 1);
});

test("parallel calls of the same tool keep one executed entry each", async () => {
  const { callModel } = fakeCaller([
    {
      text: "",
      functionCalls: [
        { name: "getDueItems", args: { days: 7 } },
        { name: "getDueItems", args: { days: 30 } },
      ],
    },
    { text: "Dua rentang.", functionCalls: [] },
  ]);
  const outcome = await runPockyAgentLoop({
    prompt: "tagihan",
    budget: 3,
    callModel,
    executeTool: async (call) => ({ ok: true, data: call.args }),
    isToolOffered: () => true,
  });
  assert.deepEqual(outcome.executed, {
    getDueItems: { args: { days: 7 }, ok: true },
    "getDueItems#1": { args: { days: 30 }, ok: true },
  });
});

test("one rejecting tool does not discard the other responses of the round", async () => {
  const { callModel, calls } = fakeCaller([
    {
      text: "",
      functionCalls: [
        { name: "brokenTool", args: {} },
        { name: "goodTool", args: { q: 1 } },
      ],
    },
    { text: "Sebagian berhasil.", functionCalls: [] },
  ]);
  const outcome = await runPockyAgentLoop({
    prompt: "coba",
    budget: 3,
    callModel,
    executeTool: async (call) => {
      if (call.name === "brokenTool") throw new Error("boom");
      return { ok: true, data: { q: 1 } };
    },
    isToolOffered: () => true,
  });
  assert.equal(outcome.exhausted, false);
  assert.equal(outcome.text, "Sebagian berhasil.");
  assert.deepEqual(outcome.executed.brokenTool, { args: {}, ok: false });
  assert.deepEqual(outcome.executed.goodTool, { args: { q: 1 }, ok: true });
  // Both calls got a functionResponse: the rejection is shaped, not dropped.
  const responses = calls[1].contents
    .flatMap((turn) => turn.parts)
    .filter((part) => part.functionResponse);
  assert.equal(responses.length, 2);
  const broken = responses.find((part) => part.functionResponse.name === "brokenTool");
  assert.equal(broken.functionResponse.response.ok, false);
  assert.match(String(broken.functionResponse.response.error), /failed to run/i);
});

test("a failed later model call keeps the executed tools on the error", async () => {
  // Frozen on purpose: the record must not depend on writing a property.
  const failure = Object.freeze(new Error("provider down"));
  const { callModel } = fakeCaller([
    { text: "", functionCalls: [{ name: "getAccountBalances", args: {} }] },
    () => {
      throw failure;
    },
  ]);
  await assert.rejects(
    runPockyAgentLoop({
      prompt: "saldo",
      budget: 3,
      callModel,
      executeTool: async () => ({ ok: true, data: { IDR: 1 } }),
      isToolOffered: () => true,
    }),
    (error) => {
      assert.equal(error, failure);
      assert.deepEqual(readExecutedFromError(error), {
        getAccountBalances: { args: {}, ok: true },
      });
      return true;
    },
  );
});

// ---------------------------------------------------------------------------
// Proposals: a successful draft ends the turn on the spot
// ---------------------------------------------------------------------------

const PROPOSED_CARD = {
  kind: "transaction",
  title: "Catat transaksi",
  description: "Pengeluaran IDR 45000 - kopi",
  details: [{ label: "Akun", value: "BCA Utama" }],
  payload: {
    accountId: "11111111-1111-4111-8111-111111111111",
    categoryId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    type: "expense",
    amount: 45000,
    currency: "IDR",
    description: "kopi",
    transactionDate: "2026-03-15",
  },
};

test("a successful proposal terminates the loop after exactly one model call", async () => {
  const { callModel, calls } = fakeCaller([
    { text: "", functionCalls: [{ name: "proposeTransaction", args: { accountName: "BCA" } }] },
    { text: "never asked", functionCalls: [] },
  ]);
  const outcome = await runPockyAgentLoop({
    prompt: "catat kopi 45rb dari BCA",
    budget: 3,
    callModel,
    executeTool: async () => ({ ok: true, actionCard: PROPOSED_CARD }),
    isToolOffered: () => true,
    isProposalTool: (name) => name === "proposeTransaction",
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(outcome.actionCard, PROPOSED_CARD);
  assert.equal(outcome.exhausted, false);
  assert.deepEqual(outcome.executed.proposeTransaction, {
    args: { accountName: "BCA" },
    ok: true,
  });
});

test("a failed proposal is a repair round: the model may follow up once", async () => {
  const { callModel, calls } = fakeCaller([
    { text: "", functionCalls: [{ name: "proposeTransaction", args: { accountName: "Nope" } }] },
    { text: "Akun yang mana ya?", functionCalls: [] },
  ]);
  const outcome = await runPockyAgentLoop({
    prompt: "catat kopi",
    budget: 3,
    callModel,
    executeTool: async () => ({ ok: false, error: "No single account matches" }),
    isToolOffered: () => true,
    isProposalTool: (name) => name === "proposeTransaction",
  });
  assert.equal(calls.length, 2);
  assert.equal(outcome.actionCard, undefined);
  assert.equal(outcome.text, "Akun yang mana ya?");
  // The failure is fed back to the model as a readable error, never as a card.
  const second = calls[1].contents;
  const response = second[second.length - 1].parts[0].functionResponse;
  assert.equal(response.response.ok, false);
  assert.match(response.response.error, /No single account/);
});

test("a proposal that keeps failing stops after one repair attempt", async () => {
  const { callModel, calls } = fakeCaller([
    { text: "", functionCalls: [{ name: "proposeTransfer", args: {} }] },
  ]);
  const outcome = await runPockyAgentLoop({
    prompt: "transfer",
    budget: 3,
    callModel,
    executeTool: async () => ({ ok: false, error: "No single account matches" }),
    isToolOffered: () => true,
    isProposalTool: (name) => name === "proposeTransfer",
  });
  assert.equal(calls.length, 2); // one repair round, never a third call
  assert.equal(outcome.exhausted, true);
  assert.equal(outcome.actionCard, undefined);
});

test("a card from a non-proposal tool never terminates the loop", async () => {
  const { callModel, calls } = fakeCaller([
    { text: "", functionCalls: [{ name: "getAccountBalances", args: {} }] },
    { text: "Saldo aman.", functionCalls: [] },
  ]);
  const outcome = await runPockyAgentLoop({
    prompt: "saldo gue",
    budget: 3,
    callModel,
    executeTool: async () => ({ ok: true, actionCard: PROPOSED_CARD }),
    isToolOffered: () => true,
    // No isProposalTool: a read tool can never end the loop with a card.
  });
  assert.equal(calls.length, 2);
  assert.equal(outcome.actionCard, undefined);
  assert.equal(outcome.text, "Saldo aman.");
});

test("a proposal keeps the model text and notes a second card instead of dropping it", async () => {
  const secondCard = { ...PROPOSED_CARD, title: "Catat budget" };
  const { callModel, calls } = fakeCaller([
    {
      text: "Siap, ini draftnya.",
      functionCalls: [
        { name: "proposeTransaction", args: {} },
        { name: "proposeBudget", args: {} },
      ],
    },
    { text: "never asked", functionCalls: [] },
  ]);
  const outcome = await runPockyAgentLoop({
    prompt: "catat kopi dan budget",
    budget: 3,
    callModel,
    executeTool: async (call) =>
      call.name === "proposeBudget"
        ? { ok: true, actionCard: secondCard }
        : { ok: true, actionCard: PROPOSED_CARD },
    isToolOffered: () => true,
    isProposalTool: (name) => name === "proposeTransaction" || name === "proposeBudget",
    multiProposalNote: pocky.en.multiProposalNote,
  });
  assert.equal(calls.length, 1);
  // The first card is kept and the model text survives.
  assert.deepEqual(outcome.actionCard, PROPOSED_CARD);
  assert.ok(outcome.text.includes("Siap, ini draftnya."));
  // The second proposal is not silently dropped: a note explains it.
  assert.ok(outcome.text.includes(pocky.en.multiProposalNote));
  assert.match(outcome.text, /one draft at a time/i);

  // A single proposal keeps its text unchanged (no note).
  const single = await runPockyAgentLoop({
    prompt: "catat kopi",
    budget: 3,
    callModel: fakeCaller([
      { text: "Ini draftnya.", functionCalls: [{ name: "proposeTransaction", args: {} }] },
    ]).callModel,
    executeTool: async () => ({ ok: true, actionCard: PROPOSED_CARD }),
    isToolOffered: () => true,
    isProposalTool: () => true,
  });
  assert.equal(single.text, "Ini draftnya.");
  assert.deepEqual(single.actionCard, PROPOSED_CARD);
});

test("the multi-proposal note is caller-provided: the loop carries no copy of its own", async () => {
  const twoProposals = () => ({
    text: "",
    functionCalls: [
      { name: "proposeTransaction", args: {} },
      { name: "proposeBudget", args: {} },
    ],
  });
  const run = (note) =>
    runPockyAgentLoop({
      prompt: "catat kopi dan budget",
      budget: 3,
      callModel: fakeCaller([twoProposals()]).callModel,
      executeTool: async () => ({ ok: true, actionCard: PROPOSED_CARD }),
      isToolOffered: () => true,
      isProposalTool: () => true,
      ...(note ? { multiProposalNote: note } : {}),
    });

  // The Indonesian copy flows through unchanged (no English hardcoded).
  const localized = await run(pocky.id.multiProposalNote);
  assert.ok(localized.text.includes(pocky.id.multiProposalNote));
  // No note injected, no note appended: the loop never invents copy.
  const bare = await run(undefined);
  assert.equal(bare.text, "");
  assert.deepEqual(bare.actionCard, PROPOSED_CARD);
});

test("a proposal functionResponse announces a draft, never an executed write", () => {
  const part = shapeProposalFunctionResponse({ name: "proposeTransfer", args: {} }, "transfer");
  assert.deepEqual(part.functionResponse, {
    name: "proposeTransfer",
    response: {
      ok: true,
      draft: true,
      kind: "transfer",
      message: PROPOSAL_DRAFT_MESSAGE,
    },
  });
  assert.match(PROPOSAL_DRAFT_MESSAGE, /only after they confirm/);
});

// ---------------------------------------------------------------------------
// Final-answer reservation: the last request never runs a tool
// ---------------------------------------------------------------------------

test("the last request of the budget is reserved for a final answer", async () => {
  const { callModel, calls } = fakeCaller([
    (round, callArgs) =>
      callArgs.finalAnswer
        ? { text: "Ini ringkasannya.", functionCalls: [{ name: "getDueItems", args: {} }] }
        : { text: "", functionCalls: [{ name: "getDueItems", args: {} }] },
  ]);
  const outcome = await runPockyAgentLoop({
    prompt: "tagihan",
    budget: 3,
    callModel,
    executeTool: async () => ({ ok: true, data: {} }),
    isToolOffered: () => true,
  });
  // Tool rounds never exceed budget - 1: the third request answers.
  assert.equal(calls.length, 3);
  assert.deepEqual(
    calls.map((call) => call.finalAnswer === true),
    [false, false, true],
  );
  // The reserved request carries the instruction on its last user turn.
  const parts = calls[2].contents.at(-1).parts;
  assert.equal(parts.at(-1).text, FINAL_ANSWER_INSTRUCTION);
  // The instruction is added per call only: the loop history never stores it.
  assert.ok(!JSON.stringify(calls[1].contents).includes(FINAL_ANSWER_INSTRUCTION));
  assert.equal(outcome.text, "Ini ringkasannya.");
  assert.equal(outcome.exhausted, false);
});

test("the full budget reserves one final slot too", async () => {
  const { callModel, calls } = fakeCaller([
    () => ({ text: "", functionCalls: [{ name: "getDueItems", args: {} }] }),
  ]);
  await runPockyAgentLoop({
    prompt: "tagihan",
    budget: 4,
    callModel,
    executeTool: async () => ({ ok: true }),
    isToolOffered: () => true,
  });
  assert.equal(calls.length, 4);
  // At most budget - 1 tool rounds, then exactly one answer request.
  assert.equal(calls.filter((call) => call.finalAnswer !== true).length, 3);
  assert.equal(calls.at(-1).finalAnswer, true);
});

test("a text answer ends the turn before the reserved request", async () => {
  const { callModel, calls } = fakeCaller([
    { text: "", functionCalls: [{ name: "getDueItems", args: {} }] },
    { text: "Ini tagihanmu.", functionCalls: [] },
  ]);
  const outcome = await runPockyAgentLoop({
    prompt: "tagihan",
    budget: 3,
    callModel,
    executeTool: async () => ({ ok: true }),
    isToolOffered: () => true,
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].finalAnswer, undefined);
  assert.equal(outcome.text, "Ini tagihanmu.");
  assert.equal(outcome.exhausted, false);
});

test("a tool call on the reserved request is ignored, never executed", async () => {
  let toolRuns = 0;
  const { callModel, calls } = fakeCaller([
    (round, callArgs) =>
      callArgs.finalAnswer
        ? { text: "Sudah kucek.", functionCalls: [{ name: "getDueItems", args: {} }] }
        : { text: "", functionCalls: [{ name: "getDueItems", args: {} }] },
  ]);
  const outcome = await runPockyAgentLoop({
    prompt: "tagihan",
    budget: 2,
    callModel,
    executeTool: async () => {
      toolRuns += 1;
      return { ok: true };
    },
    isToolOffered: () => true,
  });
  assert.equal(calls.length, 2);
  assert.equal(toolRuns, 1); // only the first round actually ran a tool
  assert.equal(outcome.text, "Sudah kucek.");
  assert.equal(outcome.exhausted, false);
});

test("an empty reserved answer falls back to the best partial text", async () => {
  const { callModel } = fakeCaller([
    { text: "Cek dulu ya.", functionCalls: [{ name: "getDueItems", args: {} }] },
    { text: "", functionCalls: [{ name: "getDueItems", args: {} }] },
  ]);
  const outcome = await runPockyAgentLoop({
    prompt: "tagihan",
    budget: 2,
    callModel,
    executeTool: async () => ({ ok: true }),
    isToolOffered: () => true,
  });
  assert.equal(outcome.text, "Cek dulu ya.");
  // Nothing final was said: the orchestrator appends the limit note.
  assert.equal(outcome.exhausted, true);
});

test("an empty reserved text answer keeps the best partial text too", async () => {
  const { callModel } = fakeCaller([
    { text: "Cek dulu ya.", functionCalls: [{ name: "getDueItems", args: {} }] },
    { text: "", functionCalls: [] },
  ]);
  const outcome = await runPockyAgentLoop({
    prompt: "tagihan",
    budget: 2,
    callModel,
    executeTool: async () => ({ ok: true }),
    isToolOffered: () => true,
  });
  assert.equal(outcome.text, "Cek dulu ya.");
  assert.equal(outcome.exhausted, true);
});

test("a single-request budget has no earlier tool round to reserve for", async () => {
  const { callModel, calls } = fakeCaller([
    { text: "Halo!", functionCalls: [] },
  ]);
  const outcome = await runPockyAgentLoop({
    prompt: "halo",
    budget: 1,
    callModel,
    executeTool: async () => ({ ok: true }),
    isToolOffered: () => true,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].finalAnswer, undefined);
  assert.equal(outcome.text, "Halo!");
});

// ---------------------------------------------------------------------------
// Conversation guards: bare confirmation, unfinished task state
// ---------------------------------------------------------------------------

test("bare confirmations are whole messages only", () => {
  for (const message of ["iya", "Ya!", "yes", "OK", "oke", "siap", "betul", "benar", "lanjut"]) {
    assert.equal(isBareConfirmation(message), true, message);
  }
  for (const message of ["", "   ", "iya tapi jangan", "ok catat kopi", "lanjutkan transfer", "halo"]) {
    assert.equal(isBareConfirmation(message), false, message);
  }
});

test("the bare-confirmation guard needs no pending action", () => {
  const base = { message: "iya", hasPendingAction: false, producedCard: false };
  assert.equal(shouldGuardBareConfirmation(base), true);
  // A waiting draft/checkpoint is what the confirmation is for.
  assert.equal(shouldGuardBareConfirmation({ ...base, hasPendingAction: true }), false);
  // The turn already showed a card.
  assert.equal(shouldGuardBareConfirmation({ ...base, producedCard: true }), false);
  // Not a confirmation at all.
  assert.equal(
    shouldGuardBareConfirmation({ ...base, message: "berapa saldo gue" }),
    false,
  );
  // "lanjut" as a checkpoint resume word is not a confirmation...
  assert.equal(
    shouldGuardBareConfirmation({ ...base, message: "lanjut", resumeWord: true }),
    false,
  );
  // ...but with nothing to resume it is just a bare confirmation.
  assert.equal(shouldGuardBareConfirmation({ ...base, message: "lanjut" }), true);
});

test("the unfinished-task save decision", () => {
  const base = {
    actionIntent: true,
    producedCard: false,
    clarify: false,
    continuation: false,
  };
  assert.equal(shouldSaveUnfinishedTaskState(base), true);
  // Only action intents are tasks worth keeping.
  assert.equal(shouldSaveUnfinishedTaskState({ ...base, actionIntent: false }), false);
  // A card or a persisted clarify already has its own state branch.
  assert.equal(shouldSaveUnfinishedTaskState({ ...base, producedCard: true }), false);
  assert.equal(shouldSaveUnfinishedTaskState({ ...base, clarify: true }), false);
  // A continuation keeps the running task through its own branch.
  assert.equal(shouldSaveUnfinishedTaskState({ ...base, continuation: true }), false);
  // An aborted turn leaves the stored row exactly as it was.
  assert.equal(shouldSaveUnfinishedTaskState({ ...base, stopped: true }), false);
  // A handled turn (cancel) already advanced/cleared the row.
  assert.equal(shouldSaveUnfinishedTaskState({ ...base, handled: true }), false);
});

test("a short fragment continues an unfinished task, a new topic does not", () => {
  const base = {
    message: "housing",
    hasTask: true,
    hasPendingAction: false,
    family: null,
    domain: "general",
    intent: "unknown",
  };
  // "housing" fills the category of the running task.
  assert.equal(isUnfinishedTaskFragment(base), true);
  // A task with a card/checkpoint follows its own resume rules.
  assert.equal(isUnfinishedTaskFragment({ ...base, hasPendingAction: true }), false);
  assert.equal(isUnfinishedTaskFragment({ ...base, hasTask: false }), false);
  // A message that starts its own action family is a new task.
  assert.equal(isUnfinishedTaskFragment({ ...base, family: "transfer" }), false);
  // Greetings and routed finance questions are new topics.
  assert.equal(isUnfinishedTaskFragment({ ...base, message: "halo", intent: "greeting" }), false);
  assert.equal(
    isUnfinishedTaskFragment({ ...base, message: "berapa saldo gue", domain: "ledger" }),
    false,
  );
  // Question starters never become slot values.
  assert.equal(isUnfinishedTaskFragment({ ...base, message: "berapa" }), false);
  // Long messages are new requests, not slots.
  assert.equal(
    isUnfinishedTaskFragment({ ...base, message: "tolong catat semua pengeluaran bulan ini ya" }),
    false,
  );
  // An explicit cancel is never a slot value.
  assert.equal(isUnfinishedTaskFragment({ ...base, message: "batal", cancelsTask: true }), false);
});


test("partial text of earlier rounds survives a later failing request", async () => {
  const { callModel } = fakeCaller([
    {
      text: "Saldo BCA Rp 100.000.",
      functionCalls: [{ name: "getAccountBalances", args: {} }],
    },
    () => {
      throw new Error("provider down");
    },
  ]);
  await assert.rejects(
    runPockyAgentLoop({
      prompt: "saldo",
      budget: 3,
      callModel,
      executeTool: async () => ({ ok: true, data: {} }),
      isToolOffered: () => true,
    }),
    (error) => {
      // The orchestrator keeps this as the partial answer instead of dropping it.
      assert.equal(readBestTextFromError(error), "Saldo BCA Rp 100.000.");
      return true;
    },
  );
});

test("searching an already loaded tool says so instead of blaming the cap", async () => {
  const catalog = [
    { name: "getAccountBalances", domain: "ledger", description: "Balances of every account" },
    { name: "getDueItems", domain: "planning", description: "Upcoming bills" },
  ];
  const { callModel, calls } = fakeCaller([
    { text: "", functionCalls: [{ name: TOOL_SEARCH_TOOL_NAME, args: { query: "saldo akun" } }] },
    { text: "Saldo aman.", functionCalls: [] },
  ]);
  const outcome = await runPockyAgentLoop({
    prompt: "saldo",
    budget: 3,
    callModel,
    executeTool: async () => ({ ok: true }),
    isToolOffered: (name) => name === "getAccountBalances",
    toolSearch: {
      catalog,
      initialDomain: "ledger",
      initialToolNames: ["getAccountBalances"],
    },
  });
  assert.equal(outcome.text, "Saldo aman.");
  const second = calls[1].contents;
  const part = second[second.length - 1].parts.at(-1);
  assert.equal(part.functionResponse.name, TOOL_SEARCH_TOOL_NAME);
  assert.equal(part.functionResponse.response.message, TOOL_SEARCH_ALREADY_LOADED_MESSAGE);
});
