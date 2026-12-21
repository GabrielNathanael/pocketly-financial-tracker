/**
 * Proposal tools: the only tools through which the MODEL may prepare an
 * action draft inside the native agent loop.
 *
 * A proposal tool never writes. It resolves the names in its arguments
 * against the user's own entities and returns one pending `PockyActionCard`
 * with exactly the shape the deterministic draft builders in orchestrate.ts
 * produce. The card is persisted with `actionStatus: "pending"` and only runs
 * after the user confirms it (or the server-owned access mode does), through
 * the same claim + execute path as every other draft - so access modes, undo
 * receipts and audit attribution are unchanged.
 *
 * The model passes NAMES (accountName, categoryName, ...), never ids: ids are
 * resolved here from the turn's entity context, and 0 or >1 matches refuse
 * the proposal instead of guessing.
 *
 * Only the native agent loop (Gemini function calling) offers them; the
 * legacy JSON protocol (Gemma) has no tool declarations at all and keeps its
 * deterministic drafts unchanged.
 *
 * Pure module: no Supabase, no server actions, no IO. The executor injects
 * the already-loaded entity pools, today, the language and the app's money
 * helpers, which keeps every rule unit-testable with
 * `node --experimental-strip-types` (tests/pocky-action-tools.test.mjs).
 */
import { z } from "zod";
import {
  extractMentionedCandidates,
  matchNamedCandidate,
  type NamedCandidate,
} from "./entities.ts";
import { matchUniqueNamedRow } from "./entity-targets.ts";
import { normalizePockyText } from "./router.ts";
import { currencyCodeSchema, dateStringSchema } from "./tools.ts";
import type { PockyActionCard, PockyActionKind, PockyToolDefinition } from "./types.ts";
import { pocky as pockyStrings } from "../../i18n/modules/pocky.ts";
import { DEFAULT_CURRENCY, normalizeCurrencyCodeStrict } from "../../constants/currencies.ts";

// ---------------------------------------------------------------------------
// Entity context of one proposal
// ---------------------------------------------------------------------------

/** Account row as the entity loader knows it (extra fields are optional). */
export interface ProposalAccount extends NamedCandidate {
  currency?: string | null;
  isDefault?: boolean;
  type?: string;
  isActive?: boolean;
}

/** Category row as the entity loader knows it. */
export interface ProposalCategory extends NamedCandidate {
  type?: string;
}

/** Recent transaction row a delete proposal may target (display fields only). */
export interface ProposalTransactionRow {
  id: string;
  description: string | null;
  amount: number;
  currency?: string | null;
  transaction_date: string;
  account_id: string;
  category_id: string | null;
}

/** Budget row a delete proposal may target. */
export interface ProposalBudgetRow {
  id: string;
  category_id: string;
  amount: number;
  currency: string | null;
  period_start_date: string;
}

/** Savings goal row a deposit proposal may target. */
export interface ProposalGoalRow {
  id: string;
  name: string;
  currency: string | null;
  /** in_progress / completed / paused; missing means open. */
  status?: string | null;
}

/** Recurring schedule row a pause/resume proposal may target. */
export interface ProposalRecurringRow {
  id: string;
  name: string;
  amount: number | string;
  currency: string | null;
  account_id: string;
  is_active: boolean;
}

/** Debt/receivable header a payment proposal may target. */
export interface ProposalDebtRow {
  id: string;
  name: string;
  currency?: string | null;
  status?: string | null;
  type?: string | null;
}

/** What the model must say to single out one recent transaction to change. */
export interface TransactionTargetQuery {
  /** Description words plus already-resolved account/category names. */
  text?: string;
  /** Exact stored amount (matched with a half-unit tolerance). */
  amount?: number;
  /** Exact calendar date (YYYY-MM-DD), when known. */
  date?: string;
}

/** The one recent transaction a resolver matched (display fields only). */
export interface ProposalTransactionTarget {
  id: string;
  description: string | null;
  amount: number;
  currency: string | null;
  transactionDate: string;
  accountId: string;
  categoryId: string | null;
}

/** Extra pools (or resolvers) a proposal declares before it can be built. */
export type ProposalNeed = "transactions" | "budgets" | "goals" | "recurring";

/**
 * Everything a proposal builder may read. The executor fills it from the
 * turn's entity loader (plus the extra pools a proposal declares); tests pass
 * plain fixtures.
 */
