/**
 * Deterministic FAQ ("how do I...") matcher for Pocky AI.
 *
 * A message counts as a FAQ only when BOTH hold:
 *   1. it asks how something works - one of HOW_TO_PATTERNS, and
 *   2. it names a feature - one of TOPIC_PATTERNS.
 *
 * It is deliberately NOT a FAQ when it looks like a question about the
 * user's own data, so the FAQ short-circuit can never hijack a data question
 * that should go through the router + tools. Negative rules (any one rejects):
 *   - a hard data marker (see HARD_DATA_MARKERS): "berapa", "total", "saldo",
 *     ownership words ("gue", "punya", "milik"), period words ("bulan ini",
 *     "kemarin", "bulan lalu", "terakhir"), "status", "nomor";
 *   - an amount-like number ("500rb", "1,5jt", "Rp 500.000");
 *   - a 4-digit year (1900-2099), e.g. "split bill 2024";
 *   - the message ends with "?" AND contains a question data word
 *     ("transaksi", "akun", "rekening", "tagihan", "kemarin", "terakhir",
 *     "hari ini", "minggu ini", "tahun ini", "gue", "saya", "punya"),
 *     e.g. "split bill gue?".
 *
 * Matching is whole-word against a lowercase, punctuation-free form, so
 * "tag" never matches "tagihan" and "cara" never matches "acar".
 *
 * Pure (besides the shared normalizer) and dependency-free for node:test.
 */

import { normalizePockyText } from "./router.ts";

export type FaqTopic =
  | "splitBill"
  | "splitPayment"
  | "budget"
  | "import"
  | "tags"
  | "recurring"
  | "debts"
  | "goals"
  | "investments"
  | "creditCards"
  | "pocky"
  | "privacy";

/**
 * How-to phrasings (ID + EN), matched as whole words. "cara" already covers
 * "cara pakai"; "how do i" covers "how do I record my portion...".
 */
const HOW_TO_PATTERNS: readonly string[] = [
  "gimana",
  "cara",
  "how to",
  "how do i",
  "how can i",
  "how does",
  "apa itu",
  "what is",
  "where is",
  "di mana",
  "dimana",
  "bisa gak",
  "bisa ga",
  "bisa nggak",
  "help me",
];

/**
 * Topic keywords, ordered most specific first: the first matching row wins
 * ("split bill" before "split payment", "privacy" before "pocky").
 */
const TOPIC_PATTERNS: ReadonlyArray<{ topic: FaqTopic; keywords: readonly string[] }> = [
  {
    topic: "splitBill",
    keywords: ["split bill", "splitbill", "patungan", "shared bill"],
  },
  {
    topic: "splitPayment",
    keywords: ["split payment", "split pembayaran", "pembayaran terbagi"],
  },
  { topic: "budget", keywords: ["budget", "anggaran"] },
  { topic: "import", keywords: ["import", "impor"] },
  { topic: "tags", keywords: ["tag", "tags", "label"] },
  {
    topic: "recurring",
    keywords: ["recurring", "langganan", "subscription", "subscribe"],
  },
  { topic: "debts", keywords: ["utang", "hutang", "piutang", "debt"] },
  { topic: "goals", keywords: ["goal", "target", "tabungan"] },
  {
    topic: "investments",
    keywords: [
      "investasi",
      "investment",
      "saham",
      "portfolio",
      "portofolio",
      "crypto",
      "kripto",
      "etf",
    ],
  },
  { topic: "creditCards", keywords: ["kartu kredit", "credit card"] },
  { topic: "privacy", keywords: ["privasi", "privacy"] },
  { topic: "pocky", keywords: ["pocky"] },
];

/**
 * Hard data markers: the message is about the user's own numbers, never a
 * how-to, even when it also contains a how-to word. Ownership words, period
 * words, "status"/"nomor" and amount-like numbers all point at real data
 * ("status kartu kredit gue", "split bill bulan lalu", "import 500rb").
 */
const HARD_DATA_MARKERS: readonly string[] = [
  "berapa",
  "total",
  "list",
  "belum dibayar",
  "punya gue",
  "bulan ini",
  "saldo",
  // ownership
  "gue",
  "gw",
  "aku",
  "saya",
  "punya",
  "milik",
  // status/identity
  "status",
  "nomor",
  // periods
  "kemarin",
  "tadi",
  "terakhir",
  "bulan lalu",
  "minggu ini",
  "minggu lalu",
  "tahun ini",
  "tahun lalu",
  "hari ini",
  "this month",
  "last month",
  "this week",
  "last week",
  "this year",
  "last year",
  "yesterday",
  "today",
];

/** Amount-like numbers ("500rb", "1,5jt", "Rp 500.000") are data, not tutorial. */
const AMOUNT_MARKER_RE = /(?:rp\.?\s*)?\d+(?:[.,]\d+)?\s*(?:rb|ribu|k|jt|juta|m)\b|rp\.?\s*\d/i;

/**
 * Softer data words: only decisive when the message ends with "?" (a bare
 * "split bill kemarin" is data, "split bill kemarin?" definitely is).
 */
const QUESTION_DATA_WORDS: readonly string[] = [
  "transaksi",
  "akun",
  "rekening",
  "tagihan",
  "kemarin",
  "terakhir",
  "hari ini",
  "minggu ini",
  "tahun ini",
  "gue",
  "saya",
  "punya",
];

/** Whole-word phrase match against a normalized (lowercase) text. */
function containsPhrase(normalized: string, phrase: string): boolean {
  return ` ${normalized} `.includes(` ${phrase} `);
}

function containsAny(normalized: string, phrases: readonly string[]): boolean {
  return phrases.some((phrase) => containsPhrase(normalized, phrase));
}

/**
 * Returns the FAQ topic when `text` is a how-to question about a feature,
 * otherwise null. Conservative by design: unsure messages return null so the
 * normal router/tools path handles them.
 */
export function matchFaqQuestion(text: string): FaqTopic | null {
  if (typeof text !== "string" || text.trim().length === 0) return null;

  const normalized = normalizePockyText(text);

  // Negative rules: data questions are never FAQ.
  if (/\b(?:19|20)\d{2}\b/.test(normalized)) return null;
  if (AMOUNT_MARKER_RE.test(normalized)) return null;
  if (containsAny(normalized, HARD_DATA_MARKERS)) return null;
  if (text.trim().endsWith("?") && containsAny(normalized, QUESTION_DATA_WORDS)) {
    return null;
  }

  // Rule (a): a how-to phrasing.
  if (!containsAny(normalized, HOW_TO_PATTERNS)) return null;

  // Rule (b): a feature keyword.
  for (const entry of TOPIC_PATTERNS) {
    if (entry.keywords.some((keyword) => containsPhrase(normalized, keyword))) {
      return entry.topic;
    }
  }
  return null;
}
