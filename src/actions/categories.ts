"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { Category, TransactionType } from "@/types/database";

import { getCanonicalCategoryName } from "@/lib/utils/category-i18n";
import {
  deduplicateCategoriesForUser,
  seedDefaultCategoriesForUser,
} from "@/lib/categories/seed-and-dedupe";

export async function getCategories(
  type?: TransactionType,
): Promise<Category[]> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];
  await seedUserDefaultCategories();

  let query = supabase
    .from("categories")
    .select("*")
    .eq("user_id", user.id)
    .order("name", { ascending: true });

  if (type) {
    query = query.eq("type", type);
  }

  const { data, error } = await query;
  if (error) {
    console.error("Error fetching categories:", error);
    return [];
  }

  return (data as Category[]) || [];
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
  const isProtectedSystem =
    canonicalName === "Discrepancy" ||
    canonicalName === "Loan & Debt" ||
    canonicalName === "Transfer Fee" ||
    canonicalName === "Savings" ||
    canonicalName === "Trading Fees";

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

export async function deleteCategory(id: string) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  // Check if system category
  const { data: existing } = await supabase
    .from("categories")
    .select("id, name")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();

  const canonicalName = getCanonicalCategoryName(existing?.name || "");
  if (
    canonicalName === "Discrepancy" ||
    canonicalName === "Loan & Debt" ||
    canonicalName === "Transfer Fee" ||
    canonicalName === "Savings" ||
    canonicalName === "Trading Fees"
  ) {
    return {
      error: `Kategori sistem (${canonicalName || existing?.name}) diperlukan untuk operasional otomatis modul dan tidak dapat dihapus.`,
    };
  }

  const { count } = await supabase
    .from("transactions")
    .select("*", { count: "exact", head: true })
    .eq("category_id", id)
    .eq("user_id", user.id);

  if (count && count > 0) {
    return {
      error: `Kategori ini tidak dapat dihapus karena masih digunakan oleh ${count} catatan transaksi. Ubah atau hapus transaksi terkait terlebih dahulu.`,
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
      error: `Kategori ini tidak dapat dihapus karena masih digunakan oleh ${pinCount} sematan transaksi cepat. Hapus sematan terkait terlebih dahulu.`,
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
