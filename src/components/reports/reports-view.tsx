"use client";

import React, { useState, useMemo, useRef, useCallback, useId } from "react";
import Link from "next/link";
import { EnrichedTransaction, Account, Category } from "@/types/database";
import {
  formatCurrency,
  formatCurrencyCompactAxis,
  convertAmountSafe,
  roundMoney,
  ForexRatesMap,
} from "@/lib/utils/currency";
import { usePreferredCurrency } from "@/lib/storage/preferred-currency";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { useLanguage } from "@/lib/i18n/language-context";
import { getCleanDescription } from "@/lib/utils/description";
import { buildTransactionTags } from "@/lib/tags/tag-utils";
import { DynamicIcon } from "@/components/ui/dynamic-icon";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { Button } from "@/components/ui/button";
import { TagMultiSelect } from "@/components/tags/tag-multi-select";
import { cn } from "@/lib/utils/cn";
import { usePrefersReducedMotion } from "@/lib/hooks/use-prefers-reduced-motion";
import { ViewportAnimation } from "@/components/ui/viewport-animation";
import {
  ResponsiveContainer,
  ComposedChart,
  PieChart,
  Pie,
  Cell,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import {
  startOfMonth,
  endOfMonth,
  subMonths,
  startOfYear,
  endOfYear,
  isWithinInterval,
  parseISO,
  format,
  differenceInCalendarDays,
  eachDayOfInterval,
  eachMonthOfInterval,
  endOfDay,
  isWeekend,
} from "date-fns";
import { id as idLocale, enUS } from "date-fns/locale";
import { formatDateTime } from "@/lib/utils/date";
import {
  Printer,
  TrendingUp,
  TrendingDown,
  Percent,
  Flame,
  Wallet,
  Calendar,
  Sparkles,
  AlertTriangle,
  FileSpreadsheet,
  CheckCircle2,
  PieChart as PieChartIcon,
  Scale,
  X,
  SlidersHorizontal,
  Search,
  Check,
  RotateCcw,
} from "lucide-react";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { FxAsOfNote } from "@/components/ui/money-display";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { MultiCurrencyKpi, CompactCurrencyList } from "@/components/ui/multi-currency-kpi";
import {
  ReportsPrintView,
  ReportPrintInsight,
} from "@/components/reports/reports-print-view";

interface ReportsViewProps {
  transactions: EnrichedTransaction[];
  categories: Category[];
  rates?: ForexRatesMap;
  ratesAsOf?: string | null;
  stocks?: import("@/types/database").EnrichedStockHolding[];
  cryptos?: import("@/types/database").EnrichedCryptoHolding[];
  etfs?: import("@/types/database").EnrichedEtfHolding[];
  prices?: Array<{ kind: string; symbol: string; price: number; currency: string; fetchedAt: string }>;
}

type PeriodType = "this_month" | "last_month" | "this_year" | "custom";

// Celestial palette for Category Donut Chart (pastel iridescent hues)
const DONUT_COLORS = [
  "var(--token-chart-1)",
  "var(--token-chart-2)",
  "var(--token-chart-3)",
  "var(--token-chart-4)",
  "var(--token-chart-5)",
];

// Each slice blends into the next celestial hue for an iridescent arc.
const CELESTIAL_NEXT_HUE: Record<string, string> = {
  "var(--token-chart-1)": "var(--token-chart-2)",
  "var(--token-chart-2)": "var(--token-chart-3)",
  "var(--token-chart-3)": "var(--token-chart-4)",
  "var(--token-chart-4)": "var(--token-chart-5)",
  "var(--token-chart-5)": "var(--token-chart-1)",
};



export function ReportsView({
  transactions,
  categories,
  rates,
  ratesAsOf = null,
  stocks = [],
  cryptos = [],
  etfs = [],
  prices = [],
}: ReportsViewProps) {
  const { t, language } = useLanguage();
  const displayCurrency = usePreferredCurrency();
  const isPrivate = usePrivacyMode();
  const prefersReducedMotion = usePrefersReducedMotion();
  // Stable per-instance prefix keeps SVG gradient IDs collision-free.
  const chartUid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const moreCurrenciesLabel = useCallback(
    (n: number) => (language === "en" ? `+${n} currencies` : `+${n} mata uang`),
    [language],
  );
  const dateFnsLocale = language === "id" ? idLocale : enUS;

  const [period, setPeriod] = useState<PeriodType>("this_month");
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [categoryTab, setCategoryTab] = useState<"expense" | "income">(
    "expense",
  );
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<
    string | null
  >(null);
  const [trendCurrency, setTrendCurrency] = useState<string>("");
  const [customRange, setCustomRange] = useState<{
    start: string;
    end: string;
  }>({
    start: format(startOfMonth(new Date()), "yyyy-MM-dd"),
    end: format(endOfMonth(new Date()), "yyyy-MM-dd"),
  });
  const [excludedCategoryIds, setExcludedCategoryIds] = useState<string[]>([]);
  const [excludedTags, setExcludedTags] = useState<string[]>([]);
  const [excludedTransactionIds, setExcludedTransactionIds] = useState<string[]>([]);
  const [isExcludeSheetOpen, setIsExcludeSheetOpen] = useState<boolean>(false);
  const [sheetCategoryType, setSheetCategoryType] = useState<
    "expense" | "income"
  >("expense");
  const [categorySearchQuery, setCategorySearchQuery] = useState<string>("");
  const [tagSearchQuery, setTagSearchQuery] = useState<string>("");
  const [txSearchQuery, setTxSearchQuery] = useState<string>("");
  const [excludeSection, setExcludeSection] = useState<"categories" | "tags" | "transactions">("categories");
  const [insightSlideIdx, setInsightSlideIdx] = useState(0);
  const INSIGHTS_PER_SLIDE = 4;

  // Tag tersedia: gabungkan kolom tags + hashtag lama di description, urut paling sering.
  const availableTags = useMemo(() => {
    const counts = new Map<string, number>();
    transactions.forEach((tx) => {
      buildTransactionTags(tx.description, tx.tags ?? []).forEach((tag) => {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      });
    });
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([tag]) => tag);
  }, [transactions]);

  const nowRef = useRef(new Date());
  const now = nowRef.current;

  // Calculate Active Interval Date Range
  const { intervalStart, intervalEnd, priorIntervalStart, priorIntervalEnd } =
    useMemo(() => {
      let start = startOfMonth(now);
      let end = endOfMonth(now);
      let pStart = startOfMonth(subMonths(now, 1));
      let pEnd = endOfMonth(subMonths(now, 1));

      if (period === "last_month") {
        start = startOfMonth(subMonths(now, 1));
        end = endOfMonth(subMonths(now, 1));
        pStart = startOfMonth(subMonths(now, 2));
        pEnd = endOfMonth(subMonths(now, 2));
      } else if (period === "this_year") {
        start = startOfYear(now);
        end = endOfYear(now);
        pStart = startOfYear(subMonths(now, 12));
        pEnd = endOfYear(subMonths(now, 12));
      } else if (period === "custom") {
        start = customRange.start
          ? parseISO(customRange.start)
          : startOfMonth(now);
        end = customRange.end
          ? endOfDay(parseISO(customRange.end))
          : endOfMonth(now);
        const dayDiff = Math.max(1, differenceInCalendarDays(end, start));
        pEnd = new Date(start.getTime() - 86400000);
        pStart = new Date(pEnd.getTime() - dayDiff * 86400000);
      }

      return {
        intervalStart: start,
        intervalEnd: end,
        priorIntervalStart: pStart,
        priorIntervalEnd: pEnd,
      };
    }, [period, customRange, now]);

  const reportChartResetKey = JSON.stringify([
    period,
    intervalStart.getTime(),
    intervalEnd.getTime(),
    selectedTags,
    excludedCategoryIds,
    excludedTags,
    excludedTransactionIds,
    categoryTab,
    trendCurrency,
    selectedCategoryFilter,
    displayCurrency,
  ]);

  // Filter current & prior period transactions (with tag support)
  const currentPeriodTx = useMemo(() => {
    return transactions.filter((tx) => {
      try {
        const txDate = parseISO(tx.transaction_date);
        const inInterval = isWithinInterval(txDate, {
          start: intervalStart,
          end: intervalEnd,
        });
        if (!inInterval) return false;
        if (selectedTags.length > 0) {
          const tagSet = new Set(selectedTags);
          const hasTag = buildTransactionTags(tx.description, tx.tags ?? []).some((tag) =>
            tagSet.has(tag),
          );
          if (!hasTag) return false;
        }
        return true;
      } catch {
        return false;
      }
    });
  }, [transactions, intervalStart, intervalEnd, selectedTags]);

  const priorPeriodTx = useMemo(() => {
    return transactions.filter((tx) => {
      try {
        const txDate = parseISO(tx.transaction_date);
        const inInterval = isWithinInterval(txDate, {
          start: priorIntervalStart,
          end: priorIntervalEnd,
        });
        if (!inInterval) return false;
        if (selectedTags.length > 0) {
          const tagSet = new Set(selectedTags);
          const hasTag = buildTransactionTags(tx.description, tx.tags ?? []).some((tag) =>
            tagSet.has(tag),
          );
          if (!hasTag) return false;
        }
        return true;
      } catch {
        return false;
      }
    });
  }, [transactions, priorIntervalStart, priorIntervalEnd, selectedTags]);

  // Dynamic Readable Period Labels for clean comparison (e.g., "Agu 2026" vs "Jul 2026" or "2026" vs "2025")
  const { currentPeriodLabel, priorPeriodLabel } = useMemo(() => {
    if (period === "this_year") {
      return {
        currentPeriodLabel: format(intervalStart, "yyyy"),
        priorPeriodLabel: format(priorIntervalStart, "yyyy"),
      };
    }
    if (period === "this_month" || period === "last_month") {
      return {
        currentPeriodLabel: format(intervalStart, "MMM yyyy", {
          locale: dateFnsLocale,
        }),
        priorPeriodLabel: format(priorIntervalStart, "MMM yyyy", {
          locale: dateFnsLocale,
        }),
      };
    }
    return {
      currentPeriodLabel: `${format(intervalStart, "d MMM", { locale: dateFnsLocale })} - ${format(intervalEnd, "d MMM", { locale: dateFnsLocale })}`,
      priorPeriodLabel: `${format(priorIntervalStart, "d MMM", { locale: dateFnsLocale })} - ${format(priorIntervalEnd, "d MMM", { locale: dateFnsLocale })}`,
    };
  }, [
    period,
    intervalStart,
    intervalEnd,
    priorIntervalStart,
    priorIntervalEnd,
    dateFnsLocale,
  ]);

  // Aggregate Current Period Totals Normalized to Display Currency
  // Helper to identify savings allocation / withdrawal transfers (not operational consumption)
  const isSavingsTransfer = (tx: {
    category?: { name?: string } | null;
    description?: string | null;
  }) => {
    const catName = (tx.category?.name || "").toLowerCase();
    const desc = tx.description || "";
    return (
      catName === "savings" ||
      catName === "tabungan" ||
      catName === "alokasi tabungan" ||
      desc.includes("[Ref:goal-") ||
      desc.startsWith("Alokasi Tabungan:") ||
      desc.startsWith("Penarikan Tabungan:")
    );
  };

  // Helper to identify if transaction is temporarily excluded from report calculations
  const isExcludedTx = useCallback(
    (tx: { id?: string; category_id?: string | null; description?: string | null; tags?: string[] | null }) => {
      const catId = tx.category_id || "uncategorized";
      if (excludedCategoryIds.includes(catId)) return true;
      if (tx.id && excludedTransactionIds.includes(tx.id)) return true;
      if (excludedTags.length > 0) {
        const txTags = buildTransactionTags(tx.description, tx.tags ?? []);
        if (txTags.some((tag) => excludedTags.includes(tag))) return true;
      }
      return false;
    },
    [excludedCategoryIds, excludedTransactionIds, excludedTags],
  );

  // Historical reports (8.7): do NOT use latest FX for historical aggregates.
  // Single-currency period: show native currency. Multi-currency: per-currency breakdown.
  const periodCurrencies = useMemo(() => {
    const set = new Set<string>();
    for (const tx of currentPeriodTx) {
      if (isSavingsTransfer(tx) || isExcludedTx(tx)) continue;
      set.add(tx.currency || tx.account?.currency || "IDR");
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [currentPeriodTx, isExcludedTx]);

  const isMultiCurrencyPeriod = periodCurrencies.length > 1;
  const reportCurrency = periodCurrencies[0] || displayCurrency;

  // Aggregate Current Period Totals - historical: native per currency (no latest FX conversion)
  const {
    totalIncome,
    totalExpense,
    netSavings,
    savingsRate,
    dailyBurnRate,
    elapsedDays,
    incomeByCurrency,
    expenseByCurrency,
  } = useMemo(() => {
    const incByCur: Record<string, number> = {};
    const expByCur: Record<string, number> = {};

    currentPeriodTx.forEach((tx) => {
      if (isSavingsTransfer(tx) || isExcludedTx(tx)) return;
      const cur = tx.currency || tx.account?.currency || "IDR";
      const amt = Number(tx.amount) || 0;
      if (tx.type === "income") incByCur[cur] = (incByCur[cur] || 0) + amt;
      else expByCur[cur] = (expByCur[cur] || 0) + amt;
    });

    const sum = (m: Record<string, number>) => Object.values(m).reduce((a, b) => a + b, 0);
    const inc = sum(incByCur);
    const exp = sum(expByCur);
    const net = inc - exp;
    const sRate = !isMultiCurrencyPeriod && inc > 0 ? ((inc - exp) / inc) * 100 : !isMultiCurrencyPeriod && exp > 0 ? -100 : 0;
    const nowDate = new Date();
    const effectiveEnd = intervalEnd > nowDate ? nowDate : intervalEnd;
    const days = Math.max(1, differenceInCalendarDays(effectiveEnd, intervalStart) + 1);
    const burnRate = exp / days;
    const scalarCurrency = periodCurrencies[0] || displayCurrency;

    // Keep these scalars (DO NOT remove): totalIncome/totalExpense/netSavings/dailyBurnRate
    // are `sum()` across currencies, rounded via `roundMoney(inc, scalarCurrency)`.
    // Multi-currency correctness: NEVER render these scalar sums in multi-currency display.
    // Every user-facing render/comparison must be guarded by `!isMultiCurrencyPeriod`;
    // in multi-currency periods use per-currency breakdowns (incomeByCurrency/
    // expenseByCurrency/kpiNetByCurrency/…) instead — no cross-currency sum, no silent 0.
    return {
      totalIncome: roundMoney(inc, scalarCurrency),
      totalExpense: roundMoney(exp, scalarCurrency),
      netSavings: roundMoney(net, scalarCurrency),
      savingsRate: sRate,
      dailyBurnRate: roundMoney(burnRate, scalarCurrency),
      elapsedDays: days,
      incomeByCurrency: incByCur,
      expenseByCurrency: expByCur,
    };
  }, [
    currentPeriodTx,
    displayCurrency,
    intervalStart,
    intervalEnd,
    isExcludedTx,
    isMultiCurrencyPeriod,
    periodCurrencies,
  ]);

  // Single-currency display strings from scalar totals — render ONLY when !isMultiCurrencyPeriod.
  const kpiIncomeDisplay = maskCurrency(formatCurrency(totalIncome, reportCurrency), isPrivate);
  const kpiExpenseDisplay = maskCurrency(formatCurrency(totalExpense, reportCurrency), isPrivate);
  const kpiNetByCurrency = useMemo(() => {
    const out: Record<string, number> = {};
    for (const [c, v] of Object.entries(incomeByCurrency)) out[c] = (out[c] || 0) + v;
    for (const [c, v] of Object.entries(expenseByCurrency)) out[c] = (out[c] || 0) - v;
    return out;
  }, [incomeByCurrency, expenseByCurrency]);
  const kpiNetDisplay = maskCurrency(formatCurrency(netSavings, reportCurrency), isPrivate);
  const kpiBurnDisplay = maskCurrency(formatCurrency(dailyBurnRate, reportCurrency), isPrivate);

  // Aggregate Prior Period Totals - same native/per-currency principle (8.7)
  const {
    priorTotalIncome,
    priorTotalExpense,
    priorNetSavings,
    priorSavingsRate,
    priorIncomeByCurrency,
    priorExpenseByCurrency,
  } = useMemo(() => {
    const incByCur: Record<string, number> = {};
    const expByCur: Record<string, number> = {};

    priorPeriodTx.forEach((tx) => {
      if (isSavingsTransfer(tx) || isExcludedTx(tx)) return;
      const cur = tx.currency || tx.account?.currency || "IDR";
      const amt = Number(tx.amount) || 0;
      if (tx.type === "income") incByCur[cur] = (incByCur[cur] || 0) + amt;
      else expByCur[cur] = (expByCur[cur] || 0) + amt;
    });

    const sum = (m: Record<string, number>) => Object.values(m).reduce((a, b) => a + b, 0);
    const inc = sum(incByCur);
    const exp = sum(expByCur);
    const net = inc - exp;
    const priorCurrencies = Array.from(new Set([...Object.keys(incByCur), ...Object.keys(expByCur)]));
    const priorSingle = priorCurrencies.length <= 1;
    const sRate = priorSingle && inc > 0 ? ((inc - exp) / inc) * 100 : priorSingle && exp > 0 ? -100 : 0;
    const scalarCurrency = priorCurrencies[0] || reportCurrency;

    return {
      priorTotalIncome: roundMoney(inc, scalarCurrency),
      priorTotalExpense: roundMoney(exp, scalarCurrency),
      priorNetSavings: roundMoney(net, scalarCurrency),
      priorSavingsRate: sRate,
      priorIncomeByCurrency: incByCur,
      priorExpenseByCurrency: expByCur,
    };
  }, [priorPeriodTx, reportCurrency, isExcludedTx]);

  const priorPeriodCurrencies = Array.from(
    new Set([...Object.keys(priorIncomeByCurrency), ...Object.keys(priorExpenseByCurrency)]),
  ).sort((a, b) => a.localeCompare(b));
  const canComparePeriodsByCurrency =
    periodCurrencies.length === priorPeriodCurrencies.length &&
    periodCurrencies.length <= 1 &&
    (periodCurrencies.length === 0 ||
      periodCurrencies[0] === priorPeriodCurrencies[0]);
  const needsCurrencyBreakdownForComparison =
    isMultiCurrencyPeriod || !canComparePeriodsByCurrency;
  const priorReportCurrency = priorPeriodCurrencies[0] || reportCurrency;

  const expenseGrowthPct = useMemo(() => {
    if (!canComparePeriodsByCurrency) return null;
    if (priorTotalExpense === 0) return totalExpense > 0 ? 100 : 0;
    return ((totalExpense - priorTotalExpense) / priorTotalExpense) * 100;
  }, [totalExpense, priorTotalExpense, canComparePeriodsByCurrency]);

  const incomeGrowthPct = useMemo(() => {
    if (!canComparePeriodsByCurrency) return null;
    if (priorTotalIncome === 0) return totalIncome > 0 ? 100 : 0;
    return ((totalIncome - priorTotalIncome) / priorTotalIncome) * 100;
  }, [totalIncome, priorTotalIncome, canComparePeriodsByCurrency]);

  // Expense Categories Breakdown (8.7: historical, no latest FX mixing)
  const allExpenseCategories = useMemo(() => {
    const map = new Map<
      string,
      { id: string; category: Category | null; total: number; count: number; totalByCurrency: Record<string, number> }
    >();
    currentPeriodTx.forEach((tx) => {
      if (
        tx.type === "expense" &&
        !isSavingsTransfer(tx) &&
        !isExcludedTx(tx)
      ) {
        const catId = tx.category_id || "uncategorized";
        const existing = map.get(catId) || {
          id: catId,
          category: tx.category || null,
          total: 0,
          count: 0,
          totalByCurrency: {},
        };
        const txCur = tx.currency || tx.account?.currency || "IDR";
        const amt = Number(tx.amount) || 0;
        existing.totalByCurrency[txCur] = (existing.totalByCurrency[txCur] || 0) + amt;
        existing.total += amt; // single-currency native sum; ignored for multi-currency display
        existing.count += 1;
        map.set(catId, existing);
      }
    });

    const sortKey = (item: { totalByCurrency: Record<string, number>; total: number; count: number }) => {
      if (!isMultiCurrencyPeriod) return item.total;
      return item.count;
    };
    const list = Array.from(map.values()).sort((a, b) => sortKey(b) - sortKey(a) || b.count - a.count);
    const totalCount = list.reduce((s, i) => s + i.count, 0);
    return list.map((item, index) => ({
      ...item,
      color: DONUT_COLORS[index % DONUT_COLORS.length],
      percentage: !isMultiCurrencyPeriod && totalExpense > 0
        ? (item.total / totalExpense) * 100
        : isMultiCurrencyPeriod && totalCount > 0 ? (item.count / totalCount) * 100 : 0,
    }));
  }, [
    currentPeriodTx,
    totalExpense,
    isExcludedTx,
    isMultiCurrencyPeriod,
  ]);

  // Income Categories Breakdown (8.7: historical, no latest FX mixing)
  const allIncomeCategories = useMemo(() => {
    const map = new Map<
      string,
      { id: string; category: Category | null; total: number; count: number; totalByCurrency: Record<string, number> }
    >();
    currentPeriodTx.forEach((tx) => {
      if (tx.type === "income" && !isSavingsTransfer(tx) && !isExcludedTx(tx)) {
        const catId = tx.category_id || "uncategorized";
        const existing = map.get(catId) || {
          id: catId,
          category: tx.category || null,
          total: 0,
          count: 0,
          totalByCurrency: {},
        };
        const txCur = tx.currency || tx.account?.currency || "IDR";
        const amt = Number(tx.amount) || 0;
        existing.totalByCurrency[txCur] = (existing.totalByCurrency[txCur] || 0) + amt;
        existing.total += amt;
        existing.count += 1;
        map.set(catId, existing);
      }
    });

    const sortKey = (item: { totalByCurrency: Record<string, number>; total: number; count: number }) => {
      if (!isMultiCurrencyPeriod) return item.total;
      return item.count;
    };
    const list = Array.from(map.values()).sort((a, b) => sortKey(b) - sortKey(a) || b.count - a.count);
    const totalCount = list.reduce((s, i) => s + i.count, 0);
    return list.map((item, index) => ({
      ...item,
      color: DONUT_COLORS[index % DONUT_COLORS.length],
      percentage: !isMultiCurrencyPeriod && totalIncome > 0
        ? (item.total / totalIncome) * 100
        : isMultiCurrencyPeriod && totalCount > 0 ? (item.count / totalCount) * 100 : 0,
    }));
  }, [
    currentPeriodTx,
    totalIncome,
    isExcludedTx,
    isMultiCurrencyPeriod,
  ]);

  // Active Category Breakdown for interactive Donut / List
  const categoryBreakdown = useMemo(() => {
    return categoryTab === "expense"
      ? allExpenseCategories
      : allIncomeCategories;
  }, [categoryTab, allExpenseCategories, allIncomeCategories]);

  // Raw Category Breakdown for Bottom Sheet Category Exclude Modal (unfiltered by exclusion)
  const rawCategorySummary = useMemo(() => {
    const expenseMap = new Map<
      string,
      {
        id: string;
        name: string;
        category: Category | null;
        total: number;
        count: number;
        totalByCurrency: Record<string, number>;
      }
    >();
    const incomeMap = new Map<
      string,
      {
        id: string;
        name: string;
        category: Category | null;
        total: number;
        count: number;
        totalByCurrency: Record<string, number>;
      }
    >();

    currentPeriodTx.forEach((tx) => {
      if (isSavingsTransfer(tx)) return;
      const catId = tx.category_id || "uncategorized";
      const catName = tx.category?.name || t.reports.uncategorized;

      const txCur = tx.currency || tx.account?.currency || "IDR";
      const amt = Number(tx.amount) || 0;

      const targetMap = tx.type === "expense" ? expenseMap : incomeMap;
      const existing = targetMap.get(catId) || {
        id: catId,
        name: catName,
        category: tx.category || null,
        total: 0,
        count: 0,
        totalByCurrency: {},
      };
      existing.totalByCurrency[txCur] = (existing.totalByCurrency[txCur] || 0) + amt;
      existing.total += amt;
      existing.count += 1;
      targetMap.set(catId, existing);
    });

    const sortKey = (item: { totalByCurrency: Record<string, number>; total: number; count: number }) => {
      if (!isMultiCurrencyPeriod) return item.total;
      return item.count;
    };
    return {
      expense: Array.from(expenseMap.values()).sort((a, b) => sortKey(b) - sortKey(a) || b.count - a.count),
      income: Array.from(incomeMap.values()).sort((a, b) => sortKey(b) - sortKey(a) || b.count - a.count),
    };
  }, [currentPeriodTx, t.reports.uncategorized, isMultiCurrencyPeriod]);

  // Aggregate Excluded Totals and Meta Info for Banners and Quick Insights
  const {
    totalExcludedExpense,
    totalExcludedIncome,
    excludedExpenseByCurrency,
    excludedIncomeByCurrency,
    excludedCategoryNames,
    excludedTagNames,
    excludedTxCount,
  } = useMemo(() => {
    let expSum = 0;
    let incSum = 0;
    const expByCur: Record<string, number> = {};
    const incByCur: Record<string, number> = {};
    const catNames: string[] = [];
    const excludedTxIdsSet = new Set(excludedTransactionIds);

    currentPeriodTx.forEach((tx) => {
      if (isSavingsTransfer(tx)) return;
      if (!isExcludedTx(tx)) return;
      const txCur = tx.currency || tx.account?.currency || "IDR";
      const amt = Number(tx.amount) || 0;
      if (tx.type === "expense") {
        expSum += amt;
        expByCur[txCur] = (expByCur[txCur] || 0) + amt;
      } else {
        incSum += amt;
        incByCur[txCur] = (incByCur[txCur] || 0) + amt;
      }

      const catId = tx.category_id || "uncategorized";
      if (excludedCategoryIds.includes(catId)) {
        const name = tx.category?.name || t.reports.uncategorized;
        if (!catNames.includes(name)) catNames.push(name);
      }
    });

    excludedCategoryIds.forEach((id) => {
      if (id === "uncategorized") {
        const name = t.reports.uncategorized;
        if (!catNames.includes(name)) catNames.push(name);
      } else {
        const found = categories.find((c) => c.id === id);
        if (found && !catNames.includes(found.name)) catNames.push(found.name);
      }
    });

    const excludedTxCountInPeriod = currentPeriodTx.filter(
      (tx) => !isSavingsTransfer(tx) && tx.id && excludedTxIdsSet.has(tx.id) && isExcludedTx(tx),
    ).length;

    return {
      totalExcludedExpense: expSum,
      totalExcludedIncome: incSum,
      excludedExpenseByCurrency: expByCur,
      excludedIncomeByCurrency: incByCur,
      excludedCategoryNames: catNames,
      excludedTagNames: excludedTags,
      excludedTxCount: excludedTxCountInPeriod,
    };
  }, [
    currentPeriodTx,
    excludedCategoryIds,
    excludedTags,
    excludedTransactionIds,
    categories,
    isExcludedTx,
    t.reports.uncategorized,
  ]);

  const filteredSheetCategories = useMemo(() => {
    const list =
      sheetCategoryType === "expense"
        ? rawCategorySummary.expense
        : rawCategorySummary.income;
    if (!categorySearchQuery.trim()) return list;
    const q = categorySearchQuery.toLowerCase();
    return list.filter((item) => item.name.toLowerCase().includes(q));
  }, [sheetCategoryType, rawCategorySummary, categorySearchQuery]);

  const filteredSheetTags = useMemo(() => {
    if (!tagSearchQuery.trim()) return availableTags;
    const q = tagSearchQuery.toLowerCase();
    return availableTags.filter((tag) => tag.toLowerCase().includes(q));
  }, [availableTags, tagSearchQuery]);

  const filteredSheetTransactions = useMemo(() => {
    const base = currentPeriodTx.filter((tx) => !isSavingsTransfer(tx));
    if (!txSearchQuery.trim()) return base.slice(0, 80);
    const q = txSearchQuery.toLowerCase();
    return base
      .filter((tx) => {
        const desc = getCleanDescription(tx.description) || tx.category?.name || "";
        return desc.toLowerCase().includes(q) || (tx.id || "").toLowerCase().includes(q);
      })
      .slice(0, 80);
  }, [currentPeriodTx, txSearchQuery]);

  const toggleExcludeCategory = (catId: string) => {
    setExcludedCategoryIds((prev) =>
      prev.includes(catId) ? prev.filter((id) => id !== catId) : [...prev, catId],
    );
    if (selectedCategoryFilter === catId) {
      setSelectedCategoryFilter(null);
    }
  };

  const toggleExcludeTag = (tag: string) => {
    setExcludedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  };

  const toggleExcludeTransaction = (txId: string) => {
    setExcludedTransactionIds((prev) =>
      prev.includes(txId) ? prev.filter((id) => id !== txId) : [...prev, txId],
    );
  };

  const clearAllExclusions = () => {
    setExcludedCategoryIds([]);
    setExcludedTags([]);
    setExcludedTransactionIds([]);
  };

  const totalExclusionCount =
    excludedCategoryIds.length + excludedTags.length + excludedTransactionIds.length;

  // Account Breakdown Aggregation
  const accountBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { account: Account | null; total: number; count: number; totalByCurrency: Record<string, number> }
    >();

    currentPeriodTx.forEach((tx) => {
      if (
        tx.type === "expense" &&
        !isSavingsTransfer(tx) &&
        !isExcludedTx(tx)
      ) {
        const accId = tx.account_id || "unknown";
        const existing = map.get(accId) || {
          account: tx.account || null,
          total: 0,
          count: 0,
          totalByCurrency: {},
        };
        const txCur = tx.currency || tx.account?.currency || "IDR";
        const amt = Number(tx.amount) || 0;
        existing.totalByCurrency[txCur] = (existing.totalByCurrency[txCur] || 0) + amt;
        existing.total += amt;
        existing.count += 1;
        map.set(accId, existing);
      }
    });

    const sortKey = (item: { totalByCurrency: Record<string, number>; total: number; count: number }) => {
      if (!isMultiCurrencyPeriod) return item.total;
      return item.count;
    };
    const list = Array.from(map.values()).sort((a, b) => sortKey(b) - sortKey(a) || b.count - a.count);
    const totalCount = list.reduce((s, i) => s + i.count, 0);
    return list.map((item) => ({
      ...item,
      percentage: !isMultiCurrencyPeriod && totalExpense > 0
        ? (item.total / totalExpense) * 100
        : isMultiCurrencyPeriod && totalCount > 0 ? (item.count / totalCount) * 100 : 0,
    }));
  }, [
    currentPeriodTx,
    totalExpense,
    isExcludedTx,
    isMultiCurrencyPeriod,
  ]);

  // Filtered Transactions (By Selected Category from Donut)
  const displayedCategoryTransactions = useMemo(() => {
    if (
      !selectedCategoryFilter ||
      excludedCategoryIds.includes(selectedCategoryFilter)
    )
      return [];
    return currentPeriodTx
      .filter(
        (tx) =>
          (tx.category_id || "uncategorized") === selectedCategoryFilter &&
          tx.type === categoryTab &&
          !isExcludedTx(tx),
      )
      .sort((a, b) => b.transaction_date.localeCompare(a.transaction_date));
  }, [
    currentPeriodTx,
    selectedCategoryFilter,
    categoryTab,
    isExcludedTx,
    excludedCategoryIds,
  ]);

  // Rank top expenses only within each native currency; never compare unlike units.
  const topExpensesByCurrency = useMemo(() => {
    const grouped = new Map<string, typeof currentPeriodTx>();
    for (const tx of currentPeriodTx) {
      if (tx.type !== "expense" || isSavingsTransfer(tx) || isExcludedTx(tx)) continue;
      const currency = tx.currency || tx.account?.currency || "IDR";
      const group = grouped.get(currency) || [];
      group.push(tx);
      grouped.set(currency, group);
    }
    return Array.from(grouped, ([currency, expenses]) => ({
      currency,
      expenses: expenses
        .sort((a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0))
        .slice(0, 10),
    })).sort((a, b) =>
      a.currency === displayCurrency ? -1 : b.currency === displayCurrency ? 1 : a.currency.localeCompare(b.currency),
    );
  }, [currentPeriodTx, isExcludedTx, displayCurrency]);
  const topExpenses = useMemo(
    () => topExpensesByCurrency.flatMap((group) => group.expenses),
    [topExpensesByCurrency],
  );

  // Timeline Trajectory — per-currency, no latest-FX mixing for historical txs (8.7).
  type TimelinePoint = { label: string; income: number; expense: number };
  type TimelineBucket = { start: Date; end: Date; label: string };

  const timelineBuckets = useMemo<TimelineBucket[]>(() => {
    if (period === "this_year") {
      const months = eachMonthOfInterval({ start: intervalStart, end: intervalEnd });
      return months.map((m) => ({
        start: startOfMonth(m),
        end: endOfMonth(m),
        label: format(m, "MMM", { locale: dateFnsLocale }),
      }));
    }
    const allDays = eachDayOfInterval({ start: intervalStart, end: intervalEnd });
    const maxGroups = 8;
    const step =
      period === "this_month" || period === "last_month"
        ? 7
        : Math.max(1, Math.ceil(allDays.length / maxGroups));
    const buckets: TimelineBucket[] = [];
    for (let i = 0; i < allDays.length; i += step) {
      const chunkDays = allDays.slice(i, i + step);
      const cStart = chunkDays[0];
      const cEnd = chunkDays[chunkDays.length - 1];
      const isSameMonth =
        cStart.getMonth() === cEnd.getMonth() &&
        cStart.getFullYear() === cEnd.getFullYear();
      const labelText =
        chunkDays.length > 1
          ? isSameMonth
            ? `${format(cStart, "d")}-${format(cEnd, "d MMM", { locale: dateFnsLocale })}`
            : `${format(cStart, "d MMM", { locale: dateFnsLocale })}-${format(cEnd, "d MMM", { locale: dateFnsLocale })}`
          : format(cStart, "d MMM", { locale: dateFnsLocale });
      buckets.push({ start: cStart, end: cEnd, label: labelText });
    }
    return buckets;
  }, [period, intervalStart, intervalEnd, dateFnsLocale]);

  // Every currency present in the period gets its own series; amounts stay native per currency.
  const timelineCurrencies = useMemo(
    () => (periodCurrencies.length > 0 ? periodCurrencies : [reportCurrency]),
    [periodCurrencies, reportCurrency],
  );

  const timelineDataByCurrency = useMemo(() => {
    const out: Record<string, TimelinePoint[]> = {};
    for (const cur of timelineCurrencies) {
      out[cur] = timelineBuckets.map((b) => {
        let inc = 0;
        let exp = 0;
        currentPeriodTx.forEach((tx) => {
          if (isSavingsTransfer(tx) || isExcludedTx(tx)) return;
          const txCur = tx.currency || tx.account?.currency || "IDR";
          if (txCur !== cur) return;
          const tDate = parseISO(tx.transaction_date);
          if (isWithinInterval(tDate, { start: b.start, end: b.end })) {
            const val = Number(tx.amount) || 0;
            if (tx.type === "income") inc += val;
            else exp += val;
          }
        });
        return { label: b.label, income: inc, expense: exp };
      });
    }
    return out;
  }, [timelineCurrencies, timelineBuckets, currentPeriodTx, isExcludedTx]);

  // Single-currency period keeps the existing two-series chart on `reportCurrency`.
  const timelineData = timelineDataByCurrency[reportCurrency] ?? [];
  const selectedTrendCurrency = useMemo(() => {
    if (trendCurrency && timelineCurrencies.includes(trendCurrency)) return trendCurrency;
    if (timelineCurrencies.includes(displayCurrency)) return displayCurrency;
    if (timelineCurrencies.includes(reportCurrency)) return reportCurrency;
    return timelineCurrencies[0] || reportCurrency;
  }, [trendCurrency, timelineCurrencies, displayCurrency, reportCurrency]);

  const donutData = categoryBreakdown.filter((category) => category.percentage > 0);

  // Export CSV
  const handleExportCSV = () => {
    const headers = [
      t.reports.csvDate,
      t.reports.csvType,
      t.reports.csvCategory,
      t.reports.csvAccount,
      t.reports.csvAmount,
      t.reports.csvCurrency,
      t.reports.csvNormalizedAmount,
      t.reports.csvDisplayCurrency,
      t.reports.csvTags,
      t.reports.csvDescription,
    ];
    const rows = currentPeriodTx
      .filter((tx) => !isExcludedTx(tx))
      .map((tx) => [
        format(parseISO(tx.transaction_date), "yyyy-MM-dd HH:mm"),
        tx.type,
        tx.category?.name || t.reports.uncategorized,
        tx.account?.name || t.reports.unknown,
        tx.amount,
        tx.currency || tx.account?.currency || "IDR",
        (isMultiCurrencyPeriod ? tx.amount : (convertAmountSafe(tx.amount, tx.currency || tx.account?.currency || "IDR", reportCurrency, rates) ?? "")),
        (isMultiCurrencyPeriod ? (tx.currency || tx.account?.currency || "IDR") : reportCurrency),
        `"${buildTransactionTags(tx.description, tx.tags ?? []).join("; ")}"`,
        `"${(getCleanDescription(tx.description) || tx.category?.name || "").replace(/"/g, '""')}"`,
      ]);

    const csvContent = [
      headers.join(","),
      ...rows.map((r) => r.join(",")),
    ].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute(
      "download",
      `Pocketly-Report-${format(intervalStart, "yyyyMMdd")}-${format(intervalEnd, "yyyyMMdd")}.csv`,
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Smart Financial Insights & Highlights Heuristics
  const smartInsights = useMemo(() => {
    interface SmartInsightItem extends ReportPrintInsight {
      id: string;
      type: "positive" | "warning" | "danger" | "highlight" | "neutral";
      icon: React.ReactNode;
      title: string;
      badge: string;
      description: string;
      containerClassName: string;
      iconBoxClassName: string;
      badgeClassName: string;
    }

    const insights: SmartInsightItem[] = [];

    const getStyles = () => ({
      containerClassName:
        "glass-soft",
      iconBoxClassName:
        "glass-soft text-foreground",
      badgeClassName:
        "glass-soft text-foreground",
    });

    // 8.7: Multi-currency historical periods must not be mixed with latest FX.
    // Skip scalar-based insights to avoid misleading cross-currency comparisons.
    if (isMultiCurrencyPeriod || !canComparePeriodsByCurrency) {
      return insights;
    }

    // 1. Savings Rate / Buffer Health Evaluation
    if (totalIncome > 0 || totalExpense > 0) {
      if (savingsRate >= 30) {
        insights.push({
          id: "savings-health-positive",
          type: "positive",
          icon: <CheckCircle2 className="w-3.5 h-3.5" />,
          title: t.reports.insightSavingsRateHealthTitle,
          badge: t.reports.savingsRateHealthy,
          description: t.reports.insightSavingsRateHealthyDesc.replace(
            "{rate}",
            savingsRate.toFixed(1)
          ),
          ...getStyles(),
        });
      } else if (savingsRate < 0 && totalExpense > 0) {
        insights.push({
          id: "savings-health-deficit",
          type: "danger",
          icon: <AlertTriangle className="w-3.5 h-3.5" />,
          title: t.reports.insightSavingsRateHealthTitle,
          badge: t.reports.savingsRateDeficit,
          description: t.reports.insightSavingsRateDeficitDesc.replace(
            "{amount}",
            maskCurrency(
              formatCurrency(Math.abs(netSavings), reportCurrency),
              isPrivate
            )
          ),
          ...getStyles(),
        });
      } else if (savingsRate >= 0 && savingsRate < 20 && totalIncome > 0) {
        insights.push({
          id: "savings-health-warning",
          type: "warning",
          icon: <AlertTriangle className="w-3.5 h-3.5" />,
          title: t.reports.insightSavingsRateHealthTitle,
          badge: t.reports.savingsRateWarning,
          description: t.reports.insightSavingsRateWarningDesc.replace(
            "{rate}",
            savingsRate.toFixed(1)
          ),
          ...getStyles(),
        });
      }
    }

    // 2. Category Outflow Surge / Spike vs Prior Period
    const priorExpenseMap = new Map<string, number>();
    priorPeriodTx.forEach((tx) => {
      if (tx.type === "expense" && !isSavingsTransfer(tx) && !isExcludedTx(tx)) {
        const catId = tx.category_id || "uncategorized";
        const val = Number(tx.amount) || 0;
        priorExpenseMap.set(catId, (priorExpenseMap.get(catId) || 0) + val);
      }
    });

    const categorySpikes: {
      name: string;
      growth: number;
      diff: number;
    }[] = [];

    allExpenseCategories.forEach((cat) => {
      const priorVal = priorExpenseMap.get(cat.id) || 0;
      if (cat.total > priorVal) {
        const diff = cat.total - priorVal;
        const isNewCategory = priorVal === 0;
        const growth = isNewCategory || priorVal === 0 ? 100 : ((cat.total - priorVal) / priorVal) * 100;
        if ((isNewCategory ? diff >= totalExpense * 0.1 : growth >= 25 && diff >= totalExpense * 0.05)) {
          categorySpikes.push({
            name: cat.category?.name || t.reports.uncategorized,
            growth,
            diff,
          });
        }
      }
    });

    if (categorySpikes.length > 0) {
      categorySpikes.sort((a, b) => b.diff - a.diff);
      categorySpikes.slice(0, 2).forEach((spike, idx) => {
        insights.push({
          id: `category-spike-${idx}`,
          type: "warning",
          icon: <TrendingUp className="w-3.5 h-3.5" />,
          title: t.reports.insightSpikeTitle,
          badge: `+${spike.growth.toFixed(0)}%`,
          description: t.reports.insightSpikeDesc
            .replace("{category}", spike.name)
            .replace("{growth}", spike.growth.toFixed(1))
            .replace(
              "{diff}",
              maskCurrency(
                formatCurrency(spike.diff, reportCurrency),
                isPrivate
              )
            ),
          ...getStyles(),
        });
      });
    }

    // 3. Dominant Expense Category (>35% of total outflow)
    if (allExpenseCategories.length > 0 && totalExpense > 0) {
      const topCat = allExpenseCategories[0];
      if (topCat.percentage >= 35) {
        insights.push({
          id: "dominant-category",
          type: "highlight",
          icon: <PieChartIcon className="w-3.5 h-3.5" />,
          title: t.reports.insightDominantCategoryTitle,
          badge: `${topCat.percentage.toFixed(0)}% Total`,
          description: t.reports.insightDominantCategoryDesc
            .replace(
              "{category}",
              topCat.category?.name || t.reports.uncategorized
            )
            .replace("{pct}", topCat.percentage.toFixed(1))
            .replace(
              "{amount}",
              maskCurrency(
                formatCurrency(topCat.total, reportCurrency),
                isPrivate
              )
            ),
          ...getStyles(),
        });
      }
    }

    // 4. Weekend vs Weekday Spending Pattern
    const daysInInterval = eachDayOfInterval({
      start: intervalStart,
      end: intervalEnd,
    });
    let weekendDaysCount = 0;
    let weekdayDaysCount = 0;
    daysInInterval.forEach((d) => {
      if (isWeekend(d)) weekendDaysCount++;
      else weekdayDaysCount++;
    });

    if (weekendDaysCount >= 2 && weekdayDaysCount >= 3 && totalExpense > 0) {
      let weekendExpense = 0;
      let weekdayExpense = 0;

      currentPeriodTx.forEach((tx) => {
        if (
          tx.type === "expense" &&
          !isSavingsTransfer(tx) &&
          !isExcludedTx(tx)
        ) {
          const d = parseISO(tx.transaction_date);
          const val = Number(tx.amount) || 0;
          if (isWeekend(d)) {
            weekendExpense += val;
          } else {
            weekdayExpense += val;
          }
        }
      });

      const avgWeekend = weekendExpense / weekendDaysCount;
      const avgWeekday = weekdayExpense / weekdayDaysCount;

      if (avgWeekday > 0 && avgWeekend > 0) {
        const multiplier = avgWeekend / avgWeekday;
        if (multiplier >= 1.5 && weekendExpense >= totalExpense * 0.25) {
          insights.push({
            id: "weekend-spending-pattern",
            type: "warning",
            icon: <Calendar className="w-3.5 h-3.5" />,
            title: t.reports.insightWeekendTitle,
            badge: t.reports.insightWeekendBadge.replace(
              "{multiplier}",
              multiplier.toFixed(1)
            ),
            description: t.reports.insightWeekendDesc.replace(
              "{multiplier}",
              multiplier.toFixed(1)
            ),
            ...getStyles(),
          });
        }
      }
    }

    // 5. Daily Burn Rate Trend vs Prior Period
    const priorDays = Math.max(
      1,
      differenceInCalendarDays(priorIntervalEnd, priorIntervalStart) + 1
    );
    const priorBurnRate = priorTotalExpense / priorDays;

    if (priorBurnRate > 0 && dailyBurnRate > 0) {
      const burnDiff = dailyBurnRate - priorBurnRate;
      const burnPct = (burnDiff / priorBurnRate) * 100;

      if (burnPct <= -10) {
        insights.push({
          id: "burn-rate-improvement",
          type: "positive",
          icon: <CheckCircle2 className="w-3.5 h-3.5" />,
          title: t.reports.insightBurnRateImprovementTitle,
          badge: `${burnPct.toFixed(0)}% ${t.reports.perDay}`,
          description: t.reports.insightBurnRateImprovementDesc
            .replace(
              "{amount}",
              maskCurrency(
                formatCurrency(Math.abs(burnDiff), reportCurrency),
                isPrivate
              )
            )
            .replace("{pct}", Math.abs(burnPct).toFixed(1)),
          ...getStyles(),
        });
      } else if (burnPct >= 20 && Math.abs(burnDiff) >= 10000) {
        insights.push({
          id: "burn-rate-spike",
          type: "warning",
          icon: <TrendingUp className="w-3.5 h-3.5" />,
          title: t.reports.insightBurnRateSpikeTitle,
          badge: `+${burnPct.toFixed(0)}% ${t.reports.perDay}`,
          description: t.reports.insightBurnRateSpikeDesc
            .replace(
              "{amount}",
              maskCurrency(
                formatCurrency(Math.abs(burnDiff), reportCurrency),
                isPrivate
              )
            )
            .replace("{pct}", burnPct.toFixed(1)),
          ...getStyles(),
        });
      }
    }

    // 6. Single Big Ticket Outflow Event
    if (topExpenses.length > 0 && totalExpense > 0) {
      const topTx = topExpenses[0];
      const topExpenseAmount = Number(topTx.amount) || 0;
      if (topExpenseAmount > 0) {
        const bigTicketPct = (topExpenseAmount / totalExpense) * 100;
        if (bigTicketPct >= 28 && topExpenses.length > 1) {
          const cleanDesc =
            getCleanDescription(topTx.description) ||
            topTx.category?.name ||
            t.common.custom;
          insights.push({
            id: "big-ticket-outflow",
            type: "highlight",
            icon: <Wallet className="w-3.5 h-3.5" />,
            title: t.reports.insightBigTicketTitle,
            badge: `${bigTicketPct.toFixed(0)}% Total`,
            description: t.reports.insightBigTicketDesc
              .replace("{desc}", cleanDesc)
              .replace(
                "{amount}",
                maskCurrency(
                  formatCurrency(topExpenseAmount, reportCurrency),
                  isPrivate
                )
              )
              .replace("{pct}", bigTicketPct.toFixed(1)),
            ...getStyles(),
          });
        }
      }
    }

    // 7. No-Spend Days Discipline
    const effectiveEnd = intervalEnd > now ? now : intervalEnd;
    if (intervalStart <= effectiveEnd) {
      const elapsedDaysInterval = eachDayOfInterval({
        start: intervalStart,
        end: effectiveEnd,
      });
      if (elapsedDaysInterval.length >= 7) {
        const daysWithExpense = new Set<string>();
        currentPeriodTx.forEach((tx) => {
          if (
            tx.type === "expense" &&
            !isSavingsTransfer(tx) &&
            !isExcludedTx(tx)
          ) {
            daysWithExpense.add(
              format(parseISO(tx.transaction_date), "yyyy-MM-dd")
            );
          }
        });

        let noSpendCount = 0;
        elapsedDaysInterval.forEach((d) => {
          const formatted = format(d, "yyyy-MM-dd");
          if (!daysWithExpense.has(formatted)) {
            noSpendCount++;
          }
        });

        if (noSpendCount >= 3) {
          insights.push({
            id: "no-spend-days",
            type: "positive",
            icon: <Calendar className="w-3.5 h-3.5" />,
            title: t.reports.insightNoSpendDaysTitle,
            badge: t.reports.insightNoSpendBadge.replace(
              "{count}",
              String(noSpendCount)
            ),
            description: t.reports.insightNoSpendDaysDesc.replace(
              "{count}",
              String(noSpendCount)
            ),
            ...getStyles(),
          });
        }
      }
    }

    // Fallback if no specific condition met, provide a balanced summary if there are transactions
    if (insights.length === 0 && (totalIncome > 0 || totalExpense > 0)) {
      insights.push({
        id: "balanced-insight",
        type: "neutral",
        icon: <CheckCircle2 className="w-3.5 h-3.5" />,
        title: t.reports.insightBalancedTitle,
        badge: t.reports.activePeriod,
        description: t.reports.insightBalancedDesc,
        ...getStyles(),
      });
    }

    return insights;
  }, [
    totalIncome,
    totalExpense,
    netSavings,
    savingsRate,
    dailyBurnRate,
    priorTotalExpense,
    priorIntervalStart,
    priorIntervalEnd,
    allExpenseCategories,
    priorPeriodTx,
    currentPeriodTx,
    isPrivate,
    intervalStart,
    intervalEnd,
    topExpenses,
    now,
    t,
    isExcludedTx,
    reportCurrency,
    isMultiCurrencyPeriod,
    canComparePeriodsByCurrency,
  ]);

  // PDF beneran via jsPDF + autoTable (dari data, bukan screenshot DOM)
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const handlePrint = async () => {
    setIsGeneratingPdf(true);
    try {
      const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
        import("jspdf"),
        import("jspdf-autotable"),
      ]);
      const doc = new jsPDF({ unit: "mm", format: "a4" });
      const pageWidth = doc.internal.pageSize.getWidth();
      const margin = 14;
      const textWidth = pageWidth - margin * 2;
      const fmtAmt = (n: number, cur = reportCurrency) => formatCurrency(n, cur);
      const fmtPerCurrencyPlain = (byCurrency: Record<string, number>, opts?: { showSign?: boolean }) => {
        const entries = Object.entries(byCurrency).filter(([, v]) => Math.abs(v) > 0.000001)
          .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]) || a[0].localeCompare(b[0]));
        if (entries.length === 0) return fmtAmt(0, reportCurrency);
        return entries.map(([cur, val]) => `${opts?.showSign && val > 0 ? "+" : ""}${fmtAmt(val, cur)}`).join(" + ");
      };
      const fmtMaybePerCurrency = (byCurrency: Record<string, number>, scalar: number, opts?: { showSign?: boolean; prefix?: string }) => {
        if (needsCurrencyBreakdownForComparison) return fmtPerCurrencyPlain(byCurrency, opts);
        const sign = opts?.showSign && scalar > 0 ? "+" : "";
        return `${opts?.prefix || ""}${sign}${fmtAmt(scalar, reportCurrency)}`;
      };
      let y = margin;

      const addSection = (title: string) => {
        const pageHeight = doc.internal.pageSize.getHeight();
        if (y > pageHeight - 35) {
          doc.addPage();
          y = margin;
        }
        doc.setFont("helvetica", "bold");
        doc.setFontSize(11);
        doc.text(title, margin, y);
        y += 6;
        doc.setDrawColor(15, 23, 42);
        doc.setLineWidth(0.4);
        doc.line(margin, y, pageWidth - margin, y);
        y += 5;
      };

      doc.setFont("helvetica", "bold");
      doc.setFontSize(16);
      doc.text("POCKETLY", margin, y);
      y += 5;
      doc.setFontSize(11);
      doc.text(t.reports.statementHeader, margin, y);
      y += 4;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.text(
        `${t.reports.pdfPeriod}: ${format(intervalStart, "dd MMMM yyyy", { locale: dateFnsLocale })} - ${format(intervalEnd, "dd MMMM yyyy", { locale: dateFnsLocale })}`,
        margin,
        y,
      );
      y += 4;
      doc.text(
        `${t.reports.pdfGenerated}: ${formatDateTime(new Date(), language, { style: "medium" })} | ${t.reports.pdfCurrency}: ${isMultiCurrencyPeriod ? periodCurrencies.join(", ") : reportCurrency}`,
        margin,
        y,
      );
      y += 4;
      y += 4;

      const tableOpts = {
        startY: y,
        theme: "grid" as const,
        styles: { fontSize: 8, cellPadding: 1.5 },
        headStyles: {
          fillColor: [241, 245, 249] as [number, number, number],
          textColor: [15, 23, 42] as [number, number, number],
          fontStyle: "bold" as const,
        },
        margin: { left: margin, right: margin },
      };

      addSection(`1. ${t.reports.summarySection}`);
      const netByCurPdf: Record<string, number> = {};
      for (const [c, v] of Object.entries(incomeByCurrency)) netByCurPdf[c] = (netByCurPdf[c] || 0) + v;
      for (const [c, v] of Object.entries(expenseByCurrency)) netByCurPdf[c] = (netByCurPdf[c] || 0) - v;
      const burnByCurPdf = Object.fromEntries(Object.entries(expenseByCurrency).map(([c, v]) => [c, v / Math.max(1, elapsedDays)]));
      autoTable(doc, {
        ...tableOpts,
        startY: y,
        head: [["Metric", isMultiCurrencyPeriod ? (language === "en" ? "Amount" : "Nominal") : `Amount (${reportCurrency})`]],
        body: [
          [t.reports.totalIncome, fmtMaybePerCurrency(incomeByCurrency, totalIncome, { prefix: "+" })],
          [t.reports.totalExpense, fmtMaybePerCurrency(expenseByCurrency, totalExpense, { prefix: "-" })],
          [t.reports.pdfNetSavings, fmtMaybePerCurrency(netByCurPdf, netSavings)],
          [t.reports.savingsRate, isMultiCurrencyPeriod ? periodCurrencies.map((cur) => { const inc = incomeByCurrency[cur] || 0; const exp = expenseByCurrency[cur] || 0; if (inc === 0 && exp === 0) return null; const r = inc > 0 ? ((inc - exp) / inc) * 100 : exp > 0 ? -100 : 0; return `${cur} ${r >= 0 ? "+" : ""}${r.toFixed(1)}%`; }).filter(Boolean).join(" · ") : `${savingsRate.toFixed(1)}%`],
          [t.reports.pdfDailyExpense, isMultiCurrencyPeriod ? `${fmtPerCurrencyPlain(burnByCurPdf)} ${t.reports.perDay}` : `${fmtAmt(dailyBurnRate, reportCurrency)} ${t.reports.perDay}`],
        ],
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;

      if (smartInsights.length > 0) {
        addSection(`2. ${t.reports.smartInsightsTitle}`);
        doc.setFontSize(8);
        smartInsights.forEach((ins) => {
          doc.setFont("helvetica", "bold");
          const title = `${ins.title} [${ins.badge}]`;
          const lines = doc.splitTextToSize(`${title} — ${ins.description}`, textWidth);
          if (y + lines.length * 4 > 280) doc.addPage();
          doc.text(lines, margin, y);
          y += lines.length * 4 + 4;
        });
        y += 4;
      }

      addSection(`3. ${t.reports.pdfPeriodComparison} (${currentPeriodLabel} vs ${priorPeriodLabel})`);
      const priorNetByCurPdf: Record<string, number> = {};
      for (const [c, v] of Object.entries(priorIncomeByCurrency)) priorNetByCurPdf[c] = (priorNetByCurPdf[c] || 0) + v;
      for (const [c, v] of Object.entries(priorExpenseByCurrency)) priorNetByCurPdf[c] = (priorNetByCurPdf[c] || 0) - v;
      autoTable(doc, {
        ...tableOpts,
        startY: y,
        head: [["", currentPeriodLabel, priorPeriodLabel]],
        body: [
          [t.reports.totalIncomeLabel, fmtMaybePerCurrency(incomeByCurrency, totalIncome, { prefix: "+" }), fmtMaybePerCurrency(priorIncomeByCurrency, priorTotalIncome, { prefix: "+" })],
          [t.reports.totalExpenseLabel, fmtMaybePerCurrency(expenseByCurrency, totalExpense, { prefix: "-" }), fmtMaybePerCurrency(priorExpenseByCurrency, priorTotalExpense, { prefix: "-" })],
          [t.reports.pdfNetSavingsShort, fmtMaybePerCurrency(netByCurPdf, netSavings), fmtMaybePerCurrency(priorNetByCurPdf, priorNetSavings)],
        ],
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;

      const addCategoryTable = (title: string, cats: typeof allExpenseCategories) => {
        addSection(title);
        autoTable(doc, {
          ...tableOpts,
          startY: y,
          head: [["#", t.reports.pdfCategory, t.reports.pdfCount, t.reports.nominal, t.reports.pdfShare]],
          body: cats.map((c, i) => [
            String(i + 1),
            c.category?.name || t.reports.pdfUncategorized,
            String(c.count),
            isMultiCurrencyPeriod ? fmtPerCurrencyPlain(c.totalByCurrency) : fmtAmt(c.total, reportCurrency),
            isMultiCurrencyPeriod ? "—" : `${c.percentage.toFixed(1)}%`,
          ]),
        });
        y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
      };
      addCategoryTable(`4. ${t.reports.pdfExpenseBreakdown}`, allExpenseCategories);
      addCategoryTable(`5. ${t.reports.pdfIncomeBreakdown}`, allIncomeCategories);

      const pdfTagBreakdown = (() => {
        const map = new Map<string, { tag: string; count: number; expense: number; income: number; expenseByCur: Record<string, number>; incomeByCur: Record<string, number> }>();
        for (const tx of currentPeriodTx) {
          if (isExcludedTx(tx) || isSavingsTransfer(tx)) continue;
          const txCur = tx.currency || tx.account?.currency || "IDR";
          const amount = Number(tx.amount) || 0;
          for (const tag of buildTransactionTags(tx.description, tx.tags ?? [])) {
            if (!map.has(tag)) map.set(tag, { tag, count: 0, expense: 0, income: 0, expenseByCur: {}, incomeByCur: {} });
            const entry = map.get(tag)!;
            entry.count += 1;
            if (tx.type === "expense") { entry.expense += amount; entry.expenseByCur[txCur] = (entry.expenseByCur[txCur] || 0) + amount; }
            else { entry.income += amount; entry.incomeByCur[txCur] = (entry.incomeByCur[txCur] || 0) + amount; }
          }
        }
        const sortKey = (e: { expense: number; expenseByCur: Record<string, number>; count: number }) => !isMultiCurrencyPeriod ? e.expense : e.count;
        return Array.from(map.values()).sort((a, b) => sortKey(b) - sortKey(a));
      })();

      if (pdfTagBreakdown.length > 0) {
        addSection(`6. ${t.tags.analyticsByCategory}`);
        autoTable(doc, {
          ...tableOpts,
          startY: y,
          head: [["#", t.tags.title, t.reports.pdfCount, t.tags.analyticsExpense, t.tags.analyticsIncome]],
          body: pdfTagBreakdown.slice(0, 15).map((entry, i) => [
            String(i + 1),
            `#${entry.tag}`,
            String(entry.count),
            isMultiCurrencyPeriod ? fmtPerCurrencyPlain(entry.expenseByCur) : fmtAmt(entry.expense, reportCurrency),
            isMultiCurrencyPeriod ? fmtPerCurrencyPlain(entry.incomeByCur) : fmtAmt(entry.income, reportCurrency),
          ]),
        });
        y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
      }

      addSection(`${pdfTagBreakdown.length > 0 ? 7 : 6}. ${t.reports.pdfTopOutflows}`);
      autoTable(doc, {
        ...tableOpts,
        startY: y,
        head: [["Date", t.reports.csvDescription, t.reports.pdfCategory, t.reports.csvAccount, t.reports.nominal]],
        body: topExpensesByCurrency.flatMap((group) => group.expenses.slice(0, 3)).map((tx) => {
          const txCur = tx.currency || tx.account?.currency || "IDR";
          return [
            format(parseISO(tx.transaction_date), "dd MMM yyyy", { locale: language === "en" ? enUS : idLocale }),
            getCleanDescription(tx.description) || tx.category?.name || "-",
            tx.category?.name || "-",
            tx.account?.name || "-",
            `-${fmtAmt(tx.amount, txCur)}`,
          ];
        }),
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;

      // Holdings snapshot (paling bawah)
      // PDF holdingRows (separate from on-screen `marketOrCost`): cost basis per holding.
      // Snapshot holdings may use latest FX; missing conversions remain native and labeled.
      const holdingRows = [
        ...stocks.map((h) => {
          const nativeCost = Number(h.total_cost) || 0;
          const nativeCurrency = h.currency || h.account?.currency || "IDR";
          const convertedCost = convertAmountSafe(nativeCost, nativeCurrency, displayCurrency, rates);
          return {
            kind: t.reports.pdfStockKind,
            symbol: h.ticker,
            qty: `${Number(h.lots) || Number(h.total_shares) / 100} lot`,
            cost: convertedCost,
            nativeCost,
            nativeCurrency,
          };
        }),
        ...cryptos.map((h) => {
          const nativeCost = Number(h.cost_basis) || 0;
          const nativeCurrency = h.price_currency || "IDR";
          const convertedCost = convertAmountSafe(nativeCost, nativeCurrency, displayCurrency, rates);
          return {
            kind: t.reports.pdfCryptoKind,
            symbol: h.symbol,
            qty: `${Number(h.quantity)} ${h.symbol}`,
            cost: convertedCost,
            nativeCost,
            nativeCurrency,
          };
        }),
        ...etfs.map((h) => {
          const nativeCost = Number(h.total_cost) || 0;
          const nativeCurrency = h.currency || h.account?.currency || "IDR";
          const convertedCost = convertAmountSafe(nativeCost, nativeCurrency, displayCurrency, rates);
          return {
            kind: t.reports.pdfEtfKind,
            symbol: h.ticker,
            qty: `${Number(h.quantity)} unit`,
            cost: convertedCost,
            nativeCost,
            nativeCurrency,
          };
        }),
      ];
      if (holdingRows.length > 0) {
        const hasMissingHoldingFx = holdingRows.some((row) => row.cost === null);
        addSection(`${pdfTagBreakdown.length > 0 ? 8 : 7}. ${t.reports.pdfPortfolioHoldings} (snapshot, latest FX)`);
        const totalH = hasMissingHoldingFx
          ? 0
          : holdingRows.reduce((sum, row) => sum + (row.cost ?? 0), 0);
        autoTable(doc, {
          ...tableOpts,
          startY: y,
          head: [[t.reports.pdfAsset, t.reports.pdfQuantity, `${t.reports.pdfCost} (${displayCurrency}; native if FX unavailable)`, t.reports.pdfShare]],
          body: holdingRows.map((row) => [
            `${row.kind} ${row.symbol}`,
            row.qty,
            row.cost === null
              ? formatCurrency(row.nativeCost, row.nativeCurrency)
              : fmtAmt(row.cost, displayCurrency),
            row.cost !== null && totalH > 0 ? `${((row.cost / totalH) * 100).toFixed(1)}%` : "—",
          ]),
        });
        y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
      }

      doc.setFontSize(7);
      doc.setTextColor(148, 163, 184);
      doc.text(t.reports.pdfFooter, margin, y + 4);
      pdfSave(doc);
    } catch (e) {
      console.error("Failed to generate PDF:", e);
    } finally {
      setIsGeneratingPdf(false);
    }

    function pdfSave(pdfDoc: InstanceType<typeof import("jspdf").jsPDF>) {
      pdfDoc.save(
        `Pocketly-Financial-Report-${format(intervalStart, "MMM-yyyy", { locale: dateFnsLocale })}.pdf`,
      );
    }
  };

  // Dynamic Auto-scale helper
  const getCardFont = (strLen: number) => {
    if (strLen > 18) return "text-[11px] sm:text-xs";
    if (strLen > 13) return "text-xs sm:text-sm";
    return "text-sm sm:text-base";
  };

  // Cashflow trend area chart. Multi-currency: one chart at a time with a currency switcher;
  // each series uses its own native unit/scale. Amounts are never summed or FX-converted across currencies.
  const renderCashflowTrendChart = (
    chartData: { label: string; income: number; expense: number }[],
    chartCurrency: string,
    idSuffix: string,
    chartTitle?: string,
  ) => (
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

  return (
    <div>
      {/* ========================================================================= */}
      {/* 1. SCREEN VIEW (Interactive App UI)                                       */}
      {/* ========================================================================= */}
      <div className="screen-only flex flex-col gap-6">
        {/* Header with Title & Action Buttons */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-foreground">
              {t.nav.analytics}
            </h1>
            <p className="text-xs text-foreground-secondary font-mono leading-relaxed mt-0.5">
              {t.reports.subtitle}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
            <Button
              onClick={handleExportCSV}
              size="sm"
              variant="outline"
              className="gap-1.5 cursor-pointer text-xs font-bold"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>{t.reports.csvExport}</span>
            </Button>
            <Button
              onClick={handlePrint}
              size="sm"
              disabled={isGeneratingPdf}
              className="gap-1.5 cursor-pointer text-xs font-bold bg-primary text-primary-foreground"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{isGeneratingPdf ? "…" : t.reports.printBtn}</span>
            </Button>
          </div>
        </div>

        {/* Period Selector & Tag Filter Row */}
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            {/* Period Segmented Controls */}
            <div className="glass-soft grid grid-cols-2 sm:grid-cols-4 p-1 rounded-xl gap-1 flex-1">
              <button
                type="button"
                onClick={() => {
                  setPeriod("this_month");
                  setSelectedCategoryFilter(null);
                }}
                className={cn(
                  "py-2 px-3 rounded-lg text-xs font-bold transition-all text-center cursor-pointer",
                  period === "this_month"
                    ? "glass text-foreground"
                    : "text-foreground-secondary hover:text-foreground",
                )}
              >
                {t.reports.periodThisMonth}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPeriod("last_month");
                  setSelectedCategoryFilter(null);
                }}
                className={cn(
                  "py-2 px-3 rounded-lg text-xs font-bold transition-all text-center cursor-pointer",
                  period === "last_month"
                    ? "glass text-foreground"
                    : "text-foreground-secondary hover:text-foreground",
                )}
              >
                {t.reports.periodLastMonth}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPeriod("this_year");
                  setSelectedCategoryFilter(null);
                }}
                className={cn(
                  "py-2 px-3 rounded-lg text-xs font-bold transition-all text-center cursor-pointer",
                  period === "this_year"
                    ? "glass text-foreground"
                    : "text-foreground-secondary hover:text-foreground",
                )}
              >
                {t.reports.periodThisYear}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPeriod("custom");
                  setSelectedCategoryFilter(null);
                }}
                className={cn(
                  "py-2 px-3 rounded-lg text-xs font-bold transition-all text-center cursor-pointer",
                  period === "custom"
                    ? "glass text-foreground"
                    : "text-foreground-secondary hover:text-foreground",
                )}
              >
                {t.reports.periodCustom}
              </button>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
              {/* Filter tag — sama seperti halaman transaksi */}
              {availableTags.length > 0 && (
                <div className="flex-1 sm:w-44 shrink-0">
                  <TagMultiSelect
                    tags={selectedTags}
                    mode="any"
                    options={availableTags.map((tag) => ({ value: tag, label: tag }))}
                    prefix="#"
                    onChange={(nextTags) => {
                      setSelectedTags(nextTags);
                      setSelectedCategoryFilter(null);
                    }}
                    label={t.transactions.tagLabel}
                    anyLabel={t.tags.multiModeAny}
                    allLabel={t.tags.multiModeAll}
                    searchPlaceholder={t.tags.manageSearch}
                    showMode={false}
                  />
                </div>
              )}

              {/* Exclude Categories Trigger Button */}
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setSheetCategoryType(categoryTab);
                  setIsExcludeSheetOpen(true);
                }}
                className={cn(
                  "h-10 px-3 text-xs font-semibold rounded-xl flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition-colors",
                  availableTags.length === 0 ? "w-full sm:w-auto" : "",
                  totalExclusionCount > 0
                    ? "glass border border-border-strong text-foreground font-bold"
                    : "glass-soft text-foreground",
                )}
                title={t.reports.exclude}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>{t.reports.exclude}</span>
                {totalExclusionCount > 0 && (
                  <span className="ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] font-mono glass-strong border border-border-strong text-foreground font-bold">
                    {totalExclusionCount}
                  </span>
                )}
              </Button>
            </div>
          </div>

          {/* Custom Range Picker */}
          {period === "custom" && (
            <div className="glass-soft p-3.5 rounded-xl flex items-center justify-between gap-3">
              <span className="text-xs font-semibold text-foreground-secondary flex items-center gap-1.5 shrink-0">
                <Calendar className="w-3.5 h-3.5" />
                <span>{t.reports.periodLabel}:</span>
              </span>
              <DateRangePicker
                startDate={customRange.start}
                endDate={customRange.end}
                onChange={(s, e) => setCustomRange({ start: s, end: e })}
                placeholder={t.reports.periodLabel}
              />
            </div>
          )}

          {/* Active Tag Pill Indicator */}
          {selectedTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <span className="shrink-0 text-[10px] font-medium text-foreground-secondary">
                {t.reports.filteredByTag}
              </span>
              {selectedTags.map((tag) => (
                <span
                  key={tag}
                  className="max-w-full break-words rounded-md px-1.5 py-0.5 text-[10px] leading-4 glass-soft [overflow-wrap:anywhere]"
                >
                  #{tag}
                </span>
              ))}
              <button
                type="button"
                onClick={() => setSelectedTags([])}
                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-foreground-secondary transition-colors hover:text-foreground hover:glass-soft"
                title={t.reports.clearTagFilter}
                aria-label={t.reports.clearTagFilter}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {/* Active Exclusion Banner */}
          {totalExclusionCount > 0 && (
            <div className="p-4 rounded-xl glass flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="flex items-start sm:items-center gap-2.5 text-foreground min-w-0">
                <SlidersHorizontal className="w-4 h-4 shrink-0 text-foreground-secondary mt-0.5 sm:mt-0" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-bold">{totalExclusionCount} {t.reports.excludedItems}</span>
                    <span className="text-[11px] text-foreground-secondary">
                      {isMultiCurrencyPeriod ? (
                        <span className="flex flex-col gap-0.5 min-w-0">
                          <span>{categoryTab === "expense" ? t.reports.hiddenExpense : t.reports.hiddenIncome}:</span>
                          <MultiCurrencyKpi
                            byCurrency={categoryTab === "expense" ? excludedExpenseByCurrency : excludedIncomeByCurrency}
                            isPrivate={isPrivate}
                            compact
                            maxVisible={2}
                            moreLabel={moreCurrenciesLabel}

                            className="text-[11px] gap-0.5"
                          />
                        </span>
                      ) : (
                        categoryTab === "expense"
                          ? `${t.reports.hiddenExpense}: ${maskCurrency(formatCurrency(totalExcludedExpense, reportCurrency), isPrivate)}`
                          : `${t.reports.hiddenIncome}: ${maskCurrency(formatCurrency(totalExcludedIncome, reportCurrency), isPrivate)}`
                      )}
                    </span>
                  </div>
                  <div className="text-[11px] text-foreground-secondary truncate">
                    {[
                      excludedCategoryIds.length > 0 ? `${excludedCategoryIds.length} ${t.reports.categoriesExcluded}` : null,
                      excludedTags.length > 0 ? `${excludedTags.length} ${t.reports.tagsExcluded}` : null,
                      excludedTransactionIds.length > 0 ? `${excludedTransactionIds.length} ${t.reports.transactionsExcluded}` : null,
                    ].filter(Boolean).join(" · ")}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                <button
                  type="button"
                  onClick={() => {
                    setSheetCategoryType(categoryTab);
                    setIsExcludeSheetOpen(true);
                  }}
                  className="text-xs font-semibold text-foreground underline hover:opacity-80 cursor-pointer"
                >
                  {t.reports.adjust}
                </button>
                <button
                  type="button"
                  onClick={clearAllExclusions}
                  className="text-xs font-bold px-2.5 py-1 rounded-lg glass-soft border border-border text-foreground hover:bg-surface-strong cursor-pointer transition-colors"
                >
                  {t.reports.resetAll}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Financial Health Scorecard (4 Responsive Cards) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {/* Card 1: Savings Rate */}
          <div className="p-4 glass rounded-xl flex flex-col justify-between gap-2 min-w-0">
            <div className="flex items-center justify-between gap-1 min-h-7">
              <span className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary leading-tight">
                {t.reports.savingsRate}
              </span>
              <Percent className="w-3.5 h-3.5 text-foreground-secondary shrink-0" />
            </div>

            <div>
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
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-xl font-black font-mono tracking-tight text-foreground">
                      {savingsRate >= 0 ? `+${savingsRate.toFixed(1)}%` : `${savingsRate.toFixed(1)}%`}
                    </span>
                  </div>

                  <div className="mt-2 flex items-center gap-1.5">
                    {savingsRate >= 30 ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-success-muted text-success border border-success/20">
                        <Sparkles className="w-3 h-3" />
                        {t.reports.savingsRateHealthy}
                      </span>
                    ) : savingsRate >= 10 ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-warning-muted text-warning border border-warning/20">
                        <AlertTriangle className="w-3 h-3" />
                        {t.reports.savingsRateWarning}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-destructive-muted text-destructive border border-destructive/20">
                        <Flame className="w-3 h-3" />
                        {t.reports.savingsRateDeficit}
                      </span>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Card 2: Total Income */}
          <div className="p-4 glass rounded-xl flex flex-col justify-between gap-2 min-w-0">
            <div className="flex items-center justify-between gap-1 min-h-7">
              <span className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary leading-tight">
                {t.reports.totalIncome}
              </span>
              <TrendingUp className="w-3.5 h-3.5 text-success shrink-0" />
            </div>

            <div>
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
              <div className="flex items-center gap-1 mt-1 text-[10px] font-mono text-foreground-secondary">
                <span>vs {priorPeriodLabel}:</span>
                <span className={cn("font-bold", incomeGrowthPct != null && incomeGrowthPct >= 0 ? "text-success" : incomeGrowthPct != null ? "text-destructive" : "text-foreground-secondary")}>
                  {incomeGrowthPct == null ? "—" : incomeGrowthPct >= 0 ? `+${incomeGrowthPct.toFixed(1)}%` : `${incomeGrowthPct.toFixed(1)}%`}
                </span>
              </div>
            </div>
          </div>

          {/* Card 3: Total Expense & Growth */}
          <div className="p-4 glass rounded-xl flex flex-col justify-between gap-2 min-w-0">
            <div className="flex items-center justify-between gap-1 min-h-7">
              <span className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary leading-tight">
                {t.reports.totalExpense}
              </span>
              <TrendingDown className="w-3.5 h-3.5 text-destructive shrink-0" />
            </div>

            <div>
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
              <div className="flex items-center gap-1 mt-1 text-[10px] font-mono text-foreground-secondary">
                <span>vs {priorPeriodLabel}:</span>
                <span className={cn("font-bold", expenseGrowthPct != null && expenseGrowthPct > 0 ? "text-destructive" : expenseGrowthPct != null ? "text-success" : "text-foreground-secondary")}>
                  {expenseGrowthPct == null ? "—" : expenseGrowthPct > 0 ? `+${expenseGrowthPct.toFixed(1)}%` : `${expenseGrowthPct.toFixed(1)}%`}
                </span>
              </div>
            </div>
          </div>

          {/* Card 4: Daily Burn Rate & Net */}
          <div className="p-4 glass rounded-xl flex flex-col justify-between gap-2 min-w-0">
            <div className="flex items-center justify-between gap-1 min-h-7">
              <span className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary leading-tight">
                {t.reports.dailyBurnRate}
              </span>
              <Flame className="w-3.5 h-3.5 text-warning shrink-0" />
            </div>

            <div>
              <h3
                className={cn(
                  "font-bold font-mono text-foreground tracking-tight tnum min-w-0",
                  !isMultiCurrencyPeriod && "break-words",
                  !isMultiCurrencyPeriod && getCardFont(kpiBurnDisplay.length),
                )}
              >
                {isMultiCurrencyPeriod ? (
                  <MultiCurrencyKpi
                    byCurrency={Object.fromEntries(
                      Object.entries(expenseByCurrency).map(([c, v]) => [
                        c,
                        v / Math.max(1, elapsedDays),
                      ]),
                    )}
                    isPrivate={isPrivate}
                    compact
                    suffix={t.reports.perDay}
                    maxVisible={2}
                    moreLabel={moreCurrenciesLabel}

                    className="text-[11px] sm:text-xs gap-1"
                  />
                ) : (
                  <>
                    {kpiBurnDisplay}
                    <span className="text-[10px] font-normal text-foreground-secondary">
                      {t.reports.perDay}
                    </span>
                  </>
                )}
              </h3>
            </div>
          </div>
        </div>

        {/* Smart Financial Insights & Highlights Section */}
        <div className="p-5 glass rounded-xl flex flex-col gap-3.5 min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
            <div className="flex items-center gap-2">
              <div className="glass-soft w-6 h-6 rounded-md flex items-center justify-center text-foreground shrink-0">
                <TrendingUp className="w-3.5 h-3.5" />
              </div>
              <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
                {t.reports.smartInsightsTitle}
              </h2>
            </div>
            <span className="text-[10px] text-foreground-secondary font-mono">
              {t.reports.smartInsightsSubtitle}
            </span>
          </div>

          {smartInsights.length === 0 ? (
            <div className="py-6 text-center text-xs text-foreground-secondary">
              {t.reports.noInsightsDesc}
            </div>
          ) : (
            <>
              <div
                className="grid grid-cols-1 md:grid-cols-2 gap-3"
                onTouchStart={(e) => {
                  const target = e.currentTarget as HTMLDivElement & { _touchX?: number };
                  target._touchX = e.touches[0].clientX;
                }}
                onTouchEnd={(e) => {
                  const target = e.currentTarget as HTMLDivElement & { _touchX?: number };
                  const startX = target._touchX;
                  if (startX === undefined) return;
                  const dx = e.changedTouches[0].clientX - startX;
                  const totalSlides = Math.ceil(smartInsights.length / INSIGHTS_PER_SLIDE);
                  if (dx < -40) setInsightSlideIdx((i) => Math.min(totalSlides - 1, i + 1));
                  else if (dx > 40) setInsightSlideIdx((i) => Math.max(0, i - 1));
                }}
              >
              {(() => {
                const totalSlides = Math.ceil(smartInsights.length / INSIGHTS_PER_SLIDE);
                const safeIdx = Math.min(insightSlideIdx, totalSlides - 1);
                const pageInsights = smartInsights.slice(safeIdx * INSIGHTS_PER_SLIDE, safeIdx * INSIGHTS_PER_SLIDE + INSIGHTS_PER_SLIDE);
                return pageInsights.map((insight) => (
                <div
                  key={insight.id}
                  className={cn(
                    "glass-soft p-3.5 rounded-xl flex flex-col justify-between gap-2.5 transition-all",
                    insight.containerClassName
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div
                        className={cn(
                          "w-6 h-6 rounded-lg flex items-center justify-center shrink-0",
                          insight.iconBoxClassName
                        )}
                      >
                        {insight.icon}
                      </div>
                      <h3 className="text-xs font-bold text-foreground truncate">
                        {insight.title}
                      </h3>
                    </div>
                    <span
                      className={cn(
                        "text-[10px] font-bold font-mono px-2 py-0.5 rounded-md shrink-0 uppercase tracking-wider",
                        insight.badgeClassName
                      )}
                    >
                      {insight.badge}
                    </span>
                  </div>

                  <p className="text-xs text-foreground-secondary leading-relaxed">
                    {insight.description}
                  </p>
                </div>
                ));
              })()}
              </div>

              {(() => {
                const totalSlides = Math.ceil(smartInsights.length / INSIGHTS_PER_SLIDE);
                if (totalSlides <= 1) return null;
                const safeIdx = Math.min(insightSlideIdx, totalSlides - 1);
                return (
                  <div className="flex items-center justify-center gap-1.5 pt-1">
                    {Array.from({ length: totalSlides }).map((_, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setInsightSlideIdx(i)}
                        aria-label={`Slide ${i + 1}`}
                        className={cn(
                          "h-1.5 rounded-full transition-all",
                          i === safeIdx ? "w-5 bg-primary" : "w-1.5 bg-border",
                        )}
                      />
                    ))}
                  </div>
                );
              })()}
            </>
          )}
        </div>

        {/* Side-by-Side Period Comparison Matrix */}
        <div className="p-5 glass rounded-xl flex flex-col gap-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Scale className="w-4 h-4 text-foreground shrink-0" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-foreground truncate">
                {t.reports.periodComparison}
              </h2>
            </div>
            <span className="text-[10px] font-bold font-mono text-foreground-secondary">
              {currentPeriodLabel} vs {priorPeriodLabel}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono">
            {/* Income comparison */}
            <div className="glass-soft p-3 rounded-lg flex flex-col gap-1 min-w-0 overflow-hidden">
              <span className="text-[10px] font-sans font-bold text-foreground-secondary uppercase">
                {t.quickAdd.income}
              </span>
              <div className="text-sm font-bold text-success tnum min-w-0" title={needsCurrencyBreakdownForComparison ? undefined : kpiIncomeDisplay}>
                {needsCurrencyBreakdownForComparison ? (
                  <MultiCurrencyKpi byCurrency={incomeByCurrency} isPrivate={isPrivate} compact maxVisible={2} moreLabel={moreCurrenciesLabel} className="text-[11px] sm:text-xs" prefix="+" />
                ) : (
                  <span className="block truncate">+{kpiIncomeDisplay}</span>
                )}
              </div>
              <div className="flex items-start justify-between gap-2 text-[10px] text-foreground-secondary pt-1 border-t border-border min-w-0">
                <span className="shrink-0">{priorPeriodLabel}:</span>
                <div className="min-w-0 text-right">
                  {needsCurrencyBreakdownForComparison ? (
                    <MultiCurrencyKpi byCurrency={priorIncomeByCurrency} isPrivate={isPrivate} compact maxVisible={2} moreLabel={moreCurrenciesLabel} align="end" className="text-[10px]" />
                  ) : (
                    <span className="block truncate">
                      {maskCurrency(formatCurrency(priorTotalIncome, priorReportCurrency), isPrivate)}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Expense comparison */}
            <div className="glass-soft p-3 rounded-lg flex flex-col gap-1 min-w-0 overflow-hidden">
              <span className="text-[10px] font-sans font-bold text-foreground-secondary uppercase">
                {t.quickAdd.expense}
              </span>
              <div className="text-sm font-bold text-destructive tnum min-w-0" title={needsCurrencyBreakdownForComparison ? undefined : kpiExpenseDisplay}>
                {needsCurrencyBreakdownForComparison ? (
                  <MultiCurrencyKpi byCurrency={expenseByCurrency} isPrivate={isPrivate} compact maxVisible={2} moreLabel={moreCurrenciesLabel} className="text-[11px] sm:text-xs" prefix="-" />
                ) : (
                  <span className="block truncate">-{kpiExpenseDisplay}</span>
                )}
              </div>
              <div className="flex items-start justify-between gap-2 text-[10px] text-foreground-secondary pt-1 border-t border-border min-w-0">
                <span className="shrink-0">{priorPeriodLabel}:</span>
                <div className="min-w-0 text-right">
                  {needsCurrencyBreakdownForComparison ? (
                    <MultiCurrencyKpi byCurrency={priorExpenseByCurrency} isPrivate={isPrivate} compact align="end" className="text-[10px]" />
                  ) : (
                    <span className="block truncate">
                      {maskCurrency(formatCurrency(priorTotalExpense, priorReportCurrency), isPrivate)}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Net Surplus comparison */}
            <div className="glass-soft p-3 rounded-lg flex flex-col gap-1 min-w-0 overflow-hidden">
              <span className="text-[10px] font-sans font-bold text-foreground-secondary uppercase">
                {t.reports.netSavings}
              </span>
              <div
                className={cn(
                  "text-sm font-bold tnum min-w-0",
                  !needsCurrencyBreakdownForComparison && (netSavings >= 0 ? "text-success" : "text-destructive"),
                )}
                title={needsCurrencyBreakdownForComparison ? undefined : kpiNetDisplay}
              >
                {needsCurrencyBreakdownForComparison ? (
                  <MultiCurrencyKpi
                    byCurrency={kpiNetByCurrency}
                    isPrivate={isPrivate}
                    compact
                    maxVisible={2}
                    moreLabel={moreCurrenciesLabel}

                    className="text-[11px] sm:text-xs"
                  />
                ) : (
                  <span className="block truncate">{kpiNetDisplay}</span>
                )}
              </div>
              <div className="flex items-start justify-between gap-2 text-[10px] text-foreground-secondary pt-1 border-t border-border min-w-0">
                <span className="shrink-0">{priorPeriodLabel}:</span>
                <div className="min-w-0 text-right">
                  {needsCurrencyBreakdownForComparison ? (
                    <MultiCurrencyKpi
                      byCurrency={(() => {
                        const m: Record<string, number> = {};
                        for (const [c, v] of Object.entries(priorIncomeByCurrency))
                          m[c] = (m[c] || 0) + v;
                        for (const [c, v] of Object.entries(priorExpenseByCurrency))
                          m[c] = (m[c] || 0) - v;
                        return m;
                      })()}
                      isPrivate={isPrivate}
                      compact
                      maxVisible={2}
                      moreLabel={moreCurrenciesLabel}

                      align="end"
                      className="text-[10px]"
                    />
                  ) : (
                    <span className="block truncate">
                      {maskCurrency(formatCurrency(priorNetSavings, priorReportCurrency), isPrivate)}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Savings Rate comparison */}
            <div className="glass-soft p-3 rounded-lg flex flex-col gap-1 min-w-0 overflow-hidden">
              <span className="text-[10px] font-sans font-bold text-foreground-secondary uppercase">
                {t.reports.savingsRate}
              </span>
              <span className="text-sm font-bold text-foreground tnum truncate">
                {isMultiCurrencyPeriod
                  ? periodCurrencies
                      .map((cur) => {
                        const inc = incomeByCurrency[cur] || 0;
                        const exp = expenseByCurrency[cur] || 0;
                        if (inc === 0 && exp === 0) return null;
                        const r = inc > 0 ? ((inc - exp) / inc) * 100 : exp > 0 ? -100 : 0;
                        return `${cur} ${r >= 0 ? "+" : ""}${r.toFixed(1)}%`;
                      })
                      .filter(Boolean)
                      .join(" · ")
                  : `${savingsRate.toFixed(1)}%`}
              </span>
              <div className="flex items-center justify-between text-[10px] text-foreground-secondary pt-1 border-t border-border truncate">
                <span className="truncate">{priorPeriodLabel}:</span>
                <span className="shrink-0">
                  {(() => {
                    const priorCurs = Array.from(new Set([...Object.keys(priorIncomeByCurrency || {}), ...Object.keys(priorExpenseByCurrency || {})])).sort();
                    if (priorCurs.length > 1) {
                      return priorCurs.map((cur) => {
                        const inc = priorIncomeByCurrency[cur] || 0;
                        const exp = priorExpenseByCurrency[cur] || 0;
                        if (inc === 0 && exp === 0) return null;
                        const r = inc > 0 ? ((inc - exp) / inc) * 100 : exp > 0 ? -100 : 0;
                        return `${cur} ${r >= 0 ? "+" : ""}${r.toFixed(1)}%`;
                      }).filter(Boolean).join(" · ");
                    }
                    return `${priorSavingsRate.toFixed(1)}%`;
                  })()}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Cashflow Trajectory Trend Chart */}
        <div className="p-5 glass rounded-xl flex flex-col gap-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
                {t.reports.cashflowTrendTitle}
              </h2>
            </div>
            <div className="flex items-center gap-3 text-[10px] font-bold font-mono">
              <span className="flex items-center gap-1.5 text-foreground-secondary">
                <span className="w-2 h-2 rounded-full bg-chart-1" />
                {t.quickAdd.income}
              </span>
              <span className="flex items-center gap-1.5 text-foreground-secondary">
                <span className="w-2 h-2 rounded-full bg-chart-2" />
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
                    {timelineCurrencies.length <= 3 ? (
                      <div className="glass-soft inline-flex p-0.5 rounded-lg">
                        {timelineCurrencies.map((cur) => {
                          const active = cur === selectedTrendCurrency;
                          return (
                            <button
                              key={cur}
                              type="button"
                              onClick={() => setTrendCurrency(cur)}
                              className={cn(
                                "px-2.5 py-1 rounded-md text-[10px] font-bold font-mono transition-colors cursor-pointer",
                                active
                                  ? "bg-surface-inverse text-foreground-inverse"
                                  : "text-foreground-secondary hover:text-foreground",
                              )}
                            >
                              {cur}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="w-[140px]">
                        <Select value={selectedTrendCurrency} onValueChange={setTrendCurrency}>
                          <SelectTrigger className="h-8 text-[10px] font-mono font-bold">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {timelineCurrencies.map((cur) => (
                              <SelectItem key={cur} value={cur} className="text-[10px] font-mono font-bold">
                                {cur}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  </div>
                )}
                {renderCashflowTrendChart(
                  chartData,
                  chartCurrency,
                  isMultiCurrencyPeriod ? (chartCurrency.replace(/[^a-zA-Z0-9_-]/g, "") || "cur") : "single",
                )}
              </div>
            );
          })()}
        </div>

        {/* Interactive Donut & Category Breakdown with Expense / Income Toggle */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Donut Chart Visualizer (5 Cols) */}
          <div className="lg:col-span-5 p-5 glass rounded-xl flex flex-col items-center justify-between gap-4 min-w-0">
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
                  onClick={() => setSelectedCategoryFilter(null)}
                  className="text-[10px] font-bold text-foreground-secondary hover:text-foreground hover:underline cursor-pointer shrink-0"
                >
                  {t.reports.reset}
                </button>
              )}
            </div>

            {/* Expense vs Income Toggle Buttons */}
            <div className="glass-soft flex items-center p-1 rounded-xl w-full max-w-60">
              <button
                type="button"
                onClick={() => {
                  setCategoryTab("expense");
                  setSelectedCategoryFilter(null);
                }}
                className={cn(
                  "flex-1 py-1.5 text-xs font-bold rounded-lg transition-all text-center cursor-pointer",
                  categoryTab === "expense"
                    ? "glass text-destructive"
                    : "text-foreground-secondary hover:text-foreground",
                )}
              >
                {t.quickAdd.expense}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCategoryTab("income");
                  setSelectedCategoryFilter(null);
                }}
                className={cn(
                  "flex-1 py-1.5 text-xs font-bold rounded-lg transition-all text-center cursor-pointer",
                  categoryTab === "income"
                    ? "glass text-success"
                    : "text-foreground-secondary hover:text-foreground",
                )}
              >
                {t.quickAdd.income}
              </button>
            </div>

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
                              setSelectedCategoryFilter((current) =>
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
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="pointer-events-none absolute inset-0 mx-auto flex max-w-40 flex-col items-center justify-center px-3 text-center">
                  <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-foreground-secondary leading-tight line-clamp-2">
                    {selectedCategoryFilter
                      ? categoryBreakdown.find(
                          (c) => c.id === selectedCategoryFilter,
                        )?.category?.name || "Kategori"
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
                          ? categoryBreakdown.find((c) => c.id === selectedCategoryFilter)?.totalByCurrency || {}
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
                            )?.total || 0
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
                      {categoryBreakdown
                        .find((c) => c.id === selectedCategoryFilter)
                        ?.percentage.toFixed(1)}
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
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() =>
                        setSelectedCategoryFilter(
                          selectedCategoryFilter === cat.id ? null : cat.id,
                        )
                      }
                      className={cn(
                        "flex flex-col gap-1.5 p-2.5 rounded-lg text-left transition-colors cursor-pointer",
                        isSelected
                          ? "glass-strong text-foreground"
                          : "glass-soft hover:text-foreground",
                      )}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            style={{ backgroundColor: cat.color }}
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                          />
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
                        <div className="flex items-start sm:items-center gap-2 font-mono text-right shrink-0 sm:shrink-0 self-end sm:self-auto">
                          {isMultiCurrencyPeriod ? (
                            <CompactCurrencyList
                              byCurrency={cat.totalByCurrency}
                              isPrivate={isPrivate}
                              moreLabel={moreCurrenciesLabel}

                            />
                          ) : (
                            <span className="text-xs font-bold text-foreground tnum">
                              {maskCurrency(
                                formatCurrency(cat.total, reportCurrency),
                                isPrivate,
                              )}
                            </span>
                          )}
                          <span className="text-[10px] font-bold text-foreground-secondary w-12 text-right">
                            {cat.percentage.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                      {/* Progress Bar */}
                      <div className="w-full h-1.5 rounded-full bg-muted overflow-hidden">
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
                  onClick={() => {
                    setSheetCategoryType(categoryTab);
                    setIsExcludeSheetOpen(true);
                  }}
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
          <div className="p-5 glass rounded-xl flex flex-col gap-3 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5 min-w-0">
                <CheckCircle2 className="w-3.5 h-3.5 text-success shrink-0" />
                <span className="truncate">
                  {t.reports.drilldownTransactions}{" "}
                  {categoryBreakdown.find(
                    (c) => c.id === selectedCategoryFilter,
                  )?.category?.name || t.common.custom}
                </span>
              </h3>
              <button
                onClick={() => setSelectedCategoryFilter(null)}
                className="text-xs text-foreground-secondary hover:text-foreground cursor-pointer inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-muted transition-colors shrink-0"
              >
                <X className="w-3.5 h-3.5" />
                <span>{t.common.close}</span>
              </button>
            </div>

            <div className="divide-y divide-border">
              {displayedCategoryTransactions.map((tx) => {
                const cleanDesc = getCleanDescription(tx.description);
                return (
                  <Link
                    key={tx.id}
                    href={`/transactions/${tx.id}`}
                    className="w-full py-2.5 flex items-center justify-between gap-3 text-xs cursor-pointer hover:bg-muted/50 transition-colors rounded-md"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="flex flex-col min-w-0">
                        <span className="font-bold text-foreground truncate">
                          {cleanDesc || tx.category?.name || t.common.custom}
                        </span>
                        <span className="text-[10px] font-mono text-foreground-secondary">
                          {format(
                            parseISO(tx.transaction_date),
                            "dd MMM yyyy",
                            { locale: dateFnsLocale },
                          )}{" "}
                          • {tx.account?.name}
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

        {/* Account Utilization & Top Expenses Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Account Utilization Card */}
          <div className="p-5 glass rounded-xl flex flex-col gap-4 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
                {t.reports.accountBreakdownTitle}
              </h2>
              <span className="text-[10px] font-mono text-foreground-secondary">
                {accountBreakdown.length} {t.reports.accounts}
              </span>
            </div>

            {accountBreakdown.length === 0 ? (
              <div className="py-8 text-center text-xs text-foreground-secondary">
                {t.reports.noDataDesc}
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {accountBreakdown.map((acc, idx) => (
                  <div key={idx} className="flex flex-col gap-1.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="glass-soft w-6 h-6 rounded-md flex items-center justify-center shrink-0">
                          <Wallet className="w-3.5 h-3.5 text-foreground" />
                        </div>
                        <span className="font-bold text-foreground truncate">
                          {acc.account?.name || t.reports.accountFallback}
                        </span>
                      </div>
                      <div className="flex items-start sm:items-center gap-2 font-mono text-right shrink-0 self-end sm:self-auto">
                        {isMultiCurrencyPeriod ? (
                          <CompactCurrencyList
                            byCurrency={acc.totalByCurrency}
                            isPrivate={isPrivate}
                            moreLabel={moreCurrenciesLabel}

                          />
                        ) : (
                          <span className="text-xs font-bold text-foreground tnum">
                            {maskCurrency(
                              formatCurrency(acc.total, reportCurrency),
                              isPrivate,
                            )}
                          </span>
                        )}
                        <span className="text-[10px] text-foreground-secondary w-10 text-right">
                          {acc.percentage.toFixed(1)}%
                        </span>
                      </div>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-muted overflow-hidden">
                      <ViewportAnimation
                        className="h-full w-full"
                        resetKey={`${reportChartResetKey}:${acc.account?.id ?? idx}:${acc.percentage}`}
                      >
                        {(isInViewport) => (
                          <div
                            style={{
                              width: `${Math.min(100, Math.max(2, acc.percentage))}%`,
                            }}
                            className={cn(
                              "h-full bg-chart-1 rounded-full transition-[width] duration-700 ease-in-out",
                              isInViewport && "chart-bar-enter",
                            )}
                          />
                        )}
                      </ViewportAnimation>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Top Expenses */}
          <div className="p-5 glass rounded-xl flex flex-col gap-4 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
                {t.reports.topExpensesTitle}
              </h2>
              <FileSpreadsheet className="w-4 h-4 text-foreground-secondary" />
            </div>

            {topExpenses.length === 0 ? (
              <div className="py-6 text-center text-xs text-foreground-secondary">
                {t.reports.noDataDesc}
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {topExpensesByCurrency.map((group) => (
                  <div key={group.currency} className="min-w-0">
                    {topExpensesByCurrency.length > 1 && (
                      <h3 className="border-b border-border pb-1 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                        {group.currency}
                      </h3>
                    )}
                    <div className="divide-y divide-border">
                      {group.expenses.slice(0, 5).map((tx) => {
                        const cleanDesc = getCleanDescription(tx.description);
                        return (
                          <Link
                            key={tx.id}
                            href={`/transactions/${tx.id}`}
                            className="w-full py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3 cursor-pointer hover:bg-muted/50 transition-colors rounded-md"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-8 h-8 rounded-lg bg-destructive-muted border border-destructive/20 flex items-center justify-center text-destructive shrink-0">
                                <DynamicIcon name={tx.category?.icon || "ShoppingBag"} className="w-4 h-4" />
                              </div>
                              <div className="flex flex-col min-w-0">
                                <span className="text-xs font-bold text-foreground truncate">
                                  {cleanDesc || tx.category?.name || t.common.custom}
                                </span>
                                <span className="text-[10px] font-mono text-foreground-secondary">
                                  {format(parseISO(tx.transaction_date), "dd MMM yyyy", { locale: dateFnsLocale })}{" "}• {tx.account?.name}
                                </span>
                              </div>
                            </div>
                            <span className="shrink-0 text-right font-mono text-xs font-bold text-destructive tnum">
                              -{maskCurrency(formatCurrency(tx.amount, tx.currency || tx.account?.currency || "IDR"), isPrivate)}
                            </span>
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Kepemilikan Portofolio — paling bawah, snapshot terakhir (tidak difilter tanggal) */}
        {(stocks.length > 0 || cryptos.length > 0 || etfs.length > 0) && (
          <div className="p-5 glass rounded-xl flex flex-col gap-3 min-w-0">
            {(() => {
              const priceMap = new Map(
                prices.map((p) => [`${p.kind}:${p.symbol.toUpperCase()}`, p]),
              );
              const rateUnavailableLabel =
                language === "en" ? "FX unavailable" : "Kurs tidak tersedia";
              // Shared timestamp formatting (year + time, id/en); no toLocaleString.
              const fmtFetched = (iso?: string | null) => {
                if (!iso) return null;
                const d = new Date(iso);
                if (Number.isNaN(d.getTime())) return null;
                return formatDateTime(d, language === "en" ? "en" : "id", { style: "short" });
              };
              // Holding value order: market -> last cached asset_prices -> cost basis.
              // convertAmountSafe (never silent 0); quantity<=0 -> value 0 (NOT cost); cost basis preserved.
              // `marketOrCost` is already `convertAmountSafe`; on missing FX for market value it
              // returns value=cost (`rateMissing`), not silent-0. Leave as-is; no raw `convertAmount`.
              const marketOrCost = (
                kind: "stock" | "crypto" | "etf",
                symbol: string,
                quantity: number,
                costIdr: number | null,
              ): { valueIdr: number | null; costIdr: number | null; fetchedAt: string | null; hasMarket: boolean; rateMissing: boolean } => {
                const qty = Number(quantity) || 0;
                const cached = priceMap.get(`${kind}:${symbol.toUpperCase()}`);
                if (qty <= 0) {
                  return { valueIdr: 0, costIdr, fetchedAt: null, hasMarket: false, rateMissing: false };
                }
                if (cached && cached.price > 0) {
                  const conv = convertAmountSafe(qty * cached.price, cached.currency, "IDR", rates);
                  if (conv !== null) {
                    return { valueIdr: conv, costIdr, fetchedAt: cached.fetchedAt || null, hasMarket: true, rateMissing: false };
                  }
                  return { valueIdr: costIdr, costIdr, fetchedAt: cached.fetchedAt || null, hasMarket: true, rateMissing: true };
                }
                return { valueIdr: costIdr, costIdr, fetchedAt: null, hasMarket: false, rateMissing: false };
              };
              const idrCost = (native: number, currency: string): number | null => {
                const n = Number(native) || 0;
                return convertAmountSafe(n, currency || "IDR", "IDR", rates);
              };
              const rows = [
                ...stocks.map((h) => {
                  const settlementCurrency = h.currency || h.account?.currency || "IDR";
                  const costIdr = idrCost(Number(h.total_cost) || 0, settlementCurrency);
                  const shares =
                    Number((h as { total_shares?: number }).total_shares) ||
                    Number(h.lots || 0) * 100 ||
                    0;
                  const mv = marketOrCost("stock", h.ticker || "", shares, costIdr);
                  return {
                    kind: t.reports.pdfStockKind,
                    symbol: h.ticker,
                    settlementCurrency,
                    qtyText: `${Number(h.lots) || Number(h.total_shares) / 100} lot (${Number(h.total_shares) || 0} lbr)`,
                    cost: costIdr,
                    valueIdr: mv.valueIdr,
                    fetchedAt: mv.fetchedAt,
                    rateMissing: mv.rateMissing,
                    nativeCost: Number(h.total_cost) || 0,
                    nativeCurrency: settlementCurrency,
                  };
                }),
                ...cryptos.map((h) => {
                  const settlementCurrency = h.price_currency || "IDR";
                  const costIdr = idrCost(Number(h.cost_basis) || 0, settlementCurrency);
                  const mv = marketOrCost("crypto", h.symbol || "", Number(h.quantity) || 0, costIdr);
                  return {
                    kind: t.reports.pdfCryptoKind,
                    symbol: h.symbol,
                    settlementCurrency,
                    qtyText: `${Number(h.quantity)} ${h.symbol}`,
                    cost: costIdr,
                    valueIdr: mv.valueIdr,
                    fetchedAt: mv.fetchedAt,
                    rateMissing: mv.rateMissing,
                    nativeCost: Number(h.cost_basis) || 0,
                    nativeCurrency: settlementCurrency,
                  };
                }),
                ...etfs.map((h) => {
                  const settlementCurrency = h.currency || h.account?.currency || "IDR";
                  const costIdr = idrCost(Number(h.total_cost) || 0, settlementCurrency);
                  const mv = marketOrCost("etf", h.ticker || "", Number(h.quantity) || 0, costIdr);
                  return {
                    kind: t.reports.pdfEtfKind,
                    symbol: h.ticker,
                    settlementCurrency,
                    qtyText: `${Number(h.quantity)} unit`,
                    cost: costIdr,
                    valueIdr: mv.valueIdr,
                    fetchedAt: mv.fetchedAt,
                    rateMissing: mv.rateMissing,
                    nativeCost: Number(h.total_cost) || 0,
                    nativeCurrency: settlementCurrency,
                  };
                }),
              ].map((r) => {
                const portfolioDisplayCurrency =
                  convertAmountSafe(1, "IDR", displayCurrency, rates) === null ? "IDR" : displayCurrency;
                const toDisplay = (idr: number | null) =>
                  idr === null ? null : convertAmountSafe(idr, "IDR", portfolioDisplayCurrency, rates);
                const valueDisplay = toDisplay(r.valueIdr);
                const costBasisDisplay = toDisplay(r.cost);
                const pnlDisplay = valueDisplay !== null && costBasisDisplay !== null
                  ? valueDisplay - costBasisDisplay
                  : null;
                const pnlPercent = costBasisDisplay !== null && costBasisDisplay > 0 && pnlDisplay !== null
                  ? (pnlDisplay / costBasisDisplay) * 100
                  : null;
                return {
                  ...r,
                  portfolioDisplayCurrency,
                  costDisplay: valueDisplay,
                  valueDisplay,
                  costBasisDisplay,
                  pnlDisplay,
                  pnlPercent,
                };
              });
              const totalHoldingsCost = rows.every((r) => r.costDisplay !== null)
                ? rows.reduce((sum, row) => sum + (row.costDisplay ?? 0), 0)
                : null;
              const latestFetched = rows.reduce<string | null>(
                (m, r) => (r.fetchedAt && (!m || r.fetchedAt > m) ? r.fetchedAt : m),
                null,
              );
              const latestFetchedLabel = fmtFetched(latestFetched);
              return (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="glass-soft w-6 h-6 rounded-md flex items-center justify-center text-foreground shrink-0">
                        <Wallet className="w-3.5 h-3.5" />
                      </div>
                      <h2 className="text-xs font-bold uppercase tracking-wider text-foreground truncate">
                        {t.reports.portfolioHoldingsTitle}
                      </h2>
                    </div>
                    <span className="text-[10px] text-foreground-secondary font-mono text-right flex flex-col items-end gap-0.5">
                      <span>
                        {latestFetchedLabel
                          ? `${language === "en" ? "Prices as of" : "Harga per"} ${latestFetchedLabel}`
                          : t.reports.snapshotToday}
                      </span>
                      <FxAsOfNote asOf={ratesAsOf} />
                    </span>
                  </div>
                  <div className="divide-y divide-border">
                    {rows.map((r, i) => (
                      <div key={`${r.kind}-${r.symbol}-${i}`} className="flex items-center justify-between gap-3 py-2.5">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-black text-xs text-foreground">{r.symbol}</span>
                            <span className="glass-soft rounded-md px-1.5 py-0.5 text-[9px] font-bold text-foreground-secondary">{r.kind}</span>
                          </div>
                          <p className="truncate text-[10px] text-foreground-secondary">{r.qtyText}</p>
                          {r.fetchedAt && (
                            <p className="truncate text-[9px] text-foreground-secondary">
                              {language === "en" ? "Market" : "Harga"} {fmtFetched(r.fetchedAt)}
                            </p>
                          )}
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="font-mono text-xs font-black text-foreground">
                            {r.costDisplay === null
                              ? rateUnavailableLabel
                              : maskCurrency(formatCurrency(r.costDisplay, r.portfolioDisplayCurrency), isPrivate)}
                          </p>
                          {r.rateMissing && (
                            <p className="font-mono text-[9px] text-warning">
                              {language === "en" ? "Cost basis used; FX unavailable" : "Menggunakan modal; kurs tidak tersedia"}
                            </p>
                          )}
                          <p className="font-mono text-[9px] text-foreground-secondary">
                            {r.costDisplay !== null && totalHoldingsCost !== null && totalHoldingsCost > 0
                              ? `${((r.costDisplay / totalHoldingsCost) * 100).toFixed(1)}%`
                              : "—"}
                          </p>
                          <p className="font-mono text-[9px] text-foreground-secondary">
                            {language === "en" ? "Cost" : "Modal"}{" "}
                            {r.costBasisDisplay === null
                              ? `${maskCurrency(formatCurrency(r.nativeCost, r.nativeCurrency), isPrivate)} · ${rateUnavailableLabel}`
                              : maskCurrency(formatCurrency(r.costBasisDisplay, r.portfolioDisplayCurrency), isPrivate)}
                          </p>
                          <p className={cn("font-mono text-[9px] font-bold", r.pnlDisplay === null ? "text-warning" : r.pnlDisplay >= 0 ? "text-success" : "text-destructive")}>
                            {language === "en" ? "PnL" : "P&L"}{" "}
                            {r.pnlDisplay === null
                              ? rateUnavailableLabel
                              : `${r.pnlDisplay >= 0 ? "+" : ""}${maskCurrency(formatCurrency(r.pnlDisplay, r.portfolioDisplayCurrency), isPrivate)}${r.pnlPercent != null ? ` (${r.pnlPercent >= 0 ? "+" : ""}${r.pnlPercent.toFixed(1)}%)` : ""}`}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              );
            })()}
          </div>
        )}
      </div>

      {/* PDF print view */}
      <ReportsPrintView
        intervalStart={intervalStart}
        intervalEnd={intervalEnd}
        dateFnsLocale={dateFnsLocale}
        displayCurrency={reportCurrency}
        priorCurrency={priorReportCurrency}
        currentPeriodLabel={currentPeriodLabel}
        priorPeriodLabel={priorPeriodLabel}
        currentPeriodTx={currentPeriodTx}
        totalIncome={totalIncome}
        totalExpense={totalExpense}
        netSavings={netSavings}
        savingsRate={savingsRate}
        dailyBurnRate={dailyBurnRate}
        elapsedDays={elapsedDays}
        smartInsights={smartInsights}
        priorTotalIncome={priorTotalIncome}
        priorTotalExpense={priorTotalExpense}
        priorNetSavings={priorNetSavings}
        priorSavingsRate={priorSavingsRate}
        incomeGrowthPct={incomeGrowthPct}
        expenseGrowthPct={expenseGrowthPct}
        allExpenseCategories={allExpenseCategories}
        allIncomeCategories={allIncomeCategories}
        topExpenses={topExpenses}
        excludedCategoryIds={excludedCategoryIds}
        excludedCategoryNames={excludedCategoryNames}
        excludedTagNames={excludedTagNames}
        excludedTransactionCount={excludedTxCount}
        isMultiCurrencyPeriod={isMultiCurrencyPeriod}
        needsCurrencyBreakdownForComparison={needsCurrencyBreakdownForComparison}
        incomeByCurrency={incomeByCurrency}
        expenseByCurrency={expenseByCurrency}
        priorIncomeByCurrency={priorIncomeByCurrency}
        priorExpenseByCurrency={priorExpenseByCurrency}
      />
      {/* Exclude Bottom Sheet / Modal */}
      <BottomSheet
        isOpen={isExcludeSheetOpen}
        onClose={() => {
          setIsExcludeSheetOpen(false);
          setCategorySearchQuery("");
          setTagSearchQuery("");
          setTxSearchQuery("");
        }}
        title={t.reports.exclude}
      >
        <div className="flex flex-col gap-3">
          <div className="glass-soft flex items-center p-1 rounded-xl w-full">
            {([
              ["categories", t.reports.excludedSectionCategories, excludedCategoryIds.length],
              ["tags", t.reports.excludedSectionTags, excludedTags.length],
              ["transactions", t.reports.excludedSectionTransactions, excludedTransactionIds.length],
            ] as const).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                onClick={() => setExcludeSection(key)}
                className={cn(
                  "flex-1 py-1.5 text-xs font-bold rounded-lg transition-all text-center cursor-pointer flex items-center justify-center gap-1.5",
                  excludeSection === key ? "glass text-foreground" : "text-foreground-secondary hover:text-foreground",
                )}
              >
                <span>{label}</span>
                {count > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full text-[10px] font-mono glass-strong border border-border-strong text-foreground">{count}</span>
                )}
              </button>
            ))}
          </div>

          {excludeSection === "categories" && (
            <>
              <p className="text-xs text-foreground-secondary leading-relaxed">{t.reports.excludeCategoriesDesc}</p>
              <div className="glass-soft flex items-center p-1 rounded-xl w-full">
                <button type="button" onClick={() => setSheetCategoryType("expense")} className={cn("flex-1 py-1.5 text-xs font-bold rounded-lg transition-all text-center cursor-pointer", sheetCategoryType === "expense" ? "glass text-destructive" : "text-foreground-secondary hover:text-foreground")}>{t.reports.expenses}</button>
                <button type="button" onClick={() => setSheetCategoryType("income")} className={cn("flex-1 py-1.5 text-xs font-bold rounded-lg transition-all text-center cursor-pointer", sheetCategoryType === "income" ? "glass text-success" : "text-foreground-secondary hover:text-foreground")}>{t.reports.income}</button>
              </div>
              <div className="relative">
                <Search className="z-10 w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-foreground-secondary pointer-events-none" />
                <input type="text" placeholder={t.reports.searchCategoryPlaceholder} value={categorySearchQuery} onChange={(e) => setCategorySearchQuery(e.target.value)} className="glass-soft w-full pl-9 pr-8 py-2 text-xs rounded-xl focus:outline-none focus:ring-1 focus:ring-ring text-foreground placeholder:text-foreground-secondary" />
                {categorySearchQuery && <button type="button" onClick={() => setCategorySearchQuery("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-foreground-secondary hover:text-foreground"><X className="w-3 h-3" /></button>}
              </div>
              <div className="max-h-75 overflow-y-auto space-y-2 pr-1">
                {filteredSheetCategories.length === 0 ? (
                  <div className="py-8 text-center text-xs text-foreground-secondary">{t.reports.noDataDesc}</div>
                ) : filteredSheetCategories.map((cat) => {
                  const isExcluded = excludedCategoryIds.includes(cat.id);
                  return (
                    <div key={cat.id} onClick={() => toggleExcludeCategory(cat.id)} className={cn("flex items-start sm:items-center justify-between gap-2 p-2.5 rounded-xl transition-all cursor-pointer select-none", isExcluded ? "border border-destructive/20 bg-destructive-muted" : "glass-soft hover:text-foreground")}>
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className={cn("w-4 h-4 rounded-md flex items-center justify-center border transition-colors shrink-0", isExcluded ? "bg-destructive border-destructive text-destructive-foreground" : "border-border bg-transparent")}>{isExcluded && <Check className="w-3 h-3 stroke-3" />}</div>
                        <div className="glass-soft w-7 h-7 rounded-lg flex items-center justify-center shrink-0"><DynamicIcon name={cat.category?.icon || (sheetCategoryType === "income" ? "TrendingUp" : "Tag")} className="w-3.5 h-3.5 text-foreground" /></div>
                        <div className="flex flex-col min-w-0">
                          <span className={cn("text-xs font-bold truncate", isExcluded ? "line-through text-foreground-secondary" : "text-foreground")}>{cat.name}</span>
                          <span className="text-[10px] text-foreground-secondary font-mono">{cat.count} {t.reports.transactionCount}</span>
                        </div>
                      </div>
                      {isMultiCurrencyPeriod ? (
                        <CompactCurrencyList
                          byCurrency={cat.totalByCurrency}
                          isPrivate={isPrivate}
                          moreLabel={moreCurrenciesLabel}

                          className="shrink-0 pl-2"
                          valueClassName={isExcluded ? "text-destructive" : "text-foreground"}
                        />
                      ) : (
                        <span className={cn("text-xs font-bold font-mono tnum shrink-0 pl-2", isExcluded ? "text-destructive" : "text-foreground")}>{maskCurrency(formatCurrency(cat.total, reportCurrency), isPrivate)}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {excludeSection === "tags" && (
            <>
              <div className="relative">
                <Search className="z-10 w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-foreground-secondary pointer-events-none" />
                <input type="text" placeholder={t.reports.searchTagPlaceholder} value={tagSearchQuery} onChange={(e) => setTagSearchQuery(e.target.value)} className="glass-soft w-full pl-9 pr-8 py-2 text-xs rounded-xl focus:outline-none focus:ring-1 focus:ring-ring text-foreground placeholder:text-foreground-secondary" />
                {tagSearchQuery && <button type="button" onClick={() => setTagSearchQuery("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-foreground-secondary hover:text-foreground"><X className="w-3 h-3" /></button>}
              </div>
              <div className="max-h-75 overflow-y-auto space-y-2 pr-1">
                {filteredSheetTags.length === 0 ? (
                  <div className="py-8 text-center text-xs text-foreground-secondary">{t.reports.noDataDesc}</div>
                ) : filteredSheetTags.map((tag) => {
                  const isExcluded = excludedTags.includes(tag);
                  return (
                    <div key={tag} onClick={() => toggleExcludeTag(tag)} className={cn("flex items-center justify-between p-2.5 rounded-xl transition-all cursor-pointer select-none", isExcluded ? "border border-destructive/20 bg-destructive-muted" : "glass-soft hover:text-foreground")}>
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className={cn("w-4 h-4 rounded-md flex items-center justify-center border transition-colors shrink-0", isExcluded ? "bg-destructive border-destructive text-destructive-foreground" : "border-border bg-transparent")}>{isExcluded && <Check className="w-3 h-3 stroke-3" />}</div>
                        <span className={cn("text-xs font-bold truncate", isExcluded ? "line-through text-foreground-secondary" : "text-foreground")}>#{tag}</span>
                      </div>
                      {isExcluded && <span className="text-[9px] font-bold text-destructive uppercase tracking-wider">{t.reports.excluded}</span>}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {excludeSection === "transactions" && (
            <>
              <p className="text-xs text-foreground-secondary leading-relaxed">{t.reports.excludedTransactionsHint}</p>
              <div className="relative">
                <Search className="z-10 w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-foreground-secondary pointer-events-none" />
                <input type="text" placeholder={t.reports.searchTransactionPlaceholder} value={txSearchQuery} onChange={(e) => setTxSearchQuery(e.target.value)} className="glass-soft w-full pl-9 pr-8 py-2 text-xs rounded-xl focus:outline-none focus:ring-1 focus:ring-ring text-foreground placeholder:text-foreground-secondary" />
                {txSearchQuery && <button type="button" onClick={() => setTxSearchQuery("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-foreground-secondary hover:text-foreground"><X className="w-3 h-3" /></button>}
              </div>
              <div className="max-h-75 overflow-y-auto space-y-2 pr-1">
                {filteredSheetTransactions.length === 0 ? (
                  <div className="py-8 text-center text-xs text-foreground-secondary">{t.reports.noTransactions}</div>
                ) : filteredSheetTransactions.map((tx) => {
                  const isExcluded = excludedTransactionIds.includes(tx.id);
                  const desc = getCleanDescription(tx.description) || tx.category?.name || t.common.custom;
                  const txCurrency = tx.currency || tx.account?.currency || "IDR";
                  return (
                    <div key={tx.id} onClick={() => toggleExcludeTransaction(tx.id)} className={cn("flex items-center justify-between p-2.5 rounded-xl transition-all cursor-pointer select-none gap-2", isExcluded ? "border border-destructive/20 bg-destructive-muted" : "glass-soft hover:text-foreground")}>
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className={cn("w-4 h-4 rounded-md flex items-center justify-center border transition-colors shrink-0", isExcluded ? "bg-destructive border-destructive text-destructive-foreground" : "border-border bg-transparent")}>{isExcluded && <Check className="w-3 h-3 stroke-3" />}</div>
                        <div className="min-w-0">
                          <p className={cn("text-xs font-bold truncate", isExcluded ? "line-through text-foreground-secondary" : "text-foreground")}>{desc}</p>
                          <p className="text-[10px] text-foreground-secondary font-mono truncate">{format(parseISO(tx.transaction_date), "dd MMM yyyy", { locale: dateFnsLocale })} • {tx.category?.name || t.reports.uncategorized}</p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <span className={cn("text-xs font-bold font-mono tnum block", tx.type === "expense" ? "text-destructive" : "text-success")}>{tx.type === "expense" ? "-" : "+"}{maskCurrency(formatCurrency(tx.amount, txCurrency), isPrivate)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          <div className="pt-2 mt-1 border-t border-border flex gap-2">
            {totalExclusionCount > 0 && (
              <Button type="button" variant="outline" onClick={clearAllExclusions} className="py-2.5 px-3 rounded-xl font-bold text-xs cursor-pointer">
                <RotateCcw className="w-3.5 h-3.5" />
              </Button>
            )}
            <Button type="button" onClick={() => { setIsExcludeSheetOpen(false); setCategorySearchQuery(""); setTagSearchQuery(""); setTxSearchQuery(""); }} className="flex-1 py-2.5 rounded-xl font-bold text-xs bg-primary text-primary-foreground cursor-pointer">
              {t.reports.applyFilter.replace("{count}", String(totalExclusionCount))}
            </Button>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
