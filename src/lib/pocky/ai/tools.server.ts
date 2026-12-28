/**
 * Pocky AI tool implementations (read-only, user-scoped).
 *
 * Every query goes through the caller's RLS client AND an explicit
 * `user_id` filter. Money is always grouped per currency: this module never
 * adds IDR + USD + SGD into one number (the only cross-currency number is the
 * net worth, which is an explicit conversion to the app's canonical IDR base).
 *
 * Outputs are intentionally small (short field names, top-N caps) because they
 * are fed back into the LLM prompt.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { cache } from "react";
import { normalizeCurrencyCode } from "@/lib/constants/currencies";
import {
  deriveBasePayment,
  installmentRemaining,
  resolveScheduleInterval,
  summarizeDebt,
  type DebtScheduleSource,
  type InstallmentLike,
} from "@/lib/debts/debt-schedule";
import { computeNetWorthFromRows, fetchNetWorthRows } from "@/lib/net-worth/compute";
import { getLatestForexRatesAdminWithMeta } from "@/lib/net-worth/forex";
import {
  fetchAssetPrice,
  getAssetPrices,
  type AssetPrice,
} from "@/lib/net-worth/prices";
import {
  buildQueryTransactionsResult,
  computePortfolioHoldingMetrics,
  findPockyTool,
  summarizeNetWorthHistory,
  summarizePortfolioByClass,
  type PockyPeriod,
  type QueryGroupBy,
  type QueryMetric,
  type QueryTransactionInput,
} from "@/lib/pocky/ai/tools";
import {
  boundedCandidateNames,
  matchUniqueAccount,
  resolveCategoryByName,
} from "./action-tools.ts";
import { normalizePockyText } from "./router.ts";
import type { PockyToolCall, PockyToolResult } from "@/lib/pocky/ai/types";
import { previousCalendarRange } from "./range.ts";
import {
  chooseWebSearchSource,
  detectWikipediaLanguage,
  formatWebSearchForModel,
  normalizeWebSearchQuery,
  parseStoredWebSearch,
  shapeTavilyResults,
  shapeWikipediaResults,
  webSearchCacheKey,
  wikipediaSearchUrl,
  type WebSearchPayload,
  type WebSearchShaping,
} from "./web-search.ts";
import { normalizeTag } from "@/lib/tags/tag-utils";
import {
  AGE_RECENT_WINDOW_DAYS,
  AGE_WINDOW_DAYS,
  ageCutoffKey,
  computeAgeOfMoney,
  type AgeEvent,
} from "@/lib/utilities/age-of-money";
import {
  BUDGET_RATIO_TARGETS,
  fromStoredBudgetBucket,
  isExcludedIncomeName,
  monthlyFrom90DayWindow,
  normalizeBudgetCategoryName,
  percentOfAverageIncome,
  resolveBudgetBucket,
  type BudgetBucket,
} from "@/lib/utilities/budget-ratio";
import {
  hasIncompleteItem,
  summarizeDataHealth,
} from "@/lib/utilities/data-health";
import {
  averageMonthlyIncomeFrom90Days,
  emptyFixedCostAggregate,
  fixedCostRatioPct,
  isExcludedIncomeCategory,
  summarizeFixedCosts,
  type DebtFixedCostInput,
  type RecurringFixedCostInput,
} from "@/lib/utilities/fixed-cost-ratio";
import {
  computeMicroSpending,
  microThresholdForMinorUnit,
  type MicroGroup,
  type MicroSpendingRow,
} from "@/lib/utilities/micro-spending";
import { computePurchaseCycle } from "@/lib/utilities/purchase-interval";
import {
  expenseChangePct,
  savingsRatePct,
} from "@/lib/utilities/report-insights";
import {
  daysLeftInMonth,
  isLiquidAccountType,
  monthEndOf,
  recurringObligationsUntil,
  sumInstallmentObligations,
  type InstallmentObligationInput,
  type RecurringObligationInput,
} from "@/lib/utilities/safe-to-spend";
import {
  aggregateSpendingPatterns,
  busiestDisplayDay,
  countWeekdayWeekendDays,
  PATTERNS_WINDOW_DAYS,
  WEEKDAY_SHORT_NAMES,
  type PatternRow,
} from "@/lib/utilities/spending-patterns";
import { summarizeTagRows } from "@/lib/utilities/tag-summary";
import { convertAmountSafe, getCurrencyMinorUnit, roundMoney } from "@/lib/utils/currency";
import {
  computeAssetValuation,
  getMaturityDaysLeft,
  type GeneralizedAssetClass,
} from "@/lib/investments/asset-math";
import {
  DEFAULT_TIME_ZONE,
  diffDateStrings,
  getEndDateStringForPeriod,
  getLocalDateRangeBoundsUTC,
  getPrevMonth,
  getTodayDateStringInTimeZone,
  instantToDateStringInTimeZone,
} from "@/lib/utils/date";
import { getCleanDescription } from "@/lib/utils/description";
import { resolveUserTimeZone } from "@/lib/utils/timezone-server";
import {
  getItemMyTotal,
  normalizeStoredItems,
  parseItemsFromDescription,
} from "@/lib/utils/transaction-items";
import type { Database } from "@/types/database";

type PockySupabase = SupabaseClient<Database>;

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

const PAGE_SIZE = 1_000;
/** Hard cap for ledger scans: 5k rows is far beyond a normal month/year. */
const MAX_PAGES = 5;

interface PageResult<T> {
  data: T[] | null;
  error: unknown;
}

/**
 * Page through a PostgREST query until it is exhausted (or the safety cap is
 * hit). Keeps aggregates exact instead of silently truncating at the API's
 * default 1k-row response limit.
 */
