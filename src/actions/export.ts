"use server";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getAssetPrices, type AssetPrice } from "@/lib/net-worth/prices";
import { getLatestForexRatesAdmin } from "@/lib/net-worth/forex";
import {
  convertAmountSafe,
  type ForexRatesMap,
} from "@/lib/utils/currency";
import type { CurrencyCode } from "@/types/database";
import { buildTransactionTags } from "@/lib/tags/tag-utils";

export type ExportSection =
  | "transactions"
  | "accounts"
  | "debts"
  | "budgets"
  | "categories"
  | "transfers"
  | "stockHoldings"
  | "stockTrades"
  | "cryptoHoldings"
  | "cryptoTrades"
  | "etfHoldings"
  | "etfTrades";
export type ExportFormat = "csv" | "json";

// Catatan: file "use server" hanya boleh mengexport fungsi async (dan tipe),
// jadi konstanta ini tidak boleh di-export.
/** Data yang bisa dipilih per format. */
const EXPORT_SECTIONS: Record<ExportFormat, ExportSection[]> = {
  csv: [
    "transactions",
    "accounts",
    "debts",
    "transfers",
    "stockHoldings",
    "stockTrades",
    "cryptoHoldings",
    "cryptoTrades",
    "etfHoldings",
    "etfTrades",
  ],
  json: [
    "transactions",
    "accounts",
    "debts",
    "budgets",
    "categories",
    "transfers",
    "stockHoldings",
    "stockTrades",
    "cryptoHoldings",
    "cryptoTrades",
    "etfHoldings",
    "etfTrades",
  ],
};

export interface ExportOptions {
  format: ExportFormat;
  /** Data yang diexport. Default: semua yang didukung format tersebut. */
  sections?: ExportSection[];
  /** Batas bawah (inklusif), ISO timestamp lengkap. */
  rangeStart?: string;
  /** Batas atas (EKSKLUSIF), ISO timestamp lengkap: awal hari setelah tanggal akhir. */
  rangeEnd?: string;
}

export interface ExportResult {
  csvTransactions: string | null;
  csvAccounts: string | null;
  csvDebts: string | null;
  csvTransfers: string | null;
  csvStockHoldings: string | null;
  csvStockTrades: string | null;
  csvCryptoHoldings: string | null;
  csvCryptoTrades: string | null;
  csvEtfHoldings: string | null;
  csvEtfTrades: string | null;
  jsonData: string | null;
  /** True when any converted/base amount could not be computed because a required FX rate was missing. */
  hasMissingRates?: boolean;
}

function parseBound(value?: string): string | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    throw new Error("Invalid date range");
  }
  return d.toISOString();
}

function csvCell(value: string | null | undefined): string {
  return `"${(value ?? "").replace(/"/g, '""')}"`;
}

/** Blank for null/undefined so CSV cells don't show "null" or "NaN". */
function numCell(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "";
  return String(value);
}

function pctCell(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "";
  return value.toFixed(2);
}

interface HoldingValuation {
  marketPrice: number | null;
  marketPriceCurrency: string | null;
  marketValueIdr: number | null;
  unrealizedPnlIdr: number | null;
  unrealizedPnlPercent: number | null;
  priceFetchedAt: string | null;
  valuationSource: "market" | "cost";
}

/**
 * Value one holding with the cached market price. The price cache is written
 * by the daily cron / manual refresh — export never calls an external API.
 * When no cached price exists we keep the fields empty instead of pretending
 * the cost basis is a market value.
 */
function valueHolding(
  prices: Map<string, AssetPrice>,
  rates: ForexRatesMap | undefined,
  kind: "stock" | "crypto" | "etf",
  symbol: string,
  quantity: number,
  cost: number,
  costCurrency: string,
  conv: (
    amount: number,
    fromCurrency: string,
    toCurrency: string,
  ) => number | null = (amount, from, to) => convertAmountSafe(amount, from, to, rates),
): HoldingValuation {
  const empty: HoldingValuation = {
    marketPrice: null,
    marketPriceCurrency: null,
    marketValueIdr: null,
    unrealizedPnlIdr: null,
    unrealizedPnlPercent: null,
    priceFetchedAt: null,
    valuationSource: "cost",
  };

  const cached = prices.get(`${kind}:${(symbol || "").toUpperCase()}`);
  if (!cached || cached.price <= 0 || quantity <= 0) return empty;

  const costIdr = conv(
    cost || 0,
    costCurrency || "IDR",
    "IDR",
  );
  const marketValueIdr = conv(
    quantity * cached.price,
    cached.currency || "IDR",
    "IDR",
  );
  const pnl =
    marketValueIdr !== null && costIdr !== null ? marketValueIdr - costIdr : null;

  return {
    marketPrice: cached.price,
    marketPriceCurrency: cached.currency || "IDR",
    marketValueIdr,
    unrealizedPnlIdr: pnl,
    unrealizedPnlPercent:
      pnl !== null && costIdr !== null && costIdr > 0 ? (pnl / costIdr) * 100 : null,
    priceFetchedAt: cached.fetchedAt || null,
    valuationSource: "market",
  };
}

