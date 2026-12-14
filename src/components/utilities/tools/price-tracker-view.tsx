"use client";

import { useMemo, useState } from "react";
import { format, parseISO, subDays } from "date-fns";
import { id as idLocale, enUS } from "date-fns/locale";
import { ChevronDown, Search, TrendingDown, TrendingUp } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import { useLanguage } from "@/lib/i18n/language-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/empty-state";
import { Mascot } from "@/components/ui/mascot";
import { Skeleton } from "@/components/ui/skeleton";
import {
  FieldLabel,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import {
  normalizeStoredItems,
  parseItemsFromDescription,
} from "@/lib/utils/transaction-items";
import {
  formatPercent,
  medianOf,
  percentChange,
} from "@/lib/utilities/tool-math";
import {
  formatInstantInTimeZone,
  instantToDateStringInTimeZone,
  zonedTodayLocalNoon,
} from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";

interface ItemOccurrence {
  unitPrice: number;
  month: string;
  dateKey: string;
  originalName: string;
}

interface PriceOccurrence {
  unitPrice: number;
  dateKey: string;
}

interface PriceGroup {
  normalized: string;
  currency: string;
  displayName: string;
  change: number | null;
  purchases: number;
  firstMonth: string;
  lastMonth: string;
  occurrences: PriceOccurrence[];
  monthlyMedianSeries: number[];
  firstPurchase: PriceOccurrence;
  latestPurchase: PriceOccurrence;
  minPrice: number;
  maxPrice: number;
}

type PriceSortMode = "change" | "latestPrice" | "name";

const RENDER_LIMIT = 20;
const EXPANDED_PREVIEW_LIMIT = 30;
const ALL_CURRENCIES = "ALL";

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function compareNames(a: PriceGroup, b: PriceGroup): number {
  return a.normalized.localeCompare(b.normalized);
}

function compareByChange(a: PriceGroup, b: PriceGroup): number {
  if (a.change == null && b.change == null) return compareNames(a, b);
  if (a.change == null) return 1;
  if (b.change == null) return -1;
  const byChange = Math.abs(b.change) - Math.abs(a.change);
  return byChange !== 0 ? byChange : compareNames(a, b);
}

export function PriceTrackerView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const timeZone = useTimeZone();
  const dateLocale = language === "id" ? idLocale : enUS;
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [transactions, setTransactions] =
    useState<UtilityAnalysisTransaction[] | null>(null);
  const [analyzedAt, setAnalyzedAt] = useState<Date | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [currencyFilter, setCurrencyFilter] = useState(ALL_CURRENCIES);
  const [sortMode, setSortMode] = useState<PriceSortMode>("change");
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [showAllKeys, setShowAllKeys] = useState<ReadonlySet<string>>(
    new Set(),
  );

  const handleAnalyze = async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const today = zonedTodayLocalNoon(timeZone);
      const rows = await getUtilityAnalysisTransactions({
        startDate: format(subDays(today, 365), "yyyy-MM-dd"),
        endDate: format(today, "yyyy-MM-dd"),
        limit: 5000,
        includeItems: true,
      });
      setTransactions(rows);
      setAnalyzedAt(new Date());
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };

  const groups = useMemo<PriceGroup[]>(() => {
    if (!transactions) return [];

    interface GroupAccumulator {
      normalized: string;
      currency: string;
      occurrences: ItemOccurrence[];
      casingCounts: Map<string, number>;
    }

    const byKey = new Map<string, GroupAccumulator>();

    for (const tx of transactions) {
      const date = parseISO(tx.transaction_date);
      if (Number.isNaN(date.getTime())) continue;
      const dateKey = instantToDateStringInTimeZone(tx.transaction_date, timeZone);
      const month = dateKey.slice(0, 7);
      const currency = tx.currency || "IDR";

      const storedItems = normalizeStoredItems(tx.items);
      const items =
        storedItems.length > 0
          ? storedItems
          : parseItemsFromDescription(tx.description);

      for (const item of items) {
        const unitPrice = parseFloat(item.price);
        if (!Number.isFinite(unitPrice) || unitPrice <= 0) continue;
        const originalName = item.name.trim();
        if (!originalName) continue;
        const normalized = originalName
          .toLowerCase()
          .replace(/\s+/g, " ")
          .trim();
        if (!normalized) continue;

        const key = `${currency}::${normalized}`;
        const group =
          byKey.get(key) ??
          ({
            normalized,
            currency,
            occurrences: [],
            casingCounts: new Map<string, number>(),
          } satisfies GroupAccumulator);
        group.occurrences.push({
          unitPrice,
          month,
          dateKey,
          originalName,
        });
        group.casingCounts.set(
          originalName,
          (group.casingCounts.get(originalName) ?? 0) + 1,
        );
        byKey.set(key, group);
      }
    }

    const result: PriceGroup[] = [];
    for (const group of byKey.values()) {
      if (group.occurrences.length < 3) continue;

      const pricesByMonth = new Map<string, number[]>();
      for (const occurrence of group.occurrences) {
        const prices = pricesByMonth.get(occurrence.month) ?? [];
        prices.push(occurrence.unitPrice);
        pricesByMonth.set(occurrence.month, prices);
      }
      const months = [...pricesByMonth.keys()].sort();
      const firstMonth = months[0];
      const lastMonth = months[months.length - 1];
      if (!firstMonth || !lastMonth) continue;

      const firstMedian = medianOf(pricesByMonth.get(firstMonth) ?? []);
      const lastMedian = medianOf(pricesByMonth.get(lastMonth) ?? []);
      // A single-month group has no trend to show — avoid a misleading 0%.
      const change = months.length >= 2 ? percentChange(firstMedian, lastMedian) : null;

      const chronological = [...group.occurrences].sort((a, b) =>
        a.dateKey.localeCompare(b.dateKey),
      );
      const latest = chronological[chronological.length - 1];
      const first = chronological[0];
      if (!latest || !first) continue;

      let displayName = latest.originalName;
      let bestCount = -1;
      for (const [casing, count] of group.casingCounts) {
        if (count > bestCount) {
          bestCount = count;
          displayName = casing;
        }
      }

      let minPrice = Number.POSITIVE_INFINITY;
      let maxPrice = Number.NEGATIVE_INFINITY;
      for (const occurrence of chronological) {
        if (occurrence.unitPrice < minPrice) minPrice = occurrence.unitPrice;
        if (occurrence.unitPrice > maxPrice) maxPrice = occurrence.unitPrice;
      }

      result.push({
        normalized: group.normalized,
        currency: group.currency,
        displayName,
        change,
        purchases: group.occurrences.length,
        firstMonth,
        lastMonth,
        occurrences: chronological.map((occurrence) => ({
          unitPrice: finiteOrZero(occurrence.unitPrice),
          dateKey: occurrence.dateKey,
        })),
        monthlyMedianSeries: months.map((month) =>
          finiteOrZero(medianOf(pricesByMonth.get(month) ?? [])),
        ),
        firstPurchase: {
          unitPrice: finiteOrZero(first.unitPrice),
          dateKey: first.dateKey,
        },
        latestPurchase: {
          unitPrice: finiteOrZero(latest.unitPrice),
          dateKey: latest.dateKey,
        },
        minPrice: finiteOrZero(minPrice),
        maxPrice: finiteOrZero(maxPrice),
      });
    }

    result.sort((a, b) => {
      const byChange =
        Math.abs(finiteOrZero(b.change ?? 0)) -
        Math.abs(finiteOrZero(a.change ?? 0));
      if (byChange !== 0) return byChange;
      return a.displayName.localeCompare(b.displayName);
    });

    return result;
  }, [transactions, timeZone]);

  const totalGroups = groups.length;
  const scannedCount = transactions?.length ?? 0;

  const currencies = useMemo(
    () => [...new Set(groups.map((group) => group.currency))].sort(),
    [groups],
  );
  const effectiveCurrency = currencies.includes(currencyFilter)
    ? currencyFilter
    : ALL_CURRENCIES;

  const filteredGroups = useMemo<PriceGroup[]>(() => {
    const query = searchQuery
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
    const filtered = groups.filter((group) => {
      if (
        effectiveCurrency !== ALL_CURRENCIES &&
        group.currency !== effectiveCurrency
      ) {
        return false;
      }
      if (query && !group.normalized.includes(query)) return false;
      return true;
    });
    const sorted = [...filtered];
    if (sortMode === "change") {
      sorted.sort(compareByChange);
    } else if (sortMode === "latestPrice") {
      // Unit prices are only comparable within one currency: group by
      // currency first so IDR and USD amounts never interleave.
      sorted.sort((a, b) => {
        const byCurrency = a.currency.localeCompare(b.currency);
        if (byCurrency !== 0) return byCurrency;
        const byPrice = b.latestPurchase.unitPrice - a.latestPurchase.unitPrice;
        return byPrice !== 0 ? byPrice : compareNames(a, b);
      });
    } else {
      sorted.sort(compareNames);
    }
    return sorted;
  }, [groups, searchQuery, effectiveCurrency, sortMode]);

  const renderedGroups = filteredGroups.slice(0, RENDER_LIMIT);

  const analyzedAtLabel = useMemo(() => {
    if (!analyzedAt) return null;
    return t.utilities.analyzedAt.replace(
      "{time}",
      formatInstantInTimeZone(
        analyzedAt,
        timeZone,
        {
          day: "numeric",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        },
        language === "id" ? "id-ID" : "en-US",
      ),
    );
  }, [analyzedAt, timeZone, language, t]);

  const resultsClassName =
    loading && transactions
      ? "flex flex-col gap-3 min-w-0 opacity-50 pointer-events-none transition-opacity"
      : "flex flex-col gap-3 min-w-0";

  const formatPurchaseDate = (dateKey: string): string => {
    const parsed = parseISO(dateKey);
    return Number.isNaN(parsed.getTime())
      ? dateKey
      : format(parsed, "d MMM yyyy", { locale: dateLocale });
  };

  const toggleRow = (key: string) => {
    if (expandedKey === key) {
      setExpandedKey(null);
      setShowAllKeys((currentKeys) => {
        if (!currentKeys.has(key)) return currentKeys;
        const nextKeys = new Set(currentKeys);
        nextKeys.delete(key);
        return nextKeys;
      });
    } else {
      setExpandedKey(key);
    }
  };

  const chipClassName = (isActive: boolean) =>
    cn(
      "cursor-pointer max-w-full whitespace-normal break-words rounded-full border px-3 py-1.5 text-[11px] font-bold transition-colors",
      isActive
        ? "border-border-strong bg-surface text-foreground"
        : "glass-soft border-transparent text-foreground-secondary hover:text-foreground",
    );

  return (
    <ToolShell
      title={t.utilities.priceTrackerTitle}
      description={t.utilities.priceTrackerDesc}
    >
      <ToolSection>
        <p className="text-[11px] text-foreground-secondary">
          {t.utilities.priceTrackerScope}
        </p>
        <Button
          type="button"
          onClick={handleAnalyze}
          isLoading={loading}
          disabled={loading}
          aria-label={
            loading
              ? t.utilities.analyzing
              : transactions
                ? t.utilities.analyzeAgain
                : t.utilities.analyzeNow
          }
          className="w-full sm:w-auto"
        >
          {loading
            ? t.utilities.analyzing
            : transactions
              ? t.utilities.analyzeAgain
              : t.utilities.analyzeNow}
        </Button>
        {loadFailed ? (
          <div className="flex items-center gap-2.5 min-w-0">
            <Mascot mood="worried" interactive={false} showTip={false} className="w-10 h-10 shrink-0" />
            <p className="text-xs font-bold break-words text-destructive min-w-0 flex-1">
              {t.utilities.toolLoadFailed}
            </p>
          </div>
        ) : null}
        {loading && !transactions ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="glass-soft rounded-xl p-3.5 flex flex-col gap-2 min-w-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex-1 flex flex-col gap-2 min-w-0">
                  <Skeleton className="h-3.5 w-36 max-w-full rounded-full" />
                  <Skeleton className="h-2.5 w-28 max-w-full rounded-full" />
                </div>
                <div className="flex flex-wrap gap-x-5 gap-y-2 shrink-0 min-w-0">
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <Skeleton className="h-2.5 w-16 rounded-full" />
                    <Skeleton className="h-3.5 w-20 rounded-full" />
                  </div>
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <Skeleton className="h-2.5 w-14 rounded-full" />
                    <Skeleton className="h-3.5 w-14 rounded-full" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : !transactions ? (
          <EmptyState
            title={t.utilities.toolResultLabel}
            description={t.utilities.toolNoCandidateYet}
          />
        ) : groups.length === 0 ? (
          <EmptyState
            mascot={scannedCount > 0 ? "search" : "shrug"}
            mascotSize="sm"
            title={
              scannedCount > 0
                ? t.utilities.priceTrackerNoThriceTitle
                : t.utilities.toolResultLabel
            }
            description={
              scannedCount > 0
                ? t.utilities.priceTrackerNoThriceDesc
                : t.utilities.needNoData
            }
          />
        ) : (
          <div className={resultsClassName}>
            <div className="flex flex-col gap-3 min-w-0">
              <div className="flex flex-col gap-1.5 min-w-0 w-full">
                <FieldLabel info={t.utilities.priceTrackerSearchInfo}>
                  {t.utilities.priceTrackerSearch}
                </FieldLabel>
                <Input
                  className="w-full min-w-0"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t.utilities.priceTrackerSearchPlaceholder}
                  aria-label={t.utilities.priceTrackerSearch}
                  leftIcon={<Search className="h-4 w-4" aria-hidden />}
                />
              </div>
              <div className="flex flex-col gap-1.5 min-w-0">
                <FieldLabel info={t.utilities.priceTrackerCurrencyInfo}>
                  {t.utilities.toolCurrencyLabel}
                </FieldLabel>
                <div
                  className="flex flex-wrap gap-1.5 min-w-0 max-w-full"
                  role="group"
                  aria-label={t.utilities.toolCurrencyLabel}
                >
                <button
                  type="button"
                  aria-pressed={effectiveCurrency === ALL_CURRENCIES}
                  onClick={() => setCurrencyFilter(ALL_CURRENCIES)}
                  className={chipClassName(
                    effectiveCurrency === ALL_CURRENCIES,
                  )}
                >
                  {t.utilities.periodAll}
                </button>
                {currencies.map((code) => (
                  <button
                    key={code}
                    type="button"
                    aria-pressed={effectiveCurrency === code}
                    onClick={() => setCurrencyFilter(code)}
                    className={chipClassName(effectiveCurrency === code)}
                  >
                    {code}
                  </button>
                ))}
                </div>
              </div>
              <ToolSelect
                label={t.utilities.priceTrackerSortLabel}
                info={t.utilities.priceTrackerSortInfo}
                value={sortMode}
                onChange={(value) => setSortMode(value as PriceSortMode)}
                options={[
                  {
                    value: "change",
                    label: t.utilities.priceTrackerSortChange,
                  },
                  {
                    value: "latestPrice",
                    label: t.utilities.priceTrackerSortLatestPrice,
                  },
                  {
                    value: "name",
                    label: t.utilities.priceTrackerSortName,
                  },
                ]}
                className="w-full min-w-0 sm:max-w-80 [&_button]:overflow-visible [&_button>span]:overflow-visible [&_button>span]:text-clip [&_button>span]:whitespace-normal [&_button>span]:break-words"
              />
            </div>
            <div className="flex flex-col gap-3 border-t border-border pt-4 min-w-0">
              <FieldLabel info={t.utilities.priceTrackerListInfo}>
                {t.utilities.toolResultLabel}
              </FieldLabel>
            {filteredGroups.length === 0 ? (
              <EmptyState
                mascot="search"
                mascotSize="sm"
                title={t.utilities.toolResultLabel}
                description={t.utilities.priceTrackerNoMatch}
              />
            ) : (
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {renderedGroups.map((group, groupIndex) => {
                  const rowKey = `${group.currency}:${group.normalized}`;
                  const isExpanded = expandedKey === rowKey;
                  const showAll = showAllKeys.has(rowKey);
                  // Normalized names can collide after slugging ("es kopi" vs
                  // "es-kopi", non-Latin names), so append the row index to
                  // keep aria-controls pointing at this row's panel only.
                  const panelId = `price-tracker-purchases-${groupIndex}-${group.currency.toLowerCase()}-${group.normalized.replace(/[^a-z0-9]+/g, "-")}`;
                  const changeLabel =
                    group.change == null
                      ? formatPercent(group.change)
                      : group.change > 0
                        ? `+${formatPercent(group.change)}`
                        : formatPercent(group.change);
                  const series = group.monthlyMedianSeries;
                  const seriesMin =
                    series.length > 0 ? Math.min(...series) : 0;
                  const seriesMax =
                    series.length > 0 ? Math.max(...series) : 0;
                  const purchasesNewestFirst = [...group.occurrences].reverse();
                  const visiblePurchases = showAll
                    ? purchasesNewestFirst
                    : purchasesNewestFirst.slice(0, EXPANDED_PREVIEW_LIMIT);
                  return (
                    <li
                      key={rowKey}
                      className="glass-soft rounded-xl p-3.5 min-w-0"
                    >
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        aria-controls={panelId}
                        onClick={() => toggleRow(rowKey)}
                        className="flex w-full cursor-pointer flex-col gap-2 text-left min-w-0"
                      >
                        <span className="flex w-full flex-col gap-2 min-w-0 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                          <span className="flex-1 min-w-0">
                            <span
                              className="block text-sm font-bold break-words line-clamp-2 text-foreground"
                              title={group.displayName}
                            >
                              {group.displayName}
                            </span>
                            <span className="mt-0.5 flex flex-wrap gap-x-2 min-w-0 text-[11px] text-foreground-secondary">
                              <span>{group.currency}</span>
                              <span>
                                {t.utilities.priceTrackerPurchases.replace(
                                  "{count}",
                                  String(group.purchases),
                                )}
                              </span>
                            </span>
                          </span>
                          <span className="flex shrink-0 flex-row items-center justify-between gap-2 min-w-0 sm:flex-col sm:items-end sm:justify-start sm:gap-1">
                            {series.length > 0 ? (
                              <span
                                aria-hidden="true"
                                className="flex h-8 items-end gap-[2px]"
                              >
                                {series.map((value, index) => {
                                  const ratio =
                                    seriesMax > seriesMin
                                      ? (value - seriesMin) /
                                        (seriesMax - seriesMin)
                                      : 0.5;
                                  const heightPercent = Math.max(
                                    12,
                                    Math.round(ratio * 100),
                                  );
                                  return (
                                    <span
                                      key={index}
                                      className={cn(
                                        "w-1.5 rounded-[2px]",
                                        index === series.length - 1
                                          ? "bg-primary"
                                          : "bg-foreground/25",
                                      )}
                                      style={{ height: `${heightPercent}%` }}
                                    />
                                  );
                                })}
                              </span>
                            ) : null}
                            <ChevronDown
                              aria-hidden
                              className={cn(
                                "h-4 w-4 text-foreground-secondary transition-transform",
                                isExpanded && "rotate-180",
                              )}
                            />
                          </span>
                        </span>
                        <span className="flex w-full flex-col gap-2 min-w-0 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                          <span className="min-w-0">
                            <span className="block text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                              {t.utilities.priceTrackerLastPrice}
                            </span>
                            <span className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
                              <span className="max-w-full text-base font-extrabold font-mono tnum break-words [overflow-wrap:anywhere] text-foreground">
                                {formatMoney(
                                  finiteOrZero(
                                    group.latestPurchase.unitPrice,
                                  ),
                                  group.currency,
                                )}
                              </span>
                              <span className="text-[11px] text-foreground-secondary">
                                {formatPurchaseDate(
                                  group.latestPurchase.dateKey,
                                )}
                              </span>
                            </span>
                          </span>
                          <span className="flex min-w-0 max-w-full flex-col items-start gap-1 sm:shrink-0 sm:items-end">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary sm:text-right">
                              {t.utilities.priceTrackerChange}
                            </span>
                            {group.change == null ? (
                              <span className="font-mono text-sm font-bold tnum text-foreground-secondary">
                                —
                              </span>
                            ) : group.change > 0 ? (
                              <span className="inline-flex max-w-full whitespace-normal break-words items-center gap-1 rounded-full border border-destructive/20 bg-destructive-muted px-2 py-0.5 font-mono text-[11px] font-bold tnum text-destructive">
                                <TrendingUp
                                  className="h-3 w-3 shrink-0"
                                  aria-hidden
                                />
                                {changeLabel}
                              </span>
                            ) : group.change < 0 ? (
                              <span className="inline-flex max-w-full whitespace-normal break-words items-center gap-1 rounded-full border border-success/20 bg-success-muted px-2 py-0.5 font-mono text-[11px] font-bold tnum text-success">
                                <TrendingDown
                                  className="h-3 w-3 shrink-0"
                                  aria-hidden
                                />
                                {changeLabel}
                              </span>
                            ) : (
                              <span className="inline-flex max-w-full whitespace-normal break-words items-center gap-1 rounded-full bg-muted px-2 py-0.5 font-mono text-[11px] font-bold tnum text-foreground-secondary">
                                {changeLabel}
                              </span>
                            )}
                          </span>
                        </span>
                        <span className="flex flex-wrap gap-x-3 gap-y-0.5 min-w-0 max-w-full text-[11px] text-foreground-secondary">
                          <span className="flex flex-wrap items-baseline gap-x-1.5 min-w-0 max-w-full">
                            <span className="min-w-0">
                              {t.utilities.priceTrackerFirstPurchase}
                            </span>
                            <span className="font-mono tnum break-words [overflow-wrap:anywhere] text-foreground">
                              {formatMoney(
                                finiteOrZero(
                                  group.firstPurchase.unitPrice,
                                ),
                                group.currency,
                              )}
                            </span>
                            <span className="min-w-0">
                              {formatPurchaseDate(
                                group.firstPurchase.dateKey,
                              )}
                            </span>
                          </span>
                          <span className="flex flex-wrap items-baseline gap-x-1.5 min-w-0 max-w-full">
                            <span className="min-w-0">{t.utilities.priceTrackerRange}</span>
                            <span className="font-mono tnum break-words [overflow-wrap:anywhere] text-foreground">
                              {formatMoney(
                                finiteOrZero(group.minPrice),
                                group.currency,
                              )}
                            </span>
                            <span aria-hidden="true">→</span>
                            <span className="font-mono tnum break-words [overflow-wrap:anywhere] text-foreground">
                              {formatMoney(
                                finiteOrZero(group.maxPrice),
                                group.currency,
                              )}
                            </span>
                          </span>
                        </span>
                      </button>
                      {isExpanded ? (
                        <div
                          id={panelId}
                          className="mt-2 flex flex-col gap-1 border-t border-border/40 pt-2"
                        >
                          {visiblePurchases.map((occurrence, index) => (
                            <div
                              key={`${occurrence.dateKey}-${index}`}
                              className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 min-w-0 text-[11px] text-foreground-secondary"
                            >
                              <span className="min-w-0 [overflow-wrap:anywhere]">
                                {formatPurchaseDate(occurrence.dateKey)}
                              </span>
                              <span className="font-mono tnum min-w-0 break-words [overflow-wrap:anywhere] text-right text-foreground">
                                {formatMoney(
                                  finiteOrZero(occurrence.unitPrice),
                                  group.currency,
                                )}
                              </span>
                            </div>
                          ))}
                          {group.occurrences.length >
                            EXPANDED_PREVIEW_LIMIT && !showAll ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setShowAllKeys((current) =>
                                  new Set(current).add(rowKey),
                                )
                              }
                              className="mt-1 self-start"
                            >
                              {t.utilities.showMore}
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
            </div>
          </div>
        )}
        {transactions ? (
          <div className="flex flex-col gap-1">
            {analyzedAtLabel ? (
              <p className="text-[11px] text-foreground-secondary">
                {analyzedAtLabel}
              </p>
            ) : null}
            {totalGroups > 0 && filteredGroups.length > 0 ? (
              <p className="text-[11px] text-foreground-secondary">
                {t.utilities.showingOf
                  .replace("{shown}", String(renderedGroups.length))
                  .replace("{total}", String(filteredGroups.length))}
              </p>
            ) : null}
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.toolScannedCount.replace(
                "{count}",
                String(scannedCount),
              )}
            </p>
            {scannedCount === 5000 ? (
              <p className="text-[11px] text-foreground-secondary">
                {t.utilities.toolTruncatedWarning}
              </p>
            ) : null}
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.toolDisclaimerEstimate}
            </p>
          </div>
        ) : null}
      </ToolSection>
    </ToolShell>
  );
}
