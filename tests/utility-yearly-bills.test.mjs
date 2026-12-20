import test from "node:test";
import assert from "node:assert/strict";
import {
  detectYearlyBillGroups,
  YEARLY_BILL_WINDOW_DAYS,
} from "../src/lib/utilities/yearly-bills.ts";

const row = (dateKey, amount, overrides = {}) => ({
  dateKey,
  amount,
  currency: "IDR",
  merchant: "PLN",
  category: "Utilities",
  ...overrides,
});

const only = (groups) => {
  assert.equal(groups.length, 1);
  return groups[0];
};

test("a year is 366 days (leap-safe) and is used for annualization", () => {
  assert.equal(YEARLY_BILL_WINDOW_DAYS, 366);
  const group = only(
    detectYearlyBillGroups([
      row("2021-06-01", 100),
      row("2022-06-01", 100),
      row("2023-06-01", 300),
    ]),
  );
  assert.equal(group.periodic, true);
  assert.equal(group.medianGapDays, 365);
  assert.equal(group.typicalAmount, 100);
  assert.equal(group.annualized, (100 * YEARLY_BILL_WINDOW_DAYS) / 365);
  assert.equal(group.setAsidePerMonth, group.annualized / 12);
  assert.equal(group.nextDateKey, "2024-05-31");
});

test("two occurrences within one year never prove a yearly cycle", () => {
  const group = only(
    detectYearlyBillGroups([row("2025-01-10", 100000), row("2025-12-20", 120000)]),
  );
  assert.equal(group.periodic, false);
  assert.equal(group.occurrences, 2);
  assert.equal(group.medianGapDays, 344);
  assert.equal(group.typicalAmount, 110000);
  // Unproven groups carry no annualized amount, set-aside, or projection.
  assert.equal(group.annualized, null);
  assert.equal(group.setAsidePerMonth, null);
  assert.equal(group.nextDateKey, null);
});

test("three occurrences spanning less than two years stay recurring", () => {
  const group = only(
    detectYearlyBillGroups([
      row("2025-01-01", 100),
      row("2025-05-01", 100),
      row("2025-09-01", 100),
    ]),
  );
  assert.equal(group.periodic, false);
  assert.equal(group.spanDays, 243);
  assert.equal(group.medianGapDays, 121.5);
  assert.equal(group.annualized, null);
});

test("three occurrences spanning two years are periodic", () => {
  const group = only(
    detectYearlyBillGroups([
      row("2022-03-15", 100),
      row("2023-03-15", 100),
      row("2024-03-15", 110),
    ]),
  );
  assert.equal(group.periodic, true);
  assert.equal(group.spanDays, 731);
  assert.equal(group.medianGapDays, 365.5);
});

test("everyday shopping (median gap under 60 days) is dropped", () => {
  assert.deepEqual(
    detectYearlyBillGroups([
      row("2025-01-01", 10),
      row("2025-01-11", 10),
      row("2025-01-21", 10),
    ]),
    [],
  );
});

test("too-sparse payments (median gap over 400 days) are dropped", () => {
  assert.deepEqual(
    detectYearlyBillGroups([row("2020-01-01", 10), row("2021-06-01", 10)]),
    [],
  );
});

test("a multi-year span with an implausible median gap is dropped", () => {
  assert.deepEqual(
    detectYearlyBillGroups([
      row("2020-01-01", 10),
      row("2021-01-01", 10),
      row("2024-01-01", 10),
    ]),
    [],
  );
});

test("same-day payments merge into one occurrence (median of daily totals)", () => {
  const group = only(
    detectYearlyBillGroups([
      row("2025-01-10", 100),
      row("2025-01-10", 50),
      row("2025-06-10", 100),
    ]),
  );
  assert.equal(group.occurrences, 2);
  assert.equal(group.typicalAmount, 125);
  assert.equal(group.medianGapDays, 151);
});

test("groups split by merchant, category, and currency", () => {
  const groups = detectYearlyBillGroups([
    row("2024-01-01", 10),
    row("2025-01-01", 10),
    row("2024-01-01", 10, { currency: "USD" }),
    row("2025-01-01", 10, { currency: "USD" }),
    row("2024-01-01", 10, { category: "Internet" }),
    row("2025-01-01", 10, { category: "Internet" }),
  ]);
  assert.equal(groups.length, 3);
  assert.deepEqual(
    groups.map((g) => `${g.currency}|${g.merchant}|${g.category}`).sort(),
    ["IDR|PLN|Internet", "IDR|PLN|Utilities", "USD|PLN|Utilities"],
  );
});

test("invalid rows are ignored", () => {
  assert.deepEqual(
    detectYearlyBillGroups([
      row("2025-13-01", 10),
      row("not-a-date", 10),
      row("2025-01-01", 0),
      row("2025-01-02", Number.NaN),
      row("2025-01-03", -5),
    ]),
    [],
  );
});
