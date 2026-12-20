/**
 * Query shaping for the DB entity-name search (migration 072).
 *
 * Pocky resolves entity names in memory first; the trigram lookup only adds
 * typo-tolerant candidates. This module turns a free-form message into the
 * short queries that lookup runs. Pure and dependency-free (router normalizer
 * only), so it is testable in node:test.
 */

import { normalizePockyText } from "./router.ts";

/**
 * Function words (ID/EN) that never name an account or category, dropped
 * before pairing so "dari bca ke mandiri" keeps just bca, mandiri.
 */
const QUERY_STOPWORDS = new Set([
  "yang",
  "untuk",
  "dari",
  "dan",
  "atau",
  "dengan",
  "pada",
  "itu",
  "ini",
  "gue",
  "gw",
  "aku",
  "saya",
  "kamu",
  "kita",
  "punya",
  "dong",
  "sih",
  "aja",
  "saja",
  "the",
  "and",
  "or",
  "for",
  "from",
  "with",
  "this",
  "that",
  "my",
  "me",
]);

/**
 * Trigram queries for one message, most useful first: meaningful words,
 * then adjacent word pairs (a typo inside a multi-word name scores better as
 * a pair). Tokens shorter than 3 never share a trigram with a name, and
 * amount-like tokens starting with a digit are dropped. Capped so one chat
 * message costs a bounded number of lookups.
 */
export function extractEntityQueryTerms(text: string, maxTerms = 8): string[] {
  const tokens = normalizePockyText(text ?? "")
    .split(" ")
    .filter(
      (token) =>
        token.length >= 3 && !QUERY_STOPWORDS.has(token) && !/^\d/.test(token),
    );
  const terms: string[] = [];
  const seen = new Set<string>();
  const push = (term: string) => {
    if (terms.length >= maxTerms || seen.has(term)) return;
    seen.add(term);
    terms.push(term);
  };
  for (const token of tokens) push(token);
  for (let i = 0; i + 1 < tokens.length; i += 1) push(`${tokens[i]} ${tokens[i + 1]}`);
  return terms;
}
