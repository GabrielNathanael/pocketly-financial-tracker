import React from "react";
import { cookies } from "next/headers";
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
  // Cookie mirror of the fxShowAll toggle (see exchange-rate-preferences.ts)
  // so SSR renders the stored list state without a post-hydration flip.
  const cookieStore = await cookies();
  const initialFxShowAll = cookieStore.get("pocketly_fx_show_all")?.value === "1";

  // Profile character avatar is stored as a DiceBear ref in auth metadata
  // (see updateProfileAvatar); only known string refs are passed through.
  const metadata = (user?.user_metadata ?? {}) as Record<string, unknown>;
  const initialAvatarStyle =
    typeof metadata.avatar_style === "string" ? metadata.avatar_style : null;
  const initialAvatarSeed =
    typeof metadata.avatar_seed === "string" ? metadata.avatar_seed : null;

  return (
    <div className="flex flex-col gap-4 max-w-xl mx-auto">
      <SettingsView
        userEmail={user?.email || ""}
        initialAvatarStyle={initialAvatarStyle}
        initialAvatarSeed={initialAvatarSeed}
        initialTimezone={userSettings.timezone}
        initialTimezoneManual={userSettings.timezoneManual}
        initialTimezoneDetected={userSettings.timezoneDetected}
        initialPreferredCurrency={userSettings.preferredDisplayCurrency}
        initialBirthDate={userSettings.birthDate}
        initialFxMeta={fxMeta}
        initialFxShowAll={initialFxShowAll}
        activeCurrencies={activeCurrencies}
      />
    </div>
  );
}
