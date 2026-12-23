/**
 * Small text helpers shared by the Pocky AI modules.
 *
 * Pure and dependency-free for node:test.
 */

import { normalizePockyText } from "./router.ts";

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

const GREETING_WORDS = new Set([
  "hai",
  "halo",
  "hello",
  "hi",
  "hey",
  "pocky",
  "pagi",
  "siang",
  "sore",
  "malam",
  "bro",
  "bang",
  "kak",
  "min",
  "ya",
  "yah",
  "dong",
]);

/**
 * True only when the message is essentially just a greeting ("hai pocky",
 * "pagi"). "Hai bagaimana cashflowku 3 bulan terakhir" starts with a greeting
 * but carries a real question, so it must not be answered with the canned
 * greeting text - and neither must an unknown extra word ("hai bingung",
 * "halo error"): only zero leftover words is a pure greeting.
 */
export function isPureGreeting(message: string): boolean {
  const normalized = normalizePockyText(message ?? "");
  if (!normalized) return true;
  if (/\d/.test(normalized) || normalized.includes("?")) return false;
  const rest = normalized
    .split(" ")
    .filter((word) => word.length > 0 && !GREETING_WORDS.has(word));
  return rest.length === 0;
}

const MONEY_JUDGMENT_RE =
  /\b(?:cukup|enough|sehat|healthy|aman|safe|worth|layak|gimana|bagaimana|how am|how is|how are|saran|advice|menurutmu|banding(?:kan|in)?|compare|vs|versus|lebih baik|better|harus gimana|kenapa|why|boros|hemat|prioritas|priority|risiko|risk)\b/;

/**
 * An assessment question about money ("saldo gue cukup ga", "budget sehat
 * ga"): it needs judgment, so a number dump template must not answer it.
 */
export function isNuancedMoneyQuestion(message: string): boolean {
  const normalized = normalizePockyText(message ?? "");
  return normalized.length > 0 && MONEY_JUDGMENT_RE.test(normalized);
}
