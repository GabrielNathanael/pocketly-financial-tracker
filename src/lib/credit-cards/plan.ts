/**
 * Pure planning for monthly credit card statements (migration 065).
 *
 * The cron asks this planner "which statements are missing?" and inserts the
 * result. Pure and dependency-light so the date/balance math is unit tested.
 */

import {
  addDays,
  dueDateForStatement,
  latestStatementDate,
  parseDateString,
  roundTo,
  statementDateForMonth,
} from "./statement.ts";

export interface CardBalanceEvent {
  /** Calendar date of the ledger effect (YYYY-MM-DD). */
  date: string;
  /** Signed effect on the account balance (income/payment +, expense -). */
  delta: number;
}

export interface PlannedStatement {
  periodStart: string;
  periodEnd: string;
  statementBalance: number;
  minPayment: number;
  dueDate: string;
}

export interface PlanStatementsOptions {
  initialBalance: number;
  events: CardBalanceEvent[];
  statementDay: number;
  dueDay: number;
  minPaymentPct: number;
  /** Closing dates that already exist in credit_card_statements. */
  existingPeriodEnds: string[];
  /** Today in the user's timezone (YYYY-MM-DD). */
  today: string;
  /** Never generate statements closing before this date (card creation). */
  fromDate?: string;
  /** Safety cap for the backfill window. */
  maxStatements?: number;
}

/**
 * Returns the statements that should exist up to `today`, oldest first.
 * A statement is only generated once its closing date has passed.
 */
export function planStatements(options: PlanStatementsOptions): PlannedStatement[] {
  const {
    statementDay,
    dueDay,
    minPaymentPct,
    today,
    maxStatements = 24,
  } = options;
  const parsedToday = parseDateString(today);
  if (!parsedToday) return [];

  const existing = new Set(options.existingPeriodEnds);
  const events = [...options.events].sort((a, b) => a.date.localeCompare(b.date));
  let eventIndex = 0;
  let runningBalance = roundTo(options.initialBalance, 2);

  // Walk closings oldest -> newest so the running balance advances once.
  // Start from the month of `fromDate` (or 24 months back) and stop at today.
  const startMonth =
    (options.fromDate ? parseDateString(options.fromDate) : null) ??
    shiftMonth(parsedToday.year, parsedToday.month, -24);
  const firstYear = startMonth.year;
  const firstMonth = startMonth.month;

  const planned: PlannedStatement[] = [];
  let year = firstYear;
  let month = firstMonth;
  let previousClosing: string | null = null;

  while (planned.length < maxStatements) {
    const closing = statementDateForMonth(year, month, statementDay);
    if (closing > today) break;
    if (options.fromDate && closing < options.fromDate) {
      // Still advance the running balance for events before the window.
      while (eventIndex < events.length && events[eventIndex].date <= closing) {
        runningBalance = roundTo(runningBalance + events[eventIndex].delta, 2);
        eventIndex += 1;
      }
      previousClosing = closing;
      ({ year, month } = nextMonth(year, month));
      continue;
    }

    while (eventIndex < events.length && events[eventIndex].date <= closing) {
      runningBalance = roundTo(runningBalance + events[eventIndex].delta, 2);
      eventIndex += 1;
    }

    const statementBalance =
      runningBalance < 0 ? roundTo(-runningBalance, 2) : 0;
    // Zero-balance months are not statements worth tracking (no debt, no
    // due date to remind) - keep the due center clean.
    if (!existing.has(closing) && statementBalance > 0) {
      planned.push({
        periodStart: addDays(
          previousClosing ?? previousClosingDate(closing, statementDay),
          1,
        ),
        periodEnd: closing,
        statementBalance,
        minPayment: roundTo((statementBalance * minPaymentPct) / 100, 2),
        dueDate: dueDateForStatement(closing, dueDay),
      });
    }

    previousClosing = closing;
    ({ year, month } = nextMonth(year, month));
  }

  return planned;
}

function nextMonth(year: number, month: number): { year: number; month: number } {
  return month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
}

function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** Previous closing date for a given closing (used for period_start). */
export function previousClosingDate(closing: string, statementDay: number): string {
  return latestStatementDate(addDays(closing, -1), statementDay);
}
