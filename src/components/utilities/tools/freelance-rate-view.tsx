"use client";

import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Mascot } from "@/components/ui/mascot";
import {
  CurrencySelect,
  FieldLabel,
  MetricTile,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { useLanguage } from "@/lib/i18n/language-context";
import { clamp, clampPercent, parseNumberInput } from "@/lib/utilities/tool-math";
import { getCurrencyPickerOptions } from "@/lib/constants/currencies";
import { roundMoney } from "@/lib/utils/currency";
import { usePersistentState } from "../use-persistent-state";

const RECOMMENDED_BUFFER_MULTIPLIER = 1.2;

export function FreelanceRateView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const [currency, setCurrency, resetCurrency] = usePersistentState(
    "freelance-rate-currency",
    "IDR",
  );
  const [targetMonthlyInput, setTargetMonthlyInput, resetTargetMonthly] =
    usePersistentState("freelance-rate-targetMonthly", "10000000");
  const [annualExpensesInput, setAnnualExpensesInput, resetAnnualExpenses] =
    usePersistentState("freelance-rate-annualExpenses", "12000000");
  const [taxReserveInput, setTaxReserveInput, resetTaxReserve] =
    usePersistentState("freelance-rate-taxReservePct", "10");
  const [workingWeeksInput, setWorkingWeeksInput, resetWorkingWeeks] =
    usePersistentState("freelance-rate-workingWeeks", "48");
  const [hoursPerWeekInput, setHoursPerWeekInput, resetHoursPerWeek] =
    usePersistentState("freelance-rate-hoursPerWeek", "40");
  const [billablePercentInput, setBillablePercentInput, resetBillablePercent] =
    usePersistentState("freelance-rate-billablePct", "70");

  const currencyOptions = useMemo(() => {
    const codes = getCurrencyPickerOptions().map((option) => option.code);
    return codes.includes(currency) ? codes : [currency, ...codes];
  }, [currency]);

  const result = useMemo(() => {
    const targetMonthly = clamp(
      parseNumberInput(targetMonthlyInput),
      0,
      Number.POSITIVE_INFINITY,
    );
    const annualExpenses = clamp(
      parseNumberInput(annualExpensesInput),
      0,
      Number.POSITIVE_INFINITY,
    );
    const taxReserveRaw = parseNumberInput(taxReserveInput);
    const taxReservePercent = clamp(taxReserveRaw, 0, 99.99);
    const taxReserveInvalid = taxReserveRaw >= 100;
    const workingWeeks = clamp(
      parseNumberInput(workingWeeksInput),
      0,
      Number.POSITIVE_INFINITY,
    );
    const hoursPerWeek = clamp(
      parseNumberInput(hoursPerWeekInput),
      0,
      Number.POSITIVE_INFINITY,
    );
    const billablePercent = clampPercent(parseNumberInput(billablePercentInput));

    const billableHoursYear = workingWeeks * hoursPerWeek * (billablePercent / 100);

    const taxDenominator = 1 - taxReservePercent / 100;
    const requiredGrossAnnual =
      !taxReserveInvalid && taxDenominator > 0 && Number.isFinite(taxDenominator)
        ? (targetMonthly * 12 + annualExpenses) / taxDenominator
        : null;
    const requiredGrossMonthly =
      requiredGrossAnnual != null ? requiredGrossAnnual / 12 : null;
    const hourlyMinimum =
      requiredGrossAnnual != null && billableHoursYear > 0
        ? requiredGrossAnnual / billableHoursYear
        : null;
    const dailyMinimum = hourlyMinimum != null ? hourlyMinimum * 8 : null;
    const recommendedHourly =
      hourlyMinimum != null ? hourlyMinimum * RECOMMENDED_BUFFER_MULTIPLIER : null;

    return {
      targetMonthly,
      annualExpenses,
      taxReservePercent,
      taxReserveInvalid,
      workingWeeks,
      hoursPerWeek,
      billablePercent,
      billableHoursYear,
      requiredGrossAnnual,
      requiredGrossMonthly,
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

  const isInvalidCapacity =
    result.workingWeeks <= 0 ||
    result.hoursPerWeek <= 0 ||
    result.billablePercent <= 0;

  const sanityLine = t.utilities.freelanceRateSanityLine
    .replace("{hourly}", money(result.hourlyMinimum))
    .replace("{billableHours}", formatHours(result.billableHoursYear))
    .replace("{taxPercent}", formatHours(result.taxReservePercent))
    .replace("{targetMonthly}", money(result.targetMonthly))
    .replace("{expensesMonthly}", money(result.annualExpenses / 12));

  const resetAll = () => {
    resetCurrency();
    resetTargetMonthly();
    resetAnnualExpenses();
    resetTaxReserve();
    resetWorkingWeeks();
    resetHoursPerWeek();
    resetBillablePercent();
  };

  return (
    <ToolShell
      title={t.utilities.freelanceRateTitle}
      description={t.utilities.freelanceRateDesc}
    >
      <ToolSection>
        <CurrencySelect
          label={t.utilities.toolCurrencyLabel}
          info={t.utilities.toolInfoFreelanceCurrency}
          value={currency}
          onChange={setCurrency}
          options={currencyOptions}
          className="w-full"
        />

        <div className="border-t border-border pt-4 flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-bold text-foreground">
              {t.utilities.freelanceRateGoalSectionTitle}
            </h3>
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.freelanceRateGoalSectionDesc}
            </p>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoFreelanceTargetMonthly}>
                {t.utilities.freelanceRateTargetMonthly}
              </FieldLabel>
              <Input
                type="number"
                currency={currency}
                step="any"
                placeholder="0"
                value={targetMonthlyInput}
                onChange={(e) => setTargetMonthlyInput(e.target.value)}
                aria-label={t.utilities.freelanceRateTargetMonthly}
                className="font-mono tnum"
              />
            </div>
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoFreelanceAnnualExpenses}>
                {t.utilities.freelanceRateAnnualExpenses}
              </FieldLabel>
              <Input
                type="number"
                currency={currency}
                step="any"
                placeholder="0"
                value={annualExpensesInput}
                onChange={(e) => setAnnualExpensesInput(e.target.value)}
                aria-label={t.utilities.freelanceRateAnnualExpenses}
                className="font-mono tnum"
              />
            </div>
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.toolInfoFreelanceTaxReserve}>
              {t.utilities.freelanceRateTaxReserve}
            </FieldLabel>
            <Input
              type="number"
              numberMode="decimal"
              step="any"
              rightIcon="%"
              placeholder="0"
              value={taxReserveInput}
              onChange={(e) => setTaxReserveInput(e.target.value)}
              aria-label={t.utilities.freelanceRateTaxReserve}
              className="font-mono tnum"
            />
            {result.taxReserveInvalid ? (
              <p className="text-[11px] font-semibold text-destructive">
                {t.utilities.freelanceRateTaxReserveInvalidHint}
              </p>
            ) : null}
          </div>
          </div>
        </div>

        <div className="border-t border-border pt-4 flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-bold text-foreground">
              {t.utilities.freelanceRateCapacitySectionTitle}
            </h3>
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.freelanceRateCapacitySectionDesc}
            </p>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoFreelanceWorkingWeeks}>
                {t.utilities.freelanceRateWorkingWeeks}
              </FieldLabel>
              <Input
                type="number"
                numberMode="decimal"
                step="any"
                placeholder="0"
                value={workingWeeksInput}
                onChange={(e) => setWorkingWeeksInput(e.target.value)}
                aria-label={t.utilities.freelanceRateWorkingWeeks}
                className="font-mono tnum"
              />
            </div>
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoFreelanceHoursPerWeek}>
                {t.utilities.freelanceRateHoursPerWeek}
              </FieldLabel>
              <Input
                type="number"
                numberMode="decimal"
                step="any"
                placeholder="0"
                value={hoursPerWeekInput}
                onChange={(e) => setHoursPerWeekInput(e.target.value)}
                aria-label={t.utilities.freelanceRateHoursPerWeek}
                className="font-mono tnum"
              />
            </div>
          </div>
        </div>

        <div className="border-t border-border pt-4 flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-bold text-foreground">
              {t.utilities.freelanceRateRealitySectionTitle}
            </h3>
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.freelanceRateRealitySectionDesc}
            </p>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.toolInfoFreelanceBillablePercent}>
              {t.utilities.freelanceRateBillablePercent}
            </FieldLabel>
            <Input
              type="number"
              numberMode="decimal"
              step="any"
              rightIcon="%"
              placeholder="0"
              value={billablePercentInput}
              onChange={(e) => setBillablePercentInput(e.target.value)}
              aria-label={t.utilities.freelanceRateBillablePercent}
              className="font-mono tnum"
            />
            <p className="text-[11px] text-foreground-secondary min-w-0 break-words">
              {t.utilities.freelanceRateBillablePreview.replace(
                "{hours}",
                formatHours(result.billableHoursYear),
              )}
            </p>
          </div>
          </div>
        </div>

        <div className="border-t border-border pt-4 flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-bold text-foreground">
              {t.utilities.toolResultLabel}
            </h3>
          </div>
        {isInvalidCapacity ? (
          <>
            <MetricTile
              label={t.utilities.freelanceRateHourlyMinimum}
              value="—"
              info={t.utilities.toolInfoFreelanceHourlyMinimum}
              size="hero"
              className="min-w-0"
            />
            <div className="flex items-center gap-2 min-w-0">
              <Mascot mood="shrug" interactive={false} showTip={false} className="w-9 shrink-0" />
              <p className="min-w-0 flex-1 text-[11px] text-foreground-secondary break-words">
                {t.utilities.freelanceRateInvalidCapacityHint}
              </p>
            </div>
          </>
        ) : (
          <>
            <MetricTile
              label={t.utilities.freelanceRateHourlyMinimum}
              value={money(result.hourlyMinimum)}
              info={t.utilities.toolInfoFreelanceHourlyMinimum}
              size="hero"
              className="min-w-0"
            />
            <div className="grid sm:grid-cols-2 gap-3 min-w-0">
              <MetricTile
                label={t.utilities.freelanceRateRecommendedHourly}
                value={money(result.recommendedHourly)}
                info={t.utilities.toolInfoFreelanceRecommendedHourly}
                sublabel={t.utilities.freelanceRateBufferNote}
                className="border border-border-strong min-w-0"
              />
              <MetricTile
                label={t.utilities.freelanceRateDaily}
                value={money(result.dailyMinimum)}
                info={t.utilities.toolInfoFreelanceDaily}
                sublabel={t.utilities.freelanceRatePer8BillableHours}
                className="min-w-0"
              />
            </div>
            <div className="glass-soft rounded-xl p-3.5 flex flex-col gap-2 min-w-0">
              <div className="flex items-baseline justify-between gap-3 text-xs min-w-0">
                <span className="text-foreground-secondary min-w-0 flex-1 break-words">
                  {t.utilities.freelanceRateBillableHoursYear}
                </span>
                <span className="font-mono tnum font-semibold text-foreground min-w-0 text-right break-words [overflow-wrap:anywhere]">
                  {formatHours(result.billableHoursYear)}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-3 text-xs min-w-0">
                <span className="text-foreground-secondary min-w-0 flex-1 break-words">
                  {t.utilities.freelanceRateRequiredGrossAnnual}
                </span>
                <span className="font-mono tnum font-semibold text-foreground min-w-0 text-right break-words [overflow-wrap:anywhere]">
                  {money(result.requiredGrossAnnual)}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-3 text-xs min-w-0">
                <span className="text-foreground-secondary min-w-0 flex-1 break-words">
                  {t.utilities.freelanceRateGrossMonthly}
                </span>
                <span className="font-mono tnum font-semibold text-foreground min-w-0 text-right break-words [overflow-wrap:anywhere]">
                  {money(result.requiredGrossMonthly)}
                </span>
              </div>
            </div>
            <p className="text-[11px] leading-relaxed text-foreground-secondary min-w-0 break-words [overflow-wrap:anywhere]">
              {sanityLine}
            </p>
          </>
        )}
          <p className="text-[11px] text-foreground-secondary">
            {t.utilities.toolDisclaimerEstimate}
          </p>
        </div>

        <div className="border-t border-border pt-4 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-[11px] text-foreground-secondary">
            {t.utilities.savedOnThisDevice}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={resetAll}
            className="min-h-8 px-2 py-1 underline underline-offset-2"
          >
            {t.utilities.resetToDefaults}
          </Button>
        </div>
      </ToolSection>
    </ToolShell>
  );
}
