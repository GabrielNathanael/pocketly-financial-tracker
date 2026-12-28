import test from "node:test";
import assert from "node:assert/strict";
import {
  addMonthsToIsoDate,
  computeAssetValuation,
  computeGoldPricePerGram,
  estimateBondCoupon,
  estimateDepositInterest,
  getMaturityDaysLeft,
  isManualPriceStale,
  replayAssetEvents,
  TROY_OUNCE_IN_GRAMS,
} from "../src/lib/investments/asset-math.ts";

test("mutual_fund: DCA weighted average + partial sell + revalue", () => {
  const result = replayAssetEvents("mutual_fund", [
    {
      id: "e1",
      event_type: "buy",
      quantity_delta: 1000,
      unit_price: 1000,
      gross_amount: 1_000_000,
      fee_amount: 0,
      tax_amount: 0,
      net_amount: 1_000_000,
      event_date: "2026-01-10T05:00:00Z",
    },
    {
      id: "e2",
      event_type: "buy",
      quantity_delta: 1000,
      unit_price: 1200,
      gross_amount: 1_200_000,
      fee_amount: 0,
      tax_amount: 0,
      net_amount: 1_200_000,
      event_date: "2026-02-10T05:00:00Z",
    },
    {
      id: "e3",
      event_type: "sell",
      quantity_delta: -500,
      unit_price: 1300,
      gross_amount: 650_000,
      fee_amount: 0,
      tax_amount: 0,
      net_amount: 650_000,
      event_date: "2026-03-10T05:00:00Z",
    },
    {
      id: "e4",
      event_type: "revalue",
      quantity_delta: 0,
      unit_price: 1350,
      gross_amount: 1350,
      fee_amount: 0,
      tax_amount: 0,
      net_amount: 0,
      event_date: "2026-04-01T05:00:00Z",
    },
  ]);

  assert.equal(result.error, null);
  assert.equal(result.quantity, 1500);
  // Total cost before sell = 2,200,000 for 2000 UP (avg 1100). Sold 500 UP -> cost 550,000.
  assert.equal(result.cost_basis, 1_650_000);
  assert.equal(result.avg_unit_cost, 1100);
  assert.equal(result.total_realized_pnl, 100_000); // 650k - 550k
  assert.equal(result.current_unit_price, 1350);
  assert.equal(result.current_value, 1500 * 1350);
  assert.equal(result.status, "active");
});

test("replayAssetEvents rejects chronological oversell", () => {
  const result = replayAssetEvents("gold", [
    {
      id: "g1",
      event_type: "buy",
      quantity_delta: 5,
      unit_price: 1_400_000,
      gross_amount: 7_000_000,
      fee_amount: 0,
      tax_amount: 0,
      net_amount: 7_000_000,
      event_date: "2026-02-01T05:00:00Z",
    },
    {
      id: "g-bad",
      event_type: "sell",
      quantity_delta: -6,
      unit_price: 1_500_000,
      gross_amount: 9_000_000,
      fee_amount: 0,
      tax_amount: 0,
      net_amount: 9_000_000,
      event_date: "2026-03-01T05:00:00Z",
    },
  ]);
  assert.ok(result.error);
});

test("deposit: interest estimation with PPh 20% + ARO rollover capitalization + close", () => {
  const est = estimateDepositInterest({
    principal: 50_000_000,
    annualRatePct: 5,
    taxRatePct: 20,
    startDate: "2026-01-01",
    maturityDate: "2027-01-01",
  });
  assert.equal(est.totalDays, 365);
  assert.equal(Math.round(est.grossTotal), 2_500_000);
  assert.equal(Math.round(est.taxTotal), 500_000);
  assert.equal(Math.round(est.netTotal), 2_000_000);

  const rolloverReplay = replayAssetEvents("deposit", [
    {
      id: "d1",
      event_type: "buy",
      quantity_delta: 1,
      unit_price: 50_000_000,
      gross_amount: 50_000_000,
      fee_amount: 0,
      tax_amount: 0,
      net_amount: 50_000_000,
      event_date: "2026-01-01T05:00:00Z",
    },
    {
      id: "d2",
      event_type: "rollover",
      skip_cash_impact: true,
      quantity_delta: 0,
      unit_price: 0,
      gross_amount: 2_500_000,
      fee_amount: 0,
      tax_amount: 500_000,
      net_amount: 2_000_000,
      event_date: "2027-01-01T05:00:00Z",
      metadata: {
        newStartDate: "2027-01-01",
        newMaturityDate: "2028-01-01",
        newInterestRate: 5.25,
      },
    },
  ]);

  assert.equal(rolloverReplay.error, null);
  assert.equal(rolloverReplay.principal_amount, 52_000_000);
  assert.equal(rolloverReplay.cost_basis, 52_000_000);
  assert.equal(rolloverReplay.total_passive_income, 2_000_000);
  assert.equal(rolloverReplay.latestRollover?.maturity_date, "2028-01-01");
});

