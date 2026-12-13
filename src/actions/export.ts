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
import { getUserTimeZone } from "@/lib/utils/timezone-server";
import {
  BACKUP_TABLES,
  BACKUP_TABLES_ORDER,
  JSON_DEPENDENCIES,
  JSON_GROUP_MEMBERS,
  RANGED_TABLE_KEYS,
  RANGED_TABLE_DATE_COLUMN,
} from "@/lib/backup/tables";

export type ExportSection =
  // Ledger & core
  | "transactions"
  | "accounts"
  | "categories"
  | "budgets"
  | "transfers"
  // Debts & goals
  | "debts"
  | "goals"
  | "recurring"
  // Investments
  | "investments"
  | "stockHoldings"
  | "stockTrades"
  | "cryptoHoldings"
  | "cryptoTrades"
  | "etfHoldings"
  | "etfTrades"
  // Planning & utilities
  | "splitBills"
  | "planning"
  | "utilities"
  | "wishlist"
  // History
  | "history";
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
    "categories",
    "budgets",
    "transfers",
    "debts",
    "goals",
    "recurring",
    "investments",
    "splitBills",
    "planning",
    "utilities",
    "wishlist",
    "history",
  ],
};

const PAGE_SIZE = 1000;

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
  /** Manifest CSV (metadata + row counts) untuk dibundel bersama file CSV lain. */
  csvManifest: string | null;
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
  /** Leg pembayaran terstruktur (transaction_splits) sebagai file CSV terpisah. */
  csvTransactionSplits: string | null;
  jsonData: string | null;
  /** True when any converted/base amount could not be computed because a required FX rate was missing. */
  hasMissingRates?: boolean;
  /** Peringatan yang harus ditampilkan ke pengguna (mis. kurs hilang). */
  warnings?: string[];
}

function parseBound(value?: string): string | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    throw new Error("Invalid date range");
  }
  return d.toISOString();
}

/**
 * Ambil semua halaman query (PostgREST membatasi baris per request, default
 * 1000). Setiap halaman memakai query builder baru; urutan wajib deterministik
 * supaya tidak ada baris yang terlewat/terduplikasi antar halaman.
 */
