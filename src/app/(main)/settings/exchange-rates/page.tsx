import React from "react";
import { cookies } from "next/headers";
import { getUserSettings } from "@/actions/user-settings";
import { getAllLatestForexRatesMeta, getUserActiveCurrencyCodes } from "@/actions/exchange-rate";
import { ExchangeRatesView } from "@/components/settings/exchange-rates-view";

export const dynamic = "force-dynamic";

export default async function ExchangeRatesPage() {
  const [userSettings, activeCurrencies] = await Promise.all([
    getUserSettings(),
    getUserActiveCurrencyCodes(),
  ]);
  const fxMeta = await getAllLatestForexRatesMeta();
  // Cookie mirror of the fxShowAll toggle (see exchange-rate-preferences.ts)
  // so SSR renders the stored list state without a post-hydration flip.
  const cookieStore = await cookies();
  const initialFxShowAll = cookieStore.get("pocketly_fx_show_all")?.value === "1";

  return (
    <div className="flex flex-col gap-4 max-w-xl mx-auto">
      <ExchangeRatesView
        initialPreferredCurrency={userSettings.preferredDisplayCurrency}
        initialFxMeta={fxMeta}
        initialFxShowAll={initialFxShowAll}
        activeCurrencies={activeCurrencies}
      />
    </div>
  );
}
