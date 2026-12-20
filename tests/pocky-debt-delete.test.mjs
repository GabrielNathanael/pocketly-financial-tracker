import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDebtDeleteSnapshot,
  buildDebtPaymentDeleteSnapshot,
  buildTransactionDeleteSnapshot,
  DEBT_SNAPSHOT_MAX_ALLOCATIONS,
  DEBT_SNAPSHOT_MAX_INSTALLMENTS,
  DEBT_SNAPSHOT_MAX_PAYMENTS,
  DEBT_SNAPSHOT_MAX_TRANSACTIONS,
  ENTITY_SNAPSHOT_VERSION,
  isEntityDeleteSnapshot,
  readDebtDeleteSnapshot,
  readDebtPaymentDeleteSnapshot,
  readEntitySnapshot,
} from "../src/lib/pocky/ai/entity-snapshots.ts";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const CATEGORY = "33333333-3333-4333-8333-333333333333";
const DEBT = "d0000000-0000-4000-8000-000000000001";
const OTHER_DEBT = "d0000000-0000-4000-8000-000000000002";
const I1 = "10000000-0000-4000-8000-000000000001";
const I2 = "10000000-0000-4000-8000-000000000002";
const P1 = "20000000-0000-4000-8000-000000000001";
const P2 = "20000000-0000-4000-8000-000000000002";
const A1 = "30000000-0000-4000-8000-000000000001";
const A2 = "30000000-0000-4000-8000-000000000002";
const A3 = "30000000-0000-4000-8000-000000000003";
const T1 = "40000000-0000-4000-8000-000000000001";
const T2 = "40000000-0000-4000-8000-000000000002";
const NEW_T1 = "50000000-0000-4000-8000-000000000001";

function debt(overrides = {}) {
  return {
    id: DEBT,
    type: "debt",
    counterparty_name: "Budi",
    initial_amount: 1000,
    remaining_amount: 450,
    currency: "IDR",
    status: "active",
    due_date: "2027-01-15",
    notes: "pinjaman motor",
    created_at: "2026-01-02T03:04:05.123456+00:00",
    start_date: "2026-01-02",
    interest_rate_percent: 12,
    upfront_fee_amount: 0,
    written_off_amount: 0,
    schedule_frequency: "monthly",
    schedule_interval_count: 1,
    schedule_interval_unit: "month",
    planned_payment_amount: 485,
    ...overrides,
  };
}

function installment(overrides = {}) {
  return {
    id: I1,
    debt_id: DEBT,
    sequence: 1,
    due_date: "2026-02-01",
    principal_amount: 600,
    interest_amount: 60,
    fee_amount: 0,
    paid_principal_amount: 300,
    paid_interest_amount: 30,
    paid_fee_amount: 0,
    written_off_principal_amount: 0,
    written_off_interest_amount: 0,
    written_off_fee_amount: 0,
    currency: "IDR",
    created_at: "2026-01-02T03:04:05+00:00",
    updated_at: "2026-03-01T00:00:00+00:00",
    ...overrides,
  };
}

const INSTALLMENTS = [
  installment(),
  installment({
    id: I2,
    sequence: 2,
    due_date: "2026-03-01",
    principal_amount: 400,
    interest_amount: 40,
    fee_amount: 10,
    paid_principal_amount: 250,
    paid_interest_amount: 25,
    paid_fee_amount: 5,
  }),
];

function payment(overrides = {}) {
  return {
    id: P1,
    debt_id: DEBT,
    amount: 440,
    payment_date: "2026-03-02",
    currency: "IDR",
    amount_base: null,
    exchange_rate_used: null,
    exchange_rate_as_of: null,
    linked_transaction_id: T1,
    created_at: "2026-03-02T10:00:00.654321+00:00",
    ...overrides,
  };
}

const PAYMENTS = [
  payment(),
  payment({
    id: P2,
    amount: 170,
    payment_date: "2026-03-10",
    linked_transaction_id: null,
  }),
];

function allocation(overrides = {}) {
  return {
    id: A1,
    payment_id: P1,
    installment_id: I1,
    debt_id: DEBT,
    principal_amount: 300,
    interest_amount: 30,
    fee_amount: 0,
    created_at: "2026-03-02T10:00:00+00:00",
    ...overrides,
  };
}

