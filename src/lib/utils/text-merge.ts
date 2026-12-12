import { getCleanDescription } from "@/lib/utils/description";
import {
  normalizeStoredItems,
  parseItemsFromDescription,
  parseItemsSummary,
  splitItemsRespectingParens,
  type TransactionItem,
} from "@/lib/utils/transaction-items";

/**
 * Pure text-merge helpers for the "Satukan Nama Item" utility.
 *
 * A mapping replaces one phrase with another:
 *   - clean description text (outside every `[...]` system bracket), and/or
 *   - specific item names (stored JSONB `items`, plus the legacy
 *     `[Items: ...]` mirror inside the description).
 *
 * Matching is case-insensitive whole-phrase with letter/digit boundaries, so
 * `deterjen` never fires inside a longer word. System brackets such as
 * `[Charges: ...]`, `[Ref:...]` and `[Memo: ...]` are never rewritten.
 * Per-hit selection mirrors the Spending Group / Buy Cycle exclusion model:
 * a transaction can be excluded wholesale, or individual item hits inside it
 * can be excluded while the rest still applies.
 */

export interface TextMergeScope {
  description: boolean;
  items: boolean;
}

export type TextMergeMode = "exact" | "fuzzy";

export interface TextMergeMapping {
  oldText: string;
  newText: string;
  scope: TextMergeScope;
  /** Defaults to "exact" (whole-phrase) when omitted. */
  mode?: TextMergeMode;
  /** Similarity threshold for fuzzy mode (0.6–0.9), Power Query style. */
  threshold?: number;
}

export interface TextMergeHit {
  kind: "description" | "item";
  before: string;
  after: string;
  /** Index into the effective item list; set for item hits only. */
  itemIndex?: number;
  /** Fuzzy similarity score (0–1); set only for fuzzy hits. */
  score?: number;
}

export interface FuzzyPhraseMatch {
  start: number;
  end: number;
  score: number;
}

interface MergeToken {
  norm: string;
  start: number;
  end: number;
}

function tokenizeWithOffsets(text: string): MergeToken[] {
  const tokens: MergeToken[] = [];
  for (const match of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    const start = match.index ?? 0;
    tokens.push({
      norm: match[0].toLowerCase(),
      start,
      end: start + match[0].length,
    });
  }
  return tokens;
}

