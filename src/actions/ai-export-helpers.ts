import { convertAmountSafe, type ForexRatesMap } from "@/lib/utils/currency";
import { getLatestForexRates } from "@/actions/exchange-rate";
import { getCleanDescription } from "@/lib/utils/description";
import { findBracketTag } from "@/lib/utils/bracket-tags";
import { normalizeStoredItems } from "@/lib/utils/transaction-items";
import { formatCategoryName } from "@/lib/utils/category-i18n";
import {
  getLocalDateRangeBoundsUTC,
  getEndDateStringForPeriod,
  getZonedDateString,
  getCurrentMonthDateStrings,
} from "@/lib/utils/date";
import type { AssetPrice } from "@/lib/net-worth/prices";
import { computeAssetValuation } from "@/lib/investments/asset-math";
import type { createServerSupabaseClient } from "@/lib/supabase/server";
import type { AiExportOptions } from "./ai-export";

type ServerSupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>;

/** One split-payment leg of a transaction (transaction_splits row). */
export interface TxPaymentSplit {
  account_id: string;
  account_name: string;
  amount: number;
  currency: string;
  sort_order: number;
}

export interface TxRow {
  id: string;
  date: string;
  date_local: string;
  type: "income" | "expense";
  amount_original: number;
  currency_original: string;
  amount_normalized: number | null;
  base_currency: string;
  account_name: string;
  account_currency: string;
  category_key: string;
  category_name: string;
  category_name_display: string;
  description_raw: string;
  description_clean: string;
  /** Isi tag [Memo: ...] bila ada. */
  memo: string;
  /** Isi tag [Charges: ...] bila ada (pajak/service/diskono/dll). */
  charges: string;
  tags: string[];
  items_json: string;
  transfer_id_ref: string | null;
  /** Actual trade id when linked (related_trade_ref = <trade_id>) for reconciliation with trades.csv. */
  related_trade_ref: string | null;
  stock_trade_id: string | null;
  crypto_trade_id: string | null;
  etf_trade_id: string | null;
  investment_asset_event_id?: string | null;
  created_at: string;
  /** Primary-leg account id (transactions.account_id); see payment_splits for all legs. */
  account_id: string;
  category_id: string | null;
  rate_missing?: boolean;
  /** Split-payment legs sorted by sort_order; empty/single-leg for normal rows. */
  payment_splits: TxPaymentSplit[];
}

export interface TransferRow {
  id: string;
  date: string;
  date_local: string;
  from_account: string;
  to_account: string;
  from_account_id: string;
  to_account_id: string;
  from_account_type: string | null;
  to_account_type: string | null;
  amount_original: number;
  from_currency: string;
  to_currency: string;
  amount_normalized_from: number | null;
  base_currency: string;
  exchange_rate: number | null;
  fee_amount: number | null;
  fee_currency: string;
  fee_mode: string | null;
  net_amount: number | null;
  fee_normalized_base: number | null;
  exchange_rate_as_of: string | null;
  rate_source: string | null;
  description: string;
  amount_rate_missing?: boolean;
  fee_rate_missing?: boolean;
}

export interface RecurringSnapshotRow {
  id: string;
  name: string;
  type: string;
  amount: number;
  currency: string;
  frequency: string;
  interval_count: number;
  next_due_date: string | null;
  end_date: string | null;
  auto_process: boolean;
  account_name: string;
  category_name: string;
}

export interface TradeRow {
  trade_id: string;
  date_iso: string;
  date_local: string;
  asset_class: "stock" | "etf" | "crypto";
  symbol: string;
  type: "buy" | "sell";
  account_name: string;
  quantity: number;
  lots: number | null;
  price_per_unit: number;
  settlement_currency: string;
  gross_amount: number;
  fee_amount: number;
  stamp_duty: number;
  net_amount_original: number;
  net_amount_normalized: number | null;
  base_currency: string;
  exchange_rate_to_base: number | null;
  rate_as_of: string | null;
  rate_source: string | null;
  cost_basis_sold: number | null;
  realized_pnl_normalized: number | null;
  notes: string;
  net_amount_rate_missing?: boolean;
  realized_pnl_rate_missing?: boolean;
}

export function parseBound(value?: string): string | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new Error("Invalid date range");
  return d.toISOString();
}

