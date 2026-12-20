/**
 * Shared safe-to-spend obligation math.
 *
 * view: src/components/utilities/tools/safe-to-spend-view.tsx
 *       (recurringObligations / debtObligations / month-end math)
 * tool: src/lib/pocky/ai/tools.server.ts -> runSafeToSpend (getSafeToSpend)
 *
 * The recurrence walker starts at next_due_date, includes overdue
 * occurrences, stops at month end (and at end_date when set), keeps the
 * month-end anchor day clamped to the target month's length, and is bounded
 * to 200 steps. Receivables are inflows, never obligations.
 *
 * Dependency-free so node:test can load it.
 */

import { addDaysKey, dateKeyDiff, daysInMonth, isDateKey, pad2 } from "./date-keys.ts";

/** Account types whose balances count as spendable cash. */
export const SAFE_LIQUID_ACCOUNT_TYPES: readonly string[] = ["bank", "cash", "ewallet"];

export function isLiquidAccountType(type: string | null | undefined): boolean {
  return type ? SAFE_LIQUID_ACCOUNT_TYPES.includes(type) : false;
}

/** Active payables are obligations; receivables are inflows (money to collect). */
export function isPayableDebt(debt: { status: string; type: string }): boolean {
  return debt.status === "active" && debt.type === "debt";
}

/** "YYYY-MM-DD" prefix of a timestamp, or null when it is not a date. */
export function dateOnlyKey(value: string | null | undefined): string | null {
  if (!value) return null;
  const slice = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(slice) ? slice : null;
}

/** Last calendar day of today's month. */
export function monthEndOf(todayKey: string): string {
  const [year, month] = todayKey.split("-").map(Number);
  return `${year}-${pad2(month)}-${pad2(daysInMonth(year, month))}`;
}

/** Days remaining in the month, counting today (at least 1). */
export function daysLeftInMonth(todayKey: string): number {
  return Math.max(1, dateKeyDiff(todayKey, monthEndOf(todayKey)) + 1);
}

/** Clamp-aware month add on date keys (same result as date-fns addMonths). */
function addMonthsKey(dateKey: string, months: number): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const index = year * 12 + (month - 1) + months;
  const nextYear = Math.floor(index / 12);
  const nextMonth = (index % 12) + 1;
  const clampedDay = Math.min(day, daysInMonth(nextYear, nextMonth));
  return `${nextYear}-${pad2(nextMonth)}-${pad2(clampedDay)}`;
}

/**
 * One recurrence step, matching the consumers' stepping:
 * - monthly/yearly go through calculateNextDueDate (@/lib/utils/recurring),
 *   which preserves the anchor day across shorter months/years;
 * - daily/weekly/biweekly are explicit short units;
 * - anything else falls back to a month step.
 */
export function stepRecurringDateKey(
  dateKey: string,
  frequency: string,
  interval: number,
  anchorDay?: number | null,
): string {
  const count = Math.max(1, interval);
  if (frequency === "monthly" || frequency === "yearly") {
    const next =
      frequency === "monthly"
        ? addMonthsKey(dateKey, count)
        : addMonthsKey(dateKey, 12 * count);
    const [nextYear, nextMonth] = next.split("-").map(Number);
    const currentDay = Number(dateKey.slice(8, 10));
    const targetDay = frequency === "monthly" ? Number(next.slice(8, 10)) : currentDay;
    const day = Math.min(
      anchorDay ?? targetDay,
      daysInMonth(nextYear, nextMonth),
    );
    return `${nextYear}-${pad2(nextMonth)}-${pad2(day)}`;
  }
  if (frequency === "daily") return addDaysKey(dateKey, count);
  if (frequency === "weekly") return addDaysKey(dateKey, 7 * count);
  if (frequency === "biweekly") return addDaysKey(dateKey, 14 * count);
  return addMonthsKey(dateKey, count);
}

export interface RecurringObligationInput {
  type: string;
  isActive: boolean;
  currency: string;
  amount: number;
  nextDueDate: string;
  endDate: string | null;
  frequency: string;
  intervalCount: number | null | undefined;
  anchorDay?: number | null;
  startDate?: string | null;
  /** Display label carried into each occurrence (optional). */
  label?: string;
}

export interface ObligationOccurrence {
  dateKey: string;
  amount: number;
  label?: string;
}

export interface ObligationDetail {
  total: number;
  count: number;
  /** Chronological occurrences (display); totals are unaffected by order. */
  items: ObligationOccurrence[];
}

/** 200-step guard: a bad frequency can never loop forever. */
export const OBLIGATION_MAX_STEPS = 200;

/**
 * Expense recurring occurrences from next_due_date forward while
 * <= monthEnd (overdue occurrences included, end_date honored).
 */
export function recurringObligationsUntil(
  items: readonly RecurringObligationInput[],
  currency: string,
  monthEnd: string,
): ObligationDetail {
  let total = 0;
  const occurrences: ObligationOccurrence[] = [];
  for (const item of items) {
    if (item.type !== "expense" || !item.isActive) continue;
    if (item.currency !== currency) continue;
    const amount = Number(item.amount);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const startKey = dateOnlyKey(item.nextDueDate);
    if (!startKey || !isDateKey(startKey)) continue;
    const endLimit = dateOnlyKey(item.endDate);
    const rawInterval = Number(item.intervalCount);
    const interval =
      Number.isFinite(rawInterval) && rawInterval > 0 ? Math.trunc(rawInterval) : 1;
    const startDay = Number(String(item.startDate ?? startKey).substring(8, 10));
    const anchorDay =
      item.anchorDay ??
      (Number.isFinite(startDay) && startDay >= 1 && startDay <= 31
        ? startDay
        : undefined);

    let current = startKey;
    for (let step = 0; step < OBLIGATION_MAX_STEPS; step += 1) {
      if (current > monthEnd) break;
      if (endLimit && current > endLimit) break;
      total += amount;
      occurrences.push({
        dateKey: current,
        amount,
        ...(item.label ? { label: item.label } : {}),
      });
      const next = stepRecurringDateKey(current, item.frequency, interval, anchorDay);
      if (next === current) break;
      current = next;
    }
  }
  occurrences.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  return { total, count: occurrences.length, items: occurrences };
}

export interface InstallmentObligationInput {
  dueDate: string | null | undefined;
  /** Remaining amount of the installment (computed by the caller). */
  remaining: number;
  /** Display label carried into each occurrence (optional). */
  label?: string;
}

/** Remaining amounts on installments due by month end. */
export function sumInstallmentObligations(
  installments: readonly InstallmentObligationInput[],
  monthEnd: string,
): ObligationDetail {
  let total = 0;
  const items: ObligationOccurrence[] = [];
  for (const installment of installments) {
    const due = dateOnlyKey(installment.dueDate);
    if (!due || due > monthEnd) continue;
    const remaining = Number(installment.remaining);
    if (!Number.isFinite(remaining) || remaining <= 0) continue;
    total += remaining;
    items.push({
      dateKey: due,
      amount: remaining,
      ...(installment.label ? { label: installment.label } : {}),
    });
  }
  items.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  return { total, count: items.length, items };
}
