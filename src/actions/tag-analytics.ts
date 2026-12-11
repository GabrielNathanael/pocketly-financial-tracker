"use server";

import { buildTransactionTags, normalizeTag } from "@/lib/tags/tag-utils";
import { getCachedAuthClient } from "@/lib/supabase/auth-cache";
import { instantToDateStringInTimeZone } from "@/lib/utils/date";
import { getUserTimeZone } from "@/lib/utils/timezone-server";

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
  category?: { name: string } | { name: string }[] | null;
}

const ANALYTICS_COLUMNS =
  "id, transaction_date, description, amount, currency, type, tags, category:categories(name)";

/** Escape user text for use inside a Postgres LIKE/ILIKE pattern. */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

/**
 * All rows for tag STATS aggregation. No category join: stats never read
 * category names, so the join previously transferred them for nothing.
 */
async function fetchRows(): Promise<AnalyticsRow[]> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return [];

  const { data, error } = await supabase
    .from("transactions")
    .select("id, transaction_date, description, amount, currency, type, tags")
    .eq("user_id", user.id)
    .order("transaction_date", { ascending: false });

  if (error || !data) return [];
  return data as unknown as AnalyticsRow[];
}

/**
 * Rows matching ONE tag, filtered in the database:
 * - explicit tags column via GIN-indexed `@>` containment, plus
 * - legacy hashtags embedded in description via ILIKE (necessary
 *   condition), merged/deduped and then verified exactly in JS with
 *   buildTransactionTags (removes ILIKE substring false positives).
 * Previously every tag selection transferred ALL of the user's
 * transactions to the serverless function and filtered in memory.
 */
async function fetchRowsForTag(tag: string): Promise<AnalyticsRow[]> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return [];

  const baseQuery = () =>
    supabase
      .from("transactions")
      .select(ANALYTICS_COLUMNS)
      .eq("user_id", user.id)
      .order("transaction_date", { ascending: false });

  const [byTagColumn, byDescription] = await Promise.all([
    baseQuery().contains("tags", [tag]),
    baseQuery().ilike("description", `%#${escapeLikePattern(tag)}%`),
  ]);

  const byId = new Map<string, AnalyticsRow>();
  for (const result of [byTagColumn, byDescription]) {
    if (result.error || !result.data) continue;
    for (const row of result.data as unknown as AnalyticsRow[]) {
      byId.set(row.id, row);
    }
  }

  return Array.from(byId.values())
    .filter((row) => buildTransactionTags(row.description, row.tags ?? []).includes(tag))
    .sort((a, b) => b.transaction_date.localeCompare(a.transaction_date));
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

  const matched = await fetchRowsForTag(tag);
  const timeZone = await getUserTimeZone();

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

    const month = instantToDateStringInTimeZone(row.transaction_date, timeZone).substring(0, 7);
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
    byCategory: Array.from(categoryMap.values()).sort(
      (a, b) => b.count - a.count || a.categoryName.localeCompare(b.categoryName),
    ),
    byMonth: Array.from(monthMap.values()).sort((a, b) => a.month.localeCompare(b.month)),
    transactions,
  };
}