const ALLOCATIONS = [
  allocation(),
  allocation({ id: A2, installment_id: I2, principal_amount: 100, interest_amount: 10 }),
  allocation({
    id: A3,
    payment_id: P2,
    installment_id: I2,
    principal_amount: 150,
    interest_amount: 15,
    fee_amount: 5,
    created_at: "2026-03-10T10:00:00+00:00",
  }),
];

function ledgerTx({ id, type, amount, description, date = "2026-03-02T05:00:00+00:00" }) {
  return buildTransactionDeleteSnapshot(
    {
      id,
      type,
      amount,
      currency: "IDR",
      account_id: ACCOUNT,
      category_id: CATEGORY,
      transaction_date: date,
      description,
      tags: [],
      items: null,
    },
    [{ account_id: ACCOUNT, amount, sort_order: 0 }],
  );
}

const T1_SNAPSHOT = ledgerTx({
  id: T1,
  type: "expense",
  amount: 440,
  description: "Pembayaran Cicilan Utang ke Budi",
});
const T2_SNAPSHOT = ledgerTx({
  id: T2,
  type: "income",
  amount: 1000,
  description: `Pencairan Utang dari Budi [Ref:debt-${DEBT}]`,
  date: "2026-01-02T03:04:05+00:00",
});

function buildDebt(overrides = {}) {
  return buildDebtDeleteSnapshot(
    overrides.debt ?? debt(),
    overrides.installments ?? INSTALLMENTS,
    overrides.payments ?? PAYMENTS,
    overrides.allocations ?? ALLOCATIONS,
    overrides.transactions ?? [T1_SNAPSHOT, T2_SNAPSHOT],
    overrides.restore,
  );
}

function buildPayment(overrides = {}) {
  return buildDebtPaymentDeleteSnapshot({
    debt: overrides.debt ?? debt(),
    payment: overrides.payment ?? payment(),
    allocations: overrides.allocations ?? ALLOCATIONS.filter((row) => row.payment_id === P1),
    installments: overrides.installments ?? INSTALLMENTS,
    allAllocations: overrides.allAllocations ?? ALLOCATIONS,
    transaction: overrides.transaction === undefined ? T1_SNAPSHOT : overrides.transaction,
    restoreValue: overrides.restore,
  });
}

// ---------------------------------------------------------------------------
// Debt delete
// ---------------------------------------------------------------------------

test("debt delete snapshot round-trips and keeps every restore field", () => {
  const snapshot = buildDebt({ debt: debt({ user_id: "evil" }) });
  assert.ok(snapshot);
  assert.equal(snapshot.version, ENTITY_SNAPSHOT_VERSION);
  assert.equal(snapshot.module, "debtDelete");
  assert.equal(snapshot.id, DEBT);
  assert.equal(snapshot.restore, null);
  assert.equal("user_id" in snapshot.debt, false);
  assert.equal("user_id" in snapshot.installments[0], false);
  assert.equal("user_id" in snapshot.allocations[0], false);
  // Timestamps keep their raw instant (microseconds included).
  assert.equal(snapshot.debt.createdAt, "2026-01-02T03:04:05.123456+00:00");
  assert.equal(snapshot.payments[0].createdAt, "2026-03-02T10:00:00.654321+00:00");
  assert.equal(snapshot.installments.length, 2);
  assert.equal(snapshot.payments.length, 2);
  assert.equal(snapshot.allocations.length, 3);
  assert.equal(snapshot.transactions.length, 2);
  assert.deepEqual(readDebtDeleteSnapshot(snapshot), snapshot);

  const dispatched = readEntitySnapshot(snapshot);
  assert.ok(dispatched);
  assert.equal(dispatched.module, "debtDelete");
  assert.equal(isEntityDeleteSnapshot(dispatched), true);
});

test("debt delete snapshot refuses an inconsistent debt", () => {
  assert.ok(buildDebt());
  // remaining no longer matches initial - allocated - written off
  assert.equal(buildDebt({ debt: debt({ remaining_amount: 451 }) }), null);
  // status no longer matches the leftover sums
  assert.equal(buildDebt({ debt: debt({ status: "paid" }) }), null);
  // written_off_amount must equal the installments' written-off principal
  assert.equal(buildDebt({ debt: debt({ written_off_amount: 1 }) }), null);
  // paid_* must equal the allocation sums
  const tampered = INSTALLMENTS.map((row, index) =>
    index === 0 ? { ...row, paid_principal_amount: 301 } : row,
  );
  assert.equal(buildDebt({ installments: tampered }), null);
});

