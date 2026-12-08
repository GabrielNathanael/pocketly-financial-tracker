import { cache } from "react";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getCachedAuthClient } from "@/lib/supabase/auth-cache";
import { getRequiredForexCurrencies } from "@/lib/utils/currency";
import { DEFAULT_CURRENCY, normalizeCurrencyCode } from "@/lib/constants/currencies";

async function getUserCurrencyContextUncached(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId: string,
) {
  const [accountsResult, settingsResult] = await Promise.all([
    supabase
      .from("accounts")
      .select("currency")
      .eq("user_id", userId)
      .eq("is_active", true),
    supabase
      .from("user_settings")
      .select("preferred_display_currency")
      .eq("user_id", userId)
      .maybeSingle(),
  ]);
  if (accountsResult.error) {
    throw new Error(`Gagal membaca mata uang akun aktif: ${accountsResult.error.message}`);
  }
  if (settingsResult.error) {
    throw new Error(`Gagal membaca mata uang tampilan: ${settingsResult.error.message}`);
  }

  const activeCurrencies = Array.from(
    new Set(
      (accountsResult.data ?? [])
        .map((row) => normalizeCurrencyCode(row.currency || ""))
        .filter((currency) => /^[A-Z]{3}$/.test(currency)),
    ),
  );
  const preferredCurrency = normalizeCurrencyCode(
    settingsResult.data?.preferred_display_currency || DEFAULT_CURRENCY,
  );

  return { activeCurrencies, preferredCurrency };
}

// React cache(): keyed by (client identity, userId). Callers sharing the
// per-request cached auth client (settings pages, forex actions) now hit
// the same entry instead of repeating the accounts+settings lookup;
// cron callers pass the shared admin client with distinct userIds.
export const getUserCurrencyContext = cache(getUserCurrencyContextUncached);

// React cache(): the no-argument path (current user) is resolved once per
// server request. Forex reads in the layout, pages, and the currency
// conversion in TransferModal actions all need the same required-currency
// list; previously each call repeated auth + the accounts/settings lookup.
const getUserRequiredFxCurrenciesForCurrentUser = cache(async (): Promise<string[]> => {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return [];
  const { activeCurrencies, preferredCurrency } = await getUserCurrencyContext(
    supabase,
    user.id,
  );
  if (activeCurrencies.length === 0) return [];
  return getRequiredForexCurrencies(activeCurrencies, preferredCurrency);
});

export async function getUserRequiredFxCurrencies(
  supabase?: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId?: string,
): Promise<string[]> {
  if (!supabase && !userId) {
    return getUserRequiredFxCurrenciesForCurrentUser();
  }
  const client = supabase ?? (await createServerSupabaseClient());
  let resolvedUserId = userId;
  if (!resolvedUserId) {
    const {
      data: { user },
      error,
    } = await client.auth.getUser();
    if (error) throw new Error(`Gagal memeriksa sesi pengguna: ${error.message}`);
    resolvedUserId = user?.id;
  }
  if (!resolvedUserId) return [];

  const { activeCurrencies, preferredCurrency } = await getUserCurrencyContext(
    client,
    resolvedUserId,
  );
  const sourceCurrencies = activeCurrencies;
  if (sourceCurrencies.length === 0) return [];

  return getRequiredForexCurrencies(sourceCurrencies, preferredCurrency);
}
