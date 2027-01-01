"use client";

import React, { useState, useMemo, useCallback, useId, useTransition, useEffect } from "react";
import { toast } from "sonner";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { openQuickAdd } from "@/lib/storage/quick-add";
import { EmptyState } from "@/components/ui/empty-state";
import { EnrichedTransaction, Account, Category } from "@/types/database";
import {
  formatCurrency,
  roundMoney,
} from "@/lib/utils/currency";
import { usePreferredCurrency } from "@/lib/storage/preferred-currency";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { useLanguage } from "@/lib/i18n/language-context";
import { getCleanDescription } from "@/lib/utils/description";
import { buildTransactionTags } from "@/lib/tags/tag-utils";
import { cn } from "@/lib/utils/cn";
import { usePrefersReducedMotion } from "@/lib/hooks/use-prefers-reduced-motion";
import { ViewportAnimation } from "@/components/ui/viewport-animation";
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
import { formatDateTime, instantToDateStringInTimeZone, zonedTodayLocalNoon } from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import {
  TrendingUp,
  Wallet,
  Calendar,
  AlertTriangle,
  CheckCircle2,
  PieChart as PieChartIcon,
} from "lucide-react";
import { CompactCurrencyList } from "@/components/ui/multi-currency-kpi";
import type { ReportPrintInsight } from "@/components/reports/reports-helpers";
import { ReportsKpiCards } from "@/components/reports/reports-kpi-cards";
import { ReportsInsights } from "@/components/reports/reports-insights";
import { ReportsCashflowTrend } from "@/components/reports/reports-cashflow-trend";
import { ReportsSpendingHeatmap } from "@/components/reports/reports-spending-heatmap";
import { ReportsCurrencySwitcher } from "@/components/reports/reports-currency-switcher";
import { ReportsHeaderControls } from "@/components/reports/reports-header-controls";
import { ReportsCategoryBreakdown } from "@/components/reports/reports-category-breakdown";
import { ReportsExcludeSheet } from "@/components/reports/reports-exclude-sheet";
import { Skeleton } from "@/components/ui/skeleton";