export interface ProposalEntities {
  accounts: ProposalAccount[];
  categories: ProposalCategory[];
  /** Debt headers, straight from the entity loader (already user-scoped). */
  debts?: ProposalDebtRow[];
  /** Current calendar date in the user's timezone (YYYY-MM-DD). */
  today: string;
  language: "id" | "en";
  /** Loaded only for tools whose `needs` lists them. */
  recentTransactions?: ProposalTransactionRow[];
  budgets?: ProposalBudgetRow[];
  goals?: ProposalGoalRow[];
  recurring?: ProposalRecurringRow[];
  /**
   * Exact recent-transaction resolution, injected by the orchestrator for
   * proposeTransactionUpdate: it reuses the same finder as the deterministic
   * update/delete builders (amount, account, category, description, date) and
   * returns null on zero or several matches - never a guess.
   */
  resolveTransactionTarget?: (input: TransactionTargetQuery) => ProposalTransactionTarget | null;
  /**
   * The app's own money helpers, injected so this module stays free of
   * alias-importing utility modules. Production passes formatCurrency and
   * roundMoney; tests pass deterministic fakes.
   */
  money: {
    format: (amount: number, currency: string) => string;
    round: (amount: number, currency: string) => number;
  };
}

/** One proposal either builds a card or explains why it refused. */
export type ProposalBuildResult = { card: PockyActionCard } | { error: string };

/**
 * Tool definition plus the card kind it can ever produce, the extra entity
 * pools the executor must load and the builder itself.
 */
export interface PockyProposalToolDefinition extends PockyToolDefinition {
  schema: z.ZodType;
  /** The only action kind this tool can build (never a write). */
  kind: PockyActionKind;
  /** Extra entity pools the executor loads before calling the builder. */
  needs?: ReadonlyArray<ProposalNeed>;
  buildProposal: (args: unknown, entities: ProposalEntities) => ProposalBuildResult;
}

// ---------------------------------------------------------------------------
// Name resolution: the same "never guess" rules as the deterministic builders
// ---------------------------------------------------------------------------

/**
 * One account named in `text`, or null when the segment is empty, names
 * nothing, or could refer to more than one account. `matchNamedCandidate`
 * already refuses a tie between equally good matches; the mention check also
 * rejects a segment that contains several full names.
 */
export function matchUniqueAccount<T extends NamedCandidate>(
  text: string,
  accounts: T[],
): T | null {
  if (!text.trim()) return null;
  const matched = matchNamedCandidate(text, accounts);
  if (!matched) return null;
  if (extractMentionedCandidates(text, accounts).length > 1) return null;
  return accounts.find((entry) => entry.id === matched.id) ?? null;
}

/**
 * Category named in `phrase`: exact case-insensitive name first, then a
 * contains match that must be unique (expense categories preferred). A tie
 * returns null - the builder never guesses.
 */
export function resolveCategoryByName<T extends NamedCandidate & { type?: string }>(
  phrase: string,
  categories: T[],
): T | null {
  const wanted = normalizePockyText(phrase);
  if (!wanted) return null;

  const exact = categories.filter((entry) => normalizePockyText(entry.name) === wanted);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) {
    const expense = exact.filter((entry) => entry.type === "expense");
    return expense.length === 1 ? expense[0] : null;
  }

  const partial = categories.filter((entry) => normalizePockyText(entry.name).includes(wanted));
  const expensePartial = partial.filter((entry) => entry.type === "expense");
  const pool = expensePartial.length > 0 ? expensePartial : partial;
  return pool.length === 1 ? pool[0] : null;
}

function noUnique(
  kind: "account" | "category" | "goal" | "recurring schedule" | "debt",
  name: string,
): string {
  return `No single ${kind} matches "${name}". Ask the user which ${kind} they mean.`;
}

function tooSmall(currency: string): string {
  return `The amount rounds to zero in ${currency}. Ask for a larger amount.`;
}

/**
 * Account that funds a deposit/payment in `currency`: the named one (which
 * must use that currency) or the default / only account in it. Same rule as
 * the deterministic goal-deposit and debt-payment builders - never a guess.
 */
function resolveFundingAccount(args: {
  accountName?: string;
  currency: string;
  accounts: ProposalAccount[];
}): { account: ProposalAccount } | { error: string } {
  if (args.accountName) {
    const named = matchUniqueAccount(args.accountName, args.accounts);
    if (!named) return { error: noUnique("account", args.accountName) };
    const namedCurrency = normalizeCurrencyCodeStrict(named.currency);
    if (namedCurrency !== args.currency) {
      return {
        error: `Account "${named.name}" is ${
          namedCurrency ?? "in an unknown currency"
        } but the amount is ${args.currency}. Ask the user which account to use.`,
      };
    }
    return { account: named };
  }
  const sameCurrency = args.accounts.filter(
    (entry) => normalizeCurrencyCodeStrict(entry.currency) === args.currency,
  );
  const account =
    sameCurrency.find((entry) => entry.isDefault) ??
    (sameCurrency.length === 1 ? sameCurrency[0] : null);
  if (!account) {
    return {
      error: `No single ${args.currency} account to use. Ask the user which account to use.`,
    };
  }
  return { account };
}

/**
 * Exactly one row whose name the text mentions, and the text mentions no
 * other row: the same "never guess" rule as matchUniqueAccount.
 */
