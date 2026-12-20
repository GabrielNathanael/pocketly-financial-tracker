/**
 * LLM provider for Pocky AI.
 *
 * Reuses the app's Gemini JSON helper (`src/lib/ocr/gemini.ts`) instead of
 * duplicating fetch/retry logic, validates the model's JSON protocol with Zod,
 * and never lets provider errors reach the UI raw.
 */
import { z } from "zod";
import {
  callGeminiJson,
  extractJson,
  getGeminiKey,
  getGeminiModelChain,
} from "@/lib/ocr/gemini";
import type { PockyLlmDecision } from "./types";

const MAX_OUTPUT_TOKENS = 1_024;
/** One cap for every answer text, whether it came from the schema or a fallback. */
const MAX_ANSWER_CHARS = 4_000;
const SAFE_ERROR = "Pocky AI is unavailable right now. Please try again later.";

const toolCallSchema = z.object({
  name: z.string().trim().min(1).max(64),
  args: z
    .record(z.string(), z.unknown())
    .optional()
    .transform((value) => value ?? {}),
});

/** The JSON protocol the model must follow: answer with text, or call one tool. */
export const decisionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("answer"),
    text: z.string().trim().min(1).max(MAX_ANSWER_CHARS),
  }),
  // A tool decision carries no answer text: the model has not answered yet,
  // and a stray `text` key is stripped by the schema instead of being stored.
  z.object({
    type: z.literal("tool"),
    tool: toolCallSchema,
  }),
]);

function fallbackDecision(
  data: Record<string, unknown>,
  rawText: string,
): PockyLlmDecision {
  const candidate = typeof data.text === "string" ? data.text.trim() : "";
  const text = (candidate || rawText.trim()).slice(0, MAX_ANSWER_CHARS);
  if (!text) throw new Error(SAFE_ERROR);
  return { type: "answer", text };
}

async function requestCompletion(prompt: string) {
  const override = process.env.POCKY_AI_MODEL?.trim();
  if (!override) {
    return callGeminiJson({ prompt, maxOutputTokens: MAX_OUTPUT_TOKENS });
  }
  try {
    // Passing `models` REPLACES gemini.ts's default fallback chain, so the
    // operator's model is the first (and only) candidate on this attempt.
    return await callGeminiJson({
      prompt,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      models: [override],
    });
  } catch (error) {
    // Retry once with the built-in chain so a stale/rate-limited override
    // never takes Pocky down entirely.
    console.warn("[pocky-provider] POCKY_AI_MODEL failed, using default chain:", error);
    return callGeminiJson({ prompt, maxOutputTokens: MAX_OUTPUT_TOKENS });
  }
}

/**
 * One LLM call: returns a validated decision plus the raw text (kept for the
 * message log/debugging). Unknown JSON shapes degrade to a plain answer.
 */
export async function callPockyModel(prompt: string): Promise<{
  decision: PockyLlmDecision;
  rawText: string;
  model: string;
}> {
  const trimmedPrompt = String(prompt ?? "").trim();
  if (!trimmedPrompt) throw new Error(SAFE_ERROR);

  try {
    const response = await requestCompletion(trimmedPrompt);
    const parsed = decisionSchema.safeParse(response.data);
    let decision: PockyLlmDecision;
    if (!parsed.success) {
      decision = fallbackDecision(response.data, response.rawText);
    } else if (parsed.data.type === "tool") {
      decision = { type: "tool", tool: parsed.data.tool };
    } else {
      decision = { type: "answer", text: parsed.data.text };
    }
    return { decision, rawText: response.rawText, model: response.model };
  } catch (error) {
    console.error("[pocky-provider] model call failed:", error);
    throw new Error(SAFE_ERROR);
  }
}

// ---------------------------------------------------------------------------
// Streaming path (used by the /api/pocky/chat SSE route)
// ---------------------------------------------------------------------------

/** Statuses the JSON helper retries on another model; same list here. */
const RETRYABLE_STATUSES = new Set([404, 429, 500, 502, 503, 504]);

