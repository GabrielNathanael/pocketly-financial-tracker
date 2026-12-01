"use server";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { buildTransactionTags, normalizeTag } from "@/lib/tags/tag-utils";

export interface TagCurrencyTotals {
  income: number;
  expense: number;
}

export interface TagStat {
  tag: string;
  count: number;
  totalsByCurrency: Record<string, TagCurrencyTotals>;
  lastUsed: string;
}

export interface TagCategorySlice {
  categoryId: string | null;
  categoryName: string;
  count: number;
  totalsByCurrency: Record<string, number>;
}

export interface TagMonthPoint {
  month: string;
  income: number;
  expense: number;
  currency: string;
}

export interface TagAnalyticsTransaction {
  id: string;
  date: string;
  description: string;
  amount: number;
  currency: string;
  type: "income" | "expense";
  categoryName: string;
}

export interface TagAnalytics {
  tag: string;
  count: number;
  totalsByCurrency: Record<string, TagCurrencyTotals>;
  byCategory: TagCategorySlice[];
  byMonth: TagMonthPoint[];
  recent: TagAnalyticsTransaction[];
  transactions: TagAnalyticsTransaction[];
}

interface AnalyticsRow {
  id: string;
  transaction_date: string;
  description: string | null;
  amount: number;
  currency: string;
  type: string;
  tags: string[] | null;
  category: { name: string } | { name: string }[] | null;
}

async function fetchRows(): Promise<AnalyticsRow[]> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const { data, error } = await supabase
    .from("transactions")
    .select(
      "id, transaction_date, description, amount, currency, type, tags, category:categories(name)",
    )
    .eq("user_id", user.id)
    .order("transaction_date", { ascending: false });

  if (error || !data) return [];
  return data as unknown as AnalyticsRow[];
}

function categoryName(row: AnalyticsRow): string {
  const category = row.category;
  if (Array.isArray(category)) return category[0]?.name ?? "—";
  return category?.name ?? "—";
}

function addTotals(
  target: Record<string, TagCurrencyTotals>,
  currency: string,
  type: string,
  amount: number,
) {
  if (!target[currency]) target[currency] = { income: 0, expense: 0 };
  if (type === "income") target[currency].income += amount;
  else target[currency].expense += amount;
}

/** Ringkasan semua tag: jumlah transaksi, total per mata uang, terakhir dipakai. */
export async function getTagStats(): Promise<TagStat[]> {
  const rows = await fetchRows();
  const stats = new Map<string, TagStat>();

  for (const row of rows) {
    const tags = buildTransactionTags(row.description, row.tags ?? []);
    for (const tag of tags) {
      if (!stats.has(tag)) {
        stats.set(tag, {
          tag,
          count: 0,
          totalsByCurrency: {},
          lastUsed: row.transaction_date,
        });
      }
      const stat = stats.get(tag)!;
      stat.count += 1;
      addTotals(stat.totalsByCurrency, row.currency, row.type, Number(row.amount) || 0);
      if (row.transaction_date > stat.lastUsed) stat.lastUsed = row.transaction_date;
    }
  }

  return Array.from(stats.values()).sort((a, b) => b.count - a.count);
}

/** Analisis mendalam untuk satu tag (breakdown kategori + tren bulanan). */
export async function getTagAnalytics(rawTag: string): Promise<TagAnalytics | null> {
  const tag = normalizeTag(rawTag);
  if (!tag) return null;

  const rows = await fetchRows();
  const matched = rows.filter((row) =>
    buildTransactionTags(row.description, row.tags ?? []).includes(tag),
  );

  const totalsByCurrency: Record<string, TagCurrencyTotals> = {};
  const categoryMap = new Map<string, TagCategorySlice>();
  const monthMap = new Map<string, TagMonthPoint>();

  for (const row of matched) {
    const amount = Number(row.amount) || 0;
    addTotals(totalsByCurrency, row.currency, row.type, amount);

    const categoryKey = categoryName(row);
    if (!categoryMap.has(categoryKey)) {
      categoryMap.set(categoryKey, {
        categoryId: null,
        categoryName: categoryKey,
        count: 0,
        totalsByCurrency: {},
      });
    }
    const slice = categoryMap.get(categoryKey)!;
    slice.count += 1;
    if (!slice.totalsByCurrency[row.currency]) {
      slice.totalsByCurrency[row.currency] = 0;
    }
    slice.totalsByCurrency[row.currency] += amount;

    const month = String(row.transaction_date).substring(0, 7);
    const monthKey = `${month}|${row.currency}`;
    if (!monthMap.has(monthKey)) {
      monthMap.set(monthKey, {
        month,
        income: 0,
        expense: 0,
        currency: row.currency,
      });
    }
    const point = monthMap.get(monthKey)!;
    if (row.type === "income") point.income += amount;
    else point.expense += amount;
  }

  const transactions = matched.map((row) => ({
    id: row.id,
    date: row.transaction_date,
    description: row.description ?? "",
    amount: Number(row.amount) || 0,
    currency: row.currency,
    type: row.type as "income" | "expense",
    categoryName: categoryName(row),
  }));

  return {
    tag,
    count: matched.length,
    totalsByCurrency,
    byCategory: Array.from(categoryMap.values()).sort((a, b) => {
      const aTotal = Object.values(a.totalsByCurrency).reduce((s, n) => s + n, 0);
      const bTotal = Object.values(b.totalsByCurrency).reduce((s, n) => s + n, 0);
      return bTotal - aTotal;
    }),
    byMonth: Array.from(monthMap.values()).sort((a, b) => a.month.localeCompare(b.month)),
    recent: transactions.slice(0, 20),
    transactions,
  };
}
