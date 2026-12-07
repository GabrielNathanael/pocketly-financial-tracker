"use server";

import { revalidatePath } from "next/cache";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { createServerSupabaseClient } from "@/lib/supabase/server";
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

async function insertForexRates(
  supabase: ReturnType<typeof createAdminSupabaseClient>,
  rows: Array<Record<string, unknown>>,
) {
  const { error } = await supabase.from("exchange_rates").insert(rows as never);
  if (!error) return;

  const message = String(error.message || "").toLowerCase();
  const missingNewColumns =
    message.includes("as_of") || message.includes("source") || message.includes("column");
  if (!missingNewColumns) {
    throw new Error(`Gagal menyimpan kurs: ${error.message}`);
  }

  const legacyRows = rows.map((row) => ({
    base_currency: row.base_currency,
    target_currency: row.target_currency,
    rate: row.rate,
    fetched_at: row.fetched_at,
  }));
  const { error: legacyError } = await supabase
    .from("exchange_rates")
    .insert(legacyRows as never);
  if (legacyError) {
    throw new Error(`Gagal menyimpan kurs: ${legacyError.message}`);
  }
}

function buildForexRows(
  apiRates: Record<string, unknown>,
  now: string,
  targetCurrencies: readonly string[],
) {
  const rows: Array<Record<string, unknown>> = [];
  for (const rawCode of targetCurrencies) {
    const code = normalizeCurrencyCode(rawCode);
    if (code === "USD" || !/^[A-Z]{3}$/.test(code)) continue;
    const rate = Number(apiRates?.[code]);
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

export async function fetchAndSaveForexRates(): Promise<ForexRatesMap> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    throw new Error("Unauthorized");
  }

  const targetCurrencies = await getUserRequiredFxCurrencies(supabase, user.id);
  if (targetCurrencies.length === 0) {
    return { USD: 1 };
  }

  const res = await fetch("https://open.er-api.com/v6/latest/USD", {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Gagal mengambil kurs (HTTP ${res.status})`);

  const data = await res.json();
  const apiRates = (data?.rates ?? {}) as Record<string, unknown>;
  const now = new Date().toISOString();
  const admin = createAdminSupabaseClient();
  const rows = buildForexRows(apiRates, now, targetCurrencies);

  // Require at least some usable rates. IDR/SGD are preferred but optional;
  // missing currencies should not hard-fail the whole sync.
  if (rows.length === 0) {
    throw new Error("Data kurs dari API tidak valid: tidak ada kurs mata uang yang bisa disimpan");
  }

  await insertForexRates(admin, rows);

  revalidatePath("/", "layout");
  const out: ForexRatesMap = { USD: 1 };
  for (const row of rows) {
    const code = String(row.target_currency);
    out[code] = Number(row.rate);
  }
  return out;
}

export async function getLatestForexRatesMeta(
  targetCurrencies?: readonly string[],
): Promise<ForexRatesMeta> {
  const requestedTargets = Array.from(
    new Set(
      (targetCurrencies ?? (await getUserRequiredFxCurrencies()))
        .map((currency) => normalizeCurrencyCode(currency))
        .filter((currency) => currency !== "USD" && /^[A-Z]{3}$/.test(currency)),
    ),
  );
  if (requestedTargets.length === 0) {
    return { rates: { USD: 1 }, asOf: null, source: null, fetchedAt: null };
  }

  const supabase = await createServerSupabaseClient();
  const selectWithMeta =
    "target_currency, rate, fetched_at, as_of, source";
  const selectLegacy = "target_currency, rate, fetched_at";

  const readRows = async (columns: string) => {
    let query = supabase
      .from("exchange_rates")
      .select(columns)
      .eq("base_currency", "USD");
    query = query.in("target_currency", requestedTargets);
    return query.order("fetched_at", { ascending: false }).limit(200);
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
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error) throw new Error(`Gagal memeriksa sesi pengguna: ${error.message}`);
  if (!user) return [];

  const { activeCurrencies } = await getUserCurrencyContext(supabase, user.id);
  return activeCurrencies.sort();
}