async function collectPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const from = page * PAGE_SIZE;
    const { data, error } = await fetchPage(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    if (!data || data.length === 0) return { rows, truncated: false };
    rows.push(...data);
    if (data.length < PAGE_SIZE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

export interface DateRange {
  startDate: string;
  endDate: string;
}

function addDaysToDateString(dateStr: string, days: number): string {
  const [year, month, day] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function resolvePeriodRange(period: PockyPeriod, today: string): DateRange {
  if (period === "last_month") {
    const startDate = getPrevMonth(`${today.slice(0, 7)}-01`);
    return { startDate, endDate: getEndDateStringForPeriod(startDate) };
  }
  if (period === "this_year") {
    return { startDate: `${today.slice(0, 4)}-01-01`, endDate: today };
  }
  return { startDate: `${today.slice(0, 7)}-01`, endDate: today };
}

/**
 * Comparison window for the current range, aligned on the calendar (see
 * previousCalendarRange in range.ts): a partial month compares against the
 * same days of the previous month instead of a shifted day count. Falls back
 * to the same-length preceding window only when the calendar shift is invalid.
 */
function previousRange(range: DateRange): DateRange {
  const previous = previousCalendarRange({
    from: range.startDate,
    to: range.endDate,
  });
  if (previous) return { startDate: previous.from, endDate: previous.to };
  const length = diffDateStrings(range.startDate, range.endDate) + 1;
  const endDate = addDaysToDateString(range.startDate, -1);
  return { startDate: addDaysToDateString(endDate, -(length - 1)), endDate };
}

/**
 * Effective timezone for one request. React cache() dedupes the settings
 * lookup when a context slice fans out to several tools with the same client.
 *
 * resolveUserTimeZone is the app's single timezone chain: manual setting ->
 * detected device zone -> `pocketly-tz` cookie -> legacy column -> UTC. The
 * cookie is read through next/headers when the request has one; contexts
 * without cookies (background work, tests) simply skip that layer.
 */
const resolveTimeZoneCached = cache(
  async (supabase: PockySupabase, userId: string): Promise<string> => {
    // The settings client shape is structural; instantiating the full
    // Database generic against it is excessively deep (same cast pattern as
    // the forex helper below).
    const timeZone = await resolveUserTimeZone({ supabase: supabase as never, userId });
    return timeZone ?? DEFAULT_TIME_ZONE;
  },
);

export async function resolvePockyTimeZone(
  supabase: PockySupabase,
  userId: string,
): Promise<string> {
  return resolveTimeZoneCached(supabase, userId);
}

async function fetchCategoryNames(
  supabase: PockySupabase,
  userId: string,
  ids: string[],
): Promise<Map<string, string>> {
  const unique = Array.from(new Set(ids)).slice(0, 100);
  if (unique.length === 0) return new Map();
  const { data, error } = await supabase
    .from("categories")
    .select("id, name")
    .eq("user_id", userId)
    .in("id", unique);
  // A failed lookup must not render as "Other" names: the caller surfaces the
  // safe tool-failure line instead of a wrong answer.
  if (error) throw error;
  return new Map((data ?? []).map((row) => [row.id, row.name]));
}

async function fetchAccountNames(
  supabase: PockySupabase,
  userId: string,
  ids: string[],
): Promise<Map<string, string>> {
  const unique = Array.from(new Set(ids)).slice(0, 100);
  if (unique.length === 0) return new Map();
  const { data, error } = await supabase
    .from("accounts")
    .select("id, name")
    .eq("user_id", userId)
    .in("id", unique);
  if (error) throw error;
  return new Map((data ?? []).map((row) => [row.id, row.name]));
}

// ---------------------------------------------------------------------------
// Ledger helpers
// ---------------------------------------------------------------------------

export interface CurrencyBreakdown {
  currency: string;
  amount: number;
}

interface TxAggRow {
  type: string;
  amount: number;
  currency: string;
  category_id: string;
  description: string | null;
}

interface CurrencyAggregate {
  currency: string;
  income: number;
  expense: number;
  count: number;
  categories: Map<string, number>;
  biggestExpense: { amount: number; description: string | null } | null;
}

function addToCurrencyMap(
  map: Map<string, number>,
  currency: string | null | undefined,
  amount: number,
): void {
  const code = normalizeCurrencyCode(currency);
  map.set(code, (map.get(code) ?? 0) + amount);
}

function toCurrencyList(values: Map<string, number>, limit = 8): CurrencyBreakdown[] {
  return Array.from(values, ([currency, amount]) => ({
    currency,
    amount: roundMoney(amount, currency),
  }))
    .filter((entry) => entry.amount !== 0)
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
    .slice(0, limit);
}

function aggregateTransactions(rows: TxAggRow[]): Map<string, CurrencyAggregate> {
  const map = new Map<string, CurrencyAggregate>();
  for (const row of rows) {
    const currency = normalizeCurrencyCode(row.currency);
    let aggregate = map.get(currency);
    if (!aggregate) {
      aggregate = {
        currency,
        income: 0,
        expense: 0,
        count: 0,
        categories: new Map(),
        biggestExpense: null,
      };
      map.set(currency, aggregate);
    }
    const amount = Math.abs(Number(row.amount) || 0);
    aggregate.count += 1;
    if (row.type === "income") {
      aggregate.income += amount;
    } else {
      aggregate.expense += amount;
      if (row.category_id) {
        aggregate.categories.set(
          row.category_id,
          (aggregate.categories.get(row.category_id) ?? 0) + amount,
        );
      }
      if (!aggregate.biggestExpense || amount > aggregate.biggestExpense.amount) {
        aggregate.biggestExpense = { amount, description: row.description };
      }
    }
  }
  for (const aggregate of map.values()) {
    aggregate.income = roundMoney(aggregate.income, aggregate.currency);
    aggregate.expense = roundMoney(aggregate.expense, aggregate.currency);
  }
  return map;
}

async function buildTopCategories(
  supabase: PockySupabase,
  userId: string,
  aggregates: Map<string, CurrencyAggregate>,
  perCurrency = 5,
): Promise<Map<string, Array<{ name: string; amount: number }>>> {
  const picks = new Map<string, Array<[string, number]>>();
  const ids: string[] = [];
  for (const [currency, aggregate] of aggregates) {
    const top = Array.from(aggregate.categories.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, perCurrency);
    picks.set(currency, top);
    ids.push(...top.map(([id]) => id));
  }
  const names = await fetchCategoryNames(supabase, userId, ids);
  return new Map(
    Array.from(picks, ([currency, top]) => [
      currency,
      top.map(([id, amount]) => ({
        name: names.get(id) ?? "Other",
        amount: roundMoney(amount, currency),
      })),
    ]),
  );
}

async function fetchTransactionsInRange(
  supabase: PockySupabase,
  userId: string,
  range: DateRange,
  timeZone: string,
): Promise<{ rows: TxAggRow[]; truncated: boolean }> {
  const { startUtc, endUtcExclusive } = getLocalDateRangeBoundsUTC(
    range.startDate,
    range.endDate,
    timeZone,
  );
  return collectPages<TxAggRow>((from, to) =>
    supabase
      .from("transactions")
      .select("type, amount, currency, category_id, description")
      .eq("user_id", userId)
      .gte("transaction_date", startUtc)
      .lt("transaction_date", endUtcExclusive)
      .order("transaction_date", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
  );
}

// ---------------------------------------------------------------------------
// Ledger tools
// ---------------------------------------------------------------------------

export interface AccountBalancesResult {
  accountCount: number;
  accounts: Array<{ name: string; type: string; currency: string; balance: number }>;
  /** Cash-like balances per currency: active bank/cash/e-wallet accounts. */
  liquidByCurrency: CurrencyBreakdown[];
  /** Credit card debt per currency as a positive outstanding amount. */
  cardOutstandingByCurrency: CurrencyBreakdown[];
  /** True when the account scan hit its safety cap (totals are partial). */
  truncated?: boolean;
}

async function runAccountBalances(
  supabase: PockySupabase,
  userId: string,
): Promise<AccountBalancesResult> {
  // Paged instead of a silent `.limit(50)`: accountCount and the per-currency
  // totals stay exact for users with many accounts.
  const { rows, truncated } = await collectPages<{
    name: string;
    type: string;
    currency: string;
    current_balance: number | null;
    is_active: boolean | null;
  }>((from, to) =>
    supabase
      .from("accounts")
      .select("name, type, currency, current_balance, is_active")
      .eq("user_id", userId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
  );

  const active = rows.filter((account) => account.is_active !== false);
  const liquidTotals = new Map<string, number>();
  const cardTotals = new Map<string, number>();
  for (const account of active) {
    const balance = Number(account.current_balance) || 0;
    if (account.type === "credit_card") {
      // Cards are liabilities: a negative balance is outstanding debt, kept
      // apart from liquid assets instead of reducing them.
      addToCurrencyMap(cardTotals, account.currency, Math.max(0, -balance));
    } else if (isLiquidAccountType(account.type)) {
      // Same definition as the Utilities: bank/cash/e-wallet only, so
      // investment balances never inflate spendable cash.
      addToCurrencyMap(liquidTotals, account.currency, balance);
    }
  }
  return {
    accountCount: active.length,
    accounts: active.slice(0, 20).map((account) => ({
      name: account.name,
      type: account.type,
      currency: normalizeCurrencyCode(account.currency),
      balance: roundMoney(Number(account.current_balance) || 0, account.currency),
    })),
    liquidByCurrency: toCurrencyList(liquidTotals),
    cardOutstandingByCurrency: toCurrencyList(cardTotals),
    ...(truncated ? { truncated: true } : {}),
  };
}

export interface TransactionSearchResult {
  count: number;
  hasMore: boolean;
  rows: Array<{
    date: string;
    description: string | null;
    amount: number;
    currency: string;
    type: string;
    category: string | null;
    account: string | null;
  }>;
}

const SEARCH_COLUMNS =
  "id, description, amount, currency, type, transaction_date, category_id, account_id";

/**
 * Transaction ids that touch `accountId` in any split leg. Account membership
 * lives in `transaction_splits` (migration 056): `transactions.account_id` only
 * stores the primary leg, so the legs are the source of truth for which
 * account a transaction belongs to (same rule as the app's transaction list).
 */
async function fetchAccountTransactionIds(
  supabase: PockySupabase,
  userId: string,
  accountId: string,
): Promise<{ ids: string[]; truncated: boolean }> {
  const { rows, truncated } = await collectPages<{ transaction_id: string }>((from, to) =>
    supabase
      .from("transaction_splits")
      .select("transaction_id")
      .eq("user_id", userId)
      .eq("account_id", accountId)
      .order("transaction_id", { ascending: true })
      .range(from, to),
  );
  return { ids: Array.from(new Set(rows.map((row) => row.transaction_id))), truncated };
}

/**
 * Max transaction ids per `.in(...)` filter. 5k ids in one PostgREST URL would
 * blow the request size, so the account filter runs in bounded chunks and the
 * per-chunk top rows are merged back into one ordered page.
 */
const ACCOUNT_FILTER_CHUNK_SIZE = 100;

interface SearchRow {
  id: string;
  description: string | null;
  amount: number;
  currency: string;
  type: string;
  transaction_date: string;
  category_id: string;
  account_id: string;
}

async function runSearchTransactions(
  supabase: PockySupabase,
  userId: string,
  args: Record<string, unknown>,
): Promise<TransactionSearchResult> {
  const limit = Number(args.limit) || 5;
  const query = typeof args.query === "string" ? args.query : undefined;
  const categoryId = typeof args.categoryId === "string" ? args.categoryId : undefined;
  const accountId = typeof args.accountId === "string" ? args.accountId : undefined;
  const from = typeof args.from === "string" ? args.from : undefined;
  const to = typeof args.to === "string" ? args.to : undefined;

  const timeZone = await resolvePockyTimeZone(supabase, userId);

  // Immutable PostgREST builders: each call starts from the same filters.
  const buildRequest = () => {
    let request = supabase
      .from("transactions")
      .select(SEARCH_COLUMNS)
      .eq("user_id", userId);
    if (query) {
      // Escape LIKE wildcards so the user's text is matched literally.
      const pattern = `%${query.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
      request = request.ilike("description", pattern);
    }
    if (categoryId) request = request.eq("category_id", categoryId);
    if (from || to) {
      const { startUtc, endUtcExclusive } = getLocalDateRangeBoundsUTC(
        from ?? "",
        to ?? "",
        timeZone,
      );
      request = request.gte("transaction_date", startUtc).lt("transaction_date", endUtcExclusive);
    }
    return request;
  };

  let rows: SearchRow[];
  let hasMore: boolean;
  if (accountId) {
    const accountIds = await fetchAccountTransactionIds(supabase, userId, accountId);
    // No leg for this account: skip the transactions query entirely.
    if (accountIds.ids.length === 0) return { count: 0, hasMore: false, rows: [] };
    const merged: SearchRow[] = [];
    for (let offset = 0; offset < accountIds.ids.length; offset += ACCOUNT_FILTER_CHUNK_SIZE) {
      const chunk = accountIds.ids.slice(offset, offset + ACCOUNT_FILTER_CHUNK_SIZE);
      const { data, error } = await buildRequest()
        .in("id", chunk)
        .order("transaction_date", { ascending: false })
        .order("id", { ascending: false })
        .limit(limit + 1);
      if (error) throw error;
      merged.push(...((data ?? []) as SearchRow[]));
    }
    merged.sort(
      (a, b) =>
        b.transaction_date.localeCompare(a.transaction_date) || b.id.localeCompare(a.id),
    );
    rows = merged.slice(0, limit);
    // A truncated id list also hides possible matches.
    hasMore = merged.length > limit || accountIds.truncated;
  } else {
    const { data, error } = await buildRequest()
      .order("transaction_date", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit);
    if (error) throw error;
    rows = (data ?? []) as SearchRow[];
    hasMore = rows.length === limit;
  }

  const accountIdsToName = rows.map((row) => row.account_id);
  // With an account filter the row may have matched through a secondary split
  // leg: show the account that actually matched, not the primary one.
  if (accountId) accountIdsToName.push(accountId);
  const [categoryNames, accountNames] = await Promise.all([
    fetchCategoryNames(supabase, userId, rows.map((row) => row.category_id)),
    fetchAccountNames(supabase, userId, accountIdsToName),
  ]);

  return {
    count: rows.length,
    hasMore,
    rows: rows.map((row) => ({
      date: instantToDateStringInTimeZone(row.transaction_date, timeZone),
      description: row.description ? row.description.slice(0, 80) : null,
      amount: roundMoney(Number(row.amount) || 0, row.currency),
      currency: normalizeCurrencyCode(row.currency),
      type: row.type,
      category: categoryNames.get(row.category_id) ?? null,
      account:
        (accountId ? accountNames.get(accountId) : null) ??
        accountNames.get(row.account_id) ??
        null,
    })),
  };
}

/** Period comparison of one currency in the spending summary. */
export interface SpendingCurrencyComparison {
  /**
   * ok: the previous window was read completely;
   * partial_previous: its scan was capped, so deltas are a lower bound;
   * no_previous_data: nothing was recorded there, so no delta is claimed.
   */
  status: "ok" | "partial_previous" | "no_previous_data";
  previous: {
    income: number;
    expense: number;
    net: number;
    transactionCount: number;
  } | null;
  delta: {
    income: { amount: number; pct: number | null };
    expense: { amount: number; pct: number | null };
    /** Net can change sign: its percentage would mislead, always null. */
    net: { amount: number; pct: null };
  } | null;
  /** Biggest absolute expense changes, category by category (max 3). */
  expenseDrivers: Array<{
    name: string;
    current: number;
    previous: number;
    delta: number;
    pct: number | null;
  }>;
}

export interface SpendingSummaryResult {
  period: PockyPeriod | "custom";
  range: DateRange;
  /** The equally-long window right before `range` (calendar-aligned). */
  compareRange?: DateRange;
  byCurrency: Array<{
    currency: string;
    income: number;
    expense: number;
    net: number;
    transactionCount: number;
    topCategories: Array<{ name: string; amount: number }>;
    comparison?: SpendingCurrencyComparison;
  }>;
  /** Expense totals of the canonical system categories (money movements). */
  systemCategories?: Array<{ name: string; currency: string; amount: number }>;
  /** Totals are complete: the row scan behind them was not capped. */
  totalsComplete?: boolean;
  truncated?: boolean;
}

/** Categories that move money rather than represent discretionary spending. */
const SYSTEM_CATEGORY_NAMES = new Set(["Loan & Debt", "Savings", "Discrepancy", "Transfer Fee"]);

/**
 * Expense totals for the canonical system categories, matched by NAME through
 * the categories table (never hardcoded ids), split per currency.
 */
async function buildSystemCategories(
  supabase: PockySupabase,
  userId: string,
  aggregates: Map<string, CurrencyAggregate>,
): Promise<Array<{ name: string; currency: string; amount: number }>> {
  const ids = Array.from(
    new Set(
      Array.from(aggregates.values()).flatMap((aggregate) =>
        Array.from(aggregate.categories.keys()),
      ),
    ),
  );
  if (ids.length === 0) return [];
  // fetchCategoryNames caps one lookup at 100 ids, so chunk to classify them all.
  const names = new Map<string, string>();
  for (let offset = 0; offset < ids.length; offset += 100) {
    const chunk = await fetchCategoryNames(supabase, userId, ids.slice(offset, offset + 100));
    for (const [id, name] of chunk) names.set(id, name);
  }
  const totals = new Map<string, { name: string; currency: string; amount: number }>();
  for (const aggregate of aggregates.values()) {
    for (const [categoryId, amount] of aggregate.categories) {
      const name = names.get(categoryId);
      if (!name || !SYSTEM_CATEGORY_NAMES.has(name)) continue;
      const key = `${name}:${aggregate.currency}`;
      const entry = totals.get(key) ?? { name, currency: aggregate.currency, amount: 0 };
      entry.amount += amount;
      totals.set(key, entry);
    }
  }
  return Array.from(totals.values())
    .map((entry) => ({ ...entry, amount: roundMoney(entry.amount, entry.currency) }))
    .sort((a, b) => b.amount - a.amount);
}

/** One-decimal percentage change, or null when the previous figure is 0. */
function changePct(delta: number, previous: number): number | null {
  if (!(Math.abs(previous) > 0)) return null;
  return Math.round((delta / previous) * 1000) / 10;
}

/**
 * Compares one currency with the equally-long previous window: totals, deltas
 * (percentages never for net, which can change sign) and the three biggest
 * expense drivers. Everything is computed here in code from tool rows - the
 * model only quotes it.
 */
async function buildSpendingComparison(args: {
  supabase: PockySupabase;
  userId: string;
  currency: string;
  current: CurrencyAggregate | undefined;
  previous: CurrencyAggregate | undefined;
  previousIncomplete: boolean;
}): Promise<SpendingCurrencyComparison> {
  const { currency } = args;
  const current = args.current;
  const previous = args.previous;
  const previousIncome = previous?.income ?? 0;
  const previousExpense = previous?.expense ?? 0;
  const previousCount = previous?.count ?? 0;
  const hasPrevious = previousCount > 0 || previousIncome !== 0 || previousExpense !== 0;
  if (!hasPrevious) {
    return { status: "no_previous_data", previous: null, delta: null, expenseDrivers: [] };
  }
  const currentIncome = current?.income ?? 0;
  const currentExpense = current?.expense ?? 0;
  const previousNet = roundMoney(previousIncome - previousExpense, currency);
  const currentNet = roundMoney(currentIncome - currentExpense, currency);
  const expenseDelta = roundMoney(currentExpense - previousExpense, currency);
  const incomeDelta = roundMoney(currentIncome - previousIncome, currency);

  const categoryIds = new Set([
    ...(current?.categories.keys() ?? []),
    ...(previous?.categories.keys() ?? []),
  ]);
  const drivers = Array.from(categoryIds)
    .map((id) => ({
      id,
      current: current?.categories.get(id) ?? 0,
      previous: previous?.categories.get(id) ?? 0,
    }))
    .map((row) => ({ ...row, delta: roundMoney(row.current - row.previous, currency) }))
    .filter((row) => row.delta !== 0)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
    .slice(0, 3);
  const names = await fetchCategoryNames(
    args.supabase,
    args.userId,
    drivers.map((row) => row.id),
  );

  return {
    status: args.previousIncomplete ? "partial_previous" : "ok",
    previous: {
      income: previousIncome,
      expense: previousExpense,
      net: previousNet,
      transactionCount: previousCount,
    },
    delta: {
      income: { amount: incomeDelta, pct: changePct(incomeDelta, previousIncome) },
      expense: {
        amount: expenseDelta,
        // A capped previous scan gives no trustworthy percentage.
        pct: args.previousIncomplete ? null : changePct(expenseDelta, previousExpense),
      },
      net: { amount: roundMoney(currentNet - previousNet, currency), pct: null },
    },
    expenseDrivers: drivers.map((row) => ({
      name: names.get(row.id) ?? "Other",
      current: row.current,
      previous: row.previous,
      delta: row.delta,
      pct: args.previousIncomplete ? null : changePct(row.delta, row.previous),
    })),
  };
}

async function runSpendingSummary(
  supabase: PockySupabase,
  userId: string,
  args: Record<string, unknown>,
): Promise<SpendingSummaryResult> {
  const period = (args.period as PockyPeriod) ?? "this_month";
  const timeZone = await resolvePockyTimeZone(supabase, userId);
  const today = getTodayDateStringInTimeZone(timeZone);
  // Explicit from/to wins over the fixed period so "3 bulan terakhir" works;
  // the schema guarantees both or neither, order, and the 366-day cap.
  const from = typeof args.from === "string" ? args.from : undefined;
  const to = typeof args.to === "string" ? args.to : undefined;
  const isCustom = Boolean(from && to);
  const range: DateRange = isCustom
    ? { startDate: from as string, endDate: to as string }
    : resolvePeriodRange(period, today);
  const { rows, truncated } = await fetchTransactionsInRange(supabase, userId, range, timeZone);
  const aggregates = aggregateTransactions(rows);
  // The equally-long previous window: the comparison the answer needs so the
  // model never has to compute deltas itself.
  const compareRange = previousRange(range);
  const { rows: previousRows, truncated: previousTruncated } =
    await fetchTransactionsInRange(supabase, userId, compareRange, timeZone);
  const previousAggregates = aggregateTransactions(previousRows);
  const [topCategories, systemCategories] = await Promise.all([
    buildTopCategories(supabase, userId, aggregates),
    buildSystemCategories(supabase, userId, aggregates),
  ]);

  const currencies = Array.from(
    new Set([...aggregates.keys(), ...previousAggregates.keys()]),
  );
  const byCurrency: SpendingSummaryResult["byCurrency"] = [];
  for (const currency of currencies) {
    const aggregate = aggregates.get(currency);
    const income = aggregate?.income ?? 0;
    const expense = aggregate?.expense ?? 0;
    byCurrency.push({
      currency,
      income,
      expense,
      net: roundMoney(income - expense, currency),
      transactionCount: aggregate?.count ?? 0,
      topCategories: topCategories.get(currency) ?? [],
      comparison: await buildSpendingComparison({
        supabase,
        userId,
        currency,
        current: aggregate,
        previous: previousAggregates.get(currency),
        previousIncomplete: previousTruncated,
      }),
    });
  }
  byCurrency.sort((a, b) => b.expense - a.expense);

  return {
    period: isCustom ? "custom" : period,
    range,
    compareRange,
    byCurrency,
    ...(systemCategories.length > 0 ? { systemCategories } : {}),
    // Totals are only complete when the scan behind them was not capped.
    totalsComplete: !truncated,
    ...(truncated ? { truncated: true } : {}),
  };
}

// ---------------------------------------------------------------------------
// Flexible ledger query (queryTransactions)
// ---------------------------------------------------------------------------

interface QueryTxScanRow {
  id: string;
  description: string | null;
  amount: number;
  currency: string;
  type: string;
  transaction_date: string;
  category_id: string;
  account_id: string;
  tags: string[];
}

const QUERY_TX_COLUMNS =
  "id, description, amount, currency, type, transaction_date, category_id, account_id, tags";

/**
 * Every transaction of the range, paged through the shared 1000-row fetcher
 * (hard cap 5000 rows, reported as `truncated`). Filters are applied by the
 * caller on these rows so one scan serves every grouping and metric.
 *
 * Newest first: if the cap is hit, the kept rows are the most recent ones, so
 * the detail list stays useful and `truncated` warns that totals are partial.
 */
async function fetchQueryTransactionsInRange(
  supabase: PockySupabase,
  userId: string,
  range: DateRange,
  timeZone: string,
): Promise<{ rows: QueryTxScanRow[]; truncated: boolean }> {
  const { startUtc, endUtcExclusive } = getLocalDateRangeBoundsUTC(
    range.startDate,
    range.endDate,
    timeZone,
  );
  return collectPages<QueryTxScanRow>((from, to) =>
    supabase
      .from("transactions")
      .select(QUERY_TX_COLUMNS)
      .eq("user_id", userId)
      .gte("transaction_date", startUtc)
      .lt("transaction_date", endUtcExclusive)
      .order("transaction_date", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to),
  );
}

/** Account directory for name resolution and group labels (bounded). */
async function fetchQueryAccountRows(
  supabase: PockySupabase,
  userId: string,
): Promise<Array<{ id: string; name: string; currency: string }>> {
  const { data, error } = await supabase
    .from("accounts")
    .select("id, name, currency")
    .eq("user_id", userId)
    .order("name", { ascending: true })
    .limit(500);
  if (error) throw error;
  return data ?? [];
}

/** Category directory for name resolution and group labels (bounded). */
async function fetchQueryCategoryRows(
  supabase: PockySupabase,
  userId: string,
): Promise<Array<{ id: string; name: string; type: string }>> {
  const { data, error } = await supabase
    .from("categories")
    .select("id, name, type")
    .eq("user_id", userId)
    .order("name", { ascending: true })
    .limit(500);
  if (error) throw error;
  return data ?? [];
}

/**
 * Factual resolution failure, same idea as the proposal tools: what was asked,
 * what plausibly matched (or the bounded list of valid names). It is data the
 * model reads, never imperative guidance.
 */
function nameResolutionError(
  kind: "account" | "category",
  name: string,
  pool: ReadonlyArray<{ name: string }>,
): string {
  const wanted = normalizePockyText(name);
  const matches = pool.filter((entry) => {
    const candidate = normalizePockyText(entry.name);
    return (
      candidate.length > 0 &&
      wanted.length > 0 &&
      (candidate === wanted || candidate.includes(wanted) || wanted.includes(candidate))
    );
  });
  return JSON.stringify(
    matches.length > 0
      ? { error: "ambiguous", kind, name, matches: boundedCandidateNames(matches) }
      : { error: `unknown_${kind}`, kind, name, available: boundedCandidateNames(pool) },
  );
}

/**
 * queryTransactions: one bounded range scan, in-memory filters (type,
 * account, category, tag, description keyword), then the pure aggregation.
 * An unknown account/category name is a factual tool error, not a guess.
 */
async function runQueryTransactions(
  supabase: PockySupabase,
  userId: string,
  args: Record<string, unknown>,
): Promise<PockyToolResult> {
  const from = String(args.from ?? "");
  const to = String(args.to ?? "");
  const type = args.type === "income" || args.type === "expense" ? args.type : undefined;
  const groupBy = (args.groupBy as QueryGroupBy | undefined) ?? "none";
  const metric = (args.metric as QueryMetric | undefined) ?? "sum";
  const limit = Number(args.limit) || 5;
  const timeZone = await resolvePockyTimeZone(supabase, userId);

  const [accounts, categories] = await Promise.all([
    fetchQueryAccountRows(supabase, userId),
    fetchQueryCategoryRows(supabase, userId),
  ]);

  let accountId: string | null = null;
  if (typeof args.accountName === "string" && args.accountName.trim()) {
    const account = matchUniqueAccount(args.accountName, accounts);
    if (!account) {
      return { ok: false, error: nameResolutionError("account", args.accountName, accounts) };
    }
    accountId = account.id;
  }

  let categoryId: string | null = null;
  if (typeof args.categoryName === "string" && args.categoryName.trim()) {
    const category = resolveCategoryByName(args.categoryName, categories);
    if (!category) {
      return { ok: false, error: nameResolutionError("category", args.categoryName, categories) };
    }
    categoryId = category.id;
  }

  const { rows, truncated } = await fetchQueryTransactionsInRange(
    supabase,
    userId,
    { startDate: from, endDate: to },
    timeZone,
  );

  // Account membership lives in the split legs (migration 056): a transaction
  // can belong to the named account through a secondary leg.
  let accountTransactionIds: Set<string> | null = null;
  let legsTruncated = false;
  if (accountId) {
    const legs = await fetchAccountTransactionIds(supabase, userId, accountId);
    accountTransactionIds = new Set(legs.ids);
    legsTruncated = legs.truncated;
  }

  const tag = typeof args.tag === "string" ? normalizeTag(args.tag) : null;
  const keyword =
    typeof args.keyword === "string" && args.keyword.trim()
      ? args.keyword.trim().toLowerCase()
      : null;
  const categoryNames = new Map(categories.map((entry) => [entry.id, entry.name]));
  const accountNames = new Map(accounts.map((entry) => [entry.id, entry.name]));

  const filtered: QueryTransactionInput[] = [];
  for (const row of rows) {
    if (type && row.type !== type) continue;
    if (accountId && row.account_id !== accountId && !accountTransactionIds?.has(row.id)) {
      continue;
    }
    if (categoryId && row.category_id !== categoryId) continue;
    if (tag && !(row.tags ?? []).some((entry) => normalizeTag(entry) === tag)) continue;
    if (keyword && !String(row.description ?? "").toLowerCase().includes(keyword)) continue;
    filtered.push({
      date: instantToDateStringInTimeZone(row.transaction_date, timeZone),
      type: row.type,
      amount: Math.abs(Number(row.amount) || 0),
      currency: normalizeCurrencyCode(row.currency),
      category: row.category_id ? (categoryNames.get(row.category_id) ?? null) : null,
      account: row.account_id ? (accountNames.get(row.account_id) ?? null) : null,
      tags: row.tags ?? [],
      description: row.description,
    });
  }

  return {
    ok: true,
    data: buildQueryTransactionsResult(filtered, {
      range: { from, to },
      groupBy,
      metric,
      limit,
      // Either scan hitting its cap makes the numbers partial.
      truncated: truncated || legsTruncated,
    }),
  };
}

export interface TransfersSummaryResult {
  period: PockyPeriod;
  range: DateRange;
  transferCount: number;
  byCurrency: CurrencyBreakdown[];
  topPairs: Array<{ from: string; to: string; count: number }>;
  truncated?: boolean;
}

async function runTransfersSummary(
  supabase: PockySupabase,
  userId: string,
  args: Record<string, unknown>,
): Promise<TransfersSummaryResult> {
  const period = (args.period as PockyPeriod) ?? "this_month";
  const timeZone = await resolvePockyTimeZone(supabase, userId);
  const today = getTodayDateStringInTimeZone(timeZone);
  const range = resolvePeriodRange(period, today);
  const { startUtc, endUtcExclusive } = getLocalDateRangeBoundsUTC(
    range.startDate,
    range.endDate,
    timeZone,
  );

  const { rows, truncated } = await collectPages<{
    from_currency: string;
    to_currency: string;
    amount: number;
    fee_amount: number;
    fee_currency?: string | null;
  }>((from, to) =>
    supabase
      .from("transfers")
      .select("from_currency, to_currency, amount, fee_amount, fee_currency")
      .eq("user_id", userId)
      .gte("transfer_date", startUtc)
      .lt("transfer_date", endUtcExclusive)
      .order("transfer_date", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
  );

  const totals = new Map<string, number>();
  const pairs = new Map<string, number>();
  for (const row of rows) {
    const fromCurrency = normalizeCurrencyCode(row.from_currency);
    const toCurrency = normalizeCurrencyCode(row.to_currency);
    addToCurrencyMap(totals, fromCurrency, Number(row.amount) || 0);
    addToCurrencyMap(
      totals,
      row.fee_currency ?? fromCurrency,
      Number(row.fee_amount) || 0,
    );
    const pairKey = `${fromCurrency}>${toCurrency}`;
    pairs.set(pairKey, (pairs.get(pairKey) ?? 0) + 1);
  }

  return {
    period,
    range,
    transferCount: rows.length,
    byCurrency: toCurrencyList(totals),
    topPairs: Array.from(pairs, ([pair, count]) => {
      const [from, to] = pair.split(">");
      return { from, to, count };
    })
      .sort((a, b) => b.count - a.count)
      .slice(0, 5),
    ...(truncated ? { truncated: true } : {}),
  };
}

// ---------------------------------------------------------------------------
// Planning tools
// ---------------------------------------------------------------------------

export interface BudgetStatusResult {
  periodStart: string;
  totalBudgets: number;
  overCount: number;
  nearCount: number;
  byCurrency: Array<{ currency: string; limit: number; spent: number }>;
  budgets: Array<{
    category: string;
    currency: string;
    limit: number;
    spent: number;
    pct: number;
  }>;
  /** True when the ledger fallback hit its scan cap: spent numbers are partial. */
  truncated?: boolean;
}

async function runBudgetStatus(
  supabase: PockySupabase,
  userId: string,
): Promise<BudgetStatusResult> {
  const timeZone = await resolvePockyTimeZone(supabase, userId);
  const today = getTodayDateStringInTimeZone(timeZone);
  const periodStart = `${today.slice(0, 7)}-01`;
  const periodEnd = getEndDateStringForPeriod(periodStart);
  const { startUtc, endUtcExclusive } = getLocalDateRangeBoundsUTC(
    periodStart,
    periodEnd,
    timeZone,
  );

  const { data: budgetRows, error } = await supabase
    .from("budgets")
    .select("category_id, amount, currency")
    .eq("user_id", userId)
    .eq("period_start_date", periodStart)
    .gt("amount", 0)
    .order("amount", { ascending: false })
    .limit(100);
  if (error) throw error;

  // Actuals per `${categoryId}:${currency}`. Prefer the DB-side aggregate
  // (migration 039) and fall back to scanning this period's ledger rows.
  const actuals = new Map<string, number>();
  let usedRpc = false;
  try {
    // Keep the call as a member expression `(supabase.rpc)(...)`: the cast is
    // erased at runtime, so `this` still binds to the client. Assigning the
    // method to a variable first would lose `this`.
    const result = await (
      supabase.rpc as unknown as (
        fn: string,
        params: Record<string, unknown>,
      ) => Promise<{
        data: Array<{ category_id: string; currency: string; total_amount: number | string }> | null;
        error: unknown;
      }>
    )("get_budget_actuals", { p_start: startUtc, p_end: endUtcExclusive });
    if (!result.error && result.data) {
      usedRpc = true;
      for (const row of result.data) {
        actuals.set(
          `${row.category_id}:${normalizeCurrencyCode(row.currency)}`,
          Number(row.total_amount) || 0,
        );
      }
    }
  } catch {
    // Fallback below.
  }
  let fallbackTruncated = false;
  if (!usedRpc) {
    const { rows, truncated } = await fetchTransactionsInRange(
      supabase,
      userId,
      { startDate: periodStart, endDate: periodEnd },
      timeZone,
    );
    fallbackTruncated = truncated;
    for (const row of rows) {
      if (row.type !== "expense" || !row.category_id) continue;
      const currency = normalizeCurrencyCode(row.currency);
      const key = `${row.category_id}:${currency}`;
      actuals.set(key, (actuals.get(key) ?? 0) + Math.abs(Number(row.amount) || 0));
    }
  }

  const names = await fetchCategoryNames(
    supabase,
    userId,
    (budgetRows ?? []).map((row) => row.category_id),
  );
  const totals = new Map<string, { limit: number; spent: number }>();
  let overCount = 0;
  let nearCount = 0;
  const rows = (budgetRows ?? []).map((row) => {
    const currency = normalizeCurrencyCode(row.currency);
    const limit = roundMoney(Number(row.amount) || 0, currency);
    const spent = roundMoney(actuals.get(`${row.category_id}:${currency}`) ?? 0, currency);
    const pct = limit > 0 ? Math.round((spent / limit) * 100) : 0;
    if (pct >= 100) overCount += 1;
    else if (pct >= 80) nearCount += 1;
    const total = totals.get(currency) ?? { limit: 0, spent: 0 };
    total.limit += limit;
    total.spent += spent;
    totals.set(currency, total);
    return { category: names.get(row.category_id) ?? "Other", currency, limit, spent, pct };
  });

  return {
    periodStart,
    totalBudgets: rows.length,
    overCount,
    nearCount,
    byCurrency: Array.from(totals, ([currency, total]) => ({
      currency,
      limit: roundMoney(total.limit, currency),
      spent: roundMoney(total.spent, currency),
    })).sort((a, b) => b.limit - a.limit),
    budgets: rows.sort((a, b) => b.pct - a.pct).slice(0, 12),
    ...(fallbackTruncated ? { truncated: true } : {}),
  };
}

export interface DueItem {
  kind: "recurring" | "debt" | "installment" | "card";
  title: string;
  amount: number;
  currency: string;
  dueDate: string;
  overdue: boolean;
  minPayment?: number;
}

export interface DueItemsResult {
  today: string;
  horizonDays: number;
  total: number;
  overdueCount: number;
  items: DueItem[];
  truncated: boolean;
}

/** Display cap for the due list; `total` still counts every due item. */
const DUE_ITEMS_DISPLAY_LIMIT = 20;
/** Max debt ids per installments lookup (PostgREST URL size). */
const DUE_DEBT_ID_CHUNK_SIZE = 50;

interface DueRecurringRow {
  id: string;
  name: string;
  amount: number | string;
  currency: string;
  next_due_date: string;
}

interface DueDebtRow {
  id: string;
  counterparty_name: string;
  remaining_amount: number | string;
  currency: string;
  due_date: string | null;
}

interface DueInstallmentRow {
  id: string;
  debt_id: string;
  sequence: number;
  due_date: string | null;
  currency: string;
  principal_amount: number | string;
  interest_amount: number | string;
  fee_amount: number | string;
  paid_principal_amount: number | string;
  paid_interest_amount: number | string;
  paid_fee_amount: number | string;
  written_off_principal_amount: number | string;
  written_off_interest_amount: number | string;
  written_off_fee_amount: number | string;
}

interface DueCardRow {
  id: string;
  account_id: string;
  statement_balance: number | string;
  paid_amount: number | string;
  min_payment: number | string;
  due_date: string;
}

async function runDueItems(
  supabase: PockySupabase,
  userId: string,
  args: Record<string, unknown>,
): Promise<DueItemsResult> {
  const days = Number(args.days) || 30;
  const timeZone = await resolvePockyTimeZone(supabase, userId);
  const today = getTodayDateStringInTimeZone(timeZone);
  const horizon = addDaysToDateString(today, days);

  // Money-out obligations only: expense recurring bills, payable debts (and
  // their installments), credit card statements. Income recurring rows and
  // receivables are inflows, never bills due. Every read is checked: a failed
  // query must not render as "nothing is due".
  const [recurringPages, debtsPages, cardsPages] = await Promise.all([
    collectPages<DueRecurringRow>((from, to) =>
      supabase
        .from("recurring_transactions")
        .select("id, name, amount, currency, next_due_date")
        .eq("user_id", userId)
        .eq("is_active", true)
        .eq("type", "expense")
        .lte("next_due_date", horizon)
        .order("next_due_date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    ),
    collectPages<DueDebtRow>((from, to) =>
      supabase
        .from("debts")
        .select("id, counterparty_name, remaining_amount, currency, due_date")
        .eq("user_id", userId)
        .eq("status", "active")
        .eq("type", "debt")
        .order("id", { ascending: true })
        .range(from, to),
    ),
    collectPages<DueCardRow>((from, to) =>
      supabase
        .from("credit_card_statements")
        .select("id, account_id, statement_balance, paid_amount, min_payment, due_date")
        .eq("user_id", userId)
        .neq("status", "paid")
        .lte("due_date", horizon)
        .order("due_date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    ),
  ]);

  // Installments of those payable debts, due-ordered. Fetched without the
  // horizon filter so "this debt has schedule rows" stays recognizable even
  // when its first rows fall later - the header must never be counted too.
  // PostgREST cannot express "principal - paid - written_off > 0" as a
  // filter, so settled rows are dropped after the shared remaining math
  // (paging keeps them from silently eating the cap).
  const installmentsByDebt = new Map<string, DueInstallmentRow[]>();
  let installmentsTruncated = false;
  for (let offset = 0; offset < debtsPages.rows.length; offset += DUE_DEBT_ID_CHUNK_SIZE) {
    const chunk = debtsPages.rows
      .slice(offset, offset + DUE_DEBT_ID_CHUNK_SIZE)
      .map((debt) => debt.id);
    const pages = await collectPages<DueInstallmentRow>((from, to) =>
      supabase
        .from("debt_installments")
        .select(
          "id, debt_id, sequence, due_date, currency, principal_amount, interest_amount, fee_amount, paid_principal_amount, paid_interest_amount, paid_fee_amount, written_off_principal_amount, written_off_interest_amount, written_off_fee_amount",
        )
        .eq("user_id", userId)
        .in("debt_id", chunk)
        .not("due_date", "is", null)
        .order("due_date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    );
    installmentsTruncated = installmentsTruncated || pages.truncated;
    for (const row of pages.rows) {
      const list = installmentsByDebt.get(row.debt_id) ?? [];
      list.push(row);
      installmentsByDebt.set(row.debt_id, list);
    }
  }

  const items: DueItem[] = [];
  for (const row of recurringPages.rows) {
    const currency = normalizeCurrencyCode(row.currency);
    items.push({
      kind: "recurring",
      title: row.name,
      amount: roundMoney(Number(row.amount) || 0, currency),
      currency,
      dueDate: row.next_due_date,
      overdue: row.next_due_date < today,
    });
  }
  for (const debt of debtsPages.rows) {
    const currency = normalizeCurrencyCode(debt.currency);
    const installments = installmentsByDebt.get(debt.id) ?? [];
    if (installments.length > 0) {
      // Schedule rows win; the header would double count them.
      for (const installment of installments) {
        if (!installment.due_date || installment.due_date > horizon) continue;
        const remaining = installmentRemaining(installment).total;
        if (remaining <= 0) continue;
        const installmentCurrency = normalizeCurrencyCode(
          installment.currency || debt.currency,
        );
        items.push({
          kind: "installment",
          title: debt.counterparty_name,
          amount: roundMoney(remaining, installmentCurrency),
          currency: installmentCurrency,
          dueDate: installment.due_date,
          overdue: installment.due_date < today,
        });
      }
      continue;
    }
    // Legacy debt without schedule rows: the header remaining is the obligation.
    if (!debt.due_date || debt.due_date > horizon) continue;
    const remaining = roundMoney(Math.max(0, Number(debt.remaining_amount) || 0), currency);
    if (remaining <= 0) continue;
    items.push({
      kind: "debt",
      title: debt.counterparty_name,
      amount: remaining,
      currency,
      dueDate: debt.due_date,
      overdue: debt.due_date < today,
    });
  }

  // Card names/currencies, chunked like the other id lookups; a failed read
  // fails the whole tool instead of mislabeling statements.
  const cardAccountIds = Array.from(new Set(cardsPages.rows.map((row) => row.account_id)));
  const cardInfo = new Map<string, { name: string; currency: string }>();
  for (let offset = 0; offset < cardAccountIds.length; offset += 100) {
    const chunk = cardAccountIds.slice(offset, offset + 100);
    const { data, error } = await supabase
      .from("accounts")
      .select("id, name, currency")
      .eq("user_id", userId)
      .in("id", chunk);
    if (error) throw error;
    for (const row of data ?? []) cardInfo.set(row.id, row);
  }
  for (const row of cardsPages.rows) {
    const remaining = (Number(row.statement_balance) || 0) - (Number(row.paid_amount) || 0);
    if (remaining <= 0) continue;
    const card = cardInfo.get(row.account_id);
    const currency = normalizeCurrencyCode(card?.currency);
    items.push({
      kind: "card",
      title: card?.name ?? "Credit card",
      amount: roundMoney(remaining, currency),
      currency,
      dueDate: row.due_date,
      overdue: row.due_date < today,
      minPayment: roundMoney(Number(row.min_payment) || 0, currency),
    });
  }

  const sorted = items.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return {
    today,
    horizonDays: days,
    total: sorted.length,
    overdueCount: sorted.filter((item) => item.overdue).length,
    items: sorted.slice(0, DUE_ITEMS_DISPLAY_LIMIT),
    truncated:
      recurringPages.truncated ||
      debtsPages.truncated ||
      cardsPages.truncated ||
      installmentsTruncated ||
      sorted.length > DUE_ITEMS_DISPLAY_LIMIT,
  };
}

export interface GoalsSummaryResult {
  counts: { inProgress: number; completed: number; paused: number };
  byCurrency: Array<{ currency: string; saved: number; target: number }>;
  goals: Array<{
    name: string;
    currency: string;
    saved: number;
    target: number;
    pct: number;
    targetDate: string | null;
    status: string;
  }>;
}

async function runGoalsSummary(
  supabase: PockySupabase,
  userId: string,
): Promise<GoalsSummaryResult> {
  const { data, error } = await supabase
    .from("savings_goals")
    .select("name, target_amount, current_amount, currency, status, target_date")
    .eq("user_id", userId)
    .order("target_date", { ascending: true })
    .limit(50);
  if (error) throw error;

  const counts = { inProgress: 0, completed: 0, paused: 0 };
  const totals = new Map<string, { saved: number; target: number }>();
  const goals = (data ?? []).map((row) => {
    if (row.status === "completed") counts.completed += 1;
    else if (row.status === "paused") counts.paused += 1;
    else counts.inProgress += 1;
    const currency = normalizeCurrencyCode(row.currency);
    const saved = roundMoney(Number(row.current_amount) || 0, currency);
    const target = roundMoney(Number(row.target_amount) || 0, currency);
    const total = totals.get(currency) ?? { saved: 0, target: 0 };
    total.saved += saved;
    total.target += target;
    totals.set(currency, total);
    return {
      name: row.name,
      currency,
      saved,
      target,
      pct: target > 0 ? Math.min(100, Math.round((saved / target) * 100)) : 0,
      targetDate: row.target_date ?? null,
      status: row.status,
    };
  });

  return {
    counts,
    byCurrency: Array.from(totals, ([currency, total]) => ({
      currency,
      saved: roundMoney(total.saved, currency),
      target: roundMoney(total.target, currency),
    })),
    goals: goals.slice(0, 10),
  };
}

export interface DebtsSummaryResult {
  activeCount: number;
  overdueCount: number;
  byCurrency: Array<{ currency: string; payable: number; receivable: number }>;
  debts: Array<{
    party: string;
    type: string;
    remaining: number;
    currency: string;
    dueDate: string | null;
    overdue: boolean;
  }>;
}

async function runDebtsSummary(
  supabase: PockySupabase,
  userId: string,
): Promise<DebtsSummaryResult> {
  const timeZone = await resolvePockyTimeZone(supabase, userId);
  const today = getTodayDateStringInTimeZone(timeZone);
  const { data, error } = await supabase
    .from("debts")
    .select("counterparty_name, type, remaining_amount, currency, due_date")
    .eq("user_id", userId)
    .eq("status", "active")
    .gt("remaining_amount", 0)
    .order("remaining_amount", { ascending: false })
    .limit(100);
  if (error) throw error;

  const totals = new Map<string, { payable: number; receivable: number }>();
  let overdueCount = 0;
  const debts = (data ?? []).map((row) => {
    const currency = normalizeCurrencyCode(row.currency);
    const remaining = roundMoney(Number(row.remaining_amount) || 0, currency);
    const total = totals.get(currency) ?? { payable: 0, receivable: 0 };
    if (row.type === "receivable") total.receivable += remaining;
    else total.payable += remaining;
    totals.set(currency, total);
    const overdue = Boolean(row.due_date && row.due_date < today);
    if (overdue) overdueCount += 1;
    return {
      party: row.counterparty_name,
      type: row.type,
      remaining,
      currency,
      dueDate: row.due_date,
      overdue,
    };
  });

  return {
    activeCount: debts.length,
    overdueCount,
    byCurrency: Array.from(totals, ([currency, total]) => ({
      currency,
      payable: roundMoney(total.payable, currency),
      receivable: roundMoney(total.receivable, currency),
    })),
    debts: debts.slice(0, 10),
  };
}

export interface RecurringSummaryResult {
  activeCount: number;
  overdueCount: number;
  dueSoonCount: number;
  amountBasis: "per_occurrence";
  /** All active rows per currency (kept for compatibility; mixes types). */
  byCurrency: CurrencyBreakdown[];
  /** Active EXPENSE rows per currency (what actually leaves the account). */
  expenseByCurrency: CurrencyBreakdown[];
  /** Active INCOME rows per currency (what comes in). */
  incomeByCurrency: CurrencyBreakdown[];
  items: Array<{
    name: string;
    type: string;
    amount: number;
    currency: string;
    frequency: string;
    nextDueDate: string;
  }>;
}

async function runRecurringSummary(
  supabase: PockySupabase,
  userId: string,
): Promise<RecurringSummaryResult> {
  const timeZone = await resolvePockyTimeZone(supabase, userId);
  const today = getTodayDateStringInTimeZone(timeZone);
  const weekAhead = addDaysToDateString(today, 7);
  const { data, error } = await supabase
    .from("recurring_transactions")
    .select("name, type, amount, currency, frequency, next_due_date")
    .eq("user_id", userId)
    .eq("is_active", true)
    .order("next_due_date", { ascending: true })
    .limit(50);
  if (error) throw error;

  const totals = new Map<string, number>();
  const expenseTotals = new Map<string, number>();
  const incomeTotals = new Map<string, number>();
  let overdueCount = 0;
  let dueSoonCount = 0;
  const items = (data ?? []).map((row) => {
    const currency = normalizeCurrencyCode(row.currency);
    const amount = roundMoney(Number(row.amount) || 0, currency);
    addToCurrencyMap(totals, currency, amount);
    // Expense and income are never one number: a subscription costs money,
    // a salary brings it in.
    if (row.type === "income") {
      addToCurrencyMap(incomeTotals, currency, amount);
    } else {
      addToCurrencyMap(expenseTotals, currency, amount);
    }
    if (row.next_due_date < today) overdueCount += 1;
    else if (row.next_due_date <= weekAhead) dueSoonCount += 1;
    return {
      name: row.name,
      type: row.type,
      amount,
      currency,
      frequency: row.frequency,
      nextDueDate: row.next_due_date,
    };
  });

  return {
    activeCount: items.length,
    overdueCount,
    dueSoonCount,
    amountBasis: "per_occurrence",
    byCurrency: toCurrencyList(totals),
    expenseByCurrency: toCurrencyList(expenseTotals),
    incomeByCurrency: toCurrencyList(incomeTotals),
    items: items.slice(0, 10),
  };
}

export interface CreditCardStatusResult {
  cards: Array<{
    name: string;
    currency: string;
    outstanding: number;
    creditLimit: number | null;
    availableLimit: number | null;
    nextDueDate: string | null;
    statementRemaining: number | null;
    minimumPayment: number | null;
  }>;
  byCurrency: CurrencyBreakdown[];
}

async function runCreditCardStatus(
  supabase: PockySupabase,
  userId: string,
): Promise<CreditCardStatusResult> {
  const { data: cards, error } = await supabase
    .from("accounts")
    .select("id, name, currency, current_balance, credit_limit")
    .eq("user_id", userId)
    .eq("type", "credit_card")
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(20);
  if (error) throw error;
  if (!cards || cards.length === 0) return { cards: [], byCurrency: [] };

  const cardIds = cards.map((card) => card.id);
  const { data: statements, error: statementsError } = await supabase
    .from("credit_card_statements")
    .select("account_id, statement_balance, paid_amount, min_payment, due_date")
    .eq("user_id", userId)
    .in("account_id", cardIds)
    .neq("status", "paid")
    .order("due_date", { ascending: true })
    .limit(100);
  // A failed statement read must not render as "no statement due".
  if (statementsError) throw statementsError;

  const totals = new Map<string, number>();
  const result = cards.map((card) => {
    const currency = normalizeCurrencyCode(card.currency);
    // Credit cards are liabilities: a negative balance is outstanding debt.
    const outstanding = roundMoney(Math.max(0, -(Number(card.current_balance) || 0)), currency);
    addToCurrencyMap(totals, currency, outstanding);
    const unpaid = (statements ?? []).filter((statement) => statement.account_id === card.id);
    const oldest = unpaid[0];
    const creditLimit = card.credit_limit === null ? null : roundMoney(Number(card.credit_limit) || 0, currency);
    return {
      name: card.name,
      currency,
      outstanding,
      creditLimit,
      availableLimit: creditLimit === null ? null : roundMoney(creditLimit - outstanding, currency),
      nextDueDate: oldest?.due_date ?? null,
      statementRemaining: oldest
        ? roundMoney(
            Math.max(0, (Number(oldest.statement_balance) || 0) - (Number(oldest.paid_amount) || 0)),
            currency,
          )
        : null,
      minimumPayment:
        oldest === undefined ? null : roundMoney(Number(oldest.min_payment) || 0, currency),
    };
  });

  return { cards: result.slice(0, 10), byCurrency: toCurrencyList(totals) };
}

// ---------------------------------------------------------------------------
// Wealth tools
// ---------------------------------------------------------------------------

/** Holdings shown in one investment summary; the rest is flagged truncated. */
const MAX_INVESTMENT_HOLDINGS = 20;

export interface InvestmentSummaryResult {
  holdingCount: number;
  pricedCount: number;
  /** More holdings exist than the 20 returned. */
  truncated: boolean;
  byCostCurrency: CurrencyBreakdown[];
  byMarketCurrency: CurrencyBreakdown[];
  /**
   * Per currency: cost, priced market total and unrealized P/L of the
   * holdings whose cost and market value share that currency (null when no
   * holding in it was comparable).
   */
  byCurrency: Array<{
    currency: string;
    cost: number;
    market: number;
    unrealizedPnl: number | null;
  }>;
  /** Cost and market value per asset class and currency (never summed across currencies). */
  byAssetClass: Array<{
    kind: "stock" | "crypto" | "etf" | "mutual_fund" | "bond" | "deposit" | "gold" | "other";
    currency: string;
    cost: number;
    market: number;
  }>;
  /** Passive income (interest/coupons/dividends) from generalized assets, per currency. */
  passiveIncomeByCurrency?: CurrencyBreakdown[];
  /** Deposit/bond positions maturing within 30 days (or overdue), soonest first. */
  upcomingMaturities?: Array<{
    name: string;
    kind: "deposit" | "bond";
    maturityDate: string;
    daysLeft: number;
    currency: string;
    principal: number;
  }>;
  holdings: Array<{
    name: string;
    kind: "stock" | "crypto" | "etf" | "mutual_fund" | "bond" | "deposit" | "gold" | "other";
    /** Generalized rows only: maturity date + days left (negative = overdue). */
    maturityDate?: string | null;
    daysToMaturity?: number | null;
    /** Generalized rows only: how the market value was derived. */
    valuationSource?: "spot_auto" | "manual" | "par" | "cost_fallback" | null;
    quantity: number;
    cost: number;
    costCurrency: string;
    marketValue: number | null;
    marketCurrency: string | null;
    /** Percent unrealized P/L vs cost, only when cost and market currency match. */
    pnlPct: number | null;
    /** Absolute unrealized P/L, only when cost and market currency match. */
    unrealizedPnl: number | null;
    /** Share of the same-currency holdings, market value when priced else cost. */
    allocationPct: number;
    allocationBasis: "market" | "cost";
  }>;
}

type SummaryHoldingKind =
  | "stock"
  | "crypto"
  | "etf"
  | "mutual_fund"
  | "bond"
  | "deposit"
  | "gold"
  | "other";

interface RawHolding {
  name: string;
  kind: SummaryHoldingKind;
  quantity: number;
  quantityUnit?: string | null;
  cost: number;
  costCurrency: string;
  marketValue: number | null;
  marketCurrency: string | null;
  maturityDate?: string | null;
  daysToMaturity?: number | null;
  valuationSource?: "spot_auto" | "manual" | "par" | "cost_fallback" | null;
}

function quantityUnitForClass(kind: SummaryHoldingKind): string | null {
  switch (kind) {
    case "mutual_fund":
      return "UP";
    case "gold":
      return "g";
    case "bond":
      return "par";
    case "stock":
      return "share";
    case "etf":
      return "unit";
    case "crypto":
      return "coin";
    case "deposit":
    case "other":
      return null;
    default:
      return null;
  }
}

function buildHolding(
  name: string,
  kind: "stock" | "crypto" | "etf",
  quantity: number,
  cost: number,
  costCurrency: string,
  price?: AssetPrice,
): RawHolding {
  const hasPrice = Boolean(price && price.price > 0 && quantity > 0);
  const marketCurrency = hasPrice ? normalizeCurrencyCode(price!.currency) : null;
  return {
    name,
    kind,
    quantity,
    quantityUnit: quantityUnitForClass(kind),
    cost,
    costCurrency,
    marketValue: hasPrice ? roundMoney(quantity * price!.price, marketCurrency!) : null,
    marketCurrency,
  };
}

async function runInvestmentSummary(
  supabase: PockySupabase,
  userId: string,
): Promise<InvestmentSummaryResult> {
  const [stocksResult, cryptoResult, etfResult, generalizedResult, incomeEventsResult] =
    await Promise.all([
    supabase
      .from("stock_holdings")
      .select("ticker, currency, total_cost, total_shares, lots")
      .eq("user_id", userId)
      .gt("total_cost", 0)
      .limit(100),
    supabase
      .from("crypto_holdings")
      .select("symbol, quantity, cost_basis, price_currency")
      .eq("user_id", userId)
      .gt("quantity", 0)
      .limit(100),
      supabase
        .from("etf_holdings")
        .select("ticker, quantity, total_cost, currency")
        .eq("user_id", userId)
        .gt("total_cost", 0)
        .limit(100),
      supabase
        .from("investment_assets")
        .select(
          "id, asset_class, name, currency, quantity, cost_basis, valuation_mode, current_unit_price, current_value, price_updated_at, principal_amount, maturity_date, status",
        )
        .eq("user_id", userId)
        .neq("status", "closed")
        .limit(100),
      supabase
        .from("investment_asset_events")
        .select("asset_id, net_amount")
        .eq("user_id", userId)
        .eq("event_type", "income")
        .limit(500),
    ]);
  // A failed holdings read must not look like an empty portfolio.
  if (stocksResult.error) throw stocksResult.error;
  if (cryptoResult.error) throw cryptoResult.error;
  if (etfResult.error) throw etfResult.error;
  // Generalized tables may not exist yet on older deployments: degrade to
  // legacy-only instead of failing the whole summary.
  const generalizedRows = generalizedResult.error ? [] : (generalizedResult.data ?? []);
  const incomeRows = incomeEventsResult.error ? [] : (incomeEventsResult.data ?? []);
  const hasSpotGold = generalizedRows.some(
    (row) => row.asset_class === "gold" && row.valuation_mode === "spot_auto",
  );

  const symbols = Array.from(
    new Set(
      [
        ...(stocksResult.data ?? []).map((row) => String(row.ticker || "").toUpperCase()),
        ...(cryptoResult.data ?? []).map((row) => String(row.symbol || "").toUpperCase()),
        ...(etfResult.data ?? []).map((row) => String(row.ticker || "").toUpperCase()),
        ...(hasSpotGold ? ["XAU"] : []),
      ].filter(Boolean),
    ),
  );
  const prices = await getAssetPrices(
    supabase as unknown as Parameters<typeof getAssetPrices>[0],
    symbols,
  );

  const rawHoldings: RawHolding[] = [];
  for (const row of stocksResult.data ?? []) {
    const ticker = String(row.ticker || "").toUpperCase();
    const quantity = Number(row.total_shares) || Number(row.lots || 0) * 100;
    rawHoldings.push(
      buildHolding(
        ticker || "Stock",
        "stock",
        quantity,
        Number(row.total_cost) || 0,
        normalizeCurrencyCode(row.currency),
        prices.get(`stock:${ticker}`),
      ),
    );
  }
  for (const row of cryptoResult.data ?? []) {
    const symbol = String(row.symbol || "").toUpperCase();
    rawHoldings.push(
      buildHolding(
        symbol || "Crypto",
        "crypto",
        Number(row.quantity) || 0,
        Number(row.cost_basis) || 0,
        normalizeCurrencyCode(row.price_currency),
        prices.get(`crypto:${symbol}`),
      ),
    );
  }
  for (const row of etfResult.data ?? []) {
    const ticker = String(row.ticker || "").toUpperCase();
    rawHoldings.push(
      buildHolding(
        ticker || "ETF",
        "etf",
        Number(row.quantity) || 0,
        Number(row.total_cost) || 0,
        normalizeCurrencyCode(row.currency),
        prices.get(`etf:${ticker}`),
      ),
    );
  }

  // Generalized assets (mutual funds, bonds/SBN, deposits, gold, other):
  // valued with the same pure math engine as the investments page.
  const generalizedCurrencies = new Set<string>(
    generalizedRows.map((row) => normalizeCurrencyCode(row.currency)),
  );
  if (hasSpotGold) generalizedCurrencies.add("USD");
  const generalizedForex =
    generalizedCurrencies.size > 0
      ? await getLatestForexRatesAdminWithMeta(
          supabase as never,
          Array.from(generalizedCurrencies),
        )
      : null;
  const generalizedRates = generalizedForex?.rates;
  const spotGold = prices.get("commodity:XAU");
  const userTimeZone = await resolveUserTimeZone({ supabase: supabase as never, userId });
  const todayDate = getTodayDateStringInTimeZone(userTimeZone);
  const assetCurrencyById = new Map<string, string>();
  for (const row of generalizedRows) {
    assetCurrencyById.set(String(row.id), normalizeCurrencyCode(row.currency));
    const valuation = computeAssetValuation(
      {
        asset_class: row.asset_class as GeneralizedAssetClass,
        currency: normalizeCurrencyCode(row.currency),
        quantity: Number(row.quantity) || 0,
        cost_basis: Number(row.cost_basis) || 0,
        valuation_mode: row.valuation_mode,
        current_unit_price:
          row.current_unit_price !== null ? Number(row.current_unit_price) : null,
        current_value: Number(row.current_value) || 0,
        price_updated_at: row.price_updated_at,
        principal_amount: row.principal_amount !== null ? Number(row.principal_amount) : null,
      },
      {
        spotGoldUsdPerOz:
          spotGold && spotGold.currency === "USD" ? spotGold.price : null,
        spotGoldFetchedAt: spotGold?.fetchedAt ?? null,
        convertCurrency: (amount, from, to) =>
          from === to ? amount : convertAmountSafe(amount, from, to, generalizedRates),
      },
    );
    const currency = normalizeCurrencyCode(row.currency);
    const daysToMaturity = getMaturityDaysLeft(row.maturity_date, todayDate);
    rawHoldings.push({
      name: String(row.name || row.asset_class),
      kind: row.asset_class as SummaryHoldingKind,
      quantity: Number(row.quantity) || 0,
      quantityUnit: quantityUnitForClass(row.asset_class as SummaryHoldingKind),
      cost: Number(row.cost_basis) || 0,
      costCurrency: currency,
      marketValue:
        valuation.valuationSource === "cost_fallback" ? null : valuation.marketValueNative,
      marketCurrency: valuation.valuationSource === "cost_fallback" ? null : currency,
      maturityDate: row.maturity_date,
      daysToMaturity,
      valuationSource: valuation.valuationSource,
    });
  }
  const passiveTotals = new Map<string, number>();
  for (const row of incomeRows) {
    const currency = assetCurrencyById.get(String(row.asset_id));
    if (!currency) continue;
    passiveTotals.set(currency, (passiveTotals.get(currency) ?? 0) + (Number(row.net_amount) || 0));
  }
  const upcomingMaturities = generalizedRows
    .filter(
      (row) =>
        (row.asset_class === "deposit" || row.asset_class === "bond") &&
        row.maturity_date &&
        row.status === "active",
    )
    .map((row) => ({
      name: String(row.name || row.asset_class),
      kind: row.asset_class as "deposit" | "bond",
      maturityDate: String(row.maturity_date),
      daysLeft: getMaturityDaysLeft(row.maturity_date, todayDate) ?? 9999,
      currency: normalizeCurrencyCode(row.currency),
      principal: Number(row.principal_amount ?? row.cost_basis) || 0,
    }))
    .filter((item) => item.daysLeft <= 30)
    .sort((a, b) => a.daysLeft - b.daysLeft)
    .slice(0, 10);

  // Allocation and P/L are pure math on the raw values (allocation is always
  // within one currency; P/L only when cost and market share it).
  const metrics = computePortfolioHoldingMetrics(rawHoldings);
  const holdings = rawHoldings.map((holding, index) => {
    const metric = metrics[index];
    return {
      ...holding,
      cost: roundMoney(holding.cost, holding.costCurrency),
      pnlPct: metric.pnlPct,
      unrealizedPnl:
        metric.unrealizedPnl === null
          ? null
          : roundMoney(metric.unrealizedPnl, holding.costCurrency),
      allocationPct: metric.allocationPct,
      allocationBasis: metric.allocationBasis,
    };
  });

  const costTotals = new Map<string, number>();
  const marketTotals = new Map<string, number>();
  const pnlTotals = new Map<string, number>();
  let pricedCount = 0;
  for (const holding of holdings) {
    addToCurrencyMap(costTotals, holding.costCurrency, holding.cost);
    if (holding.marketValue !== null && holding.marketCurrency) {
      pricedCount += 1;
      addToCurrencyMap(marketTotals, holding.marketCurrency, holding.marketValue);
    }
    if (holding.unrealizedPnl !== null) {
      addToCurrencyMap(pnlTotals, holding.costCurrency, holding.unrealizedPnl);
    }
  }

  const currencies = Array.from(
    new Set([...costTotals.keys(), ...marketTotals.keys(), ...pnlTotals.keys()]),
  );
  const byCurrency = currencies
    .map((currency) => ({
      currency,
      cost: roundMoney(costTotals.get(currency) ?? 0, currency),
      market: roundMoney(marketTotals.get(currency) ?? 0, currency),
      unrealizedPnl: pnlTotals.has(currency)
        ? roundMoney(pnlTotals.get(currency) as number, currency)
        : null,
    }))
    .sort((a, b) => Math.abs(b.cost) - Math.abs(a.cost));

  return {
    holdingCount: holdings.length,
    pricedCount,
    truncated: holdings.length > MAX_INVESTMENT_HOLDINGS,
    byCostCurrency: toCurrencyList(costTotals),
    byMarketCurrency: toCurrencyList(marketTotals),
    byCurrency,
    byAssetClass: summarizePortfolioByClass(rawHoldings),
    passiveIncomeByCurrency: toCurrencyList(passiveTotals),
    upcomingMaturities,
    holdings: holdings
      .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name))
      .slice(0, MAX_INVESTMENT_HOLDINGS),
  };
}

export interface NetWorthSummaryResult {
  baseCurrency: "IDR";
  netWorth: number;
  totalAssets: number;
  totalLiabilities: number;
  breakdown: {
    accounts: number;
    stocks: number;
    crypto: number;
    etf: number;
    receivables: number;
    goals: number;
    debts: number;
  };
  missingRateCurrencies?: string[];
}

async function runNetWorthSummary(
  supabase: PockySupabase,
  userId: string,
): Promise<NetWorthSummaryResult> {
  const client = supabase as unknown as Parameters<typeof fetchNetWorthRows>[0];
  const rows = await fetchNetWorthRows(client, userId);

  const currencies = new Set<string>(["IDR"]);
  const addCurrency = (value: unknown) => {
    const code = String(value ?? "").trim().toUpperCase();
    if (/^[A-Z]{3}$/.test(code)) currencies.add(code);
  };
  for (const row of rows.accounts) addCurrency(row.currency);
  for (const row of rows.stocks) {
    addCurrency(row.currency);
    addCurrency(row.account?.currency);
  }
  for (const row of rows.crypto) addCurrency(row.price_currency);
  for (const row of rows.etf) {
    addCurrency(row.currency);
    addCurrency(row.account?.currency);
  }
  for (const row of rows.debts) addCurrency(row.currency);
  for (const row of rows.goals) addCurrency(row.currency);

  const heldSymbols = Array.from(
    new Set(
      [
        ...rows.stocks.map((row) => String(row.ticker || "").toUpperCase()),
        ...rows.crypto.map((row) => String(row.symbol || "").toUpperCase()),
        ...rows.etf.map((row) => String(row.ticker || "").toUpperCase()),
      ].filter(Boolean),
    ),
  );

  const [prices, forexMeta] = await Promise.all([
    getAssetPrices(supabase as unknown as Parameters<typeof getAssetPrices>[0], heldSymbols),
    getLatestForexRatesAdminWithMeta(supabase as never, Array.from(currencies)),
  ]);

  let computation = computeNetWorthFromRows(rows, forexMeta.rates, prices);
  let missing = computation.missingRateCurrencies ?? [];
  if (missing.length > 0) {
    const extra = await getLatestForexRatesAdminWithMeta(supabase as never, [...missing, "IDR"]);
    computation = computeNetWorthFromRows(rows, { ...forexMeta.rates, ...extra.rates }, prices);
    missing = computation.missingRateCurrencies ?? [];
  }

  return {
    baseCurrency: "IDR",
    netWorth: roundMoney(computation.netWorthIdr, "IDR"),
    totalAssets: roundMoney(computation.totalAssetsIdr, "IDR"),
    totalLiabilities: roundMoney(computation.totalDebtsIdr, "IDR"),
    breakdown: {
      accounts: roundMoney(computation.totalAccountsIdr, "IDR"),
      stocks: roundMoney(computation.totalStockHoldingsIdr, "IDR"),
      crypto: roundMoney(computation.totalCryptoHoldingsIdr, "IDR"),
      etf: roundMoney(computation.totalEtfHoldingsIdr, "IDR"),
      receivables: roundMoney(computation.totalReceivablesIdr, "IDR"),
      goals: roundMoney(computation.totalSavingsGoalsIdr, "IDR"),
      debts: roundMoney(computation.totalDebtsIdr, "IDR"),
    },
    ...(missing.length > 0 ? { missingRateCurrencies: missing } : {}),
  };
}

export interface NetWorthHistoryResult {
  /** Requested day window (1-365). */
  days: number;
  range: { from: string; to: string };
  count: number;
  /** The window has more snapshots than the 60-row cap: only the newest 60 are listed (stats cover the whole window). */
  truncated: boolean;
  /** Newest first. */
  rows: Array<{ date: string; assets: number; liabilities: number; netWorth: number }>;
  /** Newest minus oldest net worth in the window. */
  change: number | null;
  /** Percent change against the oldest value, null when it was zero. */
  changePct: number | null;
  min: number | null;
  max: number | null;
}

/** Snapshots returned by one history call; older ones are flagged truncated. */
const NET_WORTH_HISTORY_MAX_ROWS = 60;
/** Longest history window. The query reads the whole window so change/min/max stay exact. */
const NET_WORTH_HISTORY_MAX_DAYS = 365;

async function runNetWorthHistory(
  supabase: PockySupabase,
  userId: string,
  args: Record<string, unknown>,
): Promise<NetWorthHistoryResult> {
  const requested = Number(args.days);
  const days = Math.min(
    NET_WORTH_HISTORY_MAX_DAYS,
    Math.max(1, Number.isFinite(requested) ? Math.trunc(requested) : 90),
  );
  const timeZone = await resolvePockyTimeZone(supabase, userId);
  const today = getTodayDateStringInTimeZone(timeZone);
  const from = addDaysToDateString(today, -(days - 1));

  const { data, error } = await supabase
    .from("net_worth_snapshots")
    .select("snapshot_date, total_assets_idr, total_liabilities_idr, net_worth_idr")
    .eq("user_id", userId)
    .gte("snapshot_date", from)
    .lte("snapshot_date", today)
    .order("snapshot_date", { ascending: false })
    .limit(NET_WORTH_HISTORY_MAX_DAYS);
  if (error) throw error;

  const found = data ?? [];
  const rows = found.slice(0, NET_WORTH_HISTORY_MAX_ROWS).map((row) => ({
    date: String(row.snapshot_date).slice(0, 10),
    assets: roundMoney(Number(row.total_assets_idr) || 0, "IDR"),
    liabilities: roundMoney(Number(row.total_liabilities_idr) || 0, "IDR"),
    netWorth: roundMoney(Number(row.net_worth_idr) || 0, "IDR"),
  }));
  // Stats cover every snapshot in the window, even when only the newest 60
  // rows are returned, so "3 bulan terakhir" never silently means 60 days.
  const stats = summarizeNetWorthHistory(
    found.map((row) => Number(row.net_worth_idr) || 0),
  );

  return {
    days,
    range: { from, to: today },
    count: rows.length,
    truncated: found.length > NET_WORTH_HISTORY_MAX_ROWS,
    rows,
    change: stats ? roundMoney(stats.change, "IDR") : null,
    changePct: stats?.changePct ?? null,
    min: stats ? roundMoney(stats.min, "IDR") : null,
    max: stats ? roundMoney(stats.max, "IDR") : null,
  };
}

export interface ExchangeRatesResult {
  baseCurrency: "USD";
  asOf: string | null;
  rates: Array<{ currency: string; perUsd: number | null }>;
}

async function runExchangeRates(
  supabase: PockySupabase,
  args: Record<string, unknown>,
): Promise<ExchangeRatesResult> {
  const requested = Array.isArray(args.currencies)
    ? Array.from(new Set(args.currencies.filter((code): code is string => typeof code === "string")))
    : undefined;

  // exchange_rates is global reference data (no user_id column), so no
  // user filter applies here; RLS still allows authenticated reads only.
  let request = supabase
    .from("exchange_rates")
    .select("target_currency, rate, fetched_at, as_of")
    .eq("base_currency", "USD");
  if (requested && requested.length > 0) {
    request = request.in("target_currency", requested);
  }
  const { data, error } = await request
    .order("fetched_at", { ascending: false })
    .limit(200);
  if (error) throw error;

  const latest = new Map<string, { rate: number; asOf: string | null }>();
  for (const row of data ?? []) {
    const currency = String(row.target_currency ?? "").trim().toUpperCase();
    const rate = Number(row.rate);
    if (!/^[A-Z]{3}$/.test(currency) || !Number.isFinite(rate) || rate <= 0) continue;
    if (latest.has(currency)) continue;
    latest.set(currency, { rate, asOf: row.as_of ?? row.fetched_at ?? null });
  }

  const codes =
    requested && requested.length > 0
      ? requested
      : Array.from(latest.keys()).sort((a, b) => a.localeCompare(b));
  const rates = codes
    .map((currency) =>
      currency === "USD"
        ? { currency, perUsd: 1 }
        : { currency, perUsd: latest.get(currency)?.rate ?? null },
    )
    .sort((a, b) => a.currency.localeCompare(b.currency));
  const asOf =
    rates
      .map((entry) => latest.get(entry.currency)?.asOf)
      .filter((value): value is string => Boolean(value))
      .sort()
      .at(-1) ?? null;

  return { baseCurrency: "USD", asOf, rates };
}

/**
 * lookupAssetPrice: one on-demand public quote. User-independent - no
 * user_id, no DB read or write - so it only touches the market provider.
 * A failed or unknown symbol is reported as unavailable, never as a fake
 * price.
 */
async function runLookupAssetPrice(args: Record<string, unknown>): Promise<PockyToolResult> {
  const symbol = typeof args.symbol === "string" ? args.symbol.trim() : "";
  if (!symbol) return { ok: false, error: "price lookup needs a symbol" };
  const kind =
    args.kind === "etf" || args.kind === "crypto" || args.kind === "stock"
      ? args.kind
      : "stock";
  const quote = await fetchAssetPrice(kind, symbol);
  if (!quote) return { ok: false, error: "price lookup is unavailable right now" };
  return { ok: true, data: quote };
}

// ---------------------------------------------------------------------------
// Social tool
// ---------------------------------------------------------------------------

export interface SplitBillsSummaryResult {
  total: number;
  drafts: number;
  balanced: number;
  recorded: number;
  sampled: boolean;
  byCurrency: CurrencyBreakdown[];
  recent: Array<{
    title: string;
    date: string;
    total: number;
    currency: string;
    status: string;
  }>;
}

async function runSplitBillsSummary(
  supabase: PockySupabase,
  userId: string,
): Promise<SplitBillsSummaryResult> {
  // split_bills is not part of the generated Database types yet.
  const sb = supabase as unknown as SupabaseClient;
  const [countResult, recentResult, rowsResult] = await Promise.all([
    sb.from("split_bills").select("id", { count: "exact", head: true }).eq("user_id", userId),
    sb
      .from("split_bills")
      .select("title, bill_date, currency, grand_total_amount, status")
      .eq("user_id", userId)
      .order("bill_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(5),
    sb
      .from("split_bills")
      .select("currency, grand_total_amount, status, my_recorded_at")
      .eq("user_id", userId)
      .order("bill_date", { ascending: false })
      .limit(200),
  ]);
  // Failed reads must not be summarized as zero bills.
  if (countResult.error) throw countResult.error;
  if (recentResult.error) throw recentResult.error;
  if (rowsResult.error) throw rowsResult.error;

  interface BillAmountRow {
    currency: string;
    grand_total_amount: number | string;
    status: string;
    my_recorded_at: string | null;
  }
  interface BillRecentRow {
    title: string;
    bill_date: string;
    currency: string;
    grand_total_amount: number | string;
    status: string;
  }

  const rows = (rowsResult.data ?? []) as BillAmountRow[];
  const recent = (recentResult.data ?? []) as BillRecentRow[];
  const totals = new Map<string, number>();
  let drafts = 0;
  let balanced = 0;
  let recorded = 0;
  for (const row of rows) {
    addToCurrencyMap(totals, row.currency, Number(row.grand_total_amount) || 0);
    if (row.status === "balanced") balanced += 1;
    else drafts += 1;
    if (row.my_recorded_at) recorded += 1;
  }
  const total = countResult.count ?? rows.length;

  return {
    total,
    drafts,
    balanced,
    recorded,
    sampled: total > rows.length,
    byCurrency: toCurrencyList(totals),
    recent: recent.map((row) => ({
      title: row.title,
      date: row.bill_date,
      total: roundMoney(Number(row.grand_total_amount) || 0, row.currency),
      currency: normalizeCurrencyCode(row.currency),
      status: row.status,
    })),
  };
}

// ---------------------------------------------------------------------------
// Insight tools
// ---------------------------------------------------------------------------

export interface ReportInsightsResult {
  period: PockyPeriod;
  range: DateRange;
  previousRange: DateRange;
  byCurrency: Array<{
    currency: string;
    income: number;
    expense: number;
    net: number;
    savingsRatePct: number | null;
    expenseChangePct: number | null;
    transactionCount: number;
    topCategories: Array<{ name: string; amount: number }>;
    biggestExpense: { amount: number; description: string | null } | null;
  }>;
  truncated?: boolean;
}

async function runReportInsights(
  supabase: PockySupabase,
  userId: string,
  args: Record<string, unknown>,
): Promise<ReportInsightsResult> {
  const period = (args.period as PockyPeriod) ?? "this_month";
  const timeZone = await resolvePockyTimeZone(supabase, userId);
  const today = getTodayDateStringInTimeZone(timeZone);
  const range = resolvePeriodRange(period, today);
  const previous = previousRange(range);

  const [currentFetch, previousFetch] = await Promise.all([
    fetchTransactionsInRange(supabase, userId, range, timeZone),
    fetchTransactionsInRange(supabase, userId, previous, timeZone),
  ]);
  const current = aggregateTransactions(currentFetch.rows);
  const prior = aggregateTransactions(previousFetch.rows);
  const topCategories = await buildTopCategories(supabase, userId, current, 3);

  return {
    period,
    range,
    previousRange: previous,
    byCurrency: Array.from(current.values())
      .map((aggregate) => {
        const priorAggregate = prior.get(aggregate.currency);
        // Shared formulas (src/lib/utilities/report-insights.ts).
        const savings = savingsRatePct(aggregate.income, aggregate.expense);
        const expenseChange = expenseChangePct(
          aggregate.expense,
          priorAggregate?.expense ?? 0,
        );
        return {
          currency: aggregate.currency,
          income: aggregate.income,
          expense: aggregate.expense,
          net: roundMoney(aggregate.income - aggregate.expense, aggregate.currency),
          savingsRatePct: savings,
          expenseChangePct: expenseChange,
          transactionCount: aggregate.count,
          topCategories: topCategories.get(aggregate.currency) ?? [],
          biggestExpense: aggregate.biggestExpense
            ? {
                amount: roundMoney(aggregate.biggestExpense.amount, aggregate.currency),
                description: aggregate.biggestExpense.description?.slice(0, 80) ?? null,
              }
            : null,
        };
      })
      .sort((a, b) => b.expense - a.expense),
    ...(currentFetch.truncated || previousFetch.truncated ? { truncated: true } : {}),
  };
}

export interface TagSummaryResult {
  range: DateRange;
  tags: Array<{ tag: string; count: number; byCurrency: CurrencyBreakdown[] }>;
  untaggedExpenseCount: number;
  truncated?: boolean;
}

async function runTagSummary(
  supabase: PockySupabase,
  userId: string,
): Promise<TagSummaryResult> {
  const timeZone = await resolvePockyTimeZone(supabase, userId);
  const today = getTodayDateStringInTimeZone(timeZone);
  const range: DateRange = { startDate: `${today.slice(0, 4)}-01-01`, endDate: today };
  const { startUtc, endUtcExclusive } = getLocalDateRangeBoundsUTC(
    range.startDate,
    range.endDate,
    timeZone,
  );

  const { rows, truncated } = await collectPages<{
    tags: string[] | null;
    type: string;
    amount: number;
    currency: string;
  }>((from, to) =>
    supabase
      .from("transactions")
      .select("tags, type, amount, currency")
      .eq("user_id", userId)
      .gte("transaction_date", startUtc)
      .lt("transaction_date", endUtcExclusive)
      .order("transaction_date", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
  );

  // Shared aggregation (src/lib/utilities/tag-summary.ts); currency rounding
  // and the display caps stay here.
  const summary = summarizeTagRows(
    rows.map((row) => ({
      tags: row.tags,
      type: row.type,
      amount: row.amount,
      currency: normalizeCurrencyCode(row.currency),
    })),
  );

  return {
    range,
    tags: summary.tags.slice(0, 10).map((entry) => ({
      tag: entry.tag,
      count: entry.count,
      byCurrency: entry.byCurrency
        .map((money) => ({
          currency: money.currency,
          amount: roundMoney(money.amount, money.currency),
        }))
        .filter((money) => money.amount !== 0)
        .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
        .slice(0, 4),
    })),
    untaggedExpenseCount: summary.untaggedExpenseCount,
    ...(truncated ? { truncated: true } : {}),
  };
}

// ---------------------------------------------------------------------------
// Utility insight tools
//
// Each tool mirrors a Utilities analysis view (source named per tool). The
// views keep their math inside client components, so the same algorithm is
// reimplemented here over a bounded, user-scoped query shaped like
// getUtilityAnalysisTransactions (src/actions/utilities-tools.ts): explicit
// user_id filter, local-date window, row cap via collectPages, and per-currency
// grouping (never summed across currencies).
// ---------------------------------------------------------------------------

interface UtilityTxRow {
  id: string;
  type: string;
  amount: number;
  currency: string;
  transaction_date: string;
  description: string | null;
  tags?: string[] | null;
  items?: unknown;
  category_id: string | null;
  category: { name: string } | null;
}

const UTILITY_TX_BASE_COLUMNS =
  "id, type, amount, currency, transaction_date, description, category_id, category:categories(name)";

/** Same slim ledger projection as getUtilityAnalysisTransactions, bounded. */
async function fetchUtilityTxRows(
  supabase: PockySupabase,
  userId: string,
  range: DateRange,
  timeZone: string,
  types: Array<"expense" | "income">,
  options: { includeTags?: boolean; includeItems?: boolean } = {},
): Promise<{ rows: UtilityTxRow[]; truncated: boolean }> {
  const { startUtc, endUtcExclusive } = getLocalDateRangeBoundsUTC(
    range.startDate,
    range.endDate,
    timeZone,
  );
  const columns = [
    UTILITY_TX_BASE_COLUMNS,
    ...(options.includeTags ? ["tags"] : []),
    ...(options.includeItems ? ["items"] : []),
  ].join(", ");
  return collectPages<UtilityTxRow>(
    (from, to) =>
      supabase
        .from("transactions")
        .select(columns)
        .eq("user_id", userId)
        .in("type", types)
        .gte("transaction_date", startUtc)
        .lt("transaction_date", endUtcExclusive)
        .order("transaction_date", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to) as unknown as PromiseLike<PageResult<UtilityTxRow>>,
  );
}

function lastNDaysRange(today: string, days: number): DateRange {
  return { startDate: addDaysToDateString(today, -(days - 1)), endDate: today };
}

function isValidInstant(value: string | null | undefined): boolean {
  return Boolean(value && !Number.isNaN(Date.parse(value)));
}

function currencyCode(value: string | null | undefined): string {
  return normalizeCurrencyCode(value);
}

/** IDR first, then alphabetical (same order as the Utilities currency pickers). */
function sortCurrencyKeys(currencies: Iterable<string>): string[] {
  return Array.from(currencies).sort((a, b) => {
    if (a === "IDR") return -1;
    if (b === "IDR") return 1;
    return a.localeCompare(b);
  });
}

// --- Spending patterns (src/components/utilities/tools/spending-patterns-view.tsx)

export interface SpendingPatternsResult {
  range: DateRange;
  byCurrency: Array<{
    currency: string;
    weekdayTotal: number;
    weekendTotal: number;
    weekdayAvgPerDay: number;
    weekendAvgPerDay: number;
    txCount: number;
    busiestDay: string;
    busiestDayAmount: number;
  }>;
  truncated?: boolean;
}

async function runSpendingPatterns(
  supabase: PockySupabase,
  userId: string,
): Promise<SpendingPatternsResult> {
  const timeZone = await resolvePockyTimeZone(supabase, userId);
  const today = getTodayDateStringInTimeZone(timeZone);
  // The view fetches subDays(now, 180) .. now (181 calendar days inclusive).
  const range = {
    startDate: addDaysToDateString(today, -PATTERNS_WINDOW_DAYS),
    endDate: today,
  };
  const { rows, truncated } = await fetchUtilityTxRows(
    supabase,
    userId,
    range,
    timeZone,
    ["expense"],
  );

  // Calendar day counts over the analyzed window for per-day averages (the
  // transaction counts below are not day counts).
  const { weekdayDayCount, weekendDayCount } = countWeekdayWeekendDays(
    range.startDate,
  );

  // Shared aggregation (src/lib/utilities/spending-patterns.ts): rows are
  // grouped per currency first, so currencies are never mixed.
  const rowsByCurrency = new Map<string, PatternRow[]>();
  for (const row of rows) {
    if (!isValidInstant(row.transaction_date)) continue;
    const amount = Number(row.amount);
    if (!Number.isFinite(amount) || !(amount > 0)) continue;
    const currency = currencyCode(row.currency);
    const list = rowsByCurrency.get(currency) ?? [];
    list.push({
      dateKey: instantToDateStringInTimeZone(row.transaction_date, timeZone),
      amount,
    });
    rowsByCurrency.set(currency, list);
  }

  return {
    range,
    byCurrency: sortCurrencyKeys(rowsByCurrency.keys())
      .slice(0, 5)
      .map((currency) => {
        const aggregate = aggregateSpendingPatterns(
          rowsByCurrency.get(currency) ?? [],
        );
        const busiest = busiestDisplayDay(aggregate.dayTotals);
        return {
          currency,
          weekdayTotal: roundMoney(aggregate.weekdayTotal, currency),
          weekendTotal: roundMoney(aggregate.weekendTotal, currency),
          weekdayAvgPerDay: roundMoney(
            weekdayDayCount > 0 ? aggregate.weekdayTotal / weekdayDayCount : 0,
            currency,
          ),
          weekendAvgPerDay: roundMoney(
            weekendDayCount > 0 ? aggregate.weekendTotal / weekendDayCount : 0,
            currency,
          ),
          txCount: aggregate.txCount,
          busiestDay:
            busiest.displayIndex === null
              ? "-"
              : WEEKDAY_SHORT_NAMES[busiest.displayIndex],
          busiestDayAmount: roundMoney(busiest.amount, currency),
        };
      }),
    ...(truncated ? { truncated: true } : {}),
  };
}

// --- Micro spending (src/components/utilities/tools/micro-spending-view.tsx)

export interface MicroSpendingResult {
  range: DateRange;
  byCurrency: Array<{
    currency: string;
    threshold: number;
    microTotal: number;
    microCount: number;
    totalSpend: number;
    shareOfSpendPct: number | null;
    topCategories: Array<{ name: string; amount: number; count: number }>;
    topMerchants: Array<{ name: string; amount: number; count: number }>;
  }>;
  truncated?: boolean;
}

async function runMicroSpending(
  supabase: PockySupabase,
  userId: string,
): Promise<MicroSpendingResult> {
  const timeZone = await resolvePockyTimeZone(supabase, userId);
  const today = getTodayDateStringInTimeZone(timeZone);
  const range = lastNDaysRange(today, 90);
  const { rows, truncated } = await fetchUtilityTxRows(
    supabase,
    userId,
    range,
    timeZone,
    ["expense"],
  );

  const microRows: MicroSpendingRow[] = [];
  for (const row of rows) {
    if (!isValidInstant(row.transaction_date)) continue;
    microRows.push({
      dateKey: instantToDateStringInTimeZone(row.transaction_date, timeZone),
      amount: Number(row.amount),
      currency: currencyCode(row.currency),
      categoryName: row.category?.name ?? null,
      merchantText: getCleanDescription(row.description),
    });
  }

  // Shared aggregation (src/lib/utilities/micro-spending.ts): the denominator
  // sums every expense before threshold filtering, the threshold boundary is
  // inclusive, and groups rank within one currency only.
  const result = computeMicroSpending(microRows, {
    minorUnitOf: getCurrencyMinorUnit,
    perCurrencyLimit: 3,
  });
  const summaryByCurrency = new Map(
    result.summaries.map((summary) => [summary.currency, summary]),
  );
  // The module only summarizes currencies with at least one micro expense;
  // the tool still reports the full denominator for the others.
  const totalsByCurrency = new Map<string, number>();
  for (const row of microRows) {
    if (!Number.isFinite(row.amount) || !(row.amount > 0)) continue;
    totalsByCurrency.set(
      row.currency,
      (totalsByCurrency.get(row.currency) ?? 0) + row.amount,
    );
  }
  const groupsByCurrency = (groups: MicroGroup[]) => {
    const map = new Map<string, MicroGroup[]>();
    for (const group of groups) {
      const list = map.get(group.currency) ?? [];
      list.push(group);
      map.set(group.currency, list);
    }
    return map;
  };
  const categoriesByCurrency = groupsByCurrency(result.categories);
  const merchantsByCurrency = groupsByCurrency(result.merchants);

  return {
    range,
    byCurrency: sortCurrencyKeys(result.currencies)
      .slice(0, 5)
      .map((currency) => {
        const summary = summaryByCurrency.get(currency);
        return {
          currency,
          threshold: microThresholdForMinorUnit(getCurrencyMinorUnit(currency)),
          microTotal: roundMoney(summary?.total ?? 0, currency),
          microCount: summary?.count ?? 0,
          totalSpend: roundMoney(
            summary?.totalSpend ?? totalsByCurrency.get(currency) ?? 0,
            currency,
          ),
          // The module only summarizes currencies with a micro row; the
          // original tool still reported 0% for spend-only currencies.
          shareOfSpendPct:
            summary?.shareOfSpendPct ??
            ((totalsByCurrency.get(currency) ?? 0) > 0 ? 0 : null),
          topCategories: (categoriesByCurrency.get(currency) ?? []).map((group) => ({
            name: group.name,
            amount: roundMoney(group.total, currency),
            count: group.count,
          })),
          topMerchants: (merchantsByCurrency.get(currency) ?? []).map((group) => ({
            name: group.name,
            amount: roundMoney(group.total, currency),
            count: group.count,
          })),
        };
      }),
    ...(truncated ? { truncated: true } : {}),
  };
}

// --- Budget ratio (src/components/utilities/tools/budget-ratio-view.tsx)

export interface BudgetRatioResult {
  range: DateRange;
  targets: { needs: number; wants: number; savingsDebt: number };
  byCurrency: Array<{
    currency: string;
    avgIncomeMonthly: number;
    needs: { monthly: number; pct: number | null };
    wants: { monthly: number; pct: number | null };
    savingsDebt: { monthly: number; pct: number | null };
    unclassified: { monthly: number; pct: number | null };
    excluded: { monthly: number; pct: number | null };
  }>;
  truncated?: boolean;
}

async function runBudgetRatio(
  supabase: PockySupabase,
  userId: string,
): Promise<BudgetRatioResult> {
  const timeZone = await resolvePockyTimeZone(supabase, userId);
  const today = getTodayDateStringInTimeZone(timeZone);
  const range = lastNDaysRange(today, 90);
  const [transactionFetch, categoriesResult] = await Promise.all([
    fetchUtilityTxRows(supabase, userId, range, timeZone, ["expense", "income"]),
    supabase
      .from("categories")
      .select("id, name, bucket")
      .eq("user_id", userId)
      .eq("type", "expense")
      .order("name", { ascending: true })
      .limit(200),
  ]);
  const { rows, truncated } = transactionFetch;

  // Stored bucket assignments (migration 054) win over the name defaults.
  const storedBuckets: Record<string, BudgetBucket> = {};
  const nameToId: Record<string, string> = {};
  for (const category of categoriesResult.data ?? []) {
    const normalized = normalizeBudgetCategoryName(category.name);
    if (!(normalized in nameToId)) nameToId[normalized] = category.id;
    if (!category.bucket) continue;
    const stored = fromStoredBudgetBucket(category.bucket);
    if (stored) storedBuckets[category.id] = stored;
  }

  interface BudgetAggregate {
    income: number;
    totals: Record<BudgetBucket, number>;
    unclassified: number;
  }
  const byCurrency = new Map<string, BudgetAggregate>();
  for (const row of rows) {
    if (!isValidInstant(row.transaction_date)) continue;
    const amount = Number(row.amount);
    if (!Number.isFinite(amount) || !(amount > 0)) continue;
    const currency = currencyCode(row.currency);
    const aggregate = byCurrency.get(currency) ?? {
      income: 0,
      totals: { needs: 0, wants: 0, savingsDebt: 0, excluded: 0 },
      unclassified: 0,
    };
    if (row.type === "income") {
      if (!isExcludedIncomeName(row.category?.name)) {
        aggregate.income += amount;
      }
      byCurrency.set(currency, aggregate);
      continue;
    }
    if (row.type !== "expense") {
      byCurrency.set(currency, aggregate);
      continue;
    }
    // Goal deposits count once in the savings bucket, whatever the category.
    if (row.description?.includes("[Ref:goal-")) {
      aggregate.totals.savingsDebt += amount;
      byCurrency.set(currency, aggregate);
      continue;
    }
    const normalized = normalizeBudgetCategoryName(row.category?.name);
    if (!normalized) {
      aggregate.unclassified += amount;
      byCurrency.set(currency, aggregate);
      continue;
    }
    // Same precedence as the view: stored bucket -> name default.
    const classification = resolveBudgetBucket({
      normalizedName: normalized,
      categoryId: row.category_id ?? null,
      storedBuckets,
      nameToId,
    });
    if (classification.bucket) aggregate.totals[classification.bucket] += amount;
    else aggregate.unclassified += amount;
    byCurrency.set(currency, aggregate);
  }

  return {
    range,
    targets: { ...BUDGET_RATIO_TARGETS },
    byCurrency: sortCurrencyKeys(byCurrency.keys())
      .slice(0, 5)
      .map((currency) => {
        const aggregate = byCurrency.get(currency)!;
        const avgIncomeMonthly = monthlyFrom90DayWindow(aggregate.income);
        const entryOf = (bucket: BudgetBucket) => {
          const monthly = monthlyFrom90DayWindow(aggregate.totals[bucket]);
          return {
            monthly: roundMoney(monthly, currency),
            pct: percentOfAverageIncome(monthly, avgIncomeMonthly),
          };
        };
        const unclassifiedMonthly = monthlyFrom90DayWindow(aggregate.unclassified);
        return {
          currency,
          avgIncomeMonthly: roundMoney(avgIncomeMonthly, currency),
          needs: entryOf("needs"),
          wants: entryOf("wants"),
          savingsDebt: entryOf("savingsDebt"),
          unclassified: {
            monthly: roundMoney(unclassifiedMonthly, currency),
            pct: percentOfAverageIncome(unclassifiedMonthly, avgIncomeMonthly),
          },
          excluded: entryOf("excluded"),
        };
      }),
    ...(truncated ? { truncated: true } : {}),
  };
}

// --- Shared recurring / debt reads for fixed-cost ratio and safe-to-spend

interface ToolRecurringRow {
  id: string;
  name: string;
  amount: number;
  currency: string;
  type: string;
  is_active: boolean;
  next_due_date: string;
  end_date: string | null;
  frequency: string;
  interval_count: number;
  anchor_day: number | null;
  start_date: string;
  account_id: string | null;
}

async function fetchActiveRecurringRows(
  supabase: PockySupabase,
  userId: string,
): Promise<ToolRecurringRow[]> {
  const { data, error } = await supabase
    .from("recurring_transactions")
    .select(
      "id, name, amount, currency, type, is_active, next_due_date, end_date, frequency, interval_count, anchor_day, start_date, account_id",
    )
    .eq("user_id", userId)
    .eq("is_active", true)
    .order("next_due_date", { ascending: true })
    .limit(200);
  if (error) throw error;
  return (data ?? []) as unknown as ToolRecurringRow[];
}

async function fetchAccountCurrencyMap(
  supabase: PockySupabase,
  userId: string,
  ids: string[],
): Promise<Map<string, string>> {
  const unique = Array.from(new Set(ids)).slice(0, 100);
  if (unique.length === 0) return new Map();
  const { data, error } = await supabase
    .from("accounts")
    .select("id, currency")
    .eq("user_id", userId)
    .in("id", unique);
  // A failed lookup would silently drop rows into the wrong currency bucket.
  if (error) throw error;
  return new Map((data ?? []).map((row) => [row.id, row.currency]));
}

interface ToolDebtRow {
  id: string;
  counterparty_name: string;
  type: string;
  status: string;
  currency: string;
  initial_amount: number;
  remaining_amount: number;
  due_date: string | null;
  planned_payment_amount: number | null;
  schedule_interval_count: number | null;
  schedule_interval_unit: string | null;
  schedule_frequency: string | null;
}

async function fetchActiveDebtRows(
  supabase: PockySupabase,
  userId: string,
): Promise<{
  debts: ToolDebtRow[];
  installmentsByDebt: Map<string, InstallmentLike[]>;
}> {
  const { data, error } = await supabase
    .from("debts")
    .select(
      "id, counterparty_name, type, status, currency, initial_amount, remaining_amount, due_date, planned_payment_amount, schedule_interval_count, schedule_interval_unit, schedule_frequency",
    )
    .eq("user_id", userId)
    .eq("status", "active")
    .eq("type", "debt")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  const debts = (data ?? []) as unknown as ToolDebtRow[];
  const installmentsByDebt = new Map<string, InstallmentLike[]>();
  const ids = debts.map((debt) => debt.id);
  // Chunked + paged: one `.in(...)` over every debt id with a 500-row cap
  // would silently drop later installments (and understate obligations).
  for (let offset = 0; offset < ids.length; offset += 100) {
    const chunk = ids.slice(offset, offset + 100);
    const { rows } = await collectPages<InstallmentLike & { debt_id: string }>((from, to) =>
      supabase
        .from("debt_installments")
        .select(
          "debt_id, sequence, due_date, principal_amount, interest_amount, fee_amount, paid_principal_amount, paid_interest_amount, paid_fee_amount, written_off_principal_amount, written_off_interest_amount, written_off_fee_amount",
        )
        .eq("user_id", userId)
        .in("debt_id", chunk)
        .order("debt_id", { ascending: true })
        .order("sequence", { ascending: true })
        .range(from, to),
    );
    for (const row of rows) {
      const list = installmentsByDebt.get(row.debt_id) ?? [];
      list.push(row);
      installmentsByDebt.set(row.debt_id, list);
    }
  }
  return { debts, installmentsByDebt };
}

function debtSourceOf(
  debt: ToolDebtRow,
  installments: InstallmentLike[],
): DebtScheduleSource {
  return {
    initial_amount: debt.initial_amount,
    remaining_amount: debt.remaining_amount,
    due_date: debt.due_date,
    installments,
  };
}

// --- Fixed cost ratio (src/components/utilities/tools/fixed-cost-ratio-view.tsx)

export interface FixedCostRatioResult {
  range: DateRange;
  byCurrency: Array<{
    currency: string;
    avgIncomePerMonth: number;
    recurringPerMonth: number;
    debtPerMonth: number;
    fixedTotalPerMonth: number;
    ratioPct: number | null;
    recurringCount: number;
    debtCount: number;
    largest: Array<{
      label: string;
      kind: "recurring" | "debt";
      monthlyAmount: number;
    }>;
  }>;
  truncated?: boolean;
}

async function runFixedCostRatio(
  supabase: PockySupabase,
  userId: string,
): Promise<FixedCostRatioResult> {
  const timeZone = await resolvePockyTimeZone(supabase, userId);
  const today = getTodayDateStringInTimeZone(timeZone);
  const range = lastNDaysRange(today, 90);
  const [incomeFetch, recurringRows, debtData] = await Promise.all([
    fetchUtilityTxRows(supabase, userId, range, timeZone, ["income"]),
    fetchActiveRecurringRows(supabase, userId),
    fetchActiveDebtRows(supabase, userId),
  ]);
  const accountCurrencies = await fetchAccountCurrencyMap(
    supabase,
    userId,
    recurringRows
      .map((row) => row.account_id)
      .filter((id): id is string => Boolean(id)),
  );

  const incomeByCurrency = new Map<string, number>();
  for (const row of incomeFetch.rows) {
    if (!isValidInstant(row.transaction_date)) continue;
    const amount = Number(row.amount);
    if (!Number.isFinite(amount) || !(amount > 0)) continue;
    if (isExcludedIncomeCategory(row.category?.name)) continue;
    addToCurrencyMap(incomeByCurrency, row.currency, amount);
  }

  const recurringInputs: RecurringFixedCostInput[] = recurringRows.map((row) => ({
    id: row.id,
    label: row.name ?? "",
    amount: Number(row.amount),
    currency: currencyCode(
      row.currency || accountCurrencies.get(row.account_id ?? ""),
    ),
    isActive: row.is_active,
    type: row.type,
    frequency: row.frequency,
    intervalCount: row.interval_count,
  }));

  const debtInputs: DebtFixedCostInput[] = [];
  for (const debt of debtData.debts) {
    const currency = currencyCode(debt.currency);
    const installments = debtData.installmentsByDebt.get(debt.id) ?? [];
    const source = debtSourceOf(debt, installments);
    const summary = summarizeDebt(source);
    // One-off / legacy single-row debts are not a recurring monthly charge
    // (same guard as the view and the detail payoff simulator).
    if (summary.installmentCount <= 1) continue;
    let basePayment = deriveBasePayment(
      { ...source, planned_payment_amount: debt.planned_payment_amount },
      summary,
    );
    if (!(basePayment > 0)) basePayment = summary.nextDueAmount;
    debtInputs.push({
      id: debt.id,
      label: debt.counterparty_name ?? "",
      currency,
      status: debt.status,
      type: debt.type,
      installmentCount: summary.installmentCount,
      basePayment,
      nextDueAmount: summary.nextDueAmount,
      interval: resolveScheduleInterval(debt),
    });
  }

  // Shared math (src/lib/utilities/fixed-cost-ratio.ts): per-currency
  // recurring + debt totals with the ranked largest items.
  const byCurrency = summarizeFixedCosts(recurringInputs, debtInputs);

  const currencies = sortCurrencyKeys(
    new Set<string>([...incomeByCurrency.keys(), ...byCurrency.keys()]),
  );

  return {
    range,
    byCurrency: currencies.slice(0, 5).map((currency) => {
      const aggregate = byCurrency.get(currency) ?? emptyFixedCostAggregate();
      // The view divides the 90-day income by 3 (≈2.96 months), so the ratio
      // reads ~1.4% high; kept identical to the Utilities numbers (audit note).
      const avgIncomePerMonth = averageMonthlyIncomeFrom90Days(
        incomeByCurrency.get(currency) ?? 0,
      );
      const fixedTotalPerMonth =
        aggregate.recurringPerMonth + aggregate.debtPerMonth;
      return {
        currency,
        avgIncomePerMonth: roundMoney(avgIncomePerMonth, currency),
        recurringPerMonth: roundMoney(aggregate.recurringPerMonth, currency),
        debtPerMonth: roundMoney(aggregate.debtPerMonth, currency),
        fixedTotalPerMonth: roundMoney(fixedTotalPerMonth, currency),
        ratioPct: fixedCostRatioPct(fixedTotalPerMonth, avgIncomePerMonth),
        recurringCount: aggregate.recurringCount,
        debtCount: aggregate.debtCount,
        largest: aggregate.items.slice(0, 5).map((item) => ({
          label: item.label,
          kind: item.kind,
          monthlyAmount: roundMoney(item.monthlyAmount, currency),
        })),
      };
    }),
    ...(incomeFetch.truncated ? { truncated: true } : {}),
  };
}

// --- Safe to spend (src/components/utilities/tools/safe-to-spend-view.tsx)

export interface SafeToSpendResult {
  monthEnd: string;
  daysLeft: number;
  byCurrency: Array<{
    currency: string;
    liquid: number;
    obligations: { recurring: number; debt: number; total: number };
    safePool: number;
    perDay: number;
    upcomingCount: number;
  }>;
}

async function runSafeToSpend(
  supabase: PockySupabase,
  userId: string,
): Promise<SafeToSpendResult> {
  const timeZone = await resolvePockyTimeZone(supabase, userId);
  const today = getTodayDateStringInTimeZone(timeZone);
  const monthEnd = monthEndOf(today);
  const daysLeft = daysLeftInMonth(today);

  const [accountsResult, recurringRows, debtData] = await Promise.all([
    supabase
      .from("accounts")
      .select("id, type, currency, current_balance, is_active")
      .eq("user_id", userId)
      .order("created_at", { ascending: true })
      .limit(100),
    fetchActiveRecurringRows(supabase, userId),
    fetchActiveDebtRows(supabase, userId),
  ]);
  if (accountsResult.error) throw accountsResult.error;
  const accountCurrencies = await fetchAccountCurrencyMap(
    supabase,
    userId,
    recurringRows
      .map((row) => row.account_id)
      .filter((id): id is string => Boolean(id)),
  );

  const liquidByCurrency = new Map<string, number>();
  for (const account of accountsResult.data ?? []) {
    if (!account.is_active) continue;
    if (!isLiquidAccountType(account.type)) continue;
    addToCurrencyMap(
      liquidByCurrency,
      account.currency,
      Number(account.current_balance) || 0,
    );
  }

  const recurringInputs: RecurringObligationInput[] = recurringRows.map((row) => ({
    type: row.type,
    isActive: row.is_active,
    currency: currencyCode(
      row.currency || accountCurrencies.get(row.account_id ?? ""),
    ),
    amount: Number(row.amount),
    nextDueDate: row.next_due_date,
    endDate: row.end_date,
    frequency: row.frequency,
    intervalCount: row.interval_count,
    anchorDay: row.anchor_day,
    startDate: row.start_date,
  }));
  const debtInputs: Array<InstallmentObligationInput & { currency: string }> = [];
  for (const debt of debtData.debts) {
    if (debt.status !== "active" || debt.type !== "debt") continue;
    const currency = currencyCode(debt.currency);
    const installments = debtData.installmentsByDebt.get(debt.id) ?? [];
    if (installments.length === 0) {
      // Legacy debt without schedule rows: summarizeDebt's totalRemaining is
      // what the safe-to-spend view shows (principal + any unpaid interest or
      // fees), not just the principal column.
      debtInputs.push({
        currency,
        dueDate: debt.due_date,
        remaining: summarizeDebt(debtSourceOf(debt, [])).totalRemaining,
      });
      continue;
    }
    for (const installment of installments) {
      debtInputs.push({
        currency,
        dueDate: installment.due_date,
        remaining: installmentRemaining(installment).total,
      });
    }
  }

  return {
    monthEnd,
    daysLeft,
    byCurrency: sortCurrencyKeys(liquidByCurrency.keys())
      .slice(0, 5)
      .map((currency) => {
        const liquid = liquidByCurrency.get(currency) ?? 0;
        // Shared obligation math (src/lib/utilities/safe-to-spend.ts).
        const recurring = recurringObligationsUntil(
          recurringInputs,
          currency,
          monthEnd,
        );
        const debt = sumInstallmentObligations(
          debtInputs.filter((entry) => entry.currency === currency),
          monthEnd,
        );
        const obligations = recurring.total + debt.total;
        const safePool = Math.max(0, liquid - obligations);
        return {
          currency,
          liquid: roundMoney(liquid, currency),
          obligations: {
            recurring: roundMoney(recurring.total, currency),
            debt: roundMoney(debt.total, currency),
            total: roundMoney(obligations, currency),
          },
          safePool: roundMoney(safePool, currency),
          perDay: roundMoney(safePool / daysLeft, currency),
          upcomingCount: recurring.count + debt.count,
        };
      }),
  };
}

// --- Age of money (src/components/utilities/tools/age-of-money-view.tsx)

export interface AgeOfMoneyResult {
  range: DateRange;
  recentWindowDays: number;
  byCurrency: Array<{
    currency: string;
    avgAgeDays: number | null;
    matchedTotal: number;
    coveragePct: number | null;
    status: "ok" | "no_recent_spend" | "no_income_match";
  }>;
  truncated?: boolean;
}

async function runAgeOfMoney(
  supabase: PockySupabase,
  userId: string,
): Promise<AgeOfMoneyResult> {
  const timeZone = await resolvePockyTimeZone(supabase, userId);
  const today = getTodayDateStringInTimeZone(timeZone);
  // Same 181-day window as the view (subDays(now, 180) .. now).
  const range = {
    startDate: addDaysToDateString(today, -AGE_WINDOW_DAYS),
    endDate: today,
  };
  const { rows, truncated } = await fetchUtilityTxRows(
    supabase,
    userId,
    range,
    timeZone,
    ["income", "expense"],
  );
  const cutoffKey = ageCutoffKey(today);

  const eventsByCurrency = new Map<string, AgeEvent[]>();
  for (const row of rows) {
    if (row.type !== "income" && row.type !== "expense") continue;
    if (!isValidInstant(row.transaction_date)) continue;
    const amount = Number(row.amount);
    if (!Number.isFinite(amount) || !(amount > 0)) continue;
    const currency = currencyCode(row.currency);
    const list = eventsByCurrency.get(currency) ?? [];
    list.push({
      dateKey: instantToDateStringInTimeZone(row.transaction_date, timeZone),
      timeMs: Date.parse(row.transaction_date),
      kind: row.type,
      amount,
    });
    eventsByCurrency.set(currency, list);
  }

  // Shared FIFO math (src/lib/utilities/age-of-money.ts): income lots queue
  // oldest-first and expenses consume them. Only the tool's one-decimal
  // rounding of the average age and coverage stays here.
  return {
    range,
    recentWindowDays: AGE_RECENT_WINDOW_DAYS,
    byCurrency: sortCurrencyKeys(eventsByCurrency.keys())
      .slice(0, 5)
      .map((currency) => {
        const result = computeAgeOfMoney(
          eventsByCurrency.get(currency) ?? [],
          cutoffKey,
        );
        return {
          currency,
          avgAgeDays:
            result.avgAgeDays === null
              ? null
              : Math.round(result.avgAgeDays * 10) / 10,
          matchedTotal: roundMoney(result.matchedTotal, currency),
          coveragePct:
            result.coveragePct === null
              ? null
              : Math.round(result.coveragePct * 10) / 10,
          status: result.status,
        };
      }),
    ...(truncated ? { truncated: true } : {}),
  };
}

// --- Data health (src/components/utilities/tools/data-health-view.tsx)

export interface DataHealthResult {
  range: DateRange;
  scanned: number;
  problemCount: number;
  tidyPct: number;
  issues: { noTags: number; emptyDescription: number; incompleteItems: number };
  truncated?: boolean;
}

async function runDataHealth(
  supabase: PockySupabase,
  userId: string,
): Promise<DataHealthResult> {
  const timeZone = await resolvePockyTimeZone(supabase, userId);
  const today = getTodayDateStringInTimeZone(timeZone);
  const range = {
    startDate: addDaysToDateString(today, -AGE_WINDOW_DAYS),
    endDate: today,
  };
  const { rows, truncated } = await fetchUtilityTxRows(
    supabase,
    userId,
    range,
    timeZone,
    ["expense", "income"],
    { includeTags: true, includeItems: true },
  );

  // Same classification the Data Health view does, summarized by the shared
  // module so the tool answer and the view can never disagree on the numbers.
  const flags = rows.map((row) => {
    const stored = normalizeStoredItems(row.items);
    const items =
      stored.length > 0 ? stored : parseItemsFromDescription(row.description);
    return {
      id: row.id,
      noTags: !Array.isArray(row.tags) || row.tags.length === 0,
      emptyDescription: getCleanDescription(row.description).trim() === "",
      incompleteItems: items.length > 0 && hasIncompleteItem(items),
    };
  });
  const summary = summarizeDataHealth(flags);

  return {
    range,
    scanned: summary.scanned,
    problemCount: summary.problemCount,
    tidyPct: summary.tidyPct,
    issues: summary.issues,
    ...(truncated ? { truncated: true } : {}),
  };
}

// --- Purchase interval (src/components/utilities/purchase-interval-view.tsx)

export interface PurchaseIntervalResult {
  keyword: string;
  range: DateRange;
  matchedCount: number;
  byCurrency: Array<{
    currency: string;
    purchases: number;
    total: number;
    medianGapDays: number | null;
    avgGapDays: number | null;
    lastPurchase: string | null;
    nextExpected: string | null;
  }>;
  truncated?: boolean;
}

const PURCHASE_INTERVAL_ROW_LIMIT = 1_000;

async function runPurchaseInterval(
  supabase: PockySupabase,
  userId: string,
  args: Record<string, unknown>,
): Promise<PurchaseIntervalResult> {
  const timeZone = await resolvePockyTimeZone(supabase, userId);
  const today = getTodayDateStringInTimeZone(timeZone);
  const range = lastNDaysRange(today, 90);
  const keyword = String(args.keyword ?? "").trim();
  const normalizedKeyword = keyword.toLowerCase();
  const { startUtc, endUtcExclusive } = getLocalDateRangeBoundsUTC(
    range.startDate,
    range.endDate,
    timeZone,
  );
  const tag = normalizedKeyword.startsWith("#")
    ? normalizeTag(normalizedKeyword)
    : null;

  // Same filter semantics as getUtilityExpenseTransactions: `#tag` matches the
  // tags column, anything else is a description ilike. Newest first so a cap
  // never hides the latest purchases (lastPurchase/nextExpected stay correct);
  // the exact count tells whether older rows were left out.
  let request = supabase
    .from("transactions")
    .select("id, amount, currency, transaction_date, description, items", {
      count: "exact",
    })
    .eq("user_id", userId)
    .eq("type", "expense")
    .gte("transaction_date", startUtc)
    .lt("transaction_date", endUtcExclusive);
  if (tag) {
    request = request.contains("tags", [tag]);
  } else {
    const pattern = `%${keyword.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
    request = request.ilike("description", pattern);
  }
  const { data, error, count } = await request
    .order("transaction_date", { ascending: false })
    .order("id", { ascending: false })
    .limit(PURCHASE_INTERVAL_ROW_LIMIT);
  if (error) throw error;
  const rows = data ?? [];
  const capped = (count ?? rows.length) > rows.length;

  interface PurchaseAggregate {
    days: Set<string>;
    purchases: number;
    total: number;
  }
  const byCurrency = new Map<string, PurchaseAggregate>();
  let matchedCount = 0;
  for (const row of rows) {
    if (!isValidInstant(row.transaction_date)) continue;
    const currency = currencyCode(row.currency);
    const stored = normalizeStoredItems(row.items);
    const lines =
      stored.length > 0 ? stored : parseItemsFromDescription(row.description);
    const cleanDescription = (
      getCleanDescription(row.description) ?? ""
    ).toLowerCase();
    // Tag searches match whole transactions; item-name matches use my portion.
    const matchingLines = tag
      ? []
      : lines.filter((line) =>
          line.name.toLowerCase().includes(normalizedKeyword),
        );
    let amount: number;
    if (matchingLines.length > 0) {
      amount = matchingLines.reduce(
        (sum, line) => sum + getItemMyTotal(line, currency),
        0,
      );
    } else if (tag || cleanDescription.includes(normalizedKeyword)) {
      amount = Number(row.amount) || 0;
    } else {
      continue;
    }
    const aggregate = byCurrency.get(currency) ?? {
      days: new Set<string>(),
      purchases: 0,
      total: 0,
    };
    aggregate.days.add(
      instantToDateStringInTimeZone(row.transaction_date, timeZone),
    );
    aggregate.purchases += 1;
    aggregate.total += amount;
    byCurrency.set(currency, aggregate);
    matchedCount += 1;
  }

  return {
    keyword,
    range,
    matchedCount,
    byCurrency: sortCurrencyKeys(byCurrency.keys())
      .slice(0, 5)
      .map((currency) => {
        const aggregate = byCurrency.get(currency)!;
        // Shared cycle math (src/lib/utilities/purchase-interval.ts): one
        // entry per purchase day, gaps within a currency (the view pools
        // currencies into one timeline - audit note). The tool keeps its
        // one-decimal output.
        const cycle = computePurchaseCycle(aggregate.days);
        return {
          currency,
          purchases: aggregate.purchases,
          total: roundMoney(aggregate.total, currency),
          medianGapDays:
            cycle.medianGap === null
              ? null
              : Math.round(cycle.medianGap * 10) / 10,
          avgGapDays:
            cycle.avgGap === null ? null : Math.round(cycle.avgGap * 10) / 10,
          lastPurchase: cycle.lastDay,
          nextExpected: cycle.nextExpected,
        };
      }),
    ...(capped ? { truncated: true } : {}),
  };
}

// ---------------------------------------------------------------------------
// Help tool
// ---------------------------------------------------------------------------

export interface AppHelpResult {
  topic: string | null;
  matched: boolean;
  capabilities: Array<{ area: string; page: string; summary: string }>;
}

const APP_HELP: Array<{ area: string; page: string; summary: string }> = [
  {
    area: "Accounts",
    page: "/accounts",
    summary:
      "Create bank, cash, e-wallet, investment or credit-card accounts and see balances per currency.",
  },
  {
    area: "Transactions",
    page: "/transactions",
    summary:
      "Add income or expense (items, charges, split payment across accounts), filter, edit and export.",
  },
  {
    area: "Transfers",
    page: "/accounts/transfers",
    summary: "Move money between accounts with fees and exchange rates.",
  },
  {
    area: "Budgets",
    page: "/budget",
    summary: "Set monthly limits per category and track actual spending against them.",
  },
  {
    area: "Recurring",
    page: "/recurring",
    summary: "Schedule repeating bills; they feed the due center.",
  },
  {
    area: "Goals",
    page: "/goals",
    summary: "Savings goals with deposits and optional saving challenges.",
  },
  {
    area: "Debts",
    page: "/debts",
    summary: "Debts and receivables with installments, payments and payoff simulation.",
  },
  {
    area: "Credit cards",
    page: "/due-center",
    summary: "Statements, minimum payment, interest, late fees and card payments.",
  },
  {
    area: "Split bill",
    page: "/split-bill",
    summary:
      "Patungan: participants, items, charges, then record your portion as a transaction.",
  },
  {
    area: "Investments",
    page: "/investments",
    summary: "Stock, crypto and ETF holdings and trades.",
  },
  {
    area: "Net worth",
    page: "/net-worth",
    summary: "Assets minus liabilities converted to IDR, with snapshot history.",
  },
  {
    area: "Reports",
    page: "/reports",
    summary: "KPIs, cashflow trend, spending heatmap and category breakdown per period.",
  },
  {
    area: "Tags",
    page: "/tags",
    summary: "Tag analytics, automatic tag rules and tag management.",
  },
  {
    area: "Utilities",
    page: "/utilities",
    summary:
      "Calculators and ledger analysis tools (spending needs, buy cycle, text merge and 30+ more).",
  },
  {
    area: "Settings",
    page: "/settings",
    summary: "Language, timezone, display currency, privacy mode and exchange rates.",
  },
];

async function runAppHelp(args: Record<string, unknown>): Promise<AppHelpResult> {
  const topic = typeof args.topic === "string" ? args.topic.trim().toLowerCase() : null;
  if (!topic) {
    return { topic: null, matched: true, capabilities: APP_HELP.slice(0, 12) };
  }
  const matches = APP_HELP.filter((entry) =>
    `${entry.area} ${entry.page} ${entry.summary}`.toLowerCase().includes(topic),
  );
  return matches.length > 0
    ? { topic, matched: true, capabilities: matches.slice(0, 8) }
    : { topic, matched: false, capabilities: APP_HELP.slice(0, 8) };
}

// ---------------------------------------------------------------------------
// Web search tool (Tavily, Wikipedia fallback, Supabase cache)
// ---------------------------------------------------------------------------

/** One week: a repeated query inside it never calls a provider again. */
const WEB_SEARCH_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Provider timeout: one slow call must not stall the whole chat turn. */
const WEB_SEARCH_TIMEOUT_MS = 8_000;
const TAVILY_SEARCH_URL = "https://api.tavily.com/search";

interface WebSearchCacheReadQuery {
  eq: (column: string, value: string) => WebSearchCacheReadQuery;
  gt: (column: string, value: string) => WebSearchCacheReadQuery;
  limit: (count: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>;
}

interface WebSearchCacheTable {
  select: (columns: string) => WebSearchCacheReadQuery;
  upsert: (
    value: Record<string, unknown>,
    options: { onConflict: string },
  ) => PromiseLike<{ error: unknown }>;
}

/**
 * pocky_web_search_cache is not in the generated Database type yet, so every
 * access goes through this narrow structural cast (same pattern as
 * steering-store.ts and the other Pocky tables in orchestrate.ts). Every
 * query still carries the user_id filter, so RLS and the explicit scope agree.
 */
function webSearchCacheTable(supabase: PockySupabase): WebSearchCacheTable {
  return (supabase as unknown as { from: (table: string) => WebSearchCacheTable }).from(
    "pocky_web_search_cache",
  );
}

/**
 * Cache read: only an unexpired row of this user counts. A read failure is
 * logged and treated as a miss, never as a reason to fail the tool.
 */
async function readWebSearchCache(
  supabase: PockySupabase,
  userId: string,
  queryHash: string,
): Promise<WebSearchPayload | null> {
  try {
    const { data, error } = await webSearchCacheTable(supabase)
      .select("source, results")
      .eq("user_id", userId)
      .eq("query_hash", queryHash)
      .gt("expires_at", new Date().toISOString())
      .limit(1);
    if (error) {
      console.warn("[pocky-tools] web search cache read failed", error);
      return null;
    }
    const row = (data ?? [])[0] as Record<string, unknown> | undefined;
    return parseStoredWebSearch(row?.source, row?.results);
  } catch (error) {
    console.warn("[pocky-tools] web search cache read failed", error);
    return null;
  }
}

/**
 * Cache write: upsert on (user_id, query_hash) and refresh the 7-day expiry,
 * so a repeated query is free for another week. An empty result list is a
 * valid answer but not worth a week-long cache - the next ask may match.
 * A write failure is logged only: the answer was already fetched.
 */
async function writeWebSearchCache(
  supabase: PockySupabase,
  userId: string,
  query: string,
  queryHash: string,
  payload: WebSearchPayload,
): Promise<void> {
  if (payload.results.length === 0) return;
  const now = Date.now();
  try {
    const { error } = await webSearchCacheTable(supabase).upsert(
      {
        user_id: userId,
        query_hash: queryHash,
        query,
        source: payload.source,
        results: { results: payload.results, truncated: payload.truncated },
        fetched_at: new Date(now).toISOString(),
        expires_at: new Date(now + WEB_SEARCH_CACHE_TTL_MS).toISOString(),
      },
      { onConflict: "user_id,query_hash" },
    );
    if (error) console.warn("[pocky-tools] web search cache write failed", error);
  } catch (error) {
    console.warn("[pocky-tools] web search cache write failed", error);
  }
}

/**
 * One provider call with an 8s abort timeout. Non-2xx throws so the caller
 * falls back; the body is returned untyped for the pure shaping helpers.
 */
async function fetchWebSearchJson(url: string, init?: RequestInit): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WEB_SEARCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      // A search answer must come from the provider, never from a stale cache.
      cache: "no-store",
    });
    if (!response.ok) {
      throw new Error(`web search provider returned HTTP ${response.status}`);
    }
    return (await response.json()) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Tavily search. With TAVILY_API_KEY the request is authenticated; without
 * it, Tavily's documented keyless access mode is requested through the
 * `X-Tavily-Access-Mode: keyless` header (rate limited). The key is read here
 * and sent only as the Authorization header - it is never logged.
 */
async function fetchTavilyWebSearch(
  query: string,
): Promise<WebSearchShaping | null> {
  const key = process.env.TAVILY_API_KEY?.trim();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (key) headers.Authorization = `Bearer ${key}`;
  else headers["X-Tavily-Access-Mode"] = "keyless";

  try {
    const payload = await fetchWebSearchJson(TAVILY_SEARCH_URL, {
      method: "POST",
      headers,
      body: JSON.stringify({ query, max_results: 5, search_depth: "basic" }),
    });
    return shapeTavilyResults(payload);
  } catch (error) {
    console.warn(
      "[pocky-tools] Tavily web search failed, falling back to Wikipedia:",
      error instanceof Error ? error.message : "unknown error",
    );
    return null;
  }
}

/**
 * Wikipedia fallback: the ID/EN heuristic picks the edition, the search API
 * returns at most 5 hits which are shaped into title/snippet/page URL.
 */
async function fetchWikipediaWebSearch(
  query: string,
): Promise<WebSearchShaping | null> {
  const lang = detectWikipediaLanguage(query);
  try {
    const payload = await fetchWebSearchJson(wikipediaSearchUrl(lang, query));
    return shapeWikipediaResults(payload, lang);
  } catch (error) {
    console.warn(
      "[pocky-tools] Wikipedia web search failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    return null;
  }
}

/**
 * webSearch: cache first, Tavily next, Wikipedia as the fallback. Returns the
 * model-facing payload or an explicit failure - never a fake empty success.
 *
 * Privacy: the query leaves the app to the search provider (Tavily, or
 * Wikipedia) when it is not cached; the cache row is owner-scoped so only the
 * user who asked can read it back.
 */
async function runWebSearch(
  supabase: PockySupabase,
  userId: string,
  args: Record<string, unknown>,
): Promise<PockyToolResult> {
  const query = normalizeWebSearchQuery(args.query);
  if (!query) return { ok: false, error: "web search needs a query" };

  const queryHash = webSearchCacheKey(query);
  const cached = await readWebSearchCache(supabase, userId, queryHash);
  if (cached) return { ok: true, data: formatWebSearchForModel(cached) };

  const tavily = await fetchTavilyWebSearch(query);
  const source = chooseWebSearchSource(tavily);
  const shaped =
    source === "tavily" && tavily
      ? tavily
      : await fetchWikipediaWebSearch(query);
  if (!shaped) return { ok: false, error: "web search is unavailable right now" };

  const payload: WebSearchPayload = {
    source,
    results: shaped.results,
    truncated: shaped.truncated,
  };
  await writeWebSearchCache(supabase, userId, query, queryHash, payload);
  return { ok: true, data: formatWebSearchForModel(payload) };
}

export interface FinancialHealthSnapshotResult {
  balances: {
    accountCount: number;
    liquidByCurrency: CurrencyBreakdown[];
    cardOutstandingByCurrency: CurrencyBreakdown[];
  } | null;
  cashflowThisMonth: {
    range: DateRange;
    compareRange?: DateRange;
    byCurrency: SpendingSummaryResult["byCurrency"];
    totalsComplete?: boolean;
  } | null;
  budgets: {
    totalBudgets: number;
    overCount: number;
    nearCount: number;
    byCurrency: BudgetStatusResult["byCurrency"];
    top: BudgetStatusResult["budgets"];
  } | null;
  dueNext30Days: {
    total: number;
    overdueCount: number;
    items: DueItem[];
  } | null;
  safeToSpend: SafeToSpendResult | null;
  fixedCosts: {
    byCurrency: Array<{
      currency: string;
      avgIncomePerMonth: number;
      fixedTotalPerMonth: number;
      ratioPct: number | null;
    }>;
  } | null;
  debts: {
    activeCount: number;
    overdueCount: number;
    byCurrency: DebtsSummaryResult["byCurrency"];
    top: DebtsSummaryResult["debts"];
  } | null;
  goals: {
    counts: GoalsSummaryResult["counts"];
    byCurrency: GoalsSummaryResult["byCurrency"];
    top: GoalsSummaryResult["goals"];
  } | null;
  creditCards: CreditCardStatusResult["cards"] | null;
  partialModules?: string[];
}

/**
 * 360-degree financial snapshot in a single tool call: reuses the existing
 * per-module executors concurrently and trims each section so the combined
 * JSON fits comfortably inside the model's function-response budget.
 */
async function runFinancialHealthSnapshot(
  supabase: PockySupabase,
  userId: string,
): Promise<FinancialHealthSnapshotResult> {
  const settled = await Promise.allSettled([
    runAccountBalances(supabase, userId),
    runSpendingSummary(supabase, userId, { period: "this_month" }),
    runBudgetStatus(supabase, userId),
    runDueItems(supabase, userId, { days: 30 }),
    runSafeToSpend(supabase, userId),
    runFixedCostRatio(supabase, userId),
    runDebtsSummary(supabase, userId),
    runGoalsSummary(supabase, userId),
    runCreditCardStatus(supabase, userId),
  ]);

  const moduleNames = [
    "balances",
    "cashflow",
    "budgets",
    "due",
    "safeToSpend",
    "fixedCosts",
    "debts",
    "goals",
    "creditCards",
  ] as const;
  const partialModules: string[] = [];
  const pick = <T,>(index: number): T | null => {
    const entry = settled[index];
    if (entry.status === "fulfilled") return entry.value as T;
    partialModules.push(moduleNames[index]);
    return null;
  };

  const balances = pick<AccountBalancesResult>(0);
  const cashflow = pick<SpendingSummaryResult>(1);
  const budgets = pick<BudgetStatusResult>(2);
  const due = pick<DueItemsResult>(3);
  const safeToSpend = pick<SafeToSpendResult>(4);
  const fixedCosts = pick<FixedCostRatioResult>(5);
  const debts = pick<DebtsSummaryResult>(6);
  const goals = pick<GoalsSummaryResult>(7);
  const cards = pick<CreditCardStatusResult>(8);

  return {
    balances: balances
      ? {
          accountCount: balances.accountCount,
          liquidByCurrency: balances.liquidByCurrency.slice(0, 5),
          cardOutstandingByCurrency: balances.cardOutstandingByCurrency.slice(0, 5),
        }
      : null,
    cashflowThisMonth: cashflow
      ? {
          range: cashflow.range,
          ...(cashflow.compareRange ? { compareRange: cashflow.compareRange } : {}),
          byCurrency: cashflow.byCurrency.slice(0, 4),
          ...(cashflow.totalsComplete !== undefined
            ? { totalsComplete: cashflow.totalsComplete }
            : {}),
        }
      : null,
    budgets: budgets
      ? {
          totalBudgets: budgets.totalBudgets,
          overCount: budgets.overCount,
          nearCount: budgets.nearCount,
          byCurrency: budgets.byCurrency.slice(0, 4),
          top: budgets.budgets.slice(0, 5),
        }
      : null,
    dueNext30Days: due
      ? {
          total: due.total,
          overdueCount: due.overdueCount,
          items: due.items.slice(0, 5),
        }
      : null,
    safeToSpend: safeToSpend
      ? {
          monthEnd: safeToSpend.monthEnd,
          daysLeft: safeToSpend.daysLeft,
          byCurrency: safeToSpend.byCurrency.slice(0, 4),
        }
      : null,
    fixedCosts: fixedCosts
      ? {
          byCurrency: fixedCosts.byCurrency.slice(0, 4).map((row) => ({
            currency: row.currency,
            avgIncomePerMonth: row.avgIncomePerMonth,
            fixedTotalPerMonth: row.fixedTotalPerMonth,
            ratioPct: row.ratioPct,
          })),
        }
      : null,
    debts: debts
      ? {
          activeCount: debts.activeCount,
          overdueCount: debts.overdueCount,
          byCurrency: debts.byCurrency.slice(0, 4),
          top: debts.debts.slice(0, 3),
        }
      : null,
    goals: goals
      ? {
          counts: goals.counts,
          byCurrency: goals.byCurrency.slice(0, 4),
          top: goals.goals.slice(0, 3),
        }
      : null,
    creditCards: cards ? cards.cards.slice(0, 4) : null,
    ...(partialModules.length > 0 ? { partialModules } : {}),
  };
}

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------

/**
 * Validate `call.args` against the tool's Zod schema, execute it, and always
 * resolve to a `PockyToolResult` (never throw provider/DB errors upstream).
 */
export async function executePockyTool(
  supabase: SupabaseClient<Database>,
  userId: string,
  call: PockyToolCall,
): Promise<PockyToolResult> {
  const tool = findPockyTool(call.name);
  if (!tool) return { ok: false, error: `Unknown tool: ${call.name}` };

  const parsed = tool.schema.safeParse(call.args ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue?.path.join(".") || "args";
    return { ok: false, error: `Invalid ${path}: ${issue?.message ?? "invalid value"}` };
  }
  const args = parsed.data as Record<string, unknown>;

  try {
    switch (tool.name) {
      case "getAccountBalances":
        return { ok: true, data: await runAccountBalances(supabase, userId) };
      case "searchTransactions":
        return { ok: true, data: await runSearchTransactions(supabase, userId, args) };
      case "queryTransactions":
        return await runQueryTransactions(supabase, userId, args);
      case "getSpendingSummary":
        return { ok: true, data: await runSpendingSummary(supabase, userId, args) };
      case "getTransfersSummary":
        return { ok: true, data: await runTransfersSummary(supabase, userId, args) };
      case "getBudgetStatus":
        return { ok: true, data: await runBudgetStatus(supabase, userId) };
      case "getDueItems":
        return { ok: true, data: await runDueItems(supabase, userId, args) };
      case "getGoalsSummary":
        return { ok: true, data: await runGoalsSummary(supabase, userId) };
      case "getDebtsSummary":
        return { ok: true, data: await runDebtsSummary(supabase, userId) };
      case "getRecurringSummary":
        return { ok: true, data: await runRecurringSummary(supabase, userId) };
      case "getCreditCardStatus":
        return { ok: true, data: await runCreditCardStatus(supabase, userId) };
      case "getInvestmentSummary":
        return { ok: true, data: await runInvestmentSummary(supabase, userId) };
      case "getNetWorthSummary":
        return { ok: true, data: await runNetWorthSummary(supabase, userId) };
      case "getNetWorthHistory":
        return { ok: true, data: await runNetWorthHistory(supabase, userId, args) };
      case "getExchangeRates":
        return { ok: true, data: await runExchangeRates(supabase, args) };
      case "lookupAssetPrice":
        return await runLookupAssetPrice(args);
      case "getSplitBillsSummary":
        return { ok: true, data: await runSplitBillsSummary(supabase, userId) };
      case "getFinancialHealthSnapshot":
        return { ok: true, data: await runFinancialHealthSnapshot(supabase, userId) };
      case "getReportInsights":
        return { ok: true, data: await runReportInsights(supabase, userId, args) };
      case "getTagSummary":
        return { ok: true, data: await runTagSummary(supabase, userId) };
      case "getSpendingPatterns":
        return { ok: true, data: await runSpendingPatterns(supabase, userId) };
      case "getMicroSpending":
        return { ok: true, data: await runMicroSpending(supabase, userId) };
      case "getBudgetRatio":
        return { ok: true, data: await runBudgetRatio(supabase, userId) };
      case "getFixedCostRatio":
        return { ok: true, data: await runFixedCostRatio(supabase, userId) };
      case "getSafeToSpend":
        return { ok: true, data: await runSafeToSpend(supabase, userId) };
      case "getAgeOfMoney":
        return { ok: true, data: await runAgeOfMoney(supabase, userId) };
      case "getDataHealth":
        return { ok: true, data: await runDataHealth(supabase, userId) };
      case "getPurchaseInterval":
        return { ok: true, data: await runPurchaseInterval(supabase, userId, args) };
      case "webSearch":
        return await runWebSearch(supabase, userId, args);
      case "getAppHelp":
        return { ok: true, data: await runAppHelp(args) };
      default:
        return { ok: false, error: `Tool not implemented: ${tool.name}` };
    }
  } catch (error) {
    console.error(`[pocky-tools] ${tool.name} failed:`, error);
    return {
      ok: false,
      error: "Pocky could not read that data right now. Try again in a moment.",
    };
  }
}
