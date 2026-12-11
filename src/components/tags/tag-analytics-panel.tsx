"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Check, ChevronDown, Hash, RotateCcw, Search, SlidersHorizontal, X } from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";
import type { TagStat } from "@/actions/tag-analytics";
import { getTagAnalytics, type TagAnalytics } from "@/actions/tag-analytics";
import { formatCurrency } from "@/lib/utils/currency";
import { getCleanDescription } from "@/lib/utils/description";
import { formatDate, instantToDateStringInTimeZone } from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { cn } from "@/lib/utils/cn";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { usePreferredCurrency } from "@/lib/storage/preferred-currency";

interface Props {
  stats: TagStat[];
  initialAnalytics: TagAnalytics | null;
  rates?: Record<string, number> | null;
}

export function TagAnalyticsPanel({ stats, initialAnalytics, rates }: Props) {
  const ratesMissing = !rates || Object.keys(rates).length === 0;

  const { t, language } = useLanguage();
  const isPrivate = usePrivacyMode();
  const preferredCurrency = usePreferredCurrency();
  const timeZone = useTimeZone();
  const monthFormatter = new Intl.DateTimeFormat(language === "id" ? "id-ID" : "en-US", {
    month: "short",
    year: "numeric",
  });
  const formatMonth = (month: string) => {
    const [year, monthIndex] = month.split("-").map(Number);
    if (!year || !monthIndex) return month;
    return monthFormatter.format(new Date(year, monthIndex - 1, 1));
  };
  const [selected, setSelected] = useState(initialAnalytics?.tag ?? "all");
  const [analytics, setAnalytics] = useState<TagAnalytics | null>(initialAnalytics);
  const [isLoading, setIsLoading] = useState(false);
  const [excludedCategoryNames, setExcludedCategoryNames] = useState<string[]>([]);
  const [excludedTransactionIds, setExcludedTransactionIds] = useState<string[]>([]);
  const [isExclusionSheetOpen, setIsExclusionSheetOpen] = useState(false);
  const [excludeSection, setExcludeSection] = useState<"categories" | "transactions">("categories");
  const [categorySearch, setCategorySearch] = useState("");
  const [txSearch, setTxSearch] = useState("");
  const [monthCurrencyFilter, setMonthCurrencyFilter] = useState("all");
  const [expandedMonths, setExpandedMonths] = useState<Set<string>>(new Set());
  // Per-tag analytics cache for this panel session: re-selecting a tag
  // previously re-ran the server aggregation every time. Seeded with the
  // server-provided initial analytics; mutations happen in other tabs
  // (which remount this panel with fresh server props), so no explicit
  // invalidation is needed here.
  const [analyticsCache] = useState(() => {
    const cache = new Map<string, TagAnalytics>();
    if (initialAnalytics) cache.set(initialAnalytics.tag, initialAnalytics);
    return cache;
  });
  const selectRequestRef = useRef(0);

  const resetExclusions = () => {
    setExcludedCategoryNames([]);
    setExcludedTransactionIds([]);
    setCategorySearch("");
    setTxSearch("");
  };

  const handleSelect = async (value: string) => {
    setSelected(value);
    resetExclusions();
    setMonthCurrencyFilter("all");
    setExpandedMonths(new Set());
    if (value === "all") {
      setAnalytics(null);
      return;
    }
    const cached = analyticsCache.get(value);
    if (cached) {
      setAnalytics(cached);
      setIsLoading(false);
      return;
    }
    const requestId = ++selectRequestRef.current;
    setIsLoading(true);
    const result = await getTagAnalytics(value);
    if (result) analyticsCache.set(value, result);
    if (selectRequestRef.current !== requestId) return;
    setIsLoading(false);
    setAnalytics(result);
  };

  const filtered = useMemo(() => {
    if (!analytics) return null;
    const excludedCatSet = new Set(excludedCategoryNames);
    const excludedTxSet = new Set(excludedTransactionIds);
    const txs = analytics.transactions.filter(
      (tx) => !excludedCatSet.has(tx.categoryName) && !excludedTxSet.has(tx.id),
    );

    const totalsByCurrency: Record<string, { income: number; expense: number }> = {};
    const categoryMap = new Map<string, { categoryName: string; count: number; totalsByCurrency: Record<string, number> }>();
    const monthMap = new Map<string, { month: string; income: number; expense: number; currency: string }>();

    for (const tx of txs) {
      if (!totalsByCurrency[tx.currency]) totalsByCurrency[tx.currency] = { income: 0, expense: 0 };
      if (tx.type === "income") totalsByCurrency[tx.currency].income += tx.amount;
      else totalsByCurrency[tx.currency].expense += tx.amount;

      if (!categoryMap.has(tx.categoryName)) {
        categoryMap.set(tx.categoryName, { categoryName: tx.categoryName, count: 0, totalsByCurrency: {} });
      }
      const slice = categoryMap.get(tx.categoryName)!;
      slice.count += 1;
      slice.totalsByCurrency[tx.currency] = (slice.totalsByCurrency[tx.currency] ?? 0) + tx.amount;

      const month = instantToDateStringInTimeZone(tx.date, timeZone).substring(0, 7);
      const monthKey = `${month}|${tx.currency}`;
      if (!monthMap.has(monthKey)) monthMap.set(monthKey, { month, income: 0, expense: 0, currency: tx.currency });
      const point = monthMap.get(monthKey)!;
      if (tx.type === "income") point.income += tx.amount;
      else point.expense += tx.amount;
    }

    return {
      count: txs.length,
      totalsByCurrency,
      byCategory: Array.from(categoryMap.values()).sort(
        (a, b) => b.count - a.count || a.categoryName.localeCompare(b.categoryName),
      ),
      byMonth: Array.from(monthMap.values()).sort((a, b) => a.month.localeCompare(b.month)),
      recent: txs.slice(0, 20),
    };
  }, [analytics, excludedCategoryNames, excludedTransactionIds, timeZone]);

  const filteredTransactions = useMemo(() => {
    if (!analytics) return [];
    const q = txSearch.trim().toLowerCase();
    return analytics.transactions.filter((tx) => {
      if (!q) return true;
      const desc = getCleanDescription(tx.description) || tx.categoryName;
      return desc.toLowerCase().includes(q) || tx.categoryName.toLowerCase().includes(q) || tx.currency.toLowerCase().includes(q);
    });
  }, [analytics, txSearch]);

  const filteredSheetCategories = useMemo(() => {
    if (!analytics) return [];
    const q = categorySearch.trim().toLowerCase();
    return analytics.byCategory.filter((slice) => !q || slice.categoryName.toLowerCase().includes(q));
  }, [analytics, categorySearch]);

  const display = filtered ?? analytics;
  const displayRecent = filtered?.recent ?? [];
  const hasExclusions = excludedCategoryNames.length > 0 || excludedTransactionIds.length > 0;
  const totalExclusionCount = excludedCategoryNames.length + excludedTransactionIds.length;
  const currencyEntries = display
    ? Object.entries(display.totalsByCurrency)
        .map(([currency, totals]) => ({
          currency,
          ...totals,
          net: totals.income - totals.expense,
          volume: totals.income + totals.expense,
        }))
        .sort((a, b) => {
          const ap = a.currency === preferredCurrency ? 1 : 0;
          const bp = b.currency === preferredCurrency ? 1 : 0;
          if (ap !== bp) return bp - ap;
          return a.currency.localeCompare(b.currency);
        })
    : [];
  const visibleCurrencyEntries =
    currencyEntries.length <= 2 ? currencyEntries : currencyEntries.slice(0, 2);
  const monthCurrencies = display
    ? Array.from(new Set(display.byMonth.map((p) => p.currency))).sort((a, b) => {
        if (a === preferredCurrency) return -1;
        if (b === preferredCurrency) return 1;
        return a.localeCompare(b);
      })
    : [];
  const filteredByMonth =
    !display
      ? []
      : monthCurrencyFilter === "all"
        ? display.byMonth
        : display.byMonth.filter((p) => p.currency === monthCurrencyFilter);
  const monthGroups = (() => {
    const map = new Map<string, Array<{ currency: string; income: number; expense: number }>>();
    for (const point of filteredByMonth) {
      const arr = map.get(point.month) ?? [];
      arr.push({ currency: point.currency, income: point.income, expense: point.expense });
      map.set(point.month, arr);
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([month, rows]) => ({
        month,
        rows: rows.sort((a, b) => {
          if (a.currency === preferredCurrency) return -1;
          if (b.currency === preferredCurrency) return 1;
          return a.currency.localeCompare(b.currency);
        }),
      }));
  })();

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-base font-bold text-foreground">{t.tags.tabAnalytics}</h2>
        <p className="mt-1 text-xs text-foreground-secondary">{t.tags.subtitle}</p>
      </div>

      <div className="flex items-center gap-2">
        <div className="flex-1 min-w-0">
          <SearchableSelect
            value={selected}
            onValueChange={handleSelect}
            options={[
              { value: "all", label: t.tags.analyticsAllTags },
              ...stats.map((stat) => ({
                value: stat.tag,
                label: `#${stat.tag} · ${stat.count} ${t.tags.analyticsTransactions}`,
              })),
            ]}
            placeholder={t.tags.analyticsSelectTag}
            searchPlaceholder={t.tags.manageSearch}
            emptyText={t.tags.manageNoTags}
          />
        </div>
        {analytics && (
          <button
            type="button"
            onClick={() => setIsExclusionSheetOpen(true)}
            className={cn(
              "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-bold transition-colors",
              totalExclusionCount > 0
                ? "glass border border-border-strong text-foreground"
                : "glass-soft text-foreground-secondary hover:text-foreground",
            )}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t.tags.analyticsExclude}</span>
            {totalExclusionCount > 0 && (
              <span className="rounded-full glass-strong border border-border-strong text-foreground px-1.5 py-0.5 text-[10px] font-mono">
                {totalExclusionCount}
              </span>
            )}
          </button>
        )}
      </div>

      {isLoading && (
        <div className="flex flex-col gap-4" aria-busy="true" aria-live="polite">
          <Card className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Skeleton className="h-6 w-32 rounded-md glass-strong" />
              <Skeleton className="h-3 w-24 rounded glass-strong" />
            </div>
            <Skeleton className="mt-1 h-3 w-full max-w-56 rounded-md glass-strong" />
            <div className="mt-3 flex flex-col gap-2">
              {[1, 2].map((i) => (
                <div key={i} className="glass-soft rounded-xl px-3 py-3">
                  <Skeleton className="h-3 w-12 rounded glass" />
                  <div className="mt-2 flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-3">
                      <Skeleton className="h-3 w-16 rounded glass" />
                      <Skeleton className="h-3 w-24 rounded glass" />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <Skeleton className="h-3 w-16 rounded glass" />
                      <Skeleton className="h-3 w-24 rounded glass" />
                    </div>
                    <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-1.5">
                      <Skeleton className="h-3 w-10 rounded glass" />
                      <Skeleton className="h-3 w-24 rounded glass" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Skeleton className="h-9 w-36 rounded-lg glass-strong" />
            </div>
          </Card>

          <Card className="p-4">
            <Skeleton className="h-4 w-36 rounded-md glass-strong" />
            <div className="mt-3 flex flex-col gap-1">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="flex w-full items-start justify-between gap-3 rounded-lg px-2 py-1.5"
                >
                  <Skeleton className="h-3 w-24 rounded glass-strong" />
                  <div className="flex shrink-0 flex-col items-end gap-0.5">
                    <Skeleton className="h-3 w-20 rounded glass-strong" />
                    <Skeleton className="h-3 w-16 rounded glass-strong" />
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <Card className="p-4">
            <Skeleton className="h-4 w-28 rounded-md glass-strong" />
            <div className="mt-3 flex flex-col gap-2">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="flex items-center justify-between gap-3 border-t border-border py-2 first:border-t-0 first:pt-0"
                >
                  <Skeleton className="h-3 w-20 rounded glass-strong" />
                  <Skeleton className="h-3 w-16 rounded glass-strong" />
                  <Skeleton className="h-3 w-16 rounded glass-strong" />
                </div>
              ))}
            </div>
          </Card>

          <Card className="p-4">
            <Skeleton className="h-4 w-36 rounded-md glass-strong" />
            <div className="mt-3 flex flex-col divide-y divide-border">
              {[1, 2, 3].map((i) => (
                <div key={i} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0 flex-1">
                    <Skeleton className="h-3 w-32 max-w-full rounded glass-strong" />
                    <Skeleton className="mt-1 h-3 w-40 max-w-full rounded glass-strong" />
                  </div>
                  <Skeleton className="h-3 w-20 shrink-0 rounded glass-strong" />
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {!isLoading && !analytics && (
        <Card className="p-6 text-center text-sm text-foreground-secondary">
          {t.tags.analyticsNoSelection}
        </Card>
      )}

      {!isLoading && analytics && display && (
        <>
          {hasExclusions && (
            <div className="flex items-center justify-between gap-2 rounded-xl glass p-4 text-xs">
              <span className="text-foreground-secondary">
                {t.tags.analyticsExcludedSummary
                  .replace("{categories}", String(excludedCategoryNames.length))
                  .replace("{transactions}", String(excludedTransactionIds.length))}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsExclusionSheetOpen(true)}
                  className="font-semibold text-foreground hover:underline"
                >
                  {t.tags.analyticsExclude}
                </button>
                <button
                  type="button"
                  onClick={resetExclusions}
                  className="inline-flex items-center gap-1 font-semibold text-foreground-secondary hover:text-foreground"
                >
                  <RotateCcw className="h-3 w-3" />
                  {t.tags.analyticsClearExclusions}
                </button>
              </div>
            </div>
          )}

          <Card className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-lg font-bold text-foreground">
                <Hash className="h-4 w-4 text-primary" />{analytics.tag}
              </div>
              <span className="text-xs font-semibold text-foreground-secondary">
                {display.count} / {analytics.count} {t.tags.analyticsTransactions}
              </span>
            </div>
            <div className="mt-3 flex flex-col gap-2">
              {visibleCurrencyEntries.map(({ currency, income, expense, net }) => (
                <div key={currency} className="glass-soft rounded-xl px-3 py-3">
                  <span className="text-xs font-bold text-foreground">{currency}</span>
                  <div className="mt-2 flex flex-col gap-1.5 text-xs font-semibold">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-foreground-secondary">{t.tags.analyticsExpense}</span>
                      <span className="text-destructive font-mono tnum whitespace-nowrap">
                        {maskCurrency(formatCurrency(expense, currency), isPrivate)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-foreground-secondary">{t.tags.analyticsIncome}</span>
                      <span className="text-success font-mono tnum whitespace-nowrap">
                        {maskCurrency(formatCurrency(income, currency), isPrivate)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-1.5">
                      <span className="text-foreground-secondary">{t.tags.analyticsNet}</span>
                      <span className={`${net >= 0 ? "text-success" : "text-destructive"} font-mono tnum whitespace-nowrap`}>
                        {maskCurrency(formatCurrency(net, currency), isPrivate)}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
              {currencyEntries.length > 2 && (
                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold text-foreground-secondary transition-colors hover:bg-surface-muted hover:text-foreground glass-soft border border-border/60"
                    >
                      +{currencyEntries.length - 2} {language === "id" ? "mata uang lainnya" : "more currencies"}
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="start" className="w-[min(320px,calc(100vw-2rem))] max-h-[min(60vh,420px)] overflow-y-auto p-2">
                    <div className="flex flex-col gap-2">
                      {currencyEntries.map(({ currency, income, expense, net }) => (
                        <div key={currency} className="glass-soft rounded-xl px-3 py-3">
                          <span className="text-xs font-bold text-foreground">{currency}</span>
                          <div className="mt-2 flex flex-col gap-1.5 text-xs font-semibold">
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-foreground-secondary">{t.tags.analyticsExpense}</span>
                              <span className="text-destructive font-mono tnum whitespace-nowrap">
                                {maskCurrency(formatCurrency(expense, currency), isPrivate)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-foreground-secondary">{t.tags.analyticsIncome}</span>
                              <span className="text-success font-mono tnum whitespace-nowrap">
                                {maskCurrency(formatCurrency(income, currency), isPrivate)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-1.5">
                              <span className="text-foreground-secondary">{t.tags.analyticsNet}</span>
                              <span className={`${net >= 0 ? "text-success" : "text-destructive"} font-mono tnum whitespace-nowrap`}>
                                {maskCurrency(formatCurrency(net, currency), isPrivate)}
                              </span>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </PopoverContent>
                </Popover>
              )}
            </div>
            {ratesMissing && (
              <span
                data-rate-missing
                className="mt-2 inline-flex w-fit items-center gap-1 rounded-md border border-warning/20 bg-warning-muted px-2 py-0.5 text-[10px] font-bold text-warning"
              >
                {language === "en" ? "FX rates unavailable" : "Kurs tidak tersedia"}
              </span>
            )}
            <div className="mt-3 flex flex-wrap gap-2">

              <Link
                href={`/transactions?tag=${encodeURIComponent(analytics.tag)}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-bold text-foreground transition-colors hover:bg-surface-muted"
              >
                {t.tags.analyticsOpenTransactions}
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </Card>

          <Card className="p-4">
            <h3 className="text-sm font-bold text-foreground">{t.tags.analyticsByCategory}</h3>
            <div className="mt-3 flex flex-col gap-1">
              {display.byCategory.length === 0 && (
                <p className="text-sm text-foreground-secondary">{t.tags.analyticsEmpty}</p>
              )}
              {display.byCategory.map((slice) => (
                <CategoryBreakdownRow
                  key={slice.categoryName}
                  name={slice.categoryName}
                  totalsByCurrency={slice.totalsByCurrency}
                  isPrivate={isPrivate}
                />
              ))}
            </div>
          </Card>

          <Card className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-foreground">{t.tags.analyticsByMonth}</h3>
              {monthCurrencies.length > 3 && (
                <SearchableSelect
                  value={monthCurrencyFilter}
                  onValueChange={setMonthCurrencyFilter}
                  options={[
                    {
                      value: "all",
                      label: language === "id" ? "Semua mata uang" : "All currencies",
                    },
                    ...monthCurrencies.map((currency) => ({
                      value: currency,
                      label: currency,
                    })),
                  ]}
                  placeholder={t.tags.analyticsCurrency}
                  searchPlaceholder={t.tags.analyticsSearchCurrencies}
                  emptyText={t.tags.analyticsNoCurrenciesFound}
                  className="w-full sm:w-40"
                />
              )}
            </div>

            {monthCurrencies.length <= 3 ? (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-max text-left text-xs">
                  <thead className="text-foreground-secondary">
                    <tr>
                      <th className="pb-2 pr-4 whitespace-nowrap">{t.tags.analyticsMonth}</th>
                      <th className="pb-2 pr-4 whitespace-nowrap">{t.tags.analyticsCurrency}</th>
                      <th className="pb-2 pr-4 text-right whitespace-nowrap">{t.tags.analyticsExpense}</th>
                      <th className="pb-2 pr-4 text-right whitespace-nowrap">{t.tags.analyticsIncome}</th>
                      <th className="pb-2 text-right whitespace-nowrap">{t.tags.analyticsNet}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredByMonth.map((point) => {
                      const net = point.income - point.expense;
                      return (
                        <tr key={`${point.month}-${point.currency}`} className="border-t border-border">
                          <td className="py-2 pr-4 font-semibold whitespace-nowrap">{formatMonth(point.month)}</td>
                          <td className="py-2 pr-4 text-foreground-secondary whitespace-nowrap">{point.currency}</td>
                          <td className="py-2 pr-4 text-right text-destructive whitespace-nowrap font-mono tnum">
                            {maskCurrency(formatCurrency(point.expense, point.currency, { compact: true }), isPrivate)}
                          </td>
                          <td className="py-2 pr-4 text-right text-success whitespace-nowrap font-mono tnum">
                            {maskCurrency(formatCurrency(point.income, point.currency, { compact: true }), isPrivate)}
                          </td>
                          <td
                            className={`py-2 text-right font-semibold whitespace-nowrap font-mono tnum ${
                              net >= 0 ? "text-success" : "text-destructive"
                            }`}
                          >
                            {maskCurrency(formatCurrency(net, point.currency, { compact: true }), isPrivate)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="mt-3 flex flex-col gap-2">
                {monthGroups.length === 0 && (
                  <p className="text-sm text-foreground-secondary">{t.tags.analyticsEmpty}</p>
                )}
                {monthGroups.map((group) => {
                  const isExpanded = expandedMonths.has(group.month);
                  return (
                    <div key={group.month} className="rounded-xl border border-border/60 overflow-hidden">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedMonths((prev) => {
                            const next = new Set(prev);
                            if (next.has(group.month)) next.delete(group.month);
                            else next.add(group.month);
                            return next;
                          })
                        }
                        className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-surface-muted/40 transition-colors"
                        aria-expanded={isExpanded}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="text-xs font-bold text-foreground">{formatMonth(group.month)}</span>
                          <span className="rounded-full bg-surface-muted px-1.5 py-0.5 text-[10px] font-bold text-foreground-secondary">
                            {t.tags.analyticsCurrencies.replace("{count}", String(group.rows.length))}
                          </span>
                        </div>
                        <ChevronDown
                          className={cn("h-3.5 w-3.5 shrink-0 text-foreground-secondary transition-transform", isExpanded && "rotate-180")}
                        />
                      </button>
                      {isExpanded && (
                        <div className="border-t border-border/60 px-3 py-2">
                          <div className="hidden sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] gap-2 pb-1.5 text-[10px] font-semibold text-foreground-secondary">
                            <span>{t.tags.analyticsCurrency}</span>
                            <span className="text-right">{t.tags.analyticsExpense}</span>
                            <span className="text-right">{t.tags.analyticsIncome}</span>
                            <span className="text-right">{t.tags.analyticsNet}</span>
                          </div>
                          <div className="flex flex-col gap-1.5">
                            {group.rows.map((row) => {
                              const net = row.income - row.expense;
                              return (
                                <div
                                  key={`${group.month}-${row.currency}`}
                                  className="rounded-lg glass-soft px-2.5 py-2 sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] sm:items-center sm:gap-2 sm:rounded-none sm:bg-transparent sm:px-0 sm:py-1.5 sm:[box-shadow:none] sm:border-t sm:border-border/40"
                                >
                                  <span className="text-[11px] font-bold text-foreground">{row.currency}</span>
                                  <div className="mt-1 flex flex-col gap-1 text-[11px] sm:contents">
                                    <div className="flex items-center justify-between gap-2 sm:block sm:text-right">
                                      <span className="text-foreground-secondary sm:hidden">{t.tags.analyticsExpense}</span>
                                      <span className="text-destructive font-mono tnum whitespace-nowrap">
                                        {maskCurrency(formatCurrency(row.expense, row.currency, { compact: true }), isPrivate)}
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between gap-2 sm:block sm:text-right">
                                      <span className="text-foreground-secondary sm:hidden">{t.tags.analyticsIncome}</span>
                                      <span className="text-success font-mono tnum whitespace-nowrap">
                                        {maskCurrency(formatCurrency(row.income, row.currency, { compact: true }), isPrivate)}
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between gap-2 sm:block sm:text-right">
                                      <span className="text-foreground-secondary sm:hidden">{t.tags.analyticsNet}</span>
                                      <span className={`${net >= 0 ? "text-success" : "text-destructive"} font-semibold font-mono tnum whitespace-nowrap`}>
                                        {maskCurrency(formatCurrency(net, row.currency, { compact: true }), isPrivate)}
                                      </span>
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          <Card className="p-4">
            <h3 className="text-sm font-bold text-foreground">{t.tags.analyticsRecent}</h3>
            <div className="mt-3 flex flex-col divide-y divide-border">
              {displayRecent.map((tx) => (
                <div key={tx.id} className="flex items-center justify-between gap-3 py-2 text-xs">
                  <Link href={`/transactions/${tx.id}`} className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-foreground">
                      {getCleanDescription(tx.description) || tx.categoryName}
                    </p>
                    <p className="text-foreground-secondary">
                      {formatDate(tx.date, "d MMM yyyy", language)} · {tx.categoryName}
                    </p>
                  </Link>
                  <div className="shrink-0 text-right">
                    <span
                      className={`block font-bold font-mono tnum ${
                        tx.type === "expense" ? "text-destructive" : "text-success"
                      }`}
                    >
                      {tx.type === "expense" ? "-" : "+"}
                      {maskCurrency(formatCurrency(tx.amount, tx.currency), isPrivate)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <BottomSheet
            isOpen={isExclusionSheetOpen}
            onClose={() => { setIsExclusionSheetOpen(false); setCategorySearch(""); setTxSearch(""); }}
            title={t.tags.analyticsExclude}
          >
            <div className="flex flex-col gap-3 p-4">
              <div className="glass-soft flex items-center p-1 rounded-xl w-full">
                {([
                  ["categories", t.reports.excludedSectionCategories, excludedCategoryNames.length],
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
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground-muted" />
                    <input
                      type="text"
                      value={categorySearch}
                      onChange={(e) => setCategorySearch(e.target.value)}
                      placeholder={t.reports.searchCategoryPlaceholder}
                      className="w-full rounded-xl border border-border bg-surface py-2 pl-9 pr-8 text-sm text-foreground outline-none"
                    />
                    {categorySearch && (
                      <button type="button" onClick={() => setCategorySearch("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-foreground-secondary hover:text-foreground">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="max-h-[55vh] overflow-y-auto space-y-2 pr-1">
                    {filteredSheetCategories.length === 0 ? (
                      <p className="py-6 text-center text-sm text-foreground-secondary">{t.tags.analyticsEmpty}</p>
                    ) : filteredSheetCategories.map((slice) => (
                      <ExclusionCategoryRow
                        key={slice.categoryName}
                        name={slice.categoryName}
                        totalsByCurrency={slice.totalsByCurrency}
                        isExcluded={excludedCategoryNames.includes(slice.categoryName)}
                        isPrivate={isPrivate}
                        onToggle={() =>
                          setExcludedCategoryNames((prev) =>
                            prev.includes(slice.categoryName)
                              ? prev.filter((n) => n !== slice.categoryName)
                              : [...prev, slice.categoryName],
                          )
                        }
                      />
                    ))}
                  </div>
                </>
              )}

              {excludeSection === "transactions" && (
                <>
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground-muted" />
                    <input
                      type="text"
                      value={txSearch}
                      onChange={(e) => setTxSearch(e.target.value)}
                      placeholder={t.tags.analyticsSearchTransactions}
                      className="w-full rounded-xl border border-border bg-surface py-2 pl-9 pr-8 text-sm text-foreground outline-none"
                    />
                    {txSearch && (
                      <button type="button" onClick={() => setTxSearch("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-foreground-secondary hover:text-foreground">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="max-h-[55vh] overflow-y-auto space-y-2 pr-1">
                    {filteredTransactions.length === 0 ? (
                      <p className="py-6 text-center text-sm text-foreground-secondary">{t.tags.analyticsNoTransactions}</p>
                    ) : filteredTransactions.map((tx) => {
                      const isExcluded = excludedTransactionIds.includes(tx.id);
                      return (
                        <button
                          key={tx.id}
                          type="button"
                          onClick={() =>
                            setExcludedTransactionIds((prev) =>
                              prev.includes(tx.id) ? prev.filter((id) => id !== tx.id) : [...prev, tx.id],
                            )
                          }
                          className={cn(
                            "flex w-full items-center justify-between gap-3 rounded-xl p-2.5 text-left transition-all",
                            isExcluded ? "glass-strong border border-border-strong" : "glass-soft hover:text-foreground",
                          )}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className={cn("w-4 h-4 rounded-md flex items-center justify-center border shrink-0", isExcluded ? "bg-destructive border-destructive text-destructive-foreground" : "border-border bg-transparent")}>
                              {isExcluded && <Check className="w-3 h-3 stroke-3" />}
                            </div>
                            <div className="min-w-0">
                              <p className={cn("text-xs font-bold truncate", isExcluded ? "line-through text-foreground-secondary" : "text-foreground")}>
                                {getCleanDescription(tx.description) || tx.categoryName}
                              </p>
                              <p className="text-[10px] text-foreground-secondary truncate">
                                {formatDate(tx.date, "d MMM yyyy", language)} · {tx.categoryName}
                              </p>
                            </div>
                          </div>
                          <span className={cn("text-right shrink-0", tx.type === "expense" ? "text-destructive" : "text-success")}>
                            <span className="block text-xs font-bold font-mono tnum">
                              {tx.type === "expense" ? "-" : "+"}{maskCurrency(formatCurrency(tx.amount, tx.currency), isPrivate)}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              <div className="pt-2 mt-1 border-t border-border flex gap-2">
                {totalExclusionCount > 0 && (
                  <button
                    type="button"
                    onClick={resetExclusions}
                    className="inline-flex items-center justify-center rounded-xl glass-soft px-3 py-2.5 text-xs font-bold text-foreground-secondary hover:text-foreground"
                    title={t.tags.analyticsClearExclusions}
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => { setIsExclusionSheetOpen(false); setCategorySearch(""); setTxSearch(""); }}
                  className="flex-1 py-2.5 rounded-xl font-bold text-xs bg-primary text-primary-foreground cursor-pointer"
                >
                  {t.reports.applyFilter.replace("{count}", String(totalExclusionCount))}
                </button>
              </div>
            </div>
          </BottomSheet>
        </>
      )}
    </div>
  );
}

function ExclusionCategoryRow({
  name,
  totalsByCurrency,
  isExcluded,
  isPrivate,
  onToggle,
}: {
  name: string;
  totalsByCurrency: Record<string, number>;
  isExcluded: boolean;
  isPrivate: boolean;
  onToggle: () => void;
}) {
  const preferredCurrency = usePreferredCurrency();
  const entries = Object.entries(totalsByCurrency)
    .filter(([, amount]) => amount !== 0)
    .sort((a, b) => {
      if (a[0] === preferredCurrency) return -1;
      if (b[0] === preferredCurrency) return 1;
      return a[0].localeCompare(b[0]);
    });
  const visible = entries.length <= 2 ? entries : entries.slice(0, 2);
  const hiddenCount = entries.length - visible.length;

  return (
    <div
      className={cn(
        "flex w-full items-start justify-between gap-3 rounded-xl p-2.5 transition-all",
        isExcluded ? "glass-strong border border-border-strong" : "glass-soft",
      )}
    >
      <button
        type="button"
        onClick={onToggle}
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
      >
        <div
          className={cn(
            "flex h-4 w-4 shrink-0 items-center justify-center rounded-md border",
            isExcluded ? "bg-destructive border-destructive text-destructive-foreground" : "border-border bg-transparent",
          )}
        >
          {isExcluded && <Check className="w-3 h-3 stroke-3" />}
        </div>
        <span
          className={cn(
            "truncate text-xs font-bold",
            isExcluded ? "line-through text-foreground-secondary" : "text-foreground",
          )}
        >
          {name}
        </span>
      </button>
      {entries.length === 0 ? (
        <span className="shrink-0 text-[10px] text-foreground-secondary font-mono tnum">-</span>
      ) : (
        <div className="shrink-0 flex flex-col items-end gap-0.5 text-[10px] text-foreground-secondary font-mono tnum">
          {visible.map(([currency, amount]) => (
            <span key={currency} className="whitespace-nowrap">
              {maskCurrency(formatCurrency(amount, currency, { compact: true }), isPrivate)}
            </span>
          ))}
          {hiddenCount > 0 && (
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold text-foreground-secondary hover:text-foreground glass-soft border border-border/60 cursor-pointer leading-tight tnum"
                >
                  +{hiddenCount}
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-auto min-w-[180px] max-w-[min(320px,calc(100vw-2rem))] p-2">
                <div className="flex flex-col gap-1">
                  {entries.map(([currency, amount]) => (
                    <div key={currency} className="flex items-center justify-between gap-4 rounded-md px-2 py-1.5 text-xs">
                      <span className="font-semibold text-foreground-secondary">{currency}</span>
                      <span className="font-bold font-mono text-foreground tnum whitespace-nowrap">
                        {maskCurrency(formatCurrency(amount, currency, { compact: false }), isPrivate)}
                      </span>
                    </div>
                  ))}
                </div>
              </PopoverContent>
            </Popover>
          )}
        </div>
      )}
    </div>
  );
}

function CategoryBreakdownRow({
  name,
  totalsByCurrency,
  isPrivate,
}: {
  name: string;
  totalsByCurrency: Record<string, number>;
  isPrivate: boolean;
}) {
  const preferredCurrency = usePreferredCurrency();
  const entries = Object.entries(totalsByCurrency)
    .filter(([, amount]) => amount !== 0)
    .sort((a, b) => {
      if (a[0] === preferredCurrency) return -1;
      if (b[0] === preferredCurrency) return 1;
      return a[0].localeCompare(b[0]);
    });

  if (entries.length === 0) {
    return (
      <div className="flex items-start justify-between gap-3 rounded-lg px-2 py-1.5">
        <span className="min-w-0 truncate text-xs font-semibold text-foreground pt-0.5">{name}</span>
        <span className="shrink-0 text-xs font-semibold text-foreground font-mono tnum">-</span>
      </div>
    );
  }

  const visible = entries.length <= 2 ? entries : entries.slice(0, 2);
  const hiddenCount = entries.length - visible.length;

  return (
    <div className="flex w-full items-start justify-between gap-3 rounded-lg px-2 py-1.5">
      <span className="min-w-0 truncate text-xs font-semibold text-foreground pt-0.5">{name}</span>
      <div className="shrink-0 flex flex-col items-end gap-0.5 text-xs font-semibold text-foreground font-mono tnum">
        {visible.map(([currency, amount]) => (
          <span key={currency} className="whitespace-nowrap">
            {maskCurrency(formatCurrency(amount, currency, { compact: true }), isPrivate)}
          </span>
        ))}
        {hiddenCount > 0 && (
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold text-foreground-secondary hover:text-foreground glass-soft border border-border/60 cursor-pointer leading-tight tnum"
              >
                +{hiddenCount}
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-auto min-w-[180px] max-w-[min(320px,calc(100vw-2rem))] p-2">
              <div className="flex flex-col gap-1">
                {entries.map(([currency, amount]) => (
                  <div key={currency} className="flex items-center justify-between gap-4 rounded-md px-2 py-1.5 text-xs">
                    <span className="font-semibold text-foreground-secondary">{currency}</span>
                    <span className="font-bold font-mono text-foreground tnum whitespace-nowrap">
                      {maskCurrency(formatCurrency(amount, currency, { compact: false }), isPrivate)}
                    </span>
                  </div>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        )}
      </div>
    </div>
  );
}
