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
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import {
  MetricTile,
  ToolSection,
  ToolShell,
} from "@/components/utilities/tool-ui";
import { getCleanDescription } from "@/lib/utils/description";
import {
  normalizeStoredItems,
  parseItemsFromDescription,
  type TransactionItem,
} from "@/lib/utils/transaction-items";

const WINDOW_DAYS = 180;
const ROW_LIMIT = 5000;
const MAX_EXAMPLES_PER_FINDING = 5;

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
  const [loading, setLoading] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [rows, setRows] = useState<UtilityAnalysisTransaction[] | null>(null);

  const dateLocale = language === "id" ? idLocale : enUS;

  const handleAnalyze = async () => {
    if (loading) return;
    setLoading(true);
    setLoadFailed(false);
    try {
      const today = new Date();
      const fetched = await getUtilityAnalysisTransactions({
        startDate: format(subDays(today, WINDOW_DAYS), "yyyy-MM-dd"),
        endDate: format(today, "yyyy-MM-dd"),
        types: ["expense", "income"],
        limit: ROW_LIMIT,
      });
      setRows(fetched);
      setAnalyzed(true);
    } catch {
      setRows([]);
      setLoadFailed(true);
      setAnalyzed(true);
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
    return { noTags, emptyDescription, incompleteItems };
  }, [rows]);

  const totalScanned = rows?.length ?? 0;

  const formatTxDate = (value: string): string => {
    const parsed = parseISO(value);
    if (Number.isNaN(parsed.getTime())) return "-";
    return format(parsed, "d MMM yyyy", { locale: dateLocale });
  };

  const renderExamples = (list: UtilityAnalysisTransaction[]) =>
    list.length === 0 ? null : (
      <ul className="flex flex-col gap-2.5">
        {list.slice(0, MAX_EXAMPLES_PER_FINDING).map((tx) => {
          const cleaned = getCleanDescription(tx.description);
          const descriptionLabel = cleaned.trim() === "" ? "-" : cleaned;
          return (
            <li
              key={tx.id}
              className="glass-soft rounded-xl px-3.5 py-3 flex items-start justify-between gap-3 min-w-0"
            >
              <div className="flex flex-col gap-0.5 min-w-0">
                <p className="text-sm font-bold text-foreground truncate">
                  {descriptionLabel}
                </p>
                <p className="text-[11px] text-foreground-secondary">
                  {formatTxDate(tx.transaction_date)} /{" "}
                  {tx.category?.name ?? "-"}
                </p>
              </div>
              <Link
                href={`/transactions/${tx.id}`}
                prefetch={false}
                className="text-[11px] font-bold text-foreground-secondary hover:text-foreground underline underline-offset-2 shrink-0"
              >
                {t.utilities.dataHealthOpenTransaction}
              </Link>
            </li>
          );
        })}
      </ul>
    );

  const exampleGroups: Array<{
    label: string;
    list: UtilityAnalysisTransaction[];
  }> = [
    { label: t.utilities.dataHealthNoTags, list: findings.noTags },
    {
      label: t.utilities.dataHealthEmptyDescription,
      list: findings.emptyDescription,
    },
    {
      label: t.utilities.dataHealthIncompleteItems,
      list: findings.incompleteItems,
    },
  ];

  return (
    <ToolShell
      title={t.utilities.dataHealthTitle}
      description={t.utilities.dataHealthDesc}
    >
      <ToolSection>
        <div className="flex flex-col gap-2">
          <Button
            type="button"
            onClick={handleAnalyze}
            isLoading={loading}
            disabled={loading}
            aria-label={t.utilities.analyzeNow}
            className="w-full sm:w-auto"
          >
            {loading ? t.utilities.analyzing : t.utilities.analyzeNow}
          </Button>
          {loadFailed ? (
            <p className="text-[11px] font-semibold text-destructive">
              {t.utilities.toolLoadFailed}
            </p>
          ) : null}
        </div>
      </ToolSection>

      <ToolSection title={t.utilities.toolResultLabel}>
        {loading && !analyzed ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="glass-soft rounded-xl p-3.5 min-w-0"
                >
                  <div className="flex flex-col gap-1.5">
                    <Skeleton className="h-2.5 w-20 max-w-full rounded-full" />
                    <Skeleton className="h-4 w-10 max-w-full rounded-full" />
                  </div>
                </div>
              ))}
            </div>
            {[1, 2].map((i) => (
              <div key={i} className="flex flex-col gap-2 min-w-0">
                <Skeleton className="h-3 w-28 rounded-full" />
                <ul className="flex flex-col gap-2.5">
                  {[1, 2].map((j) => (
                    <li
                      key={j}
                      className="glass-soft rounded-xl px-3.5 py-3 flex items-start justify-between gap-3 min-w-0"
                    >
                      <div className="flex flex-col gap-1.5 min-w-0">
                        <Skeleton className="h-3.5 w-40 max-w-[45vw] rounded-full" />
                        <Skeleton className="h-2.5 w-32 max-w-full rounded-full" />
                      </div>
                      <Skeleton className="h-3 w-14 shrink-0 rounded-full" />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </>
        ) : !analyzed ? (
          <EmptyState
            title={t.utilities.toolResultLabel}
            description={t.utilities.toolNoCandidateYet}
          />
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <MetricTile
                label={t.utilities.dataHealthNoTags}
                value={String(findings.noTags.length)}
              />
              <MetricTile
                label={t.utilities.dataHealthEmptyDescription}
                value={String(findings.emptyDescription.length)}
              />
              <MetricTile
                label={t.utilities.dataHealthIncompleteItems}
                value={String(findings.incompleteItems.length)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <p className="text-[11px] text-foreground-secondary">
                {t.utilities.dataHealthScanned.replace(
                  "{count}",
                  String(totalScanned),
                )}
              </p>
              {totalScanned === ROW_LIMIT ? (
                <p className="text-[11px] text-foreground-secondary">
                  {t.utilities.toolTruncatedWarning}
                </p>
              ) : null}
            </div>
            {exampleGroups.map((group) =>
              group.list.length === 0 ? null : (
                <div key={group.label} className="flex flex-col gap-2 min-w-0">
                  <h3 className="text-xs font-bold text-foreground">
                    {group.label}
                  </h3>
                  {renderExamples(group.list)}
                </div>
              ),
            )}
          </>
        )}
      </ToolSection>
    </ToolShell>
  );
}
