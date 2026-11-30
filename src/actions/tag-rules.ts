"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { normalizeTagList } from "@/lib/tags/tag-utils";
import { tagRuleMatches } from "@/lib/tags/tag-rules";
import type { TagRule } from "@/types/database";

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
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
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

type TagRulePredicateForPreview = Parameters<typeof tagRuleMatches>[0];

function toPredicate(input: TagRuleInput): TagRulePredicateForPreview {
  return {
    field: input.field,
    operator: input.field === "description" ? input.operator : "equals",
    value: input.value.trim(),
    is_active: true,
  };
}

/** Preview: berapa transaksi lama yang akan terkena aturan ini. */
export async function previewTagRuleMatches(input: TagRuleInput) {
  const validationError = validate(input);
  if (validationError) return { error: validationError };

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const { data, error } = await supabase
    .from("transactions")
    .select("id, description, category_id, account_id, type")
    .eq("user_id", user.id);

  if (error || !data) return { count: 0 };

  const predicate = toPredicate(input);
  let count = 0;
  for (const tx of data) {
    if (
      tagRuleMatches(predicate, {
        description: tx.description,
        categoryId: tx.category_id,
        accountId: tx.account_id,
        type: tx.type as "income" | "expense",
      })
    ) {
      count += 1;
    }
  }
  return { count };
}

/** ID transaksi lama yang cocok, untuk diterapkan bulk tagging. */
export async function getTagRuleMatchingTransactionIds(input: TagRuleInput) {
  const validationError = validate(input);
  if (validationError) return { error: validationError };

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const { data, error } = await supabase
    .from("transactions")
    .select("id, description, category_id, account_id, type")
    .eq("user_id", user.id);

  if (error || !data) return { ids: [] as string[] };

  const predicate = toPredicate(input);
  const ids: string[] = [];
  for (const tx of data) {
    if (
      tagRuleMatches(predicate, {
        description: tx.description,
        categoryId: tx.category_id,
        accountId: tx.account_id,
        type: tx.type as "income" | "expense",
      })
    ) {
      ids.push(tx.id);
    }
  }
  return { ids };
}
