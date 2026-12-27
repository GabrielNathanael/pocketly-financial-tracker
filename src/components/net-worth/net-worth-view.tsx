"use client";

import React, { useMemo, useState, useId } from "react";
import Link from "next/link";
import {
  formatCurrency,
  formatCurrencyCompactAxis,
  convertAmountSafe,
  type ForexRatesMap,
} from "@/lib/utils/currency";
import type { NetWorthSnapshotPoint, NetWorthSummary } from "@/actions/net-worth";
import { usePreferredCurrency } from "@/lib/storage/preferred-currency";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { DataAsOfNote, FxAsOfNote, MoneyValue } from "@/components/ui/money-display";
import { useLanguage } from "@/lib/i18n/language-context";
import {
  ArrowLeft,
  Wallet,
  ArrowUpRight,
  ArrowDownRight,
  TrendingUp,
  Target,
  Bitcoin,
  LineChart,
  ChevronDown,
  PieChart as PieChartIcon,
  Landmark,
  ShieldCheck,
  Gem,
  Briefcase,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { usePrefersReducedMotion } from "@/lib/hooks/use-prefers-reduced-motion";
import { ViewportAnimation } from "@/components/ui/viewport-animation";
import { Mascot } from "@/components/ui/mascot";
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import { addDays, format, parseISO } from "date-fns";
import { useTodayDateStringInTimeZone } from "@/lib/timezone/timezone-context";

interface NetWorthViewProps {
  data: NetWorthSummary;
  snapshots: NetWorthSnapshotPoint[];
}

// Each celestial hue blends into the next for the iridescent allocation arcs.
const CELESTIAL_NEXT_HUE: Record<string, string> = {
  "var(--token-chart-1)": "var(--token-chart-2)",
  "var(--token-chart-2)": "var(--token-chart-3)",
  "var(--token-chart-3)": "var(--token-chart-4)",
  "var(--token-chart-4)": "var(--token-chart-5)",
  "var(--token-chart-5)": "var(--token-chart-1)",
};

type RangeKey = "1M" | "3M" | "6M" | "1Y" | "ALL";
const RANGE_DAYS: Record<RangeKey, number | null> = {
  "1M": 30,
  "3M": 90,
  "6M": 180,
  "1Y": 365,
  ALL: null,
};

export function NetWorthView({ data, snapshots }: NetWorthViewProps) {
  const { t, language } = useLanguage();
  const isPrivate = usePrivacyMode();
  const prefersReducedMotion = usePrefersReducedMotion();
  const displayCurrency = usePreferredCurrency();
  const todayStr = useTodayDateStringInTimeZone();
  // Stable per-instance prefix keeps SVG gradient IDs collision-free.
  const chartUid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [selectedSlice, setSelectedSlice] = useState<string | null>(null);
  const [range, setRange] = useState<RangeKey>("3M");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggleExpanded = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Canonical amounts stay IDR; convert only for display.
  // Missing FX rate: never silent-0, never mislabel currency. If the selected
  // display currency cannot be derived from current rates, fall back to IDR.
  const displayRateMissing =
    displayCurrency !== "IDR" &&
    convertAmountSafe(1, "IDR", displayCurrency, data.rates) === null;
  const effectiveCurrency = displayRateMissing ? "IDR" : displayCurrency;
  let conversionRateMissing = displayRateMissing;

  const convert = (amountIdr: number, rates = data.rates): number => {
    const converted = convertAmountSafe(amountIdr, "IDR", effectiveCurrency, rates);
    if (converted === null) {
      conversionRateMissing = true;
      // Rate missing for effective currency (unexpected for IDR, defensive): keep IDR.
      return amountIdr;
    }
    return converted;
  };

  const totalAccounts = convert(data.totalAccountsIdr);
  const totalStocks = convert(data.totalStockHoldingsIdr);
  const totalCrypto = convert(data.totalCryptoHoldingsIdr);
  const totalEtf = convert(data.totalEtfHoldingsIdr);
  const totalMutualFunds = convert(data.totalMutualFundsIdr);
  const totalBonds = convert(data.totalBondsIdr);
  const totalDeposits = convert(data.totalDepositsIdr);
  const totalGold = convert(data.totalGoldIdr);
  const totalOtherAssets = convert(data.totalOtherAssetsIdr);
  const totalReceivables = convert(data.totalReceivablesIdr);
  const totalGoals = convert(data.totalSavingsGoalsIdr);
  const totalDebts = convert(data.totalDebtsIdr);
  const totalAssets =
    totalAccounts +
    totalStocks +
    totalCrypto +
    totalEtf +
    totalMutualFunds +
    totalBonds +
    totalDeposits +
    totalGold +
    totalOtherAssets +
    totalReceivables +
    totalGoals;
  const netWorth = totalAssets - totalDebts;

  const pnlOf = (valueIdr: number, costIdr: number): number | null =>
    costIdr > 0 ? ((valueIdr - costIdr) / costIdr) * 100 : null;
  const pnlLabel = (value: number | null) =>
    value === null ? null : (
      <span
        className={cn(
          "font-mono text-[10px] font-bold",
          value >= 0 ? "text-success" : "text-destructive",
        )}
      >
        {value >= 0 ? "+" : ""}
        {value.toFixed(1)}%
      </span>
    );
  const stockPnl = pnlOf(data.totalStockHoldingsIdr, data.totalStockCostIdr);
  const cryptoPnl = pnlOf(data.totalCryptoHoldingsIdr, data.totalCryptoCostIdr);
  const etfPnl = pnlOf(data.totalEtfHoldingsIdr, data.totalEtfCostIdr);
  const mutualFundPnl = pnlOf(data.totalMutualFundsIdr, data.totalMutualFundCostIdr);
  const bondPnl = pnlOf(data.totalBondsIdr, data.totalBondCostIdr);
  const goldPnl = pnlOf(data.totalGoldIdr, data.totalGoldCostIdr);
  const otherAssetPnl = pnlOf(data.totalOtherAssetsIdr, data.totalOtherAssetCostIdr);

  const assetCategories = [
    {
      id: "accounts",
      name: t.netWorth.cashBank,
      total: totalAccounts,
      color: "var(--token-chart-1)",
      href: "/accounts",
      icon: <Wallet className="w-3.5 h-3.5" />,
      pnlPercent: null,
      items: data.accounts.map((a) => ({
        id: a.id,
        name: a.name,
        amount: convert(a.amountIdr),
        nativeAmount: a.nativeAmount,
        nativeCurrency: a.nativeCurrency,
        pnlPercent: null,
      })),
    },
    {
      id: "stocks",
      name: t.netWorth.stocks,
      total: totalStocks,
      color: "var(--token-chart-2)",
      href: "/investments",
      icon: <TrendingUp className="w-3.5 h-3.5" />,
      pnlPercent: stockPnl,
      items: data.stocks.map((a) => ({
        id: a.id,
        name: a.name,
        amount: convert(a.amountIdr),
        nativeAmount: a.nativeAmount,
        nativeCurrency: a.nativeCurrency,
        pnlPercent: a.pnlPercent ?? null,
      })),
    },
    {
      id: "crypto",
      name: t.netWorth.crypto,
      total: totalCrypto,
      color: "var(--token-chart-3)",
      href: "/investments",
      icon: <Bitcoin className="w-3.5 h-3.5" />,
      pnlPercent: cryptoPnl,
      items: data.crypto.map((a) => ({
        id: a.id,
        name: a.name,
        amount: convert(a.amountIdr),
        nativeAmount: a.nativeAmount,
        nativeCurrency: a.nativeCurrency,
        pnlPercent: a.pnlPercent ?? null,
      })),
    },
    {
      id: "etf",
      name: "ETF",
      total: totalEtf,
      color: "var(--token-chart-4)",
      href: "/investments",
      icon: <LineChart className="w-3.5 h-3.5" />,
      pnlPercent: etfPnl,
      items: data.etf.map((a) => ({
        id: a.id,
        name: a.name,
        amount: convert(a.amountIdr),
        nativeAmount: a.nativeAmount,
        nativeCurrency: a.nativeCurrency,
        pnlPercent: a.pnlPercent ?? null,
      })),
    },
    ...(totalMutualFunds > 0 || data.mutualFunds.length > 0
      ? [
          {
            id: "mutual_funds",
            name: t.netWorth.mutualFunds,
            total: totalMutualFunds,
            color: "var(--token-chart-5)",
            href: "/investments",
            icon: <PieChartIcon className="w-3.5 h-3.5" />,
            pnlPercent: mutualFundPnl,
            items: data.mutualFunds.map((a) => ({
              id: a.id,
              name: a.name,
              amount: convert(a.amountIdr),
              nativeAmount: a.nativeAmount,
              nativeCurrency: a.nativeCurrency,
              pnlPercent: a.pnlPercent ?? null,
            })),
          },
        ]
      : []),
    ...(totalBonds > 0 || data.bonds.length > 0
      ? [
          {
            id: "bonds",
            name: t.netWorth.bonds,
            total: totalBonds,
            color: "var(--token-chart-2)",
            href: "/investments",
            icon: <ShieldCheck className="w-3.5 h-3.5" />,
            pnlPercent: bondPnl,
            items: data.bonds.map((a) => ({
              id: a.id,
              name: a.name,
              amount: convert(a.amountIdr),
              nativeAmount: a.nativeAmount,
              nativeCurrency: a.nativeCurrency,
              pnlPercent: a.pnlPercent ?? null,
            })),
          },
        ]
      : []),
    ...(totalDeposits > 0 || data.deposits.length > 0
      ? [
          {
            id: "deposits",
            name: t.netWorth.deposits,
            total: totalDeposits,
            color: "var(--token-chart-1)",
            href: "/investments",
            icon: <Landmark className="w-3.5 h-3.5" />,
            pnlPercent: null,
            items: data.deposits.map((a) => ({
              id: a.id,
              name: a.name,
              amount: convert(a.amountIdr),
              nativeAmount: a.nativeAmount,
              nativeCurrency: a.nativeCurrency,
              pnlPercent: null,
            })),
          },
        ]
      : []),
    ...(totalGold > 0 || data.gold.length > 0
      ? [
          {
            id: "gold",
            name: t.netWorth.gold,
            total: totalGold,
            color: "var(--token-chart-3)",
            href: "/investments",
            icon: <Gem className="w-3.5 h-3.5" />,
            pnlPercent: goldPnl,
            items: data.gold.map((a) => ({
              id: a.id,
              name: a.name,
              amount: convert(a.amountIdr),
              nativeAmount: a.nativeAmount,
              nativeCurrency: a.nativeCurrency,
              pnlPercent: a.pnlPercent ?? null,
            })),
          },
        ]
      : []),
    ...(totalOtherAssets > 0 || data.otherAssets.length > 0
      ? [
          {
            id: "other_assets",
            name: t.netWorth.otherAssets,
            total: totalOtherAssets,
            color: "var(--token-chart-4)",
            href: "/investments",
            icon: <Briefcase className="w-3.5 h-3.5" />,
            pnlPercent: otherAssetPnl,
            items: data.otherAssets.map((a) => ({
              id: a.id,
              name: a.name,
              amount: convert(a.amountIdr),
              nativeAmount: a.nativeAmount,
              nativeCurrency: a.nativeCurrency,
              pnlPercent: a.pnlPercent ?? null,
            })),
          },
        ]
      : []),
    {
      id: "goals",
      name: t.netWorth.savingsGoals,
      total: totalGoals,
      color: "var(--token-chart-5)",
      href: "/goals",
      icon: <Target className="w-3.5 h-3.5" />,
      pnlPercent: null,
      items: data.goals.map((a) => ({
        id: a.id,
        name: a.name,
        amount: convert(a.amountIdr),
        nativeAmount: a.nativeAmount,
        nativeCurrency: a.nativeCurrency,
        pnlPercent: null,
      })),
    },
    {
      id: "receivables",
      name: t.netWorth.receivables,
      total: totalReceivables,
      color: "var(--token-chart-1)",
      href: "/debts",
      icon: <ArrowUpRight className="w-3.5 h-3.5" />,
      pnlPercent: null,
      items: data.receivables.map((a) => ({
        id: a.id,
        name: a.name,
        amount: convert(a.amountIdr),
        nativeAmount: a.nativeAmount,
        nativeCurrency: a.nativeCurrency,
        pnlPercent: null,
      })),
    },
  ].map((c) => ({
    ...c,
    percentage: totalAssets > 0 ? (c.total / totalAssets) * 100 : 0,
  }));

  const activeCategory = assetCategories.find((c) => c.id === selectedSlice);
  const donutData = assetCategories.filter((category) => category.total > 0);

  const { trendData, trendRateMissing, trendCurrency } = useMemo(() => {
    const days = RANGE_DAYS[range];
    // String cutoff in the effective zone (todayStr minus N calendar days):
    // snapshot dates are date-only strings, so compare strings, not instants.
    const cutoffStr = days
      ? format(addDays(parseISO(todayStr), -days), "yyyy-MM-dd")
      : null;
    const filtered = snapshots.filter((s) => !cutoffStr || s.date.slice(0, 10) >= cutoffStr);

    const buildPoints = (targetCurrency: string) => {
      let missing = false;
      const points = filtered.map((s) => {
        const convertSnap = (amountIdr: number, rates: ForexRatesMap): number => {
          const converted = convertAmountSafe(amountIdr, "IDR", targetCurrency, rates);
          if (converted === null) {
            missing = true;
            return amountIdr;
          }
          return converted;
        };
        return {
          date: s.date,
          netWorth: convertSnap(s.netWorthIdr, s.rates),
          assets: convertSnap(s.assetsIdr, s.rates),
          liabilities: convertSnap(s.liabilitiesIdr, s.rates),
        };
      });
      return { points, missing };
    };

    // Convert using each snapshot's historical rates. Never silently 0/mislabel:
    // if effective currency is unavailable for any point, fall back the whole
    // trend to IDR so values and labels stay in the same currency.
    const primary = buildPoints(effectiveCurrency);
    if (primary.missing && effectiveCurrency !== "IDR") {
      const fallback = buildPoints("IDR");
      return {
        trendData: fallback.points,
        trendRateMissing: true,
        trendCurrency: "IDR" as const,
      };
    }

    return {
      trendData: primary.points,
      trendRateMissing: primary.missing,
      trendCurrency: effectiveCurrency,
    };
  }, [snapshots, range, effectiveCurrency, todayStr]);

  const firstTrend = trendData[0]?.netWorth;
  const lastTrend = trendData[trendData.length - 1]?.netWorth;
  const trendDelta =
    firstTrend !== undefined && lastTrend !== undefined && firstTrend !== 0
      ? ((lastTrend - firstTrend) / Math.abs(firstTrend)) * 100
      : null;

  // Surface missing FX rates instead of silently zeroing values.
  const rateMissing = conversionRateMissing || trendRateMissing;

  const fmt = (v: number, currency: string = effectiveCurrency) =>
    maskCurrency(formatCurrency(v, currency), isPrivate);

  const formattedNetWorth = fmt(netWorth);
  // Auto-scale the hero amount so the full number stays visible on mobile
  // (never truncate or abbreviate). Mirrors the dashboard balance summary.
  const getNetWorthFontSize = (len: number) => {
    if (len > 22) return "text-xl sm:text-3xl md:text-5xl";
    if (len > 16) return "text-2xl sm:text-4xl md:text-5xl";
    if (len > 12) return "text-[1.7rem] sm:text-4xl md:text-5xl";
    return "text-3xl sm:text-5xl";
  };

  return (
    <div className="flex flex-col gap-4 max-w-4xl mx-auto">
      <div>
        <Link
          href="/dashboard"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground-secondary hover:text-foreground"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t.netWorth.backToHome}</span>
        </Link>
      </div>

      {/* HERO — balance-sheet card */}
      <div className="glass-strong relative overflow-hidden rounded-2xl p-5 sm:p-8 text-foreground">
        <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-primary/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-16 -left-16 h-48 w-48 rounded-full bg-primary/20 blur-3xl" />
        <div className="relative flex flex-col gap-3">
          <span className="text-[10px] font-bold uppercase tracking-widest text-foreground-secondary">
            {t.netWorth.netWorthLabel} ({effectiveCurrency})
          </span>
          <h1
            className={`font-mono font-black tracking-tight tnum leading-none wrap-break-word text-foreground ${getNetWorthFontSize(formattedNetWorth.length)}`}
          >
            {formattedNetWorth}
          </h1>
          <div className="flex flex-col gap-y-0.5 font-mono text-xs sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-2">
            <span className="whitespace-nowrap font-bold text-success">
              +{fmt(totalAssets)} {t.netWorth.assets}
            </span>
            <span className="whitespace-nowrap font-bold text-destructive">
              <span className="text-foreground-secondary">−</span> {fmt(totalDebts)} {t.netWorth.debts}
            </span>
            {effectiveCurrency !== "IDR" && (
              <span className="text-foreground-secondary inline-flex items-baseline gap-0.5">
                (≈ <MoneyValue amount={data.netWorthIdr} currency="IDR" className="text-foreground-secondary text-inherit" />)
              </span>
            )}
          </div>
          {trendDelta !== null && (
            <span
              className={cn(
                "inline-flex w-fit items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold",
                trendDelta >= 0
                  ? "bg-success text-success-foreground"
                  : "bg-destructive text-destructive-foreground",
              )}
            >
              {trendDelta >= 0 ? (
                <TrendingUp className="w-3 h-3" />
              ) : (
                <ArrowDownRight className="w-3 h-3" />
              )}
              {trendDelta >= 0 ? "+" : ""}
              {trendDelta.toFixed(2)}% ({range})
            </span>
          )}
          {data.latestPriceFetchedAt &&
            (data.stocks.length > 0 ||
              data.crypto.length > 0 ||
              data.etf.length > 0) && (
              <DataAsOfNote
                label={t.common.marketPricesUpdated}
                asOf={data.latestPriceFetchedAt}
              />
            )}
          {data.ratesAsOf && <FxAsOfNote asOf={data.ratesAsOf} />}
          {rateMissing && (
            <span
              data-rate-missing
              className="inline-flex w-fit items-center gap-1 rounded-md border border-warning/20 bg-warning-muted px-2 py-0.5 text-[10px] font-bold text-warning"
            >
              {language === "en"
                ? "FX rate unavailable — shown in native IDR"
                : "Kurs tidak tersedia — ditampilkan dalam IDR"}
            </span>
          )}
        </div>
      </div>

      {/* TREND CHART */}
      <div className="glass rounded-2xl p-4 sm:p-5 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
            {t.netWorth.trendTitle}
          </h2>
          <div className="flex items-center gap-1">
            {(Object.keys(RANGE_DAYS) as RangeKey[]).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                className={cn(
                  "px-2 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer",
                  range === r
                    ? "bg-primary text-primary-foreground"
                    : "text-foreground-secondary hover:text-foreground",
                )}
              >
                {r}
              </button>
            ))}
          </div>
        </div>

        {trendData.length < 2 ? (
          <div className="flex flex-col items-center gap-1 py-8 text-center">
            <Mascot mood="sleepy" interactive={false} showTip={false} className="w-12 h-12" />
            <p className="text-xs text-foreground-secondary max-w-xs">
              {t.netWorth.trendEmpty}
            </p>
            {trendData.length === 1 && (
              <span className="font-mono text-sm font-bold text-foreground">
                {fmt(trendData[0].netWorth, trendCurrency)}
              </span>
            )}
          </div>
        ) : (
          <ViewportAnimation
            className="w-full"
            resetKey={`${range}:${trendCurrency}:${JSON.stringify(trendData)}`}
          >
            {(isInViewport) => (
              <ResponsiveContainer width="100%" height={200}>
                <AreaChart data={trendData} margin={{ top: 16, right: 12, left: 12, bottom: 0 }}>
              <defs>
                <linearGradient id={`${chartUid}-fill`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--token-chart-1)" stopOpacity={0.45} />
                  <stop offset="100%" stopColor="var(--token-chart-3)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--token-border)" vertical={false} />
              <XAxis
                dataKey="date"
                tick={{ fontSize: 10, fill: "var(--token-foreground-muted)" }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(d: string) =>
                  parseISO(d).toLocaleDateString(language === "en" ? "en-US" : "id-ID", {
                    day: "numeric",
                    month: "short",
                  })
                }
              />
              <YAxis
                tick={{ fontSize: 9, fill: "var(--token-foreground-muted)" }}
                axisLine={false}
                tickLine={false}
                width={60}
                tickFormatter={(v: number) =>
                  isPrivate ? "•••" : formatCurrencyCompactAxis(v, trendCurrency)
                }
              />
              <Tooltip
                content={({ active, payload, label }) => {
                  if (!active || !payload?.length) return null;
                  const point = payload[0]?.payload as
                    | { netWorth?: number; assets?: number; liabilities?: number }
                    | undefined;
                  const netWorth = Number(point?.netWorth ?? 0);
                  const assets = Number(point?.assets ?? 0);
                  const liabilities = Number(point?.liabilities ?? 0);
                  return (
                    <div
                      style={{ fontSize: 11, borderRadius: 12 }}
                      className="glass px-2.5 py-2"
                    >
                      <div className="mb-1 font-bold text-foreground">
                        {parseISO(String(label ?? "")).toLocaleDateString(
                          language === "en" ? "en-US" : "id-ID",
                          { day: "numeric", month: "long", year: "numeric" },
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-4">
                        <span className="text-info">
                          {t.netWorth.assets}
                        </span>
                        <span className="font-mono font-bold text-info tnum">
                          {fmt(assets, trendCurrency)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-4">
                        <span className="text-destructive">
                          {t.netWorth.debts}
                        </span>
                        <span className="font-mono font-bold text-destructive tnum">
                          {fmt(liabilities, trendCurrency)}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-4 border-t border-border pt-1">
                        <span className="text-foreground-secondary">
                          {t.netWorth.netWorthLabel}
                        </span>
                        <span
                          className={cn(
                            "font-mono font-bold tnum",
                            netWorth >= 0 ? "text-success" : "text-destructive",
                          )}
                        >
                          {fmt(netWorth, trendCurrency)}
                        </span>
                      </div>
                    </div>
                  );
                }}
              />
              <Area
                key={isInViewport ? "visible" : "waiting"}
                type="monotone"
                dataKey="netWorth"
                stroke="var(--token-chart-1)"
                strokeWidth={2}
                fill={`url(#${chartUid}-fill)`}
                dot={trendData.length <= 10}
                activeDot={{ r: 4 }}
                isAnimationActive={!prefersReducedMotion && isInViewport}
                animationDuration={1000}
                animationEasing="ease-in-out"
              />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </ViewportAnimation>
        )}
      </div>

      {/* ALLOCATION — donut + legend/bars */}
      <div className="glass rounded-2xl p-4 sm:p-5">
        <h2 className="text-xs font-bold uppercase tracking-wider text-foreground pb-3">
          {t.netWorth.allocationTitle}
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-[220px_1fr] gap-5 items-center">
          <div className="relative mx-auto h-50 w-50 shrink-0">
            <svg
              width="200"
              height="200"
              viewBox="0 0 200 200"
              className="pointer-events-none absolute inset-0 select-none"
            >
              <circle cx="100" cy="100" r="73" fill="none" stroke="var(--token-surface-subtle)" strokeWidth="22" />
            </svg>
            <ViewportAnimation
              className="absolute inset-0"
              resetKey={`${effectiveCurrency}:${selectedSlice ?? ""}:${JSON.stringify(donutData.map(({ id, total }) => [id, total]))}`}
            >
              {(isInViewport) => (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart margin={{ top: 0, right: 0, bottom: 0, left: 0 }}>
                    <defs>
                      {donutData.map((category) => (
                        <linearGradient
                          key={category.id}
                          id={`${chartUid}-alloc-${category.id}`}
                          x1="0"
                          y1="0"
                          x2="1"
                          y2="1"
                        >
                          <stop offset="0%" stopColor={category.color} />
                          <stop
                            offset="100%"
                            stopColor={CELESTIAL_NEXT_HUE[category.color] ?? category.color}
                          />
                        </linearGradient>
                      ))}
                    </defs>
                    <Pie
                      key={isInViewport ? "visible" : "waiting"}
                      data={donutData}
                      dataKey="total"
                      cx="50%"
                      cy="50%"
                      startAngle={-90}
                      endAngle={270}
                      innerRadius={62}
                      outerRadius={84}
                      paddingAngle={donutData.length > 1 ? 2 : 0}
                      stroke="none"
                      isAnimationActive={!prefersReducedMotion && isInViewport}
                      animationDuration={1000}
                      animationEasing="ease-in-out"
                      onClick={(_entry, index) => {
                        const category = donutData[index];
                        if (category) {
                          setSelectedSlice((current) =>
                            current === category.id ? null : category.id,
                          );
                        }
                      }}
                    >
                      {donutData.map((category) => (
                        <Cell
                          key={category.id}
                          fill={`url(#${chartUid}-alloc-${category.id})`}
                          opacity={
                            selectedSlice && selectedSlice !== category.id
                              ? 0.25
                              : 1
                          }
                          className="cursor-pointer transition-opacity"
                        />
                      ))}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
              )}
            </ViewportAnimation>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-8">
              <span className="max-w-full truncate text-[9px] font-bold uppercase tracking-wider text-foreground-secondary">
                {activeCategory ? activeCategory.name : t.netWorth.totalAssets}
              </span>
              <span className="mt-0.5 max-w-full truncate font-mono text-sm font-black text-foreground tnum">
                {(() => {
                  const v = activeCategory ? activeCategory.total : totalAssets;
                  const full = fmt(v);
                  // Compact form fits inside the donut hole for long amounts.
                  return full.length > 14
                    ? maskCurrency(
                        formatCurrency(v, effectiveCurrency, { compact: true }),
                        isPrivate,
                      )
                    : full;
                })()}
              </span>
              <span className="font-mono text-xs font-bold text-foreground-secondary">
                {activeCategory ? `${activeCategory.percentage.toFixed(1)}%` : "100%"}
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            {assetCategories.filter((c) => c.total > 0).map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setSelectedSlice(selectedSlice === c.id ? null : c.id)}
                className={cn(
                  "flex flex-col gap-1 rounded-xl p-2.5 text-left transition-all cursor-pointer",
                  selectedSlice === c.id
                    ? "glass-strong"
                    : "glass-soft hover:text-primary",
                )}
              >
                <span className="flex items-center justify-between gap-2 min-w-0">
                  <span className="flex items-center gap-1.5 text-xs font-bold text-foreground min-w-0">
                    <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: c.color }} />
                    <span className="truncate">{c.name}</span>
                  </span>
                  <span className="min-w-0 shrink text-right font-mono text-xs font-bold tnum [overflow-wrap:anywhere]">
                    <span className="break-words">{fmt(c.total)}</span>{" "}
                    <span className="whitespace-nowrap text-foreground-secondary font-semibold">{c.percentage.toFixed(1)}%</span>
                  </span>
                </span>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle">
                  <ViewportAnimation
                    className="block h-full w-full"
                    resetKey={`${effectiveCurrency}:${c.id}:${c.total}:${c.percentage}`}
                  >
                    {(isInViewport) => (
                      <span
                        className={cn(
                          "block h-full rounded-full transition-[width] duration-700 ease-in-out",
                          isInViewport && "chart-bar-enter",
                        )}
                        style={{
                          width: `${Math.min(100, c.percentage)}%`,
                          backgroundColor: c.color,
                        }}
                      />
                    )}
                  </ViewportAnimation>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* BREAKDOWN 2-col */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="glass rounded-2xl p-4 sm:p-5 flex flex-col gap-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
            {t.netWorth.assets} — {fmt(totalAssets)}
          </h2>
          {assetCategories.map((c) => {
            const isExpanded = expanded.has(c.id);
            return (
            <div key={c.id} className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <Link href={c.href} className="flex items-center gap-2 group min-w-0">
                  <span className="flex items-center gap-2 text-xs font-bold text-foreground group-hover:underline truncate">
                    <span className="flex h-6 w-6 items-center justify-center rounded-lg shrink-0" style={{ backgroundColor: `color-mix(in oklab, ${c.color} 14%, transparent)`, color: c.color }}>
                      {c.icon}
                    </span>
                    <span className="truncate">{c.name}</span>
                  </span>
                </Link>
                <span className="flex min-w-0 max-w-[60%] shrink items-center justify-end gap-1">
                  <span className="min-w-0 break-words text-right font-mono text-xs font-bold tnum [overflow-wrap:anywhere]" title={fmt(c.total)}>{fmt(c.total)}</span>
                  {pnlLabel(c.pnlPercent)}
                  {c.items.length > 0 && (
                    <button
                      type="button"
                      onClick={() => toggleExpanded(c.id)}
                      aria-expanded={isExpanded}
                      aria-label={isExpanded ? "Collapse" : "Expand"}
                      className="shrink-0 rounded-md p-1 text-foreground-secondary transition-colors hover:text-foreground cursor-pointer"
                    >
                      <ChevronDown className={cn("h-4 w-4 transition-transform", isExpanded && "rotate-180")} />
                    </button>
                  )}
                </span>
              </div>
              {isExpanded && c.items.length > 0 && (
                <div className="flex flex-col gap-0.5 pl-8 pr-0.5">
                  {c.items.map((it) => (
                    <div key={it.id} className="flex items-center justify-between gap-2 text-[11px] text-foreground-secondary">
                      <span className="truncate min-w-0">{it.name}</span>
                      <span className="flex min-w-0 max-w-[60%] shrink-0 flex-col items-end gap-0.5 text-right sm:max-w-[55%]">
                        <span className="flex max-w-full flex-wrap items-center justify-end gap-x-1.5 gap-y-0.5">
                          <span className="break-words font-mono text-[11px] font-bold text-foreground tnum [overflow-wrap:anywhere]">{fmt(it.amount)}</span>
                          {pnlLabel(it.pnlPercent ?? null)}
                        </span>
                        {it.nativeCurrency && it.nativeCurrency !== displayCurrency && it.nativeAmount !== undefined && (
                          <span className="max-w-full break-words text-[10px] text-foreground-secondary [overflow-wrap:anywhere] inline-flex items-baseline gap-0.5">
                            (<MoneyValue amount={it.nativeAmount} currency={it.nativeCurrency} className="text-[10px] text-foreground-secondary" />)
                          </span>
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            );
          })}
        </div>

        <div className="glass rounded-2xl p-4 sm:p-5 flex flex-col gap-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
            {t.netWorth.liabilitiesTitle} — {fmt(totalDebts)}
          </h2>
          {data.debts.length === 0 ? (
            <p className="text-xs text-foreground-secondary py-4 text-center">
              {t.netWorth.noActiveDebts}
            </p>
          ) : (
            data.debts.map((d) => (
              <Link key={d.id} href="/debts" className="flex items-center justify-between gap-2 group">
                <span className="flex items-center gap-2 text-xs font-bold text-foreground group-hover:underline min-w-0">
                  <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-destructive-muted text-destructive border border-destructive/20 shrink-0">
                    <ArrowDownRight className="w-3.5 h-3.5" />
                  </span>
                  <span className="truncate">{d.name}</span>
                </span>
                <span className="flex min-w-0 max-w-[60%] shrink-0 flex-col items-end gap-0.5 text-right sm:max-w-[55%]">
                  <span className="max-w-full break-words font-mono text-xs font-bold text-destructive tnum [overflow-wrap:anywhere]">
                    -{fmt(convert(d.amountIdr))}
                  </span>
                  {d.nativeCurrency && d.nativeCurrency !== displayCurrency && d.nativeAmount !== undefined && (
                    <span className="max-w-full break-words text-[10px] text-foreground-secondary [overflow-wrap:anywhere] inline-flex items-baseline gap-0.5">
                      (<MoneyValue amount={d.nativeAmount} currency={d.nativeCurrency} className="text-[10px] text-foreground-secondary" />)
                    </span>
                  )}
                </span>
              </Link>
            ))
          )}
        </div>
      </div>

    </div>
  );
}
