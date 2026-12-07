"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { EnrichedBudget, Category } from "@/types/database";
import { budgetSchema } from "@/lib/validations/budget";
import { DEFAULT_CURRENCY, normalizeCurrencyCode, normalizeCurrencyCodeStrict } from "@/lib/constants/currencies";
import { getCanonicalCategoryName } from "@/lib/utils/category-i18n";
import {
  getLocalDateRangeBoundsUTC,
  getEndDateStringForPeriod,
} from "@/lib/utils/date";
import { getUserTimeZone } from "@/lib/utils/timezone-server";

// Categories that exist purely for operational/system bookkeeping (balance
// reconciliation, loan tracking, transfer fees, savings allocation) rather
// than representing real user spending. These should never be surfaced as
// budgetable categories — users shouldn't be nudged to "set a limit" on
// cash discrepancies or savings transfers.
const SYSTEM_ONLY_CATEGORIES = [
  "Discrepancy",
  "Loan & Debt",
  "Transfer Fee",
  "Savings",
  "Trading Fees", // generalized trading fee (legacy alias: Stamp Duty)
  "Stamp Duty",
];

export async function getBudgetsWithActuals(
  periodStartDate: string,
): Promise<EnrichedBudget[]> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return [];

  // 1. Get all expense categories
  const { data: categories } = await supabase
    .from("categories")
    .select("*")
    .eq("user_id", user.id)
    .eq("type", "expense")
    .order("name", { ascending: true });

  if (!categories || categories.length === 0) return [];

  // Exclude system-only categories (Discrepancy, Loan & Debt, Transfer Fee,
  // Savings) from ever being surfaced as budgetable — they're operational,
  // not user spending categories. `catMap` below intentionally still uses
  // the full `categories` list so that historical transactions filed under
  // these categories can still resolve their name/icon correctly elsewhere.
  const budgetableCategories = (categories as Category[]).filter(
    (c) => !SYSTEM_ONLY_CATEGORIES.includes(getCanonicalCategoryName(c.name)),
  );

  const catMap = new Map((categories as Category[]).map((c) => [c.id, c]));

  // 2. Get budgets for this period
  const { data: budgets } = await supabase
    .from("budgets")
    .select("*")
    .eq("user_id", user.id)
    .eq("period_start_date", periodStartDate);

  // 3. Get prior active budgets for auto-carryover if current period hasn't been set
  const { data: priorBudgets } = await supabase
    .from("budgets")
    .select("*")
    .eq("user_id", user.id)
    .lt("period_start_date", periodStartDate)
    .gt("amount", 0)
    .order("period_start_date", { ascending: false });

  // Map latest prior budget by `${categoryId}:${currency}`
  const latestPriorMap = new Map<string, (typeof priorBudgets extends Array<infer T> | null ? T : never)>();
  if (priorBudgets) {
    for (const pb of priorBudgets) {
      const cur = normalizeCurrencyCode(pb.currency);
      const key = `${pb.category_id}:${cur}`;
      if (!latestPriorMap.has(key)) {
        latestPriorMap.set(key, pb);
      }
    }
  }

  // 4. Get transactions for this month range
  const periodEndDate = getEndDateStringForPeriod(periodStartDate);
  const timeZone = await getUserTimeZone();
  const { startUtc: startDate, endUtcExclusive: endDate } =
    getLocalDateRangeBoundsUTC(periodStartDate, periodEndDate, timeZone);

  const { data: txs } = await supabase
    .from("transactions")
    .select("category_id, amount, currency, type")
    .eq("user_id", user.id)
    .eq("type", "expense")
    .gte("transaction_date", startDate)
    .lt("transaction_date", endDate);

  // Map actual spending per categoryId and currency: key = `${categoryId}:${currency}`
  const actualSpentMap = new Map<string, number>();
  if (txs) {
    for (const t of txs) {
      const cur = normalizeCurrencyCode(t.currency);
      const key = `${t.category_id}:${cur}`;
      const current = actualSpentMap.get(key) || 0;
      actualSpentMap.set(key, current + Number(t.amount));
    }
  }

  const result: EnrichedBudget[] = [];
  const processedKeys = new Set<string>();

  // A. Add explicit saved budgets for current period
  if (budgets) {
    for (const b of budgets) {
      const cat = catMap.get(b.category_id);
      if (!cat) continue;

      const cur = normalizeCurrencyCode(b.currency);
      const key = `${b.category_id}:${cur}`;
      processedKeys.add(key);

      result.push({
        id: b.id,
        user_id: user.id,
        category_id: b.category_id,
        amount: Number(b.amount) || 0,
        currency: cur,
        period_start_date: periodStartDate,
        created_at: b.created_at || new Date().toISOString(),
        category: cat,
        actual_spent: actualSpentMap.get(key) || 0,
      });
    }
  }

  // B. Auto-Carryover: For category & currency without explicit record in current period, inherit latest prior budget limit
  for (const [key, prior] of latestPriorMap.entries()) {
    if (!processedKeys.has(key)) {
      const cat = catMap.get(prior.category_id);
      if (!cat) continue;

      const cur = normalizeCurrencyCode(prior.currency);
      processedKeys.add(key);

      result.push({
        id: `carried-${prior.category_id}-${cur}`,
        user_id: user.id,
        category_id: prior.category_id,
        amount: Number(prior.amount) || 0,
        currency: cur,
        period_start_date: periodStartDate,
        created_at: prior.created_at || new Date().toISOString(),
        category: cat,
        actual_spent: actualSpentMap.get(key) || 0,
      });
    }
  }

  // C. For categories with spending in this month without any budget set yet
  // Note: only iterates `budgetableCategories` (system-only categories like
  // Discrepancy/Loan & Debt/Transfer Fee/Savings are excluded) so they never
  // get auto-generated as virtual budget cards.
  for (const cat of budgetableCategories) {
    for (const [key, spent] of actualSpentMap.entries()) {
      if (key.startsWith(`${cat.id}:`)) {
        if (!processedKeys.has(key)) {
          const cur = normalizeCurrencyCode(key.split(":")[1]);
          processedKeys.add(key);
          result.push({
            id: `virtual-${cat.id}-${cur}`,
            user_id: user.id,
            category_id: cat.id,
            amount: 0,
            currency: cur,
            period_start_date: periodStartDate,
            created_at: new Date().toISOString(),
            category: cat,
            actual_spent: spent,
          });
        }
      }
    }

    // Kartu virtual 0/0 (tanpa limit & tanpa pengeluaran) tidak dibuat
    // biar halaman Anggaran tidak penuh kartu kosong.
  }

  // Sort: Active budgets first, then alphabetical by category name
  return result.sort((a, b) => {
    if ((a.amount || 0) > 0 && (b.amount || 0) <= 0) return -1;
    if ((b.amount || 0) > 0 && (a.amount || 0) <= 0) return 1;
    const nameA = a.category?.name || "";
    const nameB = b.category?.name || "";
    return nameA.localeCompare(nameB);
  });
}

