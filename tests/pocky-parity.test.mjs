// Pocky parity: Utilities analysis views vs the Pocky insight tools.
//
// Every fixture is demo-shaped (IDR + USD/SGD rows, month boundaries,
// weekday/weekend dates) and every expected number is written out exactly.
// Each section names the two sides it protects:
//   view: src/components/utilities/tools/<name>.tsx
//   tool: src/lib/pocky/ai/tools.server.ts -> run<Name> (exposed as get<Name>)
//
// The Pocky tool runners are private and Supabase-bound, so parity is pinned
// through the pure helpers the views import: a change in these numbers is a
// change in what either side displays.

import test from "node:test";
import assert from "node:assert/strict";

import {
  averageMonthlyNeed,
  DAYS_PER_MONTH,
  isCoreLivingExpense,
} from "../src/lib/utilities/emergency-fund.ts";
import {
  averageDailyBaseline,
  buildCardStatementEvents,
  buildRecurringEvents,
  matchRecurringRows,
  projectBalanceSeries,
  recurringOccurrences,
  stepDateKey,
} from "../src/lib/utilities/forecast.ts";
import {
  buildCompletePaydayCycles,
  summarizePaydayCycles,
} from "../src/lib/utilities/payday.ts";
import {
  detectYearlyBillGroups,
  YEARLY_BILL_WINDOW_DAYS,
} from "../src/lib/utilities/yearly-bills.ts";
import { hasIncompleteItem, summarizeDataHealth } from "../src/lib/utilities/data-health.ts";
import {
  AGE_RECENT_WINDOW_DAYS,
  ageCutoffKey,
  computeAgeOfMoney,
} from "../src/lib/utilities/age-of-money.ts";
import {
  BUDGET_MONTH_FACTOR,
  BUDGET_RATIO_TARGETS,
  fromStoredBudgetBucket,
  isBudgetBucket,
  isExcludedIncomeName,
  monthlyFrom90DayWindow,
  percentOfAverageIncome,
  resolveBudgetBucket,
  toStoredBudgetBucket,
} from "../src/lib/utilities/budget-ratio.ts";
import {
  isExcludedIncomeCategoryName,
  normalizeIncomeCategoryName,
} from "../src/lib/utilities/income-classification.ts";
import {
  DAYS_PER_MONTH as FIXED_COST_DAYS_PER_MONTH,
  WEEKS_PER_MONTH as FIXED_COST_WEEKS_PER_MONTH,
  averageMonthlyIncomeFrom90Days,
  debtPaymentsPerMonth,
  emptyFixedCostAggregate,
  fixedCostRatioPct,
  isExcludedIncomeCategory,
  recurringOccurrencesPerMonth,
  safeIntervalCount,
  summarizeFixedCosts,
} from "../src/lib/utilities/fixed-cost-ratio.ts";
import {
  computeMicroSpending,
  microThresholdForMinorUnit,
  mostFrequentName,
  normalizeMerchantName,
} from "../src/lib/utilities/micro-spending.ts";
import { computePurchaseCycle } from "../src/lib/utilities/purchase-interval.ts";
import {
  expenseChangePct,
  savingsRatePct,
} from "../src/lib/utilities/report-insights.ts";
import { summarizeTagRows } from "../src/lib/utilities/tag-summary.ts";
import {
  dateOnlyKey,
  daysLeftInMonth,
  isLiquidAccountType,
  isPayableDebt,
  monthEndOf,
  recurringObligationsUntil,
  stepRecurringDateKey,
  sumInstallmentObligations,
} from "../src/lib/utilities/safe-to-spend.ts";
import {
  PATTERNS_WINDOW_DAYS,
  WEEKDAY_DISPLAY_ORDER,
  aggregateSpendingPatterns,
  busiestDisplayDay,
  countWeekdayWeekendDays,
  dayOfWeekOfDateKey,
} from "../src/lib/utilities/spending-patterns.ts";
import {
  clamp,
  clampPercent,
  formatPercent,
  meanOf,
  medianOf,
  parseNumberInput,
  parseNumberInputOrNull,
  percentChange,
  sumOf,
  toFiniteNumber,
} from "../src/lib/utilities/tool-math.ts";

