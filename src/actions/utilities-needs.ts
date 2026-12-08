"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCachedAuthClient } from "@/lib/supabase/auth-cache";

async function getAuthed() {
  const { supabase, user } = await getCachedAuthClient();
  return { supabase, user };
}

const NEED_SELECT =
  "id, name, updated_at, category_ids, keywords, manual_ids, manual_meta, excluded_ids, excluded_items";

export interface ManualTxMeta {
  description: string;
  dateKey: string;
  currency: string;
  amount: number;
  categoryName?: string;
}

export interface SpendingNeed {
  id: string;
  name: string;
  updatedAt: string;
  categoryIds: string[];
  keywords: string[];
  manualIds: string[];
  manualMeta: Record<string, ManualTxMeta>;
  excludedIds: string[];
  /** transaction id -> excluded item line keys ("<index>:<name>") */
  excludedItems: Record<string, string[]>;
}

export interface IntervalDismissals {
  transactionIds: string[];
  /** transaction id -> excluded item line keys ("<index>:<name>") */
  itemExclusions: Record<string, string[]>;
}

interface SpendingNeedRow {
  id: string;
  name: string;
  updated_at: string;
  category_ids: string[] | null;
  keywords: string[] | null;
  manual_ids: string[] | null;
  manual_meta: Record<string, ManualTxMeta> | null;
  excluded_ids: string[] | null;
  excluded_items: Record<string, string[]> | null;
}

interface IntervalDismissalRow {
  transaction_ids: string[] | null;
  item_exclusions: Record<string, string[]> | null;
}

const needSchema = z.object({
  name: z.string().trim().min(1).max(80),
  categoryIds: z.array(z.string().uuid()).max(50).default([]),
  keywords: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  manualIds: z.array(z.string().uuid()).max(500).default([]),
  manualMeta: z
    .record(
      z.string(),
      z.object({
        description: z.string().max(300).default(""),
        dateKey: z.string().max(20).default(""),
        currency: z.string().max(10).default("IDR"),
        amount: z.number().nonnegative().default(0),
        categoryName: z.string().max(100).optional(),
      }),
    )
    .default({}),
  excludedIds: z.array(z.string().uuid()).max(1000).default([]),
  excludedItems: z
    .record(z.string(), z.array(z.string().max(300)).max(100))
    .default({}),
});

type NeedInput = z.infer<typeof needSchema>;

const dismissalsSchema = z.object({
  transactionIds: z.array(z.string().uuid()).max(1000).default([]),
  itemExclusions: z
    .record(z.string(), z.array(z.string().max(300)).max(100))
    .default({}),
});

function mapNeedRow(row: SpendingNeedRow): SpendingNeed {
  return {
    id: row.id,
    name: row.name,
    updatedAt: row.updated_at,
    categoryIds: row.category_ids ?? [],
    keywords: row.keywords ?? [],
    manualIds: row.manual_ids ?? [],
    manualMeta: row.manual_meta ?? {},
    excludedIds: row.excluded_ids ?? [],
    excludedItems: row.excluded_items ?? {},
  };
}

function toRow(input: NeedInput) {
  return {
    name: input.name,
    category_ids: input.categoryIds,
    keywords: input.keywords,
    manual_ids: input.manualIds,
    manual_meta: input.manualMeta,
    excluded_ids: input.excludedIds,
    excluded_items: input.excludedItems,
  };
}

export async function listSpendingNeeds(): Promise<SpendingNeed[]> {
  const { supabase, user } = await getAuthed();
  if (!user) return [];

  const { data, error } = await supabase
    .from("spending_needs")
    .select(NEED_SELECT)
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false });

  if (error) {
    console.error("Error listing spending needs:", error);
    return [];
  }
  return ((data ?? []) as SpendingNeedRow[]).map(mapNeedRow);
}

/** Home-card projection: identity + rule tallies for the 3 newest groups. */
export interface SpendingNeedSummary {
  id: string;
  name: string;
  updatedAt: string;
  categoryCount: number;
  keywordCount: number;
  manualCount: number;
}

/**
 * Tools-home data: exact group total + the 3 most recently updated groups
 * with their rule counts. Previously the home downloaded every full need
 * row (including manual_meta JSON and up-to-1000-entry exclusion lists)
 * just to render a count and 3 cards; array columns are now only read
 * for the top-3 rows.
 */
