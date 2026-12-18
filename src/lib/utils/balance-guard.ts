import type { AccountType } from "@/types/database";

/**
 * Liability semantics: a credit card balance represents outstanding debt, so
 * it is allowed to go negative (negative balance = amount owed). Every other
 * account type keeps the non-negative balance guards.
 */
export function canGoNegative(accountType: AccountType): boolean {
  return accountType === "credit_card";
}
