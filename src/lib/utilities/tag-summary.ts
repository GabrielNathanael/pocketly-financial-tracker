/**
 * Tag-summary aggregation exposed to Pocky.
 *
 * view: none - the Tags UI has its own analytics filters, so this is a
 *       TOOL-ONLY formula (pinned as such in pocky-parity tests).
 * tool: src/lib/pocky/ai/tools.server.ts -> runTagSummary (getTagSummary)
 *
 * The caller normalizes currencies and applies display rounding/limits; this
 * module owns the counting, the untagged-expense counter and the ordering.
 * Dependency-free so node:test can load it.
 */

export interface TagSummaryRow {
  tags: string[] | null;
  type: string;
  amount: number;
  currency: string;
}

export interface TagAggregate {
  tag: string;
  /** One per tagged transaction (a transaction with 3 tags counts 3 times). */
  count: number;
  /** Expense amounts per currency, largest absolute first (never summed). */
  byCurrency: Array<{ currency: string; amount: number }>;
}

export interface TagSummaryAggregate {
  /** Count desc, then tag name asc. */
  tags: TagAggregate[];
  /** Expense transactions with no tags at all. */
  untaggedExpenseCount: number;
}

export function summarizeTagRows(
  rows: readonly TagSummaryRow[],
): TagSummaryAggregate {
  const tags = new Map<string, { count: number; amounts: Map<string, number> }>();
  let untaggedExpenseCount = 0;
  for (const row of rows) {
    const list = Array.isArray(row.tags) ? row.tags : [];
    if (list.length === 0 && row.type === "expense") untaggedExpenseCount += 1;
    const amount = Math.abs(Number(row.amount) || 0);
    for (const tag of list) {
      const aggregate = tags.get(tag) ?? { count: 0, amounts: new Map<string, number>() };
      aggregate.count += 1;
      if (row.type === "expense") {
        aggregate.amounts.set(
          row.currency,
          (aggregate.amounts.get(row.currency) ?? 0) + amount,
        );
      }
      tags.set(tag, aggregate);
    }
  }

  return {
    untaggedExpenseCount,
    tags: Array.from(tags, ([tag, aggregate]) => ({
      tag,
      count: aggregate.count,
      byCurrency: Array.from(aggregate.amounts, ([currency, amount]) => ({
        currency,
        amount,
      })).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)),
    })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)),
  };
}
