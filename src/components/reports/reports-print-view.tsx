"use client";

import React from "react";
import { Category, EnrichedTransaction } from "@/types/database";
import { formatCurrency } from "@/lib/utils/currency";
import { getCleanDescription } from "@/lib/utils/description";
import { useLanguage } from "@/lib/i18n/language-context";
import { cn } from "@/lib/utils/cn";
import { format, parseISO } from "date-fns";
import { formatDateTime } from "@/lib/utils/date";
import { Locale } from "date-fns";

interface CategorySummary {
  category: Category | null;
  total: number;
  count: number;
  percentage: number;
  totalByCurrency?: Record<string, number>;
}

type TopExpense = EnrichedTransaction;

export interface ReportPrintInsight {
  id: string;
  title: string;
  badge: string;
  description: string;
}

interface ReportsPrintViewProps {
  intervalStart: Date;
  intervalEnd: Date;
  dateFnsLocale: Locale;
  displayCurrency: string;
  priorCurrency?: string;
  currentPeriodLabel: string;
  priorPeriodLabel: string;
  currentPeriodTx: EnrichedTransaction[];
  totalIncome: number;
  totalExpense: number;
  netSavings: number;
  savingsRate: number;
  dailyBurnRate: number;
  elapsedDays: number;
  smartInsights: ReportPrintInsight[];
  priorTotalIncome: number;
  priorTotalExpense: number;
  priorNetSavings: number;
  priorSavingsRate: number;
  incomeGrowthPct: number | null;
  expenseGrowthPct: number | null;
  allExpenseCategories: CategorySummary[];
  allIncomeCategories: CategorySummary[];
  topExpenses: TopExpense[];
  excludedCategoryIds: string[];
  excludedCategoryNames: string[];
  excludedTagNames?: string[];
  excludedTransactionCount?: number;
  isMultiCurrencyPeriod?: boolean;
  needsCurrencyBreakdownForComparison?: boolean;
  incomeByCurrency?: Record<string, number>;
  expenseByCurrency?: Record<string, number>;
  priorIncomeByCurrency?: Record<string, number>;
  priorExpenseByCurrency?: Record<string, number>;
}

