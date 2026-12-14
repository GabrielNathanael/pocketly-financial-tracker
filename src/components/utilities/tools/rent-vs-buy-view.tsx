"use client";

import { useEffect, useMemo, useState } from "react";
import { format, subDays } from "date-fns";
import { ChevronDown } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceDot,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Mascot } from "@/components/ui/mascot";
import {
  CurrencySelect,
  FieldLabel,
  MetricTile,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { ScenarioBar } from "../scenario-bar";
import { getUtilityAnalysisTransactions } from "@/actions/utilities-tools";
import { useLanguage } from "@/lib/i18n/language-context";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import {
  instantToDateStringInTimeZone,
  zonedTodayLocalNoon,
} from "@/lib/utils/date";
import {
  clampPercent,
  medianOf,
  parseNumberInput,
} from "@/lib/utilities/tool-math";
import { roundMoney } from "@/lib/utils/currency";

const MAX_HORIZON_YEARS = 30;
const MAX_TENOR_MONTHS = 360;
const HORIZON_PRESETS = [5, 10, 15, 20, 30];
const RENT_KEYWORD_RE = /rent|sewa/i;

interface RentVsBuySeriesPoint {
  year: number;
  buyNetCumulative: number;
  rentCumulative: number;
}

export function RentVsBuyView() {
  const { t } = useLanguage();
  const timeZone = useTimeZone();
  const formatMoney = useUtilityMoney();
  const [currency, setCurrency] = useState("IDR");
  const [propertyPrice, setPropertyPrice] = useState("500000000");
  const [downPaymentPercent, setDownPaymentPercent] = useState("20");
  const [mortgageRate, setMortgageRate] = useState("8");
  const [tenorYears, setTenorYears] = useState("20");
  const [monthlyRent, setMonthlyRent] = useState("3000000");
  const [rentIncrease, setRentIncrease] = useState("3");
  const [appreciation, setAppreciation] = useState("5");
  const [maintenancePercent, setMaintenancePercent] = useState("1");
  const [horizonYears, setHorizonYears] = useState("10");
  const [rentPrefillByCurrency, setRentPrefillByCurrency] = useState<
    Record<string, number>
  >({});

  const result = useMemo(() => {
    const price = Math.max(0, parseNumberInput(propertyPrice));
    const downPct = clampPercent(parseNumberInput(downPaymentPercent));
    const downPayment = roundMoney((price * downPct) / 100, currency);
    const principal = Math.max(0, roundMoney(price - downPayment, currency));
    const annualRatePercent = clampPercent(parseNumberInput(mortgageRate));
    const monthlyRate = annualRatePercent / 100 / 12;
    const tenorMonths = Math.min(
      MAX_TENOR_MONTHS,
      Math.max(0, Math.floor(parseNumberInput(tenorYears)) * 12),
    );
    const rentBase = Math.max(0, parseNumberInput(monthlyRent));
    const rentIncreasePercent = clampPercent(parseNumberInput(rentIncrease));
    const appreciationPercent = clampPercent(parseNumberInput(appreciation));
    const maintenancePct = clampPercent(parseNumberInput(maintenancePercent));
    const horizon = Math.min(
      MAX_HORIZON_YEARS,
      Math.max(0, Math.floor(parseNumberInput(horizonYears))),
    );

    // Monthly mortgage annuity (same reducing-balance formula as the loan simulator).
    let monthlyMortgage = 0;
    if (principal > 0 && tenorMonths >= 1) {
      let annuity: number;
      if (monthlyRate > 0) {
        const denominator = 1 - Math.pow(1 + monthlyRate, -tenorMonths);
        annuity =
          Number.isFinite(denominator) && denominator > 0
            ? (principal * monthlyRate) / denominator
            : principal / tenorMonths;
      } else {
        annuity = principal / tenorMonths;
      }
      monthlyMortgage = roundMoney(
        Number.isFinite(annuity) ? annuity : principal / tenorMonths,
        currency,
      );
    }

    const annualMaintenance = (price * maintenancePct) / 100;

    let balance = principal;
    let totalMortgagePaid = 0;
    let rentCumulative = 0;
    let maintenanceCumulative = 0;
    let breakEvenYear: number | null = null;
    let buyNetCostAtHorizon = 0;
    let rentCostAtHorizon = 0;
    let totalMortgagePaidAtHorizon = 0;
    let maintenanceAtHorizon = 0;
    let futureValueAtHorizon = 0;
    let remainingBalanceAtHorizon = 0;
    let monthIndex = 0;
    const series: RentVsBuySeriesPoint[] = [];

    for (let year = 1; year <= horizon; year += 1) {
      const rentThisYear =
        rentBase * Math.pow(1 + rentIncreasePercent / 100, year - 1) * 12;
      rentCumulative = roundMoney(rentCumulative + rentThisYear, currency);
      maintenanceCumulative = roundMoney(
        maintenanceCumulative + annualMaintenance,
        currency,
      );

      for (let month = 0; month < 12; month += 1) {
        if (monthIndex < tenorMonths && balance > 0 && monthlyMortgage > 0) {
          const isLast = monthIndex === tenorMonths - 1;
          const interestPart = roundMoney(balance * monthlyRate, currency);
          let principalPaid: number;
          if (isLast) {
            principalPaid = balance;
          } else {
            principalPaid = roundMoney(monthlyMortgage - interestPart, currency);
            if (principalPaid < 0) principalPaid = 0;
            if (principalPaid > balance) principalPaid = balance;
          }
          const payment = roundMoney(principalPaid + interestPart, currency);
          balance = isLast ? 0 : roundMoney(balance - principalPaid, currency);
          totalMortgagePaid = roundMoney(totalMortgagePaid + payment, currency);
        }
        monthIndex += 1;
      }

      const futureHomeValue =
        price * Math.pow(1 + appreciationPercent / 100, year);
      const buyNetCost =
        downPayment +
        totalMortgagePaid +
        maintenanceCumulative -
        (futureHomeValue - balance);

      // Series reuses the same rounded values the endpoint totals are
      // captured from below, so the last point equals buyNetCost/rentCost.
      series.push({
        year,
        buyNetCumulative: roundMoney(buyNetCost, currency),
        rentCumulative,
      });

      if (breakEvenYear === null && buyNetCost < rentCumulative) {
        breakEvenYear = year;
      }
      if (year === horizon) {
        buyNetCostAtHorizon = roundMoney(buyNetCost, currency);
        rentCostAtHorizon = rentCumulative;
        totalMortgagePaidAtHorizon = totalMortgagePaid;
        maintenanceAtHorizon = maintenanceCumulative;
        futureValueAtHorizon = futureHomeValue;
        remainingBalanceAtHorizon = balance;
      }
    }

    return {
      monthlyMortgage,
      buyNetCost: horizon >= 1 ? buyNetCostAtHorizon : 0,
      rentCost: horizon >= 1 ? rentCostAtHorizon : 0,
      breakEvenYear,
      horizonYears: horizon,
      downPayment,
      totalMortgagePaid: horizon >= 1 ? totalMortgagePaidAtHorizon : 0,
      maintenanceTotal: horizon >= 1 ? maintenanceAtHorizon : 0,
      futureValue: horizon >= 1 ? futureValueAtHorizon : 0,
      remainingBalance: horizon >= 1 ? remainingBalanceAtHorizon : 0,
      equity:
        horizon >= 1
          ? roundMoney(
              futureValueAtHorizon - remainingBalanceAtHorizon,
              currency,
            )
          : 0,
      series,
    };
  }, [
    propertyPrice,
    downPaymentPercent,
    mortgageRate,
    tenorYears,
    monthlyRent,
    rentIncrease,
    appreciation,
    maintenancePercent,
    horizonYears,
    currency,
  ]);

  // Rent prefill: 365d of expenses; per currency keep only the dominant
  // rent-like category group (by total spend), then take the median of its
  // complete-month sums, falling back to total/months when <2 complete months.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const today = zonedTodayLocalNoon(timeZone);
        const endDate = format(today, "yyyy-MM-dd");
        const startDate = format(subDays(today, 365), "yyyy-MM-dd");
        const startMonthKey = startDate.slice(0, 7);
        const currentMonthKey = endDate.slice(0, 7);
        const rows = await getUtilityAnalysisTransactions({
          startDate,
          endDate,
          limit: 5000,
        });
        if (cancelled) return;

        const groupsByCurrency = new Map<
          string,
          Map<string, { total: number; months: Map<string, number> }>
        >();
        for (const tx of rows) {
          const amount = Number(tx.amount);
          if (!Number.isFinite(amount) || amount <= 0) continue;
          const categoryName = tx.category?.name?.trim() ?? "";
          const description = tx.description?.trim() ?? "";
          if (
            !RENT_KEYWORD_RE.test(categoryName) &&
            !RENT_KEYWORD_RE.test(description)
          ) {
            continue;
          }
          const monthKey = instantToDateStringInTimeZone(
            tx.transaction_date,
            timeZone,
          ).slice(0, 7);
          if (!/^\d{4}-\d{2}$/.test(monthKey)) continue;
          const txCurrency = tx.currency || "IDR";
          const groupKey = categoryName
            ? categoryName.toLowerCase()
            : "__description__";
          const byGroup =
            groupsByCurrency.get(txCurrency) ??
            new Map<string, { total: number; months: Map<string, number> }>();
          const group = byGroup.get(groupKey) ?? {
            total: 0,
            months: new Map<string, number>(),
          };
          group.total += amount;
          group.months.set(monthKey, (group.months.get(monthKey) ?? 0) + amount);
          byGroup.set(groupKey, group);
          groupsByCurrency.set(txCurrency, byGroup);
        }

        const byCurrency: Record<string, number> = {};
        for (const [txCurrency, byGroup] of groupsByCurrency) {
          let dominant: { total: number; months: Map<string, number> } | null =
            null;
          for (const group of byGroup.values()) {
            if (!dominant || group.total > dominant.total) dominant = group;
          }
          if (!dominant || dominant.months.size === 0) continue;
          const completeMonthValues = [...dominant.months.entries()]
            .filter(
              ([monthKey]) =>
                monthKey > startMonthKey && monthKey < currentMonthKey,
            )
            .map(([, value]) => value);
          const monthly =
            completeMonthValues.length >= 2
              ? medianOf(completeMonthValues)
              : dominant.total / dominant.months.size;
          if (Number.isFinite(monthly) && monthly > 0) {
            byCurrency[txCurrency] = monthly;
          }
        }
        if (!cancelled && Object.keys(byCurrency).length > 0) {
          setRentPrefillByCurrency(byCurrency);
        }
      } catch {
        // Prefill is optional; the form keeps working without it.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [timeZone]);

  const payload = useMemo(
    () => ({
      currency,
      propertyPrice: Math.max(0, parseNumberInput(propertyPrice) || 0),
      downPaymentPct: Math.max(0, parseNumberInput(downPaymentPercent) || 0),
      mortgageRatePct: Math.max(0, parseNumberInput(mortgageRate) || 0),
      tenorYears: Math.max(0, parseNumberInput(tenorYears) || 0),
      monthlyRent: Math.max(0, parseNumberInput(monthlyRent) || 0),
      rentIncreasePct: Math.max(0, parseNumberInput(rentIncrease) || 0),
      appreciationPct: Math.max(0, parseNumberInput(appreciation) || 0),
      maintenancePct: Math.max(0, parseNumberInput(maintenancePercent) || 0),
      horizonYears: Math.max(0, parseNumberInput(horizonYears) || 0),
    }),
    [
      currency,
      propertyPrice,
      downPaymentPercent,
      mortgageRate,
      tenorYears,
      monthlyRent,
      rentIncrease,
      appreciation,
      maintenancePercent,
      horizonYears,
    ],
  );

  const fmt = (value: number) => formatMoney(value, currency);

  const autoName = t.utilities.rentVsBuyAutoName
    .replace("{price}", fmt(parseNumberInput(propertyPrice)))
    .replace("{rent}", fmt(parseNumberInput(monthlyRent)));

  const handleApplyScenario = (scenarioPayload: Record<string, unknown>) => {
    setCurrency(String(scenarioPayload.currency ?? "IDR"));
    setPropertyPrice(String(Number(scenarioPayload.propertyPrice) || 0));
    // Clamp applied scenario values to the same limits the inputs enforce,
    // so the displayed value always matches what the math uses.
    setDownPaymentPercent(
      String(
        Math.min(100, Math.max(0, Number(scenarioPayload.downPaymentPct) || 0)),
      ),
    );
    setMortgageRate(String(Number(scenarioPayload.mortgageRatePct) || 0));
    setTenorYears(
      String(
        Math.min(
          MAX_TENOR_MONTHS / 12,
          Math.max(0, Number(scenarioPayload.tenorYears) || 0),
        ),
      ),
    );
    setMonthlyRent(String(Number(scenarioPayload.monthlyRent) || 0));
    setRentIncrease(String(Number(scenarioPayload.rentIncreasePct) || 0));
    setAppreciation(String(Number(scenarioPayload.appreciationPct) || 0));
    setMaintenancePercent(String(Number(scenarioPayload.maintenancePct) || 0));
    setHorizonYears(
      String(
        Math.min(
          MAX_HORIZON_YEARS,
          Math.max(0, Number(scenarioPayload.horizonYears) || 0),
        ),
      ),
    );
  };

  const isInvalid =
    result.horizonYears < 1 || parseNumberInput(propertyPrice) <= 0;
  const difference = roundMoney(result.buyNetCost - result.rentCost, currency);
  const verdictText = (
    difference <= 0
      ? t.utilities.buyCheaperVerdict
      : t.utilities.rentCheaperVerdict
  )
    .replace("{amount}", fmt(Math.abs(difference)))
    .replace("{years}", String(result.horizonYears));
  const breakEvenValue =
    result.breakEvenYear !== null
      ? String(result.breakEvenYear)
      : t.utilities.neverBreakEven.replace(
          "{years}",
          String(result.horizonYears),
        );
  const breakEvenPoint =
    result.breakEvenYear !== null
      ? result.series.find((point) => point.year === result.breakEvenYear)
      : undefined;

  const rentPrefillAmount = rentPrefillByCurrency[currency] ?? null;

  const breakdownRows = [
    {
      label: t.utilities.rentVsBuyDownPaymentAmount,
      value: fmt(result.downPayment),
    },
    {
      label: t.utilities.rentVsBuyTotalMortgagePayments,
      value: fmt(result.totalMortgagePaid),
    },
    {
      label: t.utilities.rentVsBuyMaintenanceTotal,
      value: fmt(result.maintenanceTotal),
    },
    {
      label: t.utilities.rentVsBuyFutureValue,
      value: fmt(result.futureValue),
    },
    {
      label: t.utilities.rentVsBuyRemainingBalance,
      value: fmt(result.remainingBalance),
    },
    {
      label: t.utilities.rentVsBuyEquity,
      value: fmt(result.equity),
    },
    {
      label: t.utilities.rentVsBuyRentCost,
      value: fmt(result.rentCost),
    },
    {
      label: t.utilities.rentVsBuyBuyNetCost,
      value: fmt(result.buyNetCost),
    },
  ];

  return (
    <ToolShell
      title={t.utilities.rentVsBuyTitle}
      description={t.utilities.rentVsBuyDesc}
    >
      <ScenarioBar
        slug="rent-vs-buy"
        payload={payload}
        autoName={autoName}
        onApply={handleApplyScenario}
      />

      <ToolSection>
        <div className="flex flex-col gap-3 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.rentVsBuyPriceHorizonSection}
          </h3>
          <div className="grid sm:grid-cols-2 gap-3">
          <CurrencySelect
            label={t.utilities.toolCurrencyLabel}
            info={t.utilities.rentVsBuyCurrencyInfo}
            value={currency}
            onChange={setCurrency}
          />
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.rentVsBuyPropertyPriceInfo}>
              {t.utilities.rentVsBuyPropertyPrice}
            </FieldLabel>
            <Input
              type="number"
              currency={currency}
              step="any"
              placeholder="0"
              value={propertyPrice}
              onChange={(e) => setPropertyPrice(e.target.value)}
              aria-label={t.utilities.rentVsBuyPropertyPrice}
              className="font-mono tnum"
            />
          </div>
          <div className="flex flex-col gap-1.5 min-w-0 sm:col-span-2">
            <FieldLabel info={t.utilities.rentVsBuyHorizonInfo}>
              {t.utilities.rentVsBuyHorizonYears}
            </FieldLabel>
            <Input
              type="number"
              numberMode="decimal"
              numberDecimalScale={0}
              max={MAX_HORIZON_YEARS}
              placeholder="0"
              value={horizonYears}
              onChange={(e) => setHorizonYears(e.target.value)}
              aria-label={t.utilities.rentVsBuyHorizonYears}
              className="font-mono tnum"
            />
            <div className="flex flex-wrap gap-2 min-w-0">
              {HORIZON_PRESETS.map((preset) => (
                <Button
                  key={preset}
                  type="button"
                  variant="flat"
                  size="sm"
                  className="font-mono tnum"
                  aria-pressed={result.horizonYears === preset}
                  onClick={() => setHorizonYears(String(preset))}
                >
                  {preset}
                </Button>
              ))}
            </div>
          </div>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-border pt-4 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.rentVsBuyPurchaseSection}
          </h3>
          <div className="grid sm:grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.rentVsBuyDownPaymentPercentInfo}>
              {t.utilities.rentVsBuyDownPaymentPercent}
            </FieldLabel>
            <Input
              type="number"
              numberMode="decimal"
              step="any"
              max={100}
              rightIcon="%"
              placeholder="0"
              value={downPaymentPercent}
              onChange={(e) => setDownPaymentPercent(e.target.value)}
              aria-label={t.utilities.rentVsBuyDownPaymentPercent}
              className="font-mono tnum"
            />
          </div>
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.rentVsBuyMortgageRateInfo}>
              {t.utilities.rentVsBuyMortgageRate}
            </FieldLabel>
            <Input
              type="number"
              numberMode="decimal"
              step="any"
              rightIcon="%"
              placeholder="0"
              value={mortgageRate}
              onChange={(e) => setMortgageRate(e.target.value)}
              aria-label={t.utilities.rentVsBuyMortgageRate}
              className="font-mono tnum"
            />
          </div>
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.rentVsBuyTenorYearsInfo}>
              {t.utilities.rentVsBuyTenorYears}
            </FieldLabel>
            <Input
              type="number"
              numberMode="decimal"
              numberDecimalScale={0}
              max={MAX_TENOR_MONTHS / 12}
              rightIcon={t.utilities.rentVsBuyYearsSuffix}
              placeholder="0"
              value={tenorYears}
              onChange={(e) => setTenorYears(e.target.value)}
              aria-label={t.utilities.rentVsBuyTenorYears}
              className="font-mono tnum"
            />
          </div>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-border pt-4 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.rentVsBuyRentSection}
          </h3>
          <div className="grid sm:grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.rentVsBuyMonthlyRentInfo}>
              {t.utilities.rentVsBuyMonthlyRent}
            </FieldLabel>
            <Input
              type="number"
              currency={currency}
              step="any"
              placeholder="0"
              value={monthlyRent}
              onChange={(e) => setMonthlyRent(e.target.value)}
              aria-label={t.utilities.rentVsBuyMonthlyRent}
              className="font-mono tnum"
            />
            {rentPrefillAmount !== null && rentPrefillAmount > 0 ? (
              <Button
                type="button"
                variant="flat"
                size="sm"
                className="self-start h-auto min-h-8 max-w-full whitespace-normal break-words [overflow-wrap:anywhere] text-left justify-start"
                onClick={() =>
                  setMonthlyRent(
                    String(roundMoney(rentPrefillAmount, currency)),
                  )
                }
              >
                {t.utilities.rentVsBuyUseRentFromHistory.replace(
                  "{amount}",
                  fmt(rentPrefillAmount),
                )}
              </Button>
            ) : null}
          </div>
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.rentVsBuyRentIncreaseInfo}>
              {t.utilities.rentVsBuyRentIncrease}
            </FieldLabel>
            <Input
              type="number"
              numberMode="decimal"
              step="any"
              rightIcon="%"
              placeholder="0"
              value={rentIncrease}
              onChange={(e) => setRentIncrease(e.target.value)}
              aria-label={t.utilities.rentVsBuyRentIncrease}
              className="font-mono tnum"
            />
          </div>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-border pt-4 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.rentVsBuyMarketAssumptionsSection}
          </h3>
          <div className="grid sm:grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.rentVsBuyAppreciationInfo}>
              {t.utilities.rentVsBuyAppreciation}
            </FieldLabel>
            <Input
              type="number"
              numberMode="decimal"
              step="any"
              rightIcon="%"
              placeholder="0"
              value={appreciation}
              onChange={(e) => setAppreciation(e.target.value)}
              aria-label={t.utilities.rentVsBuyAppreciation}
              className="font-mono tnum"
            />
          </div>
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.rentVsBuyMaintenanceInfo}>
              {t.utilities.rentVsBuyMaintenance}
            </FieldLabel>
            <Input
              type="number"
              numberMode="decimal"
              step="any"
              rightIcon="%"
              placeholder="0"
              value={maintenancePercent}
              onChange={(e) => setMaintenancePercent(e.target.value)}
              aria-label={t.utilities.rentVsBuyMaintenance}
              className="font-mono tnum"
            />
          </div>
          </div>
        </div>

        <div className="flex flex-col gap-4 border-t border-border pt-4 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.toolResultLabel}
          </h3>
        {isInvalid ? (
          <div className="glass-soft rounded-xl p-4 min-w-0 flex items-center gap-3">
            <Mascot mood="shrug" interactive={false} showTip={false} className="w-10 h-10 sm:w-12 sm:h-12 shrink-0" />
            <p className="text-sm leading-relaxed text-foreground min-w-0 flex-1 break-words">
              {t.utilities.rentVsBuyInvalidHint}
            </p>
          </div>
        ) : (
          <>
            <div className="grid sm:grid-cols-2 gap-3 min-w-0">
              <MetricTile
                size="hero"
                label={t.utilities.rentVsBuyDifference}
                value={verdictText}
                sublabel={`${t.utilities.rentVsBuyMortgageMonthly}: ${fmt(result.monthlyMortgage)}`}
                info={t.utilities.rentVsBuyVerdictInfo}
                className="min-w-0 [&>*]:break-words [&>*]:[overflow-wrap:anywhere]"
              />
              <MetricTile
                size="hero"
                label={t.utilities.rentVsBuyBreakEvenYear}
                value={breakEvenValue}
                info={t.utilities.rentVsBuyBreakEvenYearInfo}
                className="border border-border-strong min-w-0 [&>*]:break-words [&>*]:[overflow-wrap:anywhere]"
              />
            </div>

            {result.series.length > 0 ? (
              <div className="flex flex-col gap-2 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <FieldLabel info={t.utilities.rentVsBuyChartInfo}>
                    {t.utilities.rentVsBuyCumulativeChartTitle}
                  </FieldLabel>
                  <div className="flex flex-wrap items-center gap-3 text-[10px] font-bold font-mono min-w-0">
                    <span className="flex items-center gap-1.5 text-foreground-secondary min-w-0 break-words [overflow-wrap:anywhere]">
                      <span className="w-2 h-2 shrink-0 rounded-full bg-chart-1" />
                      {t.utilities.rentVsBuyBuyNetCost}
                    </span>
                    <span className="flex items-center gap-1.5 text-foreground-secondary min-w-0 break-words [overflow-wrap:anywhere]">
                      <span className="w-2 h-2 shrink-0 rounded-full bg-chart-2" />
                      {t.utilities.rentVsBuyRentCost}
                    </span>
                  </div>
                </div>
                <div className="w-full min-w-0">
                <ResponsiveContainer width="100%" height={220}>
                  <LineChart
                    data={result.series}
                    margin={{ top: 16, right: 8, left: 0, bottom: 4 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="var(--token-border)"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="year"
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
                          | RentVsBuySeriesPoint
                          | undefined;
                        return (
                          <div
                            style={{ fontSize: 11, borderRadius: 12 }}
                            className="glass px-2.5 py-2"
                          >
                            <div className="mb-1 font-bold text-foreground">
                              {String(label ?? "")}
                            </div>
                            <div className="flex items-center justify-between gap-4">
                              <span className="text-foreground-secondary">
                                {t.utilities.rentVsBuyBuyNetCost}
                              </span>
                              <span className="font-mono font-bold tnum text-foreground">
                                {fmt(Number(point?.buyNetCumulative ?? 0))}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-4">
                              <span className="text-foreground-secondary">
                                {t.utilities.rentVsBuyRentCost}
                              </span>
                              <span className="font-mono font-bold tnum text-foreground">
                                {fmt(Number(point?.rentCumulative ?? 0))}
                              </span>
                            </div>
                          </div>
                        );
                      }}
                    />
                    {breakEvenPoint ? (
                      <ReferenceDot
                        x={breakEvenPoint.year}
                        y={breakEvenPoint.buyNetCumulative}
                        r={5}
                        fill="var(--token-chart-2)"
                        stroke="var(--token-surface)"
                        strokeWidth={1.5}
                      />
                    ) : null}
                    <Line
                      type="monotone"
                      dataKey="buyNetCumulative"
                      name={t.utilities.rentVsBuyBuyNetCost}
                      stroke="var(--token-chart-1)"
                      strokeWidth={2}
                      dot={false}
                      activeDot={{ r: 3 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="rentCumulative"
                      name={t.utilities.rentVsBuyRentCost}
                      stroke="var(--token-chart-2)"
                      strokeWidth={2}
                      dot={false}
                      activeDot={{ r: 3 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
                </div>
              </div>
            ) : null}

            <details className="group glass-soft rounded-xl p-3.5 min-w-0">
              <summary className="cursor-pointer flex items-center justify-between gap-2 text-sm font-bold text-foreground list-none [&::-webkit-details-marker]:hidden">
                <span>{t.utilities.rentVsBuyBreakdownTitle}</span>
                <ChevronDown className="h-4 w-4 shrink-0 text-foreground-secondary transition-transform group-open:rotate-180" />
              </summary>
              <div className="mt-3 flex flex-col gap-2">
                {breakdownRows.map((row) => (
                  <div
                    key={row.label}
                    className="flex flex-col gap-0.5 min-w-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                  >
                    <span className="text-[11px] text-foreground-secondary min-w-0 break-words [overflow-wrap:anywhere]">
                      {row.label}
                    </span>
                    <span className="font-mono font-bold tnum text-sm text-foreground min-w-0 break-words [overflow-wrap:anywhere] sm:text-right">
                      {row.value}
                    </span>
                  </div>
                ))}
              </div>
            </details>
          </>
        )}
        <p className="text-[11px] text-foreground-secondary">
          {t.utilities.toolDisclaimerEstimate}
        </p>
        </div>
      </ToolSection>
    </ToolShell>
  );
}
