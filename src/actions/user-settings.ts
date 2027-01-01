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

export type SafeSpendHorizonMode = "month_end" | "next_payday";

export interface UserSettingsData {
  /** Effective timezone: manual ?? detected ?? legacy ?? UTC. */
  timezone: string;
  /** Explicitly chosen zone from Settings; null = follow the device. */
  timezoneManual: string | null;
  /** Last auto-detected device zone persisted by cookie sync. */
  timezoneDetected: string | null;
  preferredDisplayCurrency: string;
  /** Calendar date (YYYY-MM-DD) for Pocky's birthday greeting; null = unset. */
  birthDate: string | null;
  /** Safe-to-spend horizon: calendar month end or next payday. */
  safeSpendHorizon: SafeSpendHorizonMode;
  /** Payday day-of-month (1-31) used when horizon is next_payday. */
  safeSpendPayday: number;
}

const DEFAULT_SETTINGS: UserSettingsData = {
  timezone: DEFAULT_TIME_ZONE,
  timezoneManual: null,
  timezoneDetected: null,
  preferredDisplayCurrency: DEFAULT_CURRENCY,
  birthDate: null,
  safeSpendHorizon: "month_end",
  safeSpendPayday: 25,
};

function normalizeTimezone(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_TIME_ZONE;
  const trimmed = value.trim();
  return isValidTimeZone(trimmed) ? trimmed : DEFAULT_TIME_ZONE;
}

function normalizeTimezoneOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return isValidTimeZone(trimmed) ? trimmed : null;
}

function normalizePreferredDisplayCurrency(value: unknown): string {
  const code = normalizeCurrencyCode(typeof value === "string" ? value : DEFAULT_CURRENCY);
  return /^[A-Z]{3}$/.test(code) ? code : DEFAULT_CURRENCY;
}

/**
 * Stored birth date as a calendar date (YYYY-MM-DD), or null when unset.
 * Invalid input (bad shape, impossible date, future date) returns null on
 * reads; the update action rejects it explicitly before writing.
 */
function normalizeBirthDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(y, m - 1, d));
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== m - 1 ||
    date.getUTCDate() !== d
  ) {
    return null;
  }
  const todayUtc = new Date();
  const todayYmd = `${todayUtc.getUTCFullYear()}-${String(todayUtc.getUTCMonth() + 1).padStart(2, "0")}-${String(todayUtc.getUTCDate()).padStart(2, "0")}`;
  return trimmed <= todayYmd ? trimmed : null;
}

function normalizeSafeSpendHorizon(value: unknown): SafeSpendHorizonMode {
  return value === "next_payday" ? "next_payday" : "month_end";
}

