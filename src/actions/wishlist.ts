"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCachedAuthClient } from "@/lib/supabase/auth-cache";

async function getAuthed() {
  const { supabase, user } = await getCachedAuthClient();
  return { supabase, user };
}

const WISHLIST_PATH = "/utilities/wishlist";

export type WishlistImportance = "low" | "medium" | "high";

export interface WishlistItemRecord {
  id: string;
  name: string;
  price: number;
  currency: string;
  importance: WishlistImportance;
}

export interface WishlistSettingsRecord {
  monthlySaving: number;
  currency: string;
}

export interface WishlistState extends WishlistSettingsRecord {
  items: WishlistItemRecord[];
}

interface WishlistItemRow {
  id: string;
  name: string;
  price: number;
  currency: string;
  importance: string;
}

interface WishlistSettingsRow {
  monthly_saving: number;
  currency: string;
}

const ITEM_SELECT = "id, name, price, currency, importance";

const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "currency must be a 3-letter code");

const itemSchema = z.object({
  name: z.string().trim().max(80).default(""),
  price: z.number().nonnegative().max(1_000_000_000_000).default(0),
  currency: currencySchema.default("IDR"),
  importance: z.enum(["low", "medium", "high"]).default("medium"),
});

type ItemInput = z.infer<typeof itemSchema>;

const settingsSchema = z.object({
  monthlySaving: z.number().nonnegative().max(1_000_000_000_000).default(0),
  currency: currencySchema.default("IDR"),
});

type SettingsInput = z.infer<typeof settingsSchema>;

function normalizeImportance(value: string): WishlistImportance {
  return value === "high" || value === "low" ? value : "medium";
}

function mapItemRow(row: WishlistItemRow): WishlistItemRecord {
  return {
    id: row.id,
    name: row.name ?? "",
    price: Number(row.price ?? 0),
    currency: row.currency || "IDR",
    importance: normalizeImportance(row.importance),
  };
}

function toRow(input: ItemInput) {
  return {
    name: input.name,
    price: input.price,
    currency: input.currency,
    importance: input.importance,
  };
}

export async function getWishlistState(): Promise<WishlistState> {
  const fallback: WishlistState = {
    items: [],
    monthlySaving: 1000000,
    currency: "IDR",
  };
  const { supabase, user } = await getAuthed();
  if (!user) return fallback;

  const [itemsResult, settingsResult] = await Promise.all([
    supabase
      .from("wishlist_items")
      .select(ITEM_SELECT)
      .eq("user_id", user.id)
      .order("created_at", { ascending: true }),
    supabase
      .from("wishlist_settings")
      .select("monthly_saving, currency")
      .eq("user_id", user.id)
      .maybeSingle(),
  ]);

  if (itemsResult.error || settingsResult.error) {
    const error = itemsResult.error ?? settingsResult.error;
    console.error("Error loading wishlist:", error);
    // Throw so the page can show a sanitized load-failed state instead of
    // mistaking a database failure for "no saved items".
    throw new Error("Failed to load wishlist.");
  }

  const settings = settingsResult.data as WishlistSettingsRow | null;
  return {
    items: ((itemsResult.data ?? []) as WishlistItemRow[]).map(mapItemRow),
    monthlySaving: settings ? Number(settings.monthly_saving) : 1000000,
    currency: settings?.currency || "IDR",
  };
}

export async function createWishlistItem(
  input: ItemInput,
): Promise<WishlistItemRecord | null> {
  const parsed = itemSchema.safeParse(input);
  if (!parsed.success) return null;

  const { supabase, user } = await getAuthed();
  if (!user) return null;

  const { data, error } = await supabase
    .from("wishlist_items")
    .insert({ user_id: user.id, ...toRow(parsed.data) })
    .select(ITEM_SELECT)
    .single();

  if (error) {
    console.error("Error creating wishlist item:", error);
    return null;
  }
  revalidatePath(WISHLIST_PATH);
  return mapItemRow(data as WishlistItemRow);
}

export async function updateWishlistItem(
  id: string,
  input: ItemInput,
): Promise<WishlistItemRecord | null> {
  const parsed = itemSchema.safeParse(input);
  if (!parsed.success) return null;

  const { supabase, user } = await getAuthed();
  if (!user) return null;

  const { data, error } = await supabase
    .from("wishlist_items")
    .update({ ...toRow(parsed.data), updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", user.id)
    .select(ITEM_SELECT)
    .single();

  if (error) {
    console.error("Error updating wishlist item:", error);
    return null;
  }
  revalidatePath(WISHLIST_PATH);
  return mapItemRow(data as WishlistItemRow);
}

export async function deleteWishlistItem(id: string): Promise<boolean> {
  const { supabase, user } = await getAuthed();
  if (!user) return false;

  const { error } = await supabase
    .from("wishlist_items")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) {
    console.error("Error deleting wishlist item:", error);
    return false;
  }
  revalidatePath(WISHLIST_PATH);
  return true;
}

export async function saveWishlistSettings(
  input: SettingsInput,
): Promise<WishlistSettingsRecord | null> {
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) return null;

  const { supabase, user } = await getAuthed();
  if (!user) return null;

  const { data, error } = await supabase
    .from("wishlist_settings")
    .upsert(
      {
        user_id: user.id,
        monthly_saving: parsed.data.monthlySaving,
        currency: parsed.data.currency,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    )
    .select("monthly_saving, currency")
    .single();

  if (error) {
    console.error("Error saving wishlist settings:", error);
    return null;
  }
  revalidatePath(WISHLIST_PATH);
  const row = data as WishlistSettingsRow;
  return {
    monthlySaving: Number(row.monthly_saving),
    currency: row.currency || "IDR",
  };
}
