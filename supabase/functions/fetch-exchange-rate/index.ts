import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

type CurrencyRow = Record<string, unknown>;

Deno.serve(async () => {
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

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
      supabase.from("stock_holdings").select("ticker").gt("total_cost", 0),
      supabase
        .from("crypto_holdings")
        .select("symbol")
        .gt("quantity", 0)
        .gt("cost_basis", 0),
      supabase.from("etf_holdings").select("ticker").gt("total_cost", 0),
    ]);
    const failed = results.find((result) => result.error);
    if (failed?.error) throw failed.error;

    const activeCurrencies = new Set<string>();
    const addRows = (rows: CurrencyRow[] | null, field: string) => {
      for (const row of rows ?? []) {
        const code = String(row[field] ?? "").trim().toUpperCase();
        if (/^[A-Z]{3}$/.test(code)) activeCurrencies.add(code);
      }
    };
    addRows(results[0].data, "currency");
    addRows(results[1].data, "currency");
    addRows(results[2].data, "currency");
    addRows(results[3].data, "currency");
    addRows(results[4].data, "currency");
    addRows(results[5].data, "price_currency");
    addRows(results[6].data, "currency");

    const symbolsFromRows = (rows: CurrencyRow[] | null, field: string) =>
      Array.from(
        new Set(
          (rows ?? [])
            .map((row) => String(row[field] ?? "").trim().toUpperCase())
            .filter(Boolean),
        ),
      );
    const readQuoteCurrencies = async (kind: string, symbols: string[]) => {
      if (symbols.length === 0) return [];
      const { data, error } = await supabase
        .from("asset_prices")
        .select("currency")
        .eq("kind", kind)
        .in("symbol", symbols);
      if (error) throw error;
      return data ?? [];
    };
    const quoteCurrencyRows = await Promise.all([
      readQuoteCurrencies("stock", symbolsFromRows(results[7].data, "ticker")),
      readQuoteCurrencies("crypto", symbolsFromRows(results[8].data, "symbol")),
      readQuoteCurrencies("etf", symbolsFromRows(results[9].data, "ticker")),
    ]);
    for (const rows of quoteCurrencyRows) addRows(rows, "currency");

    const needsIdrConversion = Array.from(activeCurrencies).some(
      (currency) => currency !== "IDR",
    );
    if (!needsIdrConversion) {
      return new Response(
        JSON.stringify({ message: "No FX conversion is needed", skipped: true }),
        { headers: { "Content-Type": "application/json" }, status: 200 },
      );
    }

    const targetCurrencies = new Set(
      Array.from(activeCurrencies).filter((currency) => currency !== "USD"),
    );
    targetCurrencies.add("IDR");

    const res = await fetch("https://open.er-api.com/v6/latest/USD", {
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`FX provider HTTP ${res.status}`);
    const data = await res.json();
    const now = new Date().toISOString();
    const rows = Array.from(targetCurrencies)
      .map((currency) => ({
        base_currency: "USD",
        target_currency: currency,
        rate: Number(data?.rates?.[currency]),
        as_of: now,
        source: "open.er-api",
        fetched_at: now,
      }))
      .filter((row) => Number.isFinite(row.rate) && row.rate > 0);

    if (rows.length === 0) throw new Error("FX provider returned no needed currency rates");

    const { error } = await supabase.from("exchange_rates").insert(rows);
    if (error) {
      const message = String(error.message || "").toLowerCase();
      if (!message.includes("column") && !message.includes("as_of") && !message.includes("source")) {
        throw error;
      }
      const legacyRows = rows.map(({ as_of: _asOf, source: _source, ...row }) => row);
      const { error: legacyError } = await supabase.from("exchange_rates").insert(legacyRows);
      if (legacyError) throw legacyError;
    }

    return new Response(
      JSON.stringify({
        message: "Active FX rates updated",
        currencies: rows.map((row) => row.target_currency),
      }),
      { headers: { "Content-Type": "application/json" }, status: 200 },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
      { headers: { "Content-Type": "application/json" }, status: 500 },
    );
  }
});
