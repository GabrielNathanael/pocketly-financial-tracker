import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyReplyDemand,
  isDeicticDataQuestion,
  isTargetedReplyMessage,
  parseReplyTarget,
  REPLY_TARGET_DIGEST_MAX,
  REPLY_TARGET_ERROR_MAX,
  REPLY_TARGET_TEXT_MAX,
  REPLY_TARGET_TOOL_MAX,
  replyTargetPromptData,
  replyUpdateValuesText,
} from "../src/lib/pocky/ai/reply-target.ts";

const ROW = {
  id: "11111111-1111-1111-1111-111111111111",
  role: "assistant",
  content: "Ini draft perubahannya.",
  tool_calls: {
    actionCard: {
      kind: "transactionUpdate",
      title: "Ubah transaksi",
      details: [{ label: "Nominal", value: "Rp 30.000" }],
      payload: { transactionId: "tx-1", amount: 30_000 },
    },
    actionStatus: "pending",
  },
};

test("parseReplyTarget keeps the bounded text and the sanitized card", () => {
  const target = parseReplyTarget(ROW);
  assert.ok(target);
  assert.equal(target.role, "assistant");
  assert.equal(target.cardKind, "transactionUpdate");
  assert.equal(target.cardStatus, "pending");
  assert.equal(target.actionCard?.payload.transactionId, "tx-1");
  const data = replyTargetPromptData(target);
  assert.equal(data.cardKind, "transactionUpdate");
  // The payload is summarized (bounded), never echoed raw.
  assert.deepEqual(data.cardPayload, { transactionId: "tx-1", amount: "30000" });
  assert.deepEqual(data.cardDetails, [{ label: "Nominal", value: "Rp 30.000" }]);
  // A card row has no executed tools.
  assert.equal(target.toolDigest.length, 0);
  assert.equal("tools" in data, false);
});

test("parseReplyTarget rejects rows without an id or a known role", () => {
  assert.equal(parseReplyTarget(null), null);
  assert.equal(parseReplyTarget({ ...ROW, id: undefined }), null);
  assert.equal(parseReplyTarget({ ...ROW, role: "system" }), null);
});

test("parseReplyTarget caps the message text", () => {
  const target = parseReplyTarget({ ...ROW, content: "x".repeat(REPLY_TARGET_TEXT_MAX + 500) });
  assert.equal(target.text.length, REPLY_TARGET_TEXT_MAX);
});

test("parseReplyTarget drops a malformed stored card but keeps the message", () => {
  const target = parseReplyTarget({
    ...ROW,
    tool_calls: { actionCard: { kind: "not-a-kind", title: "x", payload: {} } },
  });
  assert.equal(target.cardKind, null);
  assert.equal(target.cardStatus, null);
  assert.equal(target.actionCard, null);
});

test("parseReplyTarget defaults an unknown status to pending when a card exists", () => {
  const target = parseReplyTarget({
    ...ROW,
    tool_calls: { ...ROW.tool_calls, actionStatus: "weird" },
  });
  assert.equal(target.cardStatus, "pending");
});

test("classifyReplyDemand maps targeted messages", () => {
  assert.equal(classifyReplyDemand("ubah nominalnya jadi 20rb"), "update");
  assert.equal(classifyReplyDemand("ganti keterangannya jadi kopi susu"), "update");
  assert.equal(classifyReplyDemand("batalkan yang ini"), "undo");
  assert.equal(classifyReplyDemand("hapus yang ini"), "delete");
  assert.equal(classifyReplyDemand("yang ini kenapa?"), "reference");
  assert.equal(classifyReplyDemand("berapa saldo aku"), null);
});

test("isTargetedReplyMessage: references and short follow-ups only", () => {
  assert.equal(isTargetedReplyMessage("yang ini"), true);
  assert.equal(isTargetedReplyMessage("ubah nominalnya jadi 20rb"), true);
  assert.equal(
    isTargetedReplyMessage("tolong buatkan budget baru untuk makan siang setiap hari kerja"),
    false,
  );
});

test("replyUpdateValuesText strips the leading verb and reference", () => {
  assert.equal(replyUpdateValuesText("ubah nominalnya jadi 20rb"), "nominalnya jadi 20rb");
  assert.equal(replyUpdateValuesText("yang ini ganti jadi 30rb"), "ganti jadi 30rb");
  assert.equal(replyUpdateValuesText("ubah yang ini jadi 30rb"), "jadi 30rb");
});

// ---------------------------------------------------------------------------
// Extended builder: tool digest, bounds, sanitizing, deictic subject
// ---------------------------------------------------------------------------

const TOOL_ROW = {
  id: "22222222-2222-2222-2222-222222222222",
  role: "assistant",
  content: "Ini hasilnya.",
  tool_calls: {
    getAccountBalances: { args: { limit: 5 }, ok: true },
    getSpendingSummary: {
      args: { period: "this_month" },
      ok: false,
      error: "boom",
    },
  },
};

test("tool digest keeps names, ok flags, bounded args and error", () => {
  const target = parseReplyTarget(TOOL_ROW);
  assert.ok(target);
  assert.equal(target.toolDigest.length, 2);
  assert.deepEqual(target.toolDigest[0], {
    name: "getAccountBalances",
    ok: true,
    args: '{"limit":5}',
  });
  assert.equal(target.toolDigest[1].ok, false);
  assert.equal(target.toolDigest[1].error, "boom");

  const data = replyTargetPromptData(target);
  assert.ok(Array.isArray(data.tools));
  assert.equal(data.tools.length, 2);
  assert.equal(data.cardKind, undefined);
});

