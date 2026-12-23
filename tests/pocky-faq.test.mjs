import test from "node:test";
import assert from "node:assert/strict";
import { matchFaqQuestion } from "../src/lib/pocky/ai/faq.ts";

test("how-to questions about split bill match", () => {
  assert.equal(matchFaqQuestion("gimana cara pakai split bill?"), "splitBill");
  assert.equal(
    matchFaqQuestion("how do I record my portion in split bill?"),
    "splitBill",
  );
  assert.equal(matchFaqQuestion("apa itu patungan"), "splitBill");
});

test("how-to questions about other topics match", () => {
  assert.equal(matchFaqQuestion("gimana cara import data"), "import");
  assert.equal(matchFaqQuestion("apa itu kartu kredit"), "creditCards");
  assert.equal(matchFaqQuestion("gimana cara bikin budget"), "budget");
  assert.equal(matchFaqQuestion("how to set up recurring transactions"), "recurring");
  assert.equal(matchFaqQuestion("apa itu tag"), "tags");
  assert.equal(matchFaqQuestion("apa itu utang"), "debts");
  assert.equal(matchFaqQuestion("gimana cara bikin goal"), "goals");
  assert.equal(matchFaqQuestion("gimana investasi saham"), "investments");
  assert.equal(matchFaqQuestion("gimana cara atur langganan"), "recurring");
  assert.equal(matchFaqQuestion("bisa gak split payment dari 2 akun"), "splitPayment");
  assert.equal(matchFaqQuestion("gimana cara pakai pocky"), "pocky");
  assert.equal(matchFaqQuestion("where is my privacy setting"), "privacy");
});

test("data questions are never hijacked", () => {
  assert.equal(matchFaqQuestion("split bill gue yang belum dibayar?"), null);
  assert.equal(matchFaqQuestion("berapa total split bill bulan ini?"), null);
  assert.equal(matchFaqQuestion("gimana cara lihat saldo kartu kredit?"), null);
  assert.equal(matchFaqQuestion("gimana cara pakai split bill punya gue"), null);
  assert.equal(matchFaqQuestion("gimana cara list split bill"), null);
  assert.equal(matchFaqQuestion("gimana cara split bill 2025"), null);
  assert.equal(matchFaqQuestion("gimana cara split bill kemarin?"), null);
});

test("a topic alone is not a FAQ", () => {
  assert.equal(matchFaqQuestion("split bill"), null);
  assert.equal(matchFaqQuestion("budget bulan ini"), null);
});

test("a how-to alone without a topic is not a FAQ", () => {
  assert.equal(matchFaqQuestion("gimana cara pakai aplikasi ini"), null);
  assert.equal(matchFaqQuestion("how do i do that"), null);
});

test("keywords match whole words only", () => {
  // "tagihan" must not match the "tag" topic.
  assert.equal(matchFaqQuestion("gimana cara bayar tagihan"), null);
  // "gajian" must not match "gaji" elsewhere; here it is just no topic.
  assert.equal(matchFaqQuestion("gimana cara gajian"), null);
});

test("empty and unrelated text returns null", () => {
  assert.equal(matchFaqQuestion(""), null);
  assert.equal(matchFaqQuestion("   "), null);
  assert.equal(matchFaqQuestion("halo pocky"), null);
  assert.equal(matchFaqQuestion("cuaca hari ini"), null);
});

test("the first matching topic wins for compound phrasing", () => {
  // split bill is more specific than debts ("utang teman").
  assert.equal(matchFaqQuestion("gimana cara split bill utang teman"), "splitBill");
  // privacy is more specific than pocky.
  assert.equal(matchFaqQuestion("how does pocky handle privacy"), "privacy");
});

test("data/status questions with ownership, periods, status or amounts are never FAQ", () => {
  assert.equal(matchFaqQuestion("gimana cara cek status kartu kredit"), null);
  assert.equal(matchFaqQuestion("gimana cara split bill bulan lalu"), null);
  assert.equal(matchFaqQuestion("gimana cara import data 500rb"), null);
  assert.equal(matchFaqQuestion("apa itu kartu kredit gue"), null);
  assert.equal(matchFaqQuestion("cara lihat nomor kartu kredit"), null);
  // A pure tutorial still matches.
  assert.equal(matchFaqQuestion("apa itu kartu kredit"), "creditCards");
});
