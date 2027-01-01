export type CryptoSwapFeeKind = "none" | "source" | "destination" | "crypto" | "cash";

export interface CryptoSwapPreviewInput {
  sourceQuantity: number;
  destinationQuantity: number;
  feeAssetKind: CryptoSwapFeeKind;
  feeQuantity: number;
  quoteAmount: number;
  feeCashAmount: number;
}

export function previewCryptoSwap(input: CryptoSwapPreviewInput) {
  const sourceQuantity = Math.max(0, Number(input.sourceQuantity) || 0);
  const destinationQuantity = Math.max(0, Number(input.destinationQuantity) || 0);
  const feeQuantity = Math.max(0, Number(input.feeQuantity) || 0);
  const quoteAmount = Math.max(0, Number(input.quoteAmount) || 0);
  const feeCashAmount = Math.max(0, Number(input.feeCashAmount) || 0);

  const sourceSoldQuantity =
    input.feeAssetKind === "source" ? sourceQuantity + feeQuantity : sourceQuantity;
  const destinationReceivedQuantity =
    input.feeAssetKind === "destination"
      ? Math.max(0, destinationQuantity - feeQuantity)
      : destinationQuantity;
  const executionRate =
    sourceQuantity > 0 ? destinationQuantity / sourceQuantity : 0;
  const destinationCostBasis =
    quoteAmount - (input.feeAssetKind === "cash" ? feeCashAmount : 0);

  return {
    sourceSoldQuantity,
    destinationReceivedQuantity,
    executionRate,
    destinationCostBasis,
  };
}
