"use client";

import { useMemo, useState } from "react";
import {
  CurrencySelect,
  FieldLabel,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n/language-context";
import {
  formatPercent,
  parseNumberInput,
  parseNumberInputOrNull,
  percentChange,
} from "@/lib/utilities/tool-math";
import { roundMoney } from "@/lib/utils/currency";
import { getCurrencyPickerOptions } from "@/lib/constants/currencies";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import { Mascot } from "@/components/ui/mascot";

type PercentageMode = "change" | "of" | "markup" | "margin";

const hasValue = (value: string) => value.trim() !== "";

function NumberField({
  label,
  info,
  value,
  onChange,
  placeholder = "0",
  currency,
  decimal = false,
}: {
  label: string;
  info?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  currency?: string;
  decimal?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <FieldLabel info={info}>{label}</FieldLabel>
      <Input
        type="number"
        {...(decimal ? { numberMode: "decimal" as const } : {})}
        {...(currency ? { currency } : {})}
        step="any"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        className="font-mono tnum w-full min-w-0"
      />
    </div>
  );
}

function HeroResult({ text, secondary }: { text: string; secondary?: string }) {
  return (
    <div className="flex flex-col gap-1 min-w-0">
      <p className="text-xl sm:text-2xl font-extrabold break-words [overflow-wrap:anywhere] tracking-tight text-foreground">
        {text}
      </p>
      {secondary ? (
        <p className="text-sm font-semibold text-foreground-secondary break-words [overflow-wrap:anywhere]">
          {secondary}
        </p>
      ) : null}
    </div>
  );
}

export function PercentageCalculatorView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();

  const [mode, setMode] = useState<PercentageMode>("change");
  const [currency, setCurrency] = useState("IDR");
  const [fromInput, setFromInput] = useState("");
  const [toInput, setToInput] = useState("");
  const [partInput, setPartInput] = useState("");
  const [wholeInput, setWholeInput] = useState("");
  const [costInput, setCostInput] = useState("");
  const [percentInput, setPercentInput] = useState("");

  // Formatting-only currency picker: allow the full ISO catalog, keeping a
  // restored value that is not in it.
  const currencyOptions = useMemo(() => {
    const codes = getCurrencyPickerOptions().map((option) => option.code);
    return codes.includes(currency) ? codes : [currency, ...codes];
  }, [currency]);

  const change = useMemo(() => {
    if (!hasValue(fromInput) || !hasValue(toInput)) return { delta: null as number | null, pct: null as number | null };
    const from = parseNumberInput(fromInput);
    const to = parseNumberInput(toInput);
    return { delta: to - from, pct: percentChange(from, to) };
  }, [fromInput, toInput]);

  const ofPercent = useMemo(() => {
    if (!hasValue(partInput) || !hasValue(wholeInput)) return null;
    const whole = parseNumberInput(wholeInput);
    if (!(whole > 0) || !Number.isFinite(whole)) return null;
    const value = (parseNumberInput(partInput) / whole) * 100;
    return Number.isFinite(value) ? value : null;
  }, [partInput, wholeInput]);

  const pricing = useMemo(() => {
    if (!hasValue(costInput)) return null;
    const cost = parseNumberInput(costInput);
    if (!Number.isFinite(cost)) return null;
    const pct = parseNumberInput(percentInput);
    if (!(pct >= 0)) return null;

    let priceRaw: number;
    if (mode === "markup") {
      priceRaw = cost * (1 + pct / 100);
    } else if (mode === "margin") {
      if (!(pct < 100) || !Number.isFinite(pct)) return null;
      priceRaw = cost / (1 - pct / 100);
    } else {
      return null;
    }
    if (!Number.isFinite(priceRaw)) return null;

    const price = roundMoney(priceRaw, currency);
    const margin = price > 0 ? ((price - cost) / price) * 100 : null;
    return {
      price,
      margin: margin !== null && Number.isFinite(margin) ? margin : null,
    };
  }, [costInput, percentInput, mode, currency]);

  const formatPlain = (value: number | null) =>
    value === null || !Number.isFinite(value)
      ? "-"
      : new Intl.NumberFormat(language === "id" ? "id-ID" : "en-US", {
          maximumFractionDigits: 2,
        }).format(value);

  const formatPct = (value: number | null, digits = 1) =>
    value === null || !Number.isFinite(value) ? "-" : formatPercent(value, digits);

  const formatChangePct = (value: number | null) =>
    value === null || !Number.isFinite(value)
      ? "-"
      : `${value > 0 ? "+" : ""}${formatPercent(value, 1)}`;

  // Hero templates carry their own "%", so placeholders take the bare
  // signed number produced by the formatters above (e.g. "+10.0").
  const formatPctBare = (value: number | null, digits = 1) => {
    const formatted = formatPct(value, digits);
    return formatted.endsWith("%") ? formatted.slice(0, -1) : formatted;
  };
  const formatChangePctBare = (value: number | null) => {
    const formatted = formatChangePct(value);
    return formatted.endsWith("%") ? formatted.slice(0, -1) : formatted;
  };

  const fromValue = parseNumberInputOrNull(fromInput);
  const toValue = parseNumberInputOrNull(toInput);
  const partValue = parseNumberInputOrNull(partInput);
  const wholeValue = parseNumberInputOrNull(wholeInput);
  const costValue = parseNumberInputOrNull(costInput);
  const percentValue = parseNumberInputOrNull(percentInput);
  const percentNegative = percentValue !== null && percentValue < 0;

  const percentMustBeNonNegative =
    t.utilities.percentageCalculatorPercentMustBeNonNegative;

  const changeDelta = change.delta;
  const changePct = change.pct;
  const changeBothValid = fromValue !== null && toValue !== null;
  const changeFromInvalid =
    changeBothValid && fromValue !== null && !(fromValue > 0);
  const changeReady =
    changeBothValid &&
    changeDelta !== null &&
    changePct !== null &&
    Number.isFinite(changeDelta) &&
    Number.isFinite(changePct);
  let changeHero: string | null = null;
  if (
    changeReady &&
    fromValue !== null &&
    toValue !== null &&
    changeDelta !== null &&
    changePct !== null
  ) {
    changeHero = (changePct < 0
      ? t.utilities.percentageCalculatorChangeDownResult
      : t.utilities.percentageCalculatorChangeUpResult)
      .replace("{from}", formatPlain(fromValue))
      .replace("{to}", formatPlain(toValue))
      // The down template already says "turun/down", so it takes the
      // magnitude; the up template keeps the signed value.
      .replace(
        "{pct}",
        formatChangePctBare(changePct < 0 ? Math.abs(changePct) : changePct),
      );
  }

  const ofBothValid = partValue !== null && wholeValue !== null;
  const wholeInvalid =
    ofBothValid && wholeValue !== null && !(wholeValue > 0);
  const ofPercentValue = ofPercent;
  const ofReady =
    ofBothValid &&
    wholeValue !== null &&
    wholeValue > 0 &&
    ofPercentValue !== null &&
    Number.isFinite(ofPercentValue);
  let ofHero: string | null = null;
  if (
    ofReady &&
    partValue !== null &&
    wholeValue !== null &&
    ofPercentValue !== null
  ) {
    ofHero = t.utilities.percentageCalculatorOfResult
      .replace("{part}", formatPlain(partValue))
      .replace("{whole}", formatPlain(wholeValue))
      .replace("{pct}", formatPctBare(ofPercentValue, 2));
  }

  const pricingPrice = pricing?.price ?? null;
  const pricingMargin = pricing?.margin ?? null;
  const pricingBothValid = costValue !== null && percentValue !== null;
  const marginInvalid =
    mode === "margin" &&
    pricingBothValid &&
    percentValue !== null &&
    !(percentValue < 100);
  const pricingReady =
    pricingBothValid &&
    pricingPrice !== null &&
    Number.isFinite(pricingPrice);
  let pricingHero: string | null = null;
  let pricingSecondary: string | undefined;
  if (
    pricingReady &&
    pricingPrice !== null &&
    costValue !== null &&
    percentValue !== null
  ) {
    pricingHero = (mode === "markup"
      ? t.utilities.percentageCalculatorMarkupResult
      : t.utilities.percentageCalculatorMarginResult)
      .replace("{cost}", formatMoney(costValue, currency))
      .replace("{pct}", formatPctBare(percentValue, 1))
      .replace("{price}", formatMoney(pricingPrice, currency));
    if (mode === "markup" && pricingMargin !== null && Number.isFinite(pricingMargin)) {
      pricingSecondary = t.utilities.percentageCalculatorMarkupMarginLine.replace(
        "{pct}",
        formatPctBare(pricingMargin, 1),
      );
    } else if (mode === "margin" && costValue !== 0) {
      const markupPct = ((pricingPrice - costValue) / costValue) * 100;
      if (Number.isFinite(markupPct)) {
        pricingSecondary = t.utilities.percentageCalculatorMarginMarkupLine.replace(
          "{pct}",
          formatPctBare(markupPct, 1),
        );
      }
    }
  }

  const modeOptions: Array<{ value: PercentageMode; label: string }> = [
    { value: "change", label: t.utilities.percentageCalculatorModeChangeQuestion },
    { value: "of", label: t.utilities.percentageCalculatorModeOfQuestion },
    { value: "markup", label: t.utilities.percentageCalculatorModeMarkupHarga },
    { value: "margin", label: t.utilities.percentageCalculatorModeMarginHarga },
  ];

  const percentLabel =
    mode === "markup"
      ? t.utilities.percentageCalculatorMarkupPercent
      : t.utilities.percentageCalculatorMarginPercent;

  const percentInfo =
    mode === "markup"
      ? t.utilities.percentageCalculatorMarkupPercentInfo
      : t.utilities.percentageCalculatorMarginPercentInfo;

  return (
    <ToolShell
      title={t.utilities.percentageCalculatorTitle}
      description={t.utilities.percentageCalculatorDesc}
    >
      <ToolSection>
        <FieldLabel info={t.utilities.percentageCalculatorModeInfo}>
          {t.utilities.percentageCalculatorModeLabel}
        </FieldLabel>
        <SegmentedSwitch
          ariaLabel={t.utilities.percentageCalculatorTitle}
          layout="grid"
          gridColumnsClassName="grid-cols-2 sm:grid-cols-4"
          containerClassName="glass-soft rounded-xl w-full"
          buttonClassName="px-2 py-2 min-h-11 whitespace-normal break-words text-center text-[10px] leading-tight sm:text-[11px] sm:leading-4"
          value={mode}
          onChange={(value) => setMode(value as PercentageMode)}
          options={modeOptions}
        />

        {mode === "change" ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <NumberField
                label={t.utilities.percentageCalculatorFrom}
                info={t.utilities.percentageCalculatorFromInfo}
                value={fromInput}
                onChange={setFromInput}
                decimal
              />
              <NumberField
                label={t.utilities.percentageCalculatorTo}
                info={t.utilities.percentageCalculatorToInfo}
                value={toInput}
                onChange={setToInput}
                decimal
              />
            </div>
            {changeFromInvalid ? (
              <p className="text-xs font-semibold text-warning break-words">
                {t.utilities.percentageCalculatorFromMustBePositive}
              </p>
            ) : changeHero !== null ? (
              <HeroResult
                text={changeHero}
                secondary={`${t.utilities.percentageCalculatorDelta}: ${formatPlain(change.delta)}`}
              />
            ) : (
              <p className="text-sm text-foreground-secondary break-words">
                {t.utilities.percentageCalculatorIncompleteHint}
              </p>
            )}
          </>
        ) : null}

        {mode === "of" ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <NumberField
                label={t.utilities.percentageCalculatorPart}
                info={t.utilities.percentageCalculatorPartInfo}
                value={partInput}
                onChange={setPartInput}
                decimal
              />
              <NumberField
                label={t.utilities.percentageCalculatorWhole}
                info={t.utilities.percentageCalculatorWholeInfo}
                value={wholeInput}
                onChange={setWholeInput}
                decimal
              />
            </div>
            {wholeInvalid ? (
              <p className="text-xs font-semibold text-warning break-words">
                {t.utilities.percentageCalculatorWholeMustBePositive}
              </p>
            ) : ofHero !== null ? (
              <HeroResult text={ofHero} />
            ) : (
              <p className="text-sm text-foreground-secondary break-words">
                {t.utilities.percentageCalculatorIncompleteHint}
              </p>
            )}
          </>
        ) : null}

        {mode === "markup" || mode === "margin" ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="grid grid-cols-[1fr_auto] gap-2 items-end min-w-0">
                <NumberField
                  label={t.utilities.percentageCalculatorCost}
                  info={t.utilities.percentageCalculatorCostInfo}
                  value={costInput}
                  onChange={setCostInput}
                  currency={currency}
                />
                <CurrencySelect
                  label={t.utilities.toolCurrencyLabel}
                  info={t.utilities.percentageCalculatorCurrencyInfo}
                  value={currency}
                  onChange={setCurrency}
                  options={currencyOptions}
                  className="w-24 sm:w-28 shrink-0"
                />
              </div>
              <NumberField label={percentLabel} info={percentInfo} value={percentInput} onChange={setPercentInput} decimal />
            </div>
            {percentNegative ? (
              <p className="text-xs font-semibold text-warning break-words">
                {percentMustBeNonNegative}
              </p>
            ) : marginInvalid ? (
              <div className="flex items-center gap-2 min-w-0">
                <Mascot mood="shrug" interactive={false} showTip={false} className="w-9 h-9 shrink-0" />
                <p className="min-w-0 flex-1 text-xs font-semibold text-warning break-words">
                  {t.utilities.percentageCalculatorMarginMustBeBelow100}
                </p>
              </div>
            ) : pricingHero !== null ? (
              <HeroResult text={pricingHero} secondary={pricingSecondary} />
            ) : (
              <p className="text-sm text-foreground-secondary break-words">
                {t.utilities.percentageCalculatorIncompleteHint}
              </p>
            )}
          </>
        ) : null}
      </ToolSection>
    </ToolShell>
  );
}