test("bond: coupon calculation with PPh 10% and secondary market partial sell", () => {
  const coupon = estimateBondCoupon({
    faceValue: 12_000_000,
    couponRatePct: 6,
    taxRatePct: 10,
    payoutFrequency: "monthly",
  });
  assert.equal(coupon.periodsPerYear, 12);
  assert.equal(Math.round(coupon.grossPerPeriod), 60_000);
  assert.equal(Math.round(coupon.taxPerPeriod), 6_000);
  assert.equal(Math.round(coupon.netPerPeriod), 54_000);

  const replay = replayAssetEvents("bond", [
    {
      id: "b1",
      event_type: "buy",
      quantity_delta: 10_000_000,
      unit_price: 98,
      gross_amount: 9_800_000,
      fee_amount: 0,
      tax_amount: 0,
      net_amount: 9_800_000,
      event_date: "2026-01-05T05:00:00Z",
    },
    {
      id: "b2",
      event_type: "income",
      quantity_delta: 0,
      unit_price: 0,
      gross_amount: 50_000,
      fee_amount: 0,
      tax_amount: 5_000,
      net_amount: 45_000,
      event_date: "2026-02-15T05:00:00Z",
    },
    {
      id: "b3",
      event_type: "sell",
      quantity_delta: -5_000_000,
      unit_price: 101,
      gross_amount: 5_050_000,
      fee_amount: 0,
      tax_amount: 0,
      net_amount: 5_050_000,
      event_date: "2026-03-15T05:00:00Z",
    },
  ]);

  assert.equal(replay.error, null);
  assert.equal(replay.principal_amount, 5_000_000);
  assert.equal(replay.cost_basis, 4_900_000);
  assert.equal(replay.total_realized_pnl, 150_000);
  assert.equal(replay.total_passive_income, 45_000);
});

test("gold spot valuation converts USD/oz to IDR/gram and supports manual fallback", () => {
  const perGramIdr = computeGoldPricePerGram(
    2650,
    "IDR",
    (amount, from, to) => (from === "USD" && to === "IDR" ? amount * 16_000 : null),
  );
  assert.ok(perGramIdr);
  const expected = (2650 / TROY_OUNCE_IN_GRAMS) * 16_000;
  assert.ok(Math.abs(perGramIdr - expected) < 0.01);

  const val = computeAssetValuation(
    {
      asset_class: "gold",
      currency: "IDR",
      quantity: 10,
      cost_basis: 12_000_000,
      valuation_mode: "spot_auto",
      current_unit_price: 1_300_000,
      current_value: 13_000_000,
      price_updated_at: "2026-12-01T00:00:00Z",
      principal_amount: null,
    },
    {
      spotGoldUsdPerOz: 2650,
      spotGoldFetchedAt: "2026-12-26T00:00:00Z",
      convertCurrency: (amount, from, to) =>
        from === "USD" && to === "IDR" ? amount * 16_000 : null,
    },
  );
  assert.equal(val.valuationSource, "spot_auto");
  assert.ok(Math.abs(val.marketValueNative - expected * 10) < 1);
});

