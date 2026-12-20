/**
 * Pure cashflow-forecast math (no app imports, so node:test can load it).
 *
 * The forecast starts from today's liquid balance and projects:
 * - an everyday-spending baseline from the trailing window,
 * - a non-recurring-income baseline from the same window,
 * - recurring rules, debt installments and credit-card statements on
 *   their scheduled dates.
 *
 * Day 0 is today's already-known balance, so the baseline is applied from
 * day 1 onward: subtracting today's average spend from a balance that
 * already includes today's spending would double count it.
 */

import {
  addDaysKey,
  daysInMonth,
  isDateKey,
  pad2,
} from "./date-keys.ts";
import {
  isNonIncomeCategory,
  isNonOperationalExpenseCategory,
} from "./ledger-categories.ts";

export interface ForecastRule {
  id: string;
  name: string;
  amount: number;
  currency: string;
  /** "income" or "expense". */
  type: string;
  nextDueDate: string;
  endDate?: string | null;
  frequency: string;
  intervalCount: number;
  anchorDay?: number | null;
  startDate?: string | null;
}

export interface ForecastLedgerRow {
  amount: number;
  currency: string;
  dateKey: string;
  type?: string;
  categoryName?: string | null;
  description?: string | null;
  /** transactions.recurring_id when the caller's projection includes it. */
  recurringId?: string | null;
}

export interface ForecastEvent {
  dateKey: string;
  label: string;
  /** Signed: income is positive, expenses/dues are negative. */
  amount: number;
  kind?: "recurring" | "debt" | "card";
}

export interface CardStatementDue {
  statementId: string;
  accountName: string;
  currency: string;
  dueDate: string;
  remaining: number;
  minPayment: number;
}

export interface BaselineResult {
  avgDailySpend: number;
  avgDailyIncome: number;
  /** Ledger rows recognized as occurrences of a recurring rule. */
  matchedRows: number;
}

export interface RecurringProjection {
  byDate: Map<string, number>;
  events: ForecastEvent[];
}

export interface ProjectionPoint {
  dateKey: string;
  balance: number;
}

export interface ProjectionResult {
  series: ProjectionPoint[];
  lowest: number;
  lowestDateKey: string;
  endBalance: number;
}

function finite(value: number | null | undefined): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function positiveInt(value: number, fallback = 1): number {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) && n >= 1 ? n : fallback;
}

/** One step of a recurring schedule, mirroring `calculateNextDueDate`. */
export function stepDateKey(
  dateKey: string,
  frequency: string,
  intervalCount: number,
  anchorDay: number | null | undefined,
  direction: 1 | -1,
): string {
  if (!isDateKey(dateKey)) return dateKey;
  const [year, month, day] = dateKey.split("-").map(Number);
  const interval = positiveInt(intervalCount);
  switch (frequency) {
    case "daily":
      return addDaysKey(dateKey, direction * interval);
    case "weekly":
      return addDaysKey(dateKey, direction * 7 * interval);
    case "yearly": {
      const nextYear = year + direction * interval;
      const nextDay = Math.min(anchorDay ?? day, daysInMonth(nextYear, month));
      return `${nextYear}-${pad2(month)}-${pad2(nextDay)}`;
    }
    case "monthly":
    default: {
      const index = year * 12 + (month - 1) + direction * interval;
      const nextYear = Math.floor(index / 12);
      const nextMonth = (index % 12) + 1;
      const nextDay = Math.min(
        anchorDay ?? day,
        daysInMonth(nextYear, nextMonth),
      );
      return `${nextYear}-${pad2(nextMonth)}-${pad2(nextDay)}`;
    }
  }
}

/**
 * Occurrence dates of one rule inside [fromKey, toKey]. Starts from the next
 * due date and walks backwards into the window first, so no long forward
 * march from the rule's original start date is needed.
 */
export function recurringOccurrences(
  rule: ForecastRule,
  fromKey: string,
  toKey: string,
  maxSteps = 400,
): string[] {
  if (!isDateKey(rule.nextDueDate) || !isDateKey(fromKey) || !isDateKey(toKey)) {
    return [];
  }
  let cursor = rule.nextDueDate;
  let guard = 0;
  while (cursor > fromKey && guard < maxSteps) {
    const previous = stepDateKey(
      cursor,
      rule.frequency,
      rule.intervalCount,
      rule.anchorDay,
      -1,
    );
    if (previous >= cursor) break;
    cursor = previous;
    guard += 1;
  }

  const occurrences: string[] = [];
  guard = 0;
  while (cursor <= toKey && guard < maxSteps) {
    if (cursor >= fromKey) {
      if (rule.endDate && cursor > rule.endDate) break;
      if (!rule.startDate || cursor >= rule.startDate) occurrences.push(cursor);
    }
    const next = stepDateKey(
      cursor,
      rule.frequency,
      rule.intervalCount,
      rule.anchorDay,
      1,
    );
    if (next <= cursor) break;
    cursor = next;
    guard += 1;
  }
  return occurrences;
}

