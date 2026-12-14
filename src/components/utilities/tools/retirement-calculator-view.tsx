"use client";

import { useEffect, useMemo, useState } from "react";
import { format, subDays } from "date-fns";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { getAccounts } from "@/actions/accounts";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Mascot } from "@/components/ui/mascot";
import {
  CurrencySelect,
  FieldLabel,
  InfoPopover,
  MetricTile,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { ScenarioBar } from "../scenario-bar";
import { useLanguage } from "@/lib/i18n/language-context";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { clamp, clampPercent, parseNumberInput } from "@/lib/utilities/tool-math";
import { roundMoney } from "@/lib/utils/currency";
import {
  instantToDateStringInTimeZone,
  zonedTodayLocalNoon,
} from "@/lib/utils/date";

const MAX_RETIREMENT_YEARS = 50;
const EXPENSE_WINDOW_DAYS = 90;

// AccountType literals (src/types/database.ts): bank | cash | ewallet |
// credit_card | investment. Savings prefill sums active liquid accounts
// plus investment accounts; credit_card balances are debt, not savings.
const SAVINGS_ACCOUNT_TYPES = new Set<string>([
  "bank",
  "cash",
  "ewallet",
  "investment",
]);

type Accounts = Awaited<ReturnType<typeof getAccounts>>;

export function RetirementCalculatorView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const timeZone = useTimeZone();
  const [currency, setCurrency] = useState("IDR");
  const [currentAge, setCurrentAge] = useState("30");
  const [retirementAge, setRetirementAge] = useState("55");
  const [currentSavings, setCurrentSavings] = useState("50000000");
  const [monthlyContribution, setMonthlyContribution] = useState("2000000");
  const [annualReturn, setAnnualReturn] = useState("7");
  const [inflation, setInflation] = useState("3");
  const [monthlyBudgetToday, setMonthlyBudgetToday] = useState("5000000");
  const [retirementLengthYears, setRetirementLengthYears] = useState("20");

  // Read-only prefill datasets, fetched once on mount and cached in state;
  // chips recompute visibility/value from these rows on currency change.
  const [accounts, setAccounts] = useState<Accounts>([]);
  const [expenses, setExpenses] = useState<UtilityAnalysisTransaction[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const today = zonedTodayLocalNoon(timeZone);
        const startDate = format(subDays(today, EXPENSE_WINDOW_DAYS), "yyyy-MM-dd");
        const endDate = format(today, "yyyy-MM-dd");
        const [accountsResult, expensesResult] = await Promise.allSettled([
          getAccounts(),
          getUtilityAnalysisTransactions({
            startDate,
            endDate,
            types: ["expense"],
            limit: 5000,
          }),
        ]);
        if (cancelled) return;
        if (accountsResult.status === "fulfilled") setAccounts(accountsResult.value);
        if (expensesResult.status === "fulfilled") setExpenses(expensesResult.value);
      } catch {
        // Prefill chips are optional; failures simply leave them hidden.
      }
    })();
    return () => {
      cancelled = true;
    };
    // Mount-only fetch (timeZone is read for the initial window bounds);
    // later currency changes reuse the cached rows above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentAgeValue = Math.floor(clamp(parseNumberInput(currentAge), 0, 150));
  const retirementAgeValue = Math.floor(
    clamp(parseNumberInput(retirementAge), 0, 150),
  );
  const yearsToRetirement = Math.max(0, retirementAgeValue - currentAgeValue);
  const invalidAge = retirementAgeValue <= currentAgeValue;
  const currentSavingsValue = Math.max(0, parseNumberInput(currentSavings));
  const monthlyContributionValue = Math.max(
    0,
    parseNumberInput(monthlyContribution),
  );
  const annualReturnPct = clampPercent(parseNumberInput(annualReturn));
  const inflationPct = clampPercent(parseNumberInput(inflation));
  const monthlyBudgetTodayValue = Math.max(
    0,
    parseNumberInput(monthlyBudgetToday),
  );
  const retirementLengthYearsValue = Math.max(
    0,
    Math.floor(parseNumberInput(retirementLengthYears)),
  );

  const result = useMemo(() => {
    const months = yearsToRetirement * 12;
    const savings = currentSavingsValue;
    const contribution = monthlyContributionValue;
    const monthlyRate = annualReturnPct / 100 / 12;
    const budgetToday = monthlyBudgetTodayValue;
    const retirementYears = Math.min(
      MAX_RETIREMENT_YEARS,
      retirementLengthYearsValue,
    );

    const growth = Math.pow(1 + monthlyRate, months);
    const growthSafe = Number.isFinite(growth) ? growth : 1;
    const savingsFutureValue = savings * growthSafe;
    const contributionsFutureValue =
      monthlyRate > 0 && Number.isFinite(growth)
        ? contribution * ((growth - 1) / monthlyRate)
        : contribution * months;
    const projected = roundMoney(
      savingsFutureValue + contributionsFutureValue,
      currency,
    );

    // Yearly series replicating the endpoint accumulation above per year:
    // at year k (k*12 months) the same lump-plus-annuity formula applies,
    // so the final point (k = yearsToRetirement) lands exactly on
    // `projected` after the same roundMoney.
    const chartData = Array.from({ length: yearsToRetirement + 1 }, (_, k) => {
      const monthsAtYear = k * 12;
      const growthAtYear = Math.pow(1 + monthlyRate, monthsAtYear);
      const growthAtYearSafe = Number.isFinite(growthAtYear) ? growthAtYear : 1;
      const savingsAtYear = savings * growthAtYearSafe;
      const contributionsAtYear =
        monthlyRate > 0 && Number.isFinite(growthAtYear)
          ? contribution * ((growthAtYear - 1) / monthlyRate)
          : contribution * monthsAtYear;
      return {
        age: currentAgeValue + k,
        balance: roundMoney(savingsAtYear + contributionsAtYear, currency),
      };
    });

    // Simple undiscounted estimate: today's monthly budget inflated to
    // retirement, then multiplied by the number of retirement months.
    const inflationFactor = Math.pow(1 + inflationPct / 100, yearsToRetirement);
    const inflationFactorSafe = Number.isFinite(inflationFactor)
      ? inflationFactor
      : 1;
    const needed = roundMoney(
      budgetToday * inflationFactorSafe * 12 * retirementYears,
      currency,
    );
    const inflatedMonthlyBudget = roundMoney(
      budgetToday * inflationFactorSafe,
      currency,
    );

    // Signed gap for display (needed − projected, unclamped); the extra
    // monthly computation below keeps using the non-negative gap.
    const signedGap = roundMoney(needed - projected, currency);
    const gap = Math.max(0, signedGap);

    let extraMonthly: number | null = null;
    if (gap <= 0) {
      extraMonthly = 0;
    } else if (months >= 1) {
      let raw: number;
      if (monthlyRate > 0 && Number.isFinite(growth) && growth > 1) {
        raw = (gap * monthlyRate) / (growth - 1);
      } else {
        raw = gap / months;
      }
      extraMonthly = Number.isFinite(raw) ? roundMoney(raw, currency) : null;
    }

    const chartYMax = Math.max(
      needed,
      ...chartData.map((point) => point.balance),
      1,
    );

    return {
      projected,
      needed,
      signedGap,
      extraMonthly,
      inflatedMonthlyBudget,
      chartData,
      chartYMax,
    };
  }, [
    currency,
    yearsToRetirement,
    currentAgeValue,
    currentSavingsValue,
    monthlyContributionValue,
    annualReturnPct,
    inflationPct,
    monthlyBudgetTodayValue,
    retirementLengthYearsValue,
  ]);

  const savingsFromAccounts = useMemo(() => {
    let total = 0;
    for (const account of accounts) {
      if (!account.is_active) continue;
      if (!SAVINGS_ACCOUNT_TYPES.has(account.type)) continue;
      if ((account.currency || "IDR") !== currency) continue;
      const balance = Number(account.current_balance);
      if (Number.isFinite(balance)) total += balance;
    }
    return total > 0 ? roundMoney(total, currency) : 0;
  }, [accounts, currency]);

  const budgetFromSpending = useMemo(() => {
    let total = 0;
    const monthsCovered = new Set<string>();
    for (const tx of expenses) {
      if ((tx.currency || "IDR") !== currency) continue;
      const amount = Number(tx.amount);
      if (!Number.isFinite(amount)) continue;
      total += amount;
      monthsCovered.add(
        instantToDateStringInTimeZone(tx.transaction_date, timeZone).slice(0, 7),
      );
    }
    // The fetch window is a fixed EXPENSE_WINDOW_DAYS (90 days), so spread the
    // total over 3 months. Dividing by the touched calendar-month keys (3-4)
    // understates the monthly budget whenever the window spans 4 months.
    return monthsCovered.size > 0 && total > 0
      ? roundMoney(total / (EXPENSE_WINDOW_DAYS / 30), currency)
      : 0;
  }, [expenses, currency, timeZone]);

  const fmt = (value: number) => formatMoney(value, currency);

  const payload = {
    currency,
    currentAge: currentAgeValue,
    retirementAge: retirementAgeValue,
    currentSavings: currentSavingsValue,
    monthlyContribution: monthlyContributionValue,
    annualReturnPct,
    inflationPct,
    monthlyBudgetToday: monthlyBudgetTodayValue,
    retirementLengthYears: retirementLengthYearsValue,
  };

  const autoName = t.utilities.retirementAutoName
    .replace("{age}", String(retirementAgeValue))
    .replace("{contribution}", fmt(monthlyContributionValue));

  const handleApplyScenario = (scenarioPayload: Record<string, unknown>) => {
    setCurrency(String(scenarioPayload.currency ?? "IDR"));
    setCurrentAge(String(Number(scenarioPayload.currentAge) || 0));
    setRetirementAge(String(Number(scenarioPayload.retirementAge) || 0));
    setCurrentSavings(String(Number(scenarioPayload.currentSavings) || 0));
    setMonthlyContribution(
      String(Number(scenarioPayload.monthlyContribution) || 0),
    );
    setAnnualReturn(String(Number(scenarioPayload.annualReturnPct) || 0));
    setInflation(String(Number(scenarioPayload.inflationPct) || 0));
    setMonthlyBudgetToday(
      String(Number(scenarioPayload.monthlyBudgetToday) || 0),
    );
    setRetirementLengthYears(
      String(Number(scenarioPayload.retirementLengthYears) || 0),
    );
  };

  const isShortfall = result.signedGap > 0;
  const extraMonthly = result.extraMonthly ?? 0;
  const requiredMonthly =
    monthlyContributionValue + Math.max(extraMonthly, 0);
  const requiredMonthlySublabel =
    extraMonthly > 0
      ? t.utilities.retirementRequiredMonthlyBreakdown
          .replace("{current}", fmt(monthlyContributionValue))
          .replace("{extra}", fmt(extraMonthly))
      : undefined;

  return (
    <ToolShell
      title={t.utilities.retirementTitle}
      description={t.utilities.retirementDesc}
    >
      <ScenarioBar
        slug="retirement-calculator"
        payload={payload}
        autoName={autoName}
        onApply={handleApplyScenario}
      />

      <ToolSection>
        <CurrencySelect
          label={t.utilities.toolCurrencyLabel}
          info={t.utilities.toolInfoRetirementCurrency}
          value={currency}
          onChange={setCurrency}
        />

        <div className="flex flex-col gap-3 border-t border-border pt-4 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.retirementAgeSection}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-0">
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoRetirementCurrentAge}>
                {t.utilities.retirementCurrentAge}
              </FieldLabel>
              <Input
                type="number"
                aria-label={t.utilities.retirementCurrentAge}
                numberMode="decimal"
                numberDecimalScale={0}
                placeholder="0"
                value={currentAge}
                onChange={(e) => setCurrentAge(e.target.value)}
                className="font-mono tnum"
              />
            </div>
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoRetirementRetirementAge}>
                {t.utilities.retirementRetirementAge}
              </FieldLabel>
              <Input
                type="number"
                aria-label={t.utilities.retirementRetirementAge}
                numberMode="decimal"
                numberDecimalScale={0}
                placeholder="0"
                value={retirementAge}
                onChange={(e) => setRetirementAge(e.target.value)}
                className="font-mono tnum"
              />
            </div>
          </div>
          {invalidAge ? (
            <p className="text-[11px] font-semibold text-destructive">
              {t.utilities.retirementAgeInvalid}
            </p>
          ) : yearsToRetirement > 0 ? (
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.retirementYearsToRetirementHint.replace(
                "{years}",
                String(yearsToRetirement),
              )}
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-3 border-t border-border pt-4 min-w-0">
          <div className="flex items-center gap-1">
            <h3 className="text-sm font-bold text-foreground">
              {t.utilities.retirementCurrentSavings}
            </h3>
            <InfoPopover text={t.utilities.toolInfoRetirementCurrentSavings} />
          </div>
          <div className="flex flex-col gap-1.5 min-w-0">
            <Input
              type="number"
              currency={currency}
              step="any"
              placeholder="0"
              value={currentSavings}
              onChange={(e) => setCurrentSavings(e.target.value)}
              aria-label={t.utilities.retirementCurrentSavings}
              className="font-mono tnum"
            />
            {savingsFromAccounts > 0 ? (
              <Button
                type="button"
                variant="flat"
                size="sm"
                className="self-start max-w-full min-w-0 whitespace-normal break-words [overflow-wrap:anywhere] h-auto min-h-8 text-left leading-snug font-mono tnum"
                onClick={() => setCurrentSavings(String(savingsFromAccounts))}
              >
                {t.utilities.retirementSavingsFromAccounts.replace(
                  "{amount}",
                  fmt(savingsFromAccounts),
                )}
              </Button>
            ) : null}
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-border pt-4 min-w-0">
          <div className="flex items-center gap-1">
            <h3 className="text-sm font-bold text-foreground">
              {t.utilities.retirementMonthlyContribution}
            </h3>
            <InfoPopover
              text={t.utilities.toolInfoRetirementMonthlyContribution}
            />
          </div>
          <Input
            type="number"
            currency={currency}
            step="any"
            placeholder="0"
            value={monthlyContribution}
            onChange={(e) => setMonthlyContribution(e.target.value)}
            aria-label={t.utilities.retirementMonthlyContribution}
            className="font-mono tnum"
          />
        </div>

        <div className="flex flex-col gap-3 border-t border-border pt-4 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.retirementLifestyleSection}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-0">
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoRetirementMonthlyBudgetToday}>
                {t.utilities.retirementMonthlyBudgetToday}
              </FieldLabel>
              <Input
                type="number"
                aria-label={t.utilities.retirementMonthlyBudgetToday}
                currency={currency}
                step="any"
                placeholder="0"
                value={monthlyBudgetToday}
                onChange={(e) => setMonthlyBudgetToday(e.target.value)}
                className="font-mono tnum"
              />
              {budgetFromSpending > 0 ? (
                <Button
                  type="button"
                  variant="flat"
                  size="sm"
                  className="self-start max-w-full min-w-0 whitespace-normal break-words [overflow-wrap:anywhere] h-auto min-h-8 text-left leading-snug font-mono tnum"
                  onClick={() =>
                    setMonthlyBudgetToday(String(budgetFromSpending))
                  }
                >
                  {t.utilities.retirementBudgetFromSpending.replace(
                    "{amount}",
                    fmt(budgetFromSpending),
                  )}
                </Button>
              ) : null}
            </div>
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoRetirementLengthYears}>
                {t.utilities.retirementLengthYears}
              </FieldLabel>
              <Input
                type="number"
                aria-label={t.utilities.retirementLengthYears}
                numberMode="decimal"
                numberDecimalScale={0}
                max={MAX_RETIREMENT_YEARS}
                placeholder="0"
                value={retirementLengthYears}
                onChange={(e) => setRetirementLengthYears(e.target.value)}
                className="font-mono tnum"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-border pt-4 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.investmentSimulatorAssumptions}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-0">
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoRetirementAnnualReturn}>
                {t.utilities.retirementAnnualReturn}
              </FieldLabel>
              <Input
                type="number"
                aria-label={t.utilities.retirementAnnualReturn}
                numberMode="decimal"
                step="any"
                rightIcon="%"
                placeholder="0"
                value={annualReturn}
                onChange={(e) => setAnnualReturn(e.target.value)}
                className="font-mono tnum"
              />
            </div>
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoRetirementInflation}>
                {t.utilities.retirementInflation}
              </FieldLabel>
              <Input
                type="number"
                aria-label={t.utilities.retirementInflation}
                numberMode="decimal"
                step="any"
                rightIcon="%"
                placeholder="0"
                value={inflation}
                onChange={(e) => setInflation(e.target.value)}
                className="font-mono tnum"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-4 border-t border-border pt-4 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.toolResultLabel}
          </h3>
        {invalidAge ? (
          <div className="glass-soft rounded-xl p-4 min-w-0 flex items-center gap-3">
            <Mascot mood="shrug" interactive={false} showTip={false} className="w-12 h-12 shrink-0" />
            <p className="text-sm text-foreground min-w-0 flex-1 break-words">
              {t.utilities.retirementAgeInvalid}
            </p>
          </div>
        ) : (
          <>
            <MetricTile
              size="hero"
              tone={isShortfall ? "danger" : "default"}
              info={t.utilities.toolInfoRetirementGap}
              label={
                isShortfall
                  ? t.utilities.retirementGapShortfall
                  : t.utilities.retirementGapSurplus
              }
              value={fmt(Math.abs(result.signedGap))}
              className="min-w-0 break-words [overflow-wrap:anywhere]"
            />
            <MetricTile
              label={t.utilities.retirementRequiredMonthly}
              info={t.utilities.toolInfoRetirementRequiredMonthly}
              value={fmt(requiredMonthly)}
              sublabel={requiredMonthlySublabel}
              className="border border-border-strong min-w-0 break-words [overflow-wrap:anywhere]"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 min-w-0">
              <MetricTile
                label={t.utilities.retirementProjected}
                value={fmt(result.projected)}
                className="min-w-0 break-words [overflow-wrap:anywhere]"
              />
              <MetricTile
                label={t.utilities.retirementNeeded}
                value={fmt(result.needed)}
                info={t.utilities.toolInfoRetirementNeeded}
                className="min-w-0 break-words [overflow-wrap:anywhere]"
              />
            </div>
            <div className="flex flex-col gap-2 rounded-xl glass-soft p-3.5 min-w-0">
              <div className="flex items-start justify-between gap-3 min-w-0">
                <span className="flex-1 min-w-0 break-words text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.utilities.retirementMonthlyBudgetToday}
                </span>
                <span className="min-w-0 max-w-full text-right break-words [overflow-wrap:anywhere] font-mono tnum text-sm font-semibold text-foreground">
                  {fmt(monthlyBudgetTodayValue)}
                </span>
              </div>
              <div className="flex items-start justify-between gap-3 min-w-0">
                <span className="flex-1 min-w-0 break-words text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.utilities.retirementMonthlyBudgetAtRetirement}
                </span>
                <span className="min-w-0 max-w-full text-right break-words [overflow-wrap:anywhere] font-mono tnum text-sm font-semibold text-foreground">
                  {fmt(result.inflatedMonthlyBudget)}
                </span>
              </div>
            </div>
            {result.chartData.length > 1 ? (
              <div className="flex w-full flex-col gap-2 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <h3 className="text-sm font-bold text-foreground">
                      {t.utilities.retirementChartTitle}
                    </h3>
                    <InfoPopover text={t.utilities.toolInfoRetirementChart} />
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[10px] font-bold font-mono">
                    <span className="flex items-center gap-1.5 text-foreground-secondary">
                      <span className="w-2 h-2 rounded-full bg-chart-1" />
                      {t.utilities.retirementProjected}
                    </span>
                    <span className="flex items-center gap-1.5 text-foreground-secondary">
                      <span className="inline-block h-0 w-4 border-t-2 border-dashed border-destructive" />
                      {t.utilities.retirementNeeded}
                    </span>
                  </div>
                </div>
                <div className="w-full min-w-0">
                <ResponsiveContainer width="100%" height={220}>
                  <AreaChart
                    data={result.chartData}
                    margin={{ top: 16, right: 8, left: 0, bottom: 4 }}
                  >
                    <defs>
                      <linearGradient
                        id="retirementProjectionFill"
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
                      dataKey="age"
                      tick={{
                        fontSize: 9,
                        fill: "var(--token-foreground-muted)",
                      }}
                      axisLine={false}
                      tickLine={false}
                      minTickGap={40}
                      tickMargin={4}
                      tickFormatter={(value: number) => String(value)}
                    />
                    <YAxis
                      domain={[0, result.chartYMax]}
                      tick={{
                        fontSize: 9,
                        fill: "var(--token-foreground-muted)",
                      }}
                      axisLine={false}
                      tickLine={false}
                      width={88}
                      tickMargin={4}
                      tickFormatter={(value: number) => fmt(Number(value))}
                    />
                    <Tooltip
                      wrapperStyle={{ zIndex: 60, pointerEvents: "none" }}
                      content={({ active, payload: tooltipPayload, label }) => {
                        if (!active || !tooltipPayload?.length) return null;
                        const point = tooltipPayload[0]?.payload as
                          | { age?: number; balance?: number }
                          | undefined;
                        return (
                          <div
                            style={{ fontSize: 11, borderRadius: 12 }}
                            className="glass px-2.5 py-2"
                          >
                            <div className="mb-1 font-bold text-foreground">
                              {String(point?.age ?? label ?? "")}
                            </div>
                            <div className="flex items-center justify-between gap-4">
                              <span className="text-foreground-secondary">
                                {t.utilities.retirementProjected}
                              </span>
                              <span className="font-mono font-bold tnum text-foreground">
                                {fmt(Number(point?.balance ?? 0))}
                              </span>
                            </div>
                          </div>
                        );
                      }}
                    />
                    {result.needed > 0 ? (
                      <ReferenceLine
                        y={result.needed}
                        stroke="var(--token-destructive)"
                        strokeDasharray="4 4"
                      />
                    ) : null}
                    <Area
                      type="monotone"
                      dataKey="balance"
                      name={t.utilities.retirementProjected}
                      stroke="var(--token-chart-1)"
                      strokeWidth={2}
                      fill="url(#retirementProjectionFill)"
                      dot={false}
                      activeDot={{ r: 3 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
                </div>
              </div>
            ) : null}
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.toolDisclaimerEstimate}
            </p>
          </>
        )}
        </div>
      </ToolSection>
    </ToolShell>
  );
}
