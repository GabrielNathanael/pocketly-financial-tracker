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
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/i18n/language-context";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { roundMoney } from "@/lib/utils/currency";

const MAX_MONTHS = 600;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

interface ScenarioResult {
  months: number | null;
  totalInterest: number | null;
}

export function CreditCardMinimumView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const [currency, setCurrency] = useState("IDR");
  const [balance, setBalance] = useState("5000000");
  const [apr, setApr] = useState("24");
  const [percentOfBalance, setPercentOfBalance] = useState("3");
  const [floorAmount, setFloorAmount] = useState("50000");
  const [fixedPayment, setFixedPayment] = useState("500000");
  const [screen, setScreen] = useState<"form" | "result">("form");

  const result = useMemo(() => {
    const startBalance = roundMoney(
      Math.max(0, parseNumberInput(balance)),
      currency,
    );
    const aprPercent = clamp(parseNumberInput(apr), 0, 1000);
    const monthlyRate = aprPercent / 100 / 12;
    const minPercent = clamp(parseNumberInput(percentOfBalance), 0, 100);
    const floor = roundMoney(
      Math.max(0, parseNumberInput(floorAmount)),
      currency,
    );
    const fixed = roundMoney(
      Math.max(0, parseNumberInput(fixedPayment)),
      currency,
    );

    const simulateMinimum = (): ScenarioResult => {
      if (startBalance <= 0) return { months: 0, totalInterest: 0 };
      let current = startBalance;
      let totalInterest = 0;
      for (let month = 1; month <= MAX_MONTHS; month += 1) {
        const interest = roundMoney(current * monthlyRate, currency);
        const owed = roundMoney(current + interest, currency);
        const minimumRaw = Math.max(floor, (current * minPercent) / 100);
        const payment = roundMoney(Math.min(owed, minimumRaw), currency);
        totalInterest = roundMoney(totalInterest + interest, currency);
        current = roundMoney(owed - payment, currency);
        if (current <= 0) {
          return { months: month, totalInterest };
        }
      }
      return { months: null, totalInterest: null };
    };

    const simulateFixed = (): ScenarioResult => {
      if (startBalance <= 0) return { months: 0, totalInterest: 0 };
      let current = startBalance;
      let totalInterest = 0;
      for (let month = 1; month <= MAX_MONTHS; month += 1) {
        const interest = roundMoney(current * monthlyRate, currency);
        const owed = roundMoney(current + interest, currency);
        const payment = roundMoney(Math.min(owed, fixed), currency);
        totalInterest = roundMoney(totalInterest + interest, currency);
        current = roundMoney(owed - payment, currency);
        if (current <= 0) {
          return { months: month, totalInterest };
        }
      }
      return { months: null, totalInterest: null };
    };

    const firstInterest = roundMoney(startBalance * monthlyRate, currency);
    const neverPayoff = startBalance > 0 && fixed <= firstInterest;

    const minimumScenario = simulateMinimum();
    const fixedScenario = neverPayoff
      ? { months: null, totalInterest: null }
      : simulateFixed();

    const interestDifference =
      minimumScenario.totalInterest !== null &&
      fixedScenario.totalInterest !== null
        ? roundMoney(
            minimumScenario.totalInterest - fixedScenario.totalInterest,
            currency,
          )
        : null;

    return { minimumScenario, fixedScenario, neverPayoff, interestDifference };
  }, [balance, apr, percentOfBalance, floorAmount, fixedPayment, currency]);

  const fmt = (value: number) => formatMoney(value, currency);
  const monthsValue = (months: number | null) =>
    months !== null ? String(months) : "—";
  const interestValue = (interest: number | null) =>
    interest !== null ? fmt(interest) : "—";

  if (screen === "result") {
    return (
      <ToolShell
        title={t.utilities.creditCardMinimumTitle}
        description={t.utilities.creditCardMinimumDesc}
      >
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setScreen("form");
            window.scrollTo({ top: 0 });
          }}
          className="self-start gap-1.5"
        >
          <ArrowLeft className="w-4 h-4" />
          {t.utilities.backToForm}
        </Button>
        <ToolSection title={t.utilities.toolResultLabel}>
          {result.neverPayoff ? (
            <p className="text-xs font-semibold text-foreground-secondary">
              {t.utilities.creditCardMinimumNeverPayoff}
            </p>
          ) : null}
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="glass-soft rounded-xl p-3">
              <div className="grid grid-cols-2 gap-2">
                <MetricTile
                  label={t.utilities.creditCardMinimumMinMonths}
                  value={monthsValue(result.minimumScenario.months)}
                />
                <MetricTile
                  label={t.utilities.creditCardMinimumMinInterest}
                  value={interestValue(result.minimumScenario.totalInterest)}
                />
              </div>
            </div>
            <div className="glass-soft rounded-xl p-3">
              <div className="grid grid-cols-2 gap-2">
                <MetricTile
                  label={t.utilities.creditCardMinimumFixedMonths}
                  value={monthsValue(result.fixedScenario.months)}
                />
                <MetricTile
                  label={t.utilities.creditCardMinimumFixedInterest}
                  value={interestValue(result.fixedScenario.totalInterest)}
                />
              </div>
            </div>
          </div>
          <MetricTile
            label={t.utilities.creditCardMinimumInterestDifference}
            value={
              result.interestDifference !== null
                ? fmt(result.interestDifference)
                : "—"
            }
            className="border border-border-strong"
          />
          <p className="text-[11px] text-foreground-secondary">
            {t.utilities.toolDisclaimerEstimate}
          </p>
        </ToolSection>
      </ToolShell>
    );
  }

  return (
    <ToolShell
      title={t.utilities.creditCardMinimumTitle}
      description={t.utilities.creditCardMinimumDesc}
    >
      <ToolSection>
        <div className="grid sm:grid-cols-2 gap-3">
          <Input
            label={t.utilities.creditCardMinimumBalance}
            type="number"
            currency={currency}
            step="any"
            placeholder="0"
            value={balance}
            onChange={(e) => setBalance(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.creditCardMinimumApr}
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="0"
            value={apr}
            onChange={(e) => setApr(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.creditCardMinimumPercentOfBalance}
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="0"
            value={percentOfBalance}
            onChange={(e) => setPercentOfBalance(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.creditCardMinimumFloorAmount}
            type="number"
            currency={currency}
            step="any"
            placeholder="0"
            value={floorAmount}
            onChange={(e) => setFloorAmount(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.creditCardMinimumFixedPayment}
            type="number"
            currency={currency}
            step="any"
            placeholder="0"
            value={fixedPayment}
            onChange={(e) => setFixedPayment(e.target.value)}
            className="font-mono tnum"
          />
          <CurrencySelect
            label={t.utilities.toolCurrencyLabel}
            value={currency}
            onChange={setCurrency}
          />
        </div>

        <Button
          type="button"
          onClick={() => {
            setScreen("result");
            window.scrollTo({ top: 0 });
          }}
          className="w-full"
        >
          {t.utilities.calculateAction}
        </Button>
      </ToolSection>
    </ToolShell>
  );
}
