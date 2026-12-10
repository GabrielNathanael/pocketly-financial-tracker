"use client";

import { useState } from "react";
import { format, parseISO, subDays } from "date-fns";
import {
  MetricTile,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import { useLanguage } from "@/lib/i18n/language-context";
import { getCurrencyMinorUnit } from "@/lib/utils/currency";
import { getCleanDescription } from "@/lib/utils/description";

const WINDOW_DAYS = 90;
const ROW_LIMIT = 5000;
const MAX_ROWS = 10;

function thresholdFor(currency: string): number {
  return getCurrencyMinorUnit(currency) === 0 ? 25000 : 5;
}

function normalizeMerchant(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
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
    ranked.push(...sortGroups(byCurrency.get(currency) ?? []).slice(0, perCurrency));
  }
  return ranked;
}

export function MicroSpendingView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const [loading, setLoading] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [scannedCount, setScannedCount] = useState(0);
  const [result, setResult] = useState<MicroResult | null>(null);

  const analyze = async () => {
    if (loading) return;
    setLoading(true);
    try {
      const now = new Date();
      const startDate = format(subDays(now, WINDOW_DAYS), "yyyy-MM-dd");
      const endDate = format(now, "yyyy-MM-dd");
      const rows: UtilityAnalysisTransaction[] =
        await getUtilityAnalysisTransactions({
          startDate,
          endDate,
          types: ["expense"],
          limit: ROW_LIMIT,
        });
      setScannedCount(rows.length);

      interface CategoryGroup extends Group {
        displayName: string;
      }
      interface MerchantGroup extends Group {
        names: string[];
        merchantKey: string;
      }

      const categoryMap = new Map<string, CategoryGroup>();
      const merchantMap = new Map<string, MerchantGroup>();
      const summaryMap = new Map<string, CurrencySummary>();

      for (const tx of rows) {
        const parsed = parseISO(tx.transaction_date);
        if (Number.isNaN(parsed.getTime())) continue;
        // Local date is validated via parseISO; grouping below is amount-based.

        const amount = Number.isFinite(tx.amount) ? tx.amount : 0;
        const currency = tx.currency || "IDR";
        if (!(amount > 0) || amount > thresholdFor(currency)) continue;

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

      const summaries = [...summaryMap.values()].sort((a, b) =>
        a.currency.localeCompare(b.currency),
      );

      setResult({ categories, merchants, summaries });
      setAnalyzed(true);
    } catch {
      setResult({ categories: [], merchants: [], summaries: [] });
      setAnalyzed(true);
    } finally {
      setLoading(false);
    }
  };

  const renderGroup = (group: Group) => {
    const thresholdLabel = t.utilities.microSpendingThreshold.replace(
      "{amount}",
      formatMoney(thresholdFor(group.currency), group.currency),
    );
    const countLabel = t.utilities.microSpendingTransactions.replace(
      "{count}",
      String(group.count),
    );
    const annualized = group.total * (365 / WINDOW_DAYS);
    const annualizedLabel = `${t.utilities.microSpendingAnnualized}: ${formatMoney(annualized, group.currency)}`;
    return (
      <li
        key={group.key}
        className="glass-soft rounded-xl px-3.5 py-3 flex items-start justify-between gap-3 min-w-0"
      >
        <div className="flex flex-col gap-0.5 min-w-0">
          <p className="text-sm font-bold text-foreground truncate">
            {group.name}
          </p>
          <p className="text-[11px] text-foreground-secondary">
            {group.currency} / {thresholdLabel}
          </p>
          <p className="text-[11px] text-foreground-secondary">
            {countLabel} / {annualizedLabel}
          </p>
        </div>
        <div className="flex flex-col items-end gap-0.5 shrink-0">
          <p className="text-sm font-extrabold font-mono tnum text-foreground">
            {formatMoney(group.total, group.currency)}
          </p>
          <p className="text-[11px] text-foreground-secondary">
            {group.currency}
          </p>
        </div>
      </li>
    );
  };

  const isFirstLoading = loading && !analyzed;

  const isEmpty =
    analyzed &&
    result !== null &&
    result.categories.length === 0 &&
    result.merchants.length === 0;

  return (
    <ToolShell
      title={t.utilities.microSpendingTitle}
      description={t.utilities.microSpendingDesc}
    >
      <ToolSection>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            onClick={analyze}
            isLoading={loading}
            disabled={loading}
            aria-label={t.utilities.analyzeNow}
          >
            {loading ? t.utilities.analyzing : t.utilities.analyzeNow}
          </Button>
          {analyzed && !loading ? (
            <div className="flex flex-col gap-0.5 min-w-0">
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
      </ToolSection>

      {isFirstLoading ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[1, 2].map((i) => (
              <div
                key={i}
                className="glass-soft rounded-xl p-3.5 min-w-0 flex flex-col gap-2"
              >
                <Skeleton className="h-2.5 w-24 max-w-full rounded-full" />
                <Skeleton className="h-4 w-32 max-w-full rounded-full" />
                <Skeleton className="h-2.5 w-20 max-w-full rounded-full" />
              </div>
            ))}
          </div>
          <ToolSection>
            <Skeleton className="h-3 w-28 rounded-full" />
            <ul className="flex flex-col gap-2.5">
              {[1, 2, 3].map((i) => (
                <li
                  key={i}
                  className="glass-soft rounded-xl px-3.5 py-3 flex items-start justify-between gap-3 min-w-0"
                >
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <Skeleton className="h-3 w-44 max-w-[40vw] rounded-full" />
                    <Skeleton className="h-2 w-32 max-w-full rounded-full" />
                    <Skeleton className="h-2.5 w-40 max-w-full rounded-full" />
                  </div>
                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    <Skeleton className="h-3.5 w-20 rounded-full" />
                    <Skeleton className="h-2.5 w-10 rounded-full" />
                  </div>
                </li>
              ))}
            </ul>
          </ToolSection>
        </>
      ) : !analyzed ? (
        <ToolSection>
          <p className="text-xs text-foreground-secondary">
            {t.utilities.toolNoCandidateYet}
          </p>
        </ToolSection>
      ) : (
        <>
          {analyzed && result && result.summaries.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {result.summaries.map((summary) => (
                <MetricTile
                  key={summary.currency}
                  label={`${t.utilities.totalLabel} (${summary.currency})`}
                  value={formatMoney(summary.total, summary.currency)}
                  sublabel={t.utilities.microSpendingTransactions.replace(
                    "{count}",
                    String(summary.count),
                  )}
                />
              ))}
            </div>
          ) : null}

          {analyzed && result && result.categories.length > 0 ? (
            <ToolSection title={t.utilities.categoriesLabel}>
              <ul className="flex flex-col gap-2.5">
                {result.categories.map(renderGroup)}
              </ul>
            </ToolSection>
          ) : null}

          {analyzed && result && result.merchants.length > 0 ? (
            <ToolSection title={t.utilities.microSpendingMerchants}>
              <ul className="flex flex-col gap-2.5">
                {result.merchants.map(renderGroup)}
              </ul>
            </ToolSection>
          ) : null}

          {isEmpty ? (
            <EmptyState
              title={t.utilities.toolNoCandidateYet}
              description={t.utilities.microSpendingDesc}
            />
          ) : null}
        </>
      )}
    </ToolShell>
  );
}
