type QueryResult<T> = PromiseLike<{ data: T[] | null; error?: unknown }>;
type QueryChain<T> = {
  select: (columns: string) => QueryChain<T>;
  eq: (column: string, value: unknown) => QueryChain<T>;
  gt: (column: string, value: unknown) => QueryChain<T>;
  in: (column: string, values: readonly unknown[]) => QueryChain<T>;
  limit: (count: number) => QueryChain<T>;
  upsert: (
    values: unknown,
    options: { onConflict: string },
  ) => PromiseLike<{ error?: { message?: string } | null }>;
} & QueryResult<T>;

type AnyClient = { from: (table: string) => QueryChain<Record<string, unknown>> };

export interface AssetPrice {
  kind: "stock" | "crypto" | "etf" | "commodity";
  symbol: string;
  price: number;
  currency: string;
  fetchedAt: string;
}

interface HoldingSymbolRow {
  ticker?: string | null;
  symbol?: string | null;
}

interface AssetPriceRow {
  kind?: string | null;
  symbol?: string | null;
  price?: number | string | null;
  currency?: string | null;
  fetched_at?: string | null;
}

const COINGECKO_IDS: Record<string, string> = {
  BTC: "bitcoin",
  ETH: "ethereum",
  SOL: "solana",
  BNB: "binance-coin",
  XRP: "ripple",
  ADA: "cardano",
  DOGE: "dogecoin",
  TRX: "tron",
  DOT: "polkadot",
  MATIC: "matic-network",
  POL: "polygon-ecosystem-token",
  AVAX: "avalanche-2",
  LINK: "chainlink",
  UNI: "uniswap",
  ATOM: "cosmos",
  NEAR: "near-protocol",
  ARB: "arbitrum",
  OP: "optimism",
  INJ: "injective-protocol",
  SUI: "sui",
  APT: "aptos",
  PEPE: "pepe",
  WIF: "dogwifhat",
  BONK: "bonk",
  JUP: "jupiter-ag",
  RENDER: "render-token",
  LTC: "litecoin",
  BCH: "bitcoin-cash",
  XLM: "stellar",
  TON: "the-open-network",
  USDT: "tether",
  USDC: "usd-coin",
  IDRT: "idrt",
};

/** Resolve CoinGecko ids adaptively: static top-coin map first, then
 *  CoinGecko's full coins list for any symbol outside the map. */
async function resolveCoinGeckoIds(
  symbols: string[],
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const missing: string[] = [];
  for (const s of symbols) {
    const key = s.toUpperCase();
    const known = COINGECKO_IDS[key];
    if (known) map.set(key, known);
    else missing.push(key);
  }
  if (missing.length === 0) return map;
  try {
    const res = await fetch("https://api.coingecko.com/api/v3/coins/list", {
      cache: "no-store",
      signal,
    });
    if (!res.ok) return map;
    const list = (await res.json()) as Array<{ id: string; symbol: string }>;
    const bySymbol = new Map<string, string>();
    for (const coin of list) {
      const sym = String(coin.symbol || "").toUpperCase();
      if (!bySymbol.has(sym)) bySymbol.set(sym, coin.id);
    }
    for (const key of missing) {
      const id = bySymbol.get(key);
      if (id) map.set(key, id);
    }
  } catch (err) {
    console.error("[prices] CoinGecko coins/list failed:", err);
  }
  return map;
}

async function fetchCryptoPrices(
  symbols: string[],
  signal?: AbortSignal,
): Promise<Array<{ symbol: string; price: number; currency: string }>> {
  const idMap = await resolveCoinGeckoIds(symbols, signal);
  const ids = symbols
    .map((s) => idMap.get(s.toUpperCase()))
    .filter(Boolean) as string[];
  if (ids.length === 0) return [];
  const res = await fetch(
    `https://api.coingecko.com/api/v3/simple/price?ids=${ids.join(",")}&vs_currencies=idr,usd`,
    { cache: "no-store", signal },
  );
  if (!res.ok) throw new Error(`CoinGecko HTTP ${res.status}`);
  const data = (await res.json()) as Record<string, { idr?: number; usd?: number }>;
  const out: Array<{ symbol: string; price: number; currency: string }> = [];
  for (const sym of symbols) {
    const coinId = idMap.get(sym.toUpperCase());
    if (!coinId) continue;
    const entry = data[coinId];
    const price = entry?.idr ?? entry?.usd;
    if (price && price > 0) {
      out.push({
        symbol: sym.toUpperCase(),
        price,
        currency: entry?.idr ? "IDR" : "USD",
      });
    }
  }
  return out;
}

