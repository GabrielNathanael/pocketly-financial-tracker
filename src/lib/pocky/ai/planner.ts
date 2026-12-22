/**
 * Rule-based Pocky planner.
 *
 * Maps explicitly phrased data questions ("saldo gue berapa", "pengeluaran 3
 * bulan terakhir") to one read-only tool call without spending an LLM call.
 * The rules are plain data in `PLANNER_RULES`, ordered most specific first, so
 * they are easy to test and extend. How-to questions never plan a tool call,
 * and no rule ever plans a write/action tool.
 *
 * Pure and dependency-free (router normalizer, range parser, entity matcher),
 * so it runs both in the chat action and in node:test.
 */

import { matchNamedCandidate } from "./entities.ts";
import type { NamedCandidate } from "./entities.ts";
import { hasExplicitRange, parseSpendingRange } from "./range.ts";
import { normalizePockyText } from "./router.ts";

export interface PlannerCandidates {
  accounts?: NamedCandidate[];
  categories?: NamedCandidate[];
}

export interface PlannedToolCall {
  tool: string;
  args: Record<string, unknown>;
}

/** Everything a rule may look at. */
export interface PlannerContext {
  /** Raw user message. */
  text: string;
  /** Lowercase, punctuation-free form used for keyword matching. */
  normalized: string;
  /** User's local date (YYYY-MM-DD). */
  today: string;
  candidates: PlannerCandidates;
}

/** One data-driven rule: keywords in, read-only tool call out. */
export interface PlannerRule {
  /** Stable id for tests and debugging. */
  id: string;
  /** Phrases (ID/EN); any one of them must appear as whole words. */
  keywords: string[];
  /** Phrases that veto the rule (e.g. action phrasing). */
  unless?: string[];
  plan: (context: PlannerContext) => PlannedToolCall | null;
}

/** Questions about the app itself never turn into data tool calls. */
const HOW_TO_KEYWORDS = [
  "gimana",
  "bagaimana",
  "cara",
  "caranya",
  "how to",
  "apa itu",
  "what is",
  "tutorial",
];

function containsPhrase(normalizedText: string, phrase: string): boolean {
  const needle = normalizePockyText(phrase);
  return needle.length > 0 && ` ${normalizedText} `.includes(` ${needle} `);
}

/**
 * First-person markers that flip a "gimana"-phrased sentence from a how-to
 * question about the app into a question about the user's own data
 * ("pola belanja gue gimana").
 */
const DATA_MARKERS = ["gue", "gw", "aku", "saya", "punya", "my", "mine"];

/** True when the message asks how the app works instead of asking for data. */
export function isHowToQuestion(text: string): boolean {
  const normalized = normalizePockyText(text ?? "");
  if (!HOW_TO_KEYWORDS.some((keyword) => containsPhrase(normalized, keyword))) {
    return false;
  }
  return !DATA_MARKERS.some((marker) => containsPhrase(normalized, marker));
}

/** Currency codes the exchange-rate tool understands. */
const CURRENCY_CODES = new Set([
  "aed",
  "aud",
  "cad",
  "chf",
  "cny",
  "eur",
  "gbp",
  "hkd",
  "idr",
  "inr",
  "jpy",
  "krw",
  "myr",
  "nzd",
  "php",
  "sar",
  "sgd",
  "thb",
  "usd",
  "vnd",
]);

function extractCurrencyCodes(normalized: string): string[] {
  const codes: string[] = [];
  for (const token of normalized.split(" ")) {
    if (!CURRENCY_CODES.has(token)) continue;
    const code = token.toUpperCase();
    if (!codes.includes(code)) codes.push(code);
  }
  return codes;
}

type TransferPeriod = "this_month" | "last_month" | "this_year";

/**
 * The transfer tool only accepts fixed periods, so map what the text names.
 * An explicit period outside those three ("minggu lalu", "kemarin", a month
 * name, a year) returns null: answering with this month would be wrong.
 */
