import test from "node:test";
import assert from "node:assert/strict";
import {
  buildBudgetSnapshot,
  buildPinnedTemplateSnapshot,
  buildRecurringPauseSnapshot,
  buildRecurringSnapshot,
  buildTagRuleSnapshot,
  buildTagRuleToggleSnapshot,
  buildTransactionDeleteSnapshot,
  buildTransactionTagsSnapshot,
  buildTransferSnapshot,
  ENTITY_SNAPSHOT_VERSION,
  isEntityDeleteSnapshot,
  planTagMergeRow,
  planTagRemoveRow,
  planTransactionTagsRow,
  readBudgetSnapshot,
  readEntitySnapshot,
  readPinnedTemplateSnapshot,
  readRecurringPauseSnapshot,
  readRecurringSnapshot,
  readTagRuleSnapshot,
  readTagRuleToggleSnapshot,
  readTransactionDeleteSnapshot,
  readTransactionTagsEntries,
  readTransactionTagsSnapshot,
  readTransferSnapshot,
  TRANSACTION_TAGS_SNAPSHOT_MAX_ROWS,
} from "../src/lib/pocky/ai/entity-snapshots.ts";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const OTHER_ACCOUNT = "22222222-2222-4222-8222-222222222222";
const CATEGORY = "33333333-3333-4333-8333-333333333333";
const ROW_ID = "44444444-4444-4444-8444-444444444444";

// ---------------------------------------------------------------------------
// Pinned template
// ---------------------------------------------------------------------------

const PINNED_ROW = {
  id: ROW_ID,
  name: "Kopi pagi",
  account_id: ACCOUNT,
  category_id: CATEGORY,
  type: "expense",
  amount: "25000",
  currency: "idr",
  description: "Kopi susu",
};

test("pinned template snapshot keeps only the create fields", () => {
  const snapshot = buildPinnedTemplateSnapshot(PINNED_ROW);
  assert.ok(snapshot);
  assert.equal(snapshot.version, ENTITY_SNAPSHOT_VERSION);
  assert.equal(snapshot.module, "pinnedTemplate");
  assert.equal(snapshot.id, ROW_ID);
  assert.equal(snapshot.amount, 25_000);
  assert.equal(snapshot.currency, "IDR");
  assert.deepEqual(readPinnedTemplateSnapshot(snapshot), snapshot);
});

test("pinned template snapshot rejects a row missing an essential field", () => {
  assert.equal(buildPinnedTemplateSnapshot({ ...PINNED_ROW, account_id: null }), null);
  assert.equal(buildPinnedTemplateSnapshot({ ...PINNED_ROW, type: "transfer" }), null);
  assert.equal(buildPinnedTemplateSnapshot({ ...PINNED_ROW, amount: 0 }), null);
  assert.equal(buildPinnedTemplateSnapshot({ ...PINNED_ROW, currency: "RUPIAH" }), null);
  assert.equal(buildPinnedTemplateSnapshot({ ...PINNED_ROW, id: "not-a-uuid" }), null);
  assert.equal(
    buildPinnedTemplateSnapshot({ ...PINNED_ROW, description: "x".repeat(501) }),
    null,
  );
});

test("readers ignore extra fields a tampered snapshot may carry", () => {
  const snapshot = buildPinnedTemplateSnapshot(PINNED_ROW);
  assert.ok(snapshot);
  const tampered = { ...snapshot, userId: "evil", user_id: "evil" };
  const restored = readPinnedTemplateSnapshot(tampered);
  assert.ok(restored);
  assert.equal("userId" in restored, false);
  assert.equal("user_id" in restored, false);
});

// ---------------------------------------------------------------------------
// Tag rule
// ---------------------------------------------------------------------------

const TAG_RULE_ROW = {
  id: ROW_ID,
  field: "description",
  operator: "contains",
  value: "grab",
  tags: ["transport", "ride"],
  is_active: true,
  priority: 5,
};

test("tag rule snapshot round-trips and keeps the priority", () => {
  const snapshot = buildTagRuleSnapshot(TAG_RULE_ROW);
  assert.ok(snapshot);
  assert.equal(snapshot.field, "description");
  assert.equal(snapshot.operator, "contains");
  assert.deepEqual(snapshot.tags, ["transport", "ride"]);
  assert.equal(snapshot.priority, 5);
  assert.deepEqual(readTagRuleSnapshot(snapshot), snapshot);
});