test("tool digest is bounded: tool count, args, error and result", () => {
  const many = {};
  for (let index = 0; index < 3; index += 1) {
    many[`tool_${index}`] = { args: { note: "x".repeat(2_000) }, ok: true };
  }
  const target = parseReplyTarget({
    ...TOOL_ROW,
    tool_calls: {
      ...many,
      broken: {
        args: { note: "y".repeat(2_000) },
        ok: false,
        error: "e".repeat(2_000),
        result: { rows: Array.from({ length: 100 }, (_, index) => ({ id: index })) },
      },
    },
  });
  assert.ok(target);
  assert.equal(target.toolDigest.length, REPLY_TARGET_TOOL_MAX);
  for (const entry of target.toolDigest) {
    if (entry.args) assert.ok(entry.args.length <= REPLY_TARGET_DIGEST_MAX, entry.args);
    if (entry.result) assert.ok(entry.result.length <= REPLY_TARGET_DIGEST_MAX);
    if (entry.error) assert.ok(entry.error.length <= REPLY_TARGET_ERROR_MAX);
  }
  // The result digest only exists because that row carried result data.
  const broken = target.toolDigest.find((entry) => entry.name === "broken");
  assert.ok(broken?.result);
});

test("digests and card summaries redact secret-looking keys", () => {
  const toolTarget = parseReplyTarget({
    ...TOOL_ROW,
    tool_calls: {
      getAccountBalances: {
        args: { apiKey: "sk-live-123", nested: { authorization: "Bearer x", keep: "yes" } },
        ok: true,
        error: "upstream rejected sk-live-123",
      },
    },
  });
  assert.ok(toolTarget);
  const args = toolTarget.toolDigest[0].args ?? "";
  assert.equal(args.includes("sk-live-123"), false);
  assert.equal(args.includes("Bearer x"), false);
  assert.ok(args.includes("[redacted]"));
  assert.ok(args.includes("yes"));
  const error = toolTarget.toolDigest[0].error ?? "";
  assert.equal(error.includes("sk-live-123"), false);
  assert.ok(error.includes("[redacted]"));

  const cardTarget = parseReplyTarget({
    ...ROW,
    tool_calls: {
      actionCard: {
        kind: "refreshPrices",
        title: "Refresh",
        payload: { token: "abc", accountId: "acc-1" },
      },
    },
  });
  assert.ok(cardTarget);
  const data = replyTargetPromptData(cardTarget);
  assert.equal(data.cardPayload.token, "[redacted]");
  assert.equal(data.cardPayload.accountId, "acc-1");
});

test("missing or tampered tool data never throws and never leaks raw shapes", () => {
  for (const tool_calls of [undefined, null, [], "nope", 42]) {
    const target = parseReplyTarget({ ...TOOL_ROW, tool_calls });
    assert.ok(target);
    assert.deepEqual(target.toolDigest, []);
    assert.equal("tools" in replyTargetPromptData(target), false);
  }
  const tampered = parseReplyTarget({
    ...TOOL_ROW,
    tool_calls: {
      "bad name!!": "not-an-object",
      getGoalsSummary: ["also", "not", "an", "object"],
      almostATool: { args: { x: 1 } },
    },
  });
  assert.ok(tampered);
  // Entries that are not {args, ok} tool records are skipped entirely: they
  // are never reported as failed tools.
  assert.deepEqual(tampered.toolDigest, []);
});

test("tool digest skips bookkeeping keys", () => {
  const target = parseReplyTarget({
    ...TOOL_ROW,
    tool_calls: {
      actionStatus: "pending",
      actionCard: null,
      getAccountBalances: { args: { limit: 5 }, ok: true },
    },
  });
  assert.ok(target);
  assert.deepEqual(
    target.toolDigest.map((entry) => entry.name),
    ["getAccountBalances"],
  );
});

test("tool args redact credential-looking values, not just keys", () => {
  const target = parseReplyTarget({
    ...TOOL_ROW,
    tool_calls: {
      callApi: {
        args: { note: "sk-live-abcdef123456", header: "Bearer abcdefghijkl" },
        ok: true,
      },
    },
  });
  assert.ok(target);
  const args = target.toolDigest[0].args ?? "";
  assert.equal(args.includes("sk-live-abcdef123456"), false);
  assert.equal(args.includes("Bearer abcdefghijkl"), false);
  assert.ok(args.includes("[redacted]"));
});

test("deictic data questions point at the quoted bubble", () => {
  for (const text of [
    "yang ini berapa?",
    "ini berapa",
    "yang tadi",
    "this one",
    "how much was that",
    "yang ini kapan tanggalnya",
  ]) {
    assert.equal(isDeicticDataQuestion(text), true, text);
  }
  for (const text of [
    "berapa saldo aku",
    "tolong jelasin semua transaksi bulan ini secara detail",
    "",
  ]) {
    assert.equal(isDeicticDataQuestion(text), false, text);
  }

  const target = parseReplyTarget(TOOL_ROW);
  assert.ok(target);
  assert.equal(replyTargetPromptData(target).note, undefined);
  assert.match(
    String(replyTargetPromptData(target, { deictic: true }).note),
    /subject of the question/,
  );
});
