"use client";

import { useMemo, useState } from "react";
import { format, subDays } from "date-fns";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import {
  getRecurringForDueCenter,
  type DueCenterRecurringItem,
} from "@/actions/recurring";
import { getDebtsForList, type DebtListItem } from "@/actions/debts";
import {
  deriveBasePayment,
  resolveScheduleInterval,
} from "@/lib/debts/debt-schedule";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { useLanguage } from "@/lib/i18n/language-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import {
  MetricTile,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";

const WINDOW_DAYS = 90;
const ROW_LIMIT = 5000;
const DAYS_PER_MONTH = 365 / 12;
const WEEKS_PER_MONTH = 52 / 12;
const DEFAULT_THRESHOLD_PERCENT = 35;

interface AnalyzedData {
  incomes: UtilityAnalysisTransaction[];
  recurring: DueCenterRecurringItem[];
  debts: DebtListItem[];
}

interface CurrencyStats {
  incomeAvgPerMonth: number;
  recurringPerMonth: number;
  debtPerMonth: number;
}

function sortCurrencies(currencies: string[]): string[] {
  return [...currencies].sort((a, b) => {
    if (a === "IDR") return -1;
    if (b === "IDR") return 1;
    return a.localeCompare(b);
  });
}

function finiteNumber(value: number | string | null | undefined): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/** Loan proceeds, savings withdrawals, and discrepancy income are not earnings. */
function isExcludedIncomeCategory(name: string | null | undefined): boolean {
  const compact = (name ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (compact === "loananddebt" || compact === "savings") return true;
  return compact.includes("discrepancy");
}

function safeInterval(raw: number | null | undefined): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 1;
}

/** Occurrences per month for a recurring schedule (frequency × interval_count). */
function recurringOccurrencesPerMonth(frequency: string, interval: number): number {
  const count = Math.max(1, interval);
  switch (frequency) {
    case "daily":
      return DAYS_PER_MONTH / count;
    case "weekly":
      return WEEKS_PER_MONTH / count;
    case "biweekly":
      return WEEKS_PER_MONTH / (2 * count);
    case "yearly":
      return 1 / (12 * count);
    default:
      return 1 / count;
  }
}

/** Payments per month for a debt schedule interval (every N days/weeks/months). */
function debtPaymentsPerMonth(interval: {
  count: number;
  unit: "day" | "week" | "month";
}): number {
  const count = Math.max(1, interval.count);
  if (interval.unit === "day") return DAYS_PER_MONTH / count;
  if (interval.unit === "week") return WEEKS_PER_MONTH / count;
  return 1 / count;
}

function currenciesFromData(data: AnalyzedData): string[] {
  const present = new Set<string>();
  for (const tx of data.incomes) {
    present.add(tx.currency || "IDR");
  }
  for (const rec of data.recurring) {
    if (!rec.is_active) continue;
    if (rec.type !== "expense") continue;
    present.add(rec.currency || rec.account?.currency || "IDR");
  }
  for (const debt of data.debts) {
    if (debt.status !== "active") continue;
    if (debt.type !== "debt") continue;
    present.add(debt.currency || "IDR");
  }
  return sortCurrencies([...present]);
}

function computeStats(data: AnalyzedData, currency: string): CurrencyStats {
  let incomeTotal90d = 0;
  for (const tx of data.incomes) {
    if ((tx.currency || "IDR") !== currency) continue;
    if (isExcludedIncomeCategory(tx.category?.name)) continue;
    const amount = finiteNumber(tx.amount);
    if (!(amount > 0)) continue;
    incomeTotal90d += amount;
  }
  const incomeAvgPerMonth = incomeTotal90d / 3;

  let recurringPerMonth = 0;
  for (const rec of data.recurring) {
    if (!rec.is_active) continue;
    if (rec.type !== "expense") continue;
    const recCurrency = rec.currency || rec.account?.currency || "IDR";
    if (recCurrency !== currency) continue;
    const amount = finiteNumber(rec.amount);
    if (!(amount > 0)) continue;
    recurringPerMonth +=
      amount *
      recurringOccurrencesPerMonth(rec.frequency, safeInterval(rec.interval_count));
  }

  let debtPerMonth = 0;
  for (const debt of data.debts) {
    if (debt.status !== "active") continue;
    if (debt.type !== "debt") continue;
    if ((debt.currency || "IDR") !== currency) continue;
    // One-off / legacy single-row debts are not a recurring monthly charge
    // (same guard as the detail payoff simulator).
    if ((debt.summary?.installmentCount ?? debt.installments?.length ?? 0) <= 1) continue;
    let basePayment = deriveBasePayment(debt, debt.summary);
    if (!(basePayment > 0)) {
      // Fallback: the next installment's remaining total.
      basePayment = finiteNumber(debt.summary?.nextDueAmount);
    }
    if (!(basePayment > 0)) continue;
    const interval = resolveScheduleInterval(debt);
    debtPerMonth += basePayment * debtPaymentsPerMonth(interval);
  }

  return { incomeAvgPerMonth, recurringPerMonth, debtPerMonth };
}

