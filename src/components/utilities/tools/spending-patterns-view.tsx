"use client";

import { useMemo, useState } from "react";
import { addDays, format, parseISO, subDays } from "date-fns";
import { id as idLocale, enUS } from "date-fns/locale";
import { ChevronDown } from "lucide-react";
import {
  InfoPopover,
  MetricTile,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { Mascot } from "@/components/ui/mascot";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import { useLanguage } from "@/lib/i18n/language-context";
import {
  formatInstantInTimeZone,
  getZonedTimeOfDay,
  instantToDateStringInTimeZone,
  zonedTodayLocalNoon,
} from "@/lib/utils/date";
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
  secondaryLabel,
  amount,
  max,
  currency,
  formatMoney,
  countText,
  shareText,
  isWeekend = false,
}: {
  label: string;
  secondaryLabel?: string;
  amount: number;
  max: number;
  currency: string;
  formatMoney: MoneyFormatter;
  countText: string;
  shareText: string;
  isWeekend?: boolean;
}) {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const pct =
    max > 0 && Number.isFinite(max)
      ? Math.min(100, Math.max(0, (safeAmount / max) * 100))
      : 0;
  const isPeak =
    max > 0 && Number.isFinite(max) && safeAmount > 0 && safeAmount >= max;
  const fillClassName = isPeak
    ? "bg-chart-1"
    : isWeekend
      ? "bg-chart-2"
      : "bg-foreground/25";
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-0.5 min-w-0">
        <div className="flex flex-col gap-0.5 min-w-0 flex-1">
          <span className="text-xs font-semibold text-foreground break-words min-w-0">
            {label}
            {secondaryLabel ? (
              <span className="ml-1.5 text-[11px] font-medium text-foreground-secondary break-words">
                {secondaryLabel}
              </span>
            ) : null}
          </span>
          <span className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[11px] text-foreground-secondary">
            <span>{countText}</span>
            <span>{shareText}</span>
          </span>
        </div>
        <span className="ml-auto min-w-0 break-words text-right text-[11px] sm:text-xs font-bold font-mono tnum text-foreground">
          {formatMoney(safeAmount, currency)}
        </span>
      </div>
      <div
        className="h-2.5 w-full bg-muted rounded-full overflow-hidden"
        aria-hidden="true"
      >
        <div
          className={`h-full rounded-full ${fillClassName}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function BarRowSkeleton() {
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <div className="flex items-start justify-between gap-3 min-w-0">
        <div className="flex flex-col gap-1 min-w-0">
          <Skeleton className="h-3 w-24 max-w-full rounded-full" />
          <Skeleton className="h-2.5 w-16 max-w-full rounded-full" />
        </div>
        <Skeleton className="h-3 w-20 max-w-full min-w-0 rounded-full" />
      </div>
      <Skeleton className="h-2.5 w-full rounded-full" />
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
  const [loadFailed, setLoadFailed] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [analyzedAt, setAnalyzedAt] = useState<Date | null>(null);
  const [scannedCount, setScannedCount] = useState(0);
  const [rows, setRows] = useState<UtilityAnalysisTransaction[] | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState("IDR");

  const dateLocale = language === "id" ? idLocale : enUS;

  const analyze = async () => {
    if (loading) return;
    setLoading(true);
    setLoadFailed(false);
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
      setAnalyzedAt(new Date());
      setAnalyzed(true);
    } catch {
      setLoadFailed(true);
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

  const currencySelectOptions =
    currencies.length > 0
      ? currencies.map((code) => ({ value: code, label: code }))
      : [{ value: selectedCurrency, label: selectedCurrency }];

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
    const hourCounts = [0, 0, 0, 0];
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
      hourCounts[bucketIndex] = (hourCounts[bucketIndex] ?? 0) + 1;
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

    // Calendar weekday/weekend day counts over the analyzed window (the
    // same start/end used for fetching) for per-day averages; the
    // weekdayCount/weekendCount above are transaction counts, not days.
    const windowEnd = zonedTodayLocalNoon(timeZone);
    const windowStart = subDays(windowEnd, WINDOW_DAYS);
    let weekdayDayCount = 0;
    let weekendDayCount = 0;
    for (let i = 0; i <= WINDOW_DAYS; i += 1) {
      const day = addDays(windowStart, i).getDay();
      if (day === 0 || day === 6) {
        weekendDayCount += 1;
      } else {
        weekdayDayCount += 1;
      }
    }

    return {
      weekdayTotals,
      weekdayCounts,
      hourTotals,
      hourCounts,
      weekdayMax,
      hourMax,
      weekdayTotal,
      weekdayCount,
      weekendTotal,
      weekendCount,
      weekdayDayCount,
      weekendDayCount,
      count,
      topDayIndex,
      topDayTotal,
    };
  }, [rows, effectiveCurrency, timeZone]);

  const weekdayAvgPerDay =
    derived.weekdayDayCount > 0
      ? derived.weekdayTotal / derived.weekdayDayCount
      : 0;
  const weekendAvgPerDay =
    derived.weekendDayCount > 0
      ? derived.weekendTotal / derived.weekendDayCount
      : 0;

  const percentFormatter = useMemo(
    () =>
      new Intl.NumberFormat(language === "id" ? "id-ID" : "en-US", {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      }),
    [language],
  );

  let insightText: string = t.utilities.patternsEven;
  const lowerAvgPerDay = Math.min(weekdayAvgPerDay, weekendAvgPerDay);
  const higherAvgPerDay = Math.max(weekdayAvgPerDay, weekendAvgPerDay);
  if (higherAvgPerDay > lowerAvgPerDay) {
    const pctValue =
      lowerAvgPerDay > 0
        ? ((higherAvgPerDay - lowerAvgPerDay) / lowerAvgPerDay) * 100
        : 100;
    if (pctValue >= 1) {
      const pctText = percentFormatter.format(pctValue);
      insightText =
        weekendAvgPerDay > weekdayAvgPerDay
          ? t.utilities.patternsWeekendHigher.replace("{pct}", pctText)
          : t.utilities.patternsWeekdayHigher.replace("{pct}", pctText);
    }
  }

  const analyzedAtLabel = useMemo(() => {
    if (!analyzedAt) return null;
    return t.utilities.analyzedAt.replace(
      "{time}",
      formatInstantInTimeZone(
        analyzedAt,
        timeZone,
        {
          day: "numeric",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        },
        language === "id" ? "id-ID" : "en-US",
      ),
    );
  }, [analyzedAt, timeZone, language, t]);

  const hourLabels = [
    t.utilities.patternsHourDawn,
    t.utilities.patternsHourMorning,
    t.utilities.patternsHourAfternoon,
    t.utilities.patternsHourNight,
  ];

  const resultsClassName = loading
    ? "flex flex-col gap-4 border-t border-border pt-4 min-w-0 opacity-50 pointer-events-none transition-opacity"
    : "flex flex-col gap-4 border-t border-border pt-4 min-w-0";

  const isFirstLoading = loading && !analyzed;

  const hasData = analyzed && derived.count > 0;

  return (
    <ToolShell
      title={t.utilities.spendingPatternsTitle}
      description={t.utilities.spendingPatternsDesc}
    >
      <ToolSection>
        <div className="flex flex-wrap items-end gap-3 min-w-0">
          <Button
            onClick={analyze}
            isLoading={loading}
            disabled={loading}
            aria-label={
              loading
                ? t.utilities.analyzing
                : analyzed
                  ? t.utilities.analyzeAgain
                  : t.utilities.analyzeNow
            }
          >
            {loading
              ? t.utilities.analyzing
              : analyzed
                ? t.utilities.analyzeAgain
                : t.utilities.analyzeNow}
          </Button>
          <div
            inert={!analyzed}
            className={
              analyzed
                ? "h-[68px] min-w-0 flex-1 sm:w-40 sm:flex-none"
                : "h-[68px] min-w-0 flex-1 opacity-50 pointer-events-none sm:w-40 sm:flex-none"
            }
          >
            <ToolSelect
              label={t.utilities.toolCurrencyLabel}
              info={t.utilities.patternsCurrencyInfo}
              value={effectiveCurrency}
              onChange={setSelectedCurrency}
              options={currencySelectOptions}
              className="w-full"
            />
          </div>
          {analyzed && !loading ? (
            <div className="flex flex-col gap-0.5 min-w-0">
              {analyzedAtLabel ? (
                <p className="text-[11px] text-foreground-secondary">
                  {analyzedAtLabel}
                </p>
              ) : null}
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
        {!analyzed && !loading ? (
          <p className="text-[11px] text-foreground-secondary">
            {t.utilities.patternsScope}
          </p>
        ) : null}
        {loadFailed ? (
          <div className="flex items-center gap-2.5 min-w-0">
            <Mascot mood="worried" interactive={false} showTip={false} className="w-10 h-10 shrink-0" />
            <p className="text-xs font-bold break-words text-destructive min-w-0 flex-1">
              {t.utilities.toolLoadFailed}
            </p>
          </div>
        ) : null}

      {isFirstLoading ? (
        <div className="flex flex-col gap-4 border-t border-border pt-4 min-w-0">
          <div className="glass-soft rounded-xl p-4 min-w-0 flex flex-col gap-2">
            <Skeleton className="h-3.5 w-64 max-w-full rounded-full" />
            <Skeleton className="h-3.5 w-48 max-w-full rounded-full" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="glass-soft rounded-xl p-3.5 min-w-0 flex flex-col gap-2"
              >
                <Skeleton className="h-2.5 w-24 max-w-full rounded-full" />
                <Skeleton className="h-4 w-32 max-w-full rounded-full" />
                <Skeleton className="h-2.5 w-20 max-w-full rounded-full" />
                {i < 3 ? (
                  <Skeleton className="h-2.5 w-28 max-w-full rounded-full" />
                ) : null}
              </div>
            ))}
          </div>

          <div className="flex flex-col gap-3 border-t border-border pt-4 min-w-0">
            <Skeleton className="h-3.5 w-28 rounded-full" />
            <div className="flex flex-col gap-3">
              {[1, 2, 3, 4, 5, 6, 7].map((i) => (
                <BarRowSkeleton key={i} />
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-3 border-t border-border pt-4 min-w-0">
            <Skeleton className="h-3.5 w-28 rounded-full" />
            <div className="flex flex-col gap-3">
              {[1, 2, 3, 4].map((i) => (
                <BarRowSkeleton key={i} />
              ))}
            </div>
          </div>
        </div>
      ) : !analyzed ? (
        <div className="flex flex-col gap-4 border-t border-border pt-4 min-w-0">
          <p className="text-xs text-foreground-secondary">
            {t.utilities.toolNoCandidateYet}
          </p>
        </div>
      ) : (
        <div className={resultsClassName}>
          {hasData ? (
            <>
              <div className="glass-soft rounded-xl p-4 font-bold min-w-0">
                <p className="flex flex-wrap items-center gap-x-1.5 text-sm leading-relaxed text-foreground min-w-0">
                  <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                    {insightText}
                  </span>
                  <InfoPopover text={t.utilities.patternsInsightInfo} />
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="glass-soft rounded-xl p-3.5 min-w-0">
                  <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                    <span className="min-w-0 break-words">
                      {t.utilities.spendingPatternsWeekday}
                    </span>
                    <InfoPopover
                      text={t.utilities.patternsWeekdayAvgInfo}
                    />
                  </div>
                  <div
                    title={formatMoney(
                      derived.weekdayTotal,
                      effectiveCurrency,
                    )}
                    className="mt-1 min-w-0 break-words text-base font-extrabold tracking-tight text-foreground"
                  >
                    {formatMoney(derived.weekdayTotal, effectiveCurrency)}
                  </div>
                  <span className="mt-0.5 block min-w-0 break-words text-[11px] text-foreground-secondary">
                    {t.utilities.purchasesCount.replace(
                      "{count}",
                      String(derived.weekdayCount),
                    )}
                  </span>
                  <span className="block min-w-0 break-words text-[11px] text-foreground-secondary">
                    {`${t.utilities.avgPerDayLabel}: ${formatMoney(
                      weekdayAvgPerDay,
                      effectiveCurrency,
                    )}`}
                  </span>
                </div>
                <div className="glass-soft rounded-xl p-3.5 min-w-0">
                  <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                    <span className="min-w-0 break-words">
                      {t.utilities.spendingPatternsWeekend}
                    </span>
                    <InfoPopover
                      text={t.utilities.patternsWeekendAvgInfo}
                    />
                  </div>
                  <div
                    title={formatMoney(
                      derived.weekendTotal,
                      effectiveCurrency,
                    )}
                    className="mt-1 min-w-0 break-words text-base font-extrabold tracking-tight text-foreground"
                  >
                    {formatMoney(derived.weekendTotal, effectiveCurrency)}
                  </div>
                  <span className="mt-0.5 block min-w-0 break-words text-[11px] text-foreground-secondary">
                    {t.utilities.purchasesCount.replace(
                      "{count}",
                      String(derived.weekendCount),
                    )}
                  </span>
                  <span className="block min-w-0 break-words text-[11px] text-foreground-secondary">
                    {`${t.utilities.avgPerDayLabel}: ${formatMoney(
                      weekendAvgPerDay,
                      effectiveCurrency,
                    )}`}
                  </span>
                </div>
                <MetricTile
                  label={t.utilities.spendingPatternsTopDay}
                  info={t.utilities.patternsTopDayInfo}
                  value={
                    derived.topDayIndex !== null
                      ? (weekdayNames[derived.topDayIndex] ?? "-")
                      : "-"
                  }
                  sublabel={formatMoney(
                    derived.topDayTotal,
                    effectiveCurrency,
                  )}
                />
              </div>

              <div className="flex flex-col gap-3 border-t border-border pt-4 min-w-0">
                <div className="flex items-center gap-1 min-w-0">
                  <h3 className="text-sm font-bold text-foreground">
                    {t.utilities.patternsByDayHeading}
                  </h3>
                  <InfoPopover text={t.utilities.patternsByDayInfo} />
                </div>
                <div className="flex flex-col gap-3">
                  {DISPLAY_GET_DAY.map((getDay, displayIndex) => {
                    const dayCount = derived.weekdayCounts[getDay] ?? 0;
                    return (
                      <BarRow
                        key={getDay}
                        label={weekdayNames[displayIndex] ?? "-"}
                        amount={derived.weekdayTotals[getDay] ?? 0}
                        max={derived.weekdayMax}
                        currency={effectiveCurrency}
                        formatMoney={formatMoney}
                        countText={t.utilities.purchasesCount.replace(
                          "{count}",
                          String(dayCount),
                        )}
                        shareText={`${percentFormatter.format(
                          derived.count > 0
                            ? (dayCount / derived.count) * 100
                            : 0,
                        )}%`}
                        isWeekend={getDay === 0 || getDay === 6}
                      />
                    );
                  })}
                </div>
              </div>

              <details className="group flex flex-col gap-3 border-t border-border pt-4 min-w-0">
                <summary className="cursor-pointer flex items-center justify-between gap-2 text-sm font-bold text-foreground list-none [&::-webkit-details-marker]:hidden">
                  <span className="flex items-center gap-1 min-w-0">
                    <span className="min-w-0 break-words">
                      {t.utilities.patternsByHourHeading}
                    </span>
                    <InfoPopover text={t.utilities.patternsByHourInfo} />
                  </span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-foreground-secondary transition-transform group-open:rotate-180" />
                </summary>
                <div className="flex flex-col gap-3">
                  {HOUR_BUCKETS.map((bucket, index) => {
                    const hourCount = derived.hourCounts[index] ?? 0;
                    return (
                      <BarRow
                        key={bucket.label}
                        label={hourLabels[index] ?? bucket.label}
                        secondaryLabel={`(${bucket.label})`}
                        amount={derived.hourTotals[index] ?? 0}
                        max={derived.hourMax}
                        currency={effectiveCurrency}
                        formatMoney={formatMoney}
                        countText={t.utilities.purchasesCount.replace(
                          "{count}",
                          String(hourCount),
                        )}
                        shareText={`${percentFormatter.format(
                          derived.count > 0
                            ? (hourCount / derived.count) * 100
                            : 0,
                        )}%`}
                      />
                    );
                  })}
                </div>
              </details>
            </>
          ) : (
            <EmptyState
              mascot="shrug"
              title={t.utilities.patternsEmptyTitle}
              description={t.utilities.patternsEmptyDesc}
            />
          )}
        </div>
      )}
      </ToolSection>
    </ToolShell>
  );
}
