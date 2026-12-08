"use server";

import { cache } from "react";
import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  DEFAULT_CURRENCY,
  normalizeCurrencyCode,
  normalizeCurrencyCodeStrict,
} from "@/lib/constants/currencies";
import { DEFAULT_TIME_ZONE, isValidTimeZone } from "@/lib/utils/date";
import { getCachedAuthClient } from "@/lib/supabase/auth-cache";

export interface UserSettingsData {
  timezone: string;
  preferredDisplayCurrency: string;
}

const DEFAULT_SETTINGS: UserSettingsData = {
  timezone: DEFAULT_TIME_ZONE,
  preferredDisplayCurrency: DEFAULT_CURRENCY,
};

function normalizeTimezone(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_TIME_ZONE;
  const trimmed = value.trim();
  return isValidTimeZone(trimmed) ? trimmed : DEFAULT_TIME_ZONE;
}

function normalizePreferredDisplayCurrency(value: unknown): string {
  const code = normalizeCurrencyCode(typeof value === "string" ? value : DEFAULT_CURRENCY);
  return /^[A-Z]{3}$/.test(code) ? code : DEFAULT_CURRENCY;
}

async function ensureCurrencySupported(supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>, code: string): Promise<{ ok: boolean; error?: string }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any)
    .from("currencies")
    .select("code")
    .eq("code", code)
    .maybeSingle();
  if (error) {
    // If currencies table isn't available for some reason, let DB FK be the final gate.
    return { ok: true };
  }
  if (!data) {
    return { ok: false, error: `Mata uang ${code} belum didukung. Tambahkan ke daftar mata uang yang didukung terlebih dahulu.` };
  }
  return { ok: true };
}

async function getUserSettingsUncached(): Promise<UserSettingsData> {
  try {
    const { supabase, user } = await getCachedAuthClient();
    if (!user) return DEFAULT_SETTINGS;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any)
      .from("user_settings")
      .select("timezone, preferred_display_currency")
      .eq("user_id", user.id)
      .maybeSingle();

    if (error || !data) return DEFAULT_SETTINGS;

    return {
      timezone: normalizeTimezone(data.timezone),
      preferredDisplayCurrency: normalizePreferredDisplayCurrency(
        data.preferred_display_currency,
      ),
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

// React cache(): memoized for ONE server request. Dashboard/settings
// renders previously repeated auth + the user_settings lookup when the
// same request also needed currency/timezone context. The next request
// always re-reads, and updateUserSettings (a separate request) still
// reads current values before writing — its internal getUserSettings()
// call below therefore sees pre-write state within its own request only.
const getUserSettingsCached = cache(async (): Promise<UserSettingsData> => {
  return getUserSettingsUncached();
});

export async function getUserSettings(): Promise<UserSettingsData> {
  return getUserSettingsCached();
}

export async function updateUserSettings(input: {
  timezone?: string;
  preferredDisplayCurrency?: string;
}): Promise<{ success: boolean; settings?: UserSettingsData; error?: string }> {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { success: false, error: "Unauthorized" };

    const current = await getUserSettings();

    let preferredDisplayCurrency = current.preferredDisplayCurrency;
    if (input.preferredDisplayCurrency !== undefined) {
      const normalized = normalizeCurrencyCodeStrict(input.preferredDisplayCurrency);
      if (!normalized) {
        return {
          success: false,
          error: "Kode mata uang tidak valid. Gunakan kode ISO 3 huruf, misalnya IDR, USD, atau SGD.",
        };
      }
      preferredDisplayCurrency = normalized;
    }

    let timezone = current.timezone;
    if (input.timezone !== undefined) {
      if (typeof input.timezone !== "string" || !isValidTimeZone(input.timezone.trim())) {
        return { success: false, error: "Zona waktu tidak valid." };
      }
      timezone = input.timezone.trim();
    }

    const next: UserSettingsData = {
      timezone,
      preferredDisplayCurrency,
    };

    const currencyCheck = await ensureCurrencySupported(supabase, next.preferredDisplayCurrency);
    if (!currencyCheck.ok) {
      return { success: false, error: currencyCheck.error };
    }

    const payload = {
      user_id: user.id,
      timezone: next.timezone,
      preferred_display_currency: next.preferredDisplayCurrency,
      updated_at: new Date().toISOString(),
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any)
      .from("user_settings")
      .upsert(payload, { onConflict: "user_id" });

    if (error) {
      const msg = error.message || "Failed to save settings";
      if (msg.includes("user_settings_preferred_display_currency_fkey")) {
        return { success: false, error: `Mata uang ${next.preferredDisplayCurrency} belum didukung di database.` };
      }
      return { success: false, error: msg };
    }

    revalidatePath("/", "layout");
    return { success: true, settings: next };
  } catch (e) {
    return {
      success: false,
      error: e instanceof Error ? e.message : "Failed to save settings",
    };
  }
}

export async function updatePreferredDisplayCurrency(
  preferredDisplayCurrency: string,
): Promise<{ success: boolean; error?: string }> {
  const result = await updateUserSettings({ preferredDisplayCurrency });
  return { success: result.success, error: result.error };
}