export function FixedCostRatioView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const [loading, setLoading] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [scannedCount, setScannedCount] = useState(0);
  const [data, setData] = useState<AnalyzedData | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState("IDR");
  const [thresholdInput, setThresholdInput] = useState(
    String(DEFAULT_THRESHOLD_PERCENT),
  );

  const analyze = async () => {
    if (loading) return;
    setLoading(true);
    try {
      const now = new Date();
      const startDate = format(subDays(now, WINDOW_DAYS), "yyyy-MM-dd");
      const endDate = format(now, "yyyy-MM-dd");
      const [incomes, recurring, debts] = await Promise.all([
        getUtilityAnalysisTransactions({
          startDate,
          endDate,
          types: ["income"],
          limit: ROW_LIMIT,
        }),
        getRecurringForDueCenter(),
        getDebtsForList(),
      ]);
      setScannedCount(incomes.length);
      const fetched: AnalyzedData = { incomes, recurring, debts };
      setData(fetched);

      const currencies = currenciesFromData(fetched);
      setSelectedCurrency((prev) =>
        currencies.includes(prev)
          ? prev
          : currencies.includes("IDR")
            ? "IDR"
            : (currencies[0] ?? "IDR"),
      );
      setAnalyzed(true);
    } catch {
      setData({ incomes: [], recurring: [], debts: [] });
      setAnalyzed(true);
    } finally {
      setLoading(false);
    }
  };

  const currencies = useMemo(
    () => (data ? currenciesFromData(data) : []),
    [data],
  );

  const effectiveCurrency =
    currencies.length > 0 && !currencies.includes(selectedCurrency)
      ? (currencies[0] ?? "IDR")
      : selectedCurrency;

  const stats = useMemo(
    () => (data ? computeStats(data, effectiveCurrency) : null),
    [data, effectiveCurrency],
  );

  const threshold = Math.min(
    100,
    Math.max(0, parseNumberInput(thresholdInput)),
  );

  const fixedTotal = stats
    ? stats.recurringPerMonth + stats.debtPerMonth
    : 0;
  const ratioPercent =
    stats && stats.incomeAvgPerMonth > 0
      ? (fixedTotal / stats.incomeAvgPerMonth) * 100
      : null;
  const isHealthy =
    ratioPercent !== null && ratioPercent <= threshold;

  const fmt = (value: number) =>
    formatMoney(Number.isFinite(value) ? value : 0, effectiveCurrency);

  return (
    <ToolShell
      title={t.utilities.fixedCostRatioTitle}
      description={t.utilities.fixedCostRatioDesc}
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
          <Input
            label={t.utilities.fixedCostRatioThreshold}
            type="number"
            numberMode="decimal"
            step="any"
            placeholder={String(DEFAULT_THRESHOLD_PERCENT)}
            value={thresholdInput}
            onChange={(e) => setThresholdInput(e.target.value)}
            className="w-40 font-mono tnum"
          />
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

      {loading && !analyzed ? (
        <ToolSection>
          <Skeleton className="h-3.5 w-24 rounded-full" />
          <div className="grid grid-cols-2 gap-2">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="glass-soft rounded-xl p-3.5 min-w-0 flex flex-col gap-2"
              >
                <Skeleton className="h-2.5 w-20 max-w-full rounded-full" />
                <Skeleton className="h-4 w-24 max-w-full rounded-full" />
              </div>
            ))}
            <div className="glass-soft rounded-xl p-3.5 min-w-0 flex flex-col gap-2 col-span-2">
              <Skeleton className="h-2.5 w-20 max-w-full rounded-full" />
              <Skeleton className="h-4 w-24 max-w-full rounded-full" />
              <Skeleton className="h-2.5 w-32 max-w-full rounded-full" />
            </div>
          </div>
          <Skeleton className="h-2.5 w-64 max-w-full rounded-full" />
          <Skeleton className="h-2.5 w-48 max-w-full rounded-full" />
        </ToolSection>
      ) : !analyzed ? (
        <ToolSection>
          <p className="text-xs text-foreground-secondary">
            {t.utilities.toolNoCandidateYet}
          </p>
        </ToolSection>
      ) : null}

      {analyzed && currencies.length === 0 ? (
        <EmptyState
          title={t.utilities.toolNoCandidateYet}
          description={t.utilities.fixedCostRatioDesc}
        />
      ) : null}

      {analyzed && stats ? (
        <ToolSection title={t.utilities.toolResultLabel}>
          <div className="grid grid-cols-2 gap-2">
            <MetricTile
              label={t.utilities.fixedCostRatioIncome}
              value={fmt(stats.incomeAvgPerMonth)}
            />
            <MetricTile
              label={t.utilities.fixedCostRatioRecurring}
              value={fmt(stats.recurringPerMonth)}
            />
            <MetricTile
              label={t.utilities.fixedCostRatioDebt}
              value={fmt(stats.debtPerMonth)}
            />
            <MetricTile
              label={t.utilities.fixedCostRatioTotal}
              value={fmt(fixedTotal)}
            />
            <MetricTile
              label={t.utilities.fixedCostRatioRatio}
              value={
                ratioPercent !== null && Number.isFinite(ratioPercent)
                  ? `${ratioPercent.toFixed(1)}%`
                  : "—"
              }
              sublabel={
                ratioPercent === null
                  ? undefined
                  : isHealthy
                    ? t.utilities.fixedCostRatioHealthy
                    : t.utilities.fixedCostRatioTooHigh
              }
              className="col-span-2"
            />
          </div>
          <p className="text-[11px] text-foreground-secondary">
            {t.utilities.fixedCostRatioAssumptions}
          </p>
          <p className="text-[11px] text-foreground-secondary">
            {t.utilities.toolDisclaimerEstimate}
          </p>
        </ToolSection>
      ) : null}
    </ToolShell>
  );
}
