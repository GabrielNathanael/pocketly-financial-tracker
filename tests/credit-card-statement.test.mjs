import test from "node:test";
import assert from "node:assert/strict";
import {
  allocatePayment,
  clampDay,
  daysBetween,
  daysInMonth,
  dueDateForStatement,
  interestCharge,
  lateFee,
  latestStatementDate,
  minPayment,
  nextStatementDate,
  simulatePayoff,
  statementDateForMonth,
} from "../src/lib/credit-cards/statement.ts";

test("daysInMonth handles leap years", () => {
  assert.equal(daysInMonth(2024, 2), 29);
  assert.equal(daysInMonth(2025, 2), 28);
  assert.equal(daysInMonth(2025, 4), 30);
  assert.equal(daysInMonth(2025, 12), 31);
});

test("clampDay keeps the configured day inside short months", () => {
  assert.equal(clampDay(2025, 2, 31), 28);
  assert.equal(clampDay(2024, 2, 31), 29);
  assert.equal(clampDay(2025, 4, 31), 30);
  assert.equal(clampDay(2025, 1, 15), 15);
});

test("statementDateForMonth clamps statement day 31", () => {
  assert.equal(statementDateForMonth(2025, 2, 31), "2025-02-28");
  assert.equal(statementDateForMonth(2025, 7, 31), "2025-07-31");
});

test("nextStatementDate / latestStatementDate walk across month and year boundaries", () => {
  assert.equal(nextStatementDate("2025-12-31", 31), "2026-01-31");
  assert.equal(nextStatementDate("2025-03-15", 31), "2025-03-31");
  assert.equal(nextStatementDate("2025-03-31", 31), "2025-04-30");
  assert.equal(latestStatementDate("2025-03-01", 31), "2025-02-28");
  assert.equal(latestStatementDate("2025-03-31", 31), "2025-03-31");
});

test("dueDateForStatement uses the next due day after closing", () => {
  // Statement 25 Jun, due day 10 -> 10 Jul (common Indonesian layout).
  assert.equal(dueDateForStatement("2025-06-25", 10), "2025-07-10");
  // Statement 5 Jun, due day 20 -> 20 Jun (same month).
  assert.equal(dueDateForStatement("2025-06-05", 20), "2025-06-20");
  // Due day equals statement day -> next month.
  assert.equal(dueDateForStatement("2025-06-10", 10), "2025-07-10");
  // Due day 31 in a short month -> clamped.
  assert.equal(dueDateForStatement("2025-01-31", 31), "2025-02-28");
});

test("daysBetween counts whole calendar days", () => {
  assert.equal(daysBetween("2025-06-25", "2025-07-10"), 15);
  assert.equal(daysBetween("2025-02-28", "2025-03-01"), 1);
});

test("minPayment / interestCharge / lateFee follow the configured percentages", () => {
  assert.equal(minPayment(1_000_000, 5), 50_000);
  assert.equal(minPayment(1_234_567, 5), 61_728.35);
  assert.equal(interestCharge(10_000_000, 1.75), 175_000);
  assert.equal(lateFee(10_000_000, 1, 100_000), 100_000);
  assert.equal(lateFee(1_000_000, 1, 100_000), 10_000);
  assert.equal(minPayment(0, 5), 0);
});

test("allocatePayment fills statements FIFO and stops when the payment runs out", () => {
  const statements = [
    { id: "old", remaining: 300_000 },
    { id: "mid", remaining: 500_000 },
    { id: "new", remaining: 200_000 },
  ];
  assert.deepEqual(allocatePayment(statements, 400_000), [
    { id: "old", amount: 300_000 },
    { id: "mid", amount: 100_000 },
  ]);
  assert.deepEqual(allocatePayment(statements, 1_500_000), [
    { id: "old", amount: 300_000 },
    { id: "mid", amount: 500_000 },
    { id: "new", amount: 200_000 },
  ]);
  assert.deepEqual(allocatePayment(statements, 0), []);
});

test("simulatePayoff with minimum payments (Rp50k floor) matches the known slow payoff", () => {
  const result = simulatePayoff({
    balance: 10_000_000,
    monthlyRatePct: 1.75,
    payment: (_month, balance) =>
      Math.min(balance, Math.max(50_000, minPayment(balance, 5))),
  });
  assert.equal(result.paidOff, true);
  // Reference (Riil, BI rules): ~93 months and ~Rp4.96jt total interest.
  assert.ok(result.months >= 90 && result.months <= 96, `months=${result.months}`);
  assert.ok(
    Math.abs(result.totalInterest - 4_960_000) <= 150_000,
    `interest=${result.totalInterest}`,
  );
});

test("simulatePayoff documents the no-floor minimum trap", () => {
  // Without a floor, 5% of a shrinking balance barely beats 1.75% interest:
  // the balance is not paid off within 50 years.
  const result = simulatePayoff({
    balance: 10_000_000,
    monthlyRatePct: 1.75,
    payment: (_month, balance) => minPayment(balance, 5),
    maxMonths: 600,
  });
  assert.equal(result.paidOff, false);
});

test("simulatePayoff with a fixed payment finishes much faster", () => {
  const result = simulatePayoff({
    balance: 10_000_000,
    monthlyRatePct: 1.75,
    payment: () => 500_000,
    decimals: 0,
  });
  assert.equal(result.paidOff, true);
  assert.ok(result.months >= 20 && result.months <= 30, `months=${result.months}`);
  assert.ok(result.totalInterest < 3_000_000);
});
