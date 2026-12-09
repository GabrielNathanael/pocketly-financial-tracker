/** Small pure helpers shared by the utilities tools (client-side math only). */

export function toFiniteNumber(value: number | string | null | undefined): number {
  const n = typeof value === "string" ? Number(value) : value;
  return Number.isFinite(n) ? (n as number) : 0;
}

/**
 * Parses a user-typed decimal that may use "," as decimal separator (id-ID)
 * or "." followed by "," thousands separators. When both appear, the last
 * separator is treated as the decimal point.
 */
export function parseNumberInput(value: string | null | undefined): number {
  if (value == null) return 0;
  const raw = String(value).trim().replace(/\s+/g, "").replace(/[^0-9.,-]/g, "");
  if (!raw || raw === "-") return 0;
  const lastDot = raw.lastIndexOf(".");
  const lastComma = raw.lastIndexOf(",");
  let normalized = raw;
  if (lastDot >= 0 && lastComma >= 0) {
    if (lastComma > lastDot) {
      normalized = raw.replace(/\./g, "").replace(",", ".");
    } else {
      normalized = raw.replace(/,/g, "");
    }
  } else if (lastComma >= 0) {
    normalized = raw.replace(",", ".");
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : 0;
}

export function medianOf(values: number[]): number {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

export function meanOf(values: number[]): number {
  const clean = values.filter((v) => Number.isFinite(v));
  if (clean.length === 0) return 0;
  return clean.reduce((sum, v) => sum + v, 0) / clean.length;
}

export function sumOf(values: number[]): number {
  return values.filter((v) => Number.isFinite(v)).reduce((sum, v) => sum + v, 0);
}

/** Percent change from `from` to `to`, or null when the base is not positive. */
export function percentChange(from: number, to: number): number | null {
  if (!(from > 0)) return null;
  return ((to - from) / from) * 100;
}

/** Formats a number as a percent string with a sign flag for changes. */
export function formatPercent(value: number | null | undefined, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return "-";
  return `${value.toFixed(digits)}%`;
}
