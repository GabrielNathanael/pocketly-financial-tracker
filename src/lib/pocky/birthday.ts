/**
 * Birthday matching for Pocky's greeting.
 *
 * Pure by design: `birthDate` is the stored calendar date (YYYY-MM-DD)
 * and `todayYmd` is today in the user's EFFECTIVE timezone (YYYY-MM-DD),
 * so the birthday follows the same zone as the rest of the app and this
 * module never touches the device clock.
 *
 * Feb 29 birthdays are celebrated on Feb 28 in non-leap years (the last
 * day of February), never on Mar 1.
 */

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function parseYmd(
  value: string | null | undefined,
): { year: number; month: number; day: number } | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function isPockyBirthday(
  birthDate: string | null | undefined,
  todayYmd: string,
): boolean {
  const birth = parseYmd(birthDate);
  const today = parseYmd(todayYmd);
  if (!birth || !today) return false;
  if (birth.month === 2 && birth.day === 29 && !isLeapYear(today.year)) {
    return today.month === 2 && today.day === 28;
  }
  return today.month === birth.month && today.day === birth.day;
}
