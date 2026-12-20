/**
 * Shared 50/30/20 budget-ratio classification and math.
 *
 * view: src/components/utilities/tools/budget-ratio-view.tsx (canonical copy
 *       of the bucket constants; this module now owns them)
 * tool: src/lib/pocky/ai/tools.server.ts -> runBudgetRatio (getBudgetRatio)
 *
 * Precedence: session override -> stored categories.bucket -> name default ->
 * unclassified. Income is excluded by category NAME (borrowed funds, savings
 * withdrawals, adjustments) through the shared classifier in
 * ./income-classification.ts before it feeds the denominator. Monthly amounts
 * scale the trailing 90-day window by 30.4375/90 (average days per month).
 *
 * Dependency-free so node:test can load it.
 */

export type BudgetBucket = "needs" | "wants" | "savingsDebt" | "excluded";

export const BUDGET_BUCKETS: readonly BudgetBucket[] = [
  "needs",
  "wants",
  "savingsDebt",
  "excluded",
];

/** The 50/30/20 targets, as percentages of income. */
export const BUDGET_RATIO_TARGETS = {
  needs: 50,
  wants: 30,
  savingsDebt: 20,
} as const;

/** Trailing window the analysis reads. */
export const BUDGET_WINDOW_DAYS = 90;

// 30.4375 = average days per month (365.25 / 12); monthly = 90d total * this.
export const BUDGET_MONTH_FACTOR = 30.4375 / BUDGET_WINDOW_DAYS;

export function normalizeBudgetCategoryName(
  name: string | null | undefined,
): string {
  return (name ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function buildBucketMap(
  bucket: BudgetBucket,
  names: string[],
): Record<string, BudgetBucket> {
  const map: Record<string, BudgetBucket> = {};
  for (const name of names) map[normalizeBudgetCategoryName(name)] = bucket;
  return map;
}

// Default buckets matched by category NAME (EN canonical names are what the
// default categories store; ID aliases cover localized/user-created names).
export const DEFAULT_CATEGORY_BUCKETS: Record<string, BudgetBucket> = {
  ...buildBucketMap("needs", [
    "Housing",
    "Housing & Utilities",
    "Tempat Tinggal",
    "Rumah & Tagihan",
    "Groceries",
    "Belanja & Kebutuhan",
    "Belanja Bulanan",
    "Bills & Utilities",
    "Tagihan & Utilitas",
    "Tagihan",
    "Transportation",
    "Transportasi & Bensin",
    "Transportasi",
    "Health & Medical",
    "Health & Wellness",
    "Kesehatan & Medis",
    "Kesehatan",
    "Education",
    "Pendidikan",
    "Family & Kids",
    "Keluarga & Anak",
    "Keluarga",
  ]),
  ...buildBucketMap("wants", [
    "Food & Drinks",
    "Makanan & Minuman",
    "Makanan",
    "Entertainment",
    "Hiburan & Rekreasi",
    "Hiburan",
    "Langganan & Digital",
    "Game",
    "Games",
    "Gim",
    "Shopping",
    "Belanja",
    "Travel",
    "Liburan",
    "Perjalanan",
    "Personal Care",
    "Perawatan Diri",
    "Giving",
    "Donasi & Amal",
    "Donasi",
  ]),
  ...buildBucketMap("savingsDebt", [
    "Savings",
    "Tabungan",
    "Investment",
    "Investasi",
    "Loan & Debt",
    "Pinjaman & Utang",
    "Pinjaman & Hutang",
    "Pinjaman",
    "Utang",
    "Hutang",
  ]),
  ...buildBucketMap("excluded", [
    "Discrepancy",
    "Selisih",
    "Transfer Fee",
    "Biaya Transfer",
    "Trading Fees",
    "Trading Fee",
    "Biaya Trading",
  ]),
};

// Income categories that are not real income (borrowed funds, savings
// withdrawals, adjustments) stay out of the denominator. The classifier is
// shared with the fixed-cost ratio; the alias keeps existing call sites.
export {
  isExcludedIncomeCategoryName as isExcludedIncomeName,
} from "./income-classification.ts";

export function isBudgetBucket(value: unknown): value is BudgetBucket {
  return (
    value === "needs" ||
    value === "wants" ||
    value === "savingsDebt" ||
    value === "excluded"
  );
}

/** DB stores "savings"; the analysis calls that bucket "savingsDebt". */
export function fromStoredBudgetBucket(
  value: string | null | undefined,
): BudgetBucket | null {
  if (value === "needs" || value === "wants" || value === "excluded") {
    return value;
  }
  if (value === "savings") return "savingsDebt";
  return null;
}

export function toStoredBudgetBucket(
  bucket: BudgetBucket | null,
): "needs" | "wants" | "savings" | "excluded" | null {
  if (bucket === null) return null;
  return bucket === "savingsDebt" ? "savings" : bucket;
}

/** 90-day window total -> monthly amount. */
export function monthlyFrom90DayWindow(total90d: number): number {
  return total90d * BUDGET_MONTH_FACTOR;
}

/** Percentage of average monthly income, rounded to one decimal. */
export function percentOfAverageIncome(
  monthlyAmount: number,
  avgMonthlyIncome: number,
): number | null {
  return avgMonthlyIncome > 0
    ? Math.round((monthlyAmount / avgMonthlyIncome) * 1000) / 10
    : null;
}

export interface BudgetClassificationInput {
  /** normalizeBudgetCategoryName(row category name). */
  normalizedName: string;
  /** transactions.category_id of the row (may be null). */
  categoryId: string | null;
  /** categories.bucket assignments, keyed by category id. */
  storedBuckets: Record<string, BudgetBucket>;
  /** normalized category name -> category id (categories table). */
  nameToId: Record<string, string>;
  /** Session-only overrides keyed by group key (view only). */
  sessionOverrides?: Record<string, BudgetBucket>;
  /** Direct override for one classification (takes precedence over the map). */
  sessionOverride?: BudgetBucket;
}

export interface BudgetClassification {
  bucket: BudgetBucket | null;
  /** True when only the name-default rule decided the bucket. */
  isDefault: boolean;
  /** Effective category id (row id or resolved by name). */
  categoryId: string | null;
  /** Group key: category id, `name:<normalized>`, or "__none__". */
  key: string;
}

/** Same precedence the Budget Ratio view applies to one expense row. */
export function resolveBudgetBucket(
  input: BudgetClassificationInput,
): BudgetClassification {
  const categoryId = input.categoryId ?? input.nameToId[input.normalizedName] ?? null;
  const key = categoryId ?? `name:${input.normalizedName}`;
  const sessionOverride =
    input.sessionOverride ?? input.sessionOverrides?.[key];
  const storedBucket = categoryId ? input.storedBuckets[categoryId] : undefined;
  const defaultBucket = DEFAULT_CATEGORY_BUCKETS[input.normalizedName];
  const bucket =
    sessionOverride ?? storedBucket ?? defaultBucket ?? null;
  return {
    bucket,
    isDefault:
      sessionOverride === undefined &&
      storedBucket === undefined &&
      defaultBucket !== undefined,
    categoryId,
    key,
  };
}
