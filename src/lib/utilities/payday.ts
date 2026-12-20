/**
 * Pure payday-pattern math (no app imports, so node:test can load it).
 *
 * Only complete cycles count: the 7-day post window must have fully passed
 * (<= today) and the 7-day pre window must lie inside the fetched range.
 * Each expense is assigned to at most one window, so overlapping windows
 * (payday interval < 14 days) never count the same expense twice.
 */

import { addDaysKey, dateKeyDiff, isDateKey } from "./date-keys.ts";

export const MIN_VALID_PAYDAY_CYCLES = 3;
export const POST_WINDOW_DAYS = 7;
export const PRE_WINDOW_DAYS = 7;

export interface PaydayCycle {
  paydayKey: string;
  nextPaydayKey: string;
  postStartKey: string;
  postEndKey: string;
  preStartKey: string;
  preEndKey: string;
  /** Days actually observed in each window (7 for complete cycles). */
  postDays: number;
  preDays: number;
}

export interface PaydayExpense {
  dateKey: string;
  amount: number;
  category?: string;
}

export interface PaydayCategoryDelta {
  category: string;
  postPerDay: number;
  prePerDay: number;
  deltaPerDay: number;
}

export interface PaydayCycleSummary {
  paydayKey: string;
  nextPaydayKey: string;
  postPerDay: number;
  prePerDay: number;
  multiplier: number | null;
  postDays: number;
  preDays: number;
}

export interface PaydaySummary {
  cycles: number;
  enoughData: boolean;
  postTotal: number;
  preTotal: number;
  postPerDay: number;
  prePerDay: number;
  multiplier: number | null;
  cycleSummaries: PaydayCycleSummary[];
  /** Avg/day per offset 0..6 after payday. */
  dailyPost: number[];
  /** Avg/day per offset −7..−1 before the next payday (index 0 = −7). */
  dailyPre: number[];
  categoryDeltas: PaydayCategoryDelta[];
}

