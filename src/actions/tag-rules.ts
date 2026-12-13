"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { normalizeTagList } from "@/lib/tags/tag-utils";
import type { TagRule } from "@/types/database";
import { getCachedAuthClient } from "@/lib/supabase/auth-cache";

export type TagRuleField = TagRule["field"];
export type TagRuleOperator = TagRule["operator"];

export interface TagRuleInput {
  field: TagRuleField;
  operator: TagRuleOperator;
  value: string;
  tags: string[];
  isActive: boolean;
  priority?: number;
}

const FIELDS: TagRuleField[] = ["description", "category", "account", "type"];

function validate(input: TagRuleInput): string | null {
  if (!FIELDS.includes(input.field)) return "Kriteria aturan tidak valid.";
  const operator: TagRuleOperator =
    input.field === "description" ? input.operator : "equals";
  if (operator !== "contains" && operator !== "equals") {
    return "Operator aturan tidak valid.";
  }
  const value = input.value?.trim() ?? "";
  if (!value || value.length > 200) {
    return "Nilai aturan wajib diisi (maksimal 200 karakter).";
  }
  if (input.tags.length === 0) return "Pilih minimal satu tag.";
  return null;
}

function revalidateTagViews() {
  revalidatePath("/tags");
  revalidatePath("/transactions");
  revalidatePath("/reports");
  revalidatePath("/dashboard");
}

export async function getTagRules(): Promise<TagRule[]> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return [];

  const { data, error } = await supabase
    .from("tag_rules")
    .select("*")
    .eq("user_id", user.id)
    .order("priority", { ascending: true })
    .order("created_at", { ascending: true });

  if (error || !data) return [];
  return data as TagRule[];
}

export async function createTagRule(input: TagRuleInput) {
  const validationError = validate(input);
  if (validationError) return { error: validationError };

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const tags = normalizeTagList(input.tags);
  if (tags.length === 0) return { error: "Tag tidak valid." };

  const { data, error } = await supabase
    .from("tag_rules")
    .insert({
      user_id: user.id,
      field: input.field,
      operator: input.field === "description" ? input.operator : "equals",
      value: input.value.trim(),
      tags,
      is_active: input.isActive,
      priority: Math.min(Math.max(input.priority ?? 0, 0), 1000),
    })
    .select("*")
    .single();

  if (error) return { error: error.message };
  revalidateTagViews();
  return { data: data as TagRule };
}

export async function updateTagRule(id: string, input: TagRuleInput) {
  const validationError = validate(input);
  if (validationError) return { error: validationError };

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const tags = normalizeTagList(input.tags);
  if (tags.length === 0) return { error: "Tag tidak valid." };

  const { data, error } = await supabase
    .from("tag_rules")
    .update({
      field: input.field,
      operator: input.field === "description" ? input.operator : "equals",
      value: input.value.trim(),
      tags,
      is_active: input.isActive,
      priority: Math.min(Math.max(input.priority ?? 0, 0), 1000),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("user_id", user.id)
    .select("*")
    .single();

  if (error) return { error: error.message };
  revalidateTagViews();
  return { data: data as TagRule };
}

export async function deleteTagRule(id: string) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const { error } = await supabase
    .from("tag_rules")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) return { error: error.message };
  revalidateTagViews();
  return { success: true };
}

export async function setTagRuleActive(id: string, isActive: boolean) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const { error } = await supabase
    .from("tag_rules")
    .update({ is_active: isActive, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) return { error: error.message };
  revalidateTagViews();
  return { success: true };
}

/** Escape user text for use inside a Postgres LIKE/ILIKE pattern. */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

/**
 * Translate a rule predicate into a database filter. Semantics mirror
 * tagRuleMatches (lib/tags/tag-rules): description contains/equals is
 * case-insensitive on the trimmed value; other fields are equality on
 * the trimmed value. Previously preview/matching transferred EVERY
 * transaction to the serverless function and evaluated the predicate
 * in memory per row.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function applyTagRuleFilter(query: any, input: TagRuleInput): any {
  const value = input.value.trim();
  switch (input.field) {
    case "description": {
      const escaped = escapeLikePattern(value);
      return input.operator === "contains"
        ? query.ilike("description", `%${escaped}%`)
        : query.ilike("description", escaped);
    }
    case "category":
      return query.eq("category_id", value);
    case "account":
      return query.eq("account_id", value);
    case "type":
      return query.eq("type", value);
    default:
      return query;
  }
}

/**
 * Transaction ids that pay (any leg) from `accountId` via
 * transaction_splits (migration 056). Returns null when the splits
 * table/query is unavailable (pre-migration) so callers fall back to
 * matching the primary account only.
 */
async function fetchSplitTxIdsForAccount(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  userId: string,
  accountId: string,
): Promise<string[] | null> {
  const { data, error } = await supabase
    .from("transaction_splits")
    .select("transaction_id")
    .eq("user_id", userId)
    .eq("account_id", accountId);
  if (error || !data) return null;
  return [
    ...new Set(
      (data as Array<{ transaction_id: string }>).map(
        (row) => row.transaction_id,
      ),
    ),
  ];
}

/** Preview: berapa transaksi lama yang akan terkena aturan ini. */
export async function previewTagRuleMatches(input: TagRuleInput) {
  const validationError = validate(input);
  if (validationError) return { error: validationError };

  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { error: "Unauthorized" };

  // Account rules match any payment leg (primary account_id OR a
  // transaction_splits leg for that account), so preview the union.
  if (input.field === "account") {
    const value = input.value.trim();
    const { data, error } = await supabase
      .from("transactions")
      .select("id")
      .eq("user_id", user.id)
      .eq("account_id", value);
    if (error || !data) return { count: 0 };
    const primaryIds = data.map((row) => row.id);
    const splitIds = await fetchSplitTxIdsForAccount(supabase, user.id, value);
    if (!splitIds) return { count: primaryIds.length };
    return { count: new Set([...primaryIds, ...splitIds]).size };
  }

  let query = supabase
    .from("transactions")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id);
  query = applyTagRuleFilter(query, input);
  const { count, error } = await query;

  if (error) return { count: 0 };
  return { count: count ?? 0 };
}

/** ID transaksi lama yang cocok, untuk diterapkan bulk tagging. */
export async function getTagRuleMatchingTransactionIds(input: TagRuleInput) {
  const validationError = validate(input);
  if (validationError) return { error: validationError };

  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { error: "Unauthorized" };

  // Account rules match any payment leg: union the primary-account ids
  // with the transaction_splits ids for that account.
  if (input.field === "account") {
    const value = input.value.trim();
    const { data, error } = await supabase
      .from("transactions")
      .select("id")
      .eq("user_id", user.id)
      .eq("account_id", value);
    if (error || !data) return { ids: [] as string[] };
    const splitIds = await fetchSplitTxIdsForAccount(supabase, user.id, value);
    if (!splitIds) return { ids: data.map((row) => row.id) };
    return { ids: [...new Set([...data.map((row) => row.id), ...splitIds])] };
  }

  let query = supabase
    .from("transactions")
    .select("id")
    .eq("user_id", user.id);
  query = applyTagRuleFilter(query, input);
  const { data, error } = await query;

  if (error || !data) return { ids: [] as string[] };
  return { ids: data.map((row) => row.id) };
}
