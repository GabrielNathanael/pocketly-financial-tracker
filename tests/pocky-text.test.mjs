import test from "node:test";
import assert from "node:assert/strict";
import {
  codePointLength,
  escapeRegExp,
  isNuancedMoneyQuestion,
  isPureGreeting,
  sliceCodePoints,
  truncateCodePoints,
} from "../src/lib/pocky/ai/text.ts";

test("isPureGreeting only matches messages that are just a greeting", () => {
  assert.equal(isPureGreeting("hai pocky"), true);
  assert.equal(isPureGreeting("pagi"), true);
  assert.equal(isPureGreeting("halo bro"), true);
  assert.equal(isPureGreeting(""), true);
  // A greeting that carries a real question is not a pure greeting.
  assert.equal(isPureGreeting("Hai bagaimana cashflowku 3 bulan terakhir"), false);
  assert.equal(isPureGreeting("halo saldo gue berapa"), false);
  assert.equal(isPureGreeting("hai, 500rb"), false);
  assert.equal(isPureGreeting("halo bro apa kabar"), false);
});

test("one unknown extra word is not a pure greeting", () => {
  // The regression: "hai bingung" / "halo error" were answered with the
  // canned greeting because one leftover word was tolerated.
  assert.equal(isPureGreeting("hai bingung"), false);
  assert.equal(isPureGreeting("halo error"), false);
  assert.equal(isPureGreeting("hai pocky"), true);
  assert.equal(isPureGreeting("halo bro"), true);
});

test("isNuancedMoneyQuestion separates judgment asks from plain lookups", () => {
  for (const text of [
    "saldo gue cukup ga buat beli laptop",
    "budget gue sehat ga",
    "kartu kredit gue gimana",
    "menurutmu harus gimana",
    "bandingin bulan ini vs bulan lalu",
  ]) {
    assert.equal(isNuancedMoneyQuestion(text), true, text);
  }
  for (const text of ["saldo gue berapa", "pengeluaran 3 bulan terakhir", "tagihan apa aja", ""]) {
    assert.equal(isNuancedMoneyQuestion(text), false, text);
  }
});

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
