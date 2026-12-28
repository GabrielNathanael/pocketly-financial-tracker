"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { refreshAssetPrices, getAssetPrices, type PriceRefreshScope } from "@/lib/net-worth/prices";

export async function refreshAssetPricesAction(scope: PriceRefreshScope = "all") {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  try {
    // When the user explicitly hits Refresh for gold (or all), switch any
    // manually overridden active gold assets back to live spot_auto pricing.
    if (scope === "gold" || scope === "all") {
      await supabase
        .from("investment_assets")
        .update({
          valuation_mode: "spot_auto",
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", user.id)
        .eq("asset_class", "gold")
        .eq("status", "active")
        .neq("valuation_mode", "spot_auto");
    }
    const admin = createAdminSupabaseClient();
    // User-triggered refresh is scoped to this user's held symbols and
    // throttled server-side (see refreshAssetPrices); the daily cron
    // path calls the lib directly without a user scope.
    const result = await refreshAssetPrices(
      admin as unknown as Parameters<typeof refreshAssetPrices>[0],
      user.id,
      scope,
    );
    revalidatePath("/investments");
    revalidatePath("/net-worth");
    return { success: true, ...result };
  } catch (err) {
    return { error: (err as Error).message };
  }
}

/**
 * Cached prices for the caller's held symbols only — lets the investments
 * view update its price map after a manual refresh without a full route
 * refresh. Returns plain serializable rows.
 */
export async function getHeldAssetPricesAction() {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" as const, prices: [] };

  const [stocksRes, cryptoRes, etfRes, goldRes] = await Promise.all([
    supabase.from("stock_holdings").select("ticker").eq("user_id", user.id),
    supabase.from("crypto_holdings").select("symbol").eq("user_id", user.id),
    supabase.from("etf_holdings").select("ticker").eq("user_id", user.id),
    supabase
      .from("investment_assets")
      .select("id")
      .eq("user_id", user.id)
      .eq("asset_class", "gold")
      .eq("valuation_mode", "spot_auto")
      .eq("status", "active")
      .limit(1),
  ]);

  const symbols = Array.from(
    new Set(
      [
        ...((stocksRes.data ?? []) as Array<{ ticker?: string | null }>).map((r) =>
          String(r.ticker || "").toUpperCase(),
        ),
        ...((cryptoRes.data ?? []) as Array<{ symbol?: string | null }>).map((r) =>
          String(r.symbol || "").toUpperCase(),
        ),
        ...((etfRes.data ?? []) as Array<{ ticker?: string | null }>).map((r) =>
          String(r.ticker || "").toUpperCase(),
        ),
        ...(!goldRes.error && (goldRes.data ?? []).length > 0 ? ["XAU"] : []),
      ].filter(Boolean),
    ),
  );

  const priceMap = await getAssetPrices(supabase as never, symbols);
  return { prices: Array.from(priceMap.values()) };
}
