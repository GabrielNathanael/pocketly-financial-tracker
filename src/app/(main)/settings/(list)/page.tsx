import React from "react";
import { getCachedAuthClient } from "@/lib/supabase/auth-cache";
import { SettingsView } from "@/components/settings/settings-view";
import { getUserSettings } from "@/actions/user-settings";
import { getAllLatestForexRatesMeta, getUserActiveCurrencyCodes } from "@/actions/exchange-rate";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const { user } = await getCachedAuthClient();
  const [userSettings, activeCurrencies] = await Promise.all([
    getUserSettings(),
    getUserActiveCurrencyCodes(),
  ]);
  const fxMeta = await getAllLatestForexRatesMeta();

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
