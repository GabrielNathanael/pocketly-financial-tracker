"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { Account } from "@/types/database";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n/language-context";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { formatCurrency, roundMoney } from "@/lib/utils/currency";
import { maskCurrency, usePrivacyMode } from "@/lib/storage/privacy-mode";
import { getTodayDateStringInTimeZone } from "@/lib/utils/date";
import {
  estimateBondCoupon,
  estimateDepositInterest,
  type GeneralizedPayoutFrequency,
} from "@/lib/investments/asset-math";
import { addInvestmentAssetEvent } from "@/actions/investment-assets";
import { useUnsavedChanges, useUnsavedChangesContext } from "@/lib/context/unsaved-changes-context";
import type { EnrichedInvestmentAsset } from "@/types/investments";
import { FundingAccountSelect } from "./funding-account-select";

function parseAmt(value: string): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function QuickIncomeSheet({
  open,
  onClose,
  asset,
  accounts,
}: {
  open: boolean;
  onClose: () => void;
  asset: EnrichedInvestmentAsset | null;
  accounts: Account[];
}) {
  const { t, language } = useLanguage();
  const router = useRouter();
  const isPrivate = usePrivacyMode();
  const fmt = (n:number,c:string)=>maskCurrency(formatCurrency(n,c), isPrivate);
  const timeZone = useTimeZone();
  const g = t.investments.generalized;
  const isEn = language === "en";
  const [gross, setGross] = useState("");
  const [tax, setTax] = useState("");
  const [date, setDate] = useState("");
  const [accountId, setAccountId] = useState("");
  const [skipCash, setSkipCash] = useState(false);
  const [notes, setNotes] = useState("");
  const [showNotes, setShowNotes] = useState(false);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(false);

  const dirty = open && (!!gross || !!tax || !!notes);
  useUnsavedChanges({ dirty });
  const { isBlockedNow, requestNavigation } = useUnsavedChangesContext();

  const [prevOpenAssetId, setPrevOpenAssetId] = useState<string | null>(null);
  if (open && asset && asset.id !== prevOpenAssetId) {
    setPrevOpenAssetId(asset.id);
    setDate(getTodayDateStringInTimeZone(timeZone));
    setSkipCash(false);
    setNotes("");
    setShowNotes(false);
    setReview(false);
    const allowedTypes = new Set(["cash", "bank", "ewallet", "investment"]);
    setAccountId(
      accounts.find(
        (a) =>
          a.is_active &&
          allowedTypes.has(String(a.type || "")) &&
          a.currency === asset.currency,
      )?.id ?? "",
    );
    if (asset.asset_class === "bond") {
      const coupon = estimateBondCoupon({
        faceValue: Number(asset.principal_amount ?? asset.quantity) || 0,
        couponRatePct: Number(asset.interest_rate) || 0,
        taxRatePct: asset.tax_rate !== null ? Number(asset.tax_rate) : 10,
        payoutFrequency: asset.payout_frequency as GeneralizedPayoutFrequency | null,
        startDate: asset.start_date,
        maturityDate: asset.maturity_date,
      });
      setGross(coupon.grossPerPeriod ? String(Math.round(coupon.grossPerPeriod)) : "");
      setTax(coupon.taxPerPeriod ? String(Math.round(coupon.taxPerPeriod)) : "");
    } else if (asset.asset_class === "deposit" && asset.start_date && asset.maturity_date) {
      const today = getTodayDateStringInTimeZone(timeZone);
      const est = estimateDepositInterest({
        principal: Number(asset.principal_amount ?? asset.cost_basis) || 0,
        annualRatePct: Number(asset.interest_rate) || 0,
        taxRatePct: asset.tax_rate !== null ? Number(asset.tax_rate) : 20,
        startDate: asset.start_date,
        maturityDate: asset.maturity_date,
        asOfDate: today,
      });
      const ratio = est.totalDays > 0 ? est.elapsedDays / est.totalDays : 0;
      const grossAccrued = est.grossTotal * ratio;
      const taxAccrued = est.taxTotal * ratio;
      setGross(grossAccrued > 0 ? String(Math.round(grossAccrued)) : "");
      setTax(taxAccrued > 0 ? String(Math.round(taxAccrued)) : "");
    } else {
      setGross("");
      setTax("");
    }
  } else if (!open && prevOpenAssetId !== null) {
    setPrevOpenAssetId(null);
  }

  const net = Math.max(0, parseAmt(gross) - parseAmt(tax));
  const currency = asset?.currency || "IDR";

  const eligibleAccounts = useMemo(
    () =>
      accounts.filter(
        (a) =>
          a.is_active &&
          ["cash", "bank", "ewallet", "investment"].includes(String(a.type || "")) &&
          (!asset || a.currency === asset.currency),
      ),
    [accounts, asset],
  );

  if (!asset) return null;

  const showTax = asset.asset_class === "bond" || asset.asset_class === "deposit" || asset.asset_class === "mutual_fund";
  const incomeTitleBase =
    asset.asset_class === "deposit" ? (isEn ? "Record Interest" : "Catat Bunga")
    : asset.asset_class === "bond" ? (isEn ? "Record Coupon" : "Catat Kupon")
    : asset.asset_class === "mutual_fund" ? (isEn ? "Record Distribution" : "Catat Distribusi")
    : (isEn ? "Record Return" : "Catat Hasil");
  const incomeTitle = `${incomeTitleBase} - ${asset.name}`;
  const grossLabel =
    asset.asset_class === "deposit" ? (isEn ? "Gross interest" : "Bunga bruto")
    : asset.asset_class === "bond" ? (isEn ? "Gross coupon" : "Kupon bruto")
    : asset.asset_class === "mutual_fund" ? (isEn ? "Gross distribution" : "Distribusi bruto")
    : (isEn ? "Amount received" : "Nominal diterima");

  const numProps = {
    type: "number" as const,
    step: "any" as const,
    numberMode: "decimal" as const,
    numberThousandsShortcuts: false as const,
    min: "0",
  };

  const submit = async () => {
    if (net <= 0) {
      toast.error(isEn ? "Net income must be greater than 0" : "Pendapatan bersih harus lebih besar dari 0");
      return;
    }
    if (!skipCash && !accountId) {
      toast.error(isEn ? "Select a destination account" : "Pilih akun tujuan");
      return;
    }
    setBusy(true);
    try {
      const res = await addInvestmentAssetEvent({
        assetId: asset.id,
        eventType: "income",
        accountId: skipCash ? null : accountId || null,
        skipCashImpact: skipCash,
        quantityDelta: 0,
        unitPrice: 0,
        grossAmount: parseAmt(gross),
        feeAmount: 0,
        taxAmount: parseAmt(tax),
        eventDate: date || undefined,
        notes: notes || null,
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(g.eventSaved);
      onClose();
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
        <BottomSheet
      isOpen={open}
      onClose={onClose}
      onRequestClose={() => {
        if (!isBlockedNow()) return true;
        requestNavigation(onClose);
        return false;
      }}
      className="max-w-md"
      title={incomeTitle}
    >
      <div className="flex flex-col gap-3.5">
        <Input
          {...numProps}
          numberMode="currency"
          currency={currency}
          label={grossLabel}
          value={gross}
          onChange={(e) => setGross(e.target.value)}
        />
        {showTax && (
          <Input
            {...numProps}
            numberMode="currency"
            currency={currency}
            label={g.incomeTax}
            value={tax}
            onChange={(e) => setTax(e.target.value)}
          />
        )}
        <div className="glass-soft rounded-xl px-3 py-2.5 text-[11px] font-bold text-foreground">
          {g.incomeNet}: {fmt(roundMoney(net, currency), currency)}
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-bold text-foreground-secondary">{g.incomeDate}</span>
          <DatePicker value={date} onChange={setDate} />
        </div>
        <button type="button" onClick={() => { if (showNotes) { setShowNotes(false); setNotes(""); } else setShowNotes(true); }} className="self-start text-[11px] font-bold text-foreground-secondary underline-offset-2 hover:text-foreground hover:underline">
          {showNotes ? (isEn ? "− Notes" : "− Catatan") : (isEn ? "+ Notes" : "+ Catatan")}
        </button>
        {showNotes && <Input label={isEn ? "Notes" : "Catatan"} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={isEn ? "e.g. Coupon / dividend" : "mis. Kupon / dividen"} />}
        <FundingAccountSelect
          accounts={eligibleAccounts}
          accountId={accountId}
          onAccountChange={setAccountId}
          skipCash={skipCash}
          onSkipCashChange={setSkipCash}
          allowedTypes={["bank", "ewallet", "cash", "investment"]}
          accountLabel={g.incomeAccount}
          skipLabel={g.skipCashImpactBuySell}
          skipHint={g.incomeSkip}
        />
        {!review ? (
          <Button className="min-h-11 w-full" onClick={() => {
            if (net <= 0) { toast.error(isEn ? "Net income must be greater than 0" : "Pendapatan bersih harus lebih besar dari 0"); return; }
            if (!skipCash && !accountId) { toast.error(isEn ? "Select a destination account" : "Pilih akun tujuan"); return; }
            setReview(true);
          }}>{isEn ? "Review" : "Tinjau"}</Button>
        ) : (
          <div className="glass overflow-hidden rounded-2xl">
            <dl className="flex flex-col divide-y divide-secondary px-4 py-1 text-xs">
              <div className="flex items-center justify-between gap-3 py-2"><dt className="text-foreground-secondary">{grossLabel}</dt><dd className="font-mono font-bold text-foreground">{fmt(parseAmt(gross), currency)}</dd></div>
              {showTax && <div className="flex items-center justify-between gap-3 py-2"><dt className="text-foreground-secondary">{g.incomeTax}</dt><dd className="font-mono font-bold text-foreground">{fmt(parseAmt(tax), currency)}</dd></div>}
              <div className="flex items-center justify-between gap-3 py-2"><dt className="text-foreground-secondary">{g.incomeNet}</dt><dd className="font-mono font-black text-foreground">{fmt(roundMoney(net, currency), currency)}</dd></div>
              <div className="flex items-center justify-between gap-3 py-2"><dt className="text-foreground-secondary">{isEn ? "Cash impact" : "Dampak saldo"}</dt><dd className="font-bold text-foreground">{skipCash ? (isEn ? "No cash impact" : "Tanpa dampak saldo") : (isEn ? "Credit to account" : "Masuk ke akun")}</dd></div>
            </dl>
            <div className="flex gap-2 px-4 pb-4">
              <Button type="button" variant="outline" className="min-h-11 flex-1" onClick={() => setReview(false)} disabled={busy}>{isEn ? "Back" : "Kembali"}</Button>
              <Button type="button" className="min-h-11 flex-1" disabled={busy} onClick={() => void submit()}>{busy ? (isEn ? "Saving..." : "Menyimpan...") : g.confirm}</Button>
            </div>
          </div>
        )}
      </div>
    </BottomSheet>
  );
}
