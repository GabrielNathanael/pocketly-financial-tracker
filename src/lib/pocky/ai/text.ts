/**
 * Small text helpers shared by the Pocky AI modules.
 *
 * Pure and dependency-free for node:test.
 */

/** Escape a literal string so it can be embedded in a RegExp. */
export function escapeRegExp(value: string): string {
  return String(value ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Length in Unicode code points. An emoji or any astral character counts once,
 * never twice like UTF-16 `.length` does.
 */
export function codePointLength(value: string): number {
  return Array.from(String(value ?? "")).length;
}

/** Truncate to `max` code points, appending an ellipsis only when cut. */
export function truncateCodePoints(value: string, max: number): string {
  const text = String(value ?? "");
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  return `${chars.slice(0, Math.max(0, max - 1)).join("")}…`;
}

/** First `max` code points, without adding an ellipsis. */
export function sliceCodePoints(value: string, max: number): string {
  return Array.from(String(value ?? "")).slice(0, Math.max(0, max)).join("");
}
