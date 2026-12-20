import test from "node:test";
import assert from "node:assert/strict";
import {
  buildGoalDeleteSnapshot,
  buildTransactionDeleteSnapshot,
  ENTITY_SNAPSHOT_VERSION,
  GOAL_DELETE_SNAPSHOT_MAX_DEPOSITS,
  isEntityDeleteSnapshot,
  readEntitySnapshot,
  readGoalDeleteSnapshot,
} from "../src/lib/pocky/ai/entity-snapshots.ts";

const GOAL = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const OTHER_ACCOUNT = "22222222-2222-4222-8222-222222222222";
const CATEGORY = "33333333-3333-4333-8333-333333333333";

/** Unique uuid-shaped ids for deposits and their ledger rows. */
function rowId(index) {
  return `${index.toString(16).padStart(8, "0")}-1111-4111-8111-111111111111`;
}

function goal(overrides = {}) {
  return {
    id: GOAL,
    name: "Motor",
    target_amount: 1000,
    current_amount: 300,
    currency: "IDR",
    target_date: "2027-01-01",
    category_id: null,
    icon: "Target",
    status: "in_progress",
    notes: null,
    challenge_config: null,
    challenge_preset: null,
    challenge_start_date: null,
    paused_at: null,
    ...overrides,
  };
}

function deposit(index, overrides = {}) {
  return {
    id: rowId(index),
    type: "deposit",
    amount: 100,
    currency: "IDR",
    deposit_date: "2026-01-01",
    account_id: ACCOUNT,
    notes: null,
    created_at: "2026-01-01T10:00:00+00:00",
    ...overrides,
  };
}

/** The ledger row recordGoalDeposit's transaction counterpart would snapshot to. */
function ledgerTx({ index, type = "expense", amount, accountId = ACCOUNT, tags = [], items = null, splits }) {
  return buildTransactionDeleteSnapshot(
    {
      id: rowId(index),
      type,
      amount,
      currency: "IDR",
      account_id: accountId,
      category_id: CATEGORY,
      transaction_date: "2026-01-01T05:00:00+00:00",
      description: "Alokasi Tabungan: Motor",
      tags,
      items,
    },
    splits ?? [{ account_id: accountId, amount, sort_order: 0 }],
  );
}

function validInput() {
  return {
    goal: goal(),
    deposits: [
      deposit(1, { amount: 100 }),
      deposit(2, {
        amount: 250,
        deposit_date: "2026-02-01",
        notes: "bonus",
        created_at: "2026-02-01T10:00:00+00:00",
      }),
      deposit(3, {
        type: "withdraw",
        amount: 50,
        deposit_date: "2026-03-01",
        created_at: "2026-03-01T10:00:00+00:00",
      }),
    ],
    transactions: [
      ledgerTx({ index: 1, amount: 100 }),
      ledgerTx({ index: 2, amount: 250 }),
      ledgerTx({ index: 3, type: "income", amount: 50 }),
    ],
  };
}

function build({ goal: goalRow, deposits, transactions } = validInput()) {
  return buildGoalDeleteSnapshot(goalRow, deposits, transactions);
}

test("goal delete snapshot round-trips and keeps only the replay fields", () => {
  const { goal: goalRow, deposits, transactions } = validInput();
  const snapshot = build({ goal: { ...goalRow, user_id: "evil" }, deposits, transactions });
  assert.ok(snapshot);
  assert.equal(snapshot.version, ENTITY_SNAPSHOT_VERSION);
  assert.equal(snapshot.module, "goalDelete");
  assert.equal(snapshot.id, GOAL);
  assert.equal(snapshot.name, "Motor");
  assert.equal(snapshot.targetAmount, 1000);
  assert.equal(snapshot.currentAmount, 300);
  assert.equal(snapshot.restore, null);
  assert.equal("user_id" in snapshot, false);
  assert.equal("userId" in snapshot, false);
  // Deposits are stored in replay order, each paired with a ledger snapshot.
  assert.deepEqual(
    snapshot.deposits.map((entry) => entry.amount),
    [100, 250, 50],
  );
  assert.equal(snapshot.deposits[2].type, "withdraw");
  assert.equal(snapshot.transactions.length, 3);
  assert.deepEqual(readGoalDeleteSnapshot(snapshot), snapshot);
});

test("goal delete snapshot dispatches as a delete receipt", () => {
  const snapshot = build();
  assert.ok(snapshot);
  const dispatched = readEntitySnapshot(snapshot);
  assert.ok(dispatched);
  assert.equal(dispatched.module, "goalDelete");
  assert.equal(isEntityDeleteSnapshot(dispatched), true);
});

