import test from "node:test";
import assert from "node:assert/strict";
import { detectPriceRefreshScope } from "../src/lib/pocky/ai/price-refresh.ts";

test("kurs refresh phrases draft the forex scope (ID/EN)", () => {
  for (const text of [
    "refresh kurs",
    "Refresh kurs dolar ya",
    "update kurs",
    "perbarui kurs",
    "kurs terbaru",
    "ambil kurs terbaru",
    "sinkron kurs",
    "refresh exchange rates",
    "update exchange rate",
    "Sync exchange rates",
  ]) {
    assert.equal(detectPriceRefreshScope(text), "forex", text);
  }
});

test("asset price phrases keep the assets scope", () => {
  for (const text of [
    "refresh harga",
    "refresh harga pasar",
    "update harga saham",
    "perbarui harga",
    "ambil harga terbaru",
    "refresh market prices",
    "update prices",
    "refresh prices",
  ]) {
    assert.equal(detectPriceRefreshScope(text), "assets", text);
  }
});

test("the leading verb wins when both words appear", () => {
  assert.equal(detectPriceRefreshScope("refresh harga dan kurs"), "assets");
  assert.equal(detectPriceRefreshScope("refresh kurs dan harga"), "forex");
});

test("non-refresh messages detect no scope", () => {
  for (const text of ["", "halo pocky", "kurs", "refresh", "berapa kurs usd hari ini"]) {
    assert.equal(detectPriceRefreshScope(text), null, text);
  }
});
