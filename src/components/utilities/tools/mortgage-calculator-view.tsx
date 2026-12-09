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

const MAX_YEARS = 50;
const MAX_RATE_PERCENT = 100;
const MAX_PERCENT = 100;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function MortgageCalculatorView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const money = (value: number, currency: string): string => {
    const safe = Number.isFinite(value) ? value : 0;
    return formatMoney(roundMoney(safe, currency), currency);
  };
  const [priceInput, setPriceInput] = useState("500000000");
  const [downPaymentInput, setDownPaymentInput] = useState("20");
  const [rateInput, setRateInput] = useState("8");
  const [tenorInput, setTenorInput] = useState("20");
  const [currency, setCurrency] = useState("IDR");

  const price = clamp(parseNumberInput(priceInput), 0, Number.MAX_SAFE_INTEGER);
  const downPaymentPercent = clamp(
    parseNumberInput(downPaymentInput),
    0,
    MAX_PERCENT,
  );
  const annualRatePercent = clamp(parseNumberInput(rateInput), 0, MAX_RATE_PERCENT);
  const tenorYears = Math.floor(clamp(parseNumberInput(tenorInput), 0, MAX_YEARS));

  const downPaymentAmount = (price * downPaymentPercent) / 100;
  const loanAmount = Math.max(0, price - downPaymentAmount);
  const months = tenorYears * 12;
  const monthlyRate = annualRatePercent / 100 / 12;

  let monthlyInstallment = 0;
  if (loanAmount > 0 && months > 0) {
    if (monthlyRate === 0) {
      monthlyInstallment = loanAmount / months;
    } else {
      // Annuity form with a negative exponent avoids overflow for long tenors.
      const denominator = 1 - Math.pow(1 + monthlyRate, -months);
      monthlyInstallment =
        denominator > 0 && Number.isFinite(denominator)
          ? (loanAmount * monthlyRate) / denominator
          : loanAmount / months;
    }
  }
  if (!Number.isFinite(monthlyInstallment) || monthlyInstallment < 0) {
    monthlyInstallment = 0;
  }
  // Round first so displayed monthly × months matches the totals below.
  monthlyInstallment = roundMoney(monthlyInstallment, currency);

  const totalInstallments = monthlyInstallment * months;
  const totalInterest = Math.max(0, totalInstallments - loanAmount);
  const totalPayable = totalInstallments;

  return (
    <ToolShell
      title={t.utilities.mortgageCalculatorTitle}
      description={t.utilities.mortgageCalculatorDesc}
    >
      <ToolSection>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input
            type="number"
            label={t.utilities.mortgageCalculatorPrice}
            currency={currency}
            value={priceInput}
            onChange={(e) => setPriceInput(e.target.value)}
          />
          <Input
            type="number"
            label={t.utilities.mortgageCalculatorDownPayment}
            numberMode="decimal"
            numberDecimalScale={2}
            max={MAX_PERCENT}
            value={downPaymentInput}
            onChange={(e) => setDownPaymentInput(e.target.value)}
          />
          <Input
            type="number"
            label={t.utilities.loanSimulatorAnnualRate}
            numberMode="decimal"
            numberDecimalScale={2}
            max={MAX_RATE_PERCENT}
            value={rateInput}
            onChange={(e) => setRateInput(e.target.value)}
          />
          <Input
            type="number"
            label={t.utilities.inflationCalculatorYears}
            numberMode="decimal"
            numberDecimalScale={0}
            max={MAX_YEARS}
            value={tenorInput}
            onChange={(e) => setTenorInput(e.target.value)}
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
            label={t.utilities.mortgageCalculatorDownPaymentAmount}
            value={money(downPaymentAmount, currency)}
          />
          <MetricTile
            label={t.utilities.mortgageCalculatorLoanAmount}
            value={money(loanAmount, currency)}
          />
          <MetricTile
            label={t.utilities.mortgageCalculatorMonthly}
            value={money(monthlyInstallment, currency)}
          />
          <MetricTile
            label={t.utilities.loanSimulatorTotalInterest}
            value={money(totalInterest, currency)}
          />
          <MetricTile
            label={t.utilities.loanSimulatorTotalPayable}
            value={money(totalPayable, currency)}
          />
        </div>
        <p className="text-[11px] text-foreground-secondary">
          {t.utilities.toolDisclaimerEstimate} {t.utilities.mortgageCalculatorFixedRateNote}
        </p>
      </ToolSection>
    </ToolShell>
  );
}
