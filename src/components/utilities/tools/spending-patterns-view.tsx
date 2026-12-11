"use client";

import { useMemo, useState } from "react";
import { addDays, format, parseISO, subDays } from "date-fns";
import { id as idLocale, enUS } from "date-fns/locale";
import {
  MetricTile,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import { useLanguage } from "@/lib/i18n/language-context";
import { getZonedTimeOfDay, instantToDateStringInTimeZone, zonedTodayLocalNoon } from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";

const WINDOW_DAYS = 180;
const ROW_LIMIT = 5000;
// 2024-01-01 was a Monday; used as the anchor for localized weekday names.
const MONDAY_REFERENCE = new Date(2024, 0, 1);
// Display order Mon..Sun mapped to Date#getDay() values (0 = Sunday).
const DISPLAY_GET_DAY = [1, 2, 3, 4, 5, 6, 0];
const HOUR_BUCKETS: Array<{ label: string; from: number; to: number }> = [
  { label: "00–05", from: 0, to: 5 },
  { label: "06–11", from: 6, to: 11 },
  { label: "12–17", from: 12, to: 17 },
  { label: "18–23", from: 18, to: 23 },
];

type MoneyFormatter = (value: number, currency: string) => string;

function BarRow({
  label,
  amount,
  max,
  currency,
  formatMoney,
}: {
  label: string;
  amount: number;
  max: number;
  currency: string;
  formatMoney: MoneyFormatter;
}) {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const pct =
    max > 0 && Number.isFinite(max)
      ? Math.min(100, Math.max(0, (safeAmount / max) * 100))
      : 0;
  return (
    <div className="flex items-center gap-3 min-w-0">
      <span className="w-24 sm:w-32 shrink-0 text-xs font-semibold text-foreground truncate">
        {label}
      </span>
      <div
        className="flex-1 h-2.5 bg-surface-muted border border-border rounded-full overflow-hidden min-w-0"
        aria-hidden="true"
      >
        <div
          className="h-full bg-chart-1 rounded-full"
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="w-28 sm:w-36 shrink-0 text-right text-[11px] sm:text-xs font-bold font-mono tnum text-foreground truncate">
        {formatMoney(safeAmount, currency)}
      </span>
    </div>
  );
}

function sortCurrencies(currencies: string[]): string[] {
  return [...currencies].sort((a, b) => {
    if (a === "IDR") return -1;
    if (b === "IDR") return 1;
    return a.localeCompare(b);
  });
}

export function SpendingPatternsView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const timeZone = useTimeZone();
  const [loading, setLoading] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [scannedCount, setScannedCount] = useState(0);
  const [rows, setRows] = useState<UtilityAnalysisTransaction[] | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState("IDR");

  const dateLocale = language === "id" ? idLocale : enUS;

  const analyze = async () => {
    if (loading) return;
    setLoading(true);
    try {
      const now = zonedTodayLocalNoon(timeZone);
      const startDate = format(subDays(now, WINDOW_DAYS), "yyyy-MM-dd");
      const endDate = format(now, "yyyy-MM-dd");
      const fetched = await getUtilityAnalysisTransactions({
        startDate,
        endDate,
        types: ["expense"],
        limit: ROW_LIMIT,
      });
      setScannedCount(fetched.length);
      setRows(fetched);

      const present = new Set<string>();
      for (const tx of fetched) {
        const parsed = parseISO(tx.transaction_date);
        if (Number.isNaN(parsed.getTime())) continue;
        if (!Number.isFinite(tx.amount) || !(tx.amount > 0)) continue;
        present.add(tx.currency || "IDR");
      }
      const currencies = sortCurrencies([...present]);
      setSelectedCurrency((prev) =>
        currencies.includes(prev)
          ? prev
          : currencies.includes("IDR")
            ? "IDR"
            : (currencies[0] ?? "IDR"),
      );
      setAnalyzed(true);
    } catch {
      setRows([]);
      setAnalyzed(true);
    } finally {
      setLoading(false);
    }
  };

  const currencies = useMemo(() => {
    if (!rows) return [];
    const present = new Set<string>();
    for (const tx of rows) {
      const parsed = parseISO(tx.transaction_date);
      if (Number.isNaN(parsed.getTime())) continue;
      if (!Number.isFinite(tx.amount) || !(tx.amount > 0)) continue;
      present.add(tx.currency || "IDR");
    }
    return sortCurrencies([...present]);
  }, [rows]);

  const effectiveCurrency =
    currencies.length > 0 && !currencies.includes(selectedCurrency)
      ? (currencies[0] ?? "IDR")
      : selectedCurrency;

  const weekdayNames = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) =>
        format(addDays(MONDAY_REFERENCE, i), "EEEE", { locale: dateLocale }),
      ),
    [dateLocale],
  );

  const derived = useMemo(() => {
    const weekdayTotals = [0, 0, 0, 0, 0, 0, 0]; // indexed by getDay()
    const weekdayCounts = [0, 0, 0, 0, 0, 0, 0];
    const hourTotals = [0, 0, 0, 0];
    let weekdayTotal = 0;
    let weekdayCount = 0;
    let weekendTotal = 0;
    let weekendCount = 0;
    let count = 0;

    for (const tx of rows ?? []) {
      if ((tx.currency || "IDR") !== effectiveCurrency) continue;
      if (!Number.isFinite(tx.amount) || !(tx.amount > 0)) continue;
      const parsed = parseISO(tx.transaction_date);
      if (Number.isNaN(parsed.getTime())) continue;
      const amount = tx.amount;
      const day = parseISO(instantToDateStringInTimeZone(tx.transaction_date, timeZone)).getDay();
      weekdayTotals[day] = (weekdayTotals[day] ?? 0) + amount;
      weekdayCounts[day] = (weekdayCounts[day] ?? 0) + 1;
      count += 1;

      if (day === 0 || day === 6) {
        weekendTotal += amount;
        weekendCount += 1;
      } else {
        weekdayTotal += amount;
        weekdayCount += 1;
      }

      const hour = getZonedTimeOfDay(parsed, timeZone).hours;
      const bucketIndex =
        hour <= 5 ? 0 : hour <= 11 ? 1 : hour <= 17 ? 2 : 3;
      hourTotals[bucketIndex] = (hourTotals[bucketIndex] ?? 0) + amount;
    }

    const weekdayMax = Math.max(0, ...weekdayTotals);
    const hourMax = Math.max(0, ...hourTotals);

    let topDayIndex: number | null = null;
    let topDayTotal = 0;
    DISPLAY_GET_DAY.forEach((getDay, displayIndex) => {
      const total = weekdayTotals[getDay] ?? 0;
      if (total > topDayTotal) {
        topDayTotal = total;
        topDayIndex = displayIndex;
      }
    });

    return {
      weekdayTotals,
      hourTotals,
      weekdayMax,
      hourMax,
      weekdayTotal,
      weekdayCount,
      weekendTotal,
      weekendCount,
      count,
      topDayIndex,
      topDayTotal,
    };
  }, [rows, effectiveCurrency, timeZone]);

  const isFirstLoading = loading && !analyzed;

  const hasData = analyzed && derived.count > 0;

  return (
    <ToolShell
      title={t.utilities.spendingPatternsTitle}
      description={t.utilities.spendingPatternsDesc}
    >
      <ToolSection>
        <div className="flex flex-wrap items-end gap-3">
          <Button
            onClick={analyze}
            isLoading={loading}
            disabled={loading}
            aria-label={t.utilities.analyzeNow}
          >
            {loading ? t.utilities.analyzing : t.utilities.analyzeNow}
          </Button>
          {analyzed && currencies.length > 0 ? (
            <ToolSelect
              label={t.utilities.toolCurrencyLabel}
              value={effectiveCurrency}
              onChange={setSelectedCurrency}
              options={currencies.map((code) => ({ value: code, label: code }))}
              className="w-40"
            />
          ) : null}
          {analyzed && !loading ? (
            <div className="flex flex-col gap-0.5 min-w-0">
              <p className="text-[11px] text-foreground-secondary">
                {t.utilities.toolScannedCount.replace(
                  "{count}",
                  String(scannedCount),
                )}
              </p>
              {scannedCount === ROW_LIMIT ? (
                <p className="text-[11px] font-semibold text-foreground-secondary">
                  {t.utilities.toolTruncatedWarning}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </ToolSection>

      {isFirstLoading ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="glass-soft rounded-xl p-3.5 min-w-0 flex flex-col gap-2"
              >
                <Skeleton className="h-2.5 w-24 max-w-full rounded-full" />
                <Skeleton className="h-4 w-32 max-w-full rounded-full" />
                <Skeleton className="h-2.5 w-20 max-w-full rounded-full" />
              </div>
            ))}
          </div>

          <ToolSection>
            <Skeleton className="h-3 w-28 rounded-full" />
            <div className="flex flex-col gap-2.5">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="flex items-center gap-3 min-w-0">
                  <Skeleton className="h-3 w-24 sm:w-32 shrink-0 rounded-full" />
                  <Skeleton className="flex-1 h-2.5 min-w-0 rounded-full" />
                  <span className="w-28 sm:w-36 shrink-0 flex justify-end">
                    <Skeleton className="h-3 w-20 max-w-full rounded-full" />
                  </span>
                </div>
              ))}
            </div>
          </ToolSection>
        </>
      ) : !analyzed ? (
        <ToolSection>
          <p className="text-xs text-foreground-secondary">
            {t.utilities.toolNoCandidateYet}
          </p>
        </ToolSection>
      ) : hasData ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <MetricTile
              label={t.utilities.spendingPatternsWeekday}
              value={formatMoney(derived.weekdayTotal, effectiveCurrency)}
              sublabel={t.utilities.purchasesCount.replace(
                "{count}",
                String(derived.weekdayCount),
              )}
            />
            <MetricTile
              label={t.utilities.spendingPatternsWeekend}
              value={formatMoney(derived.weekendTotal, effectiveCurrency)}
              sublabel={t.utilities.purchasesCount.replace(
                "{count}",
                String(derived.weekendCount),
              )}
            />
            <MetricTile
              label={t.utilities.spendingPatternsTopDay}
              value={
                derived.topDayIndex !== null
                  ? (weekdayNames[derived.topDayIndex] ?? "-")
                  : "-"
              }
              sublabel={formatMoney(derived.topDayTotal, effectiveCurrency)}
            />
          </div>

          <ToolSection title={t.utilities.spendingPatternsByDay}>
            <div className="flex flex-col gap-2.5">
              {DISPLAY_GET_DAY.map((getDay, displayIndex) => (
                <BarRow
                  key={getDay}
                  label={weekdayNames[displayIndex] ?? "-"}
                  amount={derived.weekdayTotals[getDay] ?? 0}
                  max={derived.weekdayMax}
                  currency={effectiveCurrency}
                  formatMoney={formatMoney}
                />
              ))}
            </div>
          </ToolSection>

          <ToolSection title={t.utilities.spendingPatternsByHour}>
            <div className="flex flex-col gap-2.5">
              {HOUR_BUCKETS.map((bucket, index) => (
                <BarRow
                  key={bucket.label}
                  label={bucket.label}
                  amount={derived.hourTotals[index] ?? 0}
                  max={derived.hourMax}
                  currency={effectiveCurrency}
                  formatMoney={formatMoney}
                />
              ))}
            </div>
          </ToolSection>
        </>
      ) : (
        <EmptyState
          title={t.utilities.toolNoCandidateYet}
          description={t.utilities.spendingPatternsDesc}
        />
      )}
    </ToolShell>
  );
}
