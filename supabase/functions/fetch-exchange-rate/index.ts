import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

Deno.serve(async () => {
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    const res = await fetch("https://open.er-api.com/v6/latest/USD", {
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`FX provider HTTP ${res.status}`);
    const data = await res.json();
    const now = new Date().toISOString();

    // Latest-only cache: upsert the full provider bundle, one row per
    // (base_currency, target_currency) pair. Readers take the newest
    // row per pair; nothing consumes exchange_rates history (historical
    // truth lives in transfer/net-worth snapshot fields).
    const rows = Object.entries(data?.rates ?? {})
      .map(([rawCode, rawRate]) => ({
        base_currency: "USD",
        target_currency: String(rawCode).trim().toUpperCase(),
        rate: Number(rawRate),
        as_of: now,
        source: "open.er-api",
        fetched_at: now,
      }))
      .filter(
        (row) =>
          row.target_currency !== "USD" &&
          /^[A-Z]{3}$/.test(row.target_currency) &&
          Number.isFinite(row.rate) &&
          row.rate > 0,
      );

    if (rows.length === 0) throw new Error("FX provider returned no currency rates");

    const { error } = await supabase
      .from("exchange_rates")
      .upsert(rows, { onConflict: "base_currency,target_currency" });
    if (error) throw error;

    return new Response(
      JSON.stringify({
        message: "FX rates updated",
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
