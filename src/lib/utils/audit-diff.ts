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

/** One leg of a split payment as stored in audit snapshots (snake_case) or passed by callers (camelCase). */
export interface TransactionSplitSnapshot {
  accountId?: string;
  account_id?: string;
  accountName?: string;
  account_name?: string;
  amount?: number | string;
  currency?: string;
}

export interface TransactionSplitDiffEntry {
  accountId: string;
  kind: "added" | "removed" | "changed";
  fromAmount?: number;
  toAmount?: number;
  currency?: string;
}

function splitAccountId(s: TransactionSplitSnapshot): string {
  return s.accountId ?? s.account_id ?? "";
}

function splitAmount(s: TransactionSplitSnapshot): number {
  if (typeof s.amount === "number" && Number.isFinite(s.amount)) return s.amount;
  if (typeof s.amount === "string" && s.amount.trim() !== "") {
    const n = Number(s.amount);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

/**
 * Per-account diff of split-payment legs between two audit snapshots.
 * Callers synthesize a single leg from parent fields for legacy snapshots
 * without a `splits` key; this helper only compares what it is given.
 * Order-insensitive: legs are matched by account id, and a leg is
 * unchanged when both amount and currency match (numeric formatting,
 * e.g. "1000" vs 1000, does not count as a change).
 *
 * Entry order: changed/removed in old-leg order, then added in new-leg
 * order. Duplicate account ids (should not occur — legs are unique per
 * account) keep the first occurrence.
 */
export function diffTransactionSplits(
  oldSplits: TransactionSplitSnapshot[],
  newSplits: TransactionSplitSnapshot[],
): TransactionSplitDiffEntry[] {
  const byId = (list: TransactionSplitSnapshot[]) => {
    const map = new Map<string, TransactionSplitSnapshot>();
    for (const s of list) {
      const id = splitAccountId(s);
      if (id && !map.has(id)) map.set(id, s);
    }
    return map;
  };
  const oldById = byId(oldSplits);
  const newById = byId(newSplits);
  const out: TransactionSplitDiffEntry[] = [];

  for (const [accountId, oldLeg] of oldById) {
    const oldAmount = splitAmount(oldLeg);
    const newLeg = newById.get(accountId);
    if (!newLeg) {
      out.push({
        accountId,
        kind: "removed",
        fromAmount: oldAmount,
        currency: oldLeg.currency,
      });
      continue;
    }
    const newAmount = splitAmount(newLeg);
    const currencyChanged =
      (oldLeg.currency ?? "") !== (newLeg.currency ?? "");
    if (oldAmount !== newAmount || currencyChanged) {
      out.push({
        accountId,
        kind: "changed",
        fromAmount: oldAmount,
        toAmount: newAmount,
        currency: newLeg.currency ?? oldLeg.currency,
      });
    }
  }

  for (const [accountId, newLeg] of newById) {
    if (!oldById.has(accountId)) {
      out.push({
        accountId,
        kind: "added",
        toAmount: splitAmount(newLeg),
        currency: newLeg.currency,
      });
    }
  }

  return out;
}
