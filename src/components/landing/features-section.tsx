"use client";

import React from "react";
import { useLanguage } from "@/lib/i18n/language-context";
import {
  CalendarCheck,
  EyeOff,
  FileSpreadsheet,
  Globe2,
  History,
  Scale,
  ScanLine,
  Target,
  TrendingUp,
} from "lucide-react";

export function FeaturesSection() {
  const { language } = useLanguage();

  return (
    <section className="py-16 sm:py-24 px-4 sm:px-6 glass border-y">
      <div className="max-w-5xl mx-auto flex flex-col gap-12 sm:gap-16">
        <div className="text-center flex flex-col gap-2.5 max-w-2xl mx-auto">
          <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-foreground">
            {language === "id"
              ? "Semua yang Anda Butuhkan untuk Mengelola Keuangan"
              : "Everything You Need to Master Your Finances"}
          </h2>
          <p className="text-xs sm:text-sm text-foreground-secondary leading-relaxed">
            {language === "id"
              ? "Platform pembukuan modern untuk likuiditas multi-valas, investasi saham, cicilan, dan otomasi kas terpadu."
              : "Modern financial ledger for multi-currency liquidity, stock portfolios, debt schedules, and automated cash flows."}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
          {/* 1. Multi-Valas & Live Forex */}
          <div className="p-5 rounded-2xl glass flex flex-col gap-2.5 hover:glass-strong transition-all">
            <div className="w-9 h-9 rounded-xl glass-soft flex items-center justify-center text-success shadow-xs">
              <Globe2 className="w-4.5 h-4.5" />
            </div>
            <h3 className="text-sm font-bold text-foreground">
              {language === "id"
                ? "Multi-Valas & Kurs Realtime"
                : "Multi-Currency & Live FX"}
            </h3>
            <p className="text-xs text-foreground-secondary leading-relaxed">
              {language === "id"
                ? "Catat IDR, USD, SGD dengan kurs pasar live dan konversi total aset otomatis."
                : "Track IDR, USD, SGD with live exchange rates and automatic net worth consolidation."}
            </p>
          </div>

          {/* 2. Investasi & Portofolio Saham */}
          <div className="p-5 rounded-2xl glass flex flex-col gap-2.5 hover:glass-strong transition-all">
            <div className="w-9 h-9 rounded-xl glass-soft flex items-center justify-center text-success shadow-xs">
              <TrendingUp className="w-4.5 h-4.5" />
            </div>
            <h3 className="text-sm font-bold text-foreground">
              {language === "id"
                ? "Portofolio Saham & Deposito"
                : "Stock Portfolio & Deposits"}
            </h3>
            <p className="text-xs text-foreground-secondary leading-relaxed">
              {language === "id"
                ? "Pantau saham IDX, harga beli rata-rata, cuan realized P&L, dan kas RDN terpadu."
                : "Track IDX equities, average cost base, realized P&L gains, and integrated brokerage cash."}
            </p>
          </div>

          {/* 3. Savings Goals */}
          <div className="p-5 rounded-2xl glass flex flex-col gap-2.5 hover:glass-strong transition-all">
            <div className="w-9 h-9 rounded-xl glass-soft flex items-center justify-center text-info shadow-xs">
              <Target className="w-4.5 h-4.5" />
            </div>
            <h3 className="text-sm font-bold text-foreground">
              {language === "id"
                ? "Target Tabungan"
                : "Milestone Savings Goals"}
            </h3>
            <p className="text-xs text-foreground-secondary leading-relaxed">
              {language === "id"
                ? "Celengan impian terukur dengan kalkulator target bulanan dan alokasi dompet sumber."
                : "Visual milestone targets with monthly contribution calculators and wallet allocations."}
            </p>
          </div>

          {/* 4. Tagihan Rutin & Due Center */}
          <div className="p-5 rounded-2xl glass flex flex-col gap-2.5 hover:glass-strong transition-all">
            <div className="w-9 h-9 rounded-xl glass-soft flex items-center justify-center text-info shadow-xs">
              <CalendarCheck className="w-4.5 h-4.5" />
            </div>
            <h3 className="text-sm font-bold text-foreground">
              {language === "id"
                ? "Tagihan Rutin & Due Center"
                : "Recurring Bills & Due Center"}
            </h3>
            <p className="text-xs text-foreground-secondary leading-relaxed">
              {language === "id"
                ? "Pusat jadwal jatuh tempo tagihan langganan, sewa, dan tombol bayar 1-klik."
                : "Unified obligations calendar for utilities, subscriptions, and 1-click settlement."}
            </p>
          </div>

          {/* 5. Hutang & Piutang */}
          <div className="p-5 rounded-2xl glass flex flex-col gap-2.5 hover:glass-strong transition-all">
            <div className="w-9 h-9 rounded-xl glass-soft flex items-center justify-center text-info shadow-xs">
              <Scale className="w-4.5 h-4.5" />
            </div>
            <h3 className="text-sm font-bold text-foreground">
              {language === "id"
                ? "Buku Hutang & Piutang"
                : "Debts & Receivables"}
            </h3>
            <p className="text-xs text-foreground-secondary leading-relaxed">
              {language === "id"
                ? "Catat pinjaman, tanggal jatuh tempo, dan riwayat cicilan pelunasan bertahap."
                : "Manage borrow and lend records with partial installment logs and due dates."}
            </p>
          </div>

          {/* 6. AI OCR & Pinned Fast Presets */}
          <div className="p-5 rounded-2xl glass flex flex-col gap-2.5 hover:glass-strong transition-all">
            <div className="w-9 h-9 rounded-xl glass-soft flex items-center justify-center text-primary shadow-xs">
              <ScanLine className="w-4.5 h-4.5" />
            </div>
            <h3 className="text-sm font-bold text-foreground">
              {language === "id"
                ? "Preset 1-Klik & Scan Struk AI"
                : "1-Tap Presets & AI Receipt OCR"}
            </h3>
            <p className="text-xs text-foreground-secondary leading-relaxed">
              {language === "id"
                ? "Catat cepat transaksi harian dari pinned preset dan scan struk otomatis tanpa ribet."
                : "1-tap frequent logging presets plus instant camera receipt scanning with itemized breakdown."}
            </p>
          </div>

          {/* 7. Universal Audit Trail */}
          <div className="p-5 rounded-2xl glass flex flex-col gap-2.5 hover:glass-strong transition-all">
            <div className="w-9 h-9 rounded-xl glass-soft flex items-center justify-center text-success shadow-xs">
              <History className="w-4.5 h-4.5" />
            </div>
            <h3 className="text-sm font-bold text-foreground">
              {language === "id"
                ? "Universal Audit Trail"
                : "Immutable Audit Trail"}
            </h3>
            <p className="text-xs text-foreground-secondary leading-relaxed">
              {language === "id"
                ? "Seluruh mutasi, edit, dan hapus data tercatat permanen di riwayat aktivitas."
                : "Every single balance mutation, update, and deletion is immutably logged in database."}
            </p>
          </div>

          {/* 8. Mode Privasi Sensor Saldo */}
          <div className="p-5 rounded-2xl glass flex flex-col gap-2.5 hover:glass-strong transition-all">
            <div className="w-9 h-9 rounded-xl glass-soft flex items-center justify-center text-destructive shadow-xs">
              <EyeOff className="w-4.5 h-4.5" />
            </div>
            <h3 className="text-sm font-bold text-foreground">
              {language === "id"
                ? "Mode Privasi Sensor Saldo"
                : "Masking Privacy Mode"}
            </h3>
            <p className="text-xs text-foreground-secondary leading-relaxed">
              {language === "id"
                ? "Satu klik cepat untuk menyamarkan seluruh angka saldo saat di tempat umum."
                : "Instantly blur all sensitive balance numbers with a single click in public spaces."}
            </p>
          </div>

          {/* 9. Laporan Keuangan & CSV */}
          <div className="p-5 rounded-2xl glass flex flex-col gap-2.5 hover:glass-strong transition-all">
            <div className="w-9 h-9 rounded-xl glass-soft flex items-center justify-center text-info shadow-xs">
              <FileSpreadsheet className="w-4.5 h-4.5" />
            </div>
            <h3 className="text-sm font-bold text-foreground">
              {language === "id"
                ? "Laporan & Ekspor CSV"
                : "Financial Reports & CSV"}
            </h3>
            <p className="text-xs text-foreground-secondary leading-relaxed">
              {language === "id"
                ? "Analisis rasio tabungan, grafik arus kas, dan unduh data ke format spreadsheet."
                : "Savings rate analysis, cash flow trends, and one-click spreadsheet data exports."}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
