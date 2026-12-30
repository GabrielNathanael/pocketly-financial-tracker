"use client";

import { PencilLine, Plus, ArrowUpRight, HandCoins } from "lucide-react";
import { MoneyWithConversion } from "@/components/ui/money-display";
import { useLanguage } from "@/lib/i18n/language-context";
import { usePreferredCurrency } from "@/lib/storage/preferred-currency";
import type { ForexRatesMap } from "@/lib/utils/currency";
import type { AssetValuationResult } from "@/lib/investments/asset-math";
import type { EnrichedInvestmentAsset } from "@/types/investments";
import { AssetCardShell } from "./asset-card-shell";

function fmtQty(value: number): string {
  return Number.isFinite(value)
    ? value.toLocaleString("id-ID", { maximumFractionDigits: 4 })
    : "—";
}

export function MutualFundCard({
  asset,
  valuation,
  rates,
  onTopUp,
  onSell,
  onIncome,
  onRevalue,
}: {
  asset: EnrichedInvestmentAsset;
  valuation: AssetValuationResult;
  rates?: ForexRatesMap;
  todayDate: string;
  onTopUp: () => void;
  onSell: () => void;
  onIncome: () => void;
  onRevalue: () => void;
}) {
  const { t, language } = useLanguage();
  const g = t.investments.generalized;
  const isEn = language === "en";
  const displayCurrency = usePreferredCurrency();
  const currency = asset.currency || "IDR";
  const pnl = valuation.unrealizedPnlNative;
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
      assetClass="mutual_fund"
      title={asset.name}
      subtitle={
        <>
          {asset.institution ? <span>{asset.institution}</span> : null}
          {subTypeLabel ? <span>{subTypeLabel}</span> : null}
        </>
      }
      badge={
        <span className="glass-soft max-w-full truncate rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary">
          {asset.account?.name ? `${asset.account.name} (${asset.currency || "IDR"})` : (isEn ? "No account" : "Tanpa akun")}
        </span>
      }
      headerValue={money(valuation.marketValueNative)}
      pnlLabel={valuation.unrealizedPnlPct !== null ? "P&L" : undefined}
      pnlValue={
        valuation.unrealizedPnlPct !== null ? (
          <span className={pnl >= 0 ? "font-mono text-success" : "font-mono text-destructive"}>
            {valuation.unrealizedPnlPct >= 0 ? "+" : ""}
            {valuation.unrealizedPnlPct.toFixed(2)}%
          </span>
        ) : undefined
      }
      metrics={[
        { label: g.quantity, value: fmtQty(Number(asset.quantity) || 0) },
        {
          label: g.nav,
          value: (
            <span className="inline-flex items-center gap-1">
              {asset.current_unit_price ? money(Number(asset.current_unit_price)) : "-"}
              <button type="button" onClick={onRevalue} title={g.updateNav} aria-label={g.updateNav} className="inline-flex shrink-0 text-foreground-secondary/60 hover:text-foreground"><PencilLine className="h-3 w-3" /></button>
            </span>
          ),
        },
        { label: t.investments.capitalLabel, value: money(Number(asset.cost_basis) || 0) },
        {
          label: g.unrealizedPnl,
          value: money(pnl),
          tone: pnl >= 0 ? "positive" : "negative",
        },
      ]}
      actions={[
        { label: g.topUp, onClick: onTopUp, icon: <Plus className="h-3.5 w-3.5" /> },
        { label: g.sell, onClick: onSell, icon: <ArrowUpRight className="h-3.5 w-3.5" /> },
        { label: isEn ? "Distribution" : "Distribusi", onClick: onIncome, icon: <HandCoins className="h-3.5 w-3.5" /> },
      ]}
    />
  );
}