test("tag rule snapshot rejects rows createTagRule would refuse", () => {
  assert.equal(buildTagRuleSnapshot({ ...TAG_RULE_ROW, tags: [] }), null);
  assert.equal(buildTagRuleSnapshot({ ...TAG_RULE_ROW, value: "" }), null);
  assert.equal(buildTagRuleSnapshot({ ...TAG_RULE_ROW, field: "unknown" }), null);
  assert.equal(buildTagRuleSnapshot({ ...TAG_RULE_ROW, is_active: null }), null);
  // Non-description rules are always equals: a stored "contains" would change meaning.
  assert.equal(
    buildTagRuleSnapshot({ ...TAG_RULE_ROW, field: "category", operator: "contains" }),
    null,
  );
  assert.ok(
    buildTagRuleSnapshot({ ...TAG_RULE_ROW, field: "category", operator: "equals" }),
  );
});

// ---------------------------------------------------------------------------
// Budget
// ---------------------------------------------------------------------------

const BUDGET_ROW = {
  id: ROW_ID,
  category_id: CATEGORY,
  amount: 500_000,
  currency: "IDR",
  period_start_date: "2026-12-01",
};

test("budget snapshot round-trips", () => {
  const snapshot = buildBudgetSnapshot(BUDGET_ROW);
  assert.ok(snapshot);
  assert.equal(snapshot.periodStartDate, "2026-12-01");
  assert.deepEqual(readBudgetSnapshot(snapshot), snapshot);
});

test("budget snapshot rejects a malformed row", () => {
  assert.equal(buildBudgetSnapshot({ ...BUDGET_ROW, amount: -1 }), null);
  assert.equal(buildBudgetSnapshot({ ...BUDGET_ROW, period_start_date: "12/2026" }), null);
  assert.equal(buildBudgetSnapshot({ ...BUDGET_ROW, category_id: null }), null);
  // Zero is a legal budget amount (the column only checks >= 0).
  assert.ok(buildBudgetSnapshot({ ...BUDGET_ROW, amount: 0 }));
});

// ---------------------------------------------------------------------------
// Recurring
// ---------------------------------------------------------------------------

const RECURRING_ROW = {
  id: ROW_ID,
  name: "Netflix",
  type: "expense",
  amount: "186000",
  currency: "IDR",
  account_id: ACCOUNT,
  category_id: CATEGORY,
  frequency: "monthly",
  interval_count: 1,
  start_date: "2026-01-20",
  next_due_date: "2027-01-20",
  end_date: null,
  is_active: true,
  auto_process: false,
  notes: "langganan tahunan",
  anchor_day: 20,
  last_processed_date: "2026-12-20",
};

test("recurring snapshot round-trips including the metadata fields", () => {
  const snapshot = buildRecurringSnapshot(RECURRING_ROW);
  assert.ok(snapshot);
  assert.equal(snapshot.frequency, "monthly");
  assert.equal(snapshot.anchorDay, 20);
  assert.equal(snapshot.lastProcessedDate, "2026-12-20");
  assert.deepEqual(readRecurringSnapshot(snapshot), snapshot);
});

test("recurring snapshot rejects what the domain schema rejects", () => {
  assert.equal(
    buildRecurringSnapshot({ ...RECURRING_ROW, end_date: "2026-12-01" }),
    null,
  );
  assert.equal(buildRecurringSnapshot({ ...RECURRING_ROW, category_id: "bad" }), null);
  assert.equal(buildRecurringSnapshot({ ...RECURRING_ROW, frequency: "hourly" }), null);
  assert.equal(buildRecurringSnapshot({ ...RECURRING_ROW, notes: "x".repeat(501) }), null);
  assert.equal(
    buildRecurringSnapshot({ ...RECURRING_ROW, is_active: null }),
    null,
  );
});

// ---------------------------------------------------------------------------
// Transfer / investment cash transfer
// ---------------------------------------------------------------------------