function levenshteinRatio(a: string, b: string): number {
  const ac = Array.from(a);
  const bc = Array.from(b);
  if (ac.length === 0 && bc.length === 0) return 1;
  if (ac.length === 0 || bc.length === 0) return 0;
  let prev = Array.from({ length: bc.length + 1 }, (_, j) => j);
  for (let i = 1; i <= ac.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= bc.length; j += 1) {
      const cost = ac[i - 1] === bc[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = cur;
  }
  const dist = prev[bc.length];
  return 1 - dist / Math.max(ac.length, bc.length);
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let intersection = 0;
  for (const token of a) if (b.has(token)) intersection += 1;
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Best fuzzy window match of `oldText` inside `text`, Power Query style:
 * slide token windows of size n-1/n/n+1 over the text tokens and score each
 * window by max(Jaccard token similarity, Levenshtein ratio). Returns the
 * winning span (original-text offsets) when its score reaches `threshold`.
 */
export function findFuzzyPhraseMatch(
  text: string,
  oldText: string,
  threshold: number,
  fromIndex = 0,
  cache?: Map<string, FuzzyPhraseMatch | null>,
): FuzzyPhraseMatch | null {
  const cacheKey = fromIndex === 0 ? text : null;
  if (cache && cacheKey !== null && cache.has(cacheKey)) {
    return cache.get(cacheKey) ?? null;
  }
  const result = findFuzzyPhraseMatchUncached(text, oldText, threshold, fromIndex);
  if (cache && cacheKey !== null) cache.set(cacheKey, result);
  return result;
}

function findFuzzyPhraseMatchUncached(
  text: string,
  oldText: string,
  threshold: number,
  fromIndex: number,
): FuzzyPhraseMatch | null {
  const oldTokens = tokenizeWithOffsets(oldText).map((t) => t.norm);
  if (oldTokens.length === 0 || !text) return null;
  const tokens = tokenizeWithOffsets(text).filter((t) => t.end > fromIndex);
  if (tokens.length === 0) return null;

  const oldSet = new Set(oldTokens);
  const oldStr = oldTokens.join(" ");
  const n = oldTokens.length;
  const sizes = Array.from(new Set([n, n - 1, n + 1].filter((s) => s >= 1)));

  let best: FuzzyPhraseMatch | null = null;
  for (const size of sizes) {
    if (size > tokens.length) continue;
    for (let i = 0; i + size <= tokens.length; i += 1) {
      const windowTokens = tokens.slice(i, i + size);
      const winSet = new Set(windowTokens.map((t) => t.norm));
      const winStr = windowTokens.map((t) => t.norm).join(" ");
      const score = Math.max(
        jaccardSimilarity(winSet, oldSet),
        levenshteinRatio(winStr, oldStr),
      );
      if (score >= threshold - 1e-9 && (!best || score > best.score + 1e-9)) {
        best = {
          start: windowTokens[0].start,
          end: windowTokens[windowTokens.length - 1].end,
          score,
        };
      }
    }
  }
  return best;
}

/**
 * Replace fuzzy matches of `oldText` in `text` (best window first, scanning
 * forward past each replacement so a replacement that itself resembles the
 * old phrase cannot loop). Returns the minimum score among replacements.
 */
export function replaceFuzzyPhrase(
  text: string,
  oldText: string,
  newText: string,
  threshold: number,
  cache?: Map<string, FuzzyPhraseMatch | null>,
): { result: string; count: number; minScore: number } {
  if (!text || !oldText.trim()) return { result: text, count: 0, minScore: 1 };
  let result = text;
  let count = 0;
  let minScore = 1;
  let cursor = 0;
  for (let guard = 0; guard < 20; guard += 1) {
    const match = findFuzzyPhraseMatch(result, oldText, threshold, cursor, cache);
    if (!match) break;
    const matched = result.slice(match.start, match.end);
    const replacement = adaptCase(matched, newText);
    result = result.slice(0, match.start) + replacement + result.slice(match.end);
    count += 1;
    minScore = Math.min(minScore, match.score);
    cursor = match.start + replacement.length;
  }
  return { result, count, minScore };
}

export function normalizeMergePhrase(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Capitalisation follows the matched text: UPPER stays upper, Title stays titled. */
function adaptCase(matched: string, replacement: string): string {
  const letters = matched.replace(/[^\p{L}]/gu, "");
  if (!letters) return replacement;
  if (
    letters.length > 1 &&
    letters === letters.toUpperCase() &&
    letters !== letters.toLowerCase()
  ) {
    return replacement.toUpperCase();
  }
  const first = matched.charAt(0);
  const firstIsUpperLetter =
    first !== first.toLowerCase() && first === first.toUpperCase() && /\p{L}/u.test(first);
  if (firstIsUpperLetter) {
    const head = replacement.charAt(0);
    if (/\p{L}/u.test(head)) {
      return head.toUpperCase() + replacement.slice(1);
    }
  }
  return replacement;
}

/** Replace every whole-phrase, case-insensitive occurrence of `oldText` in `text`. */
export function replaceMergePhrase(
  text: string,
  oldText: string,
  newText: string,
): { result: string; count: number } {
  const phrase = oldText.trim().replace(/\s+/g, " ");
  if (!text || !phrase) return { result: text, count: 0 };
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])${phrase.split(" ").map(escapeRegExp).join("\\s+")}(?![\\p{L}\\p{N}])`,
    "giu",
  );
  let count = 0;
  const result = text.replace(pattern, (matched) => {
    count += 1;
    return adaptCase(matched, newText);
  });
  return { result, count };
}

export interface TextMergeSelection {
  /** Rewrite the clean (outside-bracket) description hit. */
  description: boolean;
  /**
   * Effective-item indexes to rewrite. `null` means every item (the old
   * all-items behaviour); an empty set means no item hit applies.
   */
  itemIndexes: ReadonlySet<number> | null;
}

/**
 * Rewrite a raw transaction description for a mapping selection.
 * Outside-bracket text is replaced only when selection.description is on;
 * an `[Items: ...]` bracket is rewritten per selected item segment so
 * excluded items inside the same bracket stay byte-identical. Every other
 * bracket stays byte-identical either way.
 */
export function rewriteDescriptionForMergeSelection(
  rawDescription: string | null | undefined,
  oldText: string,
  newText: string,
  selection: TextMergeSelection,
  options?: { mode?: TextMergeMode; threshold?: number },
): { result: string | null; changed: boolean } {
  const fuzzy = options?.mode === "fuzzy";
  const threshold = options?.threshold ?? 0.8;
  const replaceSegment = (segment: string): { result: string; count: number } =>
    fuzzy
      ? replaceFuzzyPhrase(segment, oldText, newText, threshold)
      : replaceMergePhrase(segment, oldText, newText);
  if (!rawDescription) return { result: rawDescription ?? null, changed: false };
  const { description, itemIndexes } = selection;
  const wantsItems = itemIndexes === null || itemIndexes.size > 0;
  if (!description && !wantsItems) {
    return { result: rawDescription, changed: false };
  }

  let result = "";
  let changed = false;
  let i = 0;
  let plainStart = 0;

  const flushPlain = (end: number) => {
    const segment = rawDescription.slice(plainStart, end);
    if (!segment) return;
    if (description) {
      const replaced = replaceSegment(segment);
      if (replaced.count > 0) changed = true;
      result += replaced.result;
    } else {
      result += segment;
    }
  };

  while (i < rawDescription.length) {
    if (rawDescription[i] !== "[") {
      i += 1;
      continue;
    }
    // Find the balanced closing bracket for this block.
    let depth = 0;
    let close = -1;
    for (let j = i; j < rawDescription.length; j += 1) {
      if (rawDescription[j] === "[") depth += 1;
      else if (rawDescription[j] === "]") {
        depth -= 1;
        if (depth === 0) {
          close = j;
          break;
        }
      }
    }
    if (close === -1) break; // Unbalanced: treat the rest as plain text below.

    flushPlain(i);

    const block = rawDescription.slice(i, close + 1);
    const marker = block.match(/^\[([A-Za-z][A-Za-z ]*?):/)?.[0] ?? null;
    const tagName = marker?.slice(1, -1).trim().toLowerCase() ?? "";
    if (wantsItems && tagName === "items" && marker) {
      const inner = block.slice(marker.length, -1);
      if (itemIndexes === null) {
        const replaced = replaceSegment(inner);
        if (replaced.count > 0) changed = true;
        result += `${marker}${replaced.result}]`;
      } else {
        const segments = splitItemsRespectingParens(inner);
        const parsed = parseItemsSummary(inner);
        if (segments.length > 0 && parsed.length === segments.length) {
          const nextSegments = segments.map((segment, index) =>
            itemIndexes.has(index) ? replaceSegment(segment).result : segment,
          );
          const lead = inner.startsWith(" ") ? " " : "";
          const nextBlock = `${marker}${lead}${nextSegments.join(", ")}]`;
          if (nextBlock !== block) changed = true;
          result += nextBlock;
        } else if (
          parsed.length > 0 &&
          parsed.every((_, index) => itemIndexes.has(index))
        ) {
          // Segment alignment is unreliable, but every item is selected:
          // a whole-inner replace cannot leak into excluded items.
          const replaced = replaceSegment(inner);
          if (replaced.count > 0) changed = true;
          result += `${marker}${replaced.result}]`;
        } else {
          result += block;
        }
      }
    } else {
      result += block;
    }
    i = close + 1;
    plainStart = i;
  }
  flushPlain(rawDescription.length);

  return { result: changed ? result : rawDescription, changed };
}

/** Effective item list for a row: stored JSONB wins, legacy bracket is the fallback. */
export function getEffectiveItems(
  description: string | null | undefined,
  storedItems: unknown,
): TransactionItem[] {
  const stored = normalizeStoredItems(storedItems);
  return stored.length > 0 ? stored : parseItemsFromDescription(description);
}

/**
 * Rewrite item names at the selected indexes of the stored JSONB items.
 * Operates on the normalized shape (the same shape create/update persist),
 * so quantity/price/subtotal/share fields ride along untouched.
 */
export function rewriteStoredItemsForMergeSelection(
  storedItems: unknown,
  oldText: string,
  newText: string,
  selectedIndexes: ReadonlySet<number>,
  options?: { mode?: TextMergeMode; threshold?: number },
): { items: TransactionItem[]; changed: boolean } {
  const fuzzy = options?.mode === "fuzzy";
  const threshold = options?.threshold ?? 0.8;
  const normalized = normalizeStoredItems(storedItems);
  if (normalized.length === 0 || selectedIndexes.size === 0) {
    return { items: normalized, changed: false };
  }
  let changed = false;
  const items = normalized.map((item, index) => {
    if (!selectedIndexes.has(index)) return item;
    const replaced = fuzzy
      ? replaceFuzzyPhrase(item.name, oldText, newText, threshold)
      : replaceMergePhrase(item.name, oldText, newText);
    if (replaced.count === 0) return item;
    changed = true;
    return { ...item, name: replaced.result };
  });
  return { items: changed ? items : normalized, changed };
}

/** Preview hits for one transaction row under a mapping. */
export function collectTextMergeHits(
  row: { description: string | null; items: unknown },
  mapping: TextMergeMapping,
  fuzzyCache?: Map<string, FuzzyPhraseMatch | null>,
): TextMergeHit[] {
  const hits: TextMergeHit[] = [];
  const fuzzy = mapping.mode === "fuzzy";
  const threshold = mapping.threshold ?? 0.8;

  if (mapping.scope.description) {
    const clean = getCleanDescription(row.description);
    if (clean) {
      if (fuzzy) {
        const replaced = replaceFuzzyPhrase(
          clean,
          mapping.oldText,
          mapping.newText,
          threshold,
          fuzzyCache,
        );
        if (replaced.count > 0) {
          hits.push({
            kind: "description",
            before: clean,
            after: replaced.result,
            score: replaced.minScore,
          });
        }
      } else {
        const replaced = replaceMergePhrase(clean, mapping.oldText, mapping.newText);
        if (replaced.count > 0) {
          hits.push({ kind: "description", before: clean, after: replaced.result });
        }
      }
    }
  }

  if (mapping.scope.items) {
    getEffectiveItems(row.description, row.items).forEach((item, itemIndex) => {
      if (fuzzy) {
        const replaced = replaceFuzzyPhrase(
          item.name,
          mapping.oldText,
          mapping.newText,
          threshold,
          fuzzyCache,
        );
        if (replaced.count > 0) {
          hits.push({
            kind: "item",
            before: item.name,
            after: replaced.result,
            itemIndex,
            score: replaced.minScore,
          });
        }
      } else {
        const replaced = replaceMergePhrase(item.name, mapping.oldText, mapping.newText);
        if (replaced.count > 0) {
          hits.push({ kind: "item", before: item.name, after: replaced.result, itemIndex });
        }
      }
    });
  }

  return hits;
}
