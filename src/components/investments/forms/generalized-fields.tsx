"use client";

import { useState } from "react";
import { useLanguage } from "@/lib/i18n/language-context";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils/cn";
import { FieldInfo } from "../field-info";
import {
  addMonthsToIsoDate,
  estimateBondCoupon,
  estimateDepositInterest,
  type GeneralizedAssetClass,
  type GeneralizedPayoutFrequency,
} from "@/lib/investments/asset-math";

export interface GeneralizedFormFields {
  subType: string;
  buyMode: "nominal" | "quantity";
  quantity: string;
  unitPrice: string;
  grossAmount: string;
  feeAmount: string;
  currentUnitPrice: string;
  currentValue: string;
  principalAmount: string;
  interestRate: string;
  taxRate: string;
  startDate: string;
  maturityDate: string;
  payoutFrequency: string;
  isAro: boolean;
  valuationMode: string;
}

export const emptyGeneralizedFields: GeneralizedFormFields = {
  subType: "",
  buyMode: "nominal",
  quantity: "",
  unitPrice: "",
  grossAmount: "",
  feeAmount: "",
  currentUnitPrice: "",
  currentValue: "",
  principalAmount: "",
  interestRate: "",
  taxRate: "",
  startDate: "",
  maturityDate: "",
  payoutFrequency: "at_maturity",
  isAro: false,
  valuationMode: "",
};

const SUBTYPE_OPTIONS: Partial<Record<GeneralizedAssetClass, string[]>> = {
  mutual_fund: ["money_market", "fixed_income", "mixed", "equity"],
  bond: ["sbn_ori", "sbn_sr", "sbn_sbr", "sbn_st", "bond_fr", "bond_corporate"],
  gold: ["gold_physical", "gold_digital"],
  other: ["property", "p2p", "collectible", "custom"],
};

const TENOR_MONTHS = [1, 3, 6, 12];

function FieldLabel({ children, hint }: { children: React.ReactNode; hint?: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-xs font-bold text-foreground-secondary">{children}</span>
      {hint ? <FieldInfo text={hint} /> : null}
    </div>
  );
}

function numInputProps(label: string, hint?: string) {
  return {
    label,
    ...(hint ? { labelExtra: <FieldInfo text={hint} /> } : {}),
    type: "number" as const,
    step: "any" as const,
    numberMode: "decimal" as const,
    numberThousandsShortcuts: false as const,
    min: "0",
  };
}

function OptionalToggle({
  label, active, onAdd, onRemove,
}: { label: string; active: boolean; onAdd: () => void; onRemove: () => void }) {
  if (active) {
    return (
      <button type="button" onClick={onRemove} className="self-start text-[11px] font-bold text-foreground-secondary underline-offset-2 hover:text-foreground hover:underline">
        − {label}
      </button>
    );
  }
  return (
    <button type="button" onClick={onAdd} className="self-start text-[11px] font-bold text-foreground-secondary underline-offset-2 hover:text-foreground hover:underline">
      + {label}
    </button>
  );
}

