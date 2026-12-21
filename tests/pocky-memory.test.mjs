import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_MEMORY_KEY_LENGTH,
  MAX_MEMORY_VALUE_LENGTH,
  maybeExtractAutoMemories,
  pockyMemoryKey,
  selectMemoriesToPrune,
  selectMessagesAfterAnchor,
  upsertPockyMemory,
} from "../src/lib/pocky/ai/memory.ts";

/** Fake client: records the row the upsert would store, no network. */
function fakeClient() {
  const calls = [];
  return {
    calls,
    from: () => ({
      upsert: async (row, options) => {
        calls.push({ row, options });
        return { error: null };
      },
    }),
  };
}

test("selectMemoriesToPrune keeps the newest rows and prunes the rest", () => {
  const rows = [
    { id: "old", updatedAt: "2026-01-01T00:00:00.000Z" },
    { id: "new", updatedAt: "2026-03-01T00:00:00.000Z" },
    { id: "mid", updatedAt: "2026-02-01T00:00:00.000Z" },
    { id: "newest", updatedAt: "2026-04-01T00:00:00.000Z" },
  ];
  // Newest first: newest, new, mid, old -> everything past the 2nd goes.
  assert.deepEqual(selectMemoriesToPrune(rows, 2), ["mid", "old"]);
  assert.deepEqual(selectMemoriesToPrune(rows, 4), []);
  assert.deepEqual(selectMemoriesToPrune(rows, 10), []);
});

test("selectMemoriesToPrune handles the empty and zero caps", () => {
  assert.deepEqual(selectMemoriesToPrune([], 20), []);
  const rows = [
    { id: "a", updatedAt: "2026-01-01T00:00:00.000Z" },
    { id: "b", updatedAt: "2026-02-01T00:00:00.000Z" },
  ];
  assert.deepEqual(selectMemoriesToPrune(rows, 0), ["b", "a"]);
});

test("selectMemoriesToPrune ignores invalid caps", () => {
  const rows = [{ id: "a", updatedAt: "2026-01-01T00:00:00.000Z" }];
  assert.deepEqual(selectMemoriesToPrune(rows, -1), []);
  assert.deepEqual(selectMemoriesToPrune(rows, Number.NaN), []);
  assert.deepEqual(selectMemoriesToPrune(rows, Number.POSITIVE_INFINITY), []);
});

test("selectMemoriesToPrune is deterministic on ties", () => {
  const tied = [
    { id: "b", updatedAt: "2026-05-01T00:00:00.000Z" },
    { id: "a", updatedAt: "2026-05-01T00:00:00.000Z" },
  ];
  // Equal timestamps sort by id, so the result never depends on row order.
  assert.deepEqual(selectMemoriesToPrune(tied, 1), ["b"]);
  assert.deepEqual(selectMemoriesToPrune([...tied].reverse(), 1), ["b"]);
});

test("selectMemoriesToPrune treats unparseable dates as oldest", () => {
  const rows = [
    { id: "broken", updatedAt: "not-a-date" },
    { id: "valid", updatedAt: "2026-01-01T00:00:00.000Z" },
  ];
  assert.deepEqual(selectMemoriesToPrune(rows, 1), ["broken"]);
});

test("memory caps count code points, not UTF-16 units", async () => {
  const client = fakeClient();
  // 200 emoji = 400 UTF-16 units but exactly the code-point cap: accepted.
  const accepted = await upsertPockyMemory(client, "user", "k".repeat(40), "😀".repeat(200));
  assert.equal(accepted.success, true);
  assert.equal(client.calls.length, 1);
  assert.equal(Array.from(client.calls[0].row.value).length, MAX_MEMORY_VALUE_LENGTH);

  // One code point over the cap: rejected.
  const tooLong = await upsertPockyMemory(client, "user", "key", "😀".repeat(201));
  assert.ok(tooLong.error);
  const keyTooLong = await upsertPockyMemory(
    client,
    "user",
    "😀".repeat(MAX_MEMORY_KEY_LENGTH + 1),
    "value",
  );
  assert.ok(keyTooLong.error);
  // Nothing invalid ever reached the client.
  assert.equal(client.calls.length, 1);
});

test("pockyMemoryKey is short, stable and value-specific", () => {
  const key = pockyMemoryKey("Suka kopi tanpa gula");
  assert.match(key, /^memo-[0-9a-f]{8}$/);
  assert.ok(key.length <= 40);
  // Case/whitespace variants of the same fact overwrite each other...
  assert.equal(key, pockyMemoryKey("  suka kopi tanpa gula  "));
  // ...while different facts get different keys.
  assert.notEqual(key, pockyMemoryKey("Suka teh manis"));
  assert.notEqual(pockyMemoryKey(""), pockyMemoryKey("a"));
});

// ---------------------------------------------------------------------------
// Automatic extraction: anchor window + compare-and-set
// ---------------------------------------------------------------------------

const ANCHOR = "2026-01-01T00:00:00.000Z";
const NOW = Date.parse("2026-01-01T01:00:00.000Z");

function userMessage(index) {
  return {
    content: `pesan ${index}`,
    created_at: new Date(Date.parse(ANCHOR) + index * 60_000).toISOString(),
  };
}

/**
 * Fake Supabase covering only the tables the extraction touches. The anchor
 * CAS matches when its condition still equals the stored anchor, exactly like
 * the PostgREST `update ... eq(...)`.
 */