test("debt delete snapshot accepts a cancelled debt and a settled one", () => {
  assert.ok(buildDebt({ debt: debt({ status: "cancelled" }) }));
  // A fully settled debt: every installment paid off by allocations.
  const settled = [
    installment({
      principal_amount: 300,
      interest_amount: 30,
      paid_principal_amount: 300,
      paid_interest_amount: 30,
    }),
  ];
  assert.ok(
    buildDebt({
      debt: debt({ initial_amount: 300, remaining_amount: 0, status: "paid" }),
      installments: settled,
      payments: [payment({ amount: 330 })],
      allocations: [allocation({ installment_id: I1 })],
      transactions: [T1_SNAPSHOT],
    }),
  );
});

test("debt delete snapshot refuses rows that do not belong together", () => {
  // installment of another debt
  assert.equal(
    buildDebt({ installments: [installment({ debt_id: OTHER_DEBT })] }),
    null,
  );
  // payment of another debt
  assert.equal(buildDebt({ payments: [payment({ debt_id: OTHER_DEBT })] }), null);
  // allocation references an unknown payment
  assert.equal(
    buildDebt({
      allocations: [allocation({ payment_id: "99999999-9999-4999-8999-999999999999" })],
    }),
    null,
  );
  // allocation references an unknown installment
  assert.equal(
    buildDebt({
      allocations: [allocation({ installment_id: "99999999-9999-4999-8999-999999999999" })],
    }),
    null,
  );
  // duplicate sequence numbers
  assert.equal(
    buildDebt({ installments: [installment(), installment({ id: I2 })] }),
    null,
  );
  // a linked payment whose ledger row was not snapshotted
  assert.equal(
    buildDebt({ transactions: [T2_SNAPSHOT] }),
    null,
  );
});

test("debt delete snapshot enforces its caps", () => {
  const many = (length) => new Array(length).fill({});
  assert.equal(
    buildDebt({ installments: many(DEBT_SNAPSHOT_MAX_INSTALLMENTS + 1) }),
    null,
  );
  assert.equal(buildDebt({ payments: many(DEBT_SNAPSHOT_MAX_PAYMENTS + 1) }), null);
  assert.equal(
    buildDebt({ allocations: many(DEBT_SNAPSHOT_MAX_ALLOCATIONS + 1) }),
    null,
  );
  assert.equal(
    buildDebt({ transactions: many(DEBT_SNAPSHOT_MAX_TRANSACTIONS + 1) }),
    null,
  );
});

test("debt delete restore progress is validated against the transaction ids", () => {
  const snapshot = buildDebt({
    restore: { transactionIds: { [T1]: NEW_T1 } },
  });
  assert.ok(snapshot);
  assert.deepEqual(snapshot.restore, { transactionIds: { [T1]: NEW_T1 } });
  assert.deepEqual(readDebtDeleteSnapshot(snapshot), snapshot);
  // unknown old id, non-uuid new id, extra key
  assert.equal(buildDebt({ restore: { transactionIds: { [P1]: NEW_T1 } } }), null);
  assert.equal(buildDebt({ restore: { transactionIds: { [T1]: "nope" } } }), null);
  assert.equal(
    buildDebt({ restore: { transactionIds: { [T1]: NEW_T1 }, extra: true } }),
    null,
  );
});

test("debt delete snapshot reader rejects tampered receipts", () => {
  const snapshot = buildDebt();
  assert.ok(snapshot);
  assert.equal(readDebtDeleteSnapshot({ ...snapshot, extra: 1 }), null);
  assert.equal(readDebtDeleteSnapshot({ ...snapshot, version: 2 }), null);
  assert.equal(readDebtDeleteSnapshot({ ...snapshot, module: "goalDelete" }), null);
  // smuggled auth column inside the debt row
  assert.equal(
    readDebtDeleteSnapshot({ ...snapshot, debt: { ...snapshot.debt, user_id: USER } }),
    null,
  );
  // a tampered derived column is rejected by the builder again
  assert.equal(
    readDebtDeleteSnapshot({
      ...snapshot,
      debt: { ...snapshot.debt, remainingAmount: 451 },
    }),
    null,
  );
  // a missing required key
  const withoutTransactions = Object.fromEntries(
    Object.entries(snapshot).filter(([key]) => key !== "transactions"),
  );
  assert.equal(readDebtDeleteSnapshot(withoutTransactions), null);
});

// ---------------------------------------------------------------------------
// Debt payment delete
// ---------------------------------------------------------------------------

