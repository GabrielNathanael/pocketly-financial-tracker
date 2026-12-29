"use client";

import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { clamp, parseNumberInput } from "@/lib/utilities/tool-math";
import { getCurrencyPickerOptions } from "@/lib/constants/currencies";
import { roundMoney } from "@/lib/utils/currency";

const MAX_YEARS = 100;
const MAX_RATE_PERCENT = 100;
const YEARS_PRESETS = [5, 10, 20, 30];

/** Monthly-compounded future value of an initial deposit plus monthly deposits. */
function futureValueAt(
  initial: number,
  monthly: number,
  monthlyRate: number,
  months: number,
): number {
  if (months <= 0) return Number.isFinite(initial) ? initial : 0;
  if (monthlyRate === 0) return initial + monthly * months;
  const growth = Math.pow(1 + monthlyRate, months);
  const value = initial * growth + monthly * ((growth - 1) / monthlyRate);
  return Number.isFinite(value) ? value : 0;
}

export function InvestmentSimulatorView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const money = (value: number, currency: string): string => {
    const safe = Number.isFinite(value) ? value : 0;
    return formatMoney(roundMoney(safe, currency), currency);
  };
  const [initialInput, setInitialInput] = useState("10000000");
  const [monthlyInput, setMonthlyInput] = useState("1000000");
  const [yearsInput, setYearsInput] = useState("10");
  const [returnInput, setReturnInput] = useState("10");
  const [inflationInput, setInflationInput] = useState("3");
  const [currency, setCurrency] = useState("IDR");

  const currencyOptions = useMemo(() => {
    const codes = getCurrencyPickerOptions().map((option) => option.code);
    return codes.includes(currency) ? codes : [currency, ...codes];
  }, [currency]);

  const initial = clamp(parseNumberInput(initialInput), 0, Number.MAX_SAFE_INTEGER);
  const monthly = clamp(parseNumberInput(monthlyInput), 0, Number.MAX_SAFE_INTEGER);
  const years = Math.floor(clamp(parseNumberInput(yearsInput), 0, MAX_YEARS));
  const annualReturnPercent = clamp(parseNumberInput(returnInput), 0, MAX_RATE_PERCENT);
  const annualInflationPercent = clamp(
    parseNumberInput(inflationInput),
    0,
    MAX_RATE_PERCENT,
  );

  const monthlyRate = annualReturnPercent / 100 / 12;
  const months = years * 12;
  const futureValue = futureValueAt(initial, monthly, monthlyRate, months);
  const totalDeposits = initial + monthly * months;
  const growth = futureValue - totalDeposits;
  const inflationFactor = Math.pow(1 + annualInflationPercent / 100, years);
  const realValue =
    inflationFactor > 0 && Number.isFinite(inflationFactor)
      ? futureValue / inflationFactor
      : futureValue;

  const yearlyRows = Array.from({ length: years }, (_, index) => {
    const year = index + 1;
    const endValue = futureValueAt(initial, monthly, monthlyRate, year * 12);
    const yearInflationFactor = Math.pow(1 + annualInflationPercent / 100, year);
    return {
      year,
      endValue,
      deposits: initial + monthly * year * 12,
      realValue:
        yearInflationFactor > 0 && Number.isFinite(yearInflationFactor)
          ? endValue / yearInflationFactor
          : endValue,
    };
  });

  const depositsPct = clamp(
    futureValue > 0 ? (totalDeposits / futureValue) * 100 : 0,
    0,
    100,
  );
  const growthPct = clamp(100 - depositsPct, 0, 100);
  const formatPct = (value: number): string => `${value.toFixed(1)}%`;

  const payload = {
    currency,
    initial,
    monthly,
    years,
    returnPct: annualReturnPercent,
    inflationPct: annualInflationPercent,
  };

  const autoName = t.utilities.investmentSimulatorScenarioName
    .replace("{monthly}", money(monthly, currency))
    .replace("{years}", String(years))
    .replace("{returnPct}", String(annualReturnPercent));

  const handleApplyScenario = (scenarioPayload: Record<string, unknown>) => {
    setCurrency(String(scenarioPayload.currency ?? "IDR"));
    setInitialInput(String(Number(scenarioPayload.initial) || 0));
    setMonthlyInput(String(Number(scenarioPayload.monthly) || 0));
    setYearsInput(String(Number(scenarioPayload.years) || 0));
    setReturnInput(String(Number(scenarioPayload.returnPct) || 0));
    setInflationInput(String(Number(scenarioPayload.inflationPct) || 0));
  };

  return (
    <ToolShell
      title={t.utilities.investmentSimulatorTitle}
      description={t.utilities.investmentSimulatorDesc}
    >
      <ScenarioBar
        slug="investment-simulator"
        payload={payload}
        autoName={autoName}
        onApply={handleApplyScenario}
      />

      <ToolSection>
        <CurrencySelect
          label={t.utilities.toolCurrencyLabel}
          info={t.utilities.toolInfoInvestmentCurrency}
          value={currency}
          onChange={setCurrency}
          options={currencyOptions}
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.toolInfoInvestmentInitial}>
              {t.utilities.toolInitialLabel}
            </FieldLabel>
            <Input
              type="number"
              currency={currency}
              value={initialInput}
              onChange={(e) => setInitialInput(e.target.value)}
              aria-label={t.utilities.toolInitialLabel}
            />
          </div>
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.toolInfoInvestmentMonthly}>
              {t.utilities.toolMonthlyLabel}
            </FieldLabel>
            <Input
              type="number"
              currency={currency}
              value={monthlyInput}
              onChange={(e) => setMonthlyInput(e.target.value)}
              aria-label={t.utilities.toolMonthlyLabel}
            />
          </div>
        </div>
        <div className="flex flex-col gap-1.5 min-w-0">
          <FieldLabel info={t.utilities.toolInfoInvestmentYears}>
            {t.utilities.inflationCalculatorYears}
          </FieldLabel>
          <Input
            type="number"
            numberMode="decimal"
            numberDecimalScale={0}
            max={MAX_YEARS}
            value={yearsInput}
            onChange={(e) => setYearsInput(e.target.value)}
            aria-label={t.utilities.inflationCalculatorYears}
          />
          <div className="flex flex-wrap gap-2">
            {YEARS_PRESETS.map((preset) => (
              <Button
                key={preset}
                type="button"
                variant="flat"
                size="sm"
                className="font-mono tnum"
                aria-pressed={years === preset}
                onClick={() => setYearsInput(String(preset))}
              >
                {preset}
              </Button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-4 border-t border-border pt-4 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.investmentSimulatorAssumptions}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoInvestmentReturnBasis}>
                {t.utilities.investmentSimulatorReturn}
              </FieldLabel>
              <Input
                type="number"
                numberMode="decimal"
                numberDecimalScale={2}
                max={MAX_RATE_PERCENT}
                rightIcon="%"
                value={returnInput}
                onChange={(e) => setReturnInput(e.target.value)}
                aria-label={t.utilities.investmentSimulatorReturn}
              />
            </div>
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoInvestmentInflation}>
                {t.utilities.investmentSimulatorInflation}
              </FieldLabel>
              <Input
                type="number"
                numberMode="decimal"
                numberDecimalScale={2}
                max={MAX_RATE_PERCENT}
                rightIcon="%"
                value={inflationInput}
                onChange={(e) => setInflationInput(e.target.value)}
                aria-label={t.utilities.investmentSimulatorInflation}
              />
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-4 border-t border-border pt-4 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.toolResultLabel}
          </h3>
        <MetricTile
          size="hero"
          label={t.utilities.investmentSimulatorRealValue}
          info={t.utilities.toolInfoInvestmentRealValue}
          value={money(realValue, currency)}
          sublabel={`${t.utilities.investmentSimulatorFutureValue}: ${money(futureValue, currency)}`}
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <MetricTile
            label={t.utilities.investmentSimulatorTotalDeposits}
            info={t.utilities.toolInfoInvestmentTotalDeposits}
            value={money(totalDeposits, currency)}
          />
          <MetricTile
            label={t.utilities.investmentSimulatorGrowth}
            info={t.utilities.toolInfoInvestmentGrowth}
            value={money(growth, currency)}
          />
        </div>
        <div className="flex flex-col gap-2 min-w-0">
          <div className="flex h-3 w-full overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full bg-chart-1 transition-all"
              style={{ width: `${depositsPct}%` }}
            />
            <div
              className="h-full bg-chart-2 transition-all"
              style={{ width: `${growthPct}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] text-foreground-secondary">
            <span className="flex flex-wrap items-center gap-1.5 min-w-0">
              <span className="w-2 h-2 rounded-full bg-chart-1 shrink-0" />
              <span className="min-w-0 break-words">{t.utilities.investmentSimulatorTotalDeposits}</span>
              <span className="font-mono font-bold tnum text-foreground shrink-0">
                {formatPct(depositsPct)}
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-1.5 min-w-0">
              <span className="w-2 h-2 rounded-full bg-chart-2 shrink-0" />
              <span className="min-w-0 break-words">{t.utilities.investmentSimulatorGrowth}</span>
              <span className="font-mono font-bold tnum text-foreground shrink-0">
                {formatPct(growthPct)}
              </span>
            </span>
          </div>
        </div>
        {yearlyRows.length > 0 ? (
          <div className="flex flex-col gap-2 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 min-w-0">
                <h3 className="text-sm font-bold text-foreground">
                  {t.utilities.investmentSimulatorChartTitle}
                </h3>
                <InfoPopover text={t.utilities.toolInfoInvestmentChart} />
              </div>
              <div className="flex min-w-0 flex-col gap-1 text-[10px] font-bold font-mono min-[480px]:flex-row min-[480px]:flex-wrap min-[480px]:items-center min-[480px]:gap-3">
                <span className="flex min-w-0 items-center gap-1.5 text-foreground-secondary">
                  <span className="w-2 h-2 rounded-full bg-chart-1 shrink-0" />
                  {t.utilities.investmentSimulatorFutureValue}
                </span>
                <span className="flex min-w-0 items-center gap-1.5 text-foreground-secondary">
                  <span className="w-2 h-2 rounded-full bg-chart-2 shrink-0" />
                  {t.utilities.investmentSimulatorRealValue}
                </span>
                <span className="flex min-w-0 items-center gap-1.5 text-foreground-secondary">
                  <span className="w-2 h-2 rounded-full bg-chart-3 shrink-0" />
                  {t.utilities.investmentSimulatorTotalDeposits}
                </span>
              </div>
            </div>
            <ResponsiveContainer width="100%" height={220}>
              <AreaChart
                data={yearlyRows}
                margin={{ top: 16, right: 8, left: 0, bottom: 4 }}
              >
                <defs>
                  <linearGradient
                    id="investmentNominalFill"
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
                  <linearGradient
                    id="investmentRealFill"
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop
                      offset="0%"
                      stopColor="var(--token-chart-2)"
                      stopOpacity={0.35}
                    />
                    <stop
                      offset="100%"
                      stopColor="var(--token-chart-2)"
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
                  tickFormatter={(value: number) => money(Number(value), currency)}
                />
                <Tooltip
                  wrapperStyle={{ zIndex: 60, pointerEvents: "none" }}
                  content={({ active, payload: tooltipPayload, label }) => {
                    if (!active || !tooltipPayload?.length) return null;
                    const point = tooltipPayload[0]?.payload as
                      | { endValue?: number; realValue?: number; deposits?: number }
                      | undefined;
                    return (
                      <div
                        style={{ fontSize: 11, borderRadius: 12 }}
                        className="glass max-w-[calc(100vw-2rem)] px-2.5 py-2"
                      >
                        <div className="mb-1 font-bold text-foreground">
                          {t.utilities.inflationCalculatorYears}: {String(label ?? "")}
                        </div>
                        <div className="flex items-center justify-between gap-4">
                          <span className="min-w-0 break-words text-foreground-secondary">
                            {t.utilities.investmentSimulatorFutureValue}
                          </span>
                          <span className="font-mono font-bold tnum text-foreground break-words text-right">
                            {money(Number(point?.endValue ?? 0), currency)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-4">
                          <span className="min-w-0 break-words text-foreground-secondary">
                            {t.utilities.investmentSimulatorRealValue}
                          </span>
                          <span className="font-mono font-bold tnum text-foreground break-words text-right">
                            {money(Number(point?.realValue ?? 0), currency)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-4">
                          <span className="min-w-0 break-words text-foreground-secondary">
                            {t.utilities.investmentSimulatorTotalDeposits}
                          </span>
                          <span className="font-mono font-bold tnum text-foreground break-words text-right">
                            {money(Number(point?.deposits ?? 0), currency)}
                          </span>
                        </div>
                      </div>
                    );
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="deposits"
                  name={t.utilities.investmentSimulatorTotalDeposits}
                  stroke="var(--token-chart-3)"
                  strokeWidth={1.5}
                  strokeDasharray="4 4"
                  fill="transparent"
                  dot={false}
                  activeDot={{ r: 3 }}
                />
                <Area
                  type="monotone"
                  dataKey="realValue"
                  name={t.utilities.investmentSimulatorRealValue}
                  stroke="var(--token-chart-2)"
                  strokeWidth={2}
                  fill="url(#investmentRealFill)"
                  dot={false}
                  activeDot={{ r: 3 }}
                />
                <Area
                  type="monotone"
                  dataKey="endValue"
                  name={t.utilities.investmentSimulatorFutureValue}
                  stroke="var(--token-chart-1)"
                  strokeWidth={2}
                  fill="url(#investmentNominalFill)"
                  dot={false}
                  activeDot={{ r: 3 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : null}
        {yearlyRows.length > 0 ? (
          <details className="group glass-soft rounded-xl p-3.5 min-w-0">
            <summary className="cursor-pointer flex items-center justify-between gap-2 text-sm font-bold text-foreground list-none [&::-webkit-details-marker]:hidden">
              <span>{t.utilities.investmentSimulatorYearlyDetail}</span>
              <ChevronDown className="h-4 w-4 shrink-0 text-foreground-secondary transition-transform group-open:rotate-180" />
            </summary>
            <div className="mt-3 max-w-full overflow-x-auto">
              <table className="w-full min-w-105 text-[13px]">
                <thead>
                  <tr className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                    <th scope="col" className="py-2 pr-3 text-left font-bold">
                      {t.utilities.inflationCalculatorYears}
                    </th>
                    <th scope="col" className="py-2 px-3 text-right font-bold">
                      {t.utilities.investmentSimulatorFutureValue}
                    </th>
                    <th scope="col" className="py-2 px-3 text-right font-bold">
                      {t.utilities.investmentSimulatorRealValue}
                    </th>
                    <th scope="col" className="py-2 pl-3 text-right font-bold">
                      {t.utilities.investmentSimulatorCumulativeDeposits}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {yearlyRows.map((row) => (
                    <tr
                      key={row.year}
                      className="border-t border-border text-foreground"
                    >
                      <td className="py-2 pr-3 font-semibold whitespace-nowrap">{row.year}</td>
                      <td className="py-2 px-3 text-right font-semibold whitespace-nowrap">
                        {money(row.endValue, currency)}
                      </td>
                      <td className="py-2 px-3 text-right font-semibold whitespace-nowrap">
                        {money(row.realValue, currency)}
                      </td>
                      <td className="py-2 pl-3 text-right text-foreground-secondary whitespace-nowrap">
                        {money(row.deposits, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        ) : null}
        <p className="text-[11px] text-foreground-secondary">
          {t.utilities.toolDisclaimerEstimate}
        </p>
        </div>
      </ToolSection>
    </ToolShell>
  );
}
