"use client";

import { useMemo, useState } from "react";
import { format, parseISO, subDays } from "date-fns";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import { useLanguage } from "@/lib/i18n/language-context";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import {
  normalizeStoredItems,
  parseItemsFromDescription,
} from "@/lib/utils/transaction-items";
import {
  formatPercent,
  medianOf,
  percentChange,
} from "@/lib/utilities/tool-math";
import { instantToDateStringInTimeZone, zonedTodayLocalNoon } from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";

interface ItemOccurrence {
  unitPrice: number;
  month: string;
  dateKey: string;
  originalName: string;
}

interface PriceGroup {
  normalized: string;
  currency: string;
  displayName: string;
  latestPrice: number;
  change: number | null;
  purchases: number;
}

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

export function PriceTrackerView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const timeZone = useTimeZone();
  const [loading, setLoading] = useState(false);
  const [transactions, setTransactions] =
    useState<UtilityAnalysisTransaction[] | null>(null);

  const handleAnalyze = async () => {
    setLoading(true);
    try {
      const today = zonedTodayLocalNoon(timeZone);
      const rows = await getUtilityAnalysisTransactions({
        startDate: format(subDays(today, 365), "yyyy-MM-dd"),
        endDate: format(today, "yyyy-MM-dd"),
        limit: 5000,
      });
      setTransactions(rows);
    } catch {
      setTransactions([]);
    } finally {
      setLoading(false);
    }
  };

  const groups = useMemo<PriceGroup[]>(() => {
    if (!transactions) return [];

    interface GroupAccumulator {
      normalized: string;
      currency: string;
      occurrences: ItemOccurrence[];
      casingCounts: Map<string, number>;
    }

    const byKey = new Map<string, GroupAccumulator>();

    for (const tx of transactions) {
      const date = parseISO(tx.transaction_date);
      if (Number.isNaN(date.getTime())) continue;
      const dateKey = instantToDateStringInTimeZone(tx.transaction_date, timeZone);
      const month = dateKey.slice(0, 7);
      const currency = tx.currency || "IDR";

      const storedItems = normalizeStoredItems(tx.items);
      const items =
        storedItems.length > 0
          ? storedItems
          : parseItemsFromDescription(tx.description);

      for (const item of items) {
        const unitPrice = parseFloat(item.price);
        if (!Number.isFinite(unitPrice) || unitPrice <= 0) continue;
        const originalName = item.name.trim();
        if (!originalName) continue;
        const normalized = originalName
          .toLowerCase()
          .replace(/\s+/g, " ")
          .trim();
        if (!normalized) continue;

        const key = `${currency}::${normalized}`;
        const group =
          byKey.get(key) ??
          ({
            normalized,
            currency,
            occurrences: [],
            casingCounts: new Map<string, number>(),
          } satisfies GroupAccumulator);
        group.occurrences.push({
          unitPrice,
          month,
          dateKey,
          originalName,
        });
        group.casingCounts.set(
          originalName,
          (group.casingCounts.get(originalName) ?? 0) + 1,
        );
        byKey.set(key, group);
      }
    }

    const result: PriceGroup[] = [];
    for (const group of byKey.values()) {
      if (group.occurrences.length < 3) continue;

      const pricesByMonth = new Map<string, number[]>();
      for (const occurrence of group.occurrences) {
        const prices = pricesByMonth.get(occurrence.month) ?? [];
        prices.push(occurrence.unitPrice);
        pricesByMonth.set(occurrence.month, prices);
      }
      const months = [...pricesByMonth.keys()].sort();
      const firstMonth = months[0];
      const lastMonth = months[months.length - 1];
      if (!firstMonth || !lastMonth) continue;

      const firstMedian = medianOf(pricesByMonth.get(firstMonth) ?? []);
      const lastMedian = medianOf(pricesByMonth.get(lastMonth) ?? []);
      // A single-month group has no trend to show — avoid a misleading 0%.
      const change = months.length >= 2 ? percentChange(firstMedian, lastMedian) : null;

      const chronological = [...group.occurrences].sort((a, b) =>
        a.dateKey.localeCompare(b.dateKey),
      );
      const latest = chronological[chronological.length - 1];
      if (!latest) continue;

      let displayName = latest.originalName;
      let bestCount = -1;
      for (const [casing, count] of group.casingCounts) {
        if (count > bestCount) {
          bestCount = count;
          displayName = casing;
        }
      }

      result.push({
        normalized: group.normalized,
        currency: group.currency,
        displayName,
        latestPrice: finiteOrZero(latest.unitPrice),
        change,
        purchases: group.occurrences.length,
      });
    }

    result.sort((a, b) => {
      const byChange =
        Math.abs(finiteOrZero(b.change ?? 0)) -
        Math.abs(finiteOrZero(a.change ?? 0));
      if (byChange !== 0) return byChange;
      return a.displayName.localeCompare(b.displayName);
    });

    return result.slice(0, 20);
  }, [transactions, timeZone]);

  const scannedCount = transactions?.length ?? 0;

  return (
    <ToolShell
      title={t.utilities.priceTrackerTitle}
      description={t.utilities.priceTrackerDesc}
    >
      <ToolSection>
        <Button
          type="button"
          onClick={handleAnalyze}
          isLoading={loading}
          disabled={loading}
          className="w-full sm:w-auto"
        >
          {loading ? t.utilities.analyzing : t.utilities.analyzeNow}
        </Button>
      </ToolSection>

      <ToolSection title={t.utilities.toolResultLabel}>
        {loading && !transactions ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="glass-soft rounded-xl p-3.5 flex flex-col gap-2 min-w-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex-1 flex flex-col gap-2 min-w-0">
                  <Skeleton className="h-3.5 w-36 max-w-full rounded-full" />
                  <Skeleton className="h-2.5 w-28 max-w-full rounded-full" />
                </div>
                <div className="flex gap-5 shrink-0">
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <Skeleton className="h-2.5 w-16 rounded-full" />
                    <Skeleton className="h-3.5 w-20 rounded-full" />
                  </div>
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <Skeleton className="h-2.5 w-14 rounded-full" />
                    <Skeleton className="h-3.5 w-14 rounded-full" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : !transactions ? (
          <EmptyState
            title={t.utilities.toolResultLabel}
            description={t.utilities.toolNoCandidateYet}
          />
        ) : groups.length === 0 ? (
          <EmptyState
            title={t.utilities.toolResultLabel}
            description={t.utilities.needNoData}
          />
        ) : (
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {groups.map((group) => {
              const changeLabel =
                group.change == null
                  ? formatPercent(group.change)
                  : group.change > 0
                    ? `+${formatPercent(group.change)}`
                    : formatPercent(group.change);
              return (
                <li
                  key={`${group.currency}:${group.normalized}`}
                  className="glass-soft rounded-xl p-3.5 flex flex-col gap-2 min-w-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex-1 min-w-0">
                    <div
                      className="text-sm font-bold text-foreground truncate"
                      title={group.displayName}
                    >
                      {group.displayName}
                    </div>
                    <div className="text-[11px] text-foreground-secondary">
                      {group.currency} •{" "}
                      {t.utilities.priceTrackerPurchases.replace(
                        "{count}",
                        String(group.purchases),
                      )}
                    </div>
                  </div>
                  <div className="flex gap-5 shrink-0">
                    <div className="min-w-0">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                        {t.utilities.priceTrackerLastPrice}
                      </div>
                      <div className="mt-0.5 text-sm font-bold font-mono tnum text-foreground">
                        {formatMoney(
                          finiteOrZero(group.latestPrice),
                          group.currency,
                        )}
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                        {t.utilities.priceTrackerChange}
                      </div>
                      <div className="mt-0.5 text-sm font-bold font-mono tnum text-foreground">
                        {changeLabel}
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {transactions ? (
          <div className="flex flex-col gap-1">
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.toolScannedCount.replace(
                "{count}",
                String(scannedCount),
              )}
            </p>
            {scannedCount === 5000 ? (
              <p className="text-[11px] text-foreground-secondary">
                {t.utilities.toolTruncatedWarning}
              </p>
            ) : null}
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.toolDisclaimerEstimate}
            </p>
          </div>
        ) : null}
      </ToolSection>
    </ToolShell>
  );
}