function finite(value: number | null | undefined): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Cycles from consecutive payday occurrences. Occurrence keys are expected
 * to be sorted ascending (the caller's series is), duplicates are removed.
 */
export function buildCompletePaydayCycles(
  occurrenceKeys: string[],
  rangeStartKey: string,
  todayKey: string,
  postWindowDays = POST_WINDOW_DAYS,
  preWindowDays = PRE_WINDOW_DAYS,
): PaydayCycle[] {
  if (!isDateKey(rangeStartKey) || !isDateKey(todayKey)) return [];
  const postDays = Math.max(1, Math.trunc(postWindowDays));
  const preDays = Math.max(1, Math.trunc(preWindowDays));
  const keys = [...new Set(occurrenceKeys.filter(isDateKey))].sort();
  const cycles: PaydayCycle[] = [];

  for (let index = 0; index < keys.length - 1; index += 1) {
    const paydayKey = keys[index];
    const nextPaydayKey = keys[index + 1];
    const postStartKey = paydayKey;
    const postEndKey = addDaysKey(paydayKey, postDays - 1);
    const preStartKey = addDaysKey(nextPaydayKey, -preDays);
    const preEndKey = addDaysKey(nextPaydayKey, -1);

    // The post window must be fully in the past.
    if (postEndKey > todayKey) continue;
    // The pre window must lie inside the fetched data range.
    if (preStartKey < rangeStartKey) continue;
    if (preEndKey > todayKey) continue;

    const observedPostDays = dateKeyDiff(postStartKey, postEndKey) + 1;
    const observedPreDays = dateKeyDiff(preStartKey, preEndKey) + 1;
    if (observedPostDays <= 0 || observedPreDays <= 0) continue;

    cycles.push({
      paydayKey,
      nextPaydayKey,
      postStartKey,
      postEndKey,
      preStartKey,
      preEndKey,
      postDays: observedPostDays,
      preDays: observedPreDays,
    });
  }

  return cycles;
}

/**
 * Assign every expense to at most one window. Cycles are scanned in
 * chronological order and post is checked before pre within a cycle, so
 * when windows overlap the earlier post window wins, then its pre window,
 * then the next cycle.
 */
function assignExpenses(
  cycles: PaydayCycle[],
  expenses: PaydayExpense[],
): Array<{ postTotal: number; preTotal: number }> {
  const perCycle = cycles.map(() => ({ postTotal: 0, preTotal: 0 }));
  for (const expense of expenses) {
    const amount = finite(expense.amount);
    if (!(amount > 0) || !isDateKey(expense.dateKey)) continue;
    let assigned = false;
    for (let index = 0; index < cycles.length && !assigned; index += 1) {
      const cycle = cycles[index];
      if (
        expense.dateKey >= cycle.postStartKey &&
        expense.dateKey <= cycle.postEndKey
      ) {
        perCycle[index].postTotal += amount;
        assigned = true;
      } else if (
        expense.dateKey >= cycle.preStartKey &&
        expense.dateKey <= cycle.preEndKey
      ) {
        perCycle[index].preTotal += amount;
        assigned = true;
      }
    }
  }
  return perCycle;
}

export function summarizePaydayCycles(
  cycles: PaydayCycle[],
  expenses: PaydayExpense[],
  maxCategoryDeltas = 5,
): PaydaySummary {
  const perCycle = assignExpenses(cycles, expenses);

  const postCategory = new Map<string, number>();
  const preCategory = new Map<string, number>();
  const dailyPostTotals = Array<number>(POST_WINDOW_DAYS).fill(0);
  const dailyPostCounts = Array<number>(POST_WINDOW_DAYS).fill(0);
  const dailyPreTotals = Array<number>(PRE_WINDOW_DAYS).fill(0);
  const dailyPreCounts = Array<number>(PRE_WINDOW_DAYS).fill(0);

  for (let index = 0; index < cycles.length; index += 1) {
    for (let offset = 0; offset < cycles[index].postDays; offset += 1) {
      if (offset < POST_WINDOW_DAYS) dailyPostCounts[offset] += 1;
    }
    // Pre offsets are relative to the next payday (−preDays..−1).
    for (let offset = 0; offset < cycles[index].preDays; offset += 1) {
      const relativeDay = -cycles[index].preDays + offset;
      const chartIndex = relativeDay + PRE_WINDOW_DAYS;
      if (chartIndex >= 0 && chartIndex < PRE_WINDOW_DAYS) {
        dailyPreCounts[chartIndex] += 1;
      }
    }
  }

  // Re-walk the same assignment to fill per-day and per-category buckets.
  const assigned = new Set<PaydayExpense>();
  for (const cycle of cycles) {
    for (const expense of expenses) {
      if (assigned.has(expense)) continue;
      const amount = finite(expense.amount);
      if (!(amount > 0) || !isDateKey(expense.dateKey)) continue;
      let kind: "post" | "pre" | null = null;
      if (
        expense.dateKey >= cycle.postStartKey &&
        expense.dateKey <= cycle.postEndKey
      ) {
        kind = "post";
      } else if (
        expense.dateKey >= cycle.preStartKey &&
        expense.dateKey <= cycle.preEndKey
      ) {
        kind = "pre";
      }
      if (!kind) continue;
      assigned.add(expense);
      const category = expense.category?.trim() || "-";
      if (kind === "post") {
        const offset = dateKeyDiff(cycle.postStartKey, expense.dateKey);
        if (offset >= 0 && offset < POST_WINDOW_DAYS) {
          dailyPostTotals[offset] += amount;
        }
        postCategory.set(category, (postCategory.get(category) ?? 0) + amount);
      } else {
        const relativeDay = dateKeyDiff(cycle.nextPaydayKey, expense.dateKey);
        const chartIndex = relativeDay + PRE_WINDOW_DAYS;
        if (chartIndex >= 0 && chartIndex < PRE_WINDOW_DAYS) {
          dailyPreTotals[chartIndex] += amount;
        }
        preCategory.set(category, (preCategory.get(category) ?? 0) + amount);
      }
    }
  }

  const postDaysTotal = cycles.reduce((sum, cycle) => sum + cycle.postDays, 0);
  const preDaysTotal = cycles.reduce((sum, cycle) => sum + cycle.preDays, 0);
  const postTotal = perCycle.reduce((sum, cycle) => sum + cycle.postTotal, 0);
  const preTotal = perCycle.reduce((sum, cycle) => sum + cycle.preTotal, 0);
  const postPerDay = postDaysTotal > 0 ? postTotal / postDaysTotal : 0;
  const prePerDay = preDaysTotal > 0 ? preTotal / preDaysTotal : 0;
  const multiplier = prePerDay > 0 ? postPerDay / prePerDay : null;

  const cycleSummaries: PaydayCycleSummary[] = cycles.map((cycle, index) => {
    const cyclePostPerDay =
      cycle.postDays > 0 ? perCycle[index].postTotal / cycle.postDays : 0;
    const cyclePrePerDay =
      cycle.preDays > 0 ? perCycle[index].preTotal / cycle.preDays : 0;
    return {
      paydayKey: cycle.paydayKey,
      nextPaydayKey: cycle.nextPaydayKey,
      postPerDay: cyclePostPerDay,
      prePerDay: cyclePrePerDay,
      multiplier: cyclePrePerDay > 0 ? cyclePostPerDay / cyclePrePerDay : null,
      postDays: cycle.postDays,
      preDays: cycle.preDays,
    };
  });

  const categoryNames = new Set<string>([
    ...postCategory.keys(),
    ...preCategory.keys(),
  ]);
  const categoryDeltas: PaydayCategoryDelta[] = [...categoryNames]
    .map((category) => {
      const post =
        postDaysTotal > 0
          ? (postCategory.get(category) ?? 0) / postDaysTotal
          : 0;
      const pre =
        preDaysTotal > 0 ? (preCategory.get(category) ?? 0) / preDaysTotal : 0;
      return {
        category,
        postPerDay: post,
        prePerDay: pre,
        deltaPerDay: post - pre,
      };
    })
    .filter((delta) => delta.deltaPerDay > 0)
    .sort((a, b) => b.deltaPerDay - a.deltaPerDay)
    .slice(0, Math.max(0, Math.trunc(maxCategoryDeltas)));

  return {
    cycles: cycles.length,
    enoughData: cycles.length >= MIN_VALID_PAYDAY_CYCLES,
    postTotal,
    preTotal,
    postPerDay,
    prePerDay,
    multiplier,
    cycleSummaries,
    dailyPost: dailyPostTotals.map((total, index) =>
      dailyPostCounts[index] > 0 ? total / dailyPostCounts[index] : 0,
    ),
    dailyPre: dailyPreTotals.map((total, index) =>
      dailyPreCounts[index] > 0 ? total / dailyPreCounts[index] : 0,
    ),
    categoryDeltas,
  };
}
