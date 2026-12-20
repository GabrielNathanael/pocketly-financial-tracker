/**
 * Sequential multi-action splitter for Pocky chat messages.
 *
 * Pure and dependency-free so it can be unit-tested without the app runtime.
 * Only EXPLICIT sequencing connectors split a message: "dan"/"and" stay inside
 * one clause because they join items far more often than actions
 * ("transfer 500rb dari BCA dan Mandiri" is still one transfer).
 */

/** Connectors that explicitly order one action after another. */
const SEQUENTIAL_CONNECTORS = [
  "setelah itu",
  "and then",
  "kemudian",
  "lalu",
  "terus",
  "then",
] as const;

/** Longest phrases first so "setelah itu" is one connector, not "itu" noise. */
const CONNECTOR_PATTERN = SEQUENTIAL_CONNECTORS.map((connector) =>
  connector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
)
  .sort((a, b) => b.length - a.length)
  .join("|");

/** Capturing split: odd indexes are the matched connectors themselves. */
const CONNECTOR_SPLIT_RE = new RegExp(`(\\b(?:${CONNECTOR_PATTERN})\\b)`, "gi");

/** Upper bound of sequential steps handled in one message. */
export const MAX_SEQUENTIAL_ACTIONS = 3;

/** Trim a raw segment and drop the punctuation left around a connector. */
function cleanClause(part: string): string {
  return part
    .replace(/^[\s,;:.!?-]+/, "")
    .replace(/[\s,;:.!?]+$/, "")
    .trim();
}

/**
 * Split `message` into at most MAX_SEQUENTIAL_ACTIONS clauses on explicit
 * sequential connectors ("lalu", "kemudian", "setelah itu", "terus", "then",
 * "and then"). Clauses are trimmed and empty ones are dropped.
 *
 * - No connector -> `[message]` (the caller then behaves exactly as before).
 * - Connector at the start/end -> the empty side is dropped.
 * - More than 3 clauses -> the first two stay separate and the rest is kept
 *   inside the third clause, so no user text is silently dropped; the caller
 *   falls back to one draft when a clause does not parse.
 * - Quotes are not special: a connector inside quoted text still splits.
 */
export function splitSequentialActionClauses(message: string): string[] {
  if (typeof message !== "string") return [];
  const text = message.trim();
  if (!text) return [];

  const segments = text.split(CONNECTOR_SPLIT_RE);
  const clauses: string[] = [];
  for (let index = 0; index < segments.length; index += 2) {
    const clause = cleanClause(segments[index] ?? "");
    if (!clause) continue;
    clauses.push(clause);
    if (clauses.length === MAX_SEQUENTIAL_ACTIONS - 1 && index + 1 < segments.length) {
      // More text after the last allowed clause: keep it all in the final
      // clause (without its leading connector) so nothing is silently lost.
      const remainder = cleanClause(segments.slice(index + 2).join(""));
      if (remainder) clauses.push(remainder);
      break;
    }
  }
  return clauses;
}