test("goal delete snapshot accepts an empty goal and a completed one", () => {
  const empty = build({
    goal: goal({ current_amount: 0 }),
    deposits: [],
    transactions: [],
  });
  assert.ok(empty);

  const completed = build({
    goal: goal({ target_amount: 100, current_amount: 100, status: "completed" }),
    deposits: [deposit(1, { amount: 100 })],
    transactions: [ledgerTx({ index: 1, amount: 100 })],
  });
  assert.ok(completed);
  assert.deepEqual(readGoalDeleteSnapshot(completed), completed);
});

test("goal delete snapshot refuses challenge and paused goals", () => {
  const { deposits, transactions } = validInput();
  assert.equal(
    build({
      goal: goal({ challenge_config: { frequency: "weekly", startAmount: 1, stepAmount: 1, periods: 2 } }),
      deposits,
      transactions,
    }),
    null,
  );
  assert.equal(
    build({ goal: goal({ challenge_preset: "weekly52Up" }), deposits, transactions }),
    null,
  );
  assert.equal(
    build({ goal: goal({ paused_at: "2026-01-01T00:00:00+00:00" }), deposits, transactions }),
    null,
  );
  assert.equal(
    build({ goal: goal({ status: "paused" }), deposits, transactions }),
    null,
  );
  assert.equal(
    build({ goal: goal({ status: "completed" }), deposits, transactions }),
    null,
    "completed status does not match a goal that ends below target",
  );
});

test("goal delete snapshot refuses deposits the replay cap would reject", () => {
  // A second deposit beyond the remaining target.
  assert.equal(
    build({
      goal: goal({ target_amount: 1000, current_amount: 1050 }),
      deposits: [deposit(1, { amount: 100 }), deposit(2, { amount: 950 })],
      transactions: [
        ledgerTx({ index: 1, amount: 100 }),
        ledgerTx({ index: 2, amount: 950 }),
      ],
    }),
    null,
  );
  // A withdrawal larger than what the goal holds at that point.
  assert.equal(
    build({
      goal: goal({ target_amount: 1000, current_amount: 0 }),
      deposits: [deposit(1, { type: "withdraw", amount: 100 })],
      transactions: [ledgerTx({ index: 1, type: "income", amount: 100 })],
    }),
    null,
  );
  // The stored amount must equal the replay result.
  assert.equal(
    build({
      goal: goal({ target_amount: 1000, current_amount: 99 }),
      deposits: [deposit(1, { amount: 100 })],
      transactions: [ledgerTx({ index: 1, amount: 100 })],
    }),
    null,
  );
});

test("goal delete snapshot replays same-day entries in their recorded order", () => {
  const entries = [
    deposit(1, {
      amount: 100,
      deposit_date: "2026-01-01",
      created_at: "2026-01-01T12:00:00+00:00",
    }),
    deposit(2, {
      type: "withdraw",
      amount: 40,
      deposit_date: "2026-01-01",
      created_at: "2026-01-01T13:00:00+00:00",
    }),
    deposit(3, {
      amount: 20,
      deposit_date: "2026-01-01",
      created_at: "2026-01-01T14:00:00+00:00",
    }),
  ];
  // Input deliberately shuffled: the snapshot sorts by date then created_at.
  const snapshot = build({
    goal: goal({ target_amount: 1000, current_amount: 80 }),
    deposits: [entries[2], entries[0], entries[1]],
    transactions: [
      ledgerTx({ index: 1, amount: 100 }),
      ledgerTx({ index: 2, type: "income", amount: 40 }),
      ledgerTx({ index: 3, amount: 20 }),
    ],
  });
  assert.ok(snapshot);
  assert.deepEqual(
    snapshot.deposits.map((entry) => entry.id),
    [rowId(1), rowId(2), rowId(3)],
  );
  assert.deepEqual(readGoalDeleteSnapshot(snapshot), snapshot);
});

test("goal delete snapshot refuses untrustworthy deposit rows", () => {
  const buildWith = (deposits) =>
    build({ goal: goal({ current_amount: 100 }), deposits, transactions: [ledgerTx({ index: 1, amount: 100 })] });
  assert.equal(buildWith([deposit(1, { account_id: null })]), null);
  assert.equal(buildWith([deposit(1, { currency: "USD" })]), null);
  assert.equal(buildWith([deposit(1, { amount: 0 })]), null);
  assert.equal(buildWith([deposit(1, { amount: 100.005 })]), null);
  assert.equal(buildWith([deposit(1, { deposit_date: "01/2026" })]), null);
  assert.equal(buildWith([deposit(1, { type: "transfer" })]), null);
  assert.equal(buildWith([deposit(1, { created_at: null })]), null);
  assert.equal(buildWith([deposit(1, { notes: "" })]), null);
  assert.equal(buildWith([deposit(1, { notes: "x".repeat(256) })]), null);
  // Duplicate ids would make the replay ambiguous.
  assert.equal(
    buildWith([deposit(1), deposit(1, { amount: 0.5 })]),
    null,
  );
});

