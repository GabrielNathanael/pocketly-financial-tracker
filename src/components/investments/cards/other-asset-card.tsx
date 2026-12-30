"use client";

import { PencilLine, Plus, ArrowUpRight, HandCoins } from "lucide-react";
import { MoneyWithConversion } from "@/components/ui/money-display";
import { useLanguage } from "@/lib/i18n/language-context";
import { usePreferredCurrency } from "@/lib/storage/preferred-currency";
import type { ForexRatesMap } from "@/lib/utils/currency";
import { formatInstantInTimeZone } from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import type { AssetValuationResult } from "@/lib/investments/asset-math";
import type { EnrichedInvestmentAsset } from "@/types/investments";
import { AssetCardShell } from "./asset-card-shell";

export function OtherAssetCard({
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
  const timeZone = useTimeZone();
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
      assetClass="other"
      title={asset.name}
      subtitle={
        <>
          {subTypeLabel ? <span>{subTypeLabel}</span> : null}
        </>
      }
      badge={
        <span className="glass-soft max-w-full truncate rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary">
          {asset.account?.name ? `${asset.account.name} (${asset.currency || "IDR"})` : (isEn ? "No account" : "Tanpa akun")}
        </span>
      }
      headerValue={money(valuation.marketValueNative)}
      pnlLabel={
        valuation.unrealizedPnlPct !== null && Number(asset.cost_basis) > 0 ? "P&L" : undefined
      }
      pnlValue={
        valuation.unrealizedPnlPct !== null && Number(asset.cost_basis) > 0 ? (
          <span className={pnl >= 0 ? "font-mono text-success" : "font-mono text-destructive"}>
            {valuation.unrealizedPnlPct >= 0 ? "+" : ""}
            {valuation.unrealizedPnlPct.toFixed(2)}%
          </span>
        ) : undefined
      }
      metrics={[
        { label: t.investments.capitalLabel, value: money(Number(asset.cost_basis) || 0) },
        { label: g.currentValue, value: (<span className="inline-flex items-center gap-1">{money(valuation.marketValueNative)}<button type="button" onClick={onRevalue} title={g.updateValue} aria-label={g.updateValue} className="inline-flex shrink-0 text-foreground-secondary/60 hover:text-foreground"><PencilLine className="h-3 w-3" /></button></span>) },
        {
          label: g.unrealizedPnl,
          value: money(pnl),
          tone: pnl >= 0 ? "positive" : "negative",
        },
        {
          label: isEn ? "Last updated" : "Terakhir diperbarui",
          value: asset.price_updated_at ? formatInstantInTimeZone(asset.price_updated_at, timeZone, { day: "numeric", month: "short", year: "numeric" }, language === "en" ? "en-US" : "id-ID") : "-",
        },
      ]}
      actions={[
        { label: g.topUp, onClick: onTopUp, icon: <Plus className="h-3.5 w-3.5" /> },
        { label: g.sell, onClick: onSell, icon: <ArrowUpRight className="h-3.5 w-3.5" /> },
        { label: isEn ? "Return" : "Hasil", onClick: onIncome, icon: <HandCoins className="h-3.5 w-3.5" /> },
      ]}
    />
  );
}
