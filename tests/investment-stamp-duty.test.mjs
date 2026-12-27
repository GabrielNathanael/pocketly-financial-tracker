import test from "node:test";
import assert from "node:assert/strict";
import { shouldApplyStockStampDuty, STOCK_STAMP_DUTY_IDR, STOCK_STAMP_DUTY_THRESHOLD_IDR } from "../src/lib/investments/stamp-duty.ts";

test("stamp duty: non-IDR account never applies", () => {
  assert.equal(
    shouldApplyStockStampDuty({ accountCurrency: "USD", dailyVolume: 20_000_000, tradeNetAmount: 5_000_000, stampDutyAlreadyCharged: 0 }),
    false,
  );
  assert.equal(
    shouldApplyStockStampDuty({ accountCurrency: "SGD", dailyVolume: 20_000_000, tradeNetAmount: 5_000_000, stampDutyAlreadyCharged: 0 }),
    false,
  );
});

test("stamp duty: IDR applies only when crossing threshold and not charged yet", () => {
  assert.equal(
    shouldApplyStockStampDuty({ accountCurrency: "IDR", dailyVolume: 0, tradeNetAmount: 5_000_000, stampDutyAlreadyCharged: 0 }),
    false,
  );
  assert.equal(
    shouldApplyStockStampDuty({ accountCurrency: "IDR", dailyVolume: 5_000_000, tradeNetAmount: 5_000_000, stampDutyAlreadyCharged: 0 }),
    false,
  );
  assert.equal(
    shouldApplyStockStampDuty({ accountCurrency: "IDR", dailyVolume: 10_000_000, tradeNetAmount: 1, stampDutyAlreadyCharged: 0 }),
    true,
  );
  assert.equal(
    shouldApplyStockStampDuty({ accountCurrency: "IDR", dailyVolume: 0, tradeNetAmount: 10_000_001, stampDutyAlreadyCharged: 0 }),
    true,
  );
});

test("stamp duty: exactly 10,000,000 does not trigger", () => {
  assert.equal(
    shouldApplyStockStampDuty({ accountCurrency: "IDR", dailyVolume: 4_000_000, tradeNetAmount: 6_000_000, stampDutyAlreadyCharged: 0 }),
    false,
  );
});

test("stamp duty: only once per day per account", () => {
  assert.equal(
    shouldApplyStockStampDuty({ accountCurrency: "IDR", dailyVolume: 20_000_000, tradeNetAmount: 1_000_000, stampDutyAlreadyCharged: STOCK_STAMP_DUTY_IDR }),
    false,
  );
});

test("stamp duty constants", () => {
  assert.equal(STOCK_STAMP_DUTY_IDR, 10_000);
  assert.equal(STOCK_STAMP_DUTY_THRESHOLD_IDR, 10_000_000);
});
