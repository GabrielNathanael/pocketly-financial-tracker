import {
  DEFAULT_EXPENSE_CATEGORIES,
  DEFAULT_INCOME_CATEGORIES,
} from "@/lib/constants/default-categories";
import { getCanonicalCategoryName } from "@/lib/utils/category-i18n";
import type { Category, TransactionType } from "@/types/database";
import type { createServerSupabaseClient } from "@/lib/supabase/server";

type ServerSupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>;

/**
 * Merges and removes any duplicate categories (e.g., matching Indonesian & English pairs).
 */
export async function deduplicateCategoriesForUser(
  supabase: ServerSupabaseClient,
  userId: string,
) {
  const targetUserId = userId;

  if (!targetUserId) return { success: false, error: "Unauthorized" };

  const { data: allCategories, error } = await supabase
    .from("categories")
    .select("*")
    .eq("user_id", targetUserId);

  if (error || !allCategories || allCategories.length === 0) {
    return { success: true };
  }

  // Group by (type + canonical English name)
  const canonicalMap = new Map<string, Category[]>();
  for (const cat of allCategories as Category[]) {
    const canonicalName = getCanonicalCategoryName(cat.name) || cat.name;
    const key = `${cat.type}_${canonicalName.toLowerCase()}`;
    const existing = canonicalMap.get(key) || [];
    existing.push(cat);
    canonicalMap.set(key, existing);
  }

  for (const [, catList] of canonicalMap.entries()) {
    const canonicalEnglishName =
      getCanonicalCategoryName(catList[0].name) || catList[0].name;

    if (catList.length > 1) {
      // Pick survivor: prefer one that already has the English canonical name, or is_default
      const survivor =
        catList.find((c) => c.name === canonicalEnglishName) ||
        catList.find((c) => c.is_default) ||
        catList[0];

      // Ensure survivor has the canonical English name
      if (survivor.name !== canonicalEnglishName) {
        await supabase
          .from("categories")
          .update({ name: canonicalEnglishName, is_default: true })
          .eq("id", survivor.id)
          .eq("user_id", targetUserId);
      }

      const toDelete = catList.filter((c) => c.id !== survivor.id);
      const deleteIds = toDelete.map((c) => c.id);

      // Re-point transactions
      await supabase
        .from("transactions")
        .update({ category_id: survivor.id })
        .eq("user_id", targetUserId)
        .in("category_id", deleteIds);

      // Re-point budgets
      await supabase
        .from("budgets")
        .update({ category_id: survivor.id })
        .eq("user_id", targetUserId)
        .in("category_id", deleteIds);

      // Re-point recurring_transactions
      await supabase
        .from("recurring_transactions")
        .update({ category_id: survivor.id })
        .eq("user_id", targetUserId)
        .in("category_id", deleteIds);

      // Re-point savings_goals
      await supabase
        .from("savings_goals")
        .update({ category_id: survivor.id })
        .eq("user_id", targetUserId)
        .in("category_id", deleteIds);

      // Re-point pinned_templates (FK is ON DELETE CASCADE, so skipping this
      // would silently delete the user's quick-log templates on dedupe).
      // Abort before deleting anything if the re-point fails — proceeding
      // would cascade-delete the very templates we just failed to move.
      const { error: pinnedRepointError } = await supabase
        .from("pinned_templates")
        .update({ category_id: survivor.id })
        .eq("user_id", targetUserId)
        .in("category_id", deleteIds);

      if (pinnedRepointError) {
        return { success: false, error: pinnedRepointError.message };
      }

      // Delete duplicate category records
      await supabase.from("categories").delete().eq("user_id", targetUserId).in("id", deleteIds);
    } else if (catList.length === 1) {
      // Single category: check if it's currently an Indonesian default name that needs renaming to English
      const singleCat = catList[0];
      if (singleCat.name !== canonicalEnglishName) {
        await supabase
          .from("categories")
          .update({ name: canonicalEnglishName, is_default: true })
          .eq("id", singleCat.id)
          .eq("user_id", targetUserId);
      }
    }
  }

  return { success: true };
}

export async function seedDefaultCategoriesForUser(
  supabase: ServerSupabaseClient,
  userId: string,
) {
  const targetUserId = userId;

  if (!targetUserId) return;

  const { data: existingCategories } = await supabase
    .from("categories")
    .select("id, name, type")
    .eq("user_id", targetUserId);

  if (!existingCategories || existingCategories.length === 0) {
    const toInsert = [
      ...DEFAULT_EXPENSE_CATEGORIES.map((c) => ({
        user_id: targetUserId!,
        name: c.name,
        type: c.type as TransactionType,
        icon: c.icon,
        is_default: true,
      })),
      ...DEFAULT_INCOME_CATEGORIES.map((c) => ({
        user_id: targetUserId!,
        name: c.name,
        type: c.type as TransactionType,
        icon: c.icon,
        is_default: true,
      })),
    ];

    await supabase.from("categories").insert(toInsert);
    return;
  }

  // Ensure essential system categories 'Discrepancy' & 'Loan & Debt' exist for both expense and income
  const checkHasCategory = (name: string, type: "expense" | "income") =>
    existingCategories.some(
      (c) =>
        c.type === type &&
        (c.name?.toLowerCase() === name.toLowerCase() ||
          getCanonicalCategoryName(c.name).toLowerCase() ===
            name.toLowerCase()),
    );

  const missingCategories: Array<{
    user_id: string;
    name: string;
    type: TransactionType;
    icon: string;
    is_default: boolean;
  }> = [];
  if (!checkHasCategory("Discrepancy", "expense")) {
    missingCategories.push({
      user_id: targetUserId,
      name: "Discrepancy",
      type: "expense",
      icon: "Scale",
      is_default: true,
    });
  }
  if (!checkHasCategory("Discrepancy", "income")) {
    missingCategories.push({
      user_id: targetUserId,
      name: "Discrepancy",
      type: "income",
      icon: "Scale",
      is_default: true,
    });
  }
  if (!checkHasCategory("Loan & Debt", "expense")) {
    missingCategories.push({
      user_id: targetUserId,
      name: "Loan & Debt",
      type: "expense",
      icon: "HandCoins",
      is_default: true,
    });
  }
  if (!checkHasCategory("Loan & Debt", "income")) {
    missingCategories.push({
      user_id: targetUserId,
      name: "Loan & Debt",
      type: "income",
      icon: "HandCoins",
      is_default: true,
    });
  }
  if (!checkHasCategory("Transfer Fee", "expense")) {
    missingCategories.push({
      user_id: targetUserId,
      name: "Transfer Fee",
      type: "expense",
      icon: "Send",
      is_default: true,
    });
  }
  if (!checkHasCategory("Savings", "expense")) {
    missingCategories.push({
      user_id: targetUserId,
      name: "Savings",
      type: "expense",
      icon: "PiggyBank",
      is_default: true,
    });
  }
  if (!checkHasCategory("Savings", "income")) {
    missingCategories.push({
      user_id: targetUserId,
      name: "Savings",
      type: "income",
      icon: "PiggyBank",
      is_default: true,
    });
  }
  if (!checkHasCategory("Trading Fees", "expense")) {
    missingCategories.push({
      user_id: targetUserId,
      name: "Trading Fees",
      type: "expense",
      icon: "Receipt",
      is_default: true,
    });
  }

  if (missingCategories.length > 0) {
    await supabase.from("categories").insert(missingCategories);
  }

  // Run deduplication in case duplicate defaults existed
  await deduplicateCategoriesForUser(supabase, targetUserId);
}
