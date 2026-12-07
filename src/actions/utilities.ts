"use server";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { EnrichedTransaction } from "@/types/database";
import { getLocalDateRangeBoundsUTC } from "@/lib/utils/date";
import { getUserTimeZone } from "@/lib/utils/timezone-server";
import { getCleanDescription } from "@/lib/utils/description";
import {
  normalizeStoredItems,
  parseItemsFromDescription,
} from "@/lib/utils/transaction-items";
import { getTransactions } from "@/actions/transactions";

/**
 * Fetch specific transactions by id (used by the need-analysis manual-add
 * flow so the page never has to download the whole ledger up front).
 * Optional local-date range bounds match getTransactions semantics.
 */
export async function getTransactionsByIds(
  ids: string[],
  startDate?: string,
  endDate?: string,
): Promise<EnrichedTransaction[]> {
  const cleanIds = ids.filter(Boolean);
  if (cleanIds.length === 0) return [];

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  let query = supabase
    .from("transactions")
    .select(`
      *,
      account:accounts(*),
      category:categories(*)
    `)
    .eq("user_id", user.id)
    .in("id", cleanIds);

  if (startDate || endDate) {
    const timeZone = await getUserTimeZone();
    if (startDate && endDate) {
      const { startUtc, endUtcExclusive } = getLocalDateRangeBoundsUTC(
        startDate,
        endDate,
        timeZone,
      );
      query = query.gte("transaction_date", startUtc).lt("transaction_date", endUtcExclusive);
    } else if (startDate) {
      const { startUtc } = getLocalDateRangeBoundsUTC(startDate, startDate, timeZone);
      query = query.gte("transaction_date", startUtc);
    } else if (endDate) {
      const { endUtcExclusive } = getLocalDateRangeBoundsUTC(endDate, endDate, timeZone);
      query = query.lt("transaction_date", endUtcExclusive);
    }
  }

  const { data, error } = await query.order("transaction_date", {
    ascending: false,
  });
  if (error) {
    console.error("Error fetching transactions by ids:", error);
    return [];
  }
  return (data as unknown as EnrichedTransaction[]) || [];
}

export interface ItemSuggestion {
  label: string;
  count: number;
}

/**
 * Autocomplete candidates for the purchase-interval keyword box: words and
 * item names from recent expense descriptions containing the typed text
 * (e.g. typing "ber" suggests "beras"). Fetched on demand per keystroke
 * burst â€” never the whole ledger.
 */
export async function searchItemSuggestions(
  query: string,
): Promise<ItemSuggestion[]> {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];

  const txs = await getTransactions({
    type: "expense",
    search: q,
    sort: "date_desc",
    limit: 60,
  });

  const counts = new Map<string, number>();
  const bump = (label: string) => {
    const clean = label.trim().toLowerCase();
    if (clean.length < 3 || !clean.includes(q)) return;
    counts.set(clean, (counts.get(clean) ?? 0) + 1);
  };

  txs.forEach((tx) => {
    // Whole item names first (more specific suggestions like "beras 5kg").
    const stored = normalizeStoredItems(tx.items);
    const items =
      stored.length > 0 ? stored : parseItemsFromDescription(tx.description);
    items.forEach((item) => bump(item.name));

    // Then individual words from the clean description.
    const desc = (getCleanDescription(tx.description) ?? "").toLowerCase();
    desc
      .split(/[^a-z0-9]+/)
      .forEach((word) => {
        if (word.length >= 3 && word.includes(q)) bump(word);
      });
  });

  return Array.from(counts.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.length - b.label.length)
    .slice(0, 8);
}
