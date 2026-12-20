"use server";

import { z } from "zod";
import { getCachedAuthClient } from "@/lib/supabase/auth-cache";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import { resolveUserTimeZone } from "@/lib/utils/timezone-server";
import {
  diffDateStrings,
  getTodayDateStringInTimeZone,
  instantToDateStringInTimeZone,
} from "@/lib/utils/date";
import {
  getItemMyTotal,
  isPortionTransaction,
  normalizeStoredItems,
  parseItemsFromDescription,
  type TransactionItem,
} from "@/lib/utils/transaction-items";
import {
  computeTransactionItemsTotals,
  parseChargesFromDescription,
} from "@/lib/utils/transaction-charges";
import { normalizeTag } from "@/lib/tags/tag-utils";

/**
 * Server-side aggregation for the Spending by Group (need analysis) utility.
 *
 * The view used to fetch raw rows and do all matching/exclusion/averaging in
 * the browser. Everything except presentation now lives here, so the same
 * contract can be reused by an agent later. Every query is user-scoped via
 * `getCachedAuthClient` and bounded to 5000 rows like the other utility
 * analyses.
 *
 * Item exclusion keys are stable ids: `"<normalized name>#<occurrence>"`,
 * e.g. `"indomie#0"`, `"indomie#1"`. The occurrence index counts earlier
 * lines with the same normalized name, so reordering distinct lines never
 * un-matches an exclusion; only indistinguishable duplicates can shift.
 * Legacy positional keys (`"<index>:<name>"`) are still resolved on read.
 */

export interface NeedAnalysisInput {
  categoryIds: string[];
  keywords: string[];
  manualIds: string[];
  excludedIds: string[];
  excludedItems: Record<string, string[]>;
  /** yyyy-MM-dd, interpreted in the user's timezone. */
  startDate: string;
  /** yyyy-MM-dd, interpreted in the user's timezone. */
  endDate: string;
}

export interface NeedAnalysisLine {
  /** Stable item id: normalized name + occurrence index. */
  key: string;
  name: string;
  /** The user's portion of this line in the transaction currency. */
  myTotal: number;
}

export interface NeedAnalysisRow {
  tx: UtilityAnalysisTransaction;
  /** Local calendar day of the transaction in the user's timezone. */
  dateKey: string;
  lines: NeedAnalysisLine[];
  excludedKeys: string[];
  effective: number;
}

export interface NeedAnalysisCategoryStat {
  /** null = transactions without a category. */
  name: string | null;
  amount: number;
}

export interface NeedAnalysisCurrencyStat {
  currency: string;
  total: number;
  count: number;
  purchaseDays: number;
  avgPerDay: number;
  avgPerPurchaseDay: number;
  /** Sorted by amount, biggest first. */
  categories: NeedAnalysisCategoryStat[];
}

