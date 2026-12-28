"use client";

import { useState } from "react";
import { useLanguage } from "@/lib/i18n/language-context";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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

const TENOR_MONTHS = [1, 3, 6, 12];

function FieldLabel({ children, hint }: { children: React.ReactNode; hint?: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-xs font-bold text-foreground-secondary">{children}</span>
      {hint ? <FieldInfo text={hint} /> : null}
    </div>
  );
}

function numProps(label: string, hint?: string, opts?: { currency?: string; percent?: boolean }) {
  const currency = opts?.currency;
  return {
    label,
    ...(hint ? { labelExtra: <FieldInfo text={hint} /> } : {}),
    type: "number" as const,
    step: "any" as const,
    numberMode: (currency ? "currency" : "decimal") as "currency" | "decimal",
    ...(currency ? { currency } : {}),
    numberThousandsShortcuts: false as const,
    min: "0",
  };
}

function OptionalFee({ value, onChange, currency }: { value: string; onChange: (v: string) => void; currency?: string }) {
  const { t } = useLanguage();
  const g = t.investments.generalized;
  const [show, setShow] = useState(!!value);
  return (
    <>
      <button
        type="button"
        onClick={() => { if (show) { setShow(false); onChange(""); } else setShow(true); }}
        className="self-start text-[11px] font-bold text-foreground-secondary underline-offset-2 hover:text-foreground hover:underline"
      >
        {show ? `- ${g.fee}` : `+ ${g.fee}`}
      </button>
      {show && <Input {...numProps(g.fee, g.fieldHints.fee, { currency })} value={value} onChange={(e) => onChange(e.target.value)} />}
    </>
  );
}

type Props = {
  fields: GeneralizedFormFields;
  onChange: (patch: Partial<GeneralizedFormFields>) => void;
  currencyLabel?: string;
  hideStartDate?: boolean;
};

