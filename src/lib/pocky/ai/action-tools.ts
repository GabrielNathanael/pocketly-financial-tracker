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
 * legacy JSON protocol (a non-Gemini override) has no tool declarations at all
 * and keeps its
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
import { normalizeTag } from "../../tags/tag-utils.ts";
import { actionFamilyFor, actionManifestEntry, type PockyActionFamily } from "../action-manifest.ts";
import { POCKY_CARD_PAYLOAD_SCHEMAS } from "../action-schemas.ts";
import {
  defaultValuationModeForClass,
  eventTypeDisallowedReason,
  isEventTypeAllowed,
  isPayoutFrequencyAllowed,
  isValuationModeAllowed,
  normalizeHeaderForClass,
} from "../../investments/asset-rules.ts";

// ---------------------------------------------------------------------------
// Entity context of one proposal
// ---------------------------------------------------------------------------

/** Account row as the entity loader knows it (extra fields are optional). */
export interface ProposalAccount extends NamedCandidate {
  currency?: string | null;
  isDefault?: boolean;
  type?: string;
  isActive?: boolean;
  /** Stored icon key; loaded for the update proposal (never guessed). */
  icon?: string | null;
}

/** Category row as the entity loader knows it. */
export interface ProposalCategory extends NamedCandidate {
  type?: string;
  /** Stored icon key; loaded for the update proposal (never guessed). */
  icon?: string | null;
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

/** Savings goal row a deposit/update/delete proposal may target. */
export interface ProposalGoalRow {
  id: string;
  name: string;
  currency: string | null;
  /** in_progress / completed / paused; missing means open. */
  status?: string | null;
  /** Current target amount/date, loaded for the update proposal. */
  targetAmount?: number | string | null;
  targetDate?: string | null;
  /** Amount saved so far, shown by the delete proposal. */
  currentAmount?: number | string | null;
  /** Whether the goal runs a savings challenge (its delete cannot be undone). */
  hasChallenge?: boolean;
  /** Pause instant; a paused goal's delete or deposit delete cannot be undone. */
  pausedAt?: string | null;
}

/** Recurring schedule row a pause/resume/delete proposal may target. */
export interface ProposalRecurringRow {
  id: string;
  name: string;
  amount: number | string;
  currency: string | null;
  account_id: string;
  is_active: boolean;
  /** Next due date, shown by the delete proposal. */
  nextDueDate?: string | null;
}

/** Debt/receivable header a payment/update/delete proposal may target. */
export interface ProposalDebtRow {
  id: string;
  name: string;
  currency?: string | null;
  status?: string | null;
  type?: string | null;
  /** Current values, loaded for the update/delete proposal (never guessed). */
  dueDate?: string | null;
  notes?: string | null;
  /** Outstanding principal, shown by the delete proposal. */
  remainingAmount?: number | string | null;
}

/** One savings-goal deposit row a delete proposal may target. */
export interface ProposalGoalDepositRow {
  id: string;
  goal_id: string;
  /** deposit / withdraw. */
  type: string;
  amount: number | string;
  currency: string | null;
  deposit_date: string;
  account_id: string | null;
}

/** One debt payment row a delete proposal may target. */
export interface ProposalDebtPaymentRow {
  id: string;
  debt_id: string;
  amount: number | string;
  /** Stored instant; only its YYYY-MM-DD prefix is compared, like the builder. */
  payment_date: string;
}

/** One stock SELL trade row a delete proposal may target. */
export interface ProposalStockTradeRow {
  id: string;
  ticker: string;
  account_id: string | null;
  currency: string | null;
  net_amount: number | string;
  lots: number | string | null;
  shares: number | string | null;
  /** Trade instant already rendered to the user's local date (YYYY-MM-DD). */
  trade_date: string;
}

/** One crypto SELL trade row a delete proposal may target. */
export interface ProposalCryptoTradeRow {
  id: string;
  symbol: string;
  account_id: string | null;
  currency: string | null;
  gross_amount: number | string;
  quantity: number | string;
  /** Trade instant already rendered to the user's local date (YYYY-MM-DD). */
  trade_date: string;
}

/** One ETF SELL trade row a delete proposal may target. */
export interface ProposalEtfTradeRow {
  id: string;
  ticker: string;
  account_id: string | null;
  currency: string | null;
  gross_amount: number | string;
  quantity: number | string;
  /** Trade instant already rendered to the user's local date (YYYY-MM-DD). */
  trade_date: string;
}

/** One transfer row a delete proposal may target. */
export interface ProposalTransferRow {
  id: string;
  from_account_id: string;
  to_account_id: string;
  amount: number | string;
  from_currency: string | null;
  description: string | null;
  /** Transfer instant already rendered to the user's local date (YYYY-MM-DD). */
  transfer_date: string;
}

/** Stock holding a sell proposal may target (display fields only). */
export interface ProposalStockHolding {
  id: string;
  ticker: string;
  account_id: string;
  lots: number | string;
  total_shares?: number | string | null;
  avg_buy_price?: number | string | null;
  currency?: string | null;
}

/** Crypto holding a sell proposal may target (display fields only). */
export interface ProposalCryptoHolding {
  id: string;
  symbol: string;
  name?: string | null;
  account_id: string;
  quantity: number | string;
  average_buy_price?: number | string | null;
  price_currency?: string | null;
}

/** Crypto swap a delete/update proposal may target. */
export interface ProposalCryptoSwap {
  id: string;
  account_id: string;
  source_symbol: string;
  destination_symbol: string;
  source_quantity: number | string;
  destination_quantity: number | string;
  quote_amount: number | string;
  quote_currency?: string | null;
  trade_date?: string | null;
  notes?: string | null;
}

/** ETF holding a sell proposal may target (display fields only). */
export interface ProposalEtfHolding {
  id: string;
  ticker: string;
  account_id: string;
  quantity: number | string;
  avg_buy_price?: number | string | null;
  currency?: string | null;
}

/** Generalized investment asset a top-up/sell/income proposal may target. */
export interface ProposalInvestmentAssetRow {
  id: string;
  asset_class: string;
  name: string;
  code?: string | null;
  institution?: string | null;
  currency?: string | null;
  quantity: number | string;
  cost_basis: number | string;
  principal_amount?: number | string | null;
  account_id?: string | null;
  status?: string | null;
}

/** Tag rule row a toggle proposal may target (display fields only). */
export interface ProposalTagRuleRow {
  id: string;
  field: string;
  operator: string;
  value: string;
  tags: string[] | null;
  is_active: boolean;
  priority?: number | null;
}

/** Pinned transaction template a delete proposal may target (display fields only). */
export interface ProposalPinnedTemplateRow {
  id: string;
  name: string | null;
  description?: string | null;
  amount: number | string | null;
  currency: string | null;
  account_id: string;
  category_id: string;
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
export type ProposalNeed =
  | "transactions"
  | "budgets"
  | "goals"
  | "goalDeposits"
  | "recurring"
  | "debtPayments"
  | "stockHoldings"
  | "cryptoHoldings"
  | "cryptoSwaps"
  | "etfHoldings"
  | "stockTrades"
  | "cryptoTrades"
  | "etfTrades"
  | "transfers"
  | "tagRules"
  | "tags"
  | "pinnedTemplates"
  | "investmentAssets";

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
  /** The user's preferred display currency, when set (goal create default). */
  preferredCurrency?: string | null;
  /** Loaded only for tools whose `needs` lists them. */
  recentTransactions?: ProposalTransactionRow[];
  budgets?: ProposalBudgetRow[];
  goals?: ProposalGoalRow[];
  goalDeposits?: ProposalGoalDepositRow[];
  recurring?: ProposalRecurringRow[];
  debtPayments?: ProposalDebtPaymentRow[];
  stockHoldings?: ProposalStockHolding[];
  cryptoHoldings?: ProposalCryptoHolding[];
  cryptoSwaps?: ProposalCryptoSwap[];
  etfHoldings?: ProposalEtfHolding[];
  stockTrades?: ProposalStockTradeRow[];
  cryptoTrades?: ProposalCryptoTradeRow[];
  etfTrades?: ProposalEtfTradeRow[];
  transfers?: ProposalTransferRow[];
  tagRules?: ProposalTagRuleRow[];
  /** The tags that really exist on the user's transactions (merge guard). */
  tags?: string[];
  pinnedTemplates?: ProposalPinnedTemplateRow[];
  investmentAssets?: ProposalInvestmentAssetRow[];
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
  /**
   * The action kind this tool builds: the only one, or the one the generic
   * dispatcher's manifest validation starts from (never a write).
   */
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

/** Cap of candidate names listed in a resolution error (model-readable hint). */
export const RESOLUTION_NAMES_MAX = 10;

/** Bounded, de-duplicated candidate names, never empty strings. */
export function boundedCandidateNames(
  candidates: ReadonlyArray<{ name?: string | null }> | null | undefined,
  max = RESOLUTION_NAMES_MAX,
): string[] {
  const names: string[] = [];
  const cap = Math.max(1, Math.floor(max));
  for (const entry of candidates ?? []) {
    const name = typeof entry?.name === "string" ? entry.name.trim() : "";
    if (!name || names.includes(name)) continue;
    names.push(name);
    if (names.length >= cap) break;
  }
  return names;
}

/**
 * Candidates that plausibly match a refused name: the ones the text mentions
 * (accounts) or whose name shares words with the phrase (categories). Empty
 * means "nothing matched" - the caller then lists what is available instead.
 */
function plausibleMatches(
  kind: "account" | "category",
  name: string,
  pool: readonly NamedCandidate[],
): NamedCandidate[] {
  const wanted = normalizePockyText(name);
  if (!wanted) return [];
  if (kind === "category") {
    return pool.filter((entry) => {
      const candidate = normalizePockyText(entry.name);
      return (
        candidate.length > 0 &&
        (candidate === wanted || candidate.includes(wanted) || wanted.includes(candidate))
      );
    });
  }
  const mentioned = extractMentionedCandidates(name, [...pool]);
  if (mentioned.length > 0) return mentioned;
  return pool.filter((entry) => {
    const candidate = normalizePockyText(entry.name);
    if (!candidate) return false;
    const firstWord = candidate.split(" ")[0] ?? candidate;
    return (
      candidate === wanted ||
      candidate.includes(wanted) ||
      wanted.includes(candidate) ||
      wanted.startsWith(firstWord)
    );
  });
}

/**
 * Candidates that plausibly match a refused name for kinds without a
 * dedicated matcher (goals, recurring items, debts, holdings, rules,
 * templates): the same substring/mention heuristics as categories.
 */
function plausibleGenericMatches(
  name: string,
  pool: readonly NamedCandidate[],
): NamedCandidate[] {
  const wanted = normalizePockyText(name);
  if (!wanted) return [];
  return pool.filter((entry) => {
    const candidate = normalizePockyText(entry.name);
    if (!candidate) return false;
    if (candidate === wanted || candidate.includes(wanted) || wanted.includes(candidate)) {
      return true;
    }
    return extractMentionedCandidates(name, [entry]).length > 0;
  });
}

function noUnique(
  kind:
    | "account"
    | "category"
    | "goal"
    | "recurring schedule"
    | "debt"
    | "stock holding"
    | "crypto holding"
    | "crypto swap"
    | "etf holding"
    | "tag rule"
    | "pinned template"
    | "investment asset",
  name: string,
  /**
   * The user's pool for the refused kind: the error then says whether
   * nothing matched (bounded list of valid names) or several did (matches).
   */
  pool?: readonly NamedCandidate[],
): string {
  if (pool && pool.length > 0) {
    const matches =
      kind === "account" || kind === "category"
        ? plausibleMatches(kind, name, pool)
        : plausibleGenericMatches(name, pool);
    if (matches.length > 0) {
      return refusal({
        error: "ambiguous",
        kind,
        name,
        matches: boundedCandidateNames(matches),
      });
    }
    if (kind === "account" || kind === "category") {
      return refusal({
        error: `unknown_${kind}`,
        name,
        available: boundedCandidateNames(pool),
      });
    }
    // Other kinds keep the existing ambiguous error (their tools only match
    // by name) but now carry the valid names so the model can retry.
    return refusal({
      error: "ambiguous",
      kind,
      name,
      available: boundedCandidateNames(pool),
    });
  }
  return refusal({ error: "ambiguous", kind, name });
}

/**
 * Factual refusal payload: JSON describing what failed, never imperative
 * guidance. How the model should recover ("ask the user which account") lives
 * in the tool description, so it is read once instead of being repeated in
 * every tool output.
 */
function refusal(details: Record<string, unknown>): string {
  return JSON.stringify(details);
}

function tooSmall(currency: string): string {
  return refusal({ error: "amount_too_small", currency });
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
    if (!named) return { error: noUnique("account", args.accountName, args.accounts) };
    const namedCurrency = normalizeCurrencyCodeStrict(named.currency);
    if (namedCurrency !== args.currency) {
      return {
        error: refusal({
          error: "currency_mismatch",
          account: named.name,
          accountCurrency: namedCurrency,
          requestedCurrency: args.currency,
        }),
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
      error: refusal({ error: "no_funding_account", currency: args.currency }),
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
  return refusal({
    error: "state_mismatch",
    kind: "recurring",
    name: row.name,
    isActive: row.is_active,
    requestedActive: desiredActive,
  });
}

function currencyMismatch(actual: string, accountName: string, expected: string): string {
  return refusal({
    error: "currency_mismatch",
    account: accountName,
    accountCurrency: expected,
    requestedCurrency: actual,
  });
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
  accountName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe('Exact account name from the user\'s accounts, e.g. "BCA Utama".'),
  categoryName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe('Exact category name, e.g. "Makan".'),
  type: z
    .enum(["expense", "income"])
    .describe('Transaction type: "expense" or "income".'),
  amount: z.coerce
    .number()
    .finite()
    .positive()
    .describe("Positive amount in the account's currency."),
  currency: currencyCodeSchema
    .optional()
    .describe("Optional ISO currency code; must match the account's currency."),
  description: z
    .string()
    .trim()
    .max(500)
    .optional()
    .describe("Optional short note stored with the transaction."),
  date: dateStringSchema
    .optional()
    .describe("Optional transaction date YYYY-MM-DD; defaults to today."),
});

function buildTransactionCard(
  args: z.infer<typeof transactionSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const account = matchUniqueAccount(args.accountName, entities.accounts);
  if (!account) return { error: noUnique("account", args.accountName, entities.accounts) };
  const category = resolveCategoryByName(args.categoryName, entities.categories);
  if (!category) return { error: noUnique("category", args.categoryName, entities.categories) };

  const currency = normalizeCurrencyCodeStrict(account.currency) ?? args.currency;
  if (!currency) {
    return {
      error: refusal({ error: "account_without_currency", account: account.name }),
    };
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
  fromAccountName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe("Exact name of the source account."),
  toAccountName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe("Exact name of the destination account; it must use the same currency."),
  amount: z.coerce
    .number()
    .finite()
    .positive()
    .describe("Positive amount in the shared account currency."),
  currency: currencyCodeSchema
    .optional()
    .describe("Optional ISO currency code; must match both accounts."),
  description: z
    .string()
    .trim()
    .max(255)
    .optional()
    .describe("Optional note stored with the transfer."),
  date: dateStringSchema
    .optional()
    .describe("Optional transfer date YYYY-MM-DD; defaults to today."),
});

function buildTransferCard(
  args: z.infer<typeof transferSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const source = matchUniqueAccount(args.fromAccountName, entities.accounts);
  if (!source) return { error: noUnique("account", args.fromAccountName, entities.accounts) };
  const destination = matchUniqueAccount(args.toAccountName, entities.accounts);
  if (!destination) return { error: noUnique("account", args.toAccountName, entities.accounts) };
  if (source.id === destination.id) {
    return { error: refusal({ error: "same_account", account: source.name }) };
  }

  const currency = normalizeCurrencyCodeStrict(source.currency);
  if (!currency) {
    return {
      error: refusal({ error: "account_without_currency", account: source.name }),
    };
  }
  const destinationCurrency = normalizeCurrencyCodeStrict(destination.currency);
  if (destinationCurrency !== currency) {
    return {
      error: refusal({
        error: "cross_currency_transfer",
        from: source.name,
        fromCurrency: currency,
        to: destination.name,
        toCurrency: destinationCurrency,
      }),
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
  query: z
    .string()
    .trim()
    .max(120)
    .optional()
    .describe("Words from the transaction description to match."),
  amount: z.coerce
    .number()
    .finite()
    .positive()
    .optional()
    .describe("Exact stored amount, to narrow the match."),
  accountName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe("Exact account name, to narrow the match."),
  categoryName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe("Exact category name, to narrow the match."),
  date: dateStringSchema
    .optional()
    .describe("Exact transaction date YYYY-MM-DD, to narrow the match."),
});

function buildTransactionDeleteCard(
  args: z.infer<typeof transactionDeleteSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const rows = entities.recentTransactions;
  if (!rows) {
    return { error: refusal({ error: "not_available", resource: "transactions" }) };
  }

  let account: ProposalAccount | null = null;
  if (args.accountName) {
    account = matchUniqueAccount(args.accountName, entities.accounts);
    if (!account) return { error: noUnique("account", args.accountName, entities.accounts) };
  }
  let category: ProposalCategory | null = null;
  if (args.categoryName) {
    category = resolveCategoryByName(args.categoryName, entities.categories);
    if (!category) return { error: noUnique("category", args.categoryName, entities.categories) };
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
          ? refusal({ error: "no_match", kind: "transaction" })
          : refusal({ error: "ambiguous", kind: "transaction", matches: matches.length }),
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
  categoryName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe("Exact budget category name."),
  amount: z.coerce
    .number()
    .finite()
    .positive()
    .optional()
    .describe("Exact budget amount, to narrow the match."),
  period: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}(?:-\d{2})?$/, "Use YYYY-MM or YYYY-MM-DD")
    .optional()
    .describe(
      'Budget period as YYYY-MM or YYYY-MM-DD; only the YYYY-MM part is compared.',
    ),
  accountName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe(
      "Account name whose currency narrows the match; it does not select a per-account budget.",
    ),
});

function buildBudgetDeleteCard(
  args: z.infer<typeof budgetDeleteSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const rows = entities.budgets;
  if (!rows) {
    return { error: refusal({ error: "not_available", resource: "budgets" }) };
  }
  const category = resolveCategoryByName(args.categoryName, entities.categories);
  if (!category) return { error: noUnique("category", args.categoryName, entities.categories) };

  let currencyFilter: string | null = null;
  if (args.accountName) {
    const account = matchUniqueAccount(args.accountName, entities.accounts);
    if (!account) return { error: noUnique("account", args.accountName, entities.accounts) };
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
          ? refusal({ error: "no_match", kind: "budget" })
          : refusal({ error: "ambiguous", kind: "budget", matches: matches.length }),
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
    query: z
      .string()
      .trim()
      .max(120)
      .optional()
      .describe("Words from the CURRENT transaction description."),
    amount: z.coerce
      .number()
      .finite()
      .positive()
      .optional()
      .describe("The CURRENT amount, to narrow the match."),
    accountName: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe("Exact account name of the CURRENT transaction."),
    categoryName: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe("Exact category name of the CURRENT transaction."),
    date: dateStringSchema
      .optional()
      .describe("Exact date YYYY-MM-DD of the CURRENT transaction."),
    newAmount: z.coerce
      .number()
      .finite()
      .positive()
      .optional()
      .describe("New positive amount."),
    newDescription: z
      .string()
      .trim()
      .max(500)
      .optional()
      .describe("New description; an empty string clears it."),
    newCategoryName: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe("New category name."),
    newDate: dateStringSchema.optional().describe("New date YYYY-MM-DD."),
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
    return { error: refusal({ error: "not_available", resource: "transactions" }) };
  }
  // The target half must identify something: an empty query would match the
  // only recent row by accident.
  if (
    !args.query &&
    args.amount === undefined &&
    !args.accountName &&
    !args.categoryName &&
    !args.date
  ) {
    return { error: refusal({ error: "missing_target", tool: "proposeTransactionUpdate" }) };
  }

  let account: ProposalAccount | null = null;
  if (args.accountName) {
    account = matchUniqueAccount(args.accountName, entities.accounts);
    if (!account) return { error: noUnique("account", args.accountName, entities.accounts) };
  }
  let category: ProposalCategory | null = null;
  if (args.categoryName) {
    category = resolveCategoryByName(args.categoryName, entities.categories);
    if (!category) return { error: noUnique("category", args.categoryName, entities.categories) };
  }
  let newCategory: ProposalCategory | null = null;
  if (args.newCategoryName) {
    newCategory = resolveCategoryByName(args.newCategoryName, entities.categories);
    if (!newCategory) return { error: noUnique("category", args.newCategoryName, entities.categories) };
  }

  const target = resolveTarget({
    text: [args.query ?? "", account?.name ?? "", category?.name ?? ""]
      .filter((part) => part.trim())
      .join(" "),
    ...(args.amount !== undefined ? { amount: args.amount } : {}),
    ...(args.date ? { date: args.date } : {}),
  });
  if (!target) {
    return {
      error: refusal({ error: "no_unique_match", kind: "transaction" }),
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
  goalName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe("Exact name of an open savings goal."),
  amount: z.coerce
    .number()
    .finite()
    .positive()
    .describe("Positive deposit amount in the goal's currency."),
  accountName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe("Optional funding account name; it must use the goal's currency."),
  date: dateStringSchema
    .optional()
    .describe("Optional deposit date YYYY-MM-DD; defaults to today."),
});

function buildGoalDepositCard(
  args: z.infer<typeof goalDepositSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const goals = entities.goals;
  if (!goals) {
    return { error: refusal({ error: "not_available", resource: "goals" }) };
  }
  // Only open goals accept deposits (same filter as the deterministic builder);
  // a settled duplicate then cannot make an otherwise unique match ambiguous.
  const openGoals = goals.filter((row) => !row.status || row.status === "in_progress");
  const goal = matchUniqueNamedEntity(args.goalName, openGoals);
  if (!goal) {
    const closed = matchUniqueNamedEntity(args.goalName, goals);
    if (closed) {
      return {
        error: refusal({
          error: "not_open",
          kind: "goal",
          name: closed.name,
          status: closed.status ?? null,
        }),
      };
    }
    return { error: noUnique("goal", args.goalName, entities.goals) };
  }

  const currency = normalizeCurrencyCodeStrict(goal.currency);
  if (!currency) {
    return { error: refusal({ error: "goal_without_currency", goal: goal.name }) };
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
  recurringName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe("Exact recurring schedule name."),
  action: z
    .enum(["pause", "resume"])
    .optional()
    .describe('"pause" (default) or "resume".'),
});

function buildRecurringPauseCard(
  args: z.infer<typeof recurringPauseSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const rows = entities.recurring;
  if (!rows) {
    return { error: refusal({ error: "not_available", resource: "recurring" }) };
  }
  const row = matchUniqueNamedEntity(args.recurringName, rows);
  if (!row) return { error: noUnique("recurring schedule", args.recurringName, entities.recurring) };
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
  debtName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe("Exact name of an active debt or receivable."),
  amount: z.coerce
    .number()
    .finite()
    .positive()
    .describe("Positive payment amount in the debt's currency."),
  accountName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe("Optional funding account name; it must use the debt's currency."),
  date: dateStringSchema
    .optional()
    .describe("Optional payment date YYYY-MM-DD; defaults to today."),
});

function buildDebtPaymentCard(
  args: z.infer<typeof debtPaymentSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const debts = entities.debts;
  if (!debts) {
    return { error: refusal({ error: "not_available", resource: "debts" }) };
  }
  // Settled/cancelled debts cannot receive a payment (same filter as the
  // deterministic builder).
  const payable = debts.filter((row) => !row.status || row.status === "active");
  const debt = matchUniqueNamedEntity(args.debtName, payable);
  if (!debt) {
    const settled = matchUniqueNamedEntity(args.debtName, debts);
    if (settled) {
      return {
        error: refusal({
          error: "not_active",
          kind: "debt",
          name: settled.name,
          status: settled.status ?? null,
        }),
      };
    }
    return { error: noUnique("debt", args.debtName, entities.debts) };
  }

  const currency = normalizeCurrencyCodeStrict(debt.currency);
  if (!currency) {
    return { error: refusal({ error: "debt_without_currency", debt: debt.name }) };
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
// Investment trades (stock / crypto / ETF)
// ---------------------------------------------------------------------------

/**
 * Funding account for an investment action. Default is RDN/investment only
 * (stock/crypto/ETF trades). Generalized assets may allow bank/cash/ewallet too.
 */
function resolveInvestmentAccount(args: {
  accountName?: string;
  accounts: ProposalAccount[];
  allowedTypes?: ReadonlyArray<ProposalAccount["type"]>;
}): { account: ProposalAccount } | { error: string } {
  const allowed = args.allowedTypes ?? ["investment"];
  if (args.accountName) {
    const named = matchUniqueAccount(args.accountName, args.accounts);
    if (!named) return { error: noUnique("account", args.accountName, args.accounts) };
    if (named.type && !allowed.includes(named.type)) {
      return {
        error: refusal({
          error: "account_type_not_allowed",
          account: named.name,
          type: named.type,
          allowedTypes: allowed,
        }),
      };
    }
    if (named.isActive === false) {
      return { error: refusal({ error: "inactive_account", account: named.name }) };
    }
    return { account: named };
  }
  const candidates = args.accounts.filter(
    (entry) => entry.type && allowed.includes(entry.type) && entry.isActive !== false,
  );
  const account =
    candidates.find((entry) => entry.isDefault) ??
    (candidates.length === 1 ? candidates[0] : null);
  if (!account) {
    return { error: refusal({ error: allowed.length === 1 && allowed[0] === "investment" ? "no_investment_account" : "no_funding_account" }) };
  }
  return { account };
}

/**
 * Exactly one row whose name(s) the wanted text names. A row may be known by
 * several names (a crypto holding by its symbol and its coin name); each name
 * position is tried in turn so one row never competes with itself, and the
 * shared matcher refuses a tie - a sell proposal never guesses.
 */
function matchUniqueRowByName<T extends { id: string }>(
  rows: readonly T[],
  namesOf: (row: T) => Array<string | null | undefined>,
  wanted: string,
): T | null {
  const nameCount = rows.reduce((max, row) => Math.max(max, namesOf(row).length), 0);
  for (let index = 0; index < nameCount; index += 1) {
    const candidates: NamedCandidate[] = [];
    for (const row of rows) {
      const name = namesOf(row)[index];
      if (name && name.trim()) candidates.push({ id: row.id, name });
    }
    const matched = matchUniqueNamedEntity(wanted, candidates);
    if (matched) return rows.find((row) => row.id === matched.id) ?? null;
  }
  return null;
}

/**
 * Gross amount and unit price of a trade: a missing one is derived from the
 * other, and both together must agree (same half-unit tolerance as the
 * deterministic reconcile) or the proposal refuses.
 */
function reconcileTradeAmounts(args: {
  quantity: number;
  grossAmount?: number;
  pricePerUnit?: number;
  currency: string;
  money: ProposalEntities["money"];
}): { grossAmount: number; pricePerUnit: number } | { error: string } {
  const { quantity, grossAmount: grossArg, pricePerUnit: priceArg, currency, money } = args;
  if (grossArg !== undefined && priceArg !== undefined) {
    if (Math.abs(quantity * priceArg - grossArg) > 0.5) {
      return {
        error: refusal({
          error: "inconsistent_amounts",
          quantity,
          pricePerUnit: priceArg,
          grossAmount: grossArg,
        }),
      };
    }
  }
  const grossAmount = money.round(grossArg !== undefined ? grossArg : quantity * (priceArg ?? 0), currency);
  if (!(grossAmount > 0)) return { error: tooSmall(currency) };
  return { grossAmount, pricePerUnit: grossAmount / quantity };
}

const stockTradeSchema = z.object({
  side: z.enum(["buy", "sell"]).describe('"buy" or "sell".'),
  ticker: z.string().trim().min(1).max(20).describe('Stock code, e.g. "BBCA".'),
  accountName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe("Investment (RDN) account name; defaults to the default/only one."),
  lots: z.coerce.number().finite().positive().describe("Lots (1 lot = 100 shares)."),
  netAmount: z.coerce
    .number()
    .finite()
    .positive()
    .describe("Total trade value in the account currency."),
  tradeDate: dateStringSchema
    .optional()
    .describe("Optional trade date YYYY-MM-DD; defaults to today."),
});

function buildStockTradeCard(
  args: z.infer<typeof stockTradeSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const isBuy = args.side === "buy";
  const strings = pockyStrings[entities.language];
  const tradeDate = args.tradeDate ?? entities.today;
  const shares = Math.round(args.lots * 100);

  let account: ProposalAccount | null = null;
  let holding: ProposalStockHolding | null = null;
  if (isBuy) {
    const resolved = resolveInvestmentAccount({
      accounts: entities.accounts,
      ...(args.accountName ? { accountName: args.accountName } : {}),
    });
    if ("error" in resolved) return { error: resolved.error };
    account = resolved.account;
  } else {
    if (args.accountName) {
      account = matchUniqueAccount(args.accountName, entities.accounts);
      if (!account) return { error: noUnique("account", args.accountName, entities.accounts) };
    }
    const holdings = entities.stockHoldings;
    if (!holdings) {
      return { error: refusal({ error: "not_available", resource: "stock holdings" }) };
    }
    const scoped = account ? holdings.filter((row) => row.account_id === account?.id) : holdings;
    holding = matchUniqueRowByName(scoped, (row) => [row.ticker], args.ticker);
    if (!holding)
      return {
        error: noUnique(
          "stock holding",
          args.ticker,
          scoped.map((row) => ({ id: row.id, name: row.ticker })),
        ),
      };
    const availableLots = Number(holding.lots) || (Number(holding.total_shares) || 0) / 100;
    if (args.lots > availableLots + 0.0001) {
      return {
        error: refusal({
          error: "insufficient_lots",
          ticker: holding.ticker.trim().toUpperCase(),
          availableLots,
          requestedLots: args.lots,
        }),
      };
    }
    account = entities.accounts.find((entry) => entry.id === holding?.account_id) ?? account;
  }

  const canonicalTicker = holding ? holding.ticker.trim().toUpperCase() : args.ticker.trim().toUpperCase();
  const currency = normalizeCurrencyCodeStrict(
    isBuy ? account?.currency : (holding?.currency ?? account?.currency),
  );
  if (!currency) {
    return {
      error: refusal(
        isBuy
          ? { error: "account_without_currency", account: account?.name ?? "-" }
          : { error: "holding_without_currency", ticker: canonicalTicker },
      ),
    };
  }
  const netAmount = entities.money.round(args.netAmount, currency);
  if (!(netAmount > 0)) return { error: tooSmall(currency) };
  const amountLabel = entities.money.format(netAmount, currency);
  const pricePerShare = shares > 0 ? netAmount / shares : 0;

  return {
    card: {
      kind: "stockTrade",
      title: isBuy ? strings.stockBuyActionTitle : strings.stockSellActionTitle,
      description: `${canonicalTicker} ${amountLabel}`,
      details: [
        {
          label: strings.editStockSide,
          value: isBuy ? strings.editStockSideBuy : strings.editStockSideSell,
        },
        { label: strings.editTicker, value: canonicalTicker },
        { label: strings.editShares, value: `${shares} (${args.lots} ${strings.editLots})` },
        { label: strings.editPrice, value: entities.money.format(pricePerShare, currency) },
        { label: strings.editAmount, value: amountLabel },
        ...(account ? [{ label: strings.editAccount, value: account.name }] : []),
        ...(holding && Number(holding.avg_buy_price) > 0
          ? [
              {
                label: strings.editAveragePrice,
                value: entities.money.format(Number(holding.avg_buy_price), currency),
              },
            ]
          : []),
        { label: strings.editTradeDate, value: tradeDate },
      ],
      payload: {
        side: args.side,
        ticker: canonicalTicker,
        ...(holding ? { holdingId: holding.id } : {}),
        ...(isBuy && account ? { accountId: account.id } : {}),
        lots: args.lots,
        netAmount,
        tradeDate,
      },
    },
  };
}

const cryptoTradeSchema = z
  .object({
    side: z.enum(["buy", "sell"]).describe('"buy" or "sell".'),
    symbol: z
      .string()
      .trim()
      .min(1)
      .max(20)
      .describe('Crypto symbol or coin name, e.g. "BTC" or "Bitcoin".'),
    accountName: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe("Investment (RDN) account name; defaults to the default/only one."),
    quantity: z.coerce.number().finite().positive().describe("Units of the coin traded."),
    grossAmount: z.coerce
      .number()
      .finite()
      .positive()
      .optional()
      .describe("Total value in the account currency."),
    pricePerUnit: z.coerce
      .number()
      .finite()
      .positive()
      .optional()
      .describe("Price per unit; derived from grossAmount / quantity when omitted."),
    tradeDate: dateStringSchema
      .optional()
      .describe("Optional trade date YYYY-MM-DD; defaults to today."),
  })
  .refine((data) => data.grossAmount !== undefined || data.pricePerUnit !== undefined, {
    message: "grossAmount or pricePerUnit is required",
  });

function buildCryptoTradeCard(
  args: z.infer<typeof cryptoTradeSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const isBuy = args.side === "buy";
  const strings = pockyStrings[entities.language];
  const tradeDate = args.tradeDate ?? entities.today;

  let account: ProposalAccount | null = null;
  let holding: ProposalCryptoHolding | null = null;
  if (isBuy) {
    const resolved = resolveInvestmentAccount({
      accounts: entities.accounts,
      ...(args.accountName ? { accountName: args.accountName } : {}),
    });
    if ("error" in resolved) return { error: resolved.error };
    account = resolved.account;
    // A known holding only enriches the card (coin name); it is never required.
    const holdings = entities.cryptoHoldings ?? [];
    const scoped = holdings.filter((row) => row.account_id === account?.id);
    holding = matchUniqueRowByName(scoped, (row) => [row.symbol], args.symbol);
  } else {
    if (args.accountName) {
      account = matchUniqueAccount(args.accountName, entities.accounts);
      if (!account) return { error: noUnique("account", args.accountName, entities.accounts) };
    }
    const holdings = entities.cryptoHoldings;
    if (!holdings) {
      return { error: refusal({ error: "not_available", resource: "crypto holdings" }) };
    }
    const scoped = account ? holdings.filter((row) => row.account_id === account?.id) : holdings;
    holding = matchUniqueRowByName(scoped, (row) => [row.symbol, row.name], args.symbol);
    if (!holding)
      return {
        error: noUnique(
          "crypto holding",
          args.symbol,
          scoped.map((row) => ({ id: row.id, name: row.symbol })),
        ),
      };
    if (args.quantity > Number(holding.quantity) + 1e-9) {
      return {
        error: refusal({
          error: "insufficient_quantity",
          symbol: holding.symbol.trim().toUpperCase(),
          availableQuantity: Number(holding.quantity) || 0,
          requestedQuantity: args.quantity,
        }),
      };
    }
    account = entities.accounts.find((entry) => entry.id === holding?.account_id) ?? account;
  }

  const canonicalSymbol = holding
    ? holding.symbol.trim().toUpperCase()
    : args.symbol.trim().toUpperCase();
  const currency = normalizeCurrencyCodeStrict(
    isBuy ? account?.currency : (holding?.price_currency ?? account?.currency),
  );
  if (!currency) {
    return {
      error: refusal(
        isBuy
          ? { error: "account_without_currency", account: account?.name ?? "-" }
          : { error: "holding_without_currency", symbol: canonicalSymbol },
      ),
    };
  }
  const figures = reconcileTradeAmounts({
    quantity: args.quantity,
    ...(args.grossAmount !== undefined ? { grossAmount: args.grossAmount } : {}),
    ...(args.pricePerUnit !== undefined ? { pricePerUnit: args.pricePerUnit } : {}),
    currency,
    money: entities.money,
  });
  if ("error" in figures) return { error: figures.error };
  const amountLabel = entities.money.format(figures.grossAmount, currency);
  const priceLabel = entities.money.format(figures.pricePerUnit, currency);

  return {
    card: {
      kind: "cryptoTrade",
      title: isBuy ? strings.cryptoBuyActionTitle : strings.cryptoSellActionTitle,
      description: `${canonicalSymbol} ${amountLabel}`,
      details: [
        {
          label: strings.editStockSide,
          value: isBuy ? strings.editStockSideBuy : strings.editStockSideSell,
        },
        { label: strings.editCryptoSymbol, value: canonicalSymbol },
        { label: strings.editQuantity, value: String(args.quantity) },
        { label: strings.editAssetPrice, value: priceLabel },
        { label: strings.editAmount, value: amountLabel },
        ...(account ? [{ label: strings.editAccount, value: account.name }] : []),
        ...(holding && Number(holding.average_buy_price) > 0
          ? [
              {
                label: strings.editAveragePrice,
                value: entities.money.format(Number(holding.average_buy_price), currency),
              },
            ]
          : []),
        { label: strings.editTradeDate, value: tradeDate },
      ],
      payload: {
        side: args.side,
        symbol: canonicalSymbol,
        ...(holding?.name ? { name: holding.name } : {}),
        ...(holding && !isBuy ? { holdingId: holding.id } : {}),
        ...(isBuy && account ? { accountId: account.id } : {}),
        quantity: args.quantity,
        grossAmount: figures.grossAmount,
        pricePerUnit: figures.pricePerUnit,
        tradeDate,
      },
    },
  };
}

const cryptoSwapSchema = z.object({
  sourceSymbol: z.string().trim().min(1).max(20).describe("Source crypto symbol/name to swap from (must be held in the account)."),
  destinationSymbol: z.string().trim().min(1).max(20).describe("Destination crypto symbol/name to receive."),
  sourceQuantity: z.coerce.number().finite().positive().describe("Quantity of source crypto to swap."),
  destinationQuantity: z.coerce.number().finite().positive().describe("Quantity of destination crypto received (before destination fee)."),
  quoteAmount: z.coerce.number().finite().positive().describe("Actual sale value of the source in the account currency (quote amount)."),
  accountName: z.string().trim().min(1).max(120).optional().describe("Investment (RDN) account name; defaults to the only/default one."),
  feeAssetKind: z.enum(["none", "source", "destination", "crypto", "cash"]).optional().describe("Fee kind. Default none."),
  feeAssetSymbol: z.string().trim().min(1).max(20).optional().describe("Fee asset symbol when feeAssetKind is crypto."),
  feeQuantity: z.coerce.number().finite().min(0).optional().describe("Fee quantity for source/destination/crypto fee."),
  feeQuoteAmount: z.coerce.number().finite().min(0).optional().describe("Fee quote value when feeAssetKind is crypto."),
  feeCashAmount: z.coerce.number().finite().min(0).optional().describe("Cash fee amount when feeAssetKind is cash."),
  tradeDate: dateStringSchema.optional().describe("Optional trade date YYYY-MM-DD; defaults to today."),
  notes: z.string().trim().max(500).optional().describe("Optional note."),
});

function buildCryptoSwapCard(
  args: z.infer<typeof cryptoSwapSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const strings = pockyStrings[entities.language];
  const tradeDate = args.tradeDate ?? entities.today;
  const resolved = resolveInvestmentAccount({
    accounts: entities.accounts,
    ...(args.accountName ? { accountName: args.accountName } : {}),
  });
  if ("error" in resolved) return { error: resolved.error };
  const account = resolved.account;
  const holdings = entities.cryptoHoldings ?? [];
  const scoped = holdings.filter((row) => row.account_id === account.id);
  const sourceHolding = matchUniqueRowByName(scoped, (row) => [row.symbol, row.name], args.sourceSymbol);
  if (!sourceHolding) {
    return { error: noUnique("crypto holding", args.sourceSymbol, scoped.map((row) => ({ id: row.id, name: row.symbol }))) };
  }
  if (args.sourceQuantity > Number(sourceHolding.quantity) + 1e-9) {
    return {
      error: refusal({
        error: "insufficient_quantity",
        symbol: sourceHolding.symbol.trim().toUpperCase(),
        availableQuantity: Number(sourceHolding.quantity) || 0,
        requestedQuantity: args.sourceQuantity,
      }),
    };
  }
  const sourceSymbol = sourceHolding.symbol.trim().toUpperCase();
  const destinationSymbol = args.destinationSymbol.trim().toUpperCase();
  if (!destinationSymbol || destinationSymbol === sourceSymbol) {
    return { error: refusal({ error: "invalid_payload", reason: "destinationSymbol must differ from sourceSymbol" }) };
  }
  const destinationHolding = matchUniqueRowByName(scoped, (row) => [row.symbol, row.name], destinationSymbol);
  const executionRate = args.sourceQuantity > 0 ? args.destinationQuantity / args.sourceQuantity : 0;
  const feeAssetKind = args.feeAssetKind ?? "none";
  const quoteCurrency = (account.currency === "USD" || account.currency === "SGD" ? account.currency : "IDR") as "IDR" | "USD" | "SGD";
  const amountLabel = entities.money.format(args.quoteAmount, quoteCurrency);
  const feeLabel = feeAssetKind === "cash"
    ? entities.money.format(Number(args.feeCashAmount || 0), quoteCurrency)
    : feeAssetKind === "none"
      ? (entities.language === "id" ? "Tanpa fee" : "No fee")
      : `${Number(args.feeQuantity || 0)} ${feeAssetKind === "crypto" ? (args.feeAssetSymbol || "?").toUpperCase() : feeAssetKind === "source" ? sourceSymbol : destinationSymbol}`;
  return {
    card: {
      kind: "cryptoSwap",
      title: entities.language === "id" ? `Swap ${sourceSymbol} -> ${destinationSymbol}` : `Swap ${sourceSymbol} -> ${destinationSymbol}`,
      description: entities.language === "id"
        ? `Konfirmasi swap ${args.sourceQuantity} ${sourceSymbol} menjadi ${args.destinationQuantity} ${destinationSymbol}.`
        : `Confirm swapping ${args.sourceQuantity} ${sourceSymbol} to ${args.destinationQuantity} ${destinationSymbol}.`,
      details: [
        { label: entities.language === "id" ? "Pasangan" : "Pair", value: `${sourceSymbol} -> ${destinationSymbol}` },
        { label: entities.language === "id" ? "Sumber" : "Source", value: `${args.sourceQuantity} ${sourceSymbol}` },
        { label: entities.language === "id" ? "Tujuan" : "Destination", value: `${args.destinationQuantity} ${destinationSymbol}` },
        { label: entities.language === "id" ? "Nilai quote" : "Quote value", value: amountLabel },
        { label: strings.editAccount, value: account.name },
        { label: entities.language === "id" ? "Biaya" : "Fee", value: feeLabel },
        { label: strings.editTradeDate, value: tradeDate },
      ],
      payload: {
        accountId: account.id,
        sourceSymbol,
        destinationSymbol,
        sourceQuantity: args.sourceQuantity,
        destinationQuantity: args.destinationQuantity,
        executionRate,
        quoteAmount: args.quoteAmount,
        quoteCurrency,
        feeAssetKind,
        feeAssetSymbol: feeAssetKind === "crypto" ? (args.feeAssetSymbol || "").trim().toUpperCase() || null : null,
        feeQuantity: Number(args.feeQuantity || 0),
        feeQuoteAmount: Number(args.feeQuoteAmount || 0),
        feeCashAmount: Number(args.feeCashAmount || 0),
        feeCurrency: quoteCurrency,
        notes: args.notes ?? null,
        tradeDate,
      },
    },
  };
}

const cryptoSwapDeleteSchema = z.object({
  swapId: z.string().uuid().optional().describe("Crypto swap ID to delete."),
  sourceSymbol: z.string().trim().min(1).max(20).optional().describe("Source symbol to help find the swap when ID is unknown."),
  destinationSymbol: z.string().trim().min(1).max(20).optional().describe("Destination symbol to help find the swap when ID is unknown."),
});

function buildCryptoSwapDeleteCard(
  args: z.infer<typeof cryptoSwapDeleteSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const swaps = entities.cryptoSwaps ?? [];
  const byId = args.swapId ? swaps.find((s) => s.id === args.swapId) : null;
  const byPair = !byId && args.sourceSymbol && args.destinationSymbol
    ? swaps.filter((s) => s.source_symbol.toUpperCase() === args.sourceSymbol!.trim().toUpperCase() && s.destination_symbol.toUpperCase() === args.destinationSymbol!.trim().toUpperCase())
    : [];
  const swap = byId ?? (byPair.length === 1 ? byPair[0] : null);
  if (!swap) {
    return { error: noUnique("crypto swap", args.swapId || `${args.sourceSymbol ?? "?"}->${args.destinationSymbol ?? "?"}`, swaps.map((s) => ({ id: s.id, name: `${s.source_symbol}->${s.destination_symbol} ${String(s.trade_date ?? "").slice(0,10)}` }))) };
  }
  const pair = `${String(swap.source_symbol).toUpperCase()} -> ${String(swap.destination_symbol).toUpperCase()}`;
  return {
    card: {
      kind: "cryptoSwapDelete",
      title: entities.language === "id" ? `Hapus swap ${pair}` : `Delete swap ${pair}`,
      description: entities.language === "id" ? `Konfirmasi hapus swap ${pair}.` : `Confirm deleting swap ${pair}.`,
      details: [
        { label: entities.language === "id" ? "Pasangan" : "Pair", value: pair },
        { label: entities.language === "id" ? "Nilai quote" : "Quote value", value: entities.money.format(Number(swap.quote_amount) || 0, (swap.quote_currency as any) || "IDR") },
        { label: "Date", value: String(swap.trade_date || "").slice(0, 10) },
      ],
      payload: { targetId: swap.id, name: pair },
    },
  };
}

const cryptoSwapUpdateSchema = z.object({
  swapId: z.string().uuid().optional().describe("Crypto swap ID to update."),
  sourceSymbol: z.string().trim().min(1).max(20).optional().describe("Source symbol to help find the swap when ID is unknown."),
  destinationSymbol: z.string().trim().min(1).max(20).optional().describe("Destination symbol to help find the swap when ID is unknown."),
  newSourceQuantity: z.coerce.number().finite().positive().optional(),
  newDestinationQuantity: z.coerce.number().finite().positive().optional(),
  newQuoteAmount: z.coerce.number().finite().positive().optional(),
  newTradeDate: dateStringSchema.optional(),
  notes: z.string().trim().max(500).optional(),
});

function buildCryptoSwapUpdateCard(
  args: z.infer<typeof cryptoSwapUpdateSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const swaps = entities.cryptoSwaps ?? [];
  const byId = args.swapId ? swaps.find((s) => s.id === args.swapId) : null;
  const byPair = !byId && args.sourceSymbol && args.destinationSymbol
    ? swaps.filter((s) => s.source_symbol.toUpperCase() === args.sourceSymbol!.trim().toUpperCase() && s.destination_symbol.toUpperCase() === args.destinationSymbol!.trim().toUpperCase())
    : [];
  const swap = byId ?? (byPair.length === 1 ? byPair[0] : null);
  if (!swap) {
    return { error: noUnique("crypto swap", args.swapId || `${args.sourceSymbol ?? "?"}->${args.destinationSymbol ?? "?"}`, swaps.map((s) => ({ id: s.id, name: `${s.source_symbol}->${s.destination_symbol} ${String(s.trade_date ?? "").slice(0,10)}` }))) };
  }
  const sourceSymbol = String(swap.source_symbol).toUpperCase();
  const destinationSymbol = String(swap.destination_symbol).toUpperCase();
  const sourceQuantity = args.newSourceQuantity ?? Number(swap.source_quantity) ?? 0;
  const destinationQuantity = args.newDestinationQuantity ?? Number(swap.destination_quantity) ?? 0;
  const quoteAmount = args.newQuoteAmount ?? Number(swap.quote_amount) ?? 0;
  const tradeDate = args.newTradeDate ?? String(swap.trade_date || "").slice(0, 10);
  const quoteCurrency = (swap.quote_currency as any) || "IDR";
  return {
    card: {
      kind: "cryptoSwapUpdate",
      title: entities.language === "id" ? `Ubah swap ${sourceSymbol} -> ${destinationSymbol}` : `Update swap ${sourceSymbol} -> ${destinationSymbol}`,
      description: entities.language === "id" ? `Konfirmasi perubahan swap ${sourceSymbol} -> ${destinationSymbol}.` : `Confirm updating swap ${sourceSymbol} -> ${destinationSymbol}.`,
      details: [
        { label: entities.language === "id" ? "Pasangan" : "Pair", value: `${sourceSymbol} -> ${destinationSymbol}` },
        { label: entities.language === "id" ? "Qty sumber" : "Source qty", value: String(sourceQuantity) },
        { label: entities.language === "id" ? "Qty tujuan" : "Destination qty", value: String(destinationQuantity) },
        { label: entities.language === "id" ? "Nilai quote" : "Quote value", value: entities.money.format(quoteAmount, quoteCurrency) },
        { label: "Date", value: tradeDate },
      ],
      payload: {
        id: swap.id,
        accountId: swap.account_id,
        sourceSymbol,
        destinationSymbol,
        sourceQuantity,
        destinationQuantity,
        executionRate: sourceQuantity > 0 ? destinationQuantity / sourceQuantity : 0,
        quoteAmount,
        quoteCurrency,
        feeAssetKind: "none",
        feeAssetSymbol: null,
        feeQuantity: 0,
        feeQuoteAmount: 0,
        feeCashAmount: 0,
        feeCurrency: quoteCurrency,
        notes: args.notes ?? swap.notes ?? null,
        tradeDate,
      },
    },
  };
}

const etfTradeSchema = z
  .object({
    side: z.enum(["buy", "sell"]).describe('"buy" or "sell".'),
    ticker: z.string().trim().min(1).max(20).describe('ETF ticker, e.g. "VOO".'),
    accountName: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe("Investment (RDN) account name; defaults to the default/only one."),
    quantity: z.coerce.number().finite().positive().describe("Units of the ETF traded."),
    grossAmount: z.coerce
      .number()
      .finite()
      .positive()
      .optional()
      .describe("Total value in the account currency."),
    pricePerUnit: z.coerce
      .number()
      .finite()
      .positive()
      .optional()
      .describe("Price per unit; derived from grossAmount / quantity when omitted."),
    tradeDate: dateStringSchema
      .optional()
      .describe("Optional trade date YYYY-MM-DD; defaults to today."),
  })
  .refine((data) => data.grossAmount !== undefined || data.pricePerUnit !== undefined, {
    message: "grossAmount or pricePerUnit is required",
  });

function buildEtfTradeCard(
  args: z.infer<typeof etfTradeSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const isBuy = args.side === "buy";
  const strings = pockyStrings[entities.language];
  const tradeDate = args.tradeDate ?? entities.today;

  let account: ProposalAccount | null = null;
  let holding: ProposalEtfHolding | null = null;
  if (isBuy) {
    const resolved = resolveInvestmentAccount({
      accounts: entities.accounts,
      ...(args.accountName ? { accountName: args.accountName } : {}),
    });
    if ("error" in resolved) return { error: resolved.error };
    account = resolved.account;
    const holdings = entities.etfHoldings ?? [];
    const scoped = holdings.filter((row) => row.account_id === account?.id);
    holding = matchUniqueRowByName(scoped, (row) => [row.ticker], args.ticker);
  } else {
    if (args.accountName) {
      account = matchUniqueAccount(args.accountName, entities.accounts);
      if (!account) return { error: noUnique("account", args.accountName, entities.accounts) };
    }
    const holdings = entities.etfHoldings;
    if (!holdings) {
      return { error: refusal({ error: "not_available", resource: "etf holdings" }) };
    }
    const scoped = account ? holdings.filter((row) => row.account_id === account?.id) : holdings;
    holding = matchUniqueRowByName(scoped, (row) => [row.ticker], args.ticker);
    if (!holding)
      return {
        error: noUnique(
          "etf holding",
          args.ticker,
          scoped.map((row) => ({ id: row.id, name: row.ticker })),
        ),
      };
    if (args.quantity > Number(holding.quantity) + 1e-9) {
      return {
        error: refusal({
          error: "insufficient_quantity",
          ticker: holding.ticker.trim().toUpperCase(),
          availableQuantity: Number(holding.quantity) || 0,
          requestedQuantity: args.quantity,
        }),
      };
    }
    account = entities.accounts.find((entry) => entry.id === holding?.account_id) ?? account;
  }

  // recordEtfTrade always takes an account, even for a sell: the holding has it.
  if (!account) {
    return {
      error: refusal({ error: "no_account", ticker: args.ticker.trim().toUpperCase() }),
    };
  }
  const canonicalTicker = holding
    ? holding.ticker.trim().toUpperCase()
    : args.ticker.trim().toUpperCase();
  const currency = normalizeCurrencyCodeStrict(
    isBuy ? account.currency : (holding?.currency ?? account.currency),
  );
  if (!currency) {
    return { error: refusal({ error: "account_without_currency", account: account.name }) };
  }
  const figures = reconcileTradeAmounts({
    quantity: args.quantity,
    ...(args.grossAmount !== undefined ? { grossAmount: args.grossAmount } : {}),
    ...(args.pricePerUnit !== undefined ? { pricePerUnit: args.pricePerUnit } : {}),
    currency,
    money: entities.money,
  });
  if ("error" in figures) return { error: figures.error };
  const amountLabel = entities.money.format(figures.grossAmount, currency);
  const priceLabel = entities.money.format(figures.pricePerUnit, currency);

  return {
    card: {
      kind: "etfTrade",
      title: isBuy ? strings.etfBuyActionTitle : strings.etfSellActionTitle,
      description: `${canonicalTicker} ${amountLabel}`,
      details: [
        {
          label: strings.editStockSide,
          value: isBuy ? strings.editStockSideBuy : strings.editStockSideSell,
        },
        { label: strings.editEtfTicker, value: canonicalTicker },
        { label: strings.editQuantity, value: String(args.quantity) },
        { label: strings.editAssetPrice, value: priceLabel },
        { label: strings.editAmount, value: amountLabel },
        { label: strings.editAccount, value: account.name },
        ...(holding && Number(holding.avg_buy_price) > 0
          ? [
              {
                label: strings.editAveragePrice,
                value: entities.money.format(Number(holding.avg_buy_price), currency),
              },
            ]
          : []),
        { label: strings.editTradeDate, value: tradeDate },
      ],
      payload: {
        side: args.side,
        ticker: canonicalTicker,
        ...(holding ? { holdingId: holding.id } : {}),
        accountId: account.id,
        quantity: args.quantity,
        grossAmount: figures.grossAmount,
        pricePerUnit: figures.pricePerUnit,
        tradeDate,
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Generalized investment asset proposals (mutual funds, bonds/SBN, deposits,
// gold, other). Domain writes go through createInvestmentAssetAndBuy /
// addInvestmentAssetEvent; undo deletes the created asset/event.
// ---------------------------------------------------------------------------

const GENERALIZED_ASSET_CLASSES = ["mutual_fund", "bond", "deposit", "gold", "other"] as const;
type GeneralizedAssetClassArg = (typeof GENERALIZED_ASSET_CLASSES)[number];

function generalizedClassLabel(assetClass: string, language: "id" | "en"): string {
  const labels: Record<string, { id: string; en: string }> = {
    mutual_fund: { id: "Reksadana", en: "Mutual fund" },
    bond: { id: "SBN & Obligasi", en: "SBN & bonds" },
    deposit: { id: "Deposito", en: "Deposit" },
    gold: { id: "Emas", en: "Gold" },
    other: { id: "Aset lain", en: "Other asset" },
  };
  return labels[assetClass]?.[language] ?? assetClass;
}

/**
 * Derives gross / quantity / unit price for a generalized buy from whichever
 * figures the model supplied; supplied figures must agree.
 */
function deriveGeneralizedBuy(
  args: {
    assetClass: GeneralizedAssetClassArg;
    quantity?: number;
    unitPrice?: number;
    grossAmount?: number;
    principalAmount?: number;
  },
  currency: string,
  money: ProposalEntities["money"],
): { gross: number; quantity: number; unitPrice: number } | { error: string } {
  const round = (value: number) => money.round(value, currency);
  switch (args.assetClass) {
    case "mutual_fund": {
      const unit = args.unitPrice ?? 0;
      if (!(unit > 0)) return { error: refusal({ error: "unit_price_required", assetClass: args.assetClass }) };
      const gross =
        args.grossAmount !== undefined && args.quantity !== undefined
          ? Math.abs(args.quantity * unit - args.grossAmount) > 0.5
            ? null
            : round(args.grossAmount)
          : round(args.grossAmount ?? (args.quantity ?? 0) * unit);
      if (gross === null) return { error: refusal({ error: "inconsistent_amounts", assetClass: args.assetClass }) };
      if (!(gross > 0)) return { error: tooSmall(currency) };
      return { gross, quantity: gross / unit, unitPrice: unit };
    }
    case "gold": {
      const qty = args.quantity ?? 0;
      if (!(qty > 0)) return { error: refusal({ error: "quantity_required", assetClass: args.assetClass }) };
      const unit =
        args.unitPrice !== undefined
          ? args.unitPrice
          : args.grossAmount !== undefined
            ? args.grossAmount / qty
            : 0;
      if (!(unit > 0)) return { error: refusal({ error: "unit_price_required", assetClass: args.assetClass }) };
      if (
        args.grossAmount !== undefined &&
        args.unitPrice !== undefined &&
        Math.abs(qty * args.unitPrice - args.grossAmount) > 0.5
      ) {
        return { error: refusal({ error: "inconsistent_amounts", assetClass: args.assetClass }) };
      }
      const gross = round(qty * unit);
      if (!(gross > 0)) return { error: tooSmall(currency) };
      return { gross, quantity: qty, unitPrice: unit };
    }
    case "bond": {
      const pct = args.unitPrice !== undefined && args.unitPrice > 0 ? args.unitPrice : 100;
      const par =
        args.principalAmount ??
        args.quantity ??
        (args.grossAmount !== undefined ? args.grossAmount / (pct / 100) : 0);
      if (!(par > 0)) return { error: refusal({ error: "principal_required", assetClass: args.assetClass }) };
      const gross = round((par * pct) / 100);
      if (!(gross > 0)) return { error: tooSmall(currency) };
      return { gross, quantity: par, unitPrice: pct };
    }
    case "deposit": {
      const gross = round(args.principalAmount ?? args.grossAmount ?? 0);
      if (!(gross > 0)) return { error: tooSmall(currency) };
      return { gross, quantity: 1, unitPrice: gross };
    }
    case "other": {
      const gross = round(args.grossAmount ?? (args.quantity ?? 0) * (args.unitPrice ?? 0));
      if (!(gross > 0)) return { error: tooSmall(currency) };
      return { gross, quantity: 1, unitPrice: gross };
    }
  }
}

const investmentAssetCreateSchema = z.object({
  assetClass: z
    .enum(GENERALIZED_ASSET_CLASSES)
    .describe('"mutual_fund", "bond", "deposit", "gold" or "other".'),
  name: z.string().trim().min(1).max(160).describe("Asset/product name, e.g. the fund or deposit bank name."),
  code: z.string().trim().max(64).optional().describe("Optional product code/series (mutual fund/bond)."),
  institution: z.string().trim().max(120).optional().describe("Optional bank/platform/issuer name (deposit/bond/mutual fund)."),
  subType: z.string().trim().max(64).optional().describe("Optional product subtype (where relevant)."),
  accountName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe("Funding account NAME (bank/cash/e-wallet/investment RDN, same currency); defaults to the default/only one. Omit only with skipCashImpact."),
  skipCashImpact: z
    .boolean()
    .optional()
    .describe("True to record an opening holding without deducting any account."),
  currency: currencyCodeSchema.optional().describe("Asset currency; required when skipCashImpact, otherwise taken from the funding account."),
  grossAmount: z.coerce.number().finite().positive().optional().describe("Gross purchase amount (or par*price for bond)."),
  quantity: z.coerce.number().finite().positive().optional().describe("Units: fund units (UP), grams of gold, or bond par value. Not for deposit/other."),
  unitPrice: z.coerce.number().finite().nonnegative().optional().describe("Price per unit: NAV/unit for funds, price per gram for gold, percent of par for bonds. Not for deposit/other."),
  feeAmount: z.coerce.number().finite().nonnegative().optional().describe("Purchase fee (capitalized into cost basis)."),
  valuationMode: z.enum(["spot_auto", "manual_unit", "manual_value", "par_value"]).optional().describe("Valuation mode (class-restricted): gold spot_auto/manual_unit, mutual manual_unit, bond manual_unit/par_value, deposit par_value, other manual_value."),
  currentUnitPrice: z.coerce.number().finite().nonnegative().optional().describe("Current market price per unit (NAV/gram/percent of par). Not for deposit/other."),
  currentValue: z.coerce.number().finite().nonnegative().optional().describe("Current total value for OTHER assets only."),
  principalAmount: z.coerce.number().finite().positive().optional().describe("Deposit principal or bond par value (bond/deposit only)."),
  interestRate: z.coerce.number().finite().min(0).max(1000).optional().describe("Annual interest/coupon percent (bond/deposit only)."),
  taxRate: z.coerce.number().finite().min(0).max(100).optional().describe("Withholding tax percent (bond/deposit only)."),
  startDate: dateStringSchema.optional().describe("Start/placement date YYYY-MM-DD (bond/deposit only)."),
  maturityDate: dateStringSchema.optional().describe("Maturity date YYYY-MM-DD (bond/deposit only; required for deposit)."),
  payoutFrequency: z.enum(["monthly", "quarterly", "semiannual", "annual", "at_maturity"]).optional().describe("Payout frequency: bond allows all; deposit only at_maturity; others not allowed."),
  isAro: z.boolean().optional().describe("Automatic rollover (deposit only)."),
  date: dateStringSchema.optional().describe("Optional transaction date YYYY-MM-DD; defaults to today."),
}).superRefine((val, ctx) => {
  const c = val.assetClass;
  const reject = (cond: boolean, path: string, message: string) => {
    if (cond) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
  };
  reject(!!val.valuationMode && !isValuationModeAllowed(c, val.valuationMode), "valuationMode", `Mode valuasi tidak berlaku untuk ${c}.`);
  reject(!!val.payoutFrequency && !isPayoutFrequencyAllowed(c, val.payoutFrequency), "payoutFrequency", c === "deposit" ? "Deposito hanya mendukung payout at_maturity." : `Frekuensi payout tidak berlaku untuk ${c}.`);
  const isContract = c === "bond" || c === "deposit";
  reject(!isContract && val.principalAmount !== undefined, "principalAmount", "principalAmount hanya untuk obligasi/deposito.");
  reject(!isContract && val.interestRate !== undefined, "interestRate", "interestRate hanya untuk obligasi/deposito.");
  reject(!isContract && val.taxRate !== undefined, "taxRate", "taxRate hanya untuk obligasi/deposito.");
  reject(!isContract && val.startDate !== undefined, "startDate", "startDate hanya untuk obligasi/deposito.");
  reject(!isContract && val.maturityDate !== undefined, "maturityDate", "maturityDate hanya untuk obligasi/deposito.");
  reject(!isContract && val.payoutFrequency !== undefined, "payoutFrequency", "payoutFrequency hanya untuk obligasi/deposito.");
  reject(c !== "deposit" && val.isAro === true, "isAro", "isAro hanya untuk deposito.");
  reject(c !== "other" && val.currentValue !== undefined, "currentValue", "currentValue hanya untuk aset lain (other).");
  reject(c === "deposit" && val.quantity !== undefined, "quantity", "Quantity deposito dikelola sistem.");
  reject(c === "deposit" && val.unitPrice !== undefined, "unitPrice", "Harga satuan deposito dikelola sistem.");
  reject((c === "deposit" || c === "other") && val.currentUnitPrice !== undefined, "currentUnitPrice", "currentUnitPrice tidak berlaku untuk deposito/other.");
  if (c === "deposit") {
    reject(val.interestRate === undefined, "interestRate", "Bunga deposito wajib diisi.");
    reject(!val.maturityDate, "maturityDate", "Tanggal jatuh tempo deposito wajib diisi.");
  }
  if (c === "bond") {
    reject(!val.maturityDate, "maturityDate", "Tanggal jatuh tempo obligasi wajib diisi.");
  }
});

function buildInvestmentAssetCard(
  args: z.infer<typeof investmentAssetCreateSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const strings = pockyStrings[entities.language];
  const skip = args.skipCashImpact === true;
  const date = args.date ?? entities.today;

  let account: ProposalAccount | null = null;
  let currency: string | null = null;
  if (!skip) {
    const resolved = resolveInvestmentAccount({
      accounts: entities.accounts,
      ...(args.accountName ? { accountName: args.accountName } : {}),
      allowedTypes: ["investment", "bank", "cash", "ewallet"],
    });
    if ("error" in resolved) return { error: resolved.error };
    account = resolved.account;
    currency = normalizeCurrencyCodeStrict(account.currency);
    if (!currency) {
      return { error: refusal({ error: "account_without_currency", account: account.name }) };
    }
    const wantedCurrency = args.currency ? normalizeCurrencyCodeStrict(args.currency) : null;
    if (wantedCurrency && wantedCurrency !== currency) {
      return { error: refusal({ error: "currency_mismatch", accountCurrency: currency, currency: wantedCurrency }) };
    }
  } else {
    currency =
      (args.currency ? normalizeCurrencyCodeStrict(args.currency) : null) ??
      (entities.preferredCurrency ? normalizeCurrencyCodeStrict(entities.preferredCurrency) : null) ??
      DEFAULT_CURRENCY;
  }

  const derived = deriveGeneralizedBuy(
    {
      assetClass: args.assetClass,
      quantity: args.quantity,
      unitPrice: args.unitPrice,
      grossAmount: args.grossAmount,
      principalAmount: args.principalAmount,
    },
    currency,
    entities.money,
  );
  if ("error" in derived) return { error: derived.error };
  const fee = entities.money.round(args.feeAmount ?? 0, currency);
  const amountLabel = entities.money.format(derived.gross, currency);
  const defaultMode = defaultValuationModeForClass(args.assetClass);
  const requestedMode = args.valuationMode ?? defaultMode;
  if (!isValuationModeAllowed(args.assetClass, requestedMode)) {
    return { error: refusal({ error: "invalid_valuation_mode", assetClass: args.assetClass, valuationMode: requestedMode }) };
  }
  const valuationMode = requestedMode;
  if (args.payoutFrequency && !isPayoutFrequencyAllowed(args.assetClass, args.payoutFrequency)) {
    return { error: refusal({ error: "invalid_payout_frequency", assetClass: args.assetClass, payoutFrequency: args.payoutFrequency }) };
  }
  const header = normalizeHeaderForClass({
    assetClass: args.assetClass,
    subType: args.subType,
    code: args.code,
    institution: args.institution,
    principalAmount: args.assetClass === "bond" ? derived.quantity : args.assetClass === "deposit" ? derived.gross : null,
    interestRate: args.interestRate,
    taxRate: args.taxRate,
    startDate: args.startDate ?? ((args.assetClass === "deposit" || args.assetClass === "bond") ? date : null),
    maturityDate: args.maturityDate ?? null,
    payoutFrequency: args.payoutFrequency ?? null,
    isAro: args.isAro,
  });

  const payload: Record<string, unknown> = {
    assetClass: args.assetClass,
    name: args.name,
    currency,
    grossAmount: derived.gross,
    feeAmount: fee,
    skipCashImpact: skip,
    eventDate: date,
    accountId: account ? account.id : null,
    valuationMode,
  };
  if (header.subType) payload.subType = header.subType;
  if (header.code) payload.code = header.code;
  if (header.institution) payload.institution = header.institution;

  if (args.assetClass === "mutual_fund" || args.assetClass === "gold") {
    payload.quantity = derived.quantity;
    payload.unitPrice = derived.unitPrice;
  } else if (args.assetClass === "bond") {
    payload.principalAmount = header.principalAmount;
    payload.unitPrice = derived.unitPrice;
  } else if (args.assetClass === "deposit") {
    payload.principalAmount = derived.gross;
  }

  const currentUnitPrice =
    args.currentUnitPrice ??
    (args.assetClass === "mutual_fund"
      ? derived.unitPrice
      : args.assetClass === "bond"
        ? derived.unitPrice
        : valuationMode === "manual_unit" && args.assetClass === "gold"
          ? derived.unitPrice
          : undefined);
  if (currentUnitPrice !== undefined && (args.assetClass === "mutual_fund" || args.assetClass === "gold" || args.assetClass === "bond")) {
    payload.currentUnitPrice = currentUnitPrice;
  }
  if (args.currentValue !== undefined && args.assetClass === "other") {
    payload.currentValue = args.currentValue;
  }
  if (args.assetClass === "bond" || args.assetClass === "deposit") {
    if (header.interestRate !== null) payload.interestRate = header.interestRate;
    if (header.taxRate !== null) payload.taxRate = header.taxRate;
    if (header.startDate) payload.startDate = header.startDate;
    if (header.maturityDate) payload.maturityDate = header.maturityDate;
    if (header.payoutFrequency) payload.payoutFrequency = header.payoutFrequency;
  }
  if (args.assetClass === "deposit") payload.isAro = Boolean(header.isAro);

  const loc = entities.language === "id" ? "id-ID" : "en-US";
  const details = [
    { label: strings.editInvestmentAssetClass, value: generalizedClassLabel(args.assetClass, entities.language) },
    ...(account ? [{ label: strings.editAccount, value: account.name }] : []),
    { label: strings.editAmount, value: amountLabel },
  ];
  if (args.assetClass === "bond") {
    if (header.principalAmount !== null && header.principalAmount !== undefined) {
      details.push({ label: entities.language === "id" ? "Nilai par" : "Par value", value: entities.money.format(Number(header.principalAmount), currency) });
    }
    details.push({ label: entities.language === "id" ? "Harga" : "Price", value: `${Number(derived.unitPrice).toLocaleString(loc, { maximumFractionDigits: 4 })}%` });
  }
  if (args.assetClass === "gold" || args.assetClass === "mutual_fund") {
    const qty = Number(derived.quantity);
    const unit = args.assetClass === "gold" ? "g" : "UP";
    details.push({ label: strings.editQuantity, value: `${qty.toLocaleString(loc, { maximumFractionDigits: 4 })} ${unit}` });
    details.push({ label: strings.editPrice, value: args.assetClass === "gold" ? `${entities.money.format(derived.unitPrice, currency)}/g` : `${entities.money.format(derived.unitPrice, currency)}/UP` });
  }
  if ((args.assetClass === "bond" || args.assetClass === "deposit") && header.interestRate !== null && header.interestRate !== undefined) {
    details.push({ label: args.assetClass === "bond" ? (entities.language === "id" ? "Kupon" : "Coupon") : (entities.language === "id" ? "Bunga" : "Interest"), value: `${Number(header.interestRate).toLocaleString(loc, { maximumFractionDigits: 4 })}%` });
  }
  if ((args.assetClass === "bond" || args.assetClass === "deposit") && header.maturityDate) {
    details.push({ label: entities.language === "id" ? "Jatuh tempo" : "Maturity", value: String(header.maturityDate) });
  }
  if (fee > 0) details.push({ label: strings.editInvestmentAssetFee, value: entities.money.format(fee, currency) });
  details.push({ label: strings.editTradeDate, value: date });

  return {
    card: {
      kind: "investmentAsset",
      title: strings.investmentAssetActionTitle,
      description: `${args.name} ${amountLabel}`,
      details,
      payload,
    },
  };
}

const investmentAssetEventSchema = z.object({
  assetName: z.string().trim().min(1).max(160).describe("Name (or code) of the existing generalized asset position."),
  eventType: z
    .enum(["buy", "sell", "income", "revalue"])
    .describe('"buy" top-up/DCA, "sell" partial/full sale (not for deposit settle - use app), "income" interest/coupon/distribution received (not for gold), "revalue" update NAV/price/value (not for deposit).'),
  accountName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe("Account NAME: funding/receiving account for buy/sell/income (bank/cash/e-wallet/investment RDN, same currency)."),
  skipCashImpact: z.boolean().optional().describe("True to record without changing any account balance."),
  grossAmount: z.coerce.number().finite().positive().optional().describe("Buy total, sale proceeds (gross), income gross, or new value for other assets."),
  quantity: z.coerce.number().finite().positive().optional().describe("Units bought/sold: units, grams, or bond par (not for deposit)."),
  sellPercent: z.coerce.number().finite().min(0).max(100).optional().describe("Portion to sell as percent (not for deposit)."),
  unitPrice: z.coerce.number().finite().nonnegative().optional().describe("Price per unit (NAV, per gram, or percent of par); for revalue this is the new price."),
  feeAmount: z.coerce.number().finite().nonnegative().optional().describe("Fee amount for buy/sell only."),
  taxAmount: z.coerce.number().finite().nonnegative().optional().describe("Withholding tax amount for income only."),
  currentValue: z.coerce.number().finite().nonnegative().optional().describe("New current value; for revalue of other assets only."),
  date: dateStringSchema.optional().describe("Optional date YYYY-MM-DD; defaults to today."),
}).superRefine((val, ctx) => {
  if ((val.feeAmount ?? 0) > 0 && val.eventType !== "buy" && val.eventType !== "sell") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["feeAmount"], message: "Biaya hanya berlaku untuk beli/jual." });
  }
  if ((val.taxAmount ?? 0) > 0 && val.eventType !== "income") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["taxAmount"], message: "Pajak hanya berlaku untuk income." });
  }
});

function buildInvestmentAssetEventCard(
  args: z.infer<typeof investmentAssetEventSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const strings = pockyStrings[entities.language];
  const assets = entities.investmentAssets;
  if (!assets) {
    return { error: refusal({ error: "not_available", resource: "investment assets" }) };
  }
  const asset = matchUniqueRowByName(assets, (row) => [row.name, row.code, row.institution], args.assetName);
  if (!asset) {
    return {
      error: noUnique(
        "investment asset",
        args.assetName,
        assets.map((row) => ({ id: row.id, name: row.name })),
      ),
    };
  }
  const assetClass = asset.asset_class as GeneralizedAssetClassArg;
  const currency = normalizeCurrencyCodeStrict(asset.currency);
  if (!currency) {
    return { error: refusal({ error: "asset_without_currency", name: asset.name }) };
  }
  // Matrix guard (Phase 4): reject proposals outside class×event matrix.
  if (args.eventType === "sell" && assetClass === "deposit") {
    return { error: refusal({ error: "deposit_sell_requires_settle", name: asset.name, hint: "Use the deposit settle/cairkan flow in the app." }) };
  }
  if (args.eventType === "buy" && assetClass === "deposit") {
    return { error: refusal({ error: "deposit_topup_not_supported", name: asset.name }) };
  }
  const disallowedReason = eventTypeDisallowedReason(assetClass, args.eventType);
  if (disallowedReason) {
    return { error: refusal({ error: "event_not_allowed", assetClass, eventType: args.eventType, reason: disallowedReason }) };
  }
  if (!isEventTypeAllowed(assetClass, args.eventType)) {
    return { error: refusal({ error: "event_not_allowed", assetClass, eventType: args.eventType }) };
  }
  if (args.eventType !== "buy" && args.eventType !== "sell" && (args.feeAmount ?? 0) > 0) {
    return { error: refusal({ error: "fee_not_allowed", eventType: args.eventType }) };
  }
  if (args.eventType !== "income" && (args.taxAmount ?? 0) > 0) {
    return { error: refusal({ error: "tax_not_allowed", eventType: args.eventType }) };
  }
  const skip = args.eventType === "revalue" ? true : args.skipCashImpact === true;
  const date = args.date ?? entities.today;
  const currentQty = Number(asset.quantity) || 0;
  const currentPar = Number(asset.principal_amount ?? asset.quantity) || 0;
  const fee = entities.money.round(args.feeAmount ?? 0, currency);
  const tax = entities.money.round(args.taxAmount ?? 0, currency);

  // Matrix guards (keep aligned with server-side validation).
  if (args.eventType === "income" && assetClass === "gold") {
    return { error: refusal({ error: "unsupported_event_for_asset_class", assetClass, eventType: args.eventType }) };
  }
  if (args.eventType === "revalue" && assetClass === "deposit") {
    return { error: refusal({ error: "unsupported_event_for_asset_class", assetClass, eventType: args.eventType }) };
  }
  if (args.eventType === "sell" && assetClass === "deposit") {
    if (args.sellPercent !== undefined || args.quantity !== undefined) {
      return { error: refusal({ error: "deposit_sell_amount_not_supported", hint: "For deposits, provide grossAmount for settlement proceeds (or use the deposit settlement flow in the app)." }) };
    }
  }

  let account: ProposalAccount | null = null;
  const allowedFundingTypes: ReadonlyArray<ProposalAccount["type"]> = ["investment", "bank", "cash", "ewallet"];
  const resolvePrincipalAccount = (): ProposalBuildResult | null => {
    if (skip) return null;
    if (args.accountName) {
      const resolved = resolveInvestmentAccount({ accounts: entities.accounts, accountName: args.accountName, allowedTypes: allowedFundingTypes });
      if ("error" in resolved) return { error: resolved.error };
      account = resolved.account;
    } else {
      const linked = asset.account_id
        ? entities.accounts.find(
            (entry) =>
              entry.id === asset.account_id &&
              entry.type &&
              allowedFundingTypes.includes(entry.type) &&
              entry.isActive !== false &&
              normalizeCurrencyCodeStrict(entry.currency) === currency,
          )
        : null;
      if (linked) {
        account = linked;
      } else {
        const resolved = resolveInvestmentAccount({ accounts: entities.accounts, allowedTypes: allowedFundingTypes });
        if ("error" in resolved) return { error: resolved.error };
        account = resolved.account;
      }
    }
    if (account && normalizeCurrencyCodeStrict(account.currency) !== currency) {
      return { error: refusal({ error: "currency_mismatch", assetCurrency: currency }) };
    }
    return null;
  };

  const payload: Record<string, unknown> = {
    assetId: asset.id,
    eventType: args.eventType,
    skipCashImpact: skip,
    accountId: null,
    eventDate: date,
  };

  if (args.eventType === "buy") {
    if (assetClass === "deposit") {
      return {
        error: refusal({
          error: "deposit_topup_not_supported",
          hint: "Record a new deposit instead, or roll the existing one over in the investments page.",
        }),
      };
    }
    const accountError = resolvePrincipalAccount();
    if (accountError) return accountError;
    const derived = deriveGeneralizedBuy(
      {
        assetClass,
        quantity: args.quantity,
        unitPrice: args.unitPrice,
        grossAmount: args.grossAmount,
        principalAmount: assetClass === "bond" ? args.quantity : undefined,
      },
      currency,
      entities.money,
    );
    if ("error" in derived) return { error: derived.error };
    payload.accountId = (account as ProposalAccount | null)?.id ?? null;
    payload.quantityDelta = derived.quantity;
    payload.unitPrice = derived.unitPrice;
    payload.grossAmount = derived.gross;
    payload.feeAmount = fee;
    payload.taxAmount = 0;
  } else if (args.eventType === "sell") {
    const accountError = resolvePrincipalAccount();
    if (accountError) return accountError;
    const gross = entities.money.round(args.grossAmount ?? 0, currency);
    if (!(gross > 0)) return { error: tooSmall(currency) };
    if (fee > gross) {
      return { error: refusal({ error: "fee_exceeds_proceeds", fee, grossAmount: gross }) };
    }
    payload.accountId = (account as ProposalAccount | null)?.id ?? null;
    payload.grossAmount = gross;
    payload.feeAmount = fee;
    payload.taxAmount = 0;
    if (assetClass === "deposit") {
      payload.quantityDelta = -1;
      payload.unitPrice = gross;
    } else if (assetClass === "other") {
      const fraction =
        args.sellPercent !== undefined ? args.sellPercent / 100 : args.quantity !== undefined ? args.quantity : 1;
      if (!(fraction > 0) || fraction > 1) {
        return { error: refusal({ error: "sell_fraction_required", name: asset.name }) };
      }
      payload.quantityDelta = fraction;
      payload.sellFraction = fraction;
      payload.unitPrice = args.unitPrice ?? gross / fraction;
    } else {
      const available = assetClass === "bond" ? currentPar : currentQty;
      const sellQty =
        args.quantity ??
        (args.sellPercent !== undefined ? (available * args.sellPercent) / 100 : available);
      if (!(sellQty > 0)) return { error: refusal({ error: "quantity_required", name: asset.name }) };
      if (sellQty > available + 0.000001) {
        return {
          error: refusal({
            error: "insufficient_quantity",
            name: asset.name,
            available,
            requested: sellQty,
          }),
        };
      }
      payload.quantityDelta = -sellQty;
      payload.unitPrice =
        args.unitPrice ??
        (assetClass === "bond" ? (gross / sellQty) * 100 : gross / sellQty);
    }
  } else if (args.eventType === "income") {
    const gross = entities.money.round(args.grossAmount ?? 0, currency);
    const net = gross - tax;
    if (!(net > 0)) return { error: tooSmall(currency) };
    if (!skip) {
      const eligible = entities.accounts.filter(
        (entry) =>
          entry.isActive !== false &&
          entry.type !== "credit_card" &&
          normalizeCurrencyCodeStrict(entry.currency) === currency,
      );
      if (args.accountName) {
        const named = matchUniqueAccount(args.accountName, eligible);
        if (!named) {
          return { error: noUnique("account", args.accountName, eligible) };
        }
        account = named;
      } else if (eligible.length === 1) {
        account = eligible[0];
      } else {
        return { error: refusal({ error: "account_required", hint: "Name the account receiving the income, or set skipCashImpact." }) };
      }
    }
    payload.accountId = account?.id ?? null;
    payload.grossAmount = gross;
    payload.feeAmount = 0;
    payload.taxAmount = tax;
    payload.quantityDelta = 0;
    payload.unitPrice = 0;
  } else {
    // revalue
    if (assetClass === "other") {
      const value = entities.money.round(args.currentValue ?? args.grossAmount ?? 0, currency);
      if (!(value > 0)) return { error: tooSmall(currency) };
      payload.grossAmount = value;
      payload.unitPrice = 0;
    } else {
      const price = args.unitPrice ?? args.currentValue ?? 0;
      if (!(price > 0)) return { error: refusal({ error: "unit_price_required", name: asset.name }) };
      payload.unitPrice = price;
      payload.grossAmount = 0;
    }
    payload.quantityDelta = 0;
    payload.feeAmount = 0;
    payload.taxAmount = 0;
  }

  const eventTypeLabels: Record<string, { id: Record<string, string>; en: Record<string, string> }> = {
    deposit: { id: { buy: "Penempatan", sell: "Pencairan", income: "Bunga", revalue: "Revaluasi", rollover: "Perpanjang" }, en: { buy: "Placement", sell: "Withdrawal", income: "Interest", revalue: "Revalue", rollover: "Rollover" } },
    mutual_fund: { id: { buy: "Beli", sell: "Jual Redeem", income: "Distribusi", revalue: "Update NAB", rollover: "Rollover" }, en: { buy: "Buy", sell: "Redeem", income: "Distribution", revalue: "Update NAV", rollover: "Rollover" } },
    bond: { id: { buy: "Beli", sell: "Jual", income: "Kupon", revalue: "Update Harga", rollover: "Rollover" }, en: { buy: "Buy", sell: "Sell", income: "Coupon", revalue: "Update Price", rollover: "Rollover" } },
    gold: { id: { buy: "Beli", sell: "Jual", income: "Pendapatan", revalue: "Update Harga", rollover: "Rollover" }, en: { buy: "Buy", sell: "Sell", income: "Income", revalue: "Update Price", rollover: "Rollover" } },
    other: { id: { buy: "Tambah", sell: "Jual Cair", income: "Pendapatan", revalue: "Update Nilai", rollover: "Rollover" }, en: { buy: "Add", sell: "Sell Withdraw", income: "Income", revalue: "Update Value", rollover: "Rollover" } },
  };
  const evLabel = eventTypeLabels[assetClass]?.[entities.language === "id" ? "id" : "en"]?.[args.eventType] ?? args.eventType;
  const qtyUnit = (q: number): string | null => {
    if (!Number.isFinite(q) || q === 0) return null;
    const abs = Math.abs(q);
    const loc = entities.language === "id" ? "id-ID" : "en-US";
    if (assetClass === "gold") return `${abs.toLocaleString(loc, { maximumFractionDigits: 4 })} g`;
    if (assetClass === "mutual_fund") return `${abs.toLocaleString(loc, { maximumFractionDigits: 4 })} UP`;
    if (assetClass === "bond") return `${abs.toLocaleString(loc, { maximumFractionDigits: 2 })} ${entities.language === "id" ? "nilai par" : "par value"}`;
    return null;
  };
  const priceLabel = (p: number): string | null => {
    if (!Number.isFinite(p) || p <= 0) return null;
    const loc = entities.language === "id" ? "id-ID" : "en-US";
    if (assetClass === "bond") return `${p.toLocaleString(loc, { maximumFractionDigits: 4 })}%`;
    if (assetClass === "gold") return `${entities.money.format(p, currency)}/g`;
    if (assetClass === "mutual_fund") return `${entities.money.format(p, currency)}/UP`;
    return entities.money.format(p, currency);
  };

  const grossNum = Number(payload.grossAmount) || 0;
  const feeNum = Number(payload.feeAmount) || 0;
  const taxNum = Number(payload.taxAmount) || 0;
  const qtyNum = Number(payload.quantityDelta) || 0;
  const unitPriceNum = Number(payload.unitPrice) || 0;
  const isRevalue = args.eventType === "revalue";
  const amountLabel = entities.money.format(grossNum, currency);
  const showAmount = !(isRevalue && assetClass !== "other");
  const qtyText = qtyUnit(qtyNum);
  const unitText = priceLabel(unitPriceNum);

  const details = [
    { label: strings.editInvestmentAssetName, value: asset.name },
    { label: strings.editInvestmentAssetClass, value: generalizedClassLabel(assetClass, entities.language) },
    { label: strings.editInvestmentAssetEventType, value: evLabel },
    ...(account ? [{ label: strings.editAccount, value: account.name }] : []),
    ...(showAmount ? [{ label: strings.editAmount, value: amountLabel }] : []),
    ...(qtyText ? [{ label: strings.editQuantity, value: qtyText }] : []),
    ...(isRevalue && unitText ? [{ label: strings.editPrice, value: unitText }] : []),
    ...(!isRevalue && unitText && (args.eventType === "buy" || args.eventType === "sell") ? [{ label: strings.editPrice, value: unitText }] : []),
    ...(feeNum > 0 ? [{ label: strings.editInvestmentAssetFee, value: entities.money.format(feeNum, currency) }] : []),
    ...(taxNum > 0 ? [{ label: (entities.language === "id" ? "Pajak" : "Tax"), value: entities.money.format(taxNum, currency) }] : []),
    { label: strings.editTradeDate, value: date },
  ];

  return {
    card: {
      kind: "investmentAssetEvent",
      title: strings.investmentAssetEventActionTitle,
      description: `${asset.name} ${evLabel}`,
      details,
      payload,
    },
  };
}

// ---- Legacy investment income (dividend / crypto reward) ------------------

const legacyInvestmentIncomeSchema = z.object({
  assetKind: z.enum(["stock", "crypto", "etf"]).describe('"stock", "crypto", or "etf"'),
  symbol: z.string().trim().min(1).max(32).describe("Ticker or symbol, e.g. BBCA, BTC, VOO"),
  amount: z.coerce.number().finite().positive().describe("Gross dividend/reward amount before any fee"),
  feeAmount: z.coerce.number().finite().min(0).optional().describe("Optional fee deducted from gross"),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/).optional().describe("ISO currency code (defaults to account currency or IDR)"),
  accountName: z.string().trim().optional().describe("Destination account name (same currency)"),
  skipCashImpact: z.boolean().optional().describe("True to record without changing account balance"),
  date: z.string().trim().optional().describe("YYYY-MM-DD (defaults to today)"),
  notes: z.string().trim().max(500).optional().describe("Optional note"),
});

function buildLegacyInvestmentIncomeCard(
  args: z.infer<typeof legacyInvestmentIncomeSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const strings = pockyStrings[entities.language];
  const symbol = args.symbol.trim().toUpperCase();
  const skip = args.skipCashImpact === true;
  let account: ProposalAccount | null = null;
  if (!skip) {
    if (!args.accountName?.trim()) {
      return {
        error: refusal({
          error: "account_required",
          message: entities.language === "id"
            ? "Sebutkan akun tujuan atau aktifkan tanpa dampak saldo."
            : "Specify the destination account or set skipCashImpact to true.",
        }),
      };
    }
    const found = matchUniqueAccount(args.accountName, entities.accounts);
    if (!found) {
      return { error: noUnique("account", args.accountName, entities.accounts) };
    }
    account = found;
  }
  const currency = (account?.currency || args.currency || "IDR").toUpperCase();
  const gross = entities.money.round(args.amount, currency);
  const fee = entities.money.round(Math.max(0, args.feeAmount ?? 0), currency);
  if (fee >= gross) {
    return {
      error: refusal({
        error: "invalid_fee",
        message: entities.language === "id"
          ? "Biaya harus lebih kecil dari nominal bruto."
          : "Fee must be less than gross amount.",
      }),
    };
  }
  const net = entities.money.round(gross - fee, currency);
  const date = args.date && /^\d{4}-\d{2}-\d{2}$/.test(args.date) ? args.date : entities.today;
  return {
    card: {
      kind: "legacyInvestmentIncome",
      title: strings.legacyInvestmentIncomeActionTitle,
      description: `${symbol} ${entities.money.format(net, currency)}`,
      details: [
        { label: strings.editInvestmentAssetName, value: symbol },
        { label: strings.editAmount, value: entities.money.format(net, currency) },
        ...(fee > 0 ? [{ label: strings.editInvestmentAssetFee, value: entities.money.format(fee, currency) }] : []),
        ...(account ? [{ label: strings.editAccount, value: account.name }] : []),
        { label: strings.editTradeDate, value: date },
      ],
      payload: {
        assetKind: args.assetKind,
        symbol,
        amount: net,
        feeAmount: fee,
        currency,
        accountId: skip ? null : account?.id ?? null,
        skipCashImpact: skip,
        incomeDate: date,
        ...(args.notes ? { notes: args.notes } : {}),
      },
    },
  };
}

const legacyInvestmentIncomeDeleteSchema = z.object({
  id: z.string().uuid().describe("Exact UUID of the legacy investment income record to delete"),
  label: z.string().trim().max(120).optional().describe("Short label such as 'BTC reward 100k' for the card"),
});

function buildLegacyInvestmentIncomeDeleteCard(
  args: z.infer<typeof legacyInvestmentIncomeDeleteSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const strings = pockyStrings[entities.language];
  const label = args.label?.trim() || args.id.slice(0, 8);
  return {
    card: {
      kind: "legacyInvestmentIncomeDelete",
      title: strings.legacyInvestmentIncomeDeleteActionTitle,
      description: label,
      details: [{ label: strings.editInvestmentAssetName, value: label }],
      payload: { targetId: args.id, name: label },
    },
  };
}

const investmentAssetEventUpdateSchema = z.object({
  id: z.string().uuid().describe("Exact UUID of the generalized investment asset event to edit"),
  grossAmount: z.coerce.number().finite().min(0).describe("Updated gross amount"),
  quantityDelta: z.coerce.number().finite().optional().describe("Updated quantity change (positive for buy/in, negative for sell/out); omit when unchanged"),
  unitPrice: z.coerce.number().finite().min(0).optional().describe("Updated unit price; omit when unchanged"),
  feeAmount: z.coerce.number().finite().min(0).optional().describe("Updated fee amount; omit when unchanged"),
  taxAmount: z.coerce.number().finite().min(0).optional().describe("Updated tax amount; omit when unchanged"),
  accountName: z.string().trim().optional().describe("Funding/cash account name when the event still touches cash; omit when unchanged"),
  skipCashImpact: z.boolean().optional().describe("True to detach the event from account cash impact; omit when unchanged"),
  date: z.string().trim().optional().describe("Event date (YYYY-MM-DD); omit when unchanged"),
  notes: z.string().trim().max(500).optional().describe("Updated note; omit when unchanged"),
});

function buildInvestmentAssetEventUpdateCard(
  args: z.infer<typeof investmentAssetEventUpdateSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const strings = pockyStrings[entities.language];
  let accountId: string | null | undefined = undefined;
  let accountLabel: string | null = null;
  if (args.skipCashImpact === true) {
    accountId = null;
  } else if (args.accountName?.trim()) {
    const found = matchUniqueAccount(args.accountName, entities.accounts);
    if (!found) {
      return { error: noUnique("account", args.accountName, entities.accounts) };
    }
    accountId = found.id;
    accountLabel = found.name;
  }
  const date = args.date && /^\d{4}-\d{2}-\d{2}$/.test(args.date) ? args.date : undefined;
  return {
    card: {
      kind: "investmentAssetEventUpdate",
      title: strings.investmentAssetEventUpdateActionTitle,
      description: `${args.id.slice(0, 8)} ${args.grossAmount}`,
      details: [
        { label: strings.editAmount, value: String(args.grossAmount) },
        ...(accountLabel ? [{ label: strings.editAccount, value: accountLabel }] : []),
        ...(date ? [{ label: strings.editTradeDate, value: date }] : []),
      ],
      payload: {
        id: args.id,
        grossAmount: args.grossAmount,
        ...(args.quantityDelta !== undefined ? { quantityDelta: args.quantityDelta } : {}),
        ...(args.unitPrice !== undefined ? { unitPrice: args.unitPrice } : {}),
        ...(args.feeAmount !== undefined ? { feeAmount: args.feeAmount } : {}),
        ...(args.taxAmount !== undefined ? { taxAmount: args.taxAmount } : {}),
        ...(accountId !== undefined ? { accountId } : {}),
        ...(args.skipCashImpact !== undefined ? { skipCashImpact: args.skipCashImpact } : {}),
        ...(date ? { eventDate: date } : {}),
        ...(args.notes !== undefined ? { notes: args.notes } : {}),
      },
    },
  };
}

const investmentAssetEventDeleteSchema = z.object({
  id: z.string().uuid().describe("Exact UUID of the generalized investment asset event to delete"),
  label: z.string().trim().max(120).optional().describe("Short label for the confirmation card"),
});

function buildInvestmentAssetEventDeleteCard(
  args: z.infer<typeof investmentAssetEventDeleteSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const strings = pockyStrings[entities.language];
  const label = args.label?.trim() || args.id.slice(0, 8);
  return {
    card: {
      kind: "investmentAssetEventDelete",
      title: strings.investmentAssetEventDeleteActionTitle,
      description: label,
      details: [{ label: strings.editInvestmentAssetName, value: label }],
      payload: { targetId: args.id, name: label },
    },
  };
}

// ---- Legacy trade updates & deposit rollover ------------------------------

const stockTradeUpdateSchema = z.object({
  id: z.string().uuid().describe("Exact UUID of the stock trade to edit"),
  ticker: z.string().trim().min(1).max(20).optional().describe("Optional updated ticker symbol (e.g. BBCA)"),
  lots: z.coerce.number().finite().positive().optional().describe("Optional updated lot count"),
  netAmount: z.coerce.number().finite().positive().describe("Updated net trade amount"),
  tradeDate: dateStringSchema.optional().describe("Optional updated trade date YYYY-MM-DD"),
  notes: z.string().trim().max(500).optional().describe("Optional note"),
});

function buildStockTradeUpdateCard(
  args: z.infer<typeof stockTradeUpdateSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const strings = pockyStrings[entities.language];
  const ticker = args.ticker?.trim().toUpperCase();
  const label = ticker || args.id.slice(0, 8);
  return {
    card: {
      kind: "stockTradeUpdate",
      title: strings.stockTradeUpdateActionTitle,
      description: `${label} ${args.netAmount}`,
      details: [
        ...(ticker ? [{ label: strings.editTicker, value: ticker }] : []),
        ...(args.lots !== undefined ? [{ label: strings.editLots, value: String(args.lots) }] : []),
        { label: strings.editAmount, value: String(args.netAmount) },
        ...(args.tradeDate ? [{ label: strings.editTradeDate, value: args.tradeDate }] : []),
      ],
      payload: {
        id: args.id,
        ...(ticker ? { ticker } : {}),
        ...(args.lots !== undefined ? { lots: args.lots } : {}),
        netAmount: args.netAmount,
        ...(args.tradeDate ? { tradeDate: args.tradeDate } : {}),
        ...(args.notes !== undefined ? { notes: args.notes } : {}),
      },
    },
  };
}

const cryptoTradeUpdateSchema = z.object({
  id: z.string().uuid().describe("Exact UUID of the crypto trade to edit"),
  quantity: z.coerce.number().finite().positive().describe("Updated coin quantity"),
  grossAmount: z.coerce.number().finite().positive().optional().describe("Updated gross trade amount"),
  pricePerUnit: z.coerce.number().finite().positive().optional().describe("Updated price per coin"),
  feeAmount: z.coerce.number().finite().min(0).optional().describe("Optional updated fee amount"),
  tradeDate: dateStringSchema.optional().describe("Optional updated trade date YYYY-MM-DD"),
  notes: z.string().trim().max(500).optional().describe("Optional note"),
});

function buildCryptoTradeUpdateCard(
  args: z.infer<typeof cryptoTradeUpdateSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const strings = pockyStrings[entities.language];
  let grossAmount = args.grossAmount;
  let pricePerUnit = args.pricePerUnit;
  if (grossAmount === undefined && pricePerUnit === undefined) {
    return { error: refusal({ error: "amount_or_price_required" }) };
  }
  if (grossAmount === undefined && pricePerUnit !== undefined) {
    grossAmount = pricePerUnit * args.quantity;
  } else if (pricePerUnit === undefined && grossAmount !== undefined) {
    pricePerUnit = grossAmount / args.quantity;
  }
  const gross = grossAmount as number;
  const price = pricePerUnit as number;
  return {
    card: {
      kind: "cryptoTradeUpdate",
      title: strings.cryptoTradeUpdateActionTitle,
      description: `${args.id.slice(0, 8)} ${gross}`,
      details: [
        { label: strings.editQuantity, value: String(args.quantity) },
        { label: strings.editAssetPrice, value: String(price) },
        { label: strings.editAmount, value: String(gross) },
        ...(args.feeAmount !== undefined && args.feeAmount > 0
          ? [{ label: strings.editInvestmentAssetFee, value: String(args.feeAmount) }]
          : []),
        ...(args.tradeDate ? [{ label: strings.editTradeDate, value: args.tradeDate }] : []),
      ],
      payload: {
        id: args.id,
        quantity: args.quantity,
        grossAmount: gross,
        pricePerUnit: price,
        ...(args.feeAmount !== undefined ? { feeAmount: args.feeAmount } : {}),
        ...(args.tradeDate ? { tradeDate: args.tradeDate } : {}),
        ...(args.notes !== undefined ? { notes: args.notes } : {}),
      },
    },
  };
}

const etfTradeUpdateSchema = z.object({
  id: z.string().uuid().describe("Exact UUID of the ETF trade to edit"),
  quantity: z.coerce.number().finite().positive().describe("Updated ETF unit quantity"),
  grossAmount: z.coerce.number().finite().positive().optional().describe("Updated gross trade amount"),
  pricePerUnit: z.coerce.number().finite().positive().optional().describe("Updated price per unit"),
  feeAmount: z.coerce.number().finite().min(0).optional().describe("Optional updated broker fee"),
  tradeDate: dateStringSchema.optional().describe("Optional updated trade date YYYY-MM-DD"),
  notes: z.string().trim().max(500).optional().describe("Optional note"),
});

function buildEtfTradeUpdateCard(
  args: z.infer<typeof etfTradeUpdateSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const strings = pockyStrings[entities.language];
  let pricePerUnit = args.pricePerUnit;
  if (pricePerUnit === undefined) {
    if (args.grossAmount === undefined) {
      return { error: refusal({ error: "amount_or_price_required" }) };
    }
    pricePerUnit = args.grossAmount / args.quantity;
  }
  const gross = args.grossAmount ?? pricePerUnit * args.quantity;
  return {
    card: {
      kind: "etfTradeUpdate",
      title: strings.etfTradeUpdateActionTitle,
      description: `${args.id.slice(0, 8)} ${gross}`,
      details: [
        { label: strings.editQuantity, value: String(args.quantity) },
        { label: strings.editAssetPrice, value: String(pricePerUnit) },
        { label: strings.editAmount, value: String(gross) },
        ...(args.feeAmount !== undefined && args.feeAmount > 0
          ? [{ label: strings.editInvestmentAssetFee, value: String(args.feeAmount) }]
          : []),
        ...(args.tradeDate ? [{ label: strings.editTradeDate, value: args.tradeDate }] : []),
      ],
      payload: {
        id: args.id,
        quantity: args.quantity,
        pricePerUnit,
        ...(args.feeAmount !== undefined ? { feeAmount: args.feeAmount } : {}),
        ...(args.tradeDate ? { tradeDate: args.tradeDate } : {}),
        ...(args.notes !== undefined ? { notes: args.notes } : {}),
      },
    },
  };
}

const depositRolloverSchema = z.object({
  assetName: z.string().trim().min(1).max(160).describe("Existing deposit asset name"),
  newStartDate: dateStringSchema.describe("New deposit start date YYYY-MM-DD"),
  newMaturityDate: dateStringSchema.describe("New deposit maturity date YYYY-MM-DD"),
  newInterestRate: z.coerce.number().finite().min(0).max(1000).optional().describe("Optional new annual interest rate (%)"),
  newTaxRate: z.coerce.number().finite().min(0).max(100).optional().describe("Optional new tax rate (%)"),
  grossAmount: z.coerce.number().finite().min(0).optional().describe("Optional gross interest amount when capitalizing"),
  taxAmount: z.coerce.number().finite().min(0).optional().describe("Optional tax on capitalized interest"),
  capitalizeInterest: z.boolean().optional().describe("True to roll net interest into principal"),
  date: dateStringSchema.optional().describe("Event date YYYY-MM-DD (defaults to newStartDate)"),
  notes: z.string().trim().max(500).optional().describe("Optional note"),
});

function buildDepositRolloverCard(
  args: z.infer<typeof depositRolloverSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const strings = pockyStrings[entities.language];
  const assets = entities.investmentAssets;
  if (!assets) {
    return { error: refusal({ error: "not_available", resource: "investment assets" }) };
  }
  const asset = matchUniqueRowByName(assets, (row) => [row.name, row.code, row.institution], args.assetName);
  if (!asset) {
    return {
      error: noUnique(
        "investment asset",
        args.assetName,
        assets.map((row) => ({ id: row.id, name: row.name })),
      ),
    };
  }
  if (asset.asset_class !== "deposit") {
    return {
      error: refusal({
        error: "rollover_deposit_only",
        name: asset.name,
        assetClass: asset.asset_class,
      }),
    };
  }
  if (args.newMaturityDate <= args.newStartDate) {
    return {
      error: refusal({
        error: "invalid_maturity_date",
        message:
          entities.language === "id"
            ? "Tanggal jatuh tempo baru harus setelah tanggal mulai baru."
            : "New maturity date must be after the new start date.",
      }),
    };
  }
  const currency = normalizeCurrencyCodeStrict(asset.currency) ?? DEFAULT_CURRENCY;
  const capitalize = args.capitalizeInterest === true;
  const gross = entities.money.round(args.grossAmount ?? 0, currency);
  const tax = entities.money.round(args.taxAmount ?? 0, currency);
  const eventDate = args.date ?? args.newStartDate;
  return {
    card: {
      kind: "depositRollover",
      title: strings.depositRolloverActionTitle,
      description: `${asset.name} ${args.newStartDate} -> ${args.newMaturityDate}`,
      details: [
        { label: strings.editInvestmentAssetName, value: asset.name },
        { label: strings.editRolloverStartDate, value: args.newStartDate },
        { label: strings.editRolloverMaturityDate, value: args.newMaturityDate },
        ...(args.newInterestRate !== undefined
          ? [{ label: strings.editRolloverInterestRate, value: `${args.newInterestRate}%` }]
          : []),
        ...(args.newTaxRate !== undefined
          ? [{ label: strings.editRolloverTaxRate, value: `${args.newTaxRate}%` }]
          : []),
        ...(capitalize && gross > 0
          ? [{ label: strings.editAmount, value: entities.money.format(gross, currency) }]
          : []),
        ...(capitalize && tax > 0
          ? [{ label: strings.editInvestmentAssetTax, value: entities.money.format(tax, currency) }]
          : []),
        {
          label: strings.editRolloverCapitalize,
          value: capitalize ? strings.editRolloverCapitalizeYes : strings.editRolloverCapitalizeNo,
        },
      ],
      payload: {
        assetId: asset.id,
        eventDate,
        newStartDate: args.newStartDate,
        newMaturityDate: args.newMaturityDate,
        ...(args.newInterestRate !== undefined ? { newInterestRate: args.newInterestRate } : {}),
        ...(args.newTaxRate !== undefined ? { newTaxRate: args.newTaxRate } : {}),
        ...(gross > 0 ? { grossAmount: gross } : {}),
        ...(tax > 0 ? { taxAmount: tax } : {}),
        capitalizeInterest: capitalize,
        ...(args.notes !== undefined ? { notes: args.notes } : {}),
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Tag rule proposals
// ---------------------------------------------------------------------------

const TAG_RULE_TYPE_VALUES: Record<string, "expense" | "income"> = {
  expense: "expense",
  pengeluaran: "expense",
  income: "income",
  pemasukan: "income",
};

const tagRuleCreateSchema = z.object({
  field: z
    .enum(["description", "category", "account", "type"])
    .describe('What the rule matches: "description", "category", "account" or "type".'),
  operator: z
    .enum(["contains", "equals"])
    .optional()
    .describe('Only for description: "contains" (default) or "equals".'),
  value: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .describe(
      "Text to match, or the category/account NAME (resolved to its id), or expense/income for type.",
    ),
  tags: z
    .array(z.string().trim().min(1).max(40))
    .min(1)
    .max(10)
    .describe("Tags the rule adds to matching transactions (1-10)."),
  isActive: z
    .boolean()
    .optional()
    .describe("Whether the rule starts active; defaults to true."),
});

function buildTagRuleCreateCard(
  args: z.infer<typeof tagRuleCreateSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const strings = pockyStrings[entities.language];

  let value: string;
  let valueLabel: string;
  if (args.field === "category") {
    const category = resolveCategoryByName(args.value, entities.categories);
    if (!category) return { error: noUnique("category", args.value, entities.categories) };
    value = category.id;
    valueLabel = category.name;
  } else if (args.field === "account") {
    const account = matchUniqueAccount(args.value, entities.accounts);
    if (!account) return { error: noUnique("account", args.value, entities.accounts) };
    value = account.id;
    valueLabel = account.name;
  } else if (args.field === "type") {
    const type = TAG_RULE_TYPE_VALUES[args.value.trim().toLowerCase()];
    if (!type) {
      return {
        error: refusal({
          error: "invalid_value",
          field: "type",
          accepted: ["expense", "income"],
        }),
      };
    }
    value = type;
    valueLabel = type === "income" ? strings.editTypeIncome : strings.editTypeExpense;
  } else {
    value = args.value.trim().slice(0, 200);
    valueLabel = value;
  }

  const tags: string[] = [];
  for (const raw of args.tags) {
    const tag = normalizeTag(raw);
    if (!tag) return { error: refusal({ error: "invalid_tag", tag: raw }) };
    if (!tags.includes(tag)) tags.push(tag);
  }
  if (tags.length === 0) {
    return { error: refusal({ error: "invalid_tag", tag: args.tags[0] ?? "" }) };
  }

  const fieldLabel =
    args.field === "category"
      ? strings.editTagRuleFieldCategory
      : args.field === "account"
        ? strings.editTagRuleFieldAccount
        : args.field === "type"
          ? strings.editTagRuleFieldType
          : strings.editTagRuleFieldDescription;
  const tagLabel = tags.map((tag) => `#${tag}`).join(", ");

  return {
    card: {
      kind: "tagRule",
      title: strings.tagRuleActionTitle,
      description: `${fieldLabel}: ${valueLabel} → ${tagLabel}`,
      details: [
        { label: strings.editTagRuleField, value: fieldLabel },
        { label: strings.editTagRuleValue, value: valueLabel },
        { label: strings.editTag, value: tagLabel },
      ],
      payload: {
        field: args.field,
        // The domain action only keeps an operator for description rules.
        operator: args.field === "description" ? (args.operator ?? "contains") : "equals",
        value,
        tags,
        isActive: args.isActive ?? true,
      },
    },
  };
}

const tagRuleToggleSchema = z.object({
  ruleName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe(
      "Display name of the rule: its category/account name, or the text/type value it matches.",
    ),
  isActive: z.boolean().describe("true to activate the rule, false to deactivate it."),
});

/** Human name of a tag rule: the category/account name, or the raw value. */
function tagRuleDisplayName(
  rule: ProposalTagRuleRow,
  entities: ProposalEntities,
): string {
  if (rule.field === "category") {
    return entities.categories.find((entry) => entry.id === rule.value)?.name ?? rule.value;
  }
  if (rule.field === "account") {
    return entities.accounts.find((entry) => entry.id === rule.value)?.name ?? rule.value;
  }
  return rule.value;
}

function buildTagRuleToggleCard(
  args: z.infer<typeof tagRuleToggleSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const rows = entities.tagRules;
  if (!rows) {
    return { error: refusal({ error: "not_available", resource: "tag rules" }) };
  }
  const row = matchUniqueNamedRow(args.ruleName, rows, (rule) =>
    tagRuleDisplayName(rule, entities),
  );
  if (!row)
    return {
      error: noUnique(
        "tag rule",
        args.ruleName,
        entities.tagRules?.map((rule) => ({
          id: rule.id,
          name: tagRuleDisplayName(rule, entities),
        })),
      ),
    };

  const displayName = tagRuleDisplayName(row, entities);
  if (row.is_active === args.isActive) {
    return {
      error: refusal({
        error: "state_mismatch",
        kind: "tag rule",
        name: displayName,
        isActive: row.is_active,
        requestedActive: args.isActive,
      }),
    };
  }

  const strings = pockyStrings[entities.language];
  const statusLabel = args.isActive ? strings.statusActive : strings.statusInactive;
  return {
    card: {
      kind: "tagRuleToggle",
      title: strings.tagRuleToggleActionTitle,
      description: `${displayName} - ${statusLabel}`,
      details: [
        { label: strings.editTagRuleValue, value: displayName },
        { label: strings.editStatus, value: statusLabel },
      ],
      payload: {
        targetId: row.id,
        isActive: args.isActive,
        // Bounded by the payload schema; the description keeps the full text.
        name: displayName.slice(0, 255),
        statusLabel,
      },
    },
  };
}

const tagRuleDeleteSchema = z.object({
  ruleName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe(
      "Display name of the rule: its category/account name, or the text/type value it matches.",
    ),
});

function buildTagRuleDeleteCard(
  args: z.infer<typeof tagRuleDeleteSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const rows = entities.tagRules;
  if (!rows) {
    return { error: refusal({ error: "not_available", resource: "tag rules" }) };
  }
  const row = matchUniqueNamedRow(args.ruleName, rows, (rule) =>
    tagRuleDisplayName(rule, entities),
  );
  if (!row)
    return {
      error: noUnique(
        "tag rule",
        args.ruleName,
        entities.tagRules?.map((rule) => ({
          id: rule.id,
          name: tagRuleDisplayName(rule, entities),
        })),
      ),
    };

  const displayName = tagRuleDisplayName(row, entities);
  const strings = pockyStrings[entities.language];
  const tagLabel = (row.tags ?? []).map((tag) => `#${tag}`).join(", ") || "-";
  return {
    card: {
      kind: "tagRuleDelete",
      title: strings.tagRuleDeleteActionTitle,
      description: `${displayName} → ${tagLabel}\n${strings.undoableDeleteWarning}`,
      details: [
        { label: strings.editTagRuleField, value: row.field },
        { label: strings.editTagRuleValue, value: displayName },
        { label: strings.editTag, value: tagLabel },
      ],
      payload: {
        targetId: row.id,
        // Bounded by the payload schema; the description keeps the full text.
        name: displayName.slice(0, 255),
        amountLabel: tagLabel.slice(0, 120),
        statusLabel: row.is_active ? strings.statusActive : strings.statusInactive,
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Batch 2: update proposals (account / category / goal / debt)
// ---------------------------------------------------------------------------

/** Stored numeric column -> finite number, or null when absent/unreadable. */
function storedNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Stored date column -> YYYY-MM-DD, or null. */
function storedDate(value: unknown): string | null {
  return typeof value === "string" && value.trim()
    ? value.trim().slice(0, 10)
    : null;
}

/** Localized account type label, same fallback as the deterministic builder. */
function accountTypeLabel(type: string, language: "id" | "en"): string {
  const strings = pockyStrings[language];
  switch (type) {
    case "cash":
      return strings.editAccountTypeCash;
    case "ewallet":
      return strings.editAccountTypeEwallet;
    case "credit_card":
      return strings.editAccountTypeCreditCard;
    case "investment":
      return strings.editAccountTypeInvestment;
    default:
      return strings.editAccountTypeBank;
  }
}

function noChange(kind: string, name: string): string {
  return refusal({ error: "no_change", kind, name });
}

const ACCOUNT_UPDATE_TYPES = ["bank", "cash", "ewallet", "credit_card", "investment"] as const;

const accountUpdateSchema = z
  .object({
    accountName: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .describe("Exact CURRENT name of the account to update."),
    newName: z
      .string()
      .trim()
      .min(1)
      .max(50)
      .optional()
      .describe("New account name (max 50 characters)."),
    newType: z
      .enum(ACCOUNT_UPDATE_TYPES)
      .optional()
      .describe('New account type: "bank", "cash", "ewallet", "credit_card" or "investment".'),
    newIcon: z
      .string()
      .trim()
      .max(100)
      .optional()
      .describe('New icon key, e.g. "Wallet" or "Building2".'),
  })
  .refine(
    (data) =>
      data.newName !== undefined || data.newType !== undefined || data.newIcon !== undefined,
    { message: "At least one new value is required" },
  );

function buildAccountUpdateCard(
  args: z.infer<typeof accountUpdateSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const account = matchUniqueAccount(args.accountName, entities.accounts);
  if (!account) return { error: noUnique("account", args.accountName, entities.accounts) };

  const language = entities.language;
  const strings = pockyStrings[language];
  const currentType = account.type ?? null;
  const currentIcon = account.icon ?? "";
  const nextName = args.newName ?? account.name;
  const nextType = args.newType ?? currentType;
  const nextIcon = args.newIcon ?? account.icon ?? "";

  const nameChanged = nextName !== account.name;
  const typeChanged = args.newType !== undefined && args.newType !== currentType;
  const iconChanged = args.newIcon !== undefined && args.newIcon !== currentIcon;
  if (!nameChanged && !typeChanged && !iconChanged) {
    return { error: noChange("account", account.name) };
  }

  const changes: string[] = [];
  if (nameChanged) changes.push(`${strings.editName}: ${nextName}`);
  if (typeChanged && args.newType) {
    changes.push(`${strings.editAccountType}: ${accountTypeLabel(args.newType, language)}`);
  }
  if (iconChanged) changes.push(`${strings.editIcon}: ${nextIcon || "-"}`);

  return {
    card: {
      kind: "accountUpdate",
      title: strings.accountUpdateActionTitle,
      description: `${account.name}\n${changes.join("\n")}`,
      details: [
        { label: strings.editName, value: nextName },
        {
          label: strings.editAccountType,
          value: nextType ? accountTypeLabel(nextType, language) : "-",
        },
        { label: strings.editIcon, value: nextIcon || "-" },
      ],
      payload: {
        accountId: account.id,
        ...(args.newName !== undefined ? { name: nextName } : {}),
        ...(args.newType !== undefined ? { type: args.newType } : {}),
        ...(args.newIcon !== undefined ? { icon: args.newIcon } : {}),
      },
    },
  };
}

const categoryUpdateSchema = z
  .object({
    categoryName: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .describe("Exact CURRENT name of the category to update."),
    newName: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .optional()
      .describe("New category name (max 255 characters)."),
    newIcon: z
      .string()
      .trim()
      .max(100)
      .optional()
      .describe('New icon key, e.g. "Coffee" or "Tag".'),
  })
  .refine((data) => data.newName !== undefined || data.newIcon !== undefined, {
    message: "At least one new value is required",
  });

function buildCategoryUpdateCard(
  args: z.infer<typeof categoryUpdateSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  // Same matcher as the deterministic builder: a name tie refuses, it never
  // prefers one category type.
  const category = matchUniqueNamedRow(args.categoryName, entities.categories, (row) => row.name);
  if (!category) return { error: noUnique("category", args.categoryName, entities.categories) };

  const strings = pockyStrings[entities.language];
  const currentIcon = category.icon ?? "";
  const nextName = args.newName ?? category.name;
  const nextIcon = args.newIcon ?? category.icon ?? "";

  const nameChanged = nextName !== category.name;
  const iconChanged = args.newIcon !== undefined && args.newIcon !== currentIcon;
  if (!nameChanged && !iconChanged) {
    return { error: noChange("category", category.name) };
  }

  const changes: string[] = [];
  if (nameChanged) changes.push(`${strings.editName}: ${nextName}`);
  if (iconChanged) changes.push(`${strings.editIcon}: ${nextIcon || "-"}`);

  return {
    card: {
      kind: "categoryUpdate",
      title: strings.categoryUpdateActionTitle,
      description: `${category.name}\n${changes.join("\n")}`,
      details: [
        { label: strings.editName, value: nextName },
        { label: strings.editIcon, value: nextIcon || "-" },
      ],
      payload: {
        categoryId: category.id,
        ...(args.newName !== undefined ? { name: nextName } : {}),
        ...(args.newIcon !== undefined ? { icon: args.newIcon } : {}),
      },
    },
  };
}

const goalUpdateSchema = z
  .object({
    goalName: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .describe("Exact name of the savings goal to update."),
    newName: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .optional()
      .describe("New goal name."),
    targetAmount: z.coerce
      .number()
      .finite()
      .positive()
      .optional()
      .describe("New target amount in the goal's currency."),
    targetDate: dateStringSchema.optional().describe("New deadline YYYY-MM-DD."),
  })
  .refine(
    (data) =>
      data.newName !== undefined ||
      data.targetAmount !== undefined ||
      data.targetDate !== undefined,
    { message: "At least one new value is required" },
  );

function buildGoalUpdateCard(
  args: z.infer<typeof goalUpdateSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const goals = entities.goals;
  if (!goals) {
    return { error: refusal({ error: "not_available", resource: "goals" }) };
  }
  // The deterministic update finder does not filter by status; neither does this.
  const goal = matchUniqueNamedEntity(args.goalName, goals);
  if (!goal) return { error: noUnique("goal", args.goalName, entities.goals) };

  const language = entities.language;
  const strings = pockyStrings[language];
  const currency = normalizeCurrencyCodeStrict(goal.currency) ?? DEFAULT_CURRENCY;
  const currentAmount = storedNumber(goal.targetAmount);
  const currentDate = storedDate(goal.targetDate);

  const nextName = args.newName ?? goal.name;
  const nextAmount =
    args.targetAmount !== undefined
      ? entities.money.round(args.targetAmount, currency)
      : currentAmount;
  if (args.targetAmount !== undefined && (nextAmount === null || !(nextAmount > 0))) {
    return { error: tooSmall(currency) };
  }
  const nextDate = args.targetDate ?? currentDate;

  const nameChanged = nextName !== goal.name;
  const amountChanged =
    args.targetAmount !== undefined &&
    (currentAmount === null || Math.abs((nextAmount ?? 0) - currentAmount) > 0.005);
  const dateChanged =
    args.targetDate !== undefined && (currentDate === null || nextDate !== currentDate);
  if (!nameChanged && !amountChanged && !dateChanged) {
    return { error: noChange("goal", goal.name) };
  }

  const amountLabel = nextAmount !== null ? entities.money.format(nextAmount, currency) : "-";
  const changes: string[] = [];
  if (nameChanged) changes.push(`${strings.editName}: ${nextName}`);
  if (amountChanged) changes.push(`${strings.editTarget}: ${amountLabel}`);
  if (dateChanged) changes.push(`${strings.editTargetDate}: ${nextDate ?? "-"}`);

  return {
    card: {
      kind: "goalUpdate",
      title: strings.goalUpdateActionTitle,
      description: `${goal.name}\n${changes.join("\n")}`,
      details: [
        { label: strings.editName, value: nextName },
        { label: strings.editTarget, value: amountLabel },
        { label: strings.editTargetDate, value: nextDate ?? "-" },
      ],
      payload: {
        goalId: goal.id,
        ...(args.newName !== undefined ? { name: nextName } : {}),
        ...(args.targetAmount !== undefined && nextAmount !== null
          ? { targetAmount: nextAmount }
          : {}),
        ...(args.targetDate !== undefined ? { targetDate: args.targetDate } : {}),
        // Display context for the editor's amount input (never sent to the action).
        currency,
      },
    },
  };
}

const debtUpdateSchema = z
  .object({
    debtName: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .describe("Exact counterparty name of the debt/receivable to update."),
    counterpartyName: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .optional()
      .describe("New counterparty name."),
    dueDate: dateStringSchema
      .nullable()
      .optional()
      .describe("New due date YYYY-MM-DD, or null to clear it."),
    notes: z
      .string()
      .max(500)
      .nullable()
      .optional()
      .describe("New notes, or null to clear them."),
  })
  .refine(
    (data) =>
      data.counterpartyName !== undefined ||
      data.dueDate !== undefined ||
      data.notes !== undefined,
    { message: "At least one new value is required" },
  );

function buildDebtUpdateCard(
  args: z.infer<typeof debtUpdateSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const debts = entities.debts;
  if (!debts) {
    return { error: refusal({ error: "not_available", resource: "debts" }) };
  }
  const debt = matchUniqueNamedEntity(args.debtName, debts);
  if (!debt) return { error: noUnique("debt", args.debtName, entities.debts) };

  const strings = pockyStrings[entities.language];
  const currentDue = storedDate(debt.dueDate);
  const currentNotes = debt.notes ?? null;
  const nextName = args.counterpartyName ?? debt.name;
  const nextDue = args.dueDate !== undefined ? args.dueDate : currentDue;
  const nextNotes = args.notes !== undefined ? args.notes : currentNotes;

  const nameChanged = args.counterpartyName !== undefined && nextName !== debt.name;
  const dueChanged = args.dueDate !== undefined && nextDue !== currentDue;
  const notesChanged = args.notes !== undefined && nextNotes !== currentNotes;
  if (!nameChanged && !dueChanged && !notesChanged) {
    return { error: noChange("debt", debt.name) };
  }

  const changes: string[] = [];
  if (nameChanged) changes.push(`${strings.editCounterparty}: ${nextName}`);
  if (dueChanged) changes.push(`${strings.editDate}: ${nextDue ?? "-"}`);
  if (notesChanged) changes.push(`${strings.editNotes}: ${nextNotes ?? "-"}`);

  return {
    card: {
      kind: "debtUpdate",
      title: strings.debtUpdateActionTitle,
      description: `${debt.name}\n${changes.join("\n")}`,
      details: [
        { label: strings.editCounterparty, value: nextName },
        { label: strings.editDate, value: nextDue ?? "-" },
        { label: strings.editNotes, value: nextNotes ?? "-" },
      ],
      payload: {
        debtId: debt.id,
        ...(args.counterpartyName !== undefined ? { counterpartyName: nextName } : {}),
        ...(args.dueDate !== undefined ? { dueDate: nextDue } : {}),
        ...(args.notes !== undefined ? { notes: nextNotes } : {}),
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Batch 3: tag merge/remove, pinned templates, price refresh
// ---------------------------------------------------------------------------

const tagMergeSchema = z.object({
  sourceTags: z
    .array(z.string().trim().min(1).max(40))
    .min(1)
    .max(10)
    .describe("Old tags to merge away (1-10), e.g. [\"kopi\", \"coffee\"]."),
  targetTag: z.string().trim().min(1).max(40).describe("The one tag they all become."),
});

function buildTagMergeCard(
  args: z.infer<typeof tagMergeSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const targetTag = normalizeTag(args.targetTag);
  if (!targetTag) return { error: refusal({ error: "invalid_tag", tag: args.targetTag }) };

  const sourceTags: string[] = [];
  for (const raw of args.sourceTags) {
    const tag = normalizeTag(raw);
    if (!tag) return { error: refusal({ error: "invalid_tag", tag: raw }) };
    if (tag !== targetTag && !sourceTags.includes(tag)) sourceTags.push(tag);
  }
  // Same rule as the deterministic builder: a merge needs one source that is
  // not already the target.
  if (sourceTags.length === 0) {
    return { error: refusal({ error: "no_source_tag", targetTag }) };
  }
  // With the real tag pool loaded, a merge that would change nothing is
  // refused: none of the source tags exists on any transaction.
  const pool = entities.tags;
  if (pool && pool.length > 0) {
    const known = sourceTags.filter((tag) => pool.includes(tag));
    if (known.length === 0) {
      return {
        error: refusal({
          error: "unknown_tag",
          tags: sourceTags.slice(0, RESOLUTION_NAMES_MAX),
          available: pool.slice(0, RESOLUTION_NAMES_MAX),
        }),
      };
    }
  }

  const strings = pockyStrings[entities.language];
  const sourceLabel = sourceTags.map((tag) => `#${tag}`).join(", ");
  const targetLabel = `#${targetTag}`;
  return {
    card: {
      kind: "tagMerge",
      title: strings.tagMergeActionTitle,
      description: `${sourceLabel} → ${targetLabel}`,
      details: [
        { label: strings.editTagSources, value: sourceLabel },
        { label: strings.editTagTarget, value: targetLabel },
      ],
      payload: { sourceTags, targetTag },
    },
  };
}

const tagRemoveSchema = z.object({
  tag: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .describe("The tag to remove from every transaction, e.g. \"kopi\"."),
});

function buildTagRemoveCard(
  args: z.infer<typeof tagRemoveSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const tag = normalizeTag(args.tag);
  if (!tag) return { error: refusal({ error: "invalid_tag", tag: args.tag }) };
  const strings = pockyStrings[entities.language];
  const label = `#${tag}`;
  return {
    card: {
      kind: "tagRemove",
      title: strings.tagRemoveActionTitle,
      description: label,
      details: [{ label: strings.editTag, value: label }],
      payload: { tag },
    },
  };
}

const pinnedTemplateSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .optional()
    .describe("Template name; defaults to the description or the category name."),
  accountName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe("Exact account name the template records against."),
  categoryName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe("Exact category name the template records with."),
  type: z.enum(["expense", "income"]).describe('Template type: "expense" or "income".'),
  amount: z.coerce
    .number()
    .finite()
    .positive()
    .describe("Positive amount in the account's currency."),
  description: z
    .string()
    .trim()
    .max(500)
    .optional()
    .describe("Optional note stored with the template."),
});

function buildPinnedTemplateCard(
  args: z.infer<typeof pinnedTemplateSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const account = matchUniqueAccount(args.accountName, entities.accounts);
  if (!account) return { error: noUnique("account", args.accountName, entities.accounts) };
  const category = resolveCategoryByName(args.categoryName, entities.categories);
  if (!category) return { error: noUnique("category", args.categoryName, entities.categories) };

  const currency = normalizeCurrencyCodeStrict(account.currency);
  if (!currency) {
    return { error: refusal({ error: "account_without_currency", account: account.name }) };
  }
  const amount = entities.money.round(args.amount, currency);
  if (!(amount > 0)) return { error: tooSmall(currency) };

  const description = args.description?.trim() ?? "";
  // Same derivation as the deterministic pin builder: an explicit name wins,
  // then the description, then the category.
  const name = (args.name ?? (description || category.name)).trim().slice(0, 255);
  if (!name) return { error: refusal({ error: "missing_name" }) };

  const strings = pockyStrings[entities.language];
  const amountLabel = entities.money.format(amount, currency);
  const typeLabel = args.type === "income" ? strings.editTypeIncome : strings.editTypeExpense;
  return {
    card: {
      kind: "pinnedTemplate",
      title: strings.pinnedTemplateActionTitle,
      description: `${typeLabel} ${amountLabel} - ${description || noDescription(entities.language)}`,
      details: [
        { label: strings.editAccount, value: account.name },
        { label: strings.editCategory, value: category.name },
        { label: strings.editAmount, value: amountLabel },
      ],
      payload: {
        name,
        accountId: account.id,
        categoryId: category.id,
        type: args.type,
        amount,
        currency,
        description: description || null,
      },
    },
  };
}

const pinnedTemplateDeleteSchema = z.object({
  templateName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe("Template name or words from its description."),
});

function buildPinnedTemplateDeleteCard(
  args: z.infer<typeof pinnedTemplateDeleteSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const rows = entities.pinnedTemplates;
  if (!rows) {
    return { error: refusal({ error: "not_available", resource: "pinned templates" }) };
  }
  // A template is known by its name and by the description it stores: try
  // each name position, never letting one row compete with itself.
  const row = matchUniqueRowByName(
    rows,
    (entry) => [entry.name, entry.description],
    args.templateName,
  );
  if (!row)
    return {
      error: noUnique(
        "pinned template",
        args.templateName,
        entities.pinnedTemplates?.map((template) => ({
          id: template.id,
          name: template.name ?? template.description ?? "",
        })),
      ),
    };

  const account = entities.accounts.find((entry) => entry.id === row.account_id) ?? null;
  const category = entities.categories.find((entry) => entry.id === row.category_id) ?? null;
  const currency =
    normalizeCurrencyCodeStrict(row.currency) ??
    normalizeCurrencyCodeStrict(account?.currency) ??
    DEFAULT_CURRENCY;
  const amountLabel = entities.money.format(Number(row.amount) || 0, currency);
  const strings = pockyStrings[entities.language];
  // Display-only but still bounded by the payload schema.
  const name = (row.name?.trim() || row.description?.trim() || "-").slice(0, 255);

  return {
    card: {
      kind: "pinnedTemplateDelete",
      title: strings.pinnedTemplateDeleteActionTitle,
      description: `${name} - ${amountLabel}\n${strings.undoableDeleteWarning}`,
      details: [
        { label: strings.editTemplateName, value: name },
        { label: strings.editAmount, value: amountLabel },
        { label: strings.editAccount, value: account?.name ?? "-" },
        { label: strings.editCategory, value: category?.name ?? "-" },
      ],
      payload: { targetId: row.id, name, amountLabel },
    },
  };
}

const refreshPricesSchema = z.object({
  scope: z
    .enum(["assets", "forex"])
    .describe('"assets" refreshes stock/crypto/ETF prices, "forex" refreshes exchange rates.'),
});

function buildRefreshPricesCard(
  args: z.infer<typeof refreshPricesSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const strings = pockyStrings[entities.language];
  const isForex = args.scope === "forex";
  return {
    card: {
      kind: "refreshPrices",
      title: isForex
        ? strings.refreshForexActionTitle
        : strings.refreshPricesActionTitle,
      description: isForex
        ? strings.refreshForexCardDescription
        : strings.refreshPricesCardDescription,
      details: [
        {
          label: strings.editPriceScope,
          value: isForex ? strings.editPriceScopeForex : strings.editPriceScopeAssets,
        },
      ],
      payload: { scope: args.scope },
    },
  };
}

// ---------------------------------------------------------------------------
// Batch 4: module deletes (goal, goal deposit, recurring, debt, debt payment,
// trades, transfers)
// ---------------------------------------------------------------------------

/** Factual refusal for a pool narrowed to zero or several rows. */
function noUniqueRow(kind: string, matches: number): string {
  return refusal(
    matches === 0 ? { error: "no_match", kind } : { error: "ambiguous", kind, matches },
  );
}

const goalDeleteSchema = z.object({
  goalName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe("Exact name of the savings goal to delete."),
});

function buildGoalDeleteCard(
  args: z.infer<typeof goalDeleteSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const goals = entities.goals;
  if (!goals) return { error: refusal({ error: "not_available", resource: "goals" }) };
  // The deterministic delete finder does not filter by status; neither does this.
  const goal = matchUniqueNamedEntity(args.goalName, goals);
  if (!goal) return { error: noUnique("goal", args.goalName, entities.goals) };

  const currency = normalizeCurrencyCodeStrict(goal.currency) ?? DEFAULT_CURRENCY;
  const currentLabel = entities.money.format(storedNumber(goal.currentAmount) ?? 0, currency);
  const targetLabel = entities.money.format(storedNumber(goal.targetAmount) ?? 0, currency);
  // Challenge/paused goals still draft, but the executor refuses them: the
  // card must say so instead of promising Undo.
  const restricted = goal.status === "paused" || goal.hasChallenge === true || !!goal.pausedAt;
  const strings = pockyStrings[entities.language];
  const targetDate = storedDate(goal.targetDate);
  return {
    card: {
      kind: "goalDelete",
      title: strings.goalDeleteActionTitle,
      description: `${goal.name} - ${currentLabel} / ${targetLabel}\n${
        restricted ? strings.goalDeleteRestrictedWarning : strings.undoableDeleteWarning
      }`,
      details: [
        { label: strings.editGoal, value: goal.name },
        { label: strings.editCurrentAmount, value: currentLabel },
        { label: strings.editTarget, value: targetLabel },
        { label: strings.editCurrency, value: currency },
      ],
      payload: {
        targetId: goal.id,
        name: goal.name.slice(0, 255),
        amountLabel: currentLabel.slice(0, 120),
        ...(targetDate ? { dateLabel: targetDate.slice(0, 120) } : {}),
        ...(restricted
          ? {
              statusLabel: strings.goalDeleteRestrictedStatus,
              // The executor always refuses this one: never burn an
              // auto-confirm attempt in full mode.
              autoConfirmable: false,
            }
          : {}),
      },
    },
  };
}

const goalDepositDeleteSchema = z.object({
  goalName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe("Exact name of the goal whose deposit/withdrawal is deleted."),
  amount: z.coerce
    .number()
    .finite()
    .positive()
    .optional()
    .describe("Exact deposit amount, to narrow several deposits."),
  date: dateStringSchema
    .optional()
    .describe("Exact deposit date YYYY-MM-DD, to narrow several deposits."),
});

function buildGoalDepositDeleteCard(
  args: z.infer<typeof goalDepositDeleteSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const goals = entities.goals;
  if (!goals) return { error: refusal({ error: "not_available", resource: "goals" }) };
  const deposits = entities.goalDeposits;
  if (!deposits) {
    return { error: refusal({ error: "not_available", resource: "goal deposits" }) };
  }
  const goal = matchUniqueNamedEntity(args.goalName, goals);
  if (!goal) return { error: noUnique("goal", args.goalName, entities.goals) };

  let rows = deposits.filter((row) => row.goal_id === goal.id);
  if (args.amount !== undefined) {
    rows = rows.filter((row) => Math.abs(Number(row.amount) - args.amount!) <= 0.5);
  }
  if (args.date) {
    rows = rows.filter((row) => (row.deposit_date ?? "").slice(0, 10) === args.date);
  }
  if (rows.length !== 1) return { error: noUniqueRow("goal deposit", rows.length) };
  const deposit = rows[0];

  const currency =
    normalizeCurrencyCodeStrict(deposit.currency) ??
    normalizeCurrencyCodeStrict(goal.currency) ??
    DEFAULT_CURRENCY;
  const amountLabel = entities.money.format(Number(deposit.amount) || 0, currency);
  const depositDate = (deposit.deposit_date ?? "").slice(0, 10);
  const account = entities.accounts.find((entry) => entry.id === deposit.account_id) ?? null;
  // A paused goal's deposit cannot be replayed by Undo: the card says so.
  const restricted = goal.status === "paused" || !!goal.pausedAt;
  const strings = pockyStrings[entities.language];
  const typeLabel =
    deposit.type === "withdraw"
      ? strings.goalDepositDeleteTypeWithdraw
      : strings.goalDepositDeleteTypeDeposit;
  return {
    card: {
      kind: "goalDepositDelete",
      title: strings.goalDepositDeleteActionTitle,
      description: `${typeLabel} ${goal.name} - ${amountLabel}\n${
        restricted ? strings.goalDepositDeleteRestrictedWarning : strings.undoableDeleteWarning
      }`,
      details: [
        { label: strings.editGoal, value: goal.name },
        { label: strings.editDepositType, value: typeLabel },
        { label: strings.editAmount, value: amountLabel },
        { label: strings.editDepositDate, value: depositDate },
        { label: strings.editAccount, value: account?.name ?? "-" },
      ],
      payload: {
        targetId: deposit.id,
        name: goal.name.slice(0, 255),
        amountLabel: amountLabel.slice(0, 120),
        dateLabel: depositDate,
        ...(restricted
          ? { statusLabel: strings.goalDeleteRestrictedStatus, autoConfirmable: false }
          : {}),
      },
    },
  };
}

const recurringDeleteSchema = z.object({
  recurringName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe("Exact recurring schedule name."),
  amount: z.coerce
    .number()
    .finite()
    .positive()
    .optional()
    .describe("Exact schedule amount, to narrow same-named schedules."),
  accountName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe("Account name the schedule records against, to narrow the match."),
});

function buildRecurringDeleteCard(
  args: z.infer<typeof recurringDeleteSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const rows = entities.recurring;
  if (!rows) return { error: refusal({ error: "not_available", resource: "recurring" }) };
  const row = matchUniqueNamedEntity(args.recurringName, rows);
  if (!row) return { error: noUnique("recurring schedule", args.recurringName, entities.recurring) };
  if (args.amount !== undefined && Math.abs(Number(row.amount) - args.amount) > 0.5) {
    return {
      error: refusal({
        error: "amount_mismatch",
        kind: "recurring",
        name: row.name,
        storedAmount: Number(row.amount) || 0,
        requestedAmount: args.amount,
      }),
    };
  }
  if (args.accountName) {
    const account = matchUniqueAccount(args.accountName, entities.accounts);
    if (!account) return { error: noUnique("account", args.accountName, entities.accounts) };
    if (row.account_id !== account.id) {
      return {
        error: refusal({
          error: "account_mismatch",
          kind: "recurring",
          name: row.name,
          storedAccount: entities.accounts.find((entry) => entry.id === row.account_id)?.name ?? null,
          requestedAccount: account.name,
        }),
      };
    }
  }

  const account = entities.accounts.find((entry) => entry.id === row.account_id) ?? null;
  const currency =
    normalizeCurrencyCodeStrict(row.currency ?? account?.currency) ?? DEFAULT_CURRENCY;
  const amountLabel = entities.money.format(Number(row.amount) || 0, currency);
  const strings = pockyStrings[entities.language];
  const nextDue = storedDate(row.nextDueDate);
  return {
    card: {
      kind: "recurringDelete",
      title: strings.recurringDeleteActionTitle,
      description: `${row.name} - ${amountLabel}\n${strings.undoableDeleteWarning}`,
      details: [
        { label: strings.editName, value: row.name },
        { label: strings.editAmount, value: amountLabel },
        { label: strings.editAccount, value: account?.name ?? "-" },
        { label: strings.editNextDue, value: nextDue ?? "-" },
      ],
      payload: {
        targetId: row.id,
        name: row.name.slice(0, 255),
        amountLabel: amountLabel.slice(0, 120),
        ...(nextDue ? { dateLabel: nextDue.slice(0, 120) } : {}),
      },
    },
  };
}

const DEBT_TYPE_ARG = z
  .enum(["debt", "receivable"])
  .optional()
  .describe('Optional record type: "debt" (utang) or "receivable" (piutang).');

const debtDeleteSchema = z.object({
  debtName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe("Exact counterparty name of the debt/receivable to delete."),
  type: DEBT_TYPE_ARG,
});

/** One debt named in the pool, narrowed by an optional type word. */
function resolveDebtForDelete(
  args: { debtName: string; type?: "debt" | "receivable" },
  debts: ProposalDebtRow[],
): { debt: ProposalDebtRow } | { error: string } {
  const pool = args.type ? debts.filter((row) => row.type === args.type) : debts;
  const debt = matchUniqueNamedEntity(args.debtName, pool);
  if (debt) return { debt };
  const other = args.type ? matchUniqueNamedEntity(args.debtName, debts) : null;
  if (other) {
    return {
      error: refusal({
        error: "type_mismatch",
        kind: "debt",
        name: other.name,
        type: other.type ?? null,
        requestedType: args.type,
      }),
    };
  }
  return { error: noUnique("debt", args.debtName, debts) };
}

function buildDebtDeleteCard(
  args: z.infer<typeof debtDeleteSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const debts = entities.debts;
  if (!debts) return { error: refusal({ error: "not_available", resource: "debts" }) };
  const resolved = resolveDebtForDelete(args, debts);
  if ("error" in resolved) return { error: resolved.error };
  const debt = resolved.debt;

  const currency = normalizeCurrencyCodeStrict(debt.currency) ?? DEFAULT_CURRENCY;
  const amountLabel = entities.money.format(storedNumber(debt.remainingAmount) ?? 0, currency);
  const strings = pockyStrings[entities.language];
  const typeLabel =
    debt.type === "receivable" ? strings.editDebtTypeReceivable : strings.editDebtTypeDebt;
  const dueDate = storedDate(debt.dueDate);
  return {
    card: {
      kind: "debtDelete",
      title: strings.debtDeleteActionTitle,
      description: `${debt.name} - ${amountLabel}\n${strings.undoableDeleteWarning}\n${strings.debtDeleteLedgerWarning}`,
      details: [
        { label: strings.editCounterparty, value: debt.name },
        { label: strings.editDebtType, value: typeLabel },
        { label: strings.editCurrentAmount, value: amountLabel },
        { label: strings.editCurrency, value: currency },
        ...(dueDate ? [{ label: strings.editDate, value: dueDate }] : []),
      ],
      payload: {
        targetId: debt.id,
        name: debt.name.slice(0, 255),
        amountLabel: amountLabel.slice(0, 120),
        ...(dueDate ? { dateLabel: dueDate.slice(0, 120) } : {}),
      },
    },
  };
}

const debtPaymentDeleteSchema = z.object({
  debtName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe("Exact counterparty name of the debt/receivable whose payment is deleted."),
  amount: z.coerce
    .number()
    .finite()
    .positive()
    .optional()
    .describe("Exact payment amount, to narrow several payments."),
  date: dateStringSchema
    .optional()
    .describe("Exact payment date YYYY-MM-DD, to narrow several payments."),
  type: DEBT_TYPE_ARG,
});

function buildDebtPaymentDeleteCard(
  args: z.infer<typeof debtPaymentDeleteSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const debts = entities.debts;
  if (!debts) return { error: refusal({ error: "not_available", resource: "debts" }) };
  const payments = entities.debtPayments;
  if (!payments) {
    return { error: refusal({ error: "not_available", resource: "debt payments" }) };
  }
  const resolved = resolveDebtForDelete(args, debts);
  if ("error" in resolved) return { error: resolved.error };
  const debt = resolved.debt;

  let rows = payments.filter((row) => row.debt_id === debt.id);
  if (args.amount !== undefined) {
    rows = rows.filter((row) => Math.abs(Number(row.amount) - args.amount!) <= 0.5);
  }
  if (args.date) {
    rows = rows.filter((row) => (row.payment_date ?? "").slice(0, 10) === args.date);
  }
  if (rows.length !== 1) return { error: noUniqueRow("debt payment", rows.length) };
  const payment = rows[0];

  const currency = normalizeCurrencyCodeStrict(debt.currency) ?? DEFAULT_CURRENCY;
  const amountLabel = entities.money.format(Number(payment.amount) || 0, currency);
  const paymentDate = (payment.payment_date ?? "").slice(0, 10);
  const strings = pockyStrings[entities.language];
  return {
    card: {
      kind: "debtPaymentDelete",
      title: strings.debtPaymentDeleteActionTitle,
      description: `${debt.name} - ${amountLabel}${paymentDate ? ` (${paymentDate})` : ""}\n${strings.undoableDeleteWarning}`,
      details: [
        { label: strings.editDebt, value: debt.name },
        { label: strings.editAmount, value: amountLabel },
        { label: strings.editPaymentDate, value: paymentDate || "-" },
      ],
      payload: {
        targetId: payment.id,
        name: debt.name.slice(0, 255),
        amountLabel: amountLabel.slice(0, 120),
        ...(paymentDate ? { dateLabel: paymentDate.slice(0, 120) } : {}),
      },
    },
  };
}

// --- trade sell deletes ----------------------------------------------------

/** One SELL trade reduced to what the delete card shows and matches on. */
interface SellTradeDeleteCandidate {
  id: string;
  asset: string;
  accountId: string | null;
  currency: string | null;
  amount: number;
  quantityLabel: string;
  tradeDate: string;
}

type TradeDeleteKind = "stockTradeDelete" | "cryptoTradeDelete" | "etfTradeDelete";

/** Pool resource and refusal noun per trade delete kind. */
const TRADE_DELETE_KINDS: Record<TradeDeleteKind, { resource: string; kind: string }> = {
  stockTradeDelete: { resource: "stock trades", kind: "stock trade" },
  cryptoTradeDelete: { resource: "crypto trades", kind: "crypto trade" },
  etfTradeDelete: { resource: "etf trades", kind: "etf trade" },
};

/** Localized title and detail labels of one trade delete card. */
function tradeDeleteLabels(
  kind: TradeDeleteKind,
  strings: (typeof pockyStrings)["id"],
): { title: string; assetLabel: string; quantityLabel: string } {
  switch (kind) {
    case "stockTradeDelete":
      return {
        title: strings.stockTradeDeleteActionTitle,
        assetLabel: strings.editTicker,
        quantityLabel: strings.editShares,
      };
    case "cryptoTradeDelete":
      return {
        title: strings.cryptoTradeDeleteActionTitle,
        assetLabel: strings.editCryptoSymbol,
        quantityLabel: strings.editQuantity,
      };
    case "etfTradeDelete":
      return {
        title: strings.etfTradeDeleteActionTitle,
        assetLabel: strings.editEtfTicker,
        quantityLabel: strings.editQuantity,
      };
  }
}

/**
 * Exactly one SELL trade after the asset/account/amount/date filters, or a
 * refusal. The pool only ever holds sells: a deleted buy is restorable by
 * re-creating it through the buy action, so it deliberately has no delete
 * proposal (same as the deterministic builder).
 */
function resolveSellTrade(args: {
  rows: SellTradeDeleteCandidate[] | undefined;
  kind: string;
  resource: string;
  asset: string;
  accountName?: string;
  amount?: number;
  date?: string;
  accounts: ProposalAccount[];
}): { trade: SellTradeDeleteCandidate } | { error: string } {
  if (!args.rows) return { error: refusal({ error: "not_available", resource: args.resource }) };
  const asset = args.asset.trim().toUpperCase();
  let rows = args.rows.filter((row) => row.asset.trim().toUpperCase() === asset);
  if (args.accountName) {
    const account = matchUniqueAccount(args.accountName, args.accounts);
    if (!account) return { error: noUnique("account", args.accountName, args.accounts) };
    rows = rows.filter((row) => row.accountId === account.id);
  }
  if (args.amount !== undefined) {
    rows = rows.filter((row) => Math.abs(row.amount - args.amount!) <= 0.5);
  }
  if (args.date) rows = rows.filter((row) => row.tradeDate === args.date);
  if (rows.length !== 1) {
    return {
      error: refusal(
        rows.length === 0
          ? { error: "no_match", kind: args.kind, asset }
          : { error: "ambiguous", kind: args.kind, asset, matches: rows.length },
      ),
    };
  }
  return { trade: rows[0] };
}

function buildTradeDeleteCard(args: {
  kind: TradeDeleteKind;
  trade: SellTradeDeleteCandidate;
  entities: ProposalEntities;
}): PockyActionCard {
  const strings = pockyStrings[args.entities.language];
  const labels = tradeDeleteLabels(args.kind, strings);
  const account =
    args.entities.accounts.find((entry) => entry.id === args.trade.accountId) ?? null;
  const currency =
    normalizeCurrencyCodeStrict(args.trade.currency ?? account?.currency) ?? DEFAULT_CURRENCY;
  const amountLabel = args.entities.money.format(args.trade.amount, currency);
  return {
    kind: args.kind,
    title: labels.title,
    description: `${args.trade.asset} - ${amountLabel} (${args.trade.tradeDate})\n${strings.undoableDeleteWarning}`,
    details: [
      { label: labels.assetLabel, value: args.trade.asset },
      { label: labels.quantityLabel, value: args.trade.quantityLabel },
      { label: strings.editAmount, value: amountLabel },
      ...(account ? [{ label: strings.editAccount, value: account.name }] : []),
      { label: strings.editTradeDate, value: args.trade.tradeDate },
    ],
    payload: {
      targetId: args.trade.id,
      name: `${args.trade.asset} - ${amountLabel}`.slice(0, 255),
      amountLabel: amountLabel.slice(0, 120),
      dateLabel: args.trade.tradeDate.slice(0, 120),
    },
  };
}

const stockTradeDeleteSchema = z.object({
  ticker: z.string().trim().min(1).max(20).describe('Stock code of the SELL trade, e.g. "BBCA".'),
  accountName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe("Optional investment account name, to narrow the match."),
  amount: z.coerce
    .number()
    .finite()
    .positive()
    .optional()
    .describe("Exact sale value, to narrow several sells of the same ticker."),
  date: dateStringSchema
    .optional()
    .describe("Exact trade date YYYY-MM-DD, to narrow several sells of the same ticker."),
});

function buildStockTradeDeleteCard(
  args: z.infer<typeof stockTradeDeleteSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const strings = pockyStrings[entities.language];
  const rows = entities.stockTrades?.map((row) => ({
    id: row.id,
    asset: row.ticker,
    accountId: row.account_id,
    currency: row.currency,
    amount: Number(row.net_amount) || 0,
    quantityLabel: `${Number(row.shares) || 0} (${Number(row.lots) || 0} ${strings.editLots})`,
    tradeDate: row.trade_date,
  }));
  const resolved = resolveSellTrade({
    rows,
    kind: TRADE_DELETE_KINDS.stockTradeDelete.kind,
    resource: TRADE_DELETE_KINDS.stockTradeDelete.resource,
    asset: args.ticker,
    ...(args.accountName ? { accountName: args.accountName } : {}),
    ...(args.amount !== undefined ? { amount: args.amount } : {}),
    ...(args.date ? { date: args.date } : {}),
    accounts: entities.accounts,
  });
  if ("error" in resolved) return { error: resolved.error };
  return {
    card: buildTradeDeleteCard({ kind: "stockTradeDelete", trade: resolved.trade, entities }),
  };
}

const cryptoTradeDeleteSchema = z.object({
  symbol: z
    .string()
    .trim()
    .min(1)
    .max(20)
    .describe('Crypto symbol of the SELL trade, e.g. "BTC".'),
  accountName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe("Optional investment account name, to narrow the match."),
  amount: z.coerce
    .number()
    .finite()
    .positive()
    .optional()
    .describe("Exact sale value, to narrow several sells of the same symbol."),
  date: dateStringSchema
    .optional()
    .describe("Exact trade date YYYY-MM-DD, to narrow several sells of the same symbol."),
});

function buildCryptoTradeDeleteCard(
  args: z.infer<typeof cryptoTradeDeleteSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const rows = entities.cryptoTrades?.map((row) => ({
    id: row.id,
    asset: row.symbol,
    accountId: row.account_id,
    currency: row.currency,
    amount: Number(row.gross_amount) || 0,
    quantityLabel: String(Number(row.quantity) || 0),
    tradeDate: row.trade_date,
  }));
  const resolved = resolveSellTrade({
    rows,
    kind: TRADE_DELETE_KINDS.cryptoTradeDelete.kind,
    resource: TRADE_DELETE_KINDS.cryptoTradeDelete.resource,
    asset: args.symbol,
    ...(args.accountName ? { accountName: args.accountName } : {}),
    ...(args.amount !== undefined ? { amount: args.amount } : {}),
    ...(args.date ? { date: args.date } : {}),
    accounts: entities.accounts,
  });
  if ("error" in resolved) return { error: resolved.error };
  return {
    card: buildTradeDeleteCard({ kind: "cryptoTradeDelete", trade: resolved.trade, entities }),
  };
}

const etfTradeDeleteSchema = z.object({
  ticker: z.string().trim().min(1).max(20).describe('ETF ticker of the SELL trade, e.g. "VOO".'),
  accountName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe("Optional investment account name, to narrow the match."),
  amount: z.coerce
    .number()
    .finite()
    .positive()
    .optional()
    .describe("Exact sale value, to narrow several sells of the same ticker."),
  date: dateStringSchema
    .optional()
    .describe("Exact trade date YYYY-MM-DD, to narrow several sells of the same ticker."),
});

function buildEtfTradeDeleteCard(
  args: z.infer<typeof etfTradeDeleteSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const rows = entities.etfTrades?.map((row) => ({
    id: row.id,
    asset: row.ticker,
    accountId: row.account_id,
    currency: row.currency,
    amount: Number(row.gross_amount) || 0,
    quantityLabel: String(Number(row.quantity) || 0),
    tradeDate: row.trade_date,
  }));
  const resolved = resolveSellTrade({
    rows,
    kind: TRADE_DELETE_KINDS.etfTradeDelete.kind,
    resource: TRADE_DELETE_KINDS.etfTradeDelete.resource,
    asset: args.ticker,
    ...(args.accountName ? { accountName: args.accountName } : {}),
    ...(args.amount !== undefined ? { amount: args.amount } : {}),
    ...(args.date ? { date: args.date } : {}),
    accounts: entities.accounts,
  });
  if ("error" in resolved) return { error: resolved.error };
  return {
    card: buildTradeDeleteCard({ kind: "etfTradeDelete", trade: resolved.trade, entities }),
  };
}

// --- transfer deletes ------------------------------------------------------

const transferDeleteSchema = z.object({
  fromAccountName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe("Source account name, when the user names it."),
  toAccountName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe("Destination account name, when the user names it."),
  amount: z.coerce
    .number()
    .finite()
    .positive()
    .optional()
    .describe("Exact transfer amount, to narrow the match."),
  description: z
    .string()
    .trim()
    .max(120)
    .optional()
    .describe("Words from the transfer description, to narrow the match."),
  date: dateStringSchema
    .optional()
    .describe("Exact transfer date YYYY-MM-DD, to narrow the match."),
});

/**
 * Exactly one recent transfer matching the amount, the named accounts, the
 * description words and the date; an identifying signal is required so a bare
 * delete never picks an arbitrary row (same rule as the deterministic finder).
 */
function resolveTransferTarget(args: {
  rows: ProposalTransferRow[] | undefined;
  tool: string;
  fromAccountName?: string;
  toAccountName?: string;
  amount?: number;
  description?: string;
  date?: string;
  accounts: ProposalAccount[];
  investmentOnly: boolean;
}): { row: ProposalTransferRow } | { error: string } {
  if (!args.rows) return { error: refusal({ error: "not_available", resource: "transfers" }) };
  if (
    args.amount === undefined &&
    !args.fromAccountName &&
    !args.toAccountName &&
    !args.description?.trim()
  ) {
    return { error: refusal({ error: "missing_target", tool: args.tool }) };
  }

  let from: ProposalAccount | null = null;
  if (args.fromAccountName) {
    from = matchUniqueAccount(args.fromAccountName, args.accounts);
    if (!from) return { error: noUnique("account", args.fromAccountName, args.accounts) };
  }
  let to: ProposalAccount | null = null;
  if (args.toAccountName) {
    to = matchUniqueAccount(args.toAccountName, args.accounts);
    if (!to) return { error: noUnique("account", args.toAccountName, args.accounts) };
  }

  const investmentIds = new Set(
    args.accounts.filter((entry) => entry.type === "investment").map((entry) => entry.id),
  );
  const query = args.description ? normalizePockyText(args.description) : "";
  const rows = args.rows.filter((row) => {
    if (
      args.investmentOnly &&
      !investmentIds.has(row.from_account_id) &&
      !investmentIds.has(row.to_account_id)
    ) {
      return false;
    }
    if (from && row.from_account_id !== from.id) return false;
    if (to && row.to_account_id !== to.id) return false;
    if (args.amount !== undefined && Math.abs(Number(row.amount) - args.amount) > 0.5) return false;
    if (query && !normalizePockyText(row.description ?? "").includes(query)) return false;
    if (args.date && row.transfer_date !== args.date) return false;
    return true;
  });
  if (rows.length !== 1) {
    return { error: noUniqueRow(args.investmentOnly ? "investment transfer" : "transfer", rows.length) };
  }
  return { row: rows[0] };
}

function buildTransferDeleteProposalCard(args: {
  kind: "transferDelete" | "investmentCashTransferDelete";
  row: ProposalTransferRow;
  entities: ProposalEntities;
}): PockyActionCard {
  const strings = pockyStrings[args.entities.language];
  const from = args.entities.accounts.find((entry) => entry.id === args.row.from_account_id) ?? null;
  const to = args.entities.accounts.find((entry) => entry.id === args.row.to_account_id) ?? null;
  const currency =
    normalizeCurrencyCodeStrict(args.row.from_currency ?? from?.currency) ?? DEFAULT_CURRENCY;
  const amountLabel = args.entities.money.format(Number(args.row.amount) || 0, currency);
  const dateLabel = args.row.transfer_date;
  const name = `${from?.name ?? "-"} → ${to?.name ?? "-"}`.slice(0, 255);
  const description = args.row.description?.trim();
  return {
    kind: args.kind,
    title:
      args.kind === "transferDelete"
        ? strings.transferDeleteActionTitle
        : strings.investmentCashTransferDeleteActionTitle,
    description: `${name} ${amountLabel}${description ? ` - ${description}` : ""}\n${strings.undoableDeleteWarning}`,
    details: [
      { label: strings.editFromAccount, value: from?.name ?? "-" },
      { label: strings.editToAccount, value: to?.name ?? "-" },
      { label: strings.editAmount, value: amountLabel },
      { label: strings.editDate, value: dateLabel },
    ],
    payload: { targetId: args.row.id, name, amountLabel, dateLabel },
  };
}

function buildTransferDeleteCard(
  args: z.infer<typeof transferDeleteSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const resolved = resolveTransferTarget({
    rows: entities.transfers,
    tool: "proposeTransferDelete",
    ...(args.fromAccountName ? { fromAccountName: args.fromAccountName } : {}),
    ...(args.toAccountName ? { toAccountName: args.toAccountName } : {}),
    ...(args.amount !== undefined ? { amount: args.amount } : {}),
    ...(args.description ? { description: args.description } : {}),
    ...(args.date ? { date: args.date } : {}),
    accounts: entities.accounts,
    investmentOnly: false,
  });
  if ("error" in resolved) return { error: resolved.error };
  return {
    card: buildTransferDeleteProposalCard({
      kind: "transferDelete",
      row: resolved.row,
      entities,
    }),
  };
}

function buildInvestmentCashTransferDeleteCard(
  args: z.infer<typeof transferDeleteSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const resolved = resolveTransferTarget({
    rows: entities.transfers,
    tool: "proposeInvestmentCashTransferDelete",
    ...(args.fromAccountName ? { fromAccountName: args.fromAccountName } : {}),
    ...(args.toAccountName ? { toAccountName: args.toAccountName } : {}),
    ...(args.amount !== undefined ? { amount: args.amount } : {}),
    ...(args.description ? { description: args.description } : {}),
    ...(args.date ? { date: args.date } : {}),
    accounts: entities.accounts,
    investmentOnly: true,
  });
  if ("error" in resolved) return { error: resolved.error };
  return {
    card: buildTransferDeleteProposalCard({
      kind: "investmentCashTransferDelete",
      row: resolved.row,
      entities,
    }),
  };
}

// ---------------------------------------------------------------------------
// Batch 5: module creates (budget, goal, recurring, account, debt, category)
// ---------------------------------------------------------------------------

/** `date` + N months, clamping the day to the target month's last day (builder parity). */
function addMonthsClampedToDate(date: string, months: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const zeroBased = month - 1 + months;
  const targetYear = year + Math.floor(zeroBased / 12);
  const targetMonth = ((zeroBased % 12) + 12) % 12;
  const daysInMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return `${targetYear}-${String(targetMonth + 1).padStart(2, "0")}-${String(
    Math.min(day, daysInMonth),
  ).padStart(2, "0")}`;
}

/** Localized recurring-frequency label (same fallback as the builder). */
function recurringFrequencyLabel(frequency: string, language: "id" | "en"): string {
  const strings = pockyStrings[language];
  switch (frequency) {
    case "daily":
      return strings.editFrequencyDaily;
    case "weekly":
      return strings.editFrequencyWeekly;
    case "yearly":
      return strings.editFrequencyYearly;
    default:
      return strings.editFrequencyMonthly;
  }
}

const budgetSchema = z.object({
  categoryName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe('Exact category name the budget is for, e.g. "Makan".'),
  amount: z.coerce
    .number()
    .finite()
    .positive()
    .describe("Positive budget amount."),
  currency: currencyCodeSchema
    .optional()
    .describe("Optional ISO currency code; otherwise the named account's currency."),
  period: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}(?:-\d{2})?$/, "Use YYYY-MM or YYYY-MM-DD")
    .optional()
    .describe(
      "Optional budget period as YYYY-MM (or YYYY-MM-DD, only the month is used); defaults to this month.",
    ),
  accountName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe(
      "Account name whose currency the budget uses; it does not create a per-account budget.",
    ),
});

function buildBudgetCard(
  args: z.infer<typeof budgetSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const category = resolveCategoryByName(args.categoryName, entities.categories);
  if (!category) return { error: noUnique("category", args.categoryName, entities.categories) };

  let currency: string | undefined = args.currency;
  if (!currency && args.accountName) {
    const account = matchUniqueAccount(args.accountName, entities.accounts);
    if (!account) return { error: noUnique("account", args.accountName, entities.accounts) };
    currency = normalizeCurrencyCodeStrict(account.currency) ?? undefined;
  }
  if (!currency && entities.budgets) {
    // Same rule as the deterministic builder: the category's budgets already
    // use exactly one currency, so reuse it instead of guessing.
    const currencies = new Set<string>();
    for (const row of entities.budgets) {
      if (row.category_id !== category.id) continue;
      const code = normalizeCurrencyCodeStrict(row.currency);
      if (code) currencies.add(code);
    }
    if (currencies.size === 1) currency = [...currencies][0];
  }

  const displayCurrency = currency ?? DEFAULT_CURRENCY;
  const amount = entities.money.round(args.amount, displayCurrency);
  if (!(amount > 0)) return { error: tooSmall(displayCurrency) };

  // Budget periods are months: a full date keeps only its month, like the
  // deterministic builder's first-of-month period.
  const periodStartDate = args.period
    ? `${args.period.slice(0, 7)}-01`
    : `${entities.today.slice(0, 7)}-01`;
  const formatted = entities.money.format(amount, displayCurrency);
  const strings = pockyStrings[entities.language];
  return {
    card: {
      kind: "budget",
      title: strings.budgetActionTitle,
      description: `${category.name} ${formatted}`,
      details: [
        { label: strings.editCategory, value: category.name },
        { label: strings.editAmount, value: formatted },
        { label: strings.editPeriod, value: periodStartDate },
      ],
      payload: {
        categoryId: category.id,
        amount,
        periodStartDate,
        ...(currency ? { currency } : {}),
      },
    },
  };
}

const goalSchema = z.object({
  name: z.string().trim().min(1).max(255).describe('Goal name, e.g. "Motor".'),
  targetAmount: z.coerce
    .number()
    .finite()
    .positive()
    .describe("Positive target amount in the goal's currency."),
  currency: currencyCodeSchema
    .optional()
    .describe("Optional ISO currency code; defaults to the user's preferred currency."),
  targetDate: dateStringSchema
    .optional()
    .describe("Optional deadline YYYY-MM-DD; defaults to three months from today."),
  notes: z
    .string()
    .trim()
    .max(500)
    .optional()
    .describe("Optional notes stored with the goal."),
});

function buildGoalCard(
  args: z.infer<typeof goalSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const currency = args.currency ?? entities.preferredCurrency ?? DEFAULT_CURRENCY;
  const targetAmount = entities.money.round(args.targetAmount, currency);
  if (!(targetAmount > 0)) return { error: tooSmall(currency) };
  // Same default deadline as the deterministic builder.
  const targetDate = args.targetDate ?? addMonthsClampedToDate(entities.today, 3);
  const formatted = entities.money.format(targetAmount, currency);
  const strings = pockyStrings[entities.language];
  return {
    card: {
      kind: "goal",
      title: strings.goalActionTitle,
      description: `${args.name} ${formatted}`,
      details: [
        { label: strings.editName, value: args.name },
        { label: strings.editTarget, value: formatted },
        { label: strings.editTargetDate, value: targetDate },
      ],
      payload: {
        name: args.name,
        targetAmount,
        currency,
        targetDate,
        notes: args.notes?.trim() || null,
      },
    },
  };
}

const recurringSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .describe('Schedule name, e.g. "Netflix".'),
  amount: z.coerce.number().finite().positive().describe("Positive amount per occurrence."),
  accountName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe("Exact account name the schedule records against; its currency is used."),
  categoryName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe("Optional category name (default: no category)."),
  type: z.enum(["expense", "income"]).optional().describe('"expense" (default) or "income".'),
  frequency: z
    .enum(["daily", "weekly", "monthly", "yearly"])
    .optional()
    .describe('"daily", "weekly", "monthly" (default) or "yearly".'),
  intervalCount: z.coerce
    .number()
    .int()
    .min(1)
    .optional()
    .describe("Repeat every N periods; defaults to 1."),
  startDate: dateStringSchema
    .optional()
    .describe("Optional first date YYYY-MM-DD; defaults to today."),
  nextDueDate: dateStringSchema
    .optional()
    .describe("Optional next due date; defaults to startDate."),
  endDate: dateStringSchema.optional().describe("Optional end date YYYY-MM-DD."),
  isActive: z.boolean().optional().describe("Whether it starts active; defaults to true."),
  autoProcess: z
    .boolean()
    .optional()
    .describe("Whether occurrences post automatically; defaults to false."),
  notes: z.string().trim().max(500).optional().describe("Optional notes."),
});

function buildRecurringCard(
  args: z.infer<typeof recurringSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const account = matchUniqueAccount(args.accountName, entities.accounts);
  if (!account) return { error: noUnique("account", args.accountName, entities.accounts) };
  const currency = normalizeCurrencyCodeStrict(account.currency);
  if (!currency) {
    return { error: refusal({ error: "account_without_currency", account: account.name }) };
  }
  let category: ProposalCategory | null = null;
  if (args.categoryName) {
    category = resolveCategoryByName(args.categoryName, entities.categories);
    if (!category) return { error: noUnique("category", args.categoryName, entities.categories) };
  }
  const amount = entities.money.round(args.amount, currency);
  if (!(amount > 0)) return { error: tooSmall(currency) };

  const type = args.type ?? "expense";
  const frequency = args.frequency ?? "monthly";
  const startDate = args.startDate ?? entities.today;
  const nextDueDate = args.nextDueDate ?? startDate;
  const amountLabel = entities.money.format(amount, currency);
  const strings = pockyStrings[entities.language];
  return {
    card: {
      kind: "recurring",
      title: strings.recurringActionTitle,
      description: `${args.name} ${amountLabel}`,
      details: [
        { label: strings.editName, value: args.name },
        { label: strings.editAccount, value: account.name },
        { label: strings.editAmount, value: amountLabel },
        { label: strings.editFrequency, value: recurringFrequencyLabel(frequency, entities.language) },
        { label: strings.editNextDue, value: nextDueDate },
      ],
      payload: {
        name: args.name,
        type,
        amount,
        currency,
        accountId: account.id,
        categoryId: category?.id ?? null,
        frequency,
        intervalCount: args.intervalCount ?? 1,
        startDate,
        nextDueDate,
        endDate: args.endDate ?? null,
        isActive: args.isActive ?? true,
        autoProcess: args.autoProcess ?? false,
        notes: args.notes?.trim() || null,
      },
    },
  };
}

const ACCOUNT_TYPES = ["bank", "cash", "ewallet", "credit_card", "investment"] as const;

const accountSchema = z.object({
  name: z.string().trim().min(1).max(120).describe('New account name, e.g. "BCA Utama".'),
  type: z
    .enum(ACCOUNT_TYPES)
    .describe('Account type: "bank", "cash", "ewallet", "credit_card" or "investment".'),
  currency: currencyCodeSchema
    .optional()
    .describe("Optional ISO currency code; defaults to IDR."),
  initialBalance: z.coerce
    .number()
    .finite()
    .min(0)
    .optional()
    .describe("Optional opening balance (>= 0); defaults to 0."),
});

function buildAccountCard(
  args: z.infer<typeof accountSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const currency = args.currency ?? DEFAULT_CURRENCY;
  const initialBalance = entities.money.round(args.initialBalance ?? 0, currency);
  if (!(initialBalance >= 0)) return { error: tooSmall(currency) };
  const balanceLabel = entities.money.format(initialBalance, currency);
  const strings = pockyStrings[entities.language];
  return {
    card: {
      kind: "account",
      title: strings.accountActionTitle,
      description: `${args.name} ${balanceLabel}`,
      details: [
        { label: strings.editName, value: args.name },
        { label: strings.editAccountType, value: accountTypeLabel(args.type, entities.language) },
        { label: strings.editCurrency, value: currency },
        { label: strings.editInitialBalance, value: balanceLabel },
      ],
      payload: { name: args.name, type: args.type, currency, initialBalance },
    },
  };
}

const debtSchema = z.object({
  counterpartyName: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .describe('Counterparty name, e.g. "Budi" or "Kartu Kredit".'),
  initialAmount: z.coerce
    .number()
    .finite()
    .positive()
    .describe("Positive initial amount in the record's currency."),
  type: z
    .enum(["debt", "receivable"])
    .optional()
    .describe('"debt" (utang, default) or "receivable" (piutang).'),
  currency: currencyCodeSchema
    .optional()
    .describe("Optional ISO currency code; defaults to IDR."),
  dueDate: dateStringSchema
    .nullable()
    .optional()
    .describe("Optional due date YYYY-MM-DD, or null."),
  notes: z.string().max(500).nullable().optional().describe("Optional notes, or null."),
});

function buildDebtCard(
  args: z.infer<typeof debtSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const type = args.type ?? "debt";
  const currency = args.currency ?? DEFAULT_CURRENCY;
  const initialAmount = entities.money.round(args.initialAmount, currency);
  if (!(initialAmount > 0)) return { error: tooSmall(currency) };
  const amountLabel = entities.money.format(initialAmount, currency);
  const strings = pockyStrings[entities.language];
  const typeLabel =
    type === "receivable" ? strings.editDebtTypeReceivable : strings.editDebtTypeDebt;
  return {
    card: {
      kind: "debt",
      title: strings.debtActionTitle,
      description: `${args.counterpartyName} ${amountLabel}`,
      details: [
        { label: strings.editDebtType, value: typeLabel },
        { label: strings.editCounterparty, value: args.counterpartyName },
        { label: strings.editAmount, value: amountLabel },
        { label: strings.editCurrency, value: currency },
      ],
      payload: {
        type,
        counterpartyName: args.counterpartyName,
        initialAmount,
        currency,
        dueDate: args.dueDate ?? null,
        notes: args.notes ?? null,
      },
    },
  };
}

const categorySchema = z.object({
  name: z.string().trim().min(1).max(255).describe('New category name, e.g. "Kopi".'),
  type: z
    .enum(["expense", "income"])
    .optional()
    .describe('"expense" (default) or "income".'),
  icon: z
    .string()
    .trim()
    .max(100)
    .optional()
    .describe('Optional icon key, e.g. "Coffee"; defaults to "Tag".'),
});

function buildCategoryCard(
  args: z.infer<typeof categorySchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const type = args.type ?? "expense";
  const rawIcon = args.icon?.trim() || "Tag";
  // Same cosmetic normalization as the deterministic builder.
  const icon = rawIcon.charAt(0).toUpperCase() + rawIcon.slice(1);
  const typeLabel = type === "income" ? pockyStrings[entities.language].editTypeIncome : pockyStrings[entities.language].editTypeExpense;
  const strings = pockyStrings[entities.language];
  return {
    card: {
      kind: "category",
      title: strings.categoryActionTitle,
      description: `${args.name} - ${typeLabel}`,
      details: [
        { label: strings.editName, value: args.name },
        { label: strings.editCategoryType, value: typeLabel },
        { label: strings.editIcon, value: icon },
      ],
      payload: { name: args.name, type, icon },
    },
  };
}

// ---------------------------------------------------------------------------
// Batch 6: generic dispatcher for rare kinds
// ---------------------------------------------------------------------------

/**
 * Kinds the generic `propose_action` may build: exactly the kinds the manifest
 * marks `generic`. A specific kind is refused (the model already has its tool)
 * and a builder-only kind is refused with the documented reason in the
 * manifest, so the generic tool can never become a backdoor around a missing
 * proposal.
 */
const GENERIC_PROPOSAL_KINDS = ["investmentCashTransfer"] as const;
type GenericProposalKind = (typeof GENERIC_PROPOSAL_KINDS)[number];

const genericInvestmentCashTransferSchema = z.object({
  fromAccountName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe("Exact name of the cash account the money leaves."),
  toAccountName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe("Exact name of the active investment (RDN) account receiving it."),
  amount: z.coerce
    .number()
    .finite()
    .positive()
    .describe("Positive top-up amount in the shared account currency."),
  description: z
    .string()
    .trim()
    .max(255)
    .optional()
    .describe("Optional note stored with the transfer."),
  date: dateStringSchema
    .optional()
    .describe("Optional transfer date YYYY-MM-DD; defaults to today."),
});

const GENERIC_PROPOSAL_SCHEMAS: Record<GenericProposalKind, z.ZodType> = {
  investmentCashTransfer: genericInvestmentCashTransferSchema,
};

const proposeActionSchema = z.object({
  kind: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .describe(
      'Action kind from the manifest, e.g. "investmentCashTransfer". Only kinds without a specific propose tool are accepted.',
    ),
  args: z
    .record(z.string(), z.unknown())
    .describe("Arguments of that kind, as the tool description documents them."),
});

function buildInvestmentCashTransferProposalCard(
  args: z.infer<typeof genericInvestmentCashTransferSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const source = matchUniqueAccount(args.fromAccountName, entities.accounts);
  if (!source) return { error: noUnique("account", args.fromAccountName, entities.accounts) };
  const destination = matchUniqueAccount(args.toAccountName, entities.accounts);
  if (!destination) return { error: noUnique("account", args.toAccountName, entities.accounts) };
  if (source.id === destination.id) {
    return { error: refusal({ error: "same_account", account: source.name }) };
  }
  if (destination.type && destination.type !== "investment") {
    return {
      error: refusal({
        error: "not_investment_account",
        account: destination.name,
        type: destination.type,
      }),
    };
  }
  if (destination.isActive === false) {
    return { error: refusal({ error: "inactive_account", account: destination.name }) };
  }
  // "dari RDN" means the money leaves the investment account: not a top-up.
  if (source.type === "investment") {
    return { error: refusal({ error: "not_a_top_up", from: source.name }) };
  }
  const currency = normalizeCurrencyCodeStrict(source.currency);
  if (!currency) {
    return { error: refusal({ error: "account_without_currency", account: source.name }) };
  }
  const destinationCurrency = normalizeCurrencyCodeStrict(destination.currency);
  if (destinationCurrency !== currency) {
    return {
      error: refusal({
        error: "cross_currency_transfer",
        from: source.name,
        fromCurrency: currency,
        to: destination.name,
        toCurrency: destinationCurrency,
      }),
    };
  }
  const amount = entities.money.round(args.amount, currency);
  if (!(amount > 0)) return { error: tooSmall(currency) };

  const transferDate = args.date ?? entities.today;
  const strings = pockyStrings[entities.language];
  const amountLabel = entities.money.format(amount, currency);
  return {
    card: {
      kind: "investmentCashTransfer",
      title: strings.investmentCashTransferActionTitle,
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
        grossAmount: amount,
        description: args.description?.trim() || strings.investmentCashTransferActionTitle,
        transferDate,
      },
    },
  };
}

function buildGenericProposalCard(
  args: z.infer<typeof proposeActionSchema>,
  entities: ProposalEntities,
): ProposalBuildResult {
  const entry = actionManifestEntry(args.kind);
  if (!entry) return { error: refusal({ error: "unknown_kind", kind: args.kind }) };
  if (entry.proposal === "builder-only") {
    return {
      error: refusal({ error: "kind_is_builder_only", kind: entry.kind, reason: entry.reason ?? null }),
    };
  }
  if (entry.proposal === "specific") {
    return { error: refusal({ error: "kind_is_specific", kind: entry.kind }) };
  }
  if (!(GENERIC_PROPOSAL_KINDS as readonly string[]).includes(entry.kind)) {
    return { error: refusal({ error: "kind_not_supported", kind: entry.kind }) };
  }
  const schema = GENERIC_PROPOSAL_SCHEMAS[entry.kind as GenericProposalKind];
  if (!schema) return { error: refusal({ error: "kind_not_supported", kind: entry.kind }) };

  const parsed = schema.safeParse(args.args ?? {});
  if (!parsed.success) {
    return {
      error: refusal({
        error: "invalid_args",
        kind: entry.kind,
        issues: parsed.error.issues.slice(0, 5).map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      }),
    };
  }

  const built = buildInvestmentCashTransferProposalCard(
    parsed.data as z.infer<typeof genericInvestmentCashTransferSchema>,
    entities,
  );
  if ("error" in built) return built;
  // Harness check: the built payload must pass the same schema the confirm
  // path validates, so the generic dispatcher can never drift from it.
  const confirm = POCKY_CARD_PAYLOAD_SCHEMAS[built.card.kind].safeParse(built.card.payload);
  if (!confirm.success) {
    return { error: refusal({ error: "invalid_payload", kind: built.card.kind }) };
  }
  return built;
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
      "Prepare a pending draft card for a new transaction (expense or income). Pass the account and category by NAME, the amount and optional date/description. Nothing is saved until the user confirms. Not for transfers between the user's own accounts (proposeTransfer), debt/receivable payments (proposeDebtPayment) or savings-goal deposits (proposeGoalDeposit). If a name matches no single account or category, ask the user which one they mean instead of guessing.",
    params: ["accountName", "categoryName", "type", "amount", "currency?", "description?", "date?"],
    schema: transactionSchema,
    build: buildTransactionCard,
  }),
  defineProposalTool({
    name: "proposeTransfer",
    domain: "ledger",
    kind: "transfer",
    description:
      "Prepare a pending draft card for a transfer between two of the user's OWN accounts, in the same currency. Pass both accounts by NAME and the amount. Nothing is saved until the user confirms. Only for moving money between own accounts: not for paying other people or merchants, debt payments (proposeDebtPayment), goal deposits (proposeGoalDeposit) or ordinary expenses (proposeTransaction). If an account name is ambiguous, ask the user which one they mean.",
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
      "Prepare a pending draft card to delete ONE recent transaction. Match it by description words, amount, account/category NAME or date; an ambiguous match is refused. Nothing is deleted until the user confirms. Only when the user explicitly asked to delete: never to create or edit (proposeTransaction, proposeTransactionUpdate). If several rows match, ask the user for the amount, account or date to narrow it down.",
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
      "Prepare a pending draft card to delete ONE budget row. Pass the category by NAME, optionally the amount, period (YYYY-MM or YYYY-MM-DD) or account. accountName only narrows by that account's currency; it does not select a per-account budget. An ambiguous match is refused. Nothing is deleted until the user confirms. Only when the user explicitly asked to delete a budget: never to create or change one. If several rows match, ask the user for the amount or period.",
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
      "Prepare a pending draft card that changes ONE recent transaction. Match it by description words, current amount, account/category NAME or current date; pass newAmount, newDescription, newCategoryName or newDate for the change. An ambiguous match is refused. Nothing is saved until the user confirms. Only when the user asked to change an existing transaction: never to create (proposeTransaction) or delete (proposeTransactionDelete) one. If no single transaction matches, ask the user for the description, amount, account, category or date.",
    params: [
      "query?",
      "amount?",
      "accountName?",
      "categoryName?",
      "date?",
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
      "Prepare a pending draft card to deposit money into ONE open savings goal. Pass the goal by NAME, the amount, and optionally the funding account NAME and date. Nothing is saved until the user confirms. Not for ordinary expenses (proposeTransaction), transfers (proposeTransfer) or debt payments (proposeDebtPayment). If the goal name is ambiguous or the goal is closed, tell the user and ask for an active goal.",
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
      "Prepare a pending draft card to pause (or resume with action=resume) ONE recurring schedule. Pass the schedule by NAME. An ambiguous match is refused. Nothing is saved until the user confirms. Only for an existing schedule: never to create or delete one. If it is already in the requested state, ask the user what they want instead.",
    params: ["recurringName", "action?"],
    schema: recurringPauseSchema,
    build: buildRecurringPauseCard,
  }),
  defineProposalTool({
    name: "proposeDebtPayment",
    domain: "planning",
    kind: "debtPayment",
    description:
      "Prepare a pending draft card to pay ONE active debt or receivable. Pass the debt by NAME, the amount, and optionally the account NAME and date. Nothing is saved until the user confirms. Only for debt/receivable payments: not for transfers between own accounts (proposeTransfer), goal deposits (proposeGoalDeposit) or ordinary expenses (proposeTransaction). If the debt name is ambiguous or inactive, ask the user which active debt they mean.",
    params: ["debtName", "amount", "accountName?", "date?"],
    schema: debtPaymentSchema,
    build: buildDebtPaymentCard,
  }),
  defineProposalTool({
    name: "proposeStockTrade",
    domain: "wealth",
    kind: "stockTrade",
    needs: ["stockHoldings"],
    description:
      "Prepare a pending draft card for a stock buy or sell. Pass the ticker, side, lots and netAmount; name the funding investment (RDN) account for a buy (defaults to the default/only one). A sell needs exactly one matching holding, optionally scoped by account, and refuses more lots than held. Nothing is saved until the user confirms. Not for crypto (proposeCryptoTrade), ETFs (proposeEtfTrade), ordinary expenses (proposeTransaction) or transfers (proposeTransfer). If the ticker or account is ambiguous, ask the user instead of guessing.",
    params: ["side", "ticker", "lots", "netAmount", "accountName?", "tradeDate?"],
    schema: stockTradeSchema,
    build: buildStockTradeCard,
  }),
  defineProposalTool({
    name: "proposeCryptoTrade",
    domain: "wealth",
    kind: "cryptoTrade",
    needs: ["cryptoHoldings"],
    description:
      "Prepare a pending draft card for a crypto buy or sell. Pass the symbol (or coin name), side, quantity and grossAmount or pricePerUnit (both must agree when both are given); name the funding investment (RDN) account for a buy. A sell needs exactly one matching holding and refuses more quantity than held. Nothing is saved until the user confirms. Not for stocks (proposeStockTrade), ETFs (proposeEtfTrade) or ordinary expenses (proposeTransaction). If the symbol or account is ambiguous, ask the user.",
    params: [
      "side",
      "symbol",
      "quantity",
      "grossAmount?",
      "pricePerUnit?",
      "accountName?",
      "tradeDate?",
    ],
    schema: cryptoTradeSchema,
    build: buildCryptoTradeCard,
  }),
  defineProposalTool({
    name: "proposeCryptoSwap",
    domain: "wealth",
    kind: "cryptoSwap",
    needs: ["cryptoHoldings"],
    description:
      "Prepare a pending draft card for a crypto-to-crypto swap in the same investment account (e.g. swap USDT to BTC). Pass sourceSymbol, destinationSymbol, sourceQuantity, destinationQuantity and quoteAmount (actual sale value of the source). Use accountName when the user names the account; otherwise the default/only investment account is used. Fee is optional (feeAssetKind none/source/destination/crypto/cash). Nothing is saved until the user confirms. Not for cash buy/sell (use proposeCryptoTrade) and not for cross-account transfers.",
    params: [
      "sourceSymbol",
      "destinationSymbol",
      "sourceQuantity",
      "destinationQuantity",
      "quoteAmount",
      "accountName?",
      "feeAssetKind?",
      "feeQuantity?",
      "feeCashAmount?",
      "tradeDate?",
      "notes?",
    ],
    schema: cryptoSwapSchema,
    build: buildCryptoSwapCard,
  }),
  defineProposalTool({
    name: "proposeCryptoSwapDelete",
    domain: "wealth",
    kind: "cryptoSwapDelete",
    needs: ["cryptoSwaps"],
    description:
      "Prepare a pending draft card to delete a crypto swap (and its linked legs). Prefer swapId; if unknown, pass sourceSymbol+destinationSymbol to resolve a unique match. Nothing is deleted until the user confirms.",
    params: ["swapId?", "sourceSymbol?", "destinationSymbol?"],
    schema: cryptoSwapDeleteSchema,
    build: buildCryptoSwapDeleteCard,
  }),
  defineProposalTool({
    name: "proposeCryptoSwapUpdate",
    domain: "wealth",
    kind: "cryptoSwapUpdate",
    needs: ["cryptoSwaps"],
    description:
      "Prepare a pending draft card to update an existing crypto swap. Prefer swapId; if unknown, pass sourceSymbol+destinationSymbol to resolve a unique match. Provide only changed fields (quantities/quote/date/notes). Nothing is saved until the user confirms.",
    params: ["swapId?", "sourceSymbol?", "destinationSymbol?", "newSourceQuantity?", "newDestinationQuantity?", "newQuoteAmount?", "newTradeDate?", "notes?"],
    schema: cryptoSwapUpdateSchema,
    build: buildCryptoSwapUpdateCard,
  }),
  defineProposalTool({
    name: "proposeEtfTrade",
    domain: "wealth",
    kind: "etfTrade",
    needs: ["etfHoldings"],
    description:
      "Prepare a pending draft card for an ETF buy or sell. Pass the ticker, side, quantity and grossAmount or pricePerUnit (both must agree when both are given); a buy needs the funding investment account, a sell uses the holding's account. A sell needs exactly one matching holding and refuses more quantity than held. Nothing is saved until the user confirms. Not for stocks (proposeStockTrade), crypto (proposeCryptoTrade) or ordinary expenses (proposeTransaction). If the ticker or account is ambiguous, ask the user.",
    params: [
      "side",
      "ticker",
      "quantity",
      "grossAmount?",
      "pricePerUnit?",
      "accountName?",
      "tradeDate?",
    ],
    schema: etfTradeSchema,
    build: buildEtfTradeCard,
  }),
  defineProposalTool({
    name: "proposeInvestmentAsset",
    domain: "wealth",
    kind: "investmentAsset",
    description:
      "Prepare a pending draft card to record a NEW generalized investment position. Class rules (follow strictly): mutual_fund=name+NAV(unitPrice)+gross/quantity (no principal/interest/payout/ARO); bond=name+principalAmount(par)+unitPrice(% of par)+maturityDate (interestRate/taxRate/payoutFrequency optional; payoutFrequency any bond frequency); deposit=name+institution+principalAmount+interestRate+maturityDate (payout at_maturity only, optional isAro; no quantity/unitPrice); gold=name+quantity(grams)+unitPrice(per gram); other=name+grossAmount (+optional currentValue). Name the funding account (bank/cash/e-wallet/investment RDN, same currency) unless skipCashImpact is true. Nothing is saved until the user confirms. Not for stocks/crypto/ETFs or for topping up an existing position (proposeInvestmentAssetEvent).",
    params: [
      "assetClass",
      "name",
      "grossAmount?",
      "quantity?",
      "unitPrice?",
      "principalAmount?",
      "interestRate?",
      "accountName?",
      "skipCashImpact?",
      "currency?",
      "code?",
      "institution?",
      "subType?",
      "feeAmount?",
      "valuationMode?",
      "currentUnitPrice?",
      "currentValue?",
      "taxRate?",
      "startDate?",
      "maturityDate?",
      "payoutFrequency?",
      "isAro?",
      "date?",
    ],
    schema: investmentAssetCreateSchema,
    build: buildInvestmentAssetCard,
  }),
  defineProposalTool({
    name: "proposeInvestmentAssetEvent",
    domain: "wealth",
    kind: "investmentAssetEvent",
    needs: ["investmentAssets"],
    description:
      "Prepare a pending draft card for an event on ONE existing generalized asset matched by assetName. Class×event matrix (reject others): mutual_fund buy/sell/income/revalue; bond buy/sell/income/revalue; deposit income/rollover only via app settle (NO generic sell, NO buy/topup, NO revalue); gold buy/sell/revalue (NO income); other buy/sell/income/revalue. buy=top-up/DCA (quantity+unitPrice or grossAmount). sell=partial/full sale with grossAmount proceeds (optional quantity/sellPercent; not deposit). income=grossAmount received (optional taxAmount; no fee). revalue=unitPrice (or currentValue for other only). feeAmount only for buy/sell; taxAmount only for income. Nothing is saved until the user confirms. Not for creating a new position (proposeInvestmentAsset) or legacy stock/crypto/ETF trades.",
    params: [
      "assetName",
      "eventType",
      "grossAmount?",
      "quantity?",
      "sellPercent?",
      "unitPrice?",
      "currentValue?",
      "feeAmount?",
      "taxAmount?",
      "accountName?",
      "skipCashImpact?",
      "date?",
    ],
    schema: investmentAssetEventSchema,
    build: buildInvestmentAssetEventCard,
  }),
  defineProposalTool({
    name: "proposeInvestmentAssetEventUpdate",
    domain: "wealth",
    kind: "investmentAssetEventUpdate",
    description:
      "Prepare a pending draft card to edit ONE existing generalized investment asset event (buy/sell/income/revalue) by exact event UUID. Nothing is updated until the user confirms.",
    params: [
      "id",
      "grossAmount",
      "quantityDelta?",
      "unitPrice?",
      "feeAmount?",
      "taxAmount?",
      "accountName?",
      "skipCashImpact?",
      "date?",
      "notes?",
    ],
    schema: investmentAssetEventUpdateSchema,
    build: buildInvestmentAssetEventUpdateCard,
  }),
  defineProposalTool({
    name: "proposeInvestmentAssetEventDelete",
    domain: "wealth",
    kind: "investmentAssetEventDelete",
    description:
      "Prepare a pending draft card to delete ONE existing generalized investment asset event by exact event UUID. Nothing is deleted until the user confirms.",
    params: ["id", "label?"],
    schema: investmentAssetEventDeleteSchema,
    build: buildInvestmentAssetEventDeleteCard,
  }),
  defineProposalTool({
    name: "proposeLegacyInvestmentIncome",
    domain: "wealth",
    kind: "legacyInvestmentIncome",
    description:
      "Prepare a pending draft card to record a dividend (stock/ETF) or staking reward (crypto) with optional feeAmount. Enter gross amount; net (gross - fee) is credited to the account. Nothing is saved until the user confirms.",
    params: [
      "assetKind",
      "symbol",
      "amount",
      "feeAmount?",
      "currency?",
      "accountName?",
      "skipCashImpact?",
      "date?",
      "notes?",
    ],
    schema: legacyInvestmentIncomeSchema,
    build: buildLegacyInvestmentIncomeCard,
  }),
  defineProposalTool({
    name: "proposeLegacyInvestmentIncomeDelete",
    domain: "wealth",
    kind: "legacyInvestmentIncomeDelete",
    description:
      "Prepare a pending draft card to delete ONE existing legacy investment income (dividend/reward) record by exact UUID. Nothing is deleted until the user confirms.",
    params: ["id", "label?"],
    schema: legacyInvestmentIncomeDeleteSchema,
    build: buildLegacyInvestmentIncomeDeleteCard,
  }),
  defineProposalTool({
    name: "proposeStockTradeUpdate",
    domain: "wealth",
    kind: "stockTradeUpdate",
    description:
      "Prepare a pending draft card to edit ONE existing stock trade by exact UUID. Nothing is updated until the user confirms.",
    params: ["id", "netAmount", "ticker?", "lots?", "tradeDate?", "notes?"],
    schema: stockTradeUpdateSchema,
    build: buildStockTradeUpdateCard,
  }),
  defineProposalTool({
    name: "proposeCryptoTradeUpdate",
    domain: "wealth",
    kind: "cryptoTradeUpdate",
    description:
      "Prepare a pending draft card to edit ONE existing crypto trade by exact UUID. Pass quantity and grossAmount or pricePerUnit. Nothing is updated until the user confirms.",
    params: ["id", "quantity", "grossAmount?", "pricePerUnit?", "feeAmount?", "tradeDate?", "notes?"],
    schema: cryptoTradeUpdateSchema,
    build: buildCryptoTradeUpdateCard,
  }),
  defineProposalTool({
    name: "proposeEtfTradeUpdate",
    domain: "wealth",
    kind: "etfTradeUpdate",
    description:
      "Prepare a pending draft card to edit ONE existing ETF trade by exact UUID. Pass quantity and grossAmount or pricePerUnit. Nothing is updated until the user confirms.",
    params: ["id", "quantity", "grossAmount?", "pricePerUnit?", "feeAmount?", "tradeDate?", "notes?"],
    schema: etfTradeUpdateSchema,
    build: buildEtfTradeUpdateCard,
  }),
  defineProposalTool({
    name: "proposeDepositRollover",
    domain: "wealth",
    kind: "depositRollover",
    needs: ["investmentAssets"],
    description:
      "Prepare a pending draft card to roll over (perpanjang) ONE existing deposit asset matched by assetName. Provide newStartDate and newMaturityDate, plus optional newInterestRate, newTaxRate, and capitalizeInterest with grossAmount/taxAmount. Nothing is saved until the user confirms.",
    params: [
      "assetName",
      "newStartDate",
      "newMaturityDate",
      "newInterestRate?",
      "newTaxRate?",
      "grossAmount?",
      "taxAmount?",
      "capitalizeInterest?",
      "date?",
      "notes?",
    ],
    schema: depositRolloverSchema,
    build: buildDepositRolloverCard,
  }),
  defineProposalTool({
    name: "proposeTagRuleCreate",
    domain: "insight",
    kind: "tagRule",
    description:
      "Prepare a pending draft card for a NEW tag rule: match transactions by description text, category NAME, account NAME or transaction type, then add 1-10 tags. Nothing is saved until the user confirms. Only when the user asked to create a rule: never to change an existing rule's status (proposeTagRuleToggle) or to merge/remove tags already on transactions. If a category or account name is ambiguous, ask the user which one.",
    params: ["field", "value", "tags", "operator?", "isActive?"],
    schema: tagRuleCreateSchema,
    build: buildTagRuleCreateCard,
  }),
  defineProposalTool({
    name: "proposeTagRuleToggle",
    domain: "insight",
    kind: "tagRuleToggle",
    needs: ["tagRules"],
    description:
      "Prepare a pending draft card that activates or deactivates ONE existing tag rule, matched by its display name (category/account name or the value it matches). Nothing is saved until the user confirms. Only for an existing rule: never to create one (proposeTagRuleCreate) or delete it. If the rule name is ambiguous or the rule is already in the requested state, ask the user what they want.",
    params: ["ruleName", "isActive"],
    schema: tagRuleToggleSchema,
    build: buildTagRuleToggleCard,
  }),
  defineProposalTool({
    name: "proposeTagRuleDelete",
    domain: "insight",
    kind: "tagRuleDelete",
    needs: ["tagRules"],
    description:
      "Prepare a pending draft card to delete ONE existing tag rule, matched by its display name (category/account name or the value it matches). Nothing is deleted until the user confirms. Only when the user explicitly asked to delete a rule: never to create one (proposeTagRuleCreate), toggle it (proposeTagRuleToggle) or remove a tag from transactions (proposeTagRemove). If the rule name is ambiguous, ask the user which rule they mean.",
    params: ["ruleName"],
    schema: tagRuleDeleteSchema,
    build: buildTagRuleDeleteCard,
  }),
  defineProposalTool({
    name: "proposeAccountUpdate",
    domain: "planning",
    kind: "accountUpdate",
    description:
      "Prepare a pending draft card that updates ONE existing account's name, type or icon. Pass the CURRENT account name plus only the fields to change. Nothing is saved until the user confirms. Not for creating or deleting an account, and not for changing its balance, currency or transactions - and not for transactions paid from it (proposeTransaction). If the account name is ambiguous, ask the user which account they mean.",
    params: ["accountName", "newName?", "newType?", "newIcon?"],
    schema: accountUpdateSchema,
    build: buildAccountUpdateCard,
  }),
  defineProposalTool({
    name: "proposeCategoryUpdate",
    domain: "planning",
    kind: "categoryUpdate",
    description:
      "Prepare a pending draft card that updates ONE existing category's name or icon. Pass the CURRENT category name plus the fields to change. Nothing is saved until the user confirms. Not for creating or deleting a category and not for changing a transaction's category (proposeTransactionUpdate). If the category name is ambiguous, ask the user which one they mean.",
    params: ["categoryName", "newName?", "newIcon?"],
    schema: categoryUpdateSchema,
    build: buildCategoryUpdateCard,
  }),
  defineProposalTool({
    name: "proposeGoalUpdate",
    domain: "planning",
    kind: "goalUpdate",
    needs: ["goals"],
    description:
      "Prepare a pending draft card that updates ONE savings goal's name, target amount or deadline. Pass the goal by its CURRENT name plus the new values. Nothing is saved until the user confirms. Not for creating a goal, depositing into it (proposeGoalDeposit) or deleting it. Challenge or paused goals may still be refused when confirmed; if the goal name is ambiguous, ask the user which goal they mean.",
    params: ["goalName", "newName?", "targetAmount?", "targetDate?"],
    schema: goalUpdateSchema,
    build: buildGoalUpdateCard,
  }),
  defineProposalTool({
    name: "proposeDebtUpdate",
    domain: "planning",
    kind: "debtUpdate",
    description:
      "Prepare a pending draft card that updates ONE debt/receivable header: counterparty name, due date or notes. Pass the debt by its CURRENT counterparty name plus the new values. Nothing is saved until the user confirms. Not for paying a debt (proposeDebtPayment), creating one, or deleting one. If the counterparty name is ambiguous, ask the user which debt they mean.",
    params: ["debtName", "counterpartyName?", "dueDate?", "notes?"],
    schema: debtUpdateSchema,
    build: buildDebtUpdateCard,
  }),
  defineProposalTool({
    name: "proposeTagMerge",
    domain: "insight",
    kind: "tagMerge",
    description:
      "Prepare a pending draft card that merges 1-10 old tags into ONE target tag across all transactions. Pass the old tags and the target tag. Nothing is changed until the user confirms. Not for removing a single tag everywhere (proposeTagRemove), creating a tag rule (proposeTagRuleCreate) or toggling one (proposeTagRuleToggle).",
    params: ["sourceTags", "targetTag"],
    schema: tagMergeSchema,
    needs: ["tags"],
    build: buildTagMergeCard,
  }),
  defineProposalTool({
    name: "proposeTagRemove",
    domain: "insight",
    kind: "tagRemove",
    description:
      "Prepare a pending draft card that removes ONE tag from every transaction that carries it. Nothing is changed until the user confirms. Not for merging tags into another one (proposeTagMerge) and not for deleting a tag rule (the deterministic builder drafts that).",
    params: ["tag"],
    schema: tagRemoveSchema,
    build: buildTagRemoveCard,
  }),
  defineProposalTool({
    name: "proposePinnedTemplate",
    domain: "ledger",
    kind: "pinnedTemplate",
    description:
      "Prepare a pending draft card for a NEW pinned transaction template (quick-add shortcut). Pass the account and category by NAME, the type and amount; the name defaults to the description or category. Nothing is saved until the user confirms. Not for recording an actual transaction (proposeTransaction) or deleting a template (proposePinnedTemplateDelete). If an account or category name is ambiguous, ask the user which one they mean.",
    params: ["accountName", "categoryName", "type", "amount", "name?", "description?"],
    schema: pinnedTemplateSchema,
    build: buildPinnedTemplateCard,
  }),
  defineProposalTool({
    name: "proposePinnedTemplateDelete",
    domain: "ledger",
    kind: "pinnedTemplateDelete",
    needs: ["pinnedTemplates"],
    description:
      "Prepare a pending draft card to delete ONE pinned transaction template, matched by its name or description. Nothing is deleted until the user confirms. Only when the user explicitly asked to delete/unpin a template: never to create one (proposePinnedTemplate) and never to delete a transaction. If several templates match, ask the user which one they mean.",
    params: ["templateName"],
    schema: pinnedTemplateDeleteSchema,
    build: buildPinnedTemplateDeleteCard,
  }),
  defineProposalTool({
    name: "proposeRefreshPrices",
    domain: "wealth",
    kind: "refreshPrices",
    description:
      "Prepare a pending draft card that refreshes cached market data: scope \"assets\" for stock/crypto/ETF prices or \"forex\" for exchange rates. Nothing of the user's data changes - only caches are rewritten - but the card still waits for confirmation. Not for recording a trade (proposeStockTrade, proposeCryptoTrade, proposeEtfTrade) and not for setting a price manually.",
    params: ["scope"],
    schema: refreshPricesSchema,
    build: buildRefreshPricesCard,
  }),
  defineProposalTool({
    name: "proposeGoalDelete",
    domain: "planning",
    kind: "goalDelete",
    needs: ["goals"],
    description:
      "Prepare a pending draft card to delete ONE savings goal by NAME. Nothing is deleted until the user confirms. A challenge or paused goal still drafts, but its card says Undo is unavailable and the confirm will refuse it - tell the user that instead of promising Undo. Only when the user explicitly asked to delete a goal: never to create one (proposeGoal), deposit into it (proposeGoalDeposit) or change it (proposeGoalUpdate). If the name is ambiguous, ask the user which goal they mean.",
    params: ["goalName"],
    schema: goalDeleteSchema,
    build: buildGoalDeleteCard,
  }),
  defineProposalTool({
    name: "proposeGoalDepositDelete",
    domain: "planning",
    kind: "goalDepositDelete",
    needs: ["goals", "goalDeposits"],
    description:
      "Prepare a pending draft card to delete ONE deposit/withdrawal of ONE savings goal. Pass the goal by NAME and narrow the deposit with amount and/or date when the goal has several. Nothing is deleted until the user confirms. A deposit of a paused goal still drafts, but its card says Undo is unavailable and the confirm will refuse it. Only for existing deposits: never to deposit (proposeGoalDeposit), delete the goal itself (proposeGoalDelete) or delete a transaction (proposeTransactionDelete). If zero or several deposits match, ask the user for the amount or date.",
    params: ["goalName", "amount?", "date?"],
    schema: goalDepositDeleteSchema,
    build: buildGoalDepositDeleteCard,
  }),
  defineProposalTool({
    name: "proposeRecurringDelete",
    domain: "planning",
    kind: "recurringDelete",
    needs: ["recurring"],
    description:
      "Prepare a pending draft card to delete ONE recurring schedule. Pass the schedule by NAME; amount and account NAME only narrow same-named schedules. Nothing is deleted until the user confirms. Only when the user explicitly asked to delete a schedule: never to create one (proposeRecurring) or pause/resume it (proposeRecurringPause). If the schedule is ambiguous, ask the user for its amount or account.",
    params: ["recurringName", "amount?", "accountName?"],
    schema: recurringDeleteSchema,
    build: buildRecurringDeleteCard,
  }),
  defineProposalTool({
    name: "proposeDebtDelete",
    domain: "planning",
    kind: "debtDelete",
    description:
      "Prepare a pending draft card to delete ONE debt/receivable and its schedule. Pass the counterparty NAME and optionally type (debt or receivable). Nothing is deleted until the user confirms; the card warns that linked installment transactions are deleted too (Undo restores them). Only when the user explicitly asked to delete the record: never to pay it (proposeDebtPayment), create it (proposeDebt) or change it (proposeDebtUpdate). If the counterparty is ambiguous, ask the user which record they mean.",
    params: ["debtName", "type?"],
    schema: debtDeleteSchema,
    build: buildDebtDeleteCard,
  }),
  defineProposalTool({
    name: "proposeDebtPaymentDelete",
    domain: "planning",
    kind: "debtPaymentDelete",
    needs: ["debtPayments"],
    description:
      "Prepare a pending draft card to delete ONE payment of ONE debt/receivable. Pass the debt counterparty NAME and narrow the payment with amount and/or date when it has several. Nothing is deleted until the user confirms. Only for an existing payment: never to record one (proposeDebtPayment), delete the whole debt (proposeDebtDelete) or delete a transaction (proposeTransactionDelete). If zero or several payments match, ask the user for the amount or date.",
    params: ["debtName", "amount?", "date?", "type?"],
    schema: debtPaymentDeleteSchema,
    build: buildDebtPaymentDeleteCard,
  }),
  defineProposalTool({
    name: "proposeStockTradeDelete",
    domain: "wealth",
    kind: "stockTradeDelete",
    needs: ["stockTrades"],
    description:
      "Prepare a pending draft card to delete ONE stock SELL trade. Pass the ticker and narrow with account NAME, amount or date when the ticker sold more than once. Nothing is deleted until the user confirms. Only a sell can be deleted: a buy is corrected by recording the matching sell/buy through the trade tools instead. Not for crypto (proposeCryptoTradeDelete), ETFs (proposeEtfTradeDelete) or transfers (proposeTransferDelete). If several sells match, ask the user for the amount or date.",
    params: ["ticker", "accountName?", "amount?", "date?"],
    schema: stockTradeDeleteSchema,
    build: buildStockTradeDeleteCard,
  }),
  defineProposalTool({
    name: "proposeCryptoTradeDelete",
    domain: "wealth",
    kind: "cryptoTradeDelete",
    needs: ["cryptoTrades"],
    description:
      "Prepare a pending draft card to delete ONE crypto SELL trade. Pass the symbol and narrow with account NAME, amount or date when the symbol sold more than once. Nothing is deleted until the user confirms. Only a sell can be deleted. Not for stocks (proposeStockTradeDelete), ETFs (proposeEtfTradeDelete) or transfers (proposeTransferDelete). If several sells match, ask the user for the amount or date.",
    params: ["symbol", "accountName?", "amount?", "date?"],
    schema: cryptoTradeDeleteSchema,
    build: buildCryptoTradeDeleteCard,
  }),
  defineProposalTool({
    name: "proposeEtfTradeDelete",
    domain: "wealth",
    kind: "etfTradeDelete",
    needs: ["etfTrades"],
    description:
      "Prepare a pending draft card to delete ONE ETF SELL trade. Pass the ticker and narrow with account NAME, amount or date when the ticker sold more than once. Nothing is deleted until the user confirms. Only a sell can be deleted. Not for stocks (proposeStockTradeDelete), crypto (proposeCryptoTradeDelete) or transfers (proposeTransferDelete). If several sells match, ask the user for the amount or date.",
    params: ["ticker", "accountName?", "amount?", "date?"],
    schema: etfTradeDeleteSchema,
    build: buildEtfTradeDeleteCard,
  }),
  defineProposalTool({
    name: "proposeTransferDelete",
    domain: "ledger",
    kind: "transferDelete",
    needs: ["transfers"],
    description:
      "Prepare a pending draft card to delete ONE recent transfer between the user's own accounts. Pass at least one identifying detail - amount, from/to account NAME or description words - and optionally a date. Nothing is deleted until the user confirms. Only when the user explicitly asked to delete a transfer: never to create one (proposeTransfer), delete an investment top-up (proposeInvestmentCashTransferDelete) or delete a transaction (proposeTransactionDelete). If several transfers match, ask the user for the amount, accounts or date.",
    params: ["fromAccountName?", "toAccountName?", "amount?", "description?", "date?"],
    schema: transferDeleteSchema,
    build: buildTransferDeleteCard,
  }),
  defineProposalTool({
    name: "proposeInvestmentCashTransferDelete",
    domain: "wealth",
    kind: "investmentCashTransferDelete",
    needs: ["transfers"],
    description:
      "Prepare a pending draft card to delete ONE recent investment (RDN) cash top-up/withdrawal transfer. Pass at least one identifying detail - amount, the investment or cash account NAME or description words - and optionally a date. Nothing is deleted until the user confirms. Only when the user explicitly asked to delete an investment top-up: never to create one (propose_action with kind investmentCashTransfer) or delete a regular transfer (proposeTransferDelete). If several transfers match, ask the user for the amount, accounts or date.",
    params: ["fromAccountName?", "toAccountName?", "amount?", "description?", "date?"],
    schema: transferDeleteSchema,
    build: buildInvestmentCashTransferDeleteCard,
  }),
  defineProposalTool({
    name: "proposeBudget",
    domain: "planning",
    kind: "budget",
    needs: ["budgets"],
    description:
      "Prepare a pending draft card for a NEW monthly budget of ONE category. Pass the category by NAME and the amount; currency and period are optional (the period defaults to this month). Nothing is saved until the user confirms; an existing budget for the same category, currency and period is overwritten, and the card's Undo then restores the previous amount. Not for deleting a budget (proposeBudgetDelete) and not for an expense transaction (proposeTransaction). If the category is ambiguous, ask the user which one.",
    params: ["categoryName", "amount", "currency?", "period?", "accountName?"],
    schema: budgetSchema,
    build: buildBudgetCard,
  }),
  defineProposalTool({
    name: "proposeGoal",
    domain: "planning",
    kind: "goal",
    description:
      "Prepare a pending draft card for a NEW savings goal. Pass the name and target amount; currency defaults to the user's preferred one and the deadline to three months from today. Nothing is saved until the user confirms. Not for depositing into a goal (proposeGoalDeposit), changing it (proposeGoalUpdate) or deleting it (proposeGoalDelete), and not for savings-challenge goals (those stay on the goal form).",
    params: ["name", "targetAmount", "currency?", "targetDate?", "notes?"],
    schema: goalSchema,
    build: buildGoalCard,
  }),
  defineProposalTool({
    name: "proposeRecurring",
    domain: "planning",
    kind: "recurring",
    description:
      "Prepare a pending draft card for a NEW recurring schedule. Pass the name, amount and account NAME (its currency is used); category, frequency (default monthly), dates, active and autoProcess are optional. Nothing is saved until the user confirms. Not for pausing (proposeRecurringPause) or deleting (proposeRecurringDelete) an existing schedule, and not for an ordinary one-off expense (proposeTransaction). If the account is ambiguous, ask the user which one.",
    params: [
      "name",
      "amount",
      "accountName",
      "categoryName?",
      "type?",
      "frequency?",
      "intervalCount?",
      "startDate?",
      "nextDueDate?",
      "endDate?",
      "isActive?",
      "autoProcess?",
      "notes?",
    ],
    schema: recurringSchema,
    build: buildRecurringCard,
  }),
  defineProposalTool({
    name: "proposeAccount",
    domain: "planning",
    kind: "account",
    description:
      "Prepare a pending draft card for a NEW account. Pass the name, the type (bank, cash, ewallet, credit_card or investment), and optionally the currency (default IDR) and opening balance. Nothing is saved until the user confirms. Not for updating an existing account (proposeAccountUpdate) and not for a transaction (proposeTransaction).",
    params: ["name", "type", "currency?", "initialBalance?"],
    schema: accountSchema,
    build: buildAccountCard,
  }),
  defineProposalTool({
    name: "proposeDebt",
    domain: "planning",
    kind: "debt",
    description:
      "Prepare a pending draft card for a NEW debt or receivable contract (no ledger transaction). Pass the counterparty NAME and the initial amount; type defaults to debt (use receivable for piutang), currency to IDR, and due date/notes are optional. Nothing is saved until the user confirms. Not for paying it (proposeDebtPayment), changing it (proposeDebtUpdate) or deleting it (proposeDebtDelete).",
    params: ["counterpartyName", "initialAmount", "type?", "currency?", "dueDate?", "notes?"],
    schema: debtSchema,
    build: buildDebtCard,
  }),
  defineProposalTool({
    name: "proposeCategory",
    domain: "planning",
    kind: "category",
    description:
      "Prepare a pending draft card for a NEW category. Pass the name; type defaults to expense (use income for pemasukan) and the icon to Tag. Nothing is saved until the user confirms. Not for updating an existing category (proposeCategoryUpdate) and not for changing a transaction's category (proposeTransactionUpdate).",
    params: ["name", "type?", "icon?"],
    schema: categorySchema,
    build: buildCategoryCard,
  }),
  defineProposalTool({
    name: "propose_action",
    domain: "wealth",
    kind: "investmentCashTransfer",
    description:
      "Prepare a pending draft card for a rare action kind that has no specific propose tool. Pass kind (from the manifest) and its args object. Supported kind: investmentCashTransfer with { fromAccountName, toAccountName, amount, description?, date? } - a top-up from a cash account into an active investment (RDN) account of the same currency. Nothing is saved or moved until the user confirms. A kind that already has a specific propose tool, or a builder-only kind, is refused: use the specific tool or the deterministic path instead. Not for deleting an investment top-up (proposeInvestmentCashTransferDelete) or a regular transfer (proposeTransfer).",
    params: ["kind", "args"],
    schema: proposeActionSchema,
    build: buildGenericProposalCard,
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

/**
 * Most proposal tools one turn may declare. The read side has its own cap
 * (TOOL_SEARCH_MAX_TOTAL); orchestrate passes the remaining budget so the
 * whole declaration set stays within the per-turn limit.
 */
export const POCKY_PROPOSAL_TOOLS_PER_TURN_MAX = 16;

/**
 * Proposal tools of the selected families, capped at `max` and never above
 * POCKY_PROPOSAL_TOOLS_PER_TURN_MAX. The cap is shared fairly: every selected
 * family keeps at least one tool (in selection order) when the cap allows,
 * then the remaining slots fill in registry order - a small cap must never
 * starve the second family entirely. No family means no proposal tools: the
 * model asks for the missing detail instead of seeing a catalog it cannot use.
 */
const INVESTMENT_UPDATE_CUE_RE = /\b(?:edit|ubah|ganti|koreksi|revisi|update)\b/i;
const INVESTMENT_DELETE_CUE_RE = /\b(?:hapus|delete|remove|batal(?:kan)?)\b/i;
const INVESTMENT_ROLLOVER_CUE_RE = /\b(?:rollover|perpanjang|deposito|deposit|aro|jatuh\s*tempo)\b/i;
const INVESTMENT_INCOME_CUE_RE = /\b(?:dividen|dividend|reward|staking|kupon|coupon|bunga|interest|distribusi)\b/i;

function investmentToolPriority(tool: PockyProposalToolDefinition, message: string): number {
  const wantsUpdate = INVESTMENT_UPDATE_CUE_RE.test(message);
  const wantsDelete = INVESTMENT_DELETE_CUE_RE.test(message);
  const wantsRollover = INVESTMENT_ROLLOVER_CUE_RE.test(message);
  const wantsIncome = INVESTMENT_INCOME_CUE_RE.test(message);
  const kind = tool.kind;
  if (wantsRollover && (kind === "depositRollover" || kind === "investmentAsset" || kind === "investmentAssetEvent")) {
    return 0;
  }
  if (
    wantsIncome &&
    (kind === "legacyInvestmentIncome" ||
      kind === "legacyInvestmentIncomeDelete" ||
      kind === "investmentAssetEvent" ||
      kind === "investmentAssetEventUpdate")
  ) {
    return 0;
  }
  if (
    wantsUpdate &&
    (kind === "stockTradeUpdate" ||
      kind === "cryptoTradeUpdate" ||
      kind === "etfTradeUpdate" ||
      kind === "investmentAssetEventUpdate")
  ) {
    return 0;
  }
  if (
    wantsDelete &&
    (kind === "stockTradeDelete" ||
      kind === "cryptoTradeDelete" ||
      kind === "etfTradeDelete" ||
      kind === "investmentAssetEventDelete" ||
      kind === "legacyInvestmentIncomeDelete")
  ) {
    return 0;
  }
  return 1;
}

export function proposalToolsForFamilies(
  families: readonly PockyActionFamily[],
  max: number = POCKY_PROPOSAL_TOOLS_PER_TURN_MAX,
  message?: string,
): PockyProposalToolDefinition[] {
  const requested = Math.floor(Number(max));
  const cap = Math.min(
    Number.isFinite(requested) && requested > 0 ? requested : 0,
    POCKY_PROPOSAL_TOOLS_PER_TURN_MAX,
  );
  if (cap === 0 || families.length === 0) return [];
  const wanted = new Set(families);
  const matching = POCKY_PROPOSAL_TOOLS.filter((tool) => {
    const family = actionFamilyFor(tool.kind);
    return family !== null && wanted.has(family);
  });
  if (matching.length <= cap) return matching.slice(0, cap);

  const prioritized = message
    ? [...matching].sort((a, b) => investmentToolPriority(a, message) - investmentToolPriority(b, message))
    : matching;

  // Guarantee one tool per family first (most specific family first), then
  // fill the rest in prioritized registry order.
  const selected = new Set<PockyProposalToolDefinition>();
  for (const family of families) {
    if (selected.size >= cap) break;
    const first = prioritized.find(
      (tool) => !selected.has(tool) && actionFamilyFor(tool.kind) === family,
    );
    if (first) selected.add(first);
  }
  for (const tool of prioritized) {
    if (selected.size >= cap) break;
    selected.add(tool);
  }
  return matching.filter((tool) => selected.has(tool));
}
