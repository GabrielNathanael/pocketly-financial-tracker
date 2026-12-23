/**
 * LLM provider for Pocky AI.
 *
 * Reuses the app's Gemini JSON helper (`src/lib/ocr/gemini.ts`) instead of
 * duplicating fetch/retry logic, validates the model's JSON protocol with Zod,
 * and never lets provider errors reach the UI raw.
 */
import { z } from "zod";
import {
  availableModels,
  callGeminiJson,
  clearModelExhausted,
  extractJson,
  getGeminiKey,
  getGeminiModelChain,
  markModelExhausted,
  retryBackoffMs,
  sleep,
} from "../../ocr/gemini.ts";
import {
  appendFunctionCall,
  pockyToolProtocolFor,
  type PockyFunctionCall,
} from "./agent-loop.ts";
import type { GeminiFunctionDeclaration } from "./tools.ts";
import type { PockyLlmDecision } from "./types.ts";

const MAX_OUTPUT_TOKENS = 2_048;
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

/** The JSON protocol the model must follow: answer with text, call one tool, or ask one clarification question. */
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
  // A clarification is a real answer (the question is shown to the user) but
  // its missing slots are also persisted in pocky_turn_state.
  z.object({
    type: z.literal("clarify"),
    text: z.string().trim().min(1).max(MAX_ANSWER_CHARS),
  }),
]);

/**
 * Last-resort decision for an envelope that failed the decision schema:
 * unwrap a `text`/`answer` field when present, otherwise use the safe retry
 * copy. The raw JSON envelope is never returned as the reply - the whole
 * `{"type":...}` blob would otherwise be shown to the user.
 */
