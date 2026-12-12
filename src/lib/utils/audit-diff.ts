import type { TransactionItem } from "@/lib/utils/transaction-items";

/**
 * Pure multiset diff helpers for audit-log humanization.
 * Kept dependency-free (type-only import, erased at runtime) so the
 * node:test harness can load this file directly — see tests/.
 */

/** Entries present in `oldList` but not (as many times) in `newList`, and vice versa. Order preserved. */
export function diffStringList(
  oldList: string[],
  newList: string[],
): { removed: string[]; added: string[] } {
  const unmatched = (from: string[], against: string[]): string[] => {
    const counts = new Map<string, number>();
    for (const v of against) counts.set(v, (counts.get(v) ?? 0) + 1);
    const out: string[] = [];
    for (const v of from) {
      const c = counts.get(v) ?? 0;
      if (c > 0) counts.set(v, c - 1);
      else out.push(v);
    }
    return out;
  };
  return {
    removed: unmatched(oldList, newList),
    added: unmatched(newList, oldList),
  };
}

function normItemNum(v?: string): string {
  if (v == null || v.trim() === "") return "";
  const n = parseFloat(v);
  return Number.isFinite(n) ? String(n) : v.trim();
}

function itemKey(item: TransactionItem): string {
  return JSON.stringify([
    item.name.trim(),
    normItemNum(item.quantity),
    normItemNum(item.price),
    normItemNum(item.subtotal),
    normItemNum(item.shareCount),
    normItemNum(item.mySubtotal),
  ]);
}

/**
 * Rows of a transaction-items list that actually changed between two
 * versions, matched as a multiset by full row content (name, qty, price,
 * subtotal, share info) so reordering, deleting, or inserting a middle
 * row never makes untouched neighbours look changed.
 *
 * `from` = old version of every modified row + every removed row.
 * `to`   = new version of every modified row + every added row.
 * Unchanged rows appear in neither list, regardless of position.
 */
export function diffTransactionItems(
  oldItems: TransactionItem[],
  newItems: TransactionItem[],
): { from: TransactionItem[]; to: TransactionItem[] } {
  const availableOld = new Map<string, number[]>();
  oldItems.forEach((item, idx) => {
    const key = itemKey(item);
    const queue = availableOld.get(key);
    if (queue) queue.push(idx);
    else availableOld.set(key, [idx]);
  });

  const matchedOld = new Set<number>();
  const matchedNew = new Set<number>();
  newItems.forEach((item, idx) => {
    const queue = availableOld.get(itemKey(item));
    if (queue && queue.length > 0) {
      matchedOld.add(queue.shift()!);
      matchedNew.add(idx);
    }
  });

  return {
    from: oldItems.filter((_, idx) => !matchedOld.has(idx)),
    to: newItems.filter((_, idx) => !matchedNew.has(idx)),
  };
}
