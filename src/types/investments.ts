import type {
  Account,
  CurrencyCode,
  InvestmentAsset,
  InvestmentAssetEvent,
} from "./database";

export type LegacyAssetClass = "stock" | "crypto" | "etf";
export type NewAssetClass = "mutual_fund" | "bond" | "deposit" | "gold" | "other";
export type AllAssetClass = LegacyAssetClass | NewAssetClass;

export type ValuationMode = "spot_auto" | "manual_unit" | "manual_value" | "par_value";
export type PayoutFrequency =
  | "monthly"
  | "quarterly"
  | "semiannual"
  | "annual"
  | "at_maturity";
export type InvestmentAssetStatus = "active" | "matured" | "closed";
export type InvestmentEventType = "buy" | "sell" | "income" | "revalue" | "rollover";

export interface LegacyInvestmentIncome {
  id: string;
  user_id: string;
  account_id: string | null;
  asset_kind: LegacyAssetClass;
  holding_id: string | null;
  symbol: string;
  amount: number;
  fee_amount?: number;
  currency: string;
  income_date: string;
  notes: string | null;
  transaction_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface EnrichedInvestmentAsset extends InvestmentAsset {
  account?: Account | null;
}

export interface EnrichedInvestmentAssetEvent extends InvestmentAssetEvent {
  account?: Account | null;
  asset?: InvestmentAsset | null;
}

/** One row in the unified holdings view across all 8 asset classes. */
export interface UnifiedHolding {
  key: string;
  assetClass: AllAssetClass;
  /** Legacy id (stock/crypto/etf holding) or investment_assets id. */
  id: string;
  title: string;
  subtitle: string | null;
  currency: string;
  /** Market value in native currency (null when FX/price unavailable). */
  marketValueNative: number | null;
  costNative: number;
  quantity: number;
  /** "live" | "manual" | "par" | "cost_fallback" — drives the valuation badge. */
  valuationSource: "spot_auto" | "manual" | "par" | "cost_fallback" | "live";
  stale: boolean;
  maturityDate: string | null;
  maturityDaysLeft: number | null;
}

/** One row in the unified activity (trade book) view across all 8 classes. */
export interface UnifiedActivity {
  key: string;
  assetClass: AllAssetClass;
  eventType: InvestmentEventType | "buy" | "sell";
  title: string;
  subtitle: string | null;
  currency: string;
  grossAmount: number;
  feeAmount: number;
  netAmount: number;
  realizedPnl: number;
  date: string;
  accountName: string | null;
  /** investment_asset_events id for generalized rows (legacy rows: null). */
  generalizedEventId: string | null;
  /** investment_assets id for generalized rows (legacy rows: null). */
  generalizedAssetId: string | null;
}

export interface MutualFundCatalogItem {
  code: string;
  name: string;
  type: "money_market" | "fixed_income" | "mixed" | "equity" | string;
  nav: number;
  navDate: string | null;
  currency: CurrencyCode;
}
