// Pure shaping of the on-demand asset price lookup (no network).
//
// The providers are never called here: fetchAssetPrice is pinned through
// shapeAssetPriceLookup, the pure helper that normalizes one raw quote.
// source: src/lib/net-worth/prices.ts -> shapeAssetPriceLookup

import test from "node:test";
import assert from "node:assert/strict";
import { shapeAssetPriceLookup } from "../src/lib/net-worth/prices.ts";

const ASOF = "2026-12-21T08:00:00.000Z";

test("a valid quote is normalized into the lookup result", () => {
  assert.deepEqual(
    shapeAssetPriceLookup("stock", " bbca.jk ", { price: 9_250, currency: "idr" }, ASOF),
    {
      symbol: "BBCA.JK",
      kind: "stock",
      price: 9_250,
      currency: "IDR",
      source: "yahoo",
      asOf: ASOF,
    },
  );
});

test("crypto quotes come from CoinGecko, stock/ETF from Yahoo", () => {
  assert.equal(shapeAssetPriceLookup("crypto", "BTC", { price: 1 }, ASOF).source, "coingecko");
  assert.equal(shapeAssetPriceLookup("stock", "AAPL", { price: 1 }, ASOF).source, "yahoo");
  assert.equal(shapeAssetPriceLookup("etf", "SPY", { price: 1 }, ASOF).source, "yahoo");
});

test("a missing or non-positive price is null, never a fake zero", () => {
  for (const quote of [
    null,
    undefined,
    {},
    { price: 0 },
    { price: -1 },
    { price: Number.NaN },
    { price: Number.POSITIVE_INFINITY },
    { price: "abc" },
  ]) {
    assert.equal(shapeAssetPriceLookup("etf", "SPY", quote, ASOF), null, JSON.stringify(quote));
  }
});

test("an empty symbol never resolves", () => {
  assert.equal(shapeAssetPriceLookup("stock", "", { price: 1 }, ASOF), null);
  assert.equal(shapeAssetPriceLookup("stock", "   ", { price: 1 }, ASOF), null);
});

test("currency falls back by exchange: .JK is IDR, everything else USD", () => {
  assert.equal(shapeAssetPriceLookup("stock", "BBCA.JK", { price: 1 }, ASOF).currency, "IDR");
  assert.equal(shapeAssetPriceLookup("stock", "AAPL", { price: 1 }, ASOF).currency, "USD");
  assert.equal(shapeAssetPriceLookup("etf", "SPY", { price: 1 }, ASOF).currency, "USD");
  assert.equal(shapeAssetPriceLookup("crypto", "BTC", { price: 1 }, ASOF).currency, "USD");
  // A malformed provider currency is replaced by the same fallback.
  assert.equal(
    shapeAssetPriceLookup("crypto", "BTC", { price: 1, currency: "rupiah" }, ASOF).currency,
    "USD",
  );
  assert.equal(
    shapeAssetPriceLookup("stock", "BBCA.JK", { price: 1, currency: "" }, ASOF).currency,
    "IDR",
  );
});
