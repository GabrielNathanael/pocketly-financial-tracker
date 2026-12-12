/** Small pure helpers shared by the utilities tools (client-side math only). */

export function toFiniteNumber(value: number | string | null | undefined): number {
  const n = typeof value === "string" ? Number(value) : value;
  return Number.isFinite(n) ? (n as number) : 0;
}

function normalizeMantissa(raw: string): string | null {
  const lastDot = raw.lastIndexOf(".");
  const lastComma = raw.lastIndexOf(",");
  const count = (ch: string) => raw.split(ch).length - 1;
  if (lastDot >= 0 && lastComma >= 0) {
    // Both separators: the last one is the decimal point, the other is
    // a thousands separator.
    const decimalChar = lastComma > lastDot ? "," : ".";
    const thousandsChar = decimalChar === "," ? "." : ",";
    const parts = raw.split(decimalChar);
    if (parts.length !== 2) return null;
    const intPart = parts[0].split(thousandsChar).join("");
    const fracPart = parts[1].split(thousandsChar).join("");
    return `${intPart}.${fracPart}`;
  }
  if (lastComma >= 0) {
    // Repeated commas are thousands separators ("1,234,567"); a single
    // comma is the id-ID decimal separator.
    if (count(",") > 1) return raw.split(",").join("");
    return raw.replace(",", ".");
  }
  if (lastDot >= 0 && count(".") > 1) {
    // Repeated dots are id-ID thousands separators ("1.234.567").
    return raw.split(".").join("");
  }
  return raw;
}

/**
 * Parses a user-typed decimal that may use "," as decimal separator (id-ID)
 * or "." followed by "," thousands separators. When both appear, the last
 * separator is treated as the decimal point. Grouped thousands with a
 * single separator type and an optional exponent suffix are also handled,
 * so "1.234.567", "1,234,567", and "1e6" parse correctly instead of
 * collapsing to 0. Returns null for empty/invalid input.
 */
export function parseNumberInputOrNull(
  value: string | null | undefined,
): number | null {
  if (value == null) return null;
  const compact = String(value).trim().replace(/\s+/g, "");
  if (!compact || compact === "-") return null;
  const matchPattern = /^([0-9.,-]+)(?:[eE]([+-]?[0-9]+))?$/;
  let match = compact.match(matchPattern);
  if (!match) {
    match = compact.replace(/[^0-9.,eE+-]/gi, "").match(matchPattern);
    if (!match) return null;
  }
  const normalized = normalizeMantissa(match[1]);
  if (normalized === null) return null;
  const n = Number(match[2] ? `${normalized}e${match[2]}` : normalized);
  return Number.isFinite(n) ? n : null;
}

export function parseNumberInput(value: string | null | undefined): number {
  return parseNumberInputOrNull(value) ?? 0;
}

/** Shared clamp for calculator inputs; non-finite values fall back to min. */
export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** Clamp a percent value to 0..100. */
export function clampPercent(value: number): number {
  return clamp(value, 0, 100);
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
