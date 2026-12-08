"use server";

import { cache } from "react";
import { revalidatePath } from "next/cache";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getCachedAuthClient } from "@/lib/supabase/auth-cache";
import {
  convertAmountSafe,
  type ForexRatesMap,
} from "@/lib/utils/currency";
import { normalizeCurrencyCode } from "@/lib/constants/currencies";
import {
  getUserCurrencyContext,
  getUserRequiredFxCurrencies,
} from "@/lib/net-worth/currency-context";

export interface ForexRatesMeta {
  rates: ForexRatesMap;
  asOf: string | null;
  source: string | null;
  fetchedAt: string | null;
}

type ExchangeRateRow = {
  target_currency?: string | null;
  rate?: number | string | null;
  fetched_at?: string | null;
  as_of?: string | null;
  source?: string | null;
};

function normalizeRateRows(rows: ExchangeRateRow[]): ForexRatesMeta {
  const rates: ForexRatesMap = { USD: 1 };
  const seen = new Set<string>();
  let asOf: string | null = null;
  let source: string | null = null;
  let fetchedAt: string | null = null;

  for (const r of rows) {
    const currency = normalizeCurrencyCode(r.target_currency || "");
    const rate = Number(r.rate);
    if (!currency || !/^[A-Z]{3}$/.test(currency) || !Number.isFinite(rate) || rate <= 0 || seen.has(currency)) {
      continue;
    }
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
  supabase: ReturnType<typeof createAdminSupabaseClient>,
  rows: Array<Record<string, unknown>>,
) {
  const { error } = await supabase
    .from("exchange_rates")
    .upsert(rows as never, { onConflict: "base_currency,target_currency" });
  if (error) {
    throw new Error(`Gagal menyimpan kurs: ${error.message}`);
  }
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

/**
 * Sync latest rates from the external source and persist them.
 * The provider returns one USD-base bundle for every currency; the whole
 * bundle is upserted into the latest-only cache (one row per pair), so
 * page reads never call the provider and the table stays flat regardless
 * of how often syncs run. Returns the full meta (rates + asOf + source)
 * so callers no longer need a second meta read after syncing.
 * Server-side throttle: if the newest stored batch is <60s old, the
 * external fetch and upsert are skipped and the cached meta is returned.
 */
export async function fetchAndSaveForexRates(): Promise<ForexRatesMeta> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) {
    throw new Error("Unauthorized");
  }

  const { data: latestRows } = await supabase
    .from("exchange_rates")
    .select("fetched_at")
    .eq("base_currency", "USD")
    .order("fetched_at", { ascending: false })
    .limit(1);
  const latestAt = latestRows?.[0]?.fetched_at ? Date.parse(String(latestRows[0].fetched_at)) : NaN;
  if (Number.isFinite(latestAt) && Date.now() - latestAt < 60_000) {
    return getAllLatestForexRatesMeta();
  }

  const res = await fetch("https://open.er-api.com/v6/latest/USD", {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Gagal mengambil kurs (HTTP ${res.status})`);

  const data = await res.json();
  const apiRates = (data?.rates ?? {}) as Record<string, unknown>;
  const now = new Date().toISOString();
  const admin = createAdminSupabaseClient();
  const rows = buildForexRows(apiRates, now);

  if (rows.length === 0) {
    throw new Error("Data kurs dari API tidak valid: tidak ada kurs mata uang yang bisa disimpan");
  }

  await upsertForexRates(admin, rows);

  revalidatePath("/", "layout");
  const out: ForexRatesMap = { USD: 1 };
  for (const row of rows) {
    const code = String(row.target_currency);
    out[code] = Number(row.rate);
  }
  return { rates: out, asOf: now, source: "open.er-api", fetchedAt: now };
}

// React cache(): keyed by the normalized, sorted target list joined as a
// string (array arguments would miss on identity). The (main) layout and
// page reads previously each executed this query — plus the currency
// context lookup — within the same request render. One execution per
// distinct target set per request now; the next request (a client-side
// Server Action call, a sync followed by a meta read) always re-reads, so
// freshly synced rates are never served stale by this cache.
const getLatestForexRatesMetaCached = cache(async (
  targetsKey: string,
): Promise<ForexRatesMeta> => {
  const requestedTargets = targetsKey ? targetsKey.split(",") : [];
  const supabase = await createServerSupabaseClient();
  const selectWithMeta =
    "target_currency, rate, fetched_at, as_of, source";
  const selectLegacy = "target_currency, rate, fetched_at";

  const readRows = async (columns: string) => {
    let query = supabase
      .from("exchange_rates")
      .select(columns)
      .eq("base_currency", "USD");
    // Empty key = every stored pair (latest-only cache, one row per pair).
    if (requestedTargets.length > 0) {
      query = query.in("target_currency", requestedTargets);
    }
    return query
      .order("fetched_at", { ascending: false })
      .limit(requestedTargets.length > 0 ? 200 : 500);
  };

  let data: ExchangeRateRow[] | null = null;
  const primary = await readRows(selectWithMeta);

  if (!primary.error) {
    data = (primary.data ?? []) as ExchangeRateRow[];
  } else {
    const fallback = await readRows(selectLegacy);
    data = (fallback.data ?? []) as ExchangeRateRow[];
  }

  return normalizeRateRows(data ?? []);
});

export async function getLatestForexRatesMeta(
  targetCurrencies?: readonly string[],
): Promise<ForexRatesMeta> {
  const requestedTargets = Array.from(
    new Set(
      (targetCurrencies ?? (await getUserRequiredFxCurrencies()))
        .map((currency) => normalizeCurrencyCode(currency))
        .filter((currency) => currency !== "USD" && /^[A-Z]{3}$/.test(currency)),
    ),
  ).sort();
  if (requestedTargets.length === 0) {
    return { rates: { USD: 1 }, asOf: null, source: null, fetchedAt: null };
  }
  return getLatestForexRatesMetaCached(requestedTargets.join(","));
}

/** Latest stored rate for every currency pair (latest-only cache). */
export async function getAllLatestForexRatesMeta(): Promise<ForexRatesMeta> {
  return getLatestForexRatesMetaCached("");
}

export async function getLatestForexRates(
  targetCurrencies?: readonly string[],
): Promise<ForexRatesMap> {
  const { rates } = await getLatestForexRatesMeta(targetCurrencies);
  return rates;
}

export async function getLatestForexRatesWithMeta(
  targetCurrencies?: readonly string[],
): Promise<ForexRatesMeta> {
  return getLatestForexRatesMeta(targetCurrencies);
}

export async function getExchangeRateMeta(
  targetCurrencies?: readonly string[],
): Promise<ForexRatesMeta> {
  return getLatestForexRatesMeta(targetCurrencies);
}

export async function getLatestExchangeRate(
  base = "USD",
  target = "IDR",
): Promise<number | null> {
  const rates = await getLatestForexRates();
  return convertAmountSafe(1, base, target, rates);
}

export async function getUserActiveCurrencyCodes(): Promise<string[]> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return [];

  const { activeCurrencies } = await getUserCurrencyContext(supabase, user.id);
  return activeCurrencies.sort();
}
