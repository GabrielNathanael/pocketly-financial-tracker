/**
 * Incremental text extraction from the streamed JSON protocol.
 *
 * The model streams `{"type":"answer","text":"..."}` chunk by chunk, so the
 * answer text must be decoded from an incomplete JSON string: every standard
 * JSON escape is understood, and an escape split across chunks is simply
 * dropped until the next chunk completes it.
 *
 * Pure and dependency-free for node:test.
 */

const TEXT_MARKER = /"text"\s*:\s*"/;

/** One JSON string escape (after the backslash) decoded to its character(s). */
function decodeEscape(
  raw: string,
  index: number,
): { text: string; consumed: number } | null {
  const next = raw[index + 1];
  if (next === undefined) return null; // incomplete escape: wait for more chunks
  switch (next) {
    case "n":
      return { text: "\n", consumed: 1 };
    case "t":
      return { text: "\t", consumed: 1 };
    case "r":
      return { text: "\r", consumed: 1 };
    case "b":
      return { text: "\b", consumed: 1 };
    case "f":
      return { text: "\f", consumed: 1 };
    case "/":
      return { text: "/", consumed: 1 };
    case '"':
      return { text: '"', consumed: 1 };
    case "\\":
      return { text: "\\", consumed: 1 };
    case "u": {
      const hex = raw.slice(index + 2, index + 6);
      if (hex.length < 4 || !/^[0-9a-fA-F]{4}$/.test(hex)) return null;
      return { text: String.fromCharCode(parseInt(hex, 16)), consumed: 5 };
    }
    default:
      // Unknown escape: keep the literal character, like JSON.parse would
      // reject it - the final validated decision is authoritative anyway.
      return { text: next, consumed: 1 };
  }
}

/**
 * Pulls the answer text out of a partially streamed JSON protocol
 * (`{"type":"answer","text":"..."}`). The result is always a clean prefix of
 * the text that will be persisted once the stream completes.
 */
export function extractStreamedAnswerText(raw: string): string {
  const marker = TEXT_MARKER.exec(raw);
  if (!marker) return "";
  let out = "";
  for (let i = marker.index + marker[0].length; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === '"') break;
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const decoded = decodeEscape(raw, i);
    if (!decoded) break; // incomplete escape at the tail: wait for more chunks
    out += decoded.text;
    i += decoded.consumed;
  }
  return out;
}
