/**
 * Capability manifest of the Pocky action kinds.
 *
 * One entry per `PockyActionKind` describing what the action can do, so the
 * proposal-tool gating, the UI labels, the access mode and the tests all read
 * the same metadata instead of re-encoding it:
 *
 * - `family` groups kinds by topic; the per-turn proposal gating offers only
 *   the tools of at most two selected families (see `selectActionFamilies`).
 * - `undoable` means a confirmed run gets an exact restore receipt (the
 *   route's FULL set). Account/category deletes are `false`: their snapshot is
 *   conditional, so the card itself carries the draft-time flag.
 * - `autoConfirmable` means full access mode may run it without an undo
 *   receipt because it only creates data or refreshes a cache (the route's
 *   AUTO set plus the price refresh). Everything else needs its receipt.
 * - `proposal` records how the MODEL may prepare the draft: a specific tool
 *   today, the generic `propose_action` (or a later specific tool) planned, or
 *   `builder-only` when only the deterministic builder should ever draft it.
 * - `risk` is `read` for cache-only work, `reversible-write` for pure creates
 *   and `guarded-write` for actions that target an existing row (reload,
 *   re-validate, snapshot before writing).
 *
 * Pure module: no Supabase, no server actions, no IO. Node's type stripping
 * runs it directly (tests/pocky-action-manifest.test.mjs).
 */
import {
  POCKY_ACTION_KINDS,
  type PockyActionKind,
  type PockyDomain,
} from "./ai/types.ts";
import { matchNamedCandidate } from "./ai/entities.ts";

// ---------------------------------------------------------------------------
// Family registry
// ---------------------------------------------------------------------------

export type PockyActionFamily =
  | "transaction"
  | "budget"
  | "goal"
  | "recurring"
  | "debt"
  | "account"
  | "transfer"
  | "category"
  | "price"
  | "investment"
  | "tag"
  | "template";

/** Every family, in the canonical order used by the selector's priority. */
export const POCKY_ACTION_FAMILIES = [
  "investment",
  "tag",
  "price",
  "template",
  "budget",
  "goal",
  "recurring",
  "debt",
  "account",
  "category",
  "transfer",
  "transaction",
] as const satisfies readonly PockyActionFamily[];

/** Most families one turn may expose proposal tools for. */
export const ACTION_FAMILY_SELECTION_MAX = 2;

export function isPockyActionFamily(value: unknown): value is PockyActionFamily {
  return (
    typeof value === "string" &&
    (POCKY_ACTION_FAMILIES as readonly string[]).includes(value)
  );
}

// ---------------------------------------------------------------------------
// Manifest entries
// ---------------------------------------------------------------------------

/**
 * How a kind is reachable as a model proposal:
 * - `specific`: a dedicated propose* tool exists;
 * - `generic`: planned through the generic `propose_action` tool (or a later
 *   specific tool) - the kind is a valid draft, just not exposed by name yet;
 * - `builder-only`: only the deterministic builder drafts it (documented why).
 */
export type PockyActionProposalTier = "specific" | "generic" | "builder-only";

export type PockyActionRisk = "read" | "reversible-write" | "guarded-write";

export interface PockyActionManifestEntry {
  kind: PockyActionKind;
  family: PockyActionFamily;
  undoable: boolean;
  /** Full mode may run it without an undo receipt (create/cache only). */
  autoConfirmable: boolean;
  proposal: PockyActionProposalTier;
  risk: PockyActionRisk;
  /** Why the kind is (or is not yet) exposed this way; required for builder-only. */
  reason?: string;
}

/**
 * The single source of truth. `satisfies Record<PockyActionKind, ...>` makes
 * TypeScript reject a missing or unknown kind; the runtime test re-checks it
 * against POCKY_ACTION_KINDS.
 */