function fallbackDecision(data: Record<string, unknown>): PockyLlmDecision {
  const candidate =
    typeof data.text === "string"
      ? data.text.trim()
      : typeof data.answer === "string"
        ? data.answer.trim()
        : "";
  return {
    type: "answer",
    text: (candidate || SAFE_ERROR).slice(0, MAX_ANSWER_CHARS),
  };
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
    const decision = normalizeDecision(response.data);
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
 * Whether a failed native turn may be retried ONCE over the legacy JSON
 * protocol (B1): only when the native chain failed entirely - nothing reached
 * the user, the user did not abort - and at least one JSON-capable model
 * (a non-Gemini override) is left in the chain. The caller re-runs the JSON path with the JSON
 * prompt; the provider itself skips models that got a 429, so this is the
 * remaining chain.
 */
export function canRetryWithJsonProtocol(args: {
  nativeTools: boolean;
  aborted: boolean;
  emittedText: boolean;
  isAbort?: boolean;
}): boolean {
  if (!args.nativeTools || args.aborted || args.isAbort === true) return false;
  if (args.emittedText) return false;
  return streamModels().some((model) => pockyToolProtocolFor(model) !== "native");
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
function normalizeDecision(data: Record<string, unknown>): PockyLlmDecision {
  const parsed = decisionSchema.safeParse(data);
  if (!parsed.success) return fallbackDecision(data);
  if (parsed.data.type === "tool") {
    return { type: "tool", tool: parsed.data.tool };
  }
  if (parsed.data.type === "clarify") {
    return { type: "clarify", text: parsed.data.text };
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
  options: {
    signal?: AbortSignal;
    onDelta?: (text: string) => void;
    /** Called once per model HTTP attempt (successful or not) for the turn log. */
    onAttempt?: (model: string) => void;
  } = {},
): Promise<{ decision: PockyLlmDecision; rawText: string; model: string }> {
  const trimmedPrompt = String(prompt ?? "").trim();
  if (!trimmedPrompt) throw new Error(SAFE_ERROR);
  const apiKey = getGeminiKey();
  if (!apiKey) throw new Error(SAFE_ERROR);

  let lastError: unknown = null;
  let retriedIncomplete = false;
  let retryAttempt = 0;
  // A retry after an incomplete stream must not replay text the caller already
  // saw, so deltas are silenced from that point on (the final decision still
  // replaces the partial reply downstream).
  let emitDelta = options.onDelta;

  // Models that got a 429 recently are skipped, unless none is left.
  for (const model of availableModels(streamModels())) {
    if (options.signal?.aborted) throw abortReason(options.signal);
    options.onAttempt?.(model);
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
        // The full body is kept for the cooldown TTL (a retryDelay can sit far
        // down it); only the message shown/logged is capped.
        const detail = await res.text().catch(() => "");
        lastError = new Error(
          `Gemini stream error ${res.status} (${model}): ${detail.slice(0, 300)}`,
        );
        if (res.status === 429) markModelExhausted(model, Date.now(), detail);
        if (RETRYABLE_STATUSES.has(res.status)) {
          // Quota/outage: back off briefly before spending the next model.
          if (res.status === 429 || res.status >= 500) {
            await sleep(retryBackoffMs(retryAttempt));
            retryAttempt += 1;
          }
          continue;
        }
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
      clearModelExhausted(model);
      return { decision: normalizeDecision(data), rawText, model };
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

// ---------------------------------------------------------------------------
// Native function calling (agent plan phase 3)
//
// Gemini is called with `tools: [{ functionDeclarations }]` and answers with
// zero or more functionCall parts (plus optional text). The loop that runs
// them lives in orchestrate.ts; this module only speaks the wire protocol.
// Non-Gemini models keep the JSON protocol above - pockyToolProtocolFor is the
// one shared decision.
// ---------------------------------------------------------------------------

/** Per-attempt timeout for a native request, same order as gemini.ts. */
const NATIVE_MODEL_TIMEOUT_MS = 60_000;

/** One part of a native Gemini content turn. */
export interface PockyNativePart {
  text?: string;
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response?: Record<string, unknown> };
  /** Gemini thinking models sign functionCall parts; echoed back when sent. */
  thoughtSignature?: string;
}

/** One turn of the native conversation (`model` = the assistant's own turn). */
export interface PockyNativeContent {
  role: "user" | "model";
  parts: PockyNativePart[];
}

/** Parsed native model response: both text and function calls are kept. */
export interface PockyToolModelResponse {
  text: string;
  functionCalls: PockyFunctionCall[];
  model: string;
  rawText: string;
  /** Model parts to echo in the next request (calls + thought signatures). */
  modelParts: PockyNativePart[];
}

/** Minimal Gemini chunk shape for the native path. */
interface GeminiNativeChunk {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
        functionCall?: { name?: string; args?: Record<string, unknown> };
        thoughtSignature?: string;
      }>;
    };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
}

interface NativeAccumulator {
  text: string;
  functionCalls: PockyFunctionCall[];
  modelParts: PockyNativePart[];
  finishReason: string;
  blockReason: string;
}

function emptyNativeAccumulator(): NativeAccumulator {
  return { text: "", functionCalls: [], modelParts: [], finishReason: "", blockReason: "" };
}

/** Plain JSON object copy of the model's args (never a live provider value). */
function plainArgs(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  try {
    return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * Fold one chunk into the accumulator: text is concatenated, function calls
 * are appended (or completed when a chunk repeats an argument-less call) and
 * exactly one model part is kept per deduped call, so the echoed model turn
 * matches the function responses one to one. Thought signatures ride on the
 * part of their call.
 */
function readNativeChunk(chunk: GeminiNativeChunk, state: NativeAccumulator): void {
  if (chunk.promptFeedback?.blockReason) state.blockReason = chunk.promptFeedback.blockReason;
  for (const candidate of chunk.candidates ?? []) {
    if (candidate.finishReason) state.finishReason = candidate.finishReason;
    for (const part of candidate.content?.parts ?? []) {
      if (typeof part.text === "string" && part.text) {
        state.text += part.text;
      }
      if (
        part.functionCall &&
        typeof part.functionCall.name === "string" &&
        part.functionCall.name.trim()
      ) {
        const before = state.functionCalls.length;
        state.functionCalls = appendFunctionCall(state.functionCalls, part.functionCall);
        const appended = state.functionCalls.length > before;
        const call = state.functionCalls[state.functionCalls.length - 1];
        const signature =
          typeof part.thoughtSignature === "string" && part.thoughtSignature
            ? part.thoughtSignature
            : undefined;
        if (appended) {
          state.modelParts.push({
            functionCall: { name: call.name, args: plainArgs(call.args) },
            ...(signature ? { thoughtSignature: signature } : {}),
          });
        } else {
          // A repeated argument-less part completed the last call in place:
          // update its model part instead of echoing a second call without a
          // matching function response.
          const target = state.modelParts[state.modelParts.length - 1];
          if (target?.functionCall) {
            target.functionCall = { name: call.name, args: plainArgs(call.args) };
            if (signature) target.thoughtSignature = signature;
          }
        }
      }
    }
  }
}

/** Validate a finished native response and normalize it. */
function finishNative(state: NativeAccumulator, model: string): PockyToolModelResponse {
  if (
    state.blockReason ||
    state.finishReason === "SAFETY" ||
    state.finishReason === "PROHIBITED_CONTENT"
  ) {
    throw new Error(`Gemini blocked the response (${state.blockReason || state.finishReason})`);
  }
  // Only a clean STOP is a complete response (same rule as the JSON path): a
  // cut response may carry a partial call, and a missing finishReason means
  // the stream ended early, so neither is accepted.
  if (state.finishReason !== "STOP") {
    const error = incompleteStreamError(state.finishReason || "stream ended early");
    if (state.text) (error as { partialText?: string }).partialText = state.text;
    throw error;
  }
  if (!state.text.trim() && state.functionCalls.length === 0) {
    throw new Error(`Gemini (${model}) returned empty`);
  }
  clearModelExhausted(model);
  return {
    text: state.text,
    functionCalls: state.functionCalls,
    model,
    rawText: state.text,
    modelParts: state.modelParts,
  };
}

/** Request body shared by the streaming and non-streaming native calls. */
function nativeRequestBody(args: {
  contents: PockyNativeContent[];
  declarations: GeminiFunctionDeclaration[];
}): Record<string, unknown> {
  return {
    contents: args.contents,
    ...(args.declarations.length > 0
      ? {
          tools: [{ functionDeclarations: args.declarations }],
          // AUTO lets the model answer in text or call zero/one/many tools.
          toolConfig: { functionCallingConfig: { mode: "AUTO" } },
        }
      : {}),
    // No responseMimeType here: JSON mode and tools are mutually exclusive.
    generationConfig: { temperature: 0.1, maxOutputTokens: MAX_OUTPUT_TOKENS },
  };
}

/** Abort controller that follows the caller's signal and a per-attempt timer. */
function nativeAbort(args: { signal?: AbortSignal; timeoutMs: number }): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error("Gemini request timeout")),
    args.timeoutMs,
  );
  const onAbort = () => controller.abort(args.signal?.reason);
  args.signal?.addEventListener("abort", onAbort, { once: true });
  if (args.signal?.aborted) controller.abort(args.signal.reason);
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      args.signal?.removeEventListener("abort", onAbort);
    },
  };
}