function matchUniqueNamedEntity<T extends NamedCandidate>(text: string, rows: T[]): T | null {
  const matched = matchUniqueNamedRow(text, rows, (row) => row.name);
  if (!matched) return null;
  if (extractMentionedCandidates(text, rows).length > 1) return null;
  return rows.find((row) => row.id === matched.id) ?? null;
}

/** Toggle proposals target rows too: an already-matching state is refused. */
function recurringStateError(row: ProposalRecurringRow, desiredActive: boolean): string {
  return `Recurring schedule "${row.name}" is already ${
    desiredActive ? "active" : "paused"
  }. Ask the user what they want instead.`;
}

function currencyMismatch(actual: string, accountName: string, expected: string): string {
  return `The amount is in ${actual} but account "${accountName}" uses ${expected}. Ask the user which currency is right.`;
}

function noDescription(language: "id" | "en"): string {
  return language === "en" ? "no description" : "tanpa keterangan";
}

/** Only the transaction title has no key in the shared Pocky strings yet. */
const TRANSACTION_ACTION_TITLE = { id: "Catat transaksi", en: "Record transaction" } as const;

// ---------------------------------------------------------------------------
// Card builders (same fields as the deterministic builders in orchestrate.ts)
// ---------------------------------------------------------------------------

const transactionSchema = z.object({
  accountName: z.string().trim().min(1).max(120),
  categoryName: z.string().trim().min(1).max(120),
  type: z.enum(["expense", "income"]),
  amount: z.coerce.number().finite().positive(),
  currency: currencyCodeSchema.optional(),
  description: z.string().trim().max(500).optional(),
  date: dateStringSchema.optional(),
});

function buildTransactionCard(
  args: z.infer<typeof transactionSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const account = matchUniqueAccount(args.accountName, entities.accounts);
  if (!account) return { error: noUnique("account", args.accountName) };
  const category = resolveCategoryByName(args.categoryName, entities.categories);
  if (!category) return { error: noUnique("category", args.categoryName) };

  const currency = normalizeCurrencyCodeStrict(account.currency) ?? args.currency;
  if (!currency) {
    return { error: `Account "${account.name}" has no currency. Ask the user which currency to use.` };
  }
  if (args.currency && args.currency !== currency) {
    return { error: currencyMismatch(args.currency, account.name, currency) };
  }
  const amount = entities.money.round(args.amount, currency);
  if (!(amount > 0)) return { error: tooSmall(currency) };

  const transactionDate = args.date ?? entities.today;
  const description = args.description?.trim() ?? "";
  const strings = pockyStrings[entities.language];
  const amountLabel = entities.money.format(amount, currency);
  const typeLabel = args.type === "income" ? strings.editTypeIncome : strings.editTypeExpense;

  return {
    card: {
      kind: "transaction",
      title: TRANSACTION_ACTION_TITLE[entities.language],
      description: `${typeLabel} ${amountLabel} - ${description || noDescription(entities.language)}`,
      details: [
        { label: strings.editAccount, value: account.name },
        { label: strings.editCategory, value: category.name },
        { label: strings.editDate, value: transactionDate },
      ],
      payload: {
        accountId: account.id,
        categoryId: category.id,
        type: args.type,
        amount,
        currency,
        description: description || null,
        transactionDate,
      },
    },
  };
}

const transferSchema = z.object({
  fromAccountName: z.string().trim().min(1).max(120),
  toAccountName: z.string().trim().min(1).max(120),
  amount: z.coerce.number().finite().positive(),
  currency: currencyCodeSchema.optional(),
  description: z.string().trim().max(255).optional(),
  date: dateStringSchema.optional(),
});

function buildTransferCard(
  args: z.infer<typeof transferSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const source = matchUniqueAccount(args.fromAccountName, entities.accounts);
  if (!source) return { error: noUnique("account", args.fromAccountName) };
  const destination = matchUniqueAccount(args.toAccountName, entities.accounts);
  if (!destination) return { error: noUnique("account", args.toAccountName) };
  if (source.id === destination.id) {
    return { error: "The source and destination accounts are the same. Ask which two accounts to use." };
  }

  const currency = normalizeCurrencyCodeStrict(source.currency);
  if (!currency) {
    return { error: `Account "${source.name}" has no currency. Ask the user which currency to use.` };
  }
  const destinationCurrency = normalizeCurrencyCodeStrict(destination.currency);
  if (destinationCurrency !== currency) {
    return {
      error: `"${source.name}" is ${currency} but "${destination.name}" is ${
        destinationCurrency ?? "another currency"
      }: a cross-currency transfer is not drafted. Ask which account to use.`,
    };
  }
  if (args.currency && args.currency !== currency) {
    return { error: currencyMismatch(args.currency, source.name, currency) };
  }
  const amount = entities.money.round(args.amount, currency);
  if (!(amount > 0)) return { error: tooSmall(currency) };

  const transferDate = args.date ?? entities.today;
  const strings = pockyStrings[entities.language];
  const amountLabel = entities.money.format(amount, currency);
  return {
    card: {
      kind: "transfer",
      title: strings.transferActionTitle,
      description: `${source.name} → ${destination.name} ${amountLabel}`,
      details: [
        { label: strings.editFromAccount, value: source.name },
        { label: strings.editToAccount, value: destination.name },
        { label: strings.editAmount, value: amountLabel },
        { label: strings.editDate, value: transferDate },
      ],
      payload: {
        fromAccountId: source.id,
        toAccountId: destination.id,
        amount,
        description: args.description?.trim() || null,
        transferDate,
        transferDateLocal: transferDate,
      },
    },
  };
}

