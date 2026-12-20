/**
 * Deterministic entity resolution for Pocky AI.
 *
 * The LLM only sees names in its context, so before a tool call the account
 * or category the user mentioned has to be mapped back to its id. Matching is
 * plain string work: exact whole-name matches win, then names whose words all
 * appear as whole tokens in the text (never inside another word). A tie
 * returns null - Pocky never guesses between two equally good candidates.
 *
 * Pure and dependency-free (only the shared normalizer), so it runs both in
 * the chat action and in node:test.
 */

import { normalizePockyText } from "./router.ts";

export interface NamedCandidate {
  id: string;
  name: string;
  /**
   * pg_trgm similarity (0..1) when the DB name search (migration 072)
   * enriched this candidate. Only ever a last-resort signal: a string match
   * always wins over it.
   */
  similarity?: number;
}

/** A candidate scored by the DB name search. */
export interface ScoredNamedCandidate extends NamedCandidate {
  similarity: number;
}

/**
 * Minimum DB similarity the resolver trusts. The SQL keeps everything above
 * 0.2; below this a hit is too weak to mean anything ("kopi" vs "Kantor").
 */
export const MIN_ENTITY_SIMILARITY = 0.35;

interface NormalizedCandidate {
  candidate: NamedCandidate;
  normalizedName: string;
  similarity?: number;
}

/** Normalizes names once, drops unusable ones and keeps one entry per id. */
function normalizeCandidates(candidates: NamedCandidate[]): NormalizedCandidate[] {
  const byId = new Map<string, NormalizedCandidate>();
  for (const candidate of candidates ?? []) {
    const normalizedName = normalizePockyText(candidate?.name ?? "");
    if (!normalizedName) continue;
    const similarity =
      typeof candidate.similarity === "number" && Number.isFinite(candidate.similarity)
        ? candidate.similarity
        : undefined;
    const existing = byId.get(candidate.id);
    if (!existing) {
      byId.set(candidate.id, { candidate, normalizedName, similarity });
      continue;
    }
    // Longest display name wins; the best similarity survives either way.
    const bestSimilarity = Math.max(existing.similarity ?? 0, similarity ?? 0) || undefined;
    byId.set(
      candidate.id,
      normalizedName.length > existing.normalizedName.length
        ? { candidate, normalizedName, similarity: bestSimilarity }
        : { ...existing, similarity: bestSimilarity },
    );
  }
  return [...byId.values()];
}

/**
 * Merge DB similarity hits into the loaded pool: one entry per id, the loaded
 * row (and its metadata) is kept, only the best similarity is attached.
 * Hits for ids outside the pool are dropped - a candidate without its
 * currency/type metadata could never be drafted safely.
 */
export function mergeEntityCandidates<T extends NamedCandidate>(
  candidates: T[],
  hits: ScoredNamedCandidate[],
): T[] {
  const byId = new Map<string, T>();
  for (const candidate of candidates ?? []) {
    if (!candidate?.id) continue;
    byId.set(candidate.id, candidate);
  }
  for (const hit of hits ?? []) {
    if (!hit?.id || typeof hit.similarity !== "number" || !Number.isFinite(hit.similarity)) continue;
    const existing = byId.get(hit.id);
    if (!existing) continue;
    if (hit.similarity > (existing.similarity ?? 0)) {
      byId.set(hit.id, { ...existing, similarity: hit.similarity });
    }
  }
  return [...byId.values()];
}

function containsPhrase(normalizedText: string, normalizedName: string): boolean {
  return ` ${normalizedText} `.includes(` ${normalizedName} `);
}

function tokenize(value: string): string[] {
  return value.split(" ").filter(Boolean);
}

