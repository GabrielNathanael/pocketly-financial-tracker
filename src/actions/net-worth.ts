"use server";

import { getCachedAuthClient } from "@/lib/supabase/auth-cache";
import { type ForexRatesMap } from "@/lib/utils/currency";
import type { CurrencyCode } from "@/lib/constants/currencies";
import { getUserRequiredFxCurrencies } from "@/lib/net-worth/currency-context";
import {
  fetchNetWorthRows,
  computeNetWorthFromRows,
  type NetWorthBreakdownItem,
} from "@/lib/net-worth/compute";
import { getAssetPrices } from "@/lib/net-worth/prices";
import { getLatestForexRatesMeta } from "@/actions/exchange-rate";

export interface NetWorthSummary {
  totalAccountsIdr: number;
  totalStockHoldingsIdr: number;
  totalCryptoHoldingsIdr: number;
  totalEtfHoldingsIdr: number;
  totalMutualFundsIdr: number;
  totalBondsIdr: number;
  totalDepositsIdr: number;
  totalGoldIdr: number;
  totalOtherAssetsIdr: number;
  totalStockCostIdr: number;
  totalCryptoCostIdr: number;
  totalEtfCostIdr: number;
  totalMutualFundCostIdr: number;
  totalBondCostIdr: number;
  totalDepositCostIdr: number;
  totalGoldCostIdr: number;
  totalOtherAssetCostIdr: number;
  totalReceivablesIdr: number;
  totalSavingsGoalsIdr: number;
  totalDebtsIdr: number;
  netWorthIdr: number;
  exchangeRate: number;
  rates: ForexRatesMap;
  ratesAsOf: string | null;
  latestPriceFetchedAt: string | null;
  accounts: NetWorthBreakdownItem[];
  stocks: NetWorthBreakdownItem[];
  crypto: NetWorthBreakdownItem[];
  etf: NetWorthBreakdownItem[];
  mutualFunds: NetWorthBreakdownItem[];
  bonds: NetWorthBreakdownItem[];
  deposits: NetWorthBreakdownItem[];
  gold: NetWorthBreakdownItem[];
  otherAssets: NetWorthBreakdownItem[];
  receivables: NetWorthBreakdownItem[];
  debts: NetWorthBreakdownItem[];
  goals: NetWorthBreakdownItem[];
}

export interface NetWorthSnapshotPoint {
  date: string;
  netWorthIdr: number;
  assetsIdr: number;
  liabilitiesIdr: number;
  rates: ForexRatesMap;
}

