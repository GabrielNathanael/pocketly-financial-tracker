"use server";

import { cache } from "react";
import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { Category, TransactionType } from "@/types/database";

import { getCanonicalCategoryName, isProtectedSystemCategoryName } from "@/lib/utils/category-i18n";
import {
  deduplicateCategoriesForUser,
  ensureUserCategoriesSeeded,
  seedDefaultCategoriesForUser,
} from "@/lib/categories/seed-and-dedupe";
import { getCachedAuthClient } from "@/lib/supabase/auth-cache";

// React cache(): memoized for ONE server request only. The cached unit
// always fetches ALL categories for the user (no `type` argument), so the
// (main) layout's untyped call and page-level typed calls such as
// getCategories('expense') share ONE execution instead of running the
// read once per distinct argument. Type filtering happens in memory
// below (a few dozen rows). The next request always re-runs it, so
// category edits are never served stale across visits.
//
// The read itself is also the (only) fetch: seeding/dedupe healing runs
// against these same rows and only writes when an actual anomaly is
// found (empty user, missing system category, duplicates, non-canonical
// names) — previously every request paid two extra full-table selects
// (seed check + dedupe scan) before this query, on every page load.
const getAllCategoriesCached = cache(async (): Promise<Category[]> => {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return [];

  const selectAll = () =>
    supabase
      .from("categories")
      .select("*")
      .eq("user_id", user.id)
      .order("name", { ascending: true });

  const { data, error } = await selectAll();
  if (error) {
    console.error("Error fetching categories:", error);
    return [];
  }

  let rows = (data as Category[]) || [];

  const changed = await ensureUserCategoriesSeeded(supabase, user.id, rows);
  if (changed) {
    // Healing wrote rows (first visit for a new/legacy user): re-read
    // once so the returned list matches the previous post-seed select.
    const { data: fresh, error: freshError } = await selectAll();
    if (freshError) {
      console.error("Error fetching categories:", freshError);
      return [];
    }
    rows = (fresh as Category[]) || [];
  }

  return rows;
});

export async function getCategories(
  type?: TransactionType,
): Promise<Category[]> {
  const all = await getAllCategoriesCached();
  return type ? all.filter((c) => c.type === type) : all;
}

/**
 * Merges and removes any duplicate categories (e.g., matching Indonesian & English pairs).
 */
export async function deduplicateUserCategories() {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return { success: false, error: "Unauthorized" };

  return deduplicateCategoriesForUser(supabase, user.id);
}

export async function seedUserDefaultCategories() {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return;

  await seedDefaultCategoriesForUser(supabase, user.id);
}

export async function createCategory(formData: {
  name: string;
  type: TransactionType;
  icon: string;
}) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "Unauthorized" };
  }

  const { data, error } = await supabase
    .from("categories")
    .insert({
      user_id: user.id,
      name: formData.name.trim(),
      type: formData.type,
      icon: formData.icon || "Tag",
      is_default: false,
    })
    .select()
    .single();

  if (error) {
    return { error: error.message };
  }

  revalidatePath("/categories");
  revalidatePath("/");
  return { data };
}

export async function updateCategory(
  id: string,
  formData: {
    name: string;
    type: TransactionType;
    icon: string;
  },
) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const { data: existing } = await supabase
    .from("categories")
    .select("id, name")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();

  const canonicalName = getCanonicalCategoryName(existing?.name || "");
  const isProtectedSystem = isProtectedSystemCategoryName(existing?.name || "");

  // If system category, preserve its canonical name
  const finalName = isProtectedSystem ? canonicalName : formData.name.trim();

  const { error } = await supabase
    .from("categories")
    .update({
      name: finalName,
      type: formData.type,
      icon: formData.icon,
    })
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) {
    return { error: error.message };
  }

  revalidatePath("/categories");
  revalidatePath("/");
  return { success: true };
}

export async function deleteCategory(id: string, language: "id" | "en" = "id") {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };
  const en = language === "en";

  // Check if system category
  const { data: existing } = await supabase
    .from("categories")
    .select("id, name")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();

  const canonicalName = getCanonicalCategoryName(existing?.name || "");
  if (isProtectedSystemCategoryName(existing?.name || "")) {
    return {
      error: en
        ? `The system category (${canonicalName || existing?.name}) is required by automatic module operations and can't be deleted.`
        : `Kategori sistem (${canonicalName || existing?.name}) diperlukan untuk operasional otomatis modul dan tidak dapat dihapus.`,
    };
  }

  const { count } = await supabase
    .from("transactions")
    .select("*", { count: "exact", head: true })
    .eq("category_id", id)
    .eq("user_id", user.id);

  if (count && count > 0) {
    return {
      error: en
        ? `This category can't be deleted because it's still used by ${count} transaction record(s). Change or delete those transactions first.`
        : `Kategori ini tidak dapat dihapus karena masih digunakan oleh ${count} catatan transaksi. Ubah atau hapus transaksi terkait terlebih dahulu.`,
    };
  }

  // A pinned template can reference this category even with zero
  // transactions; deleting would cascade-delete the pin silently (FK).
  const { count: pinCount } = await supabase
    .from("pinned_templates")
    .select("*", { count: "exact", head: true })
    .eq("category_id", id)
    .eq("user_id", user.id);

  if (pinCount && pinCount > 0) {
    return {
      error: en
        ? `This category can't be deleted because it's still used by ${pinCount} quick-add pin(s). Remove those pins first.`
        : `Kategori ini tidak dapat dihapus karena masih digunakan oleh ${pinCount} sematan transaksi cepat. Hapus sematan terkait terlebih dahulu.`,
    };
  }

  const { error } = await supabase.from("categories").delete().eq("id", id).eq("user_id", user.id);

  if (error) {
    return { error: error.message };
  }

  revalidatePath("/categories");
  revalidatePath("/");
  return { success: true };
}
