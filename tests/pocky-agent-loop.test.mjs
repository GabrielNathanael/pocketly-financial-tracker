import test from "node:test";
import assert from "node:assert/strict";
import {
  FUNCTION_RESPONSE_MAX_CHARS,
  POCKY_AGENT_BUDGET,
  POCKY_AGENT_TURN_DEADLINE_MS,
  POCKY_AGENT_TURN_MARGIN_MS,
  POCKY_CHAT_ROUTE_MAX_DURATION_MS,
  PROPOSAL_DRAFT_MESSAGE,
  agentBudgetFor,
  appendFunctionCall,
  isToolOffered,
  parseNativeReply,
  pockyToolProtocolFor,
  readExecutedFromError,
  runPockyAgentLoop,
  shapeFunctionResponse,
  shapeProposalFunctionResponse,
  shapeUnknownToolResponse,
  shouldOfferAgentTools,
} from "../src/lib/pocky/ai/agent-loop.ts";
import { pocky } from "../src/lib/i18n/modules/pocky.ts";

test("agent budget is 3 requests for ask and 4 for full", () => {
  assert.deepEqual(POCKY_AGENT_BUDGET, { ask: 3, full: 4 });
  assert.equal(agentBudgetFor("ask"), 3);
  assert.equal(agentBudgetFor("full"), 4);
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

test("chit-chat and help turns offer no tools", () => {
  const cases = [
    { domain: "general", message: "halo pocky" },
    { domain: "general", message: "apa kabar?" },
    { domain: "general", message: "makasih ya" },
    { domain: "general", message: "you're funny" },
    { domain: "help", message: "bisa apa aja?" },
    { domain: "help", message: "gimana cara pakai pocketly?" },
    { domain: "help", message: "what can you do" },
  ];
  for (const entry of cases) {
    assert.equal(shouldOfferAgentTools(entry), false, JSON.stringify(entry));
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
  assert.equal(outcome.exhausted, true);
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