export async function listSpendingNeedsForHome(): Promise<{
  total: number;
  recent: SpendingNeedSummary[];
}> {
  const { supabase, user } = await getAuthed();
  if (!user) return { total: 0, recent: [] };

  const [countResult, recentResult] = await Promise.all([
    supabase.from("spending_needs").select("id", { count: "exact", head: true }).eq("user_id", user.id),
    supabase
      .from("spending_needs")
      .select("id, name, updated_at")
      .eq("user_id", user.id)
      .order("updated_at", { ascending: false })
      .limit(3),
  ]);

  if (recentResult.error) {
    console.error("Error listing spending needs for home:", recentResult.error);
    return { total: countResult.count ?? 0, recent: [] };
  }

  const recentRows = (recentResult.data ?? []) as Array<{
    id: string;
    name: string;
    updated_at: string;
  }>;
  if (recentRows.length === 0) return { total: countResult.count ?? 0, recent: [] };

  const { data: arrayRows } = await supabase
    .from("spending_needs")
    .select("id, category_ids, keywords, manual_ids")
    .eq("user_id", user.id)
    .in("id", recentRows.map((r) => r.id));

  const countsById = new Map(
    ((arrayRows ?? []) as Array<{
      id: string;
      category_ids: string[] | null;
      keywords: string[] | null;
      manual_ids: string[] | null;
    }>).map((r) => [
      r.id,
      {
        categoryCount: r.category_ids?.length ?? 0,
        keywordCount: r.keywords?.length ?? 0,
        manualCount: r.manual_ids?.length ?? 0,
      },
    ]),
  );

  return {
    total: countResult.count ?? 0,
    recent: recentRows.map((r) => ({
      id: r.id,
      name: r.name,
      updatedAt: r.updated_at,
      ...(countsById.get(r.id) ?? { categoryCount: 0, keywordCount: 0, manualCount: 0 }),
    })),
  };
}

export async function createSpendingNeed(
  input: NeedInput,
): Promise<SpendingNeed | null> {
  const parsed = needSchema.safeParse(input);
  if (!parsed.success) return null;

  const { supabase, user } = await getAuthed();
  if (!user) return null;

  const { data, error } = await supabase
    .from("spending_needs")
    .insert({ user_id: user.id, ...toRow(parsed.data) })
    .select(NEED_SELECT)
    .single();

  if (error) {
    console.error("Error creating spending need:", error);
    return null;
  }
  revalidatePath("/utilities/need-analysis");
  return mapNeedRow(data as SpendingNeedRow);
}

export async function updateSpendingNeed(
  id: string,
  input: NeedInput,
): Promise<SpendingNeed | null> {
  const parsed = needSchema.safeParse(input);
  if (!parsed.success) return null;

  const { supabase, user } = await getAuthed();
  if (!user) return null;

  const { data, error } = await supabase
    .from("spending_needs")
    .update({ ...toRow(parsed.data), updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", user.id)
    .select(NEED_SELECT)
    .single();

  if (error) {
    console.error("Error updating spending need:", error);
    return null;
  }
  revalidatePath("/utilities/need-analysis");
  return mapNeedRow(data as SpendingNeedRow);
}

export async function deleteSpendingNeed(id: string): Promise<boolean> {
  const { supabase, user } = await getAuthed();
  if (!user) return false;

  const { error } = await supabase
    .from("spending_needs")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) {
    console.error("Error deleting spending need:", error);
    return false;
  }
  revalidatePath("/utilities/need-analysis");
  return true;
}

export async function getIntervalDismissals(
  keyword: string,
): Promise<IntervalDismissals> {
  const empty: IntervalDismissals = { transactionIds: [], itemExclusions: {} };
  const kw = keyword.trim().toLowerCase();
  if (!kw) return empty;

  const { supabase, user } = await getAuthed();
  if (!user) return empty;

  const { data, error } = await supabase
    .from("purchase_interval_dismissals")
    .select("transaction_ids, item_exclusions")
    .eq("user_id", user.id)
    .eq("keyword", kw)
    .maybeSingle();

  if (error) {
    console.error("Error loading interval dismissals:", error);
    return empty;
  }
  if (!data) return empty;
  const row = data as IntervalDismissalRow;
  return {
    transactionIds: row.transaction_ids ?? [],
    itemExclusions: row.item_exclusions ?? {},
  };
}

export async function saveIntervalDismissals(
  keyword: string,
  input: IntervalDismissals,
): Promise<boolean> {
  const kw = keyword.trim().toLowerCase();
  if (!kw) return false;
  const parsed = dismissalsSchema.safeParse(input);
  if (!parsed.success) return false;

  const { supabase, user } = await getAuthed();
  if (!user) return false;

  const payload = {
    transaction_ids: parsed.data.transactionIds,
    item_exclusions: parsed.data.itemExclusions,
    updated_at: new Date().toISOString(),
  };

  const { data: existing } = await supabase
    .from("purchase_interval_dismissals")
    .select("id")
    .eq("user_id", user.id)
    .eq("keyword", kw)
    .maybeSingle();

  const result = existing
    ? await supabase
        .from("purchase_interval_dismissals")
        .update(payload)
        .eq("id", existing.id)
        .eq("user_id", user.id)
    : await supabase.from("purchase_interval_dismissals").insert({
        user_id: user.id,
        keyword: kw,
        ...payload,
      });

  if (result.error) {
    console.error("Error saving interval dismissals:", result.error);
    return false;
  }
  revalidatePath("/utilities/purchase-interval");
  return true;
}
