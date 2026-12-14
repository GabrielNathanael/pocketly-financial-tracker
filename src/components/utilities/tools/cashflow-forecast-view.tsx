"use client";

import { useCallback, useMemo, useState } from "react";
import {
  addDays,
  differenceInCalendarDays,
  format,
  parseISO,
  subDays,
} from "date-fns";
import { id as idLocale, enUS } from "date-fns/locale";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  FieldLabel,
  MetricTile,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { Mascot } from "@/components/ui/mascot";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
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
import {
  useTimeZone,
  useTodayDateStringInTimeZone,
} from "@/lib/timezone/timezone-context";
import { formatInstantInTimeZone } from "@/lib/utils/date";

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

interface SeriesPoint {
  dateKey: string;
  balance: number;
}

interface TimelineEvent {
  dateKey: string;
  label: string;
  /** Signed amount: income in is positive, expenses/debt out is negative. */
  amount: number;
}

interface ForecastResult {
  endBalance: number;
  lowest: number;
  lowestDateKey: string;
  obligations: number;
  liquidStart: number;
  avgDaily: number;
  series: SeriesPoint[];
  events: TimelineEvent[];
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
  // Only currencies with a liquid account can anchor a forecast; expense-,
  // recurring- or debt-only currencies would start from a misleading 0.
  const present = new Set<string>();
  for (const account of data.accounts) {
    if (!account.is_active) continue;
    if (!LIQUID_ACCOUNT_TYPES.has(account.type)) continue;
    present.add(account.currency || "IDR");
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

function computeForecast(data: ForecastData, currency: string, todayKey: string, horizonDays: number): ForecastResult {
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
  const events90: TimelineEvent[] = [];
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
      events90.push({ dateKey: key, label: rec.name, amount: delta });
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
        format(current, "yyyy-MM-dd") < todayKey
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
  const addDebtDue = (key: string, amount: number, label: string) => {
    debtDue.set(key, (debtDue.get(key) ?? 0) + amount);
    events90.push({ dateKey: key, label, amount: -amount });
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
        addDebtDue(effectiveKey, remaining, debt.counterparty_name);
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
      addDebtDue(effectiveKey, remaining, debt.counterparty_name);
    }
  }

  // Daily loop always runs the full 90-day window (occurrence maps above are
  // built to 90d); the requested horizon only slices the results below.
  let balance = liquidStart;
  const series90: SeriesPoint[] = [];
  for (let i = 0; i < HORIZON_DAYS; i += 1) {
    const key = format(addDays(todayDate, i), "yyyy-MM-dd");
    balance -= avgDaily;
    balance += recurringNet.get(key) ?? 0;
    balance -= debtDue.get(key) ?? 0;
    if (!Number.isFinite(balance)) balance = 0;
    series90.push({ dateKey: key, balance });
  }

  const sliceEndKey = format(addDays(todayDate, horizonDays - 1), "yyyy-MM-dd");
  const series = series90.filter((point) => point.dateKey <= sliceEndKey);
  const events = events90
    .filter((event) => event.dateKey <= sliceEndKey)
    .sort(
      (a, b) =>
        a.dateKey.localeCompare(b.dateKey) || a.label.localeCompare(b.label),
    );

  let lowest = liquidStart;
  let lowestDateKey = todayKey;
  for (const point of series) {
    if (point.balance < lowest) {
      lowest = point.balance;
      lowestDateKey = point.dateKey;
    }
  }

  // Scheduled obligations within the horizon: magnitude of the negative
  // (expense/debt) events, i.e. the same totals as before sliced by horizon.
  let obligations = 0;
  for (const event of events) {
    if (event.amount < 0) obligations += -event.amount;
  }

  return {
    endBalance: series[series.length - 1]?.balance ?? liquidStart,
    lowest,
    lowestDateKey,
    obligations,
    liquidStart,
    avgDaily,
    series,
    events,
  };
}

export function CashflowForecastView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const todayKey = useTodayDateStringInTimeZone();
  const timeZone = useTimeZone();
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [scannedCount, setScannedCount] = useState(0);
  const [data, setData] = useState<ForecastData | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState("IDR");
  const [horizonDays, setHorizonDays] = useState(90);
  const [analyzedAt, setAnalyzedAt] = useState<Date | null>(null);
  const [showAllEvents, setShowAllEvents] = useState(false);

