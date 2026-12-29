"use client";

import type { Dispatch, SetStateAction } from "react";
import Link from "next/link";
import { format, parseISO } from "date-fns";
import type { Locale } from "date-fns";
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip,
} from "recharts";
import {
  CheckCircle2,
  PieChart as PieChartIcon,
  X,
} from "lucide-react";
import type { Category, EnrichedTransaction } from "@/types/database";
import { formatCurrency } from "@/lib/utils/currency";
import { useLanguage } from "@/lib/i18n/language-context";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { getCleanDescription } from "@/lib/utils/description";
import { DynamicIcon } from "@/components/ui/dynamic-icon";
import { cn } from "@/lib/utils/cn";
import { ViewportAnimation } from "@/components/ui/viewport-animation";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ReportsCurrencySwitcher } from "@/components/reports/reports-currency-switcher";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import { CompactCurrencyList } from "@/components/ui/multi-currency-kpi";

// Each slice blends into the next celestial hue for an iridescent arc.
const CELESTIAL_NEXT_HUE: Record<string, string> = {
  "var(--token-chart-1)": "var(--token-chart-2)",
  "var(--token-chart-2)": "var(--token-chart-3)",
  "var(--token-chart-3)": "var(--token-chart-4)",
  "var(--token-chart-4)": "var(--token-chart-5)",
  "var(--token-chart-5)": "var(--token-chart-1)",
};

export interface CategoryDelta {
  delta: number;
  pct: number | null;
  isNew: boolean;
}

export interface ReportsCategoryBreakdownItem {
  id: string;
  category: Category | null;
  total: number;
  count: number;
  totalByCurrency: Record<string, number>;
  color: string;
  percentage: number;
}

interface ReportsCategoryBreakdownProps {
  categoryTab: "expense" | "income";
  onCategoryTabChange: (tab: "expense" | "income") => void;
  selectedCategoryFilter: string | null;
  onSelectedCategoryFilterChange: Dispatch<SetStateAction<string | null>>;
  donutData: ReportsCategoryBreakdownItem[];
  categoryBreakdown: ReportsCategoryBreakdownItem[];
  categoryDeltas: Record<string, CategoryDelta>;
  priorPeriodLabel: string;
  donutCurrencies: string[];
  selectedDonutCurrency: string;
  onDonutCurrencyChange: (currency: string) => void;
  chartUid: string;
  reportChartResetKey: string;
  prefersReducedMotion: boolean;
  isMultiCurrencyPeriod: boolean;
  expenseByCurrency: Record<string, number>;
  incomeByCurrency: Record<string, number>;
  totalExpense: number;
  totalIncome: number;
  reportCurrency: string;
  displayCurrency: string;
  dateFnsLocale: Locale;
  displayedCategoryTransactions: EnrichedTransaction[];
  excludedCategoryIds: string[];
  onOpenExcludeSheet: () => void;
  moreCurrenciesLabel: (n: number) => string;
}