async function fetchYahooPrice(
  yahooSymbol: string,
  signal?: AbortSignal,
): Promise<{ price: number; currency: string } | null> {
  const res = await fetch(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      yahooSymbol,
    )}?range=1d&interval=1d`,
    {
      cache: "no-store",
      signal,
      headers: {
        // Yahoo rejects requests without a browser-like UA.
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        Accept: "application/json",
      },
    },
  );
  if (!res.ok) throw new Error(`Yahoo HTTP ${res.status} (${yahooSymbol})`);

  const data = (await res.json()) as {
    chart?: {
      result?: Array<{
        meta?: {
          currency?: string;
          regularMarketPrice?: number;
          chartPreviousClose?: number;
        };
        indicators?: { quote?: Array<{ close?: Array<number | null> }> };
      }>;
    };
  };
  const result = data.chart?.result?.[0];
  const meta = result?.meta;
  const closes = result?.indicators?.quote?.[0]?.close;
  const lastClose = Array.isArray(closes)
    ? [...closes].reverse().find((v) => typeof v === "number" && v > 0)
    : undefined;
  const price = Number(
    meta?.regularMarketPrice ?? lastClose ?? meta?.chartPreviousClose,
  );
  if (!price || price <= 0) return null;

  const fallbackCurrency = yahooSymbol.toUpperCase().endsWith(".JK")
    ? "IDR"
    : "USD";
  return { price, currency: meta?.currency || fallbackCurrency };
}

/**
 * Yahoo covers both IDX (`BBCA.JK`) and US ETFs (`SPY`). The chart endpoint is
 * per-symbol, so fetch in small batches to stay polite with rate limits.
 */
async function fetchYahooPrices(
  kind: "stock" | "etf",
  symbols: string[],
): Promise<Array<{ symbol: string; price: number; currency: string }>> {
  if (symbols.length === 0) return [];

  const out: Array<{ symbol: string; price: number; currency: string }> = [];
  const batchSize = 5;

  for (let i = 0; i < symbols.length; i += batchSize) {
    const chunk = symbols.slice(i, i + batchSize);
    const results = await Promise.allSettled(
      chunk.map(async (symbol) => {
        const yahooSymbol =
          kind === "stock"
            ? `${symbol.replace(/\.JK$/i, "")}.JK`
            : symbol.replace(/\.US$/i, "");
        const quote = await fetchYahooPrice(yahooSymbol);
        return quote
          ? { symbol: symbol.toUpperCase(), price: quote.price, currency: quote.currency }
          : null;
      }),
    );
    for (const result of results) {
      if (result.status === "fulfilled" && result.value) {
        out.push(result.value);
      } else if (result.status === "rejected") {
        console.error("[prices] Yahoo fetch failed:", result.reason);
      }
    }
  }

  return out;
}

async function fetchCommoditySpotPrices(
  symbols: string[],
): Promise<Array<{ symbol: string; price: number; currency: string }>> {
  if (!symbols.includes("XAU")) return [];
  const candidates = ["XAUUSD=X", "GC=F"];
  for (const ticker of candidates) {
    try {
      const quote = await fetchYahooPrice(ticker);
      if (quote && quote.price > 0) {
        return [{ symbol: "XAU", price: quote.price, currency: "USD" }];
      }
    } catch (err) {
      console.warn(`[prices] Commodity spot lookup failed for ${ticker}:`, err);
    }
  }
  return [];
}

/**
 * Refresh cached market prices for tickers actually held by any user.
 * Global cache — one fetch per owned symbol per day via cron, plus manual
 * refresh reuses the same function with the admin client.
 */
async function fetchMutualFundNavForKey(key: string): Promise<{ nav: number; navDate: string | null } | null> {
  const trimmed = key.trim();
  if (!trimmed) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ASSET_PRICE_TIMEOUT_MS);
  try {
    const res = await fetch(
      `https://raw.githubusercontent.com/risan/reksadana-id/main/data/bibit/funds/${encodeURIComponent(trimmed)}.json`,
      { cache: "no-store", signal: controller.signal },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as Record<string, unknown>;
    const navArr = Array.isArray(json.nav) ? json.nav : null;
    if (navArr && navArr.length > 0) {
      const last = navArr[navArr.length - 1] as Record<string, unknown>;
      const nav = Number(last?.value ?? last?.nav ?? 0);
      const navDate = last?.date ? String(last.date).slice(0, 10) : null;
      if (Number.isFinite(nav) && nav > 0) return { nav, navDate };
    }
    const directNav = Number((json.nav as Record<string, unknown> | undefined)?.value ?? json.nav ?? 0);
    if (Number.isFinite(directNav) && directNav > 0) return { nav: directNav, navDate: null };
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function refreshMutualFundNavs(supabase: AnyClient, userId?: string): Promise<number> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let q = (supabase.from("investment_assets") as any)
    .select("id, user_id, name, code, quantity, cost_basis")
    .eq("asset_class", "mutual_fund")
    .eq("status", "active");
  if (userId) q = q.eq("user_id", userId);
  const { data, error } = await q;
  if (error || !Array.isArray(data) || data.length === 0) return 0;

  let updated = 0;
  for (const row of data as Array<Record<string, unknown>>) {
    const key = String(row.code || row.name || "").trim();
    if (!key) continue;
    const nav = await fetchMutualFundNavForKey(key);
    if (!nav) continue;
    const qty = Number(row.quantity) || 0;
    const nowIso = new Date().toISOString();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: upErr } = await (supabase.from("investment_assets") as any)
      .update({
        current_unit_price: nav.nav,
        current_value: qty > 0 ? qty * nav.nav : (Number(row.cost_basis) || 0),
        price_updated_at: nowIso,
        valuation_mode: "manual_unit",
        updated_at: nowIso,
      })
      .eq("id", row.id)
      .eq("user_id", row.user_id);
    if (!upErr) updated++;
  }
  return updated;
}
export type PriceRefreshScope = "all" | "stock" | "crypto" | "etf" | "gold" | "mutual_fund";

