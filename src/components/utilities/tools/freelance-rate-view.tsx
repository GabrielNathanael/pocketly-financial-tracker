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

function clampNonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

const RECOMMENDED_BUFFER_MULTIPLIER = 1.2;

export function FreelanceRateView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const [currency, setCurrency] = useState("IDR");
  const [targetMonthlyInput, setTargetMonthlyInput] = useState("10000000");
  const [annualExpensesInput, setAnnualExpensesInput] = useState("12000000");
  const [taxReserveInput, setTaxReserveInput] = useState("10");
  const [workingWeeksInput, setWorkingWeeksInput] = useState("48");
  const [hoursPerWeekInput, setHoursPerWeekInput] = useState("40");
  const [billablePercentInput, setBillablePercentInput] = useState("70");

  const result = useMemo(() => {
    const targetMonthly = clampNonNegative(parseNumberInput(targetMonthlyInput));
    const annualExpenses = clampNonNegative(parseNumberInput(annualExpensesInput));
    const taxReserveRaw = parseNumberInput(taxReserveInput);
    const taxReservePercent = Number.isFinite(taxReserveRaw)
      ? Math.max(0, taxReserveRaw)
      : 0;
    const workingWeeks = clampNonNegative(parseNumberInput(workingWeeksInput));
    const hoursPerWeek = clampNonNegative(parseNumberInput(hoursPerWeekInput));
    const billablePercentRaw = parseNumberInput(billablePercentInput);
    const billablePercent = Number.isFinite(billablePercentRaw)
      ? Math.min(100, Math.max(0, billablePercentRaw))
      : 0;

    const billableHoursYear = workingWeeks * hoursPerWeek * (billablePercent / 100);

    const taxDenominator = 1 - taxReservePercent / 100;
    const requiredGrossAnnual =
      taxDenominator > 0 && Number.isFinite(taxDenominator)
        ? (targetMonthly * 12 + annualExpenses) / taxDenominator
        : null;
    const hourlyMinimum =
      requiredGrossAnnual != null && billableHoursYear > 0
        ? requiredGrossAnnual / billableHoursYear
        : null;
    const dailyMinimum = hourlyMinimum != null ? hourlyMinimum * 8 : null;
    const recommendedHourly =
      hourlyMinimum != null ? hourlyMinimum * RECOMMENDED_BUFFER_MULTIPLIER : null;

    return {
      billableHoursYear,
      requiredGrossAnnual,
      hourlyMinimum,
      dailyMinimum,
      recommendedHourly,
    };
  }, [
    targetMonthlyInput,
    annualExpensesInput,
    taxReserveInput,
    workingWeeksInput,
    hoursPerWeekInput,
    billablePercentInput,
  ]);

  const money = (value: number | null) =>
    value == null || !Number.isFinite(value)
      ? "—"
      : formatMoney(roundMoney(value, currency), currency);

  const formatHours = (value: number) =>
    new Intl.NumberFormat(language === "id" ? "id-ID" : "en-US", {
      maximumFractionDigits: 1,
    }).format(Number.isFinite(value) ? value : 0);

  return (
    <ToolShell
      title={t.utilities.freelanceRateTitle}
      description={t.utilities.freelanceRateDesc}
    >
      <ToolSection>
        <div className="grid sm:grid-cols-2 gap-3">
          <Input
            label={t.utilities.freelanceRateTargetMonthly}
            type="number"
            currency={currency}
            step="any"
            placeholder="0"
            value={targetMonthlyInput}
            onChange={(e) => setTargetMonthlyInput(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.freelanceRateAnnualExpenses}
            type="number"
            currency={currency}
            step="any"
            placeholder="0"
            value={annualExpensesInput}
            onChange={(e) => setAnnualExpensesInput(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.freelanceRateTaxReserve}
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="0"
            value={taxReserveInput}
            onChange={(e) => setTaxReserveInput(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.freelanceRateWorkingWeeks}
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="0"
            value={workingWeeksInput}
            onChange={(e) => setWorkingWeeksInput(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.freelanceRateHoursPerWeek}
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="0"
            value={hoursPerWeekInput}
            onChange={(e) => setHoursPerWeekInput(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.freelanceRateBillablePercent}
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="0"
            value={billablePercentInput}
            onChange={(e) => setBillablePercentInput(e.target.value)}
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
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
          <MetricTile
            label={t.utilities.freelanceRateBillableHoursYear}
            value={formatHours(result.billableHoursYear)}
          />
          <MetricTile
            label={t.utilities.freelanceRateRequiredGrossAnnual}
            value={money(result.requiredGrossAnnual)}
          />
          <MetricTile
            label={t.utilities.freelanceRateHourlyMinimum}
            value={money(result.hourlyMinimum)}
          />
          <MetricTile
            label={t.utilities.freelanceRateDaily}
            value={money(result.dailyMinimum)}
            sublabel={t.utilities.freelanceRatePer8BillableHours}
          />
          <MetricTile
            label={t.utilities.freelanceRateRecommendedHourly}
            value={money(result.recommendedHourly)}
            sublabel={t.utilities.freelanceRateBufferNote}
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