const TRANSFER_ROW = {
  id: ROW_ID,
  from_account_id: ACCOUNT,
  to_account_id: OTHER_ACCOUNT,
  amount: 1_000_000,
  net_amount: 950_000,
  fee_amount: 5_000,
  fee_currency: "IDR",
  exchange_rate_used: 0.95,
  exchange_rate_as_of: "2026-12-19T10:00:00+00:00",
  exchange_rate_source: "open.er-api",
  description: "kirim ke mandiri",
  transfer_date: "2026-12-19T12:00:00+00:00",
};

test("transfer snapshot round-trips and normalizes the rate timestamp", () => {
  const snapshot = buildTransferSnapshot(TRANSFER_ROW, "transfer");
  assert.ok(snapshot);
  assert.equal(snapshot.module, "transfer");
  assert.equal(snapshot.receivedAmount, 950_000);
  assert.equal(snapshot.feeAmount, 5_000);
  assert.equal(snapshot.exchangeRateAsOf, "2026-12-19T10:00:00.000Z");
  assert.deepEqual(readTransferSnapshot(snapshot), snapshot);
});

test("investment cash transfer snapshots keep their own module", () => {
  const snapshot = buildTransferSnapshot(TRANSFER_ROW, "investmentCashTransfer");
  assert.ok(snapshot);
  assert.equal(snapshot.module, "investmentCashTransfer");
  const read = readEntitySnapshot(snapshot);
  assert.ok(read);
  assert.equal(read.module, "investmentCashTransfer");
});

test("transfer snapshot rejects an unrestorable row", () => {
  assert.equal(
    buildTransferSnapshot({ ...TRANSFER_ROW, to_account_id: ACCOUNT }, "transfer"),
    null,
  );
  assert.equal(buildTransferSnapshot({ ...TRANSFER_ROW, amount: 0 }, "transfer"), null);
  assert.equal(
    buildTransferSnapshot({ ...TRANSFER_ROW, net_amount: 0 }, "transfer"),
    null,
  );
  assert.equal(
    buildTransferSnapshot({ ...TRANSFER_ROW, description: "x".repeat(256) }, "transfer"),
    null,
  );
});

// ---------------------------------------------------------------------------
// Transaction delete
// ---------------------------------------------------------------------------

const TRANSACTION_ROW = {
  id: ROW_ID,
  type: "expense",
  amount: "25000",
  currency: "idr",
  account_id: ACCOUNT,
  category_id: CATEGORY,
  transaction_date: "2026-12-20T03:12:34.123456+00:00",
  description: "Kopi susu",
  tags: ["coffee", "morning"],
  items: [
    {
      name: "Kopi",
      quantity: "2",
      price: "12500",
      subtotal: "25000",
      discountMode: "amount",
      portion: true,
      shareCount: "2",
      mySubtotal: "12500",
    },
  ],
};
const SINGLE_LEG = [{ account_id: ACCOUNT, amount: 25000, sort_order: 0 }];
const TWO_LEGS = [
  { account_id: ACCOUNT, amount: 15000, sort_order: 0 },
  { account_id: OTHER_ACCOUNT, amount: 10000, sort_order: 1 },
];

test("transaction delete snapshot keeps exactly the create fields and round-trips", () => {
  const snapshot = buildTransactionDeleteSnapshot(TRANSACTION_ROW, SINGLE_LEG);
  assert.ok(snapshot);
  assert.equal(snapshot.version, ENTITY_SNAPSHOT_VERSION);
  assert.equal(snapshot.module, "transactionDelete");
  assert.equal(snapshot.id, ROW_ID);
  assert.equal(snapshot.type, "expense");
  assert.equal(snapshot.amount, 25_000);
  assert.equal(snapshot.currency, "IDR");
  assert.equal(snapshot.accountId, ACCOUNT);
  assert.equal(snapshot.categoryId, CATEGORY);
  // The raw instant is kept: restoring it must not re-anchor the moment.
  assert.equal(snapshot.transactionDate, TRANSACTION_ROW.transaction_date);
  assert.equal(snapshot.description, "Kopi susu");
  assert.deepEqual(snapshot.tags, ["coffee", "morning"]);
  assert.deepEqual(snapshot.items, TRANSACTION_ROW.items);
  // One leg restores through the legacy parent path, not as a split.
  assert.equal(snapshot.payments, null);
  assert.deepEqual(readTransactionDeleteSnapshot(snapshot), snapshot);
});

