/**
 * One bounded "Lite" model call for Pocky's background context work
 * (conversation summaries and automatic memory extraction).
 *
 * It reuses the app's Gemini JSON helper (no duplicate fetch/retry logic) and
 * always prefers the cheapest/highest-quota model of the shared chain, so a
 * background call never competes with the main chat model. Callers count the
 * call in pocky_turn_log themselves.
 */
import { callGeminiJson, getGeminiModelChain } from "@/lib/ocr/gemini";

/** Background replies are short JSON objects: a small output cap is enough. */
export const POCKY_LITE_MAX_OUTPUT_TOKENS = 512;

/**
 * The Lite model of the chain (the one named "lite"), falling back to the last
 * model of the chain (the highest-quota one) and null when the chain is empty.
 */
export function pockyLiteModel(
  chain: readonly string[] = getGeminiModelChain(),
): string | null {
  const lite = chain.find((model) => /lite/i.test(model));
  return lite ?? chain[chain.length - 1] ?? null;
}

/**
 * One JSON call on the Lite model. Throws on failure (callers are best-effort
 * and only log), and never retries across the whole chain: exactly one model
 * is passed so one call is one HTTP request at most.
 */
export async function callPockyLiteJson(args: {
  prompt: string;
  maxOutputTokens?: number;
}): Promise<{ data: Record<string, unknown>; model: string }> {
  const model = pockyLiteModel();
  const response = await callGeminiJson({
    prompt: args.prompt,
    maxOutputTokens: args.maxOutputTokens ?? POCKY_LITE_MAX_OUTPUT_TOKENS,
    ...(model ? { models: [model] } : {}),
  });
  return { data: response.data, model: response.model };
}
