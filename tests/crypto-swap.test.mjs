import test from "node:test";
import assert from "node:assert/strict";
import { previewCryptoSwap } from "../src/lib/investments/crypto-swap.ts";

test("source fee adds fee quantity to source reduction", () => {
  const preview = previewCryptoSwap({
    sourceQuantity: 1,
    destinationQuantity: 20,
    feeAssetKind: "source",
    feeQuantity: 0.01,
    quoteAmount: 500,
    feeCashAmount: 0,
  });
  assert.equal(preview.sourceSoldQuantity, 1.01);
  assert.equal(preview.destinationReceivedQuantity, 20);
  assert.equal(preview.executionRate, 20);
});

test("destination fee reduces received destination quantity and cash fee reduces cost basis", () => {
  const dest = previewCryptoSwap({
    sourceQuantity: 1,
    destinationQuantity: 20,
    feeAssetKind: "destination",
    feeQuantity: 0.2,
    quoteAmount: 500,
    feeCashAmount: 0,
  });
  assert.equal(dest.destinationReceivedQuantity, 19.8);

  const cash = previewCryptoSwap({
    sourceQuantity: 1,
    destinationQuantity: 20,
    feeAssetKind: "cash",
    feeQuantity: 0,
    quoteAmount: 500,
    feeCashAmount: 5,
  });
  assert.equal(cash.destinationCostBasis, 495);
});
