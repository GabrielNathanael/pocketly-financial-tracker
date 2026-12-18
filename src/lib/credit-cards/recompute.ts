/**
 * Pure credit card statement allocation (migration 065).
 *
 * Dependency-free so it can be unit tested with node --experimental-strip-types.
 *
 * Allocation rule (avoids double counting): a payment can only pay statements
 * that closed BEFORE the payment date. A payment made between two closings
 * first fills the older statement; any excess is intentionally NOT allocated
 * to newer statements because it already reduced their balance snapshot.
 */

export type StatementStatus = "open" | "paid" | "partial" | "overdue";

export interface StatementRowInput {
  id: string;
  /** Closing date of the statement (YYYY-MM-DD). */
  periodEnd: string;
  statementBalance: number;
  interestCharged?: number;
  lateFee?: number;
  dueDate: string;
}

export interface PaymentRowInput {
  id: string;
  /** Transfer date (YYYY-MM-DD). */
  date: string;
  amount: number;
}

export interface StatementComputed {
  id: string;
  totalDue: number;
  paidAmount: number;
  remaining: number;
  status: StatementStatus;
}

export function roundMoney2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Outstanding debt as a positive number from a (possibly negative) balance. */
export function outstandingFromBalance(balance: number): number {
  return balance < 0 ? roundMoney2(-balance) : 0;
}

export function statementTotalDue(statement: StatementRowInput): number {
  return roundMoney2(
    Math.max(0, statement.statementBalance) +
      Math.max(0, statement.interestCharged ?? 0) +
      Math.max(0, statement.lateFee ?? 0),
  );
}

export function computeStatements(
  statements: StatementRowInput[],
  payments: PaymentRowInput[],
  today: string,
): StatementComputed[] {
  const ordered = [...statements].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  const paidById = new Map<string, number>(ordered.map((s) => [s.id, 0]));
  const paymentsDesc = [...payments].sort((a, b) => a.date.localeCompare(b.date));

  for (const payment of paymentsDesc) {
    let left = roundMoney2(Math.max(0, payment.amount));
    if (left <= 0) continue;
    for (const statement of ordered) {
      if (left <= 0) break;
      // Payments only pay statements that had already closed.
      if (statement.periodEnd >= payment.date) continue;
      const already = paidById.get(statement.id) ?? 0;
      const remaining = roundMoney2(statementTotalDue(statement) - already);
      if (remaining <= 0) continue;
      const allocated = roundMoney2(Math.min(remaining, left));
      paidById.set(statement.id, roundMoney2(already + allocated));
      left = roundMoney2(left - allocated);
    }
  }

  return ordered.map((statement) => {
    const totalDue = statementTotalDue(statement);
    const paidAmount = paidById.get(statement.id) ?? 0;
    const remaining = roundMoney2(Math.max(0, totalDue - paidAmount));
    let status: StatementStatus;
    if (remaining <= 0) status = "paid";
    else if (today > statement.dueDate) status = "overdue";
    else if (paidAmount > 0) status = "partial";
    else status = "open";
    return { id: statement.id, totalDue, paidAmount, remaining, status };
  });
}

/** Oldest statement with an amount still due (for the due center / pay flow). */
export function nextUnpaidStatement(computed: StatementComputed[]): StatementComputed | null {
  return computed.find((statement) => statement.remaining > 0) ?? null;
}
