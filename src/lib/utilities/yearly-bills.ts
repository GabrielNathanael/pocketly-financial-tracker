/**
 * Pure math for the Yearly Bills (sinking fund) utility.
 *
 * A "year" here is {@link YEARLY_BILL_WINDOW_DAYS} = 366 days (leap-safe).
 * It is the unit of the fetched history window and the annualization basis,
 * so the number is used consistently everywhere instead of a bare 365.
 *
 * Two payments of the same merchant inside one year prove nothing: they can
 * be a repair, a second purchase, or a moved date. A yearly cycle is only
 * claimed with at least 3 payment days spanning at least two full years
 * (730 days). Groups below that bar are still returned as "recurring
 * merchants", but with `annualized`, `setAsidePerMonth` and `nextDateKey`
 * set to null so the UI can never suggest a set-aside from an unproven
 * cycle. A single 366-day fetch can never satisfy the periodic rule - the
 * view fetches {@link YEARLY_BILL_HISTORY_DAYS} days instead.
 *
 * Grouping is by currency + normalized merchant + normalized category.
 * Same-day payments of one group merge into a single occurrence, so
 * `occurrences` counts distinct payment days.
 */

export const YEARLY_BILL_WINDOW_DAYS = 366;
/** Fetched history: three leap-safe years, enough for a >2-year span. */
export const YEARLY_BILL_HISTORY_DAYS = 3 * YEARLY_BILL_WINDOW_DAYS;
/** Minimum distinct payment days before a yearly cycle may be claimed. */
export const YEARLY_BILL_MIN_PERIODIC_OCCURRENCES = 3;
/** First-to-last occurrence span required for a periodic claim (2 years). */
export const YEARLY_BILL_MIN_SPAN_DAYS = 730;
export const YEARLY_BILL_MIN_MEDIAN_GAP_DAYS = 60;
export const YEARLY_BILL_MAX_MEDIAN_GAP_DAYS = 400;

export interface YearlyBillInputRow {
  /** Local calendar day of the payment (yyyy-MM-dd). */
  dateKey: string;
  amount: number;
  currency: string;
  /** Cleaned merchant text; normalized only for grouping. */
  merchant: string;
  category: string;
}

export interface YearlyBillGroup {
  key: string;
  currency: string;
  merchant: string;
  category: string;
  /** Distinct payment days (same-day payments merged). */
  occurrences: number;
  firstDateKey: string;
  lastDateKey: string;
  spanDays: number;
  medianGapDays: number;
  /** Median of the daily totals. */
  typicalAmount: number;
  /** True only when >= 3 occurrences span >= 2 years with a yearly-ish gap. */
  periodic: boolean;
  /** Yearly estimate; null for unproven "recurring merchant" groups. */
  annualized: number | null;
  /** Monthly sinking-fund amount; null for unproven groups. */
  setAsidePerMonth: number | null;
  /** Projected next payment day; null for unproven groups. */
  nextDateKey: string | null;
}

const MS_PER_DAY = 86_400_000;
const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function dayNumberOf(dateKey: string): number | null {
  const match = DATE_KEY_RE.exec(dateKey);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const date = new Date(ms);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return Math.round(ms / MS_PER_DAY);
}

function dateKeyOfDayNumber(dayNumber: number): string {
  return new Date(dayNumber * MS_PER_DAY).toISOString().slice(0, 10);
}

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function median(values: number[]): number {
  const sorted = values
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function mostFrequent(values: string[]): string {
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

/**
 * Group expense rows and classify each group as a periodic bill or just a
 * recurring merchant. Groups with a median gap outside
 * {@link YEARLY_BILL_MIN_MEDIAN_GAP_DAYS}..{@link YEARLY_BILL_MAX_MEDIAN_GAP_DAYS}
 * are dropped: they are either everyday shopping or too sparse to be a bill.
 */
export function detectYearlyBillGroups(
  rows: YearlyBillInputRow[],
): YearlyBillGroup[] {
  interface Group {
    key: string;
    currency: string;
    merchantKey: string;
    merchantNames: string[];
    categoryNames: string[];
    byDay: Map<string, { day: number; amount: number }>;
  }

  const groups = new Map<string, Group>();
  for (const row of rows) {
    const amount = Number(row.amount);
    if (!Number.isFinite(amount) || !(amount > 0)) continue;
    const day = dayNumberOf(row.dateKey);
    if (day === null) continue;
    const currency = row.currency || "IDR";
    const merchantKey = normalizeText(row.merchant);
    const category = row.category.trim() || "-";
    const key = `${currency}|${merchantKey}|${normalizeText(category)}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        currency,
        merchantKey,
        merchantNames: [],
        categoryNames: [],
        byDay: new Map(),
      };
      groups.set(key, group);
    }
    if (row.merchant.trim()) group.merchantNames.push(row.merchant);
    group.categoryNames.push(category);
    const existing = group.byDay.get(row.dateKey);
    if (existing) {
      existing.amount += amount;
    } else {
      group.byDay.set(row.dateKey, { day, amount });
    }
  }

  const out: YearlyBillGroup[] = [];
  for (const group of groups.values()) {
    const days = [...group.byDay.entries()]
      .map(([dateKey, value]) => ({ dateKey, day: value.day, amount: value.amount }))
      .sort((a, b) => a.day - b.day);
    if (days.length < 2) continue;

    const gaps: number[] = [];
    for (let i = 1; i < days.length; i += 1) {
      gaps.push(days[i].day - days[i - 1].day);
    }
    const medianGapDays = median(gaps);
    if (
      !Number.isFinite(medianGapDays) ||
      medianGapDays < YEARLY_BILL_MIN_MEDIAN_GAP_DAYS ||
      medianGapDays > YEARLY_BILL_MAX_MEDIAN_GAP_DAYS
    ) {
      continue;
    }

    const typicalAmount = median(days.map((day) => day.amount));
    if (!Number.isFinite(typicalAmount) || !(typicalAmount > 0)) continue;

    const first = days[0];
    const last = days[days.length - 1];
    const spanDays = last.day - first.day;
    const periodic =
      days.length >= YEARLY_BILL_MIN_PERIODIC_OCCURRENCES &&
      spanDays >= YEARLY_BILL_MIN_SPAN_DAYS;

    const annualized = periodic
      ? (typicalAmount * YEARLY_BILL_WINDOW_DAYS) / medianGapDays
      : null;

    out.push({
      key: group.key,
      currency: group.currency,
      merchant:
        mostFrequent(group.merchantNames) || group.merchantKey || "-",
      category: mostFrequent(group.categoryNames) || "-",
      occurrences: days.length,
      firstDateKey: first.dateKey,
      lastDateKey: last.dateKey,
      spanDays,
      medianGapDays,
      typicalAmount,
      periodic,
      annualized,
      setAsidePerMonth: annualized === null ? null : annualized / 12,
      nextDateKey: periodic
        ? dateKeyOfDayNumber(last.day + Math.round(medianGapDays))
        : null,
    });
  }
  return out;
}
