"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useLanguage } from "@/lib/i18n/language-context";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { getTodayDateStringInTimeZone } from "@/lib/utils/date";
import { formatCurrency } from "@/lib/utils/currency";
import { maskCurrency, usePrivacyMode } from "@/lib/storage/privacy-mode";
import type { Account } from "@/types/database";
import type { EnrichedCryptoHolding, EnrichedEtfHolding, EnrichedStockHolding } from "@/types/database";
import { recordStockBuy, recordStockSell, updateStockTrade } from "@/actions/investments";
import { recordCryptoBuy, recordCryptoSell, recordCryptoSwap, updateCryptoTrade } from "@/actions/crypto";
import { recordEtfTrade, updateEtfTrade } from "@/actions/etf";
import { PercentageSlider } from "../portfolio-widgets";
import { FieldInfo } from "../field-info";
import { SkipCashToggle } from "./funding-account-select";
import { previewCryptoSwap, type CryptoSwapFeeKind } from "@/lib/investments/crypto-swap";

type Kind = "stock" | "crypto" | "etf";

export type LegacyEditInitial = {
  id: string;
  type: "buy" | "sell";
  accountId?: string;
  symbolOrTicker: string;
  quantity?: number;
  lots?: number;
  amount?: number;
  requestedAmount?: number;
  price?: number;
  fee?: number;
  date: string;
  notes?: string;
  skipCashImpact?: boolean;
};