function resolveTransferPeriod(normalized: string): TransferPeriod | null {
  if (
    containsPhrase(normalized, "bulan lalu") ||
    containsPhrase(normalized, "last month") ||
    containsPhrase(normalized, "previous month")
  ) {
    return "last_month";
  }
  if (containsPhrase(normalized, "tahun ini") || containsPhrase(normalized, "this year")) {
    return "this_year";
  }
  if (hasExplicitRange(normalized)) return null;
  return "this_month";
}

/** Words that carry no item meaning inside a purchase-cycle question. */
const PURCHASE_FILLER_WORDS = new Set([
  "gue",
  "aku",
  "saya",
  "ku",
  "kamu",
  "dong",
  "ya",
  "sih",
  "nih",
  "itu",
  "ini",
  "beli",
  "pembelian",
  "purchase",
  "interval",
  "siklus",
  "berapa",
  "lama",
  "sekali",
  "sering",
  "kapan",
  "lagi",
  "tiap",
  "setiap",
  "hari",
  "minggu",
  "bulan",
  "the",
  "my",
  "of",
  "for",
  "per",
  "how",
  "often",
  "long",
]);

const PURCHASE_ANCHOR_WORDS = ["beli", "pembelian", "purchase", "interval", "siklus"];

/**
 * Item keyword from a purchase-cycle question: the words after the last
 * anchor ("beli", "interval", ...) win; when nothing follows it, the words
 * before the anchor are used. Filler words are dropped and the result is
 * capped at the tool's 40-char limit.
 */
function extractPurchaseKeyword(normalized: string): string | null {
  const words = normalized.split(" ").filter(Boolean);
  let anchorIndex = -1;
  for (let index = words.length - 1; index >= 0; index -= 1) {
    if (PURCHASE_ANCHOR_WORDS.includes(words[index])) {
      anchorIndex = index;
      break;
    }
  }
  const clean = (list: string[]) =>
    list.filter((word) => !PURCHASE_FILLER_WORDS.has(word));
  const after = clean(words.slice(anchorIndex + 1));
  const before = anchorIndex >= 0 ? clean(words.slice(0, anchorIndex)) : clean(words);
  const candidate = (after.length > 0 ? after : before).join(" ").trim();
  return candidate ? candidate.slice(0, 40) : null;
}

/**
 * Action phrasing: a leading verb plus a module word means the user wants
 * something created/changed/deleted, not a summary. The draft builders in
 * orchestrate.ts try first; when they cannot build a complete draft (missing
 * amount, account, ...) the planner must stay out of the way so the model can
 * ask for the missing detail instead of showing an unrelated summary.
 */
const ACTION_LEAD_INS = [
  "tolong",
  "please",
  "bisa",
  "coba",
  "mau",
  "i want to",
  "can you",
  "could you",
  "help me",
  // Temporal/filler openers: "tadi beli ketoprak 18rb" is still an action.
  "tadi malam",
  "tadi",
  "kemarin",
  "barusan",
  "sekarang",
  "eh",
  "jadi",
];

const ACTION_VERBS = [
  "buat",
  "buatkan",
  "bikin",
  "tambah",
  "catat",
  "catatkan",
  "set",
  "atur",
  "hapus",
  "edit",
  "ubah",
  "ganti",
  "update",
  "bayar",
  "beli",
  "belanja",
  "jajan",
  "makan",
  "minum",
  "pesan",
  "jual",
  "pin",
  "sematkan",
  "gabung",
  "gabungkan",
  "satukan",
  "pindah",
  "pindahkan",
  "top up",
  "topup",
  "isi",
  "setor",
  "deposit",
  "nabung",
  "menabung",
  "tabung",
  "transfer",
  "create",
  "add",
  "record",
  "delete",
  "remove",
  "pay",
  "buy",
  "sell",
  "save",
  "merge",
  "move",
];

