import test from "node:test";
import assert from "node:assert/strict";
import {
  buildGoalDepositDeleteSnapshot,
  buildTransactionDeleteSnapshot,
  ENTITY_SNAPSHOT_VERSION,
  isEntityDeleteSnapshot,
  matchGoalDepositLedger,
  planGoalDepositRestore,
  readEntitySnapshot,
  readGoalDepositDeleteSnapshot,
} from "../src/lib/pocky/ai/entity-snapshots.ts";

const GOAL = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DEPOSIT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const OTHER_ACCOUNT = "22222222-2222-4222-8222-222222222222";
const CATEGORY = "33333333-3333-4333-8333-333333333333";
const LEDGER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const RESTORED = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

function goal(overrides = {}) {
  return {
    id: GOAL,
    name: "Motor",
    current_amount: 300,
    currency: "IDR",
    status: "in_progress",
    paused_at: null,
    ...overrides,
  };
}

function deposit(overrides = {}) {
  return {
    id: DEPOSIT,
    type: "deposit",
    amount: 100,
    currency: "IDR",
    deposit_date: "2026-01-01",
    account_id: ACCOUNT,
    notes: null,
    ...overrides,
  };
}

/** The ledger row recordGoalDeposit writes for a deposit. */
function ledgerRow(overrides = {}) {
  const type = overrides.type ?? "expense";
  return {
    id: LEDGER,
    type,
    amount: 100,
    currency: "IDR",
    account_id: ACCOUNT,
    category_id: CATEGORY,
    transaction_date: "2026-01-01T05:00:00+00:00",
    description: type === "expense" ? "Alokasi Tabungan: Motor" : "Penarikan Tabungan: Motor",
    tags: [],
    items: null,
    ...overrides,
  };
}

function ledgerSnapshot(overrides = {}) {
  const row = ledgerRow(overrides);
  return buildTransactionDeleteSnapshot(row, [
    { account_id: row.account_id, amount: row.amount, sort_order: 0 },
  ]);
}

function build({ goal: goalRow, deposit: depositRow, transaction } = {}) {
  return buildGoalDepositDeleteSnapshot(
    goalRow ?? goal(),
    depositRow ?? deposit(),
    transaction === undefined ? ledgerSnapshot() : transaction,
  );
}

test("goal deposit delete snapshot round-trips and keeps only the replay fields", () => {
  const snapshot = build();
  assert.ok(snapshot);
  assert.equal(snapshot.version, ENTITY_SNAPSHOT_VERSION);
  assert.equal(snapshot.module, "goalDepositDelete");
  assert.equal(snapshot.id, DEPOSIT);
  assert.equal(snapshot.goalId, GOAL);
  assert.equal(snapshot.goalName, "Motor");
  assert.equal(snapshot.goalCurrency, "IDR");
  assert.equal(snapshot.goalAmountBefore, 300);
  assert.equal(snapshot.type, "deposit");
  assert.equal(snapshot.amount, 100);
  assert.equal(snapshot.currency, "IDR");
  assert.equal(snapshot.depositDate, "2026-01-01");
  assert.equal(snapshot.accountId, ACCOUNT);
  assert.equal(snapshot.notes, null);
  assert.equal(snapshot.restore, null);
  assert.equal(snapshot.transaction.id, LEDGER);
  assert.equal("user_id" in snapshot, false);
  assert.equal("userId" in snapshot, false);
  assert.deepEqual(readGoalDepositDeleteSnapshot(snapshot), snapshot);
});

test("goal deposit delete snapshot dispatches as a delete receipt", () => {
  const snapshot = build();
  assert.ok(snapshot);
  const dispatched = readEntitySnapshot(snapshot);
  assert.ok(dispatched);
  assert.equal(dispatched.module, "goalDepositDelete");
  assert.equal(isEntityDeleteSnapshot(dispatched), true);
});

test("goal deposit delete snapshot handles notes and withdrawals", () => {
  const withNotes = build({
    deposit: deposit({ notes: "bonus" }),
    transaction: ledgerSnapshot({ description: "Alokasi Tabungan: Motor • bonus" }),
  });
  assert.ok(withNotes);
  assert.equal(withNotes.notes, "bonus");

  // A withdrawal writes an income row and may leave the goal above target.
  const withdraw = build({
    goal: goal({ current_amount: 50 }),
    deposit: deposit({ type: "withdraw", amount: 40 }),
    transaction: ledgerSnapshot({
      type: "income",
      amount: 40,
      description: "Penarikan Tabungan: Motor",
    }),
  });
  assert.ok(withdraw);
  assert.equal(withdraw.type, "withdraw");
});

test("goal deposit delete snapshot accepts the legacy ledger description", () => {
  const snapshot = build({
    transaction: ledgerSnapshot({ description: "Alokasi Tabungan: Motor" }),
  });
  assert.ok(snapshot);
});

