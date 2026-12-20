/**
 * Category-name classification shared by the utilities analyses.
 *
 * Pocketly's canonical system categories are English names
 * (Savings, Investment, Loan & Debt, Transfer Fee, Trading Fees,
 * Discrepancy) and Indonesian aliases are kept because users can rename
 * categories. Pure and dependency-free so node:test can load it.
 */

export type LedgerCategoryKind =
  | "essential"
  | "savings"
  | "investment"
  | "debt"
  | "transfer"
  | "adjustment";

function normalizeName(name: string | null | undefined): string {
  return (name ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

const SAVINGS_NAMES = new Set([
  "savings",
  "tabungan",
  "alokasi tabungan",
  "penarikan tabungan",
  "sinking fund",
]);

const INVESTMENT_NAMES = new Set([
  "investment",
  "investasi",
  "investments & dividends",
  "investasi & dividen",
]);

const DEBT_NAMES = new Set([
  "loan & debt",
  "loan and debt",
  "pinjaman & utang",
  "pinjaman & hutang",
  "pinjaman",
  "utang",
  "hutang",
  "cicilan",
  "cicilan utang",
]);

const TRANSFER_NAMES = new Set([
  "transfer",
  "transfer fee",
  "biaya transfer",
  "trading fees",
  "trading fee",
  "biaya trading",
]);

const ADJUSTMENT_NAMES = new Set([
  "discrepancy",
  "selisih",
  "penyesuaian",
  "adjustment",
]);

export function classifyLedgerCategory(
  name: string | null | undefined,
): LedgerCategoryKind {
  const normalized = normalizeName(name);
  if (!normalized) return "essential";
  if (SAVINGS_NAMES.has(normalized) || normalized.startsWith("alokasi tabungan")) {
    return "savings";
  }
  if (INVESTMENT_NAMES.has(normalized)) return "investment";
  if (DEBT_NAMES.has(normalized)) return "debt";
  if (TRANSFER_NAMES.has(normalized)) return "transfer";
  if (ADJUSTMENT_NAMES.has(normalized)) return "adjustment";
  return "essential";
}

/**
 * Description tags written by module-managed ledger rows: savings-goal
 * deposits/withdrawals (`[Ref:goal-…]`) and debt payments/disbursements
 * (`[Ref:debt-…]`), plus the legacy savings-allocation prefixes Reports uses.
 */
export function isModuleLinkedDescription(
  description: string | null | undefined,
): boolean {
  const desc = description ?? "";
  return (
    desc.includes("[Ref:goal-") ||
    desc.includes("[Ref:debt-") ||
    desc.startsWith("Alokasi Tabungan:") ||
    desc.startsWith("Penarikan Tabungan:")
  );
}

/** True when an expense belongs to core living costs (not a movement). */
export function isCoreLivingExpenseCategory(
  name: string | null | undefined,
): boolean {
  return classifyLedgerCategory(name) === "essential";
}

/** Expenses outside core living costs (savings, investments, debt, fees, adjustments). */
export function isNonOperationalExpenseCategory(
  name: string | null | undefined,
): boolean {
  return classifyLedgerCategory(name) !== "essential";
}

/** Income rows that are not real income (borrowed funds, withdrawals, adjustments). */
export function isNonIncomeCategory(name: string | null | undefined): boolean {
  const kind = classifyLedgerCategory(name);
  return (
    kind === "savings" ||
    kind === "debt" ||
    kind === "transfer" ||
    kind === "adjustment"
  );
}