/**
 * Ledger rows that are occurrences of a recurring rule. An explicit
 * `recurringId` wins; otherwise a row matches one unused occurrence of the
 * same type/currency by amount (±10%) and date (±3 days) — never by name.
 */
export function matchRecurringRows(
  rows: ForecastLedgerRow[],
  rules: ForecastRule[],
  fromKey: string,
  toKey: string,
): Set<ForecastLedgerRow> {
  const matched = new Set<ForecastLedgerRow>();
  const ruleIds = new Set(rules.map((rule) => rule.id));
  for (const row of rows) {
    if (row.recurringId && ruleIds.has(row.recurringId)) matched.add(row);
  }

  // Index remaining occurrences by type|currency|date for O(rows × 7) lookup.
  const occurrenceIndex = new Map<
    string,
    Array<{ rule: ForecastRule; dateKey: string; used: boolean }>
  >();
  for (const rule of rules) {
    for (const dateKey of recurringOccurrences(rule, fromKey, toKey)) {
      const key = `${rule.type}|${rule.currency}|${dateKey}`;
      const list = occurrenceIndex.get(key);
      const entry = { rule, dateKey, used: false };
      if (list) list.push(entry);
      else occurrenceIndex.set(key, [entry]);
    }
  }

  for (const row of rows) {
    if (matched.has(row)) continue;
    const amount = finite(row.amount);
    if (!(amount > 0)) continue;
    let best: { entry: { used: boolean }; diff: number } | null = null;
    for (let offset = -3; offset <= 3; offset += 1) {
      const key = `${row.type ?? "expense"}|${row.currency}|${addDaysKey(
        row.dateKey,
        offset,
      )}`;
      const list = occurrenceIndex.get(key);
      if (!list) continue;
      for (const entry of list) {
        if (entry.used) continue;
        const tolerance = Math.max(1, Math.abs(entry.rule.amount) * 0.1);
        if (Math.abs(amount - entry.rule.amount) > tolerance) continue;
        const diff = Math.abs(offset);
        if (!best || diff < best.diff) best = { entry, diff };
      }
    }
    if (best) {
      best.entry.used = true;
      matched.add(row);
    }
  }
  return matched;
}

/**
 * Average daily spending/income over the trailing window, excluding rows
 * that belong to a recurring rule and non-operational movements (savings,
 * investments, debt principal, fees, adjustments).
 */
export function averageDailyBaseline(
  rows: ForecastLedgerRow[],
  rules: ForecastRule[],
  currency: string,
  fromKey: string,
  toKey: string,
  windowDays: number,
): BaselineResult {
  const matched = matchRecurringRows(rows, rules, fromKey, toKey);
  let expenseTotal = 0;
  let incomeTotal = 0;
  for (const row of rows) {
    if ((row.currency || "IDR") !== currency) continue;
    if (matched.has(row)) continue;
    const amount = finite(row.amount);
    if (!(amount > 0)) continue;
    if (row.type === "income") {
      if (!isNonIncomeCategory(row.categoryName)) incomeTotal += amount;
    } else if (!isNonOperationalExpenseCategory(row.categoryName)) {
      expenseTotal += amount;
    }
  }
  const days = positiveInt(windowDays);
  return {
    avgDailySpend: expenseTotal / days,
    avgDailyIncome: incomeTotal / days,
    matchedRows: matched.size,
  };
}

/**
 * Scheduled recurring events inside [todayKey, horizonEndKey], one rule per
 * id (duplicate rows for the same rule never double count). Overdue
 * occurrences collapse into a single hit today.
 */
