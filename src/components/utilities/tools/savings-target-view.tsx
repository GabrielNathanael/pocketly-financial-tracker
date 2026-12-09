"use client";

import { useMemo, useState } from "react";
import { Check } from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";
import { roundMoney } from "@/lib/utils/currency";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { Input } from "@/components/ui/input";
import {
  CurrencySelect,
  MetricTile,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";

export function SavingsTargetView() {
  const { t } = useLanguage();
  const [currency, setCurrency] = useState("IDR");
  const [target, setTarget] = useState("10000000");
  const [currentSaved, setCurrentSaved] = useState("1000000");
  const [timeframeMonths, setTimeframeMonths] = useState("12");
  const [annualReturn, setAnnualReturn] = useState("0");

  const result = useMemo(() => {
    const targetAmount = Math.max(0, parseNumberInput(target));
    const savedAmount = Math.max(0, parseNumberInput(currentSaved));
    const months = Math.min(1200, Math.max(0, Math.floor(parseNumberInput(timeframeMonths))));
    const annualReturnPercent = Math.min(100, Math.max(0, parseNumberInput(annualReturn)));
    const monthlyRate = annualReturnPercent / 100 / 12;

    // Amount still needed at the target date: the existing savings also grow.
    const growth = Math.pow(1 + monthlyRate, months);
    const savedFutureValue = Number.isFinite(growth) ? savedAmount * growth : savedAmount;
    const gap = roundMoney(Math.max(0, targetAmount - savedFutureValue), currency);
    const reached = gap <= 0;

    let monthly: number | null = null;
    if (!reached && months >= 1) {
      let raw: number;
      if (monthlyRate > 0 && Number.isFinite(growth) && growth > 1) {
        // Future value of a monthly deposit: gap = PMT * ((1+i)^n - 1) / i
        raw = (gap * monthlyRate) / (growth - 1);
      } else {
        raw = gap / months;
      }
      monthly = Number.isFinite(raw) ? roundMoney(raw, currency) : null;
    } else if (reached) {
      monthly = 0;
    }

    const perWeek =
      monthly != null ? roundMoney((monthly * 12) / 52, currency) : null;
    const perDay =
      monthly != null ? roundMoney((monthly * 12) / 365, currency) : null;

    return { gap, reached, monthly, perWeek, perDay };
  }, [target, currentSaved, timeframeMonths, annualReturn, currency]);

  const formatMoney = useUtilityMoney();
  const fmt = (value: number) => formatMoney(value, currency);
  const tileValue = (value: number | null) =>
    value != null ? fmt(value) : "—";

  const annualReturnLabel = `${t.utilities.savingsTargetAnnualReturn} ${t.utilities.toolPercentPerYearLabel}`;

  return (
    <ToolShell
      title={t.utilities.savingsTargetTitle}
      description={t.utilities.savingsTargetDesc}
    >
      <ToolSection>
        <div className="grid sm:grid-cols-2 gap-3">
          <Input
            label={t.utilities.toolTargetLabel}
            type="number"
            currency={currency}
            step="any"
            placeholder="0"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.savingsTargetCurrent}
            type="number"
            currency={currency}
            step="any"
            placeholder="0"
            value={currentSaved}
            onChange={(e) => setCurrentSaved(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.toolTenorMonthsLabel}
            type="number"
            numberMode="decimal"
            placeholder="0"
            value={timeframeMonths}
            onChange={(e) => setTimeframeMonths(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={annualReturnLabel}
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="0"
            value={annualReturn}
            onChange={(e) => setAnnualReturn(e.target.value)}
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
        {result.reached ? (
          <div className="glass-soft rounded-xl px-3.5 py-3 flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-full bg-foreground text-foreground-inverse inline-flex items-center justify-center shrink-0">
              <Check className="w-4 h-4" />
            </span>
            <span className="text-sm font-bold text-foreground truncate">
              {t.transactions.doneLabel}
            </span>
          </div>
        ) : null}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          <MetricTile
            label={t.utilities.toolMonthlyLabel}
            value={tileValue(result.monthly)}
            sublabel={t.utilities.savingsTargetPerMonth}
          />
          <MetricTile
            label={t.utilities.savingsTargetPerWeek}
            value={tileValue(result.perWeek)}
          />
          <MetricTile
            label={t.utilities.savingsTargetPerDay}
            value={tileValue(result.perDay)}
          />
          <MetricTile
            label={t.utilities.emergencyFundGap}
            value={result.reached ? "—" : fmt(result.gap)}
          />
        </div>

        <p className="text-[11px] text-foreground-secondary">
          {t.utilities.toolDisclaimerEstimate}
        </p>
      </ToolSection>
    </ToolShell>
  );
}