const transactionDeleteSchema = z.object({
  /** Words of the transaction description to match. */
  query: z.string().trim().max(120).optional(),
  amount: z.coerce.number().finite().positive().optional(),
  accountName: z.string().trim().min(1).max(120).optional(),
  categoryName: z.string().trim().min(1).max(120).optional(),
  date: dateStringSchema.optional(),
});

function buildTransactionDeleteCard(
  args: z.infer<typeof transactionDeleteSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const rows = entities.recentTransactions;
  if (!rows) {
    return { error: "Recent transactions are not available this turn. Ask the user to try again." };
  }

  let account: ProposalAccount | null = null;
  if (args.accountName) {
    account = matchUniqueAccount(args.accountName, entities.accounts);
    if (!account) return { error: noUnique("account", args.accountName) };
  }
  let category: ProposalCategory | null = null;
  if (args.categoryName) {
    category = resolveCategoryByName(args.categoryName, entities.categories);
    if (!category) return { error: noUnique("category", args.categoryName) };
  }

  const query = args.query ? normalizePockyText(args.query) : "";
  const matches = rows.filter((row) => {
    if (account && row.account_id !== account.id) return false;
    if (category && row.category_id !== category.id) return false;
    if (args.amount !== undefined && Math.abs(Number(row.amount) - args.amount) > 0.5) return false;
    if (args.date && row.transaction_date !== args.date) return false;
    if (query && !normalizePockyText(row.description ?? "").includes(query)) return false;
    return true;
  });
  if (matches.length !== 1) {
    return {
      error:
        matches.length === 0
          ? "No recent transaction matches. Ask the user for the description, amount, account or date."
          : `${matches.length} recent transactions match. Ask the user for the amount, account or date to narrow it down.`,
    };
  }

  const target = matches[0];
  const rowAccount = entities.accounts.find((entry) => entry.id === target.account_id) ?? null;
  const rowCategory = entities.categories.find((entry) => entry.id === target.category_id) ?? null;
  const currency =
    normalizeCurrencyCodeStrict(target.currency ?? rowAccount?.currency) ?? DEFAULT_CURRENCY;
  const amount = Number(target.amount) || 0;
  const amountLabel = entities.money.format(amount, currency);
  const description = target.description?.trim() || noDescription(entities.language);
  const strings = pockyStrings[entities.language];

  return {
    card: {
      kind: "transactionDelete",
      title: strings.transactionDeleteActionTitle,
      description: `${description} - ${amountLabel}\n${strings.transactionDeleteWarning}`,
      details: [
        { label: strings.editDate, value: target.transaction_date },
        { label: strings.editDescription, value: description },
        { label: strings.editAmount, value: amountLabel },
        { label: strings.editAccount, value: rowAccount?.name ?? "-" },
        { label: strings.editCategory, value: rowCategory?.name ?? "-" },
      ],
      payload: {
        transactionId: target.id,
        amount,
        description: target.description ?? null,
        transactionDate: target.transaction_date,
        accountId: target.account_id,
      },
    },
  };
}

const budgetDeleteSchema = z.object({
  categoryName: z.string().trim().min(1).max(120),
  amount: z.coerce.number().finite().positive().optional(),
  /** YYYY-MM or YYYY-MM-DD start of the budget period. */
  period: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}(?:-\d{2})?$/, "Use YYYY-MM or YYYY-MM-DD")
    .optional(),
  /** Narrows the currency like the deterministic builder's account mention. */
  accountName: z.string().trim().min(1).max(120).optional(),
});