async function fetchAllPages<T>(buildQuery: () => any): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await buildQuery().range(
      from,
      from + PAGE_SIZE - 1,
    );
    if (error) {
      throw new Error(`Export failed: ${error.message}`);
    }
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  return rows;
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

  // Backup JSON punya jalur sendiri: baris mentah per tabel, tanpa query
  // laporan CSV (embed nama/valuasi) yang tidak dibutuhkan.
  if (format === "json") {
    const jsonData = await buildBackupJson({
      supabase,
      userId: user.id,
      userEmail: user.email ?? null,
      sections,
      rangeStart,
      rangeEnd,
    });
    return {
      csvManifest: null,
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
      csvTransactionSplits: null,
      jsonData,
      hasMissingRates: false,
      warnings: [],
    };
  }

  // Hanya query tabel yang dipilih.
  const skipped = Promise.resolve([] as any[]);

  /** Rentang setengah terbuka [rangeStart, rangeEnd) untuk kolom tanggal. */
  const rangeFilter = (q: any, column: string) => {
    let out = q;
    // Jangan pakai .lte() dengan tanggal saja: "2026-09-30" dibaca sebagai
    // 2026-09-30 00:00 sehingga semua transaksi tanggal 30 ikut terpotong.
    if (rangeStart) out = out.gte(column, rangeStart);
    if (rangeEnd) out = out.lt(column, rangeEnd);
    return out;
  };

  // Fetch semua halaman (PostgREST membatasi baris per request); urutan
  // deterministik dengan tiebreak id supaya tidak ada baris hilang/duplikat.
  const [
    transactions,
    accounts,
    debts,
    transfers,
    stockHoldings,
    stockTrades,
    cryptoHoldings,
    cryptoTrades,
    etfHoldings,
    etfTrades,
  ] = await Promise.all([
    sections.includes("transactions")
      ? fetchAllPages<any>(() =>
          rangeFilter(
            supabase
              .from("transactions")
              .select(
                "*, account:accounts(name), category:categories(name), payments:transaction_splits(amount, currency, sort_order, account_id, account:accounts(name))",
              )
              .eq("user_id", user.id)
              .order("transaction_date", { ascending: false })
              .order("id", { ascending: true }),
            "transaction_date",
          ),
        ).catch(() =>
          // Pre-migration (056 belum diterapkan): embed splits gagal.
          fetchAllPages<any>(() =>
            rangeFilter(
              supabase
                .from("transactions")
                .select("*, account:accounts(name), category:categories(name)")
                .eq("user_id", user.id)
                .order("transaction_date", { ascending: false })
                .order("id", { ascending: true }),
              "transaction_date",
            ),
          ),
        )
      : skipped,
    sections.includes("accounts")
      ? fetchAllPages<any>(() =>
          supabase
            .from("accounts")
            .select("*")
            .eq("user_id", user.id)
            .order("created_at", { ascending: true })
            .order("id", { ascending: true }),
        )
      : skipped,
    sections.includes("debts")
      ? fetchAllPages<any>(() =>
          supabase
            .from("debts")
            .select("*, payments:debt_payments(*)")
            .eq("user_id", user.id)
            .order("created_at", { ascending: false })
            .order("id", { ascending: true }),
        )
      : skipped,
    sections.includes("transfers")
      ? fetchAllPages<any>(() =>
          rangeFilter(
            supabase
              .from("transfers")
              .select(
                "*, from_account:accounts!transfers_from_account_id_fkey(name), to_account:accounts!transfers_to_account_id_fkey(name)",
              )
              .eq("user_id", user.id)
              .order("transfer_date", { ascending: false })
              .order("id", { ascending: true }),
            "transfer_date",
          ),
        )
      : skipped,
    sections.includes("stockHoldings")
      ? fetchAllPages<any>(() =>
          supabase
            .from("stock_holdings")
            .select("*, account:accounts(name, currency)")
            .eq("user_id", user.id)
            .order("ticker", { ascending: true })
            .order("id", { ascending: true }),
        )
      : skipped,
    sections.includes("stockTrades")
      ? fetchAllPages<any>(() =>
          rangeFilter(
            supabase
              .from("stock_trades")
              .select("*, account:accounts(name)")
              .eq("user_id", user.id)
              .order("trade_date", { ascending: false })
              .order("id", { ascending: true }),
            "trade_date",
          ),
        )
      : skipped,
    sections.includes("cryptoHoldings")
      ? fetchAllPages<any>(() =>
          supabase
            .from("crypto_holdings")
            .select("*, account:accounts(name)")
            .eq("user_id", user.id)
            .order("symbol", { ascending: true })
            .order("id", { ascending: true }),
        )
      : skipped,
    sections.includes("cryptoTrades")
      ? fetchAllPages<any>(() =>
          rangeFilter(
            supabase
              .from("crypto_trades")
              .select("*, account:accounts(name)")
              .eq("user_id", user.id)
              .order("trade_date", { ascending: false })
              .order("id", { ascending: true }),
            "trade_date",
          ),
        )
      : skipped,
    sections.includes("etfHoldings")
      ? fetchAllPages<any>(() =>
          supabase
            .from("etf_holdings")
            .select("*, account:accounts(name, currency)")
            .eq("user_id", user.id)
            .order("ticker", { ascending: true })
            .order("id", { ascending: true }),
        )
      : skipped,
    sections.includes("etfTrades")
      ? fetchAllPages<any>(() =>
          rangeFilter(
            supabase
              .from("etf_trades")
              .select("*, account:accounts(name)")
              .eq("user_id", user.id)
              .order("trade_date", { ascending: false })
              .order("id", { ascending: true }),
            "trade_date",
          ),
        )
      : skipped,
  ]);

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
    csvManifest: null,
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
    csvTransactionSplits: null,
    jsonData: null,
    warnings: [],
  };

  if (format === "csv") {
    if (sections.includes("transactions")) {
      let csv =
        `ID,Date,Type,Amount_Original,Currency_Original,Amount_Converted,Exchange_Rate_To_Base,Account,Category,Description,Tags,Created_At,Payment_Leg_Count\n`;
      // Leg split terstruktur diexport sebagai file sendiri, bukan teks
      // gabungan yang tidak bisa diparse andal saat impor.
      let splitsCsv =
        "Transaction_ID,Account_ID,Account_Name,Amount,Currency,Sort_Order\n";
      let hasSplitLegs = false;
      for (const t of transactions) {
        const originalCurrency = String(t.currency || baseCurrency).toUpperCase();
        const amountOriginal = Number(t.amount) || 0;
        const amountConverted = trackConv(amountOriginal, originalCurrency, baseCurrency, rates);
        const rateToBase = trackConv(1, originalCurrency, baseCurrency, rates);
        const legs = Array.isArray(t.payments) ? [...t.payments] : [];
        legs.sort((a: any, b: any) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
        for (const leg of legs) {
          hasSplitLegs = true;
          splitsCsv += `${t.id},${leg.account_id || ""},${csvCell(leg.account?.name)},${numCell(Number(leg.amount) || 0)},${csvCell(String(leg.currency || originalCurrency).toUpperCase())},${numCell(Number(leg.sort_order) || 0)}\n`;
        }
        csv += `${t.id},${t.transaction_date},${t.type},${numCell(amountOriginal)},${csvCell(originalCurrency)},${numCell(amountConverted)},${numCell(rateToBase)},${csvCell(t.account?.name)},${csvCell(t.category?.name)},${csvCell(t.description)},${csvCell(buildTransactionTags(t.description, t.tags ?? []).join("; "))},${t.created_at},${numCell(legs.length)}\n`;
      }
      result.csvTransactions = csv;
      if (hasSplitLegs) result.csvTransactionSplits = splitsCsv;
    }

    if (sections.includes("accounts")) {
      let csv =
        "ID,Name,Type,Currency_Original,Current_Balance_Original,Initial_Balance_Original,Current_Balance_Base,Initial_Balance_Base,Exchange_Rate_To_Base,Is_Active\n";
      for (const a of accounts) {
        const currency = String(a.currency || baseCurrency).toUpperCase();
        const current = Number(a.current_balance) || 0;
        const initial = Number(a.initial_balance) || 0;
        const currentBase = trackConv(current, currency, baseCurrency, rates);
        const initialBase = trackConv(initial, currency, baseCurrency, rates);
        const rateToBase = trackConv(1, currency, baseCurrency, rates);
        csv += `${a.id},${csvCell(a.name)},${a.type},${csvCell(currency)},${numCell(current)},${numCell(initial)},${numCell(currentBase)},${numCell(initialBase)},${numCell(rateToBase)},${a.is_active}\n`;
      }
      result.csvAccounts = csv;
    }

    if (sections.includes("debts")) {
      let csv =
        "ID,Counterparty,Type,Principal_Amount_Original,Remaining_Amount_Original,Currency_Original,Principal_Amount_Base,Remaining_Amount_Base,Exchange_Rate_To_Base,Status,Due_Date,Notes\n";
      for (const d of debts) {
        const currency = String(d.currency || baseCurrency).toUpperCase();
        const principal = Number(d.initial_amount) || 0;
        const remaining = Number(d.remaining_amount) || 0;
        const principalBase = trackConv(principal, currency, baseCurrency, rates);
        const remainingBase = trackConv(remaining, currency, baseCurrency, rates);
        const rateToBase = trackConv(1, currency, baseCurrency, rates);
        csv += `${d.id},${csvCell(d.counterparty_name)},${d.type},${numCell(principal)},${numCell(remaining)},${csvCell(currency)},${numCell(principalBase)},${numCell(remainingBase)},${numCell(rateToBase)},${d.status},${d.due_date || ""},${csvCell(d.notes)}\n`;
      }
      result.csvDebts = csv;
    }

    if (sections.includes("transfers")) {
      let csv =
        `ID,Transfer_Date,From_Account,To_Account,Amount_Original,From_Currency,To_Currency,Amount_Converted_Base_LatestRate,Exchange_Rate_Used,Exchange_Rate_As_Of,Fee_Amount,Fee_Mode,Net_Amount,Description\n`;
      for (const transfer of transfers) {
        const fromCurrency = String(transfer.from_currency || baseCurrency).toUpperCase();
        const amountOriginal = Number(transfer.amount) || 0;
        // Konversi memakai kurs TERBARU saat export; Exchange_Rate_Used dan
        // Exchange_Rate_As_Of adalah nilai historis yang tersimpan di transfer.
        const amountConvertedBase = trackConv(amountOriginal, fromCurrency, baseCurrency, rates);
        csv += `${transfer.id},${transfer.transfer_date},${csvCell(transfer.from_account?.name)},${csvCell(transfer.to_account?.name)},${numCell(amountOriginal)},${csvCell(fromCurrency)},${csvCell(String(transfer.to_currency || "").toUpperCase())},${numCell(amountConvertedBase)},${numCell(Number(transfer.exchange_rate_used) || null)},${csvCell(transfer.exchange_rate_as_of)},${numCell(Number(transfer.fee_amount) || 0)},${csvCell(transfer.fee_mode)},${numCell(Number(transfer.net_amount) || 0)},${csvCell(transfer.description)}\n`;
      }
      result.csvTransfers = csv;
    }

    if (sections.includes("stockHoldings")) {
      let csv =
        "ID,Ticker,Account,Settlement_Currency,Lots,Total_Shares,Total_Cost_Original,Average_Buy_Price,Market_Price,Market_Price_Currency,Market_Value_Base,Unrealized_PnL_Base,Unrealized_PnL_Pct,Exchange_Rate_To_Base,Price_Fetched_At,Valuation_Source,Notes,Created_At,Updated_At\n";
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
        csv += `${holding.id},${csvCell(holding.ticker)},${csvCell(holding.account?.name)},${csvCell(settlementCurrency)},${numCell(holding.lots)},${numCell(holding.total_shares)},${numCell(holding.total_cost)},${numCell(holding.avg_buy_price)},${numCell(v.marketPrice)},${csvCell(v.marketPriceCurrency)},${numCell(v.marketValueIdr)},${numCell(v.unrealizedPnlIdr)},${pctCell(v.unrealizedPnlPercent)},${numCell(rateToBase)},${csvCell(v.priceFetchedAt)},${v.valuationSource},${csvCell(holding.notes)},${holding.created_at},${holding.updated_at}\n`;
      }
      result.csvStockHoldings = csv;
    }

    if (sections.includes("stockTrades")) {
      let csv =
        `ID,Trade_Date,Ticker,Type,Account,Settlement_Currency,Lots,Shares,Price_Per_Share,Net_Amount_Original,Net_Amount_Base,Exchange_Rate_To_Base,Buy_Cost,Realized_PnL,Stamp_Duty,Notes\n`;
      for (const trade of stockTrades) {
        const settlementCurrency = String(trade.currency || trade.account?.currency || "IDR").toUpperCase();
        const netOriginal = Number(trade.net_amount) || 0;
        const netBase = trackConv(netOriginal, settlementCurrency, baseCurrency, rates);
        const rateToBase = trackConv(1, settlementCurrency, baseCurrency, rates);
        csv += `${trade.id},${trade.trade_date},${csvCell(trade.ticker)},${trade.type},${csvCell(trade.account?.name)},${csvCell(settlementCurrency)},${numCell(trade.lots)},${numCell(trade.shares)},${numCell(trade.price_per_share)},${numCell(netOriginal)},${numCell(netBase)},${numCell(rateToBase)},${numCell(trade.buy_cost)},${numCell(trade.realized_pnl)},${numCell(trade.stamp_duty)},${csvCell(trade.notes)}\n`;
      }
      result.csvStockTrades = csv;
    }

    if (sections.includes("cryptoHoldings")) {
      let csv =
        "ID,Symbol,Name,Account,Settlement_Currency,Quantity,Cost_Basis_Original,Average_Buy_Price,Price_Currency,Market_Price,Market_Price_Currency,Market_Value_Base,Unrealized_PnL_Base,Unrealized_PnL_Pct,Exchange_Rate_To_Base,Price_Fetched_At,Valuation_Source,Notes,Created_At,Updated_At\n";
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
        csv += `${holding.id},${csvCell(holding.symbol)},${csvCell(holding.name)},${csvCell(holding.account?.name)},${csvCell(settlementCurrency)},${numCell(holding.quantity)},${numCell(holding.cost_basis)},${numCell(holding.average_buy_price)},${csvCell(holding.price_currency)},${numCell(v.marketPrice)},${csvCell(v.marketPriceCurrency)},${numCell(v.marketValueIdr)},${numCell(v.unrealizedPnlIdr)},${pctCell(v.unrealizedPnlPercent)},${numCell(rateToBase)},${csvCell(v.priceFetchedAt)},${v.valuationSource},${csvCell(holding.notes)},${holding.created_at},${holding.updated_at}\n`;
      }
      result.csvCryptoHoldings = csv;
    }

    if (sections.includes("cryptoTrades")) {
      let csv =
        "ID,Trade_Date,Symbol,Type,Account,Settlement_Currency,Quantity,Gross_Amount_Original,Fee_Amount_Original,Fee_Currency,Price_Per_Unit,Gross_Amount_Base,Exchange_Rate_To_Base,Cost_Basis,Realized_PnL,Notes\n";
      for (const trade of cryptoTrades) {
        const settlementCurrency = String(trade.currency || trade.fee_currency || baseCurrency).toUpperCase();
        const grossOriginal = Number(trade.gross_amount) || 0;
        const grossBase = trackConv(grossOriginal, settlementCurrency, baseCurrency, rates);
        const rateToBase = trackConv(1, settlementCurrency, baseCurrency, rates);
        csv += `${trade.id},${trade.trade_date},${csvCell(trade.symbol)},${trade.type},${csvCell(trade.account?.name)},${csvCell(settlementCurrency)},${numCell(trade.quantity)},${numCell(grossOriginal)},${numCell(Number(trade.fee_amount) || 0)},${csvCell(String(trade.fee_currency || settlementCurrency).toUpperCase())},${numCell(trade.price_per_unit)},${numCell(grossBase)},${numCell(rateToBase)},${numCell(trade.cost_basis)},${numCell(trade.realized_pnl)},${csvCell(trade.notes)}\n`;
      }
      result.csvCryptoTrades = csv;
    }

    if (sections.includes("etfHoldings")) {
      let csv =
        "ID,Ticker,Account,Settlement_Currency,Quantity,Total_Cost_Original,Average_Buy_Price,Broker,Market_Price,Market_Price_Currency,Market_Value_Base,Unrealized_PnL_Base,Unrealized_PnL_Pct,Exchange_Rate_To_Base,Price_Fetched_At,Valuation_Source,Notes,Created_At,Updated_At\n";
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
        csv += `${holding.id},${csvCell(holding.ticker)},${csvCell(holding.account?.name)},${csvCell(settlementCurrency)},${numCell(holding.quantity)},${numCell(holding.total_cost)},${numCell(holding.avg_buy_price)},${csvCell(holding.broker_name)},${numCell(v.marketPrice)},${csvCell(v.marketPriceCurrency)},${numCell(v.marketValueIdr)},${numCell(v.unrealizedPnlIdr)},${pctCell(v.unrealizedPnlPercent)},${numCell(rateToBase)},${csvCell(v.priceFetchedAt)},${v.valuationSource},${csvCell(holding.notes)},${holding.created_at},${holding.updated_at}\n`;
      }
      result.csvEtfHoldings = csv;
    }

    if (sections.includes("etfTrades")) {
      let csv =
        "ID,Trade_Date,Ticker,Type,Account,Settlement_Currency,Quantity,Price_Per_Unit,Gross_Amount_Original,Fee_Amount_Original,Gross_Amount_Base,Exchange_Rate_To_Base,Buy_Cost,Realized_PnL,Notes\n";
      for (const trade of etfTrades) {
        const settlementCurrency = String(trade.currency || trade.account?.currency || baseCurrency).toUpperCase();
        const grossOriginal = Number(trade.gross_amount) || 0;
        const grossBase = trackConv(grossOriginal, settlementCurrency, baseCurrency, rates);
        const rateToBase = trackConv(1, settlementCurrency, baseCurrency, rates);
        csv += `${trade.id},${trade.trade_date},${csvCell(trade.ticker)},${trade.type},${csvCell(trade.account?.name)},${csvCell(settlementCurrency)},${numCell(trade.quantity)},${numCell(trade.price_per_unit)},${numCell(grossOriginal)},${numCell(Number(trade.fee_amount) || 0)},${numCell(grossBase)},${numCell(rateToBase)},${numCell(trade.buy_cost)},${numCell(trade.realized_pnl)},${csvCell(trade.notes)}\n`;
      }
      result.csvEtfTrades = csv;
    }
  }

  result.hasMissingRates = hasMissingRates;
  result.warnings = [
    ...(hasMissingRates
      ? [
          "Beberapa baris tidak punya kurs FX, jadi nilai konversi ke mata uang dasar dikosongkan (bukan nol).",
        ]
      : []),
  ];
  if (format === "csv") {
    result.csvManifest = buildCsvManifest({
      userEmail: user.email ?? null,
      baseCurrency,
      rateAsOf,
      rateSource,
      rangeStart,
      rangeEnd,
      sections,
      hasMissingRates,
      counts: {
        transactions: transactions.length,
        accounts: accounts.length,
        debts: debts.length,
        transfers: transfers.length,
        stockHoldings: stockHoldings.length,
        stockTrades: stockTrades.length,
        cryptoHoldings: cryptoHoldings.length,
        cryptoTrades: cryptoTrades.length,
        etfHoldings: etfHoldings.length,
        etfTrades: etfTrades.length,
      },
    });
  }
  return result;
}