test("debt payment delete snapshot round-trips the touched rows", () => {
  const snapshot = buildPayment();
  assert.ok(snapshot);
  assert.equal(snapshot.module, "debtPaymentDelete");
  assert.equal(snapshot.id, P1);
  assert.equal(snapshot.debtId, DEBT);
  assert.equal(snapshot.restore, null);
  // Only the installments this payment touched are stored, with their paid columns.
  assert.deepEqual(
    snapshot.installments.map((row) => row.id),
    [I1, I2],
  );
  assert.equal(snapshot.installments[0].paidPrincipalAmount, 300);
  assert.equal(snapshot.debt.remainingAmount, 450);
  assert.equal(snapshot.debt.status, "active");
  assert.equal(snapshot.transaction?.id, T1);
  assert.deepEqual(readDebtPaymentDeleteSnapshot(snapshot), snapshot);
});

test("debt payment delete snapshot accepts a payment without ledger row", () => {
  const snapshot = buildPayment({
    payment: payment({ id: P2, linked_transaction_id: null }),
    allocations: [ALLOCATIONS[2]],
    transaction: null,
  });
  assert.ok(snapshot);
  assert.equal(snapshot.transaction, null);
  assert.deepEqual(readDebtPaymentDeleteSnapshot(snapshot), snapshot);
});

test("debt payment delete snapshot refuses a mismatched ledger row", () => {
  // the stored transaction is not the payment's linked row
  assert.equal(buildPayment({ transaction: T2_SNAPSHOT }), null);
  // a linked payment without its transaction
  assert.equal(buildPayment({ transaction: null }), null);
  // a transaction passed for an unlinked payment
  assert.equal(
    buildPayment({ payment: payment({ id: P2, linked_transaction_id: null }), transaction: T1_SNAPSHOT }),
    null,
  );
});

test("debt payment delete snapshot refuses incomplete allocations", () => {
  // the receipt must carry exactly the payment's allocations
  assert.equal(buildPayment({ allocations: [ALLOCATIONS[0]] }), null);
  // allocations of another payment are not this payment's
  assert.equal(buildPayment({ allocations: [ALLOCATIONS[2]] }), null);
});

test("debt payment delete snapshot refuses an inconsistent debt", () => {
  assert.equal(buildPayment({ debt: debt({ remaining_amount: 451 }) }), null);
  assert.equal(buildPayment({ debt: debt({ status: "paid" }) }), null);
});

test("debt payment restore progress is validated", () => {
  const snapshot = buildPayment({ restore: { transactionId: NEW_T1 } });
  assert.ok(snapshot);
  assert.deepEqual(snapshot.restore, { transactionId: NEW_T1 });
  assert.deepEqual(readDebtPaymentDeleteSnapshot(snapshot), snapshot);
  assert.equal(buildPayment({ restore: { transactionId: "nope" } }), null);
  assert.equal(buildPayment({ restore: { transactionId: NEW_T1, extra: 1 } }), null);
  // progress without a ledger row is tampering
  assert.equal(
    buildPayment({
      payment: payment({ id: P2, linked_transaction_id: null }),
      transaction: null,
      restore: { transactionId: NEW_T1 },
    }),
    null,
  );
});

test("debt payment delete snapshot reader rejects tampered receipts", () => {
  const snapshot = buildPayment();
  assert.ok(snapshot);
  assert.equal(readDebtPaymentDeleteSnapshot({ ...snapshot, extra: 1 }), null);
  assert.equal(readDebtPaymentDeleteSnapshot({ ...snapshot, version: 2 }), null);
  assert.equal(
    readDebtPaymentDeleteSnapshot({
      ...snapshot,
      debt: { ...snapshot.debt, user_id: USER },
    }),
    null,
  );
  assert.equal(
    readDebtPaymentDeleteSnapshot({
      ...snapshot,
      payment: { ...snapshot.payment, linkedTransactionId: T2 },
    }),
    null,
  );
  // paid columns below this payment's own contribution are impossible
  assert.equal(
    readDebtPaymentDeleteSnapshot({
      ...snapshot,
      installments: snapshot.installments.map((row) =>
        row.id === I1 ? { ...row, paidPrincipalAmount: 1 } : row,
      ),
    }),
    null,
  );
  const withoutTransaction = Object.fromEntries(
    Object.entries(snapshot).filter(([key]) => key !== "transaction"),
  );
  assert.equal(readDebtPaymentDeleteSnapshot(withoutTransaction), null);
});
