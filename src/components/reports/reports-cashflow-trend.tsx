"use client";

import type { Dispatch, SetStateAction } from "react";
import {
  formatCurrency,
  formatCurrencyCompactAxis,
} from "@/lib/utils/currency";
import { useLanguage } from "@/lib/i18n/language-context";
import { usePrivacyMode } from "@/lib/storage/privacy-mode";
import { ViewportAnimation } from "@/components/ui/viewport-animation";
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import { ReportsCurrencySwitcher } from "@/components/reports/reports-currency-switcher";

type CashflowPoint = { label: string; income: number; expense: number };

interface CashflowTrendChartProps {
  chartData: CashflowPoint[];
  chartCurrency: string;
  idSuffix: string;
  chartTitle?: string;
  chartUid: string;
  reportChartResetKey: string;
  isPrivate: boolean;
  prefersReducedMotion: boolean;
}

// Cashflow trend area chart. Multi-currency: one chart at a time with a currency switcher;
// each series uses its own native unit/scale. Amounts are never summed or FX-converted across currencies.
function CashflowTrendChart({
  chartData,
  chartCurrency,
  idSuffix,
  chartTitle,
  chartUid,
  reportChartResetKey,
  isPrivate,
  prefersReducedMotion,
}: CashflowTrendChartProps) {
  const { t } = useLanguage();
  return (
    <div className="min-w-0">
      {chartTitle && (
        <div className="mb-1 text-[10px] font-bold font-mono text-foreground-secondary truncate">{chartTitle}</div>
      )}
      <ViewportAnimation
        className="w-full"
        resetKey={`${reportChartResetKey}:${JSON.stringify(chartData)}`}
      >
        {(isInViewport) => (
          <ResponsiveContainer width="100%" height={200}>
            <ComposedChart data={chartData} margin={{ top: 24, right: 8, left: 0, bottom: 4 }}>
          <defs>
            <linearGradient id={`${chartUid}-incomeFill-${idSuffix}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--token-chart-1)" stopOpacity={0.45} />
              <stop offset="100%" stopColor="var(--token-chart-3)" stopOpacity={0} />
            </linearGradient>
            <linearGradient id={`${chartUid}-expenseFill-${idSuffix}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--token-chart-2)" stopOpacity={0.4} />
              <stop offset="100%" stopColor="var(--token-chart-4)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--token-border)" vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fontSize: 9, fill: "var(--token-foreground-muted)" }}
            axisLine={false}
            tickLine={false}
            minTickGap={24}
            tickMargin={4}
          />
          <YAxis
            tick={{ fontSize: 9, fill: "var(--token-foreground-muted)" }}
            axisLine={false}
            tickLine={false}
            width={56}
            tickMargin={4}
            tickFormatter={(v: number) => (isPrivate ? "•••" : formatCurrencyCompactAxis(v, chartCurrency))}
          />
          <Tooltip
            wrapperStyle={{ zIndex: 60, pointerEvents: "none" }}
            labelFormatter={(label) => String(label ?? "")}
            content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null;
              const point = payload[0]?.payload as { income?: number; expense?: number } | undefined;
              const income = Number(point?.income ?? 0);
              const expense = Number(point?.expense ?? 0);
              const net = income - expense;
              const netColor = net >= 0 ? "var(--token-success)" : "var(--token-destructive)";
              const fmtVal = (v: number) => (isPrivate ? "••••" : formatCurrency(v, chartCurrency));
              return (
                <div style={{ fontSize: 11, borderRadius: 12 }} className="glass px-2.5 py-2">
                  <div className="mb-1 font-bold text-foreground">
                    {chartCurrency} · {String(label ?? "")}
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-success">{t.quickAdd.income}</span>
                    <span className="font-mono font-bold text-success tnum">{fmtVal(income)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-destructive">{t.quickAdd.expense}</span>
                    <span className="font-mono font-bold text-destructive tnum">{fmtVal(expense)}</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-4 border-t border-border pt-1">
                    <span className="text-foreground-secondary">{t.reports.netLabel}</span>
                    <span className="font-mono font-bold tnum" style={{ color: netColor }}>
                      {net > 0 && "+"}
                      {fmtVal(net)}
                    </span>
                  </div>
                </div>
              );
            }}
          />
          <Area
            key={`income-${idSuffix}-${isInViewport ? "visible" : "waiting"}`}
            type="monotone"
            dataKey="income"
            name={t.quickAdd.income}
            stroke="var(--token-chart-1)"
            strokeWidth={2}
            fill={`url(#${chartUid}-incomeFill-${idSuffix})`}
            dot={chartData.length <= 8}
            activeDot={{ r: 3 }}
            isAnimationActive={!prefersReducedMotion && isInViewport}
            animationDuration={1000}
            animationEasing="ease-in-out"
          />
          <Area
            key={`expense-${idSuffix}-${isInViewport ? "visible" : "waiting"}`}
            type="monotone"
            dataKey="expense"
            name={t.quickAdd.expense}
            stroke="var(--token-chart-2)"
            strokeWidth={2}
            fill={`url(#${chartUid}-expenseFill-${idSuffix})`}
            dot={chartData.length <= 8}
            activeDot={{ r: 3 }}
            isAnimationActive={!prefersReducedMotion && isInViewport}
            animationDuration={1000}
            animationEasing="ease-in-out"
          />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </ViewportAnimation>
    </div>
  );
}

