"use client";

import { useMemo, useState } from "react";
import {
  addDays,
  addMonths,
  addWeeks,
  differenceInCalendarDays,
  endOfMonth,
  format,
  parseISO,
} from "date-fns";
import { enUS, id as idLocale } from "date-fns/locale";
import { getAccounts } from "@/actions/accounts";
import {
  getRecurringForDueCenter,
  type DueCenterRecurringItem,
} from "@/actions/recurring";
import { getDebtsForList, type DebtListItem } from "@/actions/debts";
import { dateOnly, installmentRemaining } from "@/lib/debts/debt-schedule";
import { calculateNextDueDate } from "@/lib/utils/recurring";
import type { RecurringFrequency } from "@/types/database";
import {
  useTimeZone,
  useTodayDateStringInTimeZone,
} from "@/lib/timezone/timezone-context";
import { formatInstantInTimeZone } from "@/lib/utils/date";
import { useLanguage } from "@/lib/i18n/language-context";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Mascot } from "@/components/ui/mascot";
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
import { usePersistentState } from "../use-persistent-state";

const LIQUID_ACCOUNT_TYPES = new Set(["bank", "cash", "ewallet"]);

interface AnalyzedData {
  liquidByCurrency: Record<string, number>;
  recurring: DueCenterRecurringItem[];
  debts: DebtListItem[];
}

interface ObligationItem {
  label: string;
  dateKey: string | null;
  amount: number;
}

interface ObligationsResult {
  total: number;
  items: ObligationItem[];
}

