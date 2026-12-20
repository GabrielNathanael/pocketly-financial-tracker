/**
 * Untrusted-data boundary for Pocky prompts.
 *
 * Tool output can contain user-authored text (transaction descriptions,
 * merchant names, notes), so a prompt-injection attempt could hide
 * instructions inside it. Every tool result is wrapped in an explicit
 * `<tool_result trust="untrusted">` element and any literal tag inside the
 * payload is neutralized so the data cannot close the wrapper early.
 *
 * Pure and dependency-free for node:test.
 */

const TOOL_NAME_MAX = 60;

/** Instruction-like phrases used to flag suspicious text in tests/logs. */
const INJECTION_PATTERN =
  /ignore (all|any|the|previous)|abaikan (semua|instruksi|perintah)|system prompt|you are now|kamu sekarang|new instructions|instruksi baru|jangan ikuti|do not follow|reveal (your|the) (prompt|instructions)/i;

/** Wrap one tool result payload as untrusted data for the prompt. */
export function wrapUntrustedToolResult(toolName: string, payload: string): string {
  const safeName =
    String(toolName ?? "")
      .replace(/[^a-zA-Z0-9_.-]/g, "")
      .slice(0, TOOL_NAME_MAX) || "tool";
  const safePayload = String(payload ?? "").replace(
    /<\/?tool_result[^>]*>/gi,
    "[tool_result tag]",
  );
  return `<tool_result name="${safeName}" trust="untrusted">\n${safePayload}\n</tool_result>`;
}

/**
 * Heuristic used by tests and logs: does this text look like an instruction
 * aimed at the model? Never used to block anything on its own.
 */
export function looksLikePromptInjection(text: string): boolean {
  return INJECTION_PATTERN.test(String(text ?? ""));
}