test("goal deposit delete snapshot refuses un-replayable deposits", () => {
  // Paused goals reject deposits in recordGoalDeposit.
  assert.equal(build({ goal: goal({ status: "paused" }) }), null);
  assert.equal(build({ goal: goal({ paused_at: "2026-01-01T00:00:00+00:00" }) }), null);
  // A deposit larger than the goal holds would be clamped by the delete.
  assert.equal(build({ goal: goal({ current_amount: 50 }) }), null);
  // Untrustworthy deposit fields.
  assert.equal(build({ deposit: deposit({ account_id: null }) }), null);
  assert.equal(build({ deposit: deposit({ currency: "USD" }) }), null);
  assert.equal(build({ deposit: deposit({ amount: 0 }) }), null);
  assert.equal(build({ deposit: deposit({ amount: 100.005 }) }), null);
  assert.equal(build({ deposit: deposit({ deposit_date: "01/2026" }) }), null);
  assert.equal(build({ deposit: deposit({ type: "transfer" }) }), null);
  assert.equal(build({ deposit: deposit({ notes: "" }) }), null);
  assert.equal(build({ deposit: deposit({ notes: "x".repeat(256) }) }), null);
  assert.equal(build({ deposit: deposit({ id: "not-a-uuid" }) }), null);
  // Untrustworthy goal fields.
  assert.equal(build({ goal: goal({ name: "   " }) }), null);
  assert.equal(build({ goal: goal({ name: "x".repeat(256) }) }), null);
  assert.equal(build({ goal: goal({ currency: null }) }), null);
  assert.equal(build({ goal: goal({ current_amount: -1 }) }), null);
});

test("goal deposit delete snapshot refuses a ledger row it cannot reproduce", () => {
  // Missing linked transaction.
  assert.equal(buildGoalDepositDeleteSnapshot(goal(), deposit(), null), null);
  assert.equal(buildGoalDepositDeleteSnapshot(goal(), deposit(), undefined), null);
  // Tags / items / split legs are lost by recordGoalDeposit.
  assert.equal(build({ transaction: ledgerSnapshot({ tags: ["savings"] }) }), null);
  assert.equal(build({ transaction: ledgerSnapshot({ items: [{ name: "Setoran" }] }) }), null);
  assert.equal(
    build({
      transaction: buildTransactionDeleteSnapshot(ledgerRow(), [
        { account_id: ACCOUNT, amount: 60, sort_order: 0 },
        { account_id: OTHER_ACCOUNT, amount: 40, sort_order: 1 },
      ]),
    }),
    null,
  );
  // The ledger row must be the one this deposit wrote.
  assert.equal(build({ transaction: ledgerSnapshot({ amount: 200 }) }), null);
  assert.equal(build({ transaction: ledgerSnapshot({ account_id: OTHER_ACCOUNT }) }), null);
  assert.equal(build({ transaction: ledgerSnapshot({ type: "income" }) }), null);
  assert.equal(build({ transaction: ledgerSnapshot({ currency: "USD" }) }), null);
  assert.equal(build({ transaction: ledgerSnapshot({ description: "Makan siang" }) }), null);
});

test("matchGoalDepositLedger resolves exactly one ledger row", () => {
  const row = ledgerRow();
  assert.equal(matchGoalDepositLedger(goal(), deposit(), [row])?.id, LEDGER);
  // Two identical rows are ambiguous: never pick one.
  assert.equal(
    matchGoalDepositLedger(goal(), deposit(), [row, { ...row, id: RESTORED }]),
    null,
  );
  // Zero matches.
  assert.equal(matchGoalDepositLedger(goal(), deposit(), []), null);
  // Any field that differs breaks the link.
  assert.equal(
    matchGoalDepositLedger(goal(), deposit(), [{ ...row, account_id: OTHER_ACCOUNT }]),
    null,
  );
  assert.equal(matchGoalDepositLedger(goal(), deposit(), [{ ...row, amount: 101 }]), null);
  assert.equal(matchGoalDepositLedger(goal(), deposit(), [{ ...row, type: "income" }]), null);
  assert.equal(matchGoalDepositLedger(goal(), deposit(), [{ ...row, currency: "USD" }]), null);
  assert.equal(matchGoalDepositLedger(goal(), deposit(), [{ ...row, description: "x" }]), null);
  // A different goal id does not own a row tagged with this goal's Ref.
  assert.equal(
    matchGoalDepositLedger({ id: RESTORED, name: "Motor" }, deposit(), [
      { ...row, description: `Alokasi Tabungan: Motor [Ref:goal-${GOAL}]` },
    ]),
    null,
  );
  // Notes are part of the description shape.
  assert.equal(matchGoalDepositLedger(goal(), deposit({ notes: "bonus" }), [row]), null);
  assert.equal(
    matchGoalDepositLedger(goal(), deposit({ notes: "bonus" }), [
      { ...row, description: "Alokasi Tabungan: Motor • bonus [Ref:goal-" + GOAL + "]" },
    ])?.id,
    LEDGER,
  );
});

