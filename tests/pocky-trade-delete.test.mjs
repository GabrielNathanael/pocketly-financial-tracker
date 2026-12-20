import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCryptoTradeDeleteSnapshot,
  buildEtfTradeDeleteSnapshot,
  buildStockTradeDeleteSnapshot,
  buildTransactionDeleteSnapshot,
  ENTITY_SNAPSHOT_VERSION,
  isEntityDeleteSnapshot,
  readEntitySnapshot,
  readTradeDeleteSnapshot,
} from "../src/lib/pocky/ai/entity-snapshots.ts";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const OTHER_ACCOUNT = "22222222-2222-4222-8222-222222222222";
const HOLDING = "33333333-3333-4333-8333-333333333333";
const TRADE = "44444444-4444-4444-8444-444444444444";
const FEE_TX = "55555555-5555-4555-8555-555555555555";
const NEW_FEE_TX = "66666666-6666-4666-8666-666666666666";
const CATEGORY = "77777777-7777-4777-8777-777777777777";

function feeSnapshot(overrides = {}) {
  const accountId = overrides.account_id ?? ACCOUNT;
  return buildTransactionDeleteSnapshot(
    {
      id: FEE_TX,
      type: "expense",
      amount: 5000,
      currency: "IDR",
      account_id: ACCOUNT,
      category_id: CATEGORY,
      transaction_date: "2026-03-02T05:00:00+00:00",
      description: "Bea Materai Transaksi Saham (RDN)",
      tags: [],
      items: null,
      ...overrides,
    },
    [{ account_id: accountId, amount: 5000, sort_order: 0 }],
  );
}

const FEE = feeSnapshot();

// ---------------------------------------------------------------------------
// Stock
// ---------------------------------------------------------------------------

function stockTrade(overrides = {}) {
  return {
    id: TRADE,
    account_id: ACCOUNT,
    holding_id: null,
    ticker: "BBCA",
    currency: "IDR",
    type: "sell",
    net_amount: 20000,
    buy_cost: 15000,
    realized_pnl: 5000,
    lots: 1,
    shares: 100,
    price_per_share: 200,
    stamp_duty: 5000,
    notes: "jual sebagian",
    trade_date: "2026-03-02T05:00:00+00:00",
    created_at: "2026-03-02T05:00:01+00:00",
    ...overrides,
  };
}

function stockHolding(overrides = {}) {
  return {
    id: HOLDING,
    account_id: ACCOUNT,
    ticker: "BBCA",
    currency: "IDR",
    lots: 2,
    total_shares: 200,
    total_cost: 30000,
    avg_buy_price: 150,
    notes: null,
    created_at: "2026-01-01T00:00:00+00:00",
    updated_at: "2026-03-01T00:00:00+00:00",
    ...overrides,
  };
}

function buildStock(overrides = {}) {
  return buildStockTradeDeleteSnapshot({
    trade: overrides.trade ?? stockTrade(),
    holding: overrides.holding === undefined ? stockHolding() : overrides.holding,
    account: overrides.account ?? { id: ACCOUNT, current_balance: 125000 },
    feeTransaction: overrides.fee === undefined ? FEE : overrides.fee,
    restoreValue: overrides.restore,
  });
}

test("stock sell snapshot round-trips with the holding, account and fee", () => {
  const snapshot = buildStock();
  assert.ok(snapshot);
  assert.equal(snapshot.version, ENTITY_SNAPSHOT_VERSION);
  assert.equal(snapshot.module, "stockTradeDelete");
  assert.equal(snapshot.id, TRADE);
  assert.equal(snapshot.trade.type, "sell");
  assert.equal(snapshot.trade.netAmount, 20000);
  assert.equal(snapshot.trade.stampDuty, 5000);
  // Raw instants survive unchanged (no re-anchoring).
  assert.equal(snapshot.trade.tradeDate, "2026-03-02T05:00:00+00:00");
  assert.equal(snapshot.holding?.totalCost, 30000);
  assert.equal(snapshot.account.balanceBefore, 125000);
  assert.equal(snapshot.feeTransaction?.id, FEE_TX);
  assert.equal(snapshot.restore, null);
  assert.deepEqual(readTradeDeleteSnapshot(snapshot), snapshot);

  const dispatched = readEntitySnapshot(snapshot);
  assert.ok(dispatched);
  assert.equal(dispatched.module, "stockTradeDelete");
  assert.equal(isEntityDeleteSnapshot(dispatched), true);
});

test("trade snapshot refuses buys and missing essentials", () => {
  // Only sells restore exactly; a buy delete has no receipt.
  assert.equal(buildStock({ trade: stockTrade({ type: "buy" }) }), null);
  assert.equal(buildStock({ trade: stockTrade({ ticker: "" }) }), null);
  assert.equal(buildStock({ trade: stockTrade({ net_amount: 0 }) }), null);
  assert.equal(buildStock({ trade: stockTrade({ currency: "RUPIAH" }) }), null);
  assert.equal(buildStock({ trade: stockTrade({ trade_date: null }) }), null);
  assert.equal(buildStock({ account: { id: null, current_balance: 1 } }), null);
  assert.equal(buildStock({ account: { id: ACCOUNT, current_balance: null } }), null);
});

