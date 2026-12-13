import test from "node:test";
import assert from "node:assert/strict";
import {
  summarizePaymentSplits,
  getPaymentSplitValidationError,
  computeRemainingForLeg,
  findSplitBalanceViolation,
  paymentSplitsEqual,
} from "../src/lib/payments/transaction-splits.ts";

// Fixtures mirror the real manual split-payment pairs found in the owner's
// ledger (see migration 056 / docs): legs that used to be separate rows.

test("Intoface pair: 12.900 + 46.900 matches 59.800 total", () => {
  const drafts = [
    { accountId: "tiktok", amountStr: "12900" },
    { accountId: "krom", amountStr: "46900" },
  ];
  const summary = summarizePaymentSplits(drafts, 59800, "IDR");
  assert.equal(summary.allocated, 59800);
  assert.equal(summary.remaining, 0);
  assert.equal(summary.isMatching, true);
  assert.equal(getPaymentSplitValidationError(drafts, 59800, "IDR"), null);
  assert.deepEqual(
    computeRemainingForLeg(drafts, 1, 59800, "IDR"),
    46900,
  );
});

test("Buku jurnal pair: 40.039 + 22.761 matches 62.800 total", () => {
  const drafts = [
    { accountId: "seabank", amountStr: "40039" },
    { accountId: "tiktok", amountStr: "22761" },
  ];
  assert.equal(summarizePaymentSplits(drafts, 62800, "IDR").isMatching, true);
  // "Sisa" on an empty second leg resolves to the remainder.
  assert.equal(
    computeRemainingForLeg(
      [drafts[0], { accountId: "tiktok", amountStr: "" }],
      1,
      62800,
      "IDR",
    ),
    22761,
  );
});

test("Warung Hokky pair: 10.000 + 2.000 matches 12.000 total", () => {
  const drafts = [
    { accountId: "seabank", amountStr: "10000" },
    { accountId: "cash", amountStr: "2000" },
  ];
  assert.equal(getPaymentSplitValidationError(drafts, 12000, "IDR"), null);
});

test("validation codes: empty account, duplicate, invalid amount, mismatch", () => {
  assert.equal(
    getPaymentSplitValidationError(
      [{ accountId: "", amountStr: "100" }],
      100,
      "IDR",
    ),
    "needsAccount",
  );
  assert.equal(
    getPaymentSplitValidationError(
      [
        { accountId: "a", amountStr: "60" },
        { accountId: "a", amountStr: "40" },
      ],
      100,
      "IDR",
    ),
    "duplicateAccount",
  );
  assert.equal(
    getPaymentSplitValidationError(
      [{ accountId: "a", amountStr: "" }],
      100,
      "IDR",
    ),
    "invalidAmount",
  );
  assert.equal(
    getPaymentSplitValidationError(
      [
        { accountId: "a", amountStr: "60" },
        { accountId: "b", amountStr: "30" },
      ],
      100,
      "IDR",
    ),
    "sumMismatch",
  );
});

test("balance guard checks each leg against its own account", () => {
  const accounts = [
    { id: "tiktok", name: "Tiktok Saldo", currency: "IDR", current_balance: 5000 },
    { id: "krom", name: "Krom", currency: "IDR", current_balance: 100000 },
  ];
  const violation = findSplitBalanceViolation({
    type: "expense",
    legs: [
      { accountId: "tiktok", amount: 12900 },
      { accountId: "krom", amount: 46900 },
    ],
    accounts,
  });
  assert.equal(violation?.account.id, "tiktok");
  assert.equal(violation?.projectedBalance, -7900);

  // Same legs pass when each account covers its own leg.
  assert.equal(
    findSplitBalanceViolation({
      type: "expense",
      legs: [
        { accountId: "tiktok", amount: 12900 },
        { accountId: "krom", amount: 46900 },
      ],
      accounts: [
        { ...accounts[0], current_balance: 12900 },
        accounts[1],
      ],
    }),
    null,
  );
});

test("edit projection refunds old legs before applying new legs", () => {
  // Buku jurnal was recorded fully from Seabank (62.800) and is being split:
  // Seabank is refunded 22.761, Tiktok Saldo is charged 22.761.
  const accounts = [
    { id: "seabank", name: "Seabank", currency: "IDR", current_balance: 1000 },
    { id: "tiktok", name: "Tiktok Saldo", currency: "IDR", current_balance: 22761 },
  ];
  assert.equal(
    findSplitBalanceViolation({
      type: "expense",
      legs: [
        { accountId: "seabank", amount: 40039 },
        { accountId: "tiktok", amount: 22761 },
      ],
      accounts,
      oldLegs: [{ accountId: "seabank", amount: 62800 }],
      oldType: "expense",
    }),
    null,
  );
});

test("paymentSplitsEqual compares account sequence and rounded amounts", () => {
  assert.equal(
    paymentSplitsEqual(
      [{ accountId: "a", amount: 100 }],
      [{ accountId: "a", amount: 100 }],
      "IDR",
    ),
    true,
  );
  assert.equal(
    paymentSplitsEqual(
      [{ accountId: "a", amount: 100 }],
      [{ accountId: "b", amount: 100 }],
      "IDR",
    ),
    false,
  );
});