function buildBudgetDeleteCard(
  args: z.infer<typeof budgetDeleteSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const rows = entities.budgets;
  if (!rows) {
    return { error: "Budgets are not available this turn. Ask the user to try again." };
  }
  const category = resolveCategoryByName(args.categoryName, entities.categories);
  if (!category) return { error: noUnique("category", args.categoryName) };

  let currencyFilter: string | null = null;
  if (args.accountName) {
    const account = matchUniqueAccount(args.accountName, entities.accounts);
    if (!account) return { error: noUnique("account", args.accountName) };
    currencyFilter = normalizeCurrencyCodeStrict(account.currency);
  }

  const periodPrefix = args.period ? args.period.slice(0, 7) : null;
  const matches = rows.filter((row) => {
    if (row.category_id !== category.id) return false;
    if (args.amount !== undefined && Math.abs(Number(row.amount) - args.amount) > 0.5) return false;
    if (currencyFilter && normalizeCurrencyCodeStrict(row.currency) !== currencyFilter) return false;
    if (periodPrefix && !row.period_start_date.startsWith(periodPrefix)) return false;
    return true;
  });
  if (matches.length !== 1) {
    return {
      error:
        matches.length === 0
          ? "No budget matches. Ask the user for the category, amount or period."
          : `${matches.length} budgets match. Ask the user for the amount, account or period to narrow it down.`,
    };
  }

  const row = matches[0];
  const currency = normalizeCurrencyCodeStrict(row.currency) ?? DEFAULT_CURRENCY;
  const amountLabel = entities.money.format(Number(row.amount) || 0, currency);
  const strings = pockyStrings[entities.language];
  return {
    card: {
      kind: "budgetDelete",
      title: strings.budgetDeleteActionTitle,
      description: `${category.name} - ${amountLabel} (${row.period_start_date})\n${strings.undoableDeleteWarning}`,
      details: [
        { label: strings.editCategory, value: category.name },
        { label: strings.editAmount, value: amountLabel },
        { label: strings.editPeriod, value: row.period_start_date },
      ],
      payload: {
        targetId: row.id,
        name: category.name.slice(0, 255),
        amountLabel,
        dateLabel: row.period_start_date,
      },
    },
  };
}

const transactionUpdateSchema = z
  .object({
    /** Words of the CURRENT transaction description. */
    query: z.string().trim().max(120).optional(),
    /** The CURRENT amount, to narrow the match. */
    amount: z.coerce.number().finite().positive().optional(),
    accountName: z.string().trim().min(1).max(120).optional(),
    categoryName: z.string().trim().min(1).max(120).optional(),
    newAmount: z.coerce.number().finite().positive().optional(),
    newDescription: z.string().trim().max(500).optional(),
    newCategoryName: z.string().trim().min(1).max(120).optional(),
    newDate: dateStringSchema.optional(),
  })
  .refine(
    (data) =>
      data.newAmount !== undefined ||
      data.newDescription !== undefined ||
      data.newCategoryName !== undefined ||
      data.newDate !== undefined,
    { message: "At least one new value is required" },
  );

function buildTransactionUpdateCard(
  args: z.infer<typeof transactionUpdateSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const resolveTarget = entities.resolveTransactionTarget;
  if (!resolveTarget) {
    return {
      error: "Recent transactions are not available this turn. Ask the user to try again.",
    };
  }
  // The target half must identify something: an empty query would match the
  // only recent row by accident.
  if (!args.query && args.amount === undefined && !args.accountName && !args.categoryName) {
    return {
      error: "Say which transaction to change: description words, amount, account or category.",
    };
  }

  let account: ProposalAccount | null = null;
  if (args.accountName) {
    account = matchUniqueAccount(args.accountName, entities.accounts);
    if (!account) return { error: noUnique("account", args.accountName) };
  }
  let category: ProposalCategory | null = null;
  if (args.categoryName) {
    category = resolveCategoryByName(args.categoryName, entities.categories);
    if (!category) return { error: noUnique("category", args.categoryName) };
  }
  let newCategory: ProposalCategory | null = null;
  if (args.newCategoryName) {
    newCategory = resolveCategoryByName(args.newCategoryName, entities.categories);
    if (!newCategory) return { error: noUnique("category", args.newCategoryName) };
  }

  const target = resolveTarget({
    text: [args.query ?? "", account?.name ?? "", category?.name ?? ""]
      .filter((part) => part.trim())
      .join(" "),
    ...(args.amount !== undefined ? { amount: args.amount } : {}),
  });
  if (!target) {
    return {
      error:
        "No single recent transaction matches. Ask the user for the description, amount, account, category or date.",
    };
  }

  const rowAccount = entities.accounts.find((entry) => entry.id === target.accountId) ?? account;
  const currentCategory =
    entities.categories.find((entry) => entry.id === target.categoryId) ?? null;
  const nextCategory = newCategory ?? currentCategory;
  const currency =
    normalizeCurrencyCodeStrict(target.currency ?? rowAccount?.currency) ?? DEFAULT_CURRENCY;
  const currentAmount = Number(target.amount) || 0;
  const nextAmount =
    args.newAmount !== undefined
      ? entities.money.round(args.newAmount, currency)
      : currentAmount;
  if (!(nextAmount > 0)) return { error: tooSmall(currency) };

  const currentDescription = target.description?.trim() ?? "";
  const nextDescription =
    args.newDescription !== undefined
      ? args.newDescription || null
      : target.description ?? null;
  const currentDate = target.transactionDate.slice(0, 10);

  const strings = pockyStrings[entities.language];
  const currentAmountLabel = entities.money.format(currentAmount, currency);
  const nextAmountLabel = entities.money.format(nextAmount, currency);
  const changes: string[] = [];
  if (args.newAmount !== undefined) {
    changes.push(`${strings.editAmount}: ${currentAmountLabel} → ${nextAmountLabel}`);
  }
  if (args.newDescription !== undefined) {
    changes.push(`${strings.editDescription}: ${nextDescription || "-"}`);
  }
  if (newCategory) {
    changes.push(
      `${strings.editCategory}: ${currentCategory?.name ?? "-"} → ${newCategory.name}`,
    );
  }
  if (args.newDate) {
    changes.push(`${strings.editDate}: ${currentDate} → ${args.newDate}`);
  }

  return {
    card: {
      kind: "transactionUpdate",
      title: strings.transactionUpdateActionTitle,
      description: `${
        currentDescription || noDescription(entities.language)
      } - ${currentAmountLabel}\n${changes.join("\n")}`,
      details: [
        { label: strings.editDate, value: args.newDate ?? currentDate },
        { label: strings.editDescription, value: nextDescription || "-" },
        { label: strings.editAmount, value: nextAmountLabel },
        { label: strings.editAccount, value: rowAccount?.name ?? "-" },
        { label: strings.editCategory, value: nextCategory?.name ?? "-" },
      ],
      payload: {
        transactionId: target.id,
        amount: nextAmount,
        description: nextDescription,
        // Display-only context for the inline editor, like the deterministic card.
        accountId: target.accountId,
        ...(newCategory ? { categoryId: newCategory.id } : {}),
        ...(args.newDate ? { transactionDate: args.newDate } : {}),
      },
    },
  };
}

