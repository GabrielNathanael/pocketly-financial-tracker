"use server";

import { getCleanDescription } from "@/lib/utils/description";
import {
  normalizeStoredItems,
  parseItemsFromDescription,
} from "@/lib/utils/transaction-items";
import { getUtilityExpenseTransactions } from "@/actions/transactions";

export interface ItemSuggestion {
  label: string;
  count: number;
}

/**
 * Autocomplete candidates for the purchase-interval keyword box: words and
 * item names from recent expense descriptions containing the typed text
 * (e.g. typing "ber" suggests "beras"). Fetched on demand per keystroke
 * burst — never the whole ledger, and only the slim description/items
 * projection (previously 60 fully-enriched transactions per burst).
 */
export async function searchItemSuggestions(
  query: string,
): Promise<ItemSuggestion[]> {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];

  const txs = await getUtilityExpenseTransactions({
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
