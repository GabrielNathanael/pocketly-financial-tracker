/**
 * Deterministic date-range parsing for Pocky's spending questions.
 *
 * Turns common phrasings ("3 bulan terakhir", "last 2 weeks", "tahun lalu",
 * "2025") into an explicit from/to range so the answer never silently falls
 * back to "this month". Dependency-free for node:test.
 */

export interface SpendingRange {
  from: string;
  to: string;
}

const MAX_RANGE_DAYS = 366;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function parseYmd(value: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return { y, m, d };
}

function toYmd(y: number, m: number, d: number): string {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function clampDay(y: number, m: number, d: number): number {
  return Math.min(Math.max(1, d), daysInMonth(y, m));
}

function addDays(date: string, days: number): string {
  const p = parseYmd(date);
  if (!p) return date;
  const dt = new Date(Date.UTC(p.y, p.m - 1, p.d + days));
  return toYmd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

function shiftMonths(date: string, delta: number): string {
  const p = parseYmd(date);
  if (!p) return date;
  const index = p.y * 12 + (p.m - 1) + delta;
  const y = Math.floor(index / 12);
  const m = (index % 12) + 1;
  return toYmd(y, m, clampDay(y, m, p.d));
}

function diffDays(from: string, to: string): number {
  const a = parseYmd(from);
  const b = parseYmd(to);
  if (!a || !b) return 0;
  return Math.round(
    (Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86_400_000,
  );
}

/**
 * Keeps the request inside the tool's 366-day cap. A reversed range is invalid
 * (never silently collapsed to a single day).
 */
function bounded(from: string, to: string): SpendingRange | null {
  if (!parseYmd(from) || !parseYmd(to) || from > to) return null;
  if (diffDays(from, to) > MAX_RANGE_DAYS) {
    return { from: addDays(to, -MAX_RANGE_DAYS), to };
  }
  return { from, to };
}

/**
 * The window for "N days/weeks/months/years terakhir": exactly N periods,
 * inclusive of today. "3 hari terakhir" is three days (today-2 .. today), not
 * four, and "3 bulan terakhir" starts one day after today minus 3 months.
 */
function rangeForCount(count: number, rawUnit: string, today: string): SpendingRange | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  const unit = rawUnit.startsWith("hari") || rawUnit.startsWith("day")
    ? "day"
    : rawUnit.startsWith("minggu") || rawUnit.startsWith("week")
      ? "week"
      : rawUnit.startsWith("bulan") || rawUnit.startsWith("month")
        ? "month"
        : "year";
  const from =
    unit === "day"
      ? addDays(today, -(count - 1))
      : unit === "week"
        ? addDays(today, -(7 * count - 1))
        : unit === "month"
          ? addDays(shiftMonths(today, -count), 1)
          : addDays(shiftMonths(today, -12 * count), 1);
  return bounded(from, today);
}

/**
 * Comparison or advice requests ("bulan ini vs bulan lalu", "kasih saran
 * hemat") need more than one number and judgment. The single-period spending
 * template must never answer them: it would reply with one month as if that
 * were the whole question.
 */
const COMPARE_OR_ADVICE_RE =
  /\b(bandingkan|bandingin|perbandingan|compare|comparison|vs|versus|dibanding(?:kan)?|lebih (?:besar|kecil|boros|hemat)|naik|turun|saran|sarankan|suggest|tips?|hemat|penghematan|advice|rekomendasi|recommend)\b/i;

export function isComparisonOrAdvice(text: string): boolean {
  return COMPARE_OR_ADVICE_RE.test(String(text ?? ""));
}

/**
 * Returns an explicit range when the message names one, otherwise null.
 * `text` may be raw or normalized; `today` is the user's local date.
 */
export function parseSpendingRange(text: string, today: string): SpendingRange | null {
  const base = parseYmd(today);
  if (!base) return null;
  const normalized = ` ${String(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()} `;

  const idRelative =
    /(\d+)\s*(hari|minggu|bulan|tahun)\s*(terakhir|yang lalu|lalu|ke belakang|kebelakang)/.exec(
      normalized,
    );
  if (idRelative) return rangeForCount(Number(idRelative[1]), idRelative[2], today);

  const enLast = /(last|past|previous)\s*(\d+)\s*(day|week|month|year)s?/.exec(normalized);
  if (enLast) return rangeForCount(Number(enLast[2]), enLast[3], today);

  const enAgo = /(\d+)\s*(day|week|month|year)s?\s*ago/.exec(normalized);
  if (enAgo) return rangeForCount(Number(enAgo[1]), enAgo[2], today);

  if (/\b(tahun ini|this year)\b/.test(normalized)) {
    return { from: toYmd(base.y, 1, 1), to: today };
  }
  if (/\b(tahun lalu|last year|previous year)\b/.test(normalized)) {
    const y = base.y - 1;
    return { from: toYmd(y, 1, 1), to: toYmd(y, 12, 31) };
  }
  if (/\b(bulan lalu|last month|previous month)\b/.test(normalized)) {
    const index = base.y * 12 + (base.m - 1) - 1;
    const y = Math.floor(index / 12);
    const m = (index % 12) + 1;
    return { from: toYmd(y, m, 1), to: toYmd(y, m, daysInMonth(y, m)) };
  }

  const yearMatch = /\b((?:19|20)\d{2})\b/.exec(normalized);
  if (yearMatch) {
    const y = Number(yearMatch[1]);
    if (y > base.y) return null;
    return {
      from: toYmd(y, 1, 1),
      to: y === base.y ? today : toYmd(y, 12, 31),
    };
  }

  return null;
}

/**
 * Phrases that name a period other than "this month" even when
 * parseSpendingRange cannot turn them into from/to ("kemarin", "minggu lalu",
 * "januari", "sejak ..."). The deterministic spending template always speaks
 * for this month, so a ranged question must skip it and go to the model - the
 * worst case of erring toward true is one extra LLM call.
 */
const RANGE_WORDS: readonly string[] = [
  "hari ini",
  "today",
  "kemarin",
  "yesterday",
  "minggu ini",
  "this week",
  "minggu lalu",
  "last week",
  "bulan lalu",
  "last month",
  "tahun ini",
  "this year",
  "tahun lalu",
  "last year",
  "sejak",
  "sampai",
  "until",
  "between",
  "terakhir",
  "januari",
  "februari",
  "maret",
  "april",
  "mei",
  "juni",
  "juli",
  "agustus",
  "september",
  "oktober",
  "november",
  "desember",
  "january",
  "february",
  "march",
  "may",
  "june",
  "july",
  "august",
  "october",
  "december",
];

/**
 * True when the message names an explicit period. Accepts raw or normalized
 * text: it normalizes the same way the router does, so callers never have to
 * remember which form they hold.
 */
export function hasExplicitRange(text: string): boolean {
  const normalized = String(text ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return false;
  // "N hari/minggu/bulan/tahun terakhir|yang lalu|lalu|ke belakang",
  // "last/past N months", "N weeks ago".
  if (
    /\b\d+\s+(hari|minggu|bulan|tahun)\s+(terakhir|yang lalu|lalu|ke belakang)\b/.test(
      normalized,
    ) ||
    /\b(last|past|previous)\s+\d+\s+(day|week|month|year)s?\b/.test(normalized) ||
    /\b\d+\s+(day|week|month|year)s?\s+ago\b/.test(normalized)
  ) {
    return true;
  }
  // Any 4-digit year ("2025", "tahun 2024").
  if (/\b(19|20)\d{2}\b/.test(normalized)) return true;
  const padded = ` ${normalized} `;
  return RANGE_WORDS.some((word) => padded.includes(` ${word} `));
}

/**
 * The comparison window for a current range, aligned on the calendar rather
 * than on a day count:
 *   - full month        -> the whole previous month
 *   - month-to-date     -> the same day span of the previous month
 *   - year-to-date      -> the same span one year earlier
 *   - anything else     -> the same span shifted one month back
 * Returns null for an invalid/reversed range.
 */
export function previousCalendarRange(range: SpendingRange): SpendingRange | null {
  const from = parseYmd(range.from);
  const to = parseYmd(range.to);
  if (!from || !to || range.from > range.to) return null;

  if (from.d === 1 && from.y === to.y && from.m === to.m) {
    const isFullMonth = to.d === daysInMonth(to.y, to.m);
    if (isFullMonth) {
      const index = from.y * 12 + (from.m - 1) - 1;
      const y = Math.floor(index / 12);
      const m = (index % 12) + 1;
      return { from: toYmd(y, m, 1), to: toYmd(y, m, daysInMonth(y, m)) };
    }
    // Month-to-date: compare the same days of the previous month.
    return { from: shiftMonths(range.from, -1), to: shiftMonths(range.to, -1) };
  }

  if (from.d === 1 && from.m === 1 && from.y === to.y) {
    // Year-to-date: the same span last year.
    return { from: toYmd(from.y - 1, 1, 1), to: shiftMonths(range.to, -12) };
  }

  return { from: shiftMonths(range.from, -1), to: shiftMonths(range.to, -1) };
}
