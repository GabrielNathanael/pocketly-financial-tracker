"use client";

import { useMemo } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useLanguage } from "@/lib/i18n/language-context";
import type { ForexRatesMap } from "@/lib/utils/currency";
import type { GeneralizedAssetClass } from "@/lib/investments/asset-math";
import type { EnrichedInvestmentAsset } from "@/types/investments";
import { BondCard } from "./cards/bond-card";
import { DepositCard } from "./cards/deposit-card";
import { GoldCard } from "./cards/gold-card";
import { MutualFundCard } from "./cards/mutual-fund-card";
import { OtherAssetCard } from "./cards/other-asset-card";
import {
  GENERALIZED_CLASS_ORDER,
  valuationForAsset,
  type SpotGoldQuote,
} from "./generalized-utils";

export type HoldingsClassFilter =
  | "all"
  | "stock"
  | "crypto"
  | "etf"
  | GeneralizedAssetClass;

export function HoldingsFilterBar({
  filter,
  onFilterChange,
  search,
  onSearchChange,
}: {
  filter: HoldingsClassFilter;
  onFilterChange: (value: HoldingsClassFilter) => void;
  search: string;
  onSearchChange: (value: string) => void;
}) {
  const { t } = useLanguage();
  const g = t.investments.generalized;
  const i18n = t.investments;
  const options: Array<{ value: HoldingsClassFilter; label: string }> = [
    { value: "all", label: g.filterAll },
    { value: "stock", label: i18n.stock },
    { value: "crypto", label: i18n.cryptoAsset },
    { value: "etf", label: i18n.etf.title },
    { value: "mutual_fund", label: g.classes.mutual_fund },
    { value: "bond", label: g.classes.bond },
    { value: "deposit", label: g.classes.deposit },
    { value: "gold", label: g.classes.gold },
    { value: "other", label: g.classes.other },
  ];
  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      <Select value={filter} onValueChange={(value) => onFilterChange(value as HoldingsClassFilter)}>
        <SelectTrigger className="h-10 w-full text-xs font-bold sm:w-56" aria-label={g.filterAll}>
          <SelectValue placeholder={g.filterAll} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="relative w-full sm:flex-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground-secondary" />
        <Input
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={g.searchHoldings}
          className="w-full pl-9"
          aria-label={g.searchHoldings}
        />
      </div>
    </div>
  );
}

/** Flat list of generalized holding cards (no per-class section chrome). */
export function GeneralizedHoldingsSections({
  assets,
  spotGold,
  rates,
  todayDate,
  passiveByAsset,
  onTopUp,
  onSell,
  onIncome,
  onDepositAction,
  onRevalue,
}: {
  assets: EnrichedInvestmentAsset[];
  spotGold: SpotGoldQuote | null;
  rates?: ForexRatesMap;
  todayDate: string;
  totalPortfolioIdr: number;
  passiveByAsset: Map<string, number>;
  onTopUp: (asset: EnrichedInvestmentAsset) => void;
  onSell: (asset: EnrichedInvestmentAsset) => void;
  onIncome: (asset: EnrichedInvestmentAsset) => void;
  onDepositAction: (asset: EnrichedInvestmentAsset) => void;
  onRevalue: (asset: EnrichedInvestmentAsset) => void;
}) {
  const valuations = useMemo(() => {
    const map = new Map<string, ReturnType<typeof valuationForAsset>>();
    for (const asset of assets) {
      map.set(asset.id, valuationForAsset(asset, spotGold, rates));
    }
    return map;
  }, [assets, spotGold, rates]);

  const ordered = useMemo(() => {
    const rank = new Map(GENERALIZED_CLASS_ORDER.map((c, i) => [c, i]));
    return [...assets].sort((a, b) => (rank.get(a.asset_class as GeneralizedAssetClass) ?? 99) - (rank.get(b.asset_class as GeneralizedAssetClass) ?? 99));
  }, [assets]);

  if (ordered.length === 0) return null;

  return (
    <>
      {ordered.map((asset) => {
        const valuation = valuations.get(asset.id);
        if (!valuation) return null;
        const passive = passiveByAsset.get(asset.id) ?? null;
        const assetClass = asset.asset_class as GeneralizedAssetClass;
        if (assetClass === "mutual_fund") {
          return (
            <MutualFundCard
              key={asset.id}
              asset={asset}
              valuation={valuation}
              rates={rates}
              todayDate={todayDate}
              onTopUp={() => onTopUp(asset)}
              onSell={() => onSell(asset)}
              onIncome={() => onIncome(asset)}
              onRevalue={() => onRevalue(asset)}
            />
          );
        }
        if (assetClass === "bond") {
          return (
            <BondCard
              key={asset.id}
              asset={asset}
              valuation={valuation}
              rates={rates}
              todayDate={todayDate}
              passiveIncomeNative={passive}
              onTopUp={() => onTopUp(asset)}
              onSell={() => onSell(asset)}
              onIncome={() => onIncome(asset)}
              onRevalue={() => onRevalue(asset)}
            />
          );
        }
        if (assetClass === "deposit") {
          return (
            <DepositCard
              key={asset.id}
              asset={asset}
              valuation={valuation}
              rates={rates}
              todayDate={todayDate}
              onIncome={() => onIncome(asset)}
              onSettle={() => onDepositAction(asset)}
            />
          );
        }
        if (assetClass === "gold") {
          return (
            <GoldCard
              key={asset.id}
              asset={asset}
              valuation={valuation}
              rates={rates}
              todayDate={todayDate}
              onTopUp={() => onTopUp(asset)}
              onSell={() => onSell(asset)}
              onRevalue={() => onRevalue(asset)}
            />
          );
        }
        return (
          <OtherAssetCard
            key={asset.id}
            asset={asset}
            valuation={valuation}
            rates={rates}
            todayDate={todayDate}
            onTopUp={() => onTopUp(asset)}
            onSell={() => onSell(asset)}
            onIncome={() => onIncome(asset)}
            onRevalue={() => onRevalue(asset)}
          />
        );
      })}
    </>
  );
}
