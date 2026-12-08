import React from "react";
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
