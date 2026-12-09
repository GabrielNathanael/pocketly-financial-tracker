"use client";

import { useState } from "react";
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

const MAX_YEARS = 100;
const MAX_RATE_PERCENT = 100;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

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
    return {
      year,
      endValue: futureValueAt(initial, monthly, monthlyRate, year * 12),
      deposits: initial + monthly * year * 12,
    };
  });

  return (
    <ToolShell
      title={t.utilities.investmentSimulatorTitle}
      description={t.utilities.investmentSimulatorDesc}
    >
      <ToolSection>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input
            type="number"
            label={t.utilities.toolInitialLabel}
            currency={currency}
            value={initialInput}
            onChange={(e) => setInitialInput(e.target.value)}
          />
          <Input
            type="number"
            label={t.utilities.toolMonthlyLabel}
            currency={currency}
            value={monthlyInput}
            onChange={(e) => setMonthlyInput(e.target.value)}
          />
          <Input
            type="number"
            label={t.utilities.inflationCalculatorYears}
            numberMode="decimal"
            numberDecimalScale={0}
            max={MAX_YEARS}
            value={yearsInput}
            onChange={(e) => setYearsInput(e.target.value)}
          />
          <Input
            type="number"
            label={t.utilities.investmentSimulatorReturn}
            numberMode="decimal"
            numberDecimalScale={2}
            max={MAX_RATE_PERCENT}
            value={returnInput}
            onChange={(e) => setReturnInput(e.target.value)}
          />
          <Input
            type="number"
            label={t.utilities.investmentSimulatorInflation}
            numberMode="decimal"
            numberDecimalScale={2}
            max={MAX_RATE_PERCENT}
            value={inflationInput}
            onChange={(e) => setInflationInput(e.target.value)}
          />
          <CurrencySelect
            label={t.utilities.toolCurrencyLabel}
            value={currency}
            onChange={setCurrency}
          />
        </div>
      </ToolSection>

      <ToolSection title={t.utilities.toolResultLabel}>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <MetricTile
            label={t.utilities.investmentSimulatorFutureValue}
            value={money(futureValue, currency)}
          />
          <MetricTile
            label={t.utilities.investmentSimulatorRealValue}
            value={money(realValue, currency)}
          />
          <MetricTile
            label={t.utilities.investmentSimulatorTotalDeposits}
            value={money(totalDeposits, currency)}
          />
          <MetricTile
            label={t.utilities.investmentSimulatorGrowth}
            value={money(growth, currency)}
          />
        </div>
        <p className="text-[11px] text-foreground-secondary">
          {t.utilities.toolDisclaimerEstimate}
        </p>
      </ToolSection>

      {yearlyRows.length > 0 ? (
        <ToolSection>
          <div className="overflow-x-auto">
            <table className="w-full min-w-105 text-sm">
              <thead>
                <tr className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                  <th scope="col" className="py-2 pr-3 text-left font-bold">
                    {t.utilities.inflationCalculatorYears}
                  </th>
                  <th scope="col" className="py-2 px-3 text-right font-bold">
                    {t.utilities.investmentSimulatorFutureValue}
                  </th>
                  <th scope="col" className="py-2 pl-3 text-right font-bold">
                    {t.utilities.investmentSimulatorTotalDeposits}
                  </th>
                </tr>
              </thead>
              <tbody>
                {yearlyRows.map((row) => (
                  <tr
                    key={row.year}
                    className="border-t border-border text-foreground"
                  >
                    <td className="py-2 pr-3 font-semibold">{row.year}</td>
                    <td className="py-2 px-3 text-right font-semibold">
                      {money(row.endValue, currency)}
                    </td>
                    <td className="py-2 pl-3 text-right text-foreground-secondary">
                      {money(row.deposits, currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </ToolSection>
      ) : null}
    </ToolShell>
  );
}
