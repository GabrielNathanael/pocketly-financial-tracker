"use client";

import { useMemo, useState } from "react";
import {
  addDays,
  addMonths,
  addWeeks,
  addYears,
  differenceInCalendarDays,
  endOfMonth,
  format,
  parseISO,
} from "date-fns";
import { getAccounts } from "@/actions/accounts";
import {
  getRecurringForDueCenter,
  type DueCenterRecurringItem,
} from "@/actions/recurring";
import { getDebtsForList, type DebtListItem } from "@/actions/debts";
import { dateOnly, installmentRemaining } from "@/lib/debts/debt-schedule";
import { useTodayDateStringInTimeZone } from "@/lib/timezone/timezone-context";
import { useLanguage } from "@/lib/i18n/language-context";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import {
  FieldLabel,
  MetricTile,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";

const LIQUID_ACCOUNT_TYPES = new Set(["bank", "cash", "ewallet"]);

interface AnalyzedData {
  liquidByCurrency: Record<string, number>;
  recurring: DueCenterRecurringItem[];
  debts: DebtListItem[];
}

/** Currencies present in liquid accounts, IDR first, then alphabetical. */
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

function stepRecurringDate(date: Date, frequency: string, interval: number): Date {
  if (frequency === "daily") return addDays(date, interval);
  if (frequency === "weekly") return addWeeks(date, interval);
  if (frequency === "biweekly") return addWeeks(date, interval * 2);
  if (frequency === "yearly") return addYears(date, interval);
  return addMonths(date, interval);
}

/**
 * Expense recurring occurrences from next_due_date forward while
 * <= monthEndStr (overdue occurrences included) and <= end_date when set.
 */
function recurringObligations(
  items: DueCenterRecurringItem[],
  currency: string,
  monthEndStr: string,
): number {
  let total = 0;
  for (const item of items) {
    if (item.type !== "expense") continue;
    if (!item.is_active) continue;
    const itemCurrency = item.currency || item.account?.currency || "IDR";
    if (itemCurrency !== currency) continue;
    const amount = Number(item.amount);
    if (!Number.isFinite(amount) || amount <= 0) continue;

    const startStr = dateOnly(item.next_due_date);
    if (!startStr) continue;
    let current = parseISO(startStr);
    if (Number.isNaN(current.getTime())) continue;

    const endLimitStr = dateOnly(item.end_date);
    const rawInterval = Number(item.interval_count);
    const interval =
      Number.isFinite(rawInterval) && rawInterval > 0
        ? Math.trunc(rawInterval)
        : 1;

    for (let step = 0; step < 200; step += 1) {
      const occurrenceStr = format(current, "yyyy-MM-dd");
      if (occurrenceStr > monthEndStr) break;
      if (endLimitStr && occurrenceStr > endLimitStr) break;
      total += amount;
      current = stepRecurringDate(current, item.frequency, interval);
      if (Number.isNaN(current.getTime())) break;
    }
  }
  return total;
}

/**
 * Remaining amounts on active payable debt installments due by month end
 * in this currency. Receivables are inflows (money to collect), not
 * obligations, so only type==="debt" rows count here.
 */
function debtObligations(
  debts: DebtListItem[],
  currency: string,
  monthEndStr: string,
): number {
  let total = 0;
  for (const debt of debts) {
    if (debt.status !== "active") continue;
    if (debt.type !== "debt") continue;
    if (debt.currency !== currency) continue;
    const installments = debt.installments ?? [];
    if (installments.length === 0) {
      // Legacy debt without schedule rows: summary carries the remaining
      // total (same semantics as the synthetic installment row).
      const dueStr = dateOnly(debt.due_date);
      if (dueStr && dueStr <= monthEndStr) {
        const remaining = Number(debt.summary?.totalRemaining);
        if (Number.isFinite(remaining) && remaining > 0) total += remaining;
      }
      continue;
    }
    for (const installment of installments) {
      const dueStr = dateOnly(installment.due_date);
      if (!dueStr || dueStr > monthEndStr) continue;
      const remaining = installmentRemaining(installment).total;
      if (!Number.isFinite(remaining) || remaining <= 0) continue;
      total += remaining;
    }
  }
  return total;
}

export function SafeToSpendView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const todayKey = useTodayDateStringInTimeZone();
  const [loading, setLoading] = useState(false);
  const [analyzed, setAnalyzed] = useState<AnalyzedData | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState("IDR");
  const [tryPriceInput, setTryPriceInput] = useState("");
  const [keepBalanceInput, setKeepBalanceInput] = useState("0");

  const handleCurrencyChange = (currency: string) => {
    setSelectedCurrency(currency);
    setTryPriceInput("");
    setKeepBalanceInput("0");
  };

  const handleAnalyze = async () => {
    setLoading(true);
    try {
      const [accounts, recurring, debts] = await Promise.all([
        getAccounts(),
        getRecurringForDueCenter(),
        getDebtsForList(),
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

      setSelectedCurrency(
        pickDefaultCurrency(orderCurrencies(Object.keys(liquidByCurrency))),
      );
      setAnalyzed({ liquidByCurrency, recurring, debts });
    } catch {
      setAnalyzed({ liquidByCurrency: {}, recurring: [], debts: [] });
    } finally {
      setLoading(false);
    }
  };

  const currencyOptions = useMemo(
    () =>
      analyzed
        ? orderCurrencies(Object.keys(analyzed.liquidByCurrency))
        : [],
    [analyzed],
  );

  const todayDate = parseISO(todayKey);
  const monthEndStr = format(endOfMonth(todayDate), "yyyy-MM-dd");
  const daysLeft = Math.max(
    1,
    differenceInCalendarDays(endOfMonth(todayDate), todayDate) + 1,
  );

  const liquid = finiteOrZero(
    analyzed?.liquidByCurrency[selectedCurrency] ?? 0,
  );
  const obligations = useMemo(() => {
    if (!analyzed) return 0;
    return (
      recurringObligations(
        analyzed.recurring,
        selectedCurrency,
        monthEndStr,
      ) + debtObligations(analyzed.debts, selectedCurrency, monthEndStr)
    );
  }, [analyzed, selectedCurrency, monthEndStr]);

  const safePerDay = finiteOrZero(Math.max(0, liquid - obligations) / daysLeft);
  const fmt = (value: number) =>
    formatMoney(finiteOrZero(value), selectedCurrency);

  // Price test: `afterPrice` is the raw safe pool minus the price. The
  // keep-balance floor only informs the verdict (dipping below it is
  // "tight", exceeding the whole pool is "danger"), it is not subtracted
  // again from the amounts shown.
  const safePool = Math.max(0, liquid - obligations);
  const tryPrice = Math.max(0, finiteOrZero(Number(tryPriceInput)));
  const keepBalance = Math.max(0, finiteOrZero(Number(keepBalanceInput)));
  const afterPrice = safePool - tryPrice;
  const newPerDay = finiteOrZero(Math.max(0, afterPrice) / daysLeft);
  const daysWorth = safePerDay > 0 ? tryPrice / safePerDay : null;
  const verdict: "safe" | "warning" | "danger" | null =
    tryPrice <= 0
      ? null
      : tryPrice > safePool
        ? "danger"
        : afterPrice < keepBalance ||
            afterPrice <= 0 ||
            newPerDay <= safePerDay * 0.5
          ? "warning"
          : "safe";
  const verdictClass =
    verdict === "danger"
      ? "border-destructive/20 bg-destructive-muted text-destructive"
      : verdict === "warning"
        ? "border-warning/20 bg-warning-muted text-warning"
        : "border-success/20 bg-success-muted text-success";
  const verdictLabel =
    verdict === "danger"
      ? t.utilities.safeToSpendVerdictDanger
      : verdict === "warning"
        ? t.utilities.safeToSpendVerdictWarning
        : t.utilities.safeToSpendVerdictSafe;
  const fmtDays = (value: number) =>
    value.toFixed(1).replace(".", language === "id" ? "," : ".");

  return (
    <ToolShell
      title={t.utilities.safeToSpendTitle}
      description={t.utilities.safeToSpendDesc}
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
            <ToolSelect
              label={t.utilities.toolCurrencyLabel}
              value={selectedCurrency}
              onChange={handleCurrencyChange}
              options={currencyOptions.map((code) => ({
                value: code,
                label: code,
              }))}
              className="sm:max-w-56 sm:flex-1"
            />
          ) : null}
        </div>
      </ToolSection>

      <ToolSection title={t.utilities.toolResultLabel}>
        {loading && !analyzed ? (
          <div className="grid grid-cols-2 gap-2">
            <div className="glass-soft rounded-xl p-3.5 min-w-0 col-span-2">
              <div className="flex flex-col gap-1.5">
                <Skeleton className="h-2.5 w-24 max-w-full rounded-full" />
                <Skeleton className="h-4 w-32 max-w-full rounded-full" />
                <Skeleton className="h-2.5 w-28 max-w-full rounded-full" />
              </div>
            </div>
            {[1, 2].map((i) => (
              <div key={i} className="glass-soft rounded-xl p-3.5 min-w-0">
                <div className="flex flex-col gap-1.5">
                  <Skeleton className="h-2.5 w-20 max-w-full rounded-full" />
                  <Skeleton className="h-4 w-24 max-w-full rounded-full" />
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
                label={t.utilities.safeToSpendPerDay}
                value={fmt(safePerDay)}
                sublabel={t.utilities.safeToSpendDaysLeft.replace(
                  "{count}",
                  String(daysLeft),
                )}
                className="col-span-2"
              />
              <MetricTile
                label={t.utilities.safeToSpendLiquid}
                value={fmt(liquid)}
              />
              <MetricTile
                label={t.utilities.safeToSpendUpcoming}
                value={fmt(obligations)}
              />
            </div>
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.toolDisclaimerEstimate}
            </p>
          </>
        )}
      </ToolSection>

      {analyzed && currencyOptions.length > 0 ? (
        <ToolSection title={t.utilities.safeToSpendTryPriceTitle}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel>{t.utilities.safeToSpendTryPriceLabel}</FieldLabel>
              <Input
                type="number"
                currency={selectedCurrency}
                step="any"
                placeholder="0"
                value={tryPriceInput}
                onChange={(e) => setTryPriceInput(e.target.value)}
                aria-label={t.utilities.safeToSpendTryPriceLabel}
                className="font-mono tnum"
              />
            </label>
            <label className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel>{t.utilities.safeToSpendKeepBalanceLabel}</FieldLabel>
              <Input
                type="number"
                currency={selectedCurrency}
                step="any"
                placeholder="0"
                value={keepBalanceInput}
                onChange={(e) => setKeepBalanceInput(e.target.value)}
                aria-label={t.utilities.safeToSpendKeepBalanceLabel}
                className="font-mono tnum"
              />
            </label>
          </div>

          {tryPrice > 0 && verdict ? (
            <>
              <p
                className={`rounded-xl border px-3.5 py-2.5 text-sm font-bold ${verdictClass}`}
              >
                {verdictLabel}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <MetricTile
                  label={t.utilities.safeToSpendTryPriceLabel}
                  value={fmt(tryPrice)}
                />
                <MetricTile
                  label={t.utilities.safeToSpendAfterPrice}
                  value={fmt(afterPrice)}
                />
                <MetricTile
                  label={t.utilities.safeToSpendNewPerDay}
                  value={fmt(newPerDay)}
                />
                <MetricTile
                  label={t.utilities.safeToSpendDaysWorth}
                  value={daysWorth !== null ? fmtDays(daysWorth) : "—"}
                />
              </div>
            </>
          ) : null}
        </ToolSection>
      ) : null}
    </ToolShell>
  );
}
