"use client";

import React, { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, RefreshCw, Check, Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

import { useLanguage } from "@/lib/i18n/language-context";
import { getCurrencyConfig, normalizeCurrencyCode } from "@/lib/constants/currencies";
import { formatSmartForexPair, type ForexRatesMap } from "@/lib/utils/currency";
import { fetchAndSaveForexRates, type ForexRatesMeta } from "@/actions/exchange-rate";

interface Props {
  initialPreferredCurrency?: string;
  initialFxMeta?: ForexRatesMeta;
  activeCurrencies?: string[];
}

export function ExchangeRatesView({ initialPreferredCurrency, initialFxMeta, activeCurrencies = [] }: Props) {
  const { language } = useLanguage();
  const [forexRates, setForexRates] = useState<ForexRatesMap>(initialFxMeta?.rates || { USD: 1 });
  const [fxMeta, setFxMeta] = useState<ForexRatesMeta | null>(initialFxMeta ?? null);
  const [q, setQ] = useState("");
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncSuccess, setSyncSuccess] = useState(false);
  const lastSyncRef = useRef<number | null>(null);
  const preferred = normalizeCurrencyCode(initialPreferredCurrency || "USD");
  const activeSet = useMemo(() => new Set(activeCurrencies.map((c) => normalizeCurrencyCode(c))), [activeCurrencies]);
  const [scope, setScope] = useState<"active" | "all">("active");

  const rows = useMemo(() => {
    const entries = Object.entries(forexRates || {})
      .map(([code, rate]) => ({ code: normalizeCurrencyCode(code), rate: Number(rate) }))
      .filter((e) => e.code && e.code !== "USD" && Number.isFinite(e.rate) && e.rate > 0);
    const seen = new Set<string>();
    const deduped = entries.filter((e) => (seen.has(e.code) ? false : (seen.add(e.code), true)));
    const query = q.trim().toLowerCase();
    return deduped
      .filter((e) => e.code !== preferred && (scope === "all" || activeSet.has(e.code)))
      .filter((e) => {
        if (!query) return true;
        const cfg = getCurrencyConfig(e.code);
        return e.code.toLowerCase().includes(query) || cfg.name.toLowerCase().includes(query);
      })
      .sort((a, b) => a.code.localeCompare(b.code));
  }, [forexRates, q, activeSet, preferred, scope]);

  const handleSync = async () => {
    if (lastSyncRef.current && Date.now() - lastSyncRef.current < 30000) {
      toast.success(language === "en" ? "Rates are up to date" : "Kurs sudah mutakhir");
      return;
    }
    setIsSyncing(true);
    setSyncSuccess(false);
    try {
      const meta = await fetchAndSaveForexRates();
      setForexRates(meta.rates);
      setFxMeta(meta);
      lastSyncRef.current = Date.now();
      setSyncSuccess(true);
      toast.success(language === "en" ? "Rates updated" : "Kurs diperbarui");
      setTimeout(() => setSyncSuccess(false), 3000);
    } catch {
      toast.error(language === "en" ? "Failed to update rates" : "Gagal memperbarui kurs");
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <Link href="/settings" className="p-2 rounded-xl hover:bg-surface-subtle transition-colors">
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-foreground">
            {language === "en" ? "Exchange Rates" : "Kurs Valuta Asing"}
          </h1>
          <p className="text-xs text-foreground-secondary">
            {language === "en"
              ? "Reference exchange rates."
              : "Kurs referensi mata uang."}
          </p>
        </div>
      </div>

      <div className="p-4 rounded-xl glass flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-[11px] text-foreground-secondary space-y-0.5">
            <p>{language === "en" ? "As of" : "Per"}: <span className="font-medium text-foreground">{fxMeta?.asOf ? new Date(fxMeta.asOf).toLocaleString(language === "id" ? "id-ID" : "en-US") : "—"}</span></p>
            <p>{language === "en" ? "Source" : "Sumber"}: <span className="font-medium text-foreground">{fxMeta?.source || "—"}</span></p>
          </div>
          <Button size="sm" variant="outline" onClick={handleSync} disabled={isSyncing} className="gap-1.5 shrink-0">
            {isSyncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : syncSuccess ? <Check className="w-3.5 h-3.5 text-success" /> : <RefreshCw className="w-3.5 h-3.5" />}
            <span>{language === "en" ? "Update rates" : "Perbarui kurs"}</span>
          </Button>
        </div>

        <div className="flex gap-1 p-1 rounded-xl glass-soft" role="tablist" aria-label={language === "en" ? "Currency scope" : "Cakupan mata uang"}>
          {([
            { value: "active", en: "Active only", id: "Aktif saja" },
            { value: "all", en: "All currencies", id: "Semua mata uang" },
          ] as const).map((option) => (
            <button
              key={option.value}
              type="button"
              role="tab"
              aria-selected={scope === option.value}
              onClick={() => setScope(option.value)}
              className={`flex-1 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                scope === option.value
                  ? "bg-foreground text-foreground-inverse"
                  : "text-foreground-secondary hover:text-foreground"
              }`}
            >
              {language === "en" ? option.en : option.id}
            </button>
          ))}
        </div>

        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-foreground-secondary" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={language === "en" ? "Search currency code or name..." : "Cari kode/nama mata uang..."}
            className="w-full pl-9 pr-3 py-2.5 rounded-xl glass-soft text-xs outline-none focus:glass-strong"
          />
        </div>

        <div className="flex flex-col gap-2">
          {rows.map(({ code }) => {
            const cfg = getCurrencyConfig(code);
            const pairText = formatSmartForexPair(preferred, code, forexRates);
            return (
              <div key={code} className="p-3 rounded-xl border border-border/60 bg-surface-subtle/50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">{code}</span>
                  </div>
                  <p className="text-[11px] text-foreground-secondary truncate">{cfg.name}</p>
                </div>
                <div className="font-mono text-xs sm:text-sm font-semibold text-foreground whitespace-nowrap">{pairText}</div>
              </div>
            );
          })}
          {rows.length === 0 && (
            <div className="p-3 rounded-xl bg-surface-subtle/50 border border-border/60 text-xs text-foreground-secondary">
              {language === "en" ? "No currencies found." : "Mata uang tidak ditemukan."}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
