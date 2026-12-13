"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { format, parseISO, subDays } from "date-fns";
import { id as idLocale, enUS } from "date-fns/locale";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import { useLanguage } from "@/lib/i18n/language-context";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import {
  formatInstantInTimeZone,
  instantToDateStringInTimeZone,
  zonedTodayLocalNoon,
} from "@/lib/utils/date";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import {
  InfoPopover,
  MetricTile,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { getCleanDescription } from "@/lib/utils/description";
import {
  normalizeStoredItems,
  parseItemsFromDescription,
  type TransactionItem,
} from "@/lib/utils/transaction-items";

const WINDOW_DAYS = 180;
const ROW_LIMIT = 5000;
const INITIAL_VISIBLE_PER_GROUP = 5;

/** An item is incomplete when its name is blank or price/quantity is not a positive finite number. */
function hasIncompleteItem(items: TransactionItem[]): boolean {
  return items.some((item) => {
    if (!item.name || !item.name.trim()) return true;
    const price = parseFloat(item.price);
    if (!Number.isFinite(price) || price <= 0) return true;
    const quantity = parseFloat(item.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) return true;
    return false;
  });
}

export function DataHealthView() {
  const { t, language } = useLanguage();
  const timeZone = useTimeZone();
  const formatMoney = useUtilityMoney();
  const [loading, setLoading] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [hasAnalyzedEver, setHasAnalyzedEver] = useState(false);
  const [analyzedAt, setAnalyzedAt] = useState<Date | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [rows, setRows] = useState<UtilityAnalysisTransaction[] | null>(null);
  const [expandedGroups, setExpandedGroups] =
    useState<Record<string, boolean>>({});

  const dateLocale = language === "id" ? idLocale : enUS;

  const handleAnalyze = async () => {
    if (loading) return;
    setHasAnalyzedEver(true);
    setLoading(true);
    setLoadFailed(false);
    try {
      const today = zonedTodayLocalNoon(timeZone);
      const fetched = await getUtilityAnalysisTransactions({
        startDate: format(subDays(today, WINDOW_DAYS), "yyyy-MM-dd"),
        endDate: format(today, "yyyy-MM-dd"),
        types: ["expense", "income"],
        limit: ROW_LIMIT,
        includeItems: true,
        includePayments: true,
      });
      setRows(fetched);
      setAnalyzed(true);
      setAnalyzedAt(new Date());
      setExpandedGroups({});
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };

  const findings = useMemo(() => {
    const noTags: UtilityAnalysisTransaction[] = [];
    const emptyDescription: UtilityAnalysisTransaction[] = [];
    const incompleteItems: UtilityAnalysisTransaction[] = [];
    if (!rows) {
      return { noTags, emptyDescription, incompleteItems };
    }
    for (const tx of rows) {
      if ((tx.tags ?? []).length === 0) {
        noTags.push(tx);
      }
      if (getCleanDescription(tx.description).trim() === "") {
        emptyDescription.push(tx);
      }
      const storedItems = normalizeStoredItems(tx.items);
      const items =
        storedItems.length > 0
          ? storedItems
          : parseItemsFromDescription(tx.description);
      if (items.length > 0 && hasIncompleteItem(items)) {
        incompleteItems.push(tx);
      }
    }
    // Display-only ordering: largest amounts first within each group.
    const byAmountDesc = (
      a: UtilityAnalysisTransaction,
      b: UtilityAnalysisTransaction,
    ) =>
      (Number.isFinite(b.amount) ? b.amount : 0) -
      (Number.isFinite(a.amount) ? a.amount : 0);
    noTags.sort(byAmountDesc);
    emptyDescription.sort(byAmountDesc);
    incompleteItems.sort(byAmountDesc);
    return { noTags, emptyDescription, incompleteItems };
  }, [rows]);

  const totalScanned = rows?.length ?? 0;

  const uniqueBad = useMemo(() => {
    const problematicIds = new Set<string>();
    for (const tx of findings.incompleteItems) problematicIds.add(tx.id);
    for (const tx of findings.emptyDescription) problematicIds.add(tx.id);
    for (const tx of findings.noTags) problematicIds.add(tx.id);
    return problematicIds.size;
  }, [findings]);

  const tidyPct =
    totalScanned > 0
      ? Math.round(((totalScanned - uniqueBad) / totalScanned) * 100)
      : 100;

  const toggleGroupExpanded = (groupKey: string) => {
    setExpandedGroups((prev) => ({ ...prev, [groupKey]: !prev[groupKey] }));
  };

  const analyzeButtonLabel = loading
    ? t.utilities.analyzing
    : analyzed
      ? t.utilities.analyzeAgain
      : t.utilities.analyzeNow;

  const formatTxDate = (value: string): string => {
    if (!value) return "-";
    const parsedOriginal = parseISO(value);
    if (Number.isNaN(parsedOriginal.getTime())) return "-";
    const parsed = parseISO(instantToDateStringInTimeZone(value, timeZone));
    if (Number.isNaN(parsed.getTime())) return "-";
    return format(parsed, "d MMM yyyy", { locale: dateLocale });
  };

  const renderExamples = (
    list: UtilityAnalysisTransaction[],
    expanded: boolean,
  ) =>
    list.length === 0 ? null : (
      <ul className="flex flex-col gap-2.5">
        {(expanded
          ? list
          : list.slice(0, INITIAL_VISIBLE_PER_GROUP)
        ).map((tx) => {
          const cleaned = getCleanDescription(tx.description);
          const descriptionLabel = cleaned.trim() === "" ? "-" : cleaned;
          return (
            <li key={tx.id} className="min-w-0">
              <Link
                href={`/transactions/${tx.id}`}
                prefetch={false}
                className="glass-soft rounded-xl px-3.5 py-3 flex flex-col gap-1 min-w-0 w-full sm:flex-row sm:items-start sm:justify-between sm:gap-3"
              >
                <div className="flex flex-col gap-0.5 min-w-0 flex-1 w-full">
                  <p className="text-sm font-bold text-foreground line-clamp-2 break-words min-w-0">
                    {descriptionLabel}
                  </p>
                  <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-foreground-secondary min-w-0">
                    <span className="break-words min-w-0">
                      {formatTxDate(tx.transaction_date)}
                    </span>
                    <span className="break-words min-w-0">
                      {tx.category?.name ?? "-"}
                    </span>
                  </div>
                  {tx.payments && tx.payments.length > 1 ? (
                    <span className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
                      {tx.payments.slice(0, 3).map((leg, i) => (
                        <span
                          key={`${leg.account_id ?? "leg"}-${i}`}
                          className="glass-soft flex min-w-0 max-w-full items-center gap-1.5 self-start rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary"
                        >
                          <span className="truncate">
                            {leg.account?.name ?? ""}
                          </span>
                        </span>
                      ))}
                      {tx.payments.length > 3 && (
                        <span className="inline-flex shrink-0 items-center rounded-full bg-foreground/10 px-2 py-0.5 text-[10px] font-bold text-foreground-secondary">
                          +{tx.payments.length - 3}
                        </span>
                      )}
                    </span>
                  ) : null}
                </div>
                <span className="text-right text-sm font-extrabold font-mono tnum text-foreground break-words min-w-0 sm:shrink-0">
                  {formatMoney(
                    Number.isFinite(tx.amount) ? tx.amount : 0,
                    tx.currency,
                  )}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    );

  // Severity order: incomplete item details first, then empty
  // descriptions, then missing tags.
  const exampleGroups: Array<{
    key: string;
    label: string;
    info: string;
    list: UtilityAnalysisTransaction[];
  }> = [
    {
      key: "incompleteItems",
      label: t.utilities.dataHealthIncompleteItems,
      info: t.utilities.toolInfoDataHealthIncompleteItems,
      list: findings.incompleteItems,
    },
    {
      key: "emptyDescription",
      label: t.utilities.dataHealthEmptyDescription,
      info: t.utilities.toolInfoDataHealthEmptyDescription,
      list: findings.emptyDescription,
    },
    {
      key: "noTags",
      label: t.utilities.dataHealthNoTags,
      info: t.utilities.toolInfoDataHealthNoTags,
      list: findings.noTags,
    },
  ];

  return (
    <ToolShell
      title={t.utilities.dataHealthTitle}
      description={t.utilities.dataHealthDesc}
    >
      <ToolSection title={t.utilities.toolResultLabel}>
        <div className="flex flex-col gap-2">
          <Button
            type="button"
            onClick={handleAnalyze}
            isLoading={loading}
            disabled={loading}
            aria-label={analyzeButtonLabel}
            className="w-full sm:w-auto"
          >
            {analyzeButtonLabel}
          </Button>
          <p className="text-[11px] text-foreground-secondary break-words">
            {t.utilities.dataHealthScope}
          </p>
          {loadFailed && analyzed ? (
            <p className="text-xs font-bold text-destructive">
              {t.utilities.toolLoadFailed}
            </p>
          ) : null}
        </div>
        <div aria-hidden="true" className="border-t border-border" />
        {loading && !analyzed ? (
          <>
            <div className="glass-soft rounded-xl p-5 min-w-0">
              <div className="flex flex-col gap-1.5">
                <Skeleton className="h-2.5 w-28 max-w-full rounded-full" />
                <Skeleton className="h-6 w-44 max-w-full rounded-full" />
                <Skeleton className="h-2.5 w-24 max-w-full rounded-full" />
              </div>
            </div>
            {[1, 2].map((i) => (
              <div key={i} className="flex flex-col gap-2 min-w-0">
                <Skeleton className="h-3 w-28 rounded-full" />
                <ul className="flex flex-col gap-2.5">
                  {[1, 2].map((j) => (
                    <li
                      key={j}
                      className="glass-soft rounded-xl px-3.5 py-3 flex flex-col gap-1.5 min-w-0 sm:flex-row sm:items-start sm:justify-between sm:gap-3"
                    >
                      <div className="flex flex-col gap-1.5 min-w-0 flex-1 w-full">
                        <Skeleton className="h-3.5 w-40 max-w-full rounded-full" />
                        <Skeleton className="h-2.5 w-32 max-w-full rounded-full" />
                      </div>
                      <Skeleton className="h-3 w-14 shrink-0 max-w-full rounded-full" />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </>
        ) : !hasAnalyzedEver ? (
          <EmptyState
            title={t.utilities.toolResultLabel}
            description={t.utilities.toolNoCandidateYet}
          />
        ) : loadFailed && !analyzed ? (
          <EmptyState
            mascot="worried"
            mascotSize="sm"
            title={t.utilities.dataHealthErrorTitle}
            description={t.utilities.toolLoadFailed}
            actionLabel={t.utilities.dataHealthRetry}
            onAction={() => {
              void handleAnalyze();
            }}
          />
        ) : analyzed && totalScanned === 0 ? (
          <EmptyState
            mascot="shrug"
            mascotSize="sm"
            title={t.utilities.toolResultLabel}
            description={t.utilities.needNoData}
          />
        ) : analyzed ? (
          <div
            aria-busy={loading}
            className={`flex flex-col gap-4 min-w-0 transition-opacity ${
              loading ? "opacity-50 pointer-events-none" : ""
            }`}
          >
            <MetricTile
              size="hero"
              info={t.utilities.toolInfoDataHealthHero}
              label={t.utilities.dataHealthHeroLabel}
              value={t.utilities.dataHealthHeroValue
                .replace("{count}", String(uniqueBad))
                .replace("{total}", String(totalScanned))}
              sublabel={t.utilities.dataHealthHeroSublabel.replace(
                "{pct}",
                String(tidyPct),
              )}
            />
            <div className="flex flex-col gap-1">
              {analyzedAt ? (
                <p className="text-[11px] text-foreground-secondary break-words min-w-0">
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
              ) : null}
              {totalScanned === ROW_LIMIT ? (
                <p className="text-[11px] text-foreground-secondary break-words min-w-0">
                  {t.utilities.toolTruncatedWarning}
                </p>
              ) : null}
            </div>
            {uniqueBad === 0 ? (
              <EmptyState
                mascot="proud"
                mascotSize="sm"
                title={t.utilities.dataHealthCleanTitle}
                description={t.utilities.dataHealthCleanDesc}
              />
            ) : (
              exampleGroups.map((group) => {
                const isExpanded = expandedGroups[group.key] ?? false;
                return group.list.length === 0 ? null : (
                  <div
                    key={group.key}
                    className="flex flex-col gap-2 min-w-0 border-t border-border pt-4"
                  >
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <span className="flex flex-1 items-center gap-1 min-w-0">
                        <h3 className="text-xs font-bold text-foreground break-words min-w-0">
                          {group.label}
                        </h3>
                        <InfoPopover text={group.info} />
                      </span>
                      <span className="shrink-0 break-words text-xs font-extrabold text-foreground">
                        {group.list.length}
                      </span>
                    </div>
                    {renderExamples(group.list, isExpanded)}
                    {group.list.length > INITIAL_VISIBLE_PER_GROUP ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => toggleGroupExpanded(group.key)}
                        aria-expanded={isExpanded}
                        className="self-start"
                      >
                        {isExpanded
                          ? t.utilities.showLessForGroup
                          : t.utilities.showAllForGroup.replace(
                              "{count}",
                              String(group.list.length),
                            )}
                      </Button>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        ) : null}
      </ToolSection>
    </ToolShell>
  );
}