const goalDepositSchema = z.object({
  goalName: z.string().trim().min(1).max(120),
  amount: z.coerce.number().finite().positive(),
  accountName: z.string().trim().min(1).max(120).optional(),
  date: dateStringSchema.optional(),
});

function buildGoalDepositCard(
  args: z.infer<typeof goalDepositSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const goals = entities.goals;
  if (!goals) {
    return { error: "Goals are not available this turn. Ask the user to try again." };
  }
  // Only open goals accept deposits (same filter as the deterministic builder);
  // a settled duplicate then cannot make an otherwise unique match ambiguous.
  const openGoals = goals.filter((row) => !row.status || row.status === "in_progress");
  const goal = matchUniqueNamedEntity(args.goalName, openGoals);
  if (!goal) {
    const closed = matchUniqueNamedEntity(args.goalName, goals);
    if (closed) {
      return {
        error: `Goal "${closed.name}" is not open for deposits (status: ${
          closed.status ?? "unknown"
        }). Ask the user to pick an active goal.`,
      };
    }
    return { error: noUnique("goal", args.goalName) };
  }

  const currency = normalizeCurrencyCodeStrict(goal.currency);
  if (!currency) {
    return { error: `Goal "${goal.name}" has no currency. Ask the user which currency to use.` };
  }
  const amount = entities.money.round(args.amount, currency);
  if (!(amount > 0)) return { error: tooSmall(currency) };
  const funding = resolveFundingAccount({
    accountName: args.accountName,
    currency,
    accounts: entities.accounts,
  });
  if ("error" in funding) return { error: funding.error };

  const depositDate = args.date ?? entities.today;
  const strings = pockyStrings[entities.language];
  const amountLabel = entities.money.format(amount, currency);
  return {
    card: {
      kind: "goalDeposit",
      title: strings.goalDepositActionTitle,
      description: `${goal.name} ${amountLabel}`,
      details: [
        { label: strings.editGoal, value: goal.name },
        { label: strings.editAmount, value: amountLabel },
        { label: strings.editAccount, value: funding.account.name },
        { label: strings.editDepositDate, value: depositDate },
      ],
      payload: {
        goalId: goal.id,
        accountId: funding.account.id,
        type: "deposit",
        amount,
        currency,
        depositDate,
        notes: null,
      },
    },
  };
}

const recurringPauseSchema = z.object({
  recurringName: z.string().trim().min(1).max(120),
  /** Defaults to pausing; resume flips isActive back on. */
  action: z.enum(["pause", "resume"]).optional(),
});

