import type { ForexRatesMap } from "@/lib/utils/currency";
import { DEFAULT_CURRENCY, normalizeCurrencyCode } from "@/lib/constants/currencies";

type QueryResult<T> = PromiseLike<{ data: T[] | null; error?: unknown }>;
type QueryChain<T> = {
  select: (columns: string) => QueryChain<T>;
  eq: (column: string, value: unknown) => QueryChain<T>;
  neq: (column: string, value: unknown) => QueryChain<T>;
  gt: (column: string, value: unknown) => QueryChain<T>;
  in: (column: string, values: readonly unknown[]) => QueryChain<T>;
  order: (column: string, opts: { ascending: boolean }) => QueryChain<T>;
  limit: (count: number) => QueryChain<T>;
  insert: (values: unknown) => PromiseLike<{ error?: { message?: string } | null }>;
  upsert: (
    values: unknown,
    options?: { onConflict?: string },
  ) => PromiseLike<{ error?: { message?: string } | null }>;
} & QueryResult<T>;

type AnyClient = { from: (table: string) => QueryChain<Record<string, unknown>> };

interface ExchangeRateRow {
  target_currency?: string | null;
  rate?: number | string | null;
  fetched_at?: string | null;
  as_of?: string | null;
  source?: string | null;
}

export interface ForexRatesMeta {
  rates: ForexRatesMap;
  asOf: string | null;
  source: string | null;
  fetchedAt: string | null;
}

async function getActiveFinancialCurrencies(supabase: AnyClient): Promise<string[]> {
  const results = await Promise.all([
    supabase.from("accounts").select("currency").eq("is_active", true),
    supabase.from("debts").select("currency").eq("status", "active"),
    supabase.from("savings_goals").select("currency").gt("current_amount", 0),
    supabase.from("recurring_transactions").select("currency").eq("is_active", true),
    supabase.from("stock_holdings").select("currency").gt("total_cost", 0),
    supabase
      .from("crypto_holdings")
      .select("price_currency")
      .gt("quantity", 0)
      .gt("cost_basis", 0),
    supabase.from("etf_holdings").select("currency").gt("total_cost", 0),
    supabase.from("investment_assets").select("currency, asset_class, valuation_mode").neq("status", "closed"),
  ]);
  const failed = results.slice(0, 7).find((result) => result.error);
  if (failed?.error) {
    throw new Error(`Failed to read active financial currencies: ${String(failed.error)}`);
  }

  const currencies = new Set<string>();
  const addRows = (rows: Record<string, unknown>[] | null, field: string) => {
    for (const row of rows ?? []) {
      const currency = normalizeCurrencyCode(String(row[field] || ""));
      if (/^[A-Z]{3}$/.test(currency)) currencies.add(currency);
    }
  };
  addRows(results[0].data, "currency");
  addRows(results[1].data, "currency");
  addRows(results[2].data, "currency");
  addRows(results[3].data, "currency");
  addRows(results[4].data, "currency");
  addRows(results[5].data, "price_currency");
  addRows(results[6].data, "currency");
  if (!results[7].error) {
    addRows(results[7].data, "currency");
    for (const row of results[7].data ?? []) {
      if (row.asset_class === "gold" && row.valuation_mode === "spot_auto") {
        currencies.add("USD");
      }
    }
  }
  return Array.from(currencies);
}

function getRequiredFxTargets(
  activeCurrencies: readonly string[],
  additionalCurrencies: readonly string[] = [],
): string[] {
  const sourceCurrencies = new Set(
    [...activeCurrencies, ...additionalCurrencies]
      .map((currency) => normalizeCurrencyCode(currency))
      .filter((currency) => /^[A-Z]{3}$/.test(currency)),
  );
  if (sourceCurrencies.size === 0 || !Array.from(sourceCurrencies).some((c) => c !== DEFAULT_CURRENCY)) {
    return [];
  }

  const targets = new Set<string>();
  for (const currency of sourceCurrencies) {
    if (currency !== "USD") targets.add(currency);
  }
  targets.add(DEFAULT_CURRENCY);
  return Array.from(targets);
}

function normalizeRateRows(rows: ExchangeRateRow[]): ForexRatesMeta {
  const rates: ForexRatesMap = { USD: 1 };
  const seen = new Set<string>();
  let asOf: string | null = null;
  let source: string | null = null;
  let fetchedAt: string | null = null;

  for (const r of rows) {
    const currency = normalizeCurrencyCode(r.target_currency || "");
    const rate = Number(r.rate);
    if (!currency || !/^[A-Z]{3}$/.test(currency) || !Number.isFinite(rate) || rate <= 0 || seen.has(currency)) continue;
    seen.add(currency);
    rates[currency] = rate;
    const rowAsOf =
      (typeof r.as_of === "string" && r.as_of) ||
      (typeof r.fetched_at === "string" && r.fetched_at) ||
      null;
    if (!asOf || (rowAsOf && rowAsOf > asOf)) {
      asOf = rowAsOf;
      source = typeof r.source === "string" ? r.source : source;
      fetchedAt = typeof r.fetched_at === "string" ? r.fetched_at : fetchedAt;
    }
  }

  return { rates, asOf, source, fetchedAt };
}

