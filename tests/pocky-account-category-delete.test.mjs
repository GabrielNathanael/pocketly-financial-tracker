import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAccountDeleteSnapshot,
  buildCategoryDeleteSnapshot,
  CATEGORY_DELETE_SNAPSHOT_MAX_BUDGETS,
  ENTITY_SNAPSHOT_VERSION,
  isEntityDeleteSnapshot,
  readAccountDeleteSnapshot,
  readCategoryDeleteSnapshot,
  readEntitySnapshot,
} from "../src/lib/pocky/ai/entity-snapshots.ts";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const CATEGORY = "33333333-3333-4333-8333-333333333333";
const BUDGET_1 = "44444444-4444-4444-8444-444444444444";
const BUDGET_2 = "55555555-5555-4555-8555-555555555555";

// ---------------------------------------------------------------------------
// Category delete (createCategory + setBudget)
// ---------------------------------------------------------------------------

function category(overrides = {}) {
  return {
    id: CATEGORY,
    name: "Kopi",
    type: "expense",
    icon: "Coffee",
    is_default: false,
    parent_id: null,
    ...overrides,
  };
}

function budget(index, overrides = {}) {
  return {
    id: index === 1 ? BUDGET_1 : BUDGET_2,
    category_id: CATEGORY,
    amount: 100_000,
    currency: "IDR",
    period_start_date: index === 1 ? "2026-01-01" : "2026-02-01",
    ...overrides,
  };
}

const NO_CATEGORY_REFS = { recurringCount: 0, goalCount: 0, childCategoryCount: 0 };

function buildCategory({
  row = category(),
  budgets = [budget(1), budget(2)],
  refs = NO_CATEGORY_REFS,
  restore,
} = {}) {
  return buildCategoryDeleteSnapshot(row, budgets, refs, restore);
}

test("category delete snapshot round-trips with its budgets", () => {
  const snapshot = buildCategory({ row: { ...category(), user_id: "evil" } });
  assert.ok(snapshot);
  assert.equal(snapshot.version, ENTITY_SNAPSHOT_VERSION);
  assert.equal(snapshot.module, "categoryDelete");
  assert.equal(snapshot.id, CATEGORY);
  assert.equal(snapshot.name, "Kopi");
  assert.equal(snapshot.type, "expense");
  assert.equal(snapshot.icon, "Coffee");
  assert.equal(snapshot.restore, null);
  assert.equal("user_id" in snapshot, false);
  assert.deepEqual(readCategoryDeleteSnapshot(snapshot), snapshot);

  const dispatched = readEntitySnapshot(snapshot);
  assert.ok(dispatched);
  assert.equal(dispatched.module, "categoryDelete");
  assert.equal(isEntityDeleteSnapshot(dispatched), true);
});

test("category delete snapshot stores every budget restore entry in period order", () => {
  const snapshot = buildCategory({
    budgets: [budget(2, { amount: 250_000, currency: "usd" }), budget(1)],
  });
  assert.ok(snapshot);
  assert.deepEqual(
    snapshot.budgets.map((entry) => ({
      id: entry.id,
      categoryId: entry.categoryId,
      amount: entry.amount,
      currency: entry.currency,
      periodStartDate: entry.periodStartDate,
    })),
    [
      {
        id: BUDGET_1,
        categoryId: CATEGORY,
        amount: 100_000,
        currency: "IDR",
        periodStartDate: "2026-01-01",
      },
      {
        id: BUDGET_2,
        categoryId: CATEGORY,
        amount: 250_000,
        currency: "USD",
        periodStartDate: "2026-02-01",
      },
    ],
  );
  assert.deepEqual(readCategoryDeleteSnapshot(snapshot), snapshot);
});

