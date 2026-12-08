import { cache } from "react";
import { cookies } from "next/headers";
import {
  DEFAULT_TIME_ZONE,
  isValidTimeZone,
  TIMEZONE_COOKIE_NAME,
} from "@/lib/utils/date";

type UserSettingsTimezoneClient = {
  from: (table: "user_settings") => {
    select: (columns: string) => {
      eq: (column: string, value: unknown) => {
        maybeSingle: () => PromiseLike<{
          data: { timezone?: string | null } | null;
          error?: unknown;
        }>;
      };
    };
  };
};

function normalizeTimeZone(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return isValidTimeZone(trimmed) ? trimmed : null;
}

async function readTimeZoneCookie(): Promise<string | null> {
  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get(TIMEZONE_COOKIE_NAME)?.value;
    if (!raw) return null;
    return normalizeTimeZone(decodeURIComponent(raw));
  } catch {
    return null;
  }
}

/**
 * Read a user's IANA timezone from `user_settings` when the planned schema is
 * available. Returns null when the table/column/row is unavailable so callers
 * can fall back safely during rollout.
 */
export async function getUserTimeZoneFromSettings(
  supabase: UserSettingsTimezoneClient,
  userId: string,
): Promise<string | null> {
  if (!userId) return null;
  try {
    const { data, error } = await supabase
      .from("user_settings")
      .select("timezone")
      .eq("user_id", userId)
      .maybeSingle();
    if (error || !data) return null;
    return normalizeTimeZone(data.timezone);
  } catch {
    return null;
  }
}

/**
 * Resolve timezone for a known user: user_settings -> cookie -> UTC.
 * Accepts an optional supabase client (server or admin) to avoid extra client
 * creation in cron/background paths.
 */
export async function resolveUserTimeZone(options?: {
  supabase?: UserSettingsTimezoneClient;
  userId?: string | null;
}): Promise<string> {
  const cookieTz = await readTimeZoneCookie();

  if (options?.supabase && options.userId) {
    const settingsTz = await getUserTimeZoneFromSettings(
      options.supabase,
      options.userId,
    );
    if (settingsTz) return settingsTz;
    if (cookieTz) return cookieTz;
    return DEFAULT_TIME_ZONE;
  }

  try {
    const supabase =
      options?.supabase ??
      (await (await import("@/lib/supabase/server")).createServerSupabaseClient());

    if (supabase) {
      let userId = options?.userId ?? null;
      if (!userId && "auth" in (supabase as object)) {
        const authClient = supabase as unknown as {
          auth: { getUser: () => Promise<{ data: { user: { id: string } | null } }> };
        };
        const {
          data: { user },
        } = await authClient.auth.getUser();
        userId = user?.id ?? null;
      }
      if (userId) {
        const settingsTz = await getUserTimeZoneFromSettings(
          supabase as unknown as UserSettingsTimezoneClient,
          userId,
        );
        if (settingsTz) return settingsTz;
      }
    }
  } catch {
    // Ignore - settings table may not exist yet, or auth may be unavailable.
  }

  if (cookieTz) return cookieTz;
  return DEFAULT_TIME_ZONE;
}

/**
 * Read the current user's IANA timezone. Prefers user_settings when available,
 * then the `pocketly-tz` cookie, then UTC. Never falls back to Asia/Jakarta.
 */
// React cache(): memoized for ONE server request. Pages/actions in the
// same render (e.g. budget list + getBudgetsWithActuals, dashboard)
// previously each repeated client creation + auth + the user_settings
// lookup for the identical answer. Callers that pass an explicit
// supabase/userId (cron, settings writes) use resolveUserTimeZone directly.
const getUserTimeZoneCached = cache(async (): Promise<string> => {
  return resolveUserTimeZone();
});

export async function getUserTimeZone(): Promise<string> {
  return getUserTimeZoneCached();
}
