/**
 * Progressive tool disclosure (stage 1): the pure search core.
 *
 * The Pocky catalog is larger than what one turn needs, so a turn with many
 * tools declares only its domain's core set plus the `search_tools` meta-tool
 * and loads the rest on demand. This module has no IO and no AI: matching is
 * plain token overlap over the tool name, its description and the domain
 * keywords, with a boost for the routed domain and for exact name matches.
 *
 * It stays independent of the tool registry (`tools.ts` imports the meta-tool
 * definition from here, never the other way around) so it is unit-testable
 * with `node --experimental-strip-types`.
 */
import { z } from "zod";
import { truncateCodePoints } from "./text.ts";
import type { PockyDomain, PockyToolDefinition } from "./types.ts";

/** Name of the meta-tool that loads more tools on demand. */
export const TOOL_SEARCH_TOOL_NAME = "search_tools";

/** Tools one search returns: also the per-search load cap. */
export const TOOL_SEARCH_MAX_RESULTS = 5;

/**
 * Read-side tools offered in one turn at most: the core set, the meta-tool and
 * everything loaded by searches. Proposal tools (action turns) are a separate
 * axis and do not count here.
 */
export const TOOL_SEARCH_MAX_TOTAL = 18;

/** Offered-tool count from which progressive disclosure kicks in (any non-empty domain with discoverable tools). */
export const TOOL_SEARCH_MIN_OFFERED = 1;

/** Most tools kept as core for the routed domain; the rest is discoverable. */
export const TOOL_SEARCH_CORE_MAX = 8;

/** Args of the search_tools meta-tool: one short keyword query. */
export const searchToolsSchema = z.object({
  query: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe('Short keywords, not a sentence (e.g. "investment", "saldo akun").'),
});

/**
 * Domain vocabulary the router never spells in a tool name or description
 * (mostly the Indonesian words users type). Matched like the other text, with
 * a smaller weight than a name hit.
 */
export const TOOL_DOMAIN_KEYWORDS: Record<PockyDomain, readonly string[]> = {
  general: ["umum", "general", "overview", "ringkasan", "summary", "semua", "all", "app", "aplikasi"],
  ledger: [
    "saldo",
    "balance",
    "akun",
    "account",
    "transaksi",
    "transaction",
    "transfer",
    "cashflow",
    "arus",
    "kas",
    "pemasukan",
    "income",
    "pengeluaran",
    "expense",
    "belanja",
    "spending",
    "mutasi",
  ],
  planning: [
    "budget",
    "anggaran",
    "tagihan",
    "bill",
    "bills",
    "due",
    "jatuh",
    "tempo",
    "utang",
    "debt",
    "hutang",
    "piutang",
    "receivable",
    "goal",
    "target",
    "tabungan",
    "savings",
    "recurring",
    "langganan",
    "kartu",
    "card",
    "kredit",
    "credit",
    "statement",
    "cicilan",
    "installment",
  ],
  wealth: [
    "investasi",
    "investment",
    "invest",
    "saham",
    "stock",
    "kripto",
    "crypto",
    "etf",
    "bitcoin",
    "btc",
    "coin",
    "koin",
    "ticker",
    "quote",
    "harga",
    "price",
    "kekayaan",
    "net",
    "worth",
    "aset",
    "asset",
    "kurs",
    "exchange",
    "rate",
    "valas",
    "forex",
  ],
  social: ["split", "bill", "patungan", "bagi", "share", "teman", "friend", "grup", "group"],
  insight: [
    "laporan",
    "report",
    "insight",
    "pola",
    "pattern",
    "tren",
    "trend",
    "analisis",
    "analysis",
    "statistik",
    "stat",
    "tag",
    "micro",
    "kecil",
    "rasio",
    "ratio",
    "aman",
    "safe",
    "umur",
    "age",
    "data",
    "health",
    "kesehatan",
    "siklus",
    "cycle",
    "beli",
    "purchase",
    "keuangan",
    "finansial",
    "financial",
    "snapshot",
    "overview",
  ],
  help: ["bantuan", "help", "cara", "how", "fitur", "feature", "halaman", "page", "panduan", "guide", "faq"],
};

