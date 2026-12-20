/**
 * Pure target-matching helpers for Pocky delete/toggle drafts.
 *
 * A draft may only be built when the message names exactly one stored row:
 * matching reuses matchNamedCandidate (longest name wins, a tie returns null),
 * so two rows sharing a name never resolve to a guess. Dependency-free apart
 * from the entity matcher, so node:test covers it.
 */

import { matchNamedCandidate } from "./entities.ts";
import { normalizePockyText } from "./router.ts";

/**
 * Exactly one row whose display name the text names. Rows without a usable
 * name are never candidates; an empty text matches nothing.
 */
export function matchUniqueNamedRow<T extends { id: string }>(
  text: string,
  rows: T[],
  nameOf: (row: T) => string,
): T | null {
  const named = rows
    .map((row) => ({ row, name: nameOf(row).trim() }))
    .filter((entry) => entry.name.length > 0);
  if (named.length === 0) return null;
  const matched = matchNamedCandidate(
    text,
    named.map((entry) => ({ id: entry.row.id, name: entry.name })),
  );
  if (!matched) return null;
  return named.find((entry) => entry.row.id === matched.id)?.row ?? null;
}

/**
 * Whether a toggle verb asks for active (true) or inactive (false).
 * "nonaktifkan" is not read as "aktifkan": the negative words are checked
 * first and a word boundary keeps the prefix from matching.
 */
export function toggleTargetState(message: string): boolean | null {
  const normalized = normalizePockyText(message ?? "");
  if (/\b(?:nonaktifkan|matikan|pause|jeda|disable|deactivate)\b/.test(normalized)) {
    return false;
  }
  if (/\b(?:aktifkan|enable|resume|lanjutkan)\b/.test(normalized)) return true;
  return null;
}
