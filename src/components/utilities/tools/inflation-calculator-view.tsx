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
import { cn } from "@/lib/utils/cn";

const MAX_YEARS = 100;
const MAX_RATE_PERCENT = 100;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function InflationCalculatorView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const money = (value: number, currency: string): string => {
    const safe = Number.isFinite(value) ? value : 0;
    return formatMoney(roundMoney(safe, currency), currency);
  };
  const [direction, setDirection] = useState<"future" | "present">("future");
  const [amountInput, setAmountInput] = useState("1000000");
  const [rateInput, setRateInput] = useState("3");
  const [yearsInput, setYearsInput] = useState("10");
  const [currency, setCurrency] = useState("IDR");

  const amount = clamp(parseNumberInput(amountInput), 0, Number.MAX_SAFE_INTEGER);
  const annualRatePercent = clamp(parseNumberInput(rateInput), 0, MAX_RATE_PERCENT);
  const years = Math.floor(clamp(parseNumberInput(yearsInput), 0, MAX_YEARS));

  const growthFactor = Math.pow(1 + annualRatePercent / 100, years);
  const growthValid = Number.isFinite(growthFactor) && growthFactor > 0;
  // Direction decides which side the input amount sits on; the other side
  // is derived by multiplying/dividing by the same growth factor.
  const presentValue = direction === "future" ? amount : growthValid ? amount / growthFactor : amount;
  const futureValue = direction === "future" ? (growthValid ? amount * growthFactor : amount) : amount;

  return (
    <ToolShell
      title={t.utilities.inflationCalculatorTitle}
      description={t.utilities.inflationCalculatorDesc}
    >
      <ToolSection>
        <div className="flex gap-2" role="group" aria-label={t.utilities.toolResultLabel}>
          {(
            [
              { value: "future", label: t.utilities.inflationCalculatorModeFuture },
              { value: "present", label: t.utilities.inflationCalculatorModePresent },
            ] as const
          ).map((opt) => (
            <button
              key={opt.value}
              type="button"
              aria-pressed={direction === opt.value}
              onClick={() => setDirection(opt.value)}
              className={cn(
                "flex-1 px-3 py-2.5 rounded-xl text-xs font-bold cursor-pointer transition-colors",
                direction === opt.value
                  ? "bg-foreground text-foreground-inverse"
                  : "glass-soft text-foreground-secondary hover:text-foreground",
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input
            type="number"
            label={t.utilities.toolAmountLabel}
            currency={currency}
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
          />
          <Input
            type="number"
            label={t.utilities.investmentSimulatorInflation}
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
            value={yearsInput}
            onChange={(e) => setYearsInput(e.target.value)}
          />
          <CurrencySelect
            label={t.utilities.toolCurrencyLabel}
            value={currency}
            onChange={setCurrency}
          />
        </div>
      </ToolSection>

      <ToolSection title={t.utilities.toolResultLabel}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <MetricTile
            label={t.utilities.inflationCalculatorPresentValue}
            value={money(presentValue, currency)}
          />
          <MetricTile
            label={t.utilities.inflationCalculatorFutureValue}
            value={money(futureValue, currency)}
          />
        </div>
        <p className="text-center text-sm font-bold text-foreground">
          {money(presentValue, currency)} {"≈"} {money(futureValue, currency)}
        </p>
        <p className="text-[11px] text-foreground-secondary">
          {t.utilities.toolDisclaimerEstimate}
        </p>
      </ToolSection>
    </ToolShell>
  );
}