export function ReportsCategoryBreakdown({
  categoryTab,
  onCategoryTabChange,
  selectedCategoryFilter,
  onSelectedCategoryFilterChange,
  donutData,
  categoryBreakdown,
  categoryDeltas,
  priorPeriodLabel,
  donutCurrencies,
  selectedDonutCurrency,
  onDonutCurrencyChange,
  chartUid,
  reportChartResetKey,
  prefersReducedMotion,
  isMultiCurrencyPeriod,
  expenseByCurrency,
  incomeByCurrency,
  totalExpense,
  totalIncome,
  reportCurrency,
  displayCurrency,
  dateFnsLocale,
  displayedCategoryTransactions,
  excludedCategoryIds,
  onOpenExcludeSheet,
  moreCurrenciesLabel,
}: ReportsCategoryBreakdownProps) {
  const { t } = useLanguage();
  const isPrivate = usePrivacyMode();
  const selectedSlice = selectedCategoryFilter
    ? donutData.find((d) => d.id === selectedCategoryFilter)
    : undefined;
  const selectedCategoryLabel = !selectedCategoryFilter
    ? null
    : selectedCategoryFilter === "__other__"
      ? t.reports.otherCategories
      : categoryBreakdown.find((c) => c.id === selectedCategoryFilter)?.category
          ?.name || t.common.custom;
  return (
    <>
        {/* Interactive Donut & Category Breakdown with Expense / Income Toggle */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Donut Chart Visualizer (5 Cols) */}
          <div className="relative z-20 lg:col-span-5 p-5 glass rounded-xl flex flex-col items-center justify-between gap-4 min-w-0">
            <div className="w-full flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <PieChartIcon className="w-4 h-4 text-foreground" />
                <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
                  {categoryTab === "expense"
                    ? t.reports.expenseComposition
                    : t.reports.incomeComposition}
                </h2>
              </div>
              {selectedCategoryFilter && (
                <button
                  onClick={() => onSelectedCategoryFilterChange(null)}
                  className="text-[10px] font-bold text-foreground-secondary hover:text-foreground hover:underline cursor-pointer shrink-0"
                >
                  {t.reports.reset}
                </button>
              )}
            </div>

            {/* Expense vs Income Toggle Buttons */}
            <SegmentedSwitch
              ariaLabel="Category type"
              layout="grid"
              paddingPx={4}
              gapPx={0}
              containerClassName="w-full max-w-60 glass-soft rounded-xl"
              buttonClassName="py-1.5 text-xs"
              options={[
                {
                  value: "expense",
                  label: t.quickAdd.expense,
                  ariaLabel: t.quickAdd.expense,
                  title: t.quickAdd.expense,
                  activeClassName: "text-destructive",
                },
                {
                  value: "income",
                  label: t.quickAdd.income,
                  ariaLabel: t.quickAdd.income,
                  title: t.quickAdd.income,
                  activeClassName: "text-success",
                },
              ]}
              value={categoryTab}
              onChange={(value) =>
                onCategoryTabChange(value as typeof categoryTab)
              }
            />

            {/* Multi-currency: donut/list slices are nominal shares inside the
                selected currency (never summed across currencies). */}
            {isMultiCurrencyPeriod && donutCurrencies.length > 1 && (
              <ReportsCurrencySwitcher
                currencies={donutCurrencies}
                selected={selectedDonutCurrency}
                onChange={onDonutCurrencyChange}
                className="justify-center"
              />
            )}

            {donutData.length === 0 ? (
              <div className="py-12 text-center text-xs text-foreground-secondary">
                {t.reports.noDataDesc}
              </div>
            ) : (
              <ViewportAnimation
                className="w-full"
                resetKey={`${reportChartResetKey}:${JSON.stringify(donutData.map(({ id, percentage }) => [id, percentage]))}`}
              >
                {(isInViewport) => (
                  <div className="relative mx-auto my-2 h-[240px] w-full max-w-[240px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart margin={{ top: 0, right: 0, bottom: 0, left: 0 }}>
                        <defs>
                          {donutData.map((slice, idx) => (
                            <linearGradient
                              key={slice.id}
                              id={`${chartUid}-donut-${idx}`}
                              x1="0"
                              y1="0"
                              x2="1"
                              y2="1"
                            >
                              <stop offset="0%" stopColor={slice.color} />
                              <stop
                                offset="100%"
                                stopColor={CELESTIAL_NEXT_HUE[slice.color] ?? slice.color}
                              />
                            </linearGradient>
                          ))}
                        </defs>
                        <Pie
                          key={isInViewport ? "visible" : "waiting"}
                          data={donutData}
                          dataKey="percentage"
                          cx="50%"
                          cy="50%"
                          startAngle={-90}
                          endAngle={270}
                          innerRadius={82}
                          outerRadius={104}
                          paddingAngle={donutData.length > 1 ? 2 : 0}
                          stroke="none"
                          isAnimationActive={!prefersReducedMotion && isInViewport}
                          animationDuration={1000}
                          animationEasing="ease-in-out"
                          onClick={(_entry, index) => {
                            const category = donutData[index];
                            if (category) {
                              onSelectedCategoryFilterChange((current) =>
                                current === category.id ? null : category.id,
                              );
                            }
                          }}
                        >
                          {donutData.map((slice, idx) => (
                            <Cell
                              key={slice.id}
                              fill={`url(#${chartUid}-donut-${idx})`}
                              opacity={
                                selectedCategoryFilter &&
                                selectedCategoryFilter !== slice.id
                                  ? 0.25
                                  : 1
                              }
                              className="cursor-pointer transition-opacity duration-200 hover:opacity-85"
                            />
                          ))}
                        </Pie>
                        <Tooltip
                          wrapperStyle={{ zIndex: 60, pointerEvents: "none" }}
                          content={({ active, payload }) => {
                            if (!active || !payload?.length) return null;
                            const slice = payload[0]?.payload as
                              | ReportsCategoryBreakdownItem
                              | undefined;
                            if (!slice) return null;
                            const label =
                              slice.id === "__other__"
                                ? t.reports.otherCategories
                                : slice.category?.name || t.common.custom;
                            return (
                              <div
                                className="glass px-2.5 py-2 text-[11px]"
                                style={{ borderRadius: 12 }}
                              >
                                <div className="font-bold text-foreground">
                                  {label}
                                </div>
                                {isMultiCurrencyPeriod ? (
                                  Object.entries(slice.totalByCurrency ?? {})
                                    .filter(([, v]) => Math.abs(v) > 0.000001)
                                    .sort(
                                      (a, b) => Math.abs(b[1]) - Math.abs(a[1]),
                                    )
                                    .map(([cur, val]) => (
                                      <div
                                        key={cur}
                                        className="flex items-center justify-between gap-4 font-mono tnum"
                                      >
                                        <span className="text-foreground-secondary">
                                          {cur}
                                        </span>
                                        <span className="font-bold text-foreground">
                                          {maskCurrency(
                                            formatCurrency(val, cur),
                                            isPrivate,
                                          )}
                                        </span>
                                      </div>
                                    ))
                                ) : (
                                  <div className="font-mono font-bold text-foreground tnum">
                                    {maskCurrency(
                                      formatCurrency(slice.total, reportCurrency),
                                      isPrivate,
                                    )}
                                  </div>
                                )}
                                <div className="font-mono text-foreground-secondary tnum">
                                  {slice.percentage.toFixed(1)}%
                                </div>
                              </div>
                            );
                          }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="pointer-events-none absolute inset-0 mx-auto flex max-w-40 flex-col items-center justify-center px-3 text-center">
                  <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-foreground-secondary leading-tight line-clamp-2">
                    {selectedCategoryFilter
                      ? selectedCategoryLabel
                      : categoryTab === "expense"
                        ? t.reports.totalExpenseShort
                        : t.reports.totalIncomeShort}
                  </span>
                  {isMultiCurrencyPeriod ? (
                    <div
                      className={cn(
                        "font-black font-mono tracking-tight tnum mt-1 leading-tight w-full",
                        categoryTab === "expense"
                          ? "text-destructive"
                          : "text-success",
                      )}
                    >
                      {(() => {
                        const byCur = selectedCategoryFilter
                          ? categoryBreakdown.find((c) => c.id === selectedCategoryFilter)?.totalByCurrency || selectedSlice?.totalByCurrency || {}
                          : categoryTab === "expense"
                            ? expenseByCurrency
                            : incomeByCurrency;
                        const entries = Object.entries(byCur)
                          .filter(([, v]) => Math.abs(v) > 0.000001)
                          .sort((a, b) => {
                            if (a[0] === displayCurrency) return -1;
                            if (b[0] === displayCurrency) return 1;
                            return Math.abs(b[1]) - Math.abs(a[1]) || a[0].localeCompare(b[0]);
                          });
                        if (entries.length === 0) return <span>-</span>;
                        const visible = entries.length <= 2 ? entries : entries.slice(0, 2);
                        const hiddenCount = entries.length - visible.length;
                        return (
                          <span className="flex flex-col items-center gap-0.5 w-full">
                            {visible.map(([cur, val]) => (
                              <span key={cur} className="block max-w-full truncate text-center text-[10px] sm:text-[11px] leading-tight">
                                {maskCurrency(formatCurrency(val, cur, { compact: true }), isPrivate)}
                              </span>
                            ))}
                            {hiddenCount > 0 && (
                              <Popover>
                                <PopoverTrigger asChild>
                                  <button
                                    type="button"
                                    className="pointer-events-auto inline-flex items-center rounded-md px-1.5 py-0.5 text-[9px] font-bold text-foreground-secondary hover:text-foreground glass-soft border border-border/60 cursor-pointer leading-tight tnum"
                                  >
                                    +{hiddenCount}
                                  </button>
                                </PopoverTrigger>
                                <PopoverContent align="center" className="w-auto min-w-[180px] max-w-[min(320px,calc(100vw-2rem))] p-2">
                                  <div className="flex flex-col gap-1">
                                    {entries.map(([cur, val]) => (
                                      <div key={cur} className="flex items-center justify-between gap-4 rounded-md px-2 py-1.5 text-xs">
                                        <span className="font-semibold text-foreground-secondary">{cur}</span>
                                        <span className="font-bold font-mono text-foreground tnum whitespace-nowrap">
                                          {maskCurrency(formatCurrency(val, cur, { compact: false }), isPrivate)}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                </PopoverContent>
                              </Popover>
                            )}
                          </span>
                        );
                      })()}
                    </div>
                  ) : (
                    <span
                      className={cn(
                        "font-black font-mono tracking-tight tnum mt-0.5 leading-tight",
                        categoryTab === "expense"
                          ? "text-destructive"
                          : "text-success",
                        "text-xs sm:text-sm",
                      )}
                    >
                      {(() => {
                        const v = selectedCategoryFilter
                          ? categoryBreakdown.find(
                              (c) => c.id === selectedCategoryFilter,
                            )?.total ?? selectedSlice?.total ?? 0
                          : categoryTab === "expense"
                            ? totalExpense
                            : totalIncome;
                        const full = maskCurrency(
                          formatCurrency(v, reportCurrency),
                          isPrivate,
                        );
                        return full.length > 20
                          ? maskCurrency(
                              formatCurrency(v, reportCurrency, {
                                compact: true,
                              }),
                              isPrivate,
                            )
                          : full;
                      })()}
                    </span>
                  )}
                  {selectedCategoryFilter && (
                    <span className="text-[9px] font-bold text-foreground font-mono mt-0.5">
                      {(categoryBreakdown.find(
                        (c) => c.id === selectedCategoryFilter,
                      )?.percentage ?? selectedSlice?.percentage)?.toFixed(1)}
                      %
                    </span>
                  )}
                    </div>
                  </div>
                )}
              </ViewportAnimation>
            )}



            <p className="text-[10px] text-foreground-secondary text-center">
              {t.reports.clickCategoryArc}
            </p>
          </div>

          {/* Interactive Category List (7 Cols) */}
          <div className="lg:col-span-7 p-5 glass rounded-xl flex flex-col gap-4 min-w-0">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
                {categoryTab === "expense"
                  ? t.reports.categoryBreakdownTitle
                  : t.reports.incomeCategoryBreakdownPrint}
              </h2>
              <span className="text-[10px] font-mono text-foreground-secondary">
                {categoryBreakdown.length} {t.reports.activeCategories}
              </span>
            </div>

            {categoryBreakdown.length === 0 ? (
              <div className="py-8 text-center text-xs text-foreground-secondary">
                {t.reports.noDataDesc}
              </div>
            ) : (
              <div className="flex flex-col gap-2.5 max-h-85 overflow-y-auto pr-1">
                {categoryBreakdown.map((cat, idx) => {
                  const isSelected = selectedCategoryFilter === cat.id;
                  const delta = categoryDeltas[cat.id];
                  const isDeltaGood = delta
                    ? categoryTab === "income"
                      ? delta.delta >= 0
                      : delta.delta <= 0
                    : false;
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() =>
                        onSelectedCategoryFilterChange(
                          selectedCategoryFilter === cat.id ? null : cat.id,
                        )
                      }
                      className={cn(
                        "flex flex-col gap-1.5 p-2.5 rounded-lg text-left transition-colors cursor-pointer",
                        isSelected
                          ? "glass-soft text-foreground"
                          : "glass-soft hover:text-foreground",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex flex-1 items-center gap-2 min-w-0">
                          <div className="glass-soft w-6 h-6 rounded-md flex items-center justify-center shrink-0">
                            <DynamicIcon
                              name={
                                cat.category?.icon ||
                                (categoryTab === "income"
                                  ? "TrendingUp"
                                  : "Tag")
                              }
                              className="w-3.5 h-3.5 text-foreground"
                            />
                          </div>
                          <span className="font-bold text-foreground truncate">
                            {cat.category?.name || t.common.custom}
                          </span>
                        </div>
                        <div
                          className={cn(
                            "flex shrink-0 gap-2 font-mono max-w-full",
                            isMultiCurrencyPeriod ? "items-start" : "items-center",
                          )}
                        >
                          {isMultiCurrencyPeriod ? (
                            <CompactCurrencyList
                              byCurrency={cat.totalByCurrency}
                              isPrivate={isPrivate}
                              moreLabel={moreCurrenciesLabel}
                            />
                          ) : (
                            <span className="text-xs font-bold text-foreground tnum whitespace-nowrap">
                              {maskCurrency(
                                formatCurrency(cat.total, reportCurrency),
                                isPrivate,
                              )}
                            </span>
                          )}
                          <span className="mt-px w-12 shrink-0 whitespace-nowrap text-right text-[10px] font-bold leading-tight text-foreground-secondary">
                            {cat.percentage.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                      {delta && (
                        <span
                          title={`vs ${priorPeriodLabel}:`}
                          className="flex w-full flex-wrap items-center justify-end gap-x-2 gap-y-1 text-[10px]"
                        >
                          <span className="min-w-0 max-w-28 truncate font-medium text-foreground-secondary sm:max-w-36">
                            vs {priorPeriodLabel}:
                          </span>
                          <span
                            className={cn(
                              "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap font-bold tnum sm:gap-2",
                              delta.delta === 0
                                ? "text-foreground-secondary"
                                : isDeltaGood
                                  ? "text-success"
                                  : "text-destructive",
                            )}
                          >
                            <span>
                              {delta.delta > 0 ? "+" : ""}
                              {maskCurrency(
                                formatCurrency(delta.delta, selectedDonutCurrency),
                                isPrivate,
                              )}
                            </span>
                            <span>
                              {delta.isNew
                                ? t.reports.whatChangedNew
                                : delta.pct != null
                                  ? `${delta.pct >= 0 ? "+" : ""}${delta.pct.toFixed(1)}%`
                                  : "—"}
                            </span>
                          </span>
                        </span>
                      )}
                      {/* Progress Bar */}
                      <div className="w-full h-1.5 rounded-full celestial-bar-track overflow-hidden">
                        <ViewportAnimation
                          className="h-full w-full"
                          resetKey={`${reportChartResetKey}:${cat.id}:${cat.percentage}`}
                        >
                          {(isInViewport) => (
                            <div
                              style={{
                                width: `${Math.min(100, Math.max(2, cat.percentage))}%`,
                                backgroundColor: cat.color,
                              }}
                              className={cn(
                                "h-full rounded-full transition-[width] duration-700 ease-in-out",
                                isInViewport && "chart-bar-enter",
                              )}
                            />
                          )}
                        </ViewportAnimation>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Excluded categories count indicator at bottom of category list */}
            {excludedCategoryIds.length > 0 && (
              <div className="pt-2 border-t border-border flex items-center justify-between text-[11px] text-foreground-secondary">
                <span>
                  {excludedCategoryIds.length} {t.reports.categoriesExcluded}
                </span>
                <button
                  type="button"
                  onClick={onOpenExcludeSheet}
                  className="text-foreground-secondary font-bold hover:underline cursor-pointer"
                >
                  {t.common.actions}
                </button>
              </div>
            )}
          </div>
        </div>



        {/* Drill-down Section when a Category is Selected */}
        {selectedCategoryFilter && (
          <div
            id="reports-category-drilldown"
            className="scroll-mt-24 p-5 glass rounded-xl flex flex-col gap-3 min-w-0"
          >
            <div className="flex items-center justify-between gap-2 min-w-0">
              <h3 className="text-xs font-bold uppercase tracking-wider text-foreground flex flex-1 items-center gap-1.5 min-w-0">
                <CheckCircle2 className="w-3.5 h-3.5 text-success shrink-0" />
                <span
                  className="truncate min-w-0"
                  title={`${t.reports.drilldownTransactions} ${
                    selectedCategoryLabel || t.common.custom
                  }`}
                >
                  {t.reports.drilldownTransactions}{" "}
                  {selectedCategoryLabel || t.common.custom}
                </span>
              </h3>
              <button
                onClick={() => onSelectedCategoryFilterChange(null)}
                className="text-xs text-foreground-secondary hover:text-foreground cursor-pointer inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:glass-soft transition-colors shrink-0"
              >
                <X className="w-3.5 h-3.5" />
                <span>{t.common.close}</span>
              </button>
            </div>

            <div className="divide-y divide-border">
              {displayedCategoryTransactions.map((tx) => {
                const cleanDesc = getCleanDescription(tx.description);
                const legs =
                  tx.payments && tx.payments.length > 1 ? tx.payments : null;
                return (
                  <Link
                    key={tx.id}
                    href={`/transactions/${tx.id}`}
                    className="w-full py-2.5 flex items-center justify-between gap-3 text-xs cursor-pointer hover:glass-soft transition-colors rounded-md"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="flex flex-col min-w-0">
                        <span className="font-bold text-foreground truncate">
                          {cleanDesc || tx.category?.name || t.common.custom}
                        </span>
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] font-mono text-foreground-secondary">
                          <span>
                            {format(
                              parseISO(tx.transaction_date),
                              "dd MMM yyyy",
                              { locale: dateFnsLocale },
                            )}
                          </span>
                          {legs ? (
                            <span className="flex min-w-0 flex-wrap items-center gap-1.5 font-sans">
                              {legs.slice(0, 3).map((leg) => {
                                const legAcc =
                                  leg.account ??
                                  (leg.account_id === tx.account_id
                                    ? tx.account
                                    : undefined);
                                return (
                                  <span
                                    key={leg.id || leg.account_id}
                                    className="glass-soft flex min-w-0 max-w-full items-center gap-1.5 self-start rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary"
                                  >
                                    <DynamicIcon
                                      name={legAcc?.icon || "Wallet"}
                                      className="h-3 w-3 shrink-0"
                                    />
                                    <span className="truncate">
                                      {legAcc?.name || t.common.account}
                                    </span>
                                  </span>
                                );
                              })}
                              {legs.length > 3 && (
                                <span className="inline-flex shrink-0 items-center rounded-full bg-foreground/10 px-2 py-0.5 text-[10px] font-bold text-foreground-secondary">
                                  +{legs.length - 3}
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="truncate">{tx.account?.name}</span>
                          )}
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-col items-end shrink-0">
                      <span
                        className={cn(
                          "font-bold font-mono tnum",
                          categoryTab === "income" ? "text-success" : "text-destructive",
                        )}
                      >
                        {categoryTab === "income" ? "+" : "-"}
                        {maskCurrency(formatCurrency(tx.amount, tx.currency || tx.account?.currency || displayCurrency), isPrivate)}
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        )}
    </>
  );
}