/** One non-streaming native request against one model. */
async function requestNativeCompletion(args: {
  model: string;
  apiKey: string;
  body: Record<string, unknown>;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<PockyToolModelResponse> {
  const abort = nativeAbort({
    signal: args.signal,
    timeoutMs: Math.min(NATIVE_MODEL_TIMEOUT_MS, args.timeoutMs ?? NATIVE_MODEL_TIMEOUT_MS),
  });
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${args.model}:generateContent?key=${args.apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: abort.signal,
        body: JSON.stringify(args.body),
      },
    );
    if (!res.ok) {
      // Full body for the cooldown TTL, capped text for the message.
      const detail = await res.text().catch(() => "");
      if (res.status === 429) markModelExhausted(args.model, Date.now(), detail);
      throw new Error(
        `Gemini error ${res.status} (${args.model}): ${detail.slice(0, 300)}`,
      );
    }
    const json = (await res.json()) as GeminiNativeChunk;
    const state = emptyNativeAccumulator();
    readNativeChunk(json, state);
    return finishNative(state, args.model);
  } finally {
    abort.cleanup();
  }
}

/** One streaming native request: SSE chunks are folded into the same state. */
async function streamNativeCompletion(args: {
  model: string;
  apiKey: string;
  body: Record<string, unknown>;
  signal?: AbortSignal;
  timeoutMs?: number;
  onDelta: (text: string) => void;
}): Promise<PockyToolModelResponse> {
  const abort = nativeAbort({
    signal: args.signal,
    timeoutMs: Math.min(NATIVE_MODEL_TIMEOUT_MS, args.timeoutMs ?? NATIVE_MODEL_TIMEOUT_MS),
  });
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${args.model}:streamGenerateContent?alt=sse&key=${args.apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: abort.signal,
        body: JSON.stringify(args.body),
      },
    );
    if (!res.ok) {
      // Full body for the cooldown TTL, capped text for the message.
      const detail = await res.text().catch(() => "");
      if (res.status === 429) markModelExhausted(args.model, Date.now(), detail);
      throw new Error(
        `Gemini stream error ${res.status} (${args.model}): ${detail.slice(0, 300)}`,
      );
    }
    if (!res.body) throw new Error(`Gemini stream (${args.model}) returned no body`);

    const state = emptyNativeAccumulator();
    await readGeminiSse(res.body, (data) => {
      let chunk: GeminiNativeChunk;
      try {
        chunk = JSON.parse(data) as GeminiNativeChunk;
      } catch {
        return;
      }
      const before = state.text.length;
      readNativeChunk(chunk, state);
      if (state.text.length > before) args.onDelta(state.text.slice(before));
    });
    return finishNative(state, args.model);
  } finally {
    abort.cleanup();
  }
}