test("category delete snapshot refuses references the delete would sever", () => {
  assert.equal(buildCategory({ refs: { ...NO_CATEGORY_REFS, goalCount: 1 } }), null);
  assert.equal(buildCategory({ refs: { ...NO_CATEGORY_REFS, recurringCount: 2 } }), null);
  assert.equal(buildCategory({ refs: { ...NO_CATEGORY_REFS, childCategoryCount: 1 } }), null);
  // A count that is not a plain number is not trusted either.
  assert.equal(buildCategory({ refs: { ...NO_CATEGORY_REFS, goalCount: -1 } }), null);
  assert.equal(buildCategory({ refs: { ...NO_CATEGORY_REFS, goalCount: 1.5 } }), null);
});

test("category delete snapshot refuses rows createCategory cannot reproduce", () => {
  assert.equal(buildCategory({ row: category({ name: " Kopi " }) }), null);
  assert.equal(buildCategory({ row: category({ is_default: true }) }), null);
  assert.equal(buildCategory({ row: category({ parent_id: ACCOUNT }) }), null);
  assert.equal(buildCategory({ row: category({ icon: "" }) }), null);
  assert.equal(buildCategory({ row: category({ type: "transfer" }) }), null);
  assert.equal(buildCategory({ row: category({ id: "not-a-uuid" }) }), null);
});

test("category delete snapshot refuses untrustworthy budget rows", () => {
  assert.equal(buildCategory({ budgets: [budget(1, { category_id: ACCOUNT })] }), null);
  assert.equal(buildCategory({ budgets: [budget(1, { amount: null })] }), null);
  assert.equal(buildCategory({ budgets: [budget(1, { amount: -1 })] }), null);
  assert.equal(buildCategory({ budgets: [budget(1, { currency: "RUPIAH" })] }), null);
  assert.equal(buildCategory({ budgets: [budget(1, { period_start_date: "01/2026" })] }), null);
  // Duplicate ids and duplicate (currency, period) slots would replay ambiguously.
  assert.equal(buildCategory({ budgets: [budget(1), budget(1, { amount: 5 })] }), null);
  assert.equal(
    buildCategory({ budgets: [budget(1), budget(2, { period_start_date: "2026-01-01" })] }),
    null,
  );
});

test("category delete snapshot is capped", () => {
  const budgets = Array.from(
    { length: CATEGORY_DELETE_SNAPSHOT_MAX_BUDGETS + 1 },
    (_, index) => ({
      id: `${(index + 1).toString(16).padStart(8, "0")}-1111-4111-8111-111111111111`,
      category_id: CATEGORY,
      amount: 1,
      currency: "IDR",
      period_start_date: `2020-${String((index % 12) + 1).padStart(2, "0")}-01`,
    }),
  );
  // The generated slots repeat, so use a per-row currency to keep them unique
  // is impossible (3 letters only) - instead shift the period per row.
  const unique = budgets.map((entry, index) => ({
    ...entry,
    period_start_date: `${2000 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01`,
  }));
  assert.equal(buildCategory({ budgets: unique }), null);
});

test("category delete restore progress round-trips and is tamper-checked", () => {
  const snapshot = buildCategory({ restore: { categoryId: BUDGET_1 } });
  assert.ok(snapshot);
  assert.deepEqual(snapshot.restore, { categoryId: BUDGET_1 });
  assert.deepEqual(readCategoryDeleteSnapshot(snapshot), snapshot);

  assert.equal(buildCategory({ restore: { goalId: BUDGET_1 } }), null);
  assert.equal(buildCategory({ restore: { categoryId: "evil" } }), null);
  assert.equal(buildCategory({ restore: { categoryId: BUDGET_1, userId: ACCOUNT } }), null);
});

