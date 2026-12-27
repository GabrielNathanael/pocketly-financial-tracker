"use client";

import { useState } from "react";
import { toast } from "sonner";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useLanguage } from "@/lib/i18n/language-context";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { getTodayDateStringInTimeZone, instantToDateStringInTimeZone } from "@/lib/utils/date";
import type { Account } from "@/types/database";
import type { EnrichedCryptoHolding, EnrichedEtfHolding, EnrichedStockHolding } from "@/types/database";
import { createLegacyInvestmentIncome, updateLegacyInvestmentIncome } from "@/actions/investments";
import { FundingAccountSelect } from "./funding-account-select";
import { useUnsavedChanges, useUnsavedChangesContext } from "@/lib/context/unsaved-changes-context";

type Kind = "stock" | "crypto" | "etf";

export type LegacyIncomeOpen = {
  editingId?: string | null;
  holding?: { kind: Kind; symbol: string; currency: string; accountId: string | null } | null;
  initial?: { kind: Kind; symbol: string; amount: number; currency: string; accountId: string | null; hasTransaction: boolean; date: string; notes: string } | null;
} | null;

export function LegacyIncomeSheet({
  open,
  onClose,
  accounts,
  stocks,
  cryptos,
  etfs,
  onSaved,
}: {
  open: LegacyIncomeOpen;
  onClose: () => void;
  accounts: Account[];
  stocks: EnrichedStockHolding[];
  cryptos: EnrichedCryptoHolding[];
  etfs: EnrichedEtfHolding[];
  onSaved: () => void;
}) {
  const { t, language } = useLanguage();
  const isEn = language === "en";
  const timeZone = useTimeZone();
  const i18n = t.investments;

  const [kind, setKind] = useState<Kind>("stock");
  const [symbol, setSymbol] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState("IDR");
  const [accountId, setAccountId] = useState("");
  const [skipCash, setSkipCash] = useState(false);
  const [date, setDate] = useState(getTodayDateStringInTimeZone(timeZone));
  const [notes, setNotes] = useState("");
  const [showNotes, setShowNotes] = useState(false);
  const [busy, setBusy] = useState(false);
  const [prevKey, setPrevKey] = useState<string | null>(null);

  const key = open ? (open.editingId ?? open.holding?.symbol ?? open.initial?.symbol ?? "new") : null;
  if (key !== prevKey) {
    setPrevKey(key);
    if (open) {
      const init = open.initial;
      const holding = open.holding;
      setKind(init?.kind ?? holding?.kind ?? "stock");
      setSymbol(init?.symbol ?? holding?.symbol ?? "");
      setAmount(init ? String(init.amount) : "");
      setCurrency(init?.currency ?? holding?.currency ?? "IDR");
      setAccountId(init?.accountId ?? holding?.accountId ?? "");
      setSkipCash(init ? (!init.accountId || !init.hasTransaction) : !holding?.accountId);
      setDate(init?.date ?? getTodayDateStringInTimeZone(timeZone));
      setNotes(init?.notes ?? "");
      setShowNotes(!!init?.notes);
    }
  }

  const isOpen = !!open;
  const editingId = open?.editingId ?? null;
  const locked = !!open?.holding || !!open?.initial;

  const dirty = isOpen && (!!amount || !!notes);
  useUnsavedChanges({ dirty });
  const { isBlockedNow, requestNavigation } = useUnsavedChangesContext();

  const eligibleAccounts = accounts.filter((a) => a.is_active);

  const submit = async () => {
    const amt = Number(amount);
    if (!symbol.trim() || !(amt > 0)) { toast.error(isEn ? "Symbol and amount are required." : "Simbol dan nominal wajib diisi."); return; }
    setBusy(true);
    try {
      const result = editingId
        ? await updateLegacyInvestmentIncome({ id: editingId, assetKind: kind, symbol, amount: amt, currency, accountId: skipCash ? null : (accountId || null), skipCashImpact: skipCash, incomeDate: date, notes: notes.trim() || null })
        : await createLegacyInvestmentIncome({ assetKind: kind, symbol, amount: amt, currency, accountId: skipCash ? null : (accountId || null), skipCashImpact: skipCash, incomeDate: date, notes: notes.trim() || null });
      if (result.error) { toast.error(result.error); return; }
      toast.success(isEn ? "Saved" : "Tersimpan");
      onSaved();
      onClose();
    } finally { setBusy(false); }
  };

  return (
        <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      onRequestClose={() => {
        if (!isBlockedNow()) return true;
        requestNavigation(onClose);
        return false;
      }}
      title={editingId ? (isEn ? "Edit Dividend / Income" : "Edit Dividen / Income") : (isEn ? "Record Dividend / Income" : "Catat Dividen / Income")}
      surfaceClassName="glass-soft-solid-x"
    >
      <div className="space-y-3">
        {!locked && (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-bold text-foreground-secondary">{isEn ? "Pick holding" : "Pilih holding"}</span>
            <Select value="" onValueChange={(v) => {
              const [k, id] = v.split(":");
              if (k === "stock") { const h = stocks.find((x) => x.id === id); if (!h) return; setKind("stock"); setSymbol(h.ticker); setCurrency(h.currency || h.account?.currency || "IDR"); setAccountId(h.account_id || ""); setSkipCash(!h.account_id); }
              if (k === "crypto") { const h = cryptos.find((x) => x.id === id); if (!h) return; setKind("crypto"); setSymbol(h.symbol); setCurrency(h.price_currency || h.account?.currency || "IDR"); setAccountId(h.account_id || ""); setSkipCash(!h.account_id); }
              if (k === "etf") { const h = etfs.find((x) => x.id === id); if (!h) return; setKind("etf"); setSymbol(h.ticker); setCurrency(h.currency || h.account?.currency || "IDR"); setAccountId(h.account_id || ""); setSkipCash(!h.account_id); }
            }}>
              <SelectTrigger><SelectValue placeholder={isEn ? "Choose existing holding..." : "Pilih holding yang sudah ada..."} /></SelectTrigger>
              <SelectContent>
                {stocks.map((h) => <SelectItem key={`stock:${h.id}`} value={`stock:${h.id}`}>{h.ticker} ({i18n.stock})</SelectItem>)}
                {cryptos.map((h) => <SelectItem key={`crypto:${h.id}`} value={`crypto:${h.id}`}>{h.symbol} ({i18n.cryptoAsset})</SelectItem>)}
                {etfs.map((h) => <SelectItem key={`etf:${h.id}`} value={`etf:${h.id}`}>{h.ticker} ({i18n.etf.title})</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
        {symbol && (
          <div className="glass-soft rounded-xl px-3 py-2.5 text-xs font-bold text-foreground">
            <span className="text-foreground-secondary">{isEn ? "Selected holding" : "Holding dipilih"}: </span>
            {symbol} <span className="text-foreground-secondary">({kind === "stock" ? i18n.stock : kind === "crypto" ? i18n.cryptoAsset : i18n.etf.title})</span>
          </div>
        )}
        <Input label={`${isEn ? "Amount" : "Nominal"} (${currency})`} type="number" numberMode="currency" currency={currency} value={amount} onChange={(e) => setAmount(e.target.value)} required />
        {skipCash && !locked && (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-bold text-foreground-secondary">{isEn ? "Currency" : "Mata uang"}</span>
            <Select value={currency} onValueChange={setCurrency}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {(["IDR", "USD", "SGD"] as const).map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
        <FundingAccountSelect
          accounts={eligibleAccounts}
          accountId={accountId}
          onAccountChange={(v) => { setAccountId(v); const acc = accounts.find((a) => a.id === v); if (acc?.currency) setCurrency(acc.currency); }}
          skipCash={skipCash}
          onSkipCashChange={(v) => { setSkipCash(v); if (!v) { const acc = accounts.find((a) => a.id === accountId); if (acc?.currency) setCurrency(acc.currency); } }}
          allowedTypes={["bank", "ewallet", "cash", "investment"]}
          accountLabel={isEn ? "Account" : "Akun"}
          skipLabel={isEn ? "No cash impact" : "Tanpa dampak saldo"}
        />
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-bold text-foreground-secondary">{i18n.tradeDateLabel}</label>
          <DatePicker value={date} onChange={setDate} clearable={false} />
        </div>
        <button type="button" onClick={() => { if (showNotes) { setShowNotes(false); setNotes(""); } else setShowNotes(true); }} className="self-start text-[11px] font-bold text-foreground-secondary underline-offset-2 hover:text-foreground hover:underline">
          {showNotes ? (isEn ? "− Notes" : "− Catatan") : (isEn ? "+ Notes" : "+ Catatan")}
        </button>
        {showNotes && <Input label={isEn ? "Notes" : "Catatan"} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={isEn ? "e.g. Q1 dividend" : "mis. dividen Q1"} />}
        <Button type="button" className="w-full min-h-11" disabled={busy} isLoading={busy} onClick={() => void submit()}>
          {editingId ? (isEn ? "Save changes" : "Simpan perubahan") : (isEn ? "Save" : "Simpan")}
        </Button>
      </div>
    </BottomSheet>
  );
}
