/**
 * Minimal, safe formatting for Pocky replies.
 *
 * The model is allowed to use short markdown-lite output (bullet lists, `> `
 * quotes and **bold** labels) - never tables, code blocks or links. Parsing is
 * pure and dependency-free (unit tested with node:test); rendering happens as
 * React elements, so nothing is ever injected as HTML.
 */

export interface PockyTextSegment {
  bold: boolean;
  text: string;
}

export interface PockyTextLine {
  kind: "text" | "bullet" | "quote";
  segments: PockyTextSegment[];
}

const BOLD_PATTERN = /\*\*(.+?)\*\*/g;

/** Splits one line into plain and bold segments; unmatched ** stays literal. */
export function parsePockyInline(text: string): PockyTextSegment[] {
  const segments: PockyTextSegment[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  BOLD_PATTERN.lastIndex = 0;
  while ((match = BOLD_PATTERN.exec(text)) !== null) {
    if (match.index > cursor) {
      segments.push({ bold: false, text: text.slice(cursor, match.index) });
    }
    segments.push({ bold: true, text: match[1] });
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) {
    segments.push({ bold: false, text: text.slice(cursor) });
  }
  return segments;
}

/**
 * Turns a reply into renderable lines: `- ` / `* ` become bullets, `> ` lines
 * become quotes (a bare `>` stays text), blank lines become spacers, everything
 * else is a text line with inline bold.
 */
export function formatPockyReply(text: string): PockyTextLine[] {
  const lines = String(text ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n");
  // Drop trailing blank lines so bubbles do not end with dead space.
  while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();

  return lines.map((rawLine) => {
    const line = rawLine.trimEnd();
    if (line.trim() === "") return { kind: "text", segments: [] };
    const quote = /^\s*> (.*)$/.exec(line);
    if (quote) {
      return { kind: "quote", segments: parsePockyInline(quote[1]) };
    }
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      return { kind: "bullet", segments: parsePockyInline(bullet[1]) };
    }
    return { kind: "text", segments: parsePockyInline(line.trimStart()) };
  });
}
