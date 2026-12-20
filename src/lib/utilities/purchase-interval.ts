/**
 * Shared purchase-cycle math (gap median / average / last / next).
 *
 * view: src/components/utilities/purchase-interval-view.tsx (stats useMemo)
 * tool: src/lib/pocky/ai/tools.server.ts -> runPurchaseInterval (getPurchaseInterval)
 *
 * One entry per purchase DAY: two buys on the same day are not a 0-day gap.
 * The tool computes this per currency; the view pools every currency into one
 * timeline, so it calls the same helper once with all day keys (documented
 * divergence kept at the call site). Next expected uses the ROUNDED median
 * (12.5 -> 13 days), so the view and the tool land on the same date.
 *
 * Dependency-free so node:test can load it.
 */

import { addDaysKey, dateKeyDiff } from "./date-keys.ts";

export function medianOfGaps(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

export interface PurchaseCycleStats {
  /** Unique purchase days, ascending. */
  days: string[];
  /** Calendar-day gaps between consecutive purchase days. */
  gaps: number[];
  medianGap: number | null;
  avgGap: number | null;
  lastDay: string | null;
  /** lastDay + round(medianGap), or null without a median. */
  nextExpected: string | null;
}

export function computePurchaseCycle(dayKeys: Iterable<string>): PurchaseCycleStats {
  const days = Array.from(new Set(dayKeys)).sort();
  const gaps = days
    .slice(1)
    .map((day, index) => dateKeyDiff(days[index], day));
  const medianGap = medianOfGaps(gaps);
  const avgGap =
    gaps.length > 0 ? gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length : null;
  const lastDay = days.length > 0 ? days[days.length - 1] : null;
  return {
    days,
    gaps,
    medianGap,
    avgGap,
    lastDay,
    nextExpected:
      lastDay && medianGap !== null
        ? addDaysKey(lastDay, Math.round(medianGap))
        : null,
  };
}
