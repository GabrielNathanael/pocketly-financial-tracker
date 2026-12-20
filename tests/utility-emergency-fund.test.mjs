import test from "node:test";
import assert from "node:assert/strict";
import {
  averageMonthlyNeed,
  DAYS_PER_MONTH,
  isCoreLivingExpense,
} from "../src/lib/utilities/emergency-fund.ts";

test("average monthly need uses effective days, not calendar months", () => {
  const rows = [
    {
      amount: 1_800_000,
      currency: "IDR",
      type: "expense",
      categoryName: "Groceries",
    },
  ];
  const need = averageMonthlyNeed(rows, "IDR", 180);
  assert.equal(need.total, 1_800_000);
  assert.equal(need.windowDays, 180);
  assert.ok(Math.abs(need.monthlyNeed - 304_375) < 1e-6);
  // One month of data must give the same effective monthly figure.
  const oneMonth = averageMonthlyNeed(rows, "IDR", DAYS_PER_MONTH);
  assert.equal(oneMonth.monthlyNeed, 1_800_000);
});

test("average monthly need keeps only core living expenses", () => {
  const rows = [
    { amount: 450, currency: "IDR", type: "expense", categoryName: "Groceries" },
    { amount: 500, currency: "IDR", type: "expense", categoryName: "Savings" },
    { amount: 700, currency: "IDR", type: "expense", categoryName: "Loan & Debt" },
    { amount: 300, currency: "IDR", type: "expense", categoryName: "Investment" },
    { amount: 50, currency: "IDR", type: "expense", categoryName: "Transfer Fee" },
    { amount: 100, currency: "IDR", type: "expense", categoryName: "Discrepancy" },
    // Module-linked rows are excluded even under a generic category.
    {
      amount: 200,
      currency: "IDR",
      type: "expense",
      categoryName: "Groceries",
      description: "Setor target [Ref:goal-abc]",
    },
    {
      amount: 150,
      currency: "IDR",
      type: "expense",
      categoryName: "Food & Drinks",
      description: "Bayar utang [Ref:debt-abc]",
    },
    // Income and other currencies are ignored.
    { amount: 1000, currency: "IDR", type: "income", categoryName: "Salary" },
    { amount: 999, currency: "USD", type: "expense", categoryName: "Groceries" },
  ];
  const need = averageMonthlyNeed(rows, "IDR", 180);
  assert.equal(need.total, 450);
});

test("isCoreLivingExpense guards amounts and invalid windows fall back to 1 day", () => {
  assert.equal(
    isCoreLivingExpense({ amount: 0, currency: "IDR", categoryName: "Groceries" }),
    false,
  );
  const need = averageMonthlyNeed(
    [{ amount: 30.4375, currency: "IDR", categoryName: "Groceries" }],
    "IDR",
    0,
  );
  assert.equal(need.windowDays, 1);
  assert.equal(need.monthlyNeed, 30.4375 * DAYS_PER_MONTH);
});