test("other asset: partial liquidation + revalue + date helpers", () => {
  const replay = replayAssetEvents("other", [
    {
      id: "o1",
      event_type: "buy",
      quantity_delta: 1,
      unit_price: 100_000_000,
      gross_amount: 100_000_000,
      fee_amount: 0,
      tax_amount: 0,
      net_amount: 100_000_000,
      event_date: "2026-01-01T05:00:00Z",
    },
    {
      id: "o2",
      event_type: "revalue",
      quantity_delta: 0,
      unit_price: 0,
      gross_amount: 120_000_000,
      fee_amount: 0,
      tax_amount: 0,
      net_amount: 0,
      event_date: "2026-06-01T05:00:00Z",
    },
    {
      id: "o3",
      event_type: "sell",
      quantity_delta: -0.5,
      unit_price: 65_000_000,
      gross_amount: 65_000_000,
      fee_amount: 0,
      tax_amount: 0,
      net_amount: 65_000_000,
      event_date: "2026-09-01T05:00:00Z",
      metadata: { sellFraction: 0.5 },
    },
  ]);

  assert.equal(replay.error, null);
  assert.equal(replay.cost_basis, 50_000_000);
  assert.equal(replay.current_value, 60_000_000);
  assert.equal(replay.total_realized_pnl, 15_000_000);

  assert.equal(addMonthsToIsoDate("2026-01-31", 1), "2026-02-28");
  assert.equal(isManualPriceStale("2026-11-01T00:00:00Z", "2026-12-26", 30), true);
  assert.equal(getMaturityDaysLeft("2027-01-05", "2026-12-26"), 10);
});

test("replay derives valuation_mode (bond manual revalue, gold default)", () => {
  const bond = replayAssetEvents("bond", [
    { id: "b1", event_type: "buy", quantity_delta: 1000000, unit_price: 100, gross_amount: 1000000, fee_amount: 0, tax_amount: 0, net_amount: 1000000, event_date: "2026-01-01T00:00:00Z" },
    { id: "b2", event_type: "revalue", quantity_delta: 0, unit_price: 102.5, gross_amount: 0, fee_amount: 0, tax_amount: 0, net_amount: 0, event_date: "2026-06-01T00:00:00Z" },
  ]);
  assert.equal(bond.error, null);
  assert.equal(bond.valuation_mode, "manual_unit");
  assert.equal(bond.current_unit_price, 102.5);

  const gold = replayAssetEvents("gold", [
    { id: "g1", event_type: "buy", quantity_delta: 2, unit_price: 1000000, gross_amount: 2000000, fee_amount: 0, tax_amount: 0, net_amount: 2000000, event_date: "2026-01-01T00:00:00Z" },
  ], { valuationMode: "spot_auto" });
  assert.equal(gold.error, null);
  assert.equal(gold.valuation_mode, "spot_auto");
});

test("bond buy at 105% values at market (not par) and 98% does not show fake gain", () => {
  const at105 = replayAssetEvents("bond", [
    { id: "b1", event_type: "buy", quantity_delta: 100_000_000, unit_price: 105, gross_amount: 105_000_000, fee_amount: 0, tax_amount: 0, net_amount: 105_000_000, event_date: "2026-01-01T00:00:00Z" },
  ]);
  assert.equal(at105.error, null);
  assert.equal(at105.valuation_mode, "manual_unit");
  assert.equal(at105.current_unit_price, 105);
  assert.equal(at105.current_value, 105_000_000); // 100M par * 105%
  assert.equal(at105.principal_amount, 100_000_000);

  const at98 = replayAssetEvents("bond", [
    { id: "b2", event_type: "buy", quantity_delta: 100_000_000, unit_price: 98, gross_amount: 98_000_000, fee_amount: 0, tax_amount: 0, net_amount: 98_000_000, event_date: "2026-01-01T00:00:00Z" },
  ]);
  assert.equal(at98.error, null);
  assert.equal(at98.valuation_mode, "manual_unit");
  assert.equal(at98.current_value, 98_000_000); // 100M par * 98%
});

test("bond explicit par mode keeps par valuation despite market price", () => {
  const par = replayAssetEvents("bond", [
    { id: "b1", event_type: "buy", quantity_delta: 100_000_000, unit_price: 98, gross_amount: 98_000_000, fee_amount: 0, tax_amount: 0, net_amount: 98_000_000, event_date: "2026-01-01T00:00:00Z" },
  ], { valuationMode: "par_value" });
  assert.equal(par.error, null);
  assert.equal(par.valuation_mode, "par_value");
  assert.equal(par.current_value, 100_000_000); // explicit par
});