/** Float assertion with an explicit tolerance; the comment documents the fraction. */
const close = (actual, expected, label, eps = 1e-9) => {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${label}: ${actual} != ${expected}`,
  );
};

// ---------------------------------------------------------------------------
// emergency-fund.ts
// view: src/components/utilities/tools/emergency-fund-view.tsx
//       (WINDOW_DAYS = 180; averageMonthlyNeed per currency; IDR-first order)
// tool: none - no Pocky insight tool mirrors the emergency-fund view, so this
//       section protects the view only. A future tool must reuse
//       averageMonthlyNeed instead of re-deriving the 30.4375-day month.
// ---------------------------------------------------------------------------

test("emergency fund: multi-currency demo rows keep the 30.4375-day month", () => {
  const rows = [
    // IDR essentials (the helper ignores dates, the view fetches 180 days).
    {
      amount: 1_200_000,
      currency: "IDR",
      type: "expense",
      categoryName: "Groceries",
      description: "Belanja bulanan",
    },
    {
      amount: 450_000,
      currency: "IDR",
      type: "expense",
      categoryName: "Transportation",
      description: "Bensin",
    },
    // Movements are not living costs.
    {
      amount: 500_000,
      currency: "IDR",
      type: "expense",
      categoryName: "Savings",
      description: "Alokasi tabungan",
    },
    {
      amount: 800_000,
      currency: "IDR",
      type: "expense",
      categoryName: "Loan & Debt",
      description: "Cicilan",
    },
    // Module-linked row under an essential category is still excluded.
    {
      amount: 300_000,
      currency: "IDR",
      type: "expense",
      categoryName: "Groceries",
      description: "Setor target [Ref:goal-1]",
    },
    // Other currencies are analysed separately, never summed.
    {
      amount: 120,
      currency: "USD",
      type: "expense",
      categoryName: "Food & Drinks",
      description: "Lunch",
    },
    {
      amount: 80,
      currency: "SGD",
      type: "expense",
      categoryName: "Groceries",
      description: "Cold storage",
    },
    // Income is not a need.
    {
      amount: 5_000_000,
      currency: "IDR",
      type: "income",
      categoryName: "Salary",
      description: "Gaji",
    },
  ];

  const idr = averageMonthlyNeed(rows, "IDR", 180);
  assert.equal(idr.total, 1_650_000); // 1.2M + 450k
  assert.equal(idr.windowDays, 180);
  // 1_650_000 × 30.4375 / 180
  close(idr.monthlyNeed, 279_010.4166666667, "IDR monthly need", 1e-6);

  // A window of exactly one average month returns the total unchanged.
  assert.equal(
    averageMonthlyNeed(rows, "IDR", DAYS_PER_MONTH).monthlyNeed,
    1_650_000,
  );

  // 120 × 30.4375 / 180 = 3652.5 / 180
  close(
    averageMonthlyNeed(rows, "USD", 180).monthlyNeed,
    20.291666666666668,
    "USD monthly need",
    1e-9,
  );
  assert.equal(averageMonthlyNeed(rows, "SGD", 180).total, 80);

  // Invalid window falls back to one day (view passes a constant, but the
  // helper must never divide by zero).
  assert.equal(averageMonthlyNeed(rows, "USD", Number.NaN).windowDays, 1);
});

test("emergency fund: core-living classification boundaries", () => {
  assert.equal(
    isCoreLivingExpense({ amount: 0, currency: "IDR", categoryName: "Groceries" }),
    false,
  );
  assert.equal(
    isCoreLivingExpense({ amount: -5, currency: "IDR", categoryName: "Groceries" }),
    false,
  );
  assert.equal(
    isCoreLivingExpense({ amount: 10, currency: "IDR", type: "income", categoryName: "Groceries" }),
    false,
  );
  assert.equal(
    isCoreLivingExpense({ amount: 10, currency: "IDR", categoryName: "Tabungan" }),
    false,
  );
  // An unknown/empty category is treated as essential.
  assert.equal(
    isCoreLivingExpense({ amount: 10, currency: "IDR", categoryName: null }),
    true,
  );
});

// ---------------------------------------------------------------------------
// forecast.ts
// view: src/components/utilities/tools/cashflow-forecast-view.tsx
// tool: none - the forecast is not exposed through Pocky. stepDateKey mirrors
//       calculateNextDueDate, which runSafeToSpend (getSafeToSpend) reuses for
//       monthly/yearly stepping, so the month-end fixtures also guard that
//       shared semantic.
// ---------------------------------------------------------------------------

test("forecast: month-end anchors survive month boundaries and leap years", () => {
  // Jan 31 -> Feb 28 -> Mar 31 (the anchor is preserved, not drifted).
  assert.equal(stepDateKey("2026-01-31", "monthly", 1, 31, 1), "2026-02-28");
  assert.equal(stepDateKey("2026-02-28", "monthly", 1, 31, 1), "2026-03-31");
  // Leap February.
  assert.equal(stepDateKey("2024-01-31", "monthly", 1, 31, 1), "2024-02-29");
  assert.equal(stepDateKey("2027-02-28", "yearly", 1, 29, 1), "2028-02-29");
  assert.equal(stepDateKey("2024-02-29", "yearly", 1, 29, 1), "2025-02-28");
  // Weekly step across a month boundary (Sat Jan 31 2026 -> Sat Feb 7).
  assert.equal(stepDateKey("2026-01-31", "weekly", 1, null, 1), "2026-02-07");
  // Backwards: Mar 1 -> Feb 28 (anchor clamped to the month length).
  assert.equal(stepDateKey("2026-03-01", "monthly", 1, 31, -1), "2026-02-28");
});

test("forecast: recurring occurrences walk month-end rules into the window", () => {
  const monthEndRule = {
    id: "rent",
    name: "Rent",
    amount: 900,
    currency: "IDR",
    type: "expense",
    nextDueDate: "2026-01-31",
    endDate: null,
    frequency: "monthly",
    intervalCount: 1,
    anchorDay: 31,
    startDate: null,
  };
  assert.deepEqual(
    recurringOccurrences(monthEndRule, "2025-11-01", "2026-03-31"),
    ["2025-11-30", "2025-12-31", "2026-01-31", "2026-02-28", "2026-03-31"],
  );
  // End date is inclusive and stops the walk.
  assert.deepEqual(
    recurringOccurrences(
      { ...monthEndRule, endDate: "2026-02-28" },
      "2025-11-01",
      "2026-03-31",
    ),
    ["2025-11-30", "2025-12-31", "2026-01-31", "2026-02-28"],
  );
});

test("forecast: recurring matching uses ±10% amount and ±3 days, never names", () => {
  const rule = {
    id: "gym",
    name: "Gym",
    amount: 100,
    currency: "IDR",
    type: "expense",
    nextDueDate: "2026-01-10", // Saturday
    endDate: null,
    frequency: "monthly",
    intervalCount: 1,
    anchorDay: null,
    startDate: null,
  };
  const withinTolerance = {
    amount: 109,
    currency: "IDR",
    dateKey: "2026-01-12", // Monday, +2 days
    type: "expense",
    description: "TOTALLY DIFFERENT NAME",
  };
  const outOfAmount = {
    amount: 111,
    currency: "IDR",
    dateKey: "2026-01-10",
    type: "expense",
  };
  const outOfDate = {
    amount: 100,
    currency: "IDR",
    dateKey: "2026-01-14", // +4 days
    type: "expense",
  };
  const matched = matchRecurringRows(
    [withinTolerance, outOfAmount, outOfDate],
    [rule],
    "2025-12-01",
    "2026-01-31",
  );
  assert.equal(matched.has(withinTolerance), true);
  assert.equal(matched.has(outOfAmount), false);
  assert.equal(matched.has(outOfDate), false);
});

test("forecast: daily baseline stays per currency over a weekday/weekend window", () => {
  // 2026-01-03 is a Saturday, 2026-01-04 a Sunday.
  const baseline = averageDailyBaseline(
    [
      { amount: 310, currency: "IDR", dateKey: "2026-01-03", type: "expense", categoryName: "Groceries" },
      { amount: 620, currency: "IDR", dateKey: "2026-01-04", type: "income", categoryName: "Freelance & Side Gig" },
      { amount: 500, currency: "IDR", dateKey: "2026-01-04", type: "expense", categoryName: "Savings" },
      { amount: 999, currency: "SGD", dateKey: "2026-01-04", type: "expense", categoryName: "Groceries" },
    ],
    [],
    "IDR",
    "2025-12-01",
    "2026-01-31",
    31,
  );
  assert.equal(baseline.avgDailySpend, 10); // 310 / 31
  assert.equal(baseline.avgDailyIncome, 20); // 620 / 31
  assert.equal(baseline.matchedRows, 0);
});

test("forecast: recurring events dedupe rules and collapse overdue into today", () => {
  const rule = {
    id: "rent",
    name: "Rent",
    amount: 900,
    currency: "IDR",
    type: "expense",
    nextDueDate: "2025-12-31",
    endDate: null,
    frequency: "monthly",
    intervalCount: 1,
    anchorDay: 31,
    startDate: null,
  };
  const projection = buildRecurringEvents(
    [rule, { ...rule }], // duplicate row for the same rule
    "IDR",
    "2026-01-30",
    "2026-03-31",
  );
  // One collapsed hit today, then Jan 31, Feb 28, Mar 31.
  assert.equal(projection.byDate.get("2026-01-30"), -900);
  assert.equal(projection.byDate.get("2026-01-31"), -900);
  assert.equal(projection.byDate.get("2026-02-28"), -900);
  assert.equal(projection.byDate.get("2026-03-31"), -900);
  assert.equal(projection.events.length, 4);
});

test("forecast: card statements respect the horizon boundary and minimum cap", () => {
  const statement = (overrides = {}) => ({
    statementId: "s1",
    accountName: "Visa",
    currency: "IDR",
    dueDate: "2026-01-31",
    remaining: 500,
    minPayment: 100,
    ...overrides,
  });
  const events = buildCardStatementEvents(
    [
      statement(),
      statement({ statementId: "s2", dueDate: "2026-02-01" }), // one day past horizon
      statement({ statementId: "s3", minPayment: 0, remaining: 250 }),
    ],
    "IDR",
    "2026-01-05",
    "2026-01-31",
  );
  assert.deepEqual(
    events.map((event) => [event.dateKey, event.amount]),
    [
      ["2026-01-31", -100],
      ["2026-01-31", -250],
    ],
  );
});

test("forecast: projection across a month boundary starts with day 0 unchanged", () => {
  const result = projectBalanceSeries({
    startBalance: 1000,
    todayKey: "2026-01-30",
    horizonDays: 4,
    avgDailySpend: 10,
    avgDailyIncome: 3,
    events: [
      { dateKey: "2026-02-01", label: "Bill", amount: -100 },
      { dateKey: "2026-02-02", label: "Salary", amount: 50 },
    ],
  });
  assert.deepEqual(
    result.series.map((point) => [point.dateKey, point.balance]),
    [
      ["2026-01-30", 1000],
      ["2026-01-31", 993], // +3 − 10
      ["2026-02-01", 886], // −7 − 100
      ["2026-02-02", 929], // −7 + 50
    ],
  );
  assert.equal(result.lowest, 886);
  assert.equal(result.lowestDateKey, "2026-02-01");
  assert.equal(result.endBalance, 929);
});

// ---------------------------------------------------------------------------
// payday.ts (+ medianOf from tool-math.ts, used by the view for the cycle)
// view: src/components/utilities/tools/payday-pattern-view.tsx
// tool: none - no Pocky insight tool mirrors payday patterns.
// ---------------------------------------------------------------------------

test("payday: month-boundary cycles assign each expense to one window", () => {
  // Paydays on month ends, deliberately unsorted; today is after the 3rd cycle.
  const cycles = buildCompletePaydayCycles(
    ["2026-04-30", "2026-01-31", "2026-02-28", "2026-03-31"],
    "2026-01-01",
    "2026-05-05",
  );
  assert.equal(cycles.length, 3);
  assert.deepEqual(
    cycles.map((cycle) => [cycle.paydayKey, cycle.nextPaydayKey]),
    [
      ["2026-01-31", "2026-02-28"],
      ["2026-02-28", "2026-03-31"],
      ["2026-03-31", "2026-04-30"],
    ],
  );
  // First cycle: post Jan 31..Feb 6, pre Feb 21..Feb 27.
  assert.equal(cycles[0].postEndKey, "2026-02-06");
  assert.equal(cycles[0].preStartKey, "2026-02-21");
  assert.equal(cycles[0].preEndKey, "2026-02-27");
  assert.equal(cycles[0].postDays, 7);
  assert.equal(cycles[0].preDays, 7);

  const expenses = [
    { dateKey: "2026-01-31", amount: 100, category: "Food" }, // c1 post day 0
    { dateKey: "2026-02-01", amount: 60, category: "Transport" }, // c1 post day 1
    { dateKey: "2026-02-21", amount: 40, category: "Food" }, // c1 pre day −7
    { dateKey: "2026-02-28", amount: 50, category: "Food" }, // c2 post day 0
    { dateKey: "2026-03-02", amount: 90, category: "Transport" }, // c2 post day 2
    { dateKey: "2026-03-24", amount: 30, category: "Food" }, // c2 pre day −7
    { dateKey: "2026-04-01", amount: 70, category: "Food" }, // c3 post day 1
    { dateKey: "2026-04-23", amount: 20, category: "Food" }, // c3 pre day −7
    { dateKey: "2026-02-10", amount: 999 }, // between windows: ignored
    { dateKey: "2026-04-10", amount: 999 }, // between windows: ignored
  ];
  const summary = summarizePaydayCycles(cycles, expenses);
  assert.equal(summary.cycles, 3);
  assert.equal(summary.enoughData, true); // MIN_VALID_PAYDAY_CYCLES = 3
  assert.equal(summary.postTotal, 370); // 100 + 60 + 50 + 90 + 70
  assert.equal(summary.preTotal, 90); // 40 + 30 + 20
  assert.equal(summary.postPerDay, 370 / 21);
  assert.equal(summary.prePerDay, 90 / 21);
  close(summary.multiplier, 370 / 90, "payday multiplier", 1e-12);

  // Chart arrays: dailyPost[offset] after payday, dailyPre[0] = 7 days before.
  assert.equal(summary.dailyPost[0], 150 / 3); // 100 + 50, three cycles
  assert.equal(summary.dailyPost[1], 130 / 3); // 60 + 70
  assert.equal(summary.dailyPost[2], 90 / 3);
  assert.equal(summary.dailyPre[0], 90 / 3); // 40 + 30 + 20 at day −7
  assert.equal(summary.dailyPre[6], 0);

  // Category deltas are per-day and positive-only, largest first.
  assert.deepEqual(
    summary.categoryDeltas.map((delta) => delta.category),
    ["Transport", "Food"],
  );
  assert.equal(summary.categoryDeltas[0].deltaPerDay, 150 / 21);
  assert.equal(summary.categoryDeltas[1].deltaPerDay, 130 / 21);
});

test("payday: a cycle is complete only when both windows have fully passed", () => {
  const occurrences = ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"];
  // Cycle 3 pre window is Mar 24..Mar 30 (inclusive).
  assert.equal(
    buildCompletePaydayCycles(occurrences, "2026-01-01", "2026-03-29").length,
    1,
  );
  assert.equal(
    buildCompletePaydayCycles(occurrences, "2026-01-01", "2026-03-30").length,
    2,
  );
  // The pre window must lie inside the fetched data range: cycle 2's pre
  // window starts Mar 24, so a range starting Mar 25 drops it too.
  assert.equal(
    buildCompletePaydayCycles(occurrences, "2026-03-25", "2026-04-01").length,
    0,
  );
});

test("payday: median interval across a month boundary matches the view's medianOf", () => {
  // Intervals between month-end paydays: 28, 31, 30, 31 -> median 30.5.
  assert.equal(medianOf([31, 28, 30, 31]), 30.5);
  assert.equal(medianOf([28, 31, 30]), 30);
});

// ---------------------------------------------------------------------------
// yearly-bills.ts
// view: src/components/utilities/tools/yearly-bills-view.tsx
// tool: none - no Pocky insight tool mirrors yearly bills (the view is the
//       only consumer of detectYearlyBillGroups).
// ---------------------------------------------------------------------------

test("yearly bills: multi-currency groups annualize over the 366-day year", () => {
  const groups = detectYearlyBillGroups([
    // PLN in IDR across a leap year.
    { dateKey: "2021-06-01", amount: 100, currency: "IDR", merchant: "PLN", category: "Utilities" },
    { dateKey: "2022-06-01", amount: 100, currency: "IDR", merchant: "PLN", category: "Utilities" },
    { dateKey: "2023-06-01", amount: 300, currency: "IDR", merchant: "PLN", category: "Utilities" },
    // Same merchant, other currency: its own group, never converted.
    { dateKey: "2021-06-01", amount: 20, currency: "USD", merchant: "PLN", category: "Utilities" },
    { dateKey: "2022-06-01", amount: 20, currency: "USD", merchant: "PLN", category: "Utilities" },
    { dateKey: "2023-06-01", amount: 20, currency: "USD", merchant: "PLN", category: "Utilities" },
    // Leap-day insurance payments: 365 + 365 = 730-day span.
    { dateKey: "2020-02-29", amount: 200, currency: "IDR", merchant: "Asuransi", category: "Insurance" },
    { dateKey: "2021-02-28", amount: 200, currency: "IDR", merchant: "Asuransi", category: "Insurance" },
    { dateKey: "2022-02-28", amount: 200, currency: "IDR", merchant: "Asuransi", category: "Insurance" },
  ]);
  assert.equal(groups.length, 3);
  const byKey = new Map(groups.map((group) => [group.key, group]));

  const idr = byKey.get("IDR|pln|utilities");
  assert.equal(idr.occurrences, 3);
  assert.equal(idr.medianGapDays, 365);
  assert.equal(idr.typicalAmount, 100); // median of 100, 100, 300
  assert.equal(idr.periodic, true);
  assert.equal(idr.annualized, (100 * YEARLY_BILL_WINDOW_DAYS) / 365);
  assert.equal(idr.setAsidePerMonth, idr.annualized / 12);
  assert.equal(idr.nextDateKey, "2024-05-31");

  const usd = byKey.get("USD|pln|utilities");
  assert.equal(usd.annualized, (20 * YEARLY_BILL_WINDOW_DAYS) / 365);

  const insurance = byKey.get("IDR|asuransi|insurance");
  assert.equal(insurance.firstDateKey, "2020-02-29");
  assert.equal(insurance.lastDateKey, "2022-02-28");
  assert.equal(insurance.spanDays, 730);
  assert.equal(insurance.periodic, true);
  assert.equal(insurance.nextDateKey, "2023-02-28");
});

test("yearly bills: same-day payments merge and unproven groups stay null", () => {
  const groups = detectYearlyBillGroups([
    { dateKey: "2025-01-10", amount: 100, currency: "SGD", merchant: "Spotify", category: "Subscriptions" },
    { dateKey: "2025-01-10", amount: 50, currency: "SGD", merchant: "Spotify", category: "Subscriptions" },
    { dateKey: "2025-06-10", amount: 100, currency: "SGD", merchant: "Spotify", category: "Subscriptions" },
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].occurrences, 2);
  assert.equal(groups[0].typicalAmount, 125); // median of 150, 100
  assert.equal(groups[0].medianGapDays, 151);
  assert.equal(groups[0].periodic, false);
  assert.equal(groups[0].annualized, null);
  assert.equal(groups[0].setAsidePerMonth, null);
  assert.equal(groups[0].nextDateKey, null);
});

// ---------------------------------------------------------------------------
// data-health.ts
// view: src/components/utilities/tools/data-health-view.tsx
// tool: src/lib/pocky/ai/tools.server.ts -> runDataHealth (getDataHealth)
// Both sides classify rows first and then call summarizeDataHealth, so these
// fixtures pin the numbers both display (problem cards, tidy score).
// ---------------------------------------------------------------------------

test("data health: per-check counts and unique problem transactions", () => {
  const flags = [
    { id: "a", noTags: false, emptyDescription: false, incompleteItems: false },
    { id: "b", noTags: true, emptyDescription: false, incompleteItems: false },
    { id: "c", noTags: true, emptyDescription: true, incompleteItems: false },
    { id: "d", noTags: false, emptyDescription: false, incompleteItems: true },
    { id: "e", noTags: false, emptyDescription: true, incompleteItems: true },
    { id: "f", noTags: true, emptyDescription: true, incompleteItems: true },
    // Same transaction id twice: counts once as a problem, twice as an issue.
    { id: "b", noTags: true, emptyDescription: false, incompleteItems: false },
  ];
  const summary = summarizeDataHealth(flags);
  assert.equal(summary.scanned, 7);
  assert.equal(summary.problemCount, 5); // b, c, d, e, f
  assert.equal(summary.tidyPct, 29); // round(2 / 7 × 100)
  assert.deepEqual(summary.issues, {
    noTags: 4,
    emptyDescription: 3,
    incompleteItems: 3,
  });
});

test("data health: an empty scan is 100% tidy", () => {
  assert.deepEqual(summarizeDataHealth([]), {
    scanned: 0,
    problemCount: 0,
    tidyPct: 100,
    issues: { noTags: 0, emptyDescription: 0, incompleteItems: 0 },
  });
});

test("data health: item completeness accepts only named, positive price/qty", () => {
  // view: data-health-view.tsx / tool: getDataHealth (both call this helper).
  assert.equal(hasIncompleteItem([]), false);
  assert.equal(hasIncompleteItem([{ name: "Kopi", price: "10000", quantity: "2" }]), false);
  assert.equal(hasIncompleteItem([{ name: "Kopi", price: "12.5", quantity: "1.5" }]), false);
  // Blank name.
  assert.equal(hasIncompleteItem([{ name: "", price: "10000", quantity: "1" }]), true);
  assert.equal(hasIncompleteItem([{ name: "   ", price: "10000", quantity: "1" }]), true);
  // Price not numeric / zero / negative.
  assert.equal(hasIncompleteItem([{ name: "Kopi", price: "abc", quantity: "1" }]), true);
  assert.equal(hasIncompleteItem([{ name: "Kopi", price: "0", quantity: "1" }]), true);
  assert.equal(hasIncompleteItem([{ name: "Kopi", price: "-5", quantity: "1" }]), true);
  // Quantity zero / not numeric.
  assert.equal(hasIncompleteItem([{ name: "Kopi", price: "10000", quantity: "0" }]), true);
  assert.equal(hasIncompleteItem([{ name: "Kopi", price: "10000", quantity: "x" }]), true);
  // One bad item is enough.
  assert.equal(
    hasIncompleteItem([
      { name: "Kopi", price: "10000", quantity: "1" },
      { name: "Teh", price: "0", quantity: "1" },
    ]),
    true,
  );
});

// ---------------------------------------------------------------------------
// age-of-money.ts
// view: src/components/utilities/tools/age-of-money-view.tsx (buildAgeEvents)
// tool: src/lib/pocky/ai/tools.server.ts -> runAgeOfMoney (getAgeOfMoney)
// Both sides feed this FIFO helper: only the last-30-day expenses count
// toward the weighted age and coverage, but every expense still drains lots.
// ---------------------------------------------------------------------------

test("age of money: FIFO weights recent spend and keeps the 30-day cutoff", () => {
  const cutoff = ageCutoffKey("2026-01-31");
  assert.equal(cutoff, "2026-01-02"); // today − 29 = a 30-day window
  const events = [
    { dateKey: "2025-12-15", timeMs: 1, kind: "income", amount: 100 },
    // Outside the window: drains the Dec lot but never counts as matched.
    { dateKey: "2025-12-20", timeMs: 2, kind: "expense", amount: 100 },
    { dateKey: "2026-01-05", timeMs: 3, kind: "income", amount: 100 },
    { dateKey: "2026-01-10", timeMs: 2, kind: "income", amount: 100 },
    { dateKey: "2026-01-10", timeMs: 1, kind: "expense", amount: 150 },
    { dateKey: "2026-01-20", timeMs: 4, kind: "expense", amount: 50 },
    // No lots left: recent spend that stays unmatched.
    { dateKey: "2026-01-25", timeMs: 5, kind: "expense", amount: 25 },
  ];
  const result = computeAgeOfMoney(events, cutoff);
  // 100 × 5 days (Jan 5 lot) + 50 × 0 (Jan 10 lot), over 200 matched:
  assert.equal(result.avgAgeDays, 5);
  assert.equal(result.matchedTotal, 200);
  close(result.coveragePct, (200 / 225) * 100, "coverage", 1e-9); // 88.888…
  assert.equal(result.status, "ok");

  // Removing the out-of-window expense makes the Dec lot match recent spend
  // instead, so the average jumps - proof that old expenses drain lots.
  const withoutOld = events.filter((event) => event.dateKey !== "2025-12-20");
  close(
    computeAgeOfMoney(withoutOld, cutoff).avgAgeDays,
    17.666666666666668,
    "avg without the old expense",
    1e-9,
  ); // 2650 / 150
});

test("age of money: same-day income sorts before expense", () => {
  // The expense carries the earlier timestamp; rank must still put income
  // first so the expense can consume that same-day lot.
  const result = computeAgeOfMoney(
    [
      { dateKey: "2026-01-10", timeMs: 2, kind: "income", amount: 100 },
      { dateKey: "2026-01-10", timeMs: 1, kind: "expense", amount: 100 },
    ],
    ageCutoffKey("2026-01-31"),
  );
  assert.equal(result.matchedTotal, 100);
  assert.equal(result.avgAgeDays, 0);
  assert.equal(result.status, "ok");
});

test("age of money: null statuses separate no spend from no income match", () => {
  const cutoff = ageCutoffKey("2026-01-31");
  assert.deepEqual(
    computeAgeOfMoney(
      [{ dateKey: "2026-01-05", timeMs: 1, kind: "income", amount: 100 }],
      cutoff,
    ),
    {
      avgAgeDays: null,
      matchedTotal: 0,
      coveragePct: null,
      status: "no_recent_spend",
    },
  );
  assert.deepEqual(
    computeAgeOfMoney(
      [{ dateKey: "2026-01-10", timeMs: 1, kind: "expense", amount: 50 }],
      cutoff,
    ),
    {
      avgAgeDays: null,
      matchedTotal: 0,
      coveragePct: 0, // recent spend exists, just nothing to match it
      status: "no_income_match",
    },
  );
});

// ---------------------------------------------------------------------------
// micro-spending.ts
// view: src/components/utilities/tools/micro-spending-view.tsx
// tool: src/lib/pocky/ai/tools.server.ts -> runMicroSpending (getMicroSpending)
// The view passes its 0.5x-4x multiplier; the tool always uses 1x.
// ---------------------------------------------------------------------------

test("micro spending: threshold boundary is inclusive and minor-unit aware", () => {
  assert.equal(microThresholdForMinorUnit(0), 25_000); // IDR
  assert.equal(microThresholdForMinorUnit(2), 5); // USD/SGD
  assert.equal(microThresholdForMinorUnit(3), 5); // any fractional currency
  const result = computeMicroSpending(
    [
      { dateKey: "2026-01-01", amount: 25_000, currency: "IDR" },
      { dateKey: "2026-01-02", amount: 25_001, currency: "IDR" }, // just over
    ],
    { minorUnitOf: () => 0 },
  );
  assert.equal(result.summaries[0].count, 1); // <= is micro
  assert.equal(result.summaries[0].total, 25_000);
  assert.equal(result.summaries[0].totalSpend, 50_001);
  // Doubling the multiplier moves the boundary (view-only parameter).
  assert.equal(
    computeMicroSpending(
      [
        { dateKey: "2026-01-01", amount: 25_000, currency: "IDR" },
        { dateKey: "2026-01-02", amount: 25_001, currency: "IDR" },
      ],
      { minorUnitOf: () => 0, multiplier: 2 },
    ).summaries[0].count,
    2,
  );
});

test("micro spending: per-currency totals, rounded share, top merchants", () => {
  const rows = [
    { dateKey: "2026-01-01", amount: 25_000, currency: "IDR", categoryName: "Kopi", merchantText: "Kopi Kenangan" },
    { dateKey: "2026-01-02", amount: 25_001, currency: "IDR", categoryName: "Kopi", merchantText: "Kopi Kenangan" },
    { dateKey: "2026-01-03", amount: 20_000, currency: "IDR", categoryName: "Kopi", merchantText: "Kopi Kenangan" },
    { dateKey: "2026-01-04", amount: 10_000, currency: "IDR", categoryName: "Kopi", merchantText: "kopi kenangan!!" },
    { dateKey: "2026-01-05", amount: 5_000, currency: "IDR", categoryName: "Transport", merchantText: "Gojek" },
    { dateKey: "2026-01-06", amount: 3_000, currency: "IDR", categoryName: null, merchantText: "" },
    { dateKey: "2026-01-07", amount: 5, currency: "USD", categoryName: "Food", merchantText: "Starbucks" },
    { dateKey: "2026-01-08", amount: 5.01, currency: "USD", categoryName: "Food", merchantText: "Starbucks" },
    // Invalid instant and zero amount are dropped entirely.
    { dateKey: null, amount: 9_999, currency: "SGD", categoryName: "X", merchantText: "X" },
    { dateKey: "2026-01-09", amount: 0, currency: "IDR", categoryName: "Zero", merchantText: "Zero" },
  ];
  const result = computeMicroSpending(rows, {
    minorUnitOf: (currency) => (currency === "IDR" ? 0 : 2),
    perCurrencyLimit: 3,
  });

  // One summary per currency with at least one micro row, never summed.
  assert.deepEqual(
    result.summaries.map((summary) => [
      summary.currency,
      summary.threshold,
      summary.total,
      summary.count,
      summary.totalSpend,
      summary.totalCount,
      summary.shareOfSpendPct,
    ]),
    [
      ["IDR", 25_000, 63_000, 5, 88_001, 6, 71.6], // 63000/88001 = 71.59… → 71.6
      ["USD", 5, 5, 1, 10.01, 2, 50], // 5/10.01 = 49.95… → 50
    ],
  );

  // Groups rank within a currency: IDR totals never compete with USD.
  assert.deepEqual(
    result.categories.map((group) => [group.currency, group.name, group.total, group.count]),
    [
      ["IDR", "Kopi", 55_000, 3],
      ["IDR", "Transport", 5_000, 1],
      ["IDR", "-", 3_000, 1],
      ["USD", "Food", 5, 1],
    ],
  );

  // Merchants show the most frequent cleaned name ("Kopi Kenangan" 2x beats
  // "kopi kenangan!!" 1x) and fall back to "-" for an empty merchant.
  assert.equal(normalizeMerchantName("Kopi Kenangan!!  "), "kopi kenangan");
  assert.deepEqual(
    result.merchants.map((group) => [group.currency, group.name, group.total, group.count]),
    [
      ["IDR", "Kopi Kenangan", 55_000, 3],
      ["IDR", "Gojek", 5_000, 1],
      ["IDR", "-", 3_000, 1],
      ["USD", "Starbucks", 5, 1],
    ],
  );
});

// ---------------------------------------------------------------------------
// spending-patterns.ts
// view: src/components/utilities/tools/spending-patterns-view.tsx
// tool: src/lib/pocky/ai/tools.server.ts -> runSpendingPatterns (getSpendingPatterns)
// The view analyzes one currency; the tool aggregates per currency. Both call
// the same per-currency helper, so currencies are never mixed.
// ---------------------------------------------------------------------------

test("spending patterns: 181-day window counts weekdays and weekends", () => {
  // 2026-01-01 is a Thursday: 181 days = 25 weeks + 6 days.
  assert.deepEqual(countWeekdayWeekendDays("2026-01-01", 180), {
    weekdayDayCount: 129,
    weekendDayCount: 52,
  });
  // A fixed today (2026-01-31) starts at 2025-08-04:
  assert.deepEqual(countWeekdayWeekendDays("2025-08-04", 180), {
    weekdayDayCount: 130,
    weekendDayCount: 51,
  });
  // One full Mon..Sun week.
  assert.deepEqual(countWeekdayWeekendDays("2026-01-05", 6), {
    weekdayDayCount: 5,
    weekendDayCount: 2,
  });
});

test("spending patterns: per-currency totals, busiest day, invalid rows ignored", () => {
  const idr = aggregateSpendingPatterns([
    { dateKey: "2026-01-03", amount: 100 }, // Saturday
    { dateKey: "2026-01-04", amount: 200 }, // Sunday
    { dateKey: "2026-01-05", amount: 50 }, // Monday
    { dateKey: "2026-01-05", amount: 25 }, // Monday, second row
    { dateKey: null, amount: 999 }, // invalid instant
    { dateKey: "2026-01-06", amount: 0 }, // zero
    { dateKey: "2026-01-07", amount: Number.NaN }, // non-numeric
  ]);
  assert.deepEqual(idr, {
    dayTotals: [200, 75, 0, 0, 0, 0, 100], // indexed by getUTCDay()
    dayCounts: [1, 2, 0, 0, 0, 0, 1],
    weekdayTotal: 75,
    weekendTotal: 300,
    weekdayCount: 2,
    weekendCount: 2,
    txCount: 4,
  });
  assert.deepEqual(busiestDisplayDay(idr.dayTotals), { displayIndex: 6, amount: 200 });

  // Same helper, other currency: a completely separate aggregate.
  const usd = aggregateSpendingPatterns([{ dateKey: "2026-01-03", amount: 7 }]);
  assert.deepEqual(usd, {
    dayTotals: [0, 0, 0, 0, 0, 0, 7],
    dayCounts: [0, 0, 0, 0, 0, 0, 1],
    weekdayTotal: 0,
    weekendTotal: 7,
    weekdayCount: 0,
    weekendCount: 1,
    txCount: 1,
  });
  assert.deepEqual(busiestDisplayDay(usd.dayTotals), { displayIndex: 5, amount: 7 });
});

// ---------------------------------------------------------------------------
// purchase-interval.ts
// view: src/components/utilities/purchase-interval-view.tsx
// tool: src/lib/pocky/ai/tools.server.ts -> runPurchaseInterval
//       (getPurchaseInterval)
// The view pools all currencies into one timeline; the tool calls the helper
// per currency. Next expected always uses the ROUNDED median (12.5 -> 13).
// ---------------------------------------------------------------------------

test("purchase interval: same-day duplicates count once", () => {
  const stats = computePurchaseCycle([
    "2026-01-01",
    "2026-01-01", // second purchase on the same day
    "2026-01-11",
    "2026-01-21",
  ]);
  assert.deepEqual(stats.days, ["2026-01-01", "2026-01-11", "2026-01-21"]);
  assert.deepEqual(stats.gaps, [10, 10]);
  assert.equal(stats.medianGap, 10);
  assert.equal(stats.avgGap, 10);
  assert.equal(stats.lastDay, "2026-01-21");
  assert.equal(stats.nextExpected, "2026-01-31");
});

test("purchase interval: a 12.5-day median rounds next expected to 13", () => {
  const stats = computePurchaseCycle(["2026-01-01", "2026-01-11", "2026-01-26"]);
  assert.deepEqual(stats.gaps, [10, 15]);
  assert.equal(stats.medianGap, 12.5);
  assert.equal(stats.avgGap, 12.5);
  assert.equal(stats.nextExpected, "2026-02-08"); // Jan 26 + round(12.5) = +13
});

test("purchase interval: no purchases means no cycle", () => {
  assert.deepEqual(computePurchaseCycle([]), {
    days: [],
    gaps: [],
    medianGap: null,
    avgGap: null,
    lastDay: null,
    nextExpected: null,
  });
});

// ---------------------------------------------------------------------------
// budget-ratio.ts
// view: src/components/utilities/tools/budget-ratio-view.tsx (canonical
//       bucket constants now live in the module)
// tool: src/lib/pocky/ai/tools.server.ts -> runBudgetRatio (getBudgetRatio)
// ---------------------------------------------------------------------------

test("budget ratio: income exclusion by category name", () => {
  assert.equal(isExcludedIncomeName("Loan & Debt"), true);
  assert.equal(isExcludedIncomeName("  LOAN & DEBT "), true); // normalized
  assert.equal(isExcludedIncomeName("Tabungan"), true);
  assert.equal(isExcludedIncomeName("Pinjaman"), true);
  assert.equal(isExcludedIncomeName("Discrepancy"), true);
  assert.equal(isExcludedIncomeName("Selisih"), true);
  assert.equal(isExcludedIncomeName("Salary"), false);
  assert.equal(isExcludedIncomeName(null), false);
});

test("budget ratio: stored bucket override wins over the name default", () => {
  // Default: Food & Drinks is a "want".
  assert.deepEqual(
    resolveBudgetBucket({
      normalizedName: "food & drinks",
      categoryId: "cat-1",
      storedBuckets: {},
      nameToId: {},
    }),
    { bucket: "wants", isDefault: true, categoryId: "cat-1", key: "cat-1" },
  );
  // Stored categories.bucket assignment wins.
  assert.deepEqual(
    resolveBudgetBucket({
      normalizedName: "food & drinks",
      categoryId: "cat-1",
      storedBuckets: { "cat-1": "needs" },
      nameToId: {},
    }),
    { bucket: "needs", isDefault: false, categoryId: "cat-1", key: "cat-1" },
  );
  // No row id: the name resolves to the category, then the stored bucket.
  assert.deepEqual(
    resolveBudgetBucket({
      normalizedName: "groceries",
      categoryId: null,
      storedBuckets: { "cat-2": "wants" },
      nameToId: { groceries: "cat-2" },
    }),
    { bucket: "wants", isDefault: false, categoryId: "cat-2", key: "cat-2" },
  );
  // Session override (view only) beats everything.
  assert.deepEqual(
    resolveBudgetBucket({
      normalizedName: "food & drinks",
      categoryId: "cat-1",
      storedBuckets: { "cat-1": "needs" },
      nameToId: {},
      sessionOverrides: { "cat-1": "excluded" },
    }),
    { bucket: "excluded", isDefault: false, categoryId: "cat-1", key: "cat-1" },
  );
  // Unknown category stays unclassified under its name key.
  assert.deepEqual(
    resolveBudgetBucket({
      normalizedName: "misc",
      categoryId: null,
      storedBuckets: {},
      nameToId: {},
    }),
    { bucket: null, isDefault: false, categoryId: null, key: "name:misc" },
  );
  // DB "savings" maps to the analysis bucket "savingsDebt".
  assert.equal(fromStoredBudgetBucket("savings"), "savingsDebt");
  assert.equal(fromStoredBudgetBucket("excluded"), "excluded");
  assert.equal(fromStoredBudgetBucket(null), null);
});

test("budget ratio: the 30.4375/90 month and rounded percentages", () => {
  assert.deepEqual(BUDGET_RATIO_TARGETS, { needs: 50, wants: 30, savingsDebt: 20 });
  close(BUDGET_MONTH_FACTOR, 30.4375 / 90, "month factor", 1e-12);
  close(monthlyFrom90DayWindow(300), 101.45833333333334, "needs monthly", 1e-9);
  close(monthlyFrom90DayWindow(900), 304.375, "income monthly", 1e-9);
  // 101.458… / 304.375 = 33.33…% -> one decimal.
  assert.equal(
    percentOfAverageIncome(
      monthlyFrom90DayWindow(300),
      monthlyFrom90DayWindow(900),
    ),
    33.3,
  );
  assert.equal(percentOfAverageIncome(5, 0), null);
});

// ---------------------------------------------------------------------------
// fixed-cost-ratio.ts
// view: src/components/utilities/tools/fixed-cost-ratio-view.tsx (computeStats)
// tool: src/lib/pocky/ai/tools.server.ts -> runFixedCostRatio (getFixedCostRatio)
// ---------------------------------------------------------------------------

test("fixed cost ratio: monthly/weekly/daily multipliers", () => {
  close(FIXED_COST_DAYS_PER_MONTH, 365 / 12, "days per month", 1e-12);
  close(FIXED_COST_WEEKS_PER_MONTH, 52 / 12, "weeks per month", 1e-12);
  assert.equal(recurringOccurrencesPerMonth("monthly", 1), 1);
  assert.equal(recurringOccurrencesPerMonth("monthly", 2), 0.5);
  close(recurringOccurrencesPerMonth("weekly", 1), 4.333333333333333, "weekly", 1e-12);
  close(recurringOccurrencesPerMonth("biweekly", 1), 2.1666666666666665, "biweekly", 1e-12);
  close(recurringOccurrencesPerMonth("daily", 1), 30.416666666666668, "daily", 1e-12);
  close(recurringOccurrencesPerMonth("yearly", 1), 0.08333333333333333, "yearly", 1e-12);
  assert.equal(recurringOccurrencesPerMonth("unknown", 1), 1);
});

test("fixed cost ratio: inactive/income recurring and one-off debts are ignored", () => {
  const aggregates = summarizeFixedCosts(
    [
      { id: "r1", label: "Rent", amount: 300, currency: "IDR", isActive: true, type: "expense", frequency: "monthly", intervalCount: 1 },
      { id: "r2", label: "Off", amount: 500, currency: "IDR", isActive: false, type: "expense", frequency: "monthly", intervalCount: 1 },
      { id: "r3", label: "Salary", amount: 500, currency: "IDR", isActive: true, type: "income", frequency: "monthly", intervalCount: 1 },
      { id: "r4", label: "Sub", amount: 10, currency: "USD", isActive: true, type: "expense", frequency: "weekly", intervalCount: 1 },
    ],
    [
      { id: "d1", label: "One", currency: "IDR", status: "active", type: "debt", installmentCount: 1, basePayment: 100, nextDueAmount: 100, interval: { count: 1, unit: "month" } },
      { id: "d2", label: "Three", currency: "IDR", status: "active", type: "debt", installmentCount: 3, basePayment: 120, nextDueAmount: 90, interval: { count: 1, unit: "month" } },
      { id: "d3", label: "Recv", currency: "IDR", status: "active", type: "receivable", installmentCount: 3, basePayment: 999, nextDueAmount: 999, interval: { count: 1, unit: "month" } },
    ],
  );
  assert.deepEqual(aggregates.get("IDR"), {
    recurringPerMonth: 300,
    debtPerMonth: 120,
    recurringCount: 1,
    debtCount: 1,
    items: [
      { id: "r1", label: "Rent", kind: "recurring", monthlyAmount: 300 },
      { id: "d2", label: "Three", kind: "debt", monthlyAmount: 120 },
    ],
  });
  close(
    aggregates.get("USD").recurringPerMonth,
    43.33333333333333,
    "USD weekly",
    1e-9,
  ); // 10 × 52/12
  assert.equal(aggregates.get("USD").debtPerMonth, 0);

  // The 90-day income basis is divided by 3, then the ratio is one decimal.
  assert.equal(averageMonthlyIncomeFrom90Days(900), 300);
  assert.equal(fixedCostRatioPct(420, 1_200), 35);
  assert.equal(fixedCostRatioPct(100, 300), 33.3);
  assert.equal(fixedCostRatioPct(100, 0), null);
});

// ---------------------------------------------------------------------------
// income-classification.ts
// users: budget-ratio.ts (runBudgetRatio) and fixed-cost-ratio.ts
//        (runFixedCostRatio)
// One comparator and one exclusion predicate for every income denominator.
// ---------------------------------------------------------------------------

test("income classification: one comparator unifies loan/debt spellings", () => {
  for (const name of [
    "Loan & Debt",
    "Loan and Debt",
    "loan-debt",
    "loan_debt",
    "  LOAN & DEBT  ",
  ]) {
    assert.equal(normalizeIncomeCategoryName(name), "loandebt");
    assert.equal(isExcludedIncomeCategoryName(name), true);
  }
  // The connector is dropped wherever it is a whole word.
  assert.equal(normalizeIncomeCategoryName("Pinjaman and Utang"), "pinjamanutang");

  for (const name of ["Tabungan", "TABUNGAN", "  tabungan "]) {
    assert.equal(isExcludedIncomeCategoryName(name), true);
  }
  for (const name of ["Savings", "savings", " SAVINGS "]) {
    assert.equal(isExcludedIncomeCategoryName(name), true);
  }

  assert.equal(isExcludedIncomeCategoryName("Pinjaman & Utang"), true);
  assert.equal(isExcludedIncomeCategoryName("Pinjaman & Hutang"), true);
  assert.equal(isExcludedIncomeCategoryName("Pinjaman"), true);
  assert.equal(isExcludedIncomeCategoryName("Utang"), true);
  assert.equal(isExcludedIncomeCategoryName("Hutang"), true);
  assert.equal(isExcludedIncomeCategoryName("Discrepancy"), true);
  assert.equal(isExcludedIncomeCategoryName("Discrepancy Adjustment"), true);
  assert.equal(isExcludedIncomeCategoryName("Selisih"), true);

  // Real earnings must never be excluded.
  assert.equal(isExcludedIncomeCategoryName("Salary"), false);
  assert.equal(isExcludedIncomeCategoryName("Gaji"), false);
  assert.equal(isExcludedIncomeCategoryName("Bunga Bank"), false);
  assert.equal(isExcludedIncomeCategoryName("Investments & Dividends"), false);
  assert.equal(isExcludedIncomeCategoryName("Freelance & Side Gig"), false);
  // Savings interest is earnings, not a transfer.
  assert.equal(isExcludedIncomeCategoryName("Savings Interest"), false);
  assert.equal(isExcludedIncomeCategoryName(null), false);
  assert.equal(isExcludedIncomeCategoryName(undefined), false);
  assert.equal(isExcludedIncomeCategoryName("   "), false);
});

test("income classification: both ratio modules expose the same predicate", () => {
  // The aliases in each module are the shared function, not copies.
  assert.equal(isExcludedIncomeName, isExcludedIncomeCategoryName);
  assert.equal(isExcludedIncomeCategory, isExcludedIncomeCategoryName);
});

test("income classification: both ratio tools use the same income base", () => {
  // 90-day income rows: salary is earnings, loan proceeds and savings
  // withdrawals are not.
  const incomeRows = [
    { categoryName: "Salary", amount: 3_000_000 },
    { categoryName: "Loan & Debt", amount: 1_000_000 },
    { categoryName: "Tabungan", amount: 500_000 },
  ];
  const income90d = incomeRows
    .filter((row) => !isExcludedIncomeCategoryName(row.categoryName))
    .reduce((total, row) => total + row.amount, 0);
  assert.equal(income90d, 3_000_000);

  // budget ratio: percentOfAverageIncome(monthly needs, monthly income).
  assert.equal(
    percentOfAverageIncome(
      monthlyFrom90DayWindow(1_500_000),
      monthlyFrom90DayWindow(income90d),
    ),
    50,
  );
  // fixed cost ratio: fixed monthly total vs 90-day income / 3.
  assert.equal(averageMonthlyIncomeFrom90Days(income90d), 1_000_000);
  assert.equal(
    fixedCostRatioPct(500_000, averageMonthlyIncomeFrom90Days(income90d)),
    50,
  );

  // Before the unification the fixed-cost tool kept "Loan & Debt" and
  // "Tabungan" (4.5M base -> 33.3%) while the budget tool already dropped
  // them (3M base -> 50%); both read 3M now.
  assert.equal(
    fixedCostRatioPct(500_000, averageMonthlyIncomeFrom90Days(4_500_000)),
    33.3,
  );
});

// ---------------------------------------------------------------------------
// safe-to-spend.ts
// view: src/components/utilities/tools/safe-to-spend-view.tsx
// tool: src/lib/pocky/ai/tools.server.ts -> runSafeToSpend (getSafeToSpend)
// ---------------------------------------------------------------------------

test("safe to spend: month end and days left", () => {
  assert.equal(monthEndOf("2026-02-10"), "2026-02-28");
  assert.equal(monthEndOf("2024-02-10"), "2024-02-29"); // leap year
  assert.equal(daysLeftInMonth("2026-01-31"), 1);
  assert.equal(daysLeftInMonth("2026-01-30"), 2);
});

test("safe to spend: month-end anchors survive shorter months", () => {
  assert.equal(stepRecurringDateKey("2026-01-31", "monthly", 1, 31), "2026-02-28");
  assert.equal(stepRecurringDateKey("2026-02-28", "monthly", 1, 31), "2026-03-31");
  assert.equal(stepRecurringDateKey("2026-03-31", "monthly", 1, 31), "2026-04-30");
  // Leap February only when the anchor day exists in that year.
  assert.equal(stepRecurringDateKey("2024-02-29", "yearly", 1, 29), "2025-02-28");
  assert.equal(stepRecurringDateKey("2027-02-28", "yearly", 1, 29), "2028-02-29");
  assert.equal(stepRecurringDateKey("2026-01-31", "weekly", 1), "2026-02-07");
  assert.equal(stepRecurringDateKey("2026-01-31", "daily", 2), "2026-02-02");
  assert.equal(stepRecurringDateKey("2026-01-31", "biweekly", 1), "2026-02-14");
});

test("safe to spend: recurring walker includes overdue, honors end_date", () => {
  const detail = recurringObligationsUntil(
    [
      // Overdue monthly rent: Dec 31 and Jan 31 both count.
      { type: "expense", isActive: true, currency: "IDR", amount: 900, nextDueDate: "2025-12-31", endDate: null, frequency: "monthly", intervalCount: 1, anchorDay: 31, startDate: null, label: "Rent" },
      // Weekly: Jan 20 and Jan 27 fit, Feb 3 does not.
      { type: "expense", isActive: true, currency: "IDR", amount: 100, nextDueDate: "2026-01-20", endDate: null, frequency: "weekly", intervalCount: 1, anchorDay: null, startDate: null, label: "Gym" },
      // end_date cuts the Jan 27 occurrence.
      { type: "expense", isActive: true, currency: "IDR", amount: 50, nextDueDate: "2026-01-20", endDate: "2026-01-24", frequency: "weekly", intervalCount: 1, anchorDay: null, startDate: null, label: "Cut" },
      // Ignored: inactive, income, other currency, zero amount.
      { type: "expense", isActive: false, currency: "IDR", amount: 999, nextDueDate: "2026-01-01", endDate: null, frequency: "monthly", intervalCount: 1, anchorDay: null, startDate: null },
      { type: "income", isActive: true, currency: "IDR", amount: 999, nextDueDate: "2026-01-01", endDate: null, frequency: "monthly", intervalCount: 1, anchorDay: null, startDate: null },
      { type: "expense", isActive: true, currency: "USD", amount: 999, nextDueDate: "2026-01-01", endDate: null, frequency: "monthly", intervalCount: 1, anchorDay: null, startDate: null },
      { type: "expense", isActive: true, currency: "IDR", amount: 0, nextDueDate: "2026-01-01", endDate: null, frequency: "monthly", intervalCount: 1, anchorDay: null, startDate: null },
    ],
    "IDR",
    "2026-01-31",
  );
  assert.equal(detail.total, 2_050); // 1800 + 200 + 50
  assert.equal(detail.count, 5);
  assert.deepEqual(
    detail.items.map((item) => [item.dateKey, item.amount, item.label]),
    [
      ["2025-12-31", 900, "Rent"],
      ["2026-01-20", 100, "Gym"],
      ["2026-01-20", 50, "Cut"],
      ["2026-01-27", 100, "Gym"],
      ["2026-01-31", 900, "Rent"],
    ],
  );
});

test("safe to spend: installments due by month end and receivables ignored", () => {
  const detail = sumInstallmentObligations(
    [
      { dueDate: "2026-01-10", remaining: 500, label: "A" },
      { dueDate: "2026-02-10", remaining: 700, label: "A" }, // after month end
      { dueDate: "2026-01-20", remaining: 0, label: "B" }, // settled
      { dueDate: null, remaining: 100, label: "B" }, // no date
    ],
    "2026-01-31",
  );
  assert.equal(detail.total, 500);
  assert.equal(detail.count, 1);
  assert.deepEqual(detail.items, [{ dateKey: "2026-01-10", amount: 500, label: "A" }]);

  // Only payables are obligations; a receivable is money coming in.
  assert.equal(isPayableDebt({ status: "active", type: "debt" }), true);
  assert.equal(isPayableDebt({ status: "active", type: "receivable" }), false);
  assert.equal(isPayableDebt({ status: "paid", type: "debt" }), false);
});

// ---------------------------------------------------------------------------
// tool-math.ts
// views: the calculator tool views (e.g. percentage-calculator-view.tsx,
//        rent-vs-buy-view.tsx) and payday-pattern-view.tsx for medianOf.
// tool: none imports tool-math; the Pocky insight tools keep private copies
//       (percentOf in tools.server.ts, medianOf in runPurchaseInterval), so
//       these fixtures pin the canonical behavior those copies mirror.
// ---------------------------------------------------------------------------

test("tool math: id-ID and grouped number input parsing", () => {
  assert.equal(parseNumberInputOrNull("1.234.567,89"), 1234567.89);
  assert.equal(parseNumberInputOrNull("1,234,567"), 1234567);
  assert.equal(parseNumberInputOrNull("12.345.678"), 12345678);
  assert.equal(parseNumberInputOrNull("1,5"), 1.5);
  // A single dot stays a decimal point (documented ambiguity).
  assert.equal(parseNumberInputOrNull("1.234"), 1.234);
  assert.equal(parseNumberInputOrNull("1 234,56"), 1234.56);
  assert.equal(parseNumberInputOrNull("1e6"), 1000000);
  assert.equal(parseNumberInputOrNull("Rp 1.500.000"), 1500000);
  assert.equal(parseNumberInputOrNull(""), null);
  assert.equal(parseNumberInputOrNull("-"), null);
  assert.equal(parseNumberInputOrNull("abc"), null);
  assert.equal(parseNumberInput("abc"), 0);
  assert.equal(parseNumberInput("2,5"), 2.5);

  assert.equal(toFiniteNumber("12.5"), 12.5);
  assert.equal(toFiniteNumber(null), 0);
  assert.equal(toFiniteNumber(Number.NaN), 0);
});

test("tool math: clamps stay inside the calculator bounds", () => {
  assert.equal(clamp(150, 0, 100), 100);
  assert.equal(clamp(-5, 0, 100), 0);
  assert.equal(clamp(42, 0, 100), 42);
  // Non-finite values fall back to the minimum.
  assert.equal(clamp(Number.NaN, 3, 7), 3);
  assert.equal(clamp(Number.POSITIVE_INFINITY, 3, 7), 3);
  assert.equal(clampPercent(120), 100);
  assert.equal(clampPercent(-1), 0);
  assert.equal(clampPercent(33.3), 33.3);
});

test("tool math: median/mean/sum ignore non-finite values", () => {
  assert.equal(medianOf([3, 1, 2]), 2);
  assert.equal(medianOf([4, 1, 3, 2]), 2.5);
  assert.equal(medianOf([]), 0);
  assert.equal(medianOf([Number.NaN, 5]), 5);
  assert.equal(meanOf([1, 2, Number.NaN, 3]), 2);
  assert.equal(meanOf([]), 0);
  assert.equal(sumOf([1, 2, Number.NaN, 3]), 6);
  assert.equal(sumOf([]), 0);
});

test("tool math: percent change and percent formatting", () => {
  assert.equal(percentChange(200, 250), 25);
  assert.equal(percentChange(100, 50), -50);
  assert.equal(percentChange(0, 5), null); // no base
  assert.equal(percentChange(-10, 5), null); // no negative base
  assert.equal(formatPercent(12.345), "12.3%");
  assert.equal(formatPercent(50, 0), "50%");
  assert.equal(formatPercent(null), "-");
  assert.equal(formatPercent(Number.POSITIVE_INFINITY), "-");
});

// ---------------------------------------------------------------------------
// age-of-money.ts
// view: src/components/utilities/tools/age-of-money-view.tsx
// tool: src/lib/pocky/ai/tools.server.ts -> runAgeOfMoney (getAgeOfMoney)
// The tool keeps one-decimal rounding at its call site; the module owns FIFO.
// ---------------------------------------------------------------------------

test("age of money: FIFO lots across income, old spend and the 30-day window", () => {
  const events = [
    { dateKey: "2026-01-01", timeMs: 1, kind: "income", amount: 1000 },
    // Older than the cutoff: consumes a lot but is not part of the average.
    { dateKey: "2026-01-15", timeMs: 2, kind: "expense", amount: 300 },
    { dateKey: "2026-02-05", timeMs: 3, kind: "expense", amount: 400 },
    { dateKey: "2026-02-10", timeMs: 4, kind: "income", amount: 500 },
    { dateKey: "2026-02-12", timeMs: 5, kind: "expense", amount: 800 },
  ];
  const cutoff = ageCutoffKey("2026-03-01"); // today − 29 days
  assert.equal(cutoff, "2026-01-31");
  assert.equal(AGE_RECENT_WINDOW_DAYS, 30);
  const result = computeAgeOfMoney(events, cutoff);
  // 400×35d (Jan 1 lot) + 300×42d (rest of it) + 500×2d (Feb 10 lot).
  assert.equal(result.avgAgeDays, 23);
  assert.equal(result.matchedTotal, 1200);
  assert.equal(result.coveragePct, 100);
  assert.equal(result.status, "ok");
});

test("age of money: same-day income sorts before expense, partial lots cap matched", () => {
  // The expense carries the earlier instant; rank still puts income first.
  const sameDay = computeAgeOfMoney(
    [
      { dateKey: "2026-02-01", timeMs: 10, kind: "expense", amount: 100 },
      { dateKey: "2026-02-01", timeMs: 20, kind: "income", amount: 100 },
    ],
    "2026-02-01",
  );
  assert.equal(sameDay.avgAgeDays, 0);
  assert.equal(sameDay.matchedTotal, 100);
  assert.equal(sameDay.coveragePct, 100);

  const partial = computeAgeOfMoney(
    [
      { dateKey: "2026-01-01", timeMs: 1, kind: "income", amount: 100 },
      { dateKey: "2026-01-11", timeMs: 2, kind: "expense", amount: 150 },
    ],
    "2026-01-01",
  );
  assert.equal(partial.matchedTotal, 100);
  close(partial.coveragePct, 100 / 150 * 100, "partial coverage", 1e-9);
});

test("age of money: status distinguishes no spend from no income match", () => {
  const noSpend = computeAgeOfMoney(
    [{ dateKey: "2025-12-01", timeMs: 1, kind: "income", amount: 100 }],
    "2026-02-01",
  );
  assert.deepEqual(noSpend, {
    avgAgeDays: null,
    matchedTotal: 0,
    coveragePct: null,
    status: "no_recent_spend",
  });

  const noIncome = computeAgeOfMoney(
    [{ dateKey: "2026-02-02", timeMs: 1, kind: "expense", amount: 100 }],
    "2026-02-01",
  );
  assert.equal(noIncome.status, "no_income_match");
  assert.equal(noIncome.avgAgeDays, null);
  assert.equal(noIncome.coveragePct, 0);
});

// ---------------------------------------------------------------------------
// budget-ratio.ts
// view: src/components/utilities/tools/budget-ratio-view.tsx
// tool: src/lib/pocky/ai/tools.server.ts -> runBudgetRatio (getBudgetRatio)
// ---------------------------------------------------------------------------

test("budget ratio: bucket precedence is override -> stored -> name default", () => {
  const base = { storedBuckets: {}, nameToId: {} };
  assert.deepEqual(
    resolveBudgetBucket({
      ...base,
      normalizedName: "food & drinks",
      categoryId: null,
    }),
    {
      bucket: "wants",
      isDefault: true,
      categoryId: null,
      key: "name:food & drinks",
    },
  );
  assert.deepEqual(
    resolveBudgetBucket({
      normalizedName: "food & drinks",
      categoryId: "cat-1",
      storedBuckets: { "cat-1": "needs" },
      nameToId: {},
    }),
    { bucket: "needs", isDefault: false, categoryId: "cat-1", key: "cat-1" },
  );
  assert.deepEqual(
    resolveBudgetBucket({
      normalizedName: "food & drinks",
      categoryId: "cat-1",
      storedBuckets: { "cat-1": "needs" },
      nameToId: {},
      sessionOverrides: { "cat-1": "savingsDebt" },
    }),
    {
      bucket: "savingsDebt",
      isDefault: false,
      categoryId: "cat-1",
      key: "cat-1",
    },
  );
  // The row has no category id: the categories table resolves it by name.
  assert.deepEqual(
    resolveBudgetBucket({
      normalizedName: "kopi",
      categoryId: null,
      storedBuckets: { "cat-2": "wants" },
      nameToId: { kopi: "cat-2" },
    }),
    { bucket: "wants", isDefault: false, categoryId: "cat-2", key: "cat-2" },
  );
  assert.deepEqual(
    resolveBudgetBucket({
      ...base,
      normalizedName: "mystery",
      categoryId: null,
    }),
    { bucket: null, isDefault: false, categoryId: null, key: "name:mystery" },
  );
});

test("budget ratio: 90-day window scaling and income percentages", () => {
  close(
    monthlyFrom90DayWindow(300),
    300 * (30.4375 / 90),
    "monthly from 90d",
    1e-9,
  );
  assert.equal(percentOfAverageIncome(50, 200), 25);
  assert.equal(percentOfAverageIncome(1, 3), 33.3);
  assert.equal(percentOfAverageIncome(1, 0), null);
  assert.deepEqual({ ...BUDGET_RATIO_TARGETS }, {
    needs: 50,
    wants: 30,
    savingsDebt: 20,
  });
});

test("budget ratio: stored bucket names and excluded income aliases", () => {
  assert.equal(fromStoredBudgetBucket("savings"), "savingsDebt");
  assert.equal(fromStoredBudgetBucket("needs"), "needs");
  assert.equal(fromStoredBudgetBucket("bogus"), null);
  assert.equal(toStoredBudgetBucket("savingsDebt"), "savings");
  assert.equal(toStoredBudgetBucket("wants"), "wants");
  assert.equal(toStoredBudgetBucket(null), null);

  assert.equal(isBudgetBucket("needs"), true);
  assert.equal(isBudgetBucket("savings"), false); // stored name, not a bucket
  assert.equal(isBudgetBucket(undefined), false);

  assert.equal(isExcludedIncomeName("Loan & Debt"), true);
  assert.equal(isExcludedIncomeName("Tabungan"), true);
  assert.equal(isExcludedIncomeName("Salary"), false);
  assert.equal(isExcludedIncomeName(null), false);
});

// ---------------------------------------------------------------------------
// fixed-cost-ratio.ts
// view: src/components/utilities/tools/fixed-cost-ratio-view.tsx
// tool: src/lib/pocky/ai/tools.server.ts -> runFixedCostRatio (getFixedCostRatio)
// ---------------------------------------------------------------------------

test("fixed cost ratio: frequency multipliers use 365/12 days and 52/12 weeks", () => {
  assert.equal(recurringOccurrencesPerMonth("monthly", 1), 1);
  close(recurringOccurrencesPerMonth("monthly", 3), 1 / 3, "monthly / 3", 1e-12);
  close(recurringOccurrencesPerMonth("weekly", 1), 52 / 12, "weekly", 1e-12);
  close(recurringOccurrencesPerMonth("biweekly", 1), 52 / 24, "biweekly", 1e-12);
  close(recurringOccurrencesPerMonth("yearly", 1), 1 / 12, "yearly", 1e-12);
  close(recurringOccurrencesPerMonth("daily", 1), 365 / 12, "daily", 1e-12);
  close(recurringOccurrencesPerMonth("other", 2), 0.5, "unknown fallback", 1e-12);

  assert.equal(debtPaymentsPerMonth({ count: 1, unit: "month" }), 1);
  close(debtPaymentsPerMonth({ count: 1, unit: "week" }), 52 / 12, "debt week", 1e-12);
  close(debtPaymentsPerMonth({ count: 2, unit: "day" }), 365 / 24, "debt day", 1e-12);

  assert.equal(safeIntervalCount(null), 1);
  assert.equal(safeIntervalCount("3"), 3);
  assert.equal(safeIntervalCount(2.9), 2);
  assert.equal(safeIntervalCount(0), 1);
});

test("fixed cost ratio: per-currency aggregation skips inactive, one-off and receivables", () => {
  const aggregates = summarizeFixedCosts(
    [
      { id: "r1", label: "Rent", amount: 300, currency: "IDR", isActive: true, type: "expense", frequency: "monthly", intervalCount: 1 },
      { id: "r2", label: "Gym", amount: 120, currency: "IDR", isActive: true, type: "expense", frequency: "yearly", intervalCount: 1 },
      { id: "r3", label: "Off", amount: 999, currency: "IDR", isActive: false, type: "expense", frequency: "monthly", intervalCount: 1 },
      { id: "r4", label: "Salary", amount: 999, currency: "IDR", isActive: true, type: "income", frequency: "monthly", intervalCount: 1 },
      { id: "r5", label: "USD sub", amount: 12, currency: "USD", isActive: true, type: "expense", frequency: "monthly", intervalCount: 1 },
    ],
    [
      { id: "d1", label: "Card", currency: "IDR", status: "active", type: "debt", installmentCount: 6, basePayment: 600, nextDueAmount: 0, interval: { count: 1, unit: "month" } },
      { id: "d2", label: "One-off", currency: "IDR", status: "active", type: "debt", installmentCount: 1, basePayment: 500, nextDueAmount: 0, interval: { count: 1, unit: "month" } },
      { id: "d3", label: "Receivable", currency: "IDR", status: "active", type: "receivable", installmentCount: 6, basePayment: 100, nextDueAmount: 0, interval: { count: 1, unit: "month" } },
      { id: "d4", label: "Settled", currency: "IDR", status: "settled", type: "debt", installmentCount: 6, basePayment: 100, nextDueAmount: 0, interval: { count: 1, unit: "month" } },
      { id: "d5", label: "Zero", currency: "IDR", status: "active", type: "debt", installmentCount: 6, basePayment: 0, nextDueAmount: 0, interval: { count: 1, unit: "month" } },
      { id: "d6", label: "Fallback", currency: "USD", status: "active", type: "debt", installmentCount: 3, basePayment: 0, nextDueAmount: 50, interval: { count: 1, unit: "week" } },
    ],
  );

  const idr = aggregates.get("IDR");
  assert.equal(idr.recurringPerMonth, 310); // 300 + 120/12
  assert.equal(idr.debtPerMonth, 600);
  assert.equal(idr.recurringCount, 2);
  assert.equal(idr.debtCount, 1);
  assert.deepEqual(idr.items.map((item) => item.label), ["Card", "Rent", "Gym"]);

  const usd = aggregates.get("USD");
  assert.equal(usd.recurringPerMonth, 12);
  close(usd.debtPerMonth, 50 * (52 / 12), "USD debt from next due", 1e-12);
  assert.deepEqual(usd.items.map((item) => item.label), ["Fallback", "USD sub"]);
});

test("fixed cost ratio: ratio, income basis and empty aggregate", () => {
  assert.equal(averageMonthlyIncomeFrom90Days(900), 300);
  assert.equal(fixedCostRatioPct(310, 620), 50);
  assert.equal(fixedCostRatioPct(1, 3), 33.3);
  assert.equal(fixedCostRatioPct(1, 0), null);

  // Shared classifier (income-classification.ts): both ratio tools exclude
  // the same movement/correction categories.
  assert.equal(isExcludedIncomeCategory("Loan & Debt"), true);
  assert.equal(isExcludedIncomeCategory("Loan and Debt"), true);
  assert.equal(isExcludedIncomeCategory("Savings"), true);
  assert.equal(isExcludedIncomeCategory("Discrepancy Adjustment"), true);
  assert.equal(isExcludedIncomeCategory("Salary"), false);

  assert.deepEqual(emptyFixedCostAggregate(), {
    recurringPerMonth: 0,
    debtPerMonth: 0,
    recurringCount: 0,
    debtCount: 0,
    items: [],
  });
});

// ---------------------------------------------------------------------------
// micro-spending.ts
// view: src/components/utilities/tools/micro-spending-view.tsx
// tool: src/lib/pocky/ai/tools.server.ts -> runMicroSpending (getMicroSpending)
// ---------------------------------------------------------------------------

test("micro spending: inclusive threshold, denominator before filtering, per-currency", () => {
  const rows = [
    { dateKey: "2026-01-01", amount: 20000, currency: "IDR", categoryName: "Food", merchantText: "Kopi Kenangan" },
    { dateKey: "2026-01-02", amount: 25000, currency: "IDR", categoryName: "Food", merchantText: "Kopi Kenangan" }, // boundary
    { dateKey: "2026-01-03", amount: 30000, currency: "IDR", categoryName: "Transport", merchantText: "Gojek" },
    { dateKey: null, amount: 5000, currency: "IDR", categoryName: "Food", merchantText: "Ignored" },
    { dateKey: "2026-01-04", amount: 0, currency: "IDR", categoryName: "Food" },
    { dateKey: "2026-01-05", amount: 4, currency: "USD", categoryName: "Food", merchantText: "Starbucks" },
    { dateKey: "2026-01-06", amount: 6, currency: "USD", categoryName: "Food", merchantText: "Starbucks" },
  ];
  const result = computeMicroSpending(rows, {
    minorUnitOf: (currency) => (currency === "IDR" ? 0 : 2),
  });

  assert.deepEqual(result.currencies, ["IDR", "USD"]);
  assert.deepEqual(result.summaries, [
    { currency: "IDR", threshold: 25000, total: 45000, count: 2, totalSpend: 75000, totalCount: 3, shareOfSpendPct: 60 },
    { currency: "USD", threshold: 5, total: 4, count: 1, totalSpend: 10, totalCount: 2, shareOfSpendPct: 40 },
  ]);
  assert.deepEqual(result.categories, [
    { key: "IDR|food", name: "Food", currency: "IDR", total: 45000, count: 2 },
    { key: "USD|food", name: "Food", currency: "USD", total: 4, count: 1 },
  ]);
  assert.deepEqual(result.merchants, [
    { key: "IDR|kopi kenangan", name: "Kopi Kenangan", currency: "IDR", total: 45000, count: 2 },
    { key: "USD|starbucks", name: "Starbucks", currency: "USD", total: 4, count: 1 },
  ]);
});

test("micro spending: multiplier raises the threshold, helpers stay fixed", () => {
  const result = computeMicroSpending(
    [
      { dateKey: "2026-01-01", amount: 20000, currency: "IDR" },
      { dateKey: "2026-01-02", amount: 25000, currency: "IDR" },
      { dateKey: "2026-01-03", amount: 30000, currency: "IDR" },
    ],
    { multiplier: 2, minorUnitOf: () => 0 },
  );
  assert.equal(result.summaries[0].threshold, 50000);
  assert.equal(result.summaries[0].total, 75000);
  assert.equal(result.summaries[0].count, 3);
  assert.equal(result.summaries[0].shareOfSpendPct, 100);

  assert.equal(microThresholdForMinorUnit(0), 25000);
  assert.equal(microThresholdForMinorUnit(2), 5);
  assert.equal(normalizeMerchantName("Kopi  Kenangan!!"), "kopi kenangan");
  assert.equal(mostFrequentName(["A", "B", "A"]), "A");
  assert.equal(mostFrequentName(["A", "B"]), "A"); // first seen wins a tie
  assert.equal(mostFrequentName(["", " "]), "");
});

// ---------------------------------------------------------------------------
// purchase-interval.ts
// view: src/components/utilities/purchase-interval-view.tsx
// tool: src/lib/pocky/ai/tools.server.ts -> runPurchaseInterval (getPurchaseInterval)
// The view pools currencies into one timeline; the tool runs per currency.
// ---------------------------------------------------------------------------

test("purchase interval: one entry per purchase day, median drives the next date", () => {
  const regular = computePurchaseCycle([
    "2026-01-21",
    "2026-01-01",
    "2026-01-11",
  ]);
  assert.deepEqual(regular.days, ["2026-01-01", "2026-01-11", "2026-01-21"]);
  assert.deepEqual(regular.gaps, [10, 10]);
  assert.equal(regular.medianGap, 10);
  assert.equal(regular.avgGap, 10);
  assert.equal(regular.lastDay, "2026-01-21");
  assert.equal(regular.nextExpected, "2026-01-31");

  // Two buys on the same day are one purchase day, not a 0-day gap.
  const sameDay = computePurchaseCycle(["2026-01-01", "2026-01-01", "2026-01-11"]);
  assert.deepEqual(sameDay.days, ["2026-01-01", "2026-01-11"]);
  assert.deepEqual(sameDay.gaps, [10]);
});

test("purchase interval: even gap count rounds the median for the next date", () => {
  const cycle = computePurchaseCycle(["2026-01-01", "2026-01-11", "2026-01-16"]);
  assert.deepEqual(cycle.gaps, [10, 5]);
  assert.equal(cycle.medianGap, 7.5);
  assert.equal(cycle.avgGap, 7.5);
  // ROUNDED median: 16 + round(7.5) = 16 + 8.
  assert.equal(cycle.nextExpected, "2026-01-24");

  const monthBoundary = computePurchaseCycle(["2026-02-28", "2026-01-31"]);
  assert.deepEqual(monthBoundary.gaps, [28]);
  assert.equal(monthBoundary.nextExpected, "2026-03-28");
});

test("purchase interval: no purchases means no stats", () => {
  assert.deepEqual(computePurchaseCycle([]), {
    days: [],
    gaps: [],
    medianGap: null,
    avgGap: null,
    lastDay: null,
    nextExpected: null,
  });
});

// ---------------------------------------------------------------------------
// safe-to-spend.ts
// view: src/components/utilities/tools/safe-to-spend-view.tsx
// tool: src/lib/pocky/ai/tools.server.ts -> runSafeToSpend (getSafeToSpend)
// ---------------------------------------------------------------------------

test("safe to spend: month-end math clamps to the real month length", () => {
  assert.equal(monthEndOf("2026-02-10"), "2026-02-28");
  assert.equal(monthEndOf("2024-02-10"), "2024-02-29");
  assert.equal(monthEndOf("2026-12-05"), "2026-12-31");
  assert.equal(daysLeftInMonth("2026-02-10"), 19);
  assert.equal(daysLeftInMonth("2026-02-28"), 1);
  assert.equal(daysLeftInMonth("2026-01-01"), 31);
  assert.equal(dateOnlyKey("2026-01-01T23:59:59+07:00"), "2026-01-01");
  assert.equal(dateOnlyKey("not-a-date"), null);
  assert.equal(dateOnlyKey(null), null);
  assert.equal(isLiquidAccountType("bank"), true);
  assert.equal(isLiquidAccountType("ewallet"), true);
  assert.equal(isLiquidAccountType("credit_card"), false);
  assert.equal(isLiquidAccountType(null), false);
});

test("safe to spend: recurrence stepping keeps the month-end anchor", () => {
  assert.equal(stepRecurringDateKey("2026-01-31", "monthly", 1, 31), "2026-02-28");
  assert.equal(stepRecurringDateKey("2026-02-28", "monthly", 1, 31), "2026-03-31");
  assert.equal(stepRecurringDateKey("2024-02-29", "yearly", 1, 29), "2025-02-28");
  assert.equal(stepRecurringDateKey("2026-01-28", "weekly", 1), "2026-02-04");
  assert.equal(stepRecurringDateKey("2026-01-30", "daily", 2), "2026-02-01");
});

test("safe to spend: recurring obligations include overdue, honor end date", () => {
  const items = [
    { type: "expense", isActive: true, currency: "IDR", amount: 100, nextDueDate: "2025-12-10", endDate: null, frequency: "monthly", intervalCount: 1 },
    { type: "income", isActive: true, currency: "IDR", amount: 999, nextDueDate: "2026-01-05", endDate: null, frequency: "monthly", intervalCount: 1 },
    { type: "expense", isActive: false, currency: "IDR", amount: 999, nextDueDate: "2026-01-05", endDate: null, frequency: "monthly", intervalCount: 1 },
    { type: "expense", isActive: true, currency: "USD", amount: 999, nextDueDate: "2026-01-05", endDate: null, frequency: "monthly", intervalCount: 1 },
  ];
  const detail = recurringObligationsUntil(items, "IDR", "2026-01-31");
  assert.equal(detail.total, 200); // Dec 10 + Jan 10, Feb 10 is past month end
  assert.equal(detail.count, 2);
  assert.deepEqual(detail.items, [
    { dateKey: "2025-12-10", amount: 100 },
    { dateKey: "2026-01-10", amount: 100 },
  ]);

  const ended = recurringObligationsUntil(
    [{ ...items[0], endDate: "2026-01-15" }],
    "IDR",
    "2026-01-31",
  );
  assert.equal(ended.total, 200);
  assert.equal(ended.count, 2);

  const anchored = recurringObligationsUntil(
    [{ ...items[0], nextDueDate: "2026-01-31", intervalCount: 1 }],
    "IDR",
    "2026-03-05",
  );
  // Jan 31 -> Feb 28 (clamped), Mar 31 is past the month end above.
  assert.deepEqual(
    anchored.items.map((item) => item.dateKey),
    ["2026-01-31", "2026-02-28"],
  );
});

test("safe to spend: installment obligations only count amounts due by month end", () => {
  const detail = sumInstallmentObligations(
    [
      { dueDate: "2026-01-10", remaining: 100 },
      { dueDate: "2026-02-10", remaining: 50 },
      { dueDate: null, remaining: 30 },
      { dueDate: "2026-01-15", remaining: 0 },
    ],
    "2026-01-31",
  );
  assert.equal(detail.total, 100);
  assert.equal(detail.count, 1);
  assert.deepEqual(detail.items, [{ dateKey: "2026-01-10", amount: 100 }]);
});

// ---------------------------------------------------------------------------
// spending-patterns.ts
// view: src/components/utilities/tools/spending-patterns-view.tsx
// tool: src/lib/pocky/ai/tools.server.ts -> runSpendingPatterns (getSpendingPatterns)
// ---------------------------------------------------------------------------

test("spending patterns: weekday math is calendar-based on date keys", () => {
  // 2026-01-01 is a Thursday.
  assert.equal(dayOfWeekOfDateKey("2026-01-01"), 4);
  assert.equal(dayOfWeekOfDateKey("2026-01-03"), 6); // Saturday
  assert.equal(dayOfWeekOfDateKey("2026-01-04"), 0); // Sunday
  assert.equal(dayOfWeekOfDateKey("2026-01-05"), 1); // Monday
  assert.deepEqual([...WEEKDAY_DISPLAY_ORDER], [1, 2, 3, 4, 5, 6, 0]);
  assert.equal(PATTERNS_WINDOW_DAYS, 180);

  // Thu..Wed: 5 weekdays, 2 weekend days.
  assert.deepEqual(countWeekdayWeekendDays("2026-01-01", 6), {
    weekdayDayCount: 5,
    weekendDayCount: 2,
  });
  const full = countWeekdayWeekendDays("2026-01-01");
  assert.equal(full.weekdayDayCount + full.weekendDayCount, 181);
});

test("spending patterns: aggregation ignores invalid rows and ranks per display day", () => {
  const aggregate = aggregateSpendingPatterns([
    { dateKey: "2026-01-03", amount: 100 }, // Saturday
    { dateKey: "2026-01-04", amount: 50 }, // Sunday
    { dateKey: "2026-01-05", amount: 25 }, // Monday
    { dateKey: null, amount: 999 },
    { dateKey: "2026-01-06", amount: -5 },
    { dateKey: "2026-01-06", amount: 0 },
  ]);
  assert.equal(aggregate.dayTotals[6], 100);
  assert.equal(aggregate.dayTotals[0], 50);
  assert.equal(aggregate.dayTotals[1], 25);
  assert.equal(aggregate.weekdayTotal, 25);
  assert.equal(aggregate.weekendTotal, 150);
  assert.equal(aggregate.weekdayCount, 1);
  assert.equal(aggregate.weekendCount, 2);
  assert.equal(aggregate.txCount, 3);

  // Display order is Mon..Sun: Saturday is index 5.
  assert.deepEqual(busiestDisplayDay(aggregate.dayTotals), {
    displayIndex: 5,
    amount: 100,
  });
  // Strict `>` keeps the first display day on a tie (Friday before Saturday).
  const tie = [0, 0, 0, 0, 0, 100, 100, 0]; // indexed by getUTCDay: Fri=5, Sat=6
  assert.deepEqual(busiestDisplayDay(tie), { displayIndex: 4, amount: 100 });
  assert.deepEqual(busiestDisplayDay([0, 0, 0, 0, 0, 0, 0]), {
    displayIndex: null,
    amount: 0,
  });
});

// ---------------------------------------------------------------------------
// report-insights.ts
// view: none - the Reports UI computes its own KPIs with different filters.
// tool: src/lib/pocky/ai/tools.server.ts -> runReportInsights
//       (getReportInsights)
// TOOL-ONLY formulas: these pin what the Pocky tool answers, not the Reports
// page (deliberately different filters there).
// ---------------------------------------------------------------------------

test("report insights: savings rate and expense change are whole percents", () => {
  assert.equal(savingsRatePct(1_000, 400), 60);
  assert.equal(savingsRatePct(1_000, 1_250), -25);
  assert.equal(savingsRatePct(300, 300), 0);
  assert.equal(savingsRatePct(0, 400), null); // no income base
  assert.equal(expenseChangePct(150, 100), 50);
  assert.equal(expenseChangePct(50, 100), -50);
  assert.equal(expenseChangePct(100, 0), null); // no prior base
  assert.equal(expenseChangePct(0, 0), null);
});

// ---------------------------------------------------------------------------
// tag-summary.ts
// view: none - the Tags UI has its own analytics filters.
// tool: src/lib/pocky/ai/tools.server.ts -> runTagSummary (getTagSummary)
// TOOL-ONLY aggregation: one count per tagged transaction, per-currency
// expense amounts (never summed), untagged expenses, count-desc ordering.
// ---------------------------------------------------------------------------

test("tag summary: counts, per-currency amounts and untagged expenses", () => {
  const summary = summarizeTagRows([
    { tags: ["coffee", "work"], type: "expense", amount: 100, currency: "IDR" },
    { tags: ["coffee"], type: "expense", amount: 50, currency: "IDR" },
    { tags: ["coffee"], type: "expense", amount: 5, currency: "USD" },
    { tags: ["work"], type: "income", amount: 999, currency: "IDR" }, // count only
    { tags: [], type: "expense", amount: 70, currency: "IDR" }, // untagged expense
    { tags: null, type: "income", amount: 10, currency: "IDR" }, // untagged income
  ]);
  assert.equal(summary.untaggedExpenseCount, 1);
  assert.deepEqual(summary.tags, [
    {
      tag: "coffee",
      count: 3,
      byCurrency: [
        { currency: "IDR", amount: 150 },
        { currency: "USD", amount: 5 },
      ],
    },
    {
      tag: "work",
      count: 2,
      byCurrency: [{ currency: "IDR", amount: 100 }], // income never adds
    },
  ]);
});