function buildRecurringPauseCard(
  args: z.infer<typeof recurringPauseSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const rows = entities.recurring;
  if (!rows) {
    return {
      error: "Recurring schedules are not available this turn. Ask the user to try again.",
    };
  }
  const row = matchUniqueNamedEntity(args.recurringName, rows);
  if (!row) return { error: noUnique("recurring schedule", args.recurringName) };
  const desiredActive = args.action === "resume";
  if (row.is_active === desiredActive) {
    return { error: recurringStateError(row, desiredActive) };
  }

  const account = entities.accounts.find((entry) => entry.id === row.account_id) ?? null;
  const currency =
    normalizeCurrencyCodeStrict(row.currency ?? account?.currency) ?? DEFAULT_CURRENCY;
  const amountLabel = entities.money.format(Number(row.amount) || 0, currency);
  const strings = pockyStrings[entities.language];
  const statusLabel = desiredActive ? strings.statusActive : strings.statusInactive;
  return {
    card: {
      kind: "recurringPause",
      title: desiredActive
        ? strings.recurringResumeActionTitle
        : strings.recurringPauseActionTitle,
      description: `${row.name} - ${amountLabel} - ${statusLabel}`,
      details: [
        { label: strings.editName, value: row.name },
        { label: strings.editStatus, value: statusLabel },
      ],
      payload: {
        targetId: row.id,
        isActive: desiredActive,
        name: row.name.slice(0, 255),
        statusLabel,
      },
    },
  };
}

const debtPaymentSchema = z.object({
  debtName: z.string().trim().min(1).max(120),
  amount: z.coerce.number().finite().positive(),
  accountName: z.string().trim().min(1).max(120).optional(),
  date: dateStringSchema.optional(),
});