export async function refreshAssetPrices(
  supabase: AnyClient,
  userId?: string,
  scope: PriceRefreshScope = "all",
): Promise<{ updated: number; skipped: string[]; currencies: string[] }> {
  const want = (k: PriceRefreshScope) => scope === "all" || scope === k;
  const skipped: string[] = [];
  const currencies = new Set<string>();

  // Distinct owned symbols per kind. When userId is provided (manual
  // user-triggered refresh) scope to that user's holdings only; the
  // cron path omits it and refreshes the global symbol set.
  let stocksQuery = supabase.from("stock_holdings").select("ticker").gt("total_cost", 0);
  let cryptoQuery = supabase
    .from("crypto_holdings")
    .select("symbol")
    .gt("quantity", 0)
    .gt("cost_basis", 0);
  let etfQuery = supabase.from("etf_holdings").select("ticker").gt("total_cost", 0);
  let goldQuery = supabase
    .from("investment_assets")
    .select("id")
    .eq("asset_class", "gold")
    .eq("valuation_mode", "spot_auto")
    .eq("status", "active")
    .limit(1);
  if (userId) {
    stocksQuery = stocksQuery.eq("user_id", userId);
    cryptoQuery = cryptoQuery.eq("user_id", userId);
    etfQuery = etfQuery.eq("user_id", userId);
    goldQuery = goldQuery.eq("user_id", userId);
  }
  const [stocksRes, cryptoRes, etfRes, goldRes] = await Promise.all([
    stocksQuery,
    cryptoQuery,
    etfQuery,
    goldQuery,
  ]);

  const stockSymbols = want("stock") ? Array.from(
    new Set(
      ((stocksRes.data || []) as HoldingSymbolRow[])
        .map((r) => String(r.ticker || "").toUpperCase())
        .filter(Boolean),
    ),
  ) : [];
  const cryptoSymbols = want("crypto") ? Array.from(
    new Set(
      ((cryptoRes.data || []) as HoldingSymbolRow[])
        .map((r) => String(r.symbol || "").toUpperCase())
        .filter(Boolean),
    ),
  ) : [];
  const etfSymbols = want("etf") ? Array.from(
    new Set(
      ((etfRes.data || []) as HoldingSymbolRow[])
        .map((r) => String(r.ticker || "").toUpperCase())
        .filter(Boolean),
    ),
  ) : [];
  const commoditySymbols =
    want("gold") && !goldRes.error && (goldRes.data || []).length > 0 ? ["XAU"] : [];

  // Manual-refresh throttle (user path only): skip only when EVERY
  // requested symbol already has a cached price fetched <60s ago. A newly
  // added ticker with no cache must never be throttled by an unrelated
  // symbol that was just fetched. Cron (no userId) never throttles.
  if (userId) {
    const requestedKeys = [
      ...stockSymbols.map((s) => `stock:${s}`),
      ...cryptoSymbols.map((s) => `crypto:${s}`),
      ...etfSymbols.map((s) => `etf:${s}`),
      ...commoditySymbols.map((s) => `commodity:${s}`),
    ];
    const allSymbols = Array.from(
      new Set([...stockSymbols, ...cryptoSymbols, ...etfSymbols, ...commoditySymbols]),
    );
    if (requestedKeys.length > 0 && allSymbols.length > 0) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: cachedRows } = await (supabase.from("asset_prices") as any)
        .select("kind, symbol, fetched_at")
        .in("symbol", allSymbols);
      const freshKeys = new Set<string>();
      for (const row of cachedRows ?? []) {
        const at = row?.fetched_at ? Date.parse(String(row.fetched_at)) : NaN;
        if (Number.isFinite(at) && Date.now() - at < 60_000) {
          freshKeys.add(`${row.kind}:${String(row.symbol || "").toUpperCase()}`);
        }
      }
      if (requestedKeys.every((key) => freshKeys.has(key))) {
        return { updated: 0, skipped: [], currencies: [] };
      }
    }
  }

  const batches: Array<{
    kind: "stock" | "crypto" | "etf" | "commodity";
    rows: Array<{ symbol: string; price: number; currency: string }>;
  }> = [];

  const tryFetch = async (
    kind: "stock" | "crypto" | "etf" | "commodity",
    symbols: string[],
    fetcher: () => Promise<Array<{ symbol: string; price: number; currency: string }>>,
  ) => {
    if (symbols.length === 0) return;
    try {
      const rows = await fetcher();
      batches.push({ kind, rows });
      const got = new Set(rows.map((r) => r.symbol));
      symbols.filter((s) => !got.has(s)).forEach((s) => skipped.push(`${kind}:${s}`));
    } catch (err) {
      console.error(`[prices] ${kind} fetch failed:`, err);
      symbols.forEach((s) => skipped.push(`${kind}:${s}`));
    }
  };

  await tryFetch("crypto", cryptoSymbols, () => fetchCryptoPrices(cryptoSymbols));
  await tryFetch("stock", stockSymbols, () => fetchYahooPrices("stock", stockSymbols));
  await tryFetch("etf", etfSymbols, () => fetchYahooPrices("etf", etfSymbols));
  await tryFetch("commodity", commoditySymbols, () => fetchCommoditySpotPrices(commoditySymbols));

  let updated = 0;
  const fetchedAtIso = new Date().toISOString();
  const rowsToUpsert = batches.flatMap((batch) =>
    batch.rows.map((row) => {
      const currency = String(row.currency || "").toUpperCase();
      if (/^[A-Z]{3}$/.test(currency)) currencies.add(currency);
      return {
        kind: batch.kind,
        symbol: row.symbol,
        price: row.price,
        currency: row.currency,
        source: batch.kind === "crypto" ? "coingecko" : "yahoo",
        fetched_at: fetchedAtIso,
      };
    }),
  );
  if (rowsToUpsert.length > 0) {
    const { error: batchError } = await supabase
      .from("asset_prices")
      .upsert(rowsToUpsert, { onConflict: "kind,symbol" });
    if (!batchError) {
      updated = rowsToUpsert.length;
    } else {
      // Fallback: previous per-row upserts (e.g. duplicate keys in one
      // statement) so one bad row cannot lose the whole batch.
      for (const row of rowsToUpsert) {
        const { error } = await supabase
          .from("asset_prices")
          .upsert(row, { onConflict: "kind,symbol" });
        if (!error) updated++;
      }
    }
  }

  const addCachedCurrencies = async (
    kind: "stock" | "crypto" | "etf" | "commodity",
    symbols: string[],
  ) => {
    if (symbols.length === 0) return;
    const { data, error } = await supabase
      .from("asset_prices")
      .select("currency")
      .eq("kind", kind)
      .in("symbol", symbols);
    if (error) {
      // Degrade gracefully: currencies from freshly fetched rows are
      // already collected. Throwing here would abort the whole refresh
      // (and the daily cron) after prices were already written.
      console.error(`[prices] failed to read cached ${kind} currencies:`, error);
      return;
    }
    for (const row of data ?? []) {
      const currency = String(row.currency || "").toUpperCase();
      if (/^[A-Z]{3}$/.test(currency)) currencies.add(currency);
    }
  };
  await Promise.all([
    addCachedCurrencies("stock", stockSymbols),
    addCachedCurrencies("crypto", cryptoSymbols),
    addCachedCurrencies("etf", etfSymbols),
    addCachedCurrencies("commodity", commoditySymbols),
  ]);

  // Mutual fund NAV refresh (supported codes via risan/reksadana-id). Updates
  // the asset's current_unit_price directly (no cash impact). Best-effort.
  if (want("mutual_fund")) {
    try {
      const mfUpdated = await refreshMutualFundNavs(supabase, userId);
      updated += mfUpdated;
    } catch (e) {
      console.error("[prices] mutual fund NAV refresh failed:", e);
    }
  }

  return { updated, skipped, currencies: Array.from(currencies) };
}

