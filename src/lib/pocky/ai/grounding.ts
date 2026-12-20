/**
 * Number grounding check for Pocky AI answers.
 *
 * An answer may only cite numbers that exist in the tool data it was built
 * from. This module extracts every number from the answer and from the tool
 * result and flags the ones the answer invented. By default the check is
 * shadow/log only and never changes the answer; the caller may opt into strict
 * mode (see shouldBlockUngroundedAnswer) to swap in a safe fallback instead.
 *
 * Extraction rules (ID + EN, documented on purpose):
 *   - currency prefixes are ignored, not numeric: "Rp", "IDR", "$", "USD",
 *     "SGD" -> "Rp 85.000" is 85000, "$30.00" is 30;
 *   - scale suffixes multiply: rb/ribu/k x1.000, jt/juta/mio x1.000.000;
 *   - separators: when both "." and "," appear the LAST one is the decimal;
 *     a single "." followed by exactly 3 digits is Indonesian thousands
 *     ("85.000" -> 85000); a "," followed by exactly 3 digits is English
 *     thousands ("1,500" -> 1500); otherwise "," is a decimal ("1,5" -> 1.5);
 *   - signs are ignored: "-Rp 1.666.818" yields the magnitude 1666818;
 *   - duplicates are collapsed, first occurrence wins.
 *
 * checkNumbersGrounded() compares the answer's numbers against the tool
 * data's numbers (JSON.stringify run through the same extractor, plus every
 * raw numeric leaf, so exponents and nested objects survive). Matching is
 * exact after this normalization.
 *
 * What is ignored: percentages in the answer ("45%" -> stripped, they are
 * derived ratios). What is NOT ignored: small numbers 1-12 (month/day/count
 * noise is kept and simply reported - in shadow mode a false positive costs
 * nothing, which is why strict mode stays opt-in). With empty or null tool
 * data there is nothing to ground against, so the check passes (conservative
 * default).
 *
 * Pure and dependency-free for node:test.
 */

const SUFFIX_MULTIPLIERS: Record<string, number> = {
  rb: 1_000,
  ribu: 1_000,
  k: 1_000,
  jt: 1_000_000,
  juta: 1_000_000,
  mio: 1_000_000,
};

/**
 * One number-ish token. Group indices: 1 number, 2 multi-letter suffix,
 * 3 "k". Currency prefixes are consumed but not captured.
 */
function createNumberTokenRegex(): RegExp {
  return /(?<![\p{L}\p{N}])(?:rp\.?\s*|\$|usd\s*|idr\s*|sgd\s*)?(\d[\d.,]*)(?:(?:\s*(ribu|juta|mio|rb|jt))|(k))?(?![\p{L}\p{N}])/giu;
}

/** Parse one numeric core leniently (never throws, NaN -> null). */
function parseNumberToken(raw: string, suffix: string): number | null {
  const cleaned = raw.replace(/[.,]+$/, "");
  if (!cleaned) return null;

  const hasDot = cleaned.includes(".");
  const hasComma = cleaned.includes(",");
  let value: number;

  if (hasDot && hasComma) {
    const decimalSep = cleaned.lastIndexOf(".") > cleaned.lastIndexOf(",") ? "." : ",";
    const thousandSep = decimalSep === "." ? "," : ".";
    value = Number(cleaned.split(thousandSep).join("").replace(decimalSep, "."));
  } else if (hasComma) {
    const parts = cleaned.split(",");
    if (parts.length > 1 && parts.slice(1).every((part) => part.length === 3)) {
      value = Number(parts.join("")); // "1,500,000" / "1,500" English thousands
    } else {
      value = Number(parts.join(".")); // "1,5" decimal comma
    }
  } else if (hasDot) {
    const parts = cleaned.split(".");
    const last = parts[parts.length - 1];
    if (
      parts.length > 1 &&
      last.length === 3 &&
      parts.slice(1).every((part) => part.length === 3)
    ) {
      value = Number(parts.join("")); // "85.000" Indonesian thousands
    } else {
      value = Number(`${parts.slice(0, -1).join("")}.${last}`); // "30.00" decimal
    }
  } else {
    value = Number(cleaned);
  }

  if (!Number.isFinite(value)) return null;
  return value * (SUFFIX_MULTIPLIERS[suffix] ?? 1);
}

/**
 * Every distinct number in `text`, normalized and deduped.
 * "Rp 85.000", "85rb", "1,5jt", "$30.00" and plain "3" are all understood.
 */
export function extractNumbers(text: string): number[] {
  if (typeof text !== "string" || text.length === 0) return [];

  const out: number[] = [];
  const seen = new Set<number>();
  for (const match of text.matchAll(createNumberTokenRegex())) {
    const suffix = (match[2] ?? match[3] ?? "").toLowerCase();
    const value = parseNumberToken(match[1] ?? "", suffix);
    if (value === null || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

/** Percentages are derived ratios, not facts, so they are not grounded. */
function stripPercentages(answer: string): string {
  return answer.replace(/\d+(?:[.,]\d+)?\s*%/gu, " ");
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return "";
  }
}

/** Adds every finite numeric leaf, so exponents and nested objects survive. */
function collectNumericLeaves(value: unknown, out: Set<number>): void {
  if (typeof value === "number") {
    if (Number.isFinite(value)) out.add(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectNumericLeaves(item, out);
    return;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value as Record<string, unknown>)) {
      collectNumericLeaves(item, out);
    }
  }
}

/**
 * Checks every number in `answer` against the numbers present in `toolData`.
 * Conservative: null/undefined (or numberless) tool data passes.
 */
export function checkNumbersGrounded(
  answer: string,
  toolData: unknown,
): { ok: boolean; ungrounded: number[] } {
  if (toolData === null || toolData === undefined) {
    return { ok: true, ungrounded: [] };
  }

  const grounded = new Set<number>();
  for (const value of extractNumbers(safeStringify(toolData))) grounded.add(value);
  collectNumericLeaves(toolData, grounded);

  // Nothing to ground against: do not accuse the answer.
  if (grounded.size === 0) return { ok: true, ungrounded: [] };

  const ungrounded: number[] = [];
  const seen = new Set<number>();
  for (const value of extractNumbers(stripPercentages(answer))) {
    if (grounded.has(value) || seen.has(value)) continue;
    seen.add(value);
    ungrounded.push(value);
  }
  return { ok: ungrounded.length === 0, ungrounded };
}

/**
 * Strict-mode decision: block an answer only when `strict` is on AND it cites
 * at least one number that is not grounded in the tool data. With strict off
 * (the default) this is always false, so the shadow check keeps logging
 * without ever changing the answer.
 */
export function shouldBlockUngroundedAnswer(
  answer: string,
  toolData: unknown,
  strict: boolean,
): boolean {
  if (!strict) return false;
  return !checkNumbersGrounded(answer, toolData).ok;
}