/** Module nouns shared with the draft builders (account, budget, goal, ...). */
const ACTION_MODULE_WORDS = [
  "goal",
  "goals",
  "target",
  "budget",
  "budgets",
  "anggaran",
  "saham",
  "stock",
  "stocks",
  "crypto",
  "kripto",
  "etf",
  "investasi",
  "investment",
  "utang",
  "hutang",
  "piutang",
  "debt",
  "debts",
  "akun",
  "account",
  "accounts",
  "kategori",
  "category",
  "categories",
  "tag",
  "tags",
  "langganan",
  "recurring",
  "transaksi",
  "transaction",
  "transactions",
  "pengeluaran",
  "pemasukan",
  "expense",
  "income",
  "setoran",
  "deposit",
  "template",
  "split bill",
  "splitbill",
  "patungan",
  "rdn",
  "tabungan",
  "pinned",
  "transfer",
];

/**
 * Verbs that, with an amount, are actions even without a module noun:
 * "beli ketoprak 18rb", "bayar parkir 5rb". The amount is what separates an
 * action from a question ("bisa beli ga" has no amount).
 */
const AMOUNT_ACTION_VERBS = new Set([
  "beli",
  "buy",
  "jajan",
  "makan",
  "minum",
  "pesan",
  "catat",
  "record",
  "bayar",
  "pay",
  "pinjam",
  "kirim",
  "topup",
  "top up",
  "isi",
  "setor",
  "deposit",
  "nabung",
  "menabung",
  "tabung",
]);

/**
 * True when the message clearly asks for an action but may be missing a
 * detail. Conservative: a leading action verb (after an optional lead-in) AND
 * a module word - or a transfer with an amount. A plain data question
 * ("transfer gue bulan ini", "progress goal motor") never matches.
 */
export function isActionIntent(text: string): boolean {
  const normalized = normalizePockyText(text ?? "");
  if (!normalized) return false;
  const stripped = ACTION_LEAD_INS.reduce(
    (value, lead) => (value.startsWith(`${lead} `) ? value.slice(lead.length + 1) : value),
    normalized,
  );
  const verb = ACTION_VERBS.find(
    (entry) => stripped === entry || stripped.startsWith(`${entry} `),
  );
  if (!verb) return false;

  const moduleWord = ACTION_MODULE_WORDS.some(
    (word) => word !== verb && containsPhrase(stripped, word),
  );
  if (moduleWord) return true;
  // "transfer 500rb dari BCA ke Mandiri": the verb is the module, but an
  // amount makes it an action, not a summary request.
  if (verb === "transfer" && /\d/.test(stripped)) return true;
  // A spend/pay verb with an amount is an action even without a module word
  // ("beli ketoprak 18rb", "jajan kopi 10rb"): the draft builders or the
  // proposal tools must handle it, never a data summary.
  return /\d/.test(stripped) && AMOUNT_ACTION_VERBS.has(verb);
}

/** Inclusive day count of a YYYY-MM-DD range, for the history tool's day window. */
function inclusiveDayCount(from: string, to: string): number {
  const diff = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return Math.round(diff / 86_400_000) + 1;
}

// ---------------------------------------------------------------------------
// Aggregate ledger questions (queryTransactions)
// ---------------------------------------------------------------------------

/**
 * Aggregate/detail phrasing: the user wants a number over the ledger, not a
 * module summary. "per bulan" alone is enough because it asks for a breakdown.
 */
const AGGREGATE_KEYWORDS = [
  "rata rata",
  "per bulan",
  "per kategori",
  "per akun",
  "per tag",
  "terbesar",
  "terkecil",
  "paling mahal",
  "paling besar",
  "paling murah",
  "termahal",
  "termurah",
  "berapa kali",
  "total",
  "average",
  "per month",
  "per category",
  "per account",
  "monthly",
  "biggest",
  "largest",
  "smallest",
  "most expensive",
  "cheapest",
  "how many times",
];

/**
 * Module words that own the question instead: "total saldo", "total budget"
 * or "total split bill" must keep reaching their own rule.
 */