export function ReportsPrintView({
  intervalStart,
  intervalEnd,
  dateFnsLocale,
  displayCurrency,
  priorCurrency,
  currentPeriodLabel,
  priorPeriodLabel,
  currentPeriodTx,
  totalIncome,
  totalExpense,
  netSavings,
  savingsRate,
  dailyBurnRate,
  elapsedDays,
  smartInsights,
  priorTotalIncome,
  priorTotalExpense,
  priorNetSavings,
  priorSavingsRate,
  incomeGrowthPct,
  expenseGrowthPct,
  allExpenseCategories,
  allIncomeCategories,
  topExpenses,
  excludedCategoryIds,
  excludedCategoryNames,
  excludedTagNames = [],
  excludedTransactionCount = 0,
  isMultiCurrencyPeriod = false,
  needsCurrencyBreakdownForComparison = isMultiCurrencyPeriod,
  incomeByCurrency = {},
  expenseByCurrency = {},
  priorIncomeByCurrency = {},
  priorExpenseByCurrency = {},
}: ReportsPrintViewProps) {
  const { t, language } = useLanguage();
  const priorDisplayCurrency = priorCurrency || displayCurrency;
  const renderCurrencyLines = (
    byCurrency: Record<string, number>,
    opts?: { prefix?: string; showSign?: boolean; className?: string },
  ) => {
    const entries = Object.entries(byCurrency)
      .filter(([, v]) => Math.abs(v) > 0.000001)
      .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]) || a[0].localeCompare(b[0]));
    if (entries.length === 0) {
      return <span className={opts?.className}>{opts?.prefix || ""}{formatCurrency(0, displayCurrency)}</span>;
    }
    return (
      <span className={cn("flex flex-col gap-0.5", opts?.className)}>
        {entries.map(([cur, val]) => {
          const sign = opts?.showSign && val > 0 ? "+" : "";
          return (
            <span key={cur} className="whitespace-nowrap leading-tight">
              <span className="text-[10px] font-bold mr-1">{cur}</span>
              {opts?.prefix || ""}{sign}{formatCurrency(val, cur)}
            </span>
          );
        })}
      </span>
    );
  };
  const netByCurrency: Record<string, number> = {};
  for (const [c, v] of Object.entries(incomeByCurrency)) netByCurrency[c] = (netByCurrency[c] || 0) + v;
  for (const [c, v] of Object.entries(expenseByCurrency)) netByCurrency[c] = (netByCurrency[c] || 0) - v;
  const priorNetByCurrency: Record<string, number> = {};
  for (const [c, v] of Object.entries(priorIncomeByCurrency)) priorNetByCurrency[c] = (priorNetByCurrency[c] || 0) + v;
  for (const [c, v] of Object.entries(priorExpenseByCurrency)) priorNetByCurrency[c] = (priorNetByCurrency[c] || 0) - v;
  const exclusionParts: string[] = [];
  if (excludedCategoryIds.length > 0) {
    exclusionParts.push(`${excludedCategoryIds.length} ${t.reports.categoriesExcluded}${excludedCategoryNames.length > 0 ? ` (${excludedCategoryNames.join(", ")})` : ""}`);
  }
  if (excludedTagNames.length > 0) {
    exclusionParts.push(`${excludedTagNames.length} ${t.reports.tagsExcluded} (${excludedTagNames.map((tag) => `#${tag}`).join(", ")})`);
  }
  if (excludedTransactionCount > 0) {
    exclusionParts.push(`${excludedTransactionCount} ${t.reports.transactionsExcluded}`);
  }

  return (
    <div className="hidden print:block print-only w-full">
      <div className="print-section border-b-2 border-foreground pb-4 mb-4">
        <div className="flex justify-between items-start">
          <div>
            <h1 className="text-2xl font-black tracking-tight text-foreground">
              POCKETLY
            </h1>
            <p className="text-xs font-bold text-foreground-secondary uppercase tracking-wider mt-0.5">
              {t.reports.statementHeader}
            </p>
          </div>
          <div className="text-right font-mono text-xs text-foreground-secondary">
            <div>
              <strong>{t.reports.periodLabel}:</strong>{" "}
              {format(intervalStart, "dd MMMM yyyy", { locale: dateFnsLocale })}{" "}
              – {format(intervalEnd, "dd MMMM yyyy", { locale: dateFnsLocale })}
            </div>
            <div className="mt-0.5">
              <strong>{t.reports.generatedOn}:</strong>{" "}
              {formatDateTime(new Date(), language, { style: "medium" })}
            </div>
            <div className="mt-0.5">
              <strong>{t.common.currency}:</strong>{" "}
              {isMultiCurrencyPeriod
                ? Array.from(new Set([...Object.keys(incomeByCurrency), ...Object.keys(expenseByCurrency)])).sort().join(", ")
                : displayCurrency}
            </div>
          </div>
        </div>
      </div>

      <div className="print-section">
        <h2 className="text-xs font-bold uppercase tracking-wider text-foreground mb-2 border-b border-border pb-1">
          1. {t.reports.summarySection}
        </h2>
        <table className="text-xs">
          <thead>
            <tr className="bg-muted font-bold text-foreground">
              <th className="text-left">{t.reports.printHeaderMetric}</th>
              <th className="text-right">
                {isMultiCurrencyPeriod
                  ? t.reports.printHeaderAmount.replace("{currency}", "Multi")
                  : t.reports.printHeaderAmount.replace("{currency}", displayCurrency)}
              </th>
              <th className="text-left">{t.reports.printHeaderStatus}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="font-semibold text-success">{t.reports.inflowLabel}</td>
              <td className="text-right font-mono font-bold text-success tnum">
                {needsCurrencyBreakdownForComparison ? renderCurrencyLines(incomeByCurrency, { prefix: "+" }) : `+${formatCurrency(totalIncome, displayCurrency)}`}
              </td>
              <td>
                {currentPeriodTx.filter((tx) => tx.type === "income").length}{" "}
                {t.reports.income} {t.reports.transactionCount} tercatat
              </td>
            </tr>
            <tr>
              <td className="font-semibold text-destructive">{t.reports.outflowLabel}</td>
              <td className="text-right font-mono font-bold text-destructive tnum">
                {isMultiCurrencyPeriod ? renderCurrencyLines(expenseByCurrency, { prefix: "-" }) : `-${formatCurrency(totalExpense, displayCurrency)}`}
              </td>
              <td>
                {currentPeriodTx.filter((tx) => tx.type === "expense").length}{" "}
                {t.reports.expenses} {t.reports.transactionCount} tercatat
              </td>
            </tr>
            <tr className="bg-surface-subtle font-bold">
              <td>{t.reports.netSavingsLabel}</td>
              <td className={cn("text-right font-mono tnum", !isMultiCurrencyPeriod && (netSavings >= 0 ? "text-success" : "text-destructive"))}>
                {isMultiCurrencyPeriod ? renderCurrencyLines(netByCurrency, { showSign: true }) : `${netSavings >= 0 ? "+" : ""}${formatCurrency(netSavings, displayCurrency)}`}
              </td>
              <td>{isMultiCurrencyPeriod ? t.common.perCurrency : netSavings >= 0 ? t.reports.surplusStatus : t.reports.deficitStatus}</td>
            </tr>
            <tr>
              <td className="font-semibold">{t.reports.savingsRate}</td>
              <td className="text-right font-mono font-bold tnum">{isMultiCurrencyPeriod ? Array.from(new Set([...Object.keys(incomeByCurrency), ...Object.keys(expenseByCurrency)])).sort().map((cur) => { const inc = incomeByCurrency[cur] || 0; const exp = expenseByCurrency[cur] || 0; if (inc === 0 && exp === 0) return null; const r = inc > 0 ? ((inc - exp) / inc) * 100 : exp > 0 ? -100 : 0; return `${cur} ${r >= 0 ? "+" : ""}${r.toFixed(1)}%`; }).filter(Boolean).join(" · ") : `${savingsRate.toFixed(1)}%`}</td>
              <td>
                {isMultiCurrencyPeriod
                  ? (language === "en" ? "Per currency" : "Per mata uang")
                  : savingsRate >= 30
                    ? t.reports.healthyStatus
                    : savingsRate >= 10
                      ? t.reports.warningStatus
                      : t.reports.deficitRateStatus}
              </td>
            </tr>
            <tr>
              <td className="font-semibold">{t.reports.dailyAverageExpense}</td>
              <td className="text-right font-mono tnum">
                {isMultiCurrencyPeriod
                  ? renderCurrencyLines(Object.fromEntries(Object.entries(expenseByCurrency).map(([c, v]) => [c, v / Math.max(1, elapsedDays)])))
                  : `${formatCurrency(dailyBurnRate, displayCurrency)} ${t.reports.perDay}`}
              </td>
              <td>{t.reports.calculatedForDays.replace("{days}", String(elapsedDays))}</td>
            </tr>
            {exclusionParts.length > 0 && (
              <tr className="bg-surface-subtle">
                <td colSpan={3} className="text-foreground-secondary text-[11px] italic">
                  * {exclusionParts.join(" · ")}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {smartInsights.length > 0 && (
        <div className="print-section">
          <h2 className="text-xs font-bold uppercase tracking-wider text-foreground mb-2 border-b border-border pb-1">
            2. {t.reports.smartInsightsPrintTitle}
          </h2>
          <div className="grid grid-cols-2 gap-2 text-xs">
            {smartInsights.map((insight) => (
              <div key={insight.id} className="p-2.5 border border-border rounded-lg bg-surface-subtle flex flex-col justify-between gap-1">
                <div className="font-bold text-foreground flex justify-between items-center">
                  <span>{insight.title}</span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 border border-border-strong rounded uppercase font-semibold">
                    {insight.badge}
                  </span>
                </div>
                <div className="text-foreground-secondary text-[11px] leading-relaxed">{insight.description}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="print-section">
        <h2 className="text-xs font-bold uppercase tracking-wider text-foreground mb-2 border-b border-border pb-1">
          3. {t.reports.periodComparison} ({currentPeriodLabel} vs {priorPeriodLabel})
        </h2>
        <table className="text-xs">
          <thead>
            <tr className="bg-muted font-bold text-foreground">
              <th className="text-left">{t.reports.financialPosition}</th>
              <th className="text-right">{currentPeriodLabel} ({t.reports.activePeriod})</th>
              <th className="text-right">{priorPeriodLabel} ({t.reports.previousPeriod})</th>
              <th className="text-right">{t.reports.growth}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>{t.reports.totalIncome}</td>
              <td className="text-right font-mono font-bold text-success tnum">
                {isMultiCurrencyPeriod ? renderCurrencyLines(incomeByCurrency, { prefix: "+" }) : `+${formatCurrency(totalIncome, displayCurrency)}`}
              </td>
              <td className="text-right font-mono tnum">
                {needsCurrencyBreakdownForComparison ? renderCurrencyLines(priorIncomeByCurrency, { prefix: "+" }) : `+${formatCurrency(priorTotalIncome, priorDisplayCurrency)}`}
              </td>
              <td className="text-right font-mono font-bold tnum">{incomeGrowthPct == null ? "—" : incomeGrowthPct >= 0 ? `+${incomeGrowthPct.toFixed(1)}%` : `${incomeGrowthPct.toFixed(1)}%`}</td>
            </tr>
            <tr>
              <td>{t.reports.totalExpense}</td>
              <td className="text-right font-mono font-bold text-destructive tnum">
                {needsCurrencyBreakdownForComparison ? renderCurrencyLines(expenseByCurrency, { prefix: "-" }) : `-${formatCurrency(totalExpense, displayCurrency)}`}
              </td>
              <td className="text-right font-mono tnum">
                {needsCurrencyBreakdownForComparison ? renderCurrencyLines(priorExpenseByCurrency, { prefix: "-" }) : `-${formatCurrency(priorTotalExpense, priorDisplayCurrency)}`}
              </td>
              <td className="text-right font-mono font-bold tnum">{expenseGrowthPct == null ? "—" : expenseGrowthPct >= 0 ? `+${expenseGrowthPct.toFixed(1)}%` : `${expenseGrowthPct.toFixed(1)}%`}</td>
            </tr>
            <tr className="bg-surface-subtle font-bold">
              <td>{t.reports.netSavings}</td>
              <td className={cn("text-right font-mono tnum", !needsCurrencyBreakdownForComparison && (netSavings >= 0 ? "text-success" : "text-destructive"))}>
                {needsCurrencyBreakdownForComparison ? renderCurrencyLines(netByCurrency, { showSign: true }) : `${netSavings >= 0 ? "+" : ""}${formatCurrency(netSavings, displayCurrency)}`}
              </td>
              <td className="text-right font-mono tnum">
                {needsCurrencyBreakdownForComparison ? renderCurrencyLines(priorNetByCurrency, { showSign: true }) : `${priorNetSavings >= 0 ? "+" : ""}${formatCurrency(priorNetSavings, priorDisplayCurrency)}`}
              </td>
              <td className="text-right font-mono tnum">-</td>
            </tr>
            <tr>
              <td>{t.reports.savingsRate}</td>
              <td className="text-right font-mono tnum">{isMultiCurrencyPeriod ? "—" : `${savingsRate.toFixed(1)}%`}</td>
              <td className="text-right font-mono tnum">{isMultiCurrencyPeriod ? "—" : `${priorSavingsRate.toFixed(1)}%`}</td>
              <td className="text-right font-mono tnum">{isMultiCurrencyPeriod ? "—" : `${(savingsRate - priorSavingsRate).toFixed(1)}% pt`}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <CategoryPrintTable
        number={4}
        title={t.reports.expenseCategoryBreakdownPrint}
        emptyText={t.reports.noExpenseData}
        categories={allExpenseCategories}
        displayCurrency={displayCurrency}
        amountLabel={t.reports.totalExpenseLabel}
        nameLabel={t.reports.categoryName}
        positive={false}
        isMultiCurrencyPeriod={isMultiCurrencyPeriod}
      />
      <CategoryPrintTable
        number={5}
        title={t.reports.incomeCategoryBreakdownPrint}
        emptyText={t.reports.noIncomeData}
        categories={allIncomeCategories}
        displayCurrency={displayCurrency}
        amountLabel={t.reports.totalIncomeLabel}
        nameLabel={t.reports.incomeSource}
        positive
        isMultiCurrencyPeriod={isMultiCurrencyPeriod}
      />

      <div className="print-section">
        <h2 className="text-xs font-bold uppercase tracking-wider text-foreground mb-2 border-b border-border pb-1">
          6. {t.reports.topOutflowsPrint}
        </h2>
        <table className="text-xs">
          <thead>
            <tr className="bg-muted font-bold text-foreground">
              <th className="text-left w-24">{t.reports.date}</th>
              <th className="text-left">{t.reports.descriptionPosition}</th>
              <th className="text-left">{t.common.category}</th>
              <th className="text-left">{t.reports.accountLabel}</th>
              <th className="text-left">{t.tags.title}</th>
              <th className="text-right w-36">{t.reports.nominal}</th>
            </tr>
          </thead>
          <tbody>
            {topExpenses.length === 0 ? (
              <tr><td colSpan={6} className="text-center text-foreground-muted py-4">{t.reports.noTransactions}</td></tr>
            ) : (
              topExpenses.map((tx) => (
                <tr key={tx.id}>
                  <td className="font-mono text-foreground-secondary">{format(parseISO(tx.transaction_date), "dd MMM yyyy", { locale: dateFnsLocale })}</td>
                  <td className="font-semibold">{getCleanDescription(tx.description) || tx.category?.name || "-"}</td>
                  <td>{tx.category?.name || "-"}</td>
                  <td className="text-foreground-secondary">{tx.account?.name || "-"}</td>
                  <td className="text-foreground-secondary">#{(tx.tags || []).join(", #")}</td>
                  <td className="text-right font-mono font-bold text-destructive tnum">
                    <span className="whitespace-nowrap"><span className="text-[10px] font-bold mr-1">{tx.currency || tx.account?.currency || displayCurrency}</span>-{formatCurrency(tx.amount, tx.currency || tx.account?.currency || displayCurrency)}</span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="print-section mt-8 pt-4 border-t border-border text-center font-mono text-[9px] text-foreground-muted">
        {t.reports.footer}
      </div>
    </div>
  );
}

function CategoryPrintTable({
  number,
  title,
  emptyText,
  categories,
  displayCurrency,
  amountLabel,
  nameLabel,
  positive,
  isMultiCurrencyPeriod = false,
}: {
  number: number;
  title: string;
  emptyText: string;
  categories: CategorySummary[];
  displayCurrency: string;
  amountLabel: string;
  nameLabel: string;
  positive: boolean;
  isMultiCurrencyPeriod?: boolean;
}) {
  const { t } = useLanguage();

  return (
    <div className="print-section">
      <h2 className="text-xs font-bold uppercase tracking-wider text-foreground mb-2 border-b border-border pb-1">
        {number}. {title} ({categories.length} {t.reports.categoryCount})
      </h2>
      <table className="text-xs">
        <thead>
          <tr className="bg-muted font-bold text-foreground">
            <th className="text-left w-8">{t.reports.number}</th>
            <th className="text-left">{nameLabel}</th>
            <th className="text-center w-24">{t.reports.transactionCountLabel}</th>
            <th className="text-right w-36">{amountLabel}</th>
            <th className="text-right w-24">{t.reports.share}</th>
          </tr>
        </thead>
        <tbody>
          {categories.length === 0 ? (
            <tr><td colSpan={5} className="text-center text-foreground-muted py-4">{emptyText}</td></tr>
          ) : (
            categories.map((cat, idx) => {
              const byCurrencyEntries = Object.entries(cat.totalByCurrency || {})
                .filter(([, v]) => Math.abs(v) > 0.000001)
                .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]) || a[0].localeCompare(b[0]));
              return (
                <tr key={idx}>
                  <td>{idx + 1}</td>
                  <td className="font-semibold">{cat.category?.name || "Lainnya"}</td>
                  <td className="text-center font-mono">{cat.count}</td>
                  <td className={cn("text-right font-mono font-bold tnum", positive && "text-success")}>
                    {isMultiCurrencyPeriod && byCurrencyEntries.length > 0 ? (
                      <span className="flex flex-col gap-0.5 items-end">
                        {byCurrencyEntries.map(([cur, val]) => (
                          <span key={cur} className="whitespace-nowrap leading-tight">
                            <span className="text-[10px] font-bold mr-1">{cur}</span>
                            {positive ? "+" : "-"}{formatCurrency(val, cur)}
                          </span>
                        ))}
                      </span>
                    ) : (
                      <>{positive ? "+" : "-"}{formatCurrency(cat.total, displayCurrency)}</>
                    )}
                  </td>
                  <td className="text-right font-mono font-bold tnum">{isMultiCurrencyPeriod ? "—" : `${cat.percentage.toFixed(1)}%`}</td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