/**
 * Distinct uppercase symbols held by one user, with the same gt filters
 * the net-worth computation uses. Lets callers read `asset_prices`
 * filtered to held symbols instead of transferring the whole global
 * cache (up to 1000 rows) per user/request.
 */
export async function getHeldAssetSymbols(
  supabase: AnyClient,
  userId: string,
): Promise<string[]> {
  const [stocksRes, cryptoRes, etfRes, goldRes] = await Promise.all([
    supabase.from("stock_holdings").select("ticker").eq("user_id", userId).gt("total_cost", 0),
    supabase
      .from("crypto_holdings")
      .select("symbol")
      .eq("user_id", userId)
      .gt("quantity", 0)
      .gt("cost_basis", 0),
    supabase.from("etf_holdings").select("ticker").eq("user_id", userId).gt("total_cost", 0),
    supabase
      .from("investment_assets")
      .select("id")
      .eq("user_id", userId)
      .eq("asset_class", "gold")
      .eq("valuation_mode", "spot_auto")
      .eq("status", "active")
      .limit(1),
  ]);

  const symbols = new Set<string>();
  const collect = (rows: HoldingSymbolRow[] | null, key: "ticker" | "symbol") => {
    for (const r of rows ?? []) {
      const value = String(r[key] || "").toUpperCase();
      if (value) symbols.add(value);
    }
  };
  collect((stocksRes.data || []) as HoldingSymbolRow[], "ticker");
  collect((cryptoRes.data || []) as HoldingSymbolRow[], "symbol");
  collect((etfRes.data || []) as HoldingSymbolRow[], "ticker");
  if (!goldRes.error && (goldRes.data || []).length > 0) {
    symbols.add("XAU");
  }
  return Array.from(symbols);
}