const AGGREGATE_UNLESS = [
  "split bill",
  "splitbill",
  "patungan",
  "shared bill",
  "transfer",
  "transfers",
  "saldo",
  "balance",
  "dompet",
  "wallet",
  "budget",
  "anggaran",
  "utang",
  "hutang",
  "piutang",
  "debt",
  "debts",
  "goal",
  "tabungan",
  "investasi",
  "investment",
  "portfolio",
  "portofolio",
  "saham",
  "stock",
  "crypto",
  "kripto",
  "etf",
  "net worth",
  "networth",
  "kekayaan",
  "aset",
  "asset",
  "tagihan",
  "jatuh tempo",
  "due",
  "bill",
  "bills",
  "kartu",
  "card",
];

/**
 * Words with no filter meaning inside an aggregate question: aggregate and
 * range vocabulary, grouping words, type words and filler. Anything left is
 * content the rule cannot resolve (an item/merchant, an unknown adjective).
 */
const AGGREGATE_FILLER_WORDS = new Set([
  // aggregate/metric words
  "total", "totals", "jumlah", "semua", "all", "rata", "average", "avg", "rerata", "mean",
  "terbesar", "terkecil", "paling", "mahal", "murah", "besar", "kecil", "termahal", "termurah",
  "maximum", "max", "minimum", "min", "biggest", "largest", "smallest", "cheapest", "most",
  "expensive", "how", "many", "times", "berapa", "kali", "sering", "frequent",
  // grouping words
  "per", "tiap", "setiap", "each", "bulan", "bulanan", "month", "monthly", "kategori", "category",
  "categories", "akun", "account", "accounts", "tag", "tags",
  // range words
  "hari", "day", "days", "minggu", "week", "weeks", "tahun", "year", "years", "terakhir", "last",
  "past", "previous", "lalu", "ago", "ini", "this", "kemarin", "yesterday", "today", "sejak",
  "sampai", "until", "between", "dari", "from", "ke", "to", "di", "in", "on", "at", "of", "for",
  "sekitar", "about",
  // type words
  "pengeluaran", "expense", "expenses", "belanja", "spending", "spend", "pemasukan", "income",
  "transaksi", "transaction", "transactions", "keluar", "masuk", "gaji", "salary", "jajan",
  // spend verbs
  "beli", "buy", "bayar", "pay", "catat", "record", "pesan", "order",
  // pronouns/filler
  "gue", "gw", "aku", "saya", "ku", "kamu", "you", "my", "mine", "me", "dong", "ya", "sih", "nih",
  "deh", "itu", "that", "apa", "aja", "saja", "the", "a", "an", "is", "are", "was", "ada", "punya",
  "which", "what", "mana", "yang", "dan", "and", "or", "atau", "dengan", "with", "pakai", "using",
  "via", "lewat", "buat", "untuk",
]);

/** A token that is a number or an amount ("3", "50rb", "1,5jt"), never a keyword. */
const AGGREGATE_NUMBER_RE = /^\d+([.,]\d+)?(rb|ribu|k|juta|jt|m)?$/i;

function aggregateGroupBy(normalized: string): "none" | "category" | "account" | "month" | "tag" {
  const has = (phrase: string) => containsPhrase(normalized, phrase);
  if (has("per kategori") || has("per category") || has("tiap kategori")) return "category";
  if (has("per akun") || has("per account") || has("tiap akun")) return "account";
  if (has("per tag") || has("per tags")) return "tag";
  if (has("per bulan") || has("per month") || has("bulanan") || has("monthly")) return "month";
  return "none";
}

function aggregateMetric(normalized: string): "count" | "sum" | "avg" | "max" | "min" {
  const has = (phrase: string) => containsPhrase(normalized, phrase);
  if (has("berapa kali") || has("how many times") || has("jumlah transaksi")) return "count";
  if (has("rata rata") || has("average") || has("rerata") || has("mean")) return "avg";
  if (
    has("terbesar") ||
    has("paling besar") ||
    has("paling mahal") ||
    has("termahal") ||
    has("biggest") ||
    has("largest") ||
    has("most expensive")
  ) {
    return "max";
  }
  if (
    has("terkecil") ||
    has("paling kecil") ||
    has("paling murah") ||
    has("termurah") ||
    has("smallest") ||
    has("cheapest")
  ) {
    return "min";
  }
  return "sum";
}