test("category delete reader rejects tampered receipts", () => {
  const snapshot = buildCategory();
  assert.ok(snapshot);
  assert.equal(readCategoryDeleteSnapshot({ ...snapshot, userId: "evil" }), null);
  assert.equal(readCategoryDeleteSnapshot({ ...snapshot, version: 2 }), null);
  assert.equal(readCategoryDeleteSnapshot({ ...snapshot, module: "accountDelete" }), null);
  assert.equal(readCategoryDeleteSnapshot({ ...snapshot, budgets: undefined }), null);
  assert.equal(
    readCategoryDeleteSnapshot({
      ...snapshot,
      budgets: [{ ...snapshot.budgets[0], userId: "evil" }],
    }),
    null,
  );
  // A budget entry re-pointed at another category cannot come back from this receipt.
  assert.equal(
    readCategoryDeleteSnapshot({
      ...snapshot,
      budgets: [{ ...snapshot.budgets[0], categoryId: ACCOUNT }],
    }),
    null,
  );
});

// ---------------------------------------------------------------------------
// Account delete (createAccount + updateAccount + setDefaultAccount)
// ---------------------------------------------------------------------------

function account(overrides = {}) {
  return {
    id: ACCOUNT,
    name: "BCA",
    type: "bank",
    currency: "IDR",
    icon: "Landmark",
    color: "#3B82F6",
    initial_balance: 250_000,
    current_balance: 250_000,
    is_active: true,
    is_default: false,
    credit_limit: null,
    statement_day: null,
    due_day: null,
    interest_rate_monthly: 1.75,
    min_payment_pct: 5,
    late_fee_pct: 1,
    late_fee_cap: 100_000,
    ...overrides,
  };
}

const NO_ACCOUNT_REFS = {
  transferCount: 0,
  recurringCount: 0,
  goalDepositCount: 0,
  balanceEventCount: 0,
};

function buildAccount({ row = account(), refs = NO_ACCOUNT_REFS, restore } = {}) {
  return buildAccountDeleteSnapshot(row, refs, restore);
}

test("account delete snapshot round-trips and keeps the default flag", () => {
  const snapshot = buildAccount({ row: { ...account(), is_default: true, user_id: "evil" } });
  assert.ok(snapshot);
  assert.equal(snapshot.version, ENTITY_SNAPSHOT_VERSION);
  assert.equal(snapshot.module, "accountDelete");
  assert.equal(snapshot.name, "BCA");
  assert.equal(snapshot.type, "bank");
  assert.equal(snapshot.currency, "IDR");
  assert.equal(snapshot.initialBalance, 250_000);
  assert.equal(snapshot.isDefault, true);
  assert.equal(snapshot.isActive, true);
  assert.equal(snapshot.creditCard, null);
  assert.equal(snapshot.restore, null);
  assert.equal("user_id" in snapshot, false);
  assert.deepEqual(readAccountDeleteSnapshot(snapshot), snapshot);

  const dispatched = readEntitySnapshot(snapshot);
  assert.ok(dispatched);
  assert.equal(dispatched.module, "accountDelete");
  assert.equal(isEntityDeleteSnapshot(dispatched), true);
});

test("account delete snapshot keeps an inactive account restorable", () => {
  const snapshot = buildAccount({ row: account({ is_active: false }) });
  assert.ok(snapshot);
  assert.equal(snapshot.isActive, false);
  assert.deepEqual(readAccountDeleteSnapshot(snapshot), snapshot);
});

test("account delete snapshot restores credit-card settings", () => {
  const card = account({
    type: "credit_card",
    credit_limit: 5_000_000,
    statement_day: 5,
    due_day: 20,
    interest_rate_monthly: 1.5,
    min_payment_pct: 10,
    late_fee_pct: 2,
    late_fee_cap: 50_000,
  });
  const snapshot = buildAccount({ row: card });
  assert.ok(snapshot);
  assert.deepEqual(snapshot.creditCard, {
    creditLimit: 5_000_000,
    statementDay: 5,
    dueDay: 20,
    interestRateMonthly: 1.5,
    minPaymentPct: 10,
    lateFeePct: 2,
    lateFeeCap: 50_000,
  });
  assert.deepEqual(readAccountDeleteSnapshot(snapshot), snapshot);

  // Missing billing days would come back as createAccount's 1/15 defaults.
  assert.equal(buildAccount({ row: { ...card, statement_day: null } }), null);
  assert.equal(buildAccount({ row: { ...card, due_day: null } }), null);
});

