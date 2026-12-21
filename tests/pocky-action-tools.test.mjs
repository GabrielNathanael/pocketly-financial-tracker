import test from "node:test";
import assert from "node:assert/strict";
import {
  POCKY_PROPOSAL_TOOLS,
  findProposalTool,
  matchUniqueAccount,
  proposalToolNames,
  resolveCategoryByName,
} from "../src/lib/pocky/ai/action-tools.ts";
import { findPockyTool, toGeminiFunctionDeclarations } from "../src/lib/pocky/ai/tools.ts";

// ---------------------------------------------------------------------------
// Fixtures (uuid-shaped ids, like the real entity rows)
// ---------------------------------------------------------------------------

const BCA = "11111111-1111-4111-8111-111111111111";
const MANDIRI = "22222222-2222-4222-8222-222222222222";
const DBS = "33333333-3333-4333-8333-333333333333";
const BCA_BISNIS = "44444444-4444-4444-8444-444444444444";
const MAKAN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const GAJI = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TX_KOPI = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const TX_KOPI_2 = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const BUDGET_1 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const BUDGET_2 = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const GOAL_MOTOR = "12121212-1212-4212-8212-121212121212";
const GOAL_LIBURAN = "13131313-1313-4313-8313-131313131313";
const REC_NETFLIX = "14141414-1414-4414-8414-141414141414";
const REC_SPOTIFY = "15151515-1515-4515-8515-151515151515";
const DEBT_KARTU = "16161616-1616-4616-8616-161616161616";
const DEBT_PIUTANG = "17171717-1717-4717-8717-171717171717";

const TODAY = "2026-03-15";

/** Deterministic money fakes: the real ones are injected by the orchestrator. */
const money = {
  format: (amount, currency) => `${currency} ${amount}`,
  round: (amount) => Math.round(amount * 100) / 100,
};

function baseEntities(overrides = {}) {
  return {
    accounts: [
      { id: BCA, name: "BCA Utama", currency: "IDR", isDefault: true, type: "bank", isActive: true },
      { id: MANDIRI, name: "Mandiri", currency: "IDR", isDefault: false, type: "bank", isActive: true },
      { id: DBS, name: "DBS", currency: "SGD", isDefault: false, type: "bank", isActive: true },
    ],
    categories: [
      { id: MAKAN, name: "Makan", type: "expense" },
      { id: GAJI, name: "Gaji", type: "income" },
    ],
    today: TODAY,
    language: "id",
    money,
    ...overrides,
  };
}

function propose(name, args, entities = baseEntities()) {
  const tool = findProposalTool(name);
  assert.ok(tool, `proposal tool ${name}`);
  return tool.buildProposal(args, entities);
}

function expectCard(result, kind) {
  assert.ok(!("error" in result), `expected a card, got: ${result.error}`);
  assert.equal(result.card.kind, kind);
  return result.card;
}

/**
 * A refusal is either factual JSON (a subset of fields must match) or the
 * prose of a Zod validation error (matched as a regex).
 */
function expectError(result, expected) {
  assert.ok("error" in result, "expected the proposal to be refused");
  if (expected instanceof RegExp) {
    assert.match(result.error, expected);
    return result.error;
  }
  let parsed;
  try {
    parsed = JSON.parse(result.error);
  } catch {
    assert.fail(`refusal is not factual JSON: ${result.error}`);
  }
  for (const [key, value] of Object.entries(expected)) {
    assert.deepEqual(parsed[key], value, `${key} in ${result.error}`);
  }
  return parsed;
}

/** The payload key sets confirmPockyAction's per-kind schemas accept. */
const EXPECTED_PAYLOAD_KEYS = {
  transaction: [
    "accountId",
    "categoryId",
    "currency",
    "description",
    "transactionDate",
    "type",
    "amount",
  ],
  transfer: [
    "fromAccountId",
    "toAccountId",
    "amount",
    "description",
    "transferDate",
    "transferDateLocal",
  ],
  transactionDelete: ["transactionId", "amount", "description", "transactionDate", "accountId"],
  budgetDelete: ["targetId", "name", "amountLabel", "dateLabel"],
};

function assertPayloadKeys(card) {
  const expected = [...EXPECTED_PAYLOAD_KEYS[card.kind]].sort();
  assert.deepEqual(Object.keys(card.payload).sort(), expected, card.kind);
}

/**
 * Structural mirror of confirmPockyAction's per-kind payload schemas: every
 * produced key must be one the schema accepts (plus documented display-only
 * extras), every schema-required key must be present and a refine that needs
 * one change must see one.
 */
