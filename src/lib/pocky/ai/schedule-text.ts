/**
 * Deterministic schedule parsing for Pocky's recurring drafts: the interval
 * ("tiap 2 minggu", "every 3 months") and the start date ("mulai tanggal 5",
 * "besok", "5 januari"). Pure and dependency-free for node:test - the builder
 * in orchestrate.ts only defaults when nothing was named.
 */

import { normalizePockyText } from "./router.ts";

export type RecurringFrequency = "daily" | "weekly" | "monthly" | "yearly";

/** Unit word -> frequency the recurring payload understands. */
const UNIT_FREQUENCY: Record<string, RecurringFrequency> = {
  hari: "daily",
  day: "daily",
  minggu: "weekly",
  week: "weekly",
  bulan: "monthly",
  month: "monthly",
  tahun: "yearly",
  year: "yearly",
};

/** Month names (ID + EN) -> 1-based month number. */
const MONTH_NUMBER: Record<string, number> = {
  januari: 1,
  january: 1,
  februari: 2,
  february: 2,
  maret: 3,
  march: 3,
  april: 4,
  mei: 5,
  may: 5,
  juni: 6,
  june: 6,
  juli: 7,
  july: 7,
  agustus: 8,
  august: 8,
  september: 9,
  oktober: 10,
  october: 10,
  november: 11,
  desember: 12,
  december: 12,
};

export interface ParsedRecurringInterval {
  frequency: RecurringFrequency;
  /** Every N units ("tiap 2 minggu" -> 2); 1 when just the unit was named. */
  intervalCount: number;
  /** The matched phrase, so the draft name can drop it. */
  word: string;
}

/** Cap of the interval count: the payload accepts a small every-N value. */
const INTERVAL_MAX = 12;

/**
 * The interval named in the text, or null. "tiap/setiap/every" plus a unit
 * (optionally with a count) is the only accepted shape: a bare "minggu" in a
 * name is not an interval.
 */
export function extractRecurringInterval(
  text: string,
): ParsedRecurringInterval | null {
  const normalized = normalizePockyText(text ?? "");
  if (!normalized) return null;
  const withCount =
    /\b(?:tiap|setiap|every)\s+(\d{1,2})\s+(hari|minggu|bulan|tahun|days?|weeks?|months?|years?)\b/.exec(
      normalized,
    );
  if (withCount) {
    const count = Number(withCount[1]);
    const frequency = UNIT_FREQUENCY[withCount[2].replace(/s$/, "")];
    if (frequency && count >= 1 && count <= INTERVAL_MAX) {
      return { frequency, intervalCount: count, word: withCount[0] };
    }
  }
  const single =
    /\b(?:tiap|setiap|every)\s+(hari|minggu|bulan|tahun|days?|weeks?|months?|years?)\b/.exec(
      normalized,
    );
  if (single && UNIT_FREQUENCY[single[1].replace(/s$/, "")]) {
    return {
      frequency: UNIT_FREQUENCY[single[1].replace(/s$/, "")],
      intervalCount: 1,
      word: single[0],
    };
  }
  return null;
}

export interface ParsedStartDate {
  /** YYYY-MM-DD, never before today for a "next occurrence" reading. */
  date: string;
  /** The matched phrase, so the draft name can drop it. */
  word: string;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function toYmd(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function addDays(today: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today);
  if (!match) return today;
  const dt = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days),
  );
  return toYmd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/**
 * One concrete start date named in the text, or null: "besok/tomorrow",
 * "lusa", "5 januari [2027]", "tanggal 5". A day of month already passed
 * rolls to the next month (the start of a schedule is in the future).
 */
export function extractStartDate(
  text: string,
  today: string,
): ParsedStartDate | null {
  const base = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(today ?? ""));
  if (!base) return null;
  const year = Number(base[1]);
  const month = Number(base[2]);
  const day = Number(base[3]);
  const normalized = normalizePockyText(text ?? "");
  if (!normalized) return null;
  const has = (phrase: string) => ` ${normalized} `.includes(` ${phrase} `);

  if (has("lusa")) return { date: addDays(today, 2), word: "lusa" };
  if (has("besok")) return { date: addDays(today, 1), word: "besok" };
  if (has("tomorrow")) return { date: addDays(today, 1), word: "tomorrow" };

  const dayMonth = /\b(\d{1,2})\s+([a-z]+)(?:\s+(\d{4}))?\b/.exec(normalized);
  if (dayMonth) {
    const namedMonth = MONTH_NUMBER[dayMonth[2]];
    const namedDay = Number(dayMonth[1]);
    if (namedMonth !== undefined && namedDay >= 1 && namedDay <= 31) {
      const explicitYear = dayMonth[3] ? Number(dayMonth[3]) : null;
      const resolvedYear =
        explicitYear ??
        (namedMonth < month || (namedMonth === month && namedDay < day)
          ? year + 1
          : year);
      const resolvedDay = Math.min(namedDay, daysInMonth(resolvedYear, namedMonth));
      return {
        date: toYmd(resolvedYear, namedMonth, resolvedDay),
        word: dayMonth[0],
      };
    }
  }

  const dayOnly = /\b(?:tanggal|tgl)\s+(\d{1,2})\b/.exec(normalized);
  if (dayOnly) {
    const namedDay = Number(dayOnly[1]);
    if (namedDay >= 1 && namedDay <= 31) {
      const resolvedMonth = namedDay >= day ? month : month === 12 ? 1 : month + 1;
      const resolvedYear = resolvedMonth < month ? year + 1 : year;
      const resolvedDay = Math.min(namedDay, daysInMonth(resolvedYear, resolvedMonth));
      return {
        date: toYmd(resolvedYear, resolvedMonth, resolvedDay),
        word: dayOnly[0],
      };
    }
  }
  return null;
}
