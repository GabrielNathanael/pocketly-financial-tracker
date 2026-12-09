"use client";

import { useState } from "react";
import {
  addDays,
  differenceInCalendarDays,
  format,
  parseISO,
  subDays,
} from "date-fns";
import { id as idLocale, enUS } from "date-fns/locale";
import {
  MetricTile,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import { useLanguage } from "@/lib/i18n/language-context";
import { medianOf } from "@/lib/utilities/tool-math";
import { getItemTotal, normalizeStoredItems, parseItemsFromDescription } from "@/lib/utils/transaction-items";

const WINDOW_DAYS = 180;
const ROW_LIMIT = 5000;
const MAX_ITEMS = 30;
const DUE_WINDOW_DAYS = 14;

function localDateOf(tx: UtilityAnalysisTransaction): string {
  const parsed = parseISO(tx.transaction_date);
  return Number.isNaN(parsed.getTime()) ? "" : format(parsed, "yyyy-MM-dd");
}

function normalizeKey(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function mostFrequent(values: string[]): string {
  const counts = new Map<string, number>();
  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed) continue;
    counts.set(trimmed, (counts.get(trimmed) ?? 0) + 1);
  }
  let best = "";
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

interface NextItem {
  name: string;
  currency: string;
  typicalCost: number;
  nextDate: string;
  overdue: boolean;
}

export function NextShoppingView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const [loading, setLoading] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [scannedCount, setScannedCount] = useState(0);
  const [items, setItems] = useState<NextItem[] | null>(null);

  const dateLocale = language === "id" ? idLocale : enUS;

  const analyze = async () => {
    if (loading) return;
    setLoading(true);
    try {
      const now = new Date();
      const todayKey = format(now, "yyyy-MM-dd");
      const startDate = format(subDays(now, WINDOW_DAYS), "yyyy-MM-dd");
      const rows = await getUtilityAnalysisTransactions({
        startDate,
        endDate: todayKey,
        types: ["expense"],
        limit: ROW_LIMIT,
      });
      setScannedCount(rows.length);

      interface Group {
        currency: string;
        dates: Set<string>;
        totals: number[];
        names: string[];
      }
      const groups = new Map<string, Group>();

      for (const tx of rows) {
        const localDate = localDateOf(tx);
        if (!localDate) continue;
        const currency = tx.currency || "IDR";
        const stored = normalizeStoredItems(tx.items);
        const lines = stored.length > 0 ? stored : parseItemsFromDescription(tx.description);
        for (const item of lines) {
          const keyName = normalizeKey(item.name);
          if (!keyName) continue;
          const key = `${currency}|${keyName}`;
          let group = groups.get(key);
          if (!group) {
            group = { currency, dates: new Set<string>(), totals: [], names: [] };
            groups.set(key, group);
          }
          group.dates.add(localDate);
          group.names.push(item.name);
          const total = getItemTotal(item, currency);
          if (Number.isFinite(total) && total > 0) group.totals.push(total);
        }
      }

      const cutoff = format(
        addDays(parseISO(todayKey), DUE_WINDOW_DAYS),
        "yyyy-MM-dd",
      );
      const results: NextItem[] = [];

      for (const group of groups.values()) {
        if (group.dates.size < 3 || group.totals.length === 0) continue;
        const uniqueDates = [...group.dates].sort();
        const gaps: number[] = [];
        for (let i = 1; i < uniqueDates.length; i += 1) {
          const gap = differenceInCalendarDays(
            parseISO(uniqueDates[i]),
            parseISO(uniqueDates[i - 1]),
          );
          if (Number.isFinite(gap) && gap > 0) gaps.push(gap);
        }
        if (gaps.length === 0) continue;
        const medianGap = medianOf(gaps);
        if (!Number.isFinite(medianGap) || medianGap <= 0) continue;
        const lastDate = uniqueDates[uniqueDates.length - 1];
        const nextDate = format(
          addDays(parseISO(lastDate), Math.round(medianGap)),
          "yyyy-MM-dd",
        );
        if (nextDate > cutoff) continue;
        const typicalCost = medianOf(group.totals);
        if (!Number.isFinite(typicalCost) || typicalCost <= 0) continue;
        results.push({
          name: mostFrequent(group.names),
          currency: group.currency,
          typicalCost,
          nextDate,
          overdue: nextDate < todayKey,
        });
      }

      results.sort((a, b) =>
        a.nextDate === b.nextDate
          ? a.name.localeCompare(b.name)
          : a.nextDate.localeCompare(b.nextDate),
      );
      setItems(results.slice(0, MAX_ITEMS));
      setAnalyzed(true);
    } catch {
      setItems([]);
      setAnalyzed(true);
    } finally {
      setLoading(false);
    }
  };

  const estimatedByCurrency = new Map<string, number>();
  for (const item of items ?? []) {
    estimatedByCurrency.set(
      item.currency,
      (estimatedByCurrency.get(item.currency) ?? 0) + item.typicalCost,
    );
  }
  const estimatedEntries = [...estimatedByCurrency.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  );

  return (
    <ToolShell
      title={t.utilities.nextShoppingTitle}
      description={t.utilities.nextShoppingDesc}
    >
      <ToolSection>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            onClick={analyze}
            isLoading={loading}
            disabled={loading}
            aria-label={t.utilities.analyzeNow}
          >
            {loading ? t.utilities.analyzing : t.utilities.analyzeNow}
          </Button>
          {analyzed && !loading ? (
            <div className="flex flex-col gap-0.5 min-w-0">
              <p className="text-[11px] text-foreground-secondary">
                {t.utilities.toolScannedCount.replace(
                  "{count}",
                  String(scannedCount),
                )}
              </p>
              {scannedCount >= ROW_LIMIT ? (
                <p className="text-[11px] font-semibold text-foreground-secondary">
                  {t.utilities.toolTruncatedWarning}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </ToolSection>

      {!analyzed ? (
        <ToolSection>
          <p className="text-xs text-foreground-secondary">
            {t.utilities.toolNoCandidateYet}
          </p>
        </ToolSection>
      ) : null}

      {analyzed && items && items.length > 0 ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {estimatedEntries.map(([currency, total]) => (
              <MetricTile
                key={currency}
                label={`${t.utilities.nextShoppingEstimatedCost} (${currency})`}
                value={formatMoney(total, currency)}
              />
            ))}
          </div>

          <ToolSection>
            <ul className="flex flex-col gap-2.5">
              {items.map((item) => {
                const fmtDate = format(parseISO(item.nextDate), "d MMM yyyy", {
                  locale: dateLocale,
                });
                const dueLabel = item.overdue
                  ? t.utilities.nextShoppingOverdue.replace("{date}", fmtDate)
                  : t.utilities.nextShoppingDueIn.replace("{date}", fmtDate);
                return (
                  <li
                    key={`${item.currency}|${item.name}|${item.nextDate}`}
                    className="glass-soft rounded-xl px-3.5 py-3 flex items-start justify-between gap-3 min-w-0"
                  >
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <p className="text-sm font-bold text-foreground truncate">
                        {item.name}
                      </p>
                      <p className="text-[11px] text-foreground-secondary">
                        {dueLabel}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-0.5 shrink-0">
                      <p className="text-sm font-extrabold font-mono tnum text-foreground">
                        {formatMoney(item.typicalCost, item.currency)}
                      </p>
                      <p className="text-[11px] text-foreground-secondary">
                        {item.currency}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </ToolSection>
        </>
      ) : null}

      {analyzed && items && items.length === 0 ? (
        <EmptyState
          title={t.utilities.toolNoCandidateYet}
          description={t.utilities.nextShoppingDesc}
        />
      ) : null}
    </ToolShell>
  );
}
