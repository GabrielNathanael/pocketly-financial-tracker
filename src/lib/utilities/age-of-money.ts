/**
 * Shared FIFO age-of-money math.
 *
 * view: src/components/utilities/tools/age-of-money-view.tsx (computeAge)
 * tool: src/lib/pocky/ai/tools.server.ts -> runAgeOfMoney (getAgeOfMoney)
 *
 * Income lots queue oldest-first and expenses consume them (partial lots
 * allowed). Income sorts before expenses on the same day. Only expenses from
 * the trailing 30-day window count toward the weighted average age, the
 * matched total and coverage. Dependency-free so node:test can load it.
 */

import { addDaysKey, dateKeyDiff } from "./date-keys.ts";

export const AGE_WINDOW_DAYS = 180;
export const AGE_RECENT_WINDOW_DAYS = 30;
export const AGE_EPSILON = 1e-9;

export type AgeStatus = "ok" | "no_recent_spend" | "no_income_match";

export interface AgeEvent {
  /** Local calendar day of the instant ("YYYY-MM-DD"). */
  dateKey: string;
  /** Exact instant in ms, only used to order same-day events. */
  timeMs: number;
  kind: "income" | "expense";
  amount: number;
}

export interface AgeResult {
  /** Weighted average age in days (null when nothing matched). */
  avgAgeDays: number | null;
  /** Recent expense amount that FIFO consumed from an income lot. */
  matchedTotal: number;
  /** matchedTotal / recent expense total, as a percentage (null without spend). */
  coveragePct: number | null;
  status: AgeStatus;
}

/** First day of the trailing 30-day window (today − 29). */
export function ageCutoffKey(todayKey: string): string {
  return addDaysKey(todayKey, -(AGE_RECENT_WINDOW_DAYS - 1));
}

export function computeAgeOfMoney(
  events: readonly AgeEvent[],
  cutoffKey: string,
): AgeResult {
  const sorted = [...events].sort((a, b) => {
    if (a.dateKey !== b.dateKey) return a.dateKey.localeCompare(b.dateKey);
    const rankA = a.kind === "income" ? 0 : 1;
    const rankB = b.kind === "income" ? 0 : 1;
    if (rankA !== rankB) return rankA - rankB;
    return a.timeMs - b.timeMs;
  });

  const lots: Array<{ dateKey: string; remaining: number }> = [];
  let head = 0;
  let expenseTotal30 = 0;
  let matchedTotal = 0;
  let weightedAgeSum = 0;

  for (const event of sorted) {
    if (event.kind === "income") {
      lots.push({ dateKey: event.dateKey, remaining: event.amount });
      continue;
    }
    const inRecentWindow = event.dateKey >= cutoffKey;
    if (inRecentWindow) expenseTotal30 += event.amount;
    let left = event.amount;
    while (left > AGE_EPSILON && head < lots.length) {
      const lot = lots[head];
      if (!(lot.remaining > AGE_EPSILON)) {
        head += 1;
        continue;
      }
      const take = Math.min(lot.remaining, left);
      if (inRecentWindow) {
        matchedTotal += take;
        weightedAgeSum += take * Math.max(0, dateKeyDiff(lot.dateKey, event.dateKey));
      }
      lot.remaining -= take;
      left -= take;
      if (!(lot.remaining > AGE_EPSILON)) head += 1;
    }
  }

  const avgAgeDays =
    matchedTotal > AGE_EPSILON ? weightedAgeSum / matchedTotal : null;
  return {
    avgAgeDays,
    matchedTotal,
    coveragePct:
      expenseTotal30 > AGE_EPSILON
        ? (matchedTotal / expenseTotal30) * 100
        : null,
    status:
      avgAgeDays !== null
        ? "ok"
        : expenseTotal30 > AGE_EPSILON
          ? "no_income_match"
          : "no_recent_spend",
  };
}
