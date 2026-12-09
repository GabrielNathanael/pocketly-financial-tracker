"use client";

import { useMemo, useState } from "react";
import {
  CurrencySelect,
  FieldLabel,
  MetricTile,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n/language-context";
import { formatPercent, parseNumberInput, percentChange } from "@/lib/utilities/tool-math";
import { roundMoney } from "@/lib/utils/currency";
import { cn } from "@/lib/utils/cn";

type PercentageMode = "change" | "of" | "markup" | "margin";

const hasValue = (value: string) => value.trim() !== "";

function NumberField({
  label,
  value,
  onChange,
  placeholder = "0",
  currency,
  decimal = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  currency?: string;
  decimal?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <FieldLabel>{label}</FieldLabel>
      <Input
        type="number"
        {...(decimal ? { numberMode: "decimal" as const } : {})}
        {...(currency ? { currency } : {})}
        step="any"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        className="font-mono tnum"
      />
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
    const pct = Math.max(0, parseNumberInput(percentInput));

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

  const modeOptions: Array<{ value: PercentageMode; label: string }> = [
    { value: "change", label: t.utilities.percentageCalculatorModeChange },
    { value: "of", label: t.utilities.percentageCalculatorModeOf },
    { value: "markup", label: t.utilities.percentageCalculatorModeMarkup },
    { value: "margin", label: t.utilities.percentageCalculatorModeMargin },
  ];

  const percentLabel =
    mode === "markup"
      ? t.utilities.percentageCalculatorMarkupPercent
      : t.utilities.percentageCalculatorMarginPercent;

  return (
    <ToolShell
      title={t.utilities.percentageCalculatorTitle}
      description={t.utilities.percentageCalculatorDesc}
    >
      <ToolSection>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 glass-soft rounded-xl" role="group">
          {modeOptions.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={mode === option.value}
              onClick={() => setMode(option.value)}
              className={cn(
                "px-2 py-2 rounded-lg text-xs font-bold cursor-pointer leading-tight transition-colors",
                mode === option.value
                  ? "bg-foreground text-foreground-inverse"
                  : "text-foreground-secondary hover:text-foreground",
              )}
            >
              {option.label}
            </button>
          ))}
        </div>

        {(mode === "markup" || mode === "margin") && (
          <div className="w-40 max-w-full">
            <CurrencySelect
              label={t.utilities.toolCurrencyLabel}
              value={currency}
              onChange={setCurrency}
            />
          </div>
        )}

        {mode === "change" ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <NumberField
              label={t.utilities.percentageCalculatorFrom}
              value={fromInput}
              onChange={setFromInput}
              decimal
            />
            <NumberField
              label={t.utilities.percentageCalculatorTo}
              value={toInput}
              onChange={setToInput}
              decimal
            />
          </div>
        ) : null}

        {mode === "of" ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <NumberField
              label={t.utilities.percentageCalculatorPart}
              value={partInput}
              onChange={setPartInput}
              decimal
            />
            <NumberField
              label={t.utilities.percentageCalculatorWhole}
              value={wholeInput}
              onChange={setWholeInput}
              decimal
            />
          </div>
        ) : null}

        {mode === "markup" || mode === "margin" ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <NumberField
              label={t.utilities.percentageCalculatorCost}
              value={costInput}
              onChange={setCostInput}
              currency={currency}
            />
            <NumberField label={percentLabel} value={percentInput} onChange={setPercentInput} decimal />
          </div>
        ) : null}
      </ToolSection>

      <ToolSection title={t.utilities.toolResultLabel}>
        {mode === "change" ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <MetricTile
              label={t.utilities.percentageCalculatorDelta}
              value={formatPlain(change.delta)}
            />
            <MetricTile
              label={t.utilities.percentageCalculatorModeChange}
              value={formatChangePct(change.pct)}
            />
          </div>
        ) : null}

        {mode === "of" ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <MetricTile
              label={t.utilities.percentageCalculatorModeOf}
              value={formatPct(ofPercent, 2)}
            />
          </div>
        ) : null}

        {mode === "markup" || mode === "margin" ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <MetricTile
              label={t.utilities.percentageCalculatorPrice}
              value={pricing ? formatMoney(pricing.price, currency) : "-"}
            />
            <MetricTile
              label={t.utilities.percentageCalculatorResultMargin}
              value={pricing ? formatPct(pricing.margin, 1) : "-"}
            />
          </div>
        ) : null}
      </ToolSection>
    </ToolShell>
  );
}