export async function getAssetPrices(
  supabase: AnyClient,
  symbols?: string[],
): Promise<Map<string, AssetPrice>> {
  // Optional symbol filter: callers that only value their own holdings
  // (AI export) previously transferred every cached price row (up to the
  // 1000-row limit, all users' symbols) and read only the held ones.
  if (symbols && symbols.length === 0) return new Map();
  let query = supabase
    .from("asset_prices")
    .select("kind, symbol, price, currency, fetched_at");
  if (symbols) query = query.in("symbol", symbols);
  const { data } = await query.limit(1000);
  const map = new Map<string, AssetPrice>();
  for (const r of (data || []) as AssetPriceRow[]) {
    const kind =
      r.kind === "stock" || r.kind === "crypto" || r.kind === "etf" || r.kind === "commodity"
        ? r.kind
        : null;
    const symbol = String(r.symbol || "").toUpperCase();
    const price = Number(r.price);
    if (!kind || !symbol) continue;
    // Skip invalid prices so cached rows can't poison market-value fallback.
    // refreshAssetPrices never deletes cached rows on fetch failure (failed
    // symbols are skipped, no upsert), so a valid cached row stays last-known-good.
    if (!Number.isFinite(price) || price <= 0) continue;
    map.set(`${kind}:${symbol}`, {
      kind,
      symbol,
      price,
      currency: r.currency || "IDR",
      fetchedAt: String(r.fetched_at || ""),
    });
  }
  return map;
}