/** Models of the chain that speak native tools, freshest first. */
function nativeModels(): string[] {
  return availableModels(
    streamModels().filter((model) => pockyToolProtocolFor(model) === "native"),
  );
}

/**
 * One native model call with tools, streaming when `onDelta` is given.
 *
 * Returns `{ text, functionCalls, model, rawText }` where `functionCalls` has
 * zero or more entries per response (streamed chunks are accumulated across
 * the SSE). Models are tried along the shared chain, but only the ones that
 * support native tools; a 429 is remembered like in the JSON path. The caller
 * owns the loop and the request budget.
 */
export async function callPockyModelWithTools(args: {
  contents: PockyNativeContent[];
  declarations: GeminiFunctionDeclaration[];
  signal?: AbortSignal;
  onDelta?: (text: string) => void;
  /**
   * Time left before the turn deadline: bounds the WHOLE round (every model
   * attempt and its fallbacks), not one attempt. Omitted: the default
   * per-attempt timeout applies.
   */
  timeoutMs?: number;
  /** Called once per model HTTP attempt (successful or not) for the turn log. */
  onAttempt?: (model: string) => void;
}): Promise<PockyToolModelResponse> {
  const apiKey = getGeminiKey();
  if (!apiKey) throw new Error(SAFE_ERROR);
  if (!Array.isArray(args.contents) || args.contents.length === 0) throw new Error(SAFE_ERROR);

  const body = nativeRequestBody(args);
  const models = nativeModels();
  let lastError: unknown = null;
  let retryAttempt = 0;
  const roundDeadline =
    typeof args.timeoutMs === "number" && args.timeoutMs > 0
      ? Date.now() + args.timeoutMs
      : null;
  const remainingMs = (): number =>
    roundDeadline === null ? NATIVE_MODEL_TIMEOUT_MS : Math.max(1, roundDeadline - Date.now());

  for (const model of models) {
    if (args.signal?.aborted) throw abortReason(args.signal);
    if (roundDeadline !== null && Date.now() >= roundDeadline) {
      lastError = new Error("Gemini request timeout (turn deadline)");
      break;
    }
    args.onAttempt?.(model);
    // Once text reached the caller, switching models would duplicate or splice
    // the reply (same rule as the JSON stream path): the attempt is kept and
    // reported incomplete instead.
    let emittedText = false;
    const onDelta = args.onDelta
      ? (text: string) => {
          emittedText = true;
          args.onDelta?.(text);
        }
      : undefined;
    try {
      return onDelta
        ? await streamNativeCompletion({
            model,
            apiKey,
            body,
            signal: args.signal,
            timeoutMs: remainingMs(),
            onDelta,
          })
        : await requestNativeCompletion({
            model,
            apiKey,
            body,
            signal: args.signal,
            timeoutMs: remainingMs(),
          });
    } catch (error) {
      if (args.signal?.aborted || isAbortError(error)) throw error;
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      if (emittedText) {
        // Keep what the user already saw, mark it incomplete, stop.
        throw incompleteStreamError(message);
      }
      if (RETRYABLE_STREAM_ERROR.test(message)) {
        console.warn(`[pocky-provider] native tools falling back from ${model}: ${message}`);
        await sleep(retryBackoffMs(retryAttempt));
        retryAttempt += 1;
        continue;
      }
      throw error;
    }
  }

  console.error("[pocky-provider] native tools: all models failed", lastError);
  throw new Error(SAFE_ERROR);
}
