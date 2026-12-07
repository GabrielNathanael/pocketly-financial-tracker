"use server";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { type ForexRatesMap } from "@/lib/utils/currency";
import type { CurrencyCode } from "@/lib/constants/currencies";
import { getUserRequiredFxCurrencies } from "@/lib/net-worth/currency-context";
import { computeNetWorthForUser, type NetWorthBreakdownItem } from "@/lib/net-worth/compute";
import { getAssetPrices } from "@/lib/net-worth/prices";
import { getLatestForexRatesMeta } from "@/actions/exchange-rate";

export interface NetWorthSummary {
  totalAccountsIdr: number;
  totalStockHoldingsIdr: number;
  totalCryptoHoldingsIdr: number;
  totalEtfHoldingsIdr: number;
  totalStockCostIdr: number;
  totalCryptoCostIdr: number;
  totalEtfCostIdr: number;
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
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError) throw new Error(`Gagal memeriksa sesi pengguna: ${authError.message}`);
  if (!user) {
    const rates: ForexRatesMap = { USD: 1 };
    return {
      totalAccountsIdr: 0,
      totalStockHoldingsIdr: 0,
      totalCryptoHoldingsIdr: 0,
      totalEtfHoldingsIdr: 0,
      totalStockCostIdr: 0,
      totalCryptoCostIdr: 0,
      totalEtfCostIdr: 0,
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
      receivables: [],
      debts: [],
      goals: [],
    };
  }

  const prices = await getAssetPrices(
    supabase as unknown as Parameters<typeof getAssetPrices>[0],
  );
  const requiredCurrencies = await getUserRequiredFxCurrencies(
    supabase,
    user.id,
  );
  let forexMeta = await getLatestForexRatesMeta(requiredCurrencies);
  const latestPriceFetchedAt = Array.from(prices.values()).reduce<
    string | null
  >(
    (latest, p) =>
      !latest || p.fetchedAt > latest ? p.fetchedAt : latest,
    null,
  );
  let c = await computeNetWorthForUser(
    supabase as unknown as Parameters<typeof computeNetWorthForUser>[0],
    user.id,
    forexMeta.rates,
    prices,
  );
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
    c = await computeNetWorthForUser(
      supabase as unknown as Parameters<typeof computeNetWorthForUser>[0],
      user.id,
      forexMeta.rates,
      prices,
    );
  }
  const { rates, asOf } = forexMeta;

  return {
    totalAccountsIdr: c.totalAccountsIdr,
    totalStockHoldingsIdr: c.totalStockHoldingsIdr,
    totalCryptoHoldingsIdr: c.totalCryptoHoldingsIdr,
    totalEtfHoldingsIdr: c.totalEtfHoldingsIdr,
    totalStockCostIdr: c.totalStockCostIdr,
    totalCryptoCostIdr: c.totalCryptoCostIdr,
    totalEtfCostIdr: c.totalEtfCostIdr,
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
    receivables: c.receivables,
    debts: c.debts,
    goals: c.goals,
  };
}

export async function getNetWorthSnapshots(): Promise<NetWorthSnapshotPoint[]> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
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
