/**
 * Helper Gemini (server-side), vision maupun teks-saja.
 * Dipakai oleh:
 *  - src/actions/receipt-ai.ts               (Quick Add: scan struk)
 *  - src/actions/split-bill-scan.ts          (Split Bill: scan struk patungan)
 *  - src/actions/transaction-text-parse.ts   (Quick Add: kalimat -> draft)
 *
 * Semua request langsung ke Google Generative Language API.
 * Model dicoba berurutan (fallback) kalau satu gagal / rate-limited.
 */

import { modelLimitReason, rateLimitRetryMs } from "../pocky/ai/model-limits.ts";

// Free-tier model chain, most capable first. Every entry is a Gemini model so
// every turn speaks native function calling; the strict JSON protocol stays
// only for an explicit override to a non-Gemini model (POCKY_AI_MODEL /
// GEMINI_MODEL) or as the cross-protocol retry.
const DEFAULT_MODELS = [
  process.env.GEMINI_MODEL || "",
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash-lite",
].filter(
  (m): m is string =>
    Boolean(m) && !/gemini-(1\.|2\.0)/.test(m) && !/pro/i.test(m),
);

const MODEL_TIMEOUT_MS = 60_000;

/**
 * Fast-path cooldown of a model that answered 429. The free tier reports
 * quota per model, so retrying an exhausted model on every request only burns
 * the remaining budget. This map is the in-process cache; the same hint is
 * persisted per user in pocky_model_limits (migration 082) because a
 * serverless invocation starts with an empty map. The TTL comes from
 * rateLimitRetryMs (retryDelay / daily reset / 60s default, clamped 15s..24h),
 * so a model is never blocked for good - availableModels always keeps the last
 * candidate.
 */
const exhaustedModels = new Map<string, number>();

/**
 * What happened to model availability since the last drain, for the caller to
 * persist: a 429 with its computed TTL, or a success that clears the hint.
 * The list is process-global and deduped per model (last event wins).
 */
export type ModelLimitEvent =
  | { model: string; status: "limited"; until: number; reason: string | null }
  | { model: string; status: "ok" };

const modelLimitEvents: ModelLimitEvent[] = [];
const MODEL_LIMIT_EVENTS_MAX = 50;

function recordModelLimitEvent(event: ModelLimitEvent): void {
  // Keep only the latest event per model: a model that failed then answered
  // must not be persisted as limited, and vice versa.
  for (let index = modelLimitEvents.length - 1; index >= 0; index -= 1) {
    if (modelLimitEvents[index].model === event.model) modelLimitEvents.splice(index, 1);
  }
  modelLimitEvents.push(event);
  if (modelLimitEvents.length > MODEL_LIMIT_EVENTS_MAX) {
    modelLimitEvents.splice(0, modelLimitEvents.length - MODEL_LIMIT_EVENTS_MAX);
  }
}

/** Whether `model` got a 429 recently (and its cooldown has not elapsed). */
export function isModelExhausted(model: string, now = Date.now()): boolean {
  const until = exhaustedModels.get(model);
  if (until === undefined) return false;
  if (until <= now) {
    exhaustedModels.delete(model);
    return false;
  }
  return true;
}

/**
 * Remember a 429 for `model` so later requests in this process skip it. The
 * TTL is derived from the provider error text when given.
 */
export function markModelExhausted(
  model: string,
  now = Date.now(),
  errorText = "",
): void {
  const until = now + rateLimitRetryMs(errorText, now);
  exhaustedModels.set(model, until);
  recordModelLimitEvent({
    model,
    status: "limited",
    until,
    reason: modelLimitReason(errorText),
  });
}

/** A model answered: forget an earlier 429 so it is tried first again. */
export function clearModelExhausted(model: string): void {
  exhaustedModels.delete(model);
  recordModelLimitEvent({ model, status: "ok" });
}

/**
 * Merge persisted cooldown hints (pocky_model_limits rows) into the map. A
 * hint only ever extends a cooldown: a longer local TTL is kept.
 */
export function applyModelLimitHints(
  rows: ReadonlyArray<{ model: string; until: number }>,
): void {
  for (const row of rows) {
    if (!row || typeof row.model !== "string" || !row.model) continue;
    if (typeof row.until !== "number" || !Number.isFinite(row.until)) continue;
    const current = exhaustedModels.get(row.model);
    if (current === undefined || row.until > current) {
      exhaustedModels.set(row.model, row.until);
    }
  }
}

/** Take (and clear) the model-limit events since the last drain. */
export function drainModelLimitEvents(): ModelLimitEvent[] {
  return modelLimitEvents.splice(0, modelLimitEvents.length);
}

/**
 * The models still worth trying, in order. When every model is cooling down
 * the full list is returned: the last remaining model is never skipped.
 */
export function availableModels(models: string[]): string[] {
  const fresh = models.filter((model) => !isModelExhausted(model));
  return fresh.length > 0 ? fresh : [...models];
}

