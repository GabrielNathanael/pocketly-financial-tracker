import test from "node:test";
import assert from "node:assert/strict";
import {
  goalUpdateBlockedReason,
  parseAccountUpdateValues,
  parseCategoryUpdateValues,
  parseDebtUpdateValues,
  parseGoalUpdateValues,
} from "../src/lib/pocky/ai/entity-updates.ts";
import {
  buildAccountUpdateSnapshot,
  buildCategoryUpdateSnapshot,
  buildDebtUpdateSnapshot,
  buildGoalUpdateSnapshot,
  readAccountUpdateSnapshot,
  readCategoryUpdateSnapshot,
  readDebtUpdateSnapshot,
  readEntitySnapshot,
  readGoalUpdateSnapshot,
} from "../src/lib/pocky/ai/entity-snapshots.ts";

const ROW_ID = "11111111-1111-4111-8111-111111111111";

// ---------------------------------------------------------------------------
// Account update parsing
// ---------------------------------------------------------------------------

test("an account rename reads the connector value", () => {
  assert.deepEqual(parseAccountUpdateValues("BCA jadi Bank Baru"), {
    targetText: "BCA",
    name: "Bank Baru",
  });
  assert.deepEqual(parseAccountUpdateValues("BCA nama Bank Baru"), {
    targetText: "BCA",
    name: "Bank Baru",
  });
});

test("a labeled account type or icon is parsed", () => {
  assert.deepEqual(parseAccountUpdateValues("BCA tipe cash"), {
    targetText: "BCA",
    type: "cash",
  });
  assert.deepEqual(parseAccountUpdateValues("BCA ikon Wallet"), {
    targetText: "BCA",
    icon: "Wallet",
  });
});

test("an account command with nothing to change returns no draft", () => {
  // A bare "jadi cash" could be a rename to Cash or a type change: never guess.
  assert.equal(parseAccountUpdateValues("BCA jadi cash"), null);
  assert.equal(parseAccountUpdateValues("BCA tipe crypto"), null);
  // No marker at all: the normal chat answers.
  assert.equal(parseAccountUpdateValues("BCA"), null);
  assert.equal(parseAccountUpdateValues(""), null);
  // Over-long names are refused before the action would reject them.
  assert.equal(parseAccountUpdateValues(`BCA jadi ${"x".repeat(51)}`), null);
});

// ---------------------------------------------------------------------------
// Category update parsing
// ---------------------------------------------------------------------------

test("a category rename or icon change is parsed", () => {
  assert.deepEqual(parseCategoryUpdateValues("Kopi jadi Kopi Pagi"), {
    targetText: "Kopi",
    name: "Kopi Pagi",
  });
  assert.deepEqual(parseCategoryUpdateValues("Kopi ikon Coffee"), {
    targetText: "Kopi",
    icon: "Coffee",
  });
});

test("a category type change is refused (not editable through Pocky)", () => {
  assert.equal(parseCategoryUpdateValues("Kopi jadi income"), null);
  assert.equal(parseCategoryUpdateValues("Kopi jadi pengeluaran"), null);
});

// ---------------------------------------------------------------------------
// Goal update parsing
// ---------------------------------------------------------------------------

test("a goal target is read by its amount shape", () => {
  assert.deepEqual(parseGoalUpdateValues("Motor jadi 10jt"), {
    targetText: "Motor",
    targetAmount: 10_000_000,
  });
  assert.deepEqual(parseGoalUpdateValues("Motor target Rp 5.000.000"), {
    targetText: "Motor",
    targetAmount: 5_000_000,
  });
});

test("a goal deadline is read only as an ISO date", () => {
  assert.deepEqual(parseGoalUpdateValues("Motor tanggal 2027-01-01"), {
    targetText: "Motor",
    targetDate: "2027-01-01",
  });
  assert.deepEqual(parseGoalUpdateValues("Motor jadi 2027-01-01"), {
    targetText: "Motor",
    targetDate: "2027-01-01",
  });
  assert.equal(parseGoalUpdateValues("Motor tanggal 01/02/2027"), null);
});

test("a text value stays a goal name, even with a number in it", () => {
  assert.deepEqual(parseGoalUpdateValues("Motor jadi Motor 2026"), {
    targetText: "Motor",
    name: "Motor 2026",
  });
});

