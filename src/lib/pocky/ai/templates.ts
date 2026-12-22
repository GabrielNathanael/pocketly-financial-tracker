/**
 * Deterministic reply templates for planner-chosen Pocky tools.
 *
 * Every tool that has a template here is answered without an LLM call: the
 * template renders the tool's own numbers in the app language. Tools without
 * one fall back to the single phrasing call in orchestrate.ts. Templates never
 * invent numbers - they only format fields the tool returned.
 *
 * Pure module (no DB, no Next.js) so it can run in node:test.
 */
import { formatCurrency } from "@/lib/utils/currency";
import { formatDate } from "@/lib/utils/date";
import { pocky as pockyStrings } from "@/lib/i18n/modules/pocky";
import type { PockyLanguage } from "@/lib/pocky/ai/deterministic";
import type { QueryTransactionsResult } from "@/lib/pocky/ai/tools";
import type { PockyToolResult } from "@/lib/pocky/ai/types";
import type {
  AgeOfMoneyResult,
  BudgetRatioResult,
  DataHealthResult,
  DebtsSummaryResult,
  ExchangeRatesResult,
  FixedCostRatioResult,
  GoalsSummaryResult,
  InvestmentSummaryResult,
  MicroSpendingResult,
  NetWorthHistoryResult,
  NetWorthSummaryResult,
  PurchaseIntervalResult,
  RecurringSummaryResult,
  ReportInsightsResult,
  SafeToSpendResult,
  SpendingPatternsResult,
  SplitBillsSummaryResult,
  TagSummaryResult,
  TransfersSummaryResult,
} from "@/lib/pocky/ai/tools.server";

/** Safe `{name}` substitution (split/join, never String.replace patterns). */
function fill(template: string, values: Record<string, string | number>): string {
  let text = template;
  for (const [key, value] of Object.entries(values)) {
    text = text.split(`{${key}}`).join(String(value));
  }
  return text;
}

function money(amount: number, currency: string): string {
  return formatCurrency(amount, currency);
}

/** Percentage rounded to one decimal, or null when the tool had no value. */
function percent(value: number | null | undefined): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return String(Math.round(value * 10) / 10);
}

function day(date: string | null | undefined, language: PockyLanguage): string | null {
  if (!date) return null;
  return formatDate(date, "d MMM yyyy", language);
}

/** Title + non-empty lines, or the shared "no data" line. */
function block(title: string, lines: Array<string | null | undefined>, noData: string): string {
  const body = lines.filter((line): line is string => Boolean(line));
  return body.length > 0 ? [title, ...body].join("\n") : noData;
}

function currencyTotals(
  list: Array<{ currency: string; amount: number }> | undefined,
  render: (currency: string, amount: number) => string,
): string[] {
  return (list ?? []).map((entry) => `- ${render(entry.currency, entry.amount)}`);
}

/**
 * Note line for a capped scan (`truncated`) or a sampled split-bill summary
 * (`sampled`): a partial number must never read as a complete total.
 */
function partialNote(
  t: { partialData: string },
  data: { truncated?: boolean; sampled?: boolean } | null | undefined,
): string | null {
  return data && (data.truncated || data.sampled) ? t.partialData : null;
}

/**
 * queryTransactions labels, kept next to its template: the flexible query
 * renders a period, the matched count, one line per (group, currency) and the
 * newest rows. Every number comes from the tool result.
 */
const QUERY_TEMPLATE_STRINGS: Record<
  PockyLanguage,
  { title: string; range: string; matched: string; rowsTitle: string }
> = {
  id: {
    title: "**Kueri transaksi**",
    range: "{from} sampai {to}",
    matched: "{count} transaksi cocok",
    rowsTitle: "Terbaru",
  },
  en: {
    title: "**Transaction query**",
    range: "{from} to {to}",
    matched: "{count} matching transactions",
    rowsTitle: "Newest",
  },
};

/**
 * Template for `tool`, or null when this tool has none (the LLM then phrases
 * the result). Failures return null so the model can explain them.
 */
