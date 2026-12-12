"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCachedAuthClient } from "@/lib/supabase/auth-cache";

/**
 * Electricity Cost household profile: tariff settings + the user's appliance
 * list in input order. The view autosaves the whole state (debounced);
 * saving replaces the item rows wholesale.
 */

export interface ElectricityItem {
  id: string;
  name: string;
  watts: number;
  hoursPerDay: number;
  daysPerMonth: number;
}

export interface ElectricityState {
  tariffPerKwh: number;
  currency: string;
  items: ElectricityItem[];
}

interface SettingsRow {
  tariff_per_kwh: number | string;
  currency: string;
}

interface ItemRow {
  id: string;
  name: string | null;
  watts: number | string;
  hours_per_day: number | string;
  days_per_month: number | string;
}

const DEFAULT_STATE: ElectricityState = {
  tariffPerKwh: 1500,
  currency: "IDR",
  items: [],
};

const itemInputSchema = z.object({
  name: z.string().max(80).default(""),
  watts: z.number().finite().min(0).max(100000),
  hoursPerDay: z.number().finite().min(0).max(24),
  daysPerMonth: z.number().finite().min(0).max(31),
});

const saveSchema = z.object({
  tariffPerKwh: z.number().finite().min(0).max(1e9),
  currency: z.string().trim().length(3).default("IDR"),
  items: z.array(itemInputSchema).max(200),
});

type SaveInput = z.infer<typeof saveSchema>;

function toNumber(value: number | string | null | undefined): number {
  const n = typeof value === "string" ? Number(value) : (value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export async function getElectricityState(): Promise<ElectricityState> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return DEFAULT_STATE;

  const [{ data: settings }, { data: items, error }] = await Promise.all([
    supabase
      .from("electricity_settings")
      .select("tariff_per_kwh, currency")
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase
      .from("electricity_items")
      .select("id, name, watts, hours_per_day, days_per_month")
      .eq("user_id", user.id)
      .order("sort_order", { ascending: true }),
  ]);

  if (error) {
    console.error("Error loading electricity profile:", error);
    throw new Error("Failed to load electricity profile.");
  }

  const s = settings as SettingsRow | null;
  return {
    tariffPerKwh: s ? toNumber(s.tariff_per_kwh) : DEFAULT_STATE.tariffPerKwh,
    currency: s?.currency ?? DEFAULT_STATE.currency,
    items: ((items ?? []) as ItemRow[]).map((row) => ({
      id: row.id,
      name: row.name ?? "",
      watts: toNumber(row.watts),
      hoursPerDay: toNumber(row.hours_per_day),
      daysPerMonth: toNumber(row.days_per_month),
    })),
  };
}

export async function saveElectricityState(
  input: SaveInput,
): Promise<ElectricityState | null> {
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) return null;

  const { supabase, user } = await getCachedAuthClient();
  if (!user) return null;
  const { tariffPerKwh, currency, items } = parsed.data;

  const { error: settingsError } = await supabase
    .from("electricity_settings")
    .upsert(
      { user_id: user.id, tariff_per_kwh: tariffPerKwh, currency },
      { onConflict: "user_id" },
    );
  if (settingsError) {
    console.error("Error saving electricity settings:", settingsError);
    return null;
  }

  const { error: deleteError } = await supabase
    .from("electricity_items")
    .delete()
    .eq("user_id", user.id);
  if (deleteError) {
    console.error("Error replacing electricity items:", deleteError);
    return null;
  }

  if (items.length > 0) {
    const { error: insertError } = await supabase
      .from("electricity_items")
      .insert(
        items.map((item, index) => ({
          user_id: user.id,
          name: item.name,
          watts: item.watts,
          hours_per_day: item.hoursPerDay,
          days_per_month: Math.round(item.daysPerMonth),
          sort_order: index,
        })),
      );
    if (insertError) {
      console.error("Error inserting electricity items:", insertError);
      return null;
    }
  }

  revalidatePath("/utilities/electricity-cost");
  return getElectricityState();
}