function mapBudgetCurrencyError(message: string) {
  if (/currencies|currency/i.test(message) && /foreign key|violat/i.test(message)) {
    return "Currency is not supported. Please choose a valid currency.";
  }
  return message;
}

export async function setBudget(input: {
  categoryId: string;
  amount: number;
  currency?: string;
  periodStartDate: string;
  budgetId?: string;
  confirmCurrencyChange?: boolean;
}) {
  const cur = input.currency
    ? normalizeCurrencyCodeStrict(input.currency)
    : DEFAULT_CURRENCY;
  if (input.currency && !cur) {
    return { error: "Invalid currency code." };
  }
  const validation = budgetSchema.safeParse({ ...input, currency: cur });
  if (!validation.success) {
    const firstIssue = validation.error.issues[0];
    return { error: firstIssue?.message || "Invalid input" };
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "Unauthorized" };
  }

  const parsed = validation.data;
  const normalizedCurrency = normalizeCurrencyCode(parsed.currency);

  // Validasi kepemilikan kategori dari client sebelum INSERT/UPDATE budget.
  const { data: ownedCategory } = await supabase
    .from("categories")
    .select("id")
    .eq("id", parsed.categoryId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!ownedCategory) {
    return { error: "Kategori tidak ditemukan" };
  }

  // Existing persisted budget update: allow currency change only with explicit confirmation.
  // Do NOT rescale amounts; numeric value stays the same and audit trigger captures old/new.
  if (input.budgetId && !input.budgetId.startsWith("virtual-") && !input.budgetId.startsWith("carried-")) {
    const { data: existingBudget, error: existingError } = await supabase
      .from("budgets")
      .select("id, currency, category_id, period_start_date")
      .eq("id", input.budgetId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (existingError) {
      return { error: existingError.message };
    }

    if (existingBudget) {
      const existingCurrency = normalizeCurrencyCode(existingBudget.currency);
      const isCurrencyChange = existingCurrency !== normalizedCurrency;

      if (isCurrencyChange && input.confirmCurrencyChange !== true) {
        return {
          error:
            "Currency change requires explicit confirmation. Changing currency will NOT convert amounts; the numeric value stays the same.",
        };
      }

      if (isCurrencyChange) {
        const { data: conflict, error: conflictError } = await supabase
          .from("budgets")
          .select("id")
          .eq("user_id", user.id)
          .eq("category_id", parsed.categoryId)
          .eq("currency", normalizedCurrency)
          .eq("period_start_date", parsed.periodStartDate)
          .neq("id", input.budgetId)
          .maybeSingle();

        if (conflictError) {
          return { error: conflictError.message };
        }
        if (conflict) {
          return {
            error:
              "A budget already exists for this category, period, and currency. Choose a different currency or edit the existing budget.",
          };
        }
      }

      const { data, error } = await supabase
        .from("budgets")
        .update({
          category_id: parsed.categoryId,
          amount: parsed.amount,
          currency: normalizedCurrency,
          period_start_date: parsed.periodStartDate,
        })
        .eq("id", input.budgetId)
        .eq("user_id", user.id)
        .select()
        .single();

      if (error) {
        return { error: mapBudgetCurrencyError(error.message) };
      }

      revalidatePath("/budget");
      revalidatePath("/");
      return { data };
    }
  }

  const { data, error } = await supabase
    .from("budgets")
    .upsert(
      {
        user_id: user.id,
        category_id: parsed.categoryId,
        amount: parsed.amount,
        currency: normalizedCurrency,
        period_start_date: parsed.periodStartDate,
      },
      { onConflict: "user_id, category_id, currency, period_start_date" },
    )
    .select()
    .single();

  if (error) {
    return { error: mapBudgetCurrencyError(error.message) };
  }

  revalidatePath("/budget");
  revalidatePath("/");
  return { data };
}

