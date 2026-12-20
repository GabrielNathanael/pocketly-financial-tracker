import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyReplyDemand,
  isTargetedReplyMessage,
  parseReplyTarget,
  REPLY_TARGET_TEXT_MAX,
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
  // The payload itself is not part of the prompt data.
  assert.equal("payload" in data, false);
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
