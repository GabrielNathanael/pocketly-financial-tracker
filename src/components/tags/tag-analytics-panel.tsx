"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Hash } from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";
import type { TagStat } from "@/actions/tag-analytics";
import { getTagAnalytics, type TagAnalytics } from "@/actions/tag-analytics";
import { formatCurrency } from "@/lib/utils/currency";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { SearchableSelect } from "@/components/ui/searchable-select";

interface Props {
  stats: TagStat[];
  initialAnalytics: TagAnalytics | null;
}

export function TagAnalyticsPanel({ stats, initialAnalytics }: Props) {
  const { t } = useLanguage();
  const [selected, setSelected] = useState(initialAnalytics?.tag ?? "all");
  const [analytics, setAnalytics] = useState<TagAnalytics | null>(initialAnalytics);
  const [isLoading, setIsLoading] = useState(false);

  const handleSelect = async (value: string) => {
    setSelected(value);
    if (value === "all") {
      setAnalytics(null);
      return;
    }
    setIsLoading(true);
    const result = await getTagAnalytics(value);
    setIsLoading(false);
    setAnalytics(result);
  };

  const maxCategoryTotal = analytics
    ? Math.max(
        1,
        ...analytics.byCategory.map((slice) =>
          Object.values(slice.totalsByCurrency).reduce((sum, n) => sum + n, 0),
        ),
      )
    : 1;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-base font-bold text-foreground">{t.tags.tabAnalytics}</h2>
        <p className="mt-1 text-xs text-foreground-muted">{t.tags.subtitle}</p>
      </div>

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

      {isLoading && (
        <div className="flex flex-col gap-4" aria-busy="true" aria-live="polite">
          <Card className="p-4">
            <Skeleton className="h-5 w-32 rounded-md bg-surface-muted" />
            <Skeleton className="mt-2 h-3 w-56 rounded-md bg-surface-subtle" />
            <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="rounded-xl border border-border p-3">
                  <Skeleton className="h-2.5 w-12 rounded bg-surface-subtle" />
                  <Skeleton className="mt-2 h-4 w-28 rounded bg-surface-muted" />
                  <Skeleton className="mt-1.5 h-3 w-24 rounded bg-surface-subtle" />
                </div>
              ))}
            </div>
          </Card>
          <Card className="p-4">
            <Skeleton className="h-4 w-40 rounded bg-surface-muted" />
            <div className="mt-4 flex flex-col gap-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="flex flex-col gap-1.5">
                  <Skeleton className="h-3 w-24 rounded bg-surface-subtle" />
                  <Skeleton className="h-1.5 w-full rounded-full bg-surface-muted" />
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {!isLoading && !analytics && (
        <Card className="p-6 text-center text-sm text-foreground-muted">
          {t.tags.analyticsNoSelection}
        </Card>
      )}

      {!isLoading && analytics && (
        <>
          <Card className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-lg font-bold text-foreground">
                <Hash className="h-4 w-4 text-primary" />#{analytics.tag}
              </div>
              <span className="text-xs font-semibold text-foreground-muted">
                {analytics.count} {t.tags.analyticsTransactions}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-foreground-muted">{t.tags.analyticsHint}</p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {Object.entries(analytics.totalsByCurrency).map(([currency, totals]) => (
                <div key={currency} className="rounded-xl border border-border p-3">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-foreground-muted">
                    {currency}
                  </p>
                  <p className="mt-1 text-sm font-bold text-danger">
                    {t.tags.analyticsExpense}: {formatCurrency(totals.expense, currency)}
                  </p>
                  <p className="text-sm font-bold text-success">
                    {t.tags.analyticsIncome}: {formatCurrency(totals.income, currency)}
                  </p>
                </div>
              ))}
            </div>
            <Link
              href={`/transactions?tag=${encodeURIComponent(analytics.tag)}`}
              className="mt-3 inline-flex items-center gap-1 text-xs font-bold text-primary"
            >
              {t.tags.analyticsOpenTransactions}
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </Card>

          <Card className="p-4">
            <h3 className="text-sm font-bold text-foreground">
              {t.tags.analyticsByCategory}
            </h3>
            <div className="mt-3 flex flex-col gap-3">
              {analytics.byCategory.length === 0 && (
                <p className="text-sm text-foreground-muted">{t.tags.analyticsEmpty}</p>
              )}
              {analytics.byCategory.map((slice) => {
                const total = Object.values(slice.totalsByCurrency).reduce(
                  (sum, n) => sum + n,
                  0,
                );
                return (
                  <div key={slice.categoryName}>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-foreground">
                        {slice.categoryName}
                      </span>
                      <span className="text-foreground-muted">
                        {Object.entries(slice.totalsByCurrency)
                          .map(([currency, amount]) =>
                            formatCurrency(amount, currency, { compact: true }),
                          )
                          .join(" · ")}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-muted">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${Math.max(3, (Math.abs(total) / maxCategoryTotal) * 100)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>

          <Card className="p-4">
            <h3 className="text-sm font-bold text-foreground">{t.tags.analyticsByMonth}</h3>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-foreground-muted">
                  <tr>
                    <th className="pb-2">{t.tags.analyticsMonth}</th>
                    <th className="pb-2">{t.tags.analyticsCurrency}</th>
                    <th className="pb-2 text-right">{t.tags.analyticsExpense}</th>
                    <th className="pb-2 text-right">{t.tags.analyticsIncome}</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.byMonth.map((point) => (
                    <tr key={`${point.month}-${point.currency}`} className="border-t border-border">
                      <td className="py-2 font-semibold">{point.month}</td>
                      <td className="py-2 text-foreground-muted">{point.currency}</td>
                      <td className="py-2 text-right text-danger">
                        {formatCurrency(point.expense, point.currency, { compact: true })}
                      </td>
                      <td className="py-2 text-right text-success">
                        {formatCurrency(point.income, point.currency, { compact: true })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="p-4">
            <h3 className="text-sm font-bold text-foreground">{t.tags.analyticsRecent}</h3>
            <div className="mt-3 flex flex-col divide-y divide-border">
              {analytics.recent.map((tx) => (
                <Link
                  key={tx.id}
                  href={`/transactions/${tx.id}`}
                  className="flex items-center justify-between gap-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-foreground">
                      {tx.description || tx.categoryName}
                    </p>
                    <p className="text-foreground-muted">
                      {tx.date.substring(0, 10)} · {tx.categoryName}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 font-bold ${
                      tx.type === "expense" ? "text-danger" : "text-success"
                    }`}
                  >
                    {tx.type === "expense" ? "-" : "+"}
                    {formatCurrency(tx.amount, tx.currency)}
                  </span>
                </Link>
              ))}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
