"use client";

import { PencilLine, Plus, ArrowUpRight, HandCoins } from "lucide-react";
import { MoneyWithConversion } from "@/components/ui/money-display";
import { useLanguage } from "@/lib/i18n/language-context";
import { usePreferredCurrency } from "@/lib/storage/preferred-currency";
import type { ForexRatesMap } from "@/lib/utils/currency";
import { formatDate } from "@/lib/utils/date";
import {
  estimateBondCoupon,
  getMaturityDaysLeft,
  type AssetValuationResult,
} from "@/lib/investments/asset-math";
import type { EnrichedInvestmentAsset } from "@/types/investments";
import { AssetCardShell } from "./asset-card-shell";

export function BondCard({
  asset,
  valuation,
  rates,
  todayDate,
  passiveIncomeNative,
  onTopUp,
  onSell,
  onIncome,
  onRevalue,
}: {
  asset: EnrichedInvestmentAsset;
  valuation: AssetValuationResult;
  rates?: ForexRatesMap;
  todayDate: string;
  passiveIncomeNative?: number | null;
  onTopUp: () => void;
  onSell: () => void;
  onIncome: () => void;
  onRevalue: () => void;
}) {
  const { t, language } = useLanguage();
  const g = t.investments.generalized;
  const displayCurrency = usePreferredCurrency();
  const isEn = language === "en";
  const currency = asset.currency || "IDR";
  const par = Number(asset.principal_amount ?? asset.quantity) || 0;
  const coupon = estimateBondCoupon({
    faceValue: par,
    couponRatePct: Number(asset.interest_rate) || 0,
    taxRatePct: asset.tax_rate !== null ? Number(asset.tax_rate) : 10,
    payoutFrequency: asset.payout_frequency,
    startDate: asset.start_date,
    maturityDate: asset.maturity_date,
  });
  const daysLeft = getMaturityDaysLeft(asset.maturity_date, todayDate);
  const subTypeLabel = asset.sub_type
    ? (g.subTypes as Record<string, string>)[asset.sub_type] || asset.sub_type.replace(/_/g, " ").replace(/\b\w/g, (m) => m.toUpperCase())
    : null;

  const money = (amount: number) => (
    <MoneyWithConversion
      amount={amount}
      currency={currency}
      displayCurrency={displayCurrency}
      rates={rates}
      className="items-end text-right"
      amountClassName="text-[11px] font-bold"
      approxClassName="text-[9px]"
    />
  );

  return (
    <AssetCardShell
      assetClass="bond"
      title={asset.name}
      subtitle={
        <>
          {asset.institution ? <span>{asset.institution}</span> : null}
          {subTypeLabel ? <span>{subTypeLabel}</span> : null}
          {asset.maturity_date ? (
            <span>{formatDate(asset.maturity_date, isEn ? "MMM d, yyyy" : "d MMM yyyy", language)}</span>
          ) : null}
        </>
      }
      badge={
        <div className="flex flex-wrap items-center justify-end gap-1">
          <span className="glass-soft max-w-full truncate rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary">
            {asset.account?.name ? `${asset.account.name} (${asset.currency || "IDR"})` : (isEn ? "No account" : "Tanpa akun")}
          </span>
          {daysLeft !== null && daysLeft <= 30 ? (
            <span className="inline-flex items-center rounded-full celestial-warning-chip px-2 py-0.5 text-[10px] font-bold">{g.badgeMaturity}</span>
          ) : null}
        </div>
      }
      headerValue={money(valuation.marketValueNative)}
      metrics={[
        { label: g.bondPar, value: money(par) },
        {
          label: asset.valuation_mode === "par_value"
            ? (isEn ? "Valuation" : "Valuasi")
            : (isEn ? "Market price" : "Harga pasar"),
          value: (
            <span className="inline-flex items-center gap-1">
              {asset.valuation_mode === "par_value"
                ? "100% (par)"
                : `${Number(asset.current_unit_price ?? 100).toLocaleString("id-ID", { maximumFractionDigits: 2 })}%`}
              <button type="button" onClick={onRevalue} title={g.updatePrice} aria-label={g.updatePrice} className="inline-flex shrink-0 text-foreground-secondary/60 hover:text-foreground"><PencilLine className="h-3 w-3" /></button>
            </span>
          ),
        },
        {
          label: g.bondCouponPerPeriod,
          value: money(coupon.netPerPeriod),
        },
        {
          label: isEn ? "Time left" : "Sisa waktu",
          value:
            daysLeft === null
              ? "-"
              : daysLeft < 0
                ? g.attentionOverdue.replace("{days}", String(Math.abs(daysLeft)))
                : daysLeft === 0
                  ? g.maturityToday
                  : g.maturityInDays.replace("{days}", String(daysLeft)),
          tone: daysLeft !== null && daysLeft <= 30 ? "negative" : "neutral",
        },
        {
          label: g.couponReceived,
          value: passiveIncomeNative != null ? money(passiveIncomeNative) : "-",
          tone: "positive",
        },
      ]}
      actions={[
        { label: g.topUp, onClick: onTopUp, icon: <Plus className="h-3.5 w-3.5" /> },
        { label: g.sell, onClick: onSell, icon: <ArrowUpRight className="h-3.5 w-3.5" /> },
        { label: isEn ? "Coupon" : "Kupon", onClick: onIncome, icon: <HandCoins className="h-3.5 w-3.5" /> },
      ]}
    />
  );
}
