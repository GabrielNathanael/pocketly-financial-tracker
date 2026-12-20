import test from "node:test";
import assert from "node:assert/strict";
import {
  draftReplyViolations,
  liveActionReply,
  POCKY_ACTION_STATUSES,
} from "../src/lib/pocky/ai/reply-consistency.ts";
import { POCKY_ACTION_KINDS } from "../src/lib/pocky/ai/types.ts";
import { pocky } from "../src/lib/i18n/modules/pocky.ts";

/** A real neutral draft intro: it still asks the user to confirm. */
const NEUTRAL_DRAFT =
  "Ini draft transaksinya. Cek dulu, lalu konfirmasi kalau sudah benar ya.";

const CONFIRMED_NOTES = [pocky.id.autoConfirmedNote, pocky.en.autoConfirmedNote];

const rules = (violations) => violations.map((violation) => violation.rule);

test("every kind: the neutral draft text is clean while pending or cancelled", () => {
  for (const kind of POCKY_ACTION_KINDS) {
    assert.deepEqual(draftReplyViolations(kind, "pending", NEUTRAL_DRAFT), [], kind);
    assert.deepEqual(draftReplyViolations(kind, "cancelled", NEUTRAL_DRAFT), [], kind);
  }
});

test("every kind: the neutral draft text violates a confirmed status", () => {
  for (const kind of POCKY_ACTION_KINDS) {
    const violations = draftReplyViolations(kind, "confirmed", NEUTRAL_DRAFT);
    assert.deepEqual(rules(violations), ["confirm-wording-after-confirmed"], kind);
    assert.equal(violations[0].kind, kind);
  }
});

test("every kind: the confirmed status note is clean once confirmed", () => {
  for (const kind of POCKY_ACTION_KINDS) {
    for (const note of CONFIRMED_NOTES) {
      assert.deepEqual(draftReplyViolations(kind, "confirmed", note), [], `${kind}: ${note}`);
    }
  }
});

test("every kind and status: the amount is flagged when repeated, never when shown once", () => {
  const repeated = "Kopi Rp 50.000 dari BCA (Rp 50.000).";
  for (const kind of POCKY_ACTION_KINDS) {
    for (const status of POCKY_ACTION_STATUSES) {
      const violations = draftReplyViolations(kind, status, repeated, "Rp 50.000");
      assert.deepEqual(rules(violations), ["detail-repeated"], `${kind}/${status}`);
      assert.equal(violations[0].kind, kind);
    }
  }
  assert.deepEqual(
    draftReplyViolations("transaction", "pending", "Kopi Rp 50.000 dari BCA.", "Rp 50.000"),
    [],
  );
  // Whitespace differences still count as the same detail.
  assert.deepEqual(
    rules(draftReplyViolations("transaction", "pending", "Rp  50.000 lalu Rp 50.000", "Rp 50.000")),
    ["detail-repeated"],
  );
});

test("every kind: claiming a pending action already ran is a violation", () => {
  for (const kind of POCKY_ACTION_KINDS) {
    assert.deepEqual(
      rules(draftReplyViolations(kind, "pending", "Sudah dijalankan - cek kartunya ya.")),
      ["executed-wording-while-pending"],
      kind,
    );
  }
});

test("liveActionReply swaps the text only for a confirmed card", () => {
  const note = pocky.id.autoConfirmedNote;
  assert.equal(liveActionReply("confirmed", NEUTRAL_DRAFT, note), note);
  assert.equal(liveActionReply("pending", NEUTRAL_DRAFT, note), NEUTRAL_DRAFT);
  assert.equal(liveActionReply("cancelled", NEUTRAL_DRAFT, note), NEUTRAL_DRAFT);
  // The swapped note is exactly what the invariant test allows.
  for (const kind of POCKY_ACTION_KINDS) {
    assert.deepEqual(
      draftReplyViolations(kind, "confirmed", liveActionReply("confirmed", NEUTRAL_DRAFT, note)),
      [],
      kind,
    );
  }
});