/** Chronological order for display (undated rows last); sums are unaffected. */
function sortObligationItems(items: ObligationItem[]): ObligationItem[] {
  return [...items].sort((a, b) =>
    (a.dateKey ?? "9999-12-31").localeCompare(b.dateKey ?? "9999-12-31"),
  );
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

function stepRecurringDate(
  date: Date,
  frequency: string,
  interval: number,
  anchorDay?: number | null,
): Date {
  // Monthly/yearly go through the canonical helper so an anchor day of 29–31
  // is preserved across shorter months/years instead of drifting.
  if (frequency === "monthly" || frequency === "yearly") {
    return parseISO(
      calculateNextDueDate(
        format(date, "yyyy-MM-dd"),
        frequency as RecurringFrequency,
        interval,
        anchorDay,
      ),
    );
  }
  if (frequency === "daily") return addDays(date, interval);
  if (frequency === "weekly") return addWeeks(date, interval);
  // The helper has no biweekly case (it would fall back to monthly), so
  // keep the explicit two-week step here.
  if (frequency === "biweekly") return addWeeks(date, interval * 2);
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
  fallbackLabel: string,
): ObligationsResult {
  let total = 0;
  const detail: ObligationItem[] = [];
  for (const item of items) {
    if (item.type !== "expense") continue;
    if (!item.is_active) continue;
    const itemCurrency = item.currency || item.account?.currency || "IDR";
    if (itemCurrency !== currency) continue;
    const amount = Number(item.amount);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const label =
      item.name?.trim() ||
      item.account?.name?.trim() ||
      item.category?.name?.trim() ||
      fallbackLabel;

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
    const startDay = Number(String(item.start_date ?? startStr).substring(8, 10));
    const anchorDay =
      item.anchor_day ??
      (Number.isFinite(startDay) && startDay >= 1 && startDay <= 31
        ? startDay
        : undefined);

    for (let step = 0; step < 200; step += 1) {
      const occurrenceStr = format(current, "yyyy-MM-dd");
      if (occurrenceStr > monthEndStr) break;
      if (endLimitStr && occurrenceStr > endLimitStr) break;
      total += amount;
      detail.push({ label, dateKey: occurrenceStr, amount });
      current = stepRecurringDate(current, item.frequency, interval, anchorDay);
      if (Number.isNaN(current.getTime())) break;
    }
  }
  return { total, items: sortObligationItems(detail) };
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
  fallbackLabel: string,
): ObligationsResult {
  let total = 0;
  const detail: ObligationItem[] = [];
  for (const debt of debts) {
    if (debt.status !== "active") continue;
    if (debt.type !== "debt") continue;
    if (debt.currency !== currency) continue;
    const label = debt.counterparty_name?.trim() || fallbackLabel;
    const installments = debt.installments ?? [];
    if (installments.length === 0) {
      // Legacy debt without schedule rows: summary carries the remaining
      // total (same semantics as the synthetic installment row).
      const dueStr = dateOnly(debt.due_date);
      if (dueStr && dueStr <= monthEndStr) {
        const remaining = Number(debt.summary?.totalRemaining);
        if (Number.isFinite(remaining) && remaining > 0) {
          total += remaining;
          detail.push({ label, dateKey: dueStr, amount: remaining });
        }
      }
      continue;
    }
    for (const installment of installments) {
      const dueStr = dateOnly(installment.due_date);
      if (!dueStr || dueStr > monthEndStr) continue;
      const remaining = installmentRemaining(installment).total;
      if (!Number.isFinite(remaining) || remaining <= 0) continue;
      total += remaining;
      detail.push({ label, dateKey: dueStr, amount: remaining });
    }
  }
  return { total, items: sortObligationItems(detail) };
}

export function SafeToSpendView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const timeZone = useTimeZone();
  const dateLocale = language === "id" ? idLocale : enUS;
  const todayKey = useTodayDateStringInTimeZone();
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [analyzed, setAnalyzed] = useState<AnalyzedData | null>(null);
  const [analyzedAt, setAnalyzedAt] = useState<Date | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState("IDR");
  // Per-currency slots: switching currency only changes the selection,
  // each currency keeps its own try-price / keep-balance values.
  const [tryPriceByCurrency, setTryPriceByCurrency] = useState<
    Record<string, string>
  >({});
  const [keepBalanceByCurrency, setKeepBalanceByCurrency] =
    usePersistentState<Record<string, string>>(
      "safe-to-spend-keep-balance",
      {},
    );
  const tryPriceInput = tryPriceByCurrency[selectedCurrency] ?? "";
  const keepBalanceInput = keepBalanceByCurrency[selectedCurrency] ?? "";

  const handleCurrencyChange = (currency: string) => {
    setSelectedCurrency(currency);
  };

  const handleResetKeepBalance = () => {
    setKeepBalanceByCurrency((prev) => {
      const next = { ...prev };
      delete next[selectedCurrency];
      return next;
    });
  };

  const handleAnalyze = async () => {
    setLoading(true);
    setLoadFailed(false);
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

      const options = orderCurrencies(Object.keys(liquidByCurrency));
      setSelectedCurrency((prev) =>
        options.includes(prev) ? prev : pickDefaultCurrency(options),
      );
      setAnalyzed({ liquidByCurrency, recurring, debts });
      setAnalyzedAt(new Date());
    } catch {
      setLoadFailed(true);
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
  const obligationsDetail = useMemo(() => {
    if (!analyzed) {
      return {
        recurring: { total: 0, items: [] } as ObligationsResult,
        debt: { total: 0, items: [] } as ObligationsResult,
      };
    }
    return {
      recurring: recurringObligations(
        analyzed.recurring,
        selectedCurrency,
        monthEndStr,
        t.utilities.safeToSpendRecurringGroup,
      ),
      debt: debtObligations(
        analyzed.debts,
        selectedCurrency,
        monthEndStr,
        t.utilities.safeToSpendDebtGroup,
      ),
    };
  }, [analyzed, selectedCurrency, monthEndStr, t]);
  const obligations =
    obligationsDetail.recurring.total + obligationsDetail.debt.total;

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
  const verdictDetail =
    verdict === "danger"
      ? t.utilities.safeToSpendVerdictDangerDetail.replace(
          "{shortfall}",
          fmt(tryPrice - safePool),
        )
      : verdict === "warning"
        ? t.utilities.safeToSpendVerdictWarningDetail
            .replace("{remaining}", fmt(afterPrice))
            .replace("{keep}", fmt(keepBalance))
        : t.utilities.safeToSpendVerdictSafeDetail
            .replace("{remaining}", fmt(afterPrice))
            .replace("{keep}", fmt(keepBalance));
  const fmtDays = (value: number) =>
    value.toFixed(1).replace(".", language === "id" ? "," : ".");

  const analyzedAtLabel = analyzedAt
    ? t.utilities.analyzedAt.replace(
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
      )
    : null;

  const currencySelectOptions =
    currencyOptions.length > 0
      ? currencyOptions.map((code) => ({ value: code, label: code }))
      : [{ value: selectedCurrency, label: selectedCurrency }];

  const formatObligationDate = (dateKey: string): string => {
    const parsed = parseISO(dateKey);
    if (Number.isNaN(parsed.getTime())) return dateKey;
    return format(parsed, "d MMM yyyy", { locale: dateLocale });
  };

  const obligationGroups = [
    {
      title: t.utilities.safeToSpendRecurringGroup,
      info: t.utilities.safeToSpendRecurringGroupInfo,
      total: obligationsDetail.recurring.total,
      items: obligationsDetail.recurring.items,
    },
    {
      title: t.utilities.safeToSpendDebtGroup,
      info: t.utilities.safeToSpendDebtGroupInfo,
      total: obligationsDetail.debt.total,
      items: obligationsDetail.debt.items,
    },
  ].filter((group) => group.items.length > 0);

  return (
    <ToolShell
      title={t.utilities.safeToSpendTitle}
      description={t.utilities.safeToSpendDesc}
    >
      <ToolSection>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
          <div className="flex flex-col gap-1.5 min-w-0">
            <Button
              type="button"
              onClick={handleAnalyze}
              isLoading={loading}
              disabled={loading}
              className="w-full sm:w-auto"
            >
              {loading
                ? t.utilities.analyzing
                : analyzed
                  ? t.utilities.analyzeAgain
                  : t.utilities.analyzeNow}
            </Button>
            {analyzedAtLabel ? (
              <div className="flex flex-col gap-0.5 min-w-0">
                <p className="text-[11px] text-foreground-secondary break-words">
                  {analyzedAtLabel}
                </p>
                <p className="text-[11px] text-foreground-secondary break-words">
                  {t.utilities.safeToSpendRefreshHint}
                </p>
              </div>
            ) : null}
          </div>
          <div
            inert={!analyzed || currencyOptions.length === 0}
            className={
              analyzed && currencyOptions.length > 0
                ? "min-h-[68px] w-full min-w-0 sm:max-w-56 sm:flex-1"
                : "min-h-[68px] w-full min-w-0 sm:max-w-56 sm:flex-1 opacity-50 pointer-events-none"
            }
          >
            <ToolSelect
              label={t.utilities.toolCurrencyLabel}
              info={t.utilities.safeToSpendCurrencyInfo}
              value={selectedCurrency}
              onChange={handleCurrencyChange}
              options={currencySelectOptions}
              className="w-full"
            />
          </div>
        </div>
        {loadFailed ? (
          <div className="flex items-center gap-2.5 min-w-0">
            <Mascot mood="worried" interactive={false} showTip={false} className="w-10 h-10 shrink-0" />
            <p className="text-xs font-bold break-words text-destructive min-w-0 flex-1">
              {t.utilities.toolLoadFailed}
            </p>
          </div>
        ) : null}
        <div className="flex flex-col gap-4 border-t border-border pt-4">
          <h2 className="text-sm font-bold text-foreground">
            {t.utilities.safeToSpendSectionSafe}
          </h2>
          {loading && !analyzed ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="glass-soft rounded-xl p-3.5 min-w-0 sm:col-span-2">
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
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <MetricTile
                size="hero"
                label={t.utilities.safeToSpendHeroLabel}
                info={t.utilities.safeToSpendHeroInfo}
                value={fmt(safePool)}
                sublabel={t.utilities.safeToSpendHeroSublabel
                  .replace("{perDay}", fmt(safePerDay))
                  .replace("{days}", String(daysLeft))}
                className="sm:col-span-2 [overflow-wrap:anywhere]"
              />
              <MetricTile
                label={t.utilities.safeToSpendPerDay}
                info={t.utilities.safeToSpendPerDayInfo}
                value={fmt(safePerDay)}
                className="[overflow-wrap:anywhere]"
              />
              <MetricTile
                label={t.utilities.safeToSpendLiquid}
                value={fmt(liquid)}
                className="[overflow-wrap:anywhere]"
              />
              <MetricTile
                label={t.utilities.safeToSpendUpcoming}
                value={fmt(obligations)}
                className="sm:col-span-2 [overflow-wrap:anywhere]"
              />
            </div>
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.toolDisclaimerEstimate}
            </p>
          </>
          )}
        </div>

        {analyzed && currencyOptions.length > 0 ? (
          <div className="flex flex-col gap-4 border-t border-border pt-4">
            <h2 className="text-sm font-bold text-foreground">
              {t.utilities.safeToSpendSectionTryPrice}
            </h2>
            <div className="flex flex-col gap-4">
            <label className="flex w-full flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.safeToSpendTryPriceInfo}>
                {t.utilities.safeToSpendTryPriceLabel}
              </FieldLabel>
              <Input
                type="number"
                currency={selectedCurrency}
                step="any"
                placeholder="0"
                value={tryPriceInput}
                onChange={(e) =>
                  setTryPriceByCurrency((prev) => ({
                    ...prev,
                    [selectedCurrency]: e.target.value,
                  }))
                }
                aria-label={t.utilities.safeToSpendTryPriceLabel}
                className="h-11 w-full min-w-0 font-mono tnum text-base sm:text-lg"
              />
            </label>
            <div className="flex w-full flex-col gap-1.5 min-w-0">
              <label className="flex w-full flex-col gap-1.5 min-w-0">
                <FieldLabel info={t.utilities.safeToSpendKeepBalanceInfo}>
                  {t.utilities.safeToSpendKeepBalanceLabel}
                </FieldLabel>
                <Input
                  type="number"
                  currency={selectedCurrency}
                  step="any"
                  placeholder="0"
                  value={keepBalanceInput}
                  onChange={(e) =>
                    setKeepBalanceByCurrency((prev) => ({
                      ...prev,
                      [selectedCurrency]: e.target.value,
                    }))
                  }
                  aria-label={t.utilities.safeToSpendKeepBalanceLabel}
                  className="w-full min-w-0 font-mono tnum"
                />
              </label>
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                <p className="text-[11px] text-foreground-secondary min-w-0 break-words">
                  {t.utilities.safeToSpendKeepSavedFor.replace(
                    "{currency}",
                    selectedCurrency,
                  )}
                </p>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleResetKeepBalance}
                  className="min-h-8 shrink-0 whitespace-normal self-start px-2 py-1 text-left sm:self-center"
                >
                  {t.utilities.resetToDefaults}
                </Button>
              </div>
            </div>
          </div>

          {tryPrice > 0 && verdict ? (
            <>
              <p
                className={`rounded-xl border px-3.5 py-2.5 text-sm font-bold break-words [overflow-wrap:anywhere] ${verdictClass}`}
              >
                {verdictDetail}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <MetricTile
                  label={t.utilities.safeToSpendTryPriceLabel}
                  value={fmt(tryPrice)}
                  className="[overflow-wrap:anywhere]"
                />
                <MetricTile
                  label={t.utilities.safeToSpendAfterPrice}
                  value={fmt(afterPrice)}
                  className="[overflow-wrap:anywhere]"
                />
                <MetricTile
                  label={t.utilities.safeToSpendNewPerDay}
                  value={fmt(newPerDay)}
                  className="[overflow-wrap:anywhere]"
                />
                <MetricTile
                  label={t.utilities.safeToSpendDaysWorth}
                  value={daysWorth !== null ? fmtDays(daysWorth) : "—"}
                  className="[overflow-wrap:anywhere]"
                />
              </div>
            </>
          ) : null}
          </div>
        ) : null}

        {analyzed && currencyOptions.length > 0 && obligationGroups.length > 0 ? (
          <div className="flex flex-col gap-4 border-t border-border pt-4">
            <h2 className="text-sm font-bold text-foreground">
              {t.utilities.safeToSpendSectionScheduled}
            </h2>
            {obligationGroups.map((group) => (
              <div key={group.title} className="flex flex-col gap-2 min-w-0">
                <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                  <FieldLabel info={group.info}>{group.title}</FieldLabel>
                <span className="font-mono tnum text-sm font-bold min-w-0 break-words [overflow-wrap:anywhere] sm:shrink-0">
                  {fmt(group.total)}
                </span>
              </div>
              <ul className="flex flex-col divide-y divide-border/60">
                {group.items.map((item, index) => (
                  <li
                    key={`${item.label}-${item.dateKey ?? "nodate"}-${index}`}
                    className="flex flex-col gap-0.5 py-2 min-w-0 sm:flex-row sm:items-baseline sm:gap-3"
                  >
                    <span className="flex min-w-0 flex-1 items-baseline gap-3">
                      {item.dateKey ? (
                        <span className="font-mono tnum text-[11px] text-foreground-secondary shrink-0">
                          {formatObligationDate(item.dateKey)}
                        </span>
                      ) : null}
                      <span className="flex-1 min-w-0 line-clamp-2 break-words text-sm">
                        {item.label}
                      </span>
                    </span>
                    <span className="font-mono tnum text-sm font-bold min-w-0 break-words [overflow-wrap:anywhere] sm:shrink-0">
                      {fmt(item.amount)}
                    </span>
                  </li>
                ))}
              </ul>
              </div>
            ))}
          </div>
        ) : null}
      </ToolSection>
    </ToolShell>
  );
}
