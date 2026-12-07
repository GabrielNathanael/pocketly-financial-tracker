"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Camera, ChevronRight, History, PenLine } from "lucide-react";

import { cn } from "@/lib/utils/cn";
import { MoneyValue } from "@/components/ui/money-display";
import { useLanguage } from "@/lib/i18n/language-context";

import type { SplitBill } from "@/types/split-bill";
import { getStorageScopeUserId } from "@/lib/storage/form-draft";

const MANUAL_DRAFT_ATTEMPT_KEY_PREFIX = "split-bill:manual-draft-attempt-key";

function getManualDraftAttemptStorageKey(): string {
  let scope = "anon";
  try {
    scope = getStorageScopeUserId() ?? "anon";
  } catch {
    scope = "anon";
  }
  return `${MANUAL_DRAFT_ATTEMPT_KEY_PREFIX}:${scope}`;
}

/** Tanggal singkat untuk "terakhir dibuka". */
function formatRecentDate(iso: string, language: "id" | "en"): string {
  if (!iso) return "-";
  try {
    return new Date(iso).toLocaleDateString(language === "id" ? "id-ID" : "en-US", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  } catch {
    return iso.slice(0, 10);
  }
}

/**
 * Halaman awal Split Bill: langsung pilih cara mulai (Scan / Manual),
 * riwayat dipindah ke halaman terpisah (/split-bill/history).
 */
export function SplitBillHomeClient({
  bills,
}: {
  bills: SplitBill[];
}) {
  const { t, language } = useLanguage();
  const router = useRouter();
  const [isStartingManual, setIsStartingManual] = useState(false);
  const total = bills.length;

  const startManual = () => {
    if (isStartingManual) return;
    setIsStartingManual(true);
    // New intentional start: clear any stale attempt key so this creates a fresh draft.
    try {
      window.sessionStorage.removeItem(getManualDraftAttemptStorageKey());
    } catch {
      // ignore storage errors
    }
    router.push("/split-bill?mode=manual");
  };

  // "Terakhir dibuka" = yang paling baru diubah/dibuka
  const recent = [...bills]
    .sort((a, b) => new Date(b.updated_at || b.created_at).getTime() - new Date(a.updated_at || a.created_at).getTime())
    .slice(0, 3);

  const cardBase =
    "glass group flex flex-col rounded-2xl p-5 transition-colors hover:outline-1 hover:outline-foreground-muted";
  // Scan Struk = kartu utama (iridescent), Manual Input = kartu sekunder (glass)
  const cardPrimary =
    "glass-strong group flex flex-col rounded-2xl p-5 transition-opacity hover:opacity-95";

  return (
    <div className="max-w-3xl mx-auto flex flex-col gap-5">
      {/* Header + riwayat */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
            {t.splitBill.title}
          </h1>
          <p className="text-sm text-foreground-secondary mt-1">
            {t.splitBill.subtitle}
          </p>
        </div>
        <Link
          href="/split-bill/history"
          title={t.splitBill.history}
          aria-label={t.splitBill.history}
          className="glass-soft relative w-11 h-11 shrink-0 rounded-full flex items-center justify-center hover:text-primary transition-colors"
        >
          <History className="w-5 h-5 text-foreground" />
          {total > 0 && (
            <span className="gloss-strong absolute -top-1 -right-1 min-w-4.5 h-4.5 px-1 rounded-full text-[10px] font-bold flex items-center justify-center">
              {total}
            </span>
          )}
        </Link>
      </div>

      {/* Pilihan cara mulai */}
      <div className="grid sm:grid-cols-2 gap-3">
        <Link href="/split-bill?mode=scan" className={cardPrimary}>
          <span className="w-11 h-11 rounded-xl flex items-center justify-center">
            <Camera className="w-5 h-5" />
          </span>
          <span className="block text-base font-bold mt-4">
            {t.splitBill.startScan}
          </span>
          <span className="block text-xs opacity-70 mt-1 leading-relaxed">
            {t.splitBill.startScanDesc}
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] font-bold opacity-70 mt-4 transition-opacity group-hover:opacity-100">
            {language === "id" ? "Mulai" : "Start"}
            <ChevronRight className="w-3.5 h-3.5" />
          </span>
        </Link>

        <button type="button" onClick={startManual} disabled={isStartingManual} className={cn(cardBase, "text-left w-full", isStartingManual && "opacity-70 cursor-not-allowed")}>
          <span className="glass-soft w-11 h-11 rounded-xl text-foreground flex items-center justify-center">
            <PenLine className="w-5 h-5" />
          </span>
          <span className="block text-base font-bold mt-4 text-foreground">
            {t.splitBill.startManual}
          </span>
          <span className="block text-xs text-foreground-secondary mt-1 leading-relaxed">
            {t.splitBill.startManualDesc}
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-foreground-secondary mt-4 group-hover:text-foreground transition-colors">
            {language === "id" ? "Mulai" : "Start"}
            <ChevronRight className="w-3.5 h-3.5" />
          </span>
        </button>
      </div>

      {/* Terakhir dibuka */}
      {recent.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[10px] font-bold uppercase tracking-wide text-foreground-secondary">
              {language === "id" ? "Terakhir dibuka" : "Recently opened"}
            </p>
            <Link
              href="/split-bill/history"
              className="text-[11px] font-bold text-foreground-secondary hover:text-foreground transition-colors"
            >
              {language === "id" ? "Lihat semua" : "See all"}
            </Link>
          </div>
          <div className="flex flex-col gap-2">
            {recent.map((b) => (
              <Link
                key={b.id}
                href={`/split-bill/${b.id}`}
                className="glass flex items-start justify-between gap-3 rounded-xl px-3.5 py-2.5 hover:outline-1 hover:outline-foreground-muted transition-colors"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-foreground truncate">
                    {b.title || t.splitBill.title}
                  </span>
                  <span className="block text-[11px] text-foreground-secondary mt-0.5 truncate">
                    {formatRecentDate(b.updated_at, language)}
                  </span>
                </span>
                <span className="flex flex-col items-end gap-1 shrink-0 max-w-[55%] sm:max-w-none">
                  <MoneyValue
                    amount={Number(b.grand_total_amount) || 0}
                    currency={b.currency}
                    className="text-xs sm:text-sm font-semibold text-foreground text-right whitespace-nowrap max-w-full overflow-hidden text-ellipsis block"
                  />
                  <span className="flex items-center gap-1.5 justify-end flex-wrap">
                    {b.split_mode === "equal" && (
                      <span className="glass-soft text-[10px] font-bold rounded-full px-2 py-0.5 text-foreground-secondary">
                        {t.splitBill.equalSplit}
                      </span>
                    )}
                    <span
                      className={cn(
                        "text-[10px] px-2 py-0.5 rounded-full font-semibold border",
                        b.status === "balanced"
                          ? "bg-success-muted text-success border-success/20"
                          : "glass-soft text-foreground-secondary border-transparent",
                      )}
                    >
                      {b.status === "balanced" ? t.splitBill.balanced : t.splitBill.draft}
                    </span>
                    <ChevronRight className="w-4 h-4 text-border-strong/30" />
                  </span>
                </span>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
