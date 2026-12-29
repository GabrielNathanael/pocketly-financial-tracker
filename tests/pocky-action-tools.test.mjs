import test from "node:test";
import assert from "node:assert/strict";
import {
  POCKY_PROPOSAL_TOOLS,
  findProposalTool,
  matchUniqueAccount,
  proposalToolNames,
  proposalToolsForFamilies,
  POCKY_PROPOSAL_TOOLS_PER_TURN_MAX,
  RESOLUTION_NAMES_MAX,
  resolveCategoryByName,
} from "../src/lib/pocky/ai/action-tools.ts";
import { POCKY_CARD_PAYLOAD_SCHEMAS } from "../src/lib/pocky/action-schemas.ts";
import { POCKY_ACTION_MANIFEST_ENTRIES } from "../src/lib/pocky/action-manifest.ts";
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
  // Every proposal payload must pass the exact schema the confirm path uses.
  const schema = POCKY_CARD_PAYLOAD_SCHEMAS[kind];
  assert.ok(schema, `no confirm payload schema for ${kind}`);
  const parsed = schema.safeParse(result.card.payload);
  assert.ok(
    parsed.success,
    `${kind} payload rejected by its confirm schema: ${parsed.error?.message}`,
  );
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
    "proposeStockTrade",
    "proposeCryptoTrade",
    "proposeEtfTrade",
    "proposeInvestmentAsset",
    "proposeInvestmentAssetEvent",
    "proposeInvestmentAssetEventUpdate",
    "proposeInvestmentAssetEventDelete",
    "proposeLegacyInvestmentIncome",
    "proposeLegacyInvestmentIncomeDelete",
    "proposeStockTradeUpdate",
    "proposeCryptoTradeUpdate",
    "proposeEtfTradeUpdate",
    "proposeDepositRollover",
    "proposeTagRuleCreate",
    "proposeTagRuleToggle",
    "proposeTagRuleDelete",
    "proposeAccountUpdate",
    "proposeCategoryUpdate",
    "proposeGoalUpdate",
    "proposeDebtUpdate",
    "proposeTagMerge",
    "proposeTagRemove",
    "proposePinnedTemplate",
    "proposePinnedTemplateDelete",
    "proposeRefreshPrices",
    "proposeGoalDelete",
    "proposeGoalDepositDelete",
    "proposeRecurringDelete",
    "proposeDebtDelete",
    "proposeDebtPaymentDelete",
    "proposeStockTradeDelete",
    "proposeCryptoTradeDelete",
    "proposeEtfTradeDelete",
    "proposeTransferDelete",
    "proposeInvestmentCashTransferDelete",
    "proposeBudget",
    "proposeGoal",
    "proposeRecurring",
    "proposeAccount",
    "proposeDebt",
    "proposeCategory",
    "propose_action",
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
      "stockTrade",
      "cryptoTrade",
      "etfTrade",
      "investmentAsset",
      "investmentAssetEvent",
      "investmentAssetEventUpdate",
      "investmentAssetEventDelete",
      "legacyInvestmentIncome",
      "legacyInvestmentIncomeDelete",
      "stockTradeUpdate",
      "cryptoTradeUpdate",
      "etfTradeUpdate",
      "depositRollover",
      "tagRule",
      "tagRuleToggle",
      "tagRuleDelete",
      "accountUpdate",
      "categoryUpdate",
      "goalUpdate",
      "debtUpdate",
      "tagMerge",
      "tagRemove",
      "pinnedTemplate",
      "pinnedTemplateDelete",
      "refreshPrices",
      "goalDelete",
      "goalDepositDelete",
      "recurringDelete",
      "debtDelete",
      "debtPaymentDelete",
      "stockTradeDelete",
      "cryptoTradeDelete",
      "etfTradeDelete",
      "transferDelete",
      "investmentCashTransferDelete",
      "budget",
      "goal",
      "recurring",
      "account",
      "debt",
      "category",
      "investmentCashTransfer",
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

  // Batch 2/3 declarations: the target name is required, changes are optional.
  for (const [name, required] of [
    ["proposeAccountUpdate", ["accountName"]],
    ["proposeCategoryUpdate", ["categoryName"]],
    ["proposeGoalUpdate", ["goalName"]],
    ["proposeDebtUpdate", ["debtName"]],
    ["proposePinnedTemplateDelete", ["templateName"]],
    ["proposeTagRemove", ["tag"]],
    ["proposeRefreshPrices", ["scope"]],
  ]) {
    assert.deepEqual([...byName[name].parameters.required], required, name);
  }
  assert.deepEqual(
    [...byName.proposeTagMerge.parameters.required].sort(),
    ["sourceTags", "targetTag"].sort(),
  );
  assert.deepEqual(
    [...byName.proposePinnedTemplate.parameters.required].sort(),
    ["accountName", "categoryName", "type", "amount"].sort(),
  );
  assert.equal(byName.proposeAccountUpdate.parameters.properties.newType.enum.length, 5);
  assert.deepEqual(
    byName.proposeRefreshPrices.parameters.properties.scope.enum,
    ["assets", "forex"],
  );

  // Batch 4 declarations: the entity name is required, the narrowing is optional.
  for (const [name, required] of [
    ["proposeGoalDelete", ["goalName"]],
    ["proposeGoalDepositDelete", ["goalName"]],
    ["proposeRecurringDelete", ["recurringName"]],
    ["proposeDebtDelete", ["debtName"]],
    ["proposeDebtPaymentDelete", ["debtName"]],
    ["proposeStockTradeDelete", ["ticker"]],
    ["proposeCryptoTradeDelete", ["symbol"]],
    ["proposeEtfTradeDelete", ["ticker"]],
    ["proposeTransferDelete", []],
    ["proposeInvestmentCashTransferDelete", []],
  ]) {
    assert.deepEqual([...(byName[name].parameters.required ?? [])], required, name);
  }
  for (const name of ["proposeStockTradeDelete", "proposeCryptoTradeDelete", "proposeEtfTradeDelete"]) {
    for (const param of ["accountName", "amount", "date"]) {
      assert.ok(byName[name].parameters.properties[param], `${name}.${param}`);
    }
  }
  for (const name of ["proposeTransferDelete", "proposeInvestmentCashTransferDelete"]) {
    for (const param of ["fromAccountName", "toAccountName", "amount", "description", "date"]) {
      assert.ok(byName[name].parameters.properties[param], `${name}.${param}`);
    }
  }

  // Batch 5 declarations: the entity name (and amount/account) are required.
  for (const [name, required] of [
    ["proposeBudget", ["categoryName", "amount"]],
    ["proposeGoal", ["name", "targetAmount"]],
    ["proposeRecurring", ["name", "amount", "accountName"]],
    ["proposeAccount", ["name", "type"]],
    ["proposeDebt", ["counterpartyName", "initialAmount"]],
    ["proposeCategory", ["name"]],
  ]) {
    assert.deepEqual([...(byName[name].parameters.required ?? [])], required, name);
  }

  // Batch 6 declarations: the tag rule name, and the generic kind + args.
  for (const [name, required] of [
    ["proposeTagRuleDelete", ["ruleName"]],
    ["propose_action", ["kind", "args"]],
  ]) {
    assert.deepEqual([...(byName[name].parameters.required ?? [])], required, name);
  }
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
    { error: "unknown_category", name: "Nope" },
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
    { error: "unknown_category", name: "Nope" },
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
    { error: "unknown_account", name: "Nope" },
  );
  expectError(
    propose("proposeTransactionUpdate", { categoryName: "Nope", newAmount: 1000 }, entities),
    { error: "unknown_category", name: "Nope" },
  );
  expectError(
    propose("proposeTransactionUpdate", { query: "kopi", newCategoryName: "Nope" }, entities),
    { error: "unknown_category", name: "Nope" },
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

// ---------------------------------------------------------------------------
// Batch 1: investment trades & tag rules
// ---------------------------------------------------------------------------

const RDN = "18181818-1818-4818-8818-181818181818";
const STOCK_BBCA = "19191919-1919-4919-8919-191919191919";
const CRYPTO_BTC = "20202020-2020-4020-8020-202020202020";
const ETF_VOO = "21212121-2121-4121-8121-212121212121";
const TAG_RULE_MAKAN = "23232323-2323-4323-8323-232323232323";
const TAG_RULE_GRAB = "24242424-2424-4424-8424-242424242424";

/** The base accounts plus one active investment (RDN) account. */
function investmentEntities(overrides = {}) {
  const base = baseEntities();
  return baseEntities({
    accounts: [
      ...base.accounts,
      {
        id: RDN,
        name: "RDN",
        currency: "IDR",
        isDefault: false,
        type: "investment",
        isActive: true,
      },
    ],
    ...overrides,
  });
}

const STOCK_BBCA_ROW = {
  id: STOCK_BBCA,
  ticker: "BBCA",
  account_id: RDN,
  lots: 5,
  total_shares: 500,
  avg_buy_price: 8000,
  currency: "IDR",
};
const CRYPTO_BTC_ROW = {
  id: CRYPTO_BTC,
  symbol: "BTC",
  name: "Bitcoin",
  account_id: RDN,
  quantity: 1.5,
  average_buy_price: 500000000,
  price_currency: "IDR",
};
const ETF_VOO_ROW = {
  id: ETF_VOO,
  ticker: "VOO",
  account_id: RDN,
  quantity: 10,
  avg_buy_price: 1500000,
  currency: "IDR",
};
const TAG_RULE_MAKAN_ROW = {
  id: TAG_RULE_MAKAN,
  field: "category",
  operator: "equals",
  value: MAKAN,
  tags: ["makan"],
  is_active: true,
  priority: 1,
};
const TAG_RULE_GRAB_ROW = {
  id: TAG_RULE_GRAB,
  field: "description",
  operator: "contains",
  value: "grab",
  tags: ["transport"],
  is_active: false,
  priority: 2,
};

function tagRuleEntities(rows = [TAG_RULE_MAKAN_ROW, TAG_RULE_GRAB_ROW]) {
  return baseEntities({ tagRules: rows });
}

test("proposeStockTrade buys from the investment account and mirrors the payload", () => {
  const card = expectCard(
    propose(
      "proposeStockTrade",
      { side: "buy", ticker: "bbca", lots: 2, netAmount: 1800000 },
      investmentEntities(),
    ),
    "stockTrade",
  );
  assert.equal(card.title, "Beli saham");
  assert.equal(card.description, "BBCA IDR 1800000");
  assert.deepEqual(card.payload, {
    side: "buy",
    ticker: "BBCA",
    accountId: RDN,
    lots: 2,
    netAmount: 1800000,
    tradeDate: TODAY,
  });
});

test("proposeStockTrade sells one resolved holding and refuses impossible sells", () => {
  const entities = investmentEntities({ stockHoldings: [STOCK_BBCA_ROW] });
  const card = expectCard(
    propose(
      "proposeStockTrade",
      { side: "sell", ticker: "BBCA", lots: 1, netAmount: 900000 },
      entities,
    ),
    "stockTrade",
  );
  assert.equal(card.title, "Jual saham");
  assert.deepEqual(card.payload, {
    side: "sell",
    ticker: "BBCA",
    holdingId: STOCK_BBCA,
    lots: 1,
    netAmount: 900000,
    tradeDate: TODAY,
  });

  expectError(
    propose("proposeStockTrade", { side: "sell", ticker: "BBCA", lots: 1, netAmount: 1000 }),
    { error: "not_available", resource: "stock holdings" },
  );
  expectError(
    propose(
      "proposeStockTrade",
      { side: "sell", ticker: "NOPE", lots: 1, netAmount: 1000 },
      entities,
    ),
    { error: "ambiguous", kind: "stock holding", name: "NOPE" },
  );
  expectError(
    propose(
      "proposeStockTrade",
      { side: "sell", ticker: "BBCA", lots: 99, netAmount: 1000 },
      entities,
    ),
    { error: "insufficient_lots" },
  );
});

test("proposeStockTrade refuses a bank account, a missing one and bad arguments", () => {
  expectError(
    propose(
      "proposeStockTrade",
      { side: "buy", ticker: "BBCA", lots: 1, netAmount: 1000, accountName: "BCA" },
      investmentEntities(),
    ),
    { error: "account_type_not_allowed", account: "BCA Utama", type: "bank", allowedTypes: ["investment"] },
  );
  expectError(
    propose(
      "proposeStockTrade",
      { side: "buy", ticker: "BBCA", lots: 1, netAmount: 1000 },
      baseEntities(),
    ),
    { error: "no_investment_account" },
  );
  expectError(
    propose(
      "proposeStockTrade",
      { side: "hold", ticker: "BBCA", lots: 1, netAmount: 1000 },
      investmentEntities(),
    ),
    /Invalid arguments/,
  );
  expectError(
    propose(
      "proposeStockTrade",
      { side: "buy", ticker: "BBCA", lots: 0, netAmount: 1000 },
      investmentEntities(),
    ),
    /Invalid arguments/,
  );
});

test("proposeCryptoTrade derives the unit price and mirrors the confirm payload", () => {
  const entities = investmentEntities({ cryptoHoldings: [CRYPTO_BTC_ROW] });
  const buy = expectCard(
    propose(
      "proposeCryptoTrade",
      { side: "buy", symbol: "eth", quantity: 0.5, grossAmount: 250000000 },
      entities,
    ),
    "cryptoTrade",
  );
  assert.equal(buy.title, "Beli crypto");
  assert.deepEqual(buy.payload, {
    side: "buy",
    symbol: "ETH",
    accountId: RDN,
    quantity: 0.5,
    grossAmount: 250000000,
    pricePerUnit: 500000000,
    tradeDate: TODAY,
  });

  const sell = expectCard(
    propose(
      "proposeCryptoTrade",
      { side: "sell", symbol: "BTC", quantity: 0.5, pricePerUnit: 600000000 },
      entities,
    ),
    "cryptoTrade",
  );
  assert.deepEqual(sell.payload, {
    side: "sell",
    symbol: "BTC",
    name: "Bitcoin",
    holdingId: CRYPTO_BTC,
    quantity: 0.5,
    grossAmount: 300000000,
    pricePerUnit: 600000000,
    tradeDate: TODAY,
  });
});

test("proposeCryptoTrade refuses inconsistency, oversized sells and missing amounts", () => {
  const entities = investmentEntities({ cryptoHoldings: [CRYPTO_BTC_ROW] });
  expectError(
    propose(
      "proposeCryptoTrade",
      { side: "buy", symbol: "ETH", quantity: 2, grossAmount: 100, pricePerUnit: 1000 },
      entities,
    ),
    { error: "inconsistent_amounts" },
  );
  expectError(
    propose(
      "proposeCryptoTrade",
      { side: "sell", symbol: "BTC", quantity: 5, grossAmount: 100 },
      entities,
    ),
    { error: "insufficient_quantity" },
  );
  expectError(
    propose("proposeCryptoTrade", { side: "buy", symbol: "ETH", quantity: 1 }, entities),
    /grossAmount or pricePerUnit/,
  );
  expectError(
    propose("proposeCryptoTrade", { side: "sell", symbol: "BTC", quantity: 1, grossAmount: 100 }),
    { error: "not_available", resource: "crypto holdings" },
  );
});

test("proposeEtfTrade buys and sells with the holding's account", () => {
  const entities = investmentEntities({ etfHoldings: [ETF_VOO_ROW] });
  const buy = expectCard(
    propose(
      "proposeEtfTrade",
      { side: "buy", ticker: "qqq", quantity: 2, grossAmount: 3000000 },
      entities,
    ),
    "etfTrade",
  );
  assert.equal(buy.title, "Beli ETF");
  assert.deepEqual(buy.payload, {
    side: "buy",
    ticker: "QQQ",
    accountId: RDN,
    quantity: 2,
    grossAmount: 3000000,
    pricePerUnit: 1500000,
    tradeDate: TODAY,
  });

  const sell = expectCard(
    propose(
      "proposeEtfTrade",
      { side: "sell", ticker: "VOO", quantity: 5, grossAmount: 7500000 },
      entities,
    ),
    "etfTrade",
  );
  assert.equal(sell.title, "Jual ETF");
  assert.deepEqual(sell.payload, {
    side: "sell",
    ticker: "VOO",
    holdingId: ETF_VOO,
    accountId: RDN,
    quantity: 5,
    grossAmount: 7500000,
    pricePerUnit: 1500000,
    tradeDate: TODAY,
  });
});

test("proposeEtfTrade refuses missing holdings/accounts and oversized sells", () => {
  expectError(
    propose("proposeEtfTrade", { side: "sell", ticker: "VOO", quantity: 1, grossAmount: 100 }),
    { error: "not_available", resource: "etf holdings" },
  );
  expectError(
    propose(
      "proposeEtfTrade",
      { side: "buy", ticker: "VOO", quantity: 1, grossAmount: 100 },
      baseEntities(),
    ),
    { error: "no_investment_account" },
  );
  expectError(
    propose(
      "proposeEtfTrade",
      { side: "sell", ticker: "VOO", quantity: 50, grossAmount: 100 },
      investmentEntities({ etfHoldings: [ETF_VOO_ROW] }),
    ),
    { error: "insufficient_quantity" },
  );
});

test("proposeTagRuleCreate resolves names and normalizes tags", () => {
  const description = expectCard(
    propose("proposeTagRuleCreate", {
      field: "description",
      value: "grab",
      tags: ["Transport", "#food"],
    }),
    "tagRule",
  );
  assert.equal(description.title, "Buat rule tag");
  assert.equal(description.description, "Keterangan: grab → #transport, #food");
  assert.deepEqual(description.payload, {
    field: "description",
    operator: "contains",
    value: "grab",
    tags: ["transport", "food"],
    isActive: true,
  });

  // Non-description rules always store equals, whatever the model said.
  const category = expectCard(
    propose("proposeTagRuleCreate", {
      field: "category",
      value: "Makan",
      tags: ["makan"],
      operator: "contains",
    }),
    "tagRule",
  );
  assert.deepEqual(category.payload, {
    field: "category",
    operator: "equals",
    value: MAKAN,
    tags: ["makan"],
    isActive: true,
  });

  const account = expectCard(
    propose("proposeTagRuleCreate", {
      field: "account",
      value: "BCA",
      tags: ["bca"],
      isActive: false,
    }),
    "tagRule",
  );
  assert.equal(account.payload.value, BCA);
  assert.equal(account.payload.isActive, false);

  const type = expectCard(
    propose("proposeTagRuleCreate", { field: "type", value: "pemasukan", tags: ["gaji"] }),
    "tagRule",
  );
  assert.equal(type.payload.value, "income");
});

test("proposeTagRuleCreate refuses unknown names, bad types and invalid tags", () => {
  expectError(
    propose("proposeTagRuleCreate", { field: "category", value: "Nope", tags: ["x"] }),
    { error: "unknown_category", name: "Nope" },
  );
  expectError(
    propose("proposeTagRuleCreate", { field: "account", value: "Nope", tags: ["x"] }),
    { error: "unknown_account", name: "Nope" },
  );
  expectError(
    propose("proposeTagRuleCreate", { field: "type", value: "transfer", tags: ["x"] }),
    { error: "invalid_value", field: "type" },
  );
  expectError(
    propose("proposeTagRuleCreate", { field: "description", value: "grab", tags: ["!!!"] }),
    { error: "invalid_tag", tag: "!!!" },
  );
  expectError(
    propose("proposeTagRuleCreate", { field: "description", value: "grab", tags: [] }),
    /Invalid arguments/,
  );
});

test("proposeTagRuleToggle flips one rule by its display name", () => {
  const deactivate = expectCard(
    propose("proposeTagRuleToggle", { ruleName: "Makan", isActive: false }, tagRuleEntities()),
    "tagRuleToggle",
  );
  assert.equal(deactivate.title, "Ubah status rule tag");
  assert.equal(deactivate.description, "Makan - Nonaktif");
  assert.deepEqual(deactivate.payload, {
    targetId: TAG_RULE_MAKAN,
    isActive: false,
    name: "Makan",
    statusLabel: "Nonaktif",
  });

  const activate = expectCard(
    propose("proposeTagRuleToggle", { ruleName: "grab", isActive: true }, tagRuleEntities()),
    "tagRuleToggle",
  );
  assert.equal(activate.payload.targetId, TAG_RULE_GRAB);
  assert.equal(activate.payload.statusLabel, "Aktif");
});

test("proposeTagRuleToggle refuses unavailable, unknown, same-state and ambiguous rules", () => {
  expectError(propose("proposeTagRuleToggle", { ruleName: "Makan", isActive: false }), {
    error: "not_available",
    resource: "tag rules",
  });
  expectError(
    propose("proposeTagRuleToggle", { ruleName: "Nope", isActive: false }, tagRuleEntities()),
    { error: "ambiguous", kind: "tag rule", name: "Nope" },
  );
  expectError(
    propose("proposeTagRuleToggle", { ruleName: "Makan", isActive: true }, tagRuleEntities()),
    {
      error: "state_mismatch",
      kind: "tag rule",
      name: "Makan",
      isActive: true,
      requestedActive: true,
    },
  );
  expectError(
    propose(
      "proposeTagRuleToggle",
      { ruleName: "Makan", isActive: false },
      tagRuleEntities([TAG_RULE_MAKAN_ROW, { ...TAG_RULE_MAKAN_ROW, id: TAG_RULE_GRAB }]),
    ),
    { error: "ambiguous", kind: "tag rule", name: "Makan" },
  );
});

// ---------------------------------------------------------------------------
// Batch 2: account / category / goal / debt update proposals
// ---------------------------------------------------------------------------

test("proposeAccountUpdate resolves one account and mirrors the update card", () => {
  const card = expectCard(
    propose("proposeAccountUpdate", { accountName: "BCA", newName: "BCA Baru" }),
    "accountUpdate",
  );
  assert.equal(card.title, "Ubah akun");
  assert.equal(card.description, "BCA Utama\nNama: BCA Baru");
  assert.deepEqual(card.details.map((detail) => detail.label), [
    "Nama",
    "Jenis akun",
    "Ikon",
  ]);
  assert.deepEqual(card.payload, { accountId: BCA, name: "BCA Baru" });

  const type = expectCard(
    propose("proposeAccountUpdate", { accountName: "BCA", newType: "ewallet" }),
    "accountUpdate",
  );
  assert.match(type.description, /Jenis akun: E-Wallet/);
  assert.deepEqual(type.payload, { accountId: BCA, type: "ewallet" });

  const icon = expectCard(
    propose("proposeAccountUpdate", { accountName: "BCA", newIcon: "Wallet" }),
    "accountUpdate",
  );
  assert.deepEqual(icon.payload, { accountId: BCA, icon: "Wallet" });
});

test("proposeAccountUpdate refuses unknown, ambiguous and no-change targets", () => {
  expectError(propose("proposeAccountUpdate", { accountName: "Nope", newName: "X" }), {
    error: "unknown_account",
    name: "Nope",
  });
  expectError(
    propose(
      "proposeAccountUpdate",
      { accountName: "BCA", newName: "X" },
      baseEntities({
        accounts: [
          { id: BCA, name: "BCA Utama", currency: "IDR", type: "bank" },
          { id: BCA_BISNIS, name: "BCA Bisnis", currency: "IDR", type: "bank" },
        ],
      }),
    ),
    { error: "ambiguous", kind: "account", name: "BCA" },
  );
  expectError(
    propose("proposeAccountUpdate", { accountName: "BCA", newName: "BCA Utama" }),
    { error: "no_change", kind: "account", name: "BCA Utama" },
  );
  // A stored icon equal to the requested one is no change either.
  expectError(
    propose(
      "proposeAccountUpdate",
      { accountName: "BCA", newIcon: "Wallet" },
      baseEntities({
        accounts: [
          { id: BCA, name: "BCA Utama", currency: "IDR", type: "bank", icon: "Wallet" },
        ],
      }),
    ),
    { error: "no_change", kind: "account", name: "BCA Utama" },
  );
  expectError(propose("proposeAccountUpdate", { accountName: "BCA" }), /At least one new value/);
  expectError(
    propose("proposeAccountUpdate", { accountName: "BCA", newType: "crypto" }),
    /Invalid arguments for proposeAccountUpdate/,
  );
});

test("proposeCategoryUpdate resolves one category and mirrors the update card", () => {
  const card = expectCard(
    propose("proposeCategoryUpdate", { categoryName: "Makan", newName: "Makan Harian" }),
    "categoryUpdate",
  );
  assert.equal(card.title, "Ubah kategori");
  assert.equal(card.description, "Makan\nNama: Makan Harian");
  assert.deepEqual(card.payload, { categoryId: MAKAN, name: "Makan Harian" });

  const icon = expectCard(
    propose("proposeCategoryUpdate", { categoryName: "Makan", newIcon: "Coffee" }),
    "categoryUpdate",
  );
  assert.deepEqual(icon.payload, { categoryId: MAKAN, icon: "Coffee" });
});

test("proposeCategoryUpdate refuses unknown, tied and no-change targets", () => {
  expectError(propose("proposeCategoryUpdate", { categoryName: "Nope", newName: "X" }), {
    error: "unknown_category",
    name: "Nope",
  });
  // Two categories sharing the exact name: never a guess (same as the builder).
  expectError(
    propose(
      "proposeCategoryUpdate",
      { categoryName: "Makan", newName: "X" },
      baseEntities({
        categories: [
          { id: MAKAN, name: "Makan", type: "expense" },
          { id: GAJI, name: "Makan", type: "income" },
        ],
      }),
    ),
    { error: "ambiguous", kind: "category", name: "Makan" },
  );
  expectError(propose("proposeCategoryUpdate", { categoryName: "Makan", newName: "Makan" }), {
    error: "no_change",
    kind: "category",
    name: "Makan",
  });
  expectError(propose("proposeCategoryUpdate", { categoryName: "Makan" }), /At least one new value/);
});

const GOAL_MOTOR_FULL = {
  id: GOAL_MOTOR,
  name: "Motor",
  currency: "IDR",
  status: "in_progress",
  targetAmount: 5000000,
  targetDate: "2026-12-31",
};

test("proposeGoalUpdate resolves one goal and mirrors the update card", () => {
  const entities = baseEntities({ goals: [GOAL_MOTOR_FULL] });
  const card = expectCard(
    propose("proposeGoalUpdate", { goalName: "Motor", targetAmount: 7000000 }, entities),
    "goalUpdate",
  );
  assert.equal(card.title, "Ubah goal");
  assert.equal(card.description, "Motor\nTarget: IDR 7000000");
  assert.deepEqual(card.details.map((detail) => detail.label), [
    "Nama",
    "Target",
    "Tanggal target",
  ]);
  assert.deepEqual(card.payload, {
    goalId: GOAL_MOTOR,
    targetAmount: 7000000,
    currency: "IDR",
  });

  const renamed = expectCard(
    propose(
      "proposeGoalUpdate",
      { goalName: "Motor", newName: "Motor Baru", targetDate: "2027-06-30" },
      entities,
    ),
    "goalUpdate",
  );
  assert.deepEqual(renamed.payload, {
    goalId: GOAL_MOTOR,
    name: "Motor Baru",
    targetDate: "2027-06-30",
    currency: "IDR",
  });
  assert.match(renamed.description, /Nama: Motor Baru\nTanggal target: 2027-06-30/);
});

test("proposeGoalUpdate refuses unavailable, unknown and no-change targets", () => {
  expectError(propose("proposeGoalUpdate", { goalName: "Motor", targetAmount: 1 }), {
    error: "not_available",
    resource: "goals",
  });
  expectError(
    propose(
      "proposeGoalUpdate",
      { goalName: "Nope", targetAmount: 1 },
      baseEntities({ goals: [GOAL_MOTOR_FULL] }),
    ),
    { error: "ambiguous", kind: "goal", name: "Nope" },
  );
  expectError(
    propose(
      "proposeGoalUpdate",
      { goalName: "Motor", targetAmount: 5000000 },
      baseEntities({ goals: [GOAL_MOTOR_FULL] }),
    ),
    { error: "no_change", kind: "goal", name: "Motor" },
  );
  expectError(
    propose("proposeGoalUpdate", { goalName: "Motor" }, baseEntities({ goals: [GOAL_MOTOR_FULL] })),
    /At least one new value/,
  );
  expectError(
    propose(
      "proposeGoalUpdate",
      { goalName: "Motor", targetAmount: 0 },
      baseEntities({ goals: [GOAL_MOTOR_FULL] }),
    ),
    /Invalid arguments/,
  );
});

const DEBT_KARTU_FULL = {
  id: DEBT_KARTU,
  name: "Kartu Kredit",
  currency: "IDR",
  status: "active",
  type: "debt",
  dueDate: "2026-04-01",
  notes: null,
};

test("proposeDebtUpdate resolves one debt and mirrors the update card", () => {
  const entities = baseEntities({ debts: [DEBT_KARTU_FULL] });
  const notes = expectCard(
    propose("proposeDebtUpdate", { debtName: "Kartu Kredit", notes: "cicilan baru" }, entities),
    "debtUpdate",
  );
  assert.equal(notes.title, "Ubah utang/piutang");
  assert.equal(notes.description, "Kartu Kredit\nCatatan: cicilan baru");
  assert.deepEqual(notes.payload, { debtId: DEBT_KARTU, notes: "cicilan baru" });

  const cleared = expectCard(
    propose("proposeDebtUpdate", { debtName: "Kartu Kredit", dueDate: null }, entities),
    "debtUpdate",
  );
  assert.deepEqual(cleared.payload, { debtId: DEBT_KARTU, dueDate: null });
  assert.deepEqual(
    cleared.details.find((detail) => detail.label === "Tanggal"),
    { label: "Tanggal", value: "-" },
  );

  const renamed = expectCard(
    propose(
      "proposeDebtUpdate",
      { debtName: "Kartu Kredit", counterpartyName: "Bank Mandiri" },
      entities,
    ),
    "debtUpdate",
  );
  assert.deepEqual(renamed.payload, { debtId: DEBT_KARTU, counterpartyName: "Bank Mandiri" });
});

test("proposeDebtUpdate refuses unknown and no-change targets", () => {
  const entities = baseEntities({ debts: [DEBT_KARTU_FULL] });
  expectError(propose("proposeDebtUpdate", { debtName: "Nope", notes: "x" }, entities), {
    error: "ambiguous",
    kind: "debt",
    name: "Nope",
  });
  for (const args of [
    { debtName: "Kartu Kredit", counterpartyName: "Kartu Kredit" },
    { debtName: "Kartu Kredit", dueDate: "2026-04-01" },
    { debtName: "Kartu Kredit", notes: null },
  ]) {
    expectError(propose("proposeDebtUpdate", args, entities), {
      error: "no_change",
      kind: "debt",
      name: "Kartu Kredit",
    });
  }
  expectError(propose("proposeDebtUpdate", { debtName: "Kartu Kredit" }, entities), /At least one new value/);
});

// ---------------------------------------------------------------------------
// Batch 3: tag merge/remove, pinned templates, price refresh
// ---------------------------------------------------------------------------

test("proposeTagMerge normalizes and dedupes tags like the builder", () => {
  const card = expectCard(
    propose("proposeTagMerge", {
      sourceTags: ["#Kopi", "coffee", "kopi"],
      targetTag: "#Coffee",
    }),
    "tagMerge",
  );
  assert.equal(card.title, "Gabungkan tag");
  assert.equal(card.description, "#kopi → #coffee");
  assert.deepEqual(card.details.map((detail) => detail.label), ["Tag sumber", "Tag tujuan"]);
  assert.deepEqual(card.payload, { sourceTags: ["kopi"], targetTag: "coffee" });
});

test("proposeTagMerge refuses invalid tags and a merge with no distinct source", () => {
  expectError(propose("proposeTagMerge", { sourceTags: ["!!!"], targetTag: "coffee" }), {
    error: "invalid_tag",
    tag: "!!!",
  });
  expectError(propose("proposeTagMerge", { sourceTags: ["kopi"], targetTag: "!!!" }), {
    error: "invalid_tag",
    tag: "!!!",
  });
  expectError(propose("proposeTagMerge", { sourceTags: ["coffee"], targetTag: "coffee" }), {
    error: "no_source_tag",
    targetTag: "coffee",
  });
  expectError(propose("proposeTagMerge", { sourceTags: [], targetTag: "coffee" }), /Invalid arguments/);
});

test("proposeTagMerge refuses a merge that changes nothing against the real tag pool", () => {
  const entities = baseEntities({ tags: ["kopi", "coffee"] });
  expectError(
    propose("proposeTagMerge", { sourceTags: ["teh"], targetTag: "minuman" }, entities),
    { error: "unknown_tag", tags: ["teh"], available: ["kopi", "coffee"] },
  );
  // One real source is enough: the merge still changes something.
  const card = expectCard(
    propose(
      "proposeTagMerge",
      { sourceTags: ["kopi", "teh"], targetTag: "minuman" },
      entities,
    ),
    "tagMerge",
  );
  assert.deepEqual(card.payload, { sourceTags: ["kopi", "teh"], targetTag: "minuman" });
});

test("proposeTagRemove normalizes one tag and refuses invalid input", () => {
  const card = expectCard(propose("proposeTagRemove", { tag: "#Kopi" }), "tagRemove");
  assert.equal(card.title, "Hapus tag");
  assert.equal(card.description, "#kopi");
  assert.deepEqual(card.payload, { tag: "kopi" });
  expectError(propose("proposeTagRemove", { tag: "!!!" }), { error: "invalid_tag", tag: "!!!" });
});

test("proposePinnedTemplate resolves names and stores the template payload", () => {
  const card = expectCard(
    propose("proposePinnedTemplate", {
      accountName: "BCA",
      categoryName: "Makan",
      type: "expense",
      amount: 25000,
      description: "Kopi pagi",
    }),
    "pinnedTemplate",
  );
  assert.equal(card.title, "Simpan template");
  assert.equal(card.description, "Pengeluaran IDR 25000 - Kopi pagi");
  assert.deepEqual(card.payload, {
    name: "Kopi pagi",
    accountId: BCA,
    categoryId: MAKAN,
    type: "expense",
    amount: 25000,
    currency: "IDR",
    description: "Kopi pagi",
  });

  // Explicit name wins; no name/description falls back to the category name.
  const named = expectCard(
    propose("proposePinnedTemplate", {
      name: "Template Kopi",
      accountName: "BCA",
      categoryName: "Makan",
      type: "expense",
      amount: 10000,
    }),
    "pinnedTemplate",
  );
  assert.equal(named.payload.name, "Template Kopi");
  assert.equal(named.payload.description, null);
  const derived = expectCard(
    propose("proposePinnedTemplate", {
      accountName: "BCA",
      categoryName: "Makan",
      type: "income",
      amount: 10000,
    }),
    "pinnedTemplate",
  );
  assert.equal(derived.payload.name, "Makan");
});

test("proposePinnedTemplate refuses unknown names and bad amounts", () => {
  for (const [args, expected] of [
    [
      { accountName: "Nope", categoryName: "Makan", type: "expense", amount: 1 },
      { error: "unknown_account", name: "Nope" },
    ],
    [
      { accountName: "BCA", categoryName: "Nope", type: "expense", amount: 1 },
      { error: "unknown_category", name: "Nope" },
    ],
    [
      { accountName: "BCA", categoryName: "Makan", type: "expense", amount: 0 },
      /Invalid arguments/,
    ],
  ]) {
    expectError(propose("proposePinnedTemplate", args), expected);
  }
  expectError(
    propose(
      "proposePinnedTemplate",
      { accountName: "BCA", categoryName: "Makan", type: "expense", amount: 1000 },
      baseEntities({ accounts: [{ id: BCA, name: "BCA Utama", currency: null }] }),
    ),
    { error: "account_without_currency", account: "BCA Utama" },
  );
});

const PINNED_TEMPLATE_1 = "25252525-2525-4525-8525-252525252525";
const PINNED_TEMPLATE_2 = "26262626-2626-4626-8626-262626262626";
const PINNED_TEMPLATE_ROW = {
  id: PINNED_TEMPLATE_1,
  name: "Kopi pagi",
  description: "Kopi susu",
  amount: 25000,
  currency: "IDR",
  account_id: BCA,
  category_id: MAKAN,
  type: "expense",
};

test("proposePinnedTemplateDelete resolves one template by name or description", () => {
  const entities = baseEntities({
    pinnedTemplates: [
      PINNED_TEMPLATE_ROW,
      { ...PINNED_TEMPLATE_ROW, id: PINNED_TEMPLATE_2, name: "Grab", description: null },
    ],
  });
  const byName = expectCard(
    propose("proposePinnedTemplateDelete", { templateName: "Kopi pagi" }, entities),
    "pinnedTemplateDelete",
  );
  assert.equal(byName.title, "Hapus template");
  assert.match(byName.description, /Kopi pagi - IDR 25000\nAksi ini bisa dibatalkan/);
  assert.deepEqual(byName.payload, {
    targetId: PINNED_TEMPLATE_1,
    name: "Kopi pagi",
    amountLabel: "IDR 25000",
  });
  const byDescription = expectCard(
    propose("proposePinnedTemplateDelete", { templateName: "Kopi susu" }, entities),
    "pinnedTemplateDelete",
  );
  assert.equal(byDescription.payload.targetId, PINNED_TEMPLATE_1);
  const second = expectCard(
    propose("proposePinnedTemplateDelete", { templateName: "Grab" }, entities),
    "pinnedTemplateDelete",
  );
  assert.equal(second.payload.targetId, PINNED_TEMPLATE_2);
});

test("proposePinnedTemplateDelete refuses unavailable, unknown and ambiguous templates", () => {
  expectError(propose("proposePinnedTemplateDelete", { templateName: "Kopi" }), {
    error: "not_available",
    resource: "pinned templates",
  });
  expectError(
    propose(
      "proposePinnedTemplateDelete",
      { templateName: "Nope" },
      baseEntities({ pinnedTemplates: [PINNED_TEMPLATE_ROW] }),
    ),
    { error: "ambiguous", kind: "pinned template", name: "Nope" },
  );
  expectError(
    propose(
      "proposePinnedTemplateDelete",
      { templateName: "Kopi pagi" },
      baseEntities({
        pinnedTemplates: [
          { ...PINNED_TEMPLATE_ROW, description: null },
          { ...PINNED_TEMPLATE_ROW, id: PINNED_TEMPLATE_2, description: null },
        ],
      }),
    ),
    { error: "ambiguous", kind: "pinned template", name: "Kopi pagi" },
  );
});

test("proposeRefreshPrices mirrors the deterministic refresh card", () => {
  const assets = expectCard(propose("proposeRefreshPrices", { scope: "assets" }), "refreshPrices");
  assert.equal(assets.title, "Refresh harga aset");
  assert.equal(assets.description, "Ambil harga saham, crypto & ETF terbaru.");
  assert.deepEqual(assets.details, [{ label: "Cakupan", value: "Saham, crypto & ETF" }]);
  assert.deepEqual(assets.payload, { scope: "assets" });

  const forex = expectCard(propose("proposeRefreshPrices", { scope: "forex" }), "refreshPrices");
  assert.equal(forex.title, "Refresh kurs");
  assert.deepEqual(forex.payload, { scope: "forex" });

  expectError(propose("proposeRefreshPrices", { scope: "stocks" }), /Invalid arguments/);
  expectError(propose("proposeRefreshPrices", {}), /Invalid arguments/);
});

// ---------------------------------------------------------------------------
// Batch 4: module deletes
// ---------------------------------------------------------------------------

/** Exact payload key set of an entity-delete card. */
function expectPayloadKeys(card, keys) {
  assert.deepEqual(Object.keys(card.payload).sort(), [...keys].sort(), card.kind);
}

const GOAL_FULL_ROW = {
  id: GOAL_MOTOR,
  name: "Motor",
  currency: "IDR",
  status: "in_progress",
  targetAmount: 5000000,
  currentAmount: 2000000,
  targetDate: "2026-12-31",
  hasChallenge: false,
  pausedAt: null,
};
const GOAL_DEP_1 = "31313131-3131-4131-8131-313131313131";
const GOAL_DEP_2 = "32323232-3232-4232-8232-323232323232";
const GOAL_DEPOSIT_1 = {
  id: GOAL_DEP_1,
  goal_id: GOAL_MOTOR,
  type: "deposit",
  amount: 500000,
  currency: "IDR",
  deposit_date: "2026-03-01",
  account_id: BCA,
};
const GOAL_DEPOSIT_2 = {
  ...GOAL_DEPOSIT_1,
  id: GOAL_DEP_2,
  type: "withdraw",
  amount: 250000,
  deposit_date: "2026-02-01",
};

test("proposeGoalDelete mirrors the goal delete card", () => {
  const card = expectCard(
    propose("proposeGoalDelete", { goalName: "Motor" }, baseEntities({ goals: [GOAL_FULL_ROW] })),
    "goalDelete",
  );
  assert.equal(card.title, "Hapus goal");
  assert.match(card.description, /Motor - IDR 2000000 \/ IDR 5000000\nAksi ini bisa dibatalkan/);
  assert.deepEqual(card.payload, {
    targetId: GOAL_MOTOR,
    name: "Motor",
    amountLabel: "IDR 2000000",
    dateLabel: "2026-12-31",
  });
  expectPayloadKeys(card, ["targetId", "name", "amountLabel", "dateLabel"]);
});

test("proposeGoalDelete warns instead of promising Undo for challenge/paused goals", () => {
  for (const goal of [
    { ...GOAL_FULL_ROW, hasChallenge: true },
    { ...GOAL_FULL_ROW, status: "paused" },
    { ...GOAL_FULL_ROW, pausedAt: "2026-01-01T00:00:00+00:00" },
  ]) {
    const card = expectCard(
      propose("proposeGoalDelete", { goalName: "Motor" }, baseEntities({ goals: [goal] })),
      "goalDelete",
    );
    assert.match(card.description, /belum bisa dihapus lewat Pocky/);
    assert.equal(card.payload.statusLabel, "Tidak bisa di-undo");
    // The executor always refuses it: full mode must not auto-attempt it.
    assert.equal(card.payload.autoConfirmable, false);
  }
});

test("proposeGoalDelete refuses unavailable, unknown and ambiguous goals", () => {
  expectError(propose("proposeGoalDelete", { goalName: "Motor" }), {
    error: "not_available",
    resource: "goals",
  });
  expectError(
    propose("proposeGoalDelete", { goalName: "Nope" }, baseEntities({ goals: [GOAL_FULL_ROW] })),
    { error: "ambiguous", kind: "goal", name: "Nope" },
  );
  expectError(
    propose(
      "proposeGoalDelete",
      { goalName: "Motor" },
      baseEntities({ goals: [GOAL_FULL_ROW, { ...GOAL_FULL_ROW, id: GOAL_LIBURAN }] }),
    ),
    { error: "ambiguous", kind: "goal", name: "Motor" },
  );
});

test("proposeGoalDepositDelete resolves one deposit by amount or date", () => {
  const entities = baseEntities({
    goals: [GOAL_FULL_ROW],
    goalDeposits: [GOAL_DEPOSIT_1, GOAL_DEPOSIT_2],
  });
  const byAmount = expectCard(
    propose("proposeGoalDepositDelete", { goalName: "Motor", amount: 500000 }, entities),
    "goalDepositDelete",
  );
  assert.equal(byAmount.title, "Hapus setoran goal");
  assert.match(byAmount.description, /Setoran Motor - IDR 500000\nAksi ini bisa dibatalkan/);
  assert.deepEqual(byAmount.payload, {
    targetId: GOAL_DEP_1,
    name: "Motor",
    amountLabel: "IDR 500000",
    dateLabel: "2026-03-01",
  });
  expectPayloadKeys(byAmount, ["targetId", "name", "amountLabel", "dateLabel"]);

  const byDate = expectCard(
    propose("proposeGoalDepositDelete", { goalName: "Motor", date: "2026-02-01" }, entities),
    "goalDepositDelete",
  );
  assert.equal(byDate.payload.targetId, GOAL_DEP_2);
  assert.match(byDate.description, /Penarikan Motor/);
});

test("proposeGoalDepositDelete refuses ambiguous or unknown deposits", () => {
  const entities = baseEntities({
    goals: [GOAL_FULL_ROW],
    goalDeposits: [GOAL_DEPOSIT_1, GOAL_DEPOSIT_2],
  });
  expectError(propose("proposeGoalDepositDelete", { goalName: "Motor" }, entities), {
    error: "ambiguous",
    kind: "goal deposit",
    matches: 2,
  });
  expectError(
    propose("proposeGoalDepositDelete", { goalName: "Motor", amount: 999 }, entities),
    { error: "no_match", kind: "goal deposit" },
  );
  expectError(
    propose("proposeGoalDepositDelete", { goalName: "Motor", amount: 1 }, baseEntities({ goals: [GOAL_FULL_ROW] })),
    { error: "not_available", resource: "goal deposits" },
  );
  // A paused goal's deposit card never promises Undo.
  const card = expectCard(
    propose(
      "proposeGoalDepositDelete",
      { goalName: "Motor", amount: 500000 },
      baseEntities({
        goals: [{ ...GOAL_FULL_ROW, status: "paused" }],
        goalDeposits: [GOAL_DEPOSIT_1],
      }),
    ),
    "goalDepositDelete",
  );
  assert.match(card.description, /Goal yang dijeda belum bisa/);
  assert.equal(card.payload.statusLabel, "Tidak bisa di-undo");
  assert.equal(card.payload.autoConfirmable, false);
});

test("proposeRecurringDelete resolves one schedule and refuses a mismatched amount/account", () => {
  const entities = baseEntities({
    recurring: [{ ...REC_NETFLIX_ROW, nextDueDate: "2026-04-01" }],
  });
  const card = expectCard(
    propose("proposeRecurringDelete", { recurringName: "Netflix" }, entities),
    "recurringDelete",
  );
  assert.equal(card.title, "Hapus langganan");
  assert.match(card.description, /Netflix - IDR 186000\nAksi ini bisa dibatalkan/);
  assert.deepEqual(card.payload, {
    targetId: REC_NETFLIX,
    name: "Netflix",
    amountLabel: "IDR 186000",
    dateLabel: "2026-04-01",
  });
  expectPayloadKeys(card, ["targetId", "name", "amountLabel", "dateLabel"]);

  expectError(propose("proposeRecurringDelete", { recurringName: "Netflix", amount: 1 }, entities), {
    error: "amount_mismatch",
    kind: "recurring",
    name: "Netflix",
    storedAmount: 186000,
    requestedAmount: 1,
  });
  expectError(
    propose("proposeRecurringDelete", { recurringName: "Netflix", accountName: "Mandiri" }, entities),
    { error: "account_mismatch", kind: "recurring", name: "Netflix" },
  );
  expectError(
    propose("proposeRecurringDelete", { recurringName: "Nope" }, entities),
    { error: "ambiguous", kind: "recurring schedule", name: "Nope" },
  );
});

const DEBT_DELETE_ROW = {
  ...DEBT_KARTU_ROW,
  remainingAmount: 4000000,
  dueDate: "2026-04-01",
};

test("proposeDebtDelete mirrors the debt delete card", () => {
  const card = expectCard(
    propose("proposeDebtDelete", { debtName: "Kartu Kredit" }, baseEntities({ debts: [DEBT_DELETE_ROW] })),
    "debtDelete",
  );
  assert.equal(card.title, "Hapus utang/piutang");
  assert.match(card.description, /Kartu Kredit - IDR 4000000\nAksi ini bisa dibatalkan/);
  assert.match(card.description, /Transaksi cicilan yang terkait ikut dihapus/);
  assert.deepEqual(card.payload, {
    targetId: DEBT_KARTU,
    name: "Kartu Kredit",
    amountLabel: "IDR 4000000",
    dateLabel: "2026-04-01",
  });
});

test("proposeDebtDelete narrows by type and refuses unknown or mismatched records", () => {
  const debt = baseEntities({
    debts: [DEBT_DELETE_ROW, { ...DEBT_DELETE_ROW, id: DEBT_PIUTANG, name: "Budi", type: "receivable" }],
  });
  const card = expectCard(propose("proposeDebtDelete", { debtName: "Budi", type: "receivable" }, debt), "debtDelete");
  assert.equal(card.payload.targetId, DEBT_PIUTANG);
  expectError(propose("proposeDebtDelete", { debtName: "Budi", type: "debt" }, debt), {
    error: "type_mismatch",
    kind: "debt",
    name: "Budi",
    type: "receivable",
    requestedType: "debt",
  });
  expectError(propose("proposeDebtDelete", { debtName: "Nope" }, debt), {
    error: "ambiguous",
    kind: "debt",
    name: "Nope",
  });
});

const DEBT_PAY_1 = "34343434-3434-4434-8434-343434343434";
const DEBT_PAY_2 = "40404040-4040-4040-8040-404040404040";
const DEBT_PAYMENT_1 = {
  id: DEBT_PAY_1,
  debt_id: DEBT_KARTU,
  amount: 250000,
  payment_date: "2026-03-02T02:00:00+00:00",
};
const DEBT_PAYMENT_2 = {
  id: DEBT_PAY_2,
  debt_id: DEBT_KARTU,
  amount: 500000,
  payment_date: "2026-02-02T02:00:00+00:00",
};

test("proposeDebtPaymentDelete resolves one payment by amount or date", () => {
  const entities = baseEntities({
    debts: [DEBT_DELETE_ROW],
    debtPayments: [DEBT_PAYMENT_1, DEBT_PAYMENT_2],
  });
  const byAmount = expectCard(
    propose("proposeDebtPaymentDelete", { debtName: "Kartu Kredit", amount: 250000 }, entities),
    "debtPaymentDelete",
  );
  assert.equal(byAmount.title, "Hapus pembayaran utang");
  assert.match(byAmount.description, /Kartu Kredit - IDR 250000 \(2026-03-02\)\nAksi ini bisa dibatalkan/);
  assert.deepEqual(byAmount.payload, {
    targetId: DEBT_PAY_1,
    name: "Kartu Kredit",
    amountLabel: "IDR 250000",
    dateLabel: "2026-03-02",
  });
  expectPayloadKeys(byAmount, ["targetId", "name", "amountLabel", "dateLabel"]);

  const byDate = expectCard(
    propose("proposeDebtPaymentDelete", { debtName: "Kartu Kredit", date: "2026-02-02" }, entities),
    "debtPaymentDelete",
  );
  assert.equal(byDate.payload.targetId, DEBT_PAY_2);
});

test("proposeDebtPaymentDelete refuses ambiguous or unknown payments", () => {
  const entities = baseEntities({
    debts: [DEBT_DELETE_ROW],
    debtPayments: [DEBT_PAYMENT_1, DEBT_PAYMENT_2],
  });
  expectError(propose("proposeDebtPaymentDelete", { debtName: "Kartu Kredit" }, entities), {
    error: "ambiguous",
    kind: "debt payment",
    matches: 2,
  });
  expectError(
    propose("proposeDebtPaymentDelete", { debtName: "Kartu Kredit", amount: 7 }, entities),
    { error: "no_match", kind: "debt payment" },
  );
  expectError(
    propose("proposeDebtPaymentDelete", { debtName: "Kartu Kredit", amount: 1 }, baseEntities({ debts: [DEBT_DELETE_ROW] })),
    { error: "not_available", resource: "debt payments" },
  );
});

const STOCK_SELL = "35353535-3535-4535-8535-353535353535";
const CRYPTO_SELL = "36363636-3636-4636-8636-363636363636";
const ETF_SELL = "37373737-3737-4737-8737-373737373737";
const STOCK_SELL_ROW = {
  id: STOCK_SELL,
  ticker: "BBCA",
  account_id: RDN,
  currency: "IDR",
  net_amount: 1800000,
  lots: 2,
  shares: 200,
  trade_date: "2026-03-10",
};
const CRYPTO_SELL_ROW = {
  id: CRYPTO_SELL,
  symbol: "BTC",
  account_id: RDN,
  currency: "IDR",
  gross_amount: 300000000,
  quantity: 0.5,
  trade_date: "2026-03-11",
};
const ETF_SELL_ROW = {
  id: ETF_SELL,
  ticker: "VOO",
  account_id: RDN,
  currency: "IDR",
  gross_amount: 7500000,
  quantity: 5,
  trade_date: "2026-03-12",
};

test("proposeStockTradeDelete resolves one sell and mirrors the card", () => {
  const card = expectCard(
    propose(
      "proposeStockTradeDelete",
      { ticker: "bbca" },
      investmentEntities({ stockTrades: [STOCK_SELL_ROW] }),
    ),
    "stockTradeDelete",
  );
  assert.equal(card.title, "Hapus jual saham");
  assert.match(card.description, /BBCA - IDR 1800000 \(2026-03-10\)\nAksi ini bisa dibatalkan/);
  assert.deepEqual(card.details.map((detail) => detail.label), [
    "Kode saham",
    "Lembar",
    "Nominal",
    "Akun",
    "Tanggal transaksi",
  ]);
  assert.deepEqual(card.payload, {
    targetId: STOCK_SELL,
    name: "BBCA - IDR 1800000",
    amountLabel: "IDR 1800000",
    dateLabel: "2026-03-10",
  });
  expectPayloadKeys(card, ["targetId", "name", "amountLabel", "dateLabel"]);
});

test("proposeStockTradeDelete refuses unavailable, unknown and ambiguous sells", () => {
  expectError(propose("proposeStockTradeDelete", { ticker: "BBCA" }, investmentEntities()), {
    error: "not_available",
    resource: "stock trades",
  });
  expectError(
    propose(
      "proposeStockTradeDelete",
      { ticker: "NOPE" },
      investmentEntities({ stockTrades: [STOCK_SELL_ROW] }),
    ),
    { error: "no_match", kind: "stock trade", asset: "NOPE" },
  );
  expectError(
    propose(
      "proposeStockTradeDelete",
      { ticker: "BBCA" },
      investmentEntities({ stockTrades: [STOCK_SELL_ROW, { ...STOCK_SELL_ROW, id: ETF_SELL }] }),
    ),
    { error: "ambiguous", kind: "stock trade", asset: "BBCA", matches: 2 },
  );
  // The amount narrows two sells back to one.
  const card = expectCard(
    propose(
      "proposeStockTradeDelete",
      { ticker: "BBCA", amount: 1800000, date: "2026-03-10" },
      investmentEntities({
        stockTrades: [STOCK_SELL_ROW, { ...STOCK_SELL_ROW, id: ETF_SELL, net_amount: 900000 }],
      }),
    ),
    "stockTradeDelete",
  );
  assert.equal(card.payload.targetId, STOCK_SELL);
});

test("proposeCryptoTradeDelete resolves one sell by symbol", () => {
  const card = expectCard(
    propose(
      "proposeCryptoTradeDelete",
      { symbol: "btc" },
      investmentEntities({ cryptoTrades: [CRYPTO_SELL_ROW] }),
    ),
    "cryptoTradeDelete",
  );
  assert.equal(card.title, "Hapus jual crypto");
  assert.deepEqual(card.payload, {
    targetId: CRYPTO_SELL,
    name: "BTC - IDR 300000000",
    amountLabel: "IDR 300000000",
    dateLabel: "2026-03-11",
  });
  expectError(
    propose("proposeCryptoTradeDelete", { symbol: "BTC" }, investmentEntities()),
    { error: "not_available", resource: "crypto trades" },
  );
});

test("proposeEtfTradeDelete resolves one sell by ticker", () => {
  const card = expectCard(
    propose(
      "proposeEtfTradeDelete",
      { ticker: "VOO" },
      investmentEntities({ etfTrades: [ETF_SELL_ROW] }),
    ),
    "etfTradeDelete",
  );
  assert.equal(card.title, "Hapus jual ETF");
  assert.equal(card.payload.targetId, ETF_SELL);
  expectError(
    propose(
      "proposeEtfTradeDelete",
      { ticker: "VOO" },
      investmentEntities({ etfTrades: [ETF_SELL_ROW, { ...ETF_SELL_ROW, id: STOCK_SELL }] }),
    ),
    { error: "ambiguous", kind: "etf trade", asset: "VOO", matches: 2 },
  );
});

const TRANSFER_1 = "38383838-3838-4838-8838-383838383838";
const TRANSFER_INV = "39393939-3939-4939-8939-393939393939";
const TRANSFER_ROW = {
  id: TRANSFER_1,
  from_account_id: BCA,
  to_account_id: MANDIRI,
  amount: 100000,
  from_currency: "IDR",
  description: "dana darurat",
  transfer_date: "2026-03-09",
};
const TRANSFER_INV_ROW = {
  id: TRANSFER_INV,
  from_account_id: BCA,
  to_account_id: RDN,
  amount: 500000,
  from_currency: "IDR",
  description: "top up",
  transfer_date: "2026-03-08",
};

test("proposeTransferDelete resolves one recent transfer and mirrors the card", () => {
  const entities = investmentEntities({ transfers: [TRANSFER_ROW, TRANSFER_INV_ROW] });
  const card = expectCard(
    propose("proposeTransferDelete", { amount: 100000 }, entities),
    "transferDelete",
  );
  assert.equal(card.title, "Hapus transfer");
  assert.match(card.description, /BCA Utama → Mandiri IDR 100000 - dana darurat\nAksi ini bisa dibatalkan/);
  assert.deepEqual(card.payload, {
    targetId: TRANSFER_1,
    name: "BCA Utama → Mandiri",
    amountLabel: "IDR 100000",
    dateLabel: "2026-03-09",
  });
  expectPayloadKeys(card, ["targetId", "name", "amountLabel", "dateLabel"]);
});

test("proposeTransferDelete demands one identifying signal and narrows by account/date", () => {
  const entities = investmentEntities({ transfers: [TRANSFER_ROW, TRANSFER_INV_ROW] });
  expectError(propose("proposeTransferDelete", {}, entities), {
    error: "missing_target",
    tool: "proposeTransferDelete",
  });
  expectError(propose("proposeTransferDelete", { fromAccountName: "BCA" }, entities), {
    error: "ambiguous",
    kind: "transfer",
    matches: 2,
  });
  const byTo = expectCard(
    propose("proposeTransferDelete", { toAccountName: "Mandiri" }, entities),
    "transferDelete",
  );
  assert.equal(byTo.payload.targetId, TRANSFER_1);
  const byDate = expectCard(
    propose("proposeTransferDelete", { amount: 500000, date: "2026-03-08" }, entities),
    "transferDelete",
  );
  assert.equal(byDate.payload.targetId, TRANSFER_INV);
  expectError(propose("proposeTransferDelete", { amount: 1 }, entities), {
    error: "no_match",
    kind: "transfer",
  });
  expectError(propose("proposeTransferDelete", { amount: 1 }, investmentEntities()), {
    error: "not_available",
    resource: "transfers",
  });
});

test("proposeInvestmentCashTransferDelete only targets transfers touching an investment account", () => {
  const entities = investmentEntities({ transfers: [TRANSFER_ROW, TRANSFER_INV_ROW] });
  const card = expectCard(
    propose("proposeInvestmentCashTransferDelete", { amount: 500000 }, entities),
    "investmentCashTransferDelete",
  );
  assert.equal(card.title, "Hapus top up investasi");
  assert.equal(card.payload.targetId, TRANSFER_INV);

  expectError(propose("proposeInvestmentCashTransferDelete", { amount: 100000 }, entities), {
    error: "no_match",
    kind: "investment transfer",
  });
  expectError(propose("proposeInvestmentCashTransferDelete", {}, entities), {
    error: "missing_target",
    tool: "proposeInvestmentCashTransferDelete",
  });
});

// ---------------------------------------------------------------------------
// Batch 5: module creates
// ---------------------------------------------------------------------------

test("proposeBudget builds a monthly budget card", () => {
  const card = expectCard(
    propose("proposeBudget", { categoryName: "Makan", amount: 1000000 }),
    "budget",
  );
  assert.equal(card.title, "Atur budget");
  assert.equal(card.description, "Makan IDR 1000000");
  assert.deepEqual(card.payload, {
    categoryId: MAKAN,
    amount: 1000000,
    periodStartDate: "2026-03-01",
  });
  // The period may be a month or a full date; a month expands to its first day.
  const period = expectCard(
    propose("proposeBudget", { categoryName: "Makan", amount: 500000, period: "2026-05" }),
    "budget",
  );
  assert.equal(period.payload.periodStartDate, "2026-05-01");
  // A full date keeps only its month.
  const fullDate = expectCard(
    propose("proposeBudget", { categoryName: "Makan", amount: 500000, period: "2026-05-20" }),
    "budget",
  );
  assert.equal(fullDate.payload.periodStartDate, "2026-05-01");
  // A named account's currency is used when no currency is given.
  const account = expectCard(
    propose("proposeBudget", { categoryName: "Makan", amount: 10, accountName: "DBS" }),
    "budget",
  );
  assert.equal(account.payload.currency, "SGD");
});

test("proposeBudget reuses the category's single budget currency and refuses unknown names", () => {
  const card = expectCard(
    propose(
      "proposeBudget",
      { categoryName: "Makan", amount: 100 },
      baseEntities({
        budgets: [
          { id: BUDGET_1, category_id: MAKAN, amount: 1, currency: "USD", period_start_date: "2026-01-01" },
        ],
      }),
    ),
    "budget",
  );
  assert.equal(card.payload.currency, "USD");
  // Two currencies of the same category: omitted, setBudget applies its default.
  const mixed = expectCard(
    propose(
      "proposeBudget",
      { categoryName: "Makan", amount: 100 },
      baseEntities({
        budgets: [
          { id: BUDGET_1, category_id: MAKAN, amount: 1, currency: "USD", period_start_date: "2026-01-01" },
          { id: BUDGET_2, category_id: MAKAN, amount: 1, currency: "SGD", period_start_date: "2026-02-01" },
        ],
      }),
    ),
    "budget",
  );
  assert.equal(mixed.payload.currency, undefined);
  expectError(propose("proposeBudget", { categoryName: "Nope", amount: 100 }), {
    error: "unknown_category",
    name: "Nope",
  });
  expectError(propose("proposeBudget", { categoryName: "Makan", amount: 0 }), /Invalid arguments/);
  expectError(
    propose("proposeBudget", { categoryName: "Makan", amount: 1, period: "03/2026" }),
    /Invalid arguments/,
  );
});

test("proposeGoal builds a goal card with the builder's defaults", () => {
  const card = expectCard(
    propose("proposeGoal", { name: "Motor", targetAmount: 5000000 }),
    "goal",
  );
  assert.equal(card.title, "Atur goal");
  assert.equal(card.description, "Motor IDR 5000000");
  assert.deepEqual(card.payload, {
    name: "Motor",
    targetAmount: 5000000,
    currency: "IDR",
    targetDate: "2026-06-15",
    notes: null,
  });

  // The user's preferred currency and an explicit deadline win.
  const explicit = expectCard(
    propose(
      "proposeGoal",
      { name: "Liburan", targetAmount: 1000, currency: "USD", targetDate: "2027-01-31", notes: "tiket" },
      baseEntities({ preferredCurrency: "SGD" }),
    ),
    "goal",
  );
  assert.equal(explicit.payload.currency, "USD");
  assert.equal(explicit.payload.targetDate, "2027-01-31");
  assert.equal(explicit.payload.notes, "tiket");

  const preferred = expectCard(
    propose("proposeGoal", { name: "Liburan", targetAmount: 1000 }, baseEntities({ preferredCurrency: "SGD" })),
    "goal",
  );
  assert.equal(preferred.payload.currency, "SGD");
});

test("proposeGoal refuses bad amounts and dates", () => {
  expectError(propose("proposeGoal", { name: "Motor", targetAmount: 0 }), /Invalid arguments/);
  expectError(
    propose("proposeGoal", { name: "Motor", targetAmount: 10, targetDate: "2026-02-31" }),
    /Invalid arguments/,
  );
  expectError(propose("proposeGoal", { name: "  ", targetAmount: 10 }), /Invalid arguments/);
});

test("proposeRecurring builds a schedule card from the account's currency", () => {
  const card = expectCard(
    propose(
      "proposeRecurring",
      {
        name: "Netflix",
        amount: 186000,
        accountName: "BCA",
        categoryName: "Makan",
        frequency: "monthly",
      },
    ),
    "recurring",
  );
  assert.equal(card.title, "Atur langganan");
  assert.equal(card.description, "Netflix IDR 186000");
  assert.deepEqual(card.payload, {
    name: "Netflix",
    type: "expense",
    amount: 186000,
    currency: "IDR",
    accountId: BCA,
    categoryId: MAKAN,
    frequency: "monthly",
    intervalCount: 1,
    startDate: TODAY,
    nextDueDate: TODAY,
    endDate: null,
    isActive: true,
    autoProcess: false,
    notes: null,
  });

  const dated = expectCard(
    propose(
      "proposeRecurring",
      {
        name: "Spotify",
        amount: 10,
        accountName: "DBS",
        frequency: "weekly",
        intervalCount: 2,
        startDate: "2026-04-01",
      },
    ),
    "recurring",
  );
  assert.equal(dated.payload.currency, "SGD");
  assert.equal(dated.payload.nextDueDate, "2026-04-01");
  assert.equal(dated.payload.categoryId, null);
});

test("proposeRecurring refuses unknown accounts/categories and bad arguments", () => {
  expectError(propose("proposeRecurring", { name: "X", amount: 1, accountName: "Nope" }), {
    error: "unknown_account",
    name: "Nope",
  });
  expectError(
    propose("proposeRecurring", { name: "X", amount: 1, accountName: "BCA", categoryName: "Nope" }),
    { error: "unknown_category", name: "Nope" },
  );
  expectError(
    propose(
      "proposeRecurring",
      { name: "X", amount: 1, accountName: "BCA" },
      baseEntities({ accounts: [{ id: BCA, name: "BCA Utama", currency: null }] }),
    ),
    { error: "account_without_currency", account: "BCA Utama" },
  );
  expectError(propose("proposeRecurring", { name: "X", amount: 1 }), /Invalid arguments/);
  expectError(
    propose("proposeRecurring", { name: "X", amount: 1, accountName: "BCA", frequency: "hourly" }),
    /Invalid arguments/,
  );
});

test("proposeAccount builds a new account card", () => {
  const card = expectCard(
    propose("proposeAccount", { name: "Dompet Digital", type: "ewallet", initialBalance: 50000 }),
    "account",
  );
  assert.equal(card.title, "Buat akun");
  assert.equal(card.description, "Dompet Digital IDR 50000");
  assert.deepEqual(card.details.map((detail) => detail.label), [
    "Nama",
    "Jenis akun",
    "Mata uang",
    "Saldo awal",
  ]);
  assert.deepEqual(card.payload, {
    name: "Dompet Digital",
    type: "ewallet",
    currency: "IDR",
    initialBalance: 50000,
  });

  const minimal = expectCard(propose("proposeAccount", { name: "Kas", type: "cash" }), "account");
  assert.equal(minimal.payload.initialBalance, 0);

  const foreign = expectCard(
    propose("proposeAccount", { name: "DBS", type: "bank", currency: "SGD", initialBalance: 10 }),
    "account",
  );
  assert.equal(foreign.payload.currency, "SGD");
});

test("proposeAccount refuses unknown types and negative balances", () => {
  expectError(propose("proposeAccount", { name: "X", type: "crypto" }), /Invalid arguments/);
  expectError(
    propose("proposeAccount", { name: "X", type: "bank", initialBalance: -1 }),
    /Invalid arguments/,
  );
  expectError(propose("proposeAccount", { name: "X" }), /Invalid arguments/);
});

test("proposeDebt builds a debt or receivable contract card", () => {
  const debt = expectCard(
    propose("proposeDebt", { counterpartyName: "Budi", initialAmount: 250000 }),
    "debt",
  );
  assert.equal(debt.title, "Catat utang/piutang");
  assert.equal(debt.description, "Budi IDR 250000");
  assert.deepEqual(debt.payload, {
    type: "debt",
    counterpartyName: "Budi",
    initialAmount: 250000,
    currency: "IDR",
    dueDate: null,
    notes: null,
  });

  const receivable = expectCard(
    propose(
      "proposeDebt",
      {
        counterpartyName: "Andi",
        initialAmount: 100,
        type: "receivable",
        currency: "SGD",
        dueDate: "2026-05-01",
        notes: "pinjam",
      },
    ),
    "debt",
  );
  assert.equal(receivable.payload.type, "receivable");
  assert.equal(receivable.payload.currency, "SGD");
  assert.equal(receivable.payload.dueDate, "2026-05-01");
});

test("proposeDebt refuses bad amounts and types", () => {
  expectError(propose("proposeDebt", { counterpartyName: "Budi", initialAmount: 0 }), /Invalid arguments/);
  expectError(
    propose("proposeDebt", { counterpartyName: "Budi", initialAmount: 1, type: "loan" }),
    /Invalid arguments/,
  );
});

test("proposeCategory builds a category card with the builder's defaults", () => {
  const card = expectCard(propose("proposeCategory", { name: "Kopi" }), "category");
  assert.equal(card.title, "Buat kategori");
  assert.equal(card.description, "Kopi - Pengeluaran");
  assert.deepEqual(card.payload, { name: "Kopi", type: "expense", icon: "Tag" });

  const income = expectCard(
    propose("proposeCategory", { name: "Bonus", type: "income", icon: "coffee" }),
    "category",
  );
  assert.equal(income.payload.type, "income");
  // Same cosmetic normalization as the deterministic builder.
  assert.equal(income.payload.icon, "Coffee");
});

test("proposeCategory refuses an empty name", () => {
  expectError(propose("proposeCategory", { name: "   " }), /Invalid arguments/);
  expectError(propose("proposeCategory", { name: "Kopi", type: "transfer" }), /Invalid arguments/);
});

// ---------------------------------------------------------------------------
// Batch 6: tag rule delete, generic dispatcher
// ---------------------------------------------------------------------------

test("proposeTagRuleDelete resolves one rule and mirrors the card", () => {
  const card = expectCard(
    propose("proposeTagRuleDelete", { ruleName: "Makan" }, tagRuleEntities()),
    "tagRuleDelete",
  );
  assert.equal(card.title, "Hapus rule tag");
  assert.match(card.description, /Makan → #makan\nAksi ini bisa dibatalkan/);
  assert.deepEqual(card.payload, {
    targetId: TAG_RULE_MAKAN,
    name: "Makan",
    amountLabel: "#makan",
    statusLabel: "Aktif",
  });
});

test("proposeTagRuleDelete refuses unavailable, unknown and ambiguous rules", () => {
  expectError(propose("proposeTagRuleDelete", { ruleName: "Makan" }), {
    error: "not_available",
    resource: "tag rules",
  });
  expectError(propose("proposeTagRuleDelete", { ruleName: "Nope" }, tagRuleEntities()), {
    error: "ambiguous",
    kind: "tag rule",
    name: "Nope",
  });
  expectError(
    propose(
      "proposeTagRuleDelete",
      { ruleName: "Makan" },
      tagRuleEntities([TAG_RULE_MAKAN_ROW, { ...TAG_RULE_MAKAN_ROW, id: TAG_RULE_GRAB }]),
    ),
    { error: "ambiguous", kind: "tag rule", name: "Makan" },
  );
});

test("propose_action builds the generic investment cash transfer", () => {
  const card = expectCard(
    propose(
      "propose_action",
      {
        kind: "investmentCashTransfer",
        args: { fromAccountName: "BCA", toAccountName: "RDN", amount: 500000 },
      },
      investmentEntities(),
    ),
    "investmentCashTransfer",
  );
  assert.equal(card.title, "Top up saldo investasi");
  assert.equal(card.description, "BCA Utama → RDN IDR 500000");
  assert.deepEqual(card.payload, {
    fromAccountId: BCA,
    toAccountId: RDN,
    grossAmount: 500000,
    description: "Top up saldo investasi",
    transferDate: TODAY,
  });
});

test("propose_action validates the kind against the manifest", () => {
  expectError(propose("propose_action", { kind: "nope", args: {} }, investmentEntities()), {
    error: "unknown_kind",
    kind: "nope",
  });
  expectError(
    propose("propose_action", { kind: "transaction", args: {} }, investmentEntities()),
    { error: "kind_is_specific", kind: "transaction" },
  );
  expectError(
    propose("propose_action", { kind: "accountDelete", args: {} }, investmentEntities()),
    { error: "kind_is_builder_only", kind: "accountDelete" },
  );
});

test("propose_action validates the args with the kind's schema", () => {
  expectError(
    propose("propose_action", { kind: "investmentCashTransfer", args: {} }, investmentEntities()),
    { error: "invalid_args", kind: "investmentCashTransfer" },
  );
  expectError(
    propose(
      "propose_action",
      {
        kind: "investmentCashTransfer",
        args: { fromAccountName: "BCA", toAccountName: "RDN", amount: 0 },
      },
      investmentEntities(),
    ),
    { error: "invalid_args", kind: "investmentCashTransfer" },
  );
});

test("propose_action refuses a top-up that is not one", () => {
  const action = (args) =>
    propose("propose_action", { kind: "investmentCashTransfer", args }, investmentEntities());
  // The destination must be an investment account.
  expectError(action({ fromAccountName: "BCA", toAccountName: "Mandiri", amount: 1 }), {
    error: "not_investment_account",
    account: "Mandiri",
    type: "bank",
  });
  // Money must not leave the investment account.
  const twoRdn = investmentEntities();
  twoRdn.accounts = [
    ...twoRdn.accounts,
    { id: DEBT_PIUTANG, name: "Investasi Kedua", currency: "IDR", type: "investment", isActive: true },
  ];
  const outOfRdn = propose(
    "propose_action",
    {
      kind: "investmentCashTransfer",
      args: { fromAccountName: "RDN", toAccountName: "Investasi Kedua", amount: 1 },
    },
    twoRdn,
  );
  expectError(outOfRdn, { error: "not_a_top_up", from: "RDN" });
  // Cross-currency is never drafted.
  expectError(action({ fromAccountName: "DBS", toAccountName: "RDN", amount: 1 }), {
    error: "cross_currency_transfer",
  });
  // The same account twice is not a transfer.
  expectError(action({ fromAccountName: "BCA", toAccountName: "BCA", amount: 1 }), {
    error: "same_account",
    account: "BCA Utama",
  });
});

test("every manifest kind is reachable exactly as its tier says", () => {
  for (const entry of POCKY_ACTION_MANIFEST_ENTRIES) {
    const result = propose("propose_action", { kind: entry.kind, args: {} }, investmentEntities());
    if (entry.proposal === "specific") {
      expectError(result, { error: "kind_is_specific", kind: entry.kind });
    } else if (entry.proposal === "builder-only") {
      expectError(result, { error: "kind_is_builder_only", kind: entry.kind });
    } else if ("error" in result) {
      // A generic kind is dispatched (its own schema may still refuse the
      // empty args) - never the tier refusals of another tier.
      const parsed = JSON.parse(result.error);
      for (const forbidden of ["kind_is_specific", "kind_is_builder_only", "kind_not_supported"]) {
        assert.notEqual(parsed.error, forbidden, `${entry.kind}: ${forbidden}`);
      }
    }
  }
});

test("family gating offers only the selected families' proposal tools", () => {
  assert.deepEqual(
    proposalToolsForFamilies(["investment"]).map((tool) => tool.name),
    [
      "proposeStockTrade",
      "proposeCryptoTrade",
      "proposeEtfTrade",
      "proposeInvestmentAsset",
      "proposeInvestmentAssetEvent",
      "proposeInvestmentAssetEventUpdate",
      "proposeInvestmentAssetEventDelete",
      "proposeLegacyInvestmentIncome",
      "proposeLegacyInvestmentIncomeDelete",
      "proposeStockTradeUpdate",
      "proposeCryptoTradeUpdate",
      "proposeEtfTradeUpdate",
      "proposeDepositRollover",
      "proposeStockTradeDelete",
      "proposeCryptoTradeDelete",
      "proposeEtfTradeDelete",
    ],
  );
  assert.deepEqual(
    proposalToolsForFamilies(["tag"]).map((tool) => tool.name),
    [
      "proposeTagRuleCreate",
      "proposeTagRuleToggle",
      "proposeTagRuleDelete",
      "proposeTagMerge",
      "proposeTagRemove",
    ],
  );
  assert.deepEqual(
    proposalToolsForFamilies(["template"]).map((tool) => tool.name),
    ["proposePinnedTemplate", "proposePinnedTemplateDelete"],
  );
  assert.deepEqual(
    proposalToolsForFamilies(["account"]).map((tool) => tool.name),
    ["proposeAccountUpdate", "proposeAccount"],
  );
  assert.deepEqual(
    proposalToolsForFamilies(["category"]).map((tool) => tool.name),
    ["proposeCategoryUpdate", "proposeCategory"],
  );
  assert.deepEqual(
    proposalToolsForFamilies(["goal"]).map((tool) => tool.name),
    [
      "proposeGoalDeposit",
      "proposeGoalUpdate",
      "proposeGoalDelete",
      "proposeGoalDepositDelete",
      "proposeGoal",
    ],
  );
  assert.deepEqual(
    proposalToolsForFamilies(["debt"]).map((tool) => tool.name),
    [
      "proposeDebtPayment",
      "proposeDebtUpdate",
      "proposeDebtDelete",
      "proposeDebtPaymentDelete",
      "proposeDebt",
    ],
  );
  assert.deepEqual(
    proposalToolsForFamilies(["budget"]).map((tool) => tool.name),
    ["proposeBudgetDelete", "proposeBudget"],
  );
  assert.deepEqual(
    proposalToolsForFamilies(["recurring"]).map((tool) => tool.name),
    ["proposeRecurringPause", "proposeRecurringDelete", "proposeRecurring"],
  );
  assert.deepEqual(
    proposalToolsForFamilies(["transfer"]).map((tool) => tool.name),
    [
      "proposeTransfer",
      "proposeTransferDelete",
      "proposeInvestmentCashTransferDelete",
      "propose_action",
    ],
  );
  assert.deepEqual(
    proposalToolsForFamilies(["price"]).map((tool) => tool.name),
    ["proposeRefreshPrices"],
  );
  assert.equal(proposalToolsForFamilies(["investment", "tag"]).length, 16);
  assert.deepEqual(proposalToolsForFamilies([]), []);
  assert.equal(proposalToolsForFamilies(["investment", "tag"], 2).length, 2);
  // A small cap never starves the second family: one tool each.
  assert.deepEqual(
    proposalToolsForFamilies(["investment", "tag"], 2).map(
      (tool) =>
        POCKY_ACTION_MANIFEST_ENTRIES.find((entry) => entry.kind === tool.kind)?.family,
    ),
    ["investment", "tag"],
  );
  assert.equal(proposalToolsForFamilies(["investment", "tag"], 0).length, 0);
  assert.equal(
    proposalToolsForFamilies(["investment", "tag"], 999).length,
    POCKY_PROPOSAL_TOOLS_PER_TURN_MAX,
  );
});

// ---------------------------------------------------------------------------
// Resolution errors: factual, with bounded names
// ---------------------------------------------------------------------------

test("an unknown category error lists valid names, bounded", () => {
  const categories = Array.from({ length: 15 }, (_, index) => ({
    id: `cat-${index}`,
    name: `Category ${index}`,
    type: "expense",
  }));
  const entities = baseEntities({ categories });
  const error = expectError(
    propose(
      "proposeTransaction",
      { accountName: "BCA", categoryName: "Iuran", type: "expense", amount: 5000 },
      entities,
    ),
    { error: "unknown_category", name: "Iuran" },
  );
  // Bounded to the cap, in the user's pool order, never every name.
  assert.equal(error.available.length, RESOLUTION_NAMES_MAX);
  assert.deepEqual(
    error.available,
    categories.slice(0, RESOLUTION_NAMES_MAX).map((entry) => entry.name),
  );
});

test("an unknown account error lists valid names", () => {
  const error = expectError(
    propose("proposeTransaction", {
      accountName: "Jago",
      categoryName: "Makan",
      type: "expense",
      amount: 5000,
    }),
    { error: "unknown_account", name: "Jago" },
  );
  assert.deepEqual(error.available, ["BCA Utama", "Mandiri", "DBS"]);
});

test("an ambiguous name error lists the plausible matches", () => {
  const entities = baseEntities({
    accounts: [
      { id: BCA, name: "BCA Utama", currency: "IDR" },
      { id: BCA_BISNIS, name: "BCA Bisnis", currency: "IDR" },
    ],
  });
  const error = expectError(
    propose(
      "proposeTransaction",
      { accountName: "BCA", categoryName: "Makan", type: "expense", amount: 1000 },
      entities,
    ),
    { error: "ambiguous", kind: "account", name: "BCA" },
  );
  assert.deepEqual(error.matches, ["BCA Utama", "BCA Bisnis"]);
});
