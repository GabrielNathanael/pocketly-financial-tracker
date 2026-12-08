"use client";

import { useLanguage } from "@/lib/i18n/language-context";
import { usePrivacyMode } from "@/lib/storage/privacy-mode";
import { cn } from "@/lib/utils/cn";
import { MultiCurrencyKpi } from "@/components/ui/multi-currency-kpi";
import { getCardFont } from "@/components/reports/reports-helpers";

interface ReportsKpiCardsProps {
  isMultiCurrencyPeriod: boolean;
  periodCurrencies: string[];
  incomeByCurrency: Record<string, number>;
  expenseByCurrency: Record<string, number>;
  savingsRate: number;
  priorSavingsRate: number | null;
  kpiIncomeDisplay: string;
  kpiExpenseDisplay: string;
  kpiNetDisplay: string;
  netSavings: number;
  kpiNetByCurrency: Record<string, number>;
  kpiPriorNetDisplay: string;
  priorNetByCurrency: Record<string, number>;
  canComparePeriodsByCurrency: boolean;
  incomeGrowthPct: number | null;
  expenseGrowthPct: number | null;
  priorPeriodLabel: string;
  moreCurrenciesLabel: (n: number) => string;
}

// Redesign: every card shares one anatomy — label, figure, prior-period delta.
// No per-card extra rows, no icons competing with the figures, no filler
// spacing: semantic color lives on the figures and deltas only.
export function ReportsKpiCards({
  isMultiCurrencyPeriod,
  periodCurrencies,
  incomeByCurrency,
  expenseByCurrency,
  savingsRate,
  priorSavingsRate,
  kpiIncomeDisplay,
  kpiExpenseDisplay,
  kpiNetDisplay,
  netSavings,
  kpiNetByCurrency,
  kpiPriorNetDisplay,
  priorNetByCurrency,
  canComparePeriodsByCurrency,
  incomeGrowthPct,
  expenseGrowthPct,
  priorPeriodLabel,
  moreCurrenciesLabel,
}: ReportsKpiCardsProps) {
  const { t } = useLanguage();
  const isPrivate = usePrivacyMode();

  const savingsDisplay =
    savingsRate >= 0 ? `+${savingsRate.toFixed(1)}%` : `${savingsRate.toFixed(1)}%`;
  const savingsValueClass =
    savingsRate >= 30
      ? "text-success"
      : savingsRate >= 10
        ? "text-warning"
        : "text-destructive";

  const cardClassName = "p-4 glass rounded-xl flex flex-col gap-1.5 min-w-0";
  const labelClassName =
    "min-w-0 text-[11px] font-bold uppercase tracking-wider text-foreground-secondary leading-tight";
  const deltaRowClassName =
    "flex items-center gap-1 text-[10px] font-mono text-foreground-secondary min-w-0";
  const deltaLabel = (
    <span
      className="truncate min-w-0"
      title={`vs ${priorPeriodLabel}:`}
    >
      vs {priorPeriodLabel}:
    </span>
  );

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      {/* Savings Rate */}
      <div className={cardClassName}>
        <div className="flex min-h-7 items-center">
          <span className={labelClassName}>{t.reports.savingsRate}</span>
        </div>

        {isMultiCurrencyPeriod ? (
          <div className="flex flex-col gap-1">
            {periodCurrencies.map((cur) => {
              const inc = incomeByCurrency[cur] || 0;
              const exp = expenseByCurrency[cur] || 0;
              if (inc === 0 && exp === 0) return null;
              const rate = inc > 0 ? ((inc - exp) / inc) * 100 : exp > 0 ? -100 : 0;
              const positive = rate >= 0;
              return (
                <div key={cur} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-foreground-secondary">{cur}</span>
                  <span className={cn("font-mono font-bold tnum", positive ? "text-success" : "text-destructive")}>
                    {positive ? "+" : ""}{rate.toFixed(1)}%
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <>
            <div className="flex min-h-7 items-center min-w-0">
              <span
                className={cn(
                  "font-bold font-mono tracking-tight tnum break-words",
                  savingsValueClass,
                  getCardFont(savingsDisplay.length),
                )}
              >
                {savingsDisplay}
              </span>
            </div>
            <div className={deltaRowClassName}>
              {deltaLabel}
              <span
                className={cn(
                  "shrink-0 font-bold tnum",
                  priorSavingsRate == null ? "text-foreground-secondary" : "text-foreground",
                )}
              >
                {priorSavingsRate == null
                  ? "—"
                  : `${priorSavingsRate >= 0 ? "+" : ""}${priorSavingsRate.toFixed(1)}%`}
              </span>
            </div>
          </>
        )}
      </div>

      {/* Total Income */}
      <div className={cardClassName}>
        <div className="flex min-h-7 items-center">
          <span className={labelClassName}>{t.reports.totalIncome}</span>
        </div>

        <div className="flex min-h-7 items-center min-w-0">
          <h3
            className={cn(
              "font-bold font-mono text-success tracking-tight tnum min-w-0",
              !isMultiCurrencyPeriod && "break-words",
              !isMultiCurrencyPeriod && getCardFont(kpiIncomeDisplay.length + 1),
            )}
          >
            {isMultiCurrencyPeriod ? (
              <MultiCurrencyKpi
                byCurrency={incomeByCurrency}
                isPrivate={isPrivate}
                compact
                prefix="+"
                maxVisible={2}
                moreLabel={moreCurrenciesLabel}
                className="text-[11px] sm:text-xs gap-1"
              />
            ) : (
              <>+{kpiIncomeDisplay}</>
            )}
          </h3>
        </div>

        <div className={deltaRowClassName}>
          {deltaLabel}
          <span
            className={cn(
              "shrink-0 font-bold tnum",
              incomeGrowthPct != null && incomeGrowthPct >= 0
                ? "text-success"
                : incomeGrowthPct != null
                  ? "text-destructive"
                  : "text-foreground-secondary",
            )}
          >
            {incomeGrowthPct == null
              ? "—"
              : incomeGrowthPct >= 0
                ? `+${incomeGrowthPct.toFixed(1)}%`
                : `${incomeGrowthPct.toFixed(1)}%`}
          </span>
        </div>
      </div>

      {/* Total Expense */}
      <div className={cardClassName}>
        <div className="flex min-h-7 items-center">
          <span className={labelClassName}>{t.reports.totalExpense}</span>
        </div>

        <div className="flex min-h-7 items-center min-w-0">
          <h3
            className={cn(
              "font-bold font-mono text-destructive tracking-tight tnum min-w-0",
              !isMultiCurrencyPeriod && "break-words",
              !isMultiCurrencyPeriod && getCardFont(kpiExpenseDisplay.length + 1),
            )}
          >
            {isMultiCurrencyPeriod ? (
              <MultiCurrencyKpi
                byCurrency={expenseByCurrency}
                isPrivate={isPrivate}
                compact
                prefix="-"
                maxVisible={2}
                moreLabel={moreCurrenciesLabel}
                className="text-[11px] sm:text-xs gap-1"
              />
            ) : (
              <>-{kpiExpenseDisplay}</>
            )}
          </h3>
        </div>

        <div className={deltaRowClassName}>
          {deltaLabel}
          <span
            className={cn(
              "shrink-0 font-bold tnum",
              expenseGrowthPct != null && expenseGrowthPct > 0
                ? "text-destructive"
                : expenseGrowthPct != null
                  ? "text-success"
                  : "text-foreground-secondary",
            )}
          >
            {expenseGrowthPct == null
              ? "—"
              : expenseGrowthPct > 0
                ? `+${expenseGrowthPct.toFixed(1)}%`
                : `${expenseGrowthPct.toFixed(1)}%`}
          </span>
        </div>
      </div>

      {/* Net Savings */}
      <div className={cardClassName}>
        <div className="flex min-h-7 items-center">
          <span className={labelClassName}>{t.reports.netSavings}</span>
        </div>

        <div className="flex min-h-7 items-center min-w-0">
          <h3
            className={cn(
              "font-bold font-mono tracking-tight tnum min-w-0",
              isMultiCurrencyPeriod
                ? "text-foreground"
                : netSavings >= 0
                  ? "text-success"
                  : "text-destructive",
              !isMultiCurrencyPeriod && "break-words",
              !isMultiCurrencyPeriod && getCardFont(kpiNetDisplay.length + 1),
            )}
          >
            {isMultiCurrencyPeriod ? (
              <MultiCurrencyKpi
                byCurrency={kpiNetByCurrency}
                isPrivate={isPrivate}
                compact
                maxVisible={2}
                moreLabel={moreCurrenciesLabel}
                className="text-[11px] sm:text-xs gap-1"
              />
            ) : (
              <>{netSavings >= 0 ? "+" : ""}{kpiNetDisplay}</>
            )}
          </h3>
        </div>

        {!isMultiCurrencyPeriod && canComparePeriodsByCurrency ? (
          <div className={deltaRowClassName}>
            {deltaLabel}
            <span className="min-w-0 truncate font-bold tnum text-foreground" title={kpiPriorNetDisplay}>{kpiPriorNetDisplay}</span>
          </div>
        ) : Object.keys(priorNetByCurrency).length > 0 ? (
          <div className="flex flex-col gap-0.5 min-w-0">
            <span
              className="truncate text-[10px] font-mono text-foreground-secondary"
              title={`vs ${priorPeriodLabel}:`}
            >
              vs {priorPeriodLabel}:
            </span>
            <MultiCurrencyKpi
              byCurrency={priorNetByCurrency}
              isPrivate={isPrivate}
              compact
              maxVisible={2}
              moreLabel={moreCurrenciesLabel}
              className="text-[10px]"
            />
          </div>
        ) : (
          <div className={deltaRowClassName}>
            {deltaLabel}
            <span className="shrink-0 font-bold tnum text-foreground-secondary">—</span>
          </div>
        )}
      </div>
    </div>
  );
}
