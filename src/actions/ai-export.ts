"use server";

import JSZip from "jszip";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getAssetPrices } from "@/lib/net-worth/prices";
import { getUserTimeZone } from "@/lib/utils/timezone-server";
import type { CurrencyCode } from "@/types/database";
import {
  buildAiExportContextAndFiles,
  buildAiExportDefinitions,
  buildAiExportKpi,
  buildAiExportManifest,
  buildAiExportSummaryMarkdown,
  buildBreakdowns,
  buildCsvExports,
  buildHoldingsSnapshot,
  buildPerDayMetrics,
  buildTopTransactionsAndHighlights,
  buildTradeRows,
  buildTrend,
  computeActualDataRange,
  computeCashflowAdjusted,
  computeLedgerMetrics,
  computeNetWorthSnapshot,
  computeNoSpendAndVolatility,
  computePortfolioPerformance,
  computeTransferMetrics,
  fetchBudgetSnapshot,
  fetchExportFxRates,
  fetchPreviousPeriodComparison,
  mapDebtsAndGoalsSnapshot,
  mapTransferRows,
  mapTxRows,
  resolveExportPeriod,
  round2,
  type RecurringSnapshotRow,
} from "./ai-export-helpers";

export type AiExportPreset = "all" | "thisMonth" | "lastMonth" | "thisYear" | "custom";

export interface AiExportOptions {
  preset: AiExportPreset;
  /** Backward-compat: explicit UTC/ISO bounds, half-open [rangeStart, rangeEnd). Prefer customStartDate/customEndDate for custom. */
  rangeStart?: string;
  /** Backward-compat: exclusive end bound ISO. */
  rangeEnd?: string;
  /** Custom inclusive start date in user-local calendar intent (YYYY-MM-DD). */
  customStartDate?: string;
  /** Custom inclusive end date in user-local calendar intent (YYYY-MM-DD). */
  customEndDate?: string;
  baseCurrency: CurrencyCode;
  language: "id" | "en";
  includeTransactionsCsv: boolean;
  includeTransfersCsv: boolean;
  includeTradesCsv?: boolean;
  includeContextJson: boolean;
  /** When true, produce a more compact/token-efficient summary (less verbose snapshots/breakdowns). */
  compactMode?: boolean;
  metrics: {
    comparePrevious: boolean;
    averagesMedian: boolean;
    noSpendDays: boolean;
    volatility: boolean;
    trend: boolean;
    breakdowns: boolean;
    topTransactions: boolean;
    highlights: boolean;
  };
}

export interface AiExportResult {
  filename: string;
  mime: "text/markdown" | "application/zip";
  /** utf-8 string for single .md, or base64 for .zip */
  content: string;
  encoding: "utf-8" | "base64";
}

