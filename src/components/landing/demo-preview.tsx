"use client";

import React, { useState } from "react";
import { useLanguage } from "@/lib/i18n/language-context";
import { formatCurrency } from "@/lib/utils/currency";
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Eye,
  EyeOff,
  Wallet,
} from "lucide-react";
import {
  DEMO_CURRENCIES,
  DEMO_TRANSACTIONS,
  MOCK_TOTALS,
  getNativeWallets,
  type DemoCurrency,
} from "@/components/landing/landing-data";

export function DemoPreview() {
  const { language } = useLanguage();
  const [demoCurrency, setDemoCurrency] = useState<DemoCurrency>("IDR");
  const [isDemoPrivate, setIsDemoPrivate] = useState(false);

  const nativeWallets = getNativeWallets(language);
  const currentTotal = MOCK_TOTALS[demoCurrency];

  const formatMask = (val: string) => (isDemoPrivate ? "••••••••" : val);

  return (
    <div className="mt-12 w-full max-w-4xl rounded-2xl glass-soft overflow-hidden text-left flex flex-col animate-in fade-in zoom-in-95 duration-500">
      {/* Top Window Bar (No fake URL, clean controls) */}
      <div className="px-4 py-3 glass border-b flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <div className="w-3 h-3 rounded-full bg-destructive" />
          <div className="w-3 h-3 rounded-full bg-warning" />
          <div className="w-3 h-3 rounded-full bg-success" />
        </div>

        {/* Currency Pill Switcher */}
        <div className="flex items-center gap-2">
          <span className="text-[10px] uppercase font-bold tracking-wider text-foreground-secondary hidden xs:inline">
            {language === "id" ? "Pilih Valas:" : "Currency:"}
          </span>
          <div className="flex items-center p-0.5 glass-soft rounded-lg">
            {DEMO_CURRENCIES.map((curr) => (
              <button
                key={curr}
                type="button"
                onClick={() => setDemoCurrency(curr)}
                className={`px-3 py-1 rounded-md text-xs font-mono font-bold transition-all cursor-pointer ${
                  demoCurrency === curr
                    ? "glass text-foreground"
                    : "text-foreground-secondary hover:text-foreground"
                }`}
              >
                {curr}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Interactive Mockup Body */}
      <div className="p-4 sm:p-6 flex flex-col gap-6 glass-soft">
        {/* 1. Real BalanceSummary Card */}
        <div className="p-5 sm:p-6 rounded-2xl glass flex flex-col gap-4">
          {/* Header row with Privacy Toggle */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                {language === "id" ? "Total Saldo Kas" : "Net Cash Balance"}{" "}
                ({demoCurrency})
              </span>
              <button
                type="button"
                onClick={() => setIsDemoPrivate(!isDemoPrivate)}
                className="p-1 rounded-md text-foreground-secondary hover:text-foreground hover:glass-soft transition-colors cursor-pointer"
                title={
                  isDemoPrivate
                    ? "Tampilkan Saldo"
                    : "Sensor Saldo (Privasi)"
                }
              >
                {isDemoPrivate ? (
                  <EyeOff className="w-3.5 h-3.5" />
                ) : (
                  <Eye className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
            <div className="inline-flex items-center gap-1 text-xs font-semibold text-foreground">
              <span>
                {language === "id" ? "Semua Transaksi" : "All Transactions"}
              </span>
              <ArrowRight className="w-3.5 h-3.5" />
            </div>
          </div>

          {/* Big Balance Number */}
          <div className="flex flex-col gap-1">
            <h2 className="text-3xl sm:text-4xl font-extrabold font-mono tracking-tight tnum text-foreground">
              {formatMask(formatCurrency(currentTotal.total, demoCurrency))}
            </h2>
            {currentTotal.approx && (
              <span className="text-xs font-mono text-foreground-secondary tnum">
                {formatMask(currentTotal.approx)}
              </span>
            )}
          </div>

          {/* 2 Mini Cards (Income & Expense) */}
          <div className="grid grid-cols-2 gap-3 pt-3 border-t border-border">
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-foreground-secondary">
                <div className="w-4 h-4 rounded-full celestial-success-chip flex items-center justify-center">
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </div>
                <span>
                  {language === "id"
                    ? "Pemasukan Bulan Ini"
                    : "Monthly Income"}
                </span>
              </div>
              <span className="font-bold font-mono text-sm sm:text-base text-success tracking-tight tnum">
                +
                {formatMask(
                  formatCurrency(currentTotal.income, demoCurrency),
                )}
              </span>
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-foreground-secondary">
                <div className="w-4 h-4 rounded-full celestial-destructive-chip flex items-center justify-center">
                  <ArrowDownRight className="w-3.5 h-3.5" />
                </div>
                <span>
                  {language === "id"
                    ? "Pengeluaran Bulan Ini"
                    : "Monthly Expense"}
                </span>
              </div>
              <span className="font-bold font-mono text-sm sm:text-base text-destructive tracking-tight tnum">
                -
                {formatMask(
                  formatCurrency(currentTotal.expense, demoCurrency),
                )}
              </span>
            </div>
          </div>
        </div>

        {/* 2. Multi-Wallet Cards (Clean native balances, NO messy conversions) */}
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-foreground-secondary">
              {language === "id"
                ? "Daftar Akun & Dompet"
                : "Accounts & Wallets"}
            </span>
            <span className="text-xs font-semibold text-foreground-secondary">
              4 {language === "id" ? "Akun Aktif" : "Active"}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {nativeWallets.map((w, idx) => {
              const Icon = w.icon;
              return (
                <div
                  key={idx}
                  className="p-4 rounded-2xl glass flex flex-col justify-between gap-3 hover:glass-strong transition-all"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-xl glass-soft flex items-center justify-center text-foreground">
                        <Icon className="w-4 h-4" />
                      </div>
                      <span className="text-xs font-bold text-foreground">
                        {w.name}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-foreground-secondary">
                      {w.type}
                    </span>
                    <span className="text-sm font-mono font-bold text-foreground tnum">
                      {formatMask(w.balance)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 3. Recent Transactions Stream */}
        <div className="flex flex-col gap-2.5">
          <span className="text-xs font-bold uppercase tracking-wider text-foreground-secondary">
            {language === "id"
              ? "Transaksi Terbaru"
              : "Recent Transactions"}
          </span>
          <div className="flex flex-col gap-2">
            {DEMO_TRANSACTIONS.map((tx, idx) => (
              <div
                key={idx}
                className="p-3.5 rounded-xl glass flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                      tx.isIncome
                        ? "celestial-success-chip"
 : "celestial-destructive-chip"
                    }`}
                  >
                    {tx.isIncome ? (
                      <ArrowUpRight className="w-4 h-4" />
                    ) : (
                      <ArrowDownRight className="w-4 h-4" />
                    )}
                  </div>
                  <div className="flex flex-col min-w-0">
                    <span className="text-xs font-bold text-foreground truncate">
                      {tx.title}
                    </span>
                    <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
                      <span className="text-[11px] text-foreground-secondary truncate">
                        {tx.category}
                      </span>
                      <span className="glass-soft flex min-w-0 max-w-full items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary shrink-0">
                        <Wallet className="h-3 w-3 shrink-0" />
                        <span className="truncate max-w-[7rem]">{tx.account}</span>
                      </span>
                    </div>
                  </div>
                </div>
                <span
                  className={`text-xs sm:text-sm font-mono font-bold shrink-0 tnum ${
                    tx.isIncome ? "text-success" : "text-destructive"
                  }`}
                >
                  {formatMask(tx.amount)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
