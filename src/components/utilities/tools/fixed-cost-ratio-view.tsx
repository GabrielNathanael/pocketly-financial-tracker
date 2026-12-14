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
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { zonedTodayLocalNoon } from "@/lib/utils/date";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Mascot } from "@/components/ui/mascot";
import {
  FieldLabel,
  MetricTile,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { usePersistentState } from "../use-persistent-state";

const WINDOW_DAYS = 90;
const ROW_LIMIT = 5000;
const DAYS_PER_MONTH = 365 / 12;
const WEEKS_PER_MONTH = 52 / 12;
const DEFAULT_THRESHOLD_PERCENT = 35;
const MAX_TOP_ITEMS = 8;

interface AnalyzedData {
  incomes: UtilityAnalysisTransaction[];
  recurring: DueCenterRecurringItem[];
  debts: DebtListItem[];
}

interface FixedCostItem {
  id: string;
  label: string;
  monthlyAmount: number;
  kind: "recurring" | "debt";
}

interface CurrencyStats {
  incomeAvgPerMonth: number;
  recurringPerMonth: number;
  debtPerMonth: number;
  recurringItems: FixedCostItem[];
  debtItems: FixedCostItem[];
  recurringCount: number;
  debtCount: number;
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

function sortFixedCostItems(items: FixedCostItem[]): FixedCostItem[] {
  return [...items].sort((a, b) => {
    const diff = b.monthlyAmount - a.monthlyAmount;
    if (diff !== 0) return diff;
    return a.label.localeCompare(b.label);
  });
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
  const recurringItems: FixedCostItem[] = [];
  for (const rec of data.recurring) {
    if (!rec.is_active) continue;
    if (rec.type !== "expense") continue;
    const recCurrency = rec.currency || rec.account?.currency || "IDR";
    if (recCurrency !== currency) continue;
    const amount = finiteNumber(rec.amount);
    if (!(amount > 0)) continue;
    const monthlyAmount =
      amount *
      recurringOccurrencesPerMonth(rec.frequency, safeInterval(rec.interval_count));
    recurringPerMonth += monthlyAmount;
    recurringItems.push({
      id: rec.id,
      label: rec.name?.trim() || "—",
      monthlyAmount,
      kind: "recurring",
    });
  }

  let debtPerMonth = 0;
  const debtItems: FixedCostItem[] = [];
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
    const monthlyAmount = basePayment * debtPaymentsPerMonth(interval);
    debtPerMonth += monthlyAmount;
    debtItems.push({
      id: debt.id,
      label: debt.counterparty_name?.trim() || "—",
      monthlyAmount,
      kind: "debt",
    });
  }

  const sortedRecurringItems = sortFixedCostItems(recurringItems);
  const sortedDebtItems = sortFixedCostItems(debtItems);

  return {
    incomeAvgPerMonth,
    recurringPerMonth,
    debtPerMonth,
    recurringItems: sortedRecurringItems,
    debtItems: sortedDebtItems,
    recurringCount: sortedRecurringItems.length,
    debtCount: sortedDebtItems.length,
  };
}

export function FixedCostRatioView() {
  const { t, language } = useLanguage();
  const timeZone = useTimeZone();
  const formatMoney = useUtilityMoney();
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [analyzedAtMs, setAnalyzedAtMs] = useState<number | null>(null);
  const [scannedCount, setScannedCount] = useState(0);
  const [data, setData] = useState<AnalyzedData | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState("IDR");
  const [threshold, setThreshold] = usePersistentState<number>(
    "fixed-cost-threshold",
    DEFAULT_THRESHOLD_PERCENT,
  );

  const analyze = async () => {
    if (loading) return;
    setLoading(true);
    setLoadFailed(false);
    try {
      const today = zonedTodayLocalNoon(timeZone);
      const startDate = format(subDays(today, WINDOW_DAYS - 1), "yyyy-MM-dd");
      const endDate = format(today, "yyyy-MM-dd");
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
      setAnalyzedAtMs(Date.now());
    } catch {
      setLoadFailed(true);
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

  const safeThreshold = Number.isFinite(threshold)
    ? Math.min(100, Math.max(0, threshold))
    : DEFAULT_THRESHOLD_PERCENT;
  const thresholdLabel = t.utilities.fixedCostRatioThreshold;

  const fixedTotal = stats
    ? stats.recurringPerMonth + stats.debtPerMonth
    : 0;
  const ratioPercent =
    stats && stats.incomeAvgPerMonth > 0
      ? (fixedTotal / stats.incomeAvgPerMonth) * 100
      : null;
  const clampedRatioPercent =
    ratioPercent !== null && Number.isFinite(ratioPercent)
      ? Math.min(100, Math.max(0, ratioPercent))
      : 0;

  const fmt = (value: number) =>
    formatMoney(Number.isFinite(value) ? value : 0, effectiveCurrency);

  const overThresholdAmount =
    stats && ratioPercent !== null
      ? Math.abs((stats.incomeAvgPerMonth * safeThreshold) / 100 - fixedTotal)
      : 0;

  const verdictText =
    !stats || ratioPercent === null
      ? t.utilities.fixedCostRatioNoIncome
      : fixedTotal <= 0
        ? t.utilities.fixedCostRatioNoFixedCosts
        : ratioPercent <= safeThreshold
          ? t.utilities.fixedCostRatioWithinThreshold.replace(
              "{threshold}",
              String(safeThreshold),
            )
          : t.utilities.fixedCostRatioOverThreshold
              .replace("{threshold}", String(safeThreshold))
              .replace("{amount}", fmt(overThresholdAmount));

  // Mascot fits only the two states that need attention: income is 0 so
  // the ratio cannot be calculated, or fixed costs sit above the user's
  // own threshold. Both reuse verdictText (moved out of the hero sublabel
  // into a flex row below the hero, since MetricTile has no mascot slot).
  const showVerdictMascot =
    !!stats &&
    (ratioPercent === null ||
      (fixedTotal > 0 && ratioPercent > safeThreshold));

  const topFixedItems = stats
    ? sortFixedCostItems([...stats.recurringItems, ...stats.debtItems]).slice(
        0,
        MAX_TOP_ITEMS,
      )
    : [];

  const analyzedAtLabel = analyzedAtMs
    ? t.utilities.analyzedAt.replace(
        "{time}",
        new Intl.DateTimeFormat(language === "id" ? "id-ID" : "en-US", {
          hour: "2-digit",
          minute: "2-digit",
          timeZone,
        }).format(analyzedAtMs),
      )
    : null;

  const hasCurrencies = currencies.length > 0;

  return (
    <ToolShell
      title={t.utilities.fixedCostRatioTitle}
      description={t.utilities.fixedCostRatioDesc}
    >
      <ToolSection>
        <div className="flex flex-col gap-3">
          <FieldLabel info={t.utilities.fixedCostRatioThresholdInfo}>
            {thresholdLabel}
          </FieldLabel>
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex flex-1 flex-col gap-1.5 min-w-0">
                <Slider
                  min={0}
                  max={100}
                  step={1}
                  value={[safeThreshold]}
                  onValueChange={([next]) => {
                    setThreshold(
                      Number.isFinite(next)
                        ? Math.min(100, Math.max(0, next))
                        : DEFAULT_THRESHOLD_PERCENT,
                    );
                  }}
                  aria-label={thresholdLabel}
                  className="w-full"
                />
                <div className="flex items-center justify-between text-[11px] text-foreground-secondary">
                  <span>0%</span>
                  <span>100%</span>
                </div>
              </div>
              <div className="w-full min-w-0 sm:w-40 sm:shrink-0">
                <Input
                  type="number"
                  numberMode="decimal"
                  step="any"
                  placeholder={String(DEFAULT_THRESHOLD_PERCENT)}
                  rightIcon="%"
                  value={String(safeThreshold)}
                  onChange={(e) =>
                    setThreshold(
                      Math.min(
                        100,
                        Math.max(0, parseNumberInput(e.target.value)),
                      ),
                    )
                  }
                  aria-label={thresholdLabel}
                  className="font-mono tnum"
                />
              </div>
            </div>
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.fixedCostRatioHealthyHint}
            </p>
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.savedOnThisDevice}
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <Button
              onClick={analyze}
              isLoading={loading}
              disabled={loading}
              aria-label={
                analyzed ? t.utilities.analyzeAgain : t.utilities.analyzeNow
              }
            >
              {loading
                ? t.utilities.analyzing
                : analyzed
                  ? t.utilities.analyzeAgain
                  : t.utilities.analyzeNow}
            </Button>
            <div
              inert={!hasCurrencies}
              className={`h-16 w-full min-w-0 sm:w-40 sm:shrink-0 ${
                hasCurrencies ? "" : "opacity-50 pointer-events-none"
              }`}
            >
              <ToolSelect
                label={t.utilities.toolCurrencyLabel}
                info={t.utilities.fixedCostRatioCurrencyInfo}
                value={hasCurrencies ? effectiveCurrency : ""}
                onChange={setSelectedCurrency}
                options={
                  hasCurrencies
                    ? currencies.map((code) => ({ value: code, label: code }))
                    : [{ value: "", label: "—" }]
                }
                className="w-full"
              />
            </div>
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
        </div>
        {analyzedAtLabel ? (
          <p className="text-[11px] text-foreground-secondary">
            {analyzedAtLabel}
          </p>
        ) : null}
        {loadFailed ? (
          <p className="text-xs font-bold text-destructive">
            {t.utilities.toolLoadFailed}
          </p>
        ) : null}
        <div className="flex flex-col gap-4 border-t border-border pt-4 min-w-0">
          <FieldLabel>{t.utilities.toolResultLabel}</FieldLabel>
          {loading && !analyzed ? (
            <>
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
            </>
          ) : !analyzed ? (
            <p className="text-xs text-foreground-secondary">
              {t.utilities.toolNoCandidateYet}
            </p>
          ) : null}

          {analyzed && currencies.length === 0 ? (
            <EmptyState
              title={t.utilities.toolNoCandidateYet}
              description={t.utilities.fixedCostRatioDesc}
            />
          ) : null}

          {analyzed && currencies.length > 0 && stats ? (
          <div
            className={`flex flex-col gap-4 transition-opacity ${
              loading ? "opacity-50 pointer-events-none" : ""
            }`}
            aria-busy={loading || undefined}
          >
            <MetricTile
              size="hero"
              label={t.utilities.fixedCostRatioRatio}
              info={t.utilities.fixedCostRatioRatioInfo}
              value={
                ratioPercent !== null && Number.isFinite(ratioPercent)
                  ? `${ratioPercent.toFixed(1)}%`
                  : "—"
              }
              sublabel={showVerdictMascot ? undefined : verdictText}
            />
            {showVerdictMascot ? (
              <div className="flex items-center gap-2.5 min-w-0">
                <Mascot mood="worried" interactive={false} showTip={false} className="w-8 h-8 shrink-0 sm:w-9 sm:h-9" />
                <p className="min-w-0 flex-1 text-[11px] leading-relaxed text-foreground-secondary break-words">
                  {verdictText}
                </p>
              </div>
            ) : null}
            <div className="flex flex-col gap-1">
              <div className="relative">
                <div className="relative h-2 overflow-hidden rounded-full bg-surface-subtle border border-border">
                  <div
                    className="absolute inset-y-0 left-0 bg-primary transition-[width] duration-200"
                    style={{ width: `${clampedRatioPercent}%` }}
                  />
                </div>
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-0.5 -bottom-0.5 w-0.5 -translate-x-1/2 rounded bg-foreground"
                  style={{ left: `${safeThreshold}%` }}
                />
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] text-foreground-secondary">
                <span className="min-w-0 break-words">0%</span>
                <span className="min-w-0 break-words text-center">{`${safeThreshold}%`}</span>
                <span className="min-w-0 break-words">100%</span>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <MetricTile
                label={t.utilities.fixedCostRatioIncome}
                info={t.utilities.fixedCostRatioIncomeInfo}
                value={fmt(stats.incomeAvgPerMonth)}
              />
              <MetricTile
                label={t.utilities.fixedCostRatioRecurring}
                info={t.utilities.fixedCostRatioRecurringInfo}
                value={fmt(stats.recurringPerMonth)}
              />
              <MetricTile
                label={t.utilities.fixedCostRatioDebt}
                info={t.utilities.fixedCostRatioDebtInfo}
                value={fmt(stats.debtPerMonth)}
              />
              <MetricTile
                label={t.utilities.fixedCostRatioTotal}
                value={fmt(fixedTotal)}
              />
            </div>
            {topFixedItems.length > 0 ? (
              <div className="flex flex-col gap-2.5 border-t border-border pt-4">
                <div className="flex flex-col gap-1">
                  <h3 className="text-sm font-bold text-foreground">
                    {t.utilities.fixedCostRatioLargest}
                  </h3>
                  <div className="flex flex-wrap gap-x-3 gap-y-1">
                    <span className="text-[11px] text-foreground-secondary">
                      {t.utilities.fixedCostRatioRecurringCount.replace(
                        "{count}",
                        String(stats.recurringCount),
                      )}
                    </span>
                    <span className="text-[11px] text-foreground-secondary">
                      {t.utilities.fixedCostRatioDebtCount.replace(
                        "{count}",
                        String(stats.debtCount),
                      )}
                    </span>
                  </div>
                </div>
                <ul className="flex flex-col gap-2.5">
                  {topFixedItems.map((item) => (
                    <li
                      key={`${item.kind}-${item.id}`}
                      className="glass-soft rounded-xl px-3.5 py-3 flex flex-col gap-2 min-w-0 sm:flex-row sm:items-start sm:justify-between sm:gap-3"
                    >
                      <p className="text-sm font-bold text-foreground break-words min-w-0 flex-1">
                        {item.label}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 sm:flex-col sm:items-end sm:gap-y-0.5 sm:shrink-0">
                        <p className="text-sm font-extrabold font-mono tnum text-foreground break-words [overflow-wrap:anywhere] min-w-0">
                          {fmt(item.monthlyAmount)}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 sm:justify-end">
                          <span className="inline-flex w-fit max-w-full break-words rounded-full bg-surface-subtle border border-border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                            {item.kind === "recurring"
                              ? t.utilities.fixedCostRatioRecurringChip
                              : t.utilities.fixedCostRatioDebtChip}
                          </span>
                          <p className="text-[11px] text-foreground-secondary break-words min-w-0">
                            {t.utilities.toolMonthlyLabel}
                          </p>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.fixedCostRatioAssumptions}
            </p>
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.toolDisclaimerEstimate}
            </p>
            </div>
          ) : null}
        </div>
      </ToolSection>
    </ToolShell>
  );
}
