"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { differenceInCalendarDays, format, parseISO, subDays } from "date-fns";
import { getAccounts } from "@/actions/accounts";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import { averageMonthlyNeed } from "@/lib/utilities/emergency-fund";
import { useLanguage } from "@/lib/i18n/language-context";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Mascot } from "@/components/ui/mascot";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import { Skeleton } from "@/components/ui/skeleton";
import {
  FieldLabel,
  MetricTile,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { usePersistentState } from "../use-persistent-state";
import {
  formatInstantInTimeZone,
  instantToDateStringInTimeZone,
  zonedTodayLocalNoon,
} from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";

const LIQUID_ACCOUNT_TYPES = new Set(["bank", "cash", "ewallet"]);
const TARGET_MONTH_OPTIONS = [3, 6, 12];
/** Trailing window for the monthly-need average, inclusive of today. */
const WINDOW_DAYS = 180;

interface AnalyzedData {
  transactions: UtilityAnalysisTransaction[];
  liquidByCurrency: Record<string, number>;
  rangeStartKey: string;
  rangeEndKey: string;
}

/** Currencies present in the data, IDR first, then alphabetical. */
function orderCurrencies(currencies: string[]): string[] {
  return [...currencies].sort((a, b) => {
    if (a === "IDR") return -1;
    if (b === "IDR") return 1;
    return a.localeCompare(b);
  });
}

function pickDefaultCurrency(currencies: string[]): string {
  return currencies.includes("IDR") ? "IDR" : (currencies[0] ?? "IDR");
}

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

export function EmergencyFundView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const timeZone = useTimeZone();
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [analyzed, setAnalyzed] = useState<AnalyzedData | null>(null);
  const [analyzedAt, setAnalyzedAt] = useState<Date | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState("IDR");
  const [targetMonths, setTargetMonths] = usePersistentState<number>(
    "emergency-fund-target-months",
    6,
  );

  const handleAnalyze = async () => {
    if (loading) return;
    setLoading(true);
    setLoadFailed(false);
    try {
      const today = zonedTodayLocalNoon(timeZone);
      const startDate = format(subDays(today, WINDOW_DAYS - 1), "yyyy-MM-dd");
      const endDate = format(today, "yyyy-MM-dd");
      const [transactions, accounts] = await Promise.all([
        getUtilityAnalysisTransactions({
          startDate,
          endDate,
          limit: 5000,
        }),
        getAccounts(),
      ]);

      const liquidByCurrency: Record<string, number> = {};
      for (const account of accounts) {
        if (!account.is_active) continue;
        if (!LIQUID_ACCOUNT_TYPES.has(account.type)) continue;
        const currency = account.currency || "IDR";
        const balance = Number(account.current_balance);
        liquidByCurrency[currency] =
          (liquidByCurrency[currency] ?? 0) +
          (Number.isFinite(balance) ? balance : 0);
      }

      const expenseCurrencies = [
        ...new Set(
          transactions
            .filter((tx) => {
              const date = parseISO(tx.transaction_date);
              return (
                !Number.isNaN(date.getTime()) &&
                Number.isFinite(Number(tx.amount))
              );
            })
            .map((tx) => tx.currency || "IDR"),
        ),
      ];
      setSelectedCurrency(
        pickDefaultCurrency(orderCurrencies(expenseCurrencies)),
      );
      setAnalyzed({
        transactions,
        liquidByCurrency,
        rangeStartKey: startDate,
        rangeEndKey: endDate,
      });
      setAnalyzedAt(new Date());
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };

  // Effective monthly need per currency: essential expenses over the window
  // divided by (days in window / 30.4375), not by calendar months present.
  const needByCurrency = useMemo(() => {
    const needs = new Map<
      string,
      ReturnType<typeof averageMonthlyNeed>
    >();
    if (!analyzed) return needs;
    const currencies = new Set(
      analyzed.transactions.map((tx) => tx.currency || "IDR"),
    );
    for (const currency of currencies) {
      needs.set(
        currency,
        averageMonthlyNeed(
          analyzed.transactions.map((tx) => ({
            amount: Number(tx.amount),
            currency: tx.currency || "IDR",
            type: tx.type,
            categoryName: tx.category?.name ?? null,
            description: tx.description,
          })),
          currency,
          WINDOW_DAYS,
        ),
      );
    }
    return needs;
  }, [analyzed]);

  const currencyOptions = useMemo(
    () => orderCurrencies([...needByCurrency.keys()]),
    [needByCurrency],
  );

  const averageMonthly = finiteOrZero(
    needByCurrency.get(selectedCurrency)?.monthlyNeed ?? 0,
  );

  // How much of the window actually has data (for the short-history note).
  const observedSpanDays = useMemo(() => {
    if (!analyzed) return 0;
    let earliest: string | null = null;
    for (const tx of analyzed.transactions) {
      if ((tx.currency || "IDR") !== selectedCurrency) continue;
      const parsed = parseISO(tx.transaction_date);
      if (Number.isNaN(parsed.getTime())) continue;
      const dateKey = instantToDateStringInTimeZone(
        tx.transaction_date,
        timeZone,
      );
      if (!earliest || dateKey < earliest) earliest = dateKey;
    }
    if (!earliest) return 0;
    return Math.max(
      1,
      differenceInCalendarDays(
        parseISO(analyzed.rangeEndKey),
        parseISO(earliest),
      ) + 1,
    );
  }, [analyzed, selectedCurrency, timeZone]);

  const liquid = finiteOrZero(
    analyzed?.liquidByCurrency[selectedCurrency] ?? 0,
  );
  const months = TARGET_MONTH_OPTIONS.includes(targetMonths)
    ? targetMonths
    : 6;
  const target = finiteOrZero(averageMonthly * months);
  const gap = finiteOrZero(target - liquid);
  const fmt = (value: number) =>
    formatMoney(finiteOrZero(value), selectedCurrency);

  const monthsCovered =
    averageMonthly > 0 ? finiteOrZero(liquid / averageMonthly) : 0;
  const coveragePercent =
    target > 0
      ? Math.min(Math.max(finiteOrZero((liquid / target) * 100), 0), 100)
      : 0;
  // Unclamped coverage for the raw surplus/deficit readout; only the bar caps.
  const rawCoveragePercent =
    target > 0 ? finiteOrZero((liquid / target) * 100) : 0;
  const monthsCoveredText = t.utilities.emergencyFundMonthsCovered
    .replace(
      "{months}",
      new Intl.NumberFormat(language === "id" ? "id-ID" : "en-US", {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      }).format(monthsCovered),
    )
    .replace("{target}", String(months));
  const gapValueLabel =
    gap < 0
      ? t.utilities.emergencyFundSurplus.replace("{amount}", fmt(-gap))
      : t.utilities.emergencyFundShortfall.replace("{amount}", fmt(gap));

  const currencySelectOptions =
    currencyOptions.length > 0
      ? currencyOptions.map((code) => ({ value: code, label: code }))
      : [{ value: selectedCurrency, label: selectedCurrency }];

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

  const resultsClassName = loading
    ? "flex flex-col gap-4 opacity-50 pointer-events-none transition-opacity"
    : "flex flex-col gap-4";

  const scannedCount = analyzed?.transactions.length ?? 0;

  return (
    <ToolShell
      title={t.utilities.emergencyFundTitle}
      description={t.utilities.emergencyFundDesc}
    >
      <ToolSection>
        <div className="flex flex-col gap-3 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.toolTargetLabel}
          </h3>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
          <Button
            type="button"
            onClick={handleAnalyze}
            isLoading={loading}
            disabled={loading}
            aria-label={
              loading
                ? t.utilities.analyzing
                : analyzed
                  ? t.utilities.analyzeAgain
                  : t.utilities.analyzeNow
            }
            className="w-full sm:w-auto"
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
                ? "min-h-[68px] w-full min-w-0 sm:flex-1"
                : "min-h-[68px] w-full min-w-0 sm:flex-1 opacity-50 pointer-events-none"
            }
          >
            <ToolSelect
              label={t.utilities.toolCurrencyLabel}
              info={t.utilities.toolInfoEmergencyFundCurrency}
              value={selectedCurrency}
              onChange={setSelectedCurrency}
              options={currencySelectOptions}
              className="w-full"
            />
          </div>
          <div className="flex flex-col gap-1.5 min-w-0 w-full sm:flex-1">
            <FieldLabel info={t.utilities.toolInfoEmergencyFundTargetMonths}>
              {t.utilities.emergencyFundTargetMonthsLabel}
            </FieldLabel>
            <SegmentedSwitch
              ariaLabel={t.utilities.emergencyFundTargetMonthsLabel}
              layout="grid"
              containerClassName="glass-soft rounded-xl w-full min-w-0"
              buttonClassName="px-3 py-2 min-w-0 whitespace-normal break-words"
              value={String(months)}
              onChange={(value) => setTargetMonths(Number(value))}
              options={TARGET_MONTH_OPTIONS.map((count) => ({
                value: String(count),
                label: String(count),
              }))}
            />
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.savedOnThisDevice}
            </p>
          </div>
        </div>
        {loadFailed ? (
          <p className="text-xs font-bold text-destructive">
            {t.utilities.toolLoadFailed}
          </p>
        ) : null}
        </div>

      <div className="flex flex-col gap-4 border-t border-border pt-4 min-w-0">
        {analyzed && currencyOptions.length > 0 ? (
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.toolResultLabel}
          </h3>
        ) : null}
        {loading && !analyzed ? (
          <div className="flex flex-col gap-2">
            <div className="glass-soft rounded-xl p-5 min-w-0 flex flex-col gap-2">
              <Skeleton className="h-2.5 w-24 max-w-full rounded-full" />
              <Skeleton className="h-7 w-44 max-w-full rounded-full" />
              <Skeleton className="h-2.5 w-32 max-w-full rounded-full" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {[1, 2, 3].map((i) => (
                <div key={i} className="glass-soft rounded-xl p-3.5 min-w-0">
                  <div className="flex flex-col gap-1.5">
                    <Skeleton className="h-2.5 w-20 max-w-full rounded-full" />
                    <Skeleton className="h-4 w-24 max-w-full rounded-full" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : !analyzed ? (
          <EmptyState
            title={t.utilities.toolResultLabel}
            description={t.utilities.toolNoCandidateYet}
          />
        ) : currencyOptions.length === 0 ? (
          <EmptyState
            title={t.utilities.toolResultLabel}
            description={t.utilities.needNoData}
          />
        ) : averageMonthly === 0 ? (
          <div className={resultsClassName}>
            <div className="glass-soft rounded-xl p-5 min-w-0 flex flex-col items-start gap-3 sm:flex-row sm:items-center">
              <Mascot mood="shrug" interactive={false} showTip={false} className="w-12 h-12 shrink-0" />
              <p className="text-sm leading-relaxed text-foreground min-w-0 flex-1 break-words">
                {t.utilities.emergencyFundNoSpendingPanel}
              </p>
            </div>
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.emergencyFundExclusions}
            </p>
          </div>
        ) : (
          <div className={resultsClassName}>
            <div className="flex flex-col gap-2 min-w-0">
              <MetricTile
                label={t.utilities.emergencyFundCoverage}
                info={t.utilities.toolInfoEmergencyFundCoverage}
                value={monthsCoveredText}
                sublabel={t.utilities.emergencyFundAveragePerMonth.replace(
                  "{amount}",
                  fmt(averageMonthly),
                )}
                size="hero"
              />
              <div
                aria-hidden="true"
                className="h-2 rounded-full bg-secondary overflow-hidden"
              >
                <div
                  className="h-full rounded-full bg-foreground transition-all"
                  style={{ width: `${coveragePercent}%` }}
                />
              </div>
              <p className="text-[11px] text-foreground-secondary">
                {t.utilities.emergencyFundRawCoverage.replace(
                  "{percent}",
                  `${new Intl.NumberFormat(
                    language === "id" ? "id-ID" : "en-US",
                    {
                      minimumFractionDigits: 1,
                      maximumFractionDigits: 1,
                    },
                  ).format(rawCoveragePercent)}%`,
                )}
              </p>
            </div>
            {observedSpanDays > 0 && observedSpanDays < WINDOW_DAYS ? (
              <p className="text-[11px] text-foreground-secondary">
                {t.utilities.emergencyFundShortHistory}
              </p>
            ) : null}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <MetricTile
                label={t.utilities.emergencyFundCurrent}
                info={t.utilities.toolInfoEmergencyFundLiquid}
                value={fmt(liquid)}
              />
              <MetricTile
                label={t.utilities.emergencyFundTargetIdeal}
                info={t.utilities.toolInfoEmergencyFundTargetIdeal}
                value={fmt(target)}
                sublabel={t.utilities.emergencyFundMonths.replace(
                  "{count}",
                  String(months),
                )}
              />
              <MetricTile
                label={t.utilities.emergencyFundGap}
                info={t.utilities.toolInfoEmergencyFundGap}
                value={gapValueLabel}
              />
            </div>
            <div className="flex flex-col gap-1">
              <p className="text-[11px] text-foreground-secondary">
                {t.utilities.emergencyFundAverageNote.replace(
                  "{days}",
                  String(WINDOW_DAYS),
                )}
              </p>
              <p className="text-[11px] text-foreground-secondary">
                {t.utilities.emergencyFundExclusions}
              </p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-[11px] text-foreground-secondary">
                {t.utilities.toolDisclaimerEstimate}
              </p>
              <Link
                href="/goals"
                prefetch={false}
                className="inline-flex min-h-10 h-auto w-full sm:w-auto items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-semibold glass-soft hover:brightness-105 cursor-pointer select-none text-center whitespace-normal break-words sm:text-sm"
              >
                {t.utilities.emergencyFundOpenGoals}
              </Link>
            </div>
          </div>
        )}
        {analyzed ? (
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
            {scannedCount === 5000 ? (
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