function normalizeSafeSpendPayday(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 25;
  return Math.min(31, Math.max(1, Math.trunc(n)));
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
    let { data, error } = await (supabase as any)
      .from("user_settings")
      .select("timezone, timezone_manual, timezone_detected, preferred_display_currency, birth_date, safe_spend_horizon, safe_spend_payday")
      .eq("user_id", user.id)
      .maybeSingle();

    if (error && /safe_spend_horizon|safe_spend_payday/.test(error.message || "")) {
      // Pre-migration-109: retry without safe-to-spend horizon columns.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const retry = await (supabase as any)
        .from("user_settings")
        .select("timezone, timezone_manual, timezone_detected, preferred_display_currency, birth_date")
        .eq("user_id", user.id)
        .maybeSingle();
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      // Pre-migration-050 database: legacy column only (treated as the
      // effective zone; manual/detected stay unknown).
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const legacy = await (supabase as any)
        .from("user_settings")
        .select("timezone, preferred_display_currency")
        .eq("user_id", user.id)
        .maybeSingle();
      if (legacy.error || !legacy.data) return DEFAULT_SETTINGS;
      return {
        timezone: normalizeTimezone(legacy.data.timezone),
        timezoneManual: null,
        timezoneDetected: null,
        preferredDisplayCurrency: normalizePreferredDisplayCurrency(
          legacy.data.preferred_display_currency,
        ),
        birthDate: null,
        safeSpendHorizon: "month_end",
        safeSpendPayday: 25,
      };
    }
    if (!data) return DEFAULT_SETTINGS;

    const manual = normalizeTimezoneOrNull(data.timezone_manual);
    const detected = normalizeTimezoneOrNull(data.timezone_detected);
    return {
      timezone: manual ?? detected ?? normalizeTimezone(data.timezone),
      timezoneManual: manual,
      timezoneDetected: detected,
      preferredDisplayCurrency: normalizePreferredDisplayCurrency(
        data.preferred_display_currency,
      ),
      birthDate: normalizeBirthDate(data.birth_date),
      safeSpendHorizon: normalizeSafeSpendHorizon(data.safe_spend_horizon),
      safeSpendPayday: normalizeSafeSpendPayday(data.safe_spend_payday),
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
  /** Legacy alias: an explicit timezone choice (sets the manual zone). */
  timezone?: string;
  /** Explicit manual zone, or null to clear it back to auto-detected. */
  timezoneManual?: string | null;
  /** Auto-detected device zone persisted by cookie sync. */
  timezoneDetected?: string;
  preferredDisplayCurrency?: string;
  /** Birth date as YYYY-MM-DD, or null to clear it. */
  birthDate?: string | null;
  /** Safe-to-spend horizon mode. */
  safeSpendHorizon?: SafeSpendHorizonMode;
  /** Safe-to-spend payday day (1-31). */
  safeSpendPayday?: number;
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

    let timezoneManual: string | null = current.timezoneManual;
    if (input.timezoneManual !== undefined) {
      if (input.timezoneManual === null) {
        timezoneManual = null;
      } else if (typeof input.timezoneManual !== "string" || !isValidTimeZone(input.timezoneManual.trim())) {
        return { success: false, error: "Zona waktu tidak valid." };
      } else {
        timezoneManual = input.timezoneManual.trim();
      }
    }
    if (input.timezone !== undefined) {
      if (typeof input.timezone !== "string" || !isValidTimeZone(input.timezone.trim())) {
        return { success: false, error: "Zona waktu tidak valid." };
      }
      timezoneManual = input.timezone.trim();
    }

    let timezoneDetected: string | null = current.timezoneDetected;
    if (input.timezoneDetected !== undefined) {
      if (typeof input.timezoneDetected !== "string" || !isValidTimeZone(input.timezoneDetected.trim())) {
        return { success: false, error: "Zona waktu tidak valid." };
      }
      timezoneDetected = input.timezoneDetected.trim();
    }

    let birthDate: string | null = current.birthDate;
    if (input.birthDate !== undefined) {
      if (input.birthDate === null || input.birthDate === "") {
        birthDate = null;
      } else {
        const normalized = normalizeBirthDate(input.birthDate);
        if (!normalized) {
          return { success: false, error: "Tanggal lahir tidak valid." };
        }
        birthDate = normalized;
      }
    }

    let safeSpendHorizon: SafeSpendHorizonMode = current.safeSpendHorizon;
    if (input.safeSpendHorizon !== undefined) {
      if (input.safeSpendHorizon !== "month_end" && input.safeSpendHorizon !== "next_payday") {
        return { success: false, error: "Horizon Safe to Spend tidak valid." };
      }
      safeSpendHorizon = input.safeSpendHorizon;
    }

    let safeSpendPayday: number = current.safeSpendPayday;
    if (input.safeSpendPayday !== undefined) {
      const n = Number(input.safeSpendPayday);
      if (!Number.isFinite(n) || Math.trunc(n) < 1 || Math.trunc(n) > 31) {
        return { success: false, error: "Tanggal gajian tidak valid (1-31)." };
      }
      safeSpendPayday = Math.trunc(n);
    }

    const next: UserSettingsData = {
      timezone: timezoneManual ?? timezoneDetected ?? current.timezone,
      timezoneManual,
      timezoneDetected,
      preferredDisplayCurrency,
      birthDate,
      safeSpendHorizon,
      safeSpendPayday,
    };

    const currencyCheck = await ensureCurrencySupported(supabase, next.preferredDisplayCurrency);
    if (!currencyCheck.ok) {
      return { success: false, error: currencyCheck.error };
    }

    const payload = {
      user_id: user.id,
      timezone: next.timezone,
      timezone_manual: next.timezoneManual,
      timezone_detected: next.timezoneDetected,
      preferred_display_currency: next.preferredDisplayCurrency,
      birth_date: next.birthDate,
      safe_spend_horizon: next.safeSpendHorizon,
      safe_spend_payday: next.safeSpendPayday,
      updated_at: new Date().toISOString(),
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let { error } = await (supabase as any)
      .from("user_settings")
      .upsert(payload, { onConflict: "user_id" });

    if (error && /timezone_manual|timezone_detected/.test(error.message || "")) {
      // Pre-migration-050 database: retry with the legacy column set only.
      const legacyPayload = {
        user_id: user.id,
        timezone: next.timezone,
        preferred_display_currency: next.preferredDisplayCurrency,
        updated_at: payload.updated_at,
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const retry = await (supabase as any)
        .from("user_settings")
        .upsert(legacyPayload, { onConflict: "user_id" });
      error = retry.error;
    }
    if (
      error &&
      /birth_date/.test(error.message || "") &&
      input.birthDate === undefined
    ) {
      // Pre-migration-060 database: save everything else without the date.
      // When the caller IS changing the date, surface the error instead of
      // silently reporting success without persisting it.
      const withoutBirthDate: Record<string, unknown> = { ...payload };
      delete withoutBirthDate.birth_date;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const retry = await (supabase as any)
        .from("user_settings")
        .upsert(withoutBirthDate, { onConflict: "user_id" });
      error = retry.error;
    }
    if (
      error &&
      /safe_spend_horizon|safe_spend_payday/.test(error.message || "") &&
      input.safeSpendHorizon === undefined &&
      input.safeSpendPayday === undefined
    ) {
      // Pre-migration-109: save everything else without safe-spend horizon.
      const withoutSafeSpend: Record<string, unknown> = { ...payload };
      delete withoutSafeSpend.safe_spend_horizon;
      delete withoutSafeSpend.safe_spend_payday;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const retry = await (supabase as any)
        .from("user_settings")
        .upsert(withoutSafeSpend, { onConflict: "user_id" });
      error = retry.error;
    }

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

export async function updateBirthDate(
  birthDate: string | null,
): Promise<{ success: boolean; error?: string }> {
  const result = await updateUserSettings({ birthDate });
  return { success: result.success, error: result.error };
}

/**
 * Persists the UI language for server-side features (push notification
 * copy). Called best-effort from the language switcher; local UI never waits
 * for it. Falls back to English on the server when no row/column exists.
 */
export async function updateUserLanguage(
  language: "id" | "en",
): Promise<{ success: boolean; error?: string }> {
  if (language !== "id" && language !== "en") {
    return { success: false, error: "Bahasa tidak valid." };
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Unauthorized" };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase as any)
    .from("user_settings")
    .upsert(
      { user_id: user.id, language, updated_at: new Date().toISOString() },
      { onConflict: "user_id" },
    );

  if (error) return { success: false, error: error.message };
  return { success: true };
}

export async function updateSafeSpendHorizonSettings(input: {
  safeSpendHorizon: SafeSpendHorizonMode;
  safeSpendPayday: number;
}): Promise<{ success: boolean; error?: string }> {
  const result = await updateUserSettings(input);
  return { success: result.success, error: result.error };
}