test("transaction delete snapshot keeps split legs in sort order", () => {
  const snapshot = buildTransactionDeleteSnapshot(TRANSACTION_ROW, [...TWO_LEGS].reverse());
  assert.ok(snapshot);
  assert.deepEqual(snapshot.payments, [
    { accountId: ACCOUNT, amount: 15_000 },
    { accountId: OTHER_ACCOUNT, amount: 10_000 },
  ]);
  assert.deepEqual(readTransactionDeleteSnapshot(snapshot), snapshot);
});

test("transaction delete snapshot rejects a row createTransaction would refuse", () => {
  const build = (overrides) =>
    buildTransactionDeleteSnapshot({ ...TRANSACTION_ROW, ...overrides }, SINGLE_LEG);
  assert.equal(build({ account_id: null }), null);
  assert.equal(build({ category_id: "not-a-uuid" }), null);
  assert.equal(build({ type: "transfer" }), null);
  assert.equal(build({ amount: 0 }), null);
  assert.equal(build({ currency: "RUPIAH" }), null);
  assert.equal(build({ transaction_date: "kemarin" }), null);
  assert.equal(build({ id: "x" }), null);
  // createTransaction trims the description: untrimmed text would come back different.
  assert.equal(build({ description: " Kopi " }), null);
  assert.equal(build({ description: "x".repeat(2001) }), null);
  // Tags are re-normalized on create: only already-normalized ones round-trip.
  assert.equal(build({ tags: ["Coffee"] }), null);
  assert.equal(build({ tags: ["#coffee"] }), null);
  assert.equal(build({ tags: Array.from({ length: 11 }, (_, i) => `tag${i}`) }), null);
  assert.equal(build({ tags: ["coffee", "coffee"] }), null);
  // Items must survive the domain item schema unchanged.
  assert.equal(build({ items: "not-an-array" }), null);
  assert.equal(build({ items: [] }), null);
  assert.equal(build({ items: [{ name: "Kopi", unknownKey: "x" }] }), null);
  assert.equal(build({ items: [{ name: "Kopi", quantity: "0" }] }), null);
  assert.equal(build({ items: [{ name: "Kopi", portion: "yes" }] }), null);
  assert.equal(build({ items: [{ name: "Kopi", discountMode: "percent" }] }), null);
  assert.equal(build({ items: [{ price: "10" }] }), null);
});

test("transaction delete snapshot rejects untrustworthy legs", () => {
  const build = (splits) => buildTransactionDeleteSnapshot(TRANSACTION_ROW, splits);
  // Duplicate account.
  assert.equal(
    build([
      { account_id: ACCOUNT, amount: 15000, sort_order: 0 },
      { account_id: ACCOUNT, amount: 10000, sort_order: 1 },
    ]),
    null,
  );
  // Legs must sum to the parent total.
  assert.equal(
    build([
      { account_id: ACCOUNT, amount: 15000, sort_order: 0 },
      { account_id: OTHER_ACCOUNT, amount: 9000, sort_order: 1 },
    ]),
    null,
  );
  // The primary account must be the first leg (resolvePaymentLegs).
  assert.equal(
    build([
      { account_id: OTHER_ACCOUNT, amount: 10000, sort_order: 0 },
      { account_id: ACCOUNT, amount: 15000, sort_order: 1 },
    ]),
    null,
  );
  // A single leg that does not match the parent would move the money.
  assert.equal(build([{ account_id: OTHER_ACCOUNT, amount: 25000, sort_order: 0 }]), null);
  assert.equal(build([{ account_id: ACCOUNT, amount: 20000, sort_order: 0 }]), null);
  assert.equal(build([{ account_id: ACCOUNT, amount: 0, sort_order: 0 }]), null);
});