test("conflicting values for one field return no draft", () => {
  assert.equal(parseGoalUpdateValues("Motor jadi 10jt target 20jt"), null);
});

test("a leading label word stays part of the goal target", () => {
  // "target" at index 0 cannot be the split point; the next marker wins.
  assert.deepEqual(parseGoalUpdateValues("target motor target 10jt"), {
    targetText: "target motor",
    targetAmount: 10_000_000,
  });
});

test("a goal command without a new value returns no draft", () => {
  assert.equal(parseGoalUpdateValues("Motor"), null);
  assert.equal(parseGoalUpdateValues(""), null);
});

// ---------------------------------------------------------------------------
// Debt update parsing
// ---------------------------------------------------------------------------

test("debt fields are parsed from their labels", () => {
  assert.deepEqual(parseDebtUpdateValues("Budi jatuh tempo 2027-01-01"), {
    targetText: "Budi",
    dueDate: "2027-01-01",
  });
  assert.deepEqual(parseDebtUpdateValues("Budi catatan perpanjangan"), {
    targetText: "Budi",
    notes: "perpanjangan",
  });
  assert.deepEqual(parseDebtUpdateValues("Budi jadi Andi"), {
    targetText: "Budi",
    counterpartyName: "Andi",
  });
});

test("a bare date after the debt connector is ambiguous", () => {
  assert.equal(parseDebtUpdateValues("Budi jadi 2027-01-01"), null);
  assert.equal(parseDebtUpdateValues("Budi"), null);
});

// ---------------------------------------------------------------------------
// Goal update guard
// ---------------------------------------------------------------------------

test("the goal guard only blocks target/deadline changes on unsafe goals", () => {
  assert.equal(
    goalUpdateBlockedReason({ status: "paused" }, { targetAmount: true }),
    "paused",
  );
  assert.equal(
    goalUpdateBlockedReason({ hasChallenge: true }, { targetDate: true }),
    "challenge",
  );
  // Name-only changes never touch the schedule.
  assert.equal(goalUpdateBlockedReason({ status: "paused" }, {}), null);
  assert.equal(goalUpdateBlockedReason({ status: "completed" }, { targetAmount: true }), null);
});

// ---------------------------------------------------------------------------
// Update snapshots
// ---------------------------------------------------------------------------

const ACCOUNT_ROW = {
  id: ROW_ID,
  name: "BCA",
  type: "bank",
  icon: "Wallet",
  currency: "idr",
  is_active: false,
  // Never part of the snapshot:
  user_id: "22222222-2222-4222-8222-222222222222",
};

test("account snapshot keeps only the update whitelist", () => {
  const snapshot = buildAccountUpdateSnapshot(ACCOUNT_ROW);
  assert.ok(snapshot);
  assert.deepEqual(Object.keys(snapshot).sort(), [
    "currency",
    "icon",
    "id",
    "isActive",
    "module",
    "name",
    "type",
    "version",
  ]);
  assert.equal(snapshot.currency, "IDR");
  assert.equal(snapshot.isActive, false);
  assert.deepEqual(readAccountUpdateSnapshot(JSON.parse(JSON.stringify(snapshot))), snapshot);
});

test("account snapshot rejects a row updateAccount could not restore", () => {
  assert.equal(buildAccountUpdateSnapshot({ ...ACCOUNT_ROW, id: "x" }), null);
  assert.equal(buildAccountUpdateSnapshot({ ...ACCOUNT_ROW, type: "crypto" }), null);
  assert.equal(buildAccountUpdateSnapshot({ ...ACCOUNT_ROW, currency: "RUPIAH" }), null);
  assert.equal(buildAccountUpdateSnapshot({ ...ACCOUNT_ROW, name: "x".repeat(51) }), null);
});

const CATEGORY_ROW = {
  id: ROW_ID,
  name: "Kopi",
  type: "expense",
  icon: "Coffee",
  user_id: "22222222-2222-4222-8222-222222222222",
};