function MutualFundFields({ fields, onChange, currencyLabel }: Props) {
  const { t, language } = useLanguage();
  const g = t.investments.generalized;
  const isEn = language === "en";
  const subTypeLabel = (v: string) => (g.subTypes as Record<string, string>)[v] || v;
  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-col gap-1.5">
        <FieldLabel>{g.subType}</FieldLabel>
        <Select value={fields.subType || undefined} onValueChange={(v) => onChange({ subType: v })}>
          <SelectTrigger><SelectValue placeholder={g.subType} /></SelectTrigger>
          <SelectContent>
            {["money_market", "fixed_income", "mixed", "equity"].map((v) => <SelectItem key={v} value={v}>{subTypeLabel(v)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-1.5">
        <FieldLabel>{g.buyMode}</FieldLabel>
        <SegmentedSwitch ariaLabel={g.buyMode} layout="grid" gridColumnsClassName="grid-cols-2" containerClassName="glass-soft rounded-xl" buttonClassName="min-h-9 px-2 py-2 text-xs" value={fields.buyMode} onChange={(v) => onChange({ buyMode: v as GeneralizedFormFields["buyMode"] })} options={[{ value: "nominal", label: g.buyModeNominal, ariaLabel: g.buyModeNominal }, { value: "quantity", label: g.buyModeQuantity, ariaLabel: g.buyModeQuantity }]} />
      </div>
      <Input {...numProps(g.nav, g.fieldHints.nav, { currency: currencyLabel || "IDR" })} value={fields.unitPrice} onChange={(e) => onChange({ unitPrice: e.target.value })} placeholder={isEn ? "e.g. 1,500" : "mis. 1.500"} />
      {fields.buyMode === "nominal" ? (
        <Input {...numProps(isEn ? `Amount (${currencyLabel || "IDR"})` : `Nominal (${currencyLabel || "IDR"})`, g.fieldHints.amount, { currency: currencyLabel || "IDR" })} value={fields.grossAmount} onChange={(e) => onChange({ grossAmount: e.target.value })} />
      ) : (
        <Input {...numProps(g.quantity, g.fieldHints.quantity)} value={fields.quantity} onChange={(e) => onChange({ quantity: e.target.value })} />
      )}
      <OptionalFee value={fields.feeAmount} onChange={(v) => onChange({ feeAmount: v })} currency={currencyLabel || "IDR"} />
    </div>
  );
}

function BondFields({ fields, onChange, currencyLabel, hideStartDate }: Props) {
  const { t, language } = useLanguage();
  const g = t.investments.generalized;
  const isEn = language === "en";
  const subTypeLabel = (v: string) => (g.subTypes as Record<string, string>)[v] || v;
  const taxPct = fields.taxRate === "" ? 10 : Number(fields.taxRate);
  const hasAdvancedValue = !!fields.subType || (fields.payoutFrequency !== "at_maturity" && fields.payoutFrequency !== "monthly" && !!fields.payoutFrequency);
  const [showAdvanced, setShowAdvanced] = useState(hasAdvancedValue);
  const preview = Number(fields.principalAmount) > 0
    ? estimateBondCoupon({
        faceValue: Number(fields.principalAmount) || 0,
        couponRatePct: Number(fields.interestRate) || 0,
        taxRatePct: Number.isFinite(taxPct) ? taxPct : 10,
        payoutFrequency: (fields.payoutFrequency || "monthly") as GeneralizedPayoutFrequency,
        startDate: fields.startDate || null,
        maturityDate: fields.maturityDate || null,
      })
    : null;
  return (
    <div className="flex flex-col gap-3.5">
      <Input {...numProps(isEn ? `Face value / par (${currencyLabel || "IDR"})` : `Nilai nominal / par (${currencyLabel || "IDR"})`, g.fieldHints.principal, { currency: currencyLabel || "IDR" })} value={fields.principalAmount} onChange={(e) => onChange({ principalAmount: e.target.value })} />
      <Input {...numProps(isEn ? "Price (% of par/face value)" : "Harga (% dari nilai nominal)", isEn ? "100 = at par (face value). 102 means 102% of face value." : "100 = at par (nilai nominal). 102 artinya 102% dari nilai nominal.")} value={fields.unitPrice} onChange={(e) => onChange({ unitPrice: e.target.value })} placeholder="100" />
      <Input {...numProps(isEn ? "Coupon (% per year)" : "Kupon (% per tahun)", g.fieldHints.interestRate)} value={fields.interestRate} onChange={(e) => onChange({ interestRate: e.target.value })} />
      <Input
        {...numProps(
          g.taxRate,
          isEn
            ? "Final tax on coupon/interest. SBN retail is usually 10% (withheld at source, PP 91/2021). Default 10%."
            : "PPh final atas kupon/imbalan. SBN ritel umumnya 10% (dipotong di sumber, PP 91/2021). Default 10%.",
        )}
        value={fields.taxRate}
        onChange={(e) => onChange({ taxRate: e.target.value })}
        placeholder="10"
      />
      <div className="flex flex-col gap-1.5">
        <FieldLabel hint={g.fieldHints.maturityDate}>{g.maturityDate}</FieldLabel>
        <DatePicker value={fields.maturityDate} onChange={(v) => onChange({ maturityDate: v })} />
      </div>
      {!hideStartDate && (
        <div className="flex flex-col gap-1.5">
          <FieldLabel hint={g.fieldHints.startDate}>{g.startDate}</FieldLabel>
          <DatePicker value={fields.startDate} onChange={(v) => onChange({ startDate: v })} />
        </div>
      )}

      <button
        type="button"
        onClick={() => setShowAdvanced((v) => !v)}
        className="self-start text-[11px] font-bold text-foreground-secondary underline-offset-2 hover:text-foreground hover:underline"
      >
        {showAdvanced
          ? (isEn ? "- Advanced options" : "- Opsi lanjutan")
          : (isEn ? "+ Advanced options (type, payout)" : "+ Opsi lanjutan (jenis, payout)")}
      </button>
      {showAdvanced && (
        <div className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1.5">
            <FieldLabel hint={isEn ? "Bond/SBN type. Optional, for your own classification." : "Jenis obligasi/SBN. Opsional, untuk klasifikasi kamu."}>{g.subType}</FieldLabel>
            <Select value={fields.subType || undefined} onValueChange={(v) => onChange({ subType: v })}>
              <SelectTrigger><SelectValue placeholder={g.subType} /></SelectTrigger>
              <SelectContent>
                {["sbn_ori", "sbn_sr", "sbn_sbr", "sbn_st", "bond_fr", "bond_corporate"].map((v) => <SelectItem key={v} value={v}>{subTypeLabel(v)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <FieldLabel hint={g.fieldHints.payoutFrequency}>{g.payoutFrequency}</FieldLabel>
            <Select value={fields.payoutFrequency} onValueChange={(v) => onChange({ payoutFrequency: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {(["monthly", "quarterly", "semiannual", "annual", "at_maturity"] as const).map((v) => <SelectItem key={v} value={v}>{(g.payout as Record<string, string>)[v]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <FieldLabel hint={isEn ? "Market price uses the last transaction or revalue price (% of par). Par holds value at face value until maturity." : "Harga pasar memakai harga transaksi/revaluasi terakhir (% dari par). Nilai par menahan nilai di pokok sampai jatuh tempo."}>
              {g.valuationMode}
            </FieldLabel>
            <Select value={fields.valuationMode || "manual_unit"} onValueChange={(v) => onChange({ valuationMode: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="manual_unit">{g.valuation.manual_unit}</SelectItem>
                <SelectItem value="par_value">{g.valuation.par_value}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      )}

      <p className="text-[11px] text-foreground-secondary">{g.assetHelp.bond}</p>
      <OptionalFee value={fields.feeAmount} onChange={(v) => onChange({ feeAmount: v })} currency={currencyLabel || "IDR"} />
      {preview && <div className="glass-soft rounded-xl px-3 py-2.5 text-[11px] font-bold text-foreground">{g.previewCoupon}: {preview.netPerPeriod.toLocaleString("id-ID", { maximumFractionDigits: 0 })}</div>}
    </div>
  );
}

function DepositFields({ fields, onChange, currencyLabel, hideStartDate }: Props) {
  const { t, language } = useLanguage();
  const g = t.investments.generalized;
  const isEn = language === "en";
  const taxPct = fields.taxRate === "" ? 20 : Number(fields.taxRate);
  const preview = Number(fields.principalAmount) > 0 && fields.startDate && fields.maturityDate
    ? estimateDepositInterest({ principal: Number(fields.principalAmount) || 0, annualRatePct: Number(fields.interestRate) || 0, taxRatePct: Number.isFinite(taxPct) ? taxPct : 20, startDate: fields.startDate, maturityDate: fields.maturityDate })
    : null;
  return (
    <div className="flex flex-col gap-3.5">
      <Input {...numProps(g.principal, g.fieldHints.depositPrincipal, { currency: currencyLabel || "IDR" })} value={fields.principalAmount} onChange={(e) => onChange({ principalAmount: e.target.value })} />
      <Input {...numProps(isEn ? "Interest (% per year)" : "Bunga (% per tahun)", g.fieldHints.interestRate)} value={fields.interestRate} onChange={(e) => onChange({ interestRate: e.target.value })} />
      <Input {...numProps(g.taxRate, isEn ? "Final tax on deposit interest. Usually 20% in Indonesia (withheld by bank). Default 20%." : "PPh final atas bunga deposito. Umumnya 20% di Indonesia (dipotong bank). Default 20%.")} value={fields.taxRate} onChange={(e) => onChange({ taxRate: e.target.value })} placeholder="20" />
      {!hideStartDate && (
        <div className="flex flex-col gap-1.5">
          <FieldLabel hint={g.fieldHints.startDate}>{g.startDate}</FieldLabel>
          <DatePicker value={fields.startDate} onChange={(v) => onChange({ startDate: v })} />
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <FieldLabel>{g.tenorQuick}</FieldLabel>
        <div className="flex flex-wrap gap-1.5">
          {TENOR_MONTHS.map((months) => (
            <button key={months} type="button" disabled={!fields.startDate} onClick={() => onChange({ maturityDate: addMonthsToIsoDate(fields.startDate, months) })} className={cn("glass-soft min-h-9 rounded-xl px-3 py-1.5 text-[11px] font-bold text-foreground disabled:opacity-40", fields.startDate && fields.maturityDate === addMonthsToIsoDate(fields.startDate, months) && "border border-foreground/20 bg-surface-muted")}>
              {months} {isEn ? "mo" : "Bln"}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <FieldLabel hint={g.fieldHints.maturityDate}>{g.maturityDate}</FieldLabel>
        <DatePicker value={fields.maturityDate} onChange={(v) => onChange({ maturityDate: v })} />
      </div>
      <p className="text-[11px] text-foreground-secondary">{isEn ? "Deposit interest is paid at maturity." : "Bunga deposito dibayarkan saat jatuh tempo."}</p>
      <label className="glass-soft flex cursor-pointer items-start gap-2 rounded-xl px-3 py-2.5 text-xs font-bold text-foreground">
        <input type="checkbox" checked={fields.isAro} onChange={(e) => onChange({ isAro: e.target.checked })} className="mt-0.5 h-4 w-4 shrink-0" />
        <span>{g.isAro}</span>
      </label>
      {preview && (
        <div className="glass-soft flex flex-col gap-1 rounded-xl px-3 py-2.5 text-[11px] font-bold text-foreground">
          <span>{g.previewInterest}: {preview.netTotal.toLocaleString("id-ID", { maximumFractionDigits: 0 })}</span>
          <span>{g.previewMaturityTotal}: {preview.maturityPayoutTotal.toLocaleString("id-ID", { maximumFractionDigits: 0 })}</span>
        </div>
      )}
      {/* currencyLabel is unused but kept in Props for a consistent per-class API */}
      {void currencyLabel}
    </div>
  );
}

function GoldFields({ fields, onChange, currencyLabel }: Props) {
  const { t, language } = useLanguage();
  const g = t.investments.generalized;
  const isEn = language === "en";
  const subTypeLabel = (v: string) => (g.subTypes as Record<string, string>)[v] || v;
  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-col gap-1.5">
        <FieldLabel>{g.subType}</FieldLabel>
        <Select value={fields.subType || undefined} onValueChange={(v) => onChange({ subType: v })}>
          <SelectTrigger><SelectValue placeholder={g.subType} /></SelectTrigger>
          <SelectContent>
            {["gold_physical", "gold_digital"].map((v) => <SelectItem key={v} value={v}>{subTypeLabel(v)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <Input {...numProps(g.grams, isEn ? "Weight in grams" : "Berat dalam gram")} value={fields.quantity} onChange={(e) => onChange({ quantity: e.target.value })} />
      <Input {...numProps(isEn ? "Price per gram" : "Harga per gram", g.fieldHints.gramPrice, { currency: currencyLabel || "IDR" })} value={fields.unitPrice} onChange={(e) => onChange({ unitPrice: e.target.value })} />
      <p className="text-[11px] text-foreground-secondary">{g.assetHelp.gold}</p>
      <OptionalFee value={fields.feeAmount} onChange={(v) => onChange({ feeAmount: v })} currency={currencyLabel || "IDR"} />
    </div>
  );
}

function OtherAssetFields({ fields, onChange, currencyLabel }: Props) {
  const { t, language } = useLanguage();
  const g = t.investments.generalized;
  const isEn = language === "en";
  const subTypeLabel = (v: string) => (g.subTypes as Record<string, string>)[v] || v;
  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-col gap-1.5">
        <FieldLabel>{g.subType}</FieldLabel>
        <Select value={fields.subType || undefined} onValueChange={(v) => onChange({ subType: v })}>
          <SelectTrigger><SelectValue placeholder={g.subType} /></SelectTrigger>
          <SelectContent>
            {["property", "p2p", "collectible", "custom"].map((v) => <SelectItem key={v} value={v}>{subTypeLabel(v)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <Input {...numProps(isEn ? `Amount invested (${currencyLabel || "IDR"})` : `Modal / nilai beli (${currencyLabel || "IDR"})`, g.fieldHints.amount, { currency: currencyLabel || "IDR" })} value={fields.grossAmount} onChange={(e) => onChange({ grossAmount: e.target.value })} />
      <Input {...numProps(g.currentValue, g.fieldHints.currentValue, { currency: currencyLabel || "IDR" })} value={fields.currentValue} onChange={(e) => onChange({ currentValue: e.target.value })} />
      <OptionalFee value={fields.feeAmount} onChange={(v) => onChange({ feeAmount: v })} currency={currencyLabel || "IDR"} />
    </div>
  );
}

export function GeneralizedFields({
  assetClass,
  fields,
  onChange,
  currencyLabel,
  hideStartDate = false,
}: {
  assetClass: GeneralizedAssetClass;
  fields: GeneralizedFormFields;
  onChange: (patch: Partial<GeneralizedFormFields>) => void;
  currencyLabel?: string;
  hideStartDate?: boolean;
}) {
  if (assetClass === "mutual_fund") return <MutualFundFields fields={fields} onChange={onChange} currencyLabel={currencyLabel} />;
  if (assetClass === "bond") return <BondFields fields={fields} onChange={onChange} currencyLabel={currencyLabel} hideStartDate={hideStartDate} />;
  if (assetClass === "deposit") return <DepositFields fields={fields} onChange={onChange} currencyLabel={currencyLabel} hideStartDate={hideStartDate} />;
  if (assetClass === "gold") return <GoldFields fields={fields} onChange={onChange} currencyLabel={currencyLabel} />;
  return <OtherAssetFields fields={fields} onChange={onChange} currencyLabel={currencyLabel} />;
}