  const dateLocale = language === "id" ? idLocale : enUS;

  const analyze = async () => {
    if (loading) return;
    setLoading(true);
    setLoadFailed(false);
    try {
      // WINDOW_DAYS inclusive days ending today (today-89..today), so the
      // per-day average below divides by exactly the queried span.
      const startDate = format(
        subDays(parseISO(todayKey), WINDOW_DAYS - 1),
        "yyyy-MM-dd",
      );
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
      setAnalyzedAt(new Date());
      setShowAllEvents(false);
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

  const forecast = useMemo(
    () =>
      data
        ? computeForecast(data, effectiveCurrency, todayKey, horizonDays)
        : null,
    [data, effectiveCurrency, todayKey, horizonDays],
  );

  const handleCurrencyChange = (value: string) => {
    setSelectedCurrency(value);
    setShowAllEvents(false);
  };

  const handleHorizonChange = (value: string) => {
    setHorizonDays(Number(value));
    setShowAllEvents(false);
  };

  const formatDateKey = useCallback(
    (key: string) => {
      const parsed = parseISO(key);
      if (Number.isNaN(parsed.getTime())) return key;
      return format(parsed, "d MMM yyyy", { locale: dateLocale });
    },
    [dateLocale],
  );

  const lowestDateLabel = useMemo(() => {
    if (!forecast) return undefined;
    return formatDateKey(forecast.lowestDateKey);
  }, [forecast, formatDateKey]);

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

  const balanceByDate = useMemo(
    () =>
      new Map<string, number>(
        (forecast?.series ?? []).map((point) => [point.dateKey, point.balance]),
      ),
    [forecast],
  );

  const timelineGroups = useMemo(() => {
    if (!forecast) return [];
    const today = parseISO(todayKey);
    const buckets: Array<{
      id: "week" | "month" | "rest";
      events: TimelineEvent[];
      subtotal: number;
    }> = [
      { id: "week", events: [], subtotal: 0 },
      { id: "month", events: [], subtotal: 0 },
      { id: "rest", events: [], subtotal: 0 },
    ];
    for (const event of forecast.events) {
      const diff = differenceInCalendarDays(parseISO(event.dateKey), today);
      const bucket =
        diff <= 6 ? buckets[0] : diff < 30 ? buckets[1] : buckets[2];
      bucket.events.push(event);
      bucket.subtotal += event.amount;
    }
    return buckets.filter((bucket) => bucket.events.length > 0);
  }, [forecast, todayKey]);

  const formatSignedMoney = (amount: number) =>
    amount > 0
      ? `+${formatMoney(amount, effectiveCurrency)}`
      : formatMoney(amount, effectiveCurrency);

  const isFirstLoading = loading && !analyzed;

  return (
    <ToolShell
      title={t.utilities.cashflowForecastTitle}
      description={t.utilities.cashflowForecastDesc}
    >
      <ToolSection>
        <div className="flex flex-wrap items-end gap-3 min-w-0">
          <Button
            onClick={analyze}
            isLoading={loading}
            disabled={loading}
            className="max-w-full"
            aria-label={analyzed ? t.utilities.analyzeAgain : t.utilities.analyzeNow}
          >
            {loading
              ? t.utilities.analyzing
              : analyzed
                ? t.utilities.analyzeAgain
                : t.utilities.analyzeNow}
          </Button>
          <div
            inert={currencies.length === 0}
            className={
              currencies.length > 0
                ? "min-w-0 w-full sm:w-auto"
                : "min-w-0 w-full sm:w-auto opacity-50 pointer-events-none"
            }
          >
            <ToolSelect
              label={t.utilities.toolCurrencyLabel}
              info={t.utilities.toolInfoCashflowCurrency}
              value={currencies.length > 0 ? effectiveCurrency : ""}
              onChange={handleCurrencyChange}
              options={
                currencies.length > 0
                  ? currencies.map((code) => ({ value: code, label: code }))
                  : [
                      {
                        value: "",
                        label: t.utilities.cashflowForecastCurrencyPlaceholder,
                      },
                    ]
              }
              className="w-full sm:w-40"
            />
          </div>
          <div className="flex flex-col gap-1.5 min-w-0 w-full max-w-full sm:w-auto">
            <FieldLabel info={t.utilities.toolInfoCashflowHorizon}>
              {t.utilities.cashflowForecastHorizonLabel}
            </FieldLabel>
            <SegmentedSwitch
              layout="grid"
              ariaLabel={t.utilities.cashflowForecastHorizonLabel}
              containerClassName="glass-soft rounded-xl w-full sm:w-auto"
              buttonClassName="px-2 sm:px-3 py-2 min-w-0 whitespace-normal break-words"
              value={String(horizonDays)}
              onChange={handleHorizonChange}
              options={[
                {
                  value: "30",
                  label: t.utilities.cashflowForecastHorizon30d,
                },
                {
                  value: "60",
                  label: t.utilities.cashflowForecastHorizon60d,
                },
                {
                  value: "90",
                  label: t.utilities.cashflowForecastHorizon90d,
                },
              ]}
            />
          </div>
          {analyzedAtLabel ? (
            <div className="flex flex-col gap-0.5 min-w-0 max-w-full basis-full sm:basis-auto">
              <p className="text-[11px] text-foreground-secondary break-words">
                {analyzedAtLabel}
              </p>
              {scannedCount === ROW_LIMIT ? (
                <p className="text-[11px] font-semibold text-foreground-secondary break-words">
                  {t.utilities.toolTruncatedWarning}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
        {loadFailed ? (
          <p className="text-xs font-bold text-destructive">
            {t.utilities.toolLoadFailed}
          </p>
        ) : null}

        {isFirstLoading ? (
          <div className="border-t border-border pt-4 flex flex-col gap-4 min-w-0">
            <div className="glass-soft rounded-xl p-5 min-w-0 flex flex-col gap-2">
              <Skeleton className="h-2.5 w-24 max-w-full rounded-full" />
              <Skeleton className="h-7 w-44 max-w-full rounded-full" />
              <Skeleton className="h-2.5 w-32 max-w-full rounded-full" />
            </div>
            <Skeleton className="h-[220px] w-full rounded-xl" />
            <div className="flex flex-col gap-2.5">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="flex items-center justify-between gap-3"
                >
                  <Skeleton className="h-3.5 w-40 max-w-full rounded-full" />
                  <Skeleton className="h-3.5 w-20 max-w-full rounded-full" />
                </div>
              ))}
            </div>
          </div>
        ) : !analyzed ? (
          <div className="border-t border-border pt-4">
            <div className="flex items-center gap-3 min-w-0">
              <Mascot mood="shrug" interactive={false} showTip={false} className="w-12 h-12 shrink-0" />
              <p className="flex-1 min-w-0 text-xs text-foreground-secondary break-words">
                {t.utilities.cashflowForecastPreAnalyzeEmpty}
              </p>
            </div>
          </div>
        ) : forecast && currencies.length > 0 ? (
          <div className="border-t border-border pt-4">
            <div
              className={
                loading
                  ? "flex flex-col gap-4 opacity-50 pointer-events-none transition-opacity"
                  : "flex flex-col gap-4"
              }
            >
            <MetricTile
              label={t.utilities.cashflowForecastLowest}
              info={t.utilities.toolInfoCashflowLowest}
              value={formatMoney(forecast.lowest, effectiveCurrency)}
              sublabel={lowestDateLabel}
              size="hero"
              tone={forecast.lowest < 0 ? "danger" : "default"}
            />
            {forecast.lowest < 0 && lowestDateLabel ? (
              <div className="flex items-center gap-2.5 rounded-xl border border-destructive/20 bg-destructive-muted px-3.5 py-3 min-w-0">
                <Mascot mood="alarm" interactive={false} showTip={false} className="w-9 h-9 shrink-0" />
                <p className="min-w-0 flex-1 text-xs font-bold text-destructive break-words">
                  {t.utilities.cashflowForecastBelowZeroBanner.replace(
                    "{date}",
                    lowestDateLabel,
                  )}
                </p>
              </div>
            ) : null}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <MetricTile
                label={t.utilities.cashflowForecastEndBalance}
                value={formatMoney(forecast.endBalance, effectiveCurrency)}
              />
              <MetricTile
                label={t.utilities.cashflowForecastObligationsHorizon}
                info={t.utilities.toolInfoCashflowObligations}
                value={formatMoney(forecast.obligations, effectiveCurrency)}
              />
              <MetricTile
                label={t.utilities.cashflowForecastLiquidStart}
                value={formatMoney(forecast.liquidStart, effectiveCurrency)}
              />
            </div>
            <div className="border-t border-border pt-4 flex flex-col gap-3 min-w-0">
              <FieldLabel info={t.utilities.toolInfoCashflowChart}>
                {t.utilities.cashflowForecastProjectionTitle}
              </FieldLabel>
              <div className="min-w-0">
                <ResponsiveContainer width="100%" height={220}>
                <AreaChart
                  data={forecast.series}
                  margin={{ top: 16, right: 8, left: 0, bottom: 4 }}
                >
                  <defs>
                    <linearGradient
                      id="cashflowForecastFill"
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop
                        offset="0%"
                        stopColor="var(--token-chart-1)"
                        stopOpacity={0.45}
                      />
                      <stop
                        offset="100%"
                        stopColor="var(--token-chart-1)"
                        stopOpacity={0}
                      />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="var(--token-border)"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="dateKey"
                    tick={{
                      fontSize: 9,
                      fill: "var(--token-foreground-muted)",
                    }}
                    axisLine={false}
                    tickLine={false}
                    minTickGap={40}
                    tickMargin={4}
                    tickFormatter={(value: string) => {
                      const parsed = parseISO(String(value ?? ""));
                      return Number.isNaN(parsed.getTime())
                        ? String(value ?? "")
                        : format(parsed, "d MMM", { locale: dateLocale });
                    }}
                  />
                  <YAxis
                    tick={{
                      fontSize: 9,
                      fill: "var(--token-foreground-muted)",
                    }}
                    axisLine={false}
                    tickLine={false}
                    width={88}
                    tickMargin={4}
                    tickFormatter={(value: number) =>
                      formatMoney(Number(value), effectiveCurrency)
                    }
                  />
                  <Tooltip
                    wrapperStyle={{ zIndex: 60, pointerEvents: "none" }}
                    content={({ active, payload, label }) => {
                      if (!active || !payload?.length) return null;
                      const point = payload[0]?.payload as
                        | { balance?: number }
                        | undefined;
                      const balance = Number(point?.balance ?? 0);
                      return (
                        <div
                          style={{ fontSize: 11, borderRadius: 12 }}
                          className="glass px-2.5 py-2"
                        >
                          <div className="mb-1 font-bold text-foreground">
                            {formatDateKey(String(label ?? ""))}
                          </div>
                          <div className="flex items-center justify-between gap-4">
                            <span className="text-foreground-secondary">
                              {t.utilities.cashflowForecastChartBalance}
                            </span>
                            <span
                              className={`font-mono font-bold tnum ${
                                balance < 0
                                  ? "text-destructive"
                                  : "text-foreground"
                              }`}
                            >
                              {formatMoney(balance, effectiveCurrency)}
                            </span>
                          </div>
                        </div>
                      );
                    }}
                  />
                  <ReferenceLine
                    y={0}
                    stroke="var(--token-destructive)"
                    strokeDasharray="4 4"
                  />
                  <Area
                    type="monotone"
                    dataKey="balance"
                    name={t.utilities.cashflowForecastChartBalance}
                    stroke="var(--token-chart-1)"
                    strokeWidth={2}
                    fill="url(#cashflowForecastFill)"
                    dot={false}
                    activeDot={{ r: 3 }}
                  />
                  <ReferenceDot
                    x={forecast.lowestDateKey}
                    y={forecast.lowest}
                    r={4}
                    fill={
                      forecast.lowest < 0
                        ? "var(--token-destructive)"
                        : "var(--token-chart-1)"
                    }
                    stroke="var(--token-surface)"
                    strokeWidth={1.5}
                  />
                </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
            {timelineGroups.length > 0 ? (
              <div className="border-t border-border pt-4 flex flex-col gap-4 min-w-0">
                <h3 className="text-sm font-bold text-foreground">
                  {t.utilities.cashflowForecastTimelineTitle}
                </h3>
                {timelineGroups.map((group) => {
                  const groupLabel =
                    group.id === "week"
                      ? t.utilities.cashflowForecastThisWeek
                      : group.id === "month"
                        ? t.utilities.cashflowForecastThisMonth
                        : t.utilities.cashflowForecastRestOfHorizon;
                  const collapsed = group.id === "rest" && !showAllEvents;
                  return (
                    <div
                      key={group.id}
                      className="flex flex-col gap-2 min-w-0"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 min-w-0">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary min-w-0 break-words">
                          {groupLabel}
                        </span>
                        <span
                          className={`min-w-0 max-w-full font-mono text-[11px] font-bold tnum text-right break-words [overflow-wrap:anywhere] ${
                            group.subtotal < 0
                              ? "text-destructive"
                              : group.subtotal > 0
                                ? "text-success"
                                : "text-foreground-secondary"
                          }`}
                        >
                          {formatSignedMoney(group.subtotal)}
                        </span>
                      </div>
                      {!collapsed ? (
                        <div className="flex flex-col divide-y divide-border">
                          {group.events.map((event, index) => {
                            const running = balanceByDate.get(event.dateKey);
                            return (
                              <div
                                key={`${event.dateKey}-${event.label}-${index}`}
                                className="flex flex-col gap-1 py-2 min-w-0 sm:flex-row sm:items-start sm:justify-between sm:gap-3"
                              >
                                <div className="flex flex-col gap-0.5 min-w-0">
                                  <span className="text-xs font-semibold text-foreground line-clamp-2 break-words [overflow-wrap:anywhere]">
                                    {event.label}
                                  </span>
                                  <span className="text-[11px] text-foreground-secondary break-words">
                                    {formatDateKey(event.dateKey)}
                                  </span>
                                </div>
                                <div className="flex flex-col items-start gap-0.5 min-w-0 sm:items-end">
                                  <span
                                    className={`min-w-0 max-w-full font-mono text-xs font-bold tnum text-left sm:text-right break-words [overflow-wrap:anywhere] ${
                                      event.amount < 0
                                        ? "text-destructive"
                                        : event.amount > 0
                                          ? "text-success"
                                          : "text-foreground"
                                    }`}
                                  >
                                    {formatSignedMoney(event.amount)}
                                  </span>
                                  {running !== undefined ? (
                                    <span className="min-w-0 max-w-full font-mono text-[11px] text-foreground-secondary tnum text-left sm:text-right break-words [overflow-wrap:anywhere]">
                                      {formatMoney(running, effectiveCurrency)}
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : null}
                      {collapsed ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="self-start"
                          onClick={() => setShowAllEvents(true)}
                        >
                          {t.utilities.showMore}
                        </Button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : null}
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.cashflowForecastAssumptions}
            </p>
            </div>
          </div>
        ) : (
          <div className="border-t border-border pt-4">
            <p className="text-xs text-foreground-secondary">
              {t.utilities.cashflowForecastNoLiquidAccounts}
            </p>
          </div>
        )}
      </ToolSection>
    </ToolShell>
  );
}
