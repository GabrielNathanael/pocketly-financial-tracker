/**
 * Calendar-date-string math ("YYYY-MM-DD") shared by the utilities helpers.
 * Dependency-free so node:test can load it with type stripping.
 */

const DAY_MS = 86_400_000;
const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** True for a real calendar date in "YYYY-MM-DD" shape (rejects 2026-99-99). */
export function isDateKey(value: string | null | undefined): value is string {
  if (!value) return false;
  const match = DATE_KEY_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function utcOf(dateKey: string): number {
  const [year, month, day] = dateKey.split("-").map(Number);
  return Date.UTC(year, month - 1, day);
}

export function addDaysKey(dateKey: string, days: number): string {
  const dt = new Date(utcOf(dateKey) + days * DAY_MS);
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(
    dt.getUTCDate(),
  )}`;
}

/** Whole days from `from` to `to` (positive when `to` is later). */
export function dateKeyDiff(from: string, to: string): number {
  return Math.round((utcOf(to) - utcOf(from)) / DAY_MS);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
