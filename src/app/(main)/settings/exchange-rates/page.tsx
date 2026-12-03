import React from "react";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getUserSettings } from "@/actions/user-settings";
import { getLatestForexRatesWithMeta, getUserActiveCurrencyCodes } from "@/actions/exchange-rate";
import { ExchangeRatesView } from "@/components/settings/exchange-rates-view";
import { getRequiredForexCurrencies } from "@/lib/utils/currency";

export const dynamic = "force-dynamic";

export default async function ExchangeRatesPage() {
  const supabase = await createServerSupabaseClient();
  const [, userSettings, activeCurrencies] = await Promise.all([
    supabase.auth.getUser(),
    getUserSettings(),
    getUserActiveCurrencyCodes(),
  ]);
  const fxMeta = await getLatestForexRatesWithMeta(
    getRequiredForexCurrencies(activeCurrencies, userSettings.preferredDisplayCurrency),
  );

  return (
    <div className="flex flex-col gap-4 max-w-xl mx-auto">
      <ExchangeRatesView
        initialPreferredCurrency={userSettings.preferredDisplayCurrency}
        initialFxMeta={fxMeta}
        activeCurrencies={activeCurrencies}
      />
    </div>
  );
}
