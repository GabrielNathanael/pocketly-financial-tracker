"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { format, parseISO, subDays } from "date-fns";
import { getAccounts } from "@/actions/accounts";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import { useLanguage } from "@/lib/i18n/language-context";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import {
  MetricTile,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { instantToDateStringInTimeZone, zonedTodayLocalNoon } from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";

const LIQUID_ACCOUNT_TYPES = new Set(["bank", "cash", "ewallet"]);
const TARGET_MONTH_OPTIONS = [3, 6, 12];

interface AnalyzedData {
  transactions: UtilityAnalysisTransaction[];
  liquidByCurrency: Record<string, number>;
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
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const timeZone = useTimeZone();
  const [loading, setLoading] = useState(false);
  const [analyzed, setAnalyzed] = useState<AnalyzedData | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState("IDR");
  const [targetMonths, setTargetMonths] = useState("6");

  const handleAnalyze = async () => {
    setLoading(true);
    try {
      const today = zonedTodayLocalNoon(timeZone);
      const startDate = format(subDays(today, 180), "yyyy-MM-dd");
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
      setAnalyzed({ transactions, liquidByCurrency });
    } catch {
      setAnalyzed({ transactions: [], liquidByCurrency: {} });
    } finally {
      setLoading(false);
    }
  };

  // Per-currency monthly totals (yyyy-MM of the transaction date in the effective timezone);
  // the 180-day average divides the 6-month total by 6.
  const statsByCurrency = useMemo(() => {
    const stats = new Map<string, Map<string, number>>();
    if (!analyzed) return stats;
    for (const tx of analyzed.transactions) {
      const date = parseISO(tx.transaction_date);
      if (Number.isNaN(date.getTime())) continue;
      const amount = Number(tx.amount);
      if (!Number.isFinite(amount)) continue;
      const currency = tx.currency || "IDR";
      const month = instantToDateStringInTimeZone(tx.transaction_date, timeZone).slice(0, 7);
      const byMonth = stats.get(currency) ?? new Map<string, number>();
      byMonth.set(month, (byMonth.get(month) ?? 0) + amount);
      stats.set(currency, byMonth);
    }
    return stats;
  }, [analyzed, timeZone]);

  const currencyOptions = useMemo(
    () => orderCurrencies([...statsByCurrency.keys()]),
    [statsByCurrency],
  );

  const monthlyTotal = useMemo(() => {
    const byMonth = statsByCurrency.get(selectedCurrency);
    if (!byMonth) return 0;
    return [...byMonth.values()].reduce(
      (sum, value) => sum + finiteOrZero(value),
      0,
    );
  }, [statsByCurrency, selectedCurrency]);

  const averageMonthly = finiteOrZero(monthlyTotal / 6);
  const liquid = finiteOrZero(
    analyzed?.liquidByCurrency[selectedCurrency] ?? 0,
  );
  const months = TARGET_MONTH_OPTIONS.includes(Number(targetMonths))
    ? Number(targetMonths)
    : 6;
  const target = finiteOrZero(averageMonthly * months);
  const gap = finiteOrZero(target - liquid);
  const fmt = (value: number) =>
    formatMoney(finiteOrZero(value), selectedCurrency);

  const scannedCount = analyzed?.transactions.length ?? 0;

  return (
    <ToolShell
      title={t.utilities.emergencyFundTitle}
      description={t.utilities.emergencyFundDesc}
    >
      <ToolSection>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <Button
            type="button"
            onClick={handleAnalyze}
            isLoading={loading}
            disabled={loading}
            className="w-full sm:w-auto"
          >
            {loading ? t.utilities.analyzing : t.utilities.analyzeNow}
          </Button>
          {analyzed && currencyOptions.length > 0 ? (
            <>
              <ToolSelect
                label={t.utilities.toolCurrencyLabel}
                value={selectedCurrency}
                onChange={setSelectedCurrency}
                options={currencyOptions.map((code) => ({
                  value: code,
                  label: code,
                }))}
                className="sm:max-w-56 sm:flex-1"
              />
              <ToolSelect
                label={t.utilities.toolTargetLabel}
                value={targetMonths}
                onChange={setTargetMonths}
                options={TARGET_MONTH_OPTIONS.map((count) => ({
                  value: String(count),
                  label: t.utilities.emergencyFundMonths.replace(
                    "{count}",
                    String(count),
                  ),
                }))}
                className="sm:max-w-56 sm:flex-1"
              />
            </>
          ) : null}
        </div>
      </ToolSection>

      <ToolSection title={t.utilities.toolResultLabel}>
        {loading && !analyzed ? (
          <div className="grid grid-cols-2 gap-2">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="glass-soft rounded-xl p-3.5 min-w-0">
                <div className="flex flex-col gap-1.5">
                  <Skeleton className="h-2.5 w-20 max-w-full rounded-full" />
                  <Skeleton className="h-4 w-24 max-w-full rounded-full" />
                  {i === 3 ? (
                    <Skeleton className="h-2.5 w-16 max-w-full rounded-full" />
                  ) : null}
                </div>
              </div>
            ))}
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
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2">
              <MetricTile
                label={t.utilities.emergencyFundMonthlySpend}
                value={fmt(averageMonthly)}
              />
              <MetricTile
                label={t.utilities.emergencyFundCurrent}
                value={fmt(liquid)}
              />
              <MetricTile
                label={t.utilities.toolTargetLabel}
                value={fmt(target)}
                sublabel={t.utilities.emergencyFundMonths.replace(
                  "{count}",
                  String(months),
                )}
              />
              <MetricTile
                label={t.utilities.emergencyFundGap}
                value={fmt(gap)}
              />
            </div>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-[11px] text-foreground-secondary">
                {t.utilities.toolDisclaimerEstimate}
              </p>
              <Link
                href="/goals"
                prefetch={false}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-semibold gloss-strong hover:brightness-105 cursor-pointer select-none text-center sm:text-sm shrink-0"
              >
                {t.utilities.emergencyFundOpenGoals}
              </Link>
            </div>
          </>
        )}
        {analyzed ? (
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
          </div>
        ) : null}
      </ToolSection>
    </ToolShell>
  );
}