export async function exportAiCashflowData(
  options: AiExportOptions,
): Promise<AiExportResult> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const baseCurrency = options.baseCurrency || "IDR";
  const lang = options.language || "id";
  const compact = !!options.compactMode;
  const includeTradesCsv = options.includeTradesCsv !== false; // default true for wealth export with trades data
  const timeZone = await getUserTimeZone();

  const { rangeStart, rangeEnd, periodStartDateLocal, periodEndDateLocal, periodResolution } =
    resolveExportPeriod(options, timeZone);

  const { rates, fxSource, fxFetchedAt, fxAsOf, fxNote } = await fetchExportFxRates(supabase);

  // 1) Raw ledger transactions in period
  let txQuery = supabase
    .from("transactions")
    .select(
      "id, transaction_date, type, amount, currency, description, tags, items, created_at, account_id, category_id, transfer_id, crypto_trade_id, stock_trade_id, etf_trade_id, investment_asset_event_id, account:accounts(name,currency,type), category:categories(name,type), payments:transaction_splits(amount, currency, sort_order, account_id, account:accounts(name))",
    )
    .eq("user_id", user.id)
    .order("transaction_date", { ascending: true });
  if (rangeStart) txQuery = txQuery.gte("transaction_date", rangeStart);
  if (rangeEnd) txQuery = txQuery.lt("transaction_date", rangeEnd);

  // 2) Transfers in period (separate flow)
  let trQuery = supabase
    .from("transfers")
    .select(
      "id, transfer_date, from_account_id, to_account_id, amount, from_currency, to_currency, exchange_rate_used, fee_amount, fee_mode, net_amount, description, from_account:accounts!transfers_from_account_id_fkey(name,currency,type), to_account:accounts!transfers_to_account_id_fkey(name,currency,type)",
    )
    .eq("user_id", user.id)
    .order("transfer_date", { ascending: true });
  if (rangeStart) trQuery = trQuery.gte("transfer_date", rangeStart);
  if (rangeEnd) trQuery = trQuery.lt("transfer_date", rangeEnd);

  // 3) Accounts snapshot (all)
  const accountsQuery = supabase
    .from("accounts")
    .select("id,name,type,currency,current_balance,initial_balance,is_active,is_default")
    .eq("user_id", user.id)
    .order("created_at", { ascending: true });

  // 4) Trades in period (unified) - optional but fetched when selected or needed for cashflow_adjusted exclusions/basis
  let stockTradesQuery = supabase
    .from("stock_trades")
    .select("id, trade_date, ticker, type, account_id, lots, shares, price_per_share, net_amount, buy_cost, realized_pnl, stamp_duty, notes, currency, created_at, account:accounts(name,currency)")
    .eq("user_id", user.id)
    .order("trade_date", { ascending: true });
  if (rangeStart) stockTradesQuery = stockTradesQuery.gte("trade_date", rangeStart);
  if (rangeEnd) stockTradesQuery = stockTradesQuery.lt("trade_date", rangeEnd);

  let cryptoTradesQuery = supabase
    .from("crypto_trades")
    .select("id, trade_date, symbol, type, account_id, quantity, gross_amount, fee_amount, fee_currency, price_per_unit, cost_basis, realized_pnl, notes, currency, created_at, account:accounts(name,currency)")
    .eq("user_id", user.id)
    .order("trade_date", { ascending: true });
  if (rangeStart) cryptoTradesQuery = cryptoTradesQuery.gte("trade_date", rangeStart);
  if (rangeEnd) cryptoTradesQuery = cryptoTradesQuery.lt("trade_date", rangeEnd);

  let etfTradesQuery = supabase
    .from("etf_trades")
    .select("id, trade_date, ticker, type, account_id, quantity, price_per_unit, gross_amount, fee_amount, buy_cost, realized_pnl, notes, currency, created_at, account:accounts(name,currency)")
    .eq("user_id", user.id)
    .order("trade_date", { ascending: true });
  if (rangeStart) etfTradesQuery = etfTradesQuery.gte("trade_date", rangeStart);
  if (rangeEnd) etfTradesQuery = etfTradesQuery.lt("trade_date", rangeEnd);

  // 5) Holdings snapshots (all active/relevant)
  const stockHoldingsQuery = supabase.from("stock_holdings").select("id, ticker, account_id, currency, lots, total_shares, total_cost, avg_buy_price, account:accounts(name,currency)").eq("user_id", user.id);
  const cryptoHoldingsQuery = supabase.from("crypto_holdings").select("id, symbol, name, account_id, quantity, cost_basis, average_buy_price, price_currency, manual_price, account:accounts(name,currency)").eq("user_id", user.id);
  const etfHoldingsQuery = supabase.from("etf_holdings").select("id, ticker, account_id, currency, quantity, total_cost, avg_buy_price, broker_name, account:accounts(name,currency)").eq("user_id", user.id);

  // 6) Recurring commitments (active): pertanyaan AI paling umum adalah
  // "langganan apa saja / bulan depan harus bayar apa", jadi ikut selalu.
  const recurringQuery = supabase
    .from("recurring_transactions")
    .select("id, name, type, amount, currency, frequency, interval_count, next_due_date, end_date, auto_process, is_active, account:accounts(name), category:categories(name)")
    .eq("user_id", user.id)
    .eq("is_active", true)
    .order("next_due_date", { ascending: true });

  const [txRes, trRes, accRes, stRes, ctRes, etRes, shRes, chRes, ehRes, rcRes] = await Promise.all([
    txQuery, trQuery, accountsQuery,
    stockTradesQuery, cryptoTradesQuery, etfTradesQuery,
    stockHoldingsQuery, cryptoHoldingsQuery, etfHoldingsQuery, recurringQuery,
  ]);
  if (txRes.error) throw new Error(`Export failed: ${txRes.error.message}`);
  if (trRes.error) throw new Error(`Export failed: ${trRes.error.message}`);
  if (accRes.error) throw new Error(`Export failed: ${accRes.error.message}`);
  if (stRes.error) throw new Error(`Export failed: ${stRes.error.message}`);
  if (ctRes.error) throw new Error(`Export failed: ${ctRes.error.message}`);
  if (etRes.error) throw new Error(`Export failed: ${etRes.error.message}`);
  // Recurring adalah pelengkap: kegagalan query (mis. tabel belum ada)
  // tidak boleh menggagalkan seluruh export.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recurringRows = rcRes.error ? [] : ((rcRes.data || []) as any[]);
  const recurringSnap: RecurringSnapshotRow[] = recurringRows.map((r) => ({
    id: r.id,
    name: r.name || "",
    type: r.type || "",
    amount: Number(r.amount) || 0,
    currency: r.currency || "IDR",
    frequency: r.frequency || "",
    interval_count: Number(r.interval_count) || 1,
    next_due_date: r.next_due_date || null,
    end_date: r.end_date || null,
    auto_process: !!r.auto_process,
    account_name: r.account?.name || "",
    category_name: r.category?.name || "",
  }));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rawTx = (txRes.data || []) as any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rawTr = (trRes.data || []) as any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const accountsSnapRaw = (accRes.data || []) as any[];

  const txRows = mapTxRows(rawTx, baseCurrency, rates, timeZone, lang);

  const trRows = mapTransferRows(rawTr, baseCurrency, rates, timeZone, fxAsOf, fxSource);

  // Unified trades rows (period) from actual trade tables: buy/sell only
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const stockTrades = (stRes.data || []) as any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cryptoTrades = (ctRes.data || []) as any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const etfTrades = (etRes.data || []) as any[];

  const tradeRows = buildTradeRows(stockTrades, cryptoTrades, etfTrades, baseCurrency, rates, timeZone, fxAsOf, fxSource);

  const actualDataRange = computeActualDataRange(txRows, trRows, tradeRows);

  // Holdings snapshot (actual app data) with market valuation using cached prices (market-or-cost fallback)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const stockHoldings = (shRes.data || []) as any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cryptoHoldings = (chRes.data || []) as any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const etfHoldings = (ehRes.data || []) as any[];
  // Prices only for symbols actually held (buildHoldingsSnapshot reads
  // nothing else) instead of every cached price row up to the 1000 limit.
  const heldSymbols = Array.from(
    new Set(
      [
        ...stockHoldings.map((h) => String(h.ticker || "").toUpperCase()),
        ...cryptoHoldings.map((h) => String(h.symbol || "").toUpperCase()),
        ...etfHoldings.map((h) => String(h.ticker || "").toUpperCase()),
      ].filter(Boolean),
    ),
  );
  const prices = await getAssetPrices(supabase as never, heldSymbols);
  const holdingsSnap = buildHoldingsSnapshot(stockHoldings, cryptoHoldings, etfHoldings, prices, baseCurrency, rates);

  // Debts snapshot (from real debt records) + net worth liabilities/receivables
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let debtsSnap: any[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let goalsSnap: any[] = [];
  try {
    // Slim projections: mapDebtsAndGoalsSnapshot reads only debt row
    // fields and goal row fields — the enriched reads (every payment,
    // installment, allocation, and goal deposit) were pure overhead here.
    const [dRes, gRes, iRes] = await Promise.all([
      supabase
        .from("debts")
        .select("id, counterparty_name, type, initial_amount, remaining_amount, currency, status, due_date")
        .eq("user_id", user.id)
        .eq("status", "active"),
      supabase
        .from("savings_goals")
        .select("id, name, status, target_amount, current_amount, currency, target_date")
        .eq("user_id", user.id),
      // Cicilan berikutnya: jadwal utang tersimpan di debt_installments.
      supabase
        .from("debt_installments")
        .select("debt_id, due_date, sequence, principal_amount, interest_amount, fee_amount, paid_principal_amount, paid_interest_amount, paid_fee_amount, written_off_principal_amount, written_off_interest_amount, written_off_fee_amount, currency")
        .eq("user_id", user.id)
        .order("due_date", { ascending: true }),
    ]);
    const mapped = mapDebtsAndGoalsSnapshot(dRes.data ?? [], gRes.data ?? [], baseCurrency, rates);
    debtsSnap = mapped.debtsSnap;
    goalsSnap = mapped.goalsSnap;
    // Attach the earliest installment that still has an outstanding amount.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const nextByDebt = new Map<string, any>();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const row of (iRes.data ?? []) as any[]) {
      if (nextByDebt.has(row.debt_id)) continue;
      const outstanding =
        (Number(row.principal_amount) || 0) - (Number(row.paid_principal_amount) || 0) - (Number(row.written_off_principal_amount) || 0) +
        (Number(row.interest_amount) || 0) - (Number(row.paid_interest_amount) || 0) - (Number(row.written_off_interest_amount) || 0) +
        (Number(row.fee_amount) || 0) - (Number(row.paid_fee_amount) || 0) - (Number(row.written_off_fee_amount) || 0);
      if (outstanding > 0) {
        nextByDebt.set(row.debt_id, {
          next_due_date: row.due_date,
          next_due_amount_original: round2(outstanding),
          next_due_currency: row.currency,
        });
      }
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    debtsSnap = debtsSnap.map((d: any) => ({ ...d, ...(nextByDebt.get(d.id) || {}) }));
  } catch {
    debtsSnap = []; goalsSnap = [];
  }

  const { budgetsSnap, budgetCaveat } = await fetchBudgetSnapshot(supabase, user.id, periodStartDateLocal, timeZone, lang);

  // Metrics (ledger only, normalized to base)
  const ledger = computeLedgerMetrics(txRows, baseCurrency);
  const hasBoundedPeriod = !!(rangeStart && rangeEnd);

  const incomeVals = txRows.filter((r) => r.type === "income" && r.amount_normalized != null).map((r) => r.amount_normalized as number);
  const expenseVals = txRows.filter((r) => r.type === "expense" && r.amount_normalized != null).map((r) => r.amount_normalized as number);
  const rateMissingTxCount = txRows.filter((r) => r.amount_normalized == null).length;

  const { perDayMetrics, daysInPeriod, perDayDenom } = buildPerDayMetrics({
    ledger,
    hasBoundedPeriod,
    periodStartDateLocal,
    periodEndDateLocal,
    rangeStart,
    rangeEnd,
    preset: options.preset,
  });

  const prevMetrics = await fetchPreviousPeriodComparison(supabase, user.id, {
    comparePrevious: options.metrics.comparePrevious,
    preset: options.preset,
    periodStartDateLocal,
    periodEndDateLocal,
    rangeStart,
    rangeEnd,
    timeZone,
    ledger,
    baseCurrency,
    rates,
  });

  const { trendGranularity, trend } = buildTrend(txRows, {
    enabled: options.metrics.trend,
    hasBoundedPeriod,
    daysInPeriod,
  });

  const { byCategory, byOriginalCurrency, byAccount, byTag } = buildBreakdowns(txRows, {
    breakdownsEnabled: options.metrics.breakdowns,
    ledger,
  });

  const { noSpend, volatility } = computeNoSpendAndVolatility(txRows, {
    noSpendDaysEnabled: options.metrics.noSpendDays,
    volatilityEnabled: options.metrics.volatility,
    hasBoundedPeriod,
    periodStartDateLocal,
    periodEndDateLocal,
    preset: options.preset,
  });

  const {
    transferAmountNormalizedTotal,
    transferFeeNormalizedTotal,
    transferFeeCount,
    transferAmountRateMissingCount,
    transferFeeRateMissingCount,
    linkedToTransferCount,
    linkedToTradeCount,
  } = computeTransferMetrics(txRows, trRows);

  const { cashflowAdjusted, operatingIncome, operatingExpense, operatingNet, operatingSavingsRate } =
    computeCashflowAdjusted(txRows, trRows);

  const { data: genAssetsRaw } = await supabase
    .from("investment_assets" as never)
    .select("id,name,asset_class,currency,quantity,cost_basis,valuation_mode,current_unit_price,current_value,principal_amount,interest_rate,tax_rate,start_date,maturity_date,price_updated_at,status")
    .order("created_at", { ascending: false }) as unknown as { data: Record<string, unknown>[] | null };
  const generalizedAssetsSnap = (genAssetsRaw || []).filter((a) => a.status === "active" || a.status === "matured");
  const { data: genEventsRaw } = await supabase.from("investment_asset_events" as never).select("id,asset_id,event_type,quantity_delta,unit_price,gross_amount,fee_amount,tax_amount,net_amount,realized_pnl,cost_basis_before,cost_basis_after,quantity_before,quantity_after,event_date,notes,skip_cash_impact,currency,account_id") .order("event_date", { ascending: false }) as unknown as { data: Record<string, unknown>[] | null };
  const generalizedEventsSnap = (genEventsRaw || []);
  const { data: legacyIncomeRaw } = await supabase.from("legacy_investment_incomes" as never).select("id,asset_kind,holding_id,symbol,amount,currency,income_date,notes,account_id,skip_cash_impact,transaction_id,created_at").order("income_date", { ascending: false }) as unknown as { data: Record<string, unknown>[] | null };
  const legacyInvestmentIncomesSnap = (legacyIncomeRaw || []);
  const {
    cashAndBankNormalized,
    uninvestedBrokerageCashNormalized,
    totalLiquidCashNormalized,
    totalInvestedMarket,
    totalCostBasis,
    totalUnrealized,
    activeHoldingsCount,
    investedMarketByClass,
    costByClass,
    totalAssetsNormalized,
    totalLiabilitiesNormalized,
    totalReceivablesNormalized,
    netWorthNormalized,
    allocationPct,
    hasMissingNetWorthRate,
    netWorthKpi,
  } = computeNetWorthSnapshot(accountsSnapRaw, holdingsSnap, debtsSnap, baseCurrency, rates, generalizedAssetsSnap, goalsSnap);

  const portfolioPerformance = computePortfolioPerformance(tradeRows, {
    baseCurrency,
    rates,
    hasMissingNetWorthRate,
    activeHoldingsCount,
    totalCostBasis,
    totalInvestedMarket,
    totalUnrealized,
  });

  const { topExpenseTx, topIncomeTx, highlights } = buildTopTransactionsAndHighlights(txRows, {
    topTransactionsEnabled: options.metrics.topTransactions,
    highlightsEnabled: options.metrics.highlights,
    ledger,
    baseCurrency,
    lang,
    operatingNet,
    netWorthNormalized,
    totalAssetsNormalized,
    totalLiabilitiesNormalized,
    totalInvestedMarket,
    prevMetrics,
  });

  const generatedAt = new Date().toISOString();
  const fxRatesStructured = Object.fromEntries(Object.entries(rates).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k, Number(v)]));
  const ts = generatedAt.slice(0, 10);

  const summaryName = `wealth-ai-summary-${ts}.md`;
  const txName = `transactions-${ts}.csv`;
  const trName = `transfers-${ts}.csv`;
  const tradesName = `trades-${ts}.csv`;
  const contextName = `context-${ts}.json`;

  const tradeRateMissingCount = tradeRows.filter((t) => t.net_amount_rate_missing || t.realized_pnl_rate_missing).length;
  const hasMissingRates = rateMissingTxCount > 0 || transferAmountRateMissingCount > 0 || transferFeeRateMissingCount > 0 || hasMissingNetWorthRate || tradeRateMissingCount > 0;

  const manifest = buildAiExportManifest({
    generatedAt,
    timeZone,
    preset: options.preset,
    periodStartDateLocal,
    periodEndDateLocal,
    rangeStart,
    rangeEnd,
    periodResolution,
    actualDataRange,
    baseCurrency,
    fxSource,
    fxAsOf,
    fxFetchedAt,
    hasMissingRates,
    summaryName,
    txName,
    trName,
    tradesName,
    contextName,
    includeTransactionsCsv: options.includeTransactionsCsv,
    includeTransfersCsv: options.includeTransfersCsv,
    includeTradesCsv,
    includeContextJson: options.includeContextJson,
    txCount: txRows.length,
    trCount: trRows.length,
    tradeCount: tradeRows.length,
    trendLength: trend.length,
    byCategoryLength: byCategory.length,
    topExpenseCount: topExpenseTx.length,
    topIncomeCount: topIncomeTx.length,
    holdingsCount: holdingsSnap.length,
  });

  const definitions = buildAiExportDefinitions({
    hasMissingRates,
    baseCurrency,
    cashflowAdjustedBasis: cashflowAdjusted.basis,
    includeTransactionsCsv: options.includeTransactionsCsv,
    includeTransfersCsv: options.includeTransfersCsv,
    includeTradesCsv,
  });

  const kpi = buildAiExportKpi({
    hasMissingRates,
    manifest,
    perDayDenom,
    preset: options.preset,
    ledger,
    cashflowAdjusted,
    netWorthKpi,
    portfolioPerformance,
    byOriginalCurrency,
    averagesMedian: options.metrics.averagesMedian,
    incomeVals,
    expenseVals,
    perDayMetrics,
    noSpendDaysEnabled: options.metrics.noSpendDays,
    noSpend,
    volatilityEnabled: options.metrics.volatility,
    volatility,
    comparePrevious: options.metrics.comparePrevious,
    prevMetrics,
    trendEnabled: options.metrics.trend,
    trendGranularity,
    trend,
    hasBoundedPeriod,
    trCount: trRows.length,
    baseCurrency,
    transferAmountNormalizedTotal,
    transferFeeNormalizedTotal,
    transferFeeCount,
    transferAmountRateMissingCount,
    transferFeeRateMissingCount,
    linkedToTransferCount,
    linkedToTradeCount,
    tradeCount: tradeRows.length,
    fxSource,
    fxAsOf,
    fxFetchedAt,
    fxNote,
    fxRatesStructured,
  });

  const summaryMd = buildAiExportSummaryMarkdown({
    manifest,
    definitions,
    kpi,
    generatedAt,
    timeZone,
    preset: options.preset,
    periodStartDateLocal,
    periodEndDateLocal,
    rangeStart,
    rangeEnd,
    periodResolution,
    actualDataRange,
    baseCurrency,
    lang,
    compact,
    fxSource,
    fxAsOf,
    fxFetchedAt,
    fxRatesStructured,
    rates,
    trendEnabled: options.metrics.trend,
    trendGranularity,
    trend,
    breakdownsEnabled: options.metrics.breakdowns,
    byCategory,
    topTransactionsEnabled: options.metrics.topTransactions,
    topExpenseTx,
    topIncomeTx,
    highlights,
    ledger,
    operatingIncome,
    operatingExpense,
    operatingNet,
    operatingSavingsRate,
    netWorthNormalized,
    totalAssetsNormalized,
    totalLiabilitiesNormalized,
    totalReceivablesNormalized,
    totalLiquidCashNormalized,
    totalInvestedMarket,
    totalUnrealized,
    cashAndBankNormalized,
    uninvestedBrokerageCashNormalized,
    totalCostBasis,
    investedMarketByClass,
    costByClass,
    allocationPct,
    portfolioPerformance,
    txRows,
    trRows,
    tradeRows,
    transferAmountNormalizedTotal,
    transferFeeNormalizedTotal,
    holdingsSnap,
    accountsSnapRaw,
    debtsSnap,
    budgetsSnap,
    budgetCaveat,
    linkedToTransferCount,
    linkedToTradeCount,
    rateMissingTxCount,
    transferAmountRateMissingCount,
    transferFeeRateMissingCount,
    hasMissingNetWorthRate,
    byAccount,
    byTag,
    recurringSnap,
  });

  // Don't build CSV strings the user did not ask for (files are filtered
  // by the same flags in buildAiExportContextAndFiles).
  const { txCsv, trCsv, tradesCsv } = buildCsvExports(
    options.includeTransactionsCsv ? txRows : [],
    options.includeTransfersCsv ? trRows : [],
    includeTradesCsv ? tradeRows : [],
  );

  const { files } = buildAiExportContextAndFiles({
    manifest,
    kpi,
    definitions,
    summaryName,
    summaryMd,
    txName,
    txCsv,
    trName,
    trCsv,
    tradesName,
    tradesCsv,
    contextName,
    includeTransactionsCsv: options.includeTransactionsCsv,
    includeTransfersCsv: options.includeTransfersCsv,
    includeTradesCsv,
    includeContextJson: options.includeContextJson,
    accountsSnapRaw,
    holdingsSnap,
    debtsSnap,
    budgetsSnap,
    goalsSnap,
    recurringSnap,
    generalizedAssetsSnap,
    generalizedEventsSnap,
    legacyInvestmentIncomesSnap,
    budgetCaveat,
  });

  if (files.length === 1) {
    return { filename: summaryName, mime: "text/markdown", content: summaryMd, encoding: "utf-8" };
  }

  const zip = new JSZip();
  const folderName = `pocketly-ai-wealth-export-${ts}`;
  const folder = zip.folder(folderName);
  if (!folder) throw new Error("Failed to create export bundle");
  for (const f of files) folder.file(f.name, f.content);
  const b64 = await zip.generateAsync({ type: "base64" });
  return { filename: `${folderName}.zip`, mime: "application/zip", content: b64, encoding: "base64" };
}