function aggregateType(normalized: string): "expense" | "income" | undefined {
  const has = (phrase: string) => containsPhrase(normalized, phrase);
  const expense = ["pengeluaran", "belanja", "spending", "expense", "jajan", "keluar"].some(has);
  const income = ["pemasukan", "income", "gaji", "salary"].some(has);
  if (expense && !income) return "expense";
  if (income && !expense) return "income";
  return undefined;
}

/**
 * True when the text still carries content the pure rule cannot resolve (an
 * item/merchant to filter by, an unknown adjective). The planner then stays
 * out: a broad aggregate without that filter would answer a different
 * question, so the model gets to pass its own args instead.
 */
function hasUnresolvedAggregateContent(
  normalized: string,
  nameTokens: ReadonlySet<string>,
): boolean {
  return normalized
    .split(" ")
    .filter((token) => token.length > 1)
    .some(
      (token) =>
        !AGGREGATE_FILLER_WORDS.has(token) &&
        !nameTokens.has(token) &&
        !AGGREGATE_NUMBER_RE.test(token),
    );
}

/**
 * Ordered most specific first: the first rule that matches and resolves its
 * arguments wins. Entity-scoped searches come before generic keywords, and
 * "split bill" is handled before the generic "bill" rule.
 */
export const PLANNER_RULES: PlannerRule[] = [
  {
    id: "web-search",
    // Explicit web-search phrasing only: "cari transaksi" stays a ledger search.
    keywords: [
      "internet",
      "googling",
      "search the web",
      "cari online",
      "browse web",
    ],
    plan: ({ text }) => {
      const query = text
        .replace(
          /^\s*(?:tolong\s+|please\s+)?(?:coba\s+)?(?:cari(?:kan)?|search|googling|browse)\s*(?:di\s+|on\s+)?(?:internet|web|google)?\s*[:\-]?\s*/i,
          "",
        )
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 120);
      return query.length >= 2 ? { tool: "webSearch", args: { query } } : null;
    },
  },
  {
    id: "ledger-aggregate",
    // Explicit aggregate/detail phrasing. Placed before the plain transaction
    // search so "transaksi terbesar di BCA tahun ini" aggregates instead of
    // listing rows; module-owning words are vetoed (see AGGREGATE_UNLESS).
    keywords: AGGREGATE_KEYWORDS,
    unless: AGGREGATE_UNLESS,
    plan: ({ text, normalized, today, candidates }) => {
      const range = parseSpendingRange(text, today);
      // Same rule as the spending fix: an explicit period we cannot parse
      // ("minggu lalu", a month name) must not silently become this month.
      if (!range && hasExplicitRange(text)) return null;
      const from = range?.from ?? `${today.slice(0, 7)}-01`;
      const to = range?.to ?? today;

      const account = matchNamedCandidate(text, candidates.accounts ?? []);
      const category = matchNamedCandidate(text, candidates.categories ?? []);
      const nameTokens = new Set(
        [...(candidates.accounts ?? []), ...(candidates.categories ?? [])].flatMap((entry) =>
          normalizePockyText(entry.name)
            .split(" ")
            .filter(Boolean),
        ),
      );
      if (hasUnresolvedAggregateContent(normalized, nameTokens)) return null;

      const type = aggregateType(normalized);
      const groupBy = aggregateGroupBy(normalized);
      const metric = aggregateMetric(normalized);
      return {
        tool: "queryTransactions",
        args: {
          from,
          to,
          ...(type ? { type } : {}),
          ...(account ? { accountName: account.name } : {}),
          ...(category ? { categoryName: category.name } : {}),
          ...(groupBy !== "none" ? { groupBy } : {}),
          ...(metric !== "sum" ? { metric } : {}),
        },
      };
    },
  },
  {
    id: "transactions-by-account",
    keywords: ["transaksi", "transaction", "transactions"],
    plan: ({ text, candidates }) => {
      const account = matchNamedCandidate(text, candidates.accounts ?? []);
      return account
        ? { tool: "searchTransactions", args: { accountId: account.id } }
        : null;
    },
  },
  {
    id: "transactions-by-category",
    keywords: ["transaksi", "transaction", "transactions"],
    plan: ({ text, candidates }) => {
      const category = matchNamedCandidate(text, candidates.categories ?? []);
      return category
        ? { tool: "searchTransactions", args: { categoryId: category.id } }
        : null;
    },
  },
  {
    id: "split-bills",
    keywords: ["split bill", "splitbill", "patungan", "shared bill"],
    // Only data phrasing: "buat split bill baru" is an action, not a query.
    unless: [
      "buat",
      "bikin",
      "baru",
      "tambah",
      "catat",
      "record",
      "hapus",
      "edit",
      "bayar",
      "selesai",
    ],
    plan: () => ({ tool: "getSplitBillsSummary", args: {} }),
  },
  {
    id: "exchange-rates",
    keywords: ["kurs", "exchange rate", "nilai tukar"],
    plan: ({ normalized }) => {
      const currencies = extractCurrencyCodes(normalized);
      return {
        tool: "getExchangeRates",
        args: currencies.length > 0 ? { currencies } : {},
      };
    },
  },
  {
    id: "transfers",
    keywords: ["transfer", "transfers"],
    plan: ({ normalized }) => {
      const period = resolveTransferPeriod(normalized);
      return period ? { tool: "getTransfersSummary", args: { period } } : null;
    },
  },
  // Utilities analyses: specific phrasings first so "micro spending" or
  // "rasio budget" never falls through to the generic spending/budget rules.
  {
    id: "spending-patterns",
    keywords: [
      "pola belanja",
      "pola pengeluaran",
      "spending pattern",
      "spending patterns",
      "weekday weekend",
    ],
    plan: () => ({ tool: "getSpendingPatterns", args: {} }),
  },
  {
    id: "micro-spending",
    keywords: [
      "micro spending",
      "micro",
      "pengeluaran kecil",
      "belanja kecil",
      "pecahan kecil",
      "jajan kecil",
    ],
    plan: () => ({ tool: "getMicroSpending", args: {} }),
  },
  {
    id: "budget-ratio",
    keywords: [
      "rasio budget",
      "budget ratio",
      "rasio anggaran",
      "alokasi budget",
      "alokasi anggaran",
      "50 30 20",
      "needs wants savings",
    ],
    plan: () => ({ tool: "getBudgetRatio", args: {} }),
  },
  {
    id: "fixed-cost-ratio",
    keywords: ["fixed cost", "biaya tetap", "kewajiban bulanan", "biaya bulanan tetap"],
    plan: () => ({ tool: "getFixedCostRatio", args: {} }),
  },
  {
    id: "safe-to-spend",
    keywords: ["safe to spend", "safe spend", "aman", "safe"],
    plan: ({ normalized }) => {
      const safePhrase =
        containsPhrase(normalized, "safe to spend") ||
        containsPhrase(normalized, "safe spend");
      const safeWord =
        containsPhrase(normalized, "aman") || containsPhrase(normalized, "safe");
      const spendWord =
        containsPhrase(normalized, "belanja") ||
        containsPhrase(normalized, "jajan") ||
        containsPhrase(normalized, "spend");
      return safePhrase || (safeWord && spendWord)
        ? { tool: "getSafeToSpend", args: {} }
        : null;
    },
  },
  {
    id: "age-of-money",
    keywords: ["age of money", "umur uang", "umur duit", "usia uang"],
    plan: () => ({ tool: "getAgeOfMoney", args: {} }),
  },
  {
    id: "data-health",
    keywords: ["data health", "kualitas data", "kesehatan data", "data bersih", "rapi data"],
    plan: () => ({ tool: "getDataHealth", args: {} }),
  },
  {
    id: "purchase-interval",
    keywords: [
      "interval beli",
      "interval pembelian",
      "purchase interval",
      "seberapa sering beli",
      "sekali beli",
      "siklus beli",
      "kapan beli lagi",
      "tiap berapa lama",
    ],
    plan: ({ normalized }) => {
      const keyword = extractPurchaseKeyword(normalized);
      return keyword
        ? { tool: "getPurchaseInterval", args: { keyword } }
        : null;
    },
  },
  {
    id: "spending",
    keywords: ["pengeluaran", "spending", "habis berapa", "keluar berapa", "boros", "expense"],
    plan: ({ text, today }) => {
      const range = parseSpendingRange(text, today);
      if (range) {
        return { tool: "getSpendingSummary", args: { from: range.from, to: range.to } };
      }
      // An explicit period we cannot parse ("kemarin", "minggu lalu",
      // "januari", "sejak ...") must not collapse to this month: no plan, so
      // the model can pass from/to instead of showing the wrong numbers.
      if (hasExplicitRange(text)) return null;
      return { tool: "getSpendingSummary", args: { period: "this_month" } };
    },
  },
  {
    id: "account-balances",
    keywords: ["saldo", "balance", "dompet", "wallet"],
    plan: () => ({ tool: "getAccountBalances", args: {} }),
  },
  {
    id: "budget-status",
    keywords: ["budget", "anggaran"],
    plan: () => ({ tool: "getBudgetStatus", args: {} }),
  },
  {
    id: "due-items",
    keywords: ["tagihan", "jatuh tempo", "due", "bill", "bills", "tenggat"],
    // "split bill" belongs to the split-bill rule (or nowhere when it is an action).
    unless: ["split bill", "splitbill", "patungan", "shared bill"],
    plan: () => ({ tool: "getDueItems", args: { days: 30 } }),
  },
  {
    id: "investments",
    keywords: [
      "investasi",
      "investment",
      "investments",
      "portfolio",
      "portofolio",
      "saham",
      "crypto",
      "kripto",
      "etf",
    ],
    plan: () => ({ tool: "getInvestmentSummary", args: {} }),
  },
  {
    id: "net-worth",
    keywords: ["net worth", "networth", "kekayaan bersih", "kekayaan", "aset", "asset"],
    plan: ({ text, today }) => {
      // A named period maps to the history tool's day window, but only when
      // the period ends today ("3 bulan terakhir"): the tool counts back from
      // today, so "tahun lalu" must not silently become the last 12 months.
      const range = parseSpendingRange(text, today);
      if (range) {
        if (range.to !== today) return null;
        const days = Math.min(365, Math.max(1, inclusiveDayCount(range.from, today)));
        return { tool: "getNetWorthHistory", args: { days } };
      }
      // An explicit period we cannot parse ("minggu lalu", a month name):
      // no plan, so the model can ask or answer instead of showing today only.
      if (hasExplicitRange(text)) return null;
      return { tool: "getNetWorthSummary", args: {} };
    },
  },
  {
    id: "goals",
    keywords: ["goal", "goals", "tabungan", "target tabungan"],
    plan: () => ({ tool: "getGoalsSummary", args: {} }),
  },
  {
    id: "debts",
    keywords: ["utang", "hutang", "piutang", "debt", "debts"],
    plan: () => ({ tool: "getDebtsSummary", args: {} }),
  },
];

/**
 * Plans one read-only tool call for an explicit data question, or null when
 * the message is a how-to question or no rule matches.
 */
export function planToolCall(
  text: string,
  options: { today: string; candidates?: PlannerCandidates },
): PlannedToolCall | null {
  const raw = String(text ?? "");
  const normalized = normalizePockyText(raw);
  if (!normalized) return null;
  if (isHowToQuestion(raw)) return null;
  // A clear action intent with a missing detail: no data summary, the model
  // should ask for the amount/account instead.
  if (isActionIntent(raw)) return null;

  const context: PlannerContext = {
    text: raw,
    normalized,
    today: options.today,
    candidates: options.candidates ?? {},
  };

  for (const rule of PLANNER_RULES) {
    if (!rule.keywords.some((keyword) => containsPhrase(normalized, keyword))) continue;
    if (rule.unless?.some((keyword) => containsPhrase(normalized, keyword))) continue;
    const call = rule.plan(context);
    if (call) return call;
  }
  return null;
}
