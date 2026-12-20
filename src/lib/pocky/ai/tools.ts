/**
 * Pocky AI tool registry (read-only).
 *
 * Pure module: it only depends on zod and the shared Pocky contracts, so the
 * schemas can be unit-tested with `node --experimental-strip-types` without a
 * database or a Next.js runtime. Implementations live in `tools.server.ts`.
 */
import { z } from "zod";
import type { PockyDomain, PockyToolDefinition } from "./types";

/** Tool definition plus the Zod schema used to validate the model's args. */
export interface PockyToolDefinitionWithSchema extends PockyToolDefinition {
  schema: z.ZodType;
}

/** Periods shared by the read tools (current calendar values in the user's timezone). */
export const POCKY_PERIODS = ["this_month", "last_month", "this_year"] as const;
export type PockyPeriod = (typeof POCKY_PERIODS)[number];

const periodSchema = z.enum(POCKY_PERIODS).default("this_month");

/**
 * The model may send a string or a number, so coerce first. Out-of-range
 * limits are clamped instead of rejected: a chatty model asking for 50 rows
 * should still get a useful (bounded) answer instead of a tool error.
 */
const limitSchema = z.coerce
  .number()
  .int()
  .min(1)
  .transform((value) => Math.min(value, 20))
  .default(5);

/** Same clamp rule as `limit`, with the 90-day horizon cap from the spec. */
const daysSchema = z.coerce
  .number()
  .int()
  .min(1)
  .transform((value) => Math.min(value, 90))
  .default(30);

const dateStringSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((value) => {
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    );
  }, "Invalid calendar date");

/** ISO 4217-ish code: trimmed, uppercased and exactly three letters. */
const currencyCodeSchema = z
  .string()
  .transform((value) => value.trim().toUpperCase())
  .refine((value) => /^[A-Z]{3}$/.test(value), "Use a 3-letter currency code");

const currenciesSchema = z.array(currencyCodeSchema).max(10).optional();

const searchTransactionsSchema = z
  .object({
    query: z.string().trim().min(1).max(120).optional(),
    categoryId: z.string().uuid().optional(),
    accountId: z.string().uuid().optional(),
    from: dateStringSchema.optional(),
    to: dateStringSchema.optional(),
    limit: limitSchema,
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: "from must be on or before to",
    path: ["from"],
  });

const MAX_SPENDING_RANGE_DAYS = 366;

/**
 * Fixed period OR an explicit custom range (e.g. "3 bulan terakhir").
 * A partial range is rejected so the model cannot silently widen the query,
 * and the span is capped to keep the ledger scan bounded.
 */
const spendingSummarySchema = z
  .object({
    period: periodSchema,
    from: dateStringSchema.optional(),
    to: dateStringSchema.optional(),
  })
  .refine((value) => Boolean(value.from) === Boolean(value.to), {
    message: "Provide both from and to, or neither",
    path: ["from"],
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: "from must be on or before to",
    path: ["from"],
  })
  .refine(
    (value) =>
      !value.from ||
      !value.to ||
      (Date.parse(value.to) - Date.parse(value.from)) / 86_400_000 <=
        MAX_SPENDING_RANGE_DAYS,
    { message: `Range must be at most ${MAX_SPENDING_RANGE_DAYS} days`, path: ["to"] },
  );

/** Purchase-cycle keyword (item or merchant text): required and bounded. */
const purchaseIntervalSchema = z.object({
  keyword: z.string().trim().min(1).max(40),
});

/**
 * Every tool is read-only and user-scoped. Names stay stable because they are
 * persisted in `pocky_messages.tool_calls` and referenced by the prompt
 * registry.
 */
