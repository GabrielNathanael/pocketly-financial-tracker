/**
 * Pure summary helpers for credit-card accounts.
 *
 * A credit card is a liability account: `current_balance` is allowed to go
 * negative, and a negative balance means money is owed. These helpers turn
 * that signed balance into the positive figures shown on account cards and
 * the account detail view. They are pure (no React, no formatting) so they
 * can be unit tested and reused by any UI.
 */

/**
 * Outstanding (owed) amount implied by a signed balance.
 *
 * A negative balance is debt, so it is flipped to a positive number; a zero
 * or positive balance (nothing owed / overpaid card) yields 0.
 */
export function outstandingAmount(balance: number): number {
  return Math.max(0, -balance);
}

/**
 * Remaining credit line: the configured limit plus the signed balance
 * (a negative balance consumes the limit). Returns `null` when the card has
 * no limit configured. The result can be negative when the card is over its
 * limit; callers decide how to present that.
 */
export function availableCredit(limit: number | null, balance: number): number | null {
  if (limit === null) return null;
  return limit + balance;
}

/**
 * Utilization as a percentage (0–100, clamped) of the credit limit.
 * Returns `null` when no usable (positive) limit is configured.
 */
export function utilizationPct(limit: number | null, balance: number): number | null {
  if (limit === null || limit <= 0) return null;
  const used = outstandingAmount(balance);
  return Math.min(100, Math.max(0, (used / limit) * 100));
}

/**
 * Whether the outstanding amount exceeds the configured limit.
 * Always `false` when no usable (positive) limit is configured.
 */
export function isOverLimit(limit: number | null, balance: number): boolean {
  if (limit === null || limit <= 0) return false;
  return outstandingAmount(balance) > limit;
}