/** True when `needle` appears as a contiguous token sequence in `haystack`. */
function containsTokenSequence(haystack: string[], needle: string[]): boolean {
  if (needle.length === 0 || needle.length > haystack.length) return false;
  for (let i = 0; i <= haystack.length - needle.length; i += 1) {
    let ok = true;
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

/**
 * True when every token of `needle` appears in `haystack` as a complete
 * token, in order (not necessarily adjacent). Token boundaries - never raw
 * substrings - so "Cash" cannot match "cashback".
 */
function containsTokenSubsequence(haystack: string[], needle: string[]): boolean {
  if (needle.length === 0) return false;
  let index = 0;
  for (const token of haystack) {
    if (token === needle[index]) index += 1;
    if (index === needle.length) return true;
  }
  return false;
}

/**
 * Longest strict prefix of a candidate name that the text mentions, e.g.
 * "bca" for "BCA Utama". Only used when no full name matched, and a tie
 * between two candidates still returns null (never guess).
 */
function longestPrefixHit(textTokens: string[], nameTokens: string[]): number {
  for (let length = nameTokens.length - 1; length >= 1; length -= 1) {
    if (containsTokenSequence(textTokens, nameTokens.slice(0, length))) return length;
  }
  return 0;
}

/** Longest match wins; two different candidates at the same length tie. */
function pickLongest(matches: NormalizedCandidate[]): NamedCandidate | null {
  if (matches.length === 0) return null;
  const longest = Math.max(...matches.map((entry) => entry.normalizedName.length));
  const winners = matches.filter((entry) => entry.normalizedName.length === longest);
  return winners.length === 1 ? winners[0].candidate : null;
}

/**
 * Last resort after every string layer failed: the unique best DB similarity
 * wins, a tie between two candidates stays ambiguous.
 */
function pickSimilarityCandidate(entries: NormalizedCandidate[]): NamedCandidate | null {
  const scored = entries.filter(
    (entry): entry is NormalizedCandidate & { similarity: number } =>
      typeof entry.similarity === "number" && entry.similarity >= MIN_ENTITY_SIMILARITY,
  );
  if (scored.length === 0) return null;
  const best = Math.max(...scored.map((entry) => entry.similarity));
  const winners = scored.filter((entry) => entry.similarity === best);
  if (winners.length !== 1) return null;
  return { ...winners[0].candidate, similarity: best };
}

/**
 * Best single candidate named in `text`, or null when nothing matches or two
 * different candidates tie at the winning length.
 */
export function matchNamedCandidate(
  text: string,
  candidates: NamedCandidate[],
): NamedCandidate | null {
  const normalizedText = normalizePockyText(text ?? "");
  if (!normalizedText) return null;
  const pool = normalizeCandidates(candidates);
  const exact = pool.filter((entry) => containsPhrase(normalizedText, entry.normalizedName));
  if (exact.length > 0) return pickLongest(exact);
  const textTokens = tokenize(normalizedText);
  // Fallback: the name's words appear as whole tokens (in order), so a name
  // can still match with extra words between them - but never inside another
  // word ("Cash" does not match "cashback").
  const contained = pool.filter((entry) =>
    containsTokenSubsequence(textTokens, tokenize(entry.normalizedName)),
  );
  if (contained.length > 0) return pickLongest(contained);

  // Last resort: a unique prefix ("BCA" for "BCA Utama"). Two candidates
  // sharing the prefix tie and resolve to null - never a guess.
  const prefixHits = pool
    .map((entry) => ({ entry, length: longestPrefixHit(textTokens, tokenize(entry.normalizedName)) }))
    .filter((hit) => hit.length > 0);
  if (prefixHits.length > 0) {
    const best = Math.max(...prefixHits.map((hit) => hit.length));
    const winners = prefixHits.filter((hit) => hit.length === best);
    return winners.length === 1 ? winners[0].entry.candidate : null;
  }

  // Nothing matched as a string: the DB name search may have flagged a typo
  // ("mandri" -> Mandiri). A tie between equally similar names is still null.
  return pickSimilarityCandidate(pool);
}

/**
 * Every distinct candidate named in `text`, longest name first. Used when a
 * message may mention several entities (e.g. "transfer dari BCA ke Mandiri").
 */
export function extractMentionedCandidates(
  text: string,
  candidates: NamedCandidate[],
): NamedCandidate[] {
  const normalizedText = normalizePockyText(text ?? "");
  if (!normalizedText) return [];
  const textTokens = tokenize(normalizedText);
  return normalizeCandidates(candidates)
    .filter((entry) => containsTokenSequence(textTokens, tokenize(entry.normalizedName)))
    .sort((a, b) => b.normalizedName.length - a.normalizedName.length)
    .map((entry) => entry.candidate);
}
