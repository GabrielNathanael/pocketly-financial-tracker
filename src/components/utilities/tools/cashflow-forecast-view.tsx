"use client";

import { useMemo, useState } from "react";
import {
  addDays,
  format,
  parseISO,
  subDays,
} from "date-fns";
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
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import { getAccounts } from "@/actions/accounts";
import { getRecurringForDueCenter } from "@/actions/recurring";
import { getDebtsForList } from "@/actions/debts";
import { installmentRemaining } from "@/lib/debts/debt-schedule";
import { calculateNextDueDate } from "@/lib/utils/recurring";
import type { RecurringFrequency } from "@/types/database";
import { useLanguage } from "@/lib/i18n/language-context";
import { useTodayDateStringInTimeZone } from "@/lib/timezone/timezone-context";

const WINDOW_DAYS = 90;
const HORIZON_DAYS = 90;
const ROW_LIMIT = 5000;
const MAX_STEPS = 200;
const LIQUID_ACCOUNT_TYPES = new Set(["bank", "cash", "ewallet"]);

type Accounts = Awaited<ReturnType<typeof getAccounts>>;
type RecurringItems = Awaited<ReturnType<typeof getRecurringForDueCenter>>;
type Debts = Awaited<ReturnType<typeof getDebtsForList>>;

interface ForecastData {
  accounts: Accounts;
  recurring: RecurringItems;
  debts: Debts;
  expenses: UtilityAnalysisTransaction[];
}

interface ForecastResult {
  endBalance: number;
  lowest: number;
  lowestDateKey: string;
  obligations: number;
  liquidStart: number;
  avgDaily: number;
}

function finiteNumber(value: number | string | null | undefined): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function dateKeyOf(value: string | null | undefined): string | null {
  if (!value) return null;
  const slice = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(slice) ? slice : null;
}

function sortCurrencies(currencies: string[]): string[] {
  return [...currencies].sort((a, b) => {
    if (a === "IDR") return -1;
    if (b === "IDR") return 1;
    return a.localeCompare(b);
  });
}

function currenciesFromData(data: ForecastData): string[] {
  const present = new Set<string>();
  for (const account of data.accounts) {
    if (!account.is_active) continue;
    if (!LIQUID_ACCOUNT_TYPES.has(account.type)) continue;
    present.add(account.currency || "IDR");
  }
  for (const rec of data.recurring) {
    if (rec.is_active === false) continue;
    present.add(rec.currency || rec.account?.currency || "IDR");
  }
  for (const debt of data.debts) {
    if (debt.status !== "active") continue;
    // Receivables are inflows; do not offer their currencies as forecasts.
    if (debt.type !== "debt") continue;
    present.add(debt.currency || "IDR");
  }
  for (const tx of data.expenses) {
    present.add(tx.currency || "IDR");
  }
  return sortCurrencies([...present]);
}

function stepDate(
  date: Date,
  frequency: string,
  interval: number,
  anchorDay?: number | null,
): Date {
  return parseISO(
    calculateNextDueDate(
      format(date, "yyyy-MM-dd"),
      frequency as RecurringFrequency,
      interval,
      anchorDay,
    ),
  );
}

