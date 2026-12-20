/**
 * Pure emergency-fund math (no app imports, so node:test can load it).
 *
 * Average monthly need uses an effective-days ratio:
 *   total essential expenses / (days in window / 30.4375)
 * instead of dividing by the number of calendar months that happen to
 * contain a transaction. Core living expenses only: transfers, investment
 * purchases, savings-goal deposits and debt principal are movements, not
 * living costs.
 */

import {
  isCoreLivingExpenseCategory,
  isModuleLinkedDescription,
} from "./ledger-categories.ts";

/** Average length of a Gregorian month (365.2425 / 12). */
export const DAYS_PER_MONTH = 30.4375;

export interface EmergencyFundRow {
  amount: number;
  currency: string;
  type?: string;
  categoryName?: string | null;
  description?: string | null;
}

export interface EmergencyFundNeed {
  /** Essential expenses in the window for this currency. */
  total: number;
  /** Effective monthly need (30.4375-day months). */
  monthlyNeed: number;
  /** Window actually used for the ratio. */
  windowDays: number;
}

export function isCoreLivingExpense(row: EmergencyFundRow): boolean {
  if (row.type && row.type !== "expense") return false;
  if (!isCoreLivingExpenseCategory(row.categoryName)) return false;
  if (isModuleLinkedDescription(row.description)) return false;
  const amount = Number(row.amount);
  return Number.isFinite(amount) && amount > 0;
}

export function averageMonthlyNeed(
  rows: EmergencyFundRow[],
  currency: string,
  windowDays: number,
): EmergencyFundNeed {
  let total = 0;
  for (const row of rows) {
    if ((row.currency || "IDR") !== currency) continue;
    if (!isCoreLivingExpense(row)) continue;
    total += Number(row.amount);
  }
  const days =
    Number.isFinite(windowDays) && windowDays > 0 ? windowDays : 1;
  return {
    total,
    monthlyNeed: total / (days / DAYS_PER_MONTH),
    windowDays: days,
  };
}
