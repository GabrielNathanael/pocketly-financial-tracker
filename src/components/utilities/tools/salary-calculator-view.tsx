"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import {
  MetricTile,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { useLanguage } from "@/lib/i18n/language-context";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { roundMoney } from "@/lib/utils/currency";

// PTKP amounts and progressive PPh 21 brackets per Indonesian income-tax
// rules (UU HPP). Verify against the prevailing regulation before relying
// on these figures — this calculator is an estimate only.
const PTKP_ANNUAL: Record<string, number> = {
  TK0: 54_000_000,
  TK1: 58_500_000,
  TK2: 63_000_000,
  TK3: 67_500_000,
  K0: 58_500_000,
  K1: 63_000_000,
  K2: 67_500_000,
  K3: 72_000_000,
};

const POSITION_ALLOWANCE_RATE = 0.05;
const POSITION_ALLOWANCE_ANNUAL_CAP = 6_000_000;

const TAX_BRACKETS: Array<{ upTo: number; rate: number }> = [
  { upTo: 60_000_000, rate: 0.05 },
  { upTo: 250_000_000, rate: 0.15 },
  { upTo: 500_000_000, rate: 0.25 },
  { upTo: 5_000_000_000, rate: 0.3 },
  { upTo: Number.POSITIVE_INFINITY, rate: 0.35 },
];

function clampNonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function annualTax(taxableIncome: number): number {
  let tax = 0;
  let lowerBound = 0;
  for (const bracket of TAX_BRACKETS) {
    if (taxableIncome <= lowerBound) break;
    const taxableInBracket =
      Math.min(taxableIncome, bracket.upTo) - lowerBound;
    tax += Math.max(0, taxableInBracket) * bracket.rate;
    lowerBound = bracket.upTo;
  }
  return clampNonNegative(tax);
}

export function SalaryCalculatorView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const moneyIdr = (value: number): string => {
    const safe = Number.isFinite(value) ? value : 0;
    return formatMoney(roundMoney(safe, "IDR"), "IDR");
  };
  const [grossInput, setGrossInput] = useState("8000000");
  const [otherDeductionsInput, setOtherDeductionsInput] = useState("500000");
  const [ptkpStatus, setPtkpStatus] = useState("TK0");

  const labels = {
    positionAllowanceMonthly: t.utilities.salaryCalculatorPositionAllowanceMonthly,
    taxableIncomeYear: t.utilities.salaryCalculatorTaxableIncomeYear,
    taxMonthly: t.utilities.salaryCalculatorTaxMonthly,
    netMonthly: t.utilities.salaryCalculatorNetMonthly,
  };

  const grossMonthly = clampNonNegative(parseNumberInput(grossInput));
  const otherDeductionsMonthly = clampNonNegative(
    parseNumberInput(otherDeductionsInput),
  );
  const ptkpAnnual = PTKP_ANNUAL[ptkpStatus] ?? PTKP_ANNUAL.TK0;

  const annualGross = grossMonthly * 12;
  const positionAllowanceAnnual = Math.min(
    POSITION_ALLOWANCE_RATE * annualGross,
    POSITION_ALLOWANCE_ANNUAL_CAP,
  );
  const positionAllowanceMonthly = positionAllowanceAnnual / 12;
  const taxableIncomeAnnual = Math.max(
    0,
    annualGross - positionAllowanceAnnual - ptkpAnnual,
  );
  const taxAnnual = annualTax(taxableIncomeAnnual);
  const taxMonthly = taxAnnual / 12;
  const netMonthly = Math.max(
    0,
    grossMonthly - taxMonthly - otherDeductionsMonthly,
  );

  return (
    <ToolShell
      title={t.utilities.salaryCalculatorTitle}
      description={t.utilities.salaryCalculatorDesc}
    >
      <ToolSection>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input
            type="number"
            label={t.utilities.salaryCalculatorGross}
            currency="IDR"
            value={grossInput}
            onChange={(e) => setGrossInput(e.target.value)}
          />
          <Input
            type="number"
            label={t.utilities.salaryCalculatorOtherDeductions}
            currency="IDR"
            value={otherDeductionsInput}
            onChange={(e) => setOtherDeductionsInput(e.target.value)}
          />
          <ToolSelect
            label={t.utilities.salaryCalculatorMaritalStatus}
            value={ptkpStatus}
            onChange={setPtkpStatus}
            options={Object.keys(PTKP_ANNUAL).map((code) => ({
              value: code,
              label: code,
            }))}
          />
        </div>
      </ToolSection>

      <ToolSection title={t.utilities.toolResultLabel}>
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
          <MetricTile
            label={t.utilities.salaryCalculatorGross}
            value={moneyIdr(grossMonthly)}
          />
          <MetricTile
            label={labels.positionAllowanceMonthly}
            value={moneyIdr(positionAllowanceMonthly)}
          />
          <MetricTile
            label={labels.taxableIncomeYear}
            value={moneyIdr(taxableIncomeAnnual)}
          />
          <MetricTile
            label={labels.taxMonthly}
            value={moneyIdr(taxMonthly)}
          />
          <MetricTile
            label={labels.netMonthly}
            value={moneyIdr(netMonthly)}
            className="border border-border-strong"
          />
        </div>
        <p className="text-[11px] text-foreground-secondary">
          {t.utilities.salaryCalculatorDisclaimer}
        </p>
      </ToolSection>
    </ToolShell>
  );
}