export interface NeedAnalysisResult {
  rows: NeedAnalysisRow[];
  excludedRows: NeedAnalysisRow[];
  stats: NeedAnalysisCurrencyStat[];
  elapsedDays: number;
  /** First day of the analysed window (real oldest ledger day for "all"). */
  windowStart: string;
  windowEnd: string;
  /** True when the ledger fetch hit the 5000-row cap. */
  truncated: boolean;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Range sentinel used by the view's "All" period. */
const ALL_HISTORY_START = "2000-01-01";
const ROW_LIMIT = 5000;

const inputSchema = z.object({
  categoryIds: z.array(z.string().max(100)).max(50).default([]),
  keywords: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  manualIds: z.array(z.string().max(100)).max(500).default([]),
  excludedIds: z.array(z.string().max(100)).max(1000).default([]),
  excludedItems: z
    .record(z.string(), z.array(z.string().max(300)).max(100))
    .default({}),
  startDate: z.string().regex(DATE_RE),
  endDate: z.string().regex(DATE_RE),
});

type ParsedInput = z.infer<typeof inputSchema>;

function linesOf(tx: UtilityAnalysisTransaction): TransactionItem[] {
  const stored = normalizeStoredItems(tx.items);
  return stored.length > 0 ? stored : parseItemsFromDescription(tx.description);
}

function normalizeItemName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

function buildLineKeys(lines: TransactionItem[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((item) => {
    const name = normalizeItemName(item.name);
    const occurrence = seen.get(name) ?? 0;
    seen.set(name, occurrence + 1);
    return `${name}#${occurrence}`;
  });
}

/**
 * Resolve stored exclusion keys against the current lines. New keys pass
 * through untouched; legacy `<index>:<name>` keys are matched by name first
 * (so they survive reordering), then by position.
 */
function resolveExcludedKeys(
  stored: string[],
  lines: TransactionItem[],
): string[] {
  if (stored.length === 0 || lines.length === 0) return [];
  const keys = buildLineKeys(lines);
  const valid = new Set(keys);
  const resolved = new Set<string>();
  for (const raw of stored) {
    if (!raw) continue;
    const legacy = /^(\d+):(.*)$/.exec(raw);
    if (legacy) {
      const index = Number(legacy[1]);
      const wanted = normalizeItemName(legacy[2]);
      const nameMatch = lines.findIndex(
        (line) => normalizeItemName(line.name) === wanted,
      );
      const target = nameMatch >= 0 ? nameMatch : index;
      if (target >= 0 && target < keys.length) resolved.add(keys[target]);
      continue;
    }
    if (valid.has(raw)) resolved.add(raw);
  }
  return [...resolved];
}

/**
 * Recorded spend minus the excluded lines, reconciled with bill-level
 * charges.
 *
 * `tx.amount` is the recorded spend and already includes charges (tax,
 * service, discount) that belong to no single line, while the excluded sum
 * only adds line portions (`getItemMyTotal` keeps shared lines at the user's
 * portion). The excluded portion is therefore scaled by
 * `amount / expectedTotal` (items + charges from the shared totals helper):
 * excluding every line also excludes the whole amount, charges included.
 * The result is clamped at 0 because rounding or a bill-level discount can
 * make the scaled share exceed the recorded amount - the difference is a
 * reconciliation residue, never extra spend.
 */
function effectiveAmountOf(
  tx: UtilityAnalysisTransaction,
  lines: TransactionItem[],
  excludedKeys: string[],
): number {
  const fullAmount = Number(tx.amount) || 0;
  if (excludedKeys.length === 0 || lines.length === 0) return fullAmount;

  const keys = buildLineKeys(lines);
  const excluded = new Set(excludedKeys);
  const excludedSum = lines.reduce(
    (sum, item, index) =>
      excluded.has(keys[index]) ? sum + getItemMyTotal(item, tx.currency) : sum,
    0,
  );
  if (!(excludedSum > 0)) return fullAmount;

  const totals = computeTransactionItemsTotals(
    lines,
    parseChargesFromDescription(tx.description),
    {
      currency: tx.currency,
      isPortion: isPortionTransaction(lines, tx.description),
    },
  );
  if (!(totals.expectedTotal > 0)) {
    return Math.max(0, fullAmount - excludedSum);
  }
  const excludedShare = (excludedSum / totals.expectedTotal) * fullAmount;
  return Math.max(0, fullAmount - excludedShare);
}

function matchesNeed(
  tx: UtilityAnalysisTransaction,
  input: ParsedInput,
): boolean {
  if (tx.category_id && input.categoryIds.includes(tx.category_id)) {
    return true;
  }
  if (input.manualIds.includes(tx.id)) return true;
  const description = (tx.description ?? "").toLowerCase();
  for (const keyword of input.keywords) {
    const trimmed = keyword.trim();
    if (!trimmed) continue;
    // Same rules as getUtilityExpenseTransactions: a valid #tag matches the
    // tags column, anything else is a case-insensitive description match.
    // SQL ilike treats % and _ as wildcards; here they match literally,
    // which is stricter (never matches unintended rows).
    const tag = trimmed.startsWith("#") ? normalizeTag(trimmed) : null;
    if (tag) {
      if ((tx.tags ?? []).includes(tag)) return true;
    } else if (description.includes(trimmed.toLowerCase())) {
      return true;
    }
  }
  return false;
}

function buildRow(
  tx: UtilityAnalysisTransaction,
  input: ParsedInput,
  timeZone: string,
): NeedAnalysisRow {
  const lines = linesOf(tx);
  const keys = buildLineKeys(lines);
  const excludedKeys = resolveExcludedKeys(
    input.excludedItems[tx.id] ?? [],
    lines,
  );
  return {
    tx,
    dateKey: instantToDateStringInTimeZone(tx.transaction_date, timeZone),
    lines: lines.map((item, index) => ({
      key: keys[index],
      name: item.name.trim() || "-",
      myTotal: getItemMyTotal(item, tx.currency),
    })),
    excludedKeys,
    effective: effectiveAmountOf(tx, lines, excludedKeys),
  };
}

export async function analyzeSpendingNeed(
  input: NeedAnalysisInput,
): Promise<NeedAnalysisResult> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new Error("Invalid need analysis input.");
  const def = parsed.data;

  const emptyResult = (start: string): NeedAnalysisResult => ({
    rows: [],
    excludedRows: [],
    stats: [],
    elapsedDays: 1,
    windowStart: start,
    windowEnd: start,
    truncated: false,
  });

  if (def.startDate > def.endDate) return emptyResult(def.startDate);
  // No matching rule means nothing can match (same early exit as
  // getUtilityExpenseTransactions), so skip the ledger fetch entirely.
  if (
    def.categoryIds.length === 0 &&
    def.keywords.length === 0 &&
    def.manualIds.length === 0
  ) {
    return emptyResult(def.startDate);
  }

  const { supabase, user } = await getCachedAuthClient();
  if (!user) return emptyResult(def.startDate);

  const timeZone = await resolveUserTimeZone({
    supabase: supabase as never,
    userId: user.id,
  });
  const todayKey = getTodayDateStringInTimeZone(timeZone);
  const effectiveEnd = def.endDate > todayKey ? todayKey : def.endDate;
  const allHistory = def.startDate <= ALL_HISTORY_START;

  const fetched = await getUtilityAnalysisTransactions({
    startDate: allHistory ? undefined : def.startDate,
    endDate: effectiveEnd,
    types: ["expense"],
    includeItems: true,
    includePayments: true,
    limit: ROW_LIMIT,
  });

  // Elapsed days of the "all" period come from the real oldest transaction of
  // the full ledger, not from the (possibly truncated) 5000-row fetch.
  let windowStart = def.startDate;
  if (allHistory) {
    const { data: oldest } = await supabase
      .from("transactions")
      .select("transaction_date")
      .eq("user_id", user.id)
      .order("transaction_date", { ascending: true })
      .limit(1)
      .maybeSingle();
    const oldestKey = oldest?.transaction_date
      ? instantToDateStringInTimeZone(oldest.transaction_date, timeZone)
      : null;
    windowStart =
      oldestKey && oldestKey <= effectiveEnd ? oldestKey : effectiveEnd;
  }
  const elapsedDays = Math.max(
    1,
    diffDateStrings(windowStart, effectiveEnd) + 1,
  );

  const matched = fetched.filter((tx) => matchesNeed(tx, def));
  const excludedSet = new Set(def.excludedIds);
  const rows: NeedAnalysisRow[] = [];
  const excludedRows: NeedAnalysisRow[] = [];
  for (const tx of matched) {
    const row = buildRow(tx, def, timeZone);
    if (excludedSet.has(tx.id)) {
      // Keep the resolved item keys for display; a transaction-level
      // exclusion always counts at its full amount.
      excludedRows.push({ ...row, effective: Number(tx.amount) || 0 });
    } else {
      rows.push(row);
    }
  }

  interface StatAccumulator {
    total: number;
    count: number;
    dates: Set<string>;
    byCategory: Map<string | null, number>;
  }
  const byCurrency = new Map<string, StatAccumulator>();
  for (const row of rows) {
    if (row.effective <= 0) continue;
    const entry =
      byCurrency.get(row.tx.currency) ??
      ({
        total: 0,
        count: 0,
        dates: new Set<string>(),
        byCategory: new Map<string | null, number>(),
      } satisfies StatAccumulator);
    entry.total += row.effective;
    entry.count += 1;
    entry.dates.add(row.dateKey);
    const categoryName = row.tx.category?.name ?? null;
    entry.byCategory.set(
      categoryName,
      (entry.byCategory.get(categoryName) ?? 0) + row.effective,
    );
    byCurrency.set(row.tx.currency, entry);
  }

  const stats: NeedAnalysisCurrencyStat[] = [...byCurrency.entries()]
    .map(([currency, entry]) => ({
      currency,
      total: entry.total,
      count: entry.count,
      purchaseDays: entry.dates.size,
      avgPerDay: entry.total / elapsedDays,
      avgPerPurchaseDay:
        entry.dates.size > 0 ? entry.total / entry.dates.size : 0,
      categories: [...entry.byCategory.entries()]
        .map(([name, amount]) => ({ name, amount }))
        .sort((a, b) => b.amount - a.amount),
    }))
    .sort((a, b) => {
      if (a.currency === "IDR") return -1;
      if (b.currency === "IDR") return 1;
      return a.currency.localeCompare(b.currency);
    });

  return {
    rows,
    excludedRows,
    stats,
    elapsedDays,
    windowStart,
    windowEnd: effectiveEnd,
    truncated: fetched.length >= ROW_LIMIT,
  };
}
