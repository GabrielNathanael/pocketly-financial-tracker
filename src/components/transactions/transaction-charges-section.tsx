"use client";

import { Plus, Trash2 } from "lucide-react";
import { MoneyValue } from "@/components/ui/money-display";
import { NumberInput } from "@/components/ui/number-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import { getCurrencyMinorUnit } from "@/lib/utils/currency";
import { useLanguage } from "@/lib/i18n/language-context";
import { cn } from "@/lib/utils/cn";
import {
  computeTransactionCharges,
  type TransactionChargeKind,
  type TransactionChargeRow,
} from "@/lib/utils/transaction-charges";

interface TransactionChargesSectionProps {
  charges: TransactionChargeRow[];
  /** Omit (or editable=false) for the read-only rendering used in preview/detail. */
  onChange?: (charges: TransactionChargeRow[]) => void;
  editable?: boolean;
  /** Net item subtotal (after per-item discounts) — the percent-charge base. */
  itemsNetSubtotal: number;
  currency: string;
}

const KIND_OPTIONS: TransactionChargeKind[] = ["tax", "service", "discount", "other"];

/**
 * Bill-level charges (tax/service/global discount/other) for a transaction:
 * amounts are computed sequentially like Split Bill (discount first, then
 * service from the post-discount base, then tax on post-discount + service).
 * In forms the rows are editable (%/nominal like the per-item discount
 * panel); in preview/detail they are read-only signed rows.
 */
export function TransactionChargesSection({
  charges,
  onChange,
  editable = false,
  itemsNetSubtotal,
  currency,
}: TransactionChargesSectionProps) {
  const { t } = useLanguage();
  const qa = t.quickAdd;

  const calc = computeTransactionCharges(itemsNetSubtotal, charges);

  const kindLabel = (kind: TransactionChargeKind, name: string) =>
    kind === "tax"
      ? qa.chargeTax
      : kind === "service"
        ? qa.chargeService
        : kind === "discount"
          ? qa.discount
          : name.trim() || qa.chargeOther;

  const baseFor = (kind: TransactionChargeKind) =>
    kind === "discount"
      ? itemsNetSubtotal
      : kind === "tax"
        ? calc.taxBase
        : calc.afterDiscountBase;

  const updateCharge = (index: number, patch: Partial<TransactionChargeRow>) => {
    if (!onChange) return;
    onChange(charges.map((ch, i) => (i === index ? { ...ch, ...patch } : ch)));
  };

  const changeMode = (index: number, nextMode: "percent" | "fixed") => {
    const current = charges[index];
    if (!current || current.amount_mode === nextMode) return;
    const amount = calc.amounts[index] || 0;
    const base = baseFor(current.kind);
    const nextValue =
      nextMode === "percent"
        ? base > 0
          ? Math.min(100, Number(((amount / base) * 100).toFixed(2)))
          : current.amount_value
        : Number(amount.toFixed(2));
    updateCharge(index, { amount_mode: nextMode, amount_value: nextValue });
  };

  if (!editable && charges.length === 0) return null;

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
        {qa.chargesTitle}
      </span>

      {charges.map((charge, idx) => {
        const amount = calc.amounts[idx] || 0;
        const label = kindLabel(charge.kind, charge.name);
        const signedAmount = (
          <span
            className={cn(
              "font-mono text-[11px] tnum shrink-0",
              charge.kind === "discount" ? "text-destructive" : "text-foreground",
            )}
          >
            {charge.kind === "discount" ? "−" : "+"}
            <MoneyValue amount={amount} currency={currency} className="font-bold text-inherit" />
          </span>
        );

        if (!editable) {
          return (
            <div key={idx} className="flex items-center justify-between gap-2 text-[11px]">
              <span className="min-w-0 truncate text-foreground-secondary">
                {label}
                {charge.amount_mode === "percent" && charge.amount_value > 0 && (
                  <span className="ml-1 text-[10px]">({charge.amount_value}%)</span>
                )}
              </span>
              {signedAmount}
            </div>
          );
        }

        return (
          <div key={idx} className="glass rounded-lg px-2 py-1.5 flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5">
              <Select
                value={charge.kind}
                onValueChange={(val) => {
                  const kind = val as TransactionChargeKind;
                  updateCharge(idx, { kind, name: kind === "other" ? charge.name : "" });
                }}
              >
                <SelectTrigger
                  aria-label={qa.chargesTitle}
                  className="w-auto shrink-0 px-2 py-1 text-[11px]"
                >
                  <SelectValue placeholder={qa.chargesTitle} />
                </SelectTrigger>
                <SelectContent>
                  {KIND_OPTIONS.map((kind) => (
                    <SelectItem key={kind} value={kind}>
                      {kindLabel(kind, "")}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {charge.kind === "other" && (
                <input
                  type="text"
                  value={charge.name}
                  onChange={(e) => updateCharge(idx, { name: e.target.value })}
                  placeholder={qa.chargeOther}
                  maxLength={40}
                  className="flex-1 min-w-0 bg-transparent text-[11px] text-foreground placeholder:text-foreground-secondary focus:outline-none"
                />
              )}
              <span className="flex-1" />
              {signedAmount}
              <button
                type="button"
                onClick={() => onChange?.(charges.filter((_, i) => i !== idx))}
                aria-label={qa.discountClear}
                title={qa.discountClear}
                className="p-1 rounded text-foreground-secondary hover:text-destructive active:scale-90 transition-all cursor-pointer shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <SegmentedSwitch
                ariaLabel={label}
                layout="inline"
                paddingPx={2}
                gapPx={0}
                containerClassName="shrink-0 rounded-md border border-border"
                indicatorClassName="gloss-strong"
                buttonClassName="rounded px-2 py-1"
                options={[
                  { value: "percent", label: "%", title: "%" },
                  {
                    value: "fixed",
                    label: qa.discountNominal,
                    title: qa.discountNominal,
                  },
                ]}
                value={charge.amount_mode}
                onChange={(value) =>
                  changeMode(idx, value as "percent" | "fixed")
                }
              />
              <div className="flex-1 min-w-0">
                <NumberInput
                  value={charge.amount_value ? String(charge.amount_value) : ""}
                  onValueChange={(raw) => {
                    const parsed = parseFloat(raw);
                    const value = Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
                    updateCharge(idx, {
                      amount_value:
                        charge.amount_mode === "percent" ? Math.min(100, value) : value,
                    });
                  }}
                  placeholder="0"
                  ariaLabel={label}
                  compact
                  showCurrency={false}
                  className="w-full"
                  {...(charge.amount_mode === "percent"
                    ? {
                        mode: "decimal" as const,
                        allowDecimal: true,
                        decimalScale: 2,
                        max: 100,
                        suffix: "%",
                      }
                    : {
                        currency,
                        mode: "currency" as const,
                        allowDecimal: getCurrencyMinorUnit(currency) > 0,
                        maxDigits: 12,
                      })}
                />
              </div>
            </div>
          </div>
        );
      })}

      {editable && (
        <button
          type="button"
          onClick={() =>
            onChange?.([
              ...charges,
              { kind: "service", amount_mode: "fixed", amount_value: 0, name: "" },
            ])
          }
          className="w-full py-1.5 px-2 rounded-lg glass border-dashed border-border-strong hover:glass-strong text-[11px] font-medium text-foreground-secondary flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          {qa.addCharge}
        </button>
      )}
    </div>
  );
}
