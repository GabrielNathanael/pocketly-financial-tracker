import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCardBalanceEvents,
  transferDestinationAmount,
} from "../src/lib/credit-cards/process.ts";

test("transferDestinationAmount prefers net_amount (destination currency)", () => {
  assert.equal(
    transferDestinationAmount({
      amount: 100,
      netAmount: 1_550_000,
      exchangeRateUsed: 15_500,
    }),
    1_550_000,
  );
});

test("transferDestinationAmount falls back to amount * exchange_rate", () => {
  assert.equal(
    transferDestinationAmount({
      amount: 100,
      netAmount: null,
      exchangeRateUsed: 15_500,
    }),
    1_550_000,
  );
  // Legacy rows without a rate behave like rate 1 and never go negative.
  assert.equal(
    transferDestinationAmount({ amount: 250, netAmount: null }),
    250,
  );
  assert.equal(
    transferDestinationAmount({ amount: 250, netAmount: -10 }),
    0,
  );
});

test("card balance events mirror the transaction leg signs", () => {
  const events = buildCardBalanceEvents(
    [
      { transactionDate: "2025-06-10", type: "expense", amount: 3_000_000 },
      { transactionDate: "2025-06-12", type: "income", amount: 500_000 },
    ],
    [],
  );
  assert.deepEqual(events, [
    { date: "2025-06-10", delta: -3_000_000 },
    { date: "2025-06-12", delta: 500_000 },
  ]);
});

test("transfer in credits net_amount, transfer out debits the source amount", () => {
  const events = buildCardBalanceEvents([], [
    {
      date: "2025-06-01",
      direction: "in",
      amount: 100,
      netAmount: 1_550_000,
      exchangeRateUsed: 15_500,
    },
    {
      date: "2025-06-05",
      direction: "out",
      amount: 400_000,
      netAmount: null,
      exchangeRateUsed: null,
    },
  ]);
  assert.deepEqual(events, [
    { date: "2025-06-01", delta: 1_550_000 },
    { date: "2025-06-05", delta: -400_000 },
  ]);
});

test("a transfer fee is counted once, through its linked expense leg", () => {
  // 032: the transfer trigger never debits the fee; transfers.ts writes it as a
  // separate expense transaction on the source account. Total effect = -105.
  const events = buildCardBalanceEvents(
    [{ transactionDate: "2025-06-05", type: "expense", amount: 5 }],
    [{ date: "2025-06-05", direction: "out", amount: 100 }],
  );
  assert.equal(
    events.reduce((sum, event) => sum + event.delta, 0),
    -105,
  );
});

test("events are sorted by date for the statement planner", () => {
  const events = buildCardBalanceEvents(
    [{ transactionDate: "2025-06-20", type: "expense", amount: 1 }],
    [
      { date: "2025-06-02", direction: "in", amount: 10, netAmount: 10 },
      { date: "2025-06-10", direction: "out", amount: 3 },
    ],
  );
  assert.deepEqual(
    events.map((event) => event.date),
    ["2025-06-02", "2025-06-10", "2025-06-20"],
  );
});