function computeForecast(data: ForecastData, currency: string, todayKey: string): ForecastResult {
  const todayDate = parseISO(todayKey);
  const horizonEndKey = format(addDays(todayDate, HORIZON_DAYS - 1), "yyyy-MM-dd");

  let liquidStart = 0;
  for (const account of data.accounts) {
    if (!account.is_active) continue;
    if (!LIQUID_ACCOUNT_TYPES.has(account.type)) continue;
    if ((account.currency || "IDR") !== currency) continue;
    liquidStart += finiteNumber(account.current_balance);
  }

  // Baseline daily spend excludes already-scheduled outflows (active
  // recurring expenses and debt-payment ledger rows) — those are projected
  // explicitly below, so counting them here would double-count them.
  const normalizeText = (value: string | null | undefined) =>
    (value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const scheduledNames = data.recurring
    .filter((rec) => rec.is_active && rec.type === "expense")
    .map((rec) => normalizeText(rec.name))
    .filter(Boolean);
  const isScheduledLikeExpense = (tx: UtilityAnalysisTransaction): boolean => {
    const category = normalizeText(tx.category?.name);
    if (/(loan|debt|utang|hutang|pinjaman)/.test(category)) return true;
    const desc = normalizeText(tx.description);
    if (!desc) return false;
    return scheduledNames.some(
      (name) => desc === name || (name.length >= 4 && desc.includes(name)),
    );
  };

  let total90d = 0;
  for (const tx of data.expenses) {
    if ((tx.currency || "IDR") !== currency) continue;
    const amount = finiteNumber(tx.amount);
    if (!(amount > 0)) continue;
    if (isScheduledLikeExpense(tx)) continue;
    total90d += amount;
  }
  const avgDaily = total90d / WINDOW_DAYS;

  const recurringNet = new Map<string, number>();
  let recurringExpenseTotal = 0;
  for (const rec of data.recurring) {
    if (!rec.is_active) continue;
    const recCurrency = rec.currency || rec.account?.currency || "IDR";
    if (recCurrency !== currency) continue;
    const amount = finiteNumber(rec.amount);
    if (!(amount > 0)) continue;

    const nextKey = dateKeyOf(rec.next_due_date);
    if (!nextKey) continue;
    const endKey = dateKeyOf(rec.end_date);
    if (endKey && endKey < todayKey) continue;

    const isIncome = rec.type === "income";
    const delta = isIncome ? amount : -amount;
    const addOccurrence = (key: string) => {
      recurringNet.set(key, (recurringNet.get(key) ?? 0) + delta);
      if (!isIncome) recurringExpenseTotal += amount;
    };

    const rawInterval = finiteNumber(rec.interval_count);
    const interval =
      Number.isFinite(rawInterval) && rawInterval >= 1
        ? Math.trunc(rawInterval)
        : 1;

    let current = parseISO(nextKey);
    if (Number.isNaN(current.getTime())) continue;
    const anchorDay =
      rec.anchor_day ??
      (Number(String(rec.start_date ?? nextKey).substring(8, 10)) || undefined);
    let steps = 0;

    if (nextKey < todayKey) {
      // Overdue: collapse all missed occurrences into a single hit today,
      // then step forward from the original anchor past today.
      addOccurrence(todayKey);
      while (
        steps < MAX_STEPS &&
        format(current, "yyyy-MM-dd") <= todayKey
      ) {
        current = stepDate(current, rec.frequency, interval, anchorDay);
        steps += 1;
      }
    }

    // Separate budget: stepping up from a far-past due date must not
    // consume the horizon projection allowance.
    let horizonSteps = 0;
    while (horizonSteps < MAX_STEPS) {
      const key = format(current, "yyyy-MM-dd");
      if (key > horizonEndKey) break;
      if (endKey && key > endKey) break;
      addOccurrence(key);
      current = stepDate(current, rec.frequency, interval, anchorDay);
      horizonSteps += 1;
    }
  }

  const debtDue = new Map<string, number>();
  let debtTotal = 0;
  const addDebtDue = (key: string, amount: number) => {
    debtDue.set(key, (debtDue.get(key) ?? 0) + amount);
    debtTotal += amount;
  };

  for (const debt of data.debts) {
    if (debt.status !== "active") continue;
    // Receivables are inflows owed to the user, not obligations to subtract.
    if (debt.type !== "debt") continue;
    if ((debt.currency || "IDR") !== currency) continue;

    const installments = debt.installments ?? [];
    if (installments.length > 0) {
      for (const inst of installments) {
        const remaining = installmentRemaining(inst).total;
        if (!Number.isFinite(remaining) || !(remaining > 0)) continue;
        const dueKey = dateKeyOf(inst.due_date);
        if (!dueKey) continue;
        const effectiveKey = dueKey < todayKey ? todayKey : dueKey;
        if (effectiveKey > horizonEndKey) continue;
        addDebtDue(effectiveKey, remaining);
      }
    } else {
      // Legacy debt without schedule rows: its summary carries the same
      // remaining total installmentRemaining() derives for the synthetic row.
      const remaining = finiteNumber(debt.summary?.totalRemaining);
      if (!(remaining > 0)) continue;
      const dueKey = dateKeyOf(debt.due_date);
      if (!dueKey) continue;
      const effectiveKey = dueKey < todayKey ? todayKey : dueKey;
      if (effectiveKey > horizonEndKey) continue;
      addDebtDue(effectiveKey, remaining);
    }
  }

  let balance = liquidStart;
  let lowest = balance;
  let lowestDateKey = todayKey;
  for (let i = 0; i < HORIZON_DAYS; i += 1) {
    const key = format(addDays(todayDate, i), "yyyy-MM-dd");
    balance -= avgDaily;
    balance += recurringNet.get(key) ?? 0;
    balance -= debtDue.get(key) ?? 0;
    if (!Number.isFinite(balance)) balance = 0;
    if (balance < lowest) {
      lowest = balance;
      lowestDateKey = key;
    }
  }

  return {
    endBalance: balance,
    lowest,
    lowestDateKey,
    obligations: recurringExpenseTotal + debtTotal,
    liquidStart,
    avgDaily,
  };
}

export function CashflowForecastView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const todayKey = useTodayDateStringInTimeZone();
  const [loading, setLoading] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [scannedCount, setScannedCount] = useState(0);
  const [data, setData] = useState<ForecastData | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState("IDR");

  const dateLocale = language === "id" ? idLocale : enUS;

  const analyze = async () => {
    if (loading) return;
    setLoading(true);
    try {
      const startDate = format(subDays(parseISO(todayKey), WINDOW_DAYS), "yyyy-MM-dd");
      const endDate = todayKey;
      const [accounts, recurring, debts, expenses] = await Promise.all([
        getAccounts(),
        getRecurringForDueCenter(),
        getDebtsForList(),
        getUtilityAnalysisTransactions({
          startDate,
          endDate,
          types: ["expense"],
          limit: ROW_LIMIT,
        }),
      ]);
      setScannedCount(expenses.length);
      const fetched: ForecastData = { accounts, recurring, debts, expenses };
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
      setData({ accounts: [], recurring: [], debts: [], expenses: [] });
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

  const forecast = useMemo(
    () => (data ? computeForecast(data, effectiveCurrency, todayKey) : null),
    [data, effectiveCurrency, todayKey],
  );

  const lowestDateLabel = useMemo(() => {
    if (!forecast) return undefined;
    const parsed = parseISO(forecast.lowestDateKey);
    if (Number.isNaN(parsed.getTime())) return undefined;
    return format(parsed, "d MMM yyyy", { locale: dateLocale });
  }, [forecast, dateLocale]);

  const isFirstLoading = loading && !analyzed;

  return (
    <ToolShell
      title={t.utilities.cashflowForecastTitle}
      description={t.utilities.cashflowForecastDesc}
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
        <ToolSection>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="glass-soft rounded-xl p-3.5 min-w-0 flex flex-col gap-2"
              >
                <Skeleton className="h-2.5 w-24 max-w-full rounded-full" />
                <Skeleton className="h-4 w-32 max-w-full rounded-full" />
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-2.5">
            {[1, 2, 3].map((i) => (
              <div key={i} className="flex items-center justify-between gap-3">
                <Skeleton className="h-3 w-44 max-w-[40vw] rounded-full" />
                <Skeleton className="h-3 w-24 rounded-full" />
              </div>
            ))}
          </div>
        </ToolSection>
      ) : !analyzed ? (
        <ToolSection>
          <p className="text-xs text-foreground-secondary">
            {t.utilities.toolNoCandidateYet}
          </p>
        </ToolSection>
      ) : forecast ? (
        <ToolSection>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <MetricTile
              label={t.utilities.cashflowForecastEndBalance}
              value={formatMoney(forecast.endBalance, effectiveCurrency)}
            />
            <MetricTile
              label={t.utilities.cashflowForecastLowest}
              value={formatMoney(forecast.lowest, effectiveCurrency)}
              sublabel={lowestDateLabel}
            />
            <MetricTile
              label={t.utilities.cashflowForecastObligations}
              value={formatMoney(forecast.obligations, effectiveCurrency)}
            />
          </div>
          <p className="text-[11px] text-foreground-secondary">
            {t.utilities.cashflowForecastAssumptions}
          </p>
        </ToolSection>
      ) : null}
    </ToolShell>
  );
}
