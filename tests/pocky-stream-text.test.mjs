import test from "node:test";
import assert from "node:assert/strict";
import { extractStreamedAnswerText } from "../src/lib/pocky/ai/stream-text.ts";

/** The text the orchestrator persists once the JSON protocol completes. */
function persisted(raw) {
  return JSON.parse(raw).text;
}

test("decodes every JSON escape exactly like the persisted text", () => {
  const text = 'baris 1\r\nbaris 2\ttab \b\f "kutip" /slash/ \\backslash é 😀';
  const raw = JSON.stringify({ type: "answer", text });
  assert.equal(extractStreamedAnswerText(raw), text);
  assert.equal(extractStreamedAnswerText(raw), persisted(raw));
});

test("each streamed prefix is a prefix of the final text", () => {
  const text = "Halo\r\ndunia\t/é😀";
  const raw = JSON.stringify({ type: "answer", text });
  let previous = "";
  for (let end = 1; end <= raw.length; end += 1) {
    const partial = extractStreamedAnswerText(raw.slice(0, end));
    assert.ok(text.startsWith(partial), `${end}: ${JSON.stringify(partial)}`);
    assert.ok(partial.startsWith(previous), `${end}: never rewinds`);
    previous = partial;
  }
  assert.equal(previous, text);
});

test("an escape split across chunks is dropped until it completes", () => {
  const raw = JSON.stringify({ type: "answer", text: "a\rb" });
  const cut = raw.indexOf("\\r") + 1; // right after the backslash
  assert.equal(extractStreamedAnswerText(raw.slice(0, cut)), "a");
  assert.equal(extractStreamedAnswerText(raw), "a\rb");
});

test("returns nothing before the text field or for tool JSON", () => {
  assert.equal(extractStreamedAnswerText(""), "");
  assert.equal(extractStreamedAnswerText('{"type":"ans'), "");
  assert.equal(
    extractStreamedAnswerText('{"type":"tool","tool":{"name":"getAccountBalances","args":{}}}'),
    "",
  );
});