export function GeneralizedFields({
  assetClass,
  fields,
  onChange,
  lockIdentity = false,
  currencyLabel,
  name,
  code,
  onLookupKeyChange,
}: {
  assetClass: GeneralizedAssetClass;
  fields: GeneralizedFormFields;
  onChange: (patch: Partial<GeneralizedFormFields>) => void;
  lockIdentity?: boolean;
  currencyLabel?: string;
  name?: string;
  code?: string;
  onLookupKeyChange?: (patch: Partial<GeneralizedFormFields>) => void;
}) {
  const { t, language } = useLanguage();
  const g = t.investments.generalized;
  const isEn = language === "en";
  const [showFee, setShowFee] = useState(!!fields.feeAmount);
  const subTypes = SUBTYPE_OPTIONS[assetClass] ?? [];
  void lockIdentity;
  void currencyLabel;
  void onLookupKeyChange;
  void name;
  void code;

  const subTypeLabel = (value: string) =>
    (g.subTypes as Record<string, string>)[value] || value;

  const depositPreview =
    assetClass === "deposit" &&
    Number(fields.principalAmount) > 0 &&
    fields.startDate &&
    fields.maturityDate
      ? estimateDepositInterest({
          principal: Number(fields.principalAmount) || 0,
          annualRatePct: Number(fields.interestRate) || 0,
          taxRatePct: Number(fields.taxRate) || 20,
          startDate: fields.startDate,
          maturityDate: fields.maturityDate,
        })
      : null;

  const bondPreview =
    assetClass === "bond" && Number(fields.principalAmount) > 0
      ? estimateBondCoupon({
          faceValue: Number(fields.principalAmount) || 0,
          couponRatePct: Number(fields.interestRate) || 0,
          taxRatePct: Number(fields.taxRate) || 10,
          payoutFrequency: (fields.payoutFrequency || "monthly") as GeneralizedPayoutFrequency,
        })
      : null;

  return (
    <div className="flex flex-col gap-3.5">
      {subTypes.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <FieldLabel>{g.subType}</FieldLabel>
          <Select
            value={fields.subType || undefined}
            onValueChange={(value) => onChange({ subType: value })}
          >
            <SelectTrigger>
              <SelectValue placeholder={g.subType} />
            </SelectTrigger>
            <SelectContent>
              {subTypes.map((value) => (
                <SelectItem key={value} value={value}>
                  {subTypeLabel(value)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {assetClass === "mutual_fund" && (
        <>
          <div className="flex flex-col gap-1.5">
            <FieldLabel>{g.buyMode}</FieldLabel>
            <SegmentedSwitch
              ariaLabel={g.buyMode}
              layout="grid"
              gridColumnsClassName="grid-cols-2"
              containerClassName="glass-soft rounded-xl"
              buttonClassName="min-h-9 px-2 py-2 text-xs"
              value={fields.buyMode}
              onChange={(value) =>
                onChange({ buyMode: value as GeneralizedFormFields["buyMode"] })
              }
              options={[
                { value: "nominal", label: g.buyModeNominal, ariaLabel: g.buyModeNominal },
                { value: "quantity", label: g.buyModeQuantity, ariaLabel: g.buyModeQuantity },
              ]}
            />
          </div>
          <Input
            {...numInputProps(g.nav, g.fieldHints.nav)}
            value={fields.unitPrice}
            onChange={(e) => onChange({ unitPrice: e.target.value })}
            placeholder="misal: 1920"
          />
          {fields.buyMode === "nominal" ? (
            <Input
              {...numInputProps(g.nominalAmount, g.fieldHints.amount)}
              value={fields.grossAmount}
              onChange={(e) => onChange({ grossAmount: e.target.value })}
            />
          ) : (
            <Input
              {...numInputProps(g.quantity, g.fieldHints.quantity)}
              value={fields.quantity}
              onChange={(e) => onChange({ quantity: e.target.value })}
            />
          )}
          <OptionalToggle label={g.fee} active={showFee} onAdd={() => setShowFee(true)} onRemove={() => { setShowFee(false); onChange({ feeAmount: "" }); }} />
          {showFee && (
            <Input
              {...numInputProps(g.fee, g.fieldHints.fee)}
              value={fields.feeAmount}
              onChange={(e) => onChange({ feeAmount: e.target.value })}
            />
          )}
        </>
      )}

      {assetClass === "gold" && (
        <>
          <Input
            {...numInputProps(g.grams, g.fieldHints.quantity)}
            value={fields.quantity}
            onChange={(e) => onChange({ quantity: e.target.value })}
          />
          <Input
            {...numInputProps(g.unitPrice, g.fieldHints.gramPrice)}
            value={fields.unitPrice}
            onChange={(e) => onChange({ unitPrice: e.target.value })}
          />
          <p className="text-[11px] text-foreground-secondary">{g.assetHelp.gold}</p>
          <OptionalToggle label={g.fee} active={showFee} onAdd={() => setShowFee(true)} onRemove={() => { setShowFee(false); onChange({ feeAmount: "" }); }} />
          {showFee && (
            <Input
              {...numInputProps(g.fee, g.fieldHints.fee)}
              value={fields.feeAmount}
              onChange={(e) => onChange({ feeAmount: e.target.value })}
            />
          )}
        </>
      )}

      {assetClass === "bond" && (
        <>
          <Input
            {...numInputProps(g.principal, g.fieldHints.principal)}
            value={fields.principalAmount}
            onChange={(e) => onChange({ principalAmount: e.target.value })}
          />
          <Input
            {...numInputProps(g.unitPrice, g.fieldHints.unitPrice)}
            value={fields.unitPrice}
            onChange={(e) => onChange({ unitPrice: e.target.value })}
            placeholder="100"
          />
          <Input
            {...numInputProps(g.interestRate, g.fieldHints.interestRate)}
            value={fields.interestRate}
            onChange={(e) => onChange({ interestRate: e.target.value })}
          />
          <Input
            {...numInputProps(g.taxRate, g.fieldHints.taxRate)}
            value={fields.taxRate}
            onChange={(e) => onChange({ taxRate: e.target.value })}
            placeholder="10"
          />
          <div className="flex flex-col gap-1.5">
            <FieldLabel hint={g.fieldHints.payoutFrequency}>{g.payoutFrequency}</FieldLabel>
            <Select
              value={fields.payoutFrequency}
              onValueChange={(value) => onChange({ payoutFrequency: value })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(["monthly", "quarterly", "semiannual", "annual", "at_maturity"] as const).map(
                  (value) => (
                    <SelectItem key={value} value={value}>
                      {(g.payout as Record<string, string>)[value]}
                    </SelectItem>
                  ),
                )}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <FieldLabel hint={g.fieldHints.startDate}>{g.startDate}</FieldLabel>
            <DatePicker
              value={fields.startDate}
              onChange={(value) => onChange({ startDate: value })}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <FieldLabel hint={g.fieldHints.maturityDate}>{g.maturityDate}</FieldLabel>
            <DatePicker
              value={fields.maturityDate}
              onChange={(value) => onChange({ maturityDate: value })}
            />
          </div>
          <p className="text-[11px] text-foreground-secondary">{g.assetHelp.bond}</p>
          <OptionalToggle label={g.fee} active={showFee} onAdd={() => setShowFee(true)} onRemove={() => { setShowFee(false); onChange({ feeAmount: "" }); }} />
          {showFee && (
            <Input
              {...numInputProps(g.fee, g.fieldHints.fee)}
              value={fields.feeAmount}
              onChange={(e) => onChange({ feeAmount: e.target.value })}
            />
          )}
          {bondPreview && (
            <div className="glass-soft rounded-xl px-3 py-2.5 text-[11px] font-bold text-foreground">
              {g.previewCoupon}:{" "}
              {bondPreview.netPerPeriod.toLocaleString("id-ID", {
                maximumFractionDigits: 0,
              })}
            </div>
          )}
        </>
      )}

      {(assetClass === "deposit" || assetClass === "other") && assetClass === "deposit" && (
        <>
          <Input
            {...numInputProps(g.principal, g.fieldHints.principal)}
            value={fields.principalAmount}
            onChange={(e) => onChange({ principalAmount: e.target.value })}
          />
          <Input
            {...numInputProps(g.interestRate, g.fieldHints.interestRate)}
            value={fields.interestRate}
            onChange={(e) => onChange({ interestRate: e.target.value })}
          />
          <Input
            {...numInputProps(g.taxRate, g.fieldHints.taxRate)}
            value={fields.taxRate}
            onChange={(e) => onChange({ taxRate: e.target.value })}
            placeholder="20"
          />
          <div className="flex flex-col gap-1.5">
            <FieldLabel hint={g.fieldHints.startDate}>{g.startDate}</FieldLabel>
            <DatePicker
              value={fields.startDate}
              onChange={(value) => onChange({ startDate: value })}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <FieldLabel>{g.tenorQuick}</FieldLabel>
            <div className="flex flex-wrap gap-1.5">
              {TENOR_MONTHS.map((months) => (
                <button
                  key={months}
                  type="button"
                  disabled={!fields.startDate}
                  onClick={() =>
                    onChange({
                      maturityDate: addMonthsToIsoDate(fields.startDate, months),
                    })
                  }
                  className={cn(
                    "glass-soft min-h-9 rounded-xl px-3 py-1.5 text-[11px] font-bold text-foreground disabled:opacity-40",
                    fields.startDate &&
                      fields.maturityDate ===
                        addMonthsToIsoDate(fields.startDate, months) &&
                      "border border-foreground/20 bg-surface-muted",
                  )}
                >
                  {months} {isEn ? "mo" : "Bln"}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <FieldLabel hint={g.fieldHints.maturityDate}>{g.maturityDate}</FieldLabel>
            <DatePicker
              value={fields.maturityDate}
              onChange={(value) => onChange({ maturityDate: value })}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <FieldLabel hint={g.fieldHints.payoutFrequency}>{g.payoutFrequency}</FieldLabel>
            <Select
              value={fields.payoutFrequency}
              onValueChange={(value) => onChange({ payoutFrequency: value })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(["monthly", "quarterly", "semiannual", "annual", "at_maturity"] as const).map(
                  (value) => (
                    <SelectItem key={value} value={value}>
                      {(g.payout as Record<string, string>)[value]}
                    </SelectItem>
                  ),
                )}
              </SelectContent>
            </Select>
          </div>
          <label className="glass-soft flex cursor-pointer items-start gap-2 rounded-xl px-3 py-2.5 text-xs font-bold text-foreground">
            <input
              type="checkbox"
              checked={fields.isAro}
              onChange={(e) => onChange({ isAro: e.target.checked })}
              className="mt-0.5 h-4 w-4 shrink-0"
            />
            <span>{g.isAro}</span>
          </label>
          {depositPreview && (
            <div className="glass-soft flex flex-col gap-1 rounded-xl px-3 py-2.5 text-[11px] font-bold text-foreground">
              <span>
                {g.previewInterest}:{" "}
                {depositPreview.netTotal.toLocaleString("id-ID", {
                  maximumFractionDigits: 0,
                })}
              </span>
              <span>
                {g.previewMaturityTotal}:{" "}
                {depositPreview.maturityPayoutTotal.toLocaleString("id-ID", {
                  maximumFractionDigits: 0,
                })}
              </span>
            </div>
          )}
        </>
      )}

      {assetClass === "other" && (
        <>
          <Input
            {...numInputProps(g.grossAmount, g.fieldHints.amount)}
            value={fields.grossAmount}
            onChange={(e) => onChange({ grossAmount: e.target.value })}
          />
          <Input
            {...numInputProps(g.currentValue, g.fieldHints.currentValue)}
            value={fields.currentValue}
            onChange={(e) => onChange({ currentValue: e.target.value })}
          />
          <OptionalToggle label={g.fee} active={showFee} onAdd={() => setShowFee(true)} onRemove={() => { setShowFee(false); onChange({ feeAmount: "" }); }} />
          {showFee && (
            <Input
              {...numInputProps(g.fee, g.fieldHints.fee)}
              value={fields.feeAmount}
              onChange={(e) => onChange({ feeAmount: e.target.value })}
            />
          )}
        </>
      )}
    </div>
  );
}