test("goal deposit delete reader rejects tampered snapshots", () => {
  const snapshot = build();
  assert.ok(snapshot);

  for (const key of [
    "id",
    "goalId",
    "goalName",
    "goalCurrency",
    "goalAmountBefore",
    "type",
    "amount",
    "currency",
    "depositDate",
    "accountId",
    "notes",
    "transaction",
  ]) {
    const tampered = { ...snapshot };
    delete tampered[key];
    assert.equal(readGoalDepositDeleteSnapshot(tampered), null, `missing ${key}`);
  }
  // Unknown keys are refused (this receipt is edited again by Undo).
  assert.equal(readGoalDepositDeleteSnapshot({ ...snapshot, user_id: "evil" }), null);
  assert.equal(readGoalDepositDeleteSnapshot({ ...snapshot, version: 2 }), null);
  assert.equal(readGoalDepositDeleteSnapshot({ ...snapshot, module: "goalDelete" }), null);
  // Values are revalidated by the builder, not trusted.
  assert.equal(readGoalDepositDeleteSnapshot({ ...snapshot, amount: 101 }), null);
  assert.equal(readGoalDepositDeleteSnapshot({ ...snapshot, goalAmountBefore: 50 }), null);
  // Restore progress is exactly { depositId }.
  assert.equal(readGoalDepositDeleteSnapshot({ ...snapshot, restore: { depositId: "x" } }), null);
  assert.equal(
    readGoalDepositDeleteSnapshot({ ...snapshot, restore: { depositId: RESTORED, extra: 1 } }),
    null,
  );
  assert.deepEqual(
    readGoalDepositDeleteSnapshot({ ...snapshot, restore: { depositId: RESTORED } })?.restore,
    { depositId: RESTORED },
  );
});

function restoreRow(overrides = {}) {
  return {
    id: RESTORED,
    type: "deposit",
    amount: 100,
    currency: "IDR",
    deposit_date: "2026-01-01",
    account_id: ACCOUNT,
    notes: null,
    ...overrides,
  };
}

test("planGoalDepositRestore replays only from the post-delete amount", () => {
  const snapshot = build();
  assert.ok(snapshot);
  // Goal still at 300 - 100: the replay has not run yet.
  assert.deepEqual(planGoalDepositRestore(snapshot, 200, []), { state: "replay" });
  // Any other amount means the goal changed by hand: refuse.
  assert.deepEqual(planGoalDepositRestore(snapshot, 250, []), { state: "changed" });
  assert.deepEqual(
    planGoalDepositRestore(snapshot, 200, [restoreRow({ amount: 50 })]),
    { state: "replay" },
  );
});

test("planGoalDepositRestore recognizes a replay whose progress write was lost", () => {
  const snapshot = build();
  assert.ok(snapshot);
  // Goal already back at 300 and exactly one matching entry: done, never again.
  assert.deepEqual(planGoalDepositRestore(snapshot, 300, [restoreRow()]), {
    state: "done",
    depositId: RESTORED,
  });
  // No matching entry (or several) cannot be attributed: refuse.
  assert.deepEqual(planGoalDepositRestore(snapshot, 300, []), { state: "changed" });
  assert.deepEqual(
    planGoalDepositRestore(snapshot, 300, [restoreRow(), restoreRow({ id: DEPOSIT })]),
    { state: "changed" },
  );
  assert.deepEqual(
    planGoalDepositRestore(snapshot, 300, [restoreRow({ notes: "other" })]),
    { state: "changed" },
  );
});

test("planGoalDepositRestore follows stored progress on retry", () => {
  const snapshot = { ...build(), restore: { depositId: RESTORED } };
  assert.ok(snapshot);
  // Progress row exists and the goal is back: already done.
  assert.deepEqual(planGoalDepositRestore(snapshot, 300, [restoreRow()]), {
    state: "done",
    depositId: RESTORED,
  });
  // Progress row exists but the goal moved: refuse instead of double-counting.
  assert.deepEqual(planGoalDepositRestore(snapshot, 200, [restoreRow()]), { state: "changed" });
  // Progress row was deleted again and the goal is back at the post-delete
  // amount: replay is safe again.
  assert.deepEqual(planGoalDepositRestore(snapshot, 200, []), { state: "replay" });
  // Progress row was deleted but the goal still holds the amount: ambiguous.
  assert.deepEqual(planGoalDepositRestore(snapshot, 300, []), { state: "changed" });
  // A progress row with different fields is not the entry we replayed.
  assert.deepEqual(
    planGoalDepositRestore(snapshot, 300, [restoreRow({ amount: 50 })]),
    { state: "changed" },
  );
});

test("planGoalDepositRestore uses the withdrawal direction", () => {
  const snapshot = build({
    goal: goal({ current_amount: 50 }),
    deposit: deposit({ type: "withdraw", amount: 40 }),
    transaction: ledgerSnapshot({
      type: "income",
      amount: 40,
      description: "Penarikan Tabungan: Motor",
    }),
  });
  assert.ok(snapshot);
  // The delete increased the goal to 90: Undo must replay the withdrawal.
  assert.deepEqual(planGoalDepositRestore(snapshot, 90, []), { state: "replay" });
  // Back at 50 with the re-created withdrawal: done.
  assert.deepEqual(
    planGoalDepositRestore(
      snapshot,
      50,
      [restoreRow({ type: "withdraw", amount: 40 })],
    ),
    { state: "done", depositId: RESTORED },
  );
});
