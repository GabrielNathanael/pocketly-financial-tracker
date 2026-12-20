import test from "node:test";
import assert from "node:assert/strict";
import {
  averageDailyBaseline,
  buildCardStatementEvents,
  buildRecurringEvents,
  matchRecurringRows,
  projectBalanceSeries,
  recurringOccurrences,
  stepDateKey,
} from "../src/lib/utilities/forecast.ts";

const baseRule = {
  id: "rule",
  name: "Rule",
  amount: 100,
  currency: "IDR",
  type: "expense",
  nextDueDate: "2026-01-10",
  endDate: null,
  frequency: "monthly",
  intervalCount: 1,
  anchorDay: null,
  startDate: null,
};

test("stepDateKey keeps month-end anchors in both directions", () => {
  assert.equal(stepDateKey("2026-01-31", "monthly", 1, 31, 1), "2026-02-28");
  assert.equal(stepDateKey("2026-02-28", "monthly", 1, 31, -1), "2026-01-31");
  assert.equal(stepDateKey("2024-02-29", "yearly", 1, 29, 1), "2025-02-28");
  assert.equal(stepDateKey("2026-01-01", "weekly", 2, null, 1), "2026-01-15");
});

test("recurringOccurrences walks back from the next due date into the window", () => {
  const occurrences = recurringOccurrences(
    baseRule,
    "2025-11-01",
    "2026-01-31",
  );
  assert.deepEqual(occurrences, [
    "2025-11-10",
    "2025-12-10",
    "2026-01-10",
  ]);
});

test("recurringOccurrences respects the rule end date", () => {
  const occurrences = recurringOccurrences(
    { ...baseRule, endDate: "2025-12-31" },
    "2025-11-01",
    "2026-01-31",
  );
  assert.deepEqual(occurrences, ["2025-11-10", "2025-12-10"]);
});

test("matchRecurringRows matches by id or amount+date, never by name", () => {
  const rules = [
    { ...baseRule, id: "salary", type: "income", amount: 1000, nextDueDate: "2026-01-25" },
  ];
  const byAmountAndDate = {
    amount: 1000,
    currency: "IDR",
    dateKey: "2025-12-25",
    type: "income",
    description: "COMPLETELY UNRELATED NAME",
  };
  const byId = {
    amount: 1,
    currency: "IDR",
    dateKey: "2025-12-01",
    type: "income",
    recurringId: "salary",
  };
  const wrongAmount = {
    amount: 500,
    currency: "IDR",
    dateKey: "2025-12-25",
    type: "income",
  };
  const wrongDate = {
    amount: 1000,
    currency: "IDR",
    dateKey: "2026-02-25",
    type: "income",
  };
  const matched = matchRecurringRows(
    [byAmountAndDate, byId, wrongAmount, wrongDate],
    rules,
    "2025-11-01",
    "2026-01-31",
  );
  assert.equal(matched.has(byAmountAndDate), true);
  assert.equal(matched.has(byId), true);
  assert.equal(matched.has(wrongAmount), false);
  assert.equal(matched.has(wrongDate), false);
});

test("averageDailyBaseline excludes recurring and non-operational rows", () => {
  const rules = [
    { ...baseRule, id: "salary", type: "income", amount: 1000, nextDueDate: "2026-01-25" },
    { ...baseRule, id: "rent", amount: 900, nextDueDate: "2026-01-01" },
  ];
  const rows = [
    // Recurring salary occurrence -> excluded from income baseline.
    { amount: 1000, currency: "IDR", dateKey: "2025-12-25", type: "income", categoryName: "Salary" },
    // Non-recurring income -> included.
    { amount: 900, currency: "IDR", dateKey: "2026-01-05", type: "income", categoryName: "Freelance & Side Gig" },
    // Recurring rent occurrence -> excluded from spend baseline.
    { amount: 900, currency: "IDR", dateKey: "2025-12-01", type: "expense", categoryName: "Housing" },
    // Everyday spend -> included.
    { amount: 450, currency: "IDR", dateKey: "2026-01-03", type: "expense", categoryName: "Groceries" },
    // Movements -> excluded.
    { amount: 500, currency: "IDR", dateKey: "2026-01-04", type: "expense", categoryName: "Savings" },
    { amount: 700, currency: "IDR", dateKey: "2026-01-04", type: "expense", categoryName: "Loan & Debt" },
    { amount: 300, currency: "IDR", dateKey: "2026-01-04", type: "expense", categoryName: "Investment" },
    { amount: 50, currency: "IDR", dateKey: "2026-01-04", type: "expense", categoryName: "Transfer Fee" },
    { amount: 100, currency: "IDR", dateKey: "2026-01-04", type: "expense", categoryName: "Discrepancy" },
    // Other currency -> ignored.
    { amount: 999, currency: "USD", dateKey: "2026-01-04", type: "expense", categoryName: "Groceries" },
  ];
  const baseline = averageDailyBaseline(
    rows,
    rules,
    "IDR",
    "2025-11-01",
    "2026-01-31",
    90,
  );
  assert.equal(baseline.avgDailySpend, 5);
  assert.equal(baseline.avgDailyIncome, 10);
});