function buildDebtPaymentCard(
  args: z.infer<typeof debtPaymentSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const debts = entities.debts;
  if (!debts) {
    return { error: "Debts are not available this turn. Ask the user to try again." };
  }
  // Settled/cancelled debts cannot receive a payment (same filter as the
  // deterministic builder).
  const payable = debts.filter((row) => !row.status || row.status === "active");
  const debt = matchUniqueNamedEntity(args.debtName, payable);
  if (!debt) {
    const settled = matchUniqueNamedEntity(args.debtName, debts);
    if (settled) {
      return {
        error: `Debt "${settled.name}" is not active (status: ${
          settled.status ?? "unknown"
        }). Ask the user to pick an active debt.`,
      };
    }
    return { error: noUnique("debt", args.debtName) };
  }

  const currency = normalizeCurrencyCodeStrict(debt.currency);
  if (!currency) {
    return { error: `Debt "${debt.name}" has no currency. Ask the user which currency to use.` };
  }
  const amount = entities.money.round(args.amount, currency);
  if (!(amount > 0)) return { error: tooSmall(currency) };
  const funding = resolveFundingAccount({
    accountName: args.accountName,
    currency,
    accounts: entities.accounts,
  });
  if ("error" in funding) return { error: funding.error };

  const paymentDate = args.date ?? entities.today;
  const strings = pockyStrings[entities.language];
  const amountLabel = entities.money.format(amount, currency);
  return {
    card: {
      kind: "debtPayment",
      title: strings.debtPaymentActionTitle,
      description: `${debt.name} ${amountLabel}`,
      details: [
        { label: strings.editDebt, value: debt.name },
        { label: strings.editAmount, value: amountLabel },
        { label: strings.editAccount, value: funding.account.name },
        { label: strings.editPaymentDate, value: paymentDate },
      ],
      payload: {
        debtId: debt.id,
        amount,
        paymentDate,
        accountId: funding.account.id,
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

function formatIssues(toolName: string, error: z.ZodError): string {
  const issues = error.issues.slice(0, 5).map((issue) => {
    const path = issue.path.join(".");
    return path ? `${path}: ${issue.message}` : issue.message;
  });
  return `Invalid arguments for ${toolName}: ${issues.join("; ")}.`;
}

/**
 * Typed definition helper: the builder receives the parsed args, while the
 * registry only exposes the erased `buildProposal(args: unknown, ...)` that
 * parses and validates first. This is the single validation point for a
 * proposal - the executor never parses twice.
 */
function defineProposalTool<S extends z.ZodType>(config: {
  name: string;
  domain: PockyToolDefinition["domain"];
  description: string;
  params: string[];
  kind: PockyActionKind;
  needs?: ReadonlyArray<ProposalNeed>;
  schema: S;
  build: (args: z.infer<S>, entities: ProposalEntities) => ProposalBuildResult;
}): PockyProposalToolDefinition {
  return {
    name: config.name,
    domain: config.domain,
    description: config.description,
    params: config.params,
    schema: config.schema,
    kind: config.kind,
    ...(config.needs ? { needs: config.needs } : {}),
    buildProposal: (raw, entities) => {
      const parsed = config.schema.safeParse(raw ?? {});
      if (!parsed.success) return { error: formatIssues(config.name, parsed.error) };
      return config.build(parsed.data, entities);
    },
  };
}

/**
 * The proposal tools shipped so far: a small, safe set that mirrors the
 * transaction, transfer, transaction delete/update, budget delete, goal
 * deposit, recurring pause and debt payment cards. Every one of them only
 * builds a pending card - never a ledger write.
 */
export const POCKY_PROPOSAL_TOOLS: PockyProposalToolDefinition[] = [
  defineProposalTool({
    name: "proposeTransaction",
    domain: "ledger",
    kind: "transaction",
    description:
      "Prepare a pending draft card for a new transaction (expense or income). Pass the account and category by NAME, the amount and optional date/description. Nothing is saved until the user confirms.",
    params: ["accountName", "categoryName", "type", "amount", "currency?", "description?", "date?"],
    schema: transactionSchema,
    build: buildTransactionCard,
  }),
  defineProposalTool({
    name: "proposeTransfer",
    domain: "ledger",
    kind: "transfer",
    description:
      "Prepare a pending draft card for a transfer between two accounts of the same currency. Pass both accounts by NAME and the amount. Nothing is saved until the user confirms.",
    params: ["fromAccountName", "toAccountName", "amount", "currency?", "description?", "date?"],
    schema: transferSchema,
    build: buildTransferCard,
  }),
  defineProposalTool({
    name: "proposeTransactionDelete",
    domain: "ledger",
    kind: "transactionDelete",
    needs: ["transactions"],
    description:
      "Prepare a pending draft card to delete ONE recent transaction. Match it by description words, amount, account/category NAME or date; an ambiguous match is refused. Nothing is deleted until the user confirms.",
    params: ["query?", "amount?", "accountName?", "categoryName?", "date?"],
    schema: transactionDeleteSchema,
    build: buildTransactionDeleteCard,
  }),
  defineProposalTool({
    name: "proposeBudgetDelete",
    domain: "planning",
    kind: "budgetDelete",
    needs: ["budgets"],
    description:
      "Prepare a pending draft card to delete ONE budget row. Pass the category by NAME, optionally the amount, period (YYYY-MM) or account. An ambiguous match is refused. Nothing is deleted until the user confirms.",
    params: ["categoryName", "amount?", "period?", "accountName?"],
    schema: budgetDeleteSchema,
    build: buildBudgetDeleteCard,
  }),
  defineProposalTool({
    name: "proposeTransactionUpdate",
    domain: "ledger",
    kind: "transactionUpdate",
    needs: ["transactions"],
    description:
      "Prepare a pending draft card that changes ONE recent transaction. Match it by description words, current amount, account/category NAME; pass newAmount, newDescription, newCategoryName or newDate for the change. An ambiguous match is refused. Nothing is saved until the user confirms.",
    params: [
      "query?",
      "amount?",
      "accountName?",
      "categoryName?",
      "newAmount?",
      "newDescription?",
      "newCategoryName?",
      "newDate?",
    ],
    schema: transactionUpdateSchema,
    build: buildTransactionUpdateCard,
  }),
  defineProposalTool({
    name: "proposeGoalDeposit",
    domain: "planning",
    kind: "goalDeposit",
    needs: ["goals"],
    description:
      "Prepare a pending draft card to deposit money into ONE open savings goal. Pass the goal by NAME, the amount, and optionally the funding account NAME and date. Nothing is saved until the user confirms.",
    params: ["goalName", "amount", "accountName?", "date?"],
    schema: goalDepositSchema,
    build: buildGoalDepositCard,
  }),
  defineProposalTool({
    name: "proposeRecurringPause",
    domain: "planning",
    kind: "recurringPause",
    needs: ["recurring"],
    description:
      "Prepare a pending draft card to pause (or resume with action=resume) ONE recurring schedule. Pass the schedule by NAME. An ambiguous match is refused. Nothing is saved until the user confirms.",
    params: ["recurringName", "action?"],
    schema: recurringPauseSchema,
    build: buildRecurringPauseCard,
  }),
  defineProposalTool({
    name: "proposeDebtPayment",
    domain: "planning",
    kind: "debtPayment",
    description:
      "Prepare a pending draft card to pay ONE active debt or receivable. Pass the debt by NAME, the amount, and optionally the account NAME and date. Nothing is saved until the user confirms.",
    params: ["debtName", "amount", "accountName?", "date?"],
    schema: debtPaymentSchema,
    build: buildDebtPaymentCard,
  }),
];

const PROPOSAL_TOOL_BY_NAME = new Map(POCKY_PROPOSAL_TOOLS.map((tool) => [tool.name, tool]));

/** Proposal tool by name, or undefined (it is not part of the read registry). */
export function findProposalTool(
  name: string,
): PockyProposalToolDefinition | undefined {
  return PROPOSAL_TOOL_BY_NAME.get(String(name ?? "").trim());
}

/** Stable names, for tests and the prompt/call wiring. */
export function proposalToolNames(): string[] {
  return POCKY_PROPOSAL_TOOLS.map((tool) => tool.name);
}