test("bond revalue to 102.5 then stays market-priced (not snapped to par)", () => {
  const r = replayAssetEvents("bond", [
    { id: "b1", event_type: "buy", quantity_delta: 100_000_000, unit_price: 100, gross_amount: 100_000_000, fee_amount: 0, tax_amount: 0, net_amount: 100_000_000, event_date: "2026-01-01T00:00:00Z" },
    { id: "b2", event_type: "revalue", quantity_delta: 0, unit_price: 102.5, gross_amount: 0, fee_amount: 0, tax_amount: 0, net_amount: 0, event_date: "2026-06-01T00:00:00Z" },
  ]);
  assert.equal(r.error, null);
  assert.equal(r.valuation_mode, "manual_unit");
  assert.equal(r.current_unit_price, 102.5);
  assert.ok(Math.abs(r.current_value - 102_500_000) < 0.01);
  // A subsequent buy after revalue keeps the revalued market price.
  const r2 = replayAssetEvents("bond", [
    { id: "b1", event_type: "buy", quantity_delta: 100_000_000, unit_price: 100, gross_amount: 100_000_000, fee_amount: 0, tax_amount: 0, net_amount: 100_000_000, event_date: "2026-01-01T00:00:00Z" },
    { id: "b2", event_type: "revalue", quantity_delta: 0, unit_price: 102.5, gross_amount: 0, fee_amount: 0, tax_amount: 0, net_amount: 0, event_date: "2026-06-01T00:00:00Z" },
    { id: "b3", event_type: "buy", quantity_delta: 50_000_000, unit_price: 101, gross_amount: 50_500_000, fee_amount: 0, tax_amount: 0, net_amount: 50_500_000, event_date: "2026-07-01T00:00:00Z" },
  ]);
  assert.equal(r2.valuation_mode, "manual_unit");
  assert.equal(r2.current_unit_price, 102.5);
  assert.ok(Math.abs(r2.current_value - 150_000_000 * (102.5 / 100)) < 0.01);
});

test("other: create with currentValue != gross is preserved via revalue seed (replay)", () => {
  const r = replayAssetEvents("other", [
    { id: "o1", event_type: "buy", quantity_delta: 1, unit_price: 10_000_000, gross_amount: 10_000_000, fee_amount: 0, tax_amount: 0, net_amount: 10_000_000, event_date: "2026-01-01T00:00:00Z" },
    { id: "o2", event_type: "revalue", quantity_delta: 0, unit_price: 0, gross_amount: 12_000_000, fee_amount: 0, tax_amount: 0, net_amount: 0, event_date: "2026-01-01T00:00:00Z", metadata: { seed: "create_current_value" } },
  ]);
  assert.equal(r.error, null);
  assert.equal(r.cost_basis, 10_000_000);
  assert.equal(r.current_value, 12_000_000);
});

test("other: buy fee capitalized into cost basis", () => {
  const r = replayAssetEvents("other", [
    { id: "o1", event_type: "buy", quantity_delta: 1, unit_price: 10_000_000, gross_amount: 10_000_000, fee_amount: 200_000, tax_amount: 0, net_amount: 10_200_000, event_date: "2026-01-01T00:00:00Z" },
  ]);
  assert.equal(r.error, null);
  assert.equal(r.cost_basis, 10_200_000);
  assert.equal(r.current_value, 10_200_000);
});

test("other: edited sell 50% -> 25% uses quantity_delta (not stale metadata)", () => {
  const r = replayAssetEvents("other", [
    { id: "o1", event_type: "buy", quantity_delta: 1, unit_price: 100_000_000, gross_amount: 100_000_000, fee_amount: 0, tax_amount: 0, net_amount: 100_000_000, event_date: "2026-01-01T00:00:00Z" },
    { id: "o2", event_type: "sell", quantity_delta: -0.25, unit_price: 30_000_000, gross_amount: 30_000_000, fee_amount: 0, tax_amount: 0, net_amount: 30_000_000, event_date: "2026-06-01T00:00:00Z", metadata: { sellFraction: 0.5 } },
  ]);
  assert.equal(r.error, null);
  assert.equal(r.cost_basis, 75_000_000);
  assert.equal(r.current_value, 75_000_000);
  assert.equal(r.total_realized_pnl, 5_000_000); // 30M - 25M
  assert.equal(r.status, "active");
});

test("deposit interest respects asOfDate mid-tenor", () => {
  const mid = estimateDepositInterest({
    principal: 100_000_000,
    annualRatePct: 6,
    taxRatePct: 20,
    startDate: "2026-01-01",
    maturityDate: "2027-01-01",
    asOfDate: "2026-07-01",
  });
  assert.equal(mid.totalDays, 365);
  assert.equal(mid.elapsedDays, 181);
  assert.ok(mid.netAccruedToDate < mid.netTotal);
  assert.ok(mid.netAccruedToDate > 0);
  const expectedGrossAccrued = 100_000_000 * 0.06 * (181 / 365);
  assert.ok(Math.abs(mid.netAccruedToDate - expectedGrossAccrued * 0.8) < 1);
});