test("account delete snapshot refuses references the delete would cascade or unlink", () => {
  const refusals = [
    { transferCount: 1 },
    { recurringCount: 1 },
    { goalDepositCount: 1 },
    { balanceEventCount: 1 },
  ];
  for (const refusal of refusals) {
    assert.equal(
      buildAccount({ refs: { ...NO_ACCOUNT_REFS, ...refusal } }),
      null,
      JSON.stringify(refusal),
    );
  }
  assert.equal(buildAccount({ refs: { ...NO_ACCOUNT_REFS, transferCount: -1 } }), null);
  assert.equal(buildAccount({ refs: { ...NO_ACCOUNT_REFS, transferCount: 0.5 } }), null);
});

test("account delete snapshot refuses a drifted or non-replayable balance", () => {
  // createAccount writes one value to initial_balance AND current_balance.
  assert.equal(buildAccount({ row: account({ current_balance: 200_000 }) }), null);
  assert.equal(buildAccount({ row: account({ initial_balance: 100.005 }) }), null);
  assert.equal(buildAccount({ row: account({ initial_balance: "abc" }) }), null);
});

test("account delete snapshot refuses rows createAccount cannot reproduce", () => {
  assert.equal(buildAccount({ row: account({ icon: null }) }), null);
  assert.equal(buildAccount({ row: account({ color: "" }) }), null);
  assert.equal(buildAccount({ row: account({ type: "savings" }) }), null);
  assert.equal(buildAccount({ row: account({ name: "x".repeat(51) }) }), null);
  assert.equal(buildAccount({ row: account({ currency: "RUPIAH" }) }), null);
  // Non-card accounts cannot restore custom card columns.
  assert.equal(buildAccount({ row: account({ interest_rate_monthly: 2 }) }), null);
  assert.equal(buildAccount({ row: account({ credit_limit: 1_000 }) }), null);
});

test("account delete restore progress round-trips and is tamper-checked", () => {
  const snapshot = buildAccount({ restore: { accountId: BUDGET_1 } });
  assert.ok(snapshot);
  assert.deepEqual(snapshot.restore, { accountId: BUDGET_1 });
  assert.deepEqual(readAccountDeleteSnapshot(snapshot), snapshot);

  assert.equal(buildAccount({ restore: { goalId: BUDGET_1 } }), null);
  assert.equal(buildAccount({ restore: { accountId: "evil" } }), null);
  assert.equal(buildAccount({ restore: { accountId: BUDGET_1, extra: true } }), null);
});

test("account delete reader rejects tampered receipts", () => {
  const snapshot = buildAccount();
  assert.ok(snapshot);
  assert.equal(readAccountDeleteSnapshot({ ...snapshot, userId: "evil" }), null);
  assert.equal(readAccountDeleteSnapshot({ ...snapshot, initialBalance: "100" }), null);
  assert.equal(readAccountDeleteSnapshot({ ...snapshot, type: "savings" }), null);
  assert.equal(readAccountDeleteSnapshot({ ...snapshot, isDefault: "yes" }), null);
  assert.equal(
    readAccountDeleteSnapshot({
      ...snapshot,
      creditCard: {
        creditLimit: null,
        statementDay: 1,
        dueDay: 1,
        interestRateMonthly: 1.75,
        minPaymentPct: 5,
        lateFeePct: 1,
        lateFeeCap: 100_000,
      },
    }),
    null,
    "a bank snapshot with card settings does not come back as a bank account",
  );
  assert.equal(
    readAccountDeleteSnapshot({
      ...snapshot,
      creditCard: { ...snapshot.creditCard, userId: "evil" },
    }),
    null,
  );
});

test("unknown snapshot modules are not dispatched", () => {
  assert.equal(readEntitySnapshot({ version: 1, module: "userDelete" }), null);
});