test("trade snapshot refuses a holding that does not belong to the trade", () => {
  assert.equal(buildStock({ holding: stockHolding({ account_id: OTHER_ACCOUNT }) }), null);
  assert.equal(buildStock({ holding: stockHolding({ ticker: "BBRI" }) }), null);
  // A trade holding link must be part of the snapshot.
  assert.equal(
    buildStock({ trade: stockTrade({ holding_id: HOLDING }), holding: null }),
    null,
  );
  // ... and must point at the captured holding.
  assert.equal(
    buildStock({
      trade: stockTrade({ holding_id: "88888888-8888-4888-8888-888888888888" }),
      holding: stockHolding(),
    }),
    null,
  );
  // No holding at all is valid (the position was closed by the sell).
  assert.ok(buildStock({ holding: null }));
});

test("trade snapshot refuses a fee transaction it cannot replay", () => {
  // Wrong account: restoring it would debit another account.
  assert.equal(
    buildStock({ fee: feeSnapshot({ account_id: OTHER_ACCOUNT }) }),
    null,
  );
  // Not an expense.
  assert.equal(buildStock({ fee: feeSnapshot({ type: "income" }) }), null);
  // A malformed fee snapshot is refused, never partially kept.
  assert.equal(buildStock({ fee: { id: FEE_TX } }), null);
  // No fee transaction is valid.
  const snapshot = buildStock({ fee: null });
  assert.ok(snapshot);
  assert.equal(snapshot.feeTransaction, null);
});

test("trade snapshot caps oversized text", () => {
  assert.ok(buildStock());
  assert.equal(buildStock({ trade: stockTrade({ notes: "x".repeat(2001) }) }), null);
  assert.equal(buildStock({ trade: stockTrade({ ticker: "A".repeat(41) }) }), null);
});

test("trade restore progress is validated against the fee snapshot", () => {
  const snapshot = buildStock({ restore: { feeTransactionId: NEW_FEE_TX } });
  assert.ok(snapshot);
  assert.deepEqual(snapshot.restore, { feeTransactionId: NEW_FEE_TX });
  assert.deepEqual(readTradeDeleteSnapshot(snapshot), snapshot);
  // Progress without a fee to restore is tampering.
  assert.equal(buildStock({ fee: null, restore: { feeTransactionId: NEW_FEE_TX } }), null);
  // Wrong key, non-uuid value, extra key.
  assert.equal(buildStock({ restore: { transactionId: NEW_FEE_TX } }), null);
  assert.equal(buildStock({ restore: { feeTransactionId: "nope" } }), null);
  assert.equal(
    buildStock({ restore: { feeTransactionId: NEW_FEE_TX, extra: true } }),
    null,
  );
});

test("stock snapshot reader rejects tampered receipts", () => {
  const snapshot = buildStock();
  assert.ok(snapshot);
  assert.equal(readTradeDeleteSnapshot({ ...snapshot, extra: 1 }), null);
  assert.equal(readTradeDeleteSnapshot({ ...snapshot, version: 2 }), null);
  assert.equal(readTradeDeleteSnapshot({ ...snapshot, module: "cryptoTradeDelete" }), null);
  // Smuggled auth column inside the trade or the holding row.
  assert.equal(
    readTradeDeleteSnapshot({ ...snapshot, trade: { ...snapshot.trade, user_id: "evil" } }),
    null,
  );
  assert.equal(
    readTradeDeleteSnapshot({
      ...snapshot,
      holding: { ...snapshot.holding, user_id: "evil" },
    }),
    null,
  );
  // Missing required key.
  const withoutNotes = Object.fromEntries(
    Object.entries(snapshot.trade).filter(([key]) => key !== "notes"),
  );
  assert.equal(readTradeDeleteSnapshot({ ...snapshot, trade: withoutNotes }), null);
  // The top-level id is derived from the trade row.
  assert.equal(
    readTradeDeleteSnapshot({
      ...snapshot,
      id: "88888888-8888-4888-8888-888888888888",
    }),
    null,
  );
  // A tampered holding value is revalidated by the builder.
  assert.equal(
    readTradeDeleteSnapshot({
      ...snapshot,
      holding: { ...snapshot.holding, totalCost: -1 },
    }),
    null,
  );
});

// ---------------------------------------------------------------------------
// Crypto
// ---------------------------------------------------------------------------

