import {
  computeAssetValuation,
  type AssetValuationResult,
  type GeneralizedAssetClass,
} from "@/lib/investments/asset-math";
import { convertAmountSafe, type ForexRatesMap } from "@/lib/utils/currency";
import type {
  EnrichedInvestmentAsset,
  EnrichedInvestmentAssetEvent,
} from "@/types/investments";

export interface SpotGoldQuote {
  price: number;
  currency: string;
  fetchedAt: string;
}

export function getSpotGold(
  prices: Array<{ kind: string; symbol: string; price: number; currency: string; fetchedAt: string }>,
): SpotGoldQuote | null {
  const quote = prices.find(
    (p) => p.kind === "commodity" && p.symbol.toUpperCase() === "XAU" && p.price > 0,
  );
  return quote ?? null;
}

export function valuationForAsset(
  asset: EnrichedInvestmentAsset,
  spot: SpotGoldQuote | null,
  rates?: ForexRatesMap,
): AssetValuationResult {
  return computeAssetValuation(
    {
      asset_class: asset.asset_class as GeneralizedAssetClass,
      currency: asset.currency || "IDR",
      quantity: Number(asset.quantity) || 0,
      cost_basis: Number(asset.cost_basis) || 0,
      valuation_mode: asset.valuation_mode,
      current_unit_price:
        asset.current_unit_price !== null ? Number(asset.current_unit_price) : null,
      current_value: Number(asset.current_value) || 0,
      price_updated_at: asset.price_updated_at,
      principal_amount:
        asset.principal_amount !== null ? Number(asset.principal_amount) : null,
    },
    {
      spotGoldUsdPerOz: spot && spot.currency === "USD" ? spot.price : null,
      spotGoldFetchedAt: spot?.fetchedAt ?? null,
      convertCurrency: (amount, from, to) =>
        from === to ? amount : convertAmountSafe(amount, from, to, rates),
    },
  );
}

export function toIdr(
  amount: number,
  currency: string,
  rates?: ForexRatesMap,
): number | null {
  return convertAmountSafe(amount, currency, "IDR", rates);
}

/** Sum of net income (native currency of each asset) grouped by asset id. */
export function passiveIncomeByAsset(
  events: EnrichedInvestmentAssetEvent[],
): Map<string, number> {
  const totals = new Map<string, number>();
  for (const event of events) {
    if (event.event_type !== "income") continue;
    const net = Number(event.net_amount) || 0;
    totals.set(event.asset_id, (totals.get(event.asset_id) ?? 0) + net);
  }
  return totals;
}

/**
 * Per-asset event labels. Generic event types (buy/sell/income/revalue/rollover)
 * mean different things across asset classes, so the trade book and detail UI
 * must not show trading-only wording (e.g. "Jual") for a deposit.
 */
export function getGeneralizedEventLabel(
  assetClass: GeneralizedAssetClass | string | null | undefined,
  eventType: string,
  isEn: boolean,
): string {
  const cls = (assetClass || "other") as GeneralizedAssetClass;
  const id: Record<GeneralizedAssetClass, Record<string, string>> = {
    deposit: {
      buy: "Penempatan",
      sell: "Pencairan",
      income: "Bunga",
      revalue: "Revaluasi",
      rollover: "Perpanjang",
    },
    mutual_fund: {
      buy: "Beli",
      sell: "Jual / Redeem",
      income: "Distribusi",
      revalue: "Update NAB",
      rollover: "Rollover",
    },
    bond: {
      buy: "Beli",
      sell: "Jual",
      income: "Kupon",
      revalue: "Update Harga",
      rollover: "Rollover",
    },
    gold: {
      buy: "Beli",
      sell: "Jual",
      income: "Pendapatan",
      revalue: "Update Harga",
      rollover: "Rollover",
    },
    other: {
      buy: "Tambah",
      sell: "Jual / Cair",
      income: "Pendapatan",
      revalue: "Update Nilai",
      rollover: "Rollover",
    },
  };
  const en: Record<GeneralizedAssetClass, Record<string, string>> = {
    deposit: {
      buy: "Placement",
      sell: "Withdrawal",
      income: "Interest",
      revalue: "Revalue",
      rollover: "Rollover",
    },
    mutual_fund: {
      buy: "Buy",
      sell: "Redeem",
      income: "Distribution",
      revalue: "Update NAV",
      rollover: "Rollover",
    },
    bond: {
      buy: "Buy",
      sell: "Sell",
      income: "Coupon",
      revalue: "Update Price",
      rollover: "Rollover",
    },
    gold: {
      buy: "Buy",
      sell: "Sell",
      income: "Income",
      revalue: "Update Price",
      rollover: "Rollover",
    },
    other: {
      buy: "Add",
      sell: "Sell / Withdraw",
      income: "Income",
      revalue: "Update Value",
      rollover: "Rollover",
    },
  };
  const dict = isEn ? en : id;
  return dict[cls]?.[eventType] ?? dict.other[eventType] ?? eventType;
}

/** True for assets where a "sell" is a market/trade disposal with meaningful P&L. */
export function isTradeLikeSellAsset(
  assetClass: GeneralizedAssetClass | string | null | undefined,
): boolean {
  const cls = (assetClass || "other") as GeneralizedAssetClass;
  return cls === "mutual_fund" || cls === "bond" || cls === "gold" || cls === "other";
}

/** Deposit settlement/rollover is not a trading sale. */
export function isDepositLikeAsset(
  assetClass: GeneralizedAssetClass | string | null | undefined,
): boolean {
  return assetClass === "deposit";
}

export const GENERALIZED_CLASS_ORDER: GeneralizedAssetClass[] = [
  "deposit",
  "mutual_fund",
  "bond",
  "gold",
  "other",
];

export const ALLOCATION_COLORS: Record<string, string> = {
  cash: "var(--token-chart-1)",
  stock: "var(--token-chart-2)",
  crypto: "var(--token-chart-3)",
  etf: "var(--token-chart-4)",
  mutual_fund: "var(--token-chart-5)",
  bond: "var(--token-chart-1)",
  deposit: "var(--token-chart-2)",
  gold: "var(--token-chart-3)",
  other: "var(--token-chart-4)",
};
