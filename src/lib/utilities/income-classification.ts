/**
 * Shared income classification for the ratio analyses.
 *
 * users: src/lib/utilities/budget-ratio.ts (50/30/20)
 *        src/lib/utilities/fixed-cost-ratio.ts (fixed cost vs income)
 *
 * Loan/debt proceeds, savings transfers and balance corrections are money
 * movements, not earnings, so every ratio tool keeps them out of its income
 * denominator through this one predicate.
 *
 * Dependency-free so node:test can load it.
 */

/**
 * Canonical comparator for income category names: lowercase, the connector
 * "and" dropped, and everything that is not a letter or digit removed.
 * "Loan & Debt", "Loan and Debt" and "loan-debt" all become "loandebt".
 */
export function normalizeIncomeCategoryName(
  name: string | null | undefined,
): string {
  return (name ?? "")
    .toLowerCase()
    .replace(/\band\b/g, " ")
    .replace(/[^a-z0-9]+/g, "");
}

// Union of the exclusions the two ratio tools kept separately. Only money
// movements and corrections belong here - real earnings (salary, bank
// interest, dividends, ...) must stay in the denominator.
const EXCLUDED_INCOME_CATEGORY_NAMES: ReadonlySet<string> = new Set([
  // Loan/debt proceeds: principal coming in, not income.
  "loandebt", // Loan & Debt / Loan and Debt / loan-debt
  "pinjamanutang", // Pinjaman & Utang
  "pinjamanhutang", // Pinjaman & Hutang
  "pinjaman",
  "utang",
  "hutang",
  // Savings withdrawals/transfers: your own money moving.
  "savings",
  "tabungan",
  // Balance corrections.
  "discrepancy",
  "selisih",
]);

// The fixed-cost tool used to exclude any name containing "discrepancy"
// ("Discrepancy Adjustment"); keep that for qualified correction names.
const EXCLUDED_INCOME_CATEGORY_FRAGMENTS: readonly string[] = ["discrepancy"];

/** True when an income row's category is a movement/correction, not income. */
export function isExcludedIncomeCategoryName(
  name: string | null | undefined,
): boolean {
  const normalized = normalizeIncomeCategoryName(name);
  if (!normalized) return false;
  return (
    EXCLUDED_INCOME_CATEGORY_NAMES.has(normalized) ||
    EXCLUDED_INCOME_CATEGORY_FRAGMENTS.some((fragment) =>
      normalized.includes(fragment),
    )
  );
}
