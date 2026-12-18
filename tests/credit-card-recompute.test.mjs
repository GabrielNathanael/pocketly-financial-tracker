import test from "node:test";
import assert from "node:assert/strict";
import {
  computeStatements,
  nextUnpaidStatement,
  outstandingFromBalance,
} from "../src/lib/credit-cards/recompute.ts";

const STATEMENTS = [
  {
    id: "may",
    periodEnd: "2025-05-25",
    statementBalance: 1_000_000,
    dueDate: "2025-06-10",
  },
  {
    id: "jun",
    periodEnd: "2025-06-25",
    statementBalance: 800_000,
    dueDate: "2025-07-10",
  },
];

test("outstandingFromBalance shows debt as a positive number", () => {
  assert.equal(outstandingFromBalance(-3_000_000), 3_000_000);
  assert.equal(outstandingFromBalance(250_000), 0);
  assert.equal(outstandingFromBalance(0), 0);
});

test("a payment fills the oldest statement first", () => {
  const computed = computeStatements(
    STATEMENTS,
    [{ id: "p1", date: "2025-07-01", amount: 1_200_000 }],
    "2025-07-02",
  );
  assert.equal(computed[0].paidAmount, 1_000_000);
  assert.equal(computed[0].status, "paid");
  assert.equal(computed[1].paidAmount, 200_000);
  assert.equal(computed[1].status, "partial");
  assert.equal(computed[1].remaining, 600_000);
});

test("a payment made before a statement closed does not pay it again", () => {
  // Paid on 1 Jun: it already reduced the balance snapshot of the June
  // statement, so it must only pay the May statement.
  const computed = computeStatements(
    STATEMENTS,
    [{ id: "p1", date: "2025-06-01", amount: 1_000_000 }],
    "2025-06-02",
  );
  assert.equal(computed[0].paidAmount, 1_000_000);
  assert.equal(computed[1].paidAmount, 0);
});

test("excess payment is not allocated to newer statements", () => {
  const computed = computeStatements(
    STATEMENTS,
    [{ id: "p1", date: "2025-07-01", amount: 5_000_000 }],
    "2025-07-02",
  );
  assert.equal(computed[0].paidAmount, 1_000_000);
  assert.equal(computed[1].paidAmount, 800_000);
});

test("status becomes overdue after the due date and open before it", () => {
  const before = computeStatements(STATEMENTS, [], "2025-06-01");
  assert.equal(before[0].status, "open");
  const after = computeStatements(STATEMENTS, [], "2025-06-11");
  assert.equal(after[0].status, "overdue");
  assert.equal(after[1].status, "open");
});

test("interest and late fee are part of the amount due", () => {
  const computed = computeStatements(
    [
      {
        id: "with-fees",
        periodEnd: "2025-05-25",
        statementBalance: 1_000_000,
        interestCharged: 17_500,
        lateFee: 100_000,
        dueDate: "2025-06-10",
      },
    ],
    [{ id: "p1", date: "2025-06-05", amount: 1_117_500 }],
    "2025-06-06",
  );
  assert.equal(computed[0].totalDue, 1_117_500);
  assert.equal(computed[0].status, "paid");
});

test("nextUnpaidStatement returns the oldest remaining statement", () => {
  const computed = computeStatements(
    STATEMENTS,
    [{ id: "p1", date: "2025-07-01", amount: 1_000_000 }],
    "2025-07-02",
  );
  assert.equal(nextUnpaidStatement(computed)?.id, "jun");
  assert.equal(
    nextUnpaidStatement(computeStatements(STATEMENTS, [], "2025-06-01"))?.id,
    "may",
  );
});
