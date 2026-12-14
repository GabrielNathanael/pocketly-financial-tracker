"use client";

import { useMemo, useState } from "react";
import { Minus, Plus, X } from "lucide-react";
import {
  CurrencySelect,
  FieldLabel,
  InfoPopover,
  MetricTile,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n/language-context";
import { clampPercent, parseNumberInput } from "@/lib/utilities/tool-math";
import { getCurrencyPickerOptions } from "@/lib/constants/currencies";
import { roundMoney } from "@/lib/utils/currency";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";

type DiscountMode = "stacked" | "additive";

/** Parses a percent field, clamped to [0, 100]. Empty/invalid input counts as 0. */
function positivePercent(raw: string): number {
  return clampPercent(parseNumberInput(raw));
}

/** Snap a percent field to 100 when the typed number exceeds it. */
function clampPercentInput(raw: string): string {
  return parseNumberInput(raw) > 100 ? "100" : raw;
}

function PercentField({
  label,
  value,
  onChange,
  placeholder = "0",
  info,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  info?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <FieldLabel info={info}>{label}</FieldLabel>
      <Input
        type="number"
        numberMode="decimal"
        step="any"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(clampPercentInput(e.target.value))}
        aria-label={label}
        className="font-mono tnum min-w-0 w-full"
      />
    </div>
  );
}

function ReceiptLine({
  label,
  value,
  emphasis = false,
}: {
  label: string;
  value: string;
  emphasis?: boolean;
}) {
  return (
    <div className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
      <span
        className={
          emphasis
            ? "text-sm font-bold text-foreground break-words min-w-0"
            : "text-sm text-foreground-secondary break-words min-w-0"
        }
      >
        {label}
      </span>
      <span
        className={
          emphasis
            ? "font-mono tnum text-sm font-extrabold text-foreground break-words [overflow-wrap:anywhere] min-w-0 sm:text-right"
            : "font-mono tnum text-sm font-semibold text-foreground break-words [overflow-wrap:anywhere] min-w-0 sm:text-right"
        }
      >
        {value}
      </span>
    </div>
  );
}

