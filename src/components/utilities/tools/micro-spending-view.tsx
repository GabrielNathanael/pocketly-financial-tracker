"use client";

import { useMemo, useState } from "react";
import { format, parseISO, subDays } from "date-fns";
import {
  FieldLabel,
  MetricTile,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { Button } from "@/components/ui/button";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import { useLanguage } from "@/lib/i18n/language-context";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import {
  formatInstantInTimeZone,
  zonedTodayLocalNoon,
} from "@/lib/utils/date";
import { getCurrencyMinorUnit, roundMoney } from "@/lib/utils/currency";
import { getCleanDescription } from "@/lib/utils/description";
import { usePersistentState } from "../use-persistent-state";

const WINDOW_DAYS = 90;
const ROW_LIMIT = 5000;
const MAX_ROWS = 10;
const MULTIPLIER_OPTIONS: readonly number[] = [0.5, 1, 2, 4];

function thresholdFor(currency: string): number {
  return getCurrencyMinorUnit(currency) === 0 ? 25000 : 5;
}

function effectiveThresholdFor(currency: string, multiplier: number): number {
  return roundMoney(thresholdFor(currency) * multiplier, currency);
}

function normalizeMerchant(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function mostFrequent(values: string[]): string {
  const counts = new Map<string, number>();
  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed) continue;
    counts.set(trimmed, (counts.get(trimmed) ?? 0) + 1);
  }
  let best = "";
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

interface Group {
  key: string;
  name: string;
  currency: string;
  total: number;
  count: number;
}

interface CurrencySummary {
  currency: string;
  total: number;
  count: number;
  totalSpend: number;
  totalCount: number;
}

interface MicroResult {
  categories: Group[];
  merchants: Group[];
  summaries: CurrencySummary[];
}

function sortGroups(groups: Group[]): Group[] {
  return groups.sort((a, b) => {
    if (b.total !== a.total) return b.total - a.total;
    if (b.count !== a.count) return b.count - a.count;
    return a.name.localeCompare(b.name);
  });
}

/**
 * Top-N within each currency (flattened by currency) — a pooled numeric
 * sort would let the largest-denomination currency fill every slot.
 */
function takeTopPerCurrency(groups: Group[], perCurrency: number): Group[] {
  const byCurrency = new Map<string, Group[]>();
  for (const group of groups) {
    const list = byCurrency.get(group.currency) ?? [];
    list.push(group);
    byCurrency.set(group.currency, list);
  }
  const ranked: Group[] = [];
  for (const currency of [...byCurrency.keys()].sort()) {
    ranked.push(
      ...sortGroups(byCurrency.get(currency) ?? []).slice(0, perCurrency),
    );
  }
  return ranked;
}

interface Denominator {
  total: number;
  count: number;
}

/**
 * Derives the result from already-fetched rows + multiplier (no refetch):
 * the denominator sums ALL fetched expenses per currency before threshold
 * filtering; grouping/count/annualized math below is unchanged.
 */
function computeMicroResult(
  rows: UtilityAnalysisTransaction[],
  multiplier: number,
): MicroResult {
  interface CategoryGroup extends Group {
    displayName: string;
  }
  interface MerchantGroup extends Group {
    names: string[];
    merchantKey: string;
  }
  interface MicroSummary {
    currency: string;
    total: number;
    count: number;
  }

  const categoryMap = new Map<string, CategoryGroup>();
  const merchantMap = new Map<string, MerchantGroup>();
  const summaryMap = new Map<string, MicroSummary>();
  const denominatorMap = new Map<string, Denominator>();

  for (const tx of rows) {
    const parsed = parseISO(tx.transaction_date);
    if (Number.isNaN(parsed.getTime())) continue;
    // Local date is validated via parseISO; grouping below is amount-based.

    const amount = Number.isFinite(tx.amount) ? tx.amount : 0;
    const currency = tx.currency || "IDR";
    if (!(amount > 0)) continue;

    let denominator = denominatorMap.get(currency);
    if (!denominator) {
      denominator = { total: 0, count: 0 };
      denominatorMap.set(currency, denominator);
    }
    denominator.total += amount;
    denominator.count += 1;

    if (amount > effectiveThresholdFor(currency, multiplier)) continue;

    let summary = summaryMap.get(currency);
    if (!summary) {
      summary = { currency, total: 0, count: 0 };
      summaryMap.set(currency, summary);
    }
    summary.total += amount;
    summary.count += 1;

    const categoryName = tx.category?.name?.trim() || "-";
    const categoryKey = `${currency}|${categoryName.toLowerCase()}`;
    let category = categoryMap.get(categoryKey);
    if (!category) {
      category = {
        key: categoryKey,
        name: categoryName,
        displayName: categoryName,
        currency,
        total: 0,
        count: 0,
      };
      categoryMap.set(categoryKey, category);
    }
    category.total += amount;
    category.count += 1;

    const cleaned = getCleanDescription(tx.description);
    const merchantKey = normalizeMerchant(cleaned);
    const merchantMapKey = `${currency}|${merchantKey}`;
    let merchant = merchantMap.get(merchantMapKey);
    if (!merchant) {
      merchant = {
        key: merchantMapKey,
        name: merchantKey || "-",
        merchantKey,
        names: [],
        currency,
        total: 0,
        count: 0,
      };
      merchantMap.set(merchantMapKey, merchant);
    }
    if (cleaned.trim()) merchant.names.push(cleaned);
    merchant.total += amount;
    merchant.count += 1;
  }

  const categories: Group[] = takeTopPerCurrency(
    [...categoryMap.values()].map((group) => ({
      key: group.key,
      name: group.displayName,
      currency: group.currency,
      total: group.total,
      count: group.count,
    })),
    MAX_ROWS,
  );

  const merchants: Group[] = takeTopPerCurrency(
    [...merchantMap.values()].map((group) => ({
      key: group.key,
      name: mostFrequent(group.names) || group.merchantKey || "-",
      currency: group.currency,
      total: group.total,
      count: group.count,
    })),
    MAX_ROWS,
  );

  const summaries: CurrencySummary[] = [...summaryMap.values()]
    .map((summary) => {
      const denominator = denominatorMap.get(summary.currency);
      return {
        currency: summary.currency,
        total: summary.total,
        count: summary.count,
        totalSpend: denominator?.total ?? 0,
        totalCount: denominator?.count ?? 0,
      };
    })
    .sort((a, b) => a.currency.localeCompare(b.currency));

  return { categories, merchants, summaries };
}

type ListMode = "categories" | "merchants";

export function MicroSpendingView() {
  const { t, language } = useLanguage();
  const timeZone = useTimeZone();
  const formatMoney = useUtilityMoney();
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [analyzedAt, setAnalyzedAt] = useState<Date | null>(null);
  const [scannedCount, setScannedCount] = useState(0);
  const [rows, setRows] = useState<UtilityAnalysisTransaction[] | null>(null);
  const [listMode, setListMode] = useState<ListMode>("categories");
  const [multiplierRaw, setMultiplier] = usePersistentState<number>(
    "micro-spending-multiplier",
    1,
  );
  const multiplier = MULTIPLIER_OPTIONS.includes(multiplierRaw)
    ? multiplierRaw
    : 1;

  const result = useMemo(
    () => (rows ? computeMicroResult(rows, multiplier) : null),
    [rows, multiplier],
  );

  const analyze = async () => {
    if (loading) return;
    setLoading(true);
    setLoadFailed(false);
    try {
      const today = zonedTodayLocalNoon(timeZone);
      const startDate = format(subDays(today, WINDOW_DAYS - 1), "yyyy-MM-dd");
      const endDate = format(today, "yyyy-MM-dd");
      const fetched: UtilityAnalysisTransaction[] =
        await getUtilityAnalysisTransactions({
          startDate,
          endDate,
          types: ["expense"],
          limit: ROW_LIMIT,
        });
      setScannedCount(fetched.length);
      setRows(fetched);
      setAnalyzed(true);
      setAnalyzedAt(new Date());
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };

  const scopeCaption = t.utilities.microSpendingScopeCaption
    .replace(
      "{idrThreshold}",
      formatMoney(effectiveThresholdFor("IDR", multiplier), "IDR"),
    )
    .replace(
      "{otherThreshold}",
      formatMoney(effectiveThresholdFor("USD", multiplier), "USD"),
    );

  const analyzeButtonLabel = loading
    ? t.utilities.analyzing
    : analyzed
      ? t.utilities.analyzeAgain
      : t.utilities.analyzeNow;

  const microTotalByCurrency = new Map<string, number>(
    (result?.summaries ?? []).map((summary) => [
      summary.currency,
      summary.total,
    ]),
  );

  const renderGroup = (group: Group) => {
    const countLabel = t.utilities.microSpendingTransactions.replace(
      "{count}",
      String(group.count),
    );
    const annualized = group.total * (365 / WINDOW_DAYS);
    const annualizedLabel = `${t.utilities.microSpendingAnnualized}: ${formatMoney(annualized, group.currency)}`;
    const microTotal = microTotalByCurrency.get(group.currency) ?? 0;
    const proportion =
      microTotal > 0
        ? Math.min(100, Math.max(0, (group.total / microTotal) * 100))
        : 0;
    return (
      <li
        key={group.key}
        className="glass-soft rounded-xl px-3.5 py-3 flex flex-col gap-1.5 min-w-0 sm:flex-row sm:items-start sm:justify-between sm:gap-3"
      >
        <div className="flex flex-col gap-1.5 min-w-0 flex-1 w-full">
          <p className="text-sm font-bold text-foreground line-clamp-2 break-words">
            {group.name}
          </p>
          <div
            aria-hidden="true"
            className="h-1.5 w-full min-w-0 max-w-56 rounded-full bg-muted overflow-hidden"
          >
            <div
              className="h-full rounded-full bg-foreground transition-all"
              style={{ width: `${proportion}%` }}
            />
          </div>
          <span className="text-[11px] text-foreground-secondary break-words">
            {group.currency}
          </span>
        </div>
        <div className="flex flex-col items-start gap-0.5 min-w-0 text-left break-words sm:items-end sm:text-right sm:shrink-0">
          <p className="text-sm font-extrabold font-mono tnum text-foreground break-words">
            {formatMoney(group.total, group.currency)}
          </p>
          <span className="text-[11px] text-foreground-secondary break-words">
            {countLabel}
          </span>
          <span className="text-[11px] text-foreground-secondary break-words">
            {annualizedLabel}
          </span>
        </div>
      </li>
    );
  };

  const isFirstLoading = loading && !analyzed;

  const isEmpty =
    analyzed &&
    result !== null &&
    result.summaries.length === 0 &&
    result.categories.length === 0 &&
    result.merchants.length === 0;

  const activeGroups =
    result === null
      ? []
      : listMode === "categories"
        ? result.categories
        : result.merchants;

  const resultsClassName =
    loading && analyzed
      ? "flex flex-col gap-4 border-t border-border pt-4 min-w-0 opacity-60 pointer-events-none transition-opacity"
      : "flex flex-col gap-4 border-t border-border pt-4 min-w-0 transition-opacity";

  return (
    <ToolShell
      title={t.utilities.microSpendingTitle}
      description={t.utilities.microSpendingDesc}
    >
      <ToolSection>
        <div className="flex flex-col gap-3">
          <p className="text-[11px] text-foreground-secondary break-words">
            {scopeCaption}
          </p>
          <div className="flex flex-col gap-1.5 min-w-0 w-full sm:max-w-xs">
            <FieldLabel info={t.utilities.microSpendingMultiplierInfo}>
              {t.utilities.microSpendingMultiplierLabel}
            </FieldLabel>
            <SegmentedSwitch
              ariaLabel={t.utilities.microSpendingMultiplierLabel}
              layout="grid"
              containerClassName="glass-soft rounded-xl w-full"
              buttonClassName="px-3 py-2"
              value={String(multiplier)}
              onChange={(value) => setMultiplier(Number(value))}
              options={MULTIPLIER_OPTIONS.map((option) => ({
                value: String(option),
                label: `${option}×`,
              }))}
            />
          </div>
          <div>
            <Button
              onClick={analyze}
              isLoading={loading}
              disabled={loading}
              aria-label={analyzeButtonLabel}
              className="w-full sm:w-auto"
            >
              {analyzeButtonLabel}
            </Button>
          </div>
          {analyzedAt ? (
            <div className="flex flex-col gap-0.5 min-w-0">
              <p className="text-[11px] text-foreground-secondary">
                {t.utilities.analyzedAt.replace(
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
                )}
              </p>
              <p className="text-[11px] text-foreground-secondary">
                {t.utilities.toolScannedCount.replace(
                  "{count}",
                  String(scannedCount),
                )}
              </p>
              {scannedCount === ROW_LIMIT ? (
                <p className="text-[11px] font-semibold text-foreground-secondary">
                  {t.utilities.toolTruncatedWarning}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
        {loadFailed ? (
          <p className="text-xs font-bold text-destructive">
            {t.utilities.toolLoadFailed}
          </p>
        ) : null}
        <div aria-busy={loading} className={resultsClassName}>
          {isFirstLoading ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[1, 2].map((i) => (
                  <div
                    key={i}
                    className="glass-soft rounded-xl p-5 min-w-0 flex flex-col gap-2"
                  >
                    <Skeleton className="h-2.5 w-24 max-w-full rounded-full" />
                    <Skeleton className="h-7 w-36 max-w-full rounded-full" />
                    <Skeleton className="h-2.5 w-20 max-w-full rounded-full" />
                  </div>
                ))}
              </div>
              <div className="flex flex-col gap-3 min-w-0">
                <Skeleton className="h-3 w-28 rounded-full" />
                <ul className="flex flex-col gap-2.5">
                  {[1, 2, 3].map((i) => (
                    <li
                      key={i}
                      className="glass-soft rounded-xl px-3.5 py-3 flex flex-col gap-1.5 min-w-0 sm:flex-row sm:items-start sm:justify-between sm:gap-3"
                    >
                      <div className="flex flex-col gap-1.5 min-w-0 flex-1 w-full">
                        <Skeleton className="h-3 w-44 max-w-full rounded-full" />
                        <Skeleton className="h-2 w-32 max-w-full rounded-full" />
                        <Skeleton className="h-2.5 w-40 max-w-full rounded-full" />
                      </div>
                      <div className="flex flex-col items-start gap-1.5 min-w-0 sm:items-end sm:shrink-0">
                        <Skeleton className="h-3.5 w-20 max-w-full rounded-full" />
                        <Skeleton className="h-2.5 w-10 max-w-full rounded-full" />
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          ) : !analyzed ? (
            <p className="text-xs text-foreground-secondary">
              {t.utilities.toolNoCandidateYet}
            </p>
          ) : isEmpty ? (
            <EmptyState
              mascot="proud"
              mascotSize="sm"
              title={t.utilities.microSpendingCleanTitle}
              description={t.utilities.microSpendingCleanDesc}
            />
          ) : (
            <>
              {result && result.summaries.length > 0 ? (
                <div className="flex flex-col gap-3 min-w-0">
                  <h2 className="text-sm font-bold text-foreground">
                    {t.utilities.toolResultLabel}
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {result.summaries.map((summary) => {
                      const pct =
                        summary.totalSpend > 0
                          ? (summary.total / summary.totalSpend) * 100
                          : 0;
                      const pctLine = t.utilities.microSpendingShareOfSpend
                        .replace("{pct}", pct.toFixed(1))
                        .replace(
                          "{totalSpend}",
                          formatMoney(summary.totalSpend, summary.currency),
                        );
                      const countLine =
                        t.utilities.microSpendingShareOfTransactions
                          .replace("{count}", String(summary.count))
                          .replace("{totalCount}", String(summary.totalCount));
                      const annualizedLine =
                        t.utilities.microSpendingAnnualizedHeadline.replace(
                          "{amount}",
                          formatMoney(
                            summary.total * (365 / WINDOW_DAYS),
                            summary.currency,
                          ),
                        );
                      return (
                        <div
                          key={summary.currency}
                          className="flex flex-col gap-1.5 min-w-0"
                        >
                          <MetricTile
                            size="hero"
                            info={t.utilities.microSpendingShareInfo}
                            label={`${t.utilities.totalLabel} (${summary.currency})`}
                            value={formatMoney(summary.total, summary.currency)}
                            sublabel={pctLine}
                          />
                          <p className="text-[11px] text-foreground-secondary px-1 break-words">
                            {countLine}
                          </p>
                          <p className="text-[11px] text-foreground-secondary px-1 break-words">
                            {annualizedLine}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {result && activeGroups.length > 0 ? (
                <div className="flex flex-col gap-3 border-t border-border pt-4 min-w-0">
                  <h2 className="text-sm font-bold text-foreground">
                    {t.utilities.microSpendingBreakdownLabel}
                  </h2>
                  <SegmentedSwitch
                    ariaLabel={t.utilities.toolResultLabel}
                    layout="grid"
                    containerClassName="glass-soft rounded-xl w-full sm:w-80"
                    buttonClassName="px-3 py-2"
                    value={listMode}
                    onChange={(value) => setListMode(value as ListMode)}
                    options={[
                      {
                        value: "categories",
                        label: t.utilities.categoriesLabel,
                      },
                      {
                        value: "merchants",
                        label: t.utilities.microSpendingMerchants,
                      },
                    ]}
                  />
                  <ul className="flex flex-col gap-2.5">
                    {activeGroups.map(renderGroup)}
                  </ul>
                </div>
              ) : null}
            </>
          )}
        </div>
      </ToolSection>
    </ToolShell>
  );
}
