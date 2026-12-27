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
import type { Account } from "@/types/database";
import type { EnrichedInvestmentAssetEvent } from "@/types/investments";
import { getGeneralizedEventLabel } from "@/components/investments/generalized-utils";
import { FundingAccountSelect } from "@/components/investments/forms/funding-account-select";

export function EditEventSheet({
  open,
  onClose,
  event,
  accounts,
}: {
  open: boolean;
  onClose: () => void;
  event: EnrichedInvestmentAssetEvent | null;
  accounts: Account[];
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
  const [rolloverPrincipal, setRolloverPrincipal] = useState("");
  const [capitalizeInterest, setCapitalizeInterest] = useState(false);
  const [busy, setBusy] = useState(false);

  const initial = event
    ? {
        gross: String(Number(event.gross_amount) || 0),
        fee: String(Number(event.fee_amount) || 0),
        tax: String(Number(event.tax_amount) || 0),
        quantity: String(Math.abs(Number(event.quantity_delta) || 0)),
        unitPrice: String(Number(event.unit_price) || 0),
        date: instantToDateStringInTimeZone(event.event_date, timeZone),
        notes: event.notes || "",
        accountId: event.account_id || "",
        skipCash: !!event.skip_cash_impact,
        newStartDate: typeof ((event.metadata || {}) as Record<string, unknown>).newStartDate === "string" ? String(((event.metadata || {}) as Record<string, unknown>).newStartDate) : "",
        newMaturityDate: typeof ((event.metadata || {}) as Record<string, unknown>).newMaturityDate === "string" ? String(((event.metadata || {}) as Record<string, unknown>).newMaturityDate) : "",
        newInterestRate: typeof ((event.metadata || {}) as Record<string, unknown>).newInterestRate === "number" ? String(((event.metadata || {}) as Record<string, unknown>).newInterestRate) : "",
        rolloverPrincipal: typeof ((event.metadata || {}) as Record<string, unknown>).principalAmount === "number" ? String(((event.metadata || {}) as Record<string, unknown>).principalAmount) : "",
        capitalizeInterest: !!((event.metadata || {}) as Record<string, unknown>).capitalizeInterest,
      }
    : null;
  const dirty =
    open &&
    !!initial &&
    (gross !== initial.gross ||
      fee !== initial.fee ||
      tax !== initial.tax ||
      quantity !== initial.quantity ||
      unitPrice !== initial.unitPrice ||
      date !== initial.date ||
      notes !== initial.notes ||
      accountId !== initial.accountId ||
      skipCash !== initial.skipCash ||
      newStartDate !== initial.newStartDate ||
      newMaturityDate !== initial.newMaturityDate ||
      newInterestRate !== initial.newInterestRate ||
      rolloverPrincipal !== initial.rolloverPrincipal ||
      capitalizeInterest !== initial.capitalizeInterest);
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
    setRolloverPrincipal(typeof md.principalAmount === "number" ? String(md.principalAmount) : "");
    setCapitalizeInterest(!!md.capitalizeInterest);
  } else if (!open && prevOpenEventId !== null) {
    setPrevOpenEventId(null);
  }

  if (!event) return null;

  const isSell = event.event_type === "sell";
  const isBuy = event.event_type === "buy";
  const isIncome = event.event_type === "income";
  const isRevalue = event.event_type === "revalue";
  const isRollover = event.event_type === "rollover";
  const assetClass = (event.asset?.asset_class || "").toString();

  const isOtherSell = assetClass === "other" && isSell;
  const showQuantity = (isBuy || isSell) && !(assetClass === "deposit" && isSell);
  const showUnitPrice = isBuy || isSell || isRevalue;
  const showGross = !isRevalue || assetClass === "other";
  const showFee = isBuy || isSell || isIncome;
  const showTax = isIncome || isSell || isBuy;

  const qtyLabel =
    isOtherSell
      ? (isEn ? "Sold portion (%)" : "Porsi dijual (%)")
      : assetClass === "gold"
      ? g.grams
      : assetClass === "bond"
        ? isEn
          ? "Par Value"
          : "Nilai Par"
        : g.quantity;
  const priceLabel = isRevalue
    ? assetClass === "bond"
      ? isEn
        ? "Market Price (% of par)"
        : "Harga Pasar (% dari par)"
      : assetClass === "mutual_fund"
        ? g.nav
        : assetClass === "other"
          ? g.currentValue
          : g.currentUnitPrice
    : assetClass === "mutual_fund"
      ? g.nav
      : assetClass === "gold"
        ? g.unitPrice
        : assetClass === "bond"
          ? isEn
            ? "Price (% of par)"
            : "Harga (% dari par)"
          : g.unitPrice;
  const grossLabel = isIncome
    ? g.incomeGross
    : isSell
      ? isEn
        ? "Total Received (Gross)"
        : "Total Diterima (Bruto)"
      : g.grossAmount;

  const eventTypeLabel = getGeneralizedEventLabel(
    event.asset?.asset_class,
    event.event_type,
    isEn,
  );
  const title = isEn ? `Edit ${eventTypeLabel}` : `Edit ${eventTypeLabel}`;
  const cashRelevant = isBuy || isSell || isIncome;
  const assetCurrency = event.asset?.currency || "IDR";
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
    if (!Number.isFinite(grossAmt) || grossAmt < 0) {
      toast.error(isEn ? "Invalid amount" : "Nominal tidak valid");
      return;
    }
    if (!skipCash && (isBuy || isSell || isIncome) && !accountId) {
      toast.error(isEn ? "Select an account or enable no cash impact" : "Pilih akun atau aktifkan tanpa ubah saldo");
      return;
    }
    setBusy(true);
    try {
      const qty = Number(quantity);
      const normalizedQty = isOtherSell ? Math.abs(qty || 0) / 100 : Math.abs(qty || 0);
      const res = await updateInvestmentAssetEvent({
        id: event.id,
        quantityDelta: showQuantity ? (isSell ? -normalizedQty : normalizedQty) : (assetClass === "deposit" && isSell ? -1 : undefined),
        unitPrice: Number(unitPrice) || 0,
        grossAmount: grossAmt,
        feeAmount: showFee ? Number(fee) || 0 : 0,
        taxAmount: showTax ? Number(tax) || 0 : 0,
        eventDate: date || undefined,
        notes: notes || null,
        accountId: skipCash ? null : (accountId || null),
        skipCashImpact: skipCash,
        ...(event.event_type === "rollover"
          ? {
              rolloverMetadata: {
                newStartDate: newStartDate || undefined,
                newMaturityDate: newMaturityDate || undefined,
                newInterestRate: newInterestRate !== "" ? Number(newInterestRate) : undefined,
                principalAmount: rolloverPrincipal !== "" ? Number(rolloverPrincipal) : undefined,
                capitalizeInterest,
              },
            }
          : {}),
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
      title={title}
    >
      <div className="flex flex-col gap-3.5">
        <div className="glass-soft rounded-xl px-3 py-2.5">
          <p className="text-xs font-black text-foreground">{event.asset?.name ?? "—"}</p>
          <p className="mt-0.5 text-[11px] text-foreground-secondary">{eventTypeLabel}</p>
        </div>

        {showGross && <Input {...numProps} label={grossLabel} value={gross} onChange={(e) => setGross(e.target.value)} />}
        {showQuantity && <Input {...numProps} label={qtyLabel} value={quantity} onChange={(e) => setQuantity(e.target.value)} />}
        {showUnitPrice && <Input {...numProps} label={priceLabel} value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} />}
        {showFee && <Input {...numProps} label={g.fee} value={fee} onChange={(e) => setFee(e.target.value)} />}
        {showTax && <Input {...numProps} label={isIncome ? g.incomeTax : isEn ? "Tax" : "Pajak"} value={tax} onChange={(e) => setTax(e.target.value)} />}

        {cashRelevant && !isRollover && (
          <FundingAccountSelect
            accounts={filteredAccounts}
            accountId={accountId}
            onAccountChange={setAccountId}
            skipCash={skipCash}
            onSkipCashChange={setSkipCash}
            allowedTypes={["investment", "bank", "ewallet", "cash"]}
            accountLabel={isIncome ? g.incomeAccount : g.fundingAccount}
            skipLabel={isIncome ? g.incomeSkip : g.skipCashImpactBuySell}
            skipHint={isIncome ? undefined : g.skipCashHintBuySell}
          />
        )}

        {isRollover && (
          <>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-bold text-foreground-secondary">{g.newStartDate}</span>
              <DatePicker value={newStartDate} onChange={setNewStartDate} />
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-bold text-foreground-secondary">{g.newMaturityDate}</span>
              <DatePicker value={newMaturityDate} onChange={setNewMaturityDate} />
            </div>
            <Input
              {...numProps}
              label={g.newInterestRate}
              value={newInterestRate}
              onChange={(e) => setNewInterestRate(e.target.value)}
            />
            <Input
              {...numProps}
              label={g.principal}
              value={rolloverPrincipal}
              onChange={(e) => setRolloverPrincipal(e.target.value)}
            />
            <label className="flex items-center gap-2 rounded-xl border border-border px-3 py-2.5 text-xs font-semibold text-foreground">
              <input type="checkbox" checked={capitalizeInterest} onChange={(e) => setCapitalizeInterest(e.target.checked)} />
              {g.capitalizeInterest}
            </label>
          </>
        )}

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-bold text-foreground-secondary">{g.eventDate}</span>
          <DatePicker value={date} onChange={setDate} />
        </div>
        <button
          type="button"
          onClick={() => {
            if (showNotes) {
              setShowNotes(false);
              setNotes("");
            } else setShowNotes(true);
          }}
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
  );
}