test("goal delete snapshot refuses ledger rows it cannot reproduce", () => {
  const { deposits } = validInput();
  // Missing one transaction.
  assert.equal(
    build({
      deposits,
      transactions: [ledgerTx({ index: 1, amount: 100 }), ledgerTx({ index: 2, amount: 250 })],
    }),
    null,
  );
  // Amount does not match its deposit.
  assert.equal(
    build({
      deposits,
      transactions: [
        ledgerTx({ index: 1, amount: 100 }),
        ledgerTx({ index: 2, amount: 200 }),
        ledgerTx({ index: 3, type: "income", amount: 50 }),
      ],
    }),
    null,
  );
  // Tags / items / split legs are lost by recordGoalDeposit.
  assert.equal(
    build({
      deposits: [deposit(1, { amount: 100 })],
      transactions: [ledgerTx({ index: 1, amount: 100, tags: ["savings"] })],
    }),
    null,
  );
  assert.equal(
    build({
      deposits: [deposit(1, { amount: 100 })],
      transactions: [ledgerTx({ index: 1, amount: 100, items: [{ name: "Setoran" }] })],
    }),
    null,
  );
  assert.equal(
    build({
      deposits: [deposit(1, { amount: 100 })],
      transactions: [
        ledgerTx({
          index: 1,
          amount: 100,
          splits: [
            { account_id: ACCOUNT, amount: 60, sort_order: 0 },
            { account_id: OTHER_ACCOUNT, amount: 40, sort_order: 1 },
          ],
        }),
      ],
    }),
    null,
  );
});

test("goal delete snapshot is capped", () => {
  const deposits = Array.from({ length: GOAL_DELETE_SNAPSHOT_MAX_DEPOSITS + 1 }, (_, index) =>
    deposit(index + 1, { amount: 0.01 }),
  );
  assert.equal(
    build({
      goal: goal({ target_amount: 10, current_amount: 5.01 }),
      deposits,
      transactions: [],
    }),
    null,
  );
});

test("goal delete reader rejects tampered snapshots", () => {
  const snapshot = build();
  assert.ok(snapshot);

  for (const key of ["id", "name", "targetAmount", "targetDate", "currency", "currentAmount", "deposits", "transactions"]) {
    const tampered = { ...snapshot };
    delete tampered[key];
    assert.equal(readGoalDeleteSnapshot(tampered), null, `missing ${key}`);
  }
  // Unknown keys are refused (this receipt is edited again by Undo).
  assert.equal(readGoalDeleteSnapshot({ ...snapshot, user_id: "evil" }), null);
  assert.equal(readGoalDeleteSnapshot({ ...snapshot, version: 2 }), null);
  assert.equal(readGoalDeleteSnapshot({ ...snapshot, module: "budget" }), null);
  // A deposit entry cannot smuggle extra fields.
  assert.equal(
    readGoalDeleteSnapshot({
      ...snapshot,
      deposits: [{ ...snapshot.deposits[0], transactionId: "evil" }],
    }),
    null,
  );
  // Restore progress is exactly { goalId }.
  assert.equal(readGoalDeleteSnapshot({ ...snapshot, restore: { goalId: "x" } }), null);
  assert.equal(
    readGoalDeleteSnapshot({ ...snapshot, restore: { goalId: ACCOUNT, depositsDone: 1 } }),
    null,
  );
  assert.equal(readGoalDeleteSnapshot({ ...snapshot, restore: { goalId: ACCOUNT, extra: 1 } }), null);
});

test("goal delete restore progress round-trips", () => {
  const { goal: goalRow, deposits, transactions } = validInput();
  const snapshot = buildGoalDeleteSnapshot(goalRow, deposits, transactions, { goalId: ACCOUNT });
  assert.ok(snapshot);
  assert.deepEqual(snapshot.restore, { goalId: ACCOUNT });
  assert.deepEqual(readGoalDeleteSnapshot(snapshot), snapshot);
  // Null progress is still accepted.
  assert.equal(
    readGoalDeleteSnapshot({ ...snapshot, restore: null })?.restore,
    null,
  );
});
