"use client";

import { useMemo, useState } from "react";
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
import { useLanguage } from "@/lib/i18n/language-context";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { getCurrencyPickerOptions } from "@/lib/constants/currencies";
import { roundMoney } from "@/lib/utils/currency";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import { Mascot } from "@/components/ui/mascot";

const MAX_YEARS = 100;
const MAX_RATE_PERCENT = 100;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** Keeps typed text as-is unless the number exceeds `max`, then snaps to it. */
function clampInputMax(raw: string, max: number): string {
  return parseNumberInput(raw) > max ? String(max) : raw;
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

  const currencyOptions = useMemo(() => {
    const codes = getCurrencyPickerOptions().map((option) => option.code);
    return codes.includes(currency) ? codes : [currency, ...codes];
  }, [currency]);

  const amount = clamp(parseNumberInput(amountInput), 0, Number.MAX_SAFE_INTEGER);
  const annualRatePercent = clamp(parseNumberInput(rateInput), 0, MAX_RATE_PERCENT);
  const years = Math.floor(clamp(parseNumberInput(yearsInput), 0, MAX_YEARS));

  const growthFactor = Math.pow(1 + annualRatePercent / 100, years);
  const growthValid = Number.isFinite(growthFactor) && growthFactor > 0;
  // Direction decides which side the input amount sits on; the other side
  // is derived by multiplying/dividing by the same growth factor.
  const presentValue = direction === "future" ? amount : growthValid ? amount / growthFactor : amount;
  const futureValue = direction === "future" ? (growthValid ? amount * growthFactor : amount) : amount;

  const hasAmount = amount > 0;
  const hasGrowth = annualRatePercent > 0 && years > 0;
  const derivedValue = direction === "future" ? futureValue : presentValue;
  const erosionPercent = growthValid ? (1 - 1 / growthFactor) * 100 : 0;
  const sentence =
    direction === "future"
      ? t.utilities.futureSentence
          .replace("{fromAmount}", money(amount, currency))
          .replace("{toAmount}", money(futureValue, currency))
          .replace("{years}", String(years))
      : t.utilities.presentSentence
          .replace("{fromAmount}", money(amount, currency))
          .replace("{toAmount}", money(presentValue, currency))
          .replace("{years}", String(years));

  return (
    <ToolShell
      title={t.utilities.inflationCalculatorTitle}
      description={t.utilities.inflationCalculatorDesc}
    >
      <ToolSection>
        <div className="flex flex-col gap-1.5 min-w-0">
          <FieldLabel info={t.utilities.inflationCalculatorDirectionInfo}>
            <span className="min-w-0 whitespace-normal break-words [overflow-wrap:anywhere]">
              {t.utilities.inflationCalculatorDirectionLabel}
            </span>
          </FieldLabel>
          <SegmentedSwitch
            ariaLabel={t.utilities.inflationCalculatorTitle}
            layout="grid"
            gridColumnsClassName="grid-cols-2"
            containerClassName="glass-soft rounded-xl w-full min-w-0"
            buttonClassName="min-w-0 whitespace-normal px-2 py-2.5 text-[10px] leading-tight break-words [overflow-wrap:anywhere] sm:px-3 sm:text-[11px]"
            value={direction}
            onChange={(value) => setDirection(value as "future" | "present")}
            options={[
              { value: "future", label: t.utilities.inflationCalculatorModeFuture },
              { value: "present", label: t.utilities.inflationCalculatorModePresent },
            ]}
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <CurrencySelect
            label={t.utilities.toolCurrencyLabel}
            info={t.utilities.inflationCalculatorCurrencyInfo}
            value={currency}
            onChange={setCurrency}
            options={currencyOptions}
            className="w-full min-w-0"
          />
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.inflationCalculatorAmountInfo}>
              <span className="min-w-0 whitespace-normal break-words [overflow-wrap:anywhere]">
                {direction === "future"
                  ? t.utilities.inflationCalculatorAmountToday
                  : t.utilities.inflationCalculatorAmountFuture}
              </span>
            </FieldLabel>
            <Input
              className="w-full min-w-0"
              type="number"
              aria-label={
                direction === "future"
                  ? t.utilities.inflationCalculatorAmountToday
                  : t.utilities.inflationCalculatorAmountFuture
              }
              currency={currency}
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.inflationCalculatorRateInfo}>
              <span className="min-w-0 whitespace-normal break-words [overflow-wrap:anywhere]">
                {t.utilities.investmentSimulatorInflation}
              </span>
            </FieldLabel>
            <Input
              className="w-full min-w-0"
              type="number"
              aria-label={t.utilities.investmentSimulatorInflation}
              numberMode="decimal"
              numberDecimalScale={2}
              max={MAX_RATE_PERCENT}
              value={rateInput}
              onChange={(e) =>
                setRateInput(clampInputMax(e.target.value, MAX_RATE_PERCENT))
              }
            />
          </div>
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.inflationCalculatorYearsInfo}>
              <span className="min-w-0 whitespace-normal break-words [overflow-wrap:anywhere]">
                {t.utilities.inflationCalculatorYears}
              </span>
            </FieldLabel>
            <Input
              className="w-full min-w-0"
              type="number"
              aria-label={t.utilities.inflationCalculatorYears}
              numberMode="decimal"
              numberDecimalScale={0}
              max={MAX_YEARS}
              value={yearsInput}
              onChange={(e) =>
                setYearsInput(clampInputMax(e.target.value, MAX_YEARS))
              }
            />
          </div>
        </div>

        {!hasAmount ? (
          <div className="glass-soft rounded-xl p-4 flex items-center gap-2 min-w-0">
            <Mascot mood="shrug" interactive={false} showTip={false} className="w-9 shrink-0" />
            <p className="min-w-0 flex-1 text-sm text-foreground-secondary break-words">
              {t.utilities.enterAmount}
            </p>
          </div>
        ) : !hasGrowth ? (
          <div className="glass-soft rounded-xl p-4 flex items-center gap-2 min-w-0">
            <Mascot mood="shrug" interactive={false} showTip={false} className="w-9 shrink-0" />
            <p className="min-w-0 flex-1 text-sm text-foreground-secondary break-words">
              {t.utilities.noGrowth}
            </p>
          </div>
        ) : (
          <>
            <MetricTile
              size="hero"
              info={t.utilities.inflationCalculatorHeroInfo}
              label={
                direction === "future"
                  ? t.utilities.inflationCalculatorFutureValue
                  : t.utilities.inflationCalculatorPresentValue
              }
              value={money(derivedValue, currency)}
            />
            <p className="min-w-0 whitespace-normal text-center text-sm font-bold text-foreground break-words [overflow-wrap:anywhere]">
              {sentence}
            </p>
            {growthValid ? (
              <div className="flex flex-wrap items-center justify-center gap-1 text-center">
                <p className="min-w-0 flex-1 whitespace-normal text-[11px] text-foreground-secondary break-words [overflow-wrap:anywhere]">
                  {t.utilities.purchasingPowerEroded.replace(
                    "{pct}",
                    erosionPercent.toFixed(1),
                  )}
                </p>
                <InfoPopover text={t.utilities.inflationCalculatorErosionInfo} />
              </div>
            ) : null}
          </>
        )}
        <p className="min-w-0 whitespace-normal text-[11px] text-foreground-secondary break-words [overflow-wrap:anywhere]">
          {t.utilities.toolDisclaimerEstimate}
        </p>
      </ToolSection>
    </ToolShell>
  );
}