const CONFIRM_CARD_PAYLOAD = {
  transactionUpdate: {
    keys: ["transactionId", "amount", "description", "categoryId", "transactionDate"],
    // accountId is display context for the inline editor; the confirm schema strips it.
    extras: ["accountId"],
    required: ["transactionId"],
    minOneOf: ["amount", "description", "categoryId", "transactionDate"],
  },
  goalDeposit: {
    keys: ["goalId", "accountId", "type", "amount", "currency", "depositDate", "notes"],
    extras: [],
    required: ["goalId", "accountId", "amount", "depositDate"],
  },
  recurringPause: {
    keys: ["targetId", "isActive", "name", "statusLabel"],
    extras: [],
    required: ["targetId", "isActive"],
  },
  debtPayment: {
    keys: ["debtId", "amount", "paymentDate", "accountId"],
    extras: [],
    required: ["debtId", "amount", "paymentDate"],
  },
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertPayloadMatchesConfirmSchema(card, idFields = []) {
  const spec = CONFIRM_CARD_PAYLOAD[card.kind];
  assert.ok(spec, card.kind);
  const allowed = new Set([...spec.keys, ...spec.extras]);
  for (const key of Object.keys(card.payload)) {
    assert.ok(allowed.has(key), `${card.kind}.${key} is not accepted by the confirm schema`);
  }
  for (const key of spec.required) {
    assert.ok(key in card.payload, `${card.kind} is missing ${key}`);
  }
  if (spec.minOneOf) {
    assert.ok(
      spec.minOneOf.some((key) => card.payload[key] !== undefined),
      `${card.kind} needs at least one change`,
    );
  }
  for (const key of idFields) {
    assert.match(String(card.payload[key]), UUID_RE, `${card.kind}.${key} is not a uuid`);
  }
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

test("the shipped proposal set is small and separate from the read registry", () => {
  assert.deepEqual(proposalToolNames(), [
    "proposeTransaction",
    "proposeTransfer",
    "proposeTransactionDelete",
    "proposeBudgetDelete",
    "proposeTransactionUpdate",
    "proposeGoalDeposit",
    "proposeRecurringPause",
    "proposeDebtPayment",
  ]);
  assert.deepEqual(
    POCKY_PROPOSAL_TOOLS.map((tool) => tool.kind),
    [
      "transaction",
      "transfer",
      "transactionDelete",
      "budgetDelete",
      "transactionUpdate",
      "goalDeposit",
      "recurringPause",
      "debtPayment",
    ],
  );
  // They never leak into the read-only tool catalog.
  for (const name of proposalToolNames()) assert.equal(findPockyTool(name), undefined);
  assert.equal(findProposalTool("getAccountBalances"), undefined);
  assert.equal(findProposalTool(" proposeTransfer "), POCKY_PROPOSAL_TOOLS[1]);
});

test("every proposal declares its arguments as Gemini function parameters", () => {
  const declarations = toGeminiFunctionDeclarations(POCKY_PROPOSAL_TOOLS);
  const byName = Object.fromEntries(declarations.map((entry) => [entry.name, entry]));
  const transaction = byName.proposeTransaction;
  assert.ok(transaction);
  for (const name of ["accountName", "categoryName", "type", "amount"]) {
    assert.ok(transaction.parameters.properties[name], name);
  }
  for (const name of ["currency", "description", "date"]) {
    assert.ok(transaction.parameters.properties[name], name);
  }
  // Optional fields stay out of `required`.
  assert.deepEqual(
    [...transaction.parameters.required].sort(),
    ["accountName", "categoryName", "type", "amount"].sort(),
  );
  assert.deepEqual(
    [...byName.proposeTransfer.parameters.required].sort(),
    ["fromAccountName", "toAccountName", "amount"].sort(),
  );

  const update = byName.proposeTransactionUpdate;
  assert.ok(update);
  for (const name of [
    "query",
    "amount",
    "accountName",
    "categoryName",
    "date",
    "newAmount",
    "newDescription",
    "newCategoryName",
    "newDate",
  ]) {
    assert.ok(update.parameters.properties[name], name);
  }
  // Every target/new field is optional; the schema requires at least one new value.
  assert.equal(update.parameters.required, undefined);

  assert.deepEqual(
    [...byName.proposeGoalDeposit.parameters.required].sort(),
    ["goalName", "amount"].sort(),
  );
  assert.deepEqual([...byName.proposeRecurringPause.parameters.required], ["recurringName"]);
  assert.ok(byName.proposeRecurringPause.parameters.properties.action);
  assert.deepEqual(
    [...byName.proposeDebtPayment.parameters.required].sort(),
    ["debtName", "amount"].sort(),
  );
  assert.ok(byName.proposeDebtPayment.parameters.properties.accountName);
  assert.ok(byName.proposeDebtPayment.parameters.properties.date);
});

test("every proposal parameter and tool carries a description", () => {
  const missing = [];
  for (const declaration of toGeminiFunctionDeclarations(POCKY_PROPOSAL_TOOLS)) {
    assert.ok(declaration.description.length > 20, declaration.name);
    for (const [name, property] of Object.entries(declaration.parameters?.properties ?? {})) {
      if (!property.description || property.description.length < 8) {
        missing.push(`${declaration.name}.${name}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test("proposal descriptions state when NOT to use each tool", () => {
  const byName = new Map(POCKY_PROPOSAL_TOOLS.map((tool) => [tool.name, tool.description]));
  assert.match(byName.get("proposeTransaction"), /proposeTransfer/);
  assert.match(byName.get("proposeTransaction"), /proposeDebtPayment/);
  assert.match(byName.get("proposeTransaction"), /proposeGoalDeposit/);
  assert.match(byName.get("proposeTransfer"), /OWN accounts/);
  for (const name of ["proposeTransactionDelete", "proposeBudgetDelete"]) {
    assert.match(byName.get(name), /explicitly asked to delete/, name);
  }
  assert.match(byName.get("proposeTransactionUpdate"), /never to create/);
  assert.match(byName.get("proposeGoalDeposit"), /proposeDebtPayment/);
  assert.match(byName.get("proposeRecurringPause"), /never to create or delete/);
  assert.match(byName.get("proposeDebtPayment"), /proposeTransfer/);
});

// ---------------------------------------------------------------------------
// Name resolution helpers
// ---------------------------------------------------------------------------

test("name resolution never guesses", () => {
  const entities = baseEntities();
  assert.equal(matchUniqueAccount("BCA", entities.accounts)?.id, BCA);
  assert.equal(matchUniqueAccount("nope", entities.accounts), null);
  assert.equal(resolveCategoryByName("Makan", entities.categories)?.id, MAKAN);
  assert.equal(resolveCategoryByName("nope", entities.categories), null);

  // Two accounts sharing the "BCA" prefix: a prefix tie resolves to null.
  const ambiguous = baseEntities({
    accounts: [
      ...entities.accounts,
      { id: BCA_BISNIS, name: "BCA Bisnis", currency: "IDR", isDefault: false, type: "bank", isActive: true },
    ],
  });
  assert.equal(matchUniqueAccount("BCA", ambiguous.accounts), null);
});

// ---------------------------------------------------------------------------
// proposeTransaction
// ---------------------------------------------------------------------------

test("proposeTransaction builds the deterministic transaction card", () => {
  const card = expectCard(
    propose("proposeTransaction", {
      accountName: "BCA",
      categoryName: "Makan",
      type: "expense",
      amount: 45000,
      description: "Makan siang",
    }),
    "transaction",
  );
  assert.equal(card.title, "Catat transaksi");
  assert.equal(card.description, "Pengeluaran IDR 45000 - Makan siang");
  assert.deepEqual(
    card.details.map((detail) => detail.label),
    ["Akun", "Kategori", "Tanggal"],
  );
  assert.deepEqual(card.details[0], { label: "Akun", value: "BCA Utama" });
  assert.deepEqual(card.payload, {
    accountId: BCA,
    categoryId: MAKAN,
    type: "expense",
    amount: 45000,
    currency: "IDR",
    description: "Makan siang",
    transactionDate: TODAY,
  });
  assertPayloadKeys(card);
});

test("proposeTransaction coerces a numeric string and takes an explicit date", () => {
  const card = expectCard(
    propose("proposeTransaction", {
      accountName: "Mandiri",
      categoryName: "Gaji",
      type: "income",
      amount: "1500000",
      date: "2026-03-01",
    }),
    "transaction",
  );
  assert.equal(card.payload.amount, 1500000);
  assert.equal(card.payload.transactionDate, "2026-03-01");
  assert.equal(card.payload.description, null);
  assert.match(card.description, /^Pemasukan IDR 1500000 - tanpa keterangan$/);
});

test("proposeTransaction refuses ambiguous names, unknown categories, bad currency and bad amounts", () => {
  const ambiguous = baseEntities({
    accounts: [
      { id: BCA, name: "BCA Utama", currency: "IDR" },
      { id: BCA_BISNIS, name: "BCA Bisnis", currency: "IDR" },
    ],
  });
  expectError(
    propose(
      "proposeTransaction",
      { accountName: "BCA", categoryName: "Makan", type: "expense", amount: 1000 },
      ambiguous,
    ),
    { error: "ambiguous", kind: "account", name: "BCA" },
  );
  expectError(
    propose("proposeTransaction", {
      accountName: "BCA",
      categoryName: "Nope",
      type: "expense",
      amount: 1000,
    }),
    { error: "ambiguous", kind: "category", name: "Nope" },
  );
  expectError(
    propose("proposeTransaction", {
      accountName: "BCA",
      categoryName: "Makan",
      type: "expense",
      amount: 1000,
      currency: "USD",
    }),
    {
      error: "currency_mismatch",
      account: "BCA Utama",
      accountCurrency: "IDR",
      requestedCurrency: "USD",
    },
  );
  for (const amount of [0, -5, "abc"]) {
    expectError(
      propose("proposeTransaction", {
        accountName: "BCA",
        categoryName: "Makan",
        type: "expense",
        amount,
      }),
      /Invalid arguments for proposeTransaction/,
    );
  }
  expectError(
    propose("proposeTransaction", {
      accountName: "BCA",
      categoryName: "Makan",
      type: "expense",
      amount: 1000,
      date: "2026-02-31",
    }),
    /Invalid arguments/,
  );
});

// ---------------------------------------------------------------------------
// proposeTransfer
// ---------------------------------------------------------------------------

test("proposeTransfer builds the deterministic transfer card", () => {
  const card = expectCard(
    propose("proposeTransfer", {
      fromAccountName: "BCA",
      toAccountName: "Mandiri",
      amount: 100000,
    }),
    "transfer",
  );
  assert.equal(card.title, "Transfer dana");
  assert.equal(card.description, "BCA Utama → Mandiri IDR 100000");
  assert.deepEqual(card.payload, {
    fromAccountId: BCA,
    toAccountId: MANDIRI,
    amount: 100000,
    description: null,
    transferDate: TODAY,
    transferDateLocal: TODAY,
  });
  assertPayloadKeys(card);
});

test("proposeTransfer refuses cross-currency, same-account and mismatched amounts", () => {
  expectError(
    propose("proposeTransfer", {
      fromAccountName: "BCA",
      toAccountName: "DBS",
      amount: 100000,
    }),
    {
      error: "cross_currency_transfer",
      from: "BCA Utama",
      fromCurrency: "IDR",
      to: "DBS",
      toCurrency: "SGD",
    },
  );
  expectError(
    propose("proposeTransfer", {
      fromAccountName: "BCA",
      toAccountName: "BCA Utama",
      amount: 100000,
    }),
    { error: "same_account", account: "BCA Utama" },
  );
  expectError(
    propose("proposeTransfer", {
      fromAccountName: "BCA",
      toAccountName: "Mandiri",
      amount: 100000,
      currency: "SGD",
    }),
    {
      error: "currency_mismatch",
      account: "BCA Utama",
      accountCurrency: "IDR",
      requestedCurrency: "SGD",
    },
  );
});

// ---------------------------------------------------------------------------
// proposeTransactionDelete
// ---------------------------------------------------------------------------

function recentEntities(rows) {
  return baseEntities({ recentTransactions: rows });
}

const KOPI_ROW = {
  id: TX_KOPI,
  description: "Kopi Kenangan",
  amount: 25000,
  currency: "IDR",
  transaction_date: "2026-03-10",
  account_id: BCA,
  category_id: MAKAN,
};

test("proposeTransactionDelete resolves exactly one recent row", () => {
  const card = expectCard(
    propose("proposeTransactionDelete", { query: "kopi" }, recentEntities([KOPI_ROW])),
    "transactionDelete",
  );
  assert.equal(card.title, "Hapus transaksi");
  assert.match(card.description, /Kopi Kenangan - IDR 25000/);
  assert.deepEqual(card.payload, {
    transactionId: TX_KOPI,
    amount: 25000,
    description: "Kopi Kenangan",
    transactionDate: "2026-03-10",
    accountId: BCA,
  });
  assertPayloadKeys(card);
});

test("proposeTransactionDelete refuses zero, several or unavailable rows", () => {
  expectError(
    propose("proposeTransactionDelete", { query: "nasi" }, recentEntities([KOPI_ROW])),
    { error: "no_match", kind: "transaction" },
  );
  expectError(
    propose(
      "proposeTransactionDelete",
      { query: "kopi" },
      recentEntities([KOPI_ROW, { ...KOPI_ROW, id: TX_KOPI_2, transaction_date: "2026-03-11" }]),
    ),
    { error: "ambiguous", kind: "transaction", matches: 2 },
  );
  expectError(propose("proposeTransactionDelete", { query: "kopi" }), {
    error: "not_available",
    resource: "transactions",
  });
  // An amount narrows the two rows back to one.
  const card = expectCard(
    propose(
      "proposeTransactionDelete",
      { query: "kopi", amount: 25000, date: "2026-03-11" },
      recentEntities([KOPI_ROW, { ...KOPI_ROW, id: TX_KOPI_2, transaction_date: "2026-03-11" }]),
    ),
    "transactionDelete",
  );
  assert.equal(card.payload.transactionId, TX_KOPI_2);
});

// ---------------------------------------------------------------------------
// proposeBudgetDelete
// ---------------------------------------------------------------------------

function budgetEntities(rows) {
  return baseEntities({ budgets: rows });
}

const BUDGET_ROW = {
  id: BUDGET_1,
  category_id: MAKAN,
  amount: 500000,
  currency: "IDR",
  period_start_date: "2026-03-01",
};

test("proposeBudgetDelete resolves exactly one budget row", () => {
  const card = expectCard(
    propose("proposeBudgetDelete", { categoryName: "Makan" }, budgetEntities([BUDGET_ROW])),
    "budgetDelete",
  );
  assert.equal(card.title, "Hapus budget");
  assert.deepEqual(card.payload, {
    targetId: BUDGET_1,
    name: "Makan",
    amountLabel: "IDR 500000",
    dateLabel: "2026-03-01",
  });
  assertPayloadKeys(card);
});

test("proposeBudgetDelete refuses ambiguous or unknown rows", () => {
  expectError(
    propose(
      "proposeBudgetDelete",
      { categoryName: "Makan" },
      budgetEntities([BUDGET_ROW, { ...BUDGET_ROW, id: BUDGET_2, period_start_date: "2026-02-01" }]),
    ),
    { error: "ambiguous", kind: "budget", matches: 2 },
  );
  expectError(
    propose("proposeBudgetDelete", { categoryName: "Nope" }, budgetEntities([BUDGET_ROW])),
    { error: "ambiguous", kind: "category", name: "Nope" },
  );
  expectError(propose("proposeBudgetDelete", { categoryName: "Makan" }), {
    error: "not_available",
    resource: "budgets",
  });
  // The period narrows two rows back to one; YYYY-MM-DD works too.
  const rows = [BUDGET_ROW, { ...BUDGET_ROW, id: BUDGET_2, period_start_date: "2026-02-01" }];
  for (const period of ["2026-02", "2026-02-01"]) {
    const card = expectCard(
      propose("proposeBudgetDelete", { categoryName: "Makan", period }, budgetEntities(rows)),
      "budgetDelete",
    );
    assert.equal(card.payload.targetId, BUDGET_2);
  }
});

// ---------------------------------------------------------------------------
// proposeTransactionUpdate
// ---------------------------------------------------------------------------

const KOPI_TARGET = {
  id: TX_KOPI,
  description: "Kopi Kenangan",
  amount: 25000,
  currency: "IDR",
  transactionDate: "2026-03-10T04:00:00+07:00",
  accountId: BCA,
  categoryId: MAKAN,
};

/** Entities with a resolver that records every call and returns `target`. */
function updateEntities({ target = KOPI_TARGET, overrides = {} } = {}) {
  const calls = [];
  const entities = baseEntities({
    resolveTransactionTarget: (input) => {
      calls.push(input);
      return typeof target === "function" ? target(input) : target;
    },
    ...overrides,
  });
  return { entities, calls };
}

test("proposeTransactionUpdate resolves one row and mirrors the update card", () => {
  const { entities, calls } = updateEntities();
  const card = expectCard(
    propose("proposeTransactionUpdate", { query: "kopi", newAmount: 30000 }, entities),
    "transactionUpdate",
  );
  assert.deepEqual(calls, [{ text: "kopi" }]);
  assert.equal(card.title, "Ubah transaksi");
  assert.match(
    card.description,
    /Kopi Kenangan - IDR 25000\nNominal: IDR 25000 → IDR 30000/,
  );
  assert.deepEqual(card.details.map((detail) => detail.label), [
    "Tanggal",
    "Keterangan",
    "Nominal",
    "Akun",
    "Kategori",
  ]);
  assert.deepEqual(card.payload, {
    transactionId: TX_KOPI,
    amount: 30000,
    description: "Kopi Kenangan",
    accountId: BCA,
  });
  assertPayloadMatchesConfirmSchema(card, ["transactionId"]);
});

test("proposeTransactionUpdate resolves names and carries category/date changes", () => {
  const { entities, calls } = updateEntities();
  const card = expectCard(
    propose(
      "proposeTransactionUpdate",
      {
        query: "kopi",
        accountName: "BCA",
        categoryName: "Makan",
        newDescription: "Kopi Susu",
        newCategoryName: "Gaji",
        newDate: "2026-03-12",
      },
      entities,
    ),
    "transactionUpdate",
  );
  // The target half is handed to the shared finder with canonical names.
  assert.deepEqual(calls, [{ text: "kopi BCA Utama Makan" }]);
  assert.equal(card.payload.categoryId, GAJI);
  assert.equal(card.payload.transactionDate, "2026-03-12");
  assert.equal(card.payload.description, "Kopi Susu");
  assertPayloadMatchesConfirmSchema(card, ["transactionId", "categoryId"]);
});

test("proposeTransactionUpdate passes a target date to the resolver", () => {
  const { entities, calls } = updateEntities();
  const card = expectCard(
    propose("proposeTransactionUpdate", { date: "2026-03-10", newAmount: 30000 }, entities),
    "transactionUpdate",
  );
  assert.deepEqual(calls, [{ text: "", date: "2026-03-10" }]);
  assert.equal(card.payload.amount, 30000);
});

test("proposeTransactionUpdate refuses unresolved targets and bad values", () => {
  const { entities } = updateEntities();
  expectError(propose("proposeTransactionUpdate", { newAmount: 1000 }), {
    error: "not_available",
    resource: "transactions",
  });
  expectError(
    propose("proposeTransactionUpdate", { newAmount: 1000 }, entities),
    { error: "missing_target", tool: "proposeTransactionUpdate" },
  );
  expectError(
    propose(
      "proposeTransactionUpdate",
      { query: "kopi", newAmount: 1000 },
      updateEntities({ target: null }).entities,
    ),
    { error: "no_unique_match", kind: "transaction" },
  );
  expectError(
    propose("proposeTransactionUpdate", { accountName: "Nope", newAmount: 1000 }, entities),
    { error: "ambiguous", kind: "account", name: "Nope" },
  );
  expectError(
    propose("proposeTransactionUpdate", { categoryName: "Nope", newAmount: 1000 }, entities),
    { error: "ambiguous", kind: "category", name: "Nope" },
  );
  expectError(
    propose("proposeTransactionUpdate", { query: "kopi", newCategoryName: "Nope" }, entities),
    { error: "ambiguous", kind: "category", name: "Nope" },
  );
  expectError(propose("proposeTransactionUpdate", { query: "kopi" }, entities), /At least one new value/);
  for (const newAmount of [0, -5, "abc"]) {
    expectError(
      propose("proposeTransactionUpdate", { query: "kopi", newAmount }, entities),
      /Invalid arguments for proposeTransactionUpdate/,
    );
  }
  expectError(
    propose("proposeTransactionUpdate", { query: "kopi", newDate: "2026-02-31" }, entities),
    /Invalid arguments/,
  );
});

// ---------------------------------------------------------------------------
// proposeGoalDeposit
// ---------------------------------------------------------------------------

const GOAL_MOTOR_ROW = { id: GOAL_MOTOR, name: "Motor", currency: "IDR", status: "in_progress" };
const GOAL_DONE_ROW = { id: GOAL_LIBURAN, name: "Liburan", currency: "IDR", status: "completed" };

test("proposeGoalDeposit builds the deterministic deposit card", () => {
  const card = expectCard(
    propose(
      "proposeGoalDeposit",
      { goalName: "Motor", amount: 500000 },
      baseEntities({ goals: [GOAL_MOTOR_ROW] }),
    ),
    "goalDeposit",
  );
  assert.equal(card.title, "Setor ke goal");
  assert.equal(card.description, "Motor IDR 500000");
  assert.deepEqual(card.payload, {
    goalId: GOAL_MOTOR,
    accountId: BCA,
    type: "deposit",
    amount: 500000,
    currency: "IDR",
    depositDate: TODAY,
    notes: null,
  });
  assertPayloadMatchesConfirmSchema(card, ["goalId", "accountId"]);

  const explicit = expectCard(
    propose(
      "proposeGoalDeposit",
      { goalName: "Motor", amount: 10, accountName: "Mandiri", date: "2026-03-01" },
      baseEntities({ goals: [GOAL_MOTOR_ROW] }),
    ),
    "goalDeposit",
  );
  assert.equal(explicit.payload.accountId, MANDIRI);
  assert.equal(explicit.payload.depositDate, "2026-03-01");
});

test("proposeGoalDeposit refuses closed, ambiguous or unavailable goals and currency mismatches", () => {
  expectError(propose("proposeGoalDeposit", { goalName: "Motor", amount: 1000 }), {
    error: "not_available",
    resource: "goals",
  });
  expectError(
    propose(
      "proposeGoalDeposit",
      { goalName: "Liburan", amount: 1000 },
      baseEntities({ goals: [GOAL_DONE_ROW] }),
    ),
    { error: "not_open", kind: "goal", name: "Liburan", status: "completed" },
  );
  expectError(
    propose(
      "proposeGoalDeposit",
      { goalName: "Motor", amount: 1000, accountName: "DBS" },
      baseEntities({ goals: [GOAL_MOTOR_ROW] }),
    ),
    {
      error: "currency_mismatch",
      account: "DBS",
      accountCurrency: "SGD",
      requestedCurrency: "IDR",
    },
  );
  expectError(
    propose("proposeGoalDeposit", { goalName: "Motor", amount: 0 }, baseEntities({ goals: [GOAL_MOTOR_ROW] })),
    /Invalid arguments/,
  );
  // Two open goals sharing the name never resolve to a guess.
  expectError(
    propose(
      "proposeGoalDeposit",
      { goalName: "Motor", amount: 1000 },
      baseEntities({ goals: [GOAL_MOTOR_ROW, { ...GOAL_MOTOR_ROW, id: GOAL_LIBURAN }] }),
    ),
    { error: "ambiguous", kind: "goal", name: "Motor" },
  );
  // No account in the goal currency.
  expectError(
    propose(
      "proposeGoalDeposit",
      { goalName: "Motor", amount: 1000 },
      baseEntities({
        goals: [GOAL_MOTOR_ROW],
        accounts: [{ id: DBS, name: "DBS", currency: "SGD", isDefault: true }],
      }),
    ),
    { error: "no_funding_account", currency: "IDR" },
  );
});

// ---------------------------------------------------------------------------
// proposeRecurringPause
// ---------------------------------------------------------------------------

const REC_NETFLIX_ROW = {
  id: REC_NETFLIX,
  name: "Netflix",
  amount: 186000,
  currency: "IDR",
  account_id: BCA,
  is_active: true,
};
const REC_SPOTIFY_ROW = {
  id: REC_SPOTIFY,
  name: "Spotify",
  amount: 54990,
  currency: "IDR",
  account_id: BCA,
  is_active: false,
};

test("proposeRecurringPause pauses (or resumes) exactly one schedule", () => {
  const pause = expectCard(
    propose(
      "proposeRecurringPause",
      { recurringName: "Netflix" },
      baseEntities({ recurring: [REC_NETFLIX_ROW, REC_SPOTIFY_ROW] }),
    ),
    "recurringPause",
  );
  assert.equal(pause.title, "Jeda langganan");
  assert.equal(pause.description, "Netflix - IDR 186000 - Nonaktif");
  assert.deepEqual(pause.payload, {
    targetId: REC_NETFLIX,
    isActive: false,
    name: "Netflix",
    statusLabel: "Nonaktif",
  });
  assertPayloadMatchesConfirmSchema(pause, ["targetId"]);

  const resume = expectCard(
    propose(
      "proposeRecurringPause",
      { recurringName: "Spotify", action: "resume" },
      baseEntities({ recurring: [REC_NETFLIX_ROW, REC_SPOTIFY_ROW] }),
    ),
    "recurringPause",
  );
  assert.equal(resume.title, "Aktifkan langganan");
  assert.equal(resume.payload.isActive, true);
  assert.equal(resume.payload.statusLabel, "Aktif");
});

test("proposeRecurringPause refuses unavailable, unmatched or already-matching schedules", () => {
  expectError(propose("proposeRecurringPause", { recurringName: "Netflix" }), {
    error: "not_available",
    resource: "recurring",
  });
  expectError(
    propose("proposeRecurringPause", { recurringName: "Nope" }, baseEntities({ recurring: [REC_NETFLIX_ROW] })),
    { error: "ambiguous", kind: "recurring schedule", name: "Nope" },
  );
  expectError(
    propose("proposeRecurringPause", { recurringName: "Spotify" }, baseEntities({ recurring: [REC_SPOTIFY_ROW] })),
    {
      error: "state_mismatch",
      kind: "recurring",
      name: "Spotify",
      isActive: false,
      requestedActive: false,
    },
  );
  expectError(
    propose(
      "proposeRecurringPause",
      { recurringName: "Netflix", action: "resume" },
      baseEntities({ recurring: [REC_NETFLIX_ROW] }),
    ),
    {
      error: "state_mismatch",
      kind: "recurring",
      name: "Netflix",
      isActive: true,
      requestedActive: true,
    },
  );
  expectError(
    propose(
      "proposeRecurringPause",
      { recurringName: "Netflix", action: "stop" },
      baseEntities({ recurring: [REC_NETFLIX_ROW] }),
    ),
    /Invalid arguments/,
  );
  expectError(
    propose(
      "proposeRecurringPause",
      { recurringName: "Netflix" },
      baseEntities({ recurring: [REC_NETFLIX_ROW, { ...REC_NETFLIX_ROW, id: REC_SPOTIFY }] }),
    ),
    { error: "ambiguous", kind: "recurring schedule", name: "Netflix" },
  );
});

// ---------------------------------------------------------------------------
// proposeDebtPayment
// ---------------------------------------------------------------------------

const DEBT_KARTU_ROW = {
  id: DEBT_KARTU,
  name: "Kartu Kredit",
  currency: "IDR",
  status: "active",
  type: "debt",
};
const DEBT_LUNAS_ROW = {
  id: DEBT_PIUTANG,
  name: "Piutang Budi",
  currency: "IDR",
  status: "paid",
  type: "receivable",
};

test("proposeDebtPayment builds the deterministic payment card", () => {
  const card = expectCard(
    propose(
      "proposeDebtPayment",
      { debtName: "Kartu Kredit", amount: 250000 },
      baseEntities({ debts: [DEBT_KARTU_ROW] }),
    ),
    "debtPayment",
  );
  assert.equal(card.title, "Bayar utang");
  assert.equal(card.description, "Kartu Kredit IDR 250000");
  assert.deepEqual(card.details.map((detail) => detail.label), [
    "Utang",
    "Nominal",
    "Akun",
    "Tanggal bayar",
  ]);
  assert.deepEqual(card.payload, {
    debtId: DEBT_KARTU,
    amount: 250000,
    paymentDate: TODAY,
    accountId: BCA,
  });
  assertPayloadMatchesConfirmSchema(card, ["debtId", "accountId"]);
});

test("proposeDebtPayment refuses settled, ambiguous and mismatched targets", () => {
  expectError(propose("proposeDebtPayment", { debtName: "Kartu Kredit", amount: 1000 }), {
    error: "not_available",
    resource: "debts",
  });
  expectError(
    propose(
      "proposeDebtPayment",
      { debtName: "Piutang Budi", amount: 1000 },
      baseEntities({ debts: [DEBT_LUNAS_ROW] }),
    ),
    { error: "not_active", kind: "debt", name: "Piutang Budi", status: "paid" },
  );
  expectError(
    propose(
      "proposeDebtPayment",
      { debtName: "Kartu Kredit", amount: 1000, accountName: "DBS" },
      baseEntities({ debts: [DEBT_KARTU_ROW] }),
    ),
    {
      error: "currency_mismatch",
      account: "DBS",
      accountCurrency: "SGD",
      requestedCurrency: "IDR",
    },
  );
  expectError(
    propose(
      "proposeDebtPayment",
      { debtName: "Kartu Kredit", amount: 0 },
      baseEntities({ debts: [DEBT_KARTU_ROW] }),
    ),
    /Invalid arguments/,
  );
  expectError(
    propose(
      "proposeDebtPayment",
      { debtName: "Kartu Kredit", amount: 1000 },
      baseEntities({ debts: [DEBT_KARTU_ROW, { ...DEBT_KARTU_ROW, id: DEBT_PIUTANG }] }),
    ),
    { error: "ambiguous", kind: "debt", name: "Kartu Kredit" },
  );
});
