export const STOCK_STAMP_DUTY_IDR = 10_000;
export const STOCK_STAMP_DUTY_THRESHOLD_IDR = 10_000_000;

export function shouldApplyStockStampDuty(params: {
  accountCurrency: string | null | undefined;
  dailyVolume: number;
  tradeNetAmount: number;
  stampDutyAlreadyCharged: number;
}): boolean {
  const currency = String(params.accountCurrency || "IDR").toUpperCase();
  if (currency !== "IDR") return false;
  if (params.stampDutyAlreadyCharged > 0) return false;
  return params.dailyVolume + params.tradeNetAmount > STOCK_STAMP_DUTY_THRESHOLD_IDR;
}