export async function getNetWorthData(
  _displayCurrency: CurrencyCode = "IDR",
): Promise<NetWorthSummary> {
  void _displayCurrency;
  const { supabase, user } = await getCachedAuthClient();
  if (!user) {
    const rates: ForexRatesMap = { USD: 1 };
    return {
      totalAccountsIdr: 0,
      totalStockHoldingsIdr: 0,
      totalCryptoHoldingsIdr: 0,
      totalEtfHoldingsIdr: 0,
      totalMutualFundsIdr: 0,
      totalBondsIdr: 0,
      totalDepositsIdr: 0,
      totalGoldIdr: 0,
      totalOtherAssetsIdr: 0,
      totalStockCostIdr: 0,
      totalCryptoCostIdr: 0,
      totalEtfCostIdr: 0,
      totalMutualFundCostIdr: 0,
      totalBondCostIdr: 0,
      totalDepositCostIdr: 0,
      totalGoldCostIdr: 0,
      totalOtherAssetCostIdr: 0,
      totalReceivablesIdr: 0,
      totalSavingsGoalsIdr: 0,
      totalDebtsIdr: 0,
      netWorthIdr: 0,
      exchangeRate: 0,
      rates,
      ratesAsOf: null,
      latestPriceFetchedAt: null,
      accounts: [],
      stocks: [],
      crypto: [],
      etf: [],
      mutualFunds: [],
      bonds: [],
      deposits: [],
      gold: [],
      otherAssets: [],
      receivables: [],
      debts: [],
      goals: [],
    };
  }

  const client = supabase as unknown as Parameters<typeof fetchNetWorthRows>[0];

  // Holding rows and required FX currencies are independent — fetch together.
  const [rows, requiredCurrencies] = await Promise.all([
    fetchNetWorthRows(client, user.id),
    getUserRequiredFxCurrencies(supabase, user.id),
  ]);

  // Prices filtered to the symbols in those rows (previously the whole
  // global asset_prices cache, up to 1000 rows), parallel with forex meta.
  const hasSpotGold = rows.investmentAssets.some(
    (a) => a.asset_class === "gold" && a.valuation_mode === "spot_auto",
  );
  const heldSymbols = Array.from(
    new Set(
      [
        ...rows.stocks.map((h) => String(h.ticker || "").toUpperCase()),
        ...rows.crypto.map((h) => String(h.symbol || "").toUpperCase()),
        ...rows.etf.map((h) => String(h.ticker || "").toUpperCase()),
        ...(hasSpotGold ? ["XAU"] : []),
      ].filter(Boolean),
    ),
  );
  const [prices, forexMetaInit] = await Promise.all([
    getAssetPrices(client as unknown as Parameters<typeof getAssetPrices>[0], heldSymbols),
    getLatestForexRatesMeta(requiredCurrencies),
  ]);
  let forexMeta = forexMetaInit;
  const latestPriceFetchedAt = Array.from(prices.values()).reduce<
    string | null
  >(
    (latest, p) =>
      !latest || p.fetchedAt > latest ? p.fetchedAt : latest,
    null,
  );
  let c = computeNetWorthFromRows(rows, forexMeta.rates, prices);
  const requestedCurrencies = new Set(requiredCurrencies);
  const missingCurrencies = (c.missingRateCurrencies ?? []).filter(
    (currency) =>
      (currency !== "USD" && !requestedCurrencies.has(currency)) ||
      (currency === "USD" && !requestedCurrencies.has("IDR")),
  );
  if (missingCurrencies.length > 0) {
    const additionalTargets = new Set(
      missingCurrencies.filter((currency) => currency !== "USD"),
    );
    additionalTargets.add("IDR");
    const additionalMeta = await getLatestForexRatesMeta(Array.from(additionalTargets));
    forexMeta = {
      ...additionalMeta,
      rates: { ...forexMeta.rates, ...additionalMeta.rates },
      asOf:
        forexMeta.asOf && additionalMeta.asOf
          ? forexMeta.asOf > additionalMeta.asOf
            ? forexMeta.asOf
            : additionalMeta.asOf
          : additionalMeta.asOf || forexMeta.asOf,
    };
    // Pure recompute with the completed rate set — no DB round-trips
    // (previously the full 6-query fetch ran a second time).
    c = computeNetWorthFromRows(rows, forexMeta.rates, prices);
  }
  const { rates, asOf } = forexMeta;

  return {
    totalAccountsIdr: c.totalAccountsIdr,
    totalStockHoldingsIdr: c.totalStockHoldingsIdr,
    totalCryptoHoldingsIdr: c.totalCryptoHoldingsIdr,
    totalEtfHoldingsIdr: c.totalEtfHoldingsIdr,
    totalMutualFundsIdr: c.totalMutualFundsIdr,
    totalBondsIdr: c.totalBondsIdr,
    totalDepositsIdr: c.totalDepositsIdr,
    totalGoldIdr: c.totalGoldIdr,
    totalOtherAssetsIdr: c.totalOtherAssetsIdr,
    totalStockCostIdr: c.totalStockCostIdr,
    totalCryptoCostIdr: c.totalCryptoCostIdr,
    totalEtfCostIdr: c.totalEtfCostIdr,
    totalMutualFundCostIdr: c.totalMutualFundCostIdr,
    totalBondCostIdr: c.totalBondCostIdr,
    totalDepositCostIdr: c.totalDepositCostIdr,
    totalGoldCostIdr: c.totalGoldCostIdr,
    totalOtherAssetCostIdr: c.totalOtherAssetCostIdr,
    totalReceivablesIdr: c.totalReceivablesIdr,
    totalSavingsGoalsIdr: c.totalSavingsGoalsIdr,
    totalDebtsIdr: c.totalDebtsIdr,
    netWorthIdr: c.netWorthIdr,
    exchangeRate: rates.IDR || 0,
    rates,
    ratesAsOf: asOf,
    latestPriceFetchedAt: latestPriceFetchedAt,
    accounts: c.accounts,
    stocks: c.stocks,
    crypto: c.crypto,
    etf: c.etf,
    mutualFunds: c.mutualFunds,
    bonds: c.bonds,
    deposits: c.deposits,
    gold: c.gold,
    otherAssets: c.otherAssets,
    receivables: c.receivables,
    debts: c.debts,
    goals: c.goals,
  };
}

export async function getNetWorthSnapshots(): Promise<NetWorthSnapshotPoint[]> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return [];
  const { data, error } = await (supabase as unknown as { from: (table: "net_worth_snapshots") => { select: (q: string) => { eq: (c: string, v: string) => { order: (c: string, o: { ascending: boolean }) => { limit: (n: number) => Promise<{ data: Array<Record<string, unknown>> | null; error: unknown }> } } } } }).from("net_worth_snapshots")
    .select("snapshot_date, net_worth_idr, total_assets_idr, total_liabilities_idr, rates")
    .eq("user_id", user.id)
    .order("snapshot_date", { ascending: true })
    .limit(730);

  if (error || !data) return [];
  return (data as Array<Record<string, unknown>>).map((r) => ({
    date: String(r.snapshot_date).substring(0, 10),
    netWorthIdr: Number(r.net_worth_idr) || 0,
    assetsIdr: Number(r.total_assets_idr) || 0,
    liabilitiesIdr: Number(r.total_liabilities_idr) || 0,
    rates: (r.rates as ForexRatesMap) || { USD: 1 },
  }));
}
