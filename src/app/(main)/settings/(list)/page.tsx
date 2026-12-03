import React from "react";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { SettingsView } from "@/components/settings/settings-view";
import { getUserSettings } from "@/actions/user-settings";
import { getLatestForexRatesWithMeta, getUserActiveCurrencyCodes } from "@/actions/exchange-rate";
import { getRequiredForexCurrencies } from "@/lib/utils/currency";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const supabase = await createServerSupabaseClient();
  const [
    {
      data: { user },
    },
    userSettings,
    activeCurrencies,
  ] = await Promise.all([
    supabase.auth.getUser(),
    getUserSettings(),
    getUserActiveCurrencyCodes(),
  ]);
  const fxMeta = await getLatestForexRatesWithMeta(
    getRequiredForexCurrencies(activeCurrencies, userSettings.preferredDisplayCurrency),
  );

  return (
    <div className="flex flex-col gap-4 max-w-xl mx-auto">
      <SettingsView
        userEmail={user?.email || ""}
        initialTimezone={userSettings.timezone}
        initialPreferredCurrency={userSettings.preferredDisplayCurrency}
        initialFxMeta={fxMeta}
        activeCurrencies={activeCurrencies}
      />
    </div>
  );
}