export async function exportAllFinancialData(
  options: ExportOptions,
): Promise<ExportResult> {
  const { format } = options;
  const supported = EXPORT_SECTIONS[format];
  const requested = options.sections?.length ? options.sections : supported;
  const sections = requested.filter((s) => supported.includes(s));

  if (sections.length === 0) {
    throw new Error("No data selected");
  }

  const rangeStart = parseBound(options.rangeStart);
  const rangeEnd = parseBound(options.rangeEnd);
  if (rangeStart && rangeEnd && rangeStart >= rangeEnd) {
    throw new Error("Invalid date range");
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Unauthorized");
  }

  // Hanya query tabel yang dipilih.
  const skipped = Promise.resolve({ data: [] as unknown[], error: null as null });

  let txQuery: any = null;
  if (sections.includes("transactions")) {
    txQuery = supabase
      .from("transactions")
      .select("*, account:accounts(name), category:categories(name)")
      .eq("user_id", user.id)
      .order("transaction_date", { ascending: false });

    // Rentang setengah terbuka: [rangeStart, rangeEnd).
    // Jangan pakai .lte() dengan tanggal saja: "2026-09-30" dibaca sebagai
    // 2026-09-30 00:00 sehingga semua transaksi tanggal 30 ikut terpotong.
    if (rangeStart) txQuery = txQuery.gte("transaction_date", rangeStart);
    if (rangeEnd) txQuery = txQuery.lt("transaction_date", rangeEnd);
  }

  const stockTradesQuery = sections.includes("stockTrades")
    ? (() => {
        let q = supabase
          .from("stock_trades")
          .select("*, account:accounts(name)")
          .eq("user_id", user.id)
          .order("trade_date", { ascending: false });
        if (rangeStart) q = q.gte("trade_date", rangeStart);
        if (rangeEnd) q = q.lt("trade_date", rangeEnd);
        return q;
      })()
    : null;

  const cryptoTradesQuery = sections.includes("cryptoTrades")
    ? (() => {
        let q = supabase
          .from("crypto_trades")
          .select("*, account:accounts(name)")
          .eq("user_id", user.id)
          .order("trade_date", { ascending: false });
        if (rangeStart) q = q.gte("trade_date", rangeStart);
        if (rangeEnd) q = q.lt("trade_date", rangeEnd);
        return q;
      })()
    : null;

  const etfTradesQuery = sections.includes("etfTrades")
    ? (() => {
        let q = supabase
          .from("etf_trades")
          .select("*, account:accounts(name)")
          .eq("user_id", user.id)
          .order("trade_date", { ascending: false });
        if (rangeStart) q = q.gte("trade_date", rangeStart);
        if (rangeEnd) q = q.lt("trade_date", rangeEnd);
        return q;
      })()
    : null;

  let transferQuery: any = null;
  if (sections.includes("transfers")) {
    transferQuery = supabase
      .from("transfers")
      .select(
        "*, from_account:accounts!transfers_from_account_id_fkey(name), to_account:accounts!transfers_to_account_id_fkey(name)",
      )
      .eq("user_id", user.id)
      .order("transfer_date", { ascending: false });
    if (rangeStart) transferQuery = transferQuery.gte("transfer_date", rangeStart);
    if (rangeEnd) transferQuery = transferQuery.lt("transfer_date", rangeEnd);
  }

  const [txsRes, accsRes, debtsRes, budgetsRes, catsRes] = await Promise.all([
    txQuery ?? skipped,
    sections.includes("accounts")
      ? supabase
          .from("accounts")
          .select("*")
          .eq("user_id", user.id)
          .order("created_at", { ascending: true })
      : skipped,
    sections.includes("debts")
      ? supabase
          .from("debts")
          .select("*, payments:debt_payments(*)")
          .eq("user_id", user.id)
          .order("created_at", { ascending: false })
      : skipped,
    sections.includes("budgets")
      ? supabase.from("budgets").select("*, category:categories(name)").eq("user_id", user.id)
      : skipped,
    sections.includes("categories")
      ? supabase.from("categories").select("*").eq("user_id", user.id)
      : skipped,
  ]);

  const [
    transfersRes,
    stockHoldingsRes,
    stockTradesRes,
    cryptoHoldingsRes,
    cryptoTradesRes,
    etfHoldingsRes,
    etfTradesRes,
  ] = await Promise.all([
    transferQuery ?? skipped,
    sections.includes("stockHoldings")
      ? supabase
          .from("stock_holdings")
          .select("*, account:accounts(name, currency)")
          .eq("user_id", user.id)
          .order("ticker", { ascending: true })
      : skipped,
    stockTradesQuery ?? skipped,
    sections.includes("cryptoHoldings")
      ? supabase
          .from("crypto_holdings")
          .select("*, account:accounts(name)")
          .eq("user_id", user.id)
          .order("symbol", { ascending: true })
      : skipped,
    cryptoTradesQuery ?? skipped,
    sections.includes("etfHoldings")
      ? supabase
          .from("etf_holdings")
          .select("*, account:accounts(name, currency)")
          .eq("user_id", user.id)
          .order("ticker", { ascending: true })
      : skipped,
    etfTradesQuery ?? skipped,
  ]);

  // Jangan diam-diam mengexport file kosong kalau query gagal.
  for (const res of [
    txsRes,
    accsRes,
    debtsRes,
    budgetsRes,
    catsRes,
    transfersRes,
    stockHoldingsRes,
    stockTradesRes,
    cryptoHoldingsRes,
    cryptoTradesRes,
    etfHoldingsRes,
    etfTradesRes,
  ]) {
    if (res.error) {
      throw new Error(`Export failed: ${res.error.message}`);
    }
  }

  const transactions = (txsRes.data || []) as any[];
  const accounts = (accsRes.data || []) as any[];
  const debts = (debtsRes.data || []) as any[];
  const budgets = (budgetsRes.data || []) as any[];
  const categories = (catsRes.data || []) as any[];
  const transfers = (transfersRes.data || []) as any[];
  const stockHoldings = (stockHoldingsRes.data || []) as any[];
  const stockTrades = (stockTradesRes.data || []) as any[];
  const cryptoHoldings = (cryptoHoldingsRes.data || []) as any[];
  const cryptoTrades = (cryptoTradesRes.data || []) as any[];
  const etfHoldings = (etfHoldingsRes.data || []) as any[];
  const etfTrades = (etfTradesRes.data || []) as any[];

  // FX rates/meta for converted amounts and valuation. Canonical export base is IDR.
  const baseCurrency: CurrencyCode = "IDR";
  const needsValuation = sections.some(
    (s) =>
      s === "stockHoldings" || s === "cryptoHoldings" || s === "etfHoldings",
  );
  // Prices filtered to symbols in the holdings already fetched above
  // (previously the whole global price cache, up to 1000 rows).
  const heldSymbols = Array.from(
    new Set(
      [
        ...stockHoldings.map((h: any) => String(h.ticker || "").toUpperCase()),
        ...cryptoHoldings.map((h: any) => String(h.symbol || "").toUpperCase()),
        ...etfHoldings.map((h: any) => String(h.ticker || "").toUpperCase()),
      ].filter(Boolean),
    ),
  );
  const [prices, rates, fxMetaRes] = await Promise.all([
    needsValuation ? getAssetPrices(supabase as never, heldSymbols) : Promise.resolve(new Map<string, AssetPrice>()),
    getLatestForexRatesAdmin(supabase as never),
    supabase
      .from("exchange_rates")
      .select("fetched_at, as_of, source")
      .eq("base_currency", "USD")
      .order("fetched_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const fxMetaRow = (fxMetaRes as any)?.data;
  const rateAsOf = (fxMetaRow?.as_of || fxMetaRow?.fetched_at || null) as string | null;
  const rateSource = (fxMetaRow?.source || null) as string | null;
  let hasMissingRates = false;
  const trackConv = (
    amount: number,
    fromCurrency: string,
    toCurrency: string,
    _rates: ForexRatesMap = rates,
  ): number | null => {
    const converted = convertAmountSafe(amount, fromCurrency, toCurrency, _rates);
    if (converted === null) hasMissingRates = true;
    return converted;
  };

  const result: ExportResult = {
    csvTransactions: null,
    csvAccounts: null,
    csvDebts: null,
    csvTransfers: null,
    csvStockHoldings: null,
    csvStockTrades: null,
    csvCryptoHoldings: null,
    csvCryptoTrades: null,
    csvEtfHoldings: null,
    csvEtfTrades: null,
    jsonData: null,
  };

  if (format === "csv") {
    if (sections.includes("transactions")) {
      let csv =
        `ID,Date,Type,Amount_Original,Currency_Original,Amount_Converted,Converted_Currency,Exchange_Rate_To_Base,Rate_As_Of,Rate_Source,Account,Category,Description,Tags,Created_At\n`;
      for (const t of transactions) {
        const originalCurrency = String(t.currency || baseCurrency).toUpperCase();
        const amountOriginal = Number(t.amount) || 0;
        const amountConverted = trackConv(amountOriginal, originalCurrency, baseCurrency, rates);
        const rateToBase = trackConv(1, originalCurrency, baseCurrency, rates);
        csv += `${t.id},${t.transaction_date},${t.type},${numCell(amountOriginal)},${csvCell(originalCurrency)},${numCell(amountConverted)},${csvCell(baseCurrency)},${numCell(rateToBase)},${csvCell(rateAsOf)},${csvCell(rateSource)},${csvCell(t.account?.name)},${csvCell(t.category?.name)},${csvCell(t.description)},${csvCell(buildTransactionTags(t.description, t.tags ?? []).join("; "))},${t.created_at}\n`;
      }
      result.csvTransactions = csv;
    }

    if (sections.includes("accounts")) {
      let csv =
        "ID,Name,Type,Currency_Original,Current_Balance_Original,Initial_Balance_Original,Current_Balance_Base,Initial_Balance_Base,Base_Currency,Exchange_Rate_To_Base,Rate_As_Of,Rate_Source,Is_Active\n";
      for (const a of accounts) {
        const currency = String(a.currency || baseCurrency).toUpperCase();
        const current = Number(a.current_balance) || 0;
        const initial = Number(a.initial_balance) || 0;
        const currentBase = trackConv(current, currency, baseCurrency, rates);
        const initialBase = trackConv(initial, currency, baseCurrency, rates);
        const rateToBase = trackConv(1, currency, baseCurrency, rates);
        csv += `${a.id},${csvCell(a.name)},${a.type},${csvCell(currency)},${numCell(current)},${numCell(initial)},${numCell(currentBase)},${numCell(initialBase)},${csvCell(baseCurrency)},${numCell(rateToBase)},${csvCell(rateAsOf)},${csvCell(rateSource)},${a.is_active}\n`;
      }
      result.csvAccounts = csv;
    }

    if (sections.includes("debts")) {
      let csv =
        "ID,Counterparty,Type,Principal_Amount_Original,Remaining_Amount_Original,Currency_Original,Principal_Amount_Base,Remaining_Amount_Base,Base_Currency,Exchange_Rate_To_Base,Rate_As_Of,Rate_Source,Status,Due_Date,Notes\n";
      for (const d of debts) {
        const currency = String(d.currency || baseCurrency).toUpperCase();
        const principal = Number(d.initial_amount) || 0;
        const remaining = Number(d.remaining_amount) || 0;
        const principalBase = trackConv(principal, currency, baseCurrency, rates);
        const remainingBase = trackConv(remaining, currency, baseCurrency, rates);
        const rateToBase = trackConv(1, currency, baseCurrency, rates);
        csv += `${d.id},${csvCell(d.counterparty_name)},${d.type},${numCell(principal)},${numCell(remaining)},${csvCell(currency)},${numCell(principalBase)},${numCell(remainingBase)},${csvCell(baseCurrency)},${numCell(rateToBase)},${csvCell(rateAsOf)},${csvCell(rateSource)},${d.status},${d.due_date || ""},${csvCell(d.notes)}\n`;
      }
      result.csvDebts = csv;
    }

    if (sections.includes("transfers")) {
      let csv =
        `ID,Transfer_Date,From_Account,To_Account,Amount_Original,From_Currency,To_Currency,Amount_Converted_Base,Base_Currency,Exchange_Rate_Used,Exchange_Rate_As_Of,Rate_Source,Fee_Amount,Fee_Mode,Net_Amount,Description\n`;
      for (const transfer of transfers) {
        const fromCurrency = String(transfer.from_currency || baseCurrency).toUpperCase();
        const amountOriginal = Number(transfer.amount) || 0;
        const amountConvertedBase = trackConv(amountOriginal, fromCurrency, baseCurrency, rates);
        csv += `${transfer.id},${transfer.transfer_date},${csvCell(transfer.from_account?.name)},${csvCell(transfer.to_account?.name)},${numCell(amountOriginal)},${csvCell(fromCurrency)},${csvCell(String(transfer.to_currency || "").toUpperCase())},${numCell(amountConvertedBase)},${csvCell(baseCurrency)},${numCell(Number(transfer.exchange_rate_used) || null)},${csvCell(transfer.exchange_rate_as_of || rateAsOf)},${csvCell(transfer.exchange_rate_source || rateSource)},${numCell(Number(transfer.fee_amount) || 0)},${csvCell(transfer.fee_mode)},${numCell(Number(transfer.net_amount) || 0)},${csvCell(transfer.description)}\n`;
      }
      result.csvTransfers = csv;
    }

    if (sections.includes("stockHoldings")) {
      let csv =
        "ID,Ticker,Account,Settlement_Currency,Lots,Total_Shares,Total_Cost_Original,Average_Buy_Price,Market_Price,Market_Price_Currency,Market_Value_Base,Unrealized_PnL_Base,Unrealized_PnL_Pct,Base_Currency,Exchange_Rate_To_Base,Rate_As_Of,Rate_Source,Price_Fetched_At,Valuation_Source,Notes,Created_At,Updated_At\n";
      for (const holding of stockHoldings) {
        const shares =
          Number(holding.total_shares) || Number(holding.lots || 0) * 100 || 0;
        const settlementCurrency = String(holding.currency || holding.account?.currency || baseCurrency).toUpperCase();
        const v = valueHolding(
          prices,
          rates,
          "stock",
          holding.ticker || "",
          shares,
          Number(holding.total_cost) || 0,
          settlementCurrency,
          trackConv,
        );
        const rateToBase = trackConv(1, settlementCurrency, baseCurrency, rates);
        csv += `${holding.id},${holding.ticker},${csvCell(holding.account?.name)},${csvCell(settlementCurrency)},${holding.lots},${holding.total_shares},${holding.total_cost},${holding.avg_buy_price},${numCell(v.marketPrice)},${csvCell(v.marketPriceCurrency)},${numCell(v.marketValueIdr)},${numCell(v.unrealizedPnlIdr)},${pctCell(v.unrealizedPnlPercent)},${csvCell(baseCurrency)},${numCell(rateToBase)},${csvCell(rateAsOf)},${csvCell(rateSource)},${csvCell(v.priceFetchedAt)},${v.valuationSource},${csvCell(holding.notes)},${holding.created_at},${holding.updated_at}\n`;
      }
      result.csvStockHoldings = csv;
    }

    if (sections.includes("stockTrades")) {
      let csv =
        `ID,Trade_Date,Ticker,Type,Account,Settlement_Currency,Lots,Shares,Price_Per_Share,Net_Amount_Original,Net_Amount_Base,Base_Currency,Exchange_Rate_To_Base,Rate_As_Of,Rate_Source,Buy_Cost,Realized_PnL,Stamp_Duty,Notes\n`;
      for (const trade of stockTrades) {
        const settlementCurrency = String(trade.currency || trade.account?.currency || "IDR").toUpperCase();
        const netOriginal = Number(trade.net_amount) || 0;
        const netBase = trackConv(netOriginal, settlementCurrency, baseCurrency, rates);
        const rateToBase = trackConv(1, settlementCurrency, baseCurrency, rates);
        csv += `${trade.id},${trade.trade_date},${trade.ticker},${trade.type},${csvCell(trade.account?.name)},${csvCell(settlementCurrency)},${trade.lots},${trade.shares},${trade.price_per_share},${numCell(netOriginal)},${numCell(netBase)},${csvCell(baseCurrency)},${numCell(rateToBase)},${csvCell(rateAsOf)},${csvCell(rateSource)},${trade.buy_cost},${trade.realized_pnl},${trade.stamp_duty},${csvCell(trade.notes)}\n`;
      }
      result.csvStockTrades = csv;
    }

    if (sections.includes("cryptoHoldings")) {
      let csv =
        "ID,Symbol,Name,Account,Settlement_Currency,Quantity,Cost_Basis_Original,Average_Buy_Price,Manual_Price,Price_Currency,Market_Price,Market_Price_Currency,Market_Value_Base,Unrealized_PnL_Base,Unrealized_PnL_Pct,Base_Currency,Exchange_Rate_To_Base,Rate_As_Of,Rate_Source,Price_Fetched_At,Valuation_Source,Notes,Created_At,Updated_At\n";
      for (const holding of cryptoHoldings) {
        const settlementCurrency = String(holding.price_currency || baseCurrency).toUpperCase();
        const v = valueHolding(
          prices,
          rates,
          "crypto",
          holding.symbol || "",
          Number(holding.quantity) || 0,
          Number(holding.cost_basis) || 0,
          settlementCurrency,
          trackConv,
        );
        const rateToBase = trackConv(1, settlementCurrency, baseCurrency, rates);
        csv += `${holding.id},${holding.symbol},${csvCell(holding.name)},${csvCell(holding.account?.name)},${csvCell(settlementCurrency)},${holding.quantity},${holding.cost_basis},${holding.average_buy_price},${holding.manual_price},${holding.price_currency},${numCell(v.marketPrice)},${csvCell(v.marketPriceCurrency)},${numCell(v.marketValueIdr)},${numCell(v.unrealizedPnlIdr)},${pctCell(v.unrealizedPnlPercent)},${csvCell(baseCurrency)},${numCell(rateToBase)},${csvCell(rateAsOf)},${csvCell(rateSource)},${csvCell(v.priceFetchedAt)},${v.valuationSource},${csvCell(holding.notes)},${holding.created_at},${holding.updated_at}\n`;
      }
      result.csvCryptoHoldings = csv;
    }

    if (sections.includes("cryptoTrades")) {
      let csv =
        "ID,Trade_Date,Symbol,Type,Account,Settlement_Currency,Quantity,Gross_Amount_Original,Fee_Amount_Original,Fee_Currency,Price_Per_Unit,Gross_Amount_Base,Base_Currency,Exchange_Rate_To_Base,Rate_As_Of,Rate_Source,Cost_Basis,Realized_PnL,Notes\n";
      for (const trade of cryptoTrades) {
        const settlementCurrency = String(trade.currency || trade.fee_currency || baseCurrency).toUpperCase();
        const grossOriginal = Number(trade.gross_amount) || 0;
        const grossBase = trackConv(grossOriginal, settlementCurrency, baseCurrency, rates);
        const rateToBase = trackConv(1, settlementCurrency, baseCurrency, rates);
        csv += `${trade.id},${trade.trade_date},${trade.symbol},${trade.type},${csvCell(trade.account?.name)},${csvCell(settlementCurrency)},${trade.quantity},${numCell(grossOriginal)},${numCell(Number(trade.fee_amount) || 0)},${csvCell(String(trade.fee_currency || settlementCurrency).toUpperCase())},${trade.price_per_unit},${numCell(grossBase)},${csvCell(baseCurrency)},${numCell(rateToBase)},${csvCell(rateAsOf)},${csvCell(rateSource)},${trade.cost_basis},${trade.realized_pnl},${csvCell(trade.notes)}\n`;
      }
      result.csvCryptoTrades = csv;
    }

    if (sections.includes("etfHoldings")) {
      let csv =
        "ID,Ticker,Account,Settlement_Currency,Quantity,Total_Cost_Original,Average_Buy_Price,Broker,Market_Price,Market_Price_Currency,Market_Value_Base,Unrealized_PnL_Base,Unrealized_PnL_Pct,Base_Currency,Exchange_Rate_To_Base,Rate_As_Of,Rate_Source,Price_Fetched_At,Valuation_Source,Notes,Created_At,Updated_At\n";
      for (const holding of etfHoldings) {
        const settlementCurrency = String(holding.currency || holding.account?.currency || baseCurrency).toUpperCase();
        const v = valueHolding(
          prices,
          rates,
          "etf",
          holding.ticker || "",
          Number(holding.quantity) || 0,
          Number(holding.total_cost) || 0,
          settlementCurrency,
          trackConv,
        );
        const rateToBase = trackConv(1, settlementCurrency, baseCurrency, rates);
        csv += `${holding.id},${holding.ticker},${csvCell(holding.account?.name)},${csvCell(settlementCurrency)},${holding.quantity},${holding.total_cost},${holding.avg_buy_price},${csvCell(holding.broker_name)},${numCell(v.marketPrice)},${csvCell(v.marketPriceCurrency)},${numCell(v.marketValueIdr)},${numCell(v.unrealizedPnlIdr)},${pctCell(v.unrealizedPnlPercent)},${csvCell(baseCurrency)},${numCell(rateToBase)},${csvCell(rateAsOf)},${csvCell(rateSource)},${csvCell(v.priceFetchedAt)},${v.valuationSource},${csvCell(holding.notes)},${holding.created_at},${holding.updated_at}\n`;
      }
      result.csvEtfHoldings = csv;
    }

    if (sections.includes("etfTrades")) {
      let csv =
        "ID,Trade_Date,Ticker,Type,Account,Settlement_Currency,Quantity,Price_Per_Unit,Gross_Amount_Original,Fee_Amount_Original,Gross_Amount_Base,Base_Currency,Exchange_Rate_To_Base,Rate_As_Of,Rate_Source,Buy_Cost,Realized_PnL,Notes\n";
      for (const trade of etfTrades) {
        const settlementCurrency = String(trade.currency || trade.account?.currency || baseCurrency).toUpperCase();
        const grossOriginal = Number(trade.gross_amount) || 0;
        const grossBase = trackConv(grossOriginal, settlementCurrency, baseCurrency, rates);
        const rateToBase = trackConv(1, settlementCurrency, baseCurrency, rates);
        csv += `${trade.id},${trade.trade_date},${trade.ticker},${trade.type},${csvCell(trade.account?.name)},${csvCell(settlementCurrency)},${trade.quantity},${trade.price_per_unit},${numCell(grossOriginal)},${numCell(Number(trade.fee_amount) || 0)},${numCell(grossBase)},${csvCell(baseCurrency)},${numCell(rateToBase)},${csvCell(rateAsOf)},${csvCell(rateSource)},${trade.buy_cost},${trade.realized_pnl},${csvCell(trade.notes)}\n`;
      }
      result.csvEtfTrades = csv;
    }
  } else {
    const rateMeta = {
      baseCurrency,
      rateAsOf,
      rateSource,
      rateBasis: "latest_available" as const,
      rateBasisNote:
        "Normalized/base amounts use the latest available FX rates at export time, not historical per-transaction rates. These are export-normalization fields, not historical native truth. Rows with missing FX rates have null converted amounts and are flagged via hasMissingRates.",
      rates,
    };
    const exportWarnings = [
      "Normalized/base amounts use the latest available FX rates at export time, not historical per-transaction rates. They are export-normalization fields, not historical native truth.",
      ...(hasMissingRates ? ["Some rows have missing FX rates; converted/base amounts for those rows are null and flagged via hasMissingRates."] : []),
    ];
    const withMoney = (amount: number, currency: string) => {
      const c = String(currency || baseCurrency).toUpperCase();
      return {
        amountOriginal: amount,
        currencyOriginal: c,
        amountConverted: trackConv(amount, c, baseCurrency, rates),
        convertedCurrency: baseCurrency,
        exchangeRateToBase: trackConv(1, c, baseCurrency, rates),
        rateAsOf,
        rateSource,
      };
    };

    const payload: Record<string, unknown> = {
      exportedAt: new Date().toISOString(),
      userEmail: user.email,
      ...rateMeta,
      hasMissingRates,
      warnings: exportWarnings,
      filters: { rangeStart: rangeStart ?? null, rangeEnd: rangeEnd ?? null },
      includes: sections,
    };

    const enrichHoldings = (
      rows: any[],
      kind: "stock" | "crypto" | "etf",
      getSymbol: (h: any) => string,
      getQuantity: (h: any) => number,
      getCost: (h: any) => number,
      getCostCurrency: (h: any) => string,
    ) =>
      rows.map((h) => {
        const settlementCurrency = String(getCostCurrency(h) || baseCurrency).toUpperCase();
        const cost = getCost(h);
        const v = valueHolding(
          prices,
          rates,
          kind,
          getSymbol(h),
          getQuantity(h),
          cost,
          settlementCurrency,
          trackConv,
        );
        return {
          ...h,
          settlementCurrency,
          costOriginal: cost,
          costBase: trackConv(cost, settlementCurrency, baseCurrency, rates),
          baseCurrency,
          exchangeRateToBase: trackConv(1, settlementCurrency, baseCurrency, rates),
          rateAsOf,
          rateSource,
          marketPrice: v.marketPrice,
          marketPriceCurrency: v.marketPriceCurrency,
          marketValueBase: v.marketValueIdr,
          unrealizedPnlBase: v.unrealizedPnlIdr,
          unrealizedPnlPercent: v.unrealizedPnlPercent,
          priceFetchedAt: v.priceFetchedAt,
          valuationSource: v.valuationSource,
        };
      });

    if (sections.includes("accounts")) payload.accounts = accounts.map((a: any) => {
      const c = String(a.currency || baseCurrency).toUpperCase();
      return {
        ...a,
        currencyOriginal: c,
        currentBalanceOriginal: Number(a.current_balance) || 0,
        currentBalanceBase: trackConv(Number(a.current_balance) || 0, c, baseCurrency, rates),
        initialBalanceOriginal: Number(a.initial_balance) || 0,
        initialBalanceBase: trackConv(Number(a.initial_balance) || 0, c, baseCurrency, rates),
        baseCurrency,
        exchangeRateToBase: trackConv(1, c, baseCurrency, rates),
        rateAsOf,
        rateSource,
      };
    });
    if (sections.includes("categories")) payload.categories = categories;
    if (sections.includes("transactions")) payload.transactions = transactions.map((t: any) => {
      const c = String(t.currency || baseCurrency).toUpperCase();
      const amount = Number(t.amount) || 0;
      return { ...t, ...withMoney(amount, c) };
    });
    if (sections.includes("budgets")) payload.budgets = budgets.map((b: any) => {
      const c = String(b.currency || baseCurrency).toUpperCase();
      const amount = Number(b.amount) || 0;
      return { ...b, ...withMoney(amount, c) };
    });
    if (sections.includes("debts")) payload.debts = debts.map((d: any) => {
      const c = String(d.currency || baseCurrency).toUpperCase();
      const principal = Number(d.initial_amount) || 0;
      const remaining = Number(d.remaining_amount) || 0;
      return {
        ...d,
        currencyOriginal: c,
        principalOriginal: principal,
        remainingOriginal: remaining,
        principalBase: trackConv(principal, c, baseCurrency, rates),
        remainingBase: trackConv(remaining, c, baseCurrency, rates),
        baseCurrency,
        exchangeRateToBase: trackConv(1, c, baseCurrency, rates),
        rateAsOf,
        rateSource,
      };
    });
    if (sections.includes("transfers")) payload.transfers = transfers.map((tr: any) => {
      const fromCurrency = String(tr.from_currency || baseCurrency).toUpperCase();
      const toCurrency = String(tr.to_currency || baseCurrency).toUpperCase();
      const amount = Number(tr.amount) || 0;
      return {
        ...tr,
        amountOriginal: amount,
        fromCurrency,
        toCurrency,
        amountConvertedBase: trackConv(amount, fromCurrency, baseCurrency, rates),
        baseCurrency,
        exchangeRateUsed: tr.exchange_rate_used ?? null,
        exchangeRateAsOf: tr.exchange_rate_as_of ?? rateAsOf,
        rateSource: tr.exchange_rate_source ?? rateSource,
      };
    });
    if (sections.includes("stockHoldings"))
      payload.stockHoldings = enrichHoldings(
        stockHoldings, "stock",
        (h) => h.ticker || "",
        (h) => Number(h.total_shares) || Number(h.lots || 0) * 100 || 0,
        (h) => Number(h.total_cost) || 0,
        (h) => h.currency || h.account?.currency || "IDR",
      );
    if (sections.includes("stockTrades"))
      payload.stockTrades = stockTrades.map((t: any) => {
        const c = String(t.currency || t.account?.currency || baseCurrency).toUpperCase();
        const amount = Number(t.net_amount) || 0;
        return { ...t, settlementCurrency: c, ...withMoney(amount, c) };
      });
    if (sections.includes("cryptoHoldings"))
      payload.cryptoHoldings = enrichHoldings(
        cryptoHoldings, "crypto",
        (h) => h.symbol || "",
        (h) => Number(h.quantity) || 0,
        (h) => Number(h.cost_basis) || 0,
        (h) => h.price_currency || "IDR",
      );
    if (sections.includes("cryptoTrades"))
      payload.cryptoTrades = cryptoTrades.map((t: any) => {
        const c = String(t.currency || t.fee_currency || baseCurrency).toUpperCase();
        const amount = Number(t.gross_amount) || 0;
        return { ...t, settlementCurrency: c, ...withMoney(amount, c) };
      });
    if (sections.includes("etfHoldings"))
      payload.etfHoldings = enrichHoldings(
        etfHoldings, "etf",
        (h) => h.ticker || "",
        (h) => Number(h.quantity) || 0,
        (h) => Number(h.total_cost) || 0,
        (h) => h.currency || h.account?.currency || "IDR",
      );
    if (sections.includes("etfTrades"))
      payload.etfTrades = etfTrades.map((t: any) => {
        const c = String(t.currency || t.account?.currency || baseCurrency).toUpperCase();
        const amount = Number(t.gross_amount) || 0;
        return { ...t, settlementCurrency: c, ...withMoney(amount, c) };
      });

    payload.hasMissingRates = hasMissingRates;
    payload.warnings = [
      "Normalized/base amounts use the latest available FX rates at export time, not historical per-transaction rates. These are export-normalization fields, not historical native truth.",
      ...(hasMissingRates ? ["Some rows have missing FX rates; converted/base amounts for those rows are null and flagged via hasMissingRates."] : []),
    ];
    result.jsonData = JSON.stringify(payload, null, 2);
  }

  result.hasMissingRates = hasMissingRates;
  return result;
}