export function pockyToolTemplate(
  tool: string,
  result: PockyToolResult,
  language: PockyLanguage,
): string | null {
  if (!result.ok) return null;
  const data = result.data;
  const t = pockyStrings[language].templates;
  const lang = language;

  switch (tool) {
    case "getTransfersSummary": {
      const d = (data ?? {}) as TransfersSummaryResult;
      const pairs = (d.topPairs ?? [])
        .slice(0, 3)
        .map((pair) => `${pair.from} -> ${pair.to} (${pair.count}x)`)
        .join(", ");
      return block(
        t.transfersTitle,
        [
          fill(t.transfersCount, { count: d.transferCount ?? 0 }),
          ...currencyTotals(d.byCurrency, (_currency, amount) => money(amount, _currency)),
          pairs ? fill(t.topPairs, { pairs }) : null,
          partialNote(t, d),
        ],
        t.noData,
      );
    }

    case "queryTransactions": {
      const d = (data ?? {}) as QueryTransactionsResult;
      const q = QUERY_TEMPLATE_STRINGS[lang];
      const rangeFrom = day(d.range?.from, lang) ?? d.range?.from ?? "?";
      const rangeTo = day(d.range?.to, lang) ?? d.range?.to ?? "?";
      // One line per (group, currency): never one mixed-currency total.
      const groupLines = (d.groups ?? []).map((group) => {
        const label =
          group.key === "all" ? group.currency : `${group.key} (${group.currency})`;
        return `- ${label}: ${money(group.total, group.currency)} (${group.count}x)`;
      });
      const rowLines = (d.rows ?? []).slice(0, 3).map((row) => {
        const date = day(row.date, lang) ?? row.date;
        const description = row.description ? row.description.slice(0, 60) : "-";
        return `- ${date}: ${description} (${money(row.amount, row.currency)})`;
      });
      return block(
        `${q.title} ${fill(q.range, { from: rangeFrom, to: rangeTo })}`,
        [
          fill(q.matched, { count: d.matched ?? 0 }),
          ...groupLines,
          ...(rowLines.length > 0 ? [q.rowsTitle, ...rowLines] : []),
          partialNote(t, d),
        ],
        t.noData,
      );
    }

    case "getGoalsSummary": {
      const d = (data ?? {}) as GoalsSummaryResult;
      const counts = [
        fill(t.statusInProgress, { count: d.counts?.inProgress ?? 0 }),
        fill(t.statusCompleted, { count: d.counts?.completed ?? 0 }),
        fill(t.statusPaused, { count: d.counts?.paused ?? 0 }),
      ].join(" - ");
      return block(
        t.goalsTitle,
        [
          ...(d.byCurrency ?? []).map(
            (c) =>
              `- ${fill(t.savedOfTarget, {
                saved: money(c.saved, c.currency),
                target: money(c.target, c.currency),
              })}`,
          ),
          counts,
          ...(d.goals ?? []).slice(0, 3).map(
            (g) =>
              `- ${g.name}: ${Math.round(g.pct ?? 0)}% (${money(g.saved, g.currency)} / ${money(g.target, g.currency)})`,
          ),
        ],
        t.noData,
      );
    }

    case "getDebtsSummary": {
      const d = (data ?? {}) as DebtsSummaryResult;
      return block(
        t.debtsTitle,
        [
          fill(t.debtsCounts, { active: d.activeCount ?? 0, overdue: d.overdueCount ?? 0 }),
          ...(d.byCurrency ?? []).flatMap((c) => [
            `- ${t.payable}: ${money(c.payable, c.currency)}`,
            `- ${t.receivable}: ${money(c.receivable, c.currency)}`,
          ]),
          ...(d.debts ?? []).slice(0, 3).map(
            (debt) =>
              `- ${debt.party} (${debt.type === "debt" ? t.payable : t.receivable}): ${money(debt.remaining, debt.currency)}`,
          ),
        ],
        t.noData,
      );
    }

    case "getRecurringSummary": {
      const d = (data ?? {}) as RecurringSummaryResult;
      return block(
        t.recurringTitle,
        [
          fill(t.recurringCounts, {
            active: d.activeCount ?? 0,
            overdue: d.overdueCount ?? 0,
            dueSoon: d.dueSoonCount ?? 0,
          }),
          // Expense and income are reported separately: never one mixed total.
          ...currencyTotals(d.expenseByCurrency, (currency, amount) =>
            `${t.expense}: ${money(amount, currency)} ${t.perOccurrence}`,
          ),
          ...currencyTotals(d.incomeByCurrency, (currency, amount) =>
            `${t.income}: ${money(amount, currency)} ${t.perOccurrence}`,
          ),
          ...(d.items ?? []).slice(0, 3).map((item) => {
            const due = day(item.nextDueDate, lang);
            return `- ${item.name}: ${money(item.amount, item.currency)} (${item.frequency})${due ? ` - ${fill(t.nextDue, { date: due })}` : ""}`;
          }),
        ],
        t.noData,
      );
    }

    case "getInvestmentSummary": {
      const d = (data ?? {}) as InvestmentSummaryResult;
      // Per currency: cost, market and unrealized P/L (the extended shape);
      // older cached results only carry the two totals lists.
      const perCurrency =
        d.byCurrency && d.byCurrency.length > 0
          ? d.byCurrency
              .flatMap((entry) => [
                `- ${entry.currency}: ${t.cost} ${money(entry.cost, entry.currency)} - ${t.market} ${money(entry.market, entry.currency)}`,
                entry.unrealizedPnl !== null &&
                entry.unrealizedPnl !== undefined &&
                entry.unrealizedPnl !== 0
                  ? `  ${t.unrealizedPnl} ${entry.unrealizedPnl > 0 ? "+" : ""}${money(entry.unrealizedPnl, entry.currency)}`
                  : null,
              ])
              .filter((line): line is string => Boolean(line))
          : [
              ...currencyTotals(d.byCostCurrency, (currency, amount) =>
                `${t.cost}: ${money(amount, currency)}`,
              ),
              ...currencyTotals(d.byMarketCurrency, (currency, amount) =>
                `${t.market}: ${money(amount, currency)}`,
              ),
            ];
      return block(
        t.investmentsTitle,
        [
          fill(t.holdingsCount, {
            count: d.holdingCount ?? 0,
            priced: d.pricedCount ?? 0,
          }),
          ...perCurrency,
          ...(d.holdings ?? []).slice(0, 3).map((holding) => {
            const market =
              holding.marketValue !== null && holding.marketCurrency
                ? ` - ${t.market} ${money(holding.marketValue, holding.marketCurrency)}`
                : "";
            const pnl =
              holding.pnlPct !== null
                ? ` (${holding.pnlPct > 0 ? "+" : ""}${holding.pnlPct.toFixed(1)}%)`
                : "";
            const allocation =
              typeof holding.allocationPct === "number"
                ? ` - ${t.allocation} ${percent(holding.allocationPct) ?? "0"}%`
                : "";
            return `- ${holding.name}: ${t.cost} ${money(holding.cost, holding.costCurrency)}${market}${pnl}${allocation}`;
          }),
          partialNote(t, d),
        ],
        t.noData,
      );
    }

    case "getNetWorthHistory": {
      const d = (data ?? {}) as NetWorthHistoryResult;
      return block(
        t.netWorthTitle,
        [
          // Newest first; a few rows are enough, the change summarizes the rest.
          ...(d.rows ?? []).slice(0, 3).map((row) => {
            const date = day(row.date, lang) ?? row.date;
            return `- ${date}: ${money(row.netWorth, "IDR")}`;
          }),
          d.change !== null && d.change !== undefined
            ? fill(t.historyChange, {
                amount: `${d.change > 0 ? "+" : ""}${money(d.change, "IDR")}`,
                days: d.days ?? 0,
              })
            : null,
          typeof d.min === "number" ? fill(t.historyLow, { amount: money(d.min, "IDR") }) : null,
          typeof d.max === "number" ? fill(t.historyHigh, { amount: money(d.max, "IDR") }) : null,
          partialNote(t, d),
        ],
        t.noData,
      );
    }

    case "getNetWorthSummary": {
      const d = (data ?? {}) as NetWorthSummaryResult;
      return block(
        t.netWorthTitle,
        [
          `- ${money(d.netWorth ?? 0, d.baseCurrency ?? "IDR")}`,
          `- ${t.assets}: ${money(d.totalAssets ?? 0, d.baseCurrency ?? "IDR")}`,
          `- ${t.liabilities}: ${money(d.totalLiabilities ?? 0, d.baseCurrency ?? "IDR")}`,
        ],
        t.noData,
      );
    }

    case "getExchangeRates": {
      const d = (data ?? {}) as ExchangeRatesResult;
      const asOf = d.asOf ? day(d.asOf.slice(0, 10), lang) : null;
      return block(
        t.ratesTitle,
        [
          asOf ? fill(t.ratesAsOf, { date: asOf }) : null,
          ...(d.rates ?? []).slice(0, 8).map((rate) =>
            rate.perUsd === null
              ? `- ${t.perUsd} ${rate.currency} ?`
              : `- ${t.perUsd} ${money(rate.perUsd, rate.currency)}`,
          ),
        ],
        t.noData,
      );
    }

    case "getSplitBillsSummary": {
      const d = (data ?? {}) as SplitBillsSummaryResult;
      return block(
        t.splitBillsTitle,
        [
          fill(t.splitBillsCounts, {
            total: d.total ?? 0,
            drafts: d.drafts ?? 0,
            balanced: d.balanced ?? 0,
            recorded: d.recorded ?? 0,
          }),
          ...currencyTotals(d.byCurrency, (currency, amount) => money(amount, currency)),
          ...(d.recent ?? []).slice(0, 2).map((bill) => {
            const date = day(bill.date, lang);
            return `- ${bill.title}: ${money(bill.total, bill.currency)}${date ? ` (${date})` : ""}`;
          }),
          partialNote(t, d),
        ],
        t.noData,
      );
    }

    case "getReportInsights": {
      const d = (data ?? {}) as ReportInsightsResult;
      return block(
        t.reportsTitle,
        [
          ...(d.byCurrency ?? []).flatMap((c) => {
            const rate = percent(c.savingsRatePct);
            const top = c.topCategories?.[0];
            return [
              `- ${c.currency}: ${t.income} ${money(c.income, c.currency)} - ${t.expense} ${money(c.expense, c.currency)} - ${t.net} ${money(c.net, c.currency)}`,
              rate !== null ? `  ${fill(t.savingsRate, { pct: rate })}` : null,
              top
                ? `  ${fill(t.topCategory, {
                    name: top.name,
                    amount: money(top.amount, c.currency),
                  })}`
                : null,
            ].filter((line): line is string => Boolean(line));
          }),
          partialNote(t, d),
        ],
        t.noData,
      );
    }

    case "getTagSummary": {
      const d = (data ?? {}) as TagSummaryResult;
      return block(
        t.tagsTitle,
        [
          ...(d.tags ?? []).slice(0, 5).map((tag) => {
            const first = tag.byCurrency?.[0];
            return `- #${tag.tag}: ${fill(t.tagCount, { count: tag.count })}${
              first ? ` (${money(first.amount, first.currency)})` : ""
            }`;
          }),
          fill(t.untagged, { count: d.untaggedExpenseCount ?? 0 }),
          partialNote(t, d),
        ],
        t.noData,
      );
    }

    case "getSpendingPatterns": {
      const d = (data ?? {}) as SpendingPatternsResult;
      return block(
        t.patternsTitle,
        [
          ...(d.byCurrency ?? []).flatMap((c) => [
            `- ${c.currency}: ${fill(t.weekdayAvg, { amount: money(c.weekdayAvgPerDay, c.currency) })} - ${fill(t.weekendAvg, { amount: money(c.weekendAvgPerDay, c.currency) })}`,
            `  ${fill(t.busiestDay, { day: c.busiestDay, amount: money(c.busiestDayAmount, c.currency) })}`,
          ]),
          partialNote(t, d),
        ],
        t.noData,
      );
    }

    case "getMicroSpending": {
      const d = (data ?? {}) as MicroSpendingResult;
      return block(
        t.microTitle,
        [
          ...(d.byCurrency ?? []).flatMap((c) => {
            const share = percent(c.shareOfSpendPct);
            const merchant = c.topMerchants?.[0];
            return [
              `- ${c.currency}: ${fill(t.microTotal, {
                count: c.microCount,
                amount: money(c.microTotal, c.currency),
              })}${share !== null ? ` (${fill(t.shareOfSpend, { pct: share })})` : ""}`,
              merchant
                ? `  ${fill(t.topMerchant, {
                    name: merchant.name,
                    amount: money(merchant.amount, c.currency),
                  })}`
                : null,
            ].filter((line): line is string => Boolean(line));
          }),
          partialNote(t, d),
        ],
        t.noData,
      );
    }

    case "getBudgetRatio": {
      const d = (data ?? {}) as BudgetRatioResult;
      const target = d.targets
        ? `${d.targets.needs}/${d.targets.wants}/${d.targets.savingsDebt}`
        : "50/30/20";
      return block(
        t.budgetRatioTitle,
        [
          ...(d.byCurrency ?? []).flatMap((c) => {
            const needs = percent(c.needs?.pct);
            const wants = percent(c.wants?.pct);
            const savings = percent(c.savingsDebt?.pct);
            return [
              `- ${c.currency}: ${t.need} ${needs ?? "?"}% - ${t.want} ${wants ?? "?"}% - ${t.savingsDebt} ${savings ?? "?"}%`,
              `  ${fill(t.target, { value: target })}`,
            ];
          }),
          partialNote(t, d),
        ],
        t.noData,
      );
    }

    case "getFixedCostRatio": {
      const d = (data ?? {}) as FixedCostRatioResult;
      return block(
        t.fixedCostTitle,
        [
          ...(d.byCurrency ?? []).flatMap((c) => {
            const ratio = percent(c.ratioPct);
            const largest = c.largest?.[0];
            return [
              `- ${c.currency}: ${ratio !== null ? fill(t.ratioOfIncome, { pct: ratio }) : "?"}`,
              `  ${fill(t.monthly, { amount: money(c.fixedTotalPerMonth, c.currency) })}`,
              `  ${fill(t.avgIncome, { amount: money(c.avgIncomePerMonth, c.currency) })}`,
              largest
                ? `  - ${largest.label}: ${money(largest.monthlyAmount, c.currency)}`
                : null,
            ].filter((line): line is string => Boolean(line));
          }),
          partialNote(t, d),
        ],
        t.noData,
      );
    }

    case "getSafeToSpend": {
      const d = (data ?? {}) as SafeToSpendResult;
      return block(
        t.safeToSpendTitle,
        [
          fill(t.daysLeft, { count: d.daysLeft ?? 0 }),
          ...(d.byCurrency ?? []).flatMap((c) => [
            `- ${c.currency}: ${fill(t.liquid, { amount: money(c.liquid, c.currency) })}`,
            `  ${fill(t.obligations, { amount: money(c.obligations?.total ?? 0, c.currency) })}`,
            `  ${fill(t.safePool, { amount: money(c.safePool, c.currency) })} (${fill(t.perDay, {
              amount: money(c.perDay, c.currency),
            })})`,
          ]),
        ],
        t.noData,
      );
    }

    case "getAgeOfMoney": {
      const d = (data ?? {}) as AgeOfMoneyResult;
      return block(
        t.ageOfMoneyTitle,
        [
          ...(d.byCurrency ?? []).map((c) => {
            if (c.status === "no_recent_spend") return `- ${c.currency}: ${t.noRecentSpend}`;
            if (c.status === "no_income_match") return `- ${c.currency}: ${t.noIncomeMatch}`;
            const days = c.avgAgeDays === null ? "?" : c.avgAgeDays.toFixed(1);
            const coverage = percent(c.coveragePct);
            return `- ${c.currency}: ${fill(t.avgAge, { days })}${coverage !== null ? ` (${fill(t.coverage, { pct: coverage })})` : ""}`;
          }),
          partialNote(t, d),
        ],
        t.noData,
      );
    }

    case "getDataHealth": {
      const d = (data ?? {}) as DataHealthResult;
      const issues = d.issues ?? { noTags: 0, emptyDescription: 0, incompleteItems: 0 };
      return block(
        t.dataHealthTitle,
        [
          fill(t.tidy, { pct: Math.round(d.tidyPct ?? 0), count: d.scanned ?? 0 }),
          d.problemCount > 0 ? fill(t.problems, { count: d.problemCount }) : null,
          issues.noTags > 0 ? fill(t.issueNoTags, { count: issues.noTags }) : null,
          issues.emptyDescription > 0
            ? fill(t.issueEmptyDesc, { count: issues.emptyDescription })
            : null,
          issues.incompleteItems > 0
            ? fill(t.issueIncompleteItems, { count: issues.incompleteItems })
            : null,
          partialNote(t, d),
        ],
        t.noData,
      );
    }

    case "getPurchaseInterval": {
      const d = (data ?? {}) as PurchaseIntervalResult;
      return block(
        fill(t.purchaseIntervalTitle, { keyword: d.keyword ?? "" }),
        [
          ...(d.byCurrency ?? []).flatMap((c) => {
            const last = day(c.lastPurchase, lang);
            const next = day(c.nextExpected, lang);
            return [
              `- ${c.currency}: ${fill(t.purchases, { count: c.purchases })} - ${money(c.total, c.currency)}`,
              c.medianGapDays !== null
                ? `  ${fill(t.medianGap, { days: c.medianGapDays.toFixed(1) })}`
                : null,
              c.avgGapDays !== null
                ? `  ${fill(t.avgGap, { days: c.avgGapDays.toFixed(1) })}`
                : null,
              last ? `  ${fill(t.lastPurchase, { date: last })}` : null,
              next ? `  ${fill(t.nextExpected, { date: next })}` : null,
            ].filter((line): line is string => Boolean(line));
          }),
          partialNote(t, d),
        ],
        t.noData,
      );
    }

    default:
      return null;
  }
}
