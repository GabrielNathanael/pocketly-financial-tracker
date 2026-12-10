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
import { useFxShowAll } from "@/lib/storage/exchange-rate-preferences";
import { formatDateTime } from "@/lib/utils/date";

interface Props {
  initialPreferredCurrency?: string;
  initialFxMeta?: ForexRatesMeta;
  initialFxShowAll?: boolean;
  activeCurrencies?: string[];
}

export function ExchangeRatesView({ initialPreferredCurrency, initialFxMeta, initialFxShowAll, activeCurrencies = [] }: Props) {
  const { language } = useLanguage();
  const [forexRates, setForexRates] = useState<ForexRatesMap>(initialFxMeta?.rates || { USD: 1 });
  const [fxMeta, setFxMeta] = useState<ForexRatesMeta | null>(initialFxMeta ?? null);
  const [q, setQ] = useState("");
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncSuccess, setSyncSuccess] = useState(false);
  const lastSyncRef = useRef<number | null>(null);
  const preferred = normalizeCurrencyCode(initialPreferredCurrency || "USD");
  const activeSet = useMemo(() => new Set(activeCurrencies.map((c) => normalizeCurrencyCode(c))), [activeCurrencies]);
  const showAll = useFxShowAll(initialFxShowAll);

  const rows = useMemo(() => {
    const entries = Object.entries(forexRates || {})
      .map(([code, rate]) => ({ code: normalizeCurrencyCode(code), rate: Number(rate) }))
      .filter((e) => e.code && e.code !== "USD" && Number.isFinite(e.rate) && e.rate > 0);
    const seen = new Set<string>();
    const deduped = entries.filter((e) => (seen.has(e.code) ? false : (seen.add(e.code), true)));
    const query = q.trim().toLowerCase();
    // Show-all off (persisted in Settings): only the user's own
    // currencies. On: every currency, user's own sorted first.
    const visible = deduped
      .filter(
        (e) => e.code !== preferred && (showAll || activeSet.has(e.code)),
      )
      .filter((e) => {
        if (!query) return true;
        const cfg = getCurrencyConfig(e.code);
        return e.code.toLowerCase().includes(query) || cfg.name.toLowerCase().includes(query);
      });

    visible.sort((a, b) => {
      if (showAll) {
        const aRank = activeSet.has(a.code) ? 0 : 1;
        const bRank = activeSet.has(b.code) ? 0 : 1;
        if (aRank !== bRank) return aRank - bRank;
      }
      return a.code.localeCompare(b.code);
    });

    return visible;
  }, [forexRates, q, activeSet, preferred, showAll]);

  const fxAsOf = fxMeta?.asOf ?? null;
  const fxAsOfValid =
    fxAsOf !== null && !Number.isNaN(new Date(fxAsOf).getTime()) ? fxAsOf : null;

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
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 text-[11px] text-foreground-secondary space-y-0.5">
            <p>
              {language === "en" ? "As of" : "Per"}:{" "}
              {fxAsOfValid ? (
                <time dateTime={fxAsOfValid} className="font-medium text-foreground">
                  {formatDateTime(fxAsOfValid, language)}
                </time>
              ) : (
                <span className="font-medium text-foreground">—</span>
              )}
            </p>
            <p>{language === "en" ? "Source" : "Sumber"}: <span className="font-medium text-foreground break-all">{fxMeta?.source || "—"}</span></p>
          </div>
          <Button size="sm" variant="outline" onClick={handleSync} disabled={isSyncing} className="h-10 w-full gap-1.5 shrink-0 sm:h-8 sm:w-auto">
            {isSyncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : syncSuccess ? <Check className="w-3.5 h-3.5 text-success" /> : <RefreshCw className="w-3.5 h-3.5" />}
            <span>{language === "en" ? "Update rates" : "Perbarui kurs"}</span>
          </Button>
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

        <div className="flex flex-col divide-y divide-border/60">
          {rows.map(({ code }) => {
            const cfg = getCurrencyConfig(code);
            const pairText = formatSmartForexPair(preferred, code, forexRates);
            return (
              <div key={code} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <span className="text-xs font-bold uppercase tracking-wider text-foreground">{code}</span>
                  <p className="text-[11px] text-foreground-secondary truncate">{cfg.name}</p>
                </div>
                <div className="font-mono text-xs sm:text-sm font-semibold text-foreground whitespace-nowrap shrink-0">{pairText}</div>
              </div>
            );
          })}
          {rows.length === 0 && (
            <div className="py-3 text-xs text-foreground-secondary">
              {language === "en" ? "No currencies found." : "Mata uang tidak ditemukan."}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