/**
 * Message patterns worth a fallback when nothing has been emitted yet.
 * Deliberately does NOT match "aborted": a user abort must propagate as-is.
 */
const RETRYABLE_STREAM_ERROR =
  /429|500|502|503|504|404|UNAVAILABLE|RESOURCE_EXHAUSTED|not found|\bempty\b|kosong|timeout|fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|UND_ERR|socket hang up/i;

/** Minimal Gemini SSE chunk shape (only the fields the stream reads). */
interface GeminiStreamChunk {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
}

/** Named error for a stream that ended before a complete, final answer. */
function incompleteStreamError(reason: string): Error {
  const error = new Error(`Gemini stream incomplete: ${reason}`);
  error.name = "IncompleteStreamError";
  return error;
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof Error && error.name === "AbortError") ||
    (typeof DOMException !== "undefined" &&
      error instanceof DOMException &&
      error.name === "AbortError")
  );
}

/** The error to rethrow when a signal is already aborted. */
function abortReason(signal: AbortSignal): unknown {
  const reason = signal.reason;
  return reason instanceof Error ? reason : new DOMException("The operation was aborted.", "AbortError");
}

/**
 * Model order for the stream: POCKY_AI_MODEL (when set) first, exactly like
 * callPockyModel's requestCompletion, then the shared Gemini chain.
 */
function streamModels(): string[] {
  const override = process.env.POCKY_AI_MODEL?.trim();
  const chain = getGeminiModelChain();
  return Array.from(new Set(override ? [override, ...chain] : chain));
}

/**
 * Read a Gemini SSE body and hand each `data:` payload to `onEvent`.
 * Handles CRLF, multi-line data fields and a final event without a blank line.
 */
async function readGeminiSse(
  body: ReadableStream<Uint8Array>,
  onEvent: (data: string) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let dataLines: string[] = [];

  const dispatch = () => {
    if (dataLines.length === 0) return;
    const data = dataLines.join("\n");
    dataLines = [];
    if (data && data !== "[DONE]") onEvent(data);
  };

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, "");
        buffer = buffer.slice(newline + 1);
        if (line === "") dispatch();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
        newline = buffer.indexOf("\n");
      }
    }
    buffer += decoder.decode();
    const tail = buffer.replace(/\r$/, "");
    if (tail.startsWith("data:")) dataLines.push(tail.slice(5).replace(/^ /, ""));
    dispatch();
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}

/** Same normalization callPockyModel applies: validated decision or fallback. */
function normalizeDecision(data: Record<string, unknown>, rawText: string): PockyLlmDecision {
  const parsed = decisionSchema.safeParse(data);
  if (!parsed.success) return fallbackDecision(data, rawText);
  if (parsed.data.type === "tool") {
    return { type: "tool", tool: parsed.data.tool };
  }
  return { type: "answer", text: parsed.data.text };
}

/**
 * One streaming LLM call: posts to Gemini's SSE endpoint, forwards each text
 * chunk to `onDelta`, then validates the accumulated JSON with the same
 * decision schema as callPockyModel.
 *
 * Fallback rules: a model may only be replaced while NO text has been
 * emitted. Once a chunk reached the caller, switching models would duplicate
 * or splice the reply, so the stream is either finished or aborted.
 *
 * `signal` is passed straight to fetch: an AbortError propagates untouched so
 * the orchestrator can tell a user abort from a provider failure.
 */
