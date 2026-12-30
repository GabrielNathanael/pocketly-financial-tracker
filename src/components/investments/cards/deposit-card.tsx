"use client";

import { HandCoins, Banknote } from "lucide-react";
import { MoneyWithConversion } from "@/components/ui/money-display";
import { useLanguage } from "@/lib/i18n/language-context";
import { usePreferredCurrency } from "@/lib/storage/preferred-currency";
import type { ForexRatesMap } from "@/lib/utils/currency";
import { formatDate } from "@/lib/utils/date";
import {
  estimateDepositInterest,
  getMaturityDaysLeft,
  type AssetValuationResult,
} from "@/lib/investments/asset-math";
import type { EnrichedInvestmentAsset } from "@/types/investments";
import { AssetCardShell } from "./asset-card-shell";

export function DepositCard({
  asset,
  valuation,
  rates,
  todayDate,
  onIncome,
  onSettle,
}: {
  asset: EnrichedInvestmentAsset;
  valuation: AssetValuationResult;
  rates?: ForexRatesMap;
  todayDate: string;
  onIncome: () => void;
  onSettle: () => void;
}) {
  const { t, language } = useLanguage();
  const g = t.investments.generalized;
  const isEn = language === "en";
  const displayCurrency = usePreferredCurrency();
  const currency = asset.currency || "IDR";
  const principal = Number(asset.principal_amount ?? asset.cost_basis) || 0;
  const daysLeft = getMaturityDaysLeft(asset.maturity_date, todayDate);
  const estimate =
    asset.start_date && asset.maturity_date
      ? estimateDepositInterest({
          principal,
          annualRatePct: Number(asset.interest_rate) || 0,
          taxRatePct: asset.tax_rate !== null ? Number(asset.tax_rate) : 20,
          startDate: asset.start_date,
          maturityDate: asset.maturity_date,
          asOfDate: todayDate,
        })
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
      assetClass="deposit"
      title={asset.name}
      subtitle={
        <>
          {asset.institution ? <span>{asset.institution}</span> : null}
          {asset.is_aro ? <span>ARO</span> : null}
          {asset.maturity_date ? <span>{formatDate(asset.maturity_date, isEn ? "MMM d, yyyy" : "d MMM yyyy", language)}</span> : null}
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
        { label: g.principal, value: money(principal) },
        {
          label: g.interestRate,
          value: `${Number(asset.interest_rate) || 0}%`,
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
          label: g.estInterestRunning,
          value: estimate ? money(estimate.netAccruedToDate) : "-",
          tone: "positive",
        },
      ]}
      actions={[
        { label: isEn ? "Interest" : "Bunga", onClick: onIncome, icon: <HandCoins className="h-3.5 w-3.5" /> },
        { label: g.settleDeposit, onClick: onSettle, icon: <Banknote className="h-3.5 w-3.5" /> },
      ]}
    />
  );
}