async function upsertForexRates(
  supabase: AnyClient,
  rows: Array<Record<string, unknown>>,
) {
  const { error } = await supabase
    .from("exchange_rates")
    .upsert(rows, { onConflict: "base_currency,target_currency" });
  if (error) throw error;
}

function buildForexRows(
  apiRates: Record<string, unknown>,
  now: string,
) {
  const rows: Array<Record<string, unknown>> = [];
  for (const [rawCode, rawRate] of Object.entries(apiRates || {})) {
    const code = normalizeCurrencyCode(rawCode);
    if (code === "USD" || !/^[A-Z]{3}$/.test(code)) continue;
    const rate = Number(rawRate);
    if (!Number.isFinite(rate) || rate <= 0) continue;
    rows.push({
      base_currency: "USD",
      target_currency: code,
      rate,
      as_of: now,
      source: "open.er-api",
      fetched_at: now,
    });
  }
  return rows;
}

export async function fetchAndSaveForexRatesAdmin(
  supabase: AnyClient,
  additionalCurrencies: readonly string[] = [],
): Promise<ForexRatesMap> {
  const meta = await fetchAndSaveForexRatesAdminWithMeta(supabase, additionalCurrencies);
  return meta.rates;
}

export async function fetchAndSaveForexRatesAdminWithMeta(
  supabase: AnyClient,
  additionalCurrencies: readonly string[] = [],
): Promise<ForexRatesMeta> {
  const activeCurrencies = await getActiveFinancialCurrencies(supabase);
  const targetCurrencies = getRequiredFxTargets(activeCurrencies, additionalCurrencies);
  if (targetCurrencies.length === 0) {
    return { rates: { USD: 1 }, asOf: null, source: null, fetchedAt: null };
  }

  try {
    const res = await fetch("https://open.er-api.com/v6/latest/USD", {
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const apiRates = (data?.rates ?? {}) as Record<string, unknown>;
    const now = new Date().toISOString();
    // Persist the full provider bundle as latest-only rows, but only hand
    // back the currencies this sync targets: cron feeds the returned map
    // into daily net-worth snapshots, whose stored `rates` must stay the
    // small subset actually used (never all ~166 codes per user per day).
    const rows = buildForexRows(apiRates, now);

    if (rows.length === 0) {
      throw new Error("Invalid rates payload: no supported currency rates returned");
    }

    await upsertForexRates(supabase, rows);
    const targetSet = new Set(targetCurrencies);
    const rates: ForexRatesMap = { USD: 1 };
    for (const row of rows) {
      const code = String(row.target_currency);
      if (targetSet.has(code)) rates[code] = Number(row.rate);
    }
    const missingTargets = targetCurrencies.filter((code) => !(code in rates));
    if (missingTargets.length > 0) {
      const stored = await getLatestForexRatesAdminWithMeta(supabase, missingTargets);
      Object.assign(rates, stored.rates);
    }
    return { rates, asOf: now, source: "open.er-api", fetchedAt: now };
  } catch (err) {
    console.error("[forex] live fetch failed, using stored rates:", err);
    return getLatestForexRatesAdminWithMeta(supabase, targetCurrencies);
  }
}

export async function getLatestForexRatesAdminWithMeta(
  supabase: AnyClient,
  targetCurrencies?: readonly string[],
): Promise<ForexRatesMeta> {
  const requestedTargets =
    targetCurrencies === undefined
      ? getRequiredFxTargets(await getActiveFinancialCurrencies(supabase))
      : Array.from(
          new Set(
            targetCurrencies
              .map((currency) => normalizeCurrencyCode(currency))
              .filter((currency) => currency !== "USD" && /^[A-Z]{3}$/.test(currency)),
          ),
        );
  if (requestedTargets.length === 0) {
    return { rates: { USD: 1 }, asOf: null, source: null, fetchedAt: null };
  }

  const primary = await supabase
    .from("exchange_rates")
    .select("target_currency, rate, fetched_at, as_of, source")
    .eq("base_currency", "USD")
    .in("target_currency", requestedTargets)
    .order("fetched_at", { ascending: false })
    .limit(200);

  if (!primary.error) {
    return normalizeRateRows((primary.data ?? []) as ExchangeRateRow[]);
  }

  const fallback = await supabase
    .from("exchange_rates")
    .select("target_currency, rate, fetched_at")
    .eq("base_currency", "USD")
    .in("target_currency", requestedTargets)
    .order("fetched_at", { ascending: false })
    .limit(200);

  return normalizeRateRows((fallback.data ?? []) as ExchangeRateRow[]);
}

export async function getLatestForexRatesAdmin(
  supabase: AnyClient,
  targetCurrencies?: readonly string[],
): Promise<ForexRatesMap> {
  const { rates } = await getLatestForexRatesAdminWithMeta(supabase, targetCurrencies);
  return rates;
}