test("transaction delete reader rejects missing and tampered fields", () => {
  const snapshot = buildTransactionDeleteSnapshot(TRANSACTION_ROW, TWO_LEGS);
  assert.ok(snapshot);

  for (const key of [
    "id",
    "type",
    "amount",
    "currency",
    "accountId",
    "categoryId",
    "transactionDate",
    "description",
    "tags",
    "items",
    "payments",
  ]) {
    const tampered = { ...snapshot };
    delete tampered[key];
    assert.equal(readTransactionDeleteSnapshot(tampered), null, `missing ${key}`);
  }

  // A tampered leg amount no longer sums to the parent total.
  assert.equal(
    readTransactionDeleteSnapshot({
      ...snapshot,
      payments: [{ accountId: ACCOUNT, amount: 15000 }, { accountId: OTHER_ACCOUNT, amount: 1 }],
    }),
    null,
  );
  // A single matching leg normalizes back to the legacy parent path...
  const singleLeg = readTransactionDeleteSnapshot({
    ...snapshot,
    payments: [{ accountId: ACCOUNT, amount: 25000 }],
  });
  assert.ok(singleLeg);
  assert.equal(singleLeg.payments, null);
  // ...but a single leg that does not match the parent is refused.
  assert.equal(
    readTransactionDeleteSnapshot({
      ...snapshot,
      payments: [{ accountId: ACCOUNT, amount: 20000 }],
    }),
    null,
  );
  assert.equal(
    readTransactionDeleteSnapshot({
      ...snapshot,
      payments: [{ accountId: OTHER_ACCOUNT, amount: 25000 }],
    }),
    null,
  );
  assert.equal(
    readTransactionDeleteSnapshot({ ...snapshot, tags: ["Coffee"] }),
    null,
  );
  assert.equal(
    readTransactionDeleteSnapshot({ ...snapshot, items: [{ name: "Kopi", evil: true }] }),
    null,
  );
  assert.equal(
    readTransactionDeleteSnapshot({ ...snapshot, description: 42 }),
    null,
  );

  // Extra fields never reach the restore shape.
  const withNoise = readTransactionDeleteSnapshot({
    ...snapshot,
    userId: "evil",
    user_id: "evil",
    recurring_id: "evil",
  });
  assert.ok(withNoise);
  assert.equal("userId" in withNoise, false);
  assert.equal("user_id" in withNoise, false);
  assert.equal("recurring_id" in withNoise, false);
});

test("transaction delete snapshot dispatches as a delete receipt", () => {
  const snapshot = buildTransactionDeleteSnapshot(TRANSACTION_ROW, SINGLE_LEG);
  assert.ok(snapshot);
  const read = readEntitySnapshot(snapshot);
  assert.ok(read);
  assert.equal(read.module, "transactionDelete");
  assert.equal(isEntityDeleteSnapshot(read), true);
});

// ---------------------------------------------------------------------------
// Toggles
// ---------------------------------------------------------------------------

test("toggle snapshots remember the previous isActive", () => {
  const rule = buildTagRuleToggleSnapshot({ id: ROW_ID, is_active: true });
  assert.ok(rule);
  assert.equal(rule.module, "tagRuleToggle");
  assert.equal(rule.isActive, true);
  assert.deepEqual(readTagRuleToggleSnapshot(rule), rule);

  const recurring = buildRecurringPauseSnapshot({ id: ROW_ID, is_active: false });
  assert.ok(recurring);
  assert.equal(recurring.module, "recurringPause");
  assert.equal(recurring.isActive, false);
  assert.deepEqual(readRecurringPauseSnapshot(recurring), recurring);

  assert.equal(buildTagRuleToggleSnapshot({ id: ROW_ID, is_active: null }), null);
  assert.equal(buildRecurringPauseSnapshot({ id: "x", is_active: true }), null);
});

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------

test("readEntitySnapshot rejects unknown modules and versions", () => {
  assert.equal(readEntitySnapshot(null), null);
  assert.equal(readEntitySnapshot({ version: 1, module: "nope" }), null);
  assert.equal(readEntitySnapshot({ version: 2, module: "budget" }), null);
  // The transaction update snapshot has no module field: its own reader owns it.
  assert.equal(readEntitySnapshot({ version: 1, id: ROW_ID }), null);
});

test("delete snapshots are told apart from toggles", () => {
  const budget = buildBudgetSnapshot(BUDGET_ROW);
  const toggle = buildTagRuleToggleSnapshot({ id: ROW_ID, is_active: true });
  assert.ok(budget && toggle);
  assert.equal(isEntityDeleteSnapshot(budget), true);
  assert.equal(isEntityDeleteSnapshot(toggle), false);
});

// ---------------------------------------------------------------------------
// Transaction tags (tag merge/remove undo)
// ---------------------------------------------------------------------------

