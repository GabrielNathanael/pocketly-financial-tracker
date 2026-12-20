import test from "node:test";
import assert from "node:assert/strict";
import { templateLanguageFor } from "../src/lib/pocky/ai/reply-language.ts";

test("template language follows the message, not the app", () => {
  assert.equal(templateLanguageFor("how much did I spend this month?", "id"), "en");
  assert.equal(templateLanguageFor("berapa pengeluaran bulan ini", "en"), "id");
});

test("template language falls back to the app only when detection is unsure", () => {
  assert.equal(templateLanguageFor("halo", "id"), "id");
  assert.equal(templateLanguageFor("halo", "en"), "en");
  assert.equal(templateLanguageFor("", "en"), "en");
  assert.equal(templateLanguageFor("10rb", "id"), "id");
});