export async function callPockyModelStream(
  prompt: string,
  options: { signal?: AbortSignal; onDelta?: (text: string) => void } = {},
): Promise<{ decision: PockyLlmDecision; rawText: string; model: string }> {
  const trimmedPrompt = String(prompt ?? "").trim();
  if (!trimmedPrompt) throw new Error(SAFE_ERROR);
  const apiKey = getGeminiKey();
  if (!apiKey) throw new Error(SAFE_ERROR);

  let lastError: unknown = null;
  let retriedIncomplete = false;
  // A retry after an incomplete stream must not replay text the caller already
  // saw, so deltas are silenced from that point on (the final decision still
  // replaces the partial reply downstream).
  let emitDelta = options.onDelta;

  for (const model of streamModels()) {
    if (options.signal?.aborted) throw abortReason(options.signal);
    let rawText = "";

    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: options.signal,
          body: JSON.stringify({
            contents: [{ parts: [{ text: trimmedPrompt }] }],
            generationConfig: {
              temperature: 0.1,
              maxOutputTokens: MAX_OUTPUT_TOKENS,
              responseMimeType: "application/json",
            },
          }),
        },
      );

      if (!res.ok) {
        const detail = (await res.text().catch(() => "")).slice(0, 300);
        lastError = new Error(`Gemini stream error ${res.status} (${model}): ${detail}`);
        if (RETRYABLE_STATUSES.has(res.status)) continue;
        throw lastError;
      }
      if (!res.body) {
        lastError = new Error(`Gemini stream (${model}) returned no body`);
        continue;
      }

      let finishReason = "";
      let blockReason = "";
      await readGeminiSse(res.body, (data) => {
        let chunk: GeminiStreamChunk;
        try {
          chunk = JSON.parse(data) as GeminiStreamChunk;
        } catch {
          return;
        }
        if (chunk.promptFeedback?.blockReason) blockReason = chunk.promptFeedback.blockReason;
        for (const candidate of chunk.candidates ?? []) {
          if (candidate.finishReason) finishReason = candidate.finishReason;
          for (const part of candidate.content?.parts ?? []) {
            if (typeof part.text !== "string" || !part.text) continue;
            rawText += part.text;
            emitDelta?.(part.text);
          }
        }
      });

      if (blockReason || finishReason === "SAFETY" || finishReason === "PROHIBITED_CONTENT") {
        throw new Error(`Gemini blocked the response (${blockReason || finishReason})`);
      }
      if (!rawText.trim()) {
        // Nothing reached the caller yet, so another model may still answer.
        lastError = new Error(`Gemini stream (${model}) returned empty`);
        continue;
      }
      // A stream that did not finish cleanly (connection cut, output cap) or
      // whose JSON only parses after truncation repair must NOT be accepted as
      // a final answer: the caller already saw a partial and would get a
      // silently incomplete reply. It is surfaced as an incomplete stream.
      if (finishReason !== "STOP") {
        throw incompleteStreamError(finishReason || "stream ended early");
      }
      let data: Record<string, unknown> | null = null;
      try {
        const parsed: unknown = JSON.parse(extractJson(rawText));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          data = parsed as Record<string, unknown>;
        }
      } catch {
        data = null;
      }
      if (!data) {
        throw incompleteStreamError("stream JSON was incomplete");
      }
      return { decision: normalizeDecision(data, rawText), rawText, model };
    } catch (error) {
      // A user abort is not a provider failure: rethrow untouched.
      if (options.signal?.aborted || isAbortError(error)) throw error;
      lastError = error;
      const incomplete = error instanceof Error && error.name === "IncompleteStreamError";
      if (incomplete && !retriedIncomplete) {
        retriedIncomplete = true;
        emitDelta = undefined;
        console.warn(`[pocky-provider] incomplete stream from ${model}, retrying once quietly`);
        continue;
      }
      const message = error instanceof Error ? error.message : String(error);
      if (!rawText && RETRYABLE_STREAM_ERROR.test(message)) {
        console.warn(`[pocky-provider] stream falling back from ${model}: ${message}`);
        continue;
      }
      // Carry what already arrived so a caller that did not wire onDelta can
      // still keep the partial reply instead of losing it with the error.
      if (rawText && error && typeof error === "object") {
        (error as { partialText?: string }).partialText = rawText;
      }
      throw error;
    }
  }

  console.error("[pocky-provider] stream: all models failed", lastError);
  throw new Error(SAFE_ERROR);
}