function fakeExtractionClient(options = {}) {
  const state = {
    anchor: options.anchor ?? null,
    messages: options.messages ?? [],
    updates: [],
    prompts: [],
    loseClaim: options.loseClaim ?? false,
  };
  const conversations = {
    select: () => ({
      eq: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { memory_extraction_at: state.anchor },
            error: null,
          }),
        }),
      }),
    }),
    update: (value) => {
      const conditions = [];
      const chain = {
        eq: (column, expected) => {
          conditions.push([column, expected]);
          return chain;
        },
        is: (column, expected) => {
          conditions.push([column, expected]);
          return chain;
        },
        select: () => ({
          maybeSingle: async () => {
            const anchorCondition = conditions.find(
              ([column]) => column === "memory_extraction_at",
            );
            const matches =
              !state.loseClaim &&
              (!anchorCondition || anchorCondition[1] === state.anchor);
            if (matches) state.anchor = value.memory_extraction_at;
            state.updates.push({ value, conditions, matches });
            return { data: matches ? { id: "conversation-1" } : null, error: null };
          },
        }),
      };
      return chain;
    },
  };
  const client = {
    state,
    from: (table) => {
      if (table === "pocky_conversations") return conversations;
      if (table === "pocky_messages") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  order: () => ({
                    limit: async () => ({ data: state.messages, error: null }),
                  }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === "pocky_memories") {
        return {
          upsert: async () => ({ error: null }),
          select: () => ({
            eq: () => ({
              order: () => ({ limit: async () => ({ data: [], error: null }) }),
            }),
          }),
        };
      }
      if (table === "pocky_turn_log") {
        return { insert: async () => ({ error: null }) };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };
  return client;
}

test("anchor window: only messages newer than the anchor are kept", () => {
  const rows = [
    { created_at: "2026-01-01T00:00:00.000Z", content: "at" },
    { created_at: "2025-12-31T23:59:00.000Z", content: "before" },
    { created_at: "2026-01-01T00:01:00.000Z", content: "after" },
    { created_at: "not-a-date", content: "unreadable" },
  ];
  const anchorAt = Date.parse("2026-01-01T00:00:00.000Z");
  assert.deepEqual(
    selectMessagesAfterAnchor(rows, anchorAt).map((row) => row.content),
    ["after", "unreadable"],
  );
  assert.equal(selectMessagesAfterAnchor(rows, null).length, rows.length);
});

test("auto extraction claims the anchor with a compare-and-set", async () => {
  const client = fakeExtractionClient({
    anchor: ANCHOR,
    messages: Array.from({ length: 6 }, (_, index) => userMessage(index + 1)),
  });
  const prompts = [];
  const result = await maybeExtractAutoMemories({
    supabase: client,
    userId: "user-1",
    conversationId: "conversation-1",
    now: NOW,
    callModel: async (prompt) => {
      prompts.push(prompt);
      return { data: { memories: [] }, model: "lite" };
    },
  });
  assert.equal(result.ran, true);
  assert.equal(prompts.length, 1);
  // The claim is conditional on the anchor that was read.
  assert.equal(client.state.updates.length, 1);
  assert.deepEqual(client.state.updates[0].conditions, [
    ["id", "conversation-1"],
    ["user_id", "user-1"],
    ["memory_extraction_at", ANCHOR],
  ]);
  assert.equal(client.state.anchor, new Date(NOW).toISOString());

  // Only messages after the anchor reach the prompt.
  const windowClient = fakeExtractionClient({
    anchor: ANCHOR,
    messages: [
      { content: "lama", created_at: "2025-12-31T00:00:00.000Z" },
      ...Array.from({ length: 6 }, (_, index) => userMessage(index + 1)),
    ],
  });
  const windowPrompts = [];
  await maybeExtractAutoMemories({
    supabase: windowClient,
    userId: "user-1",
    conversationId: "conversation-1",
    now: NOW,
    callModel: async (prompt) => {
      windowPrompts.push(prompt);
      return { data: { memories: [] }, model: "lite" };
    },
  });
  assert.equal(windowPrompts.length, 1);
  assert.equal(windowPrompts[0].includes("lama"), false);
  assert.ok(windowPrompts[0].includes("pesan 1"));
});

test("a lost compare-and-set extracts nothing", async () => {
  const client = fakeExtractionClient({
    anchor: ANCHOR,
    messages: Array.from({ length: 6 }, (_, index) => userMessage(index + 1)),
    loseClaim: true,
  });
  let calls = 0;
  const result = await maybeExtractAutoMemories({
    supabase: client,
    userId: "user-1",
    conversationId: "conversation-1",
    now: NOW,
    callModel: async () => {
      calls += 1;
      return { data: { memories: [] }, model: "lite" };
    },
  });
  // Another overlapping turn already moved the anchor: no second extraction.
  assert.equal(result.ran, false);
  assert.equal(result.skipped, "cadence");
  assert.equal(calls, 0);
  assert.equal(client.state.anchor, ANCHOR);
});

test("a failed extraction releases the claimed anchor", async () => {
  const client = fakeExtractionClient({
    anchor: ANCHOR,
    messages: Array.from({ length: 6 }, (_, index) => userMessage(index + 1)),
  });
  const result = await maybeExtractAutoMemories({
    supabase: client,
    userId: "user-1",
    conversationId: "conversation-1",
    now: NOW,
    callModel: async () => {
      throw new Error("provider down");
    },
  });
  assert.equal(result.ran, false);
  assert.equal(result.skipped, "failed");
  // The claim and its release: the anchor is back so the next turn retries.
  assert.equal(client.state.updates.length, 2);
  assert.equal(client.state.updates[1].value.memory_extraction_at, ANCHOR);
  assert.equal(client.state.anchor, ANCHOR);
});