export function DiscountBillView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();

  const [subtotalInput, setSubtotalInput] = useState("");
  const [currency, setCurrency] = useState("IDR");
  const [discounts, setDiscounts] = useState<string[]>([""]);
  const [mode, setMode] = useState<DiscountMode>("stacked");
  const [taxInput, setTaxInput] = useState("");
  const [serviceInput, setServiceInput] = useState("");
  const [tipInput, setTipInput] = useState("");
  const [peopleInput, setPeopleInput] = useState("1");

  const currencyOptions = useMemo(() => {
    const codes = getCurrencyPickerOptions().map((option) => option.code);
    return codes.includes(currency) ? codes : [currency, ...codes];
  }, [currency]);

  const result = useMemo(() => {
    if (subtotalInput.trim() === "") return null;
    const subtotal = parseNumberInput(subtotalInput);
    if (!Number.isFinite(subtotal) || subtotal <= 0) return null;

    const pcts = discounts.map((d) => positivePercent(d));
    let discountedRaw: number;
    if (mode === "additive") {
      const totalPct = pcts.reduce((sum, p) => sum + p, 0);
      discountedRaw = subtotal * (1 - totalPct / 100);
    } else {
      discountedRaw = pcts.reduce((remaining, p) => remaining * (1 - p / 100), subtotal);
    }
    discountedRaw = Math.max(0, discountedRaw);

    const discountAmount = roundMoney(Math.max(0, subtotal - discountedRaw), currency);
    const discounted = roundMoney(Math.max(0, subtotal - discountAmount), currency);
    const taxAmount = roundMoney(discounted * (positivePercent(taxInput) / 100), currency);
    const serviceAmount = roundMoney(
      discounted * (positivePercent(serviceInput) / 100),
      currency,
    );
    const tipAmount = roundMoney(discounted * (positivePercent(tipInput) / 100), currency);
    const grandTotal = roundMoney(discounted + taxAmount + serviceAmount + tipAmount, currency);

    const peopleRaw = Math.floor(parseNumberInput(peopleInput));
    const people = peopleRaw >= 1 ? peopleRaw : 1;
    const perPerson = roundMoney(grandTotal / people, currency);

    return {
      subtotal,
      discounted,
      discountAmount,
      taxAmount,
      serviceAmount,
      tipAmount,
      grandTotal,
      perPerson,
    };
  }, [subtotalInput, discounts, mode, taxInput, serviceInput, tipInput, peopleInput, currency]);

  const hasResult = result !== null && result.subtotal !== 0;

  const peopleParsed = Math.floor(parseNumberInput(peopleInput));
  const peopleDisplay = peopleParsed >= 1 ? peopleParsed : 1;
  const decreasePeople = () =>
    setPeopleInput(String(Math.max(1, peopleDisplay - 1)));
  const increasePeople = () => setPeopleInput(String(peopleDisplay + 1));

  const money = (value: number | null | undefined) =>
    value === null || value === undefined || !Number.isFinite(value)
      ? "-"
      : formatMoney(value, currency);

  const updateDiscount = (index: number, value: string) =>
    setDiscounts((prev) => prev.map((d, i) => (i === index ? value : d)));
  const addDiscount = () => setDiscounts((prev) => [...prev, ""]);
  const removeDiscount = (index: number) =>
    setDiscounts((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)));

  const modeOptions: Array<{ value: DiscountMode; label: string }> = [
    { value: "stacked", label: t.utilities.discountBillModeStacked },
    { value: "additive", label: t.utilities.discountBillModeAdditive },
  ];

  return (
    <ToolShell title={t.utilities.discountBillTitle} description={t.utilities.discountBillDesc}>
      <ToolSection>
        <h3 className="text-sm font-bold text-foreground">
          {t.utilities.discountBillBillSection}
        </h3>
        <div className="grid grid-cols-1 min-[420px]:grid-cols-[minmax(0,1fr)_auto] gap-2 items-end">
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.discountBillInfoSubtotal}>
              {t.utilities.discountBillSubtotal}
            </FieldLabel>
            <Input
              type="number"
              step="any"
              placeholder="0"
              value={subtotalInput}
              onChange={(e) => setSubtotalInput(e.target.value)}
              currency={currency}
              aria-label={t.utilities.discountBillSubtotal}
              className="font-mono font-bold tnum min-w-0 w-full"
            />
          </div>
          <CurrencySelect
            label={t.utilities.toolCurrencyLabel}
            info={t.utilities.discountBillInfoCurrency}
            value={currency}
            onChange={setCurrency}
            options={currencyOptions}
            className="w-full min-[420px]:w-28"
          />
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-2">
            <FieldLabel info={t.utilities.discountBillInfoDiscountPercent}>
              {t.utilities.discountBillDiscountPercent}
            </FieldLabel>
            <div className="flex items-center gap-1 w-full min-w-0">
              <SegmentedSwitch
                layout="grid"
                gridColumnsClassName="grid-cols-1 min-[420px]:grid-cols-2"
                ariaLabel={t.utilities.discountBillDiscountPercent}
                containerClassName="glass-soft rounded-xl flex-1 min-w-0"
                buttonClassName="px-3 py-2 leading-tight min-w-0 min-h-11 whitespace-normal break-words text-center"
                value={mode}
                onChange={(value) => setMode(value as DiscountMode)}
                options={modeOptions}
              />
              <InfoPopover text={t.utilities.discountBillInfoMode} />
            </div>
          </div>
          {discounts.map((discount, index) => (
            <div key={index} className="flex items-center gap-2 min-w-0">
              <div className="flex-1 min-w-0">
                <Input
                  type="number"
                  numberMode="decimal"
                  step="any"
                  placeholder="0"
                  value={discount}
                  onChange={(e) =>
                    updateDiscount(index, clampPercentInput(e.target.value))
                  }
                  aria-label={`${t.utilities.discountBillDiscountPercent} ${index + 1}`}
                  className="font-mono tnum min-w-0 w-full"
                />
              </div>
              <button
                type="button"
                onClick={() => removeDiscount(index)}
                disabled={discounts.length <= 1}
                aria-label={t.utilities.discountBillRemoveDiscount}
                title={t.utilities.discountBillRemoveDiscount}
                className="h-11 w-11 shrink-0 rounded-lg glass-soft text-foreground-secondary hover:text-foreground inline-flex items-center justify-center cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={addDiscount}
            className="w-full min-w-0 px-4 py-2.5 rounded-xl glass text-xs font-bold leading-tight text-foreground cursor-pointer inline-flex items-center justify-center gap-1.5 hover:glass-strong transition-colors whitespace-normal break-words text-center"
          >
            <Plus className="w-3.5 h-3.5" />
            {t.utilities.discountBillAddDiscount}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <PercentField
            label={t.utilities.discountBillTaxPercent}
            value={taxInput}
            onChange={setTaxInput}
            info={t.utilities.discountBillInfoTax}
          />
          <PercentField
            label={t.utilities.discountBillServicePercent}
            value={serviceInput}
            onChange={setServiceInput}
            info={t.utilities.discountBillInfoService}
          />
          <PercentField
            label={t.utilities.discountBillTipPercent}
            value={tipInput}
            onChange={setTipInput}
            info={t.utilities.discountBillInfoTip}
          />
        </div>

        <div className="flex flex-col gap-1.5 min-w-0 sm:max-w-60">
          <FieldLabel info={t.utilities.discountBillInfoPeople}>
            {t.utilities.discountBillPeople}
          </FieldLabel>
          <div
            className="flex items-center gap-2"
            role="group"
            aria-label={t.utilities.discountBillPeople}
          >
            <button
              type="button"
              onClick={decreasePeople}
              disabled={peopleDisplay <= 1}
              aria-label={t.utilities.discountBillDecreasePeople}
              title={t.utilities.discountBillDecreasePeople}
              className="min-h-[44px] w-11 shrink-0 rounded-lg glass-soft text-foreground-secondary hover:text-foreground inline-flex items-center justify-center cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Minus className="w-4 h-4" />
            </button>
            <div
              aria-live="polite"
              className="flex-1 min-w-0 text-center font-mono font-bold tnum text-base text-foreground break-words [overflow-wrap:anywhere]"
            >
              {peopleDisplay}
            </div>
            <button
              type="button"
              onClick={increasePeople}
              aria-label={t.utilities.discountBillIncreasePeople}
              title={t.utilities.discountBillIncreasePeople}
              className="min-h-[44px] w-11 shrink-0 rounded-lg glass-soft text-foreground-secondary hover:text-foreground inline-flex items-center justify-center cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="flex flex-col gap-4 border-t border-border pt-4 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.discountBillBreakdownSection}
          </h3>
          {hasResult && result ? (
            <>
              <MetricTile
                size="hero"
                label={t.utilities.discountBillPerPerson}
                value={money(result.perPerson)}
                info={t.utilities.discountBillInfoPeople}
              />
              <div className="flex flex-col divide-y divide-border/60">
                <ReceiptLine
                  label={t.utilities.discountBillSubtotal}
                  value={money(result.subtotal)}
                />
                <ReceiptLine
                  label={t.utilities.discountBillDiscountAmount}
                  value={money(-result.discountAmount)}
                />
                <ReceiptLine
                  label={t.utilities.discountBillAfterDiscount}
                  value={money(result.discounted)}
                  emphasis
                />
                <ReceiptLine
                  label={t.utilities.discountBillTaxAmount}
                  value={`+${money(result.taxAmount)}`}
                />
                <ReceiptLine
                  label={t.utilities.discountBillServiceAmount}
                  value={money(result.serviceAmount)}
                />
                <ReceiptLine
                  label={t.utilities.discountBillTipAmount}
                  value={money(result.tipAmount)}
                />
                <ReceiptLine
                  label={t.utilities.discountBillGrandTotal}
                  value={money(result.grandTotal)}
                  emphasis
                />
                <ReceiptLine
                  label={t.utilities.discountBillPerPerson}
                  value={money(result.perPerson)}
                  emphasis
                />
              </div>
            </>
          ) : (
            <p className="text-sm text-foreground-secondary">
              {t.utilities.discountBillEmptyHint}
            </p>
          )}
        </div>
      </ToolSection>

      {hasResult && result ? (
        <>
          <div aria-hidden="true" className="h-28 sm:hidden" />
          <div className="fixed inset-x-0 bottom-0 z-40 sm:hidden border-t border-border bg-surface pb-[env(safe-area-inset-bottom)]">
            <div className="flex items-end justify-between gap-3 px-4 py-3">
              <div className="flex flex-col min-w-0 flex-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary break-words">
                  {t.utilities.discountBillPerPerson}
                </span>
                <span className="text-base min-[400px]:text-xl font-extrabold tracking-tight text-foreground break-words [overflow-wrap:anywhere]">
                  {money(result.perPerson)}
                </span>
              </div>
              <div className="flex flex-col items-end text-right min-w-0 flex-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary break-words">
                  {t.utilities.discountBillGrandTotal}
                </span>
                <span className="font-mono tnum text-xs min-[400px]:text-sm font-bold text-foreground break-words [overflow-wrap:anywhere]">
                  {money(result.grandTotal)}
                </span>
              </div>
            </div>
          </div>
        </>
      ) : null}
    </ToolShell>
  );
}
