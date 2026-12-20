/**
 * Shared fixed-cost ratio math (recurring + debt per month, income basis).
 *
 * view: src/components/utilities/tools/fixed-cost-ratio-view.tsx (computeStats)
 * tool: src/lib/pocky/ai/tools.server.ts -> runFixedCostRatio (getFixedCostRatio)
 *
 * Monthly multipliers use 365/12 days and 52/12 weeks per month. The income
 * basis is the trailing 90-day income divided by 3 (the view's convention:
 * ~2.96 months, so the ratio reads ~1.4% high - kept identical on purpose).
 * Income exclusion is the shared classifier in ./income-classification.ts.
 *
 * Dependency-free so node:test can load it.
 */

export const FIXED_COST_WINDOW_DAYS = 90;
export const DAYS_PER_MONTH = 365 / 12;
export const WEEKS_PER_MONTH = 52 / 12;

export function safeIntervalCount(raw: number | null | undefined): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : 1;
}

/** Occurrences per month for a recurring schedule (frequency × interval). */
export function recurringOccurrencesPerMonth(
  frequency: string,
  interval: number,
): number {
  const count = Math.max(1, interval);
  switch (frequency) {
    case "daily":
      return DAYS_PER_MONTH / count;
    case "weekly":
      return WEEKS_PER_MONTH / count;
    case "biweekly":
      return WEEKS_PER_MONTH / (2 * count);
    case "yearly":
      return 1 / (12 * count);
    default:
      return 1 / count;
  }
}

/** Payments per month for a debt interval (every N days/weeks/months). */
export function debtPaymentsPerMonth(interval: {
  count: number;
  unit: "day" | "week" | "month";
}): number {
  const count = Math.max(1, interval.count);
  if (interval.unit === "day") return DAYS_PER_MONTH / count;
  if (interval.unit === "week") return WEEKS_PER_MONTH / count;
  return 1 / count;
}

// Loan proceeds, savings withdrawals and discrepancy income are not earnings.
// The classifier is shared with the budget ratio; the alias keeps existing
// call sites.
export {
  isExcludedIncomeCategoryName as isExcludedIncomeCategory,
} from "./income-classification.ts";

/** Trailing 90-day income -> monthly basis (the view divides by 3). */
export function averageMonthlyIncomeFrom90Days(incomeTotal90d: number): number {
  return incomeTotal90d / 3;
}

/** Fixed-cost ratio in percent, rounded to one decimal; null without income. */
export function fixedCostRatioPct(
  fixedTotalPerMonth: number,
  avgIncomePerMonth: number,
): number | null {
  return avgIncomePerMonth > 0
    ? Math.round((fixedTotalPerMonth / avgIncomePerMonth) * 1000) / 10
    : null;
}

export interface FixedCostItem {
  id: string;
  label: string;
  monthlyAmount: number;
  kind: "recurring" | "debt";
}

export interface FixedCostAggregate {
  recurringPerMonth: number;
  debtPerMonth: number;
  recurringCount: number;
  debtCount: number;
  /** Largest first, label as tie-breaker. */
  items: FixedCostItem[];
}

export interface RecurringFixedCostInput {
  id: string;
  label: string;
  amount: number;
  currency: string;
  isActive: boolean;
  type: string;
  frequency: string;
  intervalCount: number | null | undefined;
}

export interface DebtFixedCostInput {
  id: string;
  label: string;
  currency: string;
  status: string;
  type: string;
  installmentCount: number;
  /** Already resolved planned/derived payment (0 falls back to nextDueAmount). */
  basePayment: number;
  nextDueAmount: number;
  interval: { count: number; unit: "day" | "week" | "month" };
}

function aggregateFor(
  map: Map<string, FixedCostAggregate>,
  currency: string,
): FixedCostAggregate {
  const existing = map.get(currency);
  if (existing) return existing;
  const fresh: FixedCostAggregate = {
    recurringPerMonth: 0,
    debtPerMonth: 0,
    recurringCount: 0,
    debtCount: 0,
    items: [],
  };
  map.set(currency, fresh);
  return fresh;
}

/**
 * Group recurring rules and debt schedules per currency. Recurring rows must
 * be active expenses with a positive amount; debts must be active payables
 * with more than one installment (one-off debts are not monthly charges).
 */
export function summarizeFixedCosts(
  recurring: readonly RecurringFixedCostInput[],
  debts: readonly DebtFixedCostInput[],
): Map<string, FixedCostAggregate> {
  const byCurrency = new Map<string, FixedCostAggregate>();

  for (const row of recurring) {
    if (!row.isActive || row.type !== "expense") continue;
    const amount = Number(row.amount);
    if (!Number.isFinite(amount) || !(amount > 0)) continue;
    const monthlyAmount =
      amount *
      recurringOccurrencesPerMonth(row.frequency, safeIntervalCount(row.intervalCount));
    const aggregate = aggregateFor(byCurrency, row.currency);
    aggregate.recurringPerMonth += monthlyAmount;
    aggregate.recurringCount += 1;
    aggregate.items.push({
      id: row.id,
      label: row.label.trim() || "Recurring",
      kind: "recurring",
      monthlyAmount,
    });
  }

  for (const debt of debts) {
    if (debt.status !== "active" || debt.type !== "debt") continue;
    // One-off / legacy single-row debts are not a recurring monthly charge
    // (same guard as the view and the detail payoff simulator).
    if (debt.installmentCount <= 1) continue;
    let basePayment = Number(debt.basePayment) || 0;
    if (!(basePayment > 0)) basePayment = Number(debt.nextDueAmount) || 0;
    if (!(basePayment > 0)) continue;
    const monthlyAmount = basePayment * debtPaymentsPerMonth(debt.interval);
    const aggregate = aggregateFor(byCurrency, debt.currency);
    aggregate.debtPerMonth += monthlyAmount;
    aggregate.debtCount += 1;
    aggregate.items.push({
      id: debt.id,
      label: debt.label.trim() || "Debt",
      kind: "debt",
      monthlyAmount,
    });
  }

  for (const aggregate of byCurrency.values()) {
    aggregate.items.sort(
      (a, b) =>
        b.monthlyAmount - a.monthlyAmount || a.label.localeCompare(b.label),
    );
  }
  return byCurrency;
}

export function emptyFixedCostAggregate(): FixedCostAggregate {
  return {
    recurringPerMonth: 0,
    debtPerMonth: 0,
    recurringCount: 0,
    debtCount: 0,
    items: [],
  };
}
