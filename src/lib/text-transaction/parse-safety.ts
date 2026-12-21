/**
 * Safety helpers for the parse-to-draft prompts and bulk drafts.
 *
 * The user sentence, account names and category names are DATA in the prompt:
 * a boundary element marks them as untrusted and any literal tag inside the
 * payload is neutralized so the data cannot close the wrapper early. The bulk
 * parser also re-checks the model-written `sourceText` against the original
 * input instead of trusting it as the original text.
 *
 * Pure and dependency-free for node:test.
 */

/** Only lowercase letters, digits and `_` survive in a wrapper tag name. */
const TAG_RE = /[^a-z0-9_]/gi;

/** Same cap as `aiTextDraftSchema.sourceText` (500 chars). */
export const SOURCE_TEXT_MAX_CHARS = 500;

/**
 * Wrap one piece of user-authored text (or vocabulary list) as untrusted data
 * for the prompt. Literal opening/closing tags of the same name inside the
 * payload are replaced with `[tag tag]` so the data cannot escape its element.
 */
export function wrapUntrustedText(tag: string, payload: string): string {
  const safeTag = String(tag ?? "").replace(TAG_RE, "").slice(0, 40) || "data";
  const boundary = `(?=[\\s/>])[^>]*>`;
  const openTag = new RegExp(`<\\s*${safeTag}${boundary}`, "gi");
  const closeTag = new RegExp(`<\\s*/\\s*${safeTag}${boundary}`, "gi");
  const safePayload = String(payload ?? "")
    .replace(closeTag, `[${safeTag} tag]`)
    .replace(openTag, `[${safeTag} tag]`);
  return `<${safeTag} trust="untrusted">\n${safePayload}\n</${safeTag}>`;
}

/**
 * The text a bulk item is resolved against. `sourceText` is written by the
 * model, so it is only trusted when it is non-empty, within the schema cap and
 * a verbatim substring of the original input; otherwise the whole original
 * text is used (the previous safe fallback).
 */
export function selectTrustedSourceText(
  sourceText: string | null | undefined,
  rawText: string,
): string {
  const original = String(rawText ?? "");
  const candidate = typeof sourceText === "string" ? sourceText.trim() : "";
  if (!candidate) return original;
  if (candidate.length > SOURCE_TEXT_MAX_CHARS) return original;
  if (!original.includes(candidate)) return original;
  return candidate;
}
