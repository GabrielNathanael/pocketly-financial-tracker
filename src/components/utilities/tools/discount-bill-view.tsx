"use client";

import { useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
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
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { roundMoney } from "@/lib/utils/currency";
import { cn } from "@/lib/utils/cn";

type DiscountMode = "stacked" | "additive";

/** Parses a percent field, clamped to [0, max]. Empty/invalid input counts as 0. */
function positivePercent(raw: string, max = Number.POSITIVE_INFINITY): number {
  const value = parseNumberInput(raw);
  if (!Number.isFinite(value)) return 0;
  return Math.min(max, Math.max(0, value));
}

function PercentField({
  label,
  value,
  onChange,
  placeholder = "0",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <FieldLabel>{label}</FieldLabel>
      <Input
        type="number"
        numberMode="decimal"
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

  const result = useMemo(() => {
    if (subtotalInput.trim() === "") return null;
    const subtotal = parseNumberInput(subtotalInput);
    if (!Number.isFinite(subtotal)) return null;

    const pcts = discounts.map((d) => positivePercent(d, 100));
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

    return { discountAmount, taxAmount, serviceAmount, tipAmount, grandTotal, perPerson };
  }, [subtotalInput, discounts, mode, taxInput, serviceInput, tipInput, peopleInput, currency]);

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
        <div className="grid grid-cols-[1fr_auto] gap-2 items-end">
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel>{t.utilities.discountBillSubtotal}</FieldLabel>
            <Input
              type="number"
              step="any"
              placeholder="0"
              value={subtotalInput}
              onChange={(e) => setSubtotalInput(e.target.value)}
              currency={currency}
              aria-label={t.utilities.discountBillSubtotal}
              className="font-mono font-bold tnum"
            />
          </div>
          <CurrencySelect
            label={t.utilities.toolCurrencyLabel}
            value={currency}
            onChange={setCurrency}
            className="w-28"
          />
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 glass-soft rounded-xl" role="group">
          {modeOptions.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={mode === option.value}
              onClick={() => setMode(option.value)}
              className={cn(
                "px-3 py-2 rounded-lg text-xs font-bold cursor-pointer leading-tight transition-colors",
                mode === option.value
                  ? "bg-foreground text-foreground-inverse"
                  : "text-foreground-secondary hover:text-foreground",
              )}
            >
              {option.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-2">
          <FieldLabel>{t.utilities.discountBillDiscountPercent}</FieldLabel>
          {discounts.map((discount, index) => (
            <div key={index} className="flex items-center gap-2">
              <div className="flex-1 min-w-0">
                <Input
                  type="number"
                  numberMode="decimal"
                  step="any"
                  placeholder="0"
                  value={discount}
                  onChange={(e) => updateDiscount(index, e.target.value)}
                  aria-label={`${t.utilities.discountBillDiscountPercent} ${index + 1}`}
                  className="font-mono tnum"
                />
              </div>
              <button
                type="button"
                onClick={() => removeDiscount(index)}
                disabled={discounts.length <= 1}
                aria-label={t.utilities.discountBillRemoveDiscount}
                title={t.utilities.discountBillRemoveDiscount}
                className="w-10 h-10 shrink-0 rounded-lg glass-soft text-foreground-secondary hover:text-foreground inline-flex items-center justify-center cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={addDiscount}
            className="w-full px-4 py-2.5 rounded-xl glass text-xs font-bold text-foreground cursor-pointer inline-flex items-center justify-center gap-1.5 hover:glass-strong transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            {t.utilities.discountBillAddDiscount}
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <PercentField
            label={t.utilities.discountBillTaxPercent}
            value={taxInput}
            onChange={setTaxInput}
          />
          <PercentField
            label={t.utilities.discountBillServicePercent}
            value={serviceInput}
            onChange={setServiceInput}
          />
          <PercentField
            label={t.utilities.discountBillTipPercent}
            value={tipInput}
            onChange={setTipInput}
          />
        </div>

        <div className="flex flex-col gap-1.5 min-w-0 sm:max-w-60">
          <FieldLabel>{t.utilities.discountBillPeople}</FieldLabel>
          <Input
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="1"
            value={peopleInput}
            onChange={(e) => setPeopleInput(e.target.value)}
            aria-label={t.utilities.discountBillPeople}
            className="font-mono tnum"
          />
        </div>
      </ToolSection>

      <ToolSection title={t.utilities.toolResultLabel}>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <MetricTile
            label={t.utilities.discountBillDiscountAmount}
            value={result ? money(-result.discountAmount) : "-"}
          />
          <MetricTile
            label={t.utilities.discountBillTaxAmount}
            value={result ? money(result.taxAmount) : "-"}
          />
          <MetricTile
            label={t.utilities.discountBillServiceAmount}
            value={result ? money(result.serviceAmount) : "-"}
          />
          <MetricTile
            label={t.utilities.discountBillTipAmount}
            value={result ? money(result.tipAmount) : "-"}
          />
          <MetricTile
            label={t.utilities.discountBillGrandTotal}
            value={result ? money(result.grandTotal) : "-"}
          />
          <MetricTile
            label={t.utilities.discountBillPerPerson}
            value={result ? money(result.perPerson) : "-"}
          />
        </div>
      </ToolSection>
    </ToolShell>
  );
}
