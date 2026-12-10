"use client";

import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import {
  CurrencySelect,
  MetricTile,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { useLanguage } from "@/lib/i18n/language-context";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { roundMoney } from "@/lib/utils/currency";

const MAX_RETIREMENT_YEARS = 50;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function RetirementCalculatorView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const [currency, setCurrency] = useState("IDR");
  const [currentAge, setCurrentAge] = useState("30");
  const [retirementAge, setRetirementAge] = useState("55");
  const [currentSavings, setCurrentSavings] = useState("50000000");
  const [monthlyContribution, setMonthlyContribution] = useState("2000000");
  const [annualReturn, setAnnualReturn] = useState("7");
  const [inflation, setInflation] = useState("3");
  const [monthlyBudgetToday, setMonthlyBudgetToday] = useState("5000000");
  const [retirementLengthYears, setRetirementLengthYears] = useState("20");

  const result = useMemo(() => {
    const ageNow = Math.floor(
      clamp(parseNumberInput(currentAge), 0, 150),
    );
    const ageRetire = Math.floor(
      clamp(parseNumberInput(retirementAge), 0, 150),
    );
    const yearsToRetirement = Math.max(0, ageRetire - ageNow);
    const months = yearsToRetirement * 12;
    const savings = Math.max(0, parseNumberInput(currentSavings));
    const contribution = Math.max(0, parseNumberInput(monthlyContribution));
    const returnPercent = clamp(parseNumberInput(annualReturn), 0, 100);
    const monthlyRate = returnPercent / 100 / 12;
    const inflationPercent = clamp(parseNumberInput(inflation), 0, 100);
    const budgetToday = Math.max(0, parseNumberInput(monthlyBudgetToday));
    const retirementYears = Math.min(
      MAX_RETIREMENT_YEARS,
      Math.max(0, Math.floor(parseNumberInput(retirementLengthYears))),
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

    // Simple undiscounted estimate: today's monthly budget inflated to
    // retirement, then multiplied by the number of retirement months.
    const inflationFactor = Math.pow(
      1 + inflationPercent / 100,
      yearsToRetirement,
    );
    const needed = roundMoney(
      budgetToday *
        (Number.isFinite(inflationFactor) ? inflationFactor : 1) *
        12 *
        retirementYears,
      currency,
    );

    const gap = roundMoney(Math.max(0, needed - projected), currency);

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

    return { projected, needed, gap, extraMonthly };
  }, [
    currentAge,
    retirementAge,
    currentSavings,
    monthlyContribution,
    annualReturn,
    inflation,
    monthlyBudgetToday,
    retirementLengthYears,
    currency,
  ]);

  const fmt = (value: number) => formatMoney(value, currency);

  return (
    <ToolShell
      title={t.utilities.retirementTitle}
      description={t.utilities.retirementDesc}
    >
      <ToolSection>
        <div className="grid sm:grid-cols-2 gap-3">
          <Input
            label={t.utilities.retirementCurrentAge}
            type="number"
            numberMode="decimal"
            numberDecimalScale={0}
            placeholder="0"
            value={currentAge}
            onChange={(e) => setCurrentAge(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.retirementRetirementAge}
            type="number"
            numberMode="decimal"
            numberDecimalScale={0}
            placeholder="0"
            value={retirementAge}
            onChange={(e) => setRetirementAge(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.retirementCurrentSavings}
            type="number"
            currency={currency}
            step="any"
            placeholder="0"
            value={currentSavings}
            onChange={(e) => setCurrentSavings(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.retirementMonthlyContribution}
            type="number"
            currency={currency}
            step="any"
            placeholder="0"
            value={monthlyContribution}
            onChange={(e) => setMonthlyContribution(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.retirementAnnualReturn}
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="0"
            value={annualReturn}
            onChange={(e) => setAnnualReturn(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.retirementInflation}
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="0"
            value={inflation}
            onChange={(e) => setInflation(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.retirementMonthlyBudgetToday}
            type="number"
            currency={currency}
            step="any"
            placeholder="0"
            value={monthlyBudgetToday}
            onChange={(e) => setMonthlyBudgetToday(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.retirementLengthYears}
            type="number"
            numberMode="decimal"
            numberDecimalScale={0}
            max={MAX_RETIREMENT_YEARS}
            placeholder="0"
            value={retirementLengthYears}
            onChange={(e) => setRetirementLengthYears(e.target.value)}
            className="font-mono tnum"
          />
          <CurrencySelect
            label={t.utilities.toolCurrencyLabel}
            value={currency}
            onChange={setCurrency}
          />
        </div>
      </ToolSection>

      <ToolSection title={t.utilities.toolResultLabel}>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          <MetricTile
            label={t.utilities.retirementProjected}
            value={fmt(result.projected)}
          />
          <MetricTile
            label={t.utilities.retirementNeeded}
            value={fmt(result.needed)}
          />
          <MetricTile
            label={t.utilities.retirementGap}
            value={fmt(result.gap)}
          />
          <MetricTile
            label={t.utilities.retirementExtraMonthly}
            value={
              result.extraMonthly !== null ? fmt(result.extraMonthly) : "—"
            }
            className="border border-border-strong"
          />
        </div>
        <p className="text-[11px] text-foreground-secondary">
          {t.utilities.toolDisclaimerEstimate}
        </p>
      </ToolSection>
    </ToolShell>
  );
}
