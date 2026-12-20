import test from "node:test";
import assert from "node:assert/strict";
import {
  codePointLength,
  escapeRegExp,
  sliceCodePoints,
  truncateCodePoints,
} from "../src/lib/pocky/ai/text.ts";

test("escapeRegExp escapes every regex metacharacter", () => {
  const literal = "a.b*c+d?e^f$g{h}i(j)k|l[m]n\\o";
  const pattern = new RegExp(`^${escapeRegExp(literal)}$`);
  assert.equal(pattern.test(literal), true);
  // The escaped text still behaves as a literal, not as a pattern.
  assert.equal(new RegExp(escapeRegExp("a.b")).test("axb"), false);
  assert.equal(escapeRegExp("BCA Utama"), "BCA Utama");
  assert.equal(escapeRegExp("$&"), "\\$&");
});

test("code-point helpers count an emoji once", () => {
  assert.equal(codePointLength("😀"), 1);
  assert.equal("😀".length, 2);
  assert.equal(codePointLength("abc"), 3);
  assert.equal(codePointLength(""), 0);
  assert.equal(codePointLength("a😀b"), 3);
});

test("truncateCodePoints never splits a surrogate pair", () => {
  assert.equal(truncateCodePoints("abcdef", 4), "abc…");
  assert.equal(truncateCodePoints("abc", 4), "abc");
  assert.equal(truncateCodePoints("😀😀😀", 2), "😀…");
  assert.equal(Array.from(truncateCodePoints("😀😀😀", 2)).length, 2);
});

test("sliceCodePoints keeps exactly max code points", () => {
  assert.equal(sliceCodePoints("😀😀😀", 2), "😀😀");
  assert.equal(sliceCodePoints("abc", 10), "abc");
  assert.equal(sliceCodePoints("abc", 0), "");
});
