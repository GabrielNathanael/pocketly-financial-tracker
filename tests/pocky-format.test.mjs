import test from "node:test";
import assert from "node:assert/strict";
import {
  formatPockyReply,
  parsePockyInline,
} from "../src/lib/pocky/format.ts";

test("plain text stays a single text line", () => {
  assert.deepEqual(formatPockyReply("Hello there"), [
    { kind: "text", segments: [{ bold: false, text: "Hello there" }] },
  ]);
});

test("dash and star lines become bullets", () => {
  const lines = formatPockyReply("- IDR 500.000\n* USD 30");
  assert.deepEqual(
    lines.map((line) => line.kind),
    ["bullet", "bullet"],
  );
  assert.equal(lines[0].segments[0].text, "IDR 500.000");
  assert.equal(lines[1].segments[0].text, "USD 30");
});

test("quote lines become quotes, one line each", () => {
  const lines = formatPockyReply("> first\n> second");
  assert.deepEqual(
    lines.map((line) => line.kind),
    ["quote", "quote"],
  );
  assert.equal(lines[0].segments[0].text, "first");
  assert.equal(lines[1].segments[0].text, "second");
});

test("quotes mix with bullets and keep inline bold", () => {
  const lines = formatPockyReply("> **Total:** Rp 10\n- item");
  assert.equal(lines[0].kind, "quote");
  assert.deepEqual(lines[0].segments, [
    { bold: true, text: "Total:" },
    { bold: false, text: " Rp 10" },
  ]);
  assert.equal(lines[1].kind, "bullet");
});

test("a bare > without a space stays text", () => {
  const lines = formatPockyReply(">not a quote");
  assert.equal(lines[0].kind, "text");
  assert.equal(lines[0].segments[0].text, ">not a quote");
});

test("unmatched bold inside a quote stays literal", () => {
  const lines = formatPockyReply("> a **b");
  assert.equal(lines[0].kind, "quote");
  assert.deepEqual(lines[0].segments, [{ bold: false, text: "a **b" }]);
});

test("bold labels are split into segments", () => {
  assert.deepEqual(parsePockyInline("Net: **-Rp 1.666.818** ok"), [
    { bold: false, text: "Net: " },
    { bold: true, text: "-Rp 1.666.818" },
    { bold: false, text: " ok" },
  ]);
});

test("unmatched bold markers stay literal", () => {
  assert.deepEqual(parsePockyInline("a **b"), [
    { bold: false, text: "a **b" },
  ]);
});

test("blank lines become spacers and trailing blanks are dropped", () => {
  const lines = formatPockyReply("first\n\nsecond\n\n");
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[1].segments, []);
  assert.equal(lines[2].segments[0].text, "second");
});

test("CRLF input is normalized", () => {
  const lines = formatPockyReply("- a\r\n- b");
  assert.equal(lines.length, 2);
  assert.equal(lines[1].segments[0].text, "b");
});

test("markdown we do not support stays literal text", () => {
  const lines = formatPockyReply("## Heading\n| a | b |");
  assert.equal(lines[0].kind, "text");
  assert.equal(lines[0].segments[0].text, "## Heading");
  assert.equal(lines[1].segments[0].text, "| a | b |");
});

test("an empty reply renders no lines", () => {
  assert.deepEqual(formatPockyReply(""), []);
  assert.deepEqual(formatPockyReply("   \n\n"), []);
});