interface ReportsViewProps {
  transactions: EnrichedTransaction[];
  /** Active period from the URL (server-bounded fetch window). */
  period: PeriodType;
  customRange: { start: string; end: string };
  /** Effective timezone resolved server-side; defaults to the session context. */
  timeZone?: string;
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




export function ReportsView({ transactions, period, customRange, timeZone: timeZoneProp }: ReportsViewProps) {
  const { t, language } = useLanguage();
  const displayCurrency = usePreferredCurrency();
  const isPrivate = usePrivacyMode();
  const prefersReducedMotion = usePrefersReducedMotion();
  // Stable per-instance prefix keeps SVG gradient IDs collision-free.
  const chartUid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const moreCurrenciesLabel = useCallback((n: number) => `+${n}`, []);
  const dateFnsLocale = language === "id" ? idLocale : enUS;
  const contextTimeZone = useTimeZone();
  const timeZone = timeZoneProp ?? contextTimeZone;

  const [selectedTags, setSelectedTags] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    const raw = new URLSearchParams(window.location.search).get("tags") || "";
    return raw.split(",").map((s) => s.trim()).filter(Boolean);
  });
  const [categoryTab, setCategoryTab] = useState<"expense" | "income">(
    "expense",
  );
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<
    string | null
  >(null);
  const [lensCurrency, setLensCurrency] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    return new URLSearchParams(window.location.search).get("cur") || "";
  });
  const trendCurrency = lensCurrency;
  const donutCurrency = lensCurrency;
  const insightCurrency = lensCurrency;
  const setTrendCurrency = setLensCurrency;
  const setDonutCurrency = setLensCurrency;
  const setInsightCurrency = setLensCurrency;
  // Period + custom range are URL-driven (server fetches only the
  // bounded window for the active + prior period). Switching updates
  // the URL inside a transition so the current report stays visible
  // (dimmed) until the new window arrives.
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPeriodPending, startPeriodTransition] = useTransition();
  // Optimistic target period: the segmented control moves immediately
  // and the content area shows a skeleton (not the previous period
  // dimmed) until the new window arrives from the server. Exception:
  // "custom" first enters a picking state (picker visible, current
  // report still shown) and only navigates once dates are chosen.
  const [pendingPeriod, setPendingPeriod] = useState<PeriodType | null>(null);
  if (pendingPeriod && pendingPeriod === period) {
    setPendingPeriod(null);
  }
  const visiblePeriod = pendingPeriod ?? period;

  const updatePeriodParams = useCallback(
    (updates: Record<string, string | null>) => {
      const params = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(updates)) {
        if (value === null || value === "") params.delete(key);
        else params.set(key, value);
      }
      const qs = params.toString();
      startPeriodTransition(() => {
        router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
      });
    },
    [pathname, router, searchParams],
  );

  const handlePeriodChange = useCallback(
    (nextPeriod: PeriodType) => {
      if (isPeriodPending) return;
      if (nextPeriod === "custom") {
        // Pick dates first: reveal the range picker WITHOUT navigating.
        // No fetch/skeleton yet — the current report stays visible until
        // a complete range is chosen (handleCustomRangeChange). When
        // custom is already the active server period the picker is
        // already visible, so this is a no-op.
        setPendingPeriod("custom");
        return;
      }
      if (nextPeriod === period) {
        // Clicking the active preset while picking a custom range just
        // cancels picking — back to the visible period, no navigation.
        setPendingPeriod(null);
        return;
      }
      setPendingPeriod(nextPeriod);
      setSelectedCategoryFilter(null);
      updatePeriodParams({ period: nextPeriod === "this_month" ? null : nextPeriod });
    },
    [period, isPeriodPending, updatePeriodParams],
  );

  const handleCustomRangeChange = useCallback(
    (range: { start: string; end: string }) => {
      if (isPeriodPending) return;
      // The picker only fires onChange for a complete range (or clear),
      // so this navigation is the moment the fetch + skeleton start.
      // First entry into custom also resets the category drill-down,
      // matching the old click-Custom behaviour.
      if (period !== "custom") setSelectedCategoryFilter(null);
      setPendingPeriod("custom");
      updatePeriodParams({
        period: "custom",
        start: range.start || null,
        end: range.end || null,
      });
    },
    [period, isPeriodPending, updatePeriodParams],
  );
  const [excludedCategoryIds, setExcludedCategoryIds] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    const raw = new URLSearchParams(window.location.search).get("exclCats") || "";
    return raw.split(",").map((s) => s.trim()).filter(Boolean);
  });
  const [excludedTags, setExcludedTags] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    const raw = new URLSearchParams(window.location.search).get("exclTags") || "";
    return raw.split(",").map((s) => s.trim()).filter(Boolean);
  });
  const [excludedTransactionIds, setExcludedTransactionIds] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    const raw = new URLSearchParams(window.location.search).get("exclTx") || "";
    return raw.split(",").map((s) => s.trim()).filter(Boolean);
  });

  useEffect(() => {
    const params = new URLSearchParams(searchParams.toString());
    const setOrDel = (k: string, v: string) => {
      if (v) params.set(k, v);
      else params.delete(k);
    };
    setOrDel("tags", selectedTags.join(","));
    setOrDel("exclCats", excludedCategoryIds.join(","));
    setOrDel("exclTags", excludedTags.join(","));
    setOrDel("exclTx", excludedTransactionIds.join(","));
    setOrDel("cur", lensCurrency);
    const qs = params.toString();
    const current = searchParams.toString();
    if (qs !== current) {
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    }
  }, [
    selectedTags,
    excludedCategoryIds,
    excludedTags,
    excludedTransactionIds,
    lensCurrency,
    pathname,
    router,
    searchParams,
  ]);
  const [isExcludeSheetOpen, setIsExcludeSheetOpen] = useState<boolean>(false);
  const [sheetCategoryType, setSheetCategoryType] = useState<
    "expense" | "income"
  >("expense");
  const [categorySearchQuery, setCategorySearchQuery] = useState<string>("");
  const [tagSearchQuery, setTagSearchQuery] = useState<string>("");
  const [txSearchQuery, setTxSearchQuery] = useState<string>("");
  const [excludeSection, setExcludeSection] = useState<"categories" | "tags" | "transactions">("categories");
  const [insightSlideIdx, setInsightSlideIdx] = useState(0);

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

  const now = useMemo(() => zonedTodayLocalNoon(timeZone), [timeZone]);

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

  // Chart enter-animation reset key. Deliberately excludes categoryTab and
  // selectedCategoryFilter: those are selection states, not data changes,
  // and including them replayed every chart animation on any click.
  // Data-driven replays still happen via each chart's own data-bearing key
  // (percentages / chartData), which do change on tab or period switches.
  const reportChartResetKey = JSON.stringify([
    period,
    intervalStart.getTime(),
    intervalEnd.getTime(),
    selectedTags,
    excludedCategoryIds,
    excludedTags,
    excludedTransactionIds,
    trendCurrency,
    displayCurrency,
  ]);

  // Filter current & prior period transactions (with tag support)
  const currentPeriodTx = useMemo(() => {
    return transactions.filter((tx) => {
      try {
        const txDate = parseISO(instantToDateStringInTimeZone(tx.transaction_date, timeZone));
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
  }, [transactions, intervalStart, intervalEnd, selectedTags, timeZone]);

  const priorPeriodTx = useMemo(() => {
    return transactions.filter((tx) => {
      try {
        const txDate = parseISO(instantToDateStringInTimeZone(tx.transaction_date, timeZone));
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
  }, [transactions, priorIntervalStart, priorIntervalEnd, selectedTags, timeZone]);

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

  const rawPeriodCount = useMemo(() => {
    return transactions.filter((tx) => {
      try {
        const txDate = parseISO(instantToDateStringInTimeZone(tx.transaction_date, timeZone));
        return isWithinInterval(txDate, { start: intervalStart, end: intervalEnd });
      } catch {
        return false;
      }
    }).length;
  }, [transactions, intervalStart, intervalEnd, timeZone]);

  const visiblePeriodTxCount = useMemo(() => {
    return currentPeriodTx.filter((tx) => !isSavingsTransfer(tx) && !isExcludedTx(tx)).length;
  }, [currentPeriodTx, isExcludedTx]);

  const hasActiveReportFilters =
    selectedTags.length > 0 ||
    excludedCategoryIds.length > 0 ||
    excludedTags.length > 0 ||
    excludedTransactionIds.length > 0;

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
    const nowDate = now;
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
    now,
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
  // Prior net per native currency for the Net KPI sub-line (never summed across currencies).
  const priorNetByCurrency = useMemo(() => {
    const out: Record<string, number> = {};
    for (const [c, v] of Object.entries(priorIncomeByCurrency)) out[c] = (out[c] || 0) + v;
    for (const [c, v] of Object.entries(priorExpenseByCurrency)) out[c] = (out[c] || 0) - v;
    return out;
  }, [priorIncomeByCurrency, priorExpenseByCurrency]);
  // Scalar prior net display — render ONLY when periods are comparable in one currency.
  const kpiPriorNetDisplay = `${priorNetSavings >= 0 ? "+" : ""}${maskCurrency(formatCurrency(priorNetSavings, priorReportCurrency), isPrivate)}`;
  // Scalar prior savings rate — only when the prior period is single-currency with
  // activity; otherwise priorSavingsRate is a 0 fallback and must render as "—".
  const kpiPriorSavingsRate =
    priorPeriodCurrencies.length <= 1 && (priorTotalIncome > 0 || priorTotalExpense > 0)
      ? priorSavingsRate
      : null;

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

  // In multi-currency periods the donut/list are computed inside ONE selected
  // currency (nominal share there), never summed across currencies. Defaults
  // to the preferred display currency when present in the period.
  const effectiveDonutCurrency = useMemo(() => {
    if (donutCurrency && periodCurrencies.includes(donutCurrency)) {
      return donutCurrency;
    }
    if (periodCurrencies.includes(displayCurrency)) return displayCurrency;
    return periodCurrencies[0] || displayCurrency;
  }, [donutCurrency, periodCurrencies, displayCurrency]);

  // Insights in multi-currency periods are generated for ONE selected
  // currency at a time (chosen via the insights header switcher).
  const effectiveInsightCurrency = useMemo(() => {
    if (insightCurrency && periodCurrencies.includes(insightCurrency)) {
      return insightCurrency;
    }
    if (periodCurrencies.includes(displayCurrency)) return displayCurrency;
    return periodCurrencies[0] || displayCurrency;
  }, [insightCurrency, periodCurrencies, displayCurrency]);

  const breakdownDisplay = useMemo(() => {
    if (!isMultiCurrencyPeriod) return categoryBreakdown;
    const cur = effectiveDonutCurrency;
    const totalCur =
      categoryTab === "expense"
        ? expenseByCurrency[cur] || 0
        : incomeByCurrency[cur] || 0;
    return categoryBreakdown
      .map((cat) => {
        const value = cat.totalByCurrency[cur] || 0;
        return {
          ...cat,
          total: value,
          totalByCurrency: { [cur]: value },
          percentage: totalCur > 0 ? (value / totalCur) * 100 : 0,
        };
      })
      .filter((cat) => cat.total > 0)
      .sort((a, b) => b.total - a.total || b.count - a.count);
  }, [
    categoryBreakdown,
    isMultiCurrencyPeriod,
    effectiveDonutCurrency,
    categoryTab,
    expenseByCurrency,
    incomeByCurrency,
  ]);

  // Per-category delta vs prior period inside the effective donut currency,
  // shown as a sub-line on each category row. Empty when the prior period has
  // no activity in that currency (delta would be meaningless across currencies).
  const categoryDeltas = useMemo(() => {
    const cur = effectiveDonutCurrency;
    const priorByCat = new Map<string, number>();
    priorPeriodTx.forEach((tx) => {
      if (tx.type !== categoryTab || isSavingsTransfer(tx) || isExcludedTx(tx)) return;
      if ((tx.currency || tx.account?.currency || "IDR") !== cur) return;
      const catId = tx.category_id || "uncategorized";
      priorByCat.set(catId, (priorByCat.get(catId) || 0) + (Number(tx.amount) || 0));
    });
    if (priorByCat.size === 0) {
      return {} as Record<
        string,
        { delta: number; pct: number | null; isNew: boolean }
      >;
    }
    const map: Record<
      string,
      { delta: number; pct: number | null; isNew: boolean }
    > = {};
    breakdownDisplay.forEach((cat) => {
      const prior = priorByCat.get(cat.id) || 0;
      const delta = cat.total - prior;
      map[cat.id] = {
        delta,
        pct: prior > 0 ? (delta / prior) * 100 : null,
        isNew: prior === 0 && cat.total > 0,
      };
    });
    return map;
  }, [
    breakdownDisplay,
    priorPeriodTx,
    categoryTab,
    effectiveDonutCurrency,
    isExcludedTx,
  ]);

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
  } = useMemo(() => {
    let expSum = 0;
    let incSum = 0;
    const expByCur: Record<string, number> = {};
    const incByCur: Record<string, number> = {};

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
    });

    return {
      totalExcludedExpense: expSum,
      totalExcludedIncome: incSum,
      excludedExpenseByCurrency: expByCur,
      excludedIncomeByCurrency: incByCur,
    };
  }, [currentPeriodTx, isExcludedTx]);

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
        // Per-leg attribution (migration 056): credit each payment leg to its
        // own account/currency bucket. Falls back to one synthesized leg from
        // the parent when `payments` is missing/empty (pre-migration reads).
        const legs: Array<{
          account_id: string;
          amount: number;
          currency?: string | null;
          account?: Account | null;
        }> =
          tx.payments && tx.payments.length > 0
            ? tx.payments
            : [
                {
                  account_id: tx.account_id || "unknown",
                  amount: Number(tx.amount) || 0,
                  currency: tx.currency || tx.account?.currency || "IDR",
                  account: tx.account ?? null,
                },
              ];
        legs.forEach((leg) => {
          const accId = leg.account_id || "unknown";
          const legAccount =
            leg.account ??
            (leg.account_id === tx.account_id ? tx.account ?? null : null);
          const existing = map.get(accId) || {
            account: legAccount,
            total: 0,
            count: 0,
            totalByCurrency: {},
          };
          if (!existing.account && legAccount) existing.account = legAccount;
          const legCur =
            leg.currency || tx.currency || tx.account?.currency || "IDR";
          const amt = Number(leg.amount) || 0;
          existing.totalByCurrency[legCur] =
            (existing.totalByCurrency[legCur] || 0) + amt;
          existing.total += amt;
          existing.count += 1;
          map.set(accId, existing);
        });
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
    const isOtherGroup = selectedCategoryFilter === "__other__";
    const tailIds = isOtherGroup
      ? new Set(
          breakdownDisplay
            .filter((cat) => cat.percentage > 0)
            .slice(5)
            .map((cat) => cat.id),
        )
      : null;
    return currentPeriodTx
      .filter(
        (tx) =>
          (isOtherGroup
            ? tailIds!.has(tx.category_id || "uncategorized")
            : (tx.category_id || "uncategorized") === selectedCategoryFilter) &&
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
    breakdownDisplay,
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
      buckets.push({ start: cStart, end: endOfDay(cEnd), label: labelText });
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
          const tDate = parseISO(instantToDateStringInTimeZone(tx.transaction_date, timeZone));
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
  }, [timelineCurrencies, timelineBuckets, currentPeriodTx, isExcludedTx, timeZone]);

  // Single-currency period keeps the existing two-series chart on `reportCurrency`.
  const timelineData = timelineDataByCurrency[reportCurrency] ?? [];
  const selectedTrendCurrency = useMemo(() => {
    if (trendCurrency && timelineCurrencies.includes(trendCurrency)) return trendCurrency;
    if (timelineCurrencies.includes(displayCurrency)) return displayCurrency;
    if (timelineCurrencies.includes(reportCurrency)) return reportCurrency;
    return timelineCurrencies[0] || reportCurrency;
  }, [trendCurrency, timelineCurrencies, displayCurrency, reportCurrency]);

  // Donut shows at most 5 categories; the tail is grouped into one "Others"
  // slice so small slices stay clickable and slice colors don't repeat.
  const donutData = useMemo(() => {
    const visible = breakdownDisplay.filter((category) => category.percentage > 0);
    if (visible.length <= 5) return visible;
    const otherByCurrency: Record<string, number> = {};
    visible.slice(5).forEach((cat) => {
      Object.entries(cat.totalByCurrency).forEach(([cur, val]) => {
        otherByCurrency[cur] = (otherByCurrency[cur] || 0) + val;
      });
    });
    return [
      ...visible.slice(0, 5),
      {
        id: "__other__",
        category: null,
        total: visible.slice(5).reduce((sum, cat) => sum + cat.total, 0),
        count: visible.slice(5).reduce((sum, cat) => sum + cat.count, 0),
        totalByCurrency: otherByCurrency,
        color: "var(--token-foreground-muted)",
        percentage: visible
          .slice(5)
          .reduce((sum, cat) => sum + cat.percentage, 0),
      },
    ];
  }, [breakdownDisplay]);

  // Daily expense totals per currency for the spending calendar. Amounts stay
  // native per currency; the heatmap scales intensity within each currency.
  const heatmapData = useMemo(() => {
    const totalsByCurrency: Record<string, Record<string, number>> = {};
    const txByCurrencyDate = new Map<string, EnrichedTransaction[]>();
    currentPeriodTx.forEach((tx) => {
      if (tx.type !== "expense" || isSavingsTransfer(tx) || isExcludedTx(tx)) return;
      const cur = tx.currency || tx.account?.currency || "IDR";
      let dateKey: string;
      try {
        dateKey = instantToDateStringInTimeZone(tx.transaction_date, timeZone);
      } catch {
        return;
      }
      const byDate = totalsByCurrency[cur] || (totalsByCurrency[cur] = {});
      byDate[dateKey] = (byDate[dateKey] || 0) + (Number(tx.amount) || 0);
      const key = `${cur}|${dateKey}`;
      const bucket = txByCurrencyDate.get(key) || [];
      bucket.push(tx);
      txByCurrencyDate.set(key, bucket);
    });
    const maxByCurrency: Record<string, number> = {};
    Object.entries(totalsByCurrency).forEach(([cur, byDate]) => {
      maxByCurrency[cur] = Object.values(byDate).reduce(
        (max, value) => Math.max(max, value),
        0,
      );
    });
    return { totalsByCurrency, maxByCurrency, txByCurrencyDate };
  }, [currentPeriodTx, isExcludedTx, timeZone]);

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

    // Shared anomaly helpers (rule-based statistics; never scored across currencies).
    const expenseTxsFiltered = currentPeriodTx.filter(
      (tx) => tx.type === "expense" && !isSavingsTransfer(tx) && !isExcludedTx(tx),
    );
    const medianOf = (nums: number[]): number => {
      if (nums.length === 0) return 0;
      const sorted = [...nums].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    };
    const findOutlier = (txs: EnrichedTransaction[]) => {
      const amountsByCat = new Map<string, number[]>();
      txs.forEach((tx) => {
        const catId = tx.category_id || "uncategorized";
        const arr = amountsByCat.get(catId) || [];
        arr.push(Number(tx.amount) || 0);
        amountsByCat.set(catId, arr);
      });
      const candidates: { tx: EnrichedTransaction; ratio: number }[] = [];
      txs.forEach((tx) => {
        const amounts = amountsByCat.get(tx.category_id || "uncategorized") || [];
        if (amounts.length < 4) return;
        const median = medianOf(amounts);
        if (!(median > 0)) return;
        const ratio = (Number(tx.amount) || 0) / median;
        if (ratio >= 3) candidates.push({ tx, ratio });
      });
      candidates.sort((a, b) => b.ratio - a.ratio);
      return candidates[0] || null;
    };
    const findDuplicate = (txs: EnrichedTransaction[]) => {
      const groups = new Map<string, EnrichedTransaction[]>();
      txs.forEach((tx) => {
        const desc = (
          getCleanDescription(tx.description) ||
          tx.category?.name ||
          ""
        )
          .trim()
          .toLowerCase();
        if (!desc) return;
        const cur = tx.currency || tx.account?.currency || "IDR";
        const key = `${cur}|${desc}|${Number(tx.amount) || 0}`;
        const arr = groups.get(key) || [];
        arr.push(tx);
        groups.set(key, arr);
      });
      const candidates: { tx: EnrichedTransaction; count: number }[] = [];
      groups.forEach((arr) => {
        if (arr.length < 2) return;
        const times = arr
          .map((tx) => parseISO(tx.transaction_date).getTime())
          .filter((n) => Number.isFinite(n))
          .sort((a, b) => a - b);
        if (times.length < 2) return;
        const spanDays = (times[times.length - 1] - times[0]) / 86400000;
        if (spanDays > 3) return;
        candidates.push({ tx: arr[0], count: times.length });
      });
      candidates.sort(
        (a, b) =>
          b.count - a.count ||
          (Number(b.tx.amount) || 0) - (Number(a.tx.amount) || 0),
      );
      return candidates[0] || null;
    };
    const countUncategorized = (txs: EnrichedTransaction[]) =>
      txs.filter((tx) => !tx.category_id).length;

    // 8.7: Multi-currency historical periods must not be mixed with latest FX.
    // Scalar-based insights are skipped, but the strongest heuristics still run
    // per native currency (income/expenseByCurrency, category totalByCurrency):
    // amounts are never summed or converted across currencies. Weekend/no-spend
    // heuristics are intentionally not ported — per-currency no-spend days would
    // be misleading when spending happened in another currency the same day.
    const buildPerCurrencyInsights = (): SmartInsightItem[] => {
      const mcInsights: SmartInsightItem[] = [];
      const mcStyles = getStyles();

      // 1. Savings Rate / Buffer Health per currency
      [effectiveInsightCurrency].forEach((cur) => {
        const inc = incomeByCurrency[cur] || 0;
        const exp = expenseByCurrency[cur] || 0;
        if (!(inc > 0 || exp > 0)) return;
        const net = inc - exp;
        const rate = inc > 0 ? (net / inc) * 100 : -100;
        const title = t.reports.insightSavingsRateHealthTitle;
        if (rate >= 30) {
          mcInsights.push({
            id: `mc-savings-health-positive-${cur}`,
            type: "positive",
            icon: <CheckCircle2 className="w-3.5 h-3.5" />,
            title,
            badge: t.reports.savingsRateHealthy,
            description: t.reports.insightSavingsRateHealthyDesc.replace(
              "{rate}",
              rate.toFixed(1)
            ),
            ...mcStyles,
          });
        } else if (rate < 0 && exp > 0) {
          mcInsights.push({
            id: `mc-savings-health-deficit-${cur}`,
            type: "danger",
            icon: <AlertTriangle className="w-3.5 h-3.5" />,
            title,
            badge: t.reports.savingsRateDeficit,
            description: t.reports.insightSavingsRateDeficitDesc.replace(
              "{amount}",
              maskCurrency(formatCurrency(Math.abs(net), cur), isPrivate)
            ),
            ...mcStyles,
          });
        } else if (rate >= 0 && rate < 20 && inc > 0) {
          mcInsights.push({
            id: `mc-savings-health-warning-${cur}`,
            type: "warning",
            icon: <AlertTriangle className="w-3.5 h-3.5" />,
            title,
            badge: t.reports.savingsRateWarning,
            description: t.reports.insightSavingsRateWarningDesc.replace(
              "{rate}",
              rate.toFixed(1)
            ),
            ...mcStyles,
          });
        }
      });

      // Prior expense per currency + category (same-currency comparison only).
      const priorExpenseByCurCat = new Map<string, number>();
      priorPeriodTx.forEach((tx) => {
        if (tx.type === "expense" && !isSavingsTransfer(tx) && !isExcludedTx(tx)) {
          const catId = tx.category_id || "uncategorized";
          const cur = tx.currency || tx.account?.currency || "IDR";
          const val = Number(tx.amount) || 0;
          const key = `${cur}:${catId}`;
          priorExpenseByCurCat.set(key, (priorExpenseByCurCat.get(key) || 0) + val);
        }
      });

      // 2. Category Outflow Surge per currency (strongest spike per currency)
      [effectiveInsightCurrency].forEach((cur) => {
        const expCur = expenseByCurrency[cur] || 0;
        const priorExpCur = priorExpenseByCurrency[cur] || 0;
        // No same-currency prior baseline -> no spike claim.
        if (!(expCur > 0 && priorExpCur > 0)) return;
        const spikesForCur: { name: string; growth: number; diff: number }[] = [];
        allExpenseCategories.forEach((cat) => {
          const curVal = cat.totalByCurrency[cur] || 0;
          const priorVal = priorExpenseByCurCat.get(`${cur}:${cat.id}`) || 0;
          if (curVal > priorVal) {
            const diff = curVal - priorVal;
            const isNewCategory = priorVal === 0;
            const growth = isNewCategory ? 100 : ((curVal - priorVal) / priorVal) * 100;
            if (
              isNewCategory
                ? diff >= expCur * 0.1
                : growth >= 25 && diff >= expCur * 0.05
            ) {
              spikesForCur.push({
                name: cat.category?.name || t.reports.uncategorized,
                growth,
                diff,
              });
            }
          }
        });
        spikesForCur.sort((a, b) => b.diff - a.diff);
        const spike = spikesForCur[0];
        if (spike) {
          mcInsights.push({
            id: `mc-category-spike-${cur}`,
            type: "warning",
            icon: <TrendingUp className="w-3.5 h-3.5" />,
            title: t.reports.insightSpikeTitle,
            badge: `+${spike.growth.toFixed(0)}%`,
            description: t.reports.insightSpikeDesc
              .replace("{category}", spike.name)
              .replace("{growth}", spike.growth.toFixed(1))
              .replace(
                "{diff}",
                maskCurrency(formatCurrency(spike.diff, cur), isPrivate)
              ),
            ...mcStyles,
          });
        }
      });

      // 3. Dominant Expense Category per currency (>35% of that currency's outflow)
      [effectiveInsightCurrency].forEach((cur) => {
        const expCur = expenseByCurrency[cur] || 0;
        if (!(expCur > 0)) return;
        const topCategory = [...allExpenseCategories].sort(
          (a, b) =>
            (b.totalByCurrency[cur] || 0) - (a.totalByCurrency[cur] || 0)
        )[0];
        if (!topCategory) return;
        const topValue = topCategory.totalByCurrency[cur] || 0;
        if (!(topValue > 0)) return;
        const pct = (topValue / expCur) * 100;
        if (pct >= 35) {
          mcInsights.push({
            id: `mc-dominant-category-${cur}`,
            type: "highlight",
            icon: <PieChartIcon className="w-3.5 h-3.5" />,
            title: t.reports.insightDominantCategoryTitle,
            badge: `${pct.toFixed(0)}% Total`,
            description: t.reports.insightDominantCategoryDesc
              .replace(
                "{category}",
                topCategory.category?.name || t.reports.uncategorized
              )
              .replace("{pct}", pct.toFixed(1))
              .replace(
                "{amount}",
                maskCurrency(formatCurrency(topValue, cur), isPrivate)
              ),
            ...mcStyles,
          });
        }
      });

      // 4. Daily Burn Rate Trend per currency vs prior period (same currency)
      const priorDays = Math.max(
        1,
        differenceInCalendarDays(priorIntervalEnd, priorIntervalStart) + 1
      );
      [effectiveInsightCurrency].forEach((cur) => {
        const expCur = expenseByCurrency[cur] || 0;
        const priorExpCur = priorExpenseByCurrency[cur] || 0;
        if (!(expCur > 0 && priorExpCur > 0)) return;
        const burnCur = expCur / Math.max(1, elapsedDays);
        const priorBurnCur = priorExpCur / priorDays;
        if (!(burnCur > 0 && priorBurnCur > 0)) return;
        const burnDiff = burnCur - priorBurnCur;
        const burnPct = (burnDiff / priorBurnCur) * 100;
        if (burnPct <= -10) {
          mcInsights.push({
            id: `mc-burn-rate-improvement-${cur}`,
            type: "positive",
            icon: <CheckCircle2 className="w-3.5 h-3.5" />,
            title: t.reports.insightBurnRateImprovementTitle,
            badge: `${burnPct.toFixed(0)}% ${t.reports.perDay}`,
            description: t.reports.insightBurnRateImprovementDesc
              .replace(
                "{amount}",
                maskCurrency(
                  formatCurrency(Math.abs(burnDiff), cur),
                  isPrivate
                )
              )
              .replace("{pct}", Math.abs(burnPct).toFixed(1)),
            ...mcStyles,
          });
        } else if (burnPct >= 20) {
          // No absolute materiality gate here: the single-currency path's
          // 10000 threshold is IDR-biased and meaningless for USD/SGD.
          mcInsights.push({
            id: `mc-burn-rate-spike-${cur}`,
            type: "warning",
            icon: <TrendingUp className="w-3.5 h-3.5" />,
            title: t.reports.insightBurnRateSpikeTitle,
            badge: `+${burnPct.toFixed(0)}% ${t.reports.perDay}`,
            description: t.reports.insightBurnRateSpikeDesc
              .replace(
                "{amount}",
                maskCurrency(formatCurrency(Math.abs(burnDiff), cur), isPrivate)
              )
              .replace("{pct}", burnPct.toFixed(1)),
            ...mcStyles,
          });
        }
      });

      // 5. Single Big Ticket Outflow per currency
      topExpensesByCurrency
        .filter((group) => group.currency === effectiveInsightCurrency)
        .forEach((group) => {
        const cur = group.currency;
        const expCur = expenseByCurrency[cur] || 0;
        if (!(expCur > 0) || group.expenses.length <= 1) return;
        const topTx = group.expenses[0];
        const topExpenseAmount = Number(topTx.amount) || 0;
        if (!(topExpenseAmount > 0)) return;
        const bigTicketPct = (topExpenseAmount / expCur) * 100;
        if (bigTicketPct >= 28) {
          const cleanDesc =
            getCleanDescription(topTx.description) ||
            topTx.category?.name ||
            t.common.custom;
          mcInsights.push({
            id: `mc-big-ticket-outflow-${cur}`,
            type: "highlight",
            icon: <Wallet className="w-3.5 h-3.5" />,
            title: t.reports.insightBigTicketTitle,
            badge: `${bigTicketPct.toFixed(0)}% Total`,
            description: t.reports.insightBigTicketDesc
              .replace("{desc}", cleanDesc)
              .replace(
                "{amount}",
                maskCurrency(
                  formatCurrency(topExpenseAmount, cur),
                  isPrivate
                )
              )
              .replace("{pct}", bigTicketPct.toFixed(1)),
            ...mcStyles,
          });
        }
      });

      // 6-8. Outlier, possible duplicate, and uncategorized hygiene per currency
      [effectiveInsightCurrency].forEach((cur) => {
        const txCur = expenseTxsFiltered.filter(
          (tx) => (tx.currency || tx.account?.currency || "IDR") === cur,
        );
        if (txCur.length === 0) return;

        const outlier = findOutlier(txCur);
        if (outlier) {
          const cleanDesc =
            getCleanDescription(outlier.tx.description) ||
            outlier.tx.category?.name ||
            t.common.custom;
          mcInsights.push({
            id: `mc-outlier-${cur}`,
            type: "highlight",
            icon: <AlertTriangle className="w-3.5 h-3.5" />,
            title: t.reports.insightOutlierTitle,
            badge: `${outlier.ratio.toFixed(1)}x`,
            description: t.reports.insightOutlierDesc
              .replace("{desc}", cleanDesc)
              .replace(
                "{amount}",
                maskCurrency(
                  formatCurrency(Number(outlier.tx.amount) || 0, cur),
                  isPrivate,
                ),
              )
              .replace("{multiple}", outlier.ratio.toFixed(1))
              .replace(
                "{category}",
                outlier.tx.category?.name || t.reports.uncategorized,
              ),
            ...mcStyles,
          });
        }

        const dup = findDuplicate(txCur);
        if (dup) {
          const cleanDesc =
            getCleanDescription(dup.tx.description) ||
            dup.tx.category?.name ||
            t.common.custom;
          mcInsights.push({
            id: `mc-duplicate-${cur}`,
            type: "warning",
            icon: <AlertTriangle className="w-3.5 h-3.5" />,
            title: t.reports.insightDuplicateTitle,
            badge: `${dup.count}x`,
            description: t.reports.insightDuplicateDesc
              .replace("{desc}", cleanDesc)
              .replace(
                "{amount}",
                maskCurrency(
                  formatCurrency(Number(dup.tx.amount) || 0, cur),
                  isPrivate,
                ),
              )
              .replace("{count}", String(dup.count)),
            ...mcStyles,
          });
        }

        const uncatCount = countUncategorized(txCur);
        const uncatPct = (uncatCount / txCur.length) * 100;
        if (uncatCount >= 5 && uncatPct >= 20) {
          mcInsights.push({
            id: `mc-uncategorized-${cur}`,
            type: "warning",
            icon: <AlertTriangle className="w-3.5 h-3.5" />,
            title: t.reports.insightUncategorizedTitle,
            badge: `${uncatPct.toFixed(0)}%`,
            description: t.reports.insightUncategorizedDesc
              .replace("{count}", String(uncatCount))
              .replace("{pct}", uncatPct.toFixed(1)),
            ...mcStyles,
          });
        }
      });

      // Fallback if no per-currency condition met but the period has activity.
      const hasActivity =
        (incomeByCurrency[effectiveInsightCurrency] || 0) > 0 ||
        (expenseByCurrency[effectiveInsightCurrency] || 0) > 0;
      if (mcInsights.length === 0 && hasActivity) {
        mcInsights.push({
          id: "mc-balanced-insight",
          type: "neutral",
          icon: <CheckCircle2 className="w-3.5 h-3.5" />,
          title: t.reports.insightBalancedTitle,
          badge: t.reports.activePeriod,
          description: t.reports.insightBalancedDesc,
          ...mcStyles,
        });
      }

      return mcInsights;
    };

    if (isMultiCurrencyPeriod || !canComparePeriodsByCurrency) {
      return buildPerCurrencyInsights();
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
          const d = parseISO(instantToDateStringInTimeZone(tx.transaction_date, timeZone));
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
              instantToDateStringInTimeZone(tx.transaction_date, timeZone)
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

    // 8. Outlier Transaction (amount >= 3x its category median, category has >= 4 txs)
    const singleOutlier = findOutlier(expenseTxsFiltered);
    if (singleOutlier) {
      const cleanDesc =
        getCleanDescription(singleOutlier.tx.description) ||
        singleOutlier.tx.category?.name ||
        t.common.custom;
      insights.push({
        id: "outlier-transaction",
        type: "highlight",
        icon: <AlertTriangle className="w-3.5 h-3.5" />,
        title: t.reports.insightOutlierTitle,
        badge: `${singleOutlier.ratio.toFixed(1)}x`,
        description: t.reports.insightOutlierDesc
          .replace("{desc}", cleanDesc)
          .replace(
            "{amount}",
            maskCurrency(
              formatCurrency(Number(singleOutlier.tx.amount) || 0, reportCurrency),
              isPrivate,
            ),
          )
          .replace("{multiple}", singleOutlier.ratio.toFixed(1))
          .replace(
            "{category}",
            singleOutlier.tx.category?.name || t.reports.uncategorized,
          ),
        ...getStyles(),
      });
    }

    // 9. Possible Duplicate (same description + amount within 3 days)
    const singleDuplicate = findDuplicate(expenseTxsFiltered);
    if (singleDuplicate) {
      const cleanDesc =
        getCleanDescription(singleDuplicate.tx.description) ||
        singleDuplicate.tx.category?.name ||
        t.common.custom;
      insights.push({
        id: "possible-duplicate",
        type: "warning",
        icon: <AlertTriangle className="w-3.5 h-3.5" />,
        title: t.reports.insightDuplicateTitle,
        badge: `${singleDuplicate.count}x`,
        description: t.reports.insightDuplicateDesc
          .replace("{desc}", cleanDesc)
          .replace(
            "{amount}",
            maskCurrency(
              formatCurrency(Number(singleDuplicate.tx.amount) || 0, reportCurrency),
              isPrivate,
            ),
          )
          .replace("{count}", String(singleDuplicate.count)),
        ...getStyles(),
      });
    }

    // 10. Uncategorized Hygiene (>= 20% of expense transactions, at least 5)
    if (expenseTxsFiltered.length > 0) {
      const uncatCount = countUncategorized(expenseTxsFiltered);
      const uncatPct = (uncatCount / expenseTxsFiltered.length) * 100;
      if (uncatCount >= 5 && uncatPct >= 20) {
        insights.push({
          id: "uncategorized-hygiene",
          type: "warning",
          icon: <AlertTriangle className="w-3.5 h-3.5" />,
          title: t.reports.insightUncategorizedTitle,
          badge: `${uncatPct.toFixed(0)}%`,
          description: t.reports.insightUncategorizedDesc
            .replace("{count}", String(uncatCount))
            .replace("{pct}", uncatPct.toFixed(1)),
          ...getStyles(),
        });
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
    incomeByCurrency,
    expenseByCurrency,
    priorExpenseByCurrency,
    elapsedDays,
    topExpensesByCurrency,
    effectiveInsightCurrency,
    timeZone,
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
      autoTable(doc, {
        ...tableOpts,
        startY: y,
        head: [[t.reports.pdfMetric, isMultiCurrencyPeriod ? (language === "en" ? "Amount" : "Nominal") : `Amount (${reportCurrency})`]],
        body: [
          [t.reports.totalIncome, fmtMaybePerCurrency(incomeByCurrency, totalIncome, { prefix: "+" })],
          [t.reports.totalExpense, fmtMaybePerCurrency(expenseByCurrency, totalExpense, { prefix: "-" })],
          [t.reports.pdfNetSavings, fmtMaybePerCurrency(netByCurPdf, netSavings)],
          [t.reports.savingsRate, isMultiCurrencyPeriod ? periodCurrencies.map((cur) => { const inc = incomeByCurrency[cur] || 0; const exp = expenseByCurrency[cur] || 0; if (inc === 0 && exp === 0) return null; const r = inc > 0 ? ((inc - exp) / inc) * 100 : exp > 0 ? -100 : 0; return `${cur} ${r >= 0 ? "+" : ""}${r.toFixed(1)}%`; }).filter(Boolean).join(" · ") : `${savingsRate.toFixed(1)}%`],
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

      doc.setFontSize(7);
      doc.setTextColor(148, 163, 184);
      doc.text(t.reports.pdfFooter, margin, y + 4);
      pdfSave(doc);
      toast.success(t.reports.pdfSuccess);
    } catch (e) {
      console.error("Failed to generate PDF:", e);
      toast.error(t.reports.pdfError);
    } finally {
      setIsGeneratingPdf(false);
    }

    function pdfSave(pdfDoc: InstanceType<typeof import("jspdf").jsPDF>) {
      // Range-aware filename: a single calendar month keeps the short
      // MMM-yyyy form; custom/multi-month ranges get an explicit span.
      const sameMonth =
        intervalStart.getFullYear() === intervalEnd.getFullYear() &&
        intervalStart.getMonth() === intervalEnd.getMonth();
      const rangeLabel = sameMonth
        ? format(intervalStart, "MMM-yyyy", { locale: dateFnsLocale })
        : `${format(intervalStart, "yyyyMMdd", { locale: dateFnsLocale })}-${format(intervalEnd, "yyyyMMdd", { locale: dateFnsLocale })}`;
      pdfDoc.save(`Pocketly-Financial-Report-${rangeLabel}.pdf`);
    }
  };

  return (
    <div aria-busy={isPeriodPending}>
      {/* Interactive report UI. The PDF button generates the statement via jsPDF;
          a manual browser print falls back to this layout (buttons are print-hidden). */}
      <div className="flex flex-col gap-6">
        <ReportsHeaderControls
          onPrint={handlePrint}
          isGeneratingPdf={isGeneratingPdf}
          period={visiblePeriod}
          onPeriodChange={handlePeriodChange}
          availableTags={availableTags}
          selectedTags={selectedTags}
          onSelectedTagsChange={(nextTags) => {
            setSelectedTags(nextTags);
            setSelectedCategoryFilter(null);
          }}
          onClearSelectedTags={() => setSelectedTags([])}
          categoryTab={categoryTab}
          onOpenExcludeSheet={() => {
            setSheetCategoryType(categoryTab);
            setIsExcludeSheetOpen(true);
          }}
          totalExclusionCount={totalExclusionCount}
          customRange={customRange}
          onCustomRangeChange={handleCustomRangeChange}
          isMultiCurrencyPeriod={isMultiCurrencyPeriod}
          excludedExpenseByCurrency={excludedExpenseByCurrency}
          excludedIncomeByCurrency={excludedIncomeByCurrency}
          totalExcludedExpense={totalExcludedExpense}
          totalExcludedIncome={totalExcludedIncome}
          reportCurrency={reportCurrency}
          excludedCategoryIds={excludedCategoryIds}
          excludedTags={excludedTags}
          excludedTransactionIds={excludedTransactionIds}
          onClearAllExclusions={clearAllExclusions}
          moreCurrenciesLabel={moreCurrenciesLabel}
        />

        {isPeriodPending ? (
          <ReportsContentSkeleton />
        ) : rawPeriodCount === 0 ? (
          <div className="flex flex-col items-center gap-2">
            <div className="w-full">
              <EmptyState
                icon="CalendarX2"
                title={t.reports.emptyPeriodTitle}
                description={t.reports.emptyPeriodDesc}
                actionLabel={t.quickAdd.title}
                onAction={() => openQuickAdd()}
                secondaryActionLabel={t.reports.importStatement}
                onSecondaryAction={() => router.push("/settings/import-mutation")}
                mascot="search"
              />
            </div>
            {visiblePeriod !== "this_month" ? (
              <button
                type="button"
                onClick={() => handlePeriodChange("this_month")}
                className="text-xs font-semibold text-foreground-secondary underline underline-offset-4 hover:text-foreground transition-colors"
              >
                {t.reports.backToThisMonth}
              </button>
            ) : null}
          </div>
        ) : visiblePeriodTxCount === 0 ? (
          <EmptyState
            icon="FilterX"
            title={t.reports.emptyFilteredTitle}
            description={t.reports.emptyFilteredDesc}
            actionLabel={t.reports.resetFilters}
            onAction={() => {
              setSelectedTags([]);
              setExcludedCategoryIds([]);
              setExcludedTags([]);
              setExcludedTransactionIds([]);
            }}
            mascot="search"
          />
        ) : (
          <>
        <ReportsKpiCards
          isMultiCurrencyPeriod={isMultiCurrencyPeriod}
          periodCurrencies={periodCurrencies}
          incomeByCurrency={incomeByCurrency}
          expenseByCurrency={expenseByCurrency}
          savingsRate={savingsRate}
          priorSavingsRate={kpiPriorSavingsRate}
          kpiIncomeDisplay={kpiIncomeDisplay}
          kpiExpenseDisplay={kpiExpenseDisplay}
          kpiNetDisplay={kpiNetDisplay}
          netSavings={netSavings}
          kpiNetByCurrency={kpiNetByCurrency}
          kpiPriorNetDisplay={kpiPriorNetDisplay}
          priorNetByCurrency={priorNetByCurrency}
          canComparePeriodsByCurrency={canComparePeriodsByCurrency}
          incomeGrowthPct={incomeGrowthPct}
          expenseGrowthPct={expenseGrowthPct}
          priorPeriodLabel={priorPeriodLabel}
          moreCurrenciesLabel={moreCurrenciesLabel}
        />

        <ReportsInsights
          smartInsights={smartInsights}
          insightSlideIdx={insightSlideIdx}
          onInsightSlideChange={setInsightSlideIdx}
          currencySwitcher={
            <ReportsCurrencySwitcher
              variant="dropdownAbove3"
              className="self-start"
              currencies={periodCurrencies}
              selected={effectiveInsightCurrency}
              onChange={(cur) => {
                setInsightCurrency(cur);
                setInsightSlideIdx(0);
              }}
            />
          }
        />

        <ReportsCashflowTrend
          isMultiCurrencyPeriod={isMultiCurrencyPeriod}
          timelineDataByCurrency={timelineDataByCurrency}
          selectedTrendCurrency={selectedTrendCurrency}
          timelineData={timelineData}
          reportCurrency={reportCurrency}
          timelineCurrencies={timelineCurrencies}
          onTrendCurrencyChange={setTrendCurrency}
          chartUid={chartUid}
          reportChartResetKey={reportChartResetKey}
          prefersReducedMotion={prefersReducedMotion}
        />

        <ReportsCategoryBreakdown
          categoryTab={categoryTab}
          onCategoryTabChange={(tab) => {
            setCategoryTab(tab);
            setSelectedCategoryFilter(null);
          }}
          selectedCategoryFilter={selectedCategoryFilter}
          onSelectedCategoryFilterChange={setSelectedCategoryFilter}
          donutData={donutData}
          categoryBreakdown={breakdownDisplay}
          categoryDeltas={categoryDeltas}
          priorPeriodLabel={priorPeriodLabel}
          donutCurrencies={periodCurrencies}
          selectedDonutCurrency={effectiveDonutCurrency}
          onDonutCurrencyChange={(cur) => {
            setDonutCurrency(cur);
            setSelectedCategoryFilter(null);
          }}
          chartUid={chartUid}
          reportChartResetKey={reportChartResetKey}
          prefersReducedMotion={prefersReducedMotion}
          isMultiCurrencyPeriod={isMultiCurrencyPeriod}
          expenseByCurrency={expenseByCurrency}
          incomeByCurrency={incomeByCurrency}
          totalExpense={totalExpense}
          totalIncome={totalIncome}
          reportCurrency={reportCurrency}
          displayCurrency={displayCurrency}
          dateFnsLocale={dateFnsLocale}
          displayedCategoryTransactions={displayedCategoryTransactions}
          excludedCategoryIds={excludedCategoryIds}
          onOpenExcludeSheet={() => {
            setSheetCategoryType(categoryTab);
            setIsExcludeSheetOpen(true);
          }}
          moreCurrenciesLabel={moreCurrenciesLabel}
        />

        <ReportsSpendingHeatmap
          totalsByCurrency={heatmapData.totalsByCurrency}
          maxByCurrency={heatmapData.maxByCurrency}
          txByCurrencyDate={heatmapData.txByCurrencyDate}
          intervalStart={intervalStart}
          intervalEnd={intervalEnd}
          dateFnsLocale={dateFnsLocale}
          timeZone={timeZone}
          selectedCurrency={lensCurrency}
          onCurrencyChange={setLensCurrency}
        />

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
                    <div className="w-full h-1.5 rounded-full celestial-bar-track overflow-hidden">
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
                              "h-full celestial-bar-primary rounded-full transition-[width] duration-700 ease-in-out",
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
          </>
        )}
      </div>

      <ReportsExcludeSheet
        isExcludeSheetOpen={isExcludeSheetOpen}
        onClose={() => {
          setIsExcludeSheetOpen(false);
          setCategorySearchQuery("");
          setTagSearchQuery("");
          setTxSearchQuery("");
        }}
        excludeSection={excludeSection}
        onExcludeSectionChange={setExcludeSection}
        excludedCategoryIds={excludedCategoryIds}
        excludedTags={excludedTags}
        excludedTransactionIds={excludedTransactionIds}
        sheetCategoryType={sheetCategoryType}
        onSheetCategoryTypeChange={setSheetCategoryType}
        categorySearchQuery={categorySearchQuery}
        onCategorySearchQueryChange={setCategorySearchQuery}
        tagSearchQuery={tagSearchQuery}
        onTagSearchQueryChange={setTagSearchQuery}
        txSearchQuery={txSearchQuery}
        onTxSearchQueryChange={setTxSearchQuery}
        filteredSheetCategories={filteredSheetCategories}
        filteredSheetTags={filteredSheetTags}
        filteredSheetTransactions={filteredSheetTransactions}
        onToggleExcludeCategory={toggleExcludeCategory}
        onToggleExcludeTag={toggleExcludeTag}
        onToggleExcludeTransaction={toggleExcludeTransaction}
        isMultiCurrencyPeriod={isMultiCurrencyPeriod}
        reportCurrency={reportCurrency}
        moreCurrenciesLabel={moreCurrenciesLabel}
        dateFnsLocale={dateFnsLocale}
        onClearAllExclusions={clearAllExclusions}
        totalExclusionCount={totalExclusionCount}
      />
    </div>
  );
}

/** Content skeleton while a new period window is being fetched
 *  (mirrors the section stack: KPI cards, insights, trend, breakdown,
 *  calendar, account utilization). Header controls stay mounted above it. */
function ReportsContentSkeleton() {
  return (
    <div className="flex flex-col gap-6 animate-in fade-in-50 duration-150" aria-hidden="true">
      {/* KPI cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="glass flex min-w-0 flex-col gap-1.5 rounded-xl p-4">
            <div className="flex min-h-7 items-center">
              <Skeleton className="h-3 w-20 rounded-md glass-soft" />
            </div>
            <div className="flex min-h-7 items-center">
              <Skeleton className="h-6 w-28 max-w-full rounded-md glass-soft" />
            </div>
            <div className="flex items-center gap-1">
              <Skeleton className="h-2.5 w-16 rounded-md glass-soft" />
              <Skeleton className="h-2.5 w-10 rounded-md glass-soft" />
            </div>
          </div>
        ))}
      </div>

      {/* Smart insights */}
      <div className="glass flex min-w-0 flex-col gap-3.5 rounded-xl p-5">
        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Skeleton className="h-6 w-6 shrink-0 rounded-md glass-soft" />
            <Skeleton className="h-3.5 w-32 rounded-md glass-soft" />
          </div>
          <Skeleton className="h-8 w-36 max-w-full rounded-lg glass-soft" />
        </div>
        <div className="overflow-hidden">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {[1, 2].map((i) => (
              <div
                key={i}
                className={`glass-soft flex-col gap-2.5 rounded-xl p-3.5 ${i === 1 ? "flex" : "hidden md:flex"}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <Skeleton className="h-6 w-6 shrink-0 rounded-lg glass" />
                    <Skeleton className="h-3 w-24 rounded-md glass" />
                  </div>
                  <Skeleton className="h-5 w-14 shrink-0 rounded-md glass" />
                </div>
                <Skeleton className="h-3 w-full rounded-md glass" />
                <Skeleton className="h-3 w-4/5 rounded-md glass" />
              </div>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-center gap-1.5 pt-1">
          <Skeleton className="h-1.5 w-5 rounded-full" />
          <Skeleton className="h-1.5 w-1.5 rounded-full" />
          <Skeleton className="h-1.5 w-1.5 rounded-full" />
        </div>
      </div>

      {/* Cashflow trend */}
      <div className="glass flex min-w-0 flex-col gap-4 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Skeleton className="h-4 w-36 rounded-md glass-soft" />
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5">
              <Skeleton className="h-2 w-2 rounded-full glass-soft" />
              <Skeleton className="h-2.5 w-10 rounded-md glass-soft" />
            </div>
            <div className="flex items-center gap-1.5">
              <Skeleton className="h-2 w-2 rounded-full glass-soft" />
              <Skeleton className="h-2.5 w-10 rounded-md glass-soft" />
            </div>
          </div>
        </div>
        <Skeleton className="h-[200px] w-full rounded-xl glass-soft" />
      </div>

      {/* Donut + Category breakdown */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="glass flex min-w-0 flex-col items-center justify-between gap-4 rounded-xl p-5 lg:col-span-5">
          <div className="flex w-full items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Skeleton className="h-4 w-4 shrink-0 rounded-md glass-soft" />
              <Skeleton className="h-4 w-36 rounded-md glass-soft" />
            </div>
          </div>
          <Skeleton className="h-8 w-60 max-w-full rounded-xl glass-soft" />
          <Skeleton className="h-[240px] w-[240px] max-w-full rounded-full glass-soft" />
          <Skeleton className="h-2.5 w-40 rounded-md glass-soft" />
        </div>

        <div className="glass flex min-w-0 flex-col gap-4 rounded-xl p-5 lg:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-4 w-36 rounded-md glass-soft" />
            <Skeleton className="h-3 w-20 rounded-md glass-soft" />
          </div>
          <div className="flex flex-col gap-2.5">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="glass-soft flex flex-col gap-1.5 rounded-lg p-2.5">
                <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <Skeleton className="h-2.5 w-2.5 shrink-0 rounded-full glass" />
                    <Skeleton className="h-6 w-6 shrink-0 rounded-md glass" />
                    <Skeleton className="h-3 w-24 rounded-md glass" />
                  </div>
                  <div className="flex shrink-0 items-center gap-2 self-end sm:self-auto">
                    <Skeleton className="h-3 w-16 rounded-md glass" />
                    <Skeleton className="h-2.5 w-10 rounded-md glass" />
                  </div>
                </div>
                <Skeleton className="h-1.5 w-full rounded-full glass" />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Spending calendar */}
      <div className="glass flex min-w-0 flex-col gap-4 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Skeleton className="h-4 w-4 shrink-0 rounded glass-soft" />
            <Skeleton className="h-3.5 w-36 rounded-md glass-soft" />
          </div>
          <Skeleton className="h-7 w-28 rounded-lg glass-soft" />
        </div>
        <div className="overflow-x-auto pb-2">
          <div className="mx-auto w-full max-w-[640px] px-1">
            <Skeleton className="h-3 w-24 rounded-md glass-soft" />
            <div className="mt-2 grid grid-cols-7 gap-1">
              {Array.from({ length: 7 }).map((_, i) => (
                <Skeleton key={i} className="h-2 rounded glass-soft" />
              ))}
            </div>
            <div className="mt-1 grid grid-cols-7 gap-1">
              {Array.from({ length: 35 }).map((_, i) => (
                <Skeleton key={i} className="h-9 rounded-md glass-soft sm:h-10" />
              ))}
            </div>
          </div>
        </div>
        <div className="flex justify-center">
          <Skeleton className="h-2.5 w-56 max-w-full rounded-md glass-soft" />
        </div>
      </div>

      {/* Account utilization */}
      <div className="glass flex min-w-0 flex-col gap-4 rounded-xl p-5">
        <div className="flex items-center justify-between gap-2">
          <Skeleton className="h-4 w-32 rounded-md glass-soft" />
          <Skeleton className="h-3 w-14 rounded-md glass-soft" />
        </div>
        <div className="flex flex-col gap-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="flex flex-col gap-1.5">
              <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Skeleton className="h-6 w-6 shrink-0 rounded-md glass-soft" />
                  <Skeleton className="h-3 w-24 rounded-md glass-soft" />
                </div>
                <div className="flex shrink-0 items-center gap-2 self-end sm:self-auto">
                  <Skeleton className="h-3 w-16 rounded-md glass-soft" />
                  <Skeleton className="h-2.5 w-8 rounded-md glass-soft" />
                </div>
              </div>
              <Skeleton className="h-1.5 w-full rounded-full glass-soft" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
