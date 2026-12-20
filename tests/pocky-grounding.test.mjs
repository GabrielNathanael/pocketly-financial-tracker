import test from "node:test";
import assert from "node:assert/strict";
import {
  checkNumbersGrounded,
  extractNumbers,
  shouldBlockUngroundedAnswer,
} from "../src/lib/pocky/ai/grounding.ts";

test("extractNumbers handles currency, separators and suffixes", () => {
  assert.deepEqual(extractNumbers("Rp 85.000"), [85000]);
  assert.deepEqual(extractNumbers("85rb"), [85000]);
  assert.deepEqual(extractNumbers("1,5jt"), [1500000]);
  assert.deepEqual(extractNumbers("$30.00"), [30]);
  assert.deepEqual(extractNumbers("3 kopi"), [3]);
  assert.deepEqual(extractNumbers("Rp 1.500.000"), [1500000]);
  assert.deepEqual(extractNumbers("2 juta"), [2000000]);
});

test("extractNumbers dedupes repeated values", () => {
  assert.deepEqual(extractNumbers("50rb lalu 50.000 lagi"), [50000]);
  assert.deepEqual(extractNumbers("1.500.000 dan 1500000"), [1500000]);
});

test("extractNumbers ignores text without numbers", () => {
  assert.deepEqual(extractNumbers("tidak ada angka di sini"), []);
  assert.deepEqual(extractNumbers(""), []);
});

test("a grounded answer passes", () => {
  assert.deepEqual(
    checkNumbersGrounded("Saldo kamu Rp 85.000 di BCA", {
      balance: 85000,
      account: "BCA",
    }),
    { ok: true, ungrounded: [] },
  );
});

test("a hallucinated number is flagged", () => {
  const result = checkNumbersGrounded("Saldo kamu Rp 99.000", { balance: 85000 });
  assert.equal(result.ok, false);
  assert.deepEqual(result.ungrounded, [99000]);
});

test("numbers nested in tool data are grounded", () => {
  const toolData = {
    accounts: [{ name: "BCA", balance: "Rp 85.000" }],
    count: 2,
  };
  assert.deepEqual(checkNumbersGrounded("2 akun, total Rp 85.000", toolData), {
    ok: true,
    ungrounded: [],
  });
});

test("thousand separators and currency symbols match after normalization", () => {
  assert.deepEqual(checkNumbersGrounded("Net worth Rp 1.500.000", { netWorth: 1500000 }), {
    ok: true,
    ungrounded: [],
  });
  assert.deepEqual(checkNumbersGrounded("Harganya $30.00", { amount: 30 }), {
    ok: true,
    ungrounded: [],
  });
});

test("empty tool data is treated as grounded", () => {
  assert.deepEqual(checkNumbersGrounded("angka 123", null), { ok: true, ungrounded: [] });
  assert.deepEqual(checkNumbersGrounded("angka 123", undefined), {
    ok: true,
    ungrounded: [],
  });
  assert.deepEqual(checkNumbersGrounded("angka 123", {}), { ok: true, ungrounded: [] });
});

test("percentages in the answer are ignored", () => {
  assert.deepEqual(checkNumbersGrounded("50% budget kepakai", { limit: 100 }), {
    ok: true,
    ungrounded: [],
  });
});

test("multiple ungrounded numbers are deduped in order", () => {
  const result = checkNumbersGrounded(
    "Rp 10.000 lalu Rp 10.000 dan Rp 20.000",
    { balance: 5000 },
  );
  assert.equal(result.ok, false);
  assert.deepEqual(result.ungrounded, [10000, 20000]);
});

test("strict mode off never blocks, even with ungrounded numbers", () => {
  assert.equal(shouldBlockUngroundedAnswer("Saldo kamu Rp 99.000", { balance: 85000 }, false), false);
});

test("strict mode blocks an answer citing ungrounded numbers", () => {
  assert.equal(shouldBlockUngroundedAnswer("Saldo kamu Rp 99.000", { balance: 85000 }, true), true);
});

test("strict mode keeps a grounded answer", () => {
  assert.equal(shouldBlockUngroundedAnswer("Saldo kamu Rp 85.000", { balance: 85000 }, true), false);
});

test("strict mode stays conservative without tool data", () => {
  assert.equal(shouldBlockUngroundedAnswer("angka 123", null, true), false);
  assert.equal(shouldBlockUngroundedAnswer("angka 123", undefined, true), false);
  assert.equal(shouldBlockUngroundedAnswer("angka 123", {}, true), false);
});

test("strict mode ignores percentages", () => {
  assert.equal(shouldBlockUngroundedAnswer("50% budget kepakai", { limit: 100 }, true), false);
});
