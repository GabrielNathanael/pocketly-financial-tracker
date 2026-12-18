import test from "node:test";
import assert from "node:assert/strict";
import { planStatements } from "../src/lib/credit-cards/plan.ts";

const BASE = {
  statementDay: 25,
  dueDay: 10,
  minPaymentPct: 5,
  existingPeriodEnds: [],
  today: "2025-06-26",
};

test("plans the statement that closed this month from the card balance", () => {
  const planned = planStatements({
    ...BASE,
    fromDate: "2025-06-01",
    initialBalance: 0,
    events: [{ date: "2025-06-10", delta: -3_000_000 }],
  });
  assert.equal(planned.length, 1);
  assert.equal(planned[0].periodEnd, "2025-06-25");
  assert.equal(planned[0].periodStart, "2025-05-26");
  assert.equal(planned[0].statementBalance, 3_000_000);
  assert.equal(planned[0].minPayment, 150_000);
  assert.equal(planned[0].dueDate, "2025-07-10");
});

test("skips statements that already exist", () => {
  const planned = planStatements({
    ...BASE,
    fromDate: "2025-06-01",
    initialBalance: 0,
    events: [{ date: "2025-06-10", delta: -3_000_000 }],
    existingPeriodEnds: ["2025-06-25"],
  });
  assert.equal(planned.length, 0);
});

test("a payment after closing reduces the next statement, not the old one", () => {
  const planned = planStatements({
    ...BASE,
    today: "2025-07-26",
    fromDate: "2025-06-01",
    initialBalance: 0,
    events: [
      { date: "2025-06-10", delta: -3_000_000 },
      { date: "2025-07-01", delta: 3_000_000 },
    ],
  });
  // July closes at 0 again, and zero-balance statements are not tracked.
  assert.deepEqual(
    planned.map((s) => [s.periodEnd, s.statementBalance]),
    [["2025-06-25", 3_000_000]],
  );
});

test("never plans statements before the card creation date", () => {
  const planned = planStatements({
    ...BASE,
    today: "2025-08-01",
    fromDate: "2025-06-20",
    initialBalance: 0,
    events: [{ date: "2025-06-10", delta: -1_000_000 }],
  });
  assert.deepEqual(
    planned.map((s) => s.periodEnd),
    ["2025-06-25", "2025-07-25"],
  );
});

test("clamps statement day 31 in short months", () => {
  const planned = planStatements({
    statementDay: 31,
    dueDay: 10,
    minPaymentPct: 5,
    existingPeriodEnds: [],
    today: "2025-03-01",
    fromDate: "2025-01-01",
    initialBalance: -500_000,
    events: [],
  });
  assert.deepEqual(
    planned.map((s) => s.periodEnd),
    ["2025-01-31", "2025-02-28"],
  );
  assert.equal(planned[1].statementBalance, 500_000);
});

test("caps the backfill at maxStatements", () => {
  const planned = planStatements({
    ...BASE,
    today: "2025-12-31",
    fromDate: "2024-01-01",
    maxStatements: 3,
    initialBalance: -1_000,
    events: [],
  });
  assert.equal(planned.length, 3);
});