test("category snapshot round-trips and rejects a malformed row", () => {
  const snapshot = buildCategoryUpdateSnapshot(CATEGORY_ROW);
  assert.ok(snapshot);
  assert.equal(snapshot.type, "expense");
  assert.deepEqual(readCategoryUpdateSnapshot(snapshot), snapshot);
  assert.equal(buildCategoryUpdateSnapshot({ ...CATEGORY_ROW, type: "transfer" }), null);
  assert.equal(buildCategoryUpdateSnapshot({ ...CATEGORY_ROW, icon: null }), null);
});

const GOAL_ROW = {
  id: ROW_ID,
  name: "Motor",
  target_amount: "15000000",
  target_date: "2027-01-01",
  // Not part of the snapshot: Pocky never sends status/challenge fields.
  status: "in_progress",
  challenge_config: null,
};

test("goal snapshot keeps only the restorable fields", () => {
  const snapshot = buildGoalUpdateSnapshot(GOAL_ROW);
  assert.ok(snapshot);
  assert.deepEqual(Object.keys(snapshot).sort(), [
    "id",
    "module",
    "name",
    "targetAmount",
    "targetDate",
    "version",
  ]);
  assert.equal(snapshot.targetAmount, 15_000_000);
  assert.deepEqual(readGoalUpdateSnapshot(snapshot), snapshot);
  assert.equal(buildGoalUpdateSnapshot({ ...GOAL_ROW, target_amount: 0 }), null);
  assert.equal(buildGoalUpdateSnapshot({ ...GOAL_ROW, target_date: null }), null);
});

const DEBT_ROW = {
  id: ROW_ID,
  counterparty_name: "Budi",
  due_date: "2027-01-01",
  notes: null,
};

test("debt snapshot round-trips including empty optional fields", () => {
  const snapshot = buildDebtUpdateSnapshot(DEBT_ROW);
  assert.ok(snapshot);
  assert.equal(snapshot.dueDate, "2027-01-01");
  assert.equal(snapshot.notes, null);
  assert.deepEqual(readDebtUpdateSnapshot(JSON.parse(JSON.stringify(snapshot))), snapshot);
  const cleared = buildDebtUpdateSnapshot({ ...DEBT_ROW, due_date: null, notes: "catatan" });
  assert.ok(cleared);
  assert.equal(cleared.dueDate, null);
  assert.equal(cleared.notes, "catatan");
});

test("debt snapshot rejects a name updateDebt would rewrite", () => {
  assert.equal(buildDebtUpdateSnapshot({ ...DEBT_ROW, counterparty_name: " Budi " }), null);
  assert.equal(buildDebtUpdateSnapshot({ ...DEBT_ROW, counterparty_name: "" }), null);
  assert.equal(buildDebtUpdateSnapshot({ ...DEBT_ROW, due_date: "01/02/2027" }), null);
  assert.equal(buildDebtUpdateSnapshot({ ...DEBT_ROW, notes: "x".repeat(501) }), null);
});

test("tampered update snapshots are rejected or stripped", () => {
  const account = buildAccountUpdateSnapshot(ACCOUNT_ROW);
  assert.ok(account);
  assert.equal(readEntitySnapshot({ ...account, version: 99 }), null);
  assert.equal(readAccountUpdateSnapshot({ ...account, type: "crypto" }), null);
  const tampered = { ...account, user_id: "evil", userId: "evil" };
  const restored = readAccountUpdateSnapshot(tampered);
  assert.ok(restored);
  assert.equal("user_id" in restored, false);
  assert.equal("userId" in restored, false);

  const goal = buildGoalUpdateSnapshot(GOAL_ROW);
  assert.ok(goal);
  assert.equal(readGoalUpdateSnapshot({ ...goal, id: "not-a-uuid" }), null);
  assert.equal(readDebtUpdateSnapshot({ ...DEBT_ROW, id: "junk" }), null);
});

test("the generic dispatcher understands the update modules", () => {
  const samples = [
    buildAccountUpdateSnapshot(ACCOUNT_ROW),
    buildCategoryUpdateSnapshot(CATEGORY_ROW),
    buildGoalUpdateSnapshot(GOAL_ROW),
    buildDebtUpdateSnapshot(DEBT_ROW),
  ];
  for (const sample of samples) {
    assert.ok(sample);
    assert.deepEqual(readEntitySnapshot(sample), sample);
  }
});