test("bond at-maturity coupon uses full tenor (5 years)", () => {
  const c = estimateBondCoupon({
    faceValue: 100_000_000,
    couponRatePct: 6,
    taxRatePct: 10,
    payoutFrequency: "at_maturity",
    startDate: "2026-01-01",
    maturityDate: "2031-01-01",
  });
  assert.equal(c.periodsPerYear, 1);
  assert.ok(c.grossPerPeriod > 29_000_000);
  assert.ok(c.grossPerPeriod < 31_000_000);
  assert.ok(Math.abs(c.netPerPeriod - c.grossPerPeriod * 0.9) < 1);
  assert.equal(c.totalGrossCoupon, c.grossPerPeriod);
});

test("guards: rollover non-deposit rejected, revalue deposit rejected, income gold rejected", () => {
  const rolloverBond = replayAssetEvents("bond", [
    { id: "b1", event_type: "buy", quantity_delta: 1_000_000, unit_price: 100, gross_amount: 1_000_000, fee_amount: 0, tax_amount: 0, net_amount: 1_000_000, event_date: "2026-01-01T00:00:00Z" },
    { id: "b2", event_type: "rollover", quantity_delta: 0, unit_price: 0, gross_amount: 0, fee_amount: 0, tax_amount: 0, net_amount: 50_000, event_date: "2027-01-01T00:00:00Z" },
  ]);
  assert.ok(rolloverBond.error);
  assert.match(rolloverBond.error || "", /Rollover/);

  const revalueDeposit = replayAssetEvents("deposit", [
    { id: "d1", event_type: "buy", quantity_delta: 1, unit_price: 50_000_000, gross_amount: 50_000_000, fee_amount: 0, tax_amount: 0, net_amount: 50_000_000, event_date: "2026-01-01T00:00:00Z" },
    { id: "d2", event_type: "revalue", quantity_delta: 0, unit_price: 1, gross_amount: 60_000_000, fee_amount: 0, tax_amount: 0, net_amount: 0, event_date: "2026-06-01T00:00:00Z" },
  ]);
  assert.ok(revalueDeposit.error);
  assert.match(revalueDeposit.error || "", /Revaluasi/);

  const incomeGold = replayAssetEvents("gold", [
    { id: "g1", event_type: "buy", quantity_delta: 1, unit_price: 1_000_000, gross_amount: 1_000_000, fee_amount: 0, tax_amount: 0, net_amount: 1_000_000, event_date: "2026-01-01T00:00:00Z" },
    { id: "g2", event_type: "income", quantity_delta: 0, unit_price: 0, gross_amount: 50_000, fee_amount: 0, tax_amount: 0, net_amount: 50_000, event_date: "2026-02-01T00:00:00Z" },
  ]);
  assert.ok(incomeGold.error);
  assert.match(incomeGold.error || "", /emas/i);
});

test("deposit buy fee capitalized into cost basis but principal stays face amount", () => {
  const r = replayAssetEvents("deposit", [
    { id: "d1", event_type: "buy", quantity_delta: 1, unit_price: 100_000_000, gross_amount: 100_000_000, fee_amount: 50_000, tax_amount: 0, net_amount: 100_050_000, event_date: "2026-01-01T00:00:00Z" },
  ]);
  assert.equal(r.error, null);
  assert.equal(r.principal_amount, 100_000_000);
  assert.equal(r.cost_basis, 100_050_000);
  assert.equal(r.current_value, 100_000_000);
});

test("tax 0% is preserved (not treated as missing)", () => {
  const dep = estimateDepositInterest({
    principal: 10_000_000,
    annualRatePct: 5,
    taxRatePct: 0,
    startDate: "2026-01-01",
    maturityDate: "2027-01-01",
  });
  assert.equal(Math.round(dep.taxTotal), 0);
  assert.equal(Math.round(dep.netTotal), Math.round(dep.grossTotal));

  const coupon = estimateBondCoupon({
    faceValue: 10_000_000,
    couponRatePct: 6,
    taxRatePct: 0,
    payoutFrequency: "monthly",
  });
  assert.equal(coupon.taxPerPeriod, 0);
  assert.equal(coupon.netPerPeriod, coupon.grossPerPeriod);
});