export const POCKY_ACTION_MANIFEST = {
  transaction: {
    kind: "transaction",
    family: "transaction",
    undoable: true,
    autoConfirmable: true,
    proposal: "specific",
    risk: "reversible-write",
  },
  transactionDelete: {
    kind: "transactionDelete",
    family: "transaction",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  transactionUpdate: {
    kind: "transactionUpdate",
    family: "transaction",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  budget: {
    kind: "budget",
    family: "budget",
    undoable: true,
    autoConfirmable: true,
    proposal: "specific",
    risk: "reversible-write",
  },
  budgetDelete: {
    kind: "budgetDelete",
    family: "budget",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  goal: {
    kind: "goal",
    family: "goal",
    undoable: true,
    autoConfirmable: true,
    proposal: "specific",
    risk: "reversible-write",
  },
  recurring: {
    kind: "recurring",
    family: "recurring",
    undoable: true,
    autoConfirmable: true,
    proposal: "specific",
    risk: "reversible-write",
  },
  recurringDelete: {
    kind: "recurringDelete",
    family: "recurring",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  recurringPause: {
    kind: "recurringPause",
    family: "recurring",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  debtPayment: {
    kind: "debtPayment",
    family: "debt",
    undoable: true,
    autoConfirmable: true,
    proposal: "specific",
    risk: "reversible-write",
  },
  account: {
    kind: "account",
    family: "account",
    undoable: true,
    autoConfirmable: true,
    proposal: "specific",
    risk: "reversible-write",
  },
  accountUpdate: {
    kind: "accountUpdate",
    family: "account",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  accountDelete: {
    kind: "accountDelete",
    family: "account",
    undoable: false,
    autoConfirmable: false,
    proposal: "builder-only",
    risk: "guarded-write",
    reason:
      "Undo only exists when the delete snapshot is complete; that feasibility needs DB reads (full account row plus transfer/recurring/goal-deposit/balance-event counts) the pure proposal layer never sees, so the deterministic builder keeps drafting it with the draft-time flag.",
  },
  debt: {
    kind: "debt",
    family: "debt",
    undoable: true,
    autoConfirmable: true,
    proposal: "specific",
    risk: "reversible-write",
  },
  debtUpdate: {
    kind: "debtUpdate",
    family: "debt",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  debtDelete: {
    kind: "debtDelete",
    family: "debt",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  debtPaymentDelete: {
    kind: "debtPaymentDelete",
    family: "debt",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  transfer: {
    kind: "transfer",
    family: "transfer",
    undoable: true,
    autoConfirmable: true,
    proposal: "specific",
    risk: "reversible-write",
  },
  transferDelete: {
    kind: "transferDelete",
    family: "transfer",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  investmentCashTransfer: {
    kind: "investmentCashTransfer",
    family: "transfer",
    undoable: true,
    autoConfirmable: true,
    proposal: "generic",
    risk: "reversible-write",
  },
  investmentCashTransferDelete: {
    kind: "investmentCashTransferDelete",
    family: "transfer",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  goalDeposit: {
    kind: "goalDeposit",
    family: "goal",
    undoable: true,
    autoConfirmable: true,
    proposal: "specific",
    risk: "reversible-write",
  },
  goalUpdate: {
    kind: "goalUpdate",
    family: "goal",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  goalDelete: {
    kind: "goalDelete",
    family: "goal",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  goalDepositDelete: {
    kind: "goalDepositDelete",
    family: "goal",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  category: {
    kind: "category",
    family: "category",
    undoable: true,
    autoConfirmable: true,
    proposal: "specific",
    risk: "reversible-write",
  },
  categoryUpdate: {
    kind: "categoryUpdate",
    family: "category",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  categoryDelete: {
    kind: "categoryDelete",
    family: "category",
    undoable: false,
    autoConfirmable: false,
    proposal: "builder-only",
    risk: "guarded-write",
    reason:
      "Undo only exists when the delete snapshot is complete; that feasibility needs DB reads (full category row, its budgets and recurring/goal/child-category counts) the pure proposal layer never sees, so the deterministic builder keeps drafting it with the draft-time flag.",
  },
  refreshPrices: {
    kind: "refreshPrices",
    family: "price",
    undoable: false,
    autoConfirmable: true,
    proposal: "specific",
    risk: "read",
  },
  stockTrade: {
    kind: "stockTrade",
    family: "investment",
    undoable: true,
    autoConfirmable: true,
    proposal: "specific",
    risk: "reversible-write",
  },
  cryptoTrade: {
    kind: "cryptoTrade",
    family: "investment",
    undoable: true,
    autoConfirmable: true,
    proposal: "specific",
    risk: "reversible-write",
  },
  cryptoSwap: {
    kind: "cryptoSwap",
    family: "investment",
    undoable: true,
    autoConfirmable: true,
    proposal: "specific",
    risk: "reversible-write",
  },
  cryptoSwapUpdate: {
    kind: "cryptoSwapUpdate",
    family: "investment",
    undoable: false,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
    reason: "Swap update is applied as atomic delete+recreate in DB (swap id changes), so a safe automatic undo receipt is not exposed.",
  },
  etfTrade: {
    kind: "etfTrade",
    family: "investment",
    undoable: true,
    autoConfirmable: true,
    proposal: "specific",
    risk: "reversible-write",
  },
  stockTradeUpdate: {
    kind: "stockTradeUpdate",
    family: "investment",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  cryptoTradeUpdate: {
    kind: "cryptoTradeUpdate",
    family: "investment",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  etfTradeUpdate: {
    kind: "etfTradeUpdate",
    family: "investment",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  stockTradeDelete: {
    kind: "stockTradeDelete",
    family: "investment",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  cryptoTradeDelete: {
    kind: "cryptoTradeDelete",
    family: "investment",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  cryptoSwapDelete: {
    kind: "cryptoSwapDelete",
    family: "investment",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  etfTradeDelete: {
    kind: "etfTradeDelete",
    family: "investment",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  tagRule: {
    kind: "tagRule",
    family: "tag",
    undoable: true,
    autoConfirmable: true,
    proposal: "specific",
    risk: "reversible-write",
  },
  tagRuleDelete: {
    kind: "tagRuleDelete",
    family: "tag",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  tagRuleToggle: {
    kind: "tagRuleToggle",
    family: "tag",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  tagMerge: {
    kind: "tagMerge",
    family: "tag",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  tagRemove: {
    kind: "tagRemove",
    family: "tag",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  pinnedTemplate: {
    kind: "pinnedTemplate",
    family: "template",
    undoable: true,
    autoConfirmable: true,
    proposal: "specific",
    risk: "reversible-write",
  },
  pinnedTemplateDelete: {
    kind: "pinnedTemplateDelete",
    family: "template",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  investmentAsset: {
    kind: "investmentAsset",
    family: "investment",
    undoable: true,
    autoConfirmable: true,
    proposal: "specific",
    risk: "reversible-write",
  },
  investmentAssetEvent: {
    kind: "investmentAssetEvent",
    family: "investment",
    undoable: true,
    autoConfirmable: true,
    proposal: "specific",
    risk: "reversible-write",
  },
  investmentAssetEventUpdate: {
    kind: "investmentAssetEventUpdate",
    family: "investment",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  investmentAssetEventDelete: {
    kind: "investmentAssetEventDelete",
    family: "investment",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  depositRollover: {
    kind: "depositRollover",
    family: "investment",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
  legacyInvestmentIncome: {
    kind: "legacyInvestmentIncome",
    family: "investment",
    undoable: true,
    autoConfirmable: true,
    proposal: "specific",
    risk: "reversible-write",
  },
  legacyInvestmentIncomeDelete: {
    kind: "legacyInvestmentIncomeDelete",
    family: "investment",
    undoable: true,
    autoConfirmable: false,
    proposal: "specific",
    risk: "guarded-write",
  },
} as const satisfies Record<PockyActionKind, PockyActionManifestEntry>;

/** All entries, in the canonical POCKY_ACTION_KINDS order. */
export const POCKY_ACTION_MANIFEST_ENTRIES: readonly PockyActionManifestEntry[] =
  POCKY_ACTION_KINDS.map((kind) => POCKY_ACTION_MANIFEST[kind]);

const MANIFEST_BY_KIND = new Map<PockyActionKind, PockyActionManifestEntry>(
  POCKY_ACTION_MANIFEST_ENTRIES.map((entry) => [entry.kind, entry]),
);

/** Manifest entry of a kind, or undefined for an unknown string. */
export function actionManifestEntry(kind: string): PockyActionManifestEntry | undefined {
  return MANIFEST_BY_KIND.get(kind as PockyActionKind);
}

/** Family of a kind, or null for an unknown string. */
export function actionFamilyFor(kind: string): PockyActionFamily | null {
  return actionManifestEntry(kind)?.family ?? null;
}

/** Every kind of one family, in canonical order. */
export function actionKindsForFamily(family: PockyActionFamily): PockyActionKind[] {
  return POCKY_ACTION_MANIFEST_ENTRIES.filter((entry) => entry.family === family).map(
    (entry) => entry.kind,
  );
}

/** Proposal tier of a kind, or null for an unknown string. */
export function actionProposalTier(kind: string): PockyActionProposalTier | null {
  return actionManifestEntry(kind)?.proposal ?? null;
}

// ---------------------------------------------------------------------------
// Family selection for one turn
// ---------------------------------------------------------------------------

/**
 * What the selector reads: the user's message, the names of their accounts and
 * categories (to recognize "delete BCA" as an account action), and the routed
 * domain as the last-resort hint.
 */
export interface ActionFamilySelectionInput {
  message: string;
  accountNames?: readonly string[];
  categoryNames?: readonly string[];
  domain?: PockyDomain | null;
}

/** Lowercase words separated by single spaces; punctuation becomes a space. */
function normalizeSelectionText(value: string): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9#]+/g, " ")
    .trim();
}

/** Whether any of the known entity names appears as whole words in `text`. */
function containsKnownName(text: string, names: readonly string[]): boolean {
  const candidates = names.map((name, index) => ({ id: `known-name-${index}`, name }));
  return matchNamedCandidate(text, candidates) !== null;
}

// Cue vocabulary. Word boundaries keep "tag" out of "tagihan" and "goal" out
// of "goalkeeper"; both languages are covered because users mix them.
const INVESTMENT_WORD_RE =
  /\b(?:saham|stock|stocks|crypto|kripto|koin|coin|etf|ticker|investasi|investment|portfolio|portofolio|reksadana|bitcoin|btc|eth|usdt|lot|lots|lembar|deposito|deposit|emas|gold|gram|obligasi|sbn|kupon|nab)\b/;
const TRADE_VERB_RE = /\b(?:beli|buy|jual|sell|beliin|trading|trade)\b/;
const TAG_WORD_RE = /\b(?:tags?|hashtags?)\b/;
const TAG_HASH_RE = /#[A-Za-z0-9_-]{1,40}/;
const PRICE_WORD_RE = /\b(?:harga|price|kurs|rate|rates|forex|valas)\b/;
const TEMPLATE_WORD_RE = /\b(?:templates?|pin(?:ned)?|unpin|sematkan)\b/;
const REFRESH_VERB_RE =
  /\b(?:refresh|perbarui|perbaharui|update|tarik|ambil|reload|sync|sinkron(?:kan)?|cek)\b/;
const LATEST_WORD_RE = /\b(?:terbaru|latest)\b/;
const BUDGET_WORD_RE = /\b(?:budgets?|budgeting|anggaran)\b/;
const GOAL_WORD_RE = /\b(?:goals?|tabungan|savings?|impian)\b/;
const RECURRING_WORD_RE =
  /\b(?:recurring|langganan|subscriptions?|subscribe|berulang|rutin)\b/;
const DEBT_WORD_RE =
  /\b(?:debts?|utang|hutang|piutang|receivable|paylater|cicilan|installments?)\b/;
const ACCOUNT_WORD_RE = /\b(?:akun|accounts?)\b/;
const CATEGORY_WORD_RE = /\b(?:kategori|categories|category)\b/;
const MUTATION_VERB_RE =
  /\b(?:hapus|delete|ubah|edit|ganti|rename|update|aktifkan|nonaktifkan|enable|disable|matikan|pause|resume|jeda|buat|bikin|tambah)\b/;
const TRANSFER_WORD_RE =
  /\b(?:transfer|kirim|pindah(?:kan|in)?|top\s?up|topup|isi(?:\s+saldo)?)\b/;
const TRANSACTION_WORD_RE =
  /\b(?:transaksi|transactions?|catat|record|pengeluaran|pemasukan|expenses?|income)\b/;

/** An amount-like token: a number with an optional unit, or a currency marker. */
function hasAmountCue(message: string): boolean {
  return /(?:rp|idr|usd|sgd|\$)\s*\d|\b\d[\d.,]*\s*(?:rb|ribu|jt|juta|mio|k)?\b/i.test(
    message,
  );
}

/** Uppercase 2-6 letter tokens that are never a ticker on their own. */
const TICKER_FALSE_POSITIVES = new Set([
  "IDR",
  "USD",
  "SGD",
  "OK",
  "AI",
  "PPN",
  "PDF",
  "CSV",
  "UI",
  "FAQ",
  "API",
  "SQL",
  "MCP",
  "LLM",
]);

const TICKER_TOKEN_RE = /^[A-Z]{2,6}\d?$/;

/**
 * Lowercase tokens commonly used as tickers. A lowercase ticker is only read
 * as investment evidence next to an amount ("beli aapl 100rb"): an ordinary
 * lowercase word ("beli bakso 18rb") must stay a transaction, and guessing
 * from shape alone would turn every 2-6 letter noun into a stock.
 */
const KNOWN_LOWERCASE_TICKERS = new Set([
  // crypto
  "btc", "eth", "sol", "doge", "bnb", "xrp", "usdt", "usdc", "ada", "dot",
  "avax", "link", "matic", "shib",
  // US stocks/ETFs
  "aapl", "msft", "goog", "googl", "amzn", "tsla", "nvda", "meta", "nflx",
  "voo", "spy", "qqq",
  // IDX blue chips
  "bbca", "bbri", "bmri", "bbni", "tlkm", "asii", "goto", "antm", "unvr",
]);

/** Whether a token starts one of the known entity names ("BCA" of "BCA Utama"). */
function startsKnownName(token: string, names: readonly string[]): boolean {
  const lowered = token.toLowerCase();
  return names.some((name) => {
    const first = normalizeSelectionText(name).split(" ")[0];
    return first.length > 0 && first === lowered;
  });
}

/**
 * An uppercase token shaped like a ticker (BBCA, AAPL, VOO, BTC) that is not a
 * currency/common acronym and not the first word of a known entity name -
 * "BCA" is an account, "BBCA" is a stock. A ticker alone is not evidence
 * enough (an emphasized "HAPUS SEMUA" is uppercase too): the message must also
 * carry a trade verb, so only "beli BBCA ..." reads as an investment.
 */
function hasTickerCue(
  message: string,
  accountNames: readonly string[],
  categoryNames: readonly string[],
): boolean {
  if (!TRADE_VERB_RE.test(message.toLowerCase())) return false;
  const amount = hasAmountCue(message);
  for (const raw of message.split(/[^A-Za-z0-9]+/)) {
    const uppercaseTicker = TICKER_TOKEN_RE.test(raw);
    // A lowercase ticker only counts next to a nominal: "beli aapl 100rb" is
    // an investment, "beli bakso 18rb" stays a transaction.
    const lowercaseTicker = amount && KNOWN_LOWERCASE_TICKERS.has(raw.toLowerCase());
    if (!uppercaseTicker && !lowercaseTicker) continue;
    if (TICKER_FALSE_POSITIVES.has(raw.toUpperCase())) continue;
    if (startsKnownName(raw, accountNames) || startsKnownName(raw, categoryNames)) continue;
    return true;
  }
  return false;
}

/**
 * Families whose proposal tools one turn should expose, most specific first,
 * at most ACTION_FAMILY_SELECTION_MAX (2).
 *
 * Cues: investment words or a ticker-shaped token; tag words or #hashtags;
 * a price word with a refresh verb ("refresh harga", "kurs terbaru"); budget,
 * goal, recurring and debt words; an account/category name (or the word
 * itself) next to a mutation verb; transfer verbs; transaction words. When
 * nothing matches, an amount selects transaction and otherwise the routed
 * domain decides (wealth -> investment, ledger -> transaction). Empty means no
 * proposal tools this turn: the model asks for the missing detail.
 */
export function selectActionFamilies(
  input: ActionFamilySelectionInput,
): PockyActionFamily[] {
  const message = String(input.message ?? "");
  const text = normalizeSelectionText(message);
  if (!text) return [];
  const accountNames = (input.accountNames ?? []).filter((name) => !!name);
  const categoryNames = (input.categoryNames ?? []).filter((name) => !!name);

  const matched = new Set<PockyActionFamily>();
  if (INVESTMENT_WORD_RE.test(text) || hasTickerCue(message, accountNames, categoryNames)) {
    matched.add("investment");
  }
  if (TAG_WORD_RE.test(text) || TAG_HASH_RE.test(message)) matched.add("tag");
  if (
    PRICE_WORD_RE.test(text) &&
    (REFRESH_VERB_RE.test(text) || LATEST_WORD_RE.test(text))
  ) {
    matched.add("price");
  }
  if (TEMPLATE_WORD_RE.test(text)) matched.add("template");
  if (BUDGET_WORD_RE.test(text)) matched.add("budget");
  if (GOAL_WORD_RE.test(text)) matched.add("goal");
  if (RECURRING_WORD_RE.test(text)) matched.add("recurring");
  if (DEBT_WORD_RE.test(text)) matched.add("debt");

  const mutation = MUTATION_VERB_RE.test(text);
  if (mutation && (ACCOUNT_WORD_RE.test(text) || containsKnownName(text, accountNames))) {
    matched.add("account");
  }
  if (
    mutation &&
    (CATEGORY_WORD_RE.test(text) || containsKnownName(text, categoryNames))
  ) {
    matched.add("category");
  }
  if (TRANSFER_WORD_RE.test(text)) matched.add("transfer");
  if (TRANSACTION_WORD_RE.test(text)) matched.add("transaction");

  const ranked = POCKY_ACTION_FAMILIES.filter((family) => matched.has(family)).slice(
    0,
    ACTION_FAMILY_SELECTION_MAX,
  );
  if (ranked.length > 0) return ranked;

  // Nothing named: an amount is an ordinary transaction; otherwise the routed
  // domain is the last hint (the other domains do not imply a draft family).
  if (hasAmountCue(message)) return ["transaction"];
  if (input.domain === "wealth") return ["investment"];
  if (input.domain === "ledger") return ["transaction"];
  return [];
}

/** Whether a family has at least one specific proposal tool today (manifest). */
export function familyHasSpecificProposal(family: PockyActionFamily): boolean {
  return POCKY_ACTION_MANIFEST_ENTRIES.some(
    (entry) => entry.family === family && entry.proposal === "specific",
  );
}