const OTHER_ROW_ID = "55555555-5555-4555-8555-555555555555";
const TAG_ROWS = [
  { id: ROW_ID, tags: ["coffee", "morning"], description: "Kopi susu #coffee" },
  { id: OTHER_ROW_ID, tags: ["food"], description: null },
];
const MERGE_ACTION = { kind: "merge", sourceTags: ["coffee"], targetTag: "cafe" };
const REMOVE_ACTION = { kind: "remove", tag: "coffee" };

/** Unique uuid-shaped ids so cap tests can build thousands of entries. */
function tagRows(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: `${index.toString(16).padStart(8, "0")}-1111-4111-8111-111111111111`,
    tags: [`tag${index.toString(16)}`],
    description: null,
  }));
}

test("transaction tags snapshot round-trips with its action", () => {
  const snapshot = buildTransactionTagsSnapshot(TAG_ROWS, MERGE_ACTION);
  assert.ok(snapshot);
  assert.equal(snapshot.version, ENTITY_SNAPSHOT_VERSION);
  assert.equal(snapshot.module, "transactionTags");
  assert.deepEqual(snapshot.action, MERGE_ACTION);
  assert.deepEqual(snapshot.entries, TAG_ROWS);
  assert.deepEqual(readTransactionTagsSnapshot(snapshot), snapshot);

  const dispatched = readEntitySnapshot(snapshot);
  assert.ok(dispatched);
  assert.equal(dispatched.module, "transactionTags");
  // It is an update receipt: Undo writes tags back, it never re-creates rows.
  assert.equal(isEntityDeleteSnapshot(dispatched), false);

  // The stored action is the effective one: normalized like the tag manager
  // normalizes it (case, leading #, duplicates, sources equal to the target).
  const normalized = buildTransactionTagsSnapshot(TAG_ROWS, {
    kind: "merge",
    sourceTags: ["#Coffee", "coffee", "cafe"],
    targetTag: "#Cafe",
  });
  assert.ok(normalized);
  assert.deepEqual(normalized.action, MERGE_ACTION);

  const removed = buildTransactionTagsSnapshot(TAG_ROWS, { kind: "remove", tag: "#Coffee" });
  assert.ok(removed);
  assert.deepEqual(removed.action, REMOVE_ACTION);
  assert.deepEqual(readTransactionTagsSnapshot(removed), removed);
});

test("transaction tags snapshot rejects tampered entries", () => {
  const base = buildTransactionTagsSnapshot(TAG_ROWS, MERGE_ACTION);
  assert.ok(base);

  // Bad or duplicate ids.
  assert.equal(
    buildTransactionTagsSnapshot(
      [{ id: "not-a-uuid", tags: ["coffee"], description: null }],
      MERGE_ACTION,
    ),
    null,
  );
  assert.equal(
    buildTransactionTagsSnapshot(
      [
        { id: ROW_ID, tags: ["coffee"], description: null },
        { id: ROW_ID, tags: ["food"], description: null },
      ],
      MERGE_ACTION,
    ),
    null,
  );
  // Tags must be stored already normalized, unique, and 1..10 per row.
  const build = (tags) =>
    buildTransactionTagsSnapshot([{ id: ROW_ID, tags, description: null }], MERGE_ACTION);
  assert.equal(build(["Coffee"]), null);
  assert.equal(build(["#coffee"]), null);
  assert.equal(build(["coffee "]), null);
  assert.equal(build(["coffee", "coffee"]), null);
  assert.equal(build(["-leading"]), null);
  assert.equal(build(["has space"]), null);
  assert.equal(build([]), null);
  assert.equal(build(Array.from({ length: 11 }, (_, i) => `tag${i}`)), null);
  assert.equal(build("coffee"), null);

  // Extra keys never pass, at the entry and at the snapshot level.
  assert.equal(
    readTransactionTagsEntries([
      { id: ROW_ID, tags: ["coffee"], description: null, amount: 1 },
    ]),
    null,
  );
  assert.equal(readTransactionTagsSnapshot({ ...base, userId: "evil" }), null);
  assert.equal(readTransactionTagsSnapshot({ ...base, version: 2 }), null);
  assert.equal(readTransactionTagsSnapshot({ ...base, module: "budget" }), null);
  assert.equal(readTransactionTagsSnapshot({ ...base, entries: "nope" }), null);
  assert.equal(readTransactionTagsSnapshot(null), null);
});