test("buildRecurringEvents dedupes by rule id and collapses overdue once", () => {
  const today = "2026-01-05";
  const horizonEnd = "2026-03-31";
  const projection = buildRecurringEvents(
    [
      { ...baseRule, id: "a", amount: 100, nextDueDate: "2026-01-05" },
      // Duplicate row for the same rule must not double count.
      { ...baseRule, id: "a", amount: 100, nextDueDate: "2026-01-05" },
    ],
    "IDR",
    today,
    horizonEnd,
  );
  assert.equal(projection.events.length, 3); // Jan 5, Feb 5, Mar 5
  assert.equal(projection.byDate.get("2026-01-05"), -100);

  const overdue = buildRecurringEvents(
    [{ ...baseRule, id: "b", amount: 50, nextDueDate: "2025-12-20" }],
    "IDR",
    today,
    horizonEnd,
  );
  // One collapsed hit today, then Jan 20 / Feb 20 / Mar 20.
  assert.equal(overdue.byDate.get(today), -50);
  assert.equal(overdue.events.filter((event) => event.dateKey === today).length, 1);
  assert.equal(overdue.byDate.get("2026-01-20"), -50);
  assert.equal(overdue.events.length, 4);
});

test("buildRecurringEvents stops at the rule end date", () => {
  const projection = buildRecurringEvents(
    [{ ...baseRule, id: "c", nextDueDate: "2026-01-10", endDate: "2026-02-01" }],
    "IDR",
    "2026-01-05",
    "2026-06-30",
  );
  assert.deepEqual([...projection.byDate.keys()], ["2026-01-10"]);
});

test("projectBalanceSeries does not subtract the baseline on day 0", () => {
  const result = projectBalanceSeries({
    startBalance: 1000,
    todayKey: "2026-01-01",
    horizonDays: 3,
    avgDailySpend: 10,
    avgDailyIncome: 4,
    events: [
      { dateKey: "2026-01-01", label: "bill", amount: -7 },
      { dateKey: "2026-01-02", label: "salary", amount: 100 },
    ],
  });
  assert.equal(result.series[0].balance, 993); // 1000 − 7, no daily average
  assert.equal(result.series[1].balance, 1087); // 993 + 4 − 10 + 100
  assert.equal(result.series[2].balance, 1081); // 1087 + 4 − 10
  assert.equal(result.lowest, 993);
  assert.equal(result.lowestDateKey, "2026-01-01");
  assert.equal(result.endBalance, 1081);

  const noEvents = projectBalanceSeries({
    startBalance: 500,
    todayKey: "2026-01-01",
    horizonDays: 1,
    avgDailySpend: 99,
    avgDailyIncome: 0,
    events: [],
  });
  assert.equal(noEvents.series[0].balance, 500);
});

test("buildCardStatementEvents uses the minimum payment, capped at remaining", () => {
  const events = buildCardStatementEvents(
    [
      {
        statementId: "s1",
        accountName: "Visa",
        currency: "IDR",
        dueDate: "2026-01-10",
        remaining: 500,
        minPayment: 100,
      },
      // Duplicate statement id -> ignored.
      {
        statementId: "s1",
        accountName: "Visa",
        currency: "IDR",
        dueDate: "2026-01-10",
        remaining: 500,
        minPayment: 100,
      },
      // Minimum above remaining -> capped.
      {
        statementId: "s2",
        accountName: "Master",
        currency: "IDR",
        dueDate: "2026-01-12",
        remaining: 30,
        minPayment: 100,
      },
      // Outside the horizon -> ignored.
      {
        statementId: "s3",
        accountName: "Visa",
        currency: "IDR",
        dueDate: "2026-03-10",
        remaining: 500,
        minPayment: 100,
      },
      // Overdue -> counted today.
      {
        statementId: "s4",
        accountName: "Visa",
        currency: "IDR",
        dueDate: "2025-12-01",
        remaining: 300,
        minPayment: 0,
      },
      // Other currency -> ignored.
      {
        statementId: "s5",
        accountName: "USD card",
        currency: "USD",
        dueDate: "2026-01-10",
        remaining: 300,
        minPayment: 50,
      },
    ],
    "IDR",
    "2026-01-05",
    "2026-01-31",
  );
  assert.deepEqual(
    events.map((event) => [event.dateKey, event.amount]),
    [
      ["2026-01-10", -100],
      ["2026-01-12", -30],
      ["2026-01-05", -300],
    ],
  );
});
