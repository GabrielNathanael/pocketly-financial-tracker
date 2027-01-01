"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useLanguage } from "@/lib/i18n/language-context";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { getTodayDateStringInTimeZone } from "@/lib/utils/date";
import { formatCurrency } from "@/lib/utils/currency";
import { maskCurrency, usePrivacyMode } from "@/lib/storage/privacy-mode";
import type { Account, CryptoSwap, EnrichedCryptoHolding } from "@/types/database";
import { recordCryptoSwap, updateCryptoSwap } from "@/actions/crypto";
import { previewCryptoSwap, type CryptoSwapFeeKind } from "@/lib/investments/crypto-swap";
import { TradeReviewStep } from "./trade-review-step";

export function CryptoSwapSheet({
  open,
  onClose,
  accounts,
  holdings,
  initialHolding,
  edit,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  accounts: Account[];
  holdings: EnrichedCryptoHolding[];
  initialHolding?: EnrichedCryptoHolding | null;
  edit?: CryptoSwap | null;
  onSaved?: () => void;
}) {
  const { t, language } = useLanguage();
  const isEn = language === "en";
  const isPrivate = usePrivacyMode();
  const timeZone = useTimeZone();
  const fmt = (n: number, c: string) => maskCurrency(formatCurrency(n, c), isPrivate);

  const eligibleAccounts = accounts.filter((a) => a.is_active && a.type === "investment");
  const defaultAccountId = edit?.account_id || initialHolding?.account_id || eligibleAccounts[0]?.id || "";
  const [accountId, setAccountId] = useState(defaultAccountId);
  const [sourceSymbol, setSourceSymbol] = useState(edit?.source_symbol || initialHolding?.symbol || "");
  const [destinationSymbol, setDestinationSymbol] = useState(edit?.destination_symbol || "");
  const [sourceQuantity, setSourceQuantity] = useState(edit ? String(edit.source_quantity) : "");
  const [destinationQuantity, setDestinationQuantity] = useState(edit ? String(edit.destination_quantity) : "");
  const [quoteAmount, setQuoteAmount] = useState(edit ? String(edit.quote_amount) : "");
  const [feeKind, setFeeKind] = useState<CryptoSwapFeeKind>(edit?.fee_asset_kind || "none");
  const [feeAssetSymbol, setFeeAssetSymbol] = useState(edit?.fee_asset_symbol || "");
  const [feeQuantity, setFeeQuantity] = useState(edit ? String(edit.fee_quantity || "") : "");
  const [feeQuoteAmount, setFeeQuoteAmount] = useState(edit ? String(edit.fee_quote_amount || "") : "");
  const [feeCashAmount, setFeeCashAmount] = useState(edit ? String(edit.fee_cash_amount || "") : "");
  const [platform, setPlatform] = useState(edit?.platform || "");
  const [reference, setReference] = useState(edit?.reference || "");
  const [txHash, setTxHash] = useState(edit?.tx_hash || "");
  const [notes, setNotes] = useState(edit?.notes || "");
  const [date, setDate] = useState(edit?.trade_date ? edit.trade_date.slice(0, 10) : getTodayDateStringInTimeZone(timeZone));
  const [time, setTime] = useState(edit?.trade_date ? edit.trade_date.slice(11, 16) : "12:00");
  const [step, setStep] = useState<"form" | "review">("form");
  const [busy, setBusy] = useState(false);

  const account = eligibleAccounts.find((a) => a.id === accountId) || null;
  const currency = account?.currency || edit?.quote_currency || "IDR";
  const preview = useMemo(() => previewCryptoSwap({
    sourceQuantity: Number(sourceQuantity),
    destinationQuantity: Number(destinationQuantity),
    feeAssetKind: feeKind,
    feeQuantity: Number(feeQuantity),
    quoteAmount: Number(quoteAmount),
    feeCashAmount: Number(feeCashAmount),
  }), [sourceQuantity, destinationQuantity, feeKind, feeQuantity, quoteAmount, feeCashAmount]);

  const sourceHolding = holdings.find((h) => h.account_id === accountId && h.symbol.toUpperCase() === sourceSymbol.toUpperCase());
  const destinationHolding = holdings.find((h) => h.account_id === accountId && h.symbol.toUpperCase() === destinationSymbol.toUpperCase());

  // When editing, current holdings already include this swap; add/subtract it back for a truthful preview.
  const editPreview = useMemo(() => {
    if (!edit) return null;
    return previewCryptoSwap({
      sourceQuantity: Number(edit.source_quantity),
      destinationQuantity: Number(edit.destination_quantity),
      feeAssetKind: edit.fee_asset_kind || "none",
      feeQuantity: Number(edit.fee_quantity || 0),
      quoteAmount: Number(edit.quote_amount || 0),
      feeCashAmount: Number(edit.fee_cash_amount || 0),
    });
  }, [edit]);
  const sourceBaseQty = sourceHolding
    ? Math.max(0, Number(sourceHolding.quantity) + (editPreview?.sourceSoldQuantity || 0))
    : null;
  const destinationBaseQty = destinationHolding
    ? Math.max(0, Number(destinationHolding.quantity) - (editPreview?.destinationReceivedQuantity || 0))
    : 0;

  const submit = async () => {
    if (!accountId || !account) {
      toast.error(isEn ? "Select an investment account" : "Pilih akun investasi");
      return;
    }
    if (!sourceSymbol.trim() || !destinationSymbol.trim() || sourceSymbol.trim().toUpperCase() === destinationSymbol.trim().toUpperCase()) {
      toast.error(isEn ? "Source and destination must be different crypto assets" : "Sumber dan tujuan harus aset kripto yang berbeda");
      return;
    }
    if (!sourceHolding) {
      toast.error(isEn ? "Source crypto holding was not found" : "Holding kripto sumber tidak ditemukan");
      return;
    }
    if (Number(sourceQuantity) <= 0 || Number(destinationQuantity) <= 0 || Number(quoteAmount) <= 0) {
      toast.error(isEn ? "Enter valid quantities and quote value" : "Masukkan jumlah dan nilai quote yang valid");
      return;
    }
    setBusy(true);
    try {
      const payload = {
        accountId,
        sourceSymbol: sourceSymbol.trim(),
        destinationSymbol: destinationSymbol.trim(),
        sourceQuantity: Number(sourceQuantity),
        destinationQuantity: Number(destinationQuantity),
        executionRate: preview.executionRate,
        quoteAmount: Number(quoteAmount),
        quoteCurrency: currency as "IDR" | "USD" | "SGD",
        feeAssetKind: feeKind,
        feeAssetSymbol: feeKind === "crypto" ? feeAssetSymbol : null,
        feeQuantity: Number(feeQuantity || 0),
        feeQuoteAmount: feeKind === "crypto" ? Number(feeQuoteAmount || 0) : 0,
        feeCashAmount: feeKind === "cash" ? Number(feeCashAmount || 0) : 0,
        feeCurrency: currency as "IDR" | "USD" | "SGD",
        platform: platform || null,
        reference: reference || null,
        txHash: txHash || null,
        notes: notes || null,
        tradeDate: `${date}T${time}:00`,
      };
      const result = edit
        ? await updateCryptoSwap({ id: edit.id, ...payload })
        : await recordCryptoSwap(payload);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success(isEn ? "Crypto swap saved" : "Swap kripto tersimpan");
      onSaved?.();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet isOpen={open} onClose={onClose} title={edit ? (isEn ? "Edit crypto swap" : "Edit swap kripto") : (isEn ? "Record crypto swap" : "Catat swap kripto")}>
      {step === "form" ? (
        <div className="flex flex-col gap-3.5">
          <div className="grid gap-3 sm:grid-cols-2">
            <Select value={accountId || undefined} onValueChange={setAccountId} disabled={!!edit}>
              <SelectTrigger><SelectValue placeholder={isEn ? "Platform account" : "Akun platform"} /></SelectTrigger>
              <SelectContent>
                {eligibleAccounts.map((a) => (
                  <SelectItem key={a.id} value={a.id}>{a.name} ({a.currency})</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input label={isEn ? "Source asset" : "Aset sumber"} value={sourceSymbol} onChange={(e) => setSourceSymbol(e.target.value.toUpperCase())} disabled={!!initialHolding || !!edit} required />
            <Input label={isEn ? "Source quantity" : "Jumlah sumber"} type="number" step="any" value={sourceQuantity} onChange={(e) => setSourceQuantity(e.target.value)} required />
            <Input label={isEn ? "Destination asset" : "Aset tujuan"} value={destinationSymbol} onChange={(e) => setDestinationSymbol(e.target.value.toUpperCase())} disabled={!!edit} required />
            <Input label={isEn ? "Destination quantity (before destination fee)" : "Jumlah tujuan (sebelum fee tujuan)"} type="number" step="any" value={destinationQuantity} onChange={(e) => setDestinationQuantity(e.target.value)} required />
            <Input label={`${isEn ? "Actual sale value" : "Nilai jual aktual"} (${currency})`} type="number" step="any" numberMode="currency" currency={currency} value={quoteAmount} onChange={(e) => setQuoteAmount(e.target.value)} required />
          </div>

          <div className="glass-soft rounded-2xl p-3 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="text-foreground-secondary">{isEn ? "Execution rate" : "Rasio eksekusi"}</span>
              <strong className="font-mono text-foreground">{preview.executionRate ? preview.executionRate.toLocaleString(language === "en" ? "en-US" : "id-ID", { maximumFractionDigits: 10 }) : "—"} {destinationSymbol || "DEST"} / {sourceSymbol || "SRC"}</strong>
            </div>
            <div className="mt-2 flex items-center justify-between gap-3">
              <span className="text-foreground-secondary">{isEn ? "Post-swap source" : "Sumber setelah swap"}</span>
              <strong className="font-mono text-foreground">{sourceBaseQty != null ? Math.max(0, sourceBaseQty - preview.sourceSoldQuantity).toLocaleString() : "—"} {sourceSymbol}</strong>
            </div>
            <div className="mt-1 flex items-center justify-between gap-3">
              <span className="text-foreground-secondary">{isEn ? "Post-swap destination" : "Tujuan setelah swap"}</span>
              <strong className="font-mono text-foreground">{(destinationBaseQty + preview.destinationReceivedQuantity).toLocaleString()} {destinationSymbol}</strong>
            </div>
          </div>

          <Select value={feeKind} onValueChange={(v) => setFeeKind(v as CryptoSwapFeeKind)}>
            <SelectTrigger><SelectValue placeholder={isEn ? "Fee paid in" : "Fee dibayar dalam"} /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">{isEn ? "No fee" : "Tanpa fee"}</SelectItem>
              <SelectItem value="source">{isEn ? "Source crypto" : "Kripto sumber"}</SelectItem>
              <SelectItem value="destination">{isEn ? "Destination crypto" : "Kripto tujuan"}</SelectItem>
              <SelectItem value="crypto">{isEn ? "Another crypto" : "Kripto lain"}</SelectItem>
              <SelectItem value="cash">{isEn ? "Cash / account balance" : "Saldo tunai / akun"}</SelectItem>
            </SelectContent>
          </Select>

          {feeKind === "source" || feeKind === "destination" ? (
            <Input label={`${isEn ? "Fee quantity" : "Jumlah fee"} (${feeKind === "source" ? sourceSymbol : destinationSymbol})`} type="number" step="any" value={feeQuantity} onChange={(e) => setFeeQuantity(e.target.value)} />
          ) : null}
          {feeKind === "crypto" ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <Input label={isEn ? "Fee asset" : "Aset fee"} value={feeAssetSymbol} onChange={(e) => setFeeAssetSymbol(e.target.value.toUpperCase())} required />
              <Input label={isEn ? "Fee quantity" : "Jumlah fee"} type="number" step="any" value={feeQuantity} onChange={(e) => setFeeQuantity(e.target.value)} required />
              <Input label={`${isEn ? "Fee quote value" : "Nilai quote fee"} (${currency})`} type="number" step="any" numberMode="currency" currency={currency} value={feeQuoteAmount} onChange={(e) => setFeeQuoteAmount(e.target.value)} required />
            </div>
          ) : null}
          {feeKind === "cash" ? (
            <Input label={`${isEn ? "Cash fee" : "Fee tunai"} (${currency})`} type="number" step="any" numberMode="currency" currency={currency} value={feeCashAmount} onChange={(e) => setFeeCashAmount(e.target.value)} required />
          ) : null}

          <div className="grid gap-3 sm:grid-cols-3">
            <DatePicker value={date} onChange={setDate} />
            <Input label={isEn ? "Time" : "Waktu"} type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            <Input label={isEn ? "Platform" : "Platform"} value={platform} onChange={(e) => setPlatform(e.target.value)} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label={isEn ? "Reference" : "Referensi"} value={reference} onChange={(e) => setReference(e.target.value)} />
            <Input label={isEn ? "Transaction hash" : "Hash transaksi"} value={txHash} onChange={(e) => setTxHash(e.target.value)} />
          </div>
          <Input label={isEn ? "Notes" : "Catatan"} value={notes} onChange={(e) => setNotes(e.target.value)} />

          <TradeReviewStep
            rows={[
              { label: isEn ? "Pair" : "Pasangan", value: `${sourceSymbol || "—"} → ${destinationSymbol || "—"}`, emphasized: true },
              { label: isEn ? "Execution rate" : "Rasio eksekusi", value: preview.executionRate ? `${preview.executionRate.toLocaleString()} ${destinationSymbol}/${sourceSymbol}` : "—" },
              { label: isEn ? "Fee" : "Biaya", value: feeKind === "cash" ? fmt(Number(feeCashAmount || 0), currency) : feeKind === "none" ? (isEn ? "None" : "Tidak ada") : `${feeQuantity || "0"} ${feeKind === "crypto" ? feeAssetSymbol : feeKind === "source" ? sourceSymbol : destinationSymbol}` },
              { label: isEn ? "Post-swap source" : "Sumber sesudah", value: sourceBaseQty != null ? `${Math.max(0, sourceBaseQty - preview.sourceSoldQuantity)} ${sourceSymbol}` : "—" },
              { label: isEn ? "Post-swap destination" : "Tujuan sesudah", value: `${destinationBaseQty + preview.destinationReceivedQuantity} ${destinationSymbol}` },
              { label: isEn ? "Realized P/L" : "P/L direalisasikan", value: edit?.pnl_status === "calculated" && edit.realized_pnl != null ? fmt(Number(edit.realized_pnl), edit.pnl_currency || currency) : (isEn ? "Calculated from actual quote basis" : "Dihitung dari basis quote aktual") },
              { label: "IDR", value: edit?.realized_pnl_idr != null ? fmt(Number(edit.realized_pnl_idr), "IDR") : (isEn ? "Hidden: no reliable historical valuation" : "Disembunyikan: valuasi historis tidak tersedia") },
            ]}
            backLabel={isEn ? "Back" : "Kembali"}
            confirmLabel={edit ? (isEn ? "Save changes" : "Simpan perubahan") : (isEn ? "Confirm swap" : "Konfirmasi swap")}
            busy={busy}
            onBack={() => onClose()}
            onConfirm={submit}
          />
        </div>
      ) : null}
    </BottomSheet>
  );
}