/**
 * Core tools per domain, most useful first. The first TOOL_SEARCH_CORE_MAX
 * entries present in the catalog stay declared on every turn of that domain;
 * everything else (other domain tools included) is discoverable.
 *
 * Rationale: the everyday question of each domain must never need a search
 * round - balances/spending/transfers for the ledger, budget/bills/debts/goals
 * for planning, net worth/investments/rates for wealth - while the long tail
 * (patterns, ratios, tags, health checks...) is one search away.
 */
export const CORE_TOOL_PRIORITY: Record<PockyDomain, readonly string[]> = {
  general: [
    "getFinancialHealthSnapshot",
    "getAccountBalances",
    "getSpendingSummary",
    "getBudgetStatus",
    "getDueItems",
    "getSafeToSpend",
    "queryTransactions",
    "webSearch",
    "getCreditCardStatus",
    "getDebtsSummary",
    "getAppHelp",
  ],
  ledger: [
    "getAccountBalances",
    "searchTransactions",
    "queryTransactions",
    "getSpendingSummary",
    "getTransfersSummary",
  ],
  planning: [
    "getBudgetStatus",
    "getDueItems",
    "getDebtsSummary",
    "getGoalsSummary",
    "getCreditCardStatus",
    "getRecurringSummary",
    "webSearch",
  ],
  wealth: [
    "getNetWorthSummary",
    "getNetWorthHistory",
    "getInvestmentSummary",
    "getExchangeRates",
    "lookupAssetPrice",
    "webSearch",
  ],
  social: ["getSplitBillsSummary"],
  insight: [
    "getFinancialHealthSnapshot",
    "getReportInsights",
    "getSafeToSpend",
    "getSpendingPatterns",
    "getMicroSpending",
    "queryTransactions",
    "getFixedCostRatio",
    "getBudgetRatio",
  ],
  help: ["getAppHelp"],
};

/**
 * Whether progressive disclosure is worth it for a turn:
 * - there must be something left to discover;
 * - and the offered set must reach TOOL_SEARCH_MIN_OFFERED tools (one more
 *   than a small domain): below that, one meta-tool round would cost more
 *   than the declarations it saves.
 *
 * Small domains (balances-sized sets, split bill, help...) keep their full set
 * unchanged.
 */
export function shouldEnableToolSearch(
  domainToolsCount: number,
  discoverableCount: number,
): boolean {
  const offered = Math.max(0, Math.floor(Number(domainToolsCount) || 0));
  const discoverable = Math.max(0, Math.floor(Number(discoverableCount) || 0));
  if (discoverable === 0) return false;
  return offered >= TOOL_SEARCH_MIN_OFFERED;
}

/**
 * The core tools kept for one domain: its priority list, resolved against the
 * catalog, in order and capped at `max` (default TOOL_SEARCH_CORE_MAX). Names
 * missing from the catalog are skipped, so a trimmed catalog never yields an
 * unknown tool.
 */
export function selectCoreTools<T extends PockyToolDefinition>(
  domain: PockyDomain,
  catalog: readonly T[],
  max = TOOL_SEARCH_CORE_MAX,
): T[] {
  const byName = new Map(catalog.map((tool) => [tool.name, tool]));
  const core: T[] = [];
  for (const name of CORE_TOOL_PRIORITY[domain] ?? []) {
    if (core.length >= Math.max(0, max)) break;
    const tool = byName.get(name);
    if (tool) core.push(tool);
  }
  return core;
}

// ---------------------------------------------------------------------------
// Query tokenization and ranking
// ---------------------------------------------------------------------------

/**
 * Words that carry no tool signal ("get", "the", pronouns, filler...). Both
 * languages are covered: the query comes from the model, not the user text,
 * but it may echo either.
 */
const QUERY_STOPWORDS: ReadonlySet<string> = new Set([
  "a", "an", "the", "of", "for", "to", "in", "on", "at", "with", "and", "or", "is", "are",
  "am", "be", "my", "me", "i", "you", "your", "it", "its", "this", "that", "these", "those",
  "get", "list", "show", "give", "find", "please", "data", "info", "information", "tool",
  "tools", "function", "functions", "can", "could", "would", "should", "do", "does", "did",
  "how", "what", "when", "where", "which", "who", "why", "much", "many", "bisa", "apa",
  "yang", "dan", "untuk", "saya", "gue", "aku", "ini", "itu", "di", "ke", "dari", "ada",
  "aja", "saja", "dong", "ya", "kah", "lah", "punya", "lagi",
]);

