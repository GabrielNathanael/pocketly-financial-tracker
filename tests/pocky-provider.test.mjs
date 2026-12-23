/**
 * Regression tests of the streaming/native provider rules that are pure
 * enough to run with a mocked fetch: the no-model-switch-after-text rule, the
 * STOP requirement, modelParts/functionCalls correspondence, the honest 429
 * body and the per-attempt counting.
 *
 * The provider is imported dynamically AFTER the env is set: the model chain
 * is read at module load.
 */
import test from "node:test";
import assert from "node:assert/strict";

process.env.GEMINI_API_KEY = "test-key";
process.env.GEMINI_MODEL = "gemini-test-first";
delete process.env.POCKY_AI_MODEL;

const { callPockyModel, callPockyModelWithTools, canRetryWithJsonProtocol } = await import(
  "../src/lib/pocky/ai/provider.ts"
);
const { clearModelExhausted, isModelExhausted } = await import(
  "../src/lib/ocr/gemini.ts"
);

const CONTENTS = [{ role: "user", parts: [{ text: "halo" }] }];
const originalFetch = globalThis.fetch;

/** Install a fake fetch; returns the recorded calls (url + init). */
function mockFetch(handler) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return handler(calls.length, String(url), init);
  };
  return calls;
}

function restoreFetch() {
  globalThis.fetch = originalFetch;
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function nativeText(text, finishReason = "STOP") {
  return {
    candidates: [{ content: { parts: [{ text }] }, ...(finishReason ? { finishReason } : {}) }],
  };
}

function sseChunk(payload) {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

/**
 * SSE body that delivers one text chunk and then fails the next read with a
 * retryable transport error ("socket hang up").
 */
function brokenSse(text) {
  const encoder = new TextEncoder();
  let step = 0;
  const body = new ReadableStream({
    pull(controller) {
      if (step === 0) {
        step += 1;
        controller.enqueue(
          encoder.encode(sseChunk({ candidates: [{ content: { parts: [{ text }] } }] })),
        );
        return;
      }
      controller.error(new Error("socket hang up"));
    },
  });
  return new Response(body, { status: 200 });
}

test("a native stream that already emitted text never switches models", async () => {
  const calls = mockFetch((n) =>
    n === 1 ? brokenSse("Hel") : jsonResponse(nativeText("another model")),
  );
  try {
    let emitted = "";
    await assert.rejects(
      callPockyModelWithTools({
        contents: CONTENTS,
        declarations: [],
        onDelta: (text) => {
          emitted += text;
        },
      }),
    );
    // One attempt only: the second model is never spliced after the text.
    assert.equal(calls.length, 1);
    assert.equal(emitted, "Hel");
  } finally {
    restoreFetch();
  }
});

test("a native attempt without text still falls back, and every attempt is counted", async () => {
  const calls = mockFetch((n) =>
    n === 1 ? jsonResponse({ error: "down" }, 503) : jsonResponse(nativeText("Halo")),
  );
  try {
    const attempts = [];
    const response = await callPockyModelWithTools({
      contents: CONTENTS,
      declarations: [],
      onAttempt: (model) => attempts.push(model),
    });
    assert.equal(response.text, "Halo");
    assert.equal(calls.length, 2);
    assert.equal(attempts.length, 2);
    assert.deepEqual(attempts, [
      "gemini-test-first",
      "gemini-3.5-flash-lite",
    ]);
  } finally {
    restoreFetch();
  }
});

test("a native response without a finishReason is incomplete, never a final answer", async () => {
  mockFetch(() => jsonResponse(nativeText("Halo", "")));
  try {
    await assert.rejects(
      callPockyModelWithTools({ contents: CONTENTS, declarations: [] }),
      (error) => {
        assert.equal(error.name, "IncompleteStreamError");
        assert.match(error.message, /stream ended early/);
        return true;
      },
    );
  } finally {
    restoreFetch();
  }
});

test("modelParts mirrors the deduped function calls one to one", async () => {
  mockFetch(() =>
    jsonResponse({
      candidates: [
        {
          content: {
            parts: [
              { functionCall: { name: "getDueItems" } },
              { functionCall: { name: "getDueItems", args: { days: 30 } } },
            ],
          },
          finishReason: "STOP",
        },
      ],
    }),
  );
  try {
    const response = await callPockyModelWithTools({
      contents: CONTENTS,
      declarations: [],
    });
    // The repeated argument-less call completed the first one in place.
    assert.equal(response.functionCalls.length, 1);
    assert.deepEqual(response.functionCalls[0], { name: "getDueItems", args: { days: 30 } });
    // No second model part without a matching function response.
    assert.equal(response.modelParts.length, 1);
    assert.deepEqual(response.modelParts[0].functionCall, {
      name: "getDueItems",
      args: { days: 30 },
    });
  } finally {
    restoreFetch();
  }
});

test("a native round never outlives the time left of the turn", async () => {
  const calls = mockFetch(async (n) => {
    if (n === 1) {
      // Slower than the whole round budget.
      await new Promise((resolve) => setTimeout(resolve, 15));
      throw new Error("Gemini request timeout");
    }
    return jsonResponse(nativeText("too late"));
  });
  try {
    await assert.rejects(
      callPockyModelWithTools({ contents: CONTENTS, declarations: [], timeoutMs: 5 }),
    );
    // The round budget is spent: the next model is never attempted.
    assert.equal(calls.length, 1);
  } finally {
    restoreFetch();
  }
});

test("a 429 keeps the full body: a late retryDelay still sets the cooldown", async () => {
  const body = `${"x".repeat(400)} "retryDelay": "120s"`;
  const calls = mockFetch((n) =>
    n === 1 ? new Response(body, { status: 429 }) : jsonResponse(nativeText("Halo")),
  );
  try {
    const attempts = [];
    const response = await callPockyModelWithTools({
      contents: CONTENTS,
      declarations: [],
      onAttempt: (model) => attempts.push(model),
    });
    assert.equal(response.text, "Halo");
    assert.equal(calls.length, 2);
    const limited = attempts[0];
    // 120s, not the 60s default the sliced body would have produced.
    assert.equal(isModelExhausted(limited, Date.now() + 90_000), true);
    clearModelExhausted(limited);
  } finally {
    restoreFetch();
  }
});

test("an envelope that fails the decision schema unwraps text/answer, never the raw JSON", async () => {
  const cases = [
    { payload: { type: "unknown", answer: "Halo dari answer" }, expected: "Halo dari answer" },
    { payload: { foo: 1, text: "Halo dari text" }, expected: "Halo dari text" },
  ];
  for (const entry of cases) {
    mockFetch(() => jsonResponse(nativeText(JSON.stringify(entry.payload))));
    try {
      const response = await callPockyModel("halo");
      assert.equal(response.decision.type, "answer");
      assert.equal(response.decision.text, entry.expected);
      // The raw envelope stays available for the log, never as the reply.
      assert.match(response.rawText, /^\{/);
    } finally {
      restoreFetch();
    }
  }
});

test("an unusable envelope becomes the safe retry copy, never the raw JSON", async () => {
  const payload = { foo: "bar", baz: [1, 2] };
  mockFetch(() => jsonResponse(nativeText(JSON.stringify(payload))));
  try {
    const response = await callPockyModel("halo");
    assert.equal(response.decision.type, "answer");
    // Neither the envelope nor its fields leak into the user-visible answer.
    assert.doesNotMatch(response.decision.text, /[{}]/);
    assert.doesNotMatch(response.decision.text, /foo|bar|baz/);
    assert.match(response.decision.text, /try again/i);
  } finally {
    restoreFetch();
  }
});

test("the cross-protocol retry is refused for aborts, emitted text and JSON turns", () => {
  assert.equal(
    canRetryWithJsonProtocol({ nativeTools: false, aborted: false, emittedText: false }),
    false,
  );
  assert.equal(
    canRetryWithJsonProtocol({ nativeTools: true, aborted: true, emittedText: false }),
    false,
  );
  assert.equal(
    canRetryWithJsonProtocol({ nativeTools: true, aborted: false, emittedText: true }),
    false,
  );
  assert.equal(
    canRetryWithJsonProtocol({
      nativeTools: true,
      aborted: false,
      emittedText: false,
      isAbort: true,
    }),
    false,
  );
});
