/**
 * Compact, per-domain context slices injected into the Pocky prompt.
 *
 * Each slice is assembled from the same read-only tools the model can call
 * (`tools.server.ts`), then trimmed to a few rows per section. That keeps the
 * numbers consistent between "what Pocky already knows" and "what Pocky can
 * fetch", and keeps every slice well under the 2k-token target.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeCurrencyCode } from "@/lib/constants/currencies";
import { getTodayDateStringInTimeZone } from "@/lib/utils/date";
import { resolveUserTimeZone } from "@/lib/utils/timezone-server";
import type { PockyContextSlice, PockyDomain, PockyPageContext } from "@/lib/pocky/ai/types";
import { getUserRequiredFxCurrencies } from "@/lib/net-worth/currency-context";
import {
  executePockyTool,
  type AccountBalancesResult,
  type BudgetStatusResult,
  type CreditCardStatusResult,
  type DebtsSummaryResult,
  type DueItemsResult,
  type ExchangeRatesResult,
  type GoalsSummaryResult,
  type InvestmentSummaryResult,
  type NetWorthSummaryResult,
  type ReportInsightsResult,
  type SpendingSummaryResult,
  type SplitBillsSummaryResult,
  type TagSummaryResult,
} from "@/lib/pocky/ai/tools.server";
import type { Database } from "@/types/database";

type PockySupabase = SupabaseClient<Database>;

interface PockyBaseContext {
  today: string;
  timeZone: string;
  language: "id" | "en";
  displayCurrency: string;
}

async function fetchBaseContext(
  supabase: PockySupabase,
  userId: string,
): Promise<PockyBaseContext> {
  const [timeZone, settingsResult] = await Promise.all([
    // Same chain as the rest of the app: manual -> detected -> cookie ->
    // legacy -> UTC (the DB-only helper ignores the synced cookie). The
    // options object is cast because checking the full Supabase generic
    // against the narrow structural client type blows the instantiation depth
    // (TS2589); the argument is still the same RLS client at runtime.
    resolveUserTimeZone({
      supabase,
      userId,
    } as unknown as Parameters<typeof resolveUserTimeZone>[0]),
    supabase
      .from("user_settings")
      .select("language, preferred_display_currency")
      .eq("user_id", userId)
      .maybeSingle(),
  ]);
  const settings = settingsResult.data;
  return {
    today: getTodayDateStringInTimeZone(timeZone),
    timeZone,
    language: settings?.language === "en" ? "en" : "id",
    displayCurrency: normalizeCurrencyCode(settings?.preferred_display_currency),
  };
}

async function runTool<T>(
  supabase: PockySupabase,
  userId: string,
  name: string,
  args: Record<string, unknown> = {},
): Promise<T | null> {
  const result = await executePockyTool(supabase, userId, { name, args });
  return result.ok ? (result.data as T) : null;
}

// ---------------------------------------------------------------------------
// Per-domain slices
// ---------------------------------------------------------------------------

async function buildGeneralSlice(
  supabase: PockySupabase,
  userId: string,
  base: PockyBaseContext,
): Promise<PockyContextSlice> {
  const balances = await runTool<AccountBalancesResult>(supabase, userId, "getAccountBalances");
  return {
    ...base,
    accountTotals: {
      count: balances?.accountCount ?? 0,
      liquidByCurrency: (balances?.liquidByCurrency ?? []).slice(0, 5),
      cardOutstandingByCurrency: (balances?.cardOutstandingByCurrency ?? []).slice(0, 5),
    },
  };
}

async function buildLedgerSlice(
  supabase: PockySupabase,
  userId: string,
  base: PockyBaseContext,
): Promise<PockyContextSlice> {
  const [balances, spending] = await Promise.all([
    runTool<AccountBalancesResult>(supabase, userId, "getAccountBalances"),
    runTool<SpendingSummaryResult>(supabase, userId, "getSpendingSummary", {
      period: "this_month",
    }),
  ]);
  return {
    ...base,
    accounts: (balances?.accounts ?? []).slice(0, 10).map((account) => ({
      name: account.name,
      type: account.type,
      currency: account.currency,
      balance: account.balance,
    })),
    balancesByCurrency: (balances?.liquidByCurrency ?? []).slice(0, 5),
    cardOutstandingByCurrency: (balances?.cardOutstandingByCurrency ?? []).slice(0, 5),
    thisMonth: {
      range: spending?.range ?? null,
      byCurrency: (spending?.byCurrency ?? []).slice(0, 4).map((entry) => ({
        currency: entry.currency,
        income: entry.income,
        expense: entry.expense,
        net: entry.net,
        topCategories: entry.topCategories.slice(0, 3),
      })),
    },
  };
}

async function buildPlanningSlice(
  supabase: PockySupabase,
  userId: string,
  base: PockyBaseContext,
): Promise<PockyContextSlice> {
  const [budgets, due, goals, debts, cards] = await Promise.all([
    runTool<BudgetStatusResult>(supabase, userId, "getBudgetStatus"),
    runTool<DueItemsResult>(supabase, userId, "getDueItems", { days: 30 }),
    runTool<GoalsSummaryResult>(supabase, userId, "getGoalsSummary"),
    runTool<DebtsSummaryResult>(supabase, userId, "getDebtsSummary"),
    runTool<CreditCardStatusResult>(supabase, userId, "getCreditCardStatus"),
  ]);
  return {
    ...base,
    budgets: budgets
      ? {
          overCount: budgets.overCount,
          nearCount: budgets.nearCount,
          byCurrency: budgets.byCurrency.slice(0, 4),
          top: budgets.budgets.slice(0, 5).map((budget) => ({
            category: budget.category,
            currency: budget.currency,
            pct: budget.pct,
            spent: budget.spent,
            limit: budget.limit,
          })),
        }
      : null,
    due: due
      ? {
          horizonDays: due.horizonDays,
          total: due.total,
          overdueCount: due.overdueCount,
          next: due.items.slice(0, 5).map((item) => ({
            kind: item.kind,
            title: item.title,
            amount: item.amount,
            currency: item.currency,
            dueDate: item.dueDate,
          })),
        }
      : null,
    goals: goals
      ? {
          counts: goals.counts,
          byCurrency: goals.byCurrency.slice(0, 4),
          top: goals.goals.slice(0, 3).map((goal) => ({
            name: goal.name,
            currency: goal.currency,
            pct: goal.pct,
            targetDate: goal.targetDate,
          })),
        }
      : null,
    debts: debts
      ? {
          activeCount: debts.activeCount,
          overdueCount: debts.overdueCount,
          byCurrency: debts.byCurrency.slice(0, 4),
        }
      : null,
    creditCards: (cards?.cards ?? []).slice(0, 3).map((card) => ({
      name: card.name,
      currency: card.currency,
      outstanding: card.outstanding,
      creditLimit: card.creditLimit,
      nextDueDate: card.nextDueDate,
      minimumPayment: card.minimumPayment,
    })),
  };
}

async function buildWealthSlice(
  supabase: PockySupabase,
  userId: string,
  base: PockyBaseContext,
): Promise<PockyContextSlice> {
  // Only the rates this user can actually need (active account currencies +
  // display currency) instead of the whole global rates table.
  const fxCurrencies = await getUserRequiredFxCurrencies(supabase, userId).catch(
    () => [] as string[],
  );
  const [investments, netWorth, rates] = await Promise.all([
    runTool<InvestmentSummaryResult>(supabase, userId, "getInvestmentSummary"),
    runTool<NetWorthSummaryResult>(supabase, userId, "getNetWorthSummary"),
    fxCurrencies.length > 0
      ? runTool<ExchangeRatesResult>(supabase, userId, "getExchangeRates", {
          currencies: fxCurrencies.slice(0, 10),
        })
      : Promise.resolve(null),
  ]);
  return {
    ...base,
    investments: investments
      ? {
          holdingCount: investments.holdingCount,
          pricedCount: investments.pricedCount,
          byCostCurrency: investments.byCostCurrency.slice(0, 4),
          holdings: investments.holdings.slice(0, 5).map((holding) => ({
            name: holding.name,
            kind: holding.kind,
            cost: holding.cost,
            costCurrency: holding.costCurrency,
            marketValue: holding.marketValue,
            marketCurrency: holding.marketCurrency,
          })),
        }
      : null,
    netWorth: netWorth ?? null,
    exchangeRates: (rates?.rates ?? []).slice(0, 8),
  };
}

async function buildSocialSlice(
  supabase: PockySupabase,
  userId: string,
  base: PockyBaseContext,
): Promise<PockyContextSlice> {
  const split = await runTool<SplitBillsSummaryResult>(
    supabase,
    userId,
    "getSplitBillsSummary",
  );
  return {
    ...base,
    splitBills: split
      ? {
          total: split.total,
          drafts: split.drafts,
          balanced: split.balanced,
          recorded: split.recorded,
          byCurrency: split.byCurrency.slice(0, 5),
          recent: split.recent.slice(0, 3).map((bill) => ({
            title: bill.title,
            date: bill.date,
            total: bill.total,
            currency: bill.currency,
            status: bill.status,
          })),
        }
      : null,
  };
}

async function buildInsightSlice(
  supabase: PockySupabase,
  userId: string,
  base: PockyBaseContext,
): Promise<PockyContextSlice> {
  const [report, tags] = await Promise.all([
    runTool<ReportInsightsResult>(supabase, userId, "getReportInsights", {
      period: "this_month",
    }),
    runTool<TagSummaryResult>(supabase, userId, "getTagSummary"),
  ]);
  return {
    ...base,
    report: report
      ? {
          period: report.period,
          range: report.range,
          byCurrency: report.byCurrency.slice(0, 4).map((entry) => ({
            currency: entry.currency,
            income: entry.income,
            expense: entry.expense,
            net: entry.net,
            savingsRatePct: entry.savingsRatePct,
            expenseChangePct: entry.expenseChangePct,
            topCategories: entry.topCategories.slice(0, 3),
          })),
        }
      : null,
    tags: tags
      ? { top: tags.tags.slice(0, 5), untaggedExpenseCount: tags.untaggedExpenseCount }
      : null,
  };
}

/**
 * Build one bounded context slice for a routed domain.
 *
 * `help` deliberately carries only the page context: the help prompt is
 * static and should not ship the user's ledger.
 */
export async function buildPockyContextSlice(
  supabase: SupabaseClient<Database>,
  userId: string,
  domain: PockyDomain,
  pageContext?: PockyPageContext,
): Promise<PockyContextSlice> {
  try {
    if (domain === "help") {
      return { pageContext: pageContext ?? null };
    }
    const base = await fetchBaseContext(supabase, userId);
    let slice: PockyContextSlice;
    switch (domain) {
      case "ledger":
        slice = await buildLedgerSlice(supabase, userId, base);
        break;
      case "planning":
        slice = await buildPlanningSlice(supabase, userId, base);
        break;
      case "wealth":
        slice = await buildWealthSlice(supabase, userId, base);
        break;
      case "social":
        slice = await buildSocialSlice(supabase, userId, base);
        break;
      case "insight":
        slice = await buildInsightSlice(supabase, userId, base);
        break;
      case "general":
      default:
        slice = await buildGeneralSlice(supabase, userId, base);
        break;
    }
    return pageContext ? { ...slice, pageContext } : slice;
  } catch (error) {
    console.error("[pocky-context] failed to build slice:", error);
    return pageContext ? { pageContext } : {};
  }
}