export const POCKY_TOOLS: PockyToolDefinitionWithSchema[] = [
  // ---------------------------------------------------------------- ledger
  {
    name: "getAccountBalances",
    domain: "ledger",
    description:
      "List the user's account balances, grouped per currency (never summed across currencies).",
    params: [],
    schema: z.object({}),
  },
  {
    name: "searchTransactions",
    domain: "ledger",
    description:
      "Search the user's transactions by text, category, account or date range. Returns at most 20 short rows.",
    params: ["query?", "categoryId?", "accountId?", "from?", "to?", "limit?"],
    schema: searchTransactionsSchema,
  },
  {
    name: "getSpendingSummary",
    domain: "ledger",
    description:
      "Income, expense, net and top spending categories per currency for a period or a custom date range (e.g. the last 3 months).",
    params: ["period?", "from?", "to?"],
    schema: spendingSummarySchema,
  },
  {
    name: "getTransfersSummary",
    domain: "ledger",
    description: "Transfers sent per currency plus fees for a period.",
    params: ["period?"],
    schema: z.object({ period: periodSchema }),
  },

  // -------------------------------------------------------------- planning
  {
    name: "getBudgetStatus",
    domain: "planning",
    description:
      "Budget limits versus actual spending for the current month, worst budgets first.",
    params: [],
    schema: z.object({}),
  },
  {
    name: "getDueItems",
    domain: "planning",
    description:
      "Upcoming and overdue bills: recurring transactions, debt installments and credit card statements.",
    params: ["days?"],
    schema: z.object({ days: daysSchema }),
  },
  {
    name: "getGoalsSummary",
    domain: "planning",
    description: "Savings goal progress per currency, with counts by status.",
    params: [],
    schema: z.object({}),
  },
  {
    name: "getDebtsSummary",
    domain: "planning",
    description: "Active debts and receivables per currency, with the largest items.",
    params: [],
    schema: z.object({}),
  },
  {
    name: "getRecurringSummary",
    domain: "planning",
    description:
      "Active recurring transactions, their next due dates and nominal amounts per currency.",
    params: [],
    schema: z.object({}),
  },
  {
    name: "getCreditCardStatus",
    domain: "planning",
    description:
      "Credit card outstanding balance, limit, available limit and next statement due.",
    params: [],
    schema: z.object({}),
  },

  // ---------------------------------------------------------------- wealth
  {
    name: "getInvestmentSummary",
    domain: "wealth",
    description:
      "Stock, crypto and ETF holdings with cost and cached market value (grouped per currency).",
    params: [],
    schema: z.object({}),
  },
  {
    name: "getNetWorthSummary",
    domain: "wealth",
    description:
      "Net worth in IDR (canonical base) with the asset and liability breakdown.",
    params: [],
    schema: z.object({}),
  },
  {
    name: "getExchangeRates",
    domain: "wealth",
    description: "Latest USD-based exchange rates, optionally for specific currencies.",
    params: ["currencies?"],
    schema: z.object({ currencies: currenciesSchema }),
  },

  // ---------------------------------------------------------------- social
  {
    name: "getSplitBillsSummary",
    domain: "social",
    description: "Split bill totals per currency, status counts and the most recent bills.",
    params: [],
    schema: z.object({}),
  },

  // --------------------------------------------------------------- insight
  {
    name: "getReportInsights",
    domain: "insight",
    description:
      "Period KPIs (income, expense, savings rate, change vs the previous period) and top categories per currency.",
    params: ["period?"],
    schema: z.object({ period: periodSchema }),
  },
  {
    name: "getTagSummary",
    domain: "insight",
    description: "Expense totals and transaction counts per tag for the current year.",
    params: [],
    schema: z.object({}),
  },
  {
    name: "getSpendingPatterns",
    domain: "insight",
    description:
      "Weekday vs weekend spending totals and per-day averages per currency over the last 180 days, with the busiest day.",
    params: [],
    schema: z.object({}),
  },
  {
    name: "getMicroSpending",
    domain: "insight",
    description:
      "Small purchases (micro spending) by category and merchant with their share of total spend per currency (90 days).",
    params: [],
    schema: z.object({}),
  },
  {
    name: "getBudgetRatio",
    domain: "insight",
    description:
      "Needs / wants / savings-debt ratios against average monthly income (50/30/20 view) per currency over 90 days.",
    params: [],
    schema: z.object({}),
  },
  {
    name: "getFixedCostRatio",
    domain: "insight",
    description:
      "Fixed monthly obligations (active recurring bills plus debt installments) versus average monthly income per currency.",
    params: [],
    schema: z.object({}),
  },
  {
    name: "getSafeToSpend",
    domain: "insight",
    description:
      "Safe-to-spend pool per currency: liquid balances minus bills and debt due before month end, plus the per-day amount.",
    params: [],
    schema: z.object({}),
  },
  {
    name: "getAgeOfMoney",
    domain: "insight",
    description:
      "FIFO age of money and coverage per currency (how old the money being spent is).",
    params: [],
    schema: z.object({}),
  },
  {
    name: "getDataHealth",
    domain: "insight",
    description:
      "Data tidy score with counts of transactions missing tags, empty descriptions or incomplete items.",
    params: [],
    schema: z.object({}),
  },
  {
    name: "getPurchaseInterval",
    domain: "insight",
    description:
      "Purchase cycle for an item keyword: median/avg gap between purchase days, last purchase and next expected date per currency.",
    params: ["keyword"],
    schema: purchaseIntervalSchema,
  },

  // ------------------------------------------------------------------ help
  {
    name: "getAppHelp",
    domain: "help",
    description:
      "How-to help for Pocketly features and pages (split bill, budgets, debts, cards, reports, utilities...).",
    params: ["topic?"],
    schema: z.object({ topic: z.string().trim().min(1).max(40).optional() }),
  },
];

const TOOL_BY_NAME = new Map(POCKY_TOOLS.map((tool) => [tool.name, tool]));

/** The six tools always exposed for a general (unrouted) question. */
const GENERAL_TOOL_NAMES = [
  "getAccountBalances",
  "getSpendingSummary",
  "getBudgetStatus",
  "getDueItems",
  "getCreditCardStatus",
  "getAppHelp",
] as const;

export function findPockyTool(name: string): PockyToolDefinitionWithSchema | undefined {
  return TOOL_BY_NAME.get(String(name ?? "").trim());
}

export function toolsForDomain(domain: PockyDomain): PockyToolDefinitionWithSchema[] {
  if (domain === "general") {
    return GENERAL_TOOL_NAMES.map((name) => TOOL_BY_NAME.get(name)).filter(
      (tool): tool is PockyToolDefinitionWithSchema => Boolean(tool),
    );
  }
  return POCKY_TOOLS.filter((tool) => tool.domain === domain);
}