test("transaction tags snapshot rejects tampered actions", () => {
  const base = buildTransactionTagsSnapshot(TAG_ROWS, MERGE_ACTION);
  assert.ok(base);
  const withAction = (action) => readTransactionTagsSnapshot({ ...base, action });

  assert.equal(withAction({ kind: "nope" }), null);
  assert.equal(withAction(["coffee"]), null);
  assert.equal(withAction("merge"), null);
  // Sources and target must be stored already normalized.
  assert.equal(withAction({ kind: "merge", sourceTags: ["#coffee"], targetTag: "cafe" }), null);
  assert.equal(withAction({ kind: "merge", sourceTags: ["Coffee"], targetTag: "cafe" }), null);
  assert.equal(withAction({ kind: "merge", sourceTags: ["coffee"], targetTag: "#cafe" }), null);
  assert.equal(withAction({ kind: "merge", sourceTags: ["coffee "], targetTag: "cafe" }), null);
  // Sources are unique, non-empty and never contain the target.
  assert.equal(withAction({ kind: "merge", sourceTags: ["coffee", "coffee"], targetTag: "cafe" }), null);
  assert.equal(withAction({ kind: "merge", sourceTags: [], targetTag: "cafe" }), null);
  assert.equal(withAction({ kind: "merge", sourceTags: ["cafe"], targetTag: "cafe" }), null);
  assert.equal(withAction({ kind: "merge", sourceTags: ["coffee"] }), null);
  // Exact key sets only.
  assert.equal(
    withAction({ kind: "merge", sourceTags: ["coffee"], targetTag: "cafe", extra: 1 }),
    null,
  );
  assert.equal(withAction({ kind: "remove", tag: "#coffee" }), null);
  assert.equal(withAction({ kind: "remove", tag: "coffee", extra: 1 }), null);
  assert.equal(withAction({ kind: "remove" }), null);

  // The action is part of the header: a snapshot without it is refused.
  assert.equal(
    readTransactionTagsSnapshot({
      version: base.version,
      module: base.module,
      entries: base.entries,
    }),
    null,
  );
  assert.ok(withAction(REMOVE_ACTION));
});

test("transaction tags snapshot is capped at the documented limit", () => {
  const atCap = tagRows(TRANSACTION_TAGS_SNAPSHOT_MAX_ROWS);
  assert.ok(buildTransactionTagsSnapshot(atCap, REMOVE_ACTION));
  assert.equal(
    buildTransactionTagsSnapshot(tagRows(TRANSACTION_TAGS_SNAPSHOT_MAX_ROWS + 1), REMOVE_ACTION),
    null,
  );
  // The reader enforces the same cap on a hand-edited receipt.
  assert.equal(
    readTransactionTagsSnapshot({
      version: ENTITY_SNAPSHOT_VERSION,
      module: "transactionTags",
      action: REMOVE_ACTION,
      entries: tagRows(TRANSACTION_TAGS_SNAPSHOT_MAX_ROWS + 1),
    }),
    null,
  );
});

test("restore entries are validated strictly", () => {
  const valid = [{ id: ROW_ID, tags: ["coffee"], description: null }];
  assert.deepEqual(readTransactionTagsEntries(valid), valid);
  assert.deepEqual(readTransactionTagsEntries([]), []);

  assert.equal(readTransactionTagsEntries(null), null);
  assert.equal(readTransactionTagsEntries([{ id: ROW_ID, tags: [], description: null }]), null);
  assert.equal(readTransactionTagsEntries([{ id: ROW_ID, tags: ["Coffee"], description: null }]), null);
  assert.equal(readTransactionTagsEntries([{ id: ROW_ID, tags: ["coffee"], description: null, x: 1 }]), null);
  assert.equal(readTransactionTagsEntries([{ id: ROW_ID }]), null);
  assert.equal(readTransactionTagsEntries([{ tags: ["coffee"], description: null }]), null);
  assert.equal(readTransactionTagsEntries(["nope"]), null);
  assert.equal(readTransactionTagsEntries([{ id: ROW_ID, tags: ["x".repeat(41)], description: null }]), null);
  assert.equal(
    readTransactionTagsEntries([{ id: ROW_ID, tags: Array.from({ length: 11 }, (_, i) => `t${i}`), description: null }]),
    null,
  );
});