export async function deleteBudget(budgetId: string) {
  if (budgetId.startsWith("virtual-") || budgetId.startsWith("carried-")) {
    return { success: true };
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "Unauthorized" };
  }

  const { error } = await supabase
    .from("budgets")
    .delete()
    .eq("id", budgetId)
    .eq("user_id", user.id);

  if (error) {
    return { error: error.message };
  }

  revalidatePath("/budget");
  revalidatePath("/");
  return { success: true };
}

export interface CategoryHistoryItem {
  periodStart: string;
  periodLabel: string;
  budgetAmount: number;
  actualSpent: number;
  currency: string;
}

export async function getCategoryBudgetHistory(
  categoryId: string,
  currency: string = DEFAULT_CURRENCY,
  monthsCount: number = 6,
): Promise<CategoryHistoryItem[]> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return [];

  const normalizedCurrency = normalizeCurrencyCode(currency);
  const history: CategoryHistoryItem[] = [];
  const { getPreviousMonths } = await import("@/lib/utils/date");
  const timeZone = await getUserTimeZone();
  const months = getPreviousMonths(monthsCount, "id", timeZone);

  for (const m of months) {
    // 1. Budget for specified currency (with fallback to latest prior for accurate historical graph)
    let { data: budget } = await supabase
      .from("budgets")
      .select("amount")
      .eq("user_id", user.id)
      .eq("category_id", categoryId)
      .eq("currency", normalizedCurrency)
      .eq("period_start_date", m.periodStart)
      .maybeSingle();

    if (!budget) {
      // Check prior
      const { data: pb } = await supabase
        .from("budgets")
        .select("amount")
        .eq("user_id", user.id)
        .eq("category_id", categoryId)
        .eq("currency", normalizedCurrency)
        .lt("period_start_date", m.periodStart)
        .gt("amount", 0)
        .order("period_start_date", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (pb) budget = pb;
    }

    // 2. Spending for specified currency
    const periodEnd = getEndDateStringForPeriod(m.periodStart);
    const { startUtc: startDate, endUtcExclusive: endDate } =
      getLocalDateRangeBoundsUTC(m.periodStart, periodEnd, timeZone);

    const { data: txs } = await supabase
      .from("transactions")
      .select("amount")
      .eq("user_id", user.id)
      .eq("category_id", categoryId)
      .eq("currency", normalizedCurrency)
      .eq("type", "expense")
      .gte("transaction_date", startDate)
      .lt("transaction_date", endDate);

    const spent = (txs || []).reduce(
      (acc: number, t) => acc + Number(t.amount),
      0,
    );

    history.push({
      periodStart: m.periodStart,
      periodLabel: m.label,
      budgetAmount: budget ? Number(budget.amount) : 0,
      actualSpent: spent,
      currency: normalizedCurrency,
    });
  }

  return history;
}
