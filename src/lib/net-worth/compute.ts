import { convertAmountSafe, type ForexRatesMap } from "@/lib/utils/currency";
import type { AssetPrice } from "@/lib/net-worth/prices";
import {
  computeAssetValuation,
  type GeneralizedAssetClass,
  type GeneralizedValuationMode,
} from "@/lib/investments/asset-math";

export interface NetWorthBreakdownItem {
  id: string;
  name: string;
  amountIdr: number;
  /** Native amount in original currency (for display transparency). */
  nativeAmount?: number;
  /** Original currency code. */
  nativeCurrency?: string;
  /** Modal value (IDR) - hanya untuk holding investasi. */
  costIdr?: number;
  /** (amountIdr - costIdr) / costIdr * 100 - null kalau cost tidak ada. */
  pnlPercent?: number | null;
  /** True when required FX rate was missing; amountIdr/costIdr excluded from totals. */
  rateMissing?: boolean;
}

export interface NetWorthComputation {
  totalAccountsIdr: number;
  totalStockHoldingsIdr: number;
  totalCryptoHoldingsIdr: number;
  totalEtfHoldingsIdr: number;
  totalMutualFundsIdr: number;
  totalBondsIdr: number;
  totalDepositsIdr: number;
  totalGoldIdr: number;
  totalOtherAssetsIdr: number;
  /** Total modal (IDR) per grup investasi, untuk menghitung P&L grup. */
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
  totalAssetsIdr: number;
  netWorthIdr: number;
  /** True when any item could not be converted due to missing FX rate. Totals exclude those items. */
  hasMissingRates?: boolean;
  missingRateCurrencies?: string[];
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

type QueryResult<T> = PromiseLike<{ data: T[] | null; error?: unknown }>;
type QueryChain<T> = {
  select: (columns: string) => QueryChain<T>;
  eq: (column: string, value: unknown) => QueryChain<T>;
  neq: (column: string, value: unknown) => QueryChain<T>;
  in: (column: string, values: unknown[]) => QueryChain<T>;
  gt: (column: string, value: unknown) => QueryChain<T>;
} & QueryResult<T>;

type AnyClient = { from: (table: string) => QueryChain<Record<string, unknown>> };

interface AccountRow {
  id: string;
  name?: string | null;
  current_balance?: number | string | null;
  currency?: string | null;
}

interface HoldingAccountRef {
  currency?: string | null;
}

interface StockRow {
  id: string;
  ticker?: string | null;
  currency?: string | null;
  total_cost?: number | string | null;
  lots?: number | string | null;
  total_shares?: number | string | null;
  account?: HoldingAccountRef | null;
}

interface CryptoRow {
  id: string;
  symbol?: string | null;
  quantity?: number | string | null;
  cost_basis?: number | string | null;
  price_currency?: string | null;
}

interface EtfRow {
  id: string;
  ticker?: string | null;
  currency?: string | null;
  quantity?: number | string | null;
  total_cost?: number | string | null;
  account?: HoldingAccountRef | null;
}

interface DebtRow {
  id: string;
  type?: string | null;
  counterparty_name?: string | null;
  remaining_amount?: number | string | null;
  currency?: string | null;
  status?: string | null;
}

interface GoalRow {
  id: string;
  name?: string | null;
  current_amount?: number | string | null;
  currency?: string | null;
}

interface InvestmentAssetRow {
  id: string;
  asset_class: GeneralizedAssetClass;
  name?: string | null;
  currency?: string | null;
  quantity?: number | string | null;
  cost_basis?: number | string | null;
  valuation_mode?: GeneralizedValuationMode | null;
  current_unit_price?: number | string | null;
  current_value?: number | string | null;
  price_updated_at?: string | null;
  principal_amount?: number | string | null;
}

export interface NetWorthRows {
  accounts: AccountRow[];
  stocks: StockRow[];
  crypto: CryptoRow[];
  etf: EtfRow[];
  investmentAssets: InvestmentAssetRow[];
  debts: DebtRow[];
  goals: GoalRow[];
}

/**
 * Fetch every holding row the computation reads (7 parallel slim queries).
 * Split from the pure computation so callers that need a second pass with
 * additional FX rates (missing-currency retry) don't re-run the queries.
 */
export async function fetchNetWorthRows(
  supabase: AnyClient,
  userId: string,
): Promise<NetWorthRows> {
  const [accountsRes, stocksRes, cryptoRes, etfRes, assetsRes, debtsRes, goalsRes] =
    await Promise.all([
      supabase
        .from("accounts")
        .select("id, name, current_balance, currency")
        .eq("user_id", userId)
        .eq("is_active", true),
      supabase
        .from("stock_holdings")
        .select("id, ticker, currency, total_cost, lots, total_shares, account:accounts(currency)")
        .eq("user_id", userId)
        .gt("total_cost", 0),
      supabase
        .from("crypto_holdings")
        .select("id, symbol, quantity, cost_basis, price_currency")
        .eq("user_id", userId)
        .gt("quantity", 0)
        .gt("cost_basis", 0),
      supabase
        .from("etf_holdings")
        .select("id, ticker, currency, quantity, total_cost, account:accounts(currency)")
        .eq("user_id", userId)
        .gt("total_cost", 0),
      supabase
        .from("investment_assets")
        .select("id, asset_class, name, currency, quantity, cost_basis, valuation_mode, current_unit_price, current_value, price_updated_at, principal_amount")
        .eq("user_id", userId)
        .neq("status", "closed"),
      supabase
        .from("debts")
        .select("id, type, counterparty_name, remaining_amount, currency, status")
        .eq("user_id", userId)
        .eq("status", "active"),
      supabase
        .from("savings_goals")
        .select("id, name, current_amount, currency")
        .eq("user_id", userId)
        .gt("current_amount", 0),
    ]);

  return {
    accounts: (accountsRes.data || []) as unknown as AccountRow[],
    stocks: (stocksRes.data || []) as unknown as StockRow[],
    crypto: (cryptoRes.data || []) as unknown as CryptoRow[],
    etf: (etfRes.data || []) as unknown as EtfRow[],
    investmentAssets: assetsRes.error ? [] : ((assetsRes.data || []) as unknown as InvestmentAssetRow[]),
    debts: (debtsRes.data || []) as unknown as DebtRow[],
    goals: (goalsRes.data || []) as unknown as GoalRow[],
  };
}

/**
 * Compute net worth for one user in IDR (canonical base).
 * Values in DB are stored in their own currency; conversion uses
 * the supplied rates (USD-base matrix). Works with both the
 * user-scoped client (RLS) and the service-role admin client
 * (cron) — admin callers must pass an explicit userId.
 */
export function computeNetWorthFromRows(
  rows: NetWorthRows,
  rates: ForexRatesMap,
  prices?: Map<string, AssetPrice>,
): NetWorthComputation {
  const missingRateCurrencies = new Set<string>();
  const toIdr = (amount: number, currency: string) => {
    const normalizedCurrency = currency || "IDR";
    const converted = convertAmountSafe(amount, normalizedCurrency, "IDR", rates);
    if (converted === null) {
      missingRateCurrencies.add(normalizedCurrency);
      return { value: 0, missing: true as const };
    }
    return { value: converted, missing: false as const };
  };

  const zeroConv = { value: 0, missing: false as const };

  const accountRows = rows.accounts;
  const accounts: NetWorthBreakdownItem[] = accountRows.map((a) => {
    const nativeCurrency = a.currency || "IDR";
    const nativeAmount = Number(a.current_balance) || 0;
    const converted = toIdr(nativeAmount, nativeCurrency);
    return {
      id: a.id,
      name: a.name || "Akun",
      amountIdr: converted.value,
      nativeAmount,
      nativeCurrency,
      rateMissing: converted.missing || undefined,
    };
  });
  const totalAccountsIdr = accounts.reduce((s, a) => s + (a.rateMissing ? 0 : a.amountIdr), 0);

  const pnlPercentOf = (amountIdr: number, costIdr: number): number | null =>
    costIdr > 0 ? ((amountIdr - costIdr) / costIdr) * 100 : null;

  const stockRows = rows.stocks;
  const stocks: NetWorthBreakdownItem[] = stockRows.map((h) => {
    const holdingCurrency = h.currency || h.account?.currency || "IDR";
    const costNative = Number(h.total_cost) || 0;
    const costConv = toIdr(costNative, holdingCurrency);
    const shares =
      Number(h.total_shares) || Number(h.lots || 0) * 100 || 0;
    const cached = prices?.get(`stock:${(h.ticker || "").toUpperCase()}`);
    const hasMarket = !!(cached && cached.price > 0 && shares > 0);
    const marketConv = hasMarket ? toIdr(shares * cached!.price, cached!.currency) : null;
    const amountConv = shares <= 0 ? zeroConv : (marketConv ?? costConv);
    const rateMissing = amountConv.missing || costConv.missing;
    return {
      id: h.id,
      name: h.ticker || "Saham",
      amountIdr: amountConv.value,
      nativeAmount: hasMarket ? shares * cached!.price : costNative,
      nativeCurrency: hasMarket ? cached!.currency : holdingCurrency,
      costIdr: costConv.value,
      pnlPercent: rateMissing ? null : pnlPercentOf(amountConv.value, costConv.value),
      rateMissing: rateMissing || undefined,
    };
  });
  const totalStockHoldingsIdr = stocks.reduce((s, x) => s + (x.rateMissing ? 0 : x.amountIdr), 0);
  const totalStockCostIdr = stocks.reduce((s, x) => s + (x.rateMissing ? 0 : (x.costIdr ?? 0)), 0);

  const cryptoRows = rows.crypto;
  const crypto: NetWorthBreakdownItem[] = cryptoRows.map((h) => {
    const holdingCurrency = h.price_currency || "IDR";
    const costNative = Number(h.cost_basis) || 0;
    const costConv = toIdr(costNative, holdingCurrency);
    const qty = Number(h.quantity) || 0;
    const cached = prices?.get(`crypto:${(h.symbol || "").toUpperCase()}`);
    const hasMarket = !!(cached && cached.price > 0 && qty > 0);
    const marketConv = hasMarket ? toIdr(qty * cached!.price, cached!.currency) : null;
    const amountConv = qty <= 0 ? zeroConv : (marketConv ?? costConv);
    const rateMissing = amountConv.missing || costConv.missing;
    return {
      id: h.id,
      name: h.symbol || "Kripto",
      amountIdr: amountConv.value,
      nativeAmount: hasMarket ? qty * cached!.price : costNative,
      nativeCurrency: hasMarket ? cached!.currency : holdingCurrency,
      costIdr: costConv.value,
      pnlPercent: rateMissing ? null : pnlPercentOf(amountConv.value, costConv.value),
      rateMissing: rateMissing || undefined,
    };
  });
  const totalCryptoHoldingsIdr = crypto.reduce((s, x) => s + (x.rateMissing ? 0 : x.amountIdr), 0);
  const totalCryptoCostIdr = crypto.reduce((s, x) => s + (x.rateMissing ? 0 : (x.costIdr ?? 0)), 0);

  const etfRows = rows.etf;
  const etf: NetWorthBreakdownItem[] = etfRows.map((h) => {
    const holdingCurrency = h.currency || h.account?.currency || "IDR";
    const costNative = Number(h.total_cost) || 0;
    const costConv = toIdr(costNative, holdingCurrency);
    const qty = Number(h.quantity) || 0;
    const cached = prices?.get(`etf:${(h.ticker || "").toUpperCase()}`);
    const hasMarket = !!(cached && cached.price > 0 && qty > 0);
    const marketConv = hasMarket ? toIdr(qty * cached!.price, cached!.currency) : null;
    const amountConv = qty <= 0 ? zeroConv : (marketConv ?? costConv);
    const rateMissing = amountConv.missing || costConv.missing;
    return {
      id: h.id,
      name: h.ticker || "ETF",
      amountIdr: amountConv.value,
      nativeAmount: hasMarket ? qty * cached!.price : costNative,
      nativeCurrency: hasMarket ? cached!.currency : holdingCurrency,
      costIdr: costConv.value,
      pnlPercent: rateMissing ? null : pnlPercentOf(amountConv.value, costConv.value),
      rateMissing: rateMissing || undefined,
    };
  });
  const totalEtfHoldingsIdr = etf.reduce((s, x) => s + (x.rateMissing ? 0 : x.amountIdr), 0);
  const totalEtfCostIdr = etf.reduce((s, x) => s + (x.rateMissing ? 0 : (x.costIdr ?? 0)), 0);

  const spotGoldQuote = prices?.get("commodity:XAU");
  const valuationCtx = {
    spotGoldUsdPerOz: spotGoldQuote?.price ?? null,
    spotGoldFetchedAt: spotGoldQuote?.fetchedAt ?? null,
    convertCurrency: (amount: number, from: string, to: string) =>
      convertAmountSafe(amount, from, to, rates),
  };

  const mutualFunds: NetWorthBreakdownItem[] = [];
  const bonds: NetWorthBreakdownItem[] = [];
  const deposits: NetWorthBreakdownItem[] = [];
  const gold: NetWorthBreakdownItem[] = [];
  const otherAssets: NetWorthBreakdownItem[] = [];

  for (const a of rows.investmentAssets) {
    const assetCurrency = a.currency || "IDR";
    const val = computeAssetValuation(
      {
        asset_class: a.asset_class,
        currency: assetCurrency,
        quantity: Number(a.quantity) || 0,
        cost_basis: Number(a.cost_basis) || 0,
        valuation_mode: (a.valuation_mode || "manual_value") as GeneralizedValuationMode,
        current_unit_price:
          a.current_unit_price !== null && a.current_unit_price !== undefined
            ? Number(a.current_unit_price)
            : null,
        current_value: Number(a.current_value) || 0,
        price_updated_at: a.price_updated_at ?? null,
        principal_amount:
          a.principal_amount !== null && a.principal_amount !== undefined
            ? Number(a.principal_amount)
            : null,
      },
      valuationCtx,
    );
    const amountConv = toIdr(val.marketValueNative, assetCurrency);
    const costConv = toIdr(val.costBasisNative, assetCurrency);
    const rateMissing = amountConv.missing || costConv.missing;
    const item: NetWorthBreakdownItem = {
      id: a.id,
      name: a.name || a.asset_class,
      amountIdr: amountConv.value,
      nativeAmount: val.marketValueNative,
      nativeCurrency: assetCurrency,
      costIdr: costConv.value,
      pnlPercent: rateMissing ? null : pnlPercentOf(amountConv.value, costConv.value),
      rateMissing: rateMissing || undefined,
    };
    if (a.asset_class === "mutual_fund") mutualFunds.push(item);
    else if (a.asset_class === "bond") bonds.push(item);
    else if (a.asset_class === "deposit") deposits.push(item);
    else if (a.asset_class === "gold") gold.push(item);
    else otherAssets.push(item);
  }

  const sumAmount = (arr: NetWorthBreakdownItem[]) =>
    arr.reduce((s, x) => s + (x.rateMissing ? 0 : x.amountIdr), 0);
  const sumCost = (arr: NetWorthBreakdownItem[]) =>
    arr.reduce((s, x) => s + (x.rateMissing ? 0 : (x.costIdr ?? 0)), 0);

  const totalMutualFundsIdr = sumAmount(mutualFunds);
  const totalMutualFundCostIdr = sumCost(mutualFunds);
  const totalBondsIdr = sumAmount(bonds);
  const totalBondCostIdr = sumCost(bonds);
  const totalDepositsIdr = sumAmount(deposits);
  const totalDepositCostIdr = sumCost(deposits);
  const totalGoldIdr = sumAmount(gold);
  const totalGoldCostIdr = sumCost(gold);
  const totalOtherAssetsIdr = sumAmount(otherAssets);
  const totalOtherAssetCostIdr = sumCost(otherAssets);

  const receivables: NetWorthBreakdownItem[] = [];
  const debts: NetWorthBreakdownItem[] = [];
  let totalReceivablesIdr = 0;
  let totalDebtsIdr = 0;
  const debtRows = rows.debts;
  for (const d of debtRows) {
    const nativeCurrency = d.currency || "IDR";
    const nativeAmount = Number(d.remaining_amount) || 0;
    const amt = toIdr(nativeAmount, nativeCurrency);
    const item: NetWorthBreakdownItem = {
      id: d.id,
      name: d.counterparty_name || "Pihak lain",
      amountIdr: amt.value,
      nativeAmount,
      nativeCurrency,
      rateMissing: amt.missing || undefined,
    };
    if (d.type === "receivable") {
      receivables.push(item);
      if (!amt.missing) totalReceivablesIdr += amt.value;
    } else {
      debts.push(item);
      if (!amt.missing) totalDebtsIdr += amt.value;
    }
  }

  const goalRows = rows.goals;
  const goals: NetWorthBreakdownItem[] = goalRows.map((g) => {
    const nativeCurrency = g.currency || "IDR";
    const nativeAmount = Number(g.current_amount) || 0;
    const converted = toIdr(nativeAmount, nativeCurrency);
    return {
      id: g.id,
      name: g.name || "Target",
      amountIdr: converted.value,
      nativeAmount,
      nativeCurrency,
      rateMissing: converted.missing || undefined,
    };
  });
  const totalSavingsGoalsIdr = goals.reduce((s, x) => s + (x.rateMissing ? 0 : x.amountIdr), 0);

  const totalAssetsIdr =
    totalAccountsIdr +
    totalStockHoldingsIdr +
    totalCryptoHoldingsIdr +
    totalEtfHoldingsIdr +
    totalMutualFundsIdr +
    totalBondsIdr +
    totalDepositsIdr +
    totalGoldIdr +
    totalOtherAssetsIdr +
    totalReceivablesIdr +
    totalSavingsGoalsIdr;
  const netWorthIdr = totalAssetsIdr - totalDebtsIdr;
  const missing = Array.from(missingRateCurrencies).sort();

  return {
    totalAccountsIdr,
    totalStockHoldingsIdr,
    totalCryptoHoldingsIdr,
    totalEtfHoldingsIdr,
    totalMutualFundsIdr,
    totalBondsIdr,
    totalDepositsIdr,
    totalGoldIdr,
    totalOtherAssetsIdr,
    totalStockCostIdr,
    totalCryptoCostIdr,
    totalEtfCostIdr,
    totalMutualFundCostIdr,
    totalBondCostIdr,
    totalDepositCostIdr,
    totalGoldCostIdr,
    totalOtherAssetCostIdr,
    totalReceivablesIdr,
    totalSavingsGoalsIdr,
    totalDebtsIdr,
    totalAssetsIdr,
    netWorthIdr,
    hasMissingRates: missing.length > 0 || undefined,
    missingRateCurrencies: missing.length > 0 ? missing : undefined,
    accounts,
    stocks,
    crypto,
    etf,
    mutualFunds,
    bonds,
    deposits,
    gold,
    otherAssets,
    receivables,
    debts,
    goals,
  };
}

/** Fetch-then-compute convenience wrapper (original public entry point). */
export async function computeNetWorthForUser(
  supabase: AnyClient,
  userId: string,
  rates: ForexRatesMap,
  prices?: Map<string, AssetPrice>,
): Promise<NetWorthComputation> {
  const rows = await fetchNetWorthRows(supabase, userId);
  return computeNetWorthFromRows(rows, rates, prices);
}
