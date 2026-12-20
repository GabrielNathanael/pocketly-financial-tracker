/**
 * Shared weekday/weekend spending patterns.
 *
 * view: src/components/utilities/tools/spending-patterns-view.tsx
 * tool: src/lib/pocky/ai/tools.server.ts -> runSpendingPatterns (getSpendingPatterns)
 *
 * Day-of-week math is calendar-based on date keys (UTC), which matches the
 * view's local-noon Date#getDay() for the same calendar day. The view analyzes
 * one currency at a time; the tool aggregates per currency - both call
 * aggregateSpendingPatterns with rows already scoped to one currency, so
 * currencies are never mixed.
 *
 * Dependency-free so node:test can load it.
 */

import { addDaysKey } from "./date-keys.ts";

/** The view fetches subDays(today, 180) .. today = 181 calendar days. */
export const PATTERNS_WINDOW_DAYS = 180;

/** Display order Mon..Sun mapped to Date#getUTCDay() values (0 = Sunday). */
export const WEEKDAY_DISPLAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
export const WEEKDAY_SHORT_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

/** 0 = Sunday .. 6 = Saturday for a "YYYY-MM-DD" key. */
export function dayOfWeekOfDateKey(dateKey: string): number {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/**
 * Calendar weekday/weekend day counts over `windowDays + 1` days starting at
 * startDateKey (the window end is inclusive).
 */
export function countWeekdayWeekendDays(
  startDateKey: string,
  windowDays: number = PATTERNS_WINDOW_DAYS,
): { weekdayDayCount: number; weekendDayCount: number } {
  let weekdayDayCount = 0;
  let weekendDayCount = 0;
  for (let index = 0; index <= windowDays; index += 1) {
    const day = dayOfWeekOfDateKey(addDaysKey(startDateKey, index));
    if (day === 0 || day === 6) weekendDayCount += 1;
    else weekdayDayCount += 1;
  }
  return { weekdayDayCount, weekendDayCount };
}

export interface PatternRow {
  /** Local calendar day key, or null when the instant is invalid. */
  dateKey: string | null;
  amount: number;
}

export interface PatternAggregate {
  /** Expense totals indexed by getUTCDay() (0 = Sunday). */
  dayTotals: number[];
  /** Transaction counts indexed by getUTCDay(). */
  dayCounts: number[];
  weekdayTotal: number;
  weekendTotal: number;
  weekdayCount: number;
  weekendCount: number;
  txCount: number;
}

export function aggregateSpendingPatterns(
  rows: readonly PatternRow[],
): PatternAggregate {
  const aggregate: PatternAggregate = {
    dayTotals: [0, 0, 0, 0, 0, 0, 0],
    dayCounts: [0, 0, 0, 0, 0, 0, 0],
    weekdayTotal: 0,
    weekendTotal: 0,
    weekdayCount: 0,
    weekendCount: 0,
    txCount: 0,
  };
  for (const row of rows) {
    if (!row.dateKey) continue;
    const amount = Number(row.amount);
    if (!Number.isFinite(amount) || !(amount > 0)) continue;
    const day = dayOfWeekOfDateKey(row.dateKey);
    aggregate.dayTotals[day] += amount;
    aggregate.dayCounts[day] += 1;
    aggregate.txCount += 1;
    if (day === 0 || day === 6) {
      aggregate.weekendTotal += amount;
      aggregate.weekendCount += 1;
    } else {
      aggregate.weekdayTotal += amount;
      aggregate.weekdayCount += 1;
    }
  }
  return aggregate;
}

/**
 * Busiest day in display order (Mon..Sun). Strict `>` keeps the first day on a
 * tie, and a window with no spend reports no busiest day at all.
 */
export function busiestDisplayDay(dayTotals: readonly number[]): {
  displayIndex: number | null;
  amount: number;
} {
  let displayIndex: number | null = null;
  let amount = 0;
  WEEKDAY_DISPLAY_ORDER.forEach((getDay, index) => {
    const total = dayTotals[getDay] ?? 0;
    if (total > amount) {
      amount = total;
      displayIndex = index;
    }
  });
  return { displayIndex, amount };
}