export function isYmd(s?: string): s is string {
  return !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

export function csvCell(value: string | number | null | undefined): string {
  const s = value === null || value === undefined ? "" : String(value);
  return `"${s.replace(/"/g, '""')}"`;
}

export function round2(n: number): number;
export function round2(n: number | null | undefined): number | null;
export function round2(n: number | null | undefined): number | null {
  if (n === null || n === undefined || !Number.isFinite(n)) return null;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
export function roundN(n: number, d?: number): number;
export function roundN(n: number | null | undefined, d?: number): number | null;
export function roundN(n: number | null | undefined, d = 8): number | null {
  if (n === null || n === undefined || !Number.isFinite(n)) return null;
  const p = 10 ** d;
  return Math.round((n + Number.EPSILON) * p) / p;
}
export function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
export function sum(nums: number[]) {
  return nums.reduce((a, b) => a + b, 0);
}
export function pctValue(part: number, total: number): number | null {
  if (!total) return null;
  return round2((part / total) * 100);
}
export function fmtNum(n: number | null | undefined, lang: "id" | "en") {
  if (n === null || n === undefined || Number.isNaN(n)) return "n/a";
  return new Intl.NumberFormat(lang === "id" ? "id-ID" : "en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
}
export function fmtMaybeNum(n: number | null | undefined, lang: "id" | "en") {
  return fmtNum(n, lang);
}
export function fmtMoney(n: number | null | undefined, cur: string, lang: "id" | "en") {
  return `${cur} ${fmtNum(n, lang)}`;
}
export function dateKeyFromIsoLocal(iso: string, tz: string) {
  return getZonedDateString(new Date(iso), tz);
}
export function diffDaysBounds(startIso: string, endIsoExclusive: string) {
  const a = new Date(startIso).getTime();
  const b = new Date(endIsoExclusive).getTime();
  return Math.max(1, Math.round((b - a) / 86400000));
}
export function addMonthsYmd(periodStart: string, months: number): string {
  const [y, m] = periodStart.split("-").map(Number);
  const idx = y * 12 + (m - 1) + months;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return `${ny}-${String(nm).padStart(2, "0")}-01`;
}
export function localDateSpanDays(startYmd: string, endYmdInclusive: string): number {
  const [y1, m1, d1] = startYmd.split("-").map(Number);
  const [y2, m2, d2] = endYmdInclusive.split("-").map(Number);
  const a = Date.UTC(y1, m1 - 1, d1);
  const b = Date.UTC(y2, m2 - 1, d2);
  return Math.max(1, Math.round((b - a) / 86400000) + 1);
}
export function previousCalendarBounds(
  startDateLocal: string | null,
  endDateLocal: string | null,
  rangeStart: string | null,
  rangeEnd: string | null,
  timeZone: string,
) {
  if (!rangeStart || !rangeEnd) return null;
  if (startDateLocal && endDateLocal) {
    const isMonthAligned = startDateLocal.endsWith("-01") && endDateLocal === getEndDateStringForPeriod(startDateLocal);
    if (isMonthAligned) {
      const [y, m] = startDateLocal.split("-").map(Number);
      const startIdx = y * 12 + (m - 1);
      const [ey, em] = endDateLocal.slice(0, 7).split("-").map(Number);
      const endIdx = ey * 12 + (em - 1);
      const monthSpan = endIdx - startIdx + 1;
      const prevStart = addMonthsYmd(startDateLocal, -monthSpan);
      const prevEndMonth = addMonthsYmd(startDateLocal, -1);
      const prevEnd = getEndDateStringForPeriod(prevEndMonth);
      const b = getLocalDateRangeBoundsUTC(prevStart, prevEnd, timeZone);
      return { start: b.startUtc, end: b.endUtcExclusive, startDateLocal: prevStart, endDateLocal: prevEnd };
    }
    const span = localDateSpanDays(startDateLocal, endDateLocal);
    const [y1, m1, d1] = startDateLocal.split("-").map(Number);
    const prevEndDate = new Date(Date.UTC(y1, m1 - 1, d1 - 1));
    const prevStartDate = new Date(Date.UTC(y1, m1 - 1, d1 - span));
    const prevStartY = prevStartDate.toISOString().slice(0, 10);
    const prevEndY = prevEndDate.toISOString().slice(0, 10);
    const b = getLocalDateRangeBoundsUTC(prevStartY, prevEndY, timeZone);
    return { start: b.startUtc, end: b.endUtcExclusive, startDateLocal: prevStartY, endDateLocal: prevEndY };
  }
  const a = new Date(rangeStart).getTime();
  const b = new Date(rangeEnd).getTime();
  const len = b - a;
  if (!(len > 0)) return null;
  return { start: new Date(a - len).toISOString(), end: new Date(a).toISOString(), startDateLocal: null, endDateLocal: null };
}
export function computeLedgerMetrics(rows: Pick<TxRow, "type" | "amount_normalized" | "category_id">[], baseCurrency: string) {
  const incomes = rows.filter((r) => r.type === "income");
  const expenses = rows.filter((r) => r.type === "expense");
  const incomeKnown = incomes.filter((r) => r.amount_normalized != null);
  const expenseKnown = expenses.filter((r) => r.amount_normalized != null);
  const income = round2(sum(incomeKnown.map((r) => r.amount_normalized as number)));
  const expense = round2(sum(expenseKnown.map((r) => r.amount_normalized as number)));
  const net = round2((income ?? 0) - (expense ?? 0));
  const rateMissingCount = rows.filter((r) => r.amount_normalized == null).length;
  return {
    base_currency: baseCurrency,
    income_normalized: income ?? 0,
    expense_normalized: expense ?? 0,
    net_cashflow_normalized: net ?? 0,
    tx_count_ledger: rows.length,
    income_count: incomes.length,
    expense_count: expenses.length,
    uncategorized_count: rows.filter((r) => !r.category_id).length,
    rate_missing_count: rateMissingCount,
  };
}
export function topN<T>(arr: T[], n: number, score: (x: T) => number) {
  return [...arr].sort((a, b) => score(b) - score(a)).slice(0, n);
}
export function metricWithMeta<T>(value: T, available: boolean, reason: string | null = null) {
  return { value, available, reason };
}
export function cmpPct(delta: number, base: number) {
  if (base === 0) return metricWithMeta<number | null>(null, false, "baseline_zero");
  return metricWithMeta<number | null>(round2((delta / base) * 100), true, null);
}
export function localDayKeysBetween(startYmd: string, endYmdInclusive: string): string[] {
  const out: string[] = [];
  const [y1, m1, d1] = startYmd.split("-").map(Number);
  const [y2, m2, d2] = endYmdInclusive.split("-").map(Number);
  let cur = Date.UTC(y1, m1 - 1, d1);
  const end = Date.UTC(y2, m2 - 1, d2);
  while (cur <= end) {
    out.push(new Date(cur).toISOString().slice(0, 10));
    cur += 86400000;
  }
  return out;
}
export function isTradeLinkedTx(r: Pick<TxRow, "related_trade_ref" | "stock_trade_id" | "crypto_trade_id" | "etf_trade_id" | "investment_asset_event_id">) {
  return !!(r.related_trade_ref || r.stock_trade_id || r.crypto_trade_id || r.etf_trade_id || r.investment_asset_event_id);
}
export function normalizeToBase(amount: number, currency: string, baseCurrency: string, rates: ForexRatesMap) {
  return round2(convertAmountSafe(amount || 0, currency || "IDR", baseCurrency, rates));
}

export function convertToBaseWithMissing(
  amount: number,
  currency: string,
  baseCurrency: string,
  rates: ForexRatesMap,
): { value: number | null; rateMissing: boolean } {
  const from = currency || "IDR";
  const to = baseCurrency || "IDR";
  if (from === to) return { value: round2(Number(amount) || 0), rateMissing: false };
  const converted = convertAmountSafe(amount || 0, from, to, rates);
  if (converted === null) return { value: null, rateMissing: true };
  return { value: round2(converted), rateMissing: false };
}

export function resolveExportPeriod(options: AiExportOptions, timeZone: string) {
  // Resolve period bounds in user-local calendar intent, half-open [rangeStart, rangeEnd)
  let rangeStart: string | null = null;
  let rangeEnd: string | null = null;
  let periodStartDateLocal: string | null = null;
  let periodEndDateLocal: string | null = null; // inclusive calendar end
  let periodResolution = "";

  if (options.preset === "all") {
    rangeStart = null;
    rangeEnd = null;
    periodStartDateLocal = null;
    periodEndDateLocal = null;
    periodResolution = "all_available_records";
  } else if (options.preset === "custom") {
    if (isYmd(options.customStartDate) && isYmd(options.customEndDate)) {
      if (options.customStartDate > options.customEndDate) throw new Error("Invalid date range");
      periodStartDateLocal = options.customStartDate;
      periodEndDateLocal = options.customEndDate;
      const b = getLocalDateRangeBoundsUTC(periodStartDateLocal, periodEndDateLocal, timeZone);
      rangeStart = b.startUtc;
      rangeEnd = b.endUtcExclusive;
      periodResolution = "custom_local_calendar_dates_via_user_timezone";
    } else {
      // backward-compat ISO bounds
      rangeStart = parseBound(options.rangeStart) || null;
      rangeEnd = parseBound(options.rangeEnd) || null;
      if (rangeStart && rangeEnd) {
        if (rangeStart >= rangeEnd) throw new Error("Invalid date range");
        periodStartDateLocal = getZonedDateString(new Date(rangeStart), timeZone);
        // exclusive end -> inclusive end local
        const endMinus1 = new Date(new Date(rangeEnd).getTime() - 1);
        periodEndDateLocal = getZonedDateString(endMinus1, timeZone);
        periodResolution = "custom_iso_bounds_interpreted_as_instants";
      } else {
        throw new Error("Invalid date range");
      }
    }
  } else {
    // presets computed from 'today' in user timezone
    const { startDate: thisMonthStart, endDate: thisMonthEnd } = getCurrentMonthDateStrings(timeZone);
    if (options.preset === "thisMonth") {
      periodStartDateLocal = thisMonthStart;
      periodEndDateLocal = thisMonthEnd;
    } else if (options.preset === "lastMonth") {
      periodStartDateLocal = addMonthsYmd(thisMonthStart, -1);
      periodEndDateLocal = getEndDateStringForPeriod(periodStartDateLocal);
    } else if (options.preset === "thisYear") {
      const year = thisMonthStart.slice(0, 4);
      periodStartDateLocal = `${year}-01-01`;
      periodEndDateLocal = `${year}-12-31`;
    }
    if (periodStartDateLocal && periodEndDateLocal) {
      const b = getLocalDateRangeBoundsUTC(periodStartDateLocal, periodEndDateLocal, timeZone);
      rangeStart = b.startUtc;
      rangeEnd = b.endUtcExclusive;
      periodResolution = "preset_computed_from_user_timezone_today";
    }
  }

  return { rangeStart, rangeEnd, periodStartDateLocal, periodEndDateLocal, periodResolution };
}

export async function fetchExportFxRates(supabase: ServerSupabaseClient) {
  // FX rates (USD-base map) + structured meta
  let rates: ForexRatesMap = { USD: 1 };
  let fxSource = "fallback_minimal";
  let fxFetchedAt: string | null = null;
  let fxAsOf: string | null = null;
  let fxNote = "minimal USD-base rates only (latest fetch unavailable); normalized amounts use latest available rates, not historical per-transaction rates; export-normalization fields, not historical native truth";
  try {
    const fxSelectWithMeta = "target_currency, rate, fetched_at, as_of, source";
    const fxSelectLegacy = "target_currency, rate, fetched_at";
    type FxRow = { target_currency?: string | null; rate?: number | string | null; fetched_at?: string | null; as_of?: string | null; source?: string | null };
    let fxRows: FxRow[] | null = null;
    const fxPrimary = await supabase
      .from("exchange_rates")
      .select(fxSelectWithMeta)
      .eq("base_currency", "USD")
      .order("fetched_at", { ascending: false })
      .limit(50);
    if (!fxPrimary.error) {
      fxRows = (fxPrimary.data ?? []) as FxRow[];
    } else {
      const fxFallback = await supabase
        .from("exchange_rates")
        .select(fxSelectLegacy)
        .eq("base_currency", "USD")
        .order("fetched_at", { ascending: false })
        .limit(50);
      fxRows = (fxFallback.data ?? []) as FxRow[];
    }
    const seen = new Set<string>();
    let latest: string | null = null;
    for (const r of fxRows || []) {
      const row = r;
      if (!row.target_currency || !row.rate || seen.has(row.target_currency)) continue;
      seen.add(row.target_currency);
      rates[row.target_currency] = Number(row.rate);
      const rowAsOf = (row.as_of || row.fetched_at || null) as string | null;
      if (!latest && (row.fetched_at || row.as_of)) {
        latest = (row.fetched_at || row.as_of || null) as string | null;
        fxAsOf = rowAsOf;
        fxSource = (row.source as string | null | undefined) || "latest_stored_exchange_rates";
        fxFetchedAt = (row.fetched_at || null) as string | null;
      }
    }
    if (seen.size > 0) {
      fxNote = "latest stored exchange rates (USD base); normalized amounts use latest available rates, not historical per-transaction rates; export-normalization fields, not historical native truth";
      if (!fxSource || fxSource === "fallback_default") fxSource = "latest_stored_exchange_rates";
      if (!fxFetchedAt) fxFetchedAt = latest;
      if (!fxAsOf) fxAsOf = latest;
    } else {
      try {
        rates = await getLatestForexRates();
        fxSource = "latest_stored_exchange_rates_action";
        fxNote = "latest stored exchange rates (USD base); normalized amounts use latest available rates, not historical per-transaction rates; export-normalization fields, not historical native truth";
      } catch { /* keep default */ }
    }
  } catch {
    try {
      rates = await getLatestForexRates();
      fxSource = "latest_stored_exchange_rates_action";
      fxNote = "latest stored exchange rates (USD base); normalized amounts use latest available rates, not historical per-transaction rates; export-normalization fields, not historical native truth";
    } catch {
      rates = { USD: 1 };
      fxSource = "fallback_minimal";
      fxNote = "minimal USD-base rates only (failed to load latest rates); normalized amounts use latest available rates, not historical per-transaction rates; export-normalization fields, not historical native truth; amounts may be incomplete where rates are missing";
    }
  }
  return { rates, fxSource, fxFetchedAt, fxAsOf, fxNote };
}

export function mapTxRows(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rawTx: any[],
  baseCurrency: string,
  rates: ForexRatesMap,
  timeZone: string,
  lang: "id" | "en",
): TxRow[] {
  const uncatLabel = lang === "id" ? "Tanpa Kategori" : "Uncategorized";
  return rawTx.map((t) => {
    const currencyOriginal = t.currency || t.account?.currency || "IDR";
    const amountOriginal = Number(t.amount) || 0;
    const amountConv = convertToBaseWithMissing(amountOriginal, currencyOriginal, baseCurrency, rates);
    const amount_normalized = amountConv.value;
    const categoryName = t.category?.name || "";
    // AI receives clean items only: per-item sharing metadata (shareCount /
    // mySubtotal from the form's patungan controls) is stripped. The row
    // amount already reflects the user's own portion, and share annotations
    // only invite double-counting full line prices.
    const items = (normalizeStoredItems(t.items) || []).map((item) => ({
      name: item.name,
      quantity: item.quantity ?? "1",
      price: item.price ?? "",
      ...(item.subtotal != null ? { subtotal: item.subtotal } : {}),
    }));
    // Reconciliation: related_trade_ref references the actual <trade_id> for trade-linked mirror rows
    const tradeId = t.stock_trade_id || t.crypto_trade_id || t.etf_trade_id || t.investment_asset_event_id || null;
    const paymentSplits: TxPaymentSplit[] = (Array.isArray(t.payments) ? [...t.payments] : [])
      .sort((a, b) => (Number(a?.sort_order) || 0) - (Number(b?.sort_order) || 0))
      .map((leg) => ({
        account_id: leg?.account_id || "",
        account_name: leg?.account?.name || "",
        amount: Number(leg?.amount) || 0,
        currency: String(leg?.currency || currencyOriginal).toUpperCase(),
        sort_order: Number(leg?.sort_order) || 0,
      }));
    return {
      id: t.id,
      date: t.transaction_date,
      date_local: dateKeyFromIsoLocal(t.transaction_date, timeZone),
      type: t.type,
      amount_original: amountOriginal,
      currency_original: currencyOriginal,
      amount_normalized,
      base_currency: baseCurrency,
      account_name: t.account?.name || "",
      account_currency: t.account?.currency || currencyOriginal,
      category_key: categoryName || "__uncategorized__",
      category_name: categoryName,
      category_name_display: categoryName ? formatCategoryName(categoryName, lang) : uncatLabel,
      description_raw: t.description || "",
      description_clean: getCleanDescription(t.description) || "",
      memo: (() => {
        const tag = findBracketTag(t.description || "", "Memo");
        return tag ? tag.inner.trim() : "";
      })(),
      charges: (() => {
        const tag = findBracketTag(t.description || "", "Charges");
        return tag ? tag.inner.trim() : "";
      })(),
      tags: Array.isArray(t.tags) ? t.tags : [],
      items_json: items.length ? JSON.stringify(items) : "",
      transfer_id_ref: t.transfer_id || null,
      related_trade_ref: tradeId,
      stock_trade_id: t.stock_trade_id || null,
      crypto_trade_id: t.crypto_trade_id || null,
      etf_trade_id: t.etf_trade_id || null,
      investment_asset_event_id: t.investment_asset_event_id || null,
      created_at: t.created_at || "",
      account_id: t.account_id || "",
      category_id: t.category_id || null,
      rate_missing: amountConv.rateMissing || undefined,
      payment_splits: paymentSplits,
    };
  });
}

export function mapTransferRows(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rawTr: any[],
  baseCurrency: string,
  rates: ForexRatesMap,
  timeZone: string,
  fxAsOf: string | null,
  fxSource: string,
): TransferRow[] {
  return rawTr.map((tr) => {
    const amountOriginal = Number(tr.amount) || 0;
    const fromCurrency = tr.from_currency || "IDR";
    const feeAmount = tr.fee_amount != null ? Number(tr.fee_amount) : null;
    const amountConv = convertToBaseWithMissing(amountOriginal, fromCurrency, baseCurrency, rates);
    const feeConv = feeAmount != null ? convertToBaseWithMissing(feeAmount, fromCurrency, baseCurrency, rates) : null;
    return {
      id: tr.id,
      date: tr.transfer_date,
      date_local: dateKeyFromIsoLocal(tr.transfer_date, timeZone),
      from_account: tr.from_account?.name || "",
      to_account: tr.to_account?.name || "",
      from_account_id: tr.from_account_id || "",
      to_account_id: tr.to_account_id || "",
      from_account_type: tr.from_account?.type || null,
      to_account_type: tr.to_account?.type || null,
      amount_original: amountOriginal,
      from_currency: fromCurrency,
      to_currency: tr.to_currency || "",
      amount_normalized_from: amountConv.value,
      base_currency: baseCurrency,
      exchange_rate: tr.exchange_rate_used ?? null,
      fee_amount: feeAmount,
      fee_currency: fromCurrency,
      fee_mode: tr.fee_mode ?? null,
      net_amount: tr.net_amount ?? null,
      fee_normalized_base: feeConv ? feeConv.value : null,
      exchange_rate_as_of: tr.exchange_rate_as_of ?? fxAsOf,
      rate_source: tr.exchange_rate_source ?? fxSource,
      description: tr.description || "",
      amount_rate_missing: amountConv.rateMissing || undefined,
      fee_rate_missing: feeConv?.rateMissing || undefined,
    };
  });
}

export function buildTradeRows(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  stockTrades: any[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  cryptoTrades: any[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  etfTrades: any[],
  baseCurrency: string,
  rates: ForexRatesMap,
  timeZone: string,
  fxAsOf: string | null,
  fxSource: string,
): TradeRow[] {
  // Unified trades rows (period) from actual trade tables: buy/sell only
  const tradeRows: TradeRow[] = [];
  for (const t of stockTrades) {
    const settlementCurrency = t.currency || t.account?.currency || "IDR";
    const lots = t.lots != null ? Number(t.lots) : (t.shares != null ? Number(t.shares) / 100 : null);
    const shares = t.shares != null ? Number(t.shares) : (t.lots != null ? Number(t.lots) * 100 : 0);
    const quantity = shares || (lots != null ? lots * 100 : 0);
    const pricePerUnit = t.price_per_share != null ? Number(t.price_per_share) : (quantity ? Number(t.net_amount || 0) / quantity : 0);
    const grossAmount = quantity * pricePerUnit;
    const stampDuty = Number(t.stamp_duty || 0);
    const netAmountStored = Number(t.net_amount || 0);
    // Best-effort cash effect from real fields: buy cash out ~= net_amount + stamp_duty; sell cash in ~= net_amount - stamp_duty.
    const netAmountOriginal = t.type === "buy" ? netAmountStored + stampDuty : netAmountStored - stampDuty;
    const costBasisSold = t.type === "sell" ? Number(t.buy_cost || 0) : null;
    const realizedPnlOrig = t.type === "sell" && t.realized_pnl != null ? Number(t.realized_pnl) : null;
    const netConv = convertToBaseWithMissing(netAmountOriginal, settlementCurrency, baseCurrency, rates);
    const fxConv = convertToBaseWithMissing(1, settlementCurrency, baseCurrency, rates);
    const realizedConv = realizedPnlOrig != null ? convertToBaseWithMissing(realizedPnlOrig, settlementCurrency, baseCurrency, rates) : null;
    tradeRows.push({
      trade_id: t.id,
      date_iso: t.trade_date,
      date_local: dateKeyFromIsoLocal(t.trade_date, timeZone),
      asset_class: "stock",
      symbol: String(t.ticker || "").toUpperCase(),
      type: t.type,
      account_name: t.account?.name || "",
      quantity,
      lots,
      price_per_unit: pricePerUnit,
      settlement_currency: settlementCurrency,
      gross_amount: round2(grossAmount),
      fee_amount: 0,
      stamp_duty: round2(stampDuty),
      net_amount_original: round2(netAmountOriginal),
      net_amount_normalized: netConv.value,
      base_currency: baseCurrency,
      exchange_rate_to_base: fxConv.value,
      rate_as_of: fxAsOf,
      rate_source: fxSource,
      cost_basis_sold: costBasisSold != null ? round2(costBasisSold) : null,
      realized_pnl_normalized: realizedConv ? realizedConv.value : null,
      notes: t.notes || "",
      net_amount_rate_missing: netConv.rateMissing || undefined,
      realized_pnl_rate_missing: realizedConv?.rateMissing || undefined,
    });
  }
  for (const t of cryptoTrades) {
    const settlementCurrency = t.currency || t.fee_currency || t.account?.currency || "IDR";
    const quantity = Number(t.quantity || 0);
    const grossAmount = Number(t.gross_amount || 0);
    const feeAmount = Number(t.fee_amount || 0);
    const pricePerUnit = t.price_per_unit != null ? Number(t.price_per_unit) : (quantity ? grossAmount / quantity : 0);
    const netAmountOriginal = t.type === "buy" ? grossAmount + feeAmount : grossAmount - feeAmount;
    const costBasisSold = t.type === "sell" ? Number(t.cost_basis || 0) : null;
    const realizedPnlOrig = t.type === "sell" && t.realized_pnl != null ? Number(t.realized_pnl) : null;
    const netConv = convertToBaseWithMissing(netAmountOriginal, settlementCurrency, baseCurrency, rates);
    const fxConv = convertToBaseWithMissing(1, settlementCurrency, baseCurrency, rates);
    const realizedConv = realizedPnlOrig != null ? convertToBaseWithMissing(realizedPnlOrig, settlementCurrency, baseCurrency, rates) : null;
    tradeRows.push({
      trade_id: t.id,
      date_iso: t.trade_date,
      date_local: dateKeyFromIsoLocal(t.trade_date, timeZone),
      asset_class: "crypto",
      symbol: String(t.symbol || "").toUpperCase(),
      type: t.type,
      account_name: t.account?.name || "",
      quantity,
      lots: null,
      price_per_unit: pricePerUnit,
      settlement_currency: settlementCurrency,
      gross_amount: round2(grossAmount),
      fee_amount: round2(feeAmount),
      stamp_duty: 0,
      net_amount_original: round2(netAmountOriginal),
      net_amount_normalized: netConv.value,
      base_currency: baseCurrency,
      exchange_rate_to_base: fxConv.value,
      rate_as_of: fxAsOf,
      rate_source: fxSource,
      cost_basis_sold: costBasisSold != null ? round2(costBasisSold) : null,
      realized_pnl_normalized: realizedConv ? realizedConv.value : null,
      notes: t.notes || "",
      net_amount_rate_missing: netConv.rateMissing || undefined,
      realized_pnl_rate_missing: realizedConv?.rateMissing || undefined,
    });
  }
  for (const t of etfTrades) {
    const settlementCurrency = t.currency || t.account?.currency || "IDR";
    const quantity = Number(t.quantity || 0);
    const grossAmount = Number(t.gross_amount || 0);
    const feeAmount = Number(t.fee_amount || 0);
    const pricePerUnit = t.price_per_unit != null ? Number(t.price_per_unit) : (quantity ? grossAmount / quantity : 0);
    const netAmountOriginal = t.type === "buy" ? grossAmount + feeAmount : grossAmount - feeAmount;
    const costBasisSold = t.type === "sell" ? Number(t.buy_cost || 0) : null;
    const realizedPnlOrig = t.type === "sell" && t.realized_pnl != null ? Number(t.realized_pnl) : null;
    const netConv = convertToBaseWithMissing(netAmountOriginal, settlementCurrency, baseCurrency, rates);
    const fxConv = convertToBaseWithMissing(1, settlementCurrency, baseCurrency, rates);
    const realizedConv = realizedPnlOrig != null ? convertToBaseWithMissing(realizedPnlOrig, settlementCurrency, baseCurrency, rates) : null;
    tradeRows.push({
      trade_id: t.id,
      date_iso: t.trade_date,
      date_local: dateKeyFromIsoLocal(t.trade_date, timeZone),
      asset_class: "etf",
      symbol: String(t.ticker || "").toUpperCase(),
      type: t.type,
      account_name: t.account?.name || "",
      quantity,
      lots: null,
      price_per_unit: pricePerUnit,
      settlement_currency: settlementCurrency,
      gross_amount: round2(grossAmount),
      fee_amount: round2(feeAmount),
      stamp_duty: 0,
      net_amount_original: round2(netAmountOriginal),
      net_amount_normalized: netConv.value,
      base_currency: baseCurrency,
      exchange_rate_to_base: fxConv.value,
      rate_as_of: fxAsOf,
      rate_source: fxSource,
      cost_basis_sold: costBasisSold != null ? round2(costBasisSold) : null,
      realized_pnl_normalized: realizedConv ? realizedConv.value : null,
      notes: t.notes || "",
      net_amount_rate_missing: netConv.rateMissing || undefined,
      realized_pnl_rate_missing: realizedConv?.rateMissing || undefined,
    });
  }
  tradeRows.sort((a, b) => (a.date_iso < b.date_iso ? -1 : a.date_iso > b.date_iso ? 1 : a.trade_id.localeCompare(b.trade_id)));
  return tradeRows;
}

export function computeActualDataRange(txRows: TxRow[], trRows: TransferRow[], tradeRows: TradeRow[]) {
  // Actual data range (local dates) from returned records
  const allDatesLocal = [...txRows.map((r) => r.date_local), ...trRows.map((r) => r.date_local), ...tradeRows.map((r) => r.date_local)].sort();
  const actualDataRange = {
    start_local: allDatesLocal[0] || null,
    end_local: allDatesLocal[allDatesLocal.length - 1] || null,
    has_data: allDatesLocal.length > 0,
  };
  return actualDataRange;
}

export function buildHoldingsSnapshot(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  stockHoldings: any[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  cryptoHoldings: any[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  etfHoldings: any[],
  prices: Map<string, AssetPrice>,
  baseCurrency: string,
  rates: ForexRatesMap,
) {
  // Holdings snapshot (actual app data) with market valuation using cached prices (market-or-cost fallback)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const holdingsSnap: any[] = [];
  const pushHolding = (args: {
    id: string; asset_class: "stock"|"etf"|"crypto"; symbol: string; name: string | null;
    account_id: string; account_name: string; quantity: number; lots: number | null; settlement_currency: string;
    cost_basis_original: number; avg_price_original: number;
  }) => {
    const qty = args.quantity || 0;
    const settlement = args.settlement_currency || "IDR";
    const cost = args.cost_basis_original || 0;
    const cached = prices.get(`${args.asset_class}:${args.symbol.toUpperCase()}`) as AssetPrice | undefined;
    let marketPriceOriginal: number | null = null;
    let marketValueOriginal: number | null = null;
    let marketValueNormalized: number | null = null;
    let valuationSource = "cost_fallback_no_cached_price";
    let priceFetchedAt: string | null = null;
    let rateMissing = false;
    const costBasisConv = convertToBaseWithMissing(cost, settlement, baseCurrency, rates);
    const costBasisNormalized = costBasisConv.value;
    if (costBasisConv.rateMissing) rateMissing = true;

    if (cached && cached.price > 0 && qty > 0) {
      // cached price in cached.currency; convert to settlement/original for display and to base for normalized
      const mpConv = convertToBaseWithMissing(cached.price, cached.currency || "IDR", settlement, rates);
      marketPriceOriginal = mpConv.value !== null ? roundN(mpConv.value, 8) : null;
      marketValueOriginal = marketPriceOriginal !== null ? round2(marketPriceOriginal * qty) : null;
      const mvConv = convertToBaseWithMissing(cached.price * qty, cached.currency || "IDR", baseCurrency, rates);
      if (mvConv.value !== null) {
        marketValueNormalized = mvConv.value;
        valuationSource = "cached_market_price";
        priceFetchedAt = cached.fetchedAt || null;
      } else {
        // Missing FX for cached market price conversion: do not silently zero; fall back to cost basis only if known.
        rateMissing = true;
        priceFetchedAt = cached.fetchedAt || null;
        if (costBasisNormalized !== null) {
          marketPriceOriginal = args.avg_price_original || null;
          marketValueOriginal = round2(cost);
          marketValueNormalized = costBasisNormalized;
          valuationSource = "cost_fallback_missing_fx_rate";
        } else {
          marketValueNormalized = null;
          valuationSource = "missing_fx_rate";
        }
      }
    } else {
      marketPriceOriginal = args.avg_price_original || null;
      marketValueOriginal = round2(cost);
      if (costBasisNormalized !== null) {
        marketValueNormalized = costBasisNormalized;
        valuationSource = !(qty > 0) ? "cost_fallback_zero_quantity" : "cost_fallback_no_cached_price";
      } else {
        marketValueNormalized = null;
        valuationSource = "missing_fx_rate";
      }
    }

    const unrealizedPnlNormalized =
      marketValueNormalized !== null && costBasisNormalized !== null
        ? round2(marketValueNormalized - costBasisNormalized)
        : null;
    const unrealizedPnlPct =
      unrealizedPnlNormalized !== null && costBasisNormalized !== null && costBasisNormalized > 0
        ? round2((unrealizedPnlNormalized / costBasisNormalized) * 100)
        : null;

    holdingsSnap.push({
      id: args.id,
      asset_class: args.asset_class,
      symbol: args.symbol,
      ...(args.name ? { name: args.name } : {}),
      account_id: args.account_id,
      account_name: args.account_name,
      quantity: args.quantity,
      ...(args.lots != null ? { lots: args.lots } : {}),
      settlement_currency: settlement,
      cost_basis_original: round2(cost),
      average_buy_price_original: roundN(args.avg_price_original || 0, 8),
      market_price_original: marketPriceOriginal,
      market_value_original: marketValueOriginal,
      market_value_normalized: marketValueNormalized,
      unrealized_pnl_normalized: unrealizedPnlNormalized,
      unrealized_pnl_pct: unrealizedPnlPct,
      price_fetched_at: priceFetchedAt,
      valuation_source: valuationSource,
      rate_missing: rateMissing || undefined,
    });
  };
  for (const h of stockHoldings) {
    const settlement = h.currency || h.account?.currency || "IDR";
    const shares = Number(h.total_shares) || Number(h.lots || 0) * 100 || 0;
    pushHolding({ id: h.id, asset_class: "stock", symbol: String(h.ticker || "").toUpperCase(), name: null, account_id: h.account_id || "", account_name: h.account?.name || "", quantity: shares, lots: h.lots != null ? Number(h.lots) : null, settlement_currency: settlement, cost_basis_original: Number(h.total_cost || 0), avg_price_original: Number(h.avg_buy_price || 0) });
  }
  for (const h of cryptoHoldings) {
    const settlement = h.price_currency || "IDR";
    pushHolding({ id: h.id, asset_class: "crypto", symbol: String(h.symbol || "").toUpperCase(), name: h.name || null, account_id: h.account_id || "", account_name: h.account?.name || "", quantity: Number(h.quantity || 0), lots: null, settlement_currency: settlement, cost_basis_original: Number(h.cost_basis || 0), avg_price_original: Number(h.average_buy_price || 0) });
  }
  for (const h of etfHoldings) {
    const settlement = h.currency || h.account?.currency || "IDR";
    pushHolding({ id: h.id, asset_class: "etf", symbol: String(h.ticker || "").toUpperCase(), name: null, account_id: h.account_id || "", account_name: h.account?.name || "", quantity: Number(h.quantity || 0), lots: null, settlement_currency: settlement, cost_basis_original: Number(h.total_cost || 0), avg_price_original: Number(h.avg_buy_price || 0) });
  }
  return holdingsSnap;
}

export function mapDebtsAndGoalsSnapshot(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  debtsRaw: any[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  goalsRaw: any[],
  baseCurrency: string,
  rates: ForexRatesMap,
) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const debtsSnap: any[] = (debtsRaw || []).map((x: any) => {
    const currency = x.currency || "IDR";
    const principal = Number(x.initial_amount) || 0;
    const remaining = Number(x.remaining_amount) || 0;
    const remainingConv = convertToBaseWithMissing(remaining, currency, baseCurrency, rates);
    return {
      id: x.id,
      counterparty: x.counterparty_name,
      type: x.type === "receivable" ? "receivable" : "payable",
      principal_amount_original: principal,
      remaining_amount_original: remaining,
      currency,
      remaining_normalized: remainingConv.value,
      status: x.status || "active",
      due_date: x.due_date || null,
      rate_missing: remainingConv.rateMissing || undefined,
    };
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const goalsSnap: any[] = (goalsRaw || [])
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .filter((x: any) => x.status === "in_progress" || x.status === "active" || x.status === "paused")
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .map((x: any) => ({
      id: x.id,
      name: x.name,
      status: x.status,
      target_native: Number(x.target_amount) || 0,
      current_native: Number(x.current_amount) || 0,
      currency: x.currency,
      target_date: x.target_date,
      note: "native_currency_not_normalized_to_base",
    }));
  return { debtsSnap, goalsSnap };
}

export async function fetchBudgetSnapshot(
  supabase: ServerSupabaseClient,
  userId: string,
  periodStartDateLocal: string | null,
  timeZone: string,
  lang: "id" | "en",
) {
  // Budget snapshot (best-effort representative month) with explicit caveats
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let budgetsSnap: any[] = [];
  let budgetCaveat = null as null | Record<string, unknown>;
  try {
    const refMonthStart = periodStartDateLocal
      ? `${periodStartDateLocal.slice(0, 7)}-01`
      : getCurrentMonthDateStrings(timeZone).startDate;
    const periodEndForBudget = getEndDateStringForPeriod(refMonthStart);
    const { data: bRows } = await supabase
      .from("budgets")
      .select("id, category_id, amount, currency, period_start_date, category:categories(name,type)")
      .eq("user_id", userId)
      .eq("period_start_date", refMonthStart);
    const { startUtc: bStart, endUtcExclusive: bEnd } = getLocalDateRangeBoundsUTC(refMonthStart, periodEndForBudget, timeZone);
    const { data: bTx } = await supabase
      .from("transactions")
      .select("amount,currency,category_id,type")
      .eq("user_id", userId)
      .eq("type", "expense")
      .gte("transaction_date", bStart)
      .lt("transaction_date", bEnd);
    const spentMap = new Map<string, number>();
    for (const t of bTx || []) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const row = t as any;
      const k = `${row.category_id}:${row.currency || ""}`;
      spentMap.set(k, (spentMap.get(k) || 0) + (Number(row.amount) || 0));
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    budgetsSnap = (bRows || []).map((b: any) => {
      const k = `${b.category_id}:${b.currency}`;
      const spent = round2(spentMap.get(k) || 0);
      const limit = Number(b.amount) || 0;
      return {
        category_key: b.category?.name || b.category_id,
        category: b.category?.name ? formatCategoryName(b.category.name, lang) : b.category_id,
        period_start: b.period_start_date,
        limit_native: limit,
        spent_native: spent,
        remaining_native: round2(limit - spent),
        currency: b.currency,
        alignment: "representative_month_snapshot",
      };
    });
    budgetCaveat = {
      type: "representative_non_period_aligned_approximation",
      representative_month_start: refMonthStart,
      representative_month_end: periodEndForBudget,
      computed_in_timezone: timeZone,
      aggregation: "spent grouped by category_id+currency",
      notes: [
        "Budget snapshot may not match the export period; for 'all' or multi-month/custom ranges it is month-representative only.",
        "No carryover applied; not part of ledger net_cashflow; amounts are native currency units and not directly summable with normalized ledger KPIs.",
      ],
    };
  } catch {
    budgetsSnap = [];
    budgetCaveat = { type: "unavailable", reason: "budget_snapshot_failed" };
  }
  return { budgetsSnap, budgetCaveat };
}

export function buildPerDayMetrics(args: {
  ledger: ReturnType<typeof computeLedgerMetrics>;
  hasBoundedPeriod: boolean;
  periodStartDateLocal: string | null;
  periodEndDateLocal: string | null;
  rangeStart: string | null;
  rangeEnd: string | null;
  preset: AiExportOptions["preset"];
}) {
  const ledger = args.ledger;
  const hasBoundedPeriod = args.hasBoundedPeriod;
  const daysInPeriodCalendar = hasBoundedPeriod && args.periodStartDateLocal && args.periodEndDateLocal
    ? localDateSpanDays(args.periodStartDateLocal, args.periodEndDateLocal)
    : (hasBoundedPeriod ? diffDaysBounds(args.rangeStart!, args.rangeEnd!) : null);
  const daysInPeriod = daysInPeriodCalendar;
  const perDayDenom = daysInPeriod && daysInPeriod > 0 ? daysInPeriod : null;

  const perDayMetrics = perDayDenom ? {
    per_day_net_normalized: metricWithMeta(round2(ledger.net_cashflow_normalized / perDayDenom), true, null),
    per_day_expense_normalized: metricWithMeta(round2(ledger.expense_normalized / perDayDenom), true, null),
    denominator_days: perDayDenom,
    basis: "bounded_calendar_period_days_in_user_timezone",
  } : {
    per_day_net_normalized: metricWithMeta<number | null>(null, false, args.preset === "all" ? "unbounded_period_all" : "no_bounded_period"),
    per_day_expense_normalized: metricWithMeta<number | null>(null, false, args.preset === "all" ? "unbounded_period_all" : "no_bounded_period"),
    denominator_days: null,
    basis: "unavailable",
  };
  return { perDayMetrics, daysInPeriodCalendar, daysInPeriod, perDayDenom };
}

export async function fetchPreviousPeriodComparison(
  supabase: ServerSupabaseClient,
  userId: string,
  args: {
    comparePrevious: boolean;
    preset: AiExportOptions["preset"];
    periodStartDateLocal: string | null;
    periodEndDateLocal: string | null;
    rangeStart: string | null;
    rangeEnd: string | null;
    timeZone: string;
    ledger: ReturnType<typeof computeLedgerMetrics>;
    baseCurrency: string;
    rates: ForexRatesMap;
  },
) {
  const ledger = args.ledger;
  const baseCurrency = args.baseCurrency;
  const rates = args.rates;
  // Previous period comparison
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prevMetrics: any = null;
  if (args.comparePrevious) {
    const prev = previousCalendarBounds(args.periodStartDateLocal, args.periodEndDateLocal, args.rangeStart, args.rangeEnd, args.timeZone);
    if (prev) {
      const { data: pRows } = await supabase
        .from("transactions")
        .select("id,type,amount,currency,category_id,account:accounts(currency)")
        .eq("user_id", userId)
        .gte("transaction_date", prev.start)
        .lt("transaction_date", prev.end);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const pNorm = (pRows || []).map((t: any) => {
        const c = t.currency || t.account?.currency || "IDR";
        return {
          type: t.type,
          amount_normalized: round2(convertAmountSafe(Number(t.amount) || 0, c, baseCurrency, rates)),
          category_id: t.category_id || null,
        };
      });
      const p = computeLedgerMetrics(pNorm, baseCurrency);
      const incomeDelta = round2(ledger.income_normalized - p.income_normalized);
      const expenseDelta = round2(ledger.expense_normalized - p.expense_normalized);
      prevMetrics = {
        available: true,
        period: { start_utc: prev.start, end_utc_exclusive: prev.end, start_local: prev.startDateLocal, end_local: prev.endDateLocal },
        ledger: p,
        income_delta_normalized: incomeDelta,
        income_pct_change: cmpPct(incomeDelta, p.income_normalized),
        expense_delta_normalized: expenseDelta,
        expense_pct_change: cmpPct(expenseDelta, p.expense_normalized),
        net_delta_normalized: round2(ledger.net_cashflow_normalized - p.net_cashflow_normalized),
      };
    } else {
      prevMetrics = {
        available: false,
        reason: args.preset === "all" ? "comparison_not_applicable_for_all_period" : "previous_period_unavailable",
      };
    }
  }
  return prevMetrics;
}

export function buildTrend(
  txRows: TxRow[],
  args: {
    enabled: boolean;
    hasBoundedPeriod: boolean;
    daysInPeriod: number | null;
  },
) {
  // Trend
  let trendGranularity: "daily_local" | "monthly_local" | null = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let trend: any[] = [];
  if (args.enabled) {
    const useMonth = args.hasBoundedPeriod && args.daysInPeriod != null ? args.daysInPeriod > 120 : false;
    trendGranularity = useMonth ? "monthly_local" : "daily_local";
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const by: Record<string, any> = {};
    for (const r of txRows) {
      const k = useMonth ? r.date_local.slice(0, 7) : r.date_local;
      if (!by[k]) by[k] = { bucket: k, income_normalized: 0, expense_normalized: 0, net_cashflow_normalized: 0, tx_count_ledger: 0, rate_missing_count: 0 };
      if (r.amount_normalized == null) {
        by[k].rate_missing_count += 1;
      } else if (r.type === "income") {
        by[k].income_normalized += r.amount_normalized;
      } else {
        by[k].expense_normalized += r.amount_normalized;
      }
      by[k].net_cashflow_normalized = by[k].income_normalized - by[k].expense_normalized;
      by[k].tx_count_ledger += 1;
    }
    trend = Object.values(by).sort((a, b) => String(a.bucket).localeCompare(String(b.bucket))).map((x) => ({
      ...x,
      income_normalized: round2(x.income_normalized),
      expense_normalized: round2(x.expense_normalized),
      net_cashflow_normalized: round2(x.net_cashflow_normalized),
      rate_missing_count: x.rate_missing_count || undefined,
    }));
  }
  return { trendGranularity, trend };
}

export function buildBreakdowns(
  txRows: TxRow[],
  args: {
    breakdownsEnabled: boolean;
    ledger: ReturnType<typeof computeLedgerMetrics>;
  },
) {
  const ledger = args.ledger;
  // Breakdowns
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let byCategory: any[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let byOriginalCurrency: any[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let byAccount: any[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let byTag: any[] = [];
  {
    const totalsOrig = new Map<string, { currency_original: string; income_original: number; expense_original: number; income_normalized: number; expense_normalized: number; tx_count: number; rate_missing_count: number }>();
    for (const r of txRows) {
      if (!totalsOrig.has(r.currency_original)) totalsOrig.set(r.currency_original, { currency_original: r.currency_original, income_original: 0, expense_original: 0, income_normalized: 0, expense_normalized: 0, tx_count: 0, rate_missing_count: 0 });
      const o = totalsOrig.get(r.currency_original)!;
      if (r.type === "income") { o.income_original += r.amount_original; if (r.amount_normalized != null) o.income_normalized += r.amount_normalized; }
      else { o.expense_original += r.amount_original; if (r.amount_normalized != null) o.expense_normalized += r.amount_normalized; }
      if (r.amount_normalized == null) o.rate_missing_count += 1;
      o.tx_count += 1;
    }
    byOriginalCurrency = Array.from(totalsOrig.values()).map((o) => ({
      ...o,
      income_original: round2(o.income_original), expense_original: round2(o.expense_original),
      income_normalized: round2(o.income_normalized), expense_normalized: round2(o.expense_normalized),
      net_normalized: round2(o.income_normalized - o.expense_normalized),
      rate_missing_count: o.rate_missing_count || undefined,
    })).sort((a, b) => Math.abs((b.net_normalized ?? 0) as number) - Math.abs((a.net_normalized ?? 0) as number));

    // Per akun berbasis legs: transaksi split dibagi ke akun tiap leg
    // memakai rasio konversi baris induknya, bukan seluruh nominal ke akun utama.
    const accMap = new Map<string, { account_name: string; income_normalized: number; expense_normalized: number; tx_count: number; rate_missing_count: number }>();
    const pushAccount = (name: string, type: "income" | "expense", amount: number | null) => {
      const key = name || "(unknown)";
      if (!accMap.has(key)) accMap.set(key, { account_name: key, income_normalized: 0, expense_normalized: 0, tx_count: 0, rate_missing_count: 0 });
      const a = accMap.get(key)!;
      a.tx_count += 1;
      if (amount == null) a.rate_missing_count += 1;
      else if (type === "income") a.income_normalized += amount;
      else a.expense_normalized += amount;
    };
    for (const r of txRows) {
      const legs = r.payment_splits.length > 1 ? r.payment_splits : null;
      if (!legs) {
        pushAccount(r.account_name, r.type, r.amount_normalized);
        continue;
      }
      const factor =
        r.amount_original > 0 && r.amount_normalized != null
          ? r.amount_normalized / r.amount_original
          : null;
      for (const leg of legs) {
        pushAccount(leg.account_name, r.type, factor != null ? leg.amount * factor : null);
      }
    }
    byAccount = Array.from(accMap.values())
      .map((a) => ({
        ...a,
        income_normalized: round2(a.income_normalized),
        expense_normalized: round2(a.expense_normalized),
        net_normalized: round2(a.income_normalized - a.expense_normalized),
        rate_missing_count: a.rate_missing_count || undefined,
      }))
      .sort((a, b) => Math.abs(b.net_normalized) - Math.abs(a.net_normalized));

    // Per tag: tag adalah dimensi lintas kategori.
    const tagMap = new Map<string, { tag: string; income_normalized: number; expense_normalized: number; tx_count: number; rate_missing_count: number }>();
    for (const r of txRows) {
      for (const tag of r.tags) {
        if (!tagMap.has(tag)) tagMap.set(tag, { tag, income_normalized: 0, expense_normalized: 0, tx_count: 0, rate_missing_count: 0 });
        const t = tagMap.get(tag)!;
        t.tx_count += 1;
        if (r.amount_normalized == null) t.rate_missing_count += 1;
        else if (r.type === "income") t.income_normalized += r.amount_normalized;
        else t.expense_normalized += r.amount_normalized;
      }
    }
    byTag = Array.from(tagMap.values())
      .map((t) => ({
        ...t,
        income_normalized: round2(t.income_normalized),
        expense_normalized: round2(t.expense_normalized),
        net_normalized: round2(t.income_normalized - t.expense_normalized),
        rate_missing_count: t.rate_missing_count || undefined,
      }))
      .sort((a, b) => Math.abs(b.net_normalized) - Math.abs(a.net_normalized));

    if (args.breakdownsEnabled) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const catMap = new Map<string, any>();
      for (const r of txRows) {
        const ck = `${r.type}:${r.category_key}`;
        if (!catMap.has(ck)) catMap.set(ck, { category_key: r.category_key, category: r.category_name_display, type: r.type, amount_normalized: 0, tx_count: 0, rate_missing_count: 0 });
        const c = catMap.get(ck);
        if (r.amount_normalized != null) c.amount_normalized += r.amount_normalized;
        else c.rate_missing_count += 1;
        c.tx_count += 1;
      }
      const catRows = Array.from(catMap.values()).map((c) => {
        const denom = c.type === "income" ? ledger.income_normalized : ledger.expense_normalized;
        const knownCount = c.tx_count - (c.rate_missing_count || 0);
        return {
          ...c,
          amount_normalized: round2(c.amount_normalized),
          share_pct_of_type: pctValue(c.amount_normalized, denom),
          avg_tx_normalized: round2(knownCount ? c.amount_normalized / knownCount : 0),
          rate_missing_count: c.rate_missing_count || undefined,
        };
      });
      byCategory = [...catRows].sort((a, b) => b.amount_normalized - a.amount_normalized);
    }
  }
  return { byCategory, byOriginalCurrency, byAccount, byTag };
}

export function computeNoSpendAndVolatility(
  txRows: TxRow[],
  args: {
    noSpendDaysEnabled: boolean;
    volatilityEnabled: boolean;
    hasBoundedPeriod: boolean;
    periodStartDateLocal: string | null;
    periodEndDateLocal: string | null;
    preset: AiExportOptions["preset"];
  },
) {
  // No-spend days & volatility
  let noSpend: { value: number | null; available: boolean; reason: string | null; basis: string; rate_missing_day_count?: number; note?: string } = { value: null, available: false, reason: "disabled", basis: "local_calendar_days_with_zero_expense_transactions" };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let volatility: any = null;
  if (args.noSpendDaysEnabled || args.volatilityEnabled) {
    const expenseByDay = new Map<string, number>();
    const expenseMissingByDay = new Set<string>();
    for (const r of txRows) if (r.type === "expense") {
      if (r.amount_normalized == null) {
        expenseMissingByDay.add(r.date_local);
        if (!expenseByDay.has(r.date_local)) expenseByDay.set(r.date_local, 0);
      } else {
        expenseByDay.set(r.date_local, (expenseByDay.get(r.date_local) || 0) + r.amount_normalized);
      }
    }
    if (args.noSpendDaysEnabled) {
      if (args.hasBoundedPeriod && args.periodStartDateLocal && args.periodEndDateLocal) {
        const days = localDayKeysBetween(args.periodStartDateLocal, args.periodEndDateLocal);
        let count = 0;
        let unknown = 0;
        for (const d of days) {
          if (!expenseByDay.has(d)) count++;
          else if (expenseMissingByDay.has(d) && (expenseByDay.get(d) || 0) === 0) unknown++;
        }
        noSpend = {
          value: count,
          available: true,
          reason: null,
          basis: "count_of_local_calendar_days_in_bounded_period_with_no_expense_transactions",
          ...(unknown > 0 ? { rate_missing_day_count: unknown, note: "days with only rate-missing expenses are not counted as no-spend" } : {}),
        };
      } else {
        noSpend = { value: null, available: false, reason: args.preset === "all" ? "unbounded_period_all_no_fixed_calendar_range" : "no_bounded_period", basis: "local_calendar_days_with_zero_expense_transactions" };
      }
    }
    if (args.volatilityEnabled) {
      const vals = Array.from(expenseByDay.entries()).filter(([d]) => !expenseMissingByDay.has(d)).map(([, v]) => v);
      const mean = vals.length ? sum(vals) / vals.length : 0;
      const variance = vals.length ? sum(vals.map((v) => (v - mean) ** 2)) / vals.length : 0;
      volatility = {
        expense_active_days_count: vals.length,
        min_day_expense_normalized: round2(vals.length ? Math.min(...vals) : 0),
        max_day_expense_normalized: round2(vals.length ? Math.max(...vals) : 0),
        avg_day_expense_on_active_days_normalized: round2(mean),
        stddev_day_expense_on_active_days_normalized: round2(Math.sqrt(variance)),
        basis: "days_with_at_least_one_expense_transaction_grouped_by_local_date",
        ...(expenseMissingByDay.size > 0 ? { excluded_rate_missing_day_count: expenseMissingByDay.size } : {}),
      };
    }
  }
  return { noSpend, volatility };
}

export function computeTransferMetrics(txRows: TxRow[], trRows: TransferRow[]) {
  // Transfer metrics (separate, non-ledger)
  const knownTransferAmounts = trRows.filter((t) => t.amount_normalized_from != null);
  const knownTransferFees = trRows.filter((t) => t.fee_normalized_base != null);
  const transferAmountNormalizedTotal = round2(sum(knownTransferAmounts.map((t) => t.amount_normalized_from as number)));
  const transferFeeNormalizedTotal = round2(sum(knownTransferFees.map((t) => t.fee_normalized_base as number)));
  const transferFeeCount = trRows.filter((t) => (t.fee_amount || 0) > 0).length;
  const transferAmountRateMissingCount = trRows.filter((t) => t.amount_rate_missing).length;
  const transferFeeRateMissingCount = trRows.filter((t) => t.fee_rate_missing).length;
  const linkedToTransferCount = txRows.filter((t) => !!t.transfer_id_ref).length;
  const linkedToTradeCount = txRows.filter((t) => isTradeLinkedTx(t)).length;
  return {
    transferAmountNormalizedTotal,
    transferFeeNormalizedTotal,
    transferFeeCount,
    transferAmountRateMissingCount,
    transferFeeRateMissingCount,
    linkedToTransferCount,
    linkedToTradeCount,
  };
}

export function computeCashflowAdjusted(txRows: TxRow[], trRows: TransferRow[]) {
  // ---- cashflow_adjusted (best-effort, heuristic) ----
  const isLoanPrincipalCategory = (name: string) => name === "Loan & Debt";
  const isDiscrepancyCategory = (name: string) => name === "Discrepancy";
  let excludedTradeMirrorExpense = 0, excludedTradeMirrorIncome = 0, excludedLoanPrincipalOut = 0, excludedLoanPrincipalIn = 0, excludedDiscrepancyOut = 0, excludedDiscrepancyIn = 0, excludedSavingsAllocOut = 0, excludedSavingsAllocIn = 0;
  let opIncome = 0, opExpense = 0;
  let cashflowAdjustedRateMissingCount = 0;
  for (const r of txRows) {
    if (r.amount_normalized == null) {
      cashflowAdjustedRateMissingCount += 1;
      continue; // unknown normalized amount; exclude from converted aggregates
    }
    const amt = r.amount_normalized;
    const tradeMirror = isTradeLinkedTx(r);
    const loan = isLoanPrincipalCategory(r.category_name);
    const disc = isDiscrepancyCategory(r.category_name);
    // Savings-goal allocations/withdrawals are internal earmarking, matching
    // Reports/dashboard treatment (excluded from operating income/expense).
    const savingsAlloc =
      ["savings", "tabungan", "alokasi tabungan"].includes(r.category_name.toLowerCase()) ||
      r.description_raw.includes("[Ref:goal-") ||
      r.description_raw.startsWith("Alokasi Tabungan:") ||
      r.description_raw.startsWith("Penarikan Tabungan:");
    if (savingsAlloc) {
      if (r.type === "expense") excludedSavingsAllocOut += amt; else excludedSavingsAllocIn += amt;
      continue;
    }
    if (tradeMirror) {
      if (r.type === "expense") excludedTradeMirrorExpense += amt; else excludedTradeMirrorIncome += amt;
      continue; // excluded from operating (already represented in trades/capital flows)
    }
    if (loan) {
      if (r.type === "expense") excludedLoanPrincipalOut += amt; else excludedLoanPrincipalIn += amt;
      continue;
    }
    if (disc) {
      if (r.type === "expense") excludedDiscrepancyOut += amt; else excludedDiscrepancyIn += amt;
      continue;
    }
    if (r.type === "income") opIncome += amt; else opExpense += amt;
  }
  // Investment capital deployments via transfers to/from investment accounts (separate non-ledger flow; reported as excluded capital)
  let excludedCapitalOutflow = 0, excludedCapitalInflow = 0;
  let excludedCapitalRateMissingCount = 0;
  for (const tr of trRows) {
    const toInv = tr.to_account_type === "investment";
    const fromInv = tr.from_account_type === "investment";
    if (toInv && !fromInv) {
      if (tr.amount_normalized_from != null) excludedCapitalOutflow += tr.amount_normalized_from;
      else excludedCapitalRateMissingCount += 1;
    } else if (fromInv && !toInv) {
      if (tr.amount_normalized_from != null) excludedCapitalInflow += tr.amount_normalized_from;
      else excludedCapitalRateMissingCount += 1;
    }
    // investment<->investment internal moves not counted as external capital deployment
  }
  const operatingIncome = round2(opIncome);
  const operatingExpense = round2(opExpense);
  const operatingNet = round2(operatingIncome - operatingExpense);
  const operatingSavingsRate = operatingIncome > 0 ? round2((operatingNet / operatingIncome) * 100) : null;
  const cashflowAdjusted = {
    operating_income_normalized: operatingIncome,
    operating_expense_normalized: operatingExpense,
    operating_net_surplus_normalized: operatingNet,
    operating_savings_rate_pct: operatingSavingsRate,
    excluded_capital_outflow_normalized: round2(excludedCapitalOutflow),
    excluded_capital_inflow_normalized: round2(excludedCapitalInflow),
    excluded_loan_principal_out_normalized: round2(excludedLoanPrincipalOut),
    excluded_loan_principal_in_normalized: round2(excludedLoanPrincipalIn),
    excluded_discrepancy_net_normalized: round2(excludedDiscrepancyOut - excludedDiscrepancyIn),
    basis: "Best-effort operating view from real Pocketly data. Excludes (a) trade/investment-linked mirror transaction rows (stock_trade_id/crypto_trade_id/etf_trade_id/investment_asset_event_id -> related_trade_ref) to reduce double-counting with trades or generalized asset events, (b) transactions in canonical system category 'Loan & Debt' treated as debt/principal movements, and (c) transactions in canonical system category 'Discrepancy' treated as balance adjustments, and (d) savings-goal allocation/withdrawal ledger rows ([Ref:goal-] / Savings category) matching Reports treatment. excluded_capital_* are heuristic: inter-account transfers to/from accounts with type 'investment' (separate non-ledger flow); investment<->investment transfers excluded from these buckets. Classification depends on stored categories, refs, and account types and is not a guaranteed accounting statement.",
    excluded_trade_mirror_expense_normalized: round2(excludedTradeMirrorExpense),
    excluded_trade_mirror_income_normalized: round2(excludedTradeMirrorIncome),
    excluded_discrepancy_out_normalized: round2(excludedDiscrepancyOut),
    excluded_discrepancy_in_normalized: round2(excludedDiscrepancyIn),
    excluded_savings_alloc_out_normalized: round2(excludedSavingsAllocOut),
    excluded_savings_alloc_in_normalized: round2(excludedSavingsAllocIn),
    rate_missing_tx_excluded_count: cashflowAdjustedRateMissingCount || undefined,
    excluded_capital_rate_missing_count: excludedCapitalRateMissingCount || undefined,
  };
  return { cashflowAdjusted, operatingIncome, operatingExpense, operatingNet, operatingSavingsRate };
}

export function computeNetWorthSnapshot(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  accountsSnapRaw: any[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  holdingsSnap: any[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  debtsSnap: any[],
  baseCurrency: string,
  rates: ForexRatesMap,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  generalizedAssetsRaw: any[] = [],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  goalsRaw: any[] = [],
) {
  // ---- Net worth & portfolio (from real app data) ----
  const isCashAndBankAccount = (type: string | null | undefined) => ["bank", "cash", "ewallet"].includes(String(type || ""));
  const isInvestmentAccount = (type: string | null | undefined) => String(type || "") === "investment";
  let cashAndBankNormalizedNum = 0;
  let uninvestedBrokerageCashNormalizedNum = 0;
  let hasMissingNetWorthRate = false;
  for (const a of accountsSnapRaw) {
    const bal = Number(a.current_balance) || 0;
    const cur = a.currency || "IDR";
    const val = convertAmountSafe(bal, cur, baseCurrency, rates);
    if (val === null) { hasMissingNetWorthRate = true; continue; }
    if (isCashAndBankAccount(a.type) && a.is_active !== false) cashAndBankNormalizedNum += val;
    else if (isInvestmentAccount(a.type) && a.is_active !== false) uninvestedBrokerageCashNormalizedNum += val;
    // other account types (e.g. credit_card) not included in liquid cash buckets
  }
  const cashAndBankNormalized = round2(cashAndBankNormalizedNum);
  const uninvestedBrokerageCashNormalized = round2(uninvestedBrokerageCashNormalizedNum);
  const totalLiquidCashNormalized = round2(cashAndBankNormalizedNum + uninvestedBrokerageCashNormalizedNum);

  const investedMarketByClass = { stock: 0, etf: 0, crypto: 0 } as Record<string, number>;
  const costByClass = { stock: 0, etf: 0, crypto: 0 } as Record<string, number>;
  let totalInvestedMarketNum = 0;
  let totalCostBasisNum = 0;
  let totalUnrealizedNum = 0;
  let activeHoldingsCount = 0;
  for (const h of holdingsSnap) {
    const mv = h.market_value_normalized;
    if (mv !== null && mv !== undefined && Number.isFinite(Number(mv))) {
      totalInvestedMarketNum += Number(mv);
    } else {
      hasMissingNetWorthRate = true;
    }
    const costNorm = normalizeToBase(Number(h.cost_basis_original) || 0, h.settlement_currency || "IDR", baseCurrency, rates);
    if (costNorm === null) {
      hasMissingNetWorthRate = true;
    } else {
      totalCostBasisNum += costNorm;
    }
    const upnl = h.unrealized_pnl_normalized;
    if (upnl !== null && upnl !== undefined && Number.isFinite(Number(upnl))) {
      totalUnrealizedNum += Number(upnl);
    }
    const qty = Number(h.quantity) || 0;
    if (qty > 0 || (mv !== null && mv !== undefined && Number(mv) !== 0)) activeHoldingsCount++;
    const cls = h.asset_class as keyof typeof investedMarketByClass;
    if (investedMarketByClass[cls] != null && mv !== null && mv !== undefined && Number.isFinite(Number(mv))) {
      investedMarketByClass[cls] += Number(mv);
    }
    if (costByClass[cls] != null && costNorm !== null) {
      costByClass[cls] += costNorm;
    }
  }
  const totalInvestedMarket = round2(totalInvestedMarketNum) ?? 0;
  // Generalized investment assets (mutual fund/bond/deposit/gold/other)
  for (const a of generalizedAssetsRaw) {
    const cur = String(a.currency || "IDR");
    const qty = Number(a.quantity) || 0;
    const cost = Number(a.cost_basis) || 0;
    const valuation = computeAssetValuation(
      {
        asset_class: String(a.asset_class || "other") as never,
        currency: cur,
        quantity: qty,
        cost_basis: cost,
        valuation_mode: (a.valuation_mode ?? "manual_value") as never,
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
      {
        convertCurrency: (amount: number, from: string, to: string) =>
          from === to ? amount : convertAmountSafe(amount, from, to, rates),
      },
    );
    const marketNative = Number(valuation.marketValueNative) || 0;
    const mv = convertAmountSafe(marketNative, cur, baseCurrency, rates);
    const costNorm = convertAmountSafe(cost, cur, baseCurrency, rates);
    if (mv === null || costNorm === null) { hasMissingNetWorthRate = true; continue; }
    totalInvestedMarketNum += mv;
    totalCostBasisNum += costNorm;
    totalUnrealizedNum += (mv - costNorm);
    if (qty > 0 || mv !== 0) activeHoldingsCount++;
    const cls = String(a.asset_class || "other");
    investedMarketByClass[cls] = (investedMarketByClass[cls] || 0) + mv;
    costByClass[cls] = (costByClass[cls] || 0) + costNorm;
  }

  // Savings goals (count as assets, like canonical net worth)
  let savingsGoalsNum = 0;
  for (const g of goalsRaw) {
    const amt = Number(g.current_amount ?? g.amount ?? 0) || 0;
    const cur = String(g.currency || "IDR");
    const val = convertAmountSafe(amt, cur, baseCurrency, rates);
    if (val === null) { hasMissingNetWorthRate = true; continue; }
    savingsGoalsNum += val;
  }

  const totalCostBasis = round2(totalCostBasisNum) ?? 0;
  const totalUnrealized = round2(totalUnrealizedNum) ?? 0;
  if (hasMissingNetWorthRate) {
    // Missing FX rates: affected items were excluded from totals to avoid understating as 0.
  }

  const liabilityKnown = debtsSnap.filter((d) => d.type === "payable" && d.remaining_normalized != null);
  const receivableKnown = debtsSnap.filter((d) => d.type === "receivable" && d.remaining_normalized != null);
  const debtRateMissingCount = debtsSnap.filter((d) => d.remaining_normalized == null).length;
  if (debtRateMissingCount > 0) hasMissingNetWorthRate = true;
  const totalLiabilitiesNormalized = round2(sum(liabilityKnown.map((d) => Number(d.remaining_normalized) || 0)));
  const totalReceivablesNormalized = round2(sum(receivableKnown.map((d) => Number(d.remaining_normalized) || 0)));
  const totalAssetsNormalized = round2(totalLiquidCashNormalized + totalInvestedMarket + totalReceivablesNormalized + savingsGoalsNum);
  const netWorthNormalized = round2(totalAssetsNormalized - totalLiabilitiesNormalized);
  const allocBase = totalAssetsNormalized || 0;
  const allocationPct = {
    cash_and_bank: allocBase ? round2((cashAndBankNormalized / allocBase) * 100) : 0,
    uninvested_brokerage_cash: allocBase ? round2((uninvestedBrokerageCashNormalized / allocBase) * 100) : 0,
    stock: allocBase ? round2((investedMarketByClass.stock / allocBase) * 100) : 0,
    etf: allocBase ? round2((investedMarketByClass.etf / allocBase) * 100) : 0,
    crypto: allocBase ? round2((investedMarketByClass.crypto / allocBase) * 100) : 0,
  };
  const netWorthKpi = {
    base_currency: baseCurrency,
    cash_and_bank_normalized: cashAndBankNormalized,
    uninvested_brokerage_cash_normalized: uninvestedBrokerageCashNormalized,
    total_liquid_cash_normalized: totalLiquidCashNormalized,
    invested_assets_market_value_normalized: totalInvestedMarket,
    total_assets_normalized: totalAssetsNormalized,
    total_liabilities_normalized: totalLiabilitiesNormalized,
    total_receivables_normalized: totalReceivablesNormalized,
    net_worth_normalized: netWorthNormalized,
    allocation_pct: allocationPct,
    ...(hasMissingNetWorthRate ? { rate_missing: true, rate_missing_note: "Some balances/holdings/debts had missing FX rates and were excluded from converted aggregates." } : {}),
  };
  return {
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
  };
}

export function computePortfolioPerformance(
  tradeRows: TradeRow[],
  args: {
    baseCurrency: string;
    rates: ForexRatesMap;
    hasMissingNetWorthRate: boolean;
    activeHoldingsCount: number;
    totalCostBasis: number;
    totalInvestedMarket: number;
    totalUnrealized: number;
  },
) {
  // Portfolio performance (period realized from trades rows in selected period)
  const periodRealizedByClass = { stock: 0, etf: 0, crypto: 0 } as Record<string, number>;
  let periodTradingFeesTax = 0;
  let periodRealizedTotal = 0;
  let periodFeesTaxRateMissingCount = 0;
  for (const t of tradeRows) {
    if (t.realized_pnl_normalized != null) {
      periodRealizedTotal += t.realized_pnl_normalized;
      if (periodRealizedByClass[t.asset_class] != null) periodRealizedByClass[t.asset_class] += t.realized_pnl_normalized;
    } else if (t.realized_pnl_rate_missing) {
      // exclude unknown realized pnl from normalized aggregate
    }
    const feeTaxConv = convertToBaseWithMissing((t.fee_amount || 0) + (t.stamp_duty || 0), t.settlement_currency, args.baseCurrency, args.rates);
    if (feeTaxConv.value != null) periodTradingFeesTax += feeTaxConv.value;
    else if (feeTaxConv.rateMissing) periodFeesTaxRateMissingCount += 1;
  }
  const portfolioPerformance = {
    base_currency: args.baseCurrency,
    active_holdings_count: args.activeHoldingsCount,
    total_cost_basis_normalized: args.totalCostBasis,
    total_market_value_normalized: args.totalInvestedMarket,
    total_unrealized_pnl_normalized: args.totalUnrealized,
    total_unrealized_pnl_pct: args.totalCostBasis > 0 ? round2((args.totalUnrealized / args.totalCostBasis) * 100) : null,
    period_realized_pnl_normalized: round2(periodRealizedTotal),
    period_realized_pnl_by_asset_class: {
      stock: round2(periodRealizedByClass.stock),
      etf: round2(periodRealizedByClass.etf),
      crypto: round2(periodRealizedByClass.crypto),
    },
    period_trading_fees_and_tax_normalized: round2(periodTradingFeesTax),
    ...(args.hasMissingNetWorthRate || periodFeesTaxRateMissingCount > 0 ? { rate_missing: true } : {}),
    ...(periodFeesTaxRateMissingCount > 0 ? { period_trading_fees_and_tax_rate_missing_count: periodFeesTaxRateMissingCount } : {}),
  };
  return portfolioPerformance;
}

export function buildTopTransactionsAndHighlights(
  txRows: TxRow[],
  args: {
    topTransactionsEnabled: boolean;
    highlightsEnabled: boolean;
    ledger: ReturnType<typeof computeLedgerMetrics>;
    baseCurrency: string;
    lang: "id" | "en";
    operatingNet: number;
    netWorthNormalized: number;
    totalAssetsNormalized: number;
    totalLiabilitiesNormalized: number;
    totalInvestedMarket: number;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    prevMetrics: any;
  },
) {
  const ledger = args.ledger;
  const baseCurrency = args.baseCurrency;
  const lang = args.lang;
  // Top transactions & highlights
  let topExpenseTx: TxRow[] = [];
  let topIncomeTx: TxRow[] = [];
  const highlights: string[] = [];
  if (args.topTransactionsEnabled || args.highlightsEnabled) {
    topExpenseTx = topN(txRows.filter((r) => r.type === "expense" && r.amount_normalized != null), 10, (r) => r.amount_normalized as number);
    topIncomeTx = topN(txRows.filter((r) => r.type === "income" && r.amount_normalized != null), 5, (r) => r.amount_normalized as number);
  }
  if (args.highlightsEnabled) {
    if (topExpenseTx[0]) highlights.push(`Largest expense (normalized): ${fmtMoney(topExpenseTx[0].amount_normalized, baseCurrency, lang)} — ${topExpenseTx[0].category_name_display}, ${topExpenseTx[0].date_local}, account ${topExpenseTx[0].account_name} (${topExpenseTx[0].currency_original} ${fmtNum(topExpenseTx[0].amount_original, lang)} original).`);
    if (ledger.expense_normalized > ledger.income_normalized) highlights.push(`Ledger deficit: expenses exceed income by ${fmtMoney(round2(ledger.expense_normalized - ledger.income_normalized), baseCurrency, lang)} (normalized).`);
    else highlights.push(`Ledger net surplus: ${fmtMoney(ledger.net_cashflow_normalized, baseCurrency, lang)} (normalized).`);
    highlights.push(`Adjusted operating net (excl. investment capital deployments, loan principal, discrepancy, trade-mirrored txs): ${fmtMoney(args.operatingNet, baseCurrency, lang)} (normalized).`);
    highlights.push(`Net worth snapshot: ${fmtMoney(args.netWorthNormalized, baseCurrency, lang)} (assets ${fmtMoney(args.totalAssetsNormalized, baseCurrency, lang)}, liabilities ${fmtMoney(args.totalLiabilitiesNormalized, baseCurrency, lang)}), invested market ${fmtMoney(args.totalInvestedMarket, baseCurrency, lang)}.`);
    if (args.prevMetrics?.available) highlights.push(`Vs previous period (normalized ledger): income Δ ${args.prevMetrics.income_delta_normalized >= 0 ? "+" : ""}${fmtMoney(args.prevMetrics.income_delta_normalized, baseCurrency, lang)}, expense Δ ${args.prevMetrics.expense_delta_normalized >= 0 ? "+" : ""}${fmtMoney(args.prevMetrics.expense_delta_normalized, baseCurrency, lang)}, net Δ ${args.prevMetrics.net_delta_normalized >= 0 ? "+" : ""}${fmtMoney(args.prevMetrics.net_delta_normalized, baseCurrency, lang)}.`);
  }
  return { topExpenseTx, topIncomeTx, highlights };
}

/** Multi-leg split format mirroring export.ts: "<account> <amount> <currency>" joined with "; ". */
export function formatPaymentSplits(row: Pick<TxRow, "payment_splits">): string {
  const legs = Array.isArray(row.payment_splits) ? [...row.payment_splits] : [];
  legs.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  if (legs.length <= 1) return "";
  return legs.map((leg) => `${leg.account_name} ${String(leg.amount || 0)} ${leg.currency}`).join("; ");
}

export function buildCsvExports(
  txRows: TxRow[],
  trRows: TransferRow[],
  tradeRows: TradeRow[],
) {
  // CSV builders. Kolom sengaja ramping: hanya field yang tidak konstan
  // global dan tidak bisa diturunkan. base_currency/rate_as_of/rate_source
  // ada di manifest & KPI, bukan diulang di setiap baris.
  const txCsvHeader = "date_local,type,amount_original,currency_original,amount_normalized,account_name,account_currency,category_key,category_name_display,description_clean,memo,charges,tags,items_json,transfer_id_ref,related_trade_ref,rate_missing,payment_splits\n";
  let txCsv = txCsvHeader;
  for (const r of txRows) {
    txCsv += [
      r.date_local, r.type, r.amount_original, r.currency_original, r.amount_normalized,
      csvCell(r.account_name), csvCell(r.account_currency), csvCell(r.category_key), csvCell(r.category_name_display),
      csvCell(r.description_clean), csvCell(r.memo), csvCell(r.charges), csvCell(r.tags.join(";")), csvCell(r.items_json),
      r.transfer_id_ref || "", r.related_trade_ref || "", r.rate_missing ? "true" : "",
      csvCell(formatPaymentSplits(r)),
    ].join(",") + "\n";
  }
  const trCsvHeader = "date_local,from_account,to_account,amount_original,from_currency,to_currency,amount_normalized_from,exchange_rate_stored,exchange_rate_as_of,fee_amount_original,fee_currency_basis,fee_mode,net_amount_stored,fee_normalized_base,description,transfer_id,amount_rate_missing,fee_rate_missing\n";
  let trCsv = trCsvHeader;
  for (const t of trRows) {
    trCsv += [
      t.date_local, csvCell(t.from_account), csvCell(t.to_account), t.amount_original, t.from_currency, t.to_currency,
      t.amount_normalized_from, t.exchange_rate ?? "", t.exchange_rate_as_of ?? "", t.fee_amount ?? "", t.fee_currency, t.fee_mode ?? "", t.net_amount ?? "", t.fee_normalized_base ?? "",
      csvCell(t.description), t.id, t.amount_rate_missing ? "true" : "", t.fee_rate_missing ? "true" : "",
    ].join(",") + "\n";
  }
  const tradesCsvHeader = "trade_id,date_local,asset_class,symbol,type,account_name,quantity,lots,price_per_unit,settlement_currency,gross_amount,fee_amount,stamp_duty,net_amount_original,net_amount_normalized,cost_basis_sold,realized_pnl_normalized,notes,net_amount_rate_missing,realized_pnl_rate_missing\n";
  let tradesCsv = tradesCsvHeader;
  for (const t of tradeRows) {
    tradesCsv += [
      t.trade_id, t.date_local, t.asset_class, csvCell(t.symbol), t.type, csvCell(t.account_name),
      t.quantity, t.lots ?? "", t.price_per_unit, t.settlement_currency, t.gross_amount, t.fee_amount, t.stamp_duty,
      t.net_amount_original, t.net_amount_normalized, t.cost_basis_sold ?? "", t.realized_pnl_normalized ?? "", csvCell(t.notes),
      t.net_amount_rate_missing ? "true" : "", t.realized_pnl_rate_missing ? "true" : "",
    ].join(",") + "\n";
  }
  return { txCsv, trCsv, tradesCsv };
}

export function buildAiExportManifest(args: {
  generatedAt: string;
  timeZone: string;
  preset: AiExportOptions["preset"];
  periodStartDateLocal: string | null;
  periodEndDateLocal: string | null;
  rangeStart: string | null;
  rangeEnd: string | null;
  periodResolution: string;
  actualDataRange: ReturnType<typeof computeActualDataRange>;
  baseCurrency: string;
  fxSource: string;
  fxAsOf: string | null;
  fxFetchedAt: string | null;
  hasMissingRates: boolean;
  summaryName: string;
  txName: string;
  trName: string;
  tradesName: string;
  contextName: string;
  includeTransactionsCsv: boolean;
  includeTransfersCsv: boolean;
  includeTradesCsv: boolean;
  includeContextJson: boolean;
  txCount: number;
  trCount: number;
  tradeCount: number;
  trendLength: number;
  byCategoryLength: number;
  topExpenseCount: number;
  topIncomeCount: number;
  holdingsCount: number;
}) {
  return {
    schema_version: "pocketly-wealth-1",
    export_type: "ai_wealth_export",
    generated_at: args.generatedAt,
    timezone: args.timeZone,
    requested_period: {
      preset: args.preset,
      start_local_inclusive: args.periodStartDateLocal,
      end_local_inclusive: args.periodEndDateLocal,
      start_utc_inclusive: args.rangeStart,
      end_utc_exclusive: args.rangeEnd,
      resolution: args.periodResolution,
      note: args.preset === "all" ? "All available records (no date bounds). Comparison and bounded-period day metrics are unavailable by design." : "Bounds are half-open [start_utc_inclusive, end_utc_exclusive) on transaction_date/transfer_date/trade_date timestamps; local dates reflect user timezone intent.",
    },
    actual_data_range_covered: { ...args.actualDataRange, derived_from: "min/max date_local of included transaction, transfer, and trade rows in this export" },
    base_currency: args.baseCurrency,
    fx_normalization: {
      policy: "latest_available_rates_not_historical_per_transaction",
      base_currency: args.baseCurrency,
      rate_source: args.fxSource,
      rate_as_of: args.fxAsOf,
      rate_fetched_at: args.fxFetchedAt,
      note: "Normalized/base amounts use the latest available FX rates at export time, not historical per-transaction rates. These are export-normalization fields, not historical native truth. Missing FX rates are flagged per row and excluded from converted aggregates.",
    },
    has_missing_rates: args.hasMissingRates,
    warnings: [
      "Normalized/base amounts use the latest available FX rates at export time, not historical per-transaction rates. They are export-normalization fields, not historical native truth.",
      ...(args.hasMissingRates ? ["Some rows have missing FX rates; converted/normalized amounts for those rows are null and excluded from converted aggregates."] : []),
    ],
    included_files: [
      { name: args.summaryName, type: "markdown" as const, rows: null as number | null, always_included: true, description: "manifest, definitions, cashflow & net worth KPIs, holdings summary (from real Pocketly data)" },
      ...(args.includeTransactionsCsv ? [{ name: args.txName, type: "csv" as const, rows: args.txCount, always_included: false, description: "ledger transactions (income/expense)" }] : []),
      ...(args.includeTransfersCsv ? [{ name: args.trName, type: "csv" as const, rows: args.trCount, always_included: false, description: "inter-account transfers (separate flow)" }] : []),
      ...(args.includeTradesCsv ? [{ name: args.tradesName, type: "csv" as const, rows: args.tradeCount, always_included: false, description: "investment trades from real tables (stock, etf, crypto; buy/sell)" }] : []),
      ...(args.includeContextJson ? [{ name: args.contextName, type: "json" as const, rows: null as number | null, always_included: false, description: "snapshots (accounts, holdings, debts, budgets, goals), manifest meta, structured rates" }] : []),
    ],
    truncation: {
      trend_shown: args.trendLength,
      trend_total: args.trendLength,
      categories_shown_in_summary: Math.min(args.byCategoryLength, 20),
      categories_total: args.byCategoryLength,
      top_expenses_shown: args.topExpenseCount,
      top_income_shown: args.topIncomeCount,
      transfers_shown_in_summary: Math.min(args.trCount, 50),
      transfers_total: args.trCount,
      holdings_shown_in_summary: args.holdingsCount,
      holdings_total: args.holdingsCount,
    },
    read_order: ["wealth-ai-summary-*.md (manifest, definitions, KPIs, highlights)", "transactions-*.csv if included (full ledger detail)", "transfers-*.csv if included (full transfer detail)", "trades-*.csv if included (unified trade detail)", "context-*.json if included (structured snapshots/meta/rates)"],
  };
}

export function buildAiExportDefinitions(args: {
  hasMissingRates: boolean;
  baseCurrency: string;
  cashflowAdjustedBasis: string;
  includeTransactionsCsv: boolean;
  includeTransfersCsv: boolean;
  includeTradesCsv: boolean;
}) {
  return {
    schema_version: "pocketly-wealth-1",
    warnings: [
      "Normalized/base amounts use the latest available FX rates at export time, not historical per-transaction rates. They are export-normalization fields, not historical native truth.",
      ...(args.hasMissingRates ? ["Some rows have missing FX rates; converted/normalized amounts for those rows are null and excluded from converted aggregates."] : []),
    ],
    glossary: {
      ledger: "Rows from transactions table in the selected period (income/expense), exported as-is for that scope.",
      net_cashflow: "Σ amount_normalized of income transactions − Σ amount_normalized of expense transactions, over ledger transactions only, in base_currency.",
      cashflow_adjusted: "Best-effort operating view derived from real Pocketly data: ledger totals excluding (1) trade/investment-linked mirror transaction rows (stock/crypto/etf trade FKs or investment_asset_event_id -> related_trade_ref=<id>) to reduce double-counting with trades or generalized asset events, (2) category 'Loan & Debt' (canonical system category) treated as debt/principal movements, and (3) category 'Discrepancy' (canonical system category) treated as balance adjustments. Investment capital movements are also approximated from transfers to/from investment accounts (account.type heuristic, separate non-ledger flow). This is a convenience view, not a guaranteed accounting statement.",
      net_worth: "Snapshot from real app data: total liquid cash (cash/bank/ewallet + uninvested investment-account balances) + invested assets market value (stock/crypto/etf holdings, cached prices with market-or-cost fallback) + receivables − liabilities, normalized to base_currency using USD-base FX and cached asset prices.",
      amount_original: "Original amount in native/settlement currency.",
      amount_normalized: "amount_original converted to base_currency using the latest available USD-base FX rates at export time (not historical per-transaction rates); formula: (amount_original / rate[currency_original_or_USD]) * rate[base_currency]. Rounded to 2 decimals per value. These are export-normalization fields, not historical native truth. Null when an FX rate is missing; missing rates are flagged in row-level fields and excluded from converted aggregates.",
      base_currency: "User-selected normalization currency for comparable KPIs.",
      uncategorized: { canonical_key: "__uncategorized__", condition: "category_id is null/empty", display_label_id: "Tanpa Kategori", display_label_en: "Uncategorized" },
      transfer_flow: "Inter-account movement (transfers table). Separate from ledger income/expense and excluded from net_cashflow to avoid double-counting.",
      trade_flow: "Investment trade execution records from real trade tables (stock_trades/crypto_trades/etf_trades, buy/sell only). Fees/stamp duty fields come from actual trade records.",
      exchange_rate: "USD-base map value means 1 USD = rate[currency] units of that currency.",
      related_trade_ref: "Transaction row linked to an investment trade or generalized investment asset event; value is the actual <id> for reconciliation/joins (stock_trade_id/crypto_trade_id/etf_trade_id/investment_asset_event_id).",
      reconciliation_rule: "Anti-double-counting guidance (best-effort): (1) Investment top-up/withdraw via transfers.csv (not operating expense). (2) Trade executions in trades.csv; generalized asset events are tracked in investment asset snapshots/events. (3) If mirror rows exist in transactions.csv they carry related_trade_ref=<id> (including investment_asset_event_id) and are excluded from the cashflow_adjusted operating view to reduce double-counting. (4) Trading fees/stamp duty appear in trade/event fields and may also be represented in linked ledger rows depending on app behavior; use reconciliation counts/refs when interpreting.",
      generalized_asset_units: "Generalized asset quantity units are class-specific: mutual_fund=UP (units), gold=gram, bond=par value (price as % of par), deposit/other=internal single position (quantity 1).",
      rounding_precision: "Monetary normalized amounts rounded to 2 decimals; FX/prices shown as stored numeric values.",
    },
    units: {
      normalized_amounts: `currency = base_currency (${args.baseCurrency})`,
      original_amounts: "currency = currency_original / settlement_currency / from_currency / to_currency as specified",
      account_balances_snapshot: "native per-account currency (current_balance/initial_balance); not directly summable with normalized KPIs across currencies",
      holdings_snapshot: "original fields in settlement_currency, normalized fields in base_currency",
      budget_snapshot: "native budget currency per row; representative approximation",
    },
    sign_convention: {
      amounts: "Semua nominal uang tidak bertanda (unsigned); arah ditentukan oleh kolom type (income/expense, buy/sell) atau konteks baris.",
      realized_pnl: "realized_pnl_normalized bisa negatif (rugi) atau positif (laba).",
      net_cashflow: "net_cashflow_normalized = income - expense; bisa negatif saat defisit.",
      balance_snapshot: "current_balance / remaining_amount / limit adalah nilai absolut, bukan delta.",
    },
    csv_schemas: {
      ...(args.includeTransactionsCsv ? {
      "transactions.csv": {
        description: "Ledger transactions (income/expense) in period, one row per transaction.",
        columns: {
          date_local: "Local calendar date (YYYY-MM-DD) in export timezone.",
          type: "income|expense (ledger).",
          amount_original: "Original amount in currency_original.",
          currency_original: "Original/native currency code.",
          amount_normalized: `Amount converted to base_currency (${args.baseCurrency}) using latest available USD-base FX rates at export time (not historical per-transaction rates); export-normalization field, not historical native truth; rounded 2dp. Null when FX rate is missing (excluded from converted aggregates).`,
          account_name: "Account name of the PRIMARY payment leg. For split payments, all legs are in payment_splits.",
          account_currency: "Primary-leg account native currency.",
          category_key: "Canonical category key (__uncategorized__ when category_id null).",
          category_name_display: "Display/localized category name.",
          description_clean: "Human-readable description with system metadata brackets removed.",
          memo: "Content of the [Memo: ...] tag when present (else empty).",
          charges: "Content of the [Charges: ...] tag when present (tax/service/other charges as stored).",
          tags: "Semicolon-separated tags.",
          items_json:
            "JSON array of normalized items (name, quantity, price, subtotal only; per-item sharing metadata such as share counts and own-portion overrides is omitted — amount_original already reflects the user's own portion).",
          transfer_id_ref: "Linked transfer id if any.",
          related_trade_ref: "Linked trade/event id (<id>) if any; join key to trades.csv for trade rows, or to generalized asset event for investment_asset_event_id rows.",
          rate_missing: "true when FX rate was missing for normalization; amount_normalized is null and excluded from converted aggregates.",
          payment_splits: "Split-payment legs (multi-leg transactions only), formatted as '<account name> <amount> <currency>' per leg joined with '; ', sorted by leg order. Empty for single-leg transactions. account_name describes the primary leg only.",
        },
      },
      } : {}),
      ...(args.includeTransfersCsv ? {
      "transfers.csv": {
        description: "Inter-account transfers (separate flow, excluded from ledger net_cashflow).",
        columns: {
          date_local: "Local calendar date (YYYY-MM-DD) in export timezone.",
          from_account: "Source account name.",
          to_account: "Destination account name.",
          amount_original: "Transfer amount in from_currency.",
          from_currency: "Source currency.",
          to_currency: "Destination currency.",
          amount_normalized_from: `amount_original converted to base_currency (${args.baseCurrency}) using latest available FX rates at export time (not historical per-transaction rates); export-normalization field, not historical native truth. Null when FX rate is missing (excluded from converted aggregates).`,
          exchange_rate_stored: "Stored transfer exchange rate (pair-specific) or empty.",
          exchange_rate_as_of: "Stored as-of timestamp of the transfer's own recorded rate, or empty. NOT the as-of of amount_normalized_from, which uses the latest available rate at export time.",
          fee_amount_original: "Fee amount in from_currency basis or empty.",
          fee_currency_basis: "Currency basis for fee normalization (from_currency).",
          fee_mode: "Recorded fee mode.",
          net_amount_stored: "Stored net amount.",
          fee_normalized_base: "Fee normalized to base_currency using latest available FX rates at export time (not historical per-transaction rates); export-normalization field, not historical native truth. Null when FX rate is missing (excluded from converted aggregates).",
          description: "Transfer description.",
          transfer_id: "Transfer id.",
          amount_rate_missing: "true when FX rate was missing for amount normalization; amount_normalized_from excluded from converted aggregates.",
          fee_rate_missing: "true when FX rate was missing for fee normalization; fee_normalized_base excluded from converted aggregates.",
        },
      },
      } : {}),
      ...(args.includeTradesCsv ? {
      "trades.csv": {
        description: "Investment trades from real Pocketly tables (stock_trades, etf_trades, crypto_trades) for the period. Asset classes: stock/etf/crypto; types: buy/sell only.",
        columns: {
          trade_id: "Trade id (matches transactions.related_trade_ref / stock_trade_id / crypto_trade_id / etf_trade_id when linked). Generalized asset event links use investment_asset_event_id on transactions.",
          date_local: "Local calendar date (YYYY-MM-DD) in export timezone.",
          asset_class: "stock | etf | crypto.",
          symbol: "Ticker/symbol from the actual trade record.",
          type: "buy | sell.",
          account_name: "Account name.",
          quantity: "Quantity/units/shares from trade data (stock derived from shares/lots when needed).",
          lots: "Lots for stock trades when available, otherwise null.",
          price_per_unit: "Price per unit/share from trade data (or derived when stored differently).",
          settlement_currency: "Settlement currency from trade/account data.",
          gross_amount: "Gross amount from/derived for the trade in settlement currency.",
          fee_amount: "Fee amount in settlement currency (0 for stock trades where no separate fee field is stored).",
          stamp_duty: "Stamp duty in settlement currency (stock trades; 0 otherwise).",
          net_amount_original: "Best-effort cash effect in settlement currency derived from real trade fields (see assumptions).",
          net_amount_normalized: "net_amount_original converted to base_currency using latest available FX rates at export time (not historical per-transaction rates); export-normalization field, not historical native truth. Null when FX rate is missing (excluded from converted aggregates).",
          cost_basis_sold: "Cost basis for sell trades when available (null for buys).",
          realized_pnl_normalized: "Realized P&L for sell trades normalized to base_currency using latest available FX rates at export time (not historical per-transaction rates) when available; export-normalization field, not historical native truth (null for buys or when FX rate is missing). Can be negative for losses.",
          notes: "Trade notes.",
          net_amount_rate_missing: "true when FX rate was missing for net amount normalization; net_amount_normalized excluded from converted aggregates.",
          realized_pnl_rate_missing: "true when FX rate was missing for realized P&L normalization; realized_pnl_normalized excluded from converted aggregates.",
        },
      },
      } : {}),
    },
    assumptions: {
      trade_cash_effect: "net_amount_original is a best-effort cash-effect approximation derived from real trade fields: stock buy ≈ net_amount+stamp_duty, stock sell ≈ net_amount-stamp_duty; crypto/etf buy ≈ gross_amount+fee_amount, sell ≈ gross_amount-fee_amount. Gross/fee/stamp_duty/realized fields reflect actual stored/derived trade data where available.",
      holdings_valuation: "Legacy holdings (stock/crypto/etf) prefer cached asset_prices converted via USD-base rates; if no cached price or invalid quantity, market_value falls back to cost basis (valuation_source indicates fallback). Generalized investment assets (mutual_fund/bond/deposit/gold/other) use canonical asset valuation (bond % of par, gold spot/manual, deposit principal/accrual path) converted via latest FX rates.",
      cashflow_adjusted: args.cashflowAdjustedBasis,
      supported_investment_data: "Real app investment data: stock/etf/crypto holdings & trades, generalized investment assets (mutual fund/bond/deposit/gold/other) in net-worth snapshot, and legacy income records. Dividend/staking are represented as legacy income records when present.",
    },
  };
}

export function buildAiExportKpi(args: {
  hasMissingRates: boolean;
  manifest: ReturnType<typeof buildAiExportManifest>;
  perDayDenom: number | null;
  preset: AiExportOptions["preset"];
  ledger: ReturnType<typeof computeLedgerMetrics>;
  cashflowAdjusted: ReturnType<typeof computeCashflowAdjusted>["cashflowAdjusted"];
  netWorthKpi: ReturnType<typeof computeNetWorthSnapshot>["netWorthKpi"];
  portfolioPerformance: ReturnType<typeof computePortfolioPerformance>;
  byOriginalCurrency: ReturnType<typeof buildBreakdowns>["byOriginalCurrency"];
  averagesMedian: boolean;
  incomeVals: number[];
  expenseVals: number[];
  perDayMetrics: ReturnType<typeof buildPerDayMetrics>["perDayMetrics"];
  noSpendDaysEnabled: boolean;
  noSpend: ReturnType<typeof computeNoSpendAndVolatility>["noSpend"];
  volatilityEnabled: boolean;
  volatility: ReturnType<typeof computeNoSpendAndVolatility>["volatility"];
  comparePrevious: boolean;
  prevMetrics: Awaited<ReturnType<typeof fetchPreviousPeriodComparison>>;
  trendEnabled: boolean;
  trendGranularity: ReturnType<typeof buildTrend>["trendGranularity"];
  trend: ReturnType<typeof buildTrend>["trend"];
  hasBoundedPeriod: boolean;
  trCount: number;
  baseCurrency: string;
  transferAmountNormalizedTotal: ReturnType<typeof computeTransferMetrics>["transferAmountNormalizedTotal"];
  transferFeeNormalizedTotal: ReturnType<typeof computeTransferMetrics>["transferFeeNormalizedTotal"];
  transferFeeCount: number;
  transferAmountRateMissingCount: number;
  transferFeeRateMissingCount: number;
  linkedToTransferCount: number;
  linkedToTradeCount: number;
  tradeCount: number;
  fxSource: string;
  fxAsOf: string | null;
  fxFetchedAt: string | null;
  fxNote: string;
  fxRatesStructured: Record<string, number>;
}) {
  return {
    schema_version: "pocketly-wealth-1",
    has_missing_rates: args.hasMissingRates,
    warnings: [
      "Normalized/base amounts use the latest available FX rates at export time, not historical per-transaction rates. They are export-normalization fields, not historical native truth.",
      ...(args.hasMissingRates ? ["Some rows have missing FX rates; converted/normalized amounts for those rows are null and excluded from converted aggregates."] : []),
    ],
    meta: {
      formulas: {
        net_cashflow_normalized: "sum(income amount_normalized) - sum(expense amount_normalized) over ledger transactions only",
        amount_normalized: "(amount_original / usd_base_rate[currency_original]) * usd_base_rate[base_currency], rounded to 2 decimals; uses latest available FX rates (not historical per-transaction rates); export-normalization field, not historical native truth; null/excluded when rate missing",
        net_worth_normalized: "total_assets_normalized - total_liabilities_normalized",
      },
      denominators: {
        share_pct_of_type: "total income_normalized or expense_normalized for the same transaction type",
        per_day_metrics: "calendar days in bounded period (user timezone) when available",
        operating_savings_rate_pct: "operating_net_surplus_normalized / operating_income_normalized",
      },
      unavailable_metric_convention: "value null with available=false and reason string when metric is not meaningful/applicable",
      cashflow_adjusted_note: "cashflow_adjusted is a best-effort operating view (heuristics from canonical categories, trade links, and investment-account transfers), not a guaranteed/spec-defined accounting classification.",
    },
    period: { ...args.manifest.requested_period, days_in_period: args.perDayDenom ? metricWithMeta(args.perDayDenom, true, null) : metricWithMeta<number | null>(null, false, args.preset === "all" ? "unbounded_period_all" : "no_bounded_period") },
    ledger: args.ledger,
    cashflow_adjusted: args.cashflowAdjusted,
    net_worth: args.netWorthKpi,
    portfolio_performance: args.portfolioPerformance,
    totals_by_original_currency: args.byOriginalCurrency,
    averages: args.averagesMedian ? {
      per_tx_income_normalized: round2(args.incomeVals.length ? sum(args.incomeVals) / args.incomeVals.length : 0),
      per_tx_expense_normalized: round2(args.expenseVals.length ? sum(args.expenseVals) / args.expenseVals.length : 0),
      ...args.perDayMetrics,
    } : undefined,
    median: args.averagesMedian ? {
      tx_income_normalized: round2(median(args.incomeVals)),
      tx_expense_normalized: round2(median(args.expenseVals)),
    } : undefined,
    no_spend_days: args.noSpendDaysEnabled ? args.noSpend : undefined,
    volatility: args.volatilityEnabled ? args.volatility : undefined,
    comparison_previous: args.comparePrevious ? args.prevMetrics : undefined,
    trend_meta: args.trendEnabled ? {
      granularity: args.trendGranularity,
      bucket_count: args.trend.length,
      series_type: "sparse_observed",
      filled_calendar: false,
      rule: args.hasBoundedPeriod
        ? "monthly_local if bounded period > 120 calendar days, else daily_local; buckets are sparse/observed local periods with >=1 ledger transaction"
        : "daily_local for unbounded/all period (observed sparse local dates with >=1 ledger transaction)",
      all_period_note: args.preset === "all" ? "Unbounded/all period: trend shows observed daily_local activity only." : null,
    } : undefined,
    transfers_non_ledger: {
      transfer_count: args.trCount,
      total_sent_amount_normalized_from_currency: { value: args.transferAmountNormalizedTotal, currency: args.baseCurrency, basis: "sum of amount_original converted from from_currency to base_currency" },
      total_fee_normalized: { value: args.transferFeeNormalizedTotal, currency: args.baseCurrency, basis: "sum of fee_amount converted from from_currency basis to base_currency" },
      transfers_with_fee_count: args.transferFeeCount,
      amount_rate_missing_count: args.transferAmountRateMissingCount || undefined,
      fee_rate_missing_count: args.transferFeeRateMissingCount || undefined,
      note: "Transfers are inter-account flows, excluded from ledger income/expense/net_cashflow. Rows with missing FX rates are excluded from normalized aggregates.",
      reconciliation_rule: "Do NOT add total_fee_normalized to ledger expense/net_cashflow without deduping via transfer_id_ref.",
    },
    reconciliation: {
      transactions_linked_to_transfer: args.linkedToTransferCount,
      transactions_linked_to_trade: args.linkedToTradeCount,
      trades_in_period: args.tradeCount,
    },
    fx: {
      base_currency: args.baseCurrency,
      policy: "USD-base rate map normalization using latest available rates (not historical per-transaction rates)",
      source: args.fxSource,
      as_of: args.fxAsOf,
      fetched_at: args.fxFetchedAt,
      note: args.fxNote,
      rates_usd_base: args.fxRatesStructured,
      fallback_defaults_used: args.fxSource.startsWith("fallback"),
    },
  };
}

export function buildAiExportSummaryMarkdown(args: {
  manifest: ReturnType<typeof buildAiExportManifest>;
  definitions: ReturnType<typeof buildAiExportDefinitions>;
  kpi: ReturnType<typeof buildAiExportKpi>;
  generatedAt: string;
  timeZone: string;
  preset: AiExportOptions["preset"];
  periodStartDateLocal: string | null;
  periodEndDateLocal: string | null;
  rangeStart: string | null;
  rangeEnd: string | null;
  periodResolution: string;
  actualDataRange: ReturnType<typeof computeActualDataRange>;
  baseCurrency: string;
  lang: "id" | "en";
  compact: boolean;
  fxSource: string;
  fxAsOf: string | null;
  fxFetchedAt: string | null;
  fxRatesStructured: Record<string, number>;
  rates: ForexRatesMap;
  trendEnabled: boolean;
  trendGranularity: ReturnType<typeof buildTrend>["trendGranularity"];
  trend: ReturnType<typeof buildTrend>["trend"];
  breakdownsEnabled: boolean;
  byCategory: ReturnType<typeof buildBreakdowns>["byCategory"];
  topTransactionsEnabled: boolean;
  topExpenseTx: TxRow[];
  topIncomeTx: TxRow[];
  highlights: string[];
  ledger: ReturnType<typeof computeLedgerMetrics>;
  operatingIncome: ReturnType<typeof computeCashflowAdjusted>["operatingIncome"];
  operatingExpense: ReturnType<typeof computeCashflowAdjusted>["operatingExpense"];
  operatingNet: ReturnType<typeof computeCashflowAdjusted>["operatingNet"];
  operatingSavingsRate: ReturnType<typeof computeCashflowAdjusted>["operatingSavingsRate"];
  netWorthNormalized: ReturnType<typeof computeNetWorthSnapshot>["netWorthNormalized"];
  totalAssetsNormalized: ReturnType<typeof computeNetWorthSnapshot>["totalAssetsNormalized"];
  totalLiabilitiesNormalized: ReturnType<typeof computeNetWorthSnapshot>["totalLiabilitiesNormalized"];
  totalReceivablesNormalized: ReturnType<typeof computeNetWorthSnapshot>["totalReceivablesNormalized"];
  totalLiquidCashNormalized: ReturnType<typeof computeNetWorthSnapshot>["totalLiquidCashNormalized"];
  totalInvestedMarket: ReturnType<typeof computeNetWorthSnapshot>["totalInvestedMarket"];
  totalUnrealized: ReturnType<typeof computeNetWorthSnapshot>["totalUnrealized"];
  cashAndBankNormalized: ReturnType<typeof computeNetWorthSnapshot>["cashAndBankNormalized"];
  uninvestedBrokerageCashNormalized: ReturnType<typeof computeNetWorthSnapshot>["uninvestedBrokerageCashNormalized"];
  totalCostBasis: ReturnType<typeof computeNetWorthSnapshot>["totalCostBasis"];
  investedMarketByClass: ReturnType<typeof computeNetWorthSnapshot>["investedMarketByClass"];
  costByClass: ReturnType<typeof computeNetWorthSnapshot>["costByClass"];
  allocationPct: ReturnType<typeof computeNetWorthSnapshot>["allocationPct"];
  portfolioPerformance: ReturnType<typeof computePortfolioPerformance>;
  txRows: TxRow[];
  trRows: TransferRow[];
  tradeRows: TradeRow[];
  transferAmountNormalizedTotal: ReturnType<typeof computeTransferMetrics>["transferAmountNormalizedTotal"];
  transferFeeNormalizedTotal: ReturnType<typeof computeTransferMetrics>["transferFeeNormalizedTotal"];
  holdingsSnap: ReturnType<typeof buildHoldingsSnapshot>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  accountsSnapRaw: any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  debtsSnap: any[];
  budgetsSnap: Awaited<ReturnType<typeof fetchBudgetSnapshot>>["budgetsSnap"];
  budgetCaveat: Awaited<ReturnType<typeof fetchBudgetSnapshot>>["budgetCaveat"];
  linkedToTransferCount: number;
  linkedToTradeCount: number;
  rateMissingTxCount: number;
  transferAmountRateMissingCount: number;
  transferFeeRateMissingCount: number;
  hasMissingNetWorthRate: boolean;
  byAccount: ReturnType<typeof buildBreakdowns>["byAccount"];
  byTag: ReturnType<typeof buildBreakdowns>["byTag"];
  recurringSnap: RecurringSnapshotRow[];
}) {
  const {
    manifest, definitions, kpi, generatedAt, timeZone, preset, periodStartDateLocal, periodEndDateLocal,
    rangeStart, rangeEnd, periodResolution, actualDataRange, baseCurrency, lang, compact, fxSource,
    fxAsOf, fxFetchedAt, fxRatesStructured, rates, trendEnabled, trendGranularity, trend,
    breakdownsEnabled, byCategory, topTransactionsEnabled, topExpenseTx, topIncomeTx, highlights, ledger,
    operatingIncome, operatingExpense, operatingNet, operatingSavingsRate, netWorthNormalized,
    totalAssetsNormalized, totalLiabilitiesNormalized, totalReceivablesNormalized, totalLiquidCashNormalized,
    totalInvestedMarket, totalUnrealized, cashAndBankNormalized, uninvestedBrokerageCashNormalized,
    totalCostBasis, investedMarketByClass, costByClass, allocationPct, portfolioPerformance, txRows,
    trRows, tradeRows, transferAmountNormalizedTotal, transferFeeNormalizedTotal, holdingsSnap,
    accountsSnapRaw, debtsSnap, budgetsSnap, budgetCaveat, linkedToTransferCount, linkedToTradeCount,
    rateMissingTxCount, transferAmountRateMissingCount, transferFeeRateMissingCount, hasMissingNetWorthRate,
    byAccount, byTag, recurringSnap,
  } = args;
  // ---- Build summary markdown (aligned to real Pocketly data) ----
  const lines: string[] = [];
  lines.push(`# Pocketly — AI Wealth Export`);
  lines.push(``);
  lines.push(`## How to read / Manifest`);
  lines.push(`- schema_version: ${manifest.schema_version} | export_type: ${manifest.export_type} | generated_at: ${generatedAt}`);
  lines.push(`- data source: real Pocketly records (accounts, ledger transactions/transfers, stock/crypto/etf holdings & buy/sell trades, cached FX/prices, debts/budgets/goals snapshots where available)`);
  lines.push(`- timezone: ${timeZone}`);
  lines.push(`- requested period: preset=${preset}, local=${periodStartDateLocal || "null"}..${periodEndDateLocal || "null"} (inclusive), utc=[${rangeStart || "null"}, ${rangeEnd || "null"}) half-open | resolution=${periodResolution}`);
  if (preset === "all") lines.push(`- preset "all": no date bounds (unbounded); actual_data_range_covered shows min/max local dates of returned rows.`);
  lines.push(`- actual data range covered (local dates): ${actualDataRange.start_local || "n/a"} .. ${actualDataRange.end_local || "n/a"} (has_data=${actualDataRange.has_data})`);
  lines.push(`- base_currency (normalized): ${baseCurrency}`);
  lines.push(`- read order: ${manifest.read_order.join(" -> ")}`);
  lines.push(`- warnings: ${manifest.warnings.join(" | ")}`);
  lines.push(`- included files:`);
  for (const f of manifest.included_files) lines.push(`  - ${f.name} (${f.type}${f.rows != null ? `, rows=${f.rows}` : ""}${f.description ? `, ${f.description}` : ""})`);
  lines.push(``);

  lines.push(`## Definitions / Glossary (concise)`);
  lines.push(`- ledger net_cashflow_normalized = Σ income_normalized − Σ expense_normalized in ${baseCurrency} (ledger only).`);
  lines.push(`- cashflow_adjusted is a best-effort operating view (not guaranteed): excludes trade/investment-linked mirror tx rows (related_trade_ref=<id>, including investment_asset_event_id), canonical 'Loan & Debt' principal movements, and canonical 'Discrepancy' adjustments from ledger totals; investment capital movements are heuristically reported from transfers to/from investment accounts.`);
  lines.push(`- amount_normalized: (amount_original / rate[from]) * rate[base], rounded 2dp. Uses latest available FX rates at export time (not historical per-transaction rates). Export-normalization fields, not historical native truth. FX source=${fxSource}${fxAsOf ? `, as_of=${fxAsOf}` : ""}${fxFetchedAt ? `, fetched_at=${fxFetchedAt}` : ""}. Missing FX rates are flagged per row and excluded from converted aggregates.`);
  lines.push(`- sign convention: semua nominal uang tidak bertanda (unsigned); arah dari kolom type (income/expense, buy/sell). Hanya realized P&L yang bisa negatif (rugi), dan net cashflow saat defisit. Saldo/limit/remaining adalah nilai absolut, bukan delta.`);
  lines.push(`- reconciliation (best-effort): transfers are separate from ledger; trade executions/fees/tax come from real trade records; generalized asset events are tracked separately. Linked mirror tx rows can be identified by related_trade_ref/trade or investment_asset_event FKs and are excluded from the adjusted operating view to reduce double-counting.`);
  lines.push(``);

  lines.push(`## Executive Summary (${baseCurrency}, normalized)`);
  lines.push(`- Ledger: income ${fmtMoney(ledger.income_normalized, baseCurrency, lang)} | expense ${fmtMoney(ledger.expense_normalized, baseCurrency, lang)} | net ${fmtMoney(ledger.net_cashflow_normalized, baseCurrency, lang)} | tx ${ledger.tx_count_ledger}`);
  lines.push(`- Adjusted operating: income ${fmtMoney(operatingIncome, baseCurrency, lang)} | expense ${fmtMoney(operatingExpense, baseCurrency, lang)} | net ${fmtMoney(operatingNet, baseCurrency, lang)} | savings rate ${operatingSavingsRate == null ? "n/a" : fmtNum(operatingSavingsRate, lang) + "%"}`);
  lines.push(`- Net worth: ${fmtMoney(netWorthNormalized, baseCurrency, lang)} (assets ${fmtMoney(totalAssetsNormalized, baseCurrency, lang)}, liabilities ${fmtMoney(totalLiabilitiesNormalized, baseCurrency, lang)}, receivables ${fmtMoney(totalReceivablesNormalized, baseCurrency, lang)}) | liquid cash ${fmtMoney(totalLiquidCashNormalized, baseCurrency, lang)} | invested market ${fmtMoney(totalInvestedMarket, baseCurrency, lang)}`);
  lines.push(`- Portfolio (period): realized P&L ${fmtMoney(portfolioPerformance.period_realized_pnl_normalized, baseCurrency, lang)} | fees+tax ${fmtMoney(portfolioPerformance.period_trading_fees_and_tax_normalized, baseCurrency, lang)} | unrealized ${fmtMoney(totalUnrealized, baseCurrency, lang)} (${portfolioPerformance.total_unrealized_pnl_pct == null ? "n/a" : fmtNum(portfolioPerformance.total_unrealized_pnl_pct, lang) + "%"})`);
  lines.push(`- Transfers (separate): ${trRows.length} transfers, sent ${fmtMoney(transferAmountNormalizedTotal, baseCurrency, lang)}, fees ${fmtMoney(transferFeeNormalizedTotal, baseCurrency, lang)}. Trades in period: ${tradeRows.length}.`);
  if (highlights.length) for (const h of highlights.slice(0, compact ? 4 : 6)) lines.push(`- ${h}`);
  lines.push(``);

  if (!compact) {
    lines.push(`## FX & Normalization (reproducible)`);
    lines.push(`- base_currency: ${baseCurrency} | source: ${fxSource}${fxAsOf ? ` | as_of: ${fxAsOf}` : ""}${fxFetchedAt ? ` | fetched_at: ${fxFetchedAt}` : ""} | fallback_defaults_used: ${fxSource.startsWith("fallback")}`);
    lines.push(`- policy: USD-base rate map (1 USD = rate[currency]). amount_normalized = (amount_original / rate[from]) * rate[${baseCurrency}], rounded 2dp. Export-normalization fields, not historical native truth.`);
    lines.push(`- rates (USD base): ${Object.entries(fxRatesStructured).map(([k,v])=>`${k}=${v}`).join(", ")}`);
    lines.push(``);
  }

  lines.push(`## KPI (self-describing, machine-readable)`);
  lines.push("```json");
  // Compact: buang peta kurs lengkap (sudah ada fx.rates_usd_base di context
  // JSON); sisanya tetap utuh supaya angka utama tidak kehilangan konteks.
  const kpiForOutput = compact
    ? { ...kpi, fx: { ...kpi.fx, rates_usd_base: undefined } }
    : kpi;
  lines.push(JSON.stringify(kpiForOutput, null, 2));
  lines.push("```");
  lines.push(``);

  if (compact) {
    lines.push(`_(definitions lengkap tidak dicetak di mode ringkas; aktifkan context.json atau matikan compact untuk melihatnya)_`);
    lines.push(``);
  } else {
    lines.push(`## Definitions (machine-readable, includes glossary/units/csv_schemas/assumptions)`);
    lines.push("```json");
    lines.push(JSON.stringify(definitions, null, 2));
    lines.push("```");
    lines.push(``);
  }

  if (trendEnabled && trend.length) {
    lines.push(`## Trend (${trendGranularity}, local buckets, sparse/observed)`);
    lines.push(`| Bucket (local) | Income (Normalized, ${baseCurrency}) | Expense (Normalized, ${baseCurrency}) | Net Cashflow (Normalized, ${baseCurrency}) | Tx Count (ledger) |`);
    lines.push(`|---|---:|---:|---:|---:|`);
    for (const t of trend) lines.push(`| ${t.bucket} | ${fmtNum(t.income_normalized,lang)} | ${fmtNum(t.expense_normalized,lang)} | ${fmtNum(t.net_cashflow_normalized,lang)} | ${t.tx_count_ledger} |`);
    lines.push(``);
  }

  if (breakdownsEnabled) {
    const catLimit = compact ? 5 : 20;
    lines.push(`## Breakdown (ledger, normalized to ${baseCurrency})`);
    lines.push(``);
    lines.push(`### Categories (top ${Math.min(byCategory.length, catLimit)} of ${byCategory.length})`);
    lines.push(`| Category (display) | Category key | Type | Amount (Normalized) | Share % of type | Tx Count |`);
    lines.push(`|---|---|---|---:|---:|---:|`);
    for (const c of byCategory.slice(0, catLimit)) lines.push(`| ${c.category} | ${c.category_key} | ${c.type} | ${fmtNum(c.amount_normalized,lang)} | ${fmtMaybeNum(c.share_pct_of_type,lang)} | ${c.tx_count} |`);
    lines.push(``);
    if (!compact) {
      lines.push(`### Accounts (from split legs, normalized)`);
      lines.push(`| Account | Income (Normalized) | Expense (Normalized) | Net (Normalized) | Tx Count |`);
      lines.push(`|---|---:|---:|---:|---:|`);
      for (const a of byAccount.slice(0, 10)) lines.push(`| ${a.account_name} | ${fmtNum(a.income_normalized,lang)} | ${fmtNum(a.expense_normalized,lang)} | ${fmtNum(a.net_normalized,lang)} | ${a.tx_count} |`);
      lines.push(``);
      if (byTag.length) {
        lines.push(`### Tags (top ${Math.min(byTag.length, 10)} of ${byTag.length})`);
        lines.push(`| Tag | Income (Normalized) | Expense (Normalized) | Net (Normalized) | Tx Count |`);
        lines.push(`|---|---:|---:|---:|---:|`);
        for (const t of byTag.slice(0, 10)) lines.push(`| ${t.tag} | ${fmtNum(t.income_normalized,lang)} | ${fmtNum(t.expense_normalized,lang)} | ${fmtNum(t.net_normalized,lang)} | ${t.tx_count} |`);
        lines.push(``);
      }
    }
  }

  if (topTransactionsEnabled && !compact) {
    const legText = (r: TxRow) =>
      r.payment_splits.length > 1
        ? r.payment_splits.map((l) => `${l.account_name} ${l.amount} ${l.currency}`).join("; ")
        : "";
    lines.push(`## Top Transactions (ledger, evidence)`);
    lines.push(`### Top Expenses`);
    lines.push(`| Date (local) | Amount (Original) | Cur | Amount (Normalized) | Category | Account | Description | related_trade_ref | payment_legs |`);
    lines.push(`|---|---:|---|---:|---|---|---|---|---|`);
    for (const r of topExpenseTx) lines.push(`| ${r.date_local} | ${fmtNum(r.amount_original,lang)} | ${r.currency_original} | ${fmtNum(r.amount_normalized,lang)} | ${r.category_name_display} | ${r.account_name} | ${(r.description_clean||r.description_raw).replace(/\|/g,"/").slice(0,80)} | ${r.related_trade_ref || ""} | ${legText(r)} |`);
    lines.push(``);
    if (topIncomeTx.length) {
      lines.push(`### Top Income`);
      lines.push(`| Date (local) | Amount (Original) | Cur | Amount (Normalized) | Category | Account | Description | related_trade_ref | payment_legs |`);
      lines.push(`|---|---:|---|---:|---|---|---|---|---|`);
      for (const r of topIncomeTx) lines.push(`| ${r.date_local} | ${fmtNum(r.amount_original,lang)} | ${r.currency_original} | ${fmtNum(r.amount_normalized,lang)} | ${r.category_name_display} | ${r.account_name} | ${(r.description_clean||r.description_raw).replace(/\|/g,"/").slice(0,80)} | ${r.related_trade_ref || ""} | ${legText(r)} |`);
      lines.push(``);
    }
  }

  lines.push(`## Transfers — Inter-account Flow (SEPARATE, not in ledger net_cashflow)`);
  lines.push(`- count=${trRows.length}, sent normalized ${fmtMoney(transferAmountNormalizedTotal, baseCurrency, lang)}, fees normalized ${fmtMoney(transferFeeNormalizedTotal, baseCurrency, lang)}.`);
  if (trRows.length && !compact) {
    lines.push(``);
    lines.push(`| Date (local) | From | To | Amount (Original) | From Cur | To Cur | Amount (Normalized, ${baseCurrency}) | Fee Norm | Description |`);
    lines.push(`|---|---|---|---:|---|---|---:|---:|---|`);
    for (const t of trRows.slice(0, 50)) lines.push(`| ${t.date_local} | ${t.from_account} | ${t.to_account} | ${fmtNum(t.amount_original,lang)} | ${t.from_currency} | ${t.to_currency} | ${fmtNum(t.amount_normalized_from,lang)} | ${t.fee_normalized_base ?? ""} | ${(t.description||"").replace(/\|/g,"/").slice(0,60)} |`);
    if (trRows.length > 50) lines.push(`\n_(showing 50 of ${trRows.length} transfers in summary; see transfers.csv for full list)_`);
  } else if (!trRows.length) {
    lines.push(`- (no transfers in period)`);
  }
  lines.push(``);

  // --- Wealth / investment sections ---
  lines.push(`## Balance Sheet & Net Worth Snapshot (${baseCurrency}, normalized)`);
  lines.push(`- **Total Liquid Cash:** ${fmtMoney(totalLiquidCashNormalized, baseCurrency, lang)} (Bank/Cash/E-wallet: ${fmtMoney(cashAndBankNormalized, baseCurrency, lang)} | Uninvested Investment-account Cash: ${fmtMoney(uninvestedBrokerageCashNormalized, baseCurrency, lang)})`);
  lines.push(`- **Invested Assets (Market Value):** ${fmtMoney(totalInvestedMarket, baseCurrency, lang)} (Cost Basis: ${fmtMoney(totalCostBasis, baseCurrency, lang)} | Unrealized P&L: ${fmtMoney(totalUnrealized, baseCurrency, lang)} / ${portfolioPerformance.total_unrealized_pnl_pct == null ? "n/a" : fmtNum(portfolioPerformance.total_unrealized_pnl_pct, lang) + "%"})`);
  lines.push(`- **Total Liabilities:** ${fmtMoney(totalLiabilitiesNormalized, baseCurrency, lang)}`);
  lines.push(`- **Total Net Worth:** ${fmtMoney(netWorthNormalized, baseCurrency, lang)}`);
  lines.push(``);
  lines.push(`| Asset Class | Market Value (${baseCurrency}) | Cost Basis (${baseCurrency}) | Unrealized P&L (${baseCurrency}) | Allocation (%) |`);
  lines.push(`|---|---:|---:|---:|---:|`);
  const cbNorm = cashAndBankNormalized; // cost/value same for cash
  const ubNorm = uninvestedBrokerageCashNormalized;
  const allocBase = totalAssetsNormalized || 0;
  const pctOf = (v: number) => (allocBase ? round2((v / allocBase) * 100) : 0);
  lines.push(`| Cash & Bank | ${fmtNum(cbNorm, lang)} | ${fmtNum(cbNorm, lang)} | ${fmtNum(0, lang)} | ${fmtNum(allocationPct.cash_and_bank, lang)}% |`);
  lines.push(`| Uninvested Investment-account Cash | ${fmtNum(ubNorm, lang)} | ${fmtNum(ubNorm, lang)} | ${fmtNum(0, lang)} | ${fmtNum(allocationPct.uninvested_brokerage_cash, lang)}% |`);
  const cryptoUnreal = round2(investedMarketByClass.crypto - costByClass.crypto);
  const stockUnreal = round2(investedMarketByClass.stock - costByClass.stock);
  const etfUnreal = round2(investedMarketByClass.etf - costByClass.etf);
  lines.push(`| Crypto | ${fmtNum(round2(investedMarketByClass.crypto), lang)} | ${fmtNum(round2(costByClass.crypto), lang)} | ${fmtNum(cryptoUnreal, lang)} | ${fmtNum(allocationPct.crypto, lang)}% |`);
  lines.push(`| Stock | ${fmtNum(round2(investedMarketByClass.stock), lang)} | ${fmtNum(round2(costByClass.stock), lang)} | ${fmtNum(stockUnreal, lang)} | ${fmtNum(allocationPct.stock, lang)}% |`);
  lines.push(`| ETF | ${fmtNum(round2(investedMarketByClass.etf), lang)} | ${fmtNum(round2(costByClass.etf), lang)} | ${fmtNum(etfUnreal, lang)} | ${fmtNum(allocationPct.etf, lang)}% |`);
  const genClasses: Array<{ key: string; label: string }> = [
    { key: "mutual_fund", label: "Mutual Fund" },
    { key: "bond", label: "Bond" },
    { key: "deposit", label: "Deposit" },
    { key: "gold", label: "Gold" },
    { key: "other", label: "Other Investment Asset" },
  ];
  for (const g of genClasses) {
    const mv = Number(investedMarketByClass[g.key] || 0);
    const cost = Number(costByClass[g.key] || 0);
    if (mv === 0 && cost === 0) continue;
    lines.push(`| ${g.label} | ${fmtNum(round2(mv), lang)} | ${fmtNum(round2(cost), lang)} | ${fmtNum(round2(mv - cost), lang)} | ${fmtNum(pctOf(mv), lang)}% |`);
  }
  lines.push(`| **Total Assets** | **${fmtNum(totalAssetsNormalized, lang)}** | **${fmtNum(round2(cbNorm + ubNorm + totalCostBasis), lang)}** | **${fmtNum(totalUnrealized, lang)}** | **100.00%** |`);
  lines.push(``);

  lines.push(`## Active Holdings Snapshot`);
  if (holdingsSnap.length && !compact) {
    lines.push(``);
    lines.push(`| Asset Class | Symbol | Account | Quantity | Avg Buy (orig/settlement) | Market Price (orig) | Market Value (${baseCurrency}) | Unrealized P&L (${baseCurrency}) | Unrealized (%) | Valuation Source |`);
    lines.push(`|---|---|---|---:|---:|---:|---:|---:|---:|---|`);
    for (const h of holdingsSnap) {
      lines.push(`| ${h.asset_class} | ${h.symbol} | ${h.account_name} | ${h.quantity} | ${fmtNum(Number(h.average_buy_price_original)||0, lang)} ${h.settlement_currency} | ${h.market_price_original == null ? "n/a" : fmtNum(Number(h.market_price_original), lang)} ${h.settlement_currency} | ${h.market_value_normalized == null ? "n/a" : fmtNum(Number(h.market_value_normalized), lang)} | ${h.unrealized_pnl_normalized == null ? "n/a" : fmtNum(Number(h.unrealized_pnl_normalized), lang)} | ${h.unrealized_pnl_pct == null ? "n/a" : fmtNum(Number(h.unrealized_pnl_pct), lang)+"%"} | ${h.valuation_source} |`);
    }
  } else if (holdingsSnap.length) {
    lines.push(`- ${holdingsSnap.length} holdings, total market value ${fmtMoney(totalInvestedMarket, baseCurrency, lang)} (tabel detail dilewati di mode ringkas).`);
  } else {
    lines.push(`- (no holdings)`);
  }
  lines.push(``);

  // Investment Realized P&L Summary (Period)
  const tradeAgg = (cls: string) => {
    const rows = tradeRows.filter((t) => t.asset_class === cls);
    let buyVol = 0, sellVol = 0, feesTax = 0, realized = 0;
    let rateMissingCount = 0;
    for (const t of rows) {
      const grossConv = convertToBaseWithMissing(t.gross_amount, t.settlement_currency, baseCurrency, rates);
      const feeTaxConv = convertToBaseWithMissing((t.fee_amount || 0) + (t.stamp_duty || 0), t.settlement_currency, baseCurrency, rates);
      if (grossConv.value != null) {
        if (t.type === "buy") buyVol += grossConv.value; else if (t.type === "sell") sellVol += grossConv.value;
      } else if (grossConv.rateMissing) rateMissingCount += 1;
      if (feeTaxConv.value != null) feesTax += feeTaxConv.value;
      else if (feeTaxConv.rateMissing) rateMissingCount += 1;
      if (t.realized_pnl_normalized != null) realized += t.realized_pnl_normalized;
    }
    return { buyVol: round2(buyVol), sellVol: round2(sellVol), feesTax: round2(feesTax), realized: round2(realized), count: rows.length, rateMissingCount };
  };
  const sAgg = tradeAgg("stock"), cAgg = tradeAgg("crypto"), eAgg = tradeAgg("etf");
  const tAgg = {
    buyVol: round2(sAgg.buyVol + cAgg.buyVol + eAgg.buyVol),
    sellVol: round2(sAgg.sellVol + cAgg.sellVol + eAgg.sellVol),
    feesTax: round2(sAgg.feesTax + cAgg.feesTax + eAgg.feesTax),
    realized: round2(sAgg.realized + cAgg.realized + eAgg.realized),
    count: sAgg.count + cAgg.count + eAgg.count,
    rateMissingCount: sAgg.rateMissingCount + cAgg.rateMissingCount + eAgg.rateMissingCount,
  };
  lines.push(`## Investment Realized P&L Summary (Period)`);
  lines.push(`- ${lang === "id" ? "Catatan: tabel realized P&L ini hanya dari trade legacy (saham/ETF/kripto). Realized P&L aset investasi umum (reksa dana/obligasi/deposito/emas/lainnya) dicatat lewat event aset dan tidak dijumlahkan di tabel ini." : "Note: this realized P&L table covers legacy trades only (stock/ETF/crypto). Realized P&L for generalized investment assets (mutual fund/bond/deposit/gold/other) is recorded via asset events and is not summed in this table."}`);
  lines.push(``);
  if (compact) {
    lines.push(`- trades=${tAgg.count}, buy=${fmtMoney(tAgg.buyVol, baseCurrency, lang)}, sell=${fmtMoney(tAgg.sellVol, baseCurrency, lang)}, fees+tax=${fmtMoney(tAgg.feesTax, baseCurrency, lang)}, realized P&L=${fmtMoney(tAgg.realized, baseCurrency, lang)} (tabel per kelas aset dilewati di mode ringkas).`);
  } else {
    lines.push(`| Asset Class | Buy Volume (${baseCurrency}) | Sell Volume (${baseCurrency}) | Fees & Stamp Duty (${baseCurrency}) | Realized P&L (${baseCurrency}) | Trade Count |`);
    lines.push(`|---|---:|---:|---:|---:|---:|`);
    lines.push(`| stock | ${fmtNum(sAgg.buyVol, lang)} | ${fmtNum(sAgg.sellVol, lang)} | ${fmtNum(sAgg.feesTax, lang)} | ${fmtNum(sAgg.realized, lang)} | ${sAgg.count} |`);
    lines.push(`| etf | ${fmtNum(eAgg.buyVol, lang)} | ${fmtNum(eAgg.sellVol, lang)} | ${fmtNum(eAgg.feesTax, lang)} | ${fmtNum(eAgg.realized, lang)} | ${eAgg.count} |`);
    lines.push(`| crypto | ${fmtNum(cAgg.buyVol, lang)} | ${fmtNum(cAgg.sellVol, lang)} | ${fmtNum(cAgg.feesTax, lang)} | ${fmtNum(cAgg.realized, lang)} | ${cAgg.count} |`);
    lines.push(`| **Total** | **${fmtNum(tAgg.buyVol, lang)}** | **${fmtNum(tAgg.sellVol, lang)}** | **${fmtNum(tAgg.feesTax, lang)}** | **${fmtNum(tAgg.realized, lang)}** | **${tAgg.count}** |`);
  }
  lines.push(``);

  lines.push(`## Recurring Commitments (active)`);
  if (recurringSnap.length) {
    if (compact) {
      lines.push(`- ${recurringSnap.length} recurring aktif; berikutnya: ${recurringSnap.slice(0, 5).map((r) => `${r.name} (${r.next_due_date || "n/a"})`).join(", ")}${recurringSnap.length > 5 ? ", ..." : ""}`);
    } else {
      lines.push(`| Name | Type | Amount | Currency | Frequency | Next Due | End | Auto | Account | Category |`);
      lines.push(`|---|---|---:|---|---|---|---|---|---|---|`);
      for (const r of recurringSnap) lines.push(`| ${r.name.replace(/\|/g,"/")} | ${r.type} | ${fmtNum(r.amount, lang)} | ${r.currency} | ${r.frequency}${r.interval_count > 1 ? ` x${r.interval_count}` : ""} | ${r.next_due_date || ""} | ${r.end_date || ""} | ${r.auto_process ? "yes" : "no"} | ${r.account_name} | ${r.category_name} |`);
    }
    lines.push(``);
  } else {
    lines.push(`- (no active recurring commitments)`);
    lines.push(``);
  }

  if (!compact) {
    lines.push(`## Context Snapshots (non-ledger, caveated)`);
    lines.push(`### Accounts snapshot`);
    if (accountsSnapRaw.length) {
      lines.push(`| Account | Type | Currency | Current Balance | Current Balance (${baseCurrency}) | Active |`);
      lines.push(`|---|---|---|---:|---:|---|`);
      for (const a of accountsSnapRaw) lines.push(`| ${a.name || ""} | ${a.type || ""} | ${a.currency || ""} | ${fmtNum(Number(a.current_balance)||0, lang)} | ${fmtNum(convertAmountSafe(Number(a.current_balance)||0, a.currency || "IDR", baseCurrency, rates), lang)} | ${a.is_active ? "yes" : "no"} |`);
    } else lines.push(`- (no accounts)`);
    lines.push(``);
    lines.push(`### Debts snapshot (active)`);
    if (debtsSnap.length) {
      lines.push(`| Counterparty | Type | Remaining (orig) | Currency | Remaining (${baseCurrency}) | Status | Due | Next Installment | Next Amount |`);
      lines.push(`|---|---|---:|---|---:|---|---|---|---:|`);
      for (const d of debtsSnap) lines.push(`| ${d.counterparty || ""} | ${d.type} | ${fmtNum(Number(d.remaining_amount_original)||0, lang)} | ${d.currency} | ${fmtNum(Number(d.remaining_normalized)||0, lang)} | ${d.status} | ${d.due_date || ""} | ${d.next_due_date || ""} | ${d.next_due_amount_original == null ? "" : `${fmtNum(Number(d.next_due_amount_original), lang)} ${d.next_due_currency || ""}`} |`);
    } else lines.push(`- (none)`);
    lines.push(``);
    lines.push(`### Budget snapshot (representative, non-period-aligned approximation)`);
    lines.push(`- caveat: ${JSON.stringify(budgetCaveat)}`);
    if (budgetsSnap.length) {
      lines.push(`| Category | Period Start | Limit (native) | Spent (native) | Remaining (native) | Currency |`);
      lines.push(`|---|---|---:|---:|---:|---|`);
      for (const b of budgetsSnap) lines.push(`| ${b.category} | ${b.period_start} | ${fmtNum(b.limit_native, lang)} | ${fmtNum(b.spent_native, lang)} | ${fmtNum(b.remaining_native, lang)} | ${b.currency} |`);
    } else lines.push(`- (no budget snapshot)`);
    lines.push(``);
  }

  lines.push(`## Data Quality & Notes`);
  lines.push(`- Exported: transactions=${txRows.length}, transfers=${trRows.length}, trades=${tradeRows.length}. linked_to_transfer=${linkedToTransferCount}, linked_to_trade=${linkedToTradeCount}.`);
  lines.push(`- FX: source=${fxSource}${fxAsOf ? `, as_of=${fxAsOf}` : ""}${fxFetchedAt ? `, fetched_at=${fxFetchedAt}` : ""}, base=${baseCurrency}. Normalized amounts use latest available rates (not historical per-transaction rates); export-normalization fields, not historical native truth. Holdings use cached asset prices with market-or-cost fallback.`);
  if (rateMissingTxCount > 0 || transferAmountRateMissingCount > 0 || transferFeeRateMissingCount > 0 || hasMissingNetWorthRate) {
    lines.push(`- Rate-missing converted values were excluded from normalized aggregates (not zeroed): ledger_tx=${rateMissingTxCount}, transfer_amount=${transferAmountRateMissingCount}, transfer_fee=${transferFeeRateMissingCount}, net_worth_or_holdings=${hasMissingNetWorthRate ? "yes" : "no"}.`);
  }
  lines.push(`- Cashflow adjusted is best-effort: trade-mirrored txs excluded; loan principal identified by category 'Loan & Debt'; discrepancy by category 'Discrepancy'; investment capital deployments derived from transfers to/from investment accounts.`);
  lines.push(``);

  return lines.join("\n");
}

export function buildAiExportContextAndFiles(args: {
  manifest: ReturnType<typeof buildAiExportManifest>;
  kpi: ReturnType<typeof buildAiExportKpi>;
  definitions: ReturnType<typeof buildAiExportDefinitions>;
  summaryName: string;
  summaryMd: string;
  txName: string;
  txCsv: string;
  trName: string;
  trCsv: string;
  tradesName: string;
  tradesCsv: string;
  contextName: string;
  includeTransactionsCsv: boolean;
  includeTransfersCsv: boolean;
  includeTradesCsv: boolean;
  includeContextJson: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  accountsSnapRaw: any[];
  holdingsSnap: ReturnType<typeof buildHoldingsSnapshot>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  debtsSnap: any[];
  budgetsSnap: Awaited<ReturnType<typeof fetchBudgetSnapshot>>["budgetsSnap"];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  goalsSnap: any[];
  recurringSnap: RecurringSnapshotRow[];
  budgetCaveat: Awaited<ReturnType<typeof fetchBudgetSnapshot>>["budgetCaveat"];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  generalizedAssetsSnap?: any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  generalizedEventsSnap?: any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  legacyInvestmentIncomesSnap?: any[];
}) {
  const { manifest, kpi, definitions } = args;
  // Only serialize the context payload when it will actually be one of
  // the exported files.
  const contextJson = args.includeContextJson ? JSON.stringify({
    schema_version: "pocketly-wealth-1",
    manifest,
    kpi,
    definitions,
    snapshots: {
      accounts: args.accountsSnapRaw,
      holdings: args.holdingsSnap,
      debts: args.debtsSnap,
      budgets: args.budgetsSnap,
      goals: args.goalsSnap,
      recurring: args.recurringSnap,
      generalized_assets: args.generalizedAssetsSnap ?? [],
      generalized_asset_events: args.generalizedEventsSnap ?? [],
      legacy_investment_incomes: args.legacyInvestmentIncomesSnap ?? [],
      budget_caveat: args.budgetCaveat,
    },
    fx: kpi.fx,
  }, null, 2) : "";

  const files: { name: string; content: string }[] = [{ name: args.summaryName, content: args.summaryMd }];
  if (args.includeTransactionsCsv) files.push({ name: args.txName, content: args.txCsv });
  if (args.includeTransfersCsv) files.push({ name: args.trName, content: args.trCsv });
  if (args.includeTradesCsv) files.push({ name: args.tradesName, content: args.tradesCsv });
  if (args.includeContextJson) files.push({ name: args.contextName, content: contextJson });

  return { contextJson, files };
}