function cryptoTrade(overrides = {}) {
  return {
    id: TRADE,
    account_id: ACCOUNT,
    holding_id: HOLDING,
    symbol: "ETH",
    type: "sell",
    currency: "IDR",
    quantity: 1,
    requested_amount: 30000,
    gross_amount: 30000,
    fee_amount: 2000,
    fee_currency: "IDR",
    price_per_unit: 30000,
    cost_basis: 20000,
    realized_pnl: 8000,
    notes: null,
    trade_date: "2026-03-02T05:00:00+00:00",
    created_at: "2026-03-02T05:00:01+00:00",
    ...overrides,
  };
}

function cryptoHolding(overrides = {}) {
  return {
    id: HOLDING,
    account_id: ACCOUNT,
    symbol: "ETH",
    name: "Ethereum",
    quantity: 2,
    cost_basis: 40000,
    average_buy_price: 20000,
    price_currency: "IDR",
    notes: null,
    created_at: "2026-01-01T00:00:00+00:00",
    updated_at: "2026-03-01T00:00:00+00:00",
    ...overrides,
  };
}

function buildCrypto(overrides = {}) {
  return buildCryptoTradeDeleteSnapshot({
    trade: overrides.trade ?? cryptoTrade(),
    holding: overrides.holding === undefined ? cryptoHolding() : overrides.holding,
    account: overrides.account ?? { id: ACCOUNT, current_balance: 100000 },
    feeTransaction: overrides.fee === undefined ? FEE : overrides.fee,
    restoreValue: overrides.restore,
  });
}

test("crypto sell snapshot round-trips and keeps its own fields", () => {
  const snapshot = buildCrypto();
  assert.ok(snapshot);
  assert.equal(snapshot.module, "cryptoTradeDelete");
  assert.equal(snapshot.trade.requestedAmount, 30000);
  assert.equal(snapshot.trade.feeCurrency, "IDR");
  assert.equal(snapshot.holding?.averageBuyPrice, 20000);
  assert.deepEqual(readTradeDeleteSnapshot(snapshot), snapshot);
  assert.equal(readEntitySnapshot(snapshot)?.module, "cryptoTradeDelete");
  // A holding with a different symbol is refused.
  assert.equal(buildCrypto({ holding: cryptoHolding({ symbol: "BTC" }) }), null);
  // A trade holding link without its holding row is refused.
  assert.equal(buildCrypto({ holding: null }), null);
});

// ---------------------------------------------------------------------------
// ETF
// ---------------------------------------------------------------------------

function etfTrade(overrides = {}) {
  return {
    id: TRADE,
    account_id: ACCOUNT,
    ticker: "VOO",
    currency: "IDR",
    type: "sell",
    quantity: 2,
    price_per_unit: 5000,
    gross_amount: 10000,
    fee_amount: 100,
    buy_cost: 8000,
    realized_pnl: 1900,
    notes: null,
    trade_date: "2026-03-02T05:00:00+00:00",
    created_at: "2026-03-02T05:00:01+00:00",
    ...overrides,
  };
}

function etfHolding(overrides = {}) {
  return {
    id: HOLDING,
    account_id: ACCOUNT,
    ticker: "VOO",
    currency: "IDR",
    quantity: 5,
    total_cost: 50000,
    avg_buy_price: 10000,
    broker_name: "Broker",
    notes: null,
    created_at: "2026-01-01T00:00:00+00:00",
    updated_at: "2026-03-01T00:00:00+00:00",
    ...overrides,
  };
}

function buildEtf(overrides = {}) {
  return buildEtfTradeDeleteSnapshot({
    trade: overrides.trade ?? etfTrade(),
    holding: overrides.holding === undefined ? etfHolding() : overrides.holding,
    account: overrides.account ?? { id: ACCOUNT, current_balance: 50000 },
    feeTransaction: overrides.fee === undefined ? FEE : overrides.fee,
    restoreValue: overrides.restore,
  });
}

test("ETF sell snapshot round-trips and rejects a foreign holding", () => {
  const snapshot = buildEtf();
  assert.ok(snapshot);
  assert.equal(snapshot.module, "etfTradeDelete");
  assert.equal(snapshot.trade.grossAmount, 10000);
  assert.equal(snapshot.holding?.brokerName, "Broker");
  assert.deepEqual(readTradeDeleteSnapshot(snapshot), snapshot);
  assert.equal(readEntitySnapshot(snapshot)?.module, "etfTradeDelete");
  assert.equal(buildEtf({ holding: etfHolding({ ticker: "QQQ" }) }), null);
  assert.equal(buildEtf({ holding: etfHolding({ account_id: OTHER_ACCOUNT }) }), null);
  // The ETF trade has no holding link column, so a holding may stand alone.
  assert.ok(buildEtf({ holding: null }));
});

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

test("the generic readers ignore unrelated modules and shapes", () => {
  assert.equal(readTradeDeleteSnapshot({ version: 1, module: "stockTradeDelete" }), null);
  assert.equal(readTradeDeleteSnapshot(null), null);
  assert.equal(readTradeDeleteSnapshot([]), null);
  assert.equal(readEntitySnapshot({ version: 1, module: "tradeDelete" }), null);
});