/**
 * Exponential backoff with jitter for a retryable failure (429/5xx):
 * 250ms * 2^attempt, capped at 2s, half fixed and half random so concurrent
 * requests do not retry in lockstep.
 */
export function retryBackoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(250 * 2 ** Math.max(0, attempt), 2_000);
  return Math.round(base * (0.5 + random() * 0.5));
}

/** Wait before the next model attempt; the per-attempt timeout is separate. */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getGeminiKey(): string {
  return (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
    ""
  );
}

/**
 * Model fallback chain (first = preferred) used by every Gemini helper.
 * Returned as a copy so callers can append/dedupe without mutating the
 * module-level default.
 */
export function getGeminiModelChain(): string[] {
  return [...DEFAULT_MODELS];
}

/** Ambil objek JSON pertama dari respons teks (buang code fence dll). */
export function extractJson(text: string): string {
  const trimmed = text.trim();
  // Code fence yang sudah ditutup
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]?.trim()) return fenced[1].trim();
  // Code fence yang TERPOTONG (respons habis di tengah) -> ambil sisanya
  const openFence = trimmed.match(/```(?:json)?\s*([\s\S]+)$/i);
  if (openFence && openFence[1]?.trim()) return openFence[1].trim();
  //-Object JSON pertama
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) {
    const candidate = trimmed.slice(start, end + 1);
    return candidate.replace(/[\u0000-\u001F\u007F-\u009F]/g, "");
  }
  if (start >= 0) {
    return trimmed.slice(start).replace(/[\u0000-\u001F\u007F-\u009F]/g, "");
  }
  return trimmed.replace(/[\u0000-\u001F\u007F-\u009F]/g, "");
}

/** Coba nutup JSON yang terpotong (respons model kepotong). */
export function tryRepairTruncatedJson(input: string): string | null {
  const s = input.trim();
  const lastObjectEnd = Math.max(s.lastIndexOf("},"), s.lastIndexOf("}"));
  if (lastObjectEnd > 0) {
    const cut = s.slice(0, lastObjectEnd + 1).replace(/,\s*$/, "");
    const candidates = [cut, s.replace(/,\s*$/, "")];
    for (const base of candidates) {
      let attempt = base;
      const quoteCount = (attempt.match(/(?<!\\)"/g) || []).length;
      if (quoteCount % 2 === 1) attempt += '"';
      attempt = attempt.replace(/,\s*$/, "");
      const stack: string[] = [];
      let inString = false;
      let escape = false;
      for (const ch of attempt) {
        if (escape) {
          escape = false;
          continue;
        }
        if (ch === "\\") {
          escape = true;
          continue;
        }
        if (ch === '"') {
          inString = !inString;
          continue;
        }
        if (inString) continue;
        if (ch === "{") stack.push("}");
        else if (ch === "[") stack.push("]");
        else if (ch === "}" || ch === "]") {
          if (stack.length && stack[stack.length - 1] === ch) stack.pop();
        }
      }
      while (stack.length) attempt += stack.pop();
      attempt = attempt.replace(/,\s*([}\]])/g, "$1");
      try {
        JSON.parse(attempt);
        return attempt;
      } catch {
        // lanjut kandidat lain
      }
    }
  }
  let attempt = s.replace(/,\s*$/, "");
  const quoteCount = (attempt.match(/(?<!\\)"/g) || []).length;
  if (quoteCount % 2 === 1) attempt += '"';
  const stack: string[] = [];
  let inString = false;
  let escape = false;
  for (const ch of attempt) {
    if (escape) {
      escape = false;
      continue;
    }
    if (ch === "\\") {
      escape = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === "{") stack.push("}");
    else if (ch === "[") stack.push("]");
    else if (ch === "}" || ch === "]") {
      if (stack.length && stack[stack.length - 1] === ch) stack.pop();
    }
  }
  while (stack.length) attempt += stack.pop();
  attempt = attempt.replace(/,\s*([}\]])/g, "$1");
  try {
    JSON.parse(attempt);
    return attempt;
  } catch {
    return null;
  }
}

function parseModelJson(text: string): { data: Record<string, unknown> | null; repaired: boolean } {
  const rawJson = extractJson(text);
  try {
    return { data: JSON.parse(rawJson), repaired: false };
  } catch {
    try {
      const sanitized = rawJson.replace(/,\s*([}\]])/g, "$1").replace(/\r\n/g, "\n");
      return { data: JSON.parse(sanitized), repaired: false };
    } catch {
      const repaired = tryRepairTruncatedJson(rawJson);
      if (repaired) {
        try {
          return { data: JSON.parse(repaired), repaired: true };
        } catch {
          return { data: null, repaired: false };
        }
      }
      return { data: null, repaired: false };
    }
  }
}

const RETRYABLE =
  /429|500|502|503|504|404|UNAVAILABLE|RESOURCE_EXHAUSTED|not found|bukan JSON|mengembalikan kosong|timeout|aborted/i;

/**
 * Panggil Gemini dengan prompt + gambar opsional (base64) dan kembalikan
 * JSON parsed. Tanpa gambar, request murni teks (dipakai parse-to-draft
 * transaksi, src/actions/transaction-text-parse.ts).
 * Otomatis coba model lain kalau model pertama error sementara / limit / respons rusak.
 */
export async function callGeminiJson(opts: {
  prompt: string;
  imageBase64?: string;
  mimeType?: string;
  models?: string[];
  maxOutputTokens?: number;
}): Promise<{
  data: Record<string, unknown>;
  rawText: string;
  model: string;
  /** true kalau JSON harus diperbaiki karena respons kepotong */
  repaired: boolean;
}> {
  const apiKey = getGeminiKey();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY belum diatur di .env.local");
  }
  const models = Array.from(new Set(opts.models?.length ? opts.models : DEFAULT_MODELS));
  // Models that got a 429 recently are skipped, unless none is left.
  const candidates = availableModels(models);
  let lastError: Error | null = null;
  let retryAttempt = 0;

  console.info("[gemini] Trying models:", candidates.join(", "));

  for (const model of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), MODEL_TIMEOUT_MS);
    try {
      console.info(`[gemini] Attempting model: ${model}`);
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: opts.prompt },
                  ...(opts.imageBase64
                    ? [
                        {
                          inline_data: {
                            mime_type: opts.mimeType || "image/jpeg",
                            data: opts.imageBase64,
                          },
                        },
                      ]
                    : []),
                ],
              },
            ],
            generationConfig: {
              temperature: 0.1,
              maxOutputTokens: opts.maxOutputTokens ?? 8192,
              responseMimeType: "application/json",
            },
          }),
        },
      );

      if (!res.ok) {
        const txt = await res.text();
        const err = new Error(
          `Gemini error ${res.status} (${model}): ${txt.slice(0, 300)}`,
        );
        lastError = err;
        console.warn(`[gemini] Model failed: ${model} (status ${res.status})`, txt.slice(0, 300));
        if (res.status === 429) markModelExhausted(model, Date.now(), txt);
        if ([429, 500, 502, 503, 504, 404].includes(res.status)) {
          // Quota/outage: wait a little before spending the next model, so a
          // burst of requests does not hammer every model at once.
          if (res.status === 429 || res.status >= 500) {
            await sleep(retryBackoffMs(retryAttempt));
            retryAttempt += 1;
          }
          continue;
        }
        throw err;
      }

      const json = await res.json();
      const candidate = json?.candidates?.[0];
      const finishReason = String(candidate?.finishReason || "");
      const text =
        candidate?.content?.parts
          ?.map((p: { text?: string }) => p.text || "")
          .join("") || "";

      // Respons KEPOTONG (output melebihi maxOutputTokens) -> jangan dipakai,
      // karena datanya jadi tidak lengkap diam-diam (item kepotong).
      if (finishReason === "MAX_TOKENS") {
        const err = new Error(
          `Respons Gemini terpotong (MAX_TOKENS, ${model}): struk terlalu panjang / terlalu banyak item`,
        );
        lastError = err;
        console.warn(`[gemini] Truncated response from ${model} (MAX_TOKENS)`);
        continue;
      }
      if (finishReason === "SAFETY" || finishReason === "PROHIBITED_CONTENT") {
        throw new Error(
          `Gambar ditolak oleh filter keamanan AI (${finishReason}). Coba foto struk yang lain.`,
        );
      }
      if (finishReason && finishReason !== "STOP") {
        console.warn(`[gemini] Unexpected finishReason from ${model}: ${finishReason}`);
      }
      if (!text) {
        console.warn(`[gemini] Empty response from model: ${model}`);
        throw new Error(`Gemini (${model}) mengembalikan kosong`);
      }

      const { data: parsed, repaired } = parseModelJson(text);
      if (!parsed || typeof parsed !== "object") {
        console.warn(`[gemini] Non-JSON response from ${model}:`, text.slice(0, 500));
        throw new Error(`Respons Gemini (${model}) bukan JSON`);
      }
      if (repaired) {
        console.warn(
          `[gemini] Response from ${model} was truncated & repaired — data mungkin tidak lengkap`,
        );
      }

      console.info(`[gemini] Model succeeded: ${model} (repaired=${repaired})`);
      clearModelExhausted(model);
      return { data: parsed, rawText: text, model, repaired };
    } catch (err) {
      lastError = err as Error;
      const msg = String((err as Error)?.message || "");
      if (RETRYABLE.test(msg)) {
        console.warn(`[gemini] Falling back from ${model}: ${msg}`);
        continue;
      }
      console.error(`[gemini] Non-retryable error on ${model}:`, err);
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  console.error("[gemini] All models failed", lastError);
  throw lastError || new Error("Semua model Gemini gagal memproses struk");
}
