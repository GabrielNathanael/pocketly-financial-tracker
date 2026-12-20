/**
 * Shared Data Health summarizer.
 *
 * The Utilities view and the Pocky `getDataHealth` tool classify each
 * transaction first (tags/description/items) and then must agree on the
 * counts, the unique problem count and the tidy score. This module owns that
 * second step so the two can never drift; it is dependency-free for node:test.
 */

/** Minimal item shape: TransactionItem satisfies it (price/quantity are strings). */
export interface DataHealthItem {
  name?: string | null;
  price?: string | number | null;
  quantity?: string | number | null;
}

/**
 * An item is incomplete when its name is blank or price/quantity is not a
 * positive finite number. Shared by the Data Health view and getDataHealth.
 */
export function hasIncompleteItem(items: readonly DataHealthItem[]): boolean {
  return items.some((item) => {
    if (!item.name || !item.name.trim()) return true;
    const price = parseFloat(String(item.price ?? ""));
    if (!Number.isFinite(price) || price <= 0) return true;
    const quantity = parseFloat(String(item.quantity ?? ""));
    if (!Number.isFinite(quantity) || quantity <= 0) return true;
    return false;
  });
}

export interface DataHealthFlags {
  /** Transaction id (one row per scanned transaction). */
  id: string;
  /** No tags attached. */
  noTags: boolean;
  /** Clean description is empty. */
  emptyDescription: boolean;
  /** At least one stored/parsed item is incomplete. */
  incompleteItems: boolean;
}

export interface DataHealthSummary {
  scanned: number;
  /** Unique transactions with at least one problem. */
  problemCount: number;
  /** Rounded percentage of tidy transactions (100 when nothing was scanned). */
  tidyPct: number;
  /** Per-check counts: one transaction can appear in several issues. */
  issues: { noTags: number; emptyDescription: number; incompleteItems: number };
}

export function summarizeDataHealth(
  rows: readonly DataHealthFlags[],
): DataHealthSummary {
  const problemIds = new Set<string>();
  const issues = { noTags: 0, emptyDescription: 0, incompleteItems: 0 };
  for (const row of rows) {
    if (row.noTags) issues.noTags += 1;
    if (row.emptyDescription) issues.emptyDescription += 1;
    if (row.incompleteItems) issues.incompleteItems += 1;
    if (row.noTags || row.emptyDescription || row.incompleteItems) {
      problemIds.add(row.id);
    }
  }
  const scanned = rows.length;
  const problemCount = problemIds.size;
  return {
    scanned,
    problemCount,
    tidyPct:
      scanned > 0 ? Math.round(((scanned - problemCount) / scanned) * 100) : 100,
    issues,
  };
}