export function buildRecurringEvents(
  rules: ForecastRule[],
  currency: string,
  todayKey: string,
  horizonEndKey: string,
  maxSteps = 200,
): RecurringProjection {
  const byDate = new Map<string, number>();
  const events: ForecastEvent[] = [];
  const seenRuleIds = new Set<string>();

  const add = (rule: ForecastRule, dateKey: string, amount: number) => {
    byDate.set(dateKey, (byDate.get(dateKey) ?? 0) + amount);
    events.push({
      dateKey,
      label: rule.name,
      amount,
      kind: "recurring",
    });
  };

  for (const rule of rules) {
    if (!rule.id || seenRuleIds.has(rule.id)) continue;
    seenRuleIds.add(rule.id);
    if (rule.currency !== currency) continue;
    const amount = Math.abs(finite(rule.amount));
    if (!(amount > 0)) continue;
    if (!isDateKey(rule.nextDueDate)) continue;
    if (rule.endDate && rule.endDate < todayKey) continue;

    const delta = rule.type === "income" ? amount : -amount;
    let cursor = rule.nextDueDate;

    if (cursor < todayKey) {
      // Collapse every missed occurrence into one hit today.
      add(rule, todayKey, delta);
      let overdueSteps = 0;
      while (cursor < todayKey && overdueSteps < maxSteps) {
        cursor = stepDateKey(
          cursor,
          rule.frequency,
          rule.intervalCount,
          rule.anchorDay,
          1,
        );
        overdueSteps += 1;
      }
      // Today's occurrence was already part of the collapsed hit.
      if (cursor === todayKey) {
        cursor = stepDateKey(
          cursor,
          rule.frequency,
          rule.intervalCount,
          rule.anchorDay,
          1,
        );
      }
    }

    let horizonSteps = 0;
    while (cursor <= horizonEndKey && horizonSteps < maxSteps) {
      if (rule.endDate && cursor > rule.endDate) break;
      add(rule, cursor, delta);
      cursor = stepDateKey(
        cursor,
        rule.frequency,
        rule.intervalCount,
        rule.anchorDay,
        1,
      );
      horizonSteps += 1;
    }
  }

  return { byDate, events };
}

/**
 * Unpaid credit-card statements due inside the horizon. The cash outflow is
 * the statement minimum payment (capped at what is still owed); paying the
 * full statement is a choice, not an obligation, so it is not assumed.
 */
export function buildCardStatementEvents(
  cards: CardStatementDue[],
  currency: string,
  todayKey: string,
  horizonEndKey: string,
): ForecastEvent[] {
  const events: ForecastEvent[] = [];
  const seen = new Set<string>();
  for (const card of cards) {
    if (!card.statementId || seen.has(card.statementId)) continue;
    seen.add(card.statementId);
    if ((card.currency || "IDR") !== currency) continue;
    const remaining = Math.max(0, finite(card.remaining));
    if (!(remaining > 0)) continue;
    const minimum = Math.max(0, finite(card.minPayment));
    const amount = minimum > 0 ? Math.min(minimum, remaining) : remaining;
    if (!(amount > 0)) continue;
    const dueKey = !isDateKey(card.dueDate)
      ? todayKey
      : card.dueDate < todayKey
        ? todayKey
        : card.dueDate;
    if (dueKey > horizonEndKey) continue;
    events.push({
      dateKey: dueKey,
      label: card.accountName,
      amount: -amount,
      kind: "card",
    });
  }
  return events;
}

export interface ProjectionInput {
  startBalance: number;
  todayKey: string;
  horizonDays: number;
  avgDailySpend: number;
  avgDailyIncome: number;
  events: ForecastEvent[];
}

/**
 * Day-by-day balance. Day 0 is today's balance plus today's scheduled
 * events; the daily baseline starts on day 1 because today's spending is
 * already reflected in the starting balance.
 */
export function projectBalanceSeries(input: ProjectionInput): ProjectionResult {
  const eventsByDate = new Map<string, number>();
  for (const event of input.events) {
    if (!isDateKey(event.dateKey)) continue;
    const amount = finite(event.amount);
    eventsByDate.set(event.dateKey, (eventsByDate.get(event.dateKey) ?? 0) + amount);
  }

  const horizonDays = positiveInt(input.horizonDays);
  const avgSpend = Math.max(0, finite(input.avgDailySpend));
  const avgIncome = Math.max(0, finite(input.avgDailyIncome));
  let balance = finite(input.startBalance);
  let lowest = balance;
  let lowestDateKey = input.todayKey;
  const series: ProjectionPoint[] = [];

  for (let index = 0; index < horizonDays; index += 1) {
    const dateKey = addDaysKey(input.todayKey, index);
    if (index > 0) balance += avgIncome - avgSpend;
    balance += eventsByDate.get(dateKey) ?? 0;
    if (!Number.isFinite(balance)) balance = 0;
    series.push({ dateKey, balance });
    if (balance < lowest) {
      lowest = balance;
      lowestDateKey = dateKey;
    }
  }

  return {
    series,
    lowest,
    lowestDateKey,
    endBalance: series[series.length - 1]?.balance ?? balance,
  };
}
