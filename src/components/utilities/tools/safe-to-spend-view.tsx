"use client";

import { useMemo, useState } from "react";
import {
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
import { installmentRemaining } from "@/lib/debts/debt-schedule";
import {
  dateOnlyKey,
  isLiquidAccountType,
  isPayableDebt,
  recurringObligationsUntil,
  resolveSafeSpendHorizon,
  sumInstallmentObligations,
  type InstallmentObligationInput,
  type SafeSpendHorizonMode,
} from "@/lib/utilities/safe-to-spend";
import { updateSafeSpendHorizonSettings } from "@/actions/user-settings";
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

export function SafeToSpendView({
  initialHorizonMode = "month_end",
  initialPaydayDay = 25,
}: {
  initialHorizonMode?: SafeSpendHorizonMode;
  initialPaydayDay?: number;
}) {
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
  const [horizonMode, setHorizonMode] = useState<SafeSpendHorizonMode>(initialHorizonMode);
  const [paydayDay, setPaydayDay] = useState<number>(
    Math.min(31, Math.max(1, Math.trunc(initialPaydayDay || 25)))
  );
  const tryPriceInput = tryPriceByCurrency[selectedCurrency] ?? "";
  const keepBalanceInput = keepBalanceByCurrency[selectedCurrency] ?? "";

  const handleCurrencyChange = (currency: string) => {
    setSelectedCurrency(currency);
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
        if (!isLiquidAccountType(account.type)) continue;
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

  const horizon = resolveSafeSpendHorizon({ todayKey, mode: horizonMode, paydayDay });
  const monthEndStr = horizon.endKey;
  const daysLeft = horizon.daysLeft;

  const liquid = finiteOrZero(
    analyzed?.liquidByCurrency[selectedCurrency] ?? 0,
  );
  const obligationsDetail = useMemo(() => {
    if (!analyzed) {
      return {
        recurring: { total: 0, count: 0, items: [] },
        debt: { total: 0, count: 0, items: [] },
      };
    }
    const recurring = recurringObligationsUntil(
      analyzed.recurring.map((item) => ({
        type: item.type,
        isActive: item.is_active,
        currency: item.currency || item.account?.currency || "IDR",
        amount: Number(item.amount),
        nextDueDate: item.next_due_date,
        endDate: item.end_date,
        frequency: item.frequency,
        intervalCount: item.interval_count,
        anchorDay: item.anchor_day,
        startDate: item.start_date,
        label:
          item.name?.trim() ||
          item.account?.name?.trim() ||
          item.category?.name?.trim() ||
          t.utilities.safeToSpendRecurringGroup,
      })),
      selectedCurrency,
      monthEndStr,
    );

    // Payable installments are obligations; receivables are inflows.
    const installmentEntries: InstallmentObligationInput[] = [];
    for (const debt of analyzed.debts) {
      if (!isPayableDebt(debt)) continue;
      if (debt.currency !== selectedCurrency) continue;
      const label =
        debt.counterparty_name?.trim() || t.utilities.safeToSpendDebtGroup;
      const installments = debt.installments ?? [];
      if (installments.length === 0) {
        // Legacy debt without schedule rows: summary carries the remaining
        // total (same semantics as the synthetic installment row).
        const due = dateOnlyKey(debt.due_date);
        const remaining = Number(debt.summary?.totalRemaining ?? debt.remaining_amount);
        if (due && Number.isFinite(remaining) && remaining > 0) {
          installmentEntries.push({ dueDate: due, remaining, label });
        }
        continue;
      }
      for (const installment of installments) {
        installmentEntries.push({
          dueDate: installment.due_date,
          remaining: installmentRemaining(installment).total,
          label,
        });
      }
    }
    return {
      recurring,
      debt: sumInstallmentObligations(installmentEntries, monthEndStr),
    };
  }, [analyzed, selectedCurrency, monthEndStr, t]);
  const obligations =
    obligationsDetail.recurring.total + obligationsDetail.debt.total;

  const safePoolRaw = liquid - obligations;
  const deficit = safePoolRaw < 0;
  const shortfall = deficit ? Math.abs(safePoolRaw) : 0;
  const safePool = safePoolRaw;
  const safePerDay = finiteOrZero(safePoolRaw / daysLeft);
  const fmt = (value: number) =>
    formatMoney(finiteOrZero(value), selectedCurrency);

  // Price test: `afterPrice` is the raw safe pool minus the price. The
  // keep-balance floor only informs the verdict (dipping below it is
  // "tight", exceeding the whole pool is "danger"), it is not subtracted
  // again from the amounts shown.
  // safePool is computed above (raw, can be negative when in deficit)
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
      ? "celestial-destructive-chip"
      : verdict === "warning"
        ? "celestial-warning-chip"
 : "celestial-success-chip";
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
        <div className="flex flex-col gap-2.5 min-w-0">
          <div className="flex flex-wrap items-end gap-x-3 gap-y-3 min-w-0">
            <Button
              type="button"
              onClick={handleAnalyze}
              isLoading={loading}
              disabled={loading}
              className="w-full sm:w-auto sm:shrink-0"
            >
              {loading
                ? t.utilities.analyzing
                : analyzed
                  ? t.utilities.analyzeAgain
                  : t.utilities.analyzeNow}
            </Button>
            {analyzed && currencyOptions.length > 1 ? (
              <ToolSelect
                label={t.utilities.toolCurrencyLabel}
                info={t.utilities.safeToSpendCurrencyInfo}
                value={selectedCurrency}
                onChange={handleCurrencyChange}
                options={currencyOptions.map((code) => ({
                  value: code,
                  label: code,
                }))}
                className="w-full min-w-0 sm:w-44 sm:shrink-0"
              />
            ) : null}
          </div>
          <div className="flex flex-wrap items-end gap-x-3 gap-y-3 min-w-0">
            <ToolSelect
              label={t.utilities.safeToSpendHorizonLabel}
              info={t.utilities.safeToSpendHorizonInfo}
              value={horizonMode}
              onChange={(v) => {
                const mode = v === "next_payday" ? "next_payday" : "month_end";
                setHorizonMode(mode);
                void updateSafeSpendHorizonSettings({ safeSpendHorizon: mode, safeSpendPayday: paydayDay });
              }}
              options={[
                { value: "month_end", label: t.utilities.safeToSpendHorizonMonthEnd },
                { value: "next_payday", label: t.utilities.safeToSpendHorizonNextPayday },
              ]}
              className="w-full min-w-0 sm:w-64 sm:shrink-0"
            />
            {horizonMode === "next_payday" ? (
              <div className="w-full min-w-0 sm:w-32 sm:shrink-0">
                <Input
                  label={t.utilities.safeToSpendPaydayDayLabel}
                  type="number"
                  min={1}
                  max={31}
                  value={String(paydayDay)}
                  onChange={(e) => {
                    const raw = Number(e.target.value);
                    if (!Number.isFinite(raw)) return;
                    const next = Math.min(31, Math.max(1, Math.trunc(raw)));
                    setPaydayDay(next);
                    void updateSafeSpendHorizonSettings({ safeSpendHorizon: horizonMode, safeSpendPayday: next });
                  }}
                />
              </div>
            ) : null}
          </div>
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
                label={deficit ? t.utilities.safeToSpendHeroLabelDeficit : t.utilities.safeToSpendHeroLabel}
                info={t.utilities.safeToSpendHeroInfo}
                value={fmt(deficit ? shortfall : safePool)}
                sublabel={deficit
                  ? t.utilities.safeToSpendHeroSublabel
                      .replace("{perDay}", fmt(0))
                      .replace("{days}", String(daysLeft))
                  : t.utilities.safeToSpendHeroSublabel
                      .replace("{perDay}", fmt(safePerDay))
                      .replace("{days}", String(daysLeft))}
                className="sm:col-span-2 [overflow-wrap:anywhere]"
              />
              <MetricTile
                label={t.utilities.safeToSpendPerDay}
                info={t.utilities.safeToSpendPerDayInfo}
                value={fmt(deficit ? 0 : safePerDay)}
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
