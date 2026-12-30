"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";

import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n/language-context";
import { instantToDateStringInTimeZone } from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { updateInvestmentAssetEvent } from "@/actions/investment-assets";
import { useUnsavedChanges, useUnsavedChangesContext } from "@/lib/context/unsaved-changes-context";
import { FieldInfo } from "../field-info";
import type { Account } from "@/types/database";
import type { EnrichedInvestmentAsset, EnrichedInvestmentAssetEvent } from "@/types/investments";
import type { GeneralizedAssetClass } from "@/lib/investments/asset-math";
import { getGeneralizedEventLabel } from "@/components/investments/generalized-utils";
import { FundingAccountSelect } from "@/components/investments/forms/funding-account-select";

export function EditEventSheet({
  open,
  onClose,
  event,
  asset,
  accounts,
  onEventDeleted,
}: {
  open: boolean;
  onClose: () => void;
  event: EnrichedInvestmentAssetEvent | null;
  asset: EnrichedInvestmentAsset | null;
  accounts: Account[];
  onEventDeleted?: (eventId: string, assetId: string) => void;
}) {
  const { t, language } = useLanguage();
  const router = useRouter();
  const timeZone = useTimeZone();
  const g = t.investments.generalized;
  const isEn = language === "en";

  const [gross, setGross] = useState("");
  const [fee, setFee] = useState("");
  const [tax, setTax] = useState("");
  const [quantity, setQuantity] = useState("");
  const [unitPrice, setUnitPrice] = useState("");
  const [date, setDate] = useState("");
  const [notes, setNotes] = useState("");
  const [showNotes, setShowNotes] = useState(false);
  const [accountId, setAccountId] = useState("");
  const [skipCash, setSkipCash] = useState(false);
  const [newStartDate, setNewStartDate] = useState("");
  const [newMaturityDate, setNewMaturityDate] = useState("");
  const [newInterestRate, setNewInterestRate] = useState("");
  const [capitalizeInterest, setCapitalizeInterest] = useState(false);
  const [confirmDeleteEvent, setConfirmDeleteEvent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const initialEvent = event
    ? {
        gross: String(Number(event.gross_amount) || 0),
        fee: String(Number(event.fee_amount) || 0),
        tax: String(Number(event.tax_amount) || 0),
        quantity: (() => {
          const rawQty = Math.abs(Number(event.quantity_delta) || 0);
          const isOtherSellInit = event.asset?.asset_class === "other" && event.event_type === "sell";
          return isOtherSellInit ? String(Math.round(rawQty * 10000) / 100) : String(rawQty);
        })(),
        unitPrice: String(Number(event.unit_price) || 0),
        date: instantToDateStringInTimeZone(event.event_date, timeZone),
        notes: event.notes || "",
        accountId: event.account_id || "",
        skipCash: !!event.skip_cash_impact,
        newStartDate: typeof ((event.metadata || {}) as Record<string, unknown>).newStartDate === "string" ? String(((event.metadata || {}) as Record<string, unknown>).newStartDate) : "",
        newMaturityDate: typeof ((event.metadata || {}) as Record<string, unknown>).newMaturityDate === "string" ? String(((event.metadata || {}) as Record<string, unknown>).newMaturityDate) : "",
        newInterestRate: typeof ((event.metadata || {}) as Record<string, unknown>).newInterestRate === "number" ? String(((event.metadata || {}) as Record<string, unknown>).newInterestRate) : "",
        capitalizeInterest: !!((event.metadata || {}) as Record<string, unknown>).capitalizeInterest,
      }
    : null;

  const dirty =
    open &&
    !!initialEvent &&
    (gross !== initialEvent.gross ||
      fee !== initialEvent.fee ||
      tax !== initialEvent.tax ||
      quantity !== initialEvent.quantity ||
      unitPrice !== initialEvent.unitPrice ||
      date !== initialEvent.date ||
      notes !== initialEvent.notes ||
      accountId !== initialEvent.accountId ||
      skipCash !== initialEvent.skipCash ||
      newStartDate !== initialEvent.newStartDate ||
      newMaturityDate !== initialEvent.newMaturityDate ||
      newInterestRate !== initialEvent.newInterestRate ||
      capitalizeInterest !== initialEvent.capitalizeInterest);

  useUnsavedChanges({ dirty });
  const { isBlockedNow, requestNavigation } = useUnsavedChangesContext();

  const [prevOpenEventId, setPrevOpenEventId] = useState<string | null>(null);
  if (open && event && event.id !== prevOpenEventId) {
    setPrevOpenEventId(event.id);
    setGross(String(Number(event.gross_amount) || 0));
    setFee(String(Number(event.fee_amount) || 0));
    setTax(String(Number(event.tax_amount) || 0));
    {
      const rawQty = Math.abs(Number(event.quantity_delta) || 0);
      const isOtherSellInit = event.asset?.asset_class === "other" && event.event_type === "sell";
      setQuantity(isOtherSellInit ? String(Math.round(rawQty * 10000) / 100) : String(rawQty));
    }
    setUnitPrice(String(Number(event.unit_price) || 0));
    setDate(instantToDateStringInTimeZone(event.event_date, timeZone));
    setNotes(event.notes || "");
    setShowNotes(!!event.notes);
    setAccountId(event.account_id || "");
    setSkipCash(!!event.skip_cash_impact);
    const md = (event.metadata || {}) as Record<string, unknown>;
    setNewStartDate(typeof md.newStartDate === "string" ? md.newStartDate : "");
    setNewMaturityDate(typeof md.newMaturityDate === "string" ? md.newMaturityDate : "");
    setNewInterestRate(typeof md.newInterestRate === "number" ? String(md.newInterestRate) : "");
    setCapitalizeInterest(!!md.capitalizeInterest);
    setConfirmDeleteEvent(false);
  } else if (!open && prevOpenEventId !== null) {
    setPrevOpenEventId(null);
  }

  if (!event) return null;

  const cls = ((asset?.asset_class || event.asset?.asset_class || "other") as GeneralizedAssetClass);
  const isSell = event.event_type === "sell";
  const isBuy = event.event_type === "buy";
  const isIncome = event.event_type === "income";
  const isRevalue = event.event_type === "revalue";
  const isRollover = event.event_type === "rollover";
  const isDeposit = cls === "deposit";
  const isOther = cls === "other";
  const isBond = cls === "bond";
  const isGold = cls === "gold";
  const isMutual = cls === "mutual_fund";

  const isOtherSell = isOther && isSell;
  const showQuantity = (isBuy || isSell) && !isDeposit && !(isOther && isBuy);
  const showUnitPrice = ((isBuy || isSell) && !isDeposit && !isOther) || (isRevalue && !isOther && !isDeposit);
  const showGross = isIncome || isBuy || isSell || (isRollover && capitalizeInterest);
  const showFee = isBuy || isSell;
  const showTax = (isIncome && (isDeposit || isBond || isMutual)) || (isRollover && capitalizeInterest);

  const qtyLabel =
    isOtherSell
      ? (isEn ? "Sold portion (%)" : "Porsi dijual (%)")
      : isGold
      ? g.grams
      : isBond
        ? (isEn ? "Face value (par)" : "Nilai nominal (par)")
        : g.quantity;
  const priceLabel = isRevalue
    ? isBond
      ? (isEn ? "Market price (% of face value)" : "Harga pasar (% dari nilai nominal)")
      : isMutual
        ? g.nav
        : isGold
          ? (isEn ? "Price per gram" : "Harga per gram")
          : g.currentUnitPrice
    : isMutual
      ? g.nav
      : isGold
        ? (isEn ? "Price per gram" : "Harga per gram")
        : isBond
          ? (isEn ? "Price (% of face value)" : "Harga (% dari nilai nominal)")
          : g.unitPrice;
  const grossLabel = isIncome
    ? (isDeposit ? (isEn ? "Gross interest" : "Bunga bruto") : isBond ? (isEn ? "Gross coupon" : "Kupon bruto") : isMutual ? (isEn ? "Gross distribution" : "Distribusi bruto") : (isEn ? "Gross income" : "Pendapatan bruto"))
    : isSell
      ? (isEn ? "Total received (gross)" : "Total diterima (bruto)")
      : g.grossAmount;
  const revalueValueLabel = isOther ? g.currentValue : priceLabel;

  const eventTypeLabel = getGeneralizedEventLabel(cls, event.event_type, isEn);
  const assetName = asset?.name ?? event.asset?.name ?? "";
  const title = assetName
    ? (isEn ? `Edit ${eventTypeLabel} - ${assetName}` : `Edit ${eventTypeLabel} - ${assetName}`)
    : (isEn ? `Edit ${eventTypeLabel}` : `Edit ${eventTypeLabel}`);
  const cashRelevant = isBuy || isSell || isIncome;
  const assetCurrency = asset?.currency || event.asset?.currency || "IDR";
  const filteredAccounts = accounts.filter((a) => a.currency === assetCurrency && (a.type === "investment" || a.type === "bank" || a.type === "ewallet" || a.type === "cash"));

  const numProps = {
    type: "number" as const,
    step: "any" as const,
    numberMode: "decimal" as const,
    numberThousandsShortcuts: false as const,
    min: "0",
  };

  const submit = async () => {
    const grossAmt = Number(gross);
    if (showGross && (!Number.isFinite(grossAmt) || grossAmt < 0)) {
      toast.error(isEn ? "Invalid amount" : "Nominal tidak valid");
      return;
    }
    if (isRevalue && isOther && (!Number.isFinite(grossAmt) || grossAmt < 0)) {
      toast.error(isEn ? "Invalid amount" : "Nominal tidak valid");
      return;
    }
    if (isRevalue && !isOther && (!Number.isFinite(Number(unitPrice)) || Number(unitPrice) <= 0)) {
      toast.error(isEn ? "Enter a valid value" : "Isi nilai yang valid");
      return;
    }
    if (isOtherSell && (!(Number(quantity) > 0) || Number(quantity) > 100)) {
      toast.error(isEn ? "Sold portion must be between 0% and 100%" : "Porsi dijual harus di antara 0% sampai 100%");
      return;
    }
    if (isBond && showUnitPrice && Number(unitPrice) > 500) {
      toast.error(isEn ? "Enter price as % of face value (example: 100 = par), not the nominal amount" : "Isi harga dalam % nilai nominal (contoh: 100 = par), bukan nominal rupiah");
      return;
    }
    if (!skipCash && cashRelevant && !isRollover && !accountId) {
      toast.error(isEn ? "Select an account or enable no cash impact" : "Pilih akun atau aktifkan tanpa ubah saldo");
      return;
    }
    setBusy(true);
    try {
      const qty = Number(quantity);
      const normalizedQty = isOtherSell ? Math.abs(qty || 0) / 100 : Math.abs(qty || 0);
      const hiddenQty = isDeposit ? 1 : isOther && isBuy ? 1 : undefined;
      const res = await updateInvestmentAssetEvent({
        id: event.id,
        quantityDelta: showQuantity
          ? (isSell ? -normalizedQty : normalizedQty)
          : hiddenQty !== undefined
            ? (isSell ? -hiddenQty : hiddenQty)
            : undefined,
        unitPrice: showUnitPrice ? (Number(unitPrice) || 0) : 0,
        grossAmount: showGross ? grossAmt : (isRevalue && isOther ? grossAmt : 0),
        feeAmount: showFee ? Number(fee) || 0 : 0,
        taxAmount: showTax ? Number(tax) || 0 : 0,
        eventDate: date || undefined,
        notes: notes || null,
        accountId: skipCash ? null : (accountId || null),
        skipCashImpact: skipCash,
        ...(isRollover
          ? {
              rolloverMetadata: {
                newStartDate: newStartDate || undefined,
                newMaturityDate: newMaturityDate || undefined,
                newInterestRate: newInterestRate !== "" ? Number(newInterestRate) : undefined,
                capitalizeInterest,
              },
            }
          : {}),
      });
      if (res.error) { toast.error(res.error); return; }
      toast.success(g.eventSaved);
      onClose();
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <BottomSheet
        isOpen={open}
        onClose={onClose}
        onRequestClose={() => {
          if (!isBlockedNow()) return true;
          requestNavigation(onClose);
          return false;
        }}
        className="max-w-md"
        title={title}
      >
        <div className="flex flex-col gap-4">
          <div className="glass-soft rounded-xl px-3 py-2.5">
            <p className="text-xs font-black text-foreground">{asset?.name ?? event.asset?.name ?? "-"}</p>
            <p className="mt-0.5 text-[11px] text-foreground-secondary">
              {(g.classes as Record<string, string>)[cls] || cls} {" - "} {assetCurrency}
            </p>
          </div>

          {showGross && (
            <Input
              {...numProps}
              numberMode="currency"
              currency={assetCurrency}
              label={isRollover && capitalizeInterest ? (isEn ? "Capitalized interest (gross)" : "Bunga dikapitalisasi (bruto)") : grossLabel}
              labelExtra={isRollover && capitalizeInterest ? <FieldInfo text={isEn ? "Gross interest amount to be capitalized into principal." : "Nominal bunga bruto yang akan dikapitalisasi ke pokok."} /> : undefined}
              value={gross}
              onChange={(e) => setGross(e.target.value)}
            />
          )}
          {showQuantity && <Input {...numProps} numberMode={isBond ? "currency" : "decimal"} currency={isBond ? assetCurrency : undefined} label={qtyLabel} labelExtra={<FieldInfo text={isOtherSell ? g.fieldHints.sellPercent : isBond ? (isEn ? "Face value/par amount affected by this transaction." : "Nilai nominal/par yang terpengaruh transaksi ini.") : isGold ? (isEn ? "Weight in grams affected by this transaction." : "Berat dalam gram yang terpengaruh transaksi ini.") : (isEn ? "Number of units affected by this transaction." : "Jumlah unit yang terpengaruh transaksi ini.")} />} value={quantity} onChange={(e) => setQuantity(e.target.value)} />}
          {showUnitPrice && <Input {...numProps} numberMode={isBond ? "decimal" : "currency"} currency={isBond ? undefined : assetCurrency} label={priceLabel} labelExtra={<FieldInfo text={isBond ? (isEn ? "Enter price as % of face value (100 = par). Do not enter nominal rupiah." : "Isi harga dalam % nilai nominal (100 = par). Jangan isi nominal rupiah.") : g.fieldHints.price} />} value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} />}
          {isRevalue && isOther && <Input {...numProps} numberMode="currency" currency={assetCurrency} label={revalueValueLabel} labelExtra={<FieldInfo text={g.fieldHints.currentValue} />} value={gross} onChange={(e) => setGross(e.target.value)} />}
          {showFee && <Input {...numProps} numberMode="currency" currency={assetCurrency} label={g.fee} labelExtra={<FieldInfo text={g.fieldHints.fee} />} value={fee} onChange={(e) => setFee(e.target.value)} />}
          {showTax && <Input {...numProps} numberMode="currency" currency={assetCurrency} label={g.incomeTax} labelExtra={<FieldInfo text={g.fieldHints.taxAmount} />} value={tax} onChange={(e) => setTax(e.target.value)} />}

          {cashRelevant && !isRollover && (
            <FundingAccountSelect
              accounts={filteredAccounts}
              accountId={accountId}
              onAccountChange={setAccountId}
              skipCash={skipCash}
              onSkipCashChange={setSkipCash}
              allowedTypes={["investment", "bank", "ewallet", "cash"]}
              accountLabel={isIncome || isSell ? (isEn ? "Destination account" : "Akun penerima") : g.fundingAccount}
              skipLabel={g.skipCashImpactBuySell}
              skipHint={isIncome ? g.incomeSkip : g.skipCashHintBuySell}
              alwaysShowAccount
            />
          )}

          {isRollover && isDeposit && (
            <>
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-bold text-foreground-secondary">{g.newStartDate}</span>
                <DatePicker value={newStartDate} onChange={setNewStartDate} />
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-bold text-foreground-secondary">{g.newMaturityDate}</span>
                <DatePicker value={newMaturityDate} onChange={setNewMaturityDate} />
              </div>
              <Input {...numProps} label={g.newInterestRate} value={newInterestRate} onChange={(e) => setNewInterestRate(e.target.value)} />
              <label className="flex items-center gap-2 rounded-xl border border-border px-3 py-2.5 text-xs font-semibold text-foreground">
                <input type="checkbox" checked={capitalizeInterest} onChange={(e) => setCapitalizeInterest(e.target.checked)} />
                {g.capitalizeInterest}
              </label>
              {capitalizeInterest && (
                <p className="text-[11px] text-foreground-secondary">
                  {isEn ? "Enter gross interest and tax withheld (if any). Net will be capitalized to principal." : "Isi bunga bruto dan pajak (jika ada). Nilai bersih akan dikapitalisasi ke pokok."}
                </p>
              )}
            </>
          )}

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-bold text-foreground-secondary">{isRollover ? (isEn ? "Rollover date" : "Tanggal rollover") : g.eventDate}</span>
            <DatePicker value={date} onChange={setDate} />
          </div>
          <button
            type="button"
            onClick={() => { if (showNotes) { setShowNotes(false); setNotes(""); } else setShowNotes(true); }}
            className="self-start text-[11px] font-bold text-foreground-secondary underline-offset-2 hover:text-foreground hover:underline"
          >
            {showNotes ? (isEn ? "- Notes" : "- Catatan") : isEn ? "+ Notes" : "+ Catatan"}
          </button>
          {showNotes && <Input label={g.notes} value={notes} onChange={(e) => setNotes(e.target.value)} />}

          <Button className="min-h-11 w-full" disabled={busy} onClick={() => void submit()}>
            {busy ? (isEn ? "Saving..." : "Menyimpan...") : isEn ? "Save Changes" : "Simpan Perubahan"}
          </Button>
        </div>
      </BottomSheet>

    </>
  );
}
