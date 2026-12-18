/**
 * Pure credit card statement math (migration 065).
 *
 * Deliberately dependency-free (no imports) so it can be unit tested with
 * `node --experimental-strip-types` like the other pure helpers in this repo.
 *
 * Dates are calendar date strings "YYYY-MM-DD" (the repo stores calendar
 * dates as DATE and instants as timestamptz; card cycles are calendar dates).
 */

export interface ParsedDate {
  year: number;
  month: number; // 1-12
  day: number;
}

const DAY_MS = 86_400_000;

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function parseDateString(value: string): ParsedDate | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

export function toDateString(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/** Days in a 1-based month (handles leap years). */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Clamp a day-of-month into the real length of that month (31 -> 28/29/30). */
export function clampDay(year: number, month: number, day: number): number {
  return Math.min(Math.max(1, Math.trunc(day)), daysInMonth(year, month));
}

export function addDays(date: string, days: number): string {
  const parsed = parseDateString(date);
  if (!parsed) return date;
  const dt = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + days));
  return toDateString(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/** Whole days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: string, to: string): number {
  const a = parseDateString(from);
  const b = parseDateString(to);
  if (!a || !b) return 0;
  const start = Date.UTC(a.year, a.month - 1, a.day);
  const end = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((end - start) / DAY_MS);
}

/** Statement closing date for one specific month, clamped to its length. */
export function statementDateForMonth(
  year: number,
  month: number,
  statementDay: number,
): string {
  return toDateString(year, month, clampDay(year, month, statementDay));
}

function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** First statement date strictly after `date`. */
export function nextStatementDate(date: string, statementDay: number): string {
  const parsed = parseDateString(date);
  if (!parsed) return date;
  const current = statementDateForMonth(parsed.year, parsed.month, statementDay);
  if (current > date) return current;
  const next = shiftMonth(parsed.year, parsed.month, 1);
  return statementDateForMonth(next.year, next.month, statementDay);
}

/** Latest statement date on or before `date`. */
export function latestStatementDate(date: string, statementDay: number): string {
  const parsed = parseDateString(date);
  if (!parsed) return date;
  const current = statementDateForMonth(parsed.year, parsed.month, statementDay);
  if (current <= date) return current;
  const prev = shiftMonth(parsed.year, parsed.month, -1);
  return statementDateForMonth(prev.year, prev.month, statementDay);
}

/**
 * Due date for a statement: the next occurrence of `dueDay` strictly after
 * the statement closing date. Indonesian issuers commonly put the due date
 * 10-20 days after closing, so no artificial minimum gap is enforced; the
 * configured day is honored (clamped for short months).
 */
export function dueDateForStatement(statementDate: string, dueDay: number): string {
  const parsed = parseDateString(statementDate);
  if (!parsed) return statementDate;
  const sameMonth = statementDateForMonth(parsed.year, parsed.month, dueDay);
  if (sameMonth > statementDate) return sameMonth;
  const next = shiftMonth(parsed.year, parsed.month, 1);
  return statementDateForMonth(next.year, next.month, dueDay);
}

/** Round to a number of decimals (default 2; pass 0 for IDR-style amounts). */
export function roundTo(value: number, decimals = 2): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

/** Minimum payment: percentage of the statement balance. */
export function minPayment(balance: number, pct: number, decimals = 2): number {
  if (balance <= 0 || pct <= 0) return 0;
  return roundTo((balance * pct) / 100, decimals);
}

/** Monthly interest on a carried balance (percent per month). */
export function interestCharge(
  balance: number,
  monthlyRatePct: number,
  decimals = 2,
): number {
  if (balance <= 0 || monthlyRatePct <= 0) return 0;
  return roundTo((balance * monthlyRatePct) / 100, decimals);
}

/** Late fee: percent of the statement balance, capped. */
export function lateFee(
  balance: number,
  pct: number,
  cap: number,
  decimals = 2,
): number {
  if (balance <= 0 || pct <= 0) return 0;
  const raw = (balance * pct) / 100;
  return roundTo(Math.min(raw, Math.max(0, cap)), decimals);
}

export interface StatementRemaining {
  id: string;
  remaining: number;
}

export interface StatementAllocation {
  id: string;
  amount: number;
}

/**
 * FIFO payment allocation to the oldest unpaid statements (caller passes the
 * statements already sorted oldest first). Mirrors the debt allocation rule.
 */
export function allocatePayment(
  statements: StatementRemaining[],
  payment: number,
  decimals = 2,
): StatementAllocation[] {
  let left = roundTo(Math.max(0, payment), decimals);
  const allocations: StatementAllocation[] = [];
  for (const statement of statements) {
    if (left <= 0) break;
    const remaining = roundTo(Math.max(0, statement.remaining), decimals);
    if (remaining <= 0) continue;
    const amount = roundTo(Math.min(remaining, left), decimals);
    allocations.push({ id: statement.id, amount });
    left = roundTo(left - amount, decimals);
  }
  return allocations;
}

export interface PayoffOptions {
  balance: number;
  monthlyRatePct: number;
  /** Payment for a month, given the month index (0-based) and balance after interest. */
  payment: (monthIndex: number, balanceAfterInterest: number) => number;
  maxMonths?: number;
  decimals?: number;
}

export interface PayoffResult {
  months: number;
  totalInterest: number;
  totalPaid: number;
  paidOff: boolean;
}

/** Month-by-month payoff simulation (used by tests and the card payoff UI). */
export function simulatePayoff(options: PayoffOptions): PayoffResult {
  const decimals = options.decimals ?? 2;
  const maxMonths = options.maxMonths ?? 600;
  let balance = roundTo(Math.max(0, options.balance), decimals);
  let totalInterest = 0;
  let totalPaid = 0;
  let months = 0;

  while (balance > 0 && months < maxMonths) {
    const interest = interestCharge(balance, options.monthlyRatePct, decimals);
    balance = roundTo(balance + interest, decimals);
    totalInterest = roundTo(totalInterest + interest, decimals);
    const requested = roundTo(
      Math.max(0, options.payment(months, balance)),
      decimals,
    );
    const paid = roundTo(Math.min(requested, balance), decimals);
    if (paid <= 0) break;
    balance = roundTo(balance - paid, decimals);
    totalPaid = roundTo(totalPaid + paid, decimals);
    months += 1;
  }

  return {
    months,
    totalInterest,
    totalPaid,
    paidOff: balance <= 0,
  };
}
