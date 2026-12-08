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
  knownCategories?: Category[],
) {
  const targetUserId = userId;

  if (!targetUserId) return { success: false, error: "Unauthorized" };

  // Callers that just read the rows pass them in to avoid re-selecting
  // the whole table; the explicit action path fetches as before.
  let allCategories = knownCategories as Category[] | null | undefined;
  if (!allCategories) {
    const { data, error } = await supabase
      .from("categories")
      .select("*")
      .eq("user_id", targetUserId);
    if (error) return { success: true };
    allCategories = data as Category[] | null;
  }

  if (!allCategories || allCategories.length === 0) {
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

// Essential system categories other modules assume always exist.
const SYSTEM_CATEGORY_SEEDS: Array<{
  name: string;
  type: "expense" | "income";
  icon: string;
}> = [
  { name: "Discrepancy", type: "expense", icon: "Scale" },
  { name: "Discrepancy", type: "income", icon: "Scale" },
  { name: "Loan & Debt", type: "expense", icon: "HandCoins" },
  { name: "Loan & Debt", type: "income", icon: "HandCoins" },
  { name: "Transfer Fee", type: "expense", icon: "Send" },
  { name: "Savings", type: "expense", icon: "PiggyBank" },
  { name: "Savings", type: "income", icon: "PiggyBank" },
  { name: "Trading Fees", type: "expense", icon: "Receipt" },
];

/**
 * Heal category anomalies detectable from rows the caller just read:
 * seed defaults for empty users, insert missing system categories, and
 * run dedupe ONLY when duplicates or non-canonical names actually exist.
 * Steady state (complete, canonical categories): zero queries, zero
 * writes. Returns true when rows changed (caller should re-read).
 */
export async function ensureUserCategoriesSeeded(
  supabase: ServerSupabaseClient,
  userId: string,
  existing: Category[],
): Promise<boolean> {
  if (!userId) return false;

  if (!existing || existing.length === 0) {
    const toInsert = [
      ...DEFAULT_EXPENSE_CATEGORIES.map((c) => ({
        user_id: userId,
        name: c.name,
        type: c.type as TransactionType,
        icon: c.icon,
        is_default: true,
      })),
      ...DEFAULT_INCOME_CATEGORIES.map((c) => ({
        user_id: userId,
        name: c.name,
        type: c.type as TransactionType,
        icon: c.icon,
        is_default: true,
      })),
    ];

    await supabase.from("categories").insert(toInsert);
    return true;
  }

  // Ensure essential system categories exist for both expense and income
  const checkHasCategory = (name: string, type: "expense" | "income") =>
    existing.some(
      (c) =>
        c.type === type &&
        (c.name?.toLowerCase() === name.toLowerCase() ||
          getCanonicalCategoryName(c.name).toLowerCase() ===
            name.toLowerCase()),
    );

  const missingCategories = SYSTEM_CATEGORY_SEEDS.filter(
    (s) => !checkHasCategory(s.name, s.type),
  ).map((s) => ({
    user_id: userId,
    name: s.name,
    type: s.type as TransactionType,
    icon: s.icon,
    is_default: true,
  }));

  let changed = false;
  if (missingCategories.length > 0) {
    await supabase.from("categories").insert(missingCategories);
    changed = true;
  }

  // Anomaly check in memory — exactly the conditions under which
  // deduplicateCategoriesForUser would write: a duplicate canonical
  // group, or a singleton whose stored name is not its canonical name.
  const canonicalMap = new Map<string, Category[]>();
  for (const cat of existing) {
    const canonicalName = getCanonicalCategoryName(cat.name) || cat.name;
    const key = `${cat.type}_${canonicalName.toLowerCase()}`;
    const group = canonicalMap.get(key) ?? [];
    group.push(cat);
    canonicalMap.set(key, group);
  }
  let anomalous = false;
  for (const catList of canonicalMap.values()) {
    if (catList.length > 1) {
      anomalous = true;
      break;
    }
    const canonicalEnglishName =
      getCanonicalCategoryName(catList[0].name) || catList[0].name;
    if (catList[0].name !== canonicalEnglishName) {
      anomalous = true;
      break;
    }
  }

  if (anomalous) {
    await deduplicateCategoriesForUser(supabase, userId, existing);
    changed = true;
  }

  return changed;
}

export async function seedDefaultCategoriesForUser(
  supabase: ServerSupabaseClient,
  userId: string,
) {
  if (!userId) return;

  const { data: existingCategories } = await supabase
    .from("categories")
    .select("*")
    .eq("user_id", userId);

  await ensureUserCategoriesSeeded(
    supabase,
    userId,
    (existingCategories ?? []) as Category[],
  );
}
