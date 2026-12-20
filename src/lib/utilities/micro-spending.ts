/**
 * Shared micro-spending aggregation.
 *
 * view: src/components/utilities/tools/micro-spending-view.tsx (computeMicroResult)
 * tool: src/lib/pocky/ai/tools.server.ts -> runMicroSpending (getMicroSpending)
 *
 * The denominator sums every valid expense per currency BEFORE threshold
 * filtering; a row is micro when its amount is <= the threshold (the boundary
 * is inclusive). Groups are ranked within one currency only - a pooled sort
 * would let the largest denomination fill every slot. The view's 0.5x-4x
 * multiplier is a parameter, not part of this module.
 *
 * Dependency-free so node:test can load it: callers pass the currency minor
 * unit and the already-clean description text.
 */

export const MICRO_THRESHOLD_WHOLE_CURRENCY = 25_000;
export const MICRO_THRESHOLD_FRACTIONAL_CURRENCY = 5;

/** Fixed threshold rule: currencies with no minor unit use 25k, others 5. */
export function microThresholdForMinorUnit(minorUnit: number): number {
  return minorUnit === 0
    ? MICRO_THRESHOLD_WHOLE_CURRENCY
    : MICRO_THRESHOLD_FRACTIONAL_CURRENCY;
}

export function normalizeMerchantName(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Most repeated non-empty value; first seen wins ties. */
export function mostFrequentName(values: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed) continue;
    counts.set(trimmed, (counts.get(trimmed) ?? 0) + 1);
  }
  let best = "";
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

export interface MicroSpendingRow {
  /** Local calendar day key, or null when the instant is invalid. */
  dateKey: string | null;
  amount: number;
  currency: string;
  categoryName?: string | null;
  /** Clean description text (getCleanDescription applied by the caller). */
  merchantText?: string | null;
}

export interface MicroGroup {
  key: string;
  name: string;
  currency: string;
  total: number;
  count: number;
}

export interface MicroCurrencySummary {
  currency: string;
  /** Effective threshold for this run (base threshold × multiplier). */
  threshold: number;
  /** Sum of micro expenses. */
  total: number;
  /** Number of micro expenses. */
  count: number;
  /** Sum of every valid expense (denominator). */
  totalSpend: number;
  /** Number of every valid expense (denominator). */
  totalCount: number;
  /** Rounded to one decimal; null when there is no spend. */
  shareOfSpendPct: number | null;
}

export interface MicroSpendingResult {
  /** Ranked top-N per currency, flattened in currency order. */
  categories: MicroGroup[];
  merchants: MicroGroup[];
  /** Only currencies that have at least one micro expense. */
  summaries: MicroCurrencySummary[];
  /** Every currency with a valid expense (denominator seen). */
  currencies: string[];
}

export interface MicroSpendingOptions {
  /** View-only threshold multiplier (default 1). */
  multiplier?: number;
  /** Minor unit of the currency (0 for IDR, 2 for USD/SGD). */
  minorUnitOf: (currency: string) => number;
  /** Top-N groups per currency (default 10). */
  perCurrencyLimit?: number;
}

function compareGroups(a: MicroGroup, b: MicroGroup): number {
  return (
    b.total - a.total ||
    b.count - a.count ||
    a.name.localeCompare(b.name)
  );
}

/** Top-N within each currency, flattened by currency (view order). */
function takeTopPerCurrency(groups: MicroGroup[], perCurrency: number): MicroGroup[] {
  const byCurrency = new Map<string, MicroGroup[]>();
  for (const group of groups) {
    const list = byCurrency.get(group.currency) ?? [];
    list.push(group);
    byCurrency.set(group.currency, list);
  }
  const ranked: MicroGroup[] = [];
  for (const currency of [...byCurrency.keys()].sort()) {
    ranked.push(...(byCurrency.get(currency) ?? []).sort(compareGroups).slice(0, perCurrency));
  }
  return ranked;
}

export function computeMicroSpending(
  rows: readonly MicroSpendingRow[],
  options: MicroSpendingOptions,
): MicroSpendingResult {
  const multiplier =
    Number.isFinite(options.multiplier) && (options.multiplier ?? 0) > 0
      ? (options.multiplier as number)
      : 1;
  const perCurrencyLimit = options.perCurrencyLimit ?? 10;

  interface MerchantGroup extends MicroGroup {
    names: string[];
    merchantKey: string;
  }

  const categoryMap = new Map<string, MicroGroup>();
  const merchantMap = new Map<string, MerchantGroup>();
  const summaryMap = new Map<string, { currency: string; total: number; count: number }>();
  const denominatorMap = new Map<string, { total: number; count: number }>();

  for (const row of rows) {
    if (!row.dateKey) continue;
    const amount = Number(row.amount);
    if (!Number.isFinite(amount) || !(amount > 0)) continue;
    const currency = row.currency;
    const threshold =
      microThresholdForMinorUnit(options.minorUnitOf(currency)) * multiplier;

    const denominator = denominatorMap.get(currency) ?? { total: 0, count: 0 };
    denominator.total += amount;
    denominator.count += 1;
    denominatorMap.set(currency, denominator);

    if (amount > threshold) continue;

    const summary = summaryMap.get(currency) ?? { currency, total: 0, count: 0 };
    summary.total += amount;
    summary.count += 1;
    summaryMap.set(currency, summary);

    const categoryName = row.categoryName?.trim() || "-";
    const categoryKey = `${currency}|${categoryName.toLowerCase()}`;
    const category = categoryMap.get(categoryKey) ?? {
      key: categoryKey,
      name: categoryName,
      currency,
      total: 0,
      count: 0,
    };
    category.total += amount;
    category.count += 1;
    categoryMap.set(categoryKey, category);

    const cleaned = row.merchantText ?? "";
    const merchantKey = normalizeMerchantName(cleaned);
    const merchantMapKey = `${currency}|${merchantKey}`;
    const merchant = merchantMap.get(merchantMapKey) ?? {
      key: merchantMapKey,
      name: merchantKey || "-",
      currency,
      total: 0,
      count: 0,
      names: [],
      merchantKey,
    };
    if (cleaned.trim()) merchant.names.push(cleaned);
    merchant.total += amount;
    merchant.count += 1;
    merchantMap.set(merchantMapKey, merchant);
  }

  const summaries: MicroCurrencySummary[] = [...summaryMap.values()]
    .map((summary) => {
      const denominator = denominatorMap.get(summary.currency);
      const totalSpend = denominator?.total ?? 0;
      return {
        currency: summary.currency,
        threshold: microThresholdForMinorUnit(options.minorUnitOf(summary.currency)) * multiplier,
        total: summary.total,
        count: summary.count,
        totalSpend,
        totalCount: denominator?.count ?? 0,
        shareOfSpendPct:
          totalSpend > 0 ? Math.round((summary.total / totalSpend) * 1000) / 10 : null,
      };
    })
    .sort((a, b) => a.currency.localeCompare(b.currency));

  return {
    categories: takeTopPerCurrency([...categoryMap.values()], perCurrencyLimit),
    merchants: takeTopPerCurrency(
      [...merchantMap.values()].map((merchant) => ({
        key: merchant.key,
        name: mostFrequentName(merchant.names) || merchant.merchantKey || "-",
        currency: merchant.currency,
        total: merchant.total,
        count: merchant.count,
      })),
      perCurrencyLimit,
    ),
    summaries,
    currencies: [...denominatorMap.keys()].sort(),
  };
}