/**
 * Backup JSON: baris mentah per tabel (tanpa field turunan seperti konversi
 * kurs atau valuasi pasar) supaya setia dan bisa direstore. Konversi/valuasi
 * adalah urusan laporan CSV, bukan backup.
 */
async function buildBackupJson(args: {
  supabase: any;
  userId: string;
  userEmail: string | null;
  sections: ExportSection[];
  rangeStart?: string;
  rangeEnd?: string;
}): Promise<string> {
  const { supabase, userId, sections, rangeStart, rangeEnd } = args;

  // Perluas pilihan UI menjadi tabel, lalu tambahkan dependensi minimal.
  const requestedTables: string[] = [];
  for (const section of sections) {
    for (const table of JSON_GROUP_MEMBERS[section] ?? [section]) {
      if (!requestedTables.includes(table)) requestedTables.push(table);
    }
  }
  const expanded = [...requestedTables];
  const autoIncluded: string[] = [];
  const addDependency = (table: string) => {
    if (!expanded.includes(table)) {
      expanded.push(table);
      autoIncluded.push(table);
    }
  };
  // Iterasi sampai stabil karena dependensi bisa berantai.
  for (let i = 0; i < expanded.length; i++) {
    for (const dep of JSON_DEPENDENCIES[expanded[i]] ?? []) addDependency(dep);
  }

  const timeZone = await getUserTimeZone();
  const exportedAt = new Date().toISOString();

  const fetchTable = async (key: string): Promise<any[]> => {
    const config = BACKUP_TABLES[key];
    if (!config) throw new Error(`Unknown export table: ${key}`);
    const order = config.order;
    const build = (ordered: boolean) => () => {
      let q: any = supabase
        .from(config.table)
        .select("*")
        .eq("user_id", userId);
      if (ordered && order) {
        q = q.order(order, { ascending: true }).order("id", { ascending: true });
      }
      if (RANGED_TABLE_KEYS.has(key)) {
        const column = RANGED_TABLE_DATE_COLUMN[key];
        if (rangeStart) q = q.gte(column, rangeStart);
        if (rangeEnd) q = q.lt(column, rangeEnd);
      }
      return q;
    };
    try {
      return await fetchAllPages<any>(build(true));
    } catch (error) {
      // Kolom urutan bisa berbeda antar versi skema. Data backup lebih
      // penting daripada urutan: ulangi tanpa order sebelum menyerah.
      if (!order) throw error;
      return fetchAllPages<any>(build(false));
    }
  };

  const tables: Record<string, unknown[]> = {};
  const counts: Record<string, number> = {};
  const failedTables: string[] = [];
  // Urutan stabil supaya file bisa di-diff antar export.
  for (const key of BACKUP_TABLES_ORDER) {
    if (!expanded.includes(key)) continue;
    try {
      const rows = await fetchTable(key);
      // user_id di setiap baris tidak menambah nilai backup (kepemilikan
      // implisit) dan mengurangi kebocoran kalau file dibagikan.
      const cleaned = rows.map((row) => {
        if (row && typeof row === "object" && "user_id" in row) {
          const copy = { ...(row as Record<string, unknown>) };
          delete copy.user_id;
          return copy;
        }
        return row;
      });
      tables[key] = cleaned;
      counts[key] = cleaned.length;
    } catch (error) {
      // Tabel yang belum dimigrasikan di database lama tidak boleh
      // menggagalkan seluruh backup; catat dan lanjut.
      failedTables.push(key);
      counts[key] = 0;
      void error;
    }
  }

  const rangeAppliedTo = expanded.filter((key) => RANGED_TABLE_KEYS.has(key));
  const warnings: string[] = [];
  if (rangeStart || rangeEnd) {
    warnings.push(
      "Rentang tanggal hanya memfilter transaksi, transfer, dan trade. Bagian lain (akun, utang, holding, goal, pengaturan) adalah snapshot kondisi saat ini, bukan kondisi di akhir rentang.",
    );
  }
  if (autoIncluded.length) {
    warnings.push(
      `Dependensi otomatis ditambahkan supaya backup koheren: ${autoIncluded.join(", ")}.`,
    );
  }
  if (failedTables.length) {
    warnings.push(
      `Tabel berikut gagal dibaca (mungkin belum ada migrasinya) dan dikosongkan: ${failedTables.join(", ")}.`,
    );
  }

  const payload = {
    formatVersion: 2,
    exportType: "pocketly_backup",
    app: "Pocketly",
    exportedAt,
    userEmail: args.userEmail,
    timeZone,
    baseCurrency: "IDR",
    filters: {
      rangeStart: rangeStart ?? null,
      rangeEnd: rangeEnd ?? null,
      rangeAppliedTo,
    },
    includes: sections,
    expandedTables: [...expanded].sort(),
    autoIncluded,
    counts,
    snapshotNote:
      "Baris diexport apa adanya dari tabel sumber (raw), tanpa field turunan konversi kurs/valuasi pasar. Tabel yang tidak difilter tanggal adalah snapshot saat export.",
    tables,
    warnings,
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Manifest CSV: satu file kecil berisi metadata dan jumlah baris per bagian,
 * karena CSV tidak punya tempat menyimpan konteks di dalam file datanya.
 */
function buildCsvManifest(args: {
  userEmail: string | null;
  baseCurrency: string;
  rateAsOf: string | null;
  rateSource: string | null;
  rangeStart?: string;
  rangeEnd?: string;
  sections: ExportSection[];
  hasMissingRates: boolean;
  counts: Record<string, number>;
}): string {
  const esc = (value: string | number | boolean | null) =>
    csvCell(value === null ? "" : String(value));
  const lines: string[] = ["Key,Value"];
  lines.push(`format_version,2`);
  lines.push(`export_type,csv_report`);
  lines.push(`exported_at,${esc(new Date().toISOString())}`);
  lines.push(`user_email,${esc(args.userEmail)}`);
  lines.push(`base_currency,${esc(args.baseCurrency)}`);
  lines.push(
    `rate_policy,${esc("latest available FX rates at export time; NOT historical per-transaction rates")}`,
  );
  lines.push(`rate_as_of,${esc(args.rateAsOf)}`);
  lines.push(`rate_source,${esc(args.rateSource)}`);
  lines.push(`range_start,${esc(args.rangeStart ?? null)}`);
  lines.push(`range_end_exclusive,${esc(args.rangeEnd ?? null)}`);
  lines.push(`sections,${esc(args.sections.join(";"))}`);
  lines.push(`has_missing_rates,${esc(args.hasMissingRates)}`);
  for (const [key, count] of Object.entries(args.counts)) {
    lines.push(`rows.${key},${count}`);
  }
  return lines.join("\n") + "\n";
}
