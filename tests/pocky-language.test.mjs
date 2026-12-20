import test from "node:test";
import assert from "node:assert/strict";
import { detectMessageLanguage } from "../src/lib/pocky/ai/language.ts";

test("detects Indonesian from common stopwords", () => {
  assert.equal(detectMessageLanguage("berapa saldo gue bulan ini?"), "id");
  assert.equal(detectMessageLanguage("aku mau lihat pengeluaran dari bulan lalu"), "id");
  assert.equal(detectMessageLanguage("yang mana yang nggak ada transaksinya"), "id");
  assert.equal(detectMessageLanguage("tolong cek tagihan saya dong"), "id");
});

test("detects English from common stopwords", () => {
  assert.equal(detectMessageLanguage("how much did I spend last month?"), "en");
  assert.equal(detectMessageLanguage("what is my balance from this week"), "en");
  assert.equal(detectMessageLanguage("I want the spending summary"), "en");
  assert.equal(detectMessageLanguage("show me the transactions for last year"), "en");
});

test("is case-insensitive and ignores punctuation, numbers and emoji", () => {
  assert.equal(detectMessageLanguage("BERAPA saldo GW?"), "id");
  assert.equal(detectMessageLanguage("How MUCH is my balance 🙂"), "en");
  assert.equal(detectMessageLanguage("berapa 2 juta, bulan ini!"), "id");
});

test("a strict majority wins on mixed messages", () => {
  // One Indonesian hit against three English ones.
  assert.equal(detectMessageLanguage("mau cek balance the spending"), "en");
  assert.equal(detectMessageLanguage("the saldo yang ini"), "id");
});

test("returns null when unsure", () => {
  assert.equal(detectMessageLanguage(""), null);
  assert.equal(detectMessageLanguage("   "), null);
  assert.equal(detectMessageLanguage("halo pocky"), null);
  assert.equal(detectMessageLanguage("🙂🙂🙂"), null);
  assert.equal(detectMessageLanguage("123 456"), null);
  // One hit per language ties: never guess.
  assert.equal(detectMessageLanguage("mau what?"), null);
});