interface ReportsCashflowTrendProps {
  isMultiCurrencyPeriod: boolean;
  timelineDataByCurrency: Record<string, CashflowPoint[]>;
  selectedTrendCurrency: string;
  timelineData: CashflowPoint[];
  reportCurrency: string;
  timelineCurrencies: string[];
  onTrendCurrencyChange: Dispatch<SetStateAction<string>>;
  chartUid: string;
  reportChartResetKey: string;
  prefersReducedMotion: boolean;
}

export function ReportsCashflowTrend({
  isMultiCurrencyPeriod,
  timelineDataByCurrency,
  selectedTrendCurrency,
  timelineData,
  reportCurrency,
  timelineCurrencies,
  onTrendCurrencyChange,
  chartUid,
  reportChartResetKey,
  prefersReducedMotion,
}: ReportsCashflowTrendProps) {
  const { t } = useLanguage();
  const isPrivate = usePrivacyMode();
  return (
    <>
        {/* Cashflow Trajectory Trend Chart */}
        <div className="relative z-20 p-5 glass rounded-xl flex flex-col gap-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
                {t.reports.cashflowTrendTitle}
              </h2>
            </div>
            <div className="flex items-center gap-3 text-[10px] font-bold font-mono">
              <span className="flex items-center gap-1.5 text-foreground-secondary">
                <span className="w-2 h-2 rounded-full celestial-bar-success" />
                {t.quickAdd.income}
              </span>
              <span className="flex items-center gap-1.5 text-foreground-secondary">
                <span className="w-2 h-2 rounded-full celestial-bar-destructive" />
                {t.quickAdd.expense}
              </span>
            </div>
          </div>

          {(() => {
            const chartData = isMultiCurrencyPeriod
              ? (timelineDataByCurrency[selectedTrendCurrency] ?? [])
              : timelineData;
            const chartCurrency = isMultiCurrencyPeriod ? selectedTrendCurrency : reportCurrency;
            const hasAnyData = chartData.length > 0;
            if (!hasAnyData) {
              return (
                <div className="py-10 text-center text-xs text-foreground-secondary">
                  {t.reports.noDataDesc}
                </div>
              );
            }
            return (
              <div className="min-w-0">
                {isMultiCurrencyPeriod && timelineCurrencies.length > 1 && (
                  <div className="mb-3">
                    <ReportsCurrencySwitcher
                      currencies={timelineCurrencies}
                      selected={selectedTrendCurrency}
                      onChange={onTrendCurrencyChange}
                    />
                  </div>
                )}
                <CashflowTrendChart
                  chartData={chartData}
                  chartCurrency={chartCurrency}
                  idSuffix={isMultiCurrencyPeriod ? (chartCurrency.replace(/[^a-zA-Z0-9_-]/g, "") || "cur") : "single"}
                  chartUid={chartUid}
                  reportChartResetKey={reportChartResetKey}
                  isPrivate={isPrivate}
                  prefersReducedMotion={prefersReducedMotion}
                />
              </div>
            );
          })()}
        </div>
    </>
  );
}
