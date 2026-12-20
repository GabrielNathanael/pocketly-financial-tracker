import test from "node:test";
import assert from "node:assert/strict";
import {
  POCKY_ACTION_CARD_LIMITS,
  POCKY_ACTION_KINDS,
  sanitizeStoredActionCard,
} from "../src/lib/pocky/ai/types.ts";

const CARD = {
  kind: "transactionUpdate",
  title: "Ubah transaksi",
  description: "Kopi - Rp 50.000",
  details: [
    { label: "Tanggal", value: "2026-12-01" },
    { label: "Kategori", value: "Makan" },
    { label: "Akun", value: "BCA" },
  ],
  payload: {
    transactionId: "11111111-1111-4111-8111-111111111111",
    amount: 50_000,
  },
};

test("a valid stored card keeps its details through a reload", () => {
  const sanitized = sanitizeStoredActionCard(CARD);
  assert.ok(sanitized);
  assert.equal(sanitized.kind, "transactionUpdate");
  assert.equal(sanitized.title, CARD.title);
  assert.equal(sanitized.description, CARD.description);
  assert.deepEqual(sanitized.details, CARD.details);
  assert.deepEqual(sanitized.payload, CARD.payload);
});

test("details are validated entry by entry and bounded", () => {
  const many = Array.from({ length: POCKY_ACTION_CARD_LIMITS.details + 5 }, (_, index) => ({
    label: `L${index}`,
    value: `V${index}`,
  }));
  const sanitized = sanitizeStoredActionCard({
    ...CARD,
    details: [
      { label: "", value: "empty label" },
      { label: "empty value", value: "   " },
      { label: 7, value: "non-string label" },
      { label: "non-string value", value: 7 },
      "junk",
      { label: "x".repeat(POCKY_ACTION_CARD_LIMITS.detailLabel + 1), value: "too long" },
      { label: "too long value", value: "y".repeat(POCKY_ACTION_CARD_LIMITS.detailValue + 1) },
      { label: "ok", value: "kept" },
      ...many,
    ],
  });
  assert.ok(sanitized);
  assert.equal(sanitized.details?.length, POCKY_ACTION_CARD_LIMITS.details);
  assert.deepEqual(sanitized.details?.[0], { label: "ok", value: "kept" });
});

test("an unknown kind, missing title or non-object payload is refused", () => {
  assert.equal(sanitizeStoredActionCard({ ...CARD, kind: "sql" }), null);
  assert.equal(sanitizeStoredActionCard({ ...CARD, kind: undefined }), null);
  assert.equal(sanitizeStoredActionCard({ ...CARD, title: "" }), null);
  assert.equal(sanitizeStoredActionCard({ ...CARD, title: "x".repeat(256) }), null);
  assert.equal(sanitizeStoredActionCard({ ...CARD, payload: null }), null);
  assert.equal(sanitizeStoredActionCard({ ...CARD, payload: ["array"] }), null);
  assert.equal(sanitizeStoredActionCard(null), null);
  assert.equal(sanitizeStoredActionCard("junk"), null);
  assert.equal(sanitizeStoredActionCard([]), null);
});

test("an oversized payload is refused and a long description is capped", () => {
  assert.equal(
    sanitizeStoredActionCard({
      ...CARD,
      payload: { blob: "x".repeat(POCKY_ACTION_CARD_LIMITS.payloadBytes + 1) },
    }),
    null,
  );
  const sanitized = sanitizeStoredActionCard({
    ...CARD,
    description: "d".repeat(POCKY_ACTION_CARD_LIMITS.description + 100),
  });
  assert.ok(sanitized);
  assert.equal(sanitized.description?.length, POCKY_ACTION_CARD_LIMITS.description);
});

test("every declared kind is accepted", () => {
  for (const kind of POCKY_ACTION_KINDS) {
    assert.ok(sanitizeStoredActionCard({ ...CARD, kind }), kind);
  }
});
