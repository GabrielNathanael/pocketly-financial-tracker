import test from "node:test";
import assert from "node:assert/strict";
import {
  formatPockySseEvent,
  parsePockySseLine,
  POCKY_STREAM_DONE,
} from "../src/lib/pocky/stream.ts";

test("SSE tool activity roundtrips as one data line", () => {
  const event = {
    type: "tool",
    name: "getAccountBalances",
    status: "started",
    args: { limit: 5 },
  };
  const frame = formatPockySseEvent(event);
  assert.equal(frame, `data: ${JSON.stringify(event)}\n\n`);
  assert.deepEqual(parsePockySseLine(frame.split("\n")[0]), event);
});

test("SSE tool activity carries ok and error outcomes", () => {
  for (const status of ["ok", "error"]) {
    const event = { type: "tool", name: "getBudgetStatus", status };
    const parsed = parsePockySseLine(formatPockySseEvent(event).trim());
    assert.deepEqual(parsed, event);
  }
});

test("SSE terminator and malformed lines stay harmless", () => {
  assert.equal(parsePockySseLine(`data: ${POCKY_STREAM_DONE}`), POCKY_STREAM_DONE);
  assert.equal(parsePockySseLine("data: {not json"), null);
  assert.equal(parsePockySseLine("event: ping"), null);
  assert.equal(parsePockySseLine("data:"), null);
});