test("transaction tags snapshot restores the rewritten description", () => {
  const rows = [
    { id: ROW_ID, tags: ["coffee"], description: "Kopi #coffee" },
    { id: OTHER_ROW_ID, tags: ["food"], description: null },
  ];
  const snapshot = buildTransactionTagsSnapshot(rows, MERGE_ACTION);
  assert.ok(snapshot);
  assert.deepEqual(snapshot.entries, rows);
  assert.deepEqual(readTransactionTagsSnapshot(snapshot), snapshot);

  // The description is part of the restore: a missing or malformed one is refused.
  assert.equal(readTransactionTagsEntries([{ id: ROW_ID, tags: ["coffee"] }]), null);
  assert.equal(
    readTransactionTagsEntries([{ id: ROW_ID, tags: ["coffee"], description: 5 }]),
    null,
  );
  assert.equal(
    readTransactionTagsEntries([
      { id: ROW_ID, tags: ["coffee"], description: "x".repeat(2001) },
    ]),
    null,
  );
  // Exactly at the cap is accepted, unchanged.
  const atCap = readTransactionTagsEntries([
    { id: ROW_ID, tags: ["coffee"], description: "x".repeat(2000) },
  ]);
  assert.equal(atCap?.[0]?.description.length, 2000);
});

test("planTagMergeRow matches the action and goes stale after a manual edit", () => {
  const before = { tags: ["coffee", "morning"], description: "Kopi susu #coffee" };
  const plan = planTagMergeRow(before, MERGE_ACTION.sourceTags, MERGE_ACTION.targetTag);
  assert.deepEqual(plan, { tags: ["cafe", "morning"], description: "Kopi susu #cafe" });
  assert.deepEqual(planTransactionTagsRow(before, MERGE_ACTION), plan);

  // The row as the action left it equals the plan: Undo may write the entry back.
  const afterAction = { tags: ["cafe", "morning"], description: "Kopi susu #cafe" };
  assert.deepEqual(afterAction, plan);

  // A manual edit after the action no longer matches: Undo would skip it.
  const tagsEdited = { tags: ["cafe", "morning", "manual"], description: "Kopi susu #cafe" };
  assert.notDeepEqual(tagsEdited, plan);
  const descriptionEdited = { ...afterAction, description: "Kopi susu #cafe manual" };
  assert.notDeepEqual(descriptionEdited, plan);

  // Several sources rewrite in the same order as the action.
  assert.deepEqual(
    planTagMergeRow({ tags: ["a"], description: "#a #b" }, ["a", "b"], "c"),
    { tags: ["c"], description: "#c #c" },
  );
  // Only the description can change too (the tag lives in a hashtag).
  assert.deepEqual(
    planTagMergeRow({ tags: ["food"], description: "#coffee lunch" }, ["coffee"], "cafe"),
    { tags: ["food"], description: "#cafe lunch" },
  );
});

test("planTagRemoveRow matches the action", () => {
  const plan = planTagRemoveRow(
    { tags: ["food", "coffee"], description: "Lunch #coffee" },
    REMOVE_ACTION.tag,
  );
  assert.deepEqual(plan, { tags: ["food"], description: "Lunch" });
  assert.deepEqual(
    planTransactionTagsRow({ tags: ["food", "coffee"], description: "Lunch #coffee" }, REMOVE_ACTION),
    plan,
  );

  // Removing the last tag empties the column and the description.
  assert.deepEqual(
    planTagRemoveRow({ tags: ["coffee"], description: "#coffee" }, "coffee"),
    { tags: [], description: null },
  );
});

test("planners return null when the action would not change the row", () => {
  const untouched = { tags: ["food"], description: "Lunch" };
  assert.equal(planTagMergeRow(untouched, MERGE_ACTION.sourceTags, MERGE_ACTION.targetTag), null);
  assert.equal(planTagRemoveRow(untouched, REMOVE_ACTION.tag), null);
  assert.equal(planTransactionTagsRow(untouched, MERGE_ACTION), null);
  assert.equal(planTransactionTagsRow(untouched, REMOVE_ACTION), null);
});
