"use client";

import { useMemo, useState } from "react";
import { format, parseISO, subDays } from "date-fns";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import { useLanguage } from "@/lib/i18n/language-context";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import {
  CurrencySelect,
  FieldLabel,
  MetricTile,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { usePersistentState } from "../use-persistent-state";
import { getCurrencyPickerOptions } from "@/lib/constants/currencies";
import { cn } from "@/lib/utils/cn";
import {
  formatInstantInTimeZone,
  instantToDateStringInTimeZone,
  zonedTodayLocalNoon,
} from "@/lib/utils/date";
import { getCurrencyMinorUnit, roundMoney } from "@/lib/utils/currency";

const WINDOW_DAYS = 90;
const ROW_LIMIT = 5000;

const ZERO_MINOR_INCREMENTS = [1000, 5000, 10000, 25000, 50000];
const DECIMAL_INCREMENTS = [0.1, 0.25, 0.5, 1, 5];

/** Increments depend on the currency's minor unit (0-decimal like IDR vs 2-decimal). */
function incrementsFor(currency: string): number[] {
  return getCurrencyMinorUnit(currency) === 0
    ? ZERO_MINOR_INCREMENTS
    : DECIMAL_INCREMENTS;
}

/** Currencies present in the data, IDR first, then alphabetical. */
function orderCurrencies(currencies: string[]): string[] {
  return [...currencies].sort((a, b) => {
    if (a === "IDR") return -1;
    if (b === "IDR") return 1;
    return a.localeCompare(b);
  });
}

interface RoundupExample {
  amount: number;
  description: string | null;
  dateKey: string;
  roundupAmount: number;
}

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

export function RoundupSavingsView() {
  const { t, language } = useLanguage();
  const timeZone = useTimeZone();
  const formatMoney = useUtilityMoney();
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [rows, setRows] = useState<UtilityAnalysisTransaction[] | null>(null);
  const [analyzedAt, setAnalyzedAt] = useState<Date | null>(null);
  const [selectedCurrency, setSelectedCurrency] = usePersistentState<string>(
    "roundup-savings-currency",
    "IDR",
  );
  const [increment, setIncrement] = usePersistentState<number>(
    "roundup-savings-increment",
    1000,
  );

  const handleAnalyze = async () => {
    if (loading) return;
    setLoading(true);
    setLoadFailed(false);
    try {
      const today = zonedTodayLocalNoon(timeZone);
      const fetched = await getUtilityAnalysisTransactions({
        startDate: format(subDays(today, WINDOW_DAYS), "yyyy-MM-dd"),
        endDate: format(today, "yyyy-MM-dd"),
        types: ["expense"],
        limit: ROW_LIMIT,
      });
      const currencies = orderCurrencies([
        ...new Set(
          fetched
            .filter((tx) => Number.isFinite(tx.amount) && tx.amount > 0)
            .map((tx) => tx.currency || "IDR"),
        ),
      ]);
      const chosenCurrency = currencies.includes(selectedCurrency)
        ? selectedCurrency
        : (currencies[0] ?? selectedCurrency);
      setSelectedCurrency(chosenCurrency);
      const options = incrementsFor(chosenCurrency);
      if (!options.includes(increment)) {
        setIncrement(options[0] ?? 1000);
      }
      setRows(fetched);
      setAnalyzedAt(new Date());
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };

  const handleCurrencyChange = (nextCurrency: string) => {
    setSelectedCurrency(nextCurrency);
    const options = incrementsFor(nextCurrency);
    if (!options.includes(increment)) {
      setIncrement(options[0] ?? 1000);
    }
  };

  const currencyOptions = useMemo(
    () =>
      orderCurrencies([
        ...new Set(
          (rows ?? [])
            .filter((tx) => Number.isFinite(tx.amount) && tx.amount > 0)
            .map((tx) => tx.currency || "IDR"),
        ),
      ]),
    [rows],
  );

  const incrementOptions = useMemo(
    () => incrementsFor(selectedCurrency),
    [selectedCurrency],
  );

  const stats = useMemo(() => {
    const safeIncrement =
      incrementOptions.find((value) => value === increment) ??
      incrementOptions[0] ??
      0;
    let rawTotal = 0;
    let count = 0;
    const examples: RoundupExample[] = [];
    if (rows && safeIncrement > 0) {
      for (const tx of rows) {
        if ((tx.currency || "IDR") !== selectedCurrency) continue;
        const amount = tx.amount;
        if (!Number.isFinite(amount) || !(amount > 0)) continue;
        const roundup = roundMoney(
          Math.max(0, Math.ceil(amount / safeIncrement) * safeIncrement - amount),
          selectedCurrency,
        );
        rawTotal += roundup;
        if (roundup > 0) {
          count += 1;
          if (examples.length < 3) {
            examples.push({
              amount,
              description: tx.description,
              dateKey: instantToDateStringInTimeZone(
                tx.transaction_date,
                timeZone,
              ),
              roundupAmount: roundup,
            });
          }
        }
      }
    }
    const saved90 = roundMoney(finiteOrZero(rawTotal), selectedCurrency);
    const projectedYear = roundMoney(
      finiteOrZero(saved90 * (365 / WINDOW_DAYS)),
      selectedCurrency,
    );
    const average =
      count > 0
        ? roundMoney(finiteOrZero(rawTotal / count), selectedCurrency)
        : 0;
    const avgMonthly = roundMoney(
      finiteOrZero(projectedYear / 12),
      selectedCurrency,
    );
    return {
      saved90,
      projectedYear,
      count,
      average,
      avgMonthly,
      safeIncrement,
      examples,
    };
  }, [rows, selectedCurrency, increment, incrementOptions, timeZone]);

  const scannedCount = rows?.length ?? 0;
  const hasData = rows !== null && currencyOptions.length > 0;
  const fmt = (value: number) =>
    formatMoney(finiteOrZero(value), selectedCurrency);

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

  const formatCalendarDate = (dateKey: string) => {
    // dateKey is a calendar date (yyyy-MM-dd) in the effective zone. Parse
    // it as UTC midnight so formatting in UTC cannot shift the day on
    // UTC+/- devices (parseISO alone would use local midnight).
    const parsed = parseISO(`${dateKey}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime())) return dateKey;
    return formatInstantInTimeZone(
      parsed,
      "UTC",
      { day: "numeric", month: "short", year: "numeric" },
      language === "id" ? "id-ID" : "en-US",
    );
  };

  const analyzeButtonLabel = loading
    ? t.utilities.analyzing
    : rows !== null
      ? t.utilities.analyzeAgain
      : t.utilities.analyzeNow;

  const resultsClassName = loading
    ? "flex flex-col gap-4 opacity-50 pointer-events-none transition-opacity"
    : "flex flex-col gap-4";

  return (
    <ToolShell
      title={t.utilities.roundupSavingsTitle}
      description={t.utilities.roundupSavingsDesc}
    >
      <ToolSection>
        <div className="flex flex-col gap-3">
          <div
            inert={loading}
            className="flex min-h-[68px] min-w-0 flex-col gap-3 sm:flex-row sm:items-start"
          >
            <div className="h-[68px] w-full min-w-0 sm:max-w-56 sm:flex-1">
              <CurrencySelect
                label={t.utilities.toolCurrencyLabel}
                info={t.utilities.roundupSavingsCurrencyInfo}
                value={selectedCurrency}
                onChange={handleCurrencyChange}
                options={
                  currencyOptions.length > 0
                    ? currencyOptions
                    : getCurrencyPickerOptions().map((c) => c.code)
                }
                className="w-full"
              />
            </div>
            <div className="flex min-h-[68px] flex-col gap-1.5 min-w-0 w-full sm:flex-1">
              <FieldLabel
                info={t.utilities.roundupSavingsIncrementInfo}
              >
                {t.utilities.roundupSavingsIncrement}
              </FieldLabel>
              <div
                role="group"
                aria-label={t.utilities.roundupSavingsIncrement}
                className="flex flex-wrap gap-1.5"
              >
                {incrementOptions.map((value) => {
                  const isActive = stats.safeIncrement === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setIncrement(value)}
                      className={cn(
                        "max-w-full cursor-pointer break-words whitespace-normal rounded-full border px-3 py-1.5 font-mono tnum text-[11px] font-bold transition-colors",
                        isActive
                          ? "border-border-strong bg-surface text-foreground"
                          : "glass-soft border-transparent text-foreground-secondary hover:text-foreground",
                      )}
                    >
                      {formatMoney(
                        roundMoney(value, selectedCurrency),
                        selectedCurrency,
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          <div>
            <Button
              type="button"
              onClick={handleAnalyze}
              isLoading={loading}
              disabled={loading}
              aria-label={analyzeButtonLabel}
              className="w-full sm:w-auto"
            >
              {analyzeButtonLabel}
            </Button>
          </div>
          {loadFailed ? (
            <p className="text-xs font-bold text-destructive">
              {t.utilities.toolLoadFailed}
            </p>
          ) : null}
        </div>
      <div className="flex flex-col gap-4 border-t border-border pt-4">
        <h2 className="text-sm font-bold text-foreground">
          {t.utilities.toolResultLabel}
        </h2>
        {loading && rows === null ? (
          <div className="flex flex-col gap-2">
            <div className="glass-soft rounded-xl p-5 min-w-0 flex flex-col gap-2">
              <Skeleton className="h-2.5 w-24 max-w-full rounded-full" />
              <Skeleton className="h-7 w-44 max-w-full rounded-full" />
              <Skeleton className="h-2.5 w-32 max-w-full rounded-full" />
            </div>
            <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="glass-soft rounded-xl p-3.5 min-w-0">
                  <div className="flex flex-col gap-1.5">
                    <Skeleton className="h-2.5 w-20 max-w-full rounded-full" />
                    <Skeleton className="h-4 w-24 max-w-full rounded-full" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : rows === null ? (
          <EmptyState
            title={t.utilities.toolResultLabel}
            description={t.utilities.toolNoCandidateYet}
          />
        ) : !hasData ? (
          <EmptyState
            mascot="shrug"
            title={t.utilities.toolResultLabel}
            description={t.utilities.needNoData}
          />
        ) : (
          <div className={resultsClassName}>
            <MetricTile
              size="hero"
              label={t.utilities.roundupSavingsProjectedYear}
              info={t.utilities.roundupSavingsProjectedYearInfo}
              value={fmt(stats.projectedYear)}
              sublabel={t.utilities.roundupSavingsTotal90Amount.replace(
                "{amount}",
                fmt(stats.saved90),
              )}
            />
            <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
              <MetricTile
                label={t.utilities.roundupSavingsTotal90}
                value={fmt(stats.saved90)}
              />
              <MetricTile
                label={t.utilities.roundupSavingsAvgPerMonth}
                value={fmt(stats.avgMonthly)}
              />
              <MetricTile
                label={t.utilities.roundupSavingsAvgPerTx}
                value={fmt(stats.average)}
              />
              <MetricTile
                label={t.reports.transactionCount}
                value={t.utilities.roundupSavingsRoundedCount.replace(
                  "{count}",
                  String(stats.count),
                )}
              />
            </div>
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.toolDisclaimerEstimate}
            </p>
            {stats.examples.length > 0 ? (
              <div className="flex flex-col gap-2 border-t border-border pt-4">
                <FieldLabel
                  info={t.utilities.roundupSavingsExamplesInfo}
                >
                  {t.utilities.roundupSavingsExamples}
                </FieldLabel>
                <ul className="flex flex-col gap-2">
                  {stats.examples.map((example, index) => (
                    <li
                      key={`${example.dateKey}-${index}`}
                      className="glass-soft flex min-w-0 flex-col gap-1.5 rounded-xl px-3.5 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-3"
                    >
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="line-clamp-2 break-words text-xs font-semibold text-foreground">
                          {example.description?.trim() || "-"}
                        </span>
                        <span className="text-[11px] text-foreground-secondary">
                          {formatCalendarDate(example.dateKey)}
                        </span>
                      </div>
                      <div className="flex min-w-0 flex-row flex-wrap items-center gap-x-2 gap-y-0.5 sm:flex-col sm:items-end sm:gap-x-0 sm:shrink-0">
                        <span className="min-w-0 break-words font-mono tnum text-sm font-bold text-foreground">
                          {fmt(example.amount)}
                        </span>
                        <span className="min-w-0 break-words font-mono tnum text-[11px] font-bold text-foreground-secondary">
                          +{fmt(example.roundupAmount)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        )}
        {rows !== null ? (
          <div className="flex flex-col gap-1">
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
              <p className="text-[11px] text-foreground-secondary">
                {t.utilities.toolTruncatedWarning}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
      </ToolSection>
    </ToolShell>
  );
}
