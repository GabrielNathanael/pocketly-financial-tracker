import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_MEMORY_KEY_LENGTH,
  MAX_MEMORY_VALUE_LENGTH,
  pockyMemoryKey,
  selectMemoriesToPrune,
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