/** Indonesian/English equivalents users type for the same tool concept. */
const QUERY_SYNONYMS: Record<string, readonly string[]> = {
  saldo: ["balance"],
  akun: ["account"],
  transaksi: ["transaction"],
  pengeluaran: ["spending", "expense"],
  belanja: ["spending"],
  pemasukan: ["income"],
  tagihan: ["bill", "due"],
  utang: ["debt"],
  hutang: ["debt"],
  piutang: ["receivable"],
  tabungan: ["savings", "goal"],
  kartu: ["card"],
  laporan: ["report"],
  pola: ["pattern"],
  kurs: ["exchange", "rate"],
  investasi: ["investment"],
  anggaran: ["budget"],
  langganan: ["recurring"],
  patungan: ["split"],
  bantuan: ["help"],
};

/**
 * Split text into lowercase words, breaking camelCase first so a tool name
 * contributes `account`, `balances`, ... and not one glued token.
 */
function splitWords(text: string): string[] {
  return String(text ?? "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 0);
}

/** Query words worth matching: deduped, stopwords dropped, synonyms added. */
export function tokenizeToolQuery(text: string): string[] {
  const tokens: string[] = [];
  for (const word of splitWords(text)) {
    if (word.length < 2 || QUERY_STOPWORDS.has(word)) continue;
    for (const candidate of [word, ...(QUERY_SYNONYMS[word] ?? [])]) {
      if (!tokens.includes(candidate)) tokens.push(candidate);
    }
  }
  return tokens;
}

/**
 * Whether a query word matches a text word: exact, or a prefix of the longer
 * form with a short suffix (`transaction`/`transactions`,
 * `spend`/`spending`). Short unrelated words never match (`cat` never
 * matches `category`).
 */
function tokenMatches(queryToken: string, targetToken: string): boolean {
  if (queryToken === targetToken) return true;
  const [short, long] =
    queryToken.length <= targetToken.length
      ? [queryToken, targetToken]
      : [targetToken, queryToken];
  if (short.length < 3) return false;
  return long.startsWith(short) && long.length - short.length <= 3;
}

/** Name with no separators or case, for the exact-name comparison. */
function normalizeName(value: string): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

// Ranking weights, documented so a future tweak is a deliberate choice.
const NAME_MATCH_SCORE = 4;
const DESCRIPTION_MATCH_SCORE = 2;
const DOMAIN_KEYWORD_SCORE = 1;
const INITIAL_DOMAIN_BOOST = 2;
const ALL_NAME_TOKENS_BONUS = 3;
const EXACT_NAME_SCORE = 100;
/**
 * Weakest score kept as a hit: a lone domain-keyword match (score 1) is not
 * evidence enough - it would return a whole domain for one vague word.
 */
const MIN_MATCH_SCORE = 2;

function scoreTool(
  tool: PockyToolDefinition,
  queryTokens: readonly string[],
  exactQuery: string,
  initialDomain: PockyDomain | undefined,
): number {
  const nameTokens = splitWords(tool.name);
  const descriptionTokens = splitWords(tool.description);
  const keywordTokens = (TOOL_DOMAIN_KEYWORDS[tool.domain] ?? []).flatMap(splitWords);
  const exactName = exactQuery.length > 0 && normalizeName(tool.name) === exactQuery;

  let score = 0;
  for (const token of queryTokens) {
    if (nameTokens.some((target) => tokenMatches(token, target))) score += NAME_MATCH_SCORE;
    if (descriptionTokens.some((target) => tokenMatches(token, target))) {
      score += DESCRIPTION_MATCH_SCORE;
    }
    if (keywordTokens.some((target) => tokenMatches(token, target))) score += DOMAIN_KEYWORD_SCORE;
  }

  if (score === 0 && !exactName) return 0;
  if (tool.domain === initialDomain) score += INITIAL_DOMAIN_BOOST;
  if (exactName) return score + EXACT_NAME_SCORE;
  if (score < MIN_MATCH_SCORE) return 0;
  if (
    queryTokens.length > 0 &&
    queryTokens.every((token) => nameTokens.some((target) => tokenMatches(token, target)))
  ) {
    score += ALL_NAME_TOKENS_BONUS;
  }
  return score;
}

export interface ToolSearchOptions {
  /** Domain of the turn: its tools get a ranking boost. */
  initialDomain?: PockyDomain;
  /** Max hits; default and hard max TOOL_SEARCH_MAX_RESULTS. */
  limit?: number;
  /** Names already offered: never returned again (the meta-tool never is). */
  exclude?: readonly string[];
}

/** One ranked catalog match: enough to declare it, score kept for tests. */
export interface ToolSearchHit {
  name: string;
  description: string;
  domain: PockyDomain;
  score: number;
}

function clampLimit(limit: number | undefined): number {
  const value = Math.floor(Number(limit));
  if (!Number.isFinite(value) || value < 1) return TOOL_SEARCH_MAX_RESULTS;
  return Math.min(value, TOOL_SEARCH_MAX_RESULTS);
}

/**
 * Rank the catalog for one keyword query and return at most `limit` (5)
 * unique tools. Pure token overlap - no AI, no IO:
 * - name hits weigh more than description hits, which weigh more than a
 *   domain-keyword hit;
 * - the routed domain gets a flat boost;
 * - an exact tool name (case/separators ignored) always wins;
 * - a tool whose name contains every query word gets a small bonus.
 *
 * `search_tools` itself is never a result, and neither is an excluded name,
 * so a second search never re-offers what is already declared.
 */
export function searchTools(
  query: string,
  catalog: readonly PockyToolDefinition[],
  options: ToolSearchOptions = {},
): ToolSearchHit[] {
  const queryTokens = tokenizeToolQuery(query);
  const exactQuery = normalizeName(query);
  if (queryTokens.length === 0 && exactQuery.length === 0) return [];

  const excluded = new Set<string>(options.exclude ?? []);
  excluded.add(TOOL_SEARCH_TOOL_NAME);
  const limit = clampLimit(options.limit);
  const seen = new Set<string>();
  const hits: ToolSearchHit[] = [];

  for (const tool of catalog) {
    const name = String(tool?.name ?? "").trim();
    if (!name || excluded.has(name) || seen.has(name)) continue;
    seen.add(name);
    const score = scoreTool(tool, queryTokens, exactQuery, options.initialDomain);
    if (score <= 0) continue;
    hits.push({ name, description: tool.description, domain: tool.domain, score });
  }

  hits.sort((left, right) => {
    if (right.score !== left.score) return right.score - left.score;
    return left.name.localeCompare(right.name, "en");
  });
  return hits.slice(0, limit);
}

/**
 * The read-side tool set after a search: current names first (they are
 * already declared), then the hits, deduped and capped at `max` (12). The
 * order is stable, so the caller can keep its declaration order.
 */
export function mergeDiscoveredTools(
  current: readonly string[],
  found: readonly string[],
  max = TOOL_SEARCH_MAX_TOTAL,
): string[] {
  const cap = Math.max(0, Math.floor(Number(max) || 0));
  const merged: string[] = [];
  const seen = new Set<string>();
  for (const entry of [...current, ...found]) {
    const name = String(entry ?? "").trim();
    if (!name || seen.has(name)) continue;
    if (merged.length >= cap) break;
    seen.add(name);
    merged.push(name);
  }
  return merged;
}

/** Description cap in a search response: one line, not the whole catalog. */
const HIT_DESCRIPTION_MAX = 140;

/**
 * functionResponse body of a search: name + one-line description + domain of
 * every hit, or an explicit no-match note the model can act on.
 */
export function formatToolSearchHits(
  hits: readonly ToolSearchHit[],
): Record<string, unknown> {
  if (hits.length === 0) {
    return { ok: true, tools: [], message: "No tools matched. Try other words." };
  }
  return {
    ok: true,
    tools: hits.map((hit) => ({
      name: hit.name,
      description: truncateCodePoints(hit.description, HIT_DESCRIPTION_MAX),
      domain: hit.domain,
    })),
  };
}