// ---------------------------------------------------------------------------
// On-demand single-asset lookup (public market data, no user involved)
// ---------------------------------------------------------------------------

/** One lookup is bounded: a slow provider must not stall a chat turn. */
const ASSET_PRICE_TIMEOUT_MS = 8_000;

export interface AssetPriceLookup {
  symbol: string;
  kind: "stock" | "etf" | "crypto";
  price: number;
  currency: string;
  source: "coingecko" | "yahoo";
  asOf: string;
}

/**
 * Normalize one raw provider quote into the public lookup result (pure).
 *
 * Returns null when the symbol is empty or the price is not a positive finite
 * number, so a provider glitch can never surface as a price of 0/NaN. The
 * currency falls back to IDR for `.JK` symbols (IDX) and USD otherwise (US
 * stocks/ETFs, CoinGecko's USD quote). `asOf` is the fetch time - the fields
 * read from both providers carry no timestamp - and is passed in explicitly
 * so this helper stays deterministic in tests.
 */
export function shapeAssetPriceLookup(
  kind: "stock" | "etf" | "crypto",
  symbol: string,
  quote: { price?: number | null; currency?: string | null } | null | undefined,
  asOf: string,
): AssetPriceLookup | null {
  const normalizedSymbol = String(symbol ?? "").trim().toUpperCase();
  if (!normalizedSymbol) return null;
  const price = Number(quote?.price);
  if (!Number.isFinite(price) || price <= 0) return null;
  const rawCurrency = String(quote?.currency ?? "").trim().toUpperCase();
  const currency = /^[A-Z]{3}$/.test(rawCurrency)
    ? rawCurrency
    : normalizedSymbol.endsWith(".JK")
      ? "IDR"
      : "USD";
  return {
    symbol: normalizedSymbol,
    kind,
    price,
    currency,
    source: kind === "crypto" ? "coingecko" : "yahoo",
    asOf,
  };
}

/**
 * Look up one asset price on demand, reusing the same provider internals as
 * refreshAssetPrices: CoinGecko for crypto, Yahoo Finance for stock/ETF.
 *
 * IDX stocks are commonly written without their exchange suffix, so a stock
 * symbol with no dot is tried as-is first and retried once as `<symbol>.JK`
 * when that first lookup is empty (never for ETFs or crypto). The whole
 * lookup shares one 8s abort timeout, and a missing symbol, a provider error
 * or the timeout all resolve to null - this function never throws.
 */
export async function fetchAssetPrice(
  kind: "stock" | "etf" | "crypto",
  symbol: string,
): Promise<AssetPriceLookup | null> {
  const normalized = String(symbol ?? "").trim().toUpperCase();
  if (!normalized) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ASSET_PRICE_TIMEOUT_MS);
  try {
    if (kind === "crypto") {
      const rows = await fetchCryptoPrices([normalized], controller.signal);
      return shapeAssetPriceLookup(
        kind,
        normalized,
        rows[0],
        new Date().toISOString(),
      );
    }

    const candidates =
      kind === "stock" && !normalized.includes(".")
        ? [normalized, `${normalized}.JK`]
        : [normalized];
    for (const candidate of candidates) {
      try {
        const quote = await fetchYahooPrice(candidate, controller.signal);
        const shaped = shapeAssetPriceLookup(
          kind,
          normalized,
          quote,
          new Date().toISOString(),
        );
        if (shaped) return shaped;
      } catch (error) {
        // A missing symbol (HTTP 404) or a provider hiccup must not stop the
        // `.JK` retry, but an aborted lookup has no time left for another try.
        if (controller.signal.aborted) break;
        console.warn(`[prices] Yahoo lookup failed for ${candidate}:`, error);
      }
    }
    return null;
  } catch (error) {
    console.error("[prices] asset price lookup failed:", error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
