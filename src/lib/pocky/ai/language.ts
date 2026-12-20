/**
 * Per-message language hint for Pocky AI (ID/EN).
 *
 * The app language is only a default: a user with an Indonesian UI may write in
 * English (or the other way around), so the LLM turn is steered by the language
 * of the message itself. This module is pure (no IO, no imports) and only votes
 * on whole-word stopwords, so it is unit-testable with
 * `node --experimental-strip-types`.
 *
 * The heuristic is deliberately conservative: a message that is mixed, too
 * short ("halo pocky"), emoji-only or a tie between the two languages returns
 * null and the caller falls back to the app setting instead of guessing.
 */

/** Words that are (practically) only Indonesian, so each hit is a real vote. */
const INDONESIAN_WORDS = new Set([
  "aku",
  "apa",
  "banget",
  "belum",
  "berapa",
  "bisa",
  "bulan",
  "dan",
  "dari",
  "dengan",
  "dong",
  "gak",
  "gue",
  "gw",
  "hari",
  "hutang",
  "ini",
  "itu",
  "juga",
  "kalau",
  "kamu",
  "kok",
  "lo",
  "mau",
  "minggu",
  "nggak",
  "pengeluaran",
  "saldo",
  "saya",
  "sih",
  "sudah",
  "tadi",
  "tagihan",
  "tahun",
  "tidak",
  "tolong",
  "untuk",
  "utang",
  "yang",
]);

/** Words that are (practically) only English, so each hit is a real vote. */
const ENGLISH_WORDS = new Set([
  "and",
  "are",
  "balance",
  "can",
  "could",
  "did",
  "does",
  "for",
  "from",
  "has",
  "have",
  "how",
  "is",
  "last",
  "month",
  "much",
  "my",
  "not",
  "please",
  "show",
  "spending",
  "that",
  "the",
  "this",
  "today",
  "want",
  "was",
  "week",
  "were",
  "what",
  "with",
  "would",
  "year",
  "yesterday",
  "you",
  "your",
]);

/**
 * Language of one message, or null when unsure. Every alphabetic word is
 * lowercased and counted once per stopword hit; punctuation, numbers and
 * emoji are ignored by tokenization. A strict majority wins - a tie means the
 * message mixes both languages and no side is trusted.
 */
export function detectMessageLanguage(text: string): "id" | "en" | null {
  if (typeof text !== "string") return null;
  const words = text.toLowerCase().match(/[a-z]+/g);
  if (!words) return null;

  let indonesian = 0;
  let english = 0;
  for (const word of words) {
    if (INDONESIAN_WORDS.has(word)) indonesian += 1;
    if (ENGLISH_WORDS.has(word)) english += 1;
  }

  if (indonesian === english) return null;
  return indonesian > english ? "id" : "en";
}
