"use client";

import { useMemo, useState } from "react";
import { format, subDays } from "date-fns";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import { useLanguage } from "@/lib/i18n/language-context";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import {
  CurrencySelect,
  MetricTile,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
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

function pickDefaultCurrency(currencies: string[]): string {
  return currencies.includes("IDR") ? "IDR" : (currencies[0] ?? "IDR");
}

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

export function RoundupSavingsView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<UtilityAnalysisTransaction[] | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState("IDR");
  const [increment, setIncrement] = useState("1000");

  const handleAnalyze = async () => {
    if (loading) return;
    setLoading(true);
    try {
      const today = new Date();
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
      const defaultCurrency = pickDefaultCurrency(currencies);
      setSelectedCurrency(defaultCurrency);
      const options = incrementsFor(defaultCurrency).map(String);
      if (!options.includes(increment)) {
        setIncrement(options[0] ?? "1000");
      }
      setRows(fetched);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  const handleCurrencyChange = (nextCurrency: string) => {
    setSelectedCurrency(nextCurrency);
    const options = incrementsFor(nextCurrency).map(String);
    if (!options.includes(increment)) {
      setIncrement(options[0] ?? "1000");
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
      incrementOptions.find((value) => String(value) === increment) ??
      incrementOptions[0] ??
      0;
    let rawTotal = 0;
    let count = 0;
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
        count += 1;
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
    return { saved90, projectedYear, count, average, safeIncrement };
  }, [rows, selectedCurrency, increment, incrementOptions]);

  const scannedCount = rows?.length ?? 0;
  const hasData = rows !== null && currencyOptions.length > 0;
  const fmt = (value: number) =>
    formatMoney(finiteOrZero(value), selectedCurrency);

  return (
    <ToolShell
      title={t.utilities.roundupSavingsTitle}
      description={t.utilities.roundupSavingsDesc}
    >
      <ToolSection>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <Button
            type="button"
            onClick={handleAnalyze}
            isLoading={loading}
            disabled={loading}
            aria-label={t.utilities.analyzeNow}
            className="w-full sm:w-auto"
          >
            {loading ? t.utilities.analyzing : t.utilities.analyzeNow}
          </Button>
          {rows !== null && currencyOptions.length > 0 ? (
            <>
              <CurrencySelect
                label={t.utilities.toolCurrencyLabel}
                value={selectedCurrency}
                onChange={handleCurrencyChange}
                options={currencyOptions}
                className="sm:max-w-56 sm:flex-1"
              />
              <ToolSelect
                label={t.utilities.roundupSavingsIncrement}
                value={String(stats.safeIncrement)}
                onChange={setIncrement}
                options={incrementOptions.map((value) => ({
                  value: String(value),
                  label: formatMoney(
                    roundMoney(value, selectedCurrency),
                    selectedCurrency,
                  ),
                }))}
                className="sm:max-w-56 sm:flex-1"
              />
            </>
          ) : null}
        </div>
      </ToolSection>

      <ToolSection title={t.utilities.toolResultLabel}>
        {loading && rows === null ? (
          <div className="grid grid-cols-2 gap-2">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="glass-soft rounded-xl p-3.5 min-w-0">
                <div className="flex flex-col gap-1.5">
                  <Skeleton className="h-2.5 w-20 max-w-full rounded-full" />
                  <Skeleton className="h-4 w-24 max-w-full rounded-full" />
                </div>
              </div>
            ))}
          </div>
        ) : rows === null ? (
          <EmptyState
            title={t.utilities.toolResultLabel}
            description={t.utilities.toolNoCandidateYet}
          />
        ) : !hasData ? (
          <EmptyState
            title={t.utilities.toolResultLabel}
            description={t.utilities.needNoData}
          />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2">
              <MetricTile
                label={t.utilities.roundupSavingsTotal90}
                value={fmt(stats.saved90)}
              />
              <MetricTile
                label={t.utilities.roundupSavingsProjectedYear}
                value={fmt(stats.projectedYear)}
              />
              <MetricTile
                label={t.utilities.roundupSavingsAvgPerTx}
                value={fmt(stats.average)}
              />
              <MetricTile
                label={t.reports.transactionCount}
                value={t.utilities.purchasesCount.replace(
                  "{count}",
                  String(stats.count),
                )}
              />
            </div>
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.toolDisclaimerEstimate}
            </p>
          </>
        )}
        {rows !== null ? (
          <div className="flex flex-col gap-1">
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
      </ToolSection>
    </ToolShell>
  );
}