export function LegacyTradeForm({
  kind, mode, holding, accounts, cryptoHoldings = [], onDone, onDirtyChange, edit,
}: {
  kind: Kind;
  mode: "buy" | "sell";
  holding?: EnrichedStockHolding | EnrichedCryptoHolding | EnrichedEtfHolding | null;
  accounts: Account[];
  cryptoHoldings?: EnrichedCryptoHolding[];
  onDone: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  edit?: LegacyEditInitial | null;
}) {
  const { t, language } = useLanguage();
  const i18n = t.investments;
  const cryptoI18n = i18n.crypto;
  const isEn = language === "en";
  const isPrivate = usePrivacyMode();
  const fmt = (n:number,c:string)=>maskCurrency(formatCurrency(n,c), isPrivate);
  const timeZone = useTimeZone();

  const [accountId, setAccountId] = useState(edit?.accountId ?? holding?.account_id ?? "");
  const [ticker, setTicker] = useState(kind === "stock" ? (edit?.symbolOrTicker ?? (holding as EnrichedStockHolding | undefined)?.ticker ?? "") : "");
  const [symbol, setSymbol] = useState(kind !== "stock" ? (edit?.symbolOrTicker ?? (kind === "crypto" ? ((holding as EnrichedCryptoHolding | undefined)?.symbol ?? "BTC") : ((holding as EnrichedEtfHolding | undefined)?.ticker ?? ""))) : "");
  const [lots, setLots] = useState(kind === "stock" ? String(edit?.lots ?? (holding as EnrichedStockHolding | undefined)?.lots ?? 1) : "1");
  const [quantity, setQuantity] = useState(kind !== "stock" ? String(edit?.quantity ?? (holding as EnrichedCryptoHolding | EnrichedEtfHolding | undefined)?.quantity ?? "") : "");
  const [amount, setAmount] = useState(edit?.amount != null ? String(edit.amount) : "");
  const [requestedAmount, setRequestedAmount] = useState((edit?.type === "buy" && edit?.requestedAmount != null) ? String(edit.requestedAmount) : "");
  const [price, setPrice] = useState(edit?.price != null ? String(edit.price) : "");
  const [fee, setFee] = useState(edit?.fee != null ? String(edit.fee) : "");
  const [date, setDate] = useState(edit?.date ?? getTodayDateStringInTimeZone(timeZone));
  const [notes, setNotes] = useState(edit?.notes ?? "");
  const [showFee, setShowFee] = useState(!!edit?.fee);
  const [showNotes, setShowNotes] = useState(!!edit?.notes);
  const [showRequested, setShowRequested] = useState(edit?.type === "buy" && edit?.requestedAmount != null && edit.requestedAmount !== edit.amount);
  const [skipCash, setSkipCash] = useState(!!edit?.skipCashImpact);
  const [busy, setBusy] = useState(false);
  const [percent, setPercent] = useState(0);
  const [review, setReview] = useState(false);
  // Crypto buy can be funded by cash or by swapping another crypto (1-word labels as requested).
  const [buyMethod, setBuyMethod] = useState<"cash" | "swap">("cash");
  const [swapSourceSymbol, setSwapSourceSymbol] = useState("");
  const [swapSourceQuantity, setSwapSourceQuantity] = useState("");
  const [swapFeeKind, setSwapFeeKind] = useState<CryptoSwapFeeKind>("none");
  const [swapFeeAssetSymbol, setSwapFeeAssetSymbol] = useState("");
  const [swapFeeQuantity, setSwapFeeQuantity] = useState("");
  const [swapFeeQuoteAmount, setSwapFeeQuoteAmount] = useState("");
  const [swapFeeCashAmount, setSwapFeeCashAmount] = useState("");

  const selectedAccount = accounts.find((a) => a.id === accountId) ?? null;
  const currency = selectedAccount?.currency ?? (kind === "stock" ? (holding as EnrichedStockHolding | undefined)?.currency : (holding as EnrichedEtfHolding | undefined)?.currency) ?? "IDR";
  const isStock = kind === "stock";
  const effectiveMode = edit?.type ?? mode;
  const isSell = effectiveMode === "sell";
  const isEdit = !!edit;
  const isCryptoSwap = kind === "crypto" && effectiveMode === "buy" && !isEdit && buyMethod === "swap";
  const swapSourceHoldings = cryptoHoldings.filter((h) => h.account_id === accountId && h.symbol.toUpperCase() !== symbol.toUpperCase());
  const selectedSwapSource = swapSourceHoldings.find((h) => h.symbol.toUpperCase() === swapSourceSymbol.toUpperCase()) || null;
  const swapPreview = isCryptoSwap ? previewCryptoSwap({
    sourceQuantity: Number(swapSourceQuantity),
    destinationQuantity: Number(quantity),
    feeAssetKind: swapFeeKind,
    feeQuantity: Number(swapFeeQuantity),
    quoteAmount: Number(amount),
    feeCashAmount: Number(swapFeeCashAmount),
  }) : null;

  const stockSellGross = isStock && isSell ? (Number(lots) || 0) * 100 * (Number(price) || 0) : 0;
  const cryptoSellGross = !isStock && isSell ? (Number(quantity) || 0) * (Number(price) || 0) : 0;
  const dirty = !!amount || !!price || !!fee || !!notes || !!requestedAmount || !!accountId || date !== (edit?.date ?? getTodayDateStringInTimeZone(timeZone)) || (!holding && (!!ticker || (!!symbol && symbol !== "BTC"))) || !!swapSourceQuantity || buyMethod !== "cash";
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (!isCryptoSwap) return;
    const valid = swapSourceSymbol && cryptoHoldings.some((h) => h.account_id === accountId && h.symbol.toUpperCase() === swapSourceSymbol.toUpperCase() && h.symbol.toUpperCase() !== symbol.toUpperCase());
    if (valid) return;
    const first = cryptoHoldings.find((h) => h.account_id === accountId && h.symbol.toUpperCase() !== symbol.toUpperCase());
    setSwapSourceSymbol(first?.symbol ?? "");
  }, [isCryptoSwap, swapSourceSymbol, cryptoHoldings, accountId, symbol]);

  const handlePercent = (next: number) => {
    if (!isSell) return;
    setPercent(next);
    const q = Number((holding as EnrichedCryptoHolding | EnrichedEtfHolding | undefined)?.quantity ?? 0);
    const p = Number(price) || 0;
    if (q <= 0 || p <= 0) return;
    const newQty = (q * next) / 100;
    setQuantity(String(newQty));
    setAmount(String(newQty * p));
  };

  const doSubmit = async () => {
    setBusy(true);
    try {
      let result: { error?: string } = {};
      if (isEdit && edit) {
        if (kind === "stock") {
          result = await updateStockTrade({ id: edit.id, accountId: accountId || undefined, ticker, lots: Number(lots), netAmount: Number(amount), notes: notes || null, tradeDate: date, skipCashImpact: skipCash });
        } else if (kind === "crypto") {
          result = await updateCryptoTrade({ id: edit.id, accountId: accountId || undefined, quantity: Number(quantity), grossAmount: effectiveMode === "buy" ? Number(amount) : (Number(amount) || cryptoSellGross), requestedAmount: Number(requestedAmount) || Number(amount), feeAmount: Number(fee || 0), pricePerUnit: Number(price), notes: notes || null, tradeDate: date, skipCashImpact: skipCash });
        } else {
          const correctedGross = Number(amount) || cryptoSellGross;
          const qty = Number(quantity);
          const effectivePrice = correctedGross > 0 && qty > 0 ? correctedGross / qty : Number(price);
          result = await updateEtfTrade({ id: edit.id, accountId: accountId || undefined, quantity: qty, pricePerUnit: effectivePrice, feeAmount: Number(fee || 0), notes: notes || null, tradeDate: date, skipCashImpact: skipCash });
        }
      } else if (kind === "stock" && effectiveMode === "buy") {
        if (!accountId) { toast.error(isEn ? "Select an account first" : "Pilih akun terlebih dahulu"); return; }
        result = await recordStockBuy({ accountId, ticker, lots: Number(lots), netAmount: Number(amount), notes: notes || null, tradeDate: date, language, skipCashImpact: skipCash });
      } else if (kind === "stock" && effectiveMode === "sell") {
        if (!holding) { toast.error(isEn ? "Select a stock first" : "Pilih saham terlebih dahulu"); return; }
        result = await recordStockSell({ holdingId: holding.id, lots: Number(lots), netAmount: Number(amount) || stockSellGross, notes: notes || null, tradeDate: date, language, skipCashImpact: skipCash });
      } else if (kind === "crypto" && effectiveMode === "buy") {
        if (!accountId) { toast.error(isEn ? "Select an account first" : "Pilih akun terlebih dahulu"); return; }
        if (isCryptoSwap) {
          if (!swapSourceSymbol || swapSourceSymbol.toUpperCase() === symbol.toUpperCase()) {
            toast.error(isEn ? "Select a different source asset" : "Pilih aset sumber yang berbeda");
            return;
          }
          result = await recordCryptoSwap({
            accountId,
            sourceSymbol: swapSourceSymbol,
            destinationSymbol: symbol,
            sourceQuantity: Number(swapSourceQuantity),
            destinationQuantity: Number(quantity),
            executionRate: swapPreview?.executionRate ?? (Number(swapSourceQuantity) > 0 ? Number(quantity) / Number(swapSourceQuantity) : 0),
            quoteAmount: Number(amount),
            quoteCurrency: (currency as "IDR" | "USD" | "SGD"),
            feeAssetKind: swapFeeKind,
            feeAssetSymbol: swapFeeKind === "crypto" ? swapFeeAssetSymbol : null,
            feeQuantity: Number(swapFeeQuantity || 0),
            feeQuoteAmount: swapFeeKind === "crypto" ? Number(swapFeeQuoteAmount || 0) : 0,
            feeCashAmount: swapFeeKind === "cash" ? Number(swapFeeCashAmount || 0) : 0,
            feeCurrency: (currency as "IDR" | "USD" | "SGD"),
            notes: notes || null,
            tradeDate: date,
          });
        } else {
          result = await recordCryptoBuy({ accountId, symbol, quantity: Number(quantity), grossAmount: Number(amount), requestedAmount: Number(requestedAmount) || Number(amount), feeAmount: Number(fee || 0), pricePerUnit: Number(price), notes: notes || null, tradeDate: date, skipCashImpact: skipCash });
        }
      } else if (kind === "crypto" && effectiveMode === "sell") {
        if (!holding) { toast.error(isEn ? "Select an asset first" : "Pilih aset terlebih dahulu"); return; }
        result = await recordCryptoSell({ holdingId: holding.id, quantity: Number(quantity), grossAmount: Number(amount) || cryptoSellGross, feeAmount: Number(fee || 0), pricePerUnit: Number(price), notes: notes || null, tradeDate: date, skipCashImpact: skipCash });
      } else if (kind === "etf" && effectiveMode === "buy") {
        if (!accountId) { toast.error(isEn ? "Select an account first" : "Pilih akun terlebih dahulu"); return; }
        result = await recordEtfTrade({ accountId, ticker: symbol, type: "buy", quantity: Number(quantity), pricePerUnit: Number(price), feeAmount: Number(fee || 0), notes: notes || null, tradeDate: date, skipCashImpact: skipCash });
      } else if (kind === "etf" && effectiveMode === "sell") {
        if (!holding || !accountId) { toast.error(isEn ? "Select an ETF holding first" : "Pilih kepemilikan ETF terlebih dahulu"); return; }
        const correctedGross = Number(amount) || cryptoSellGross;
        const qty = Number(quantity);
        const effectivePrice = correctedGross > 0 && qty > 0 ? correctedGross / qty : Number(price);
        result = await recordEtfTrade({ accountId, ticker: (holding as EnrichedEtfHolding).ticker, type: "sell", quantity: qty, pricePerUnit: effectivePrice, feeAmount: Number(fee || 0), notes: notes || null, tradeDate: date, skipCashImpact: skipCash });
      }
      if (result.error) { toast.error(result.error); return; }
      toast.success(isEn ? "Saved" : "Tersimpan");
      onDone();
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountId && (mode === "buy" || isEdit)) { toast.error(isEn ? "Select an account first" : "Pilih akun terlebih dahulu"); return; }
    if (!accountId && mode === "sell" && !holding) { toast.error(isEn ? "Select a holding first" : "Pilih holding terlebih dahulu"); return; }
    setReview(true);
  };

  return (
    <form className="flex flex-col gap-3.5" onSubmit={submit}>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-bold text-foreground-secondary">{isEn ? "Account" : "Akun"}</span>
          <FieldInfo text={isSell
            ? (isEn ? "Account linked to this holding. If 'no balance impact' is on, the sale is recorded without changing account balance." : "Akun yang terhubung ke holding ini. Jika 'tanpa dampak saldo' aktif, jual dicatat tanpa mengubah saldo akun.")
            : (isEn ? "Account linked to this holding. If 'no balance impact' is on, the buy is recorded without changing account balance." : "Akun yang terhubung ke holding ini. Jika 'tanpa dampak saldo' aktif, beli dicatat tanpa mengubah saldo akun.")} />
        </div>
        <Select value={accountId || undefined} onValueChange={setAccountId} disabled={!!holding && isSell && !isEdit}>
          <SelectTrigger><SelectValue placeholder={isEn ? "Select account" : "Pilih akun"} /></SelectTrigger>
          <SelectContent>
            {accounts.filter((a) => a.is_active && a.type === "investment").map((a) => (
              <SelectItem key={a.id} value={a.id}>{a.name} ({a.currency}) - {fmt(Number(a.current_balance || 0), a.currency)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {kind === "crypto" && effectiveMode === "buy" && !isEdit && (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-bold text-foreground-secondary">{isEn ? "Mode" : "Mode"}</span>
          <SegmentedSwitch
            ariaLabel={isEn ? "Buy mode" : "Mode beli"}
            layout="grid"
            containerClassName="w-full glass rounded-lg"
            indicatorClassName="glass-soft"
            buttonClassName="min-h-10 px-3.5 py-2 text-sm whitespace-nowrap"
            options={[
              { value: "cash", label: isEn ? "Cash" : "Tunai" },
              { value: "swap", label: "Swap" },
            ]}
            value={buyMethod}
            onChange={(value) => { setBuyMethod(value as "cash" | "swap"); setReview(false); }}
          />
        </div>
      )}

      {!isCryptoSwap && (
        <SkipCashToggle
          checked={skipCash}
          onChange={setSkipCash}
          label={i18n.generalized.skipCashImpact}
          hint={isEn ? "Record this trade without creating a balance/transaction impact. Account is still used for holding grouping." : "Catat transaksi ini tanpa membuat dampak saldo/transaksi. Akun tetap dipakai untuk pengelompokan holding."}
        />
      )}

      {isStock ? (
        <>
          <Input label={i18n.tickerLabel} labelExtra={<FieldInfo text={i18n.generalized.fieldHints.ticker} />} value={ticker} onChange={(e) => setTicker(e.target.value.toUpperCase())} required disabled={!!holding} />
          <Input label={i18n.lotsLabel} labelExtra={<FieldInfo text={i18n.generalized.fieldHints.lots} />} type="number" min="1" value={lots} onChange={(e) => setLots(e.target.value)} required />
          {!isSell ? (
            <Input label={`${i18n.netBuyAmountLabel} (${currency})`} labelExtra={<FieldInfo text={i18n.generalized.fieldHints.amount} />} type="number" numberMode="currency" currency={currency} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={isEn ? "0" : "0"} required />
          ) : (
            <>
              <Input label={`${isEn ? "Sell price per share" : "Harga jual per lembar"} (${currency})`} labelExtra={<FieldInfo text={i18n.generalized.fieldHints.price} />} type="number" step="any" numberMode="currency" currency={currency} min="0.01" value={price} onChange={(e) => { const v = e.target.value; setPrice(v); const l = Number(lots) || 0; const p = Number(v) || 0; if (l > 0 && p > 0 && !amount) setAmount(String(Math.round(l * 100 * p))); }} required />
              <Input label={`${isEn ? "Net sale proceeds" : "Hasil jual (neto)"} (${currency})`} labelExtra={<FieldInfo text={i18n.generalized.fieldHints.proceeds} />} type="number" step="1" numberMode="currency" currency={currency} min="0" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={stockSellGross > 0 ? String(stockSellGross) : "0"} required />
            </>
          )}
          {mode === "buy" && currency === "IDR" && Number(amount) > 10000000 && (
            <p className="rounded-xl celestial-warning-chip border p-3 text-xs">{i18n.stampDutyNotice}</p>
          )}
        </>
      ) : (
        <>
          {isCryptoSwap && (
            <>
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-bold text-foreground-secondary">{isEn ? "Source" : "Sumber"}</span>
                <Select value={swapSourceSymbol || undefined} onValueChange={setSwapSourceSymbol}>
                  <SelectTrigger><SelectValue placeholder={isEn ? "Select source asset" : "Pilih aset sumber"} /></SelectTrigger>
                  <SelectContent>
                    {swapSourceHoldings.map((h) => (
                      <SelectItem key={h.id} value={h.symbol}>{h.symbol} · {Number(h.quantity).toLocaleString()}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {swapSourceHoldings.length === 0 && (
                  <p className="text-[11px] text-foreground-secondary">{isEn ? "No other crypto holding in this account." : "Tidak ada holding kripto lain di akun ini."}</p>
                )}
              </div>
              <Input label={isEn ? "Source qty" : "Qty sumber"} type="number" step="any" value={swapSourceQuantity} onChange={(e) => setSwapSourceQuantity(e.target.value)} required />
            </>
          )}

          <Input label={isCryptoSwap ? (isEn ? "Target asset" : "Aset tujuan") : (kind === "etf" ? i18n.etf.ticker : cryptoI18n.symbol)} labelExtra={<FieldInfo text={kind === "etf" ? i18n.generalized.fieldHints.ticker : i18n.generalized.fieldHints.symbol} />} value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} required disabled={!!holding} />
          {isSell && <PercentageSlider value={percent} disabled={false} onChange={handlePercent} />}
          <Input label={isCryptoSwap ? (isEn ? "Target qty" : "Qty tujuan") : (kind === "etf" ? (isEn ? "Lot / Units" : "Lot / Unit") : cryptoI18n.quantity)} labelExtra={<FieldInfo text={isEn ? "Number of units bought or sold." : "Jumlah unit yang dibeli atau dijual."} />} type="number" step="any" value={quantity} onChange={(e) => { setQuantity(e.target.value); if (isSell) { const q = Number(e.target.value) || 0; const p = Number(price) || 0; if (q > 0 && p > 0 && !amount) setAmount(String(q * p)); } }} required />

          {!isCryptoSwap && (
            <Input label={`${isEn ? "Price per unit" : "Harga per unit"} (${currency})`} labelExtra={<FieldInfo text={i18n.generalized.fieldHints.price} />} type="number" step="any" numberMode="currency" currency={currency} value={price} onChange={(e) => { const v = e.target.value; setPrice(v); if (isSell) { const q = Number(quantity) || 0; const p = Number(v) || 0; if (q > 0 && p > 0 && !amount) setAmount(String(q * p)); } }} required />
          )}

          <Input label={isCryptoSwap ? `${isEn ? "Quote value" : "Nilai quote"} (${currency})` : `${isSell ? (isEn ? "Gross proceeds" : "Hasil kotor") : (isEn ? "Gross amount" : "Jumlah bruto")} (${currency})`} labelExtra={<FieldInfo text={isCryptoSwap ? (isEn ? "Actual sale value of the source asset for this swap." : "Nilai jual aktual aset sumber untuk swap ini.") : i18n.generalized.fieldHints.amount} />} type="number" step="any" numberMode="currency" currency={currency} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" required />

          {isCryptoSwap && swapPreview && (
            <div className="glass-soft rounded-2xl p-3 text-xs">
              <div className="flex items-center justify-between gap-3"><span className="text-foreground-secondary">{isEn ? "Rate" : "Rasio"}</span><strong className="font-mono text-foreground">{swapPreview.executionRate ? swapPreview.executionRate.toLocaleString(language === "en" ? "en-US" : "id-ID", { maximumFractionDigits: 10 }) : "—"} {symbol || "?"} / {swapSourceSymbol || "?"}</strong></div>
              <div className="mt-1 flex items-center justify-between gap-3"><span className="text-foreground-secondary">{isEn ? "Source left" : "Sisa sumber"}</span><strong className="font-mono text-foreground">{selectedSwapSource ? Math.max(0, Number(selectedSwapSource.quantity) - swapPreview.sourceSoldQuantity).toLocaleString() : "—"} {swapSourceSymbol}</strong></div>
            </div>
          )}

          {!isSell && kind === "crypto" && !isCryptoSwap && (
            <>
              <button type="button" onClick={() => { if (showRequested) { setShowRequested(false); setRequestedAmount(""); } else setShowRequested(true); }} className="self-start text-[11px] font-bold text-foreground-secondary underline-offset-2 hover:text-foreground hover:underline">
                {showRequested ? (isEn ? "- Requested amount" : "- Nominal order diminta") : (isEn ? "+ Requested amount" : "+ Nominal order diminta")}
              </button>
              {showRequested && <Input label={`${isEn ? "Requested amount" : "Nominal order diminta"} (${currency})`} labelExtra={<FieldInfo text={isEn ? "The order amount you requested before exchange fee/spread. Leave empty if same as gross amount." : "Nominal order yang kamu minta sebelum fee/spread. Kosongkan jika sama dengan jumlah bruto."} />} type="number" step="any" numberMode="currency" currency={currency} value={requestedAmount} onChange={(e) => setRequestedAmount(e.target.value)} placeholder={isEn ? "Order amount before fee" : "Nominal order sebelum fee"} />}
            </>
          )}

          {isCryptoSwap ? (
            <>
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-bold text-foreground-secondary">{isEn ? "Fee" : "Biaya"}</span>
                <Select value={swapFeeKind} onValueChange={(v) => setSwapFeeKind(v as CryptoSwapFeeKind)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{isEn ? "None" : "Tanpa"}</SelectItem>
                    <SelectItem value="source">{isEn ? "Source" : "Sumber"}</SelectItem>
                    <SelectItem value="destination">{isEn ? "Target" : "Tujuan"}</SelectItem>
                    <SelectItem value="crypto">{isEn ? "Other" : "Lain"}</SelectItem>
                    <SelectItem value="cash">{isEn ? "Cash" : "Tunai"}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {(swapFeeKind === "source" || swapFeeKind === "destination") && (
                <Input label={`${isEn ? "Fee qty" : "Qty biaya"} (${swapFeeKind === "source" ? swapSourceSymbol : symbol || "?"})`} type="number" step="any" value={swapFeeQuantity} onChange={(e) => setSwapFeeQuantity(e.target.value)} />
              )}
              {swapFeeKind === "crypto" && (
                <div className="grid gap-3 sm:grid-cols-3">
                  <Input label={isEn ? "Fee asset" : "Aset fee"} value={swapFeeAssetSymbol} onChange={(e) => setSwapFeeAssetSymbol(e.target.value.toUpperCase())} />
                  <Input label={isEn ? "Fee qty" : "Qty fee"} type="number" step="any" value={swapFeeQuantity} onChange={(e) => setSwapFeeQuantity(e.target.value)} />
                  <Input label={`${isEn ? "Fee value" : "Nilai fee"} (${currency})`} type="number" step="any" numberMode="currency" currency={currency} value={swapFeeQuoteAmount} onChange={(e) => setSwapFeeQuoteAmount(e.target.value)} />
                </div>
              )}
              {swapFeeKind === "cash" && (
                <Input label={`${isEn ? "Cash fee" : "Fee tunai"} (${currency})`} type="number" step="any" numberMode="currency" currency={currency} value={swapFeeCashAmount} onChange={(e) => setSwapFeeCashAmount(e.target.value)} />
              )}
            </>
          ) : (
            <>
              <button type="button" onClick={() => { if (showFee) { setShowFee(false); setFee(""); } else setShowFee(true); }} className="self-start text-[11px] font-bold text-foreground-secondary underline-offset-2 hover:text-foreground hover:underline">
                {showFee ? (isEn ? "- Fee" : "- Biaya") : (isEn ? "+ Fee" : "+ Biaya")}
              </button>
              {showFee && <Input label={`${isEn ? "Fee" : "Biaya"} (${currency})`} labelExtra={<FieldInfo text={isEn ? "Trading/transfer fee. Buy fee is added to cash impact; sell fee is deducted from proceeds." : "Biaya transaksi/transfer. Biaya beli menambah dampak saldo; biaya jual mengurangi hasil diterima."} />} type="number" step="any" numberMode="currency" currency={currency} value={fee} onChange={(e) => setFee(e.target.value)} />}
            </>
          )}
        </>
      )}

      <button type="button" onClick={() => { if (showNotes) { setShowNotes(false); setNotes(""); } else setShowNotes(true); }} className="self-start text-[11px] font-bold text-foreground-secondary underline-offset-2 hover:text-foreground hover:underline">
        {showNotes ? (isEn ? "- Notes" : "- Catatan") : (isEn ? "+ Notes" : "+ Catatan")}
      </button>
      {showNotes && <Input label={isEn ? "Notes" : "Catatan"} labelExtra={<FieldInfo text={i18n.generalized.fieldHints.notes} />} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={isStock ? (isEn ? "e.g. Buy BBCA via broker" : "mis. Beli BBCA via sekuritas") : kind === "crypto" ? (isEn ? "e.g. DCA weekly" : "mis. DCA mingguan") : (isEn ? "e.g. Buy VOO lot" : "mis. Beli lot VOO")} />}

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-bold text-foreground-secondary">{i18n.tradeDateLabel}</span>
          <FieldInfo text={isSell
            ? (isEn ? "Date the sell trade happened." : "Tanggal transaksi jual terjadi.")
            : (isEn ? "Date the buy trade happened." : "Tanggal transaksi beli terjadi.")} />
        </div>
        <DatePicker value={date} onChange={setDate} />
      </div>

      {!review ? (
        <Button type="submit" className="min-h-11 w-full rounded-xl py-3 text-sm">
          {isEn ? "Review" : "Tinjau"}
        </Button>
      ) : (
        <div className="glass animate-in fade-in duration-150 overflow-hidden rounded-2xl">
          <dl className="flex flex-col divide-y divide-secondary px-4 py-1 text-xs">
            <div className="flex items-center justify-between gap-3 py-2"><dt className="text-foreground-secondary">{isEn ? "Action" : "Aksi"}</dt><dd className="font-bold text-foreground">{isEdit ? (isSell ? (isEn ? "Edit Sell" : "Edit Jual") : (isEn ? "Edit Buy" : "Edit Beli")) : isCryptoSwap ? "Swap" : (isSell ? (isEn ? "Sell" : "Jual") : (isEn ? "Buy" : "Beli"))}</dd></div>
            <div className="flex items-center justify-between gap-3 py-2"><dt className="text-foreground-secondary">{isEn ? "Asset" : "Aset"}</dt><dd className="font-bold text-foreground">{isCryptoSwap ? `${swapSourceSymbol} → ${symbol}` : (isStock ? ticker : symbol)}</dd></div>
            {isCryptoSwap && <div className="flex items-center justify-between gap-3 py-2"><dt className="text-foreground-secondary">{isEn ? "Qty" : "Qty"}</dt><dd className="font-mono font-bold text-foreground">{Number(swapSourceQuantity).toLocaleString()} → {Number(quantity).toLocaleString()}</dd></div>}
            <div className="flex items-center justify-between gap-3 py-2"><dt className="text-foreground-secondary">{isCryptoSwap ? (isEn ? "Quote" : "Quote") : (isEn ? "Amount" : "Nominal")}</dt><dd className="font-mono font-black text-foreground">{fmt(Number(amount) || 0, currency)}</dd></div>
            {!isStock && !isCryptoSwap && Number(fee) > 0 && <div className="flex items-center justify-between gap-3 py-2"><dt className="text-foreground-secondary">{isEn ? "Fee" : "Biaya"}</dt><dd className="font-mono font-bold text-foreground">{fmt(Number(fee) || 0, currency)}</dd></div>}
            {isCryptoSwap && swapFeeKind !== "none" && <div className="flex items-center justify-between gap-3 py-2"><dt className="text-foreground-secondary">{isEn ? "Fee" : "Biaya"}</dt><dd className="font-mono font-bold text-foreground">{swapFeeKind === "cash" ? fmt(Number(swapFeeCashAmount) || 0, currency) : `${Number(swapFeeQuantity) || 0} ${swapFeeKind === "crypto" ? swapFeeAssetSymbol : swapFeeKind === "source" ? swapSourceSymbol : symbol}`}</dd></div>}
            <div className="flex items-center justify-between gap-3 py-2"><dt className="text-foreground-secondary">{isEn ? "Cash impact" : "Dampak saldo"}</dt><dd className="font-mono font-bold text-foreground">{isCryptoSwap ? (swapFeeKind === "cash" ? `-${fmt(Number(swapFeeCashAmount) || 0, currency)}` : (isEn ? "No cash" : "Tanpa kas")) : (skipCash ? (isEn ? "No balance impact" : "Tanpa dampak saldo") : `${isSell ? "+" : "-"}${fmt((Number(amount) || 0) + (!isStock && !isSell ? (Number(fee) || 0) : 0) - (!isStock && isSell ? (Number(fee) || 0) : 0), currency)}`)}</dd></div>
          </dl>
          <div className="flex gap-2 px-4 pb-4">
            <Button type="button" variant="outline" className="min-h-11 flex-1" onClick={() => setReview(false)} disabled={busy}>{isEn ? "Back" : "Kembali"}</Button>
            <Button type="button" className="min-h-11 flex-1" isLoading={busy} onClick={() => void doSubmit()}>{isEdit ? (isEn ? "Save changes" : "Simpan perubahan") : isCryptoSwap ? (isEn ? "Confirm swap" : "Konfirmasi swap") : isSell ? (isEn ? "Confirm Sell" : "Konfirmasi Jual") : (isEn ? "Confirm Buy" : "Konfirmasi Beli")}</Button>
          </div>
        </div>
      )}
    </form>
  );
}
