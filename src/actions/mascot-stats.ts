"use server";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { MascotStatsSnapshot } from "@/lib/pocky/presence";

/**
 * Durable copy of Pocky's closeness counters (migration 063).
 *
 * Only aggregates are stored, never per-click/per-pet events: local storage
 * stays the instant/offline cache and this row is the source of truth that
 * survives cleared site data, a new device or removing the PWA. Both actions
 * merge monotonically (counters take the max, `first_seen` the min), so a
 * stale client can never lower the saved values.
 */

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const MAX_COUNT = 1_000_000_000;

export interface MascotStatsInput {
  /** ISO timestamp of the earliest sighting. */
  firstSeen?: string | null;
  petDays?: number;
  /** YYYY-MM-DD in the user's effective timezone. */
  lastPetDay?: string | null;
  pets?: number;
}

function normalizeCount(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(MAX_COUNT, Math.floor(n));
}

/** Accepts an ISO timestamp, clamps to "not in the future", returns ISO or null. */
function normalizeFirstSeen(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return new Date(Math.min(ms, Date.now())).toISOString();
}

function normalizeYmd(value: unknown): string | null {
  return typeof value === "string" && YMD.test(value) ? value : null;
}

function earliestIso(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(a) <= Date.parse(b) ? a : b;
}

function latestYmd(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return a >= b ? a : b;
}

export async function getMascotStats(): Promise<{
  data: MascotStatsSnapshot | null;
  error?: string;
}> {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { data: null, error: "Unauthorized" };

    const { data, error } = await supabase
      .from("user_mascot_stats")
      .select("first_seen, pet_days, last_pet_day, pets")
      .eq("user_id", user.id)
      .maybeSingle();
    if (error) return { data: null, error: error.message };
    if (!data) return { data: null };

    return {
      data: {
        firstSeen: data.first_seen,
        petDays: data.pet_days,
        lastPetDay: data.last_pet_day,
        pets: data.pets,
      },
    };
  } catch {
    return { data: null, error: "Could not load Pocky stats." };
  }
}

export async function syncMascotStats(
  input: MascotStatsInput,
): Promise<{ success: boolean; data?: MascotStatsSnapshot; error?: string }> {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { success: false, error: "Unauthorized" };

    const { data: existing, error: readError } = await supabase
      .from("user_mascot_stats")
      .select("first_seen, pet_days, last_pet_day, pets")
      .eq("user_id", user.id)
      .maybeSingle();
    if (readError) return { success: false, error: readError.message };

    const firstSeen = earliestIso(
      existing?.first_seen ?? null,
      normalizeFirstSeen(input.firstSeen),
    ) ?? new Date().toISOString();
    const petDays = Math.max(normalizeCount(existing?.pet_days), normalizeCount(input.petDays));
    const pets = Math.max(normalizeCount(existing?.pets), normalizeCount(input.pets));
    const lastPetDay = latestYmd(
      normalizeYmd(existing?.last_pet_day),
      normalizeYmd(input.lastPetDay),
    );

    const { error: upsertError } = await supabase.from("user_mascot_stats").upsert(
      {
        user_id: user.id,
        first_seen: firstSeen,
        pet_days: petDays,
        last_pet_day: lastPetDay,
        pets,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
    if (upsertError) return { success: false, error: upsertError.message };

    return {
      success: true,
      data: { firstSeen, petDays, lastPetDay, pets },
    };
  } catch {
    return { success: false, error: "Could not save Pocky stats." };
  }
}
