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
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { getCleanDescription } from "@/lib/utils/description";
import { roundMoney } from "@/lib/utils/currency";

const WINDOW_DAYS = 180;
const ROW_LIMIT = 5000;
const MIN_OCCURRENCES = 3;
const MAX_GROUPS = 20;

interface CandidateGroup {
  keyText: string;
  currency: string;
  displayName: string;
  slug: string;
  count: number;
  total: number;
  lastDate: string;
}

interface GroupAccumulator {
  keyText: string;
  currency: string;
  count: number;
  total: number;
  lastDate: string;
  /** Cleaned display variants in first-seen (insertion) order. */
  displayCounts: Map<string, number>;
}

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function localDateOf(tx: UtilityAnalysisTransaction): string {
  if (!tx.transaction_date) return "";
  const parsed = parseISO(tx.transaction_date);
  return Number.isNaN(parsed.getTime()) ? "" : format(parsed, "yyyy-MM-dd");
}

/**
 * Pocketly tag slug from the normalized merchant key: spaces to "-",
 * strip anything outside [a-z0-9_-], collapse repeated separators,
 * cap at 40 chars. Trailing/leading separators are trimmed after the
 * slice so the result always satisfies the tag pattern (starts alphanumeric).
 */
function suggestTagSlug(keyText: string): string {
  return keyText
    .replace(/ /g, "-")
    .replace(/[^a-z0-9_-]/g, "")
    .replace(/-+/g, "-")
    .replace(/_+/g, "_")
    .slice(0, 40)
    .replace(/[-_]+$/, "")
    .replace(/^[-_]+/, "");
}

/** Most frequent display variant; ties keep the first one seen. */
function mostFrequentDisplay(displayCounts: Map<string, number>): string {
  let best = "";
  let bestCount = 0;
  for (const [value, count] of displayCounts) {
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

function buildCandidateGroups(
  rows: UtilityAnalysisTransaction[],
): CandidateGroup[] {
  const groups = new Map<string, GroupAccumulator>();

  for (const tx of rows) {
    // Untagged rows only.
    if ((tx.tags ?? []).length !== 0) continue;

    const cleaned = getCleanDescription(tx.description);
    const keyText = cleaned
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
    if (!keyText || keyText.length < 3) continue;

    const currency = tx.currency || "IDR";
    const amount = Number.isFinite(tx.amount) ? tx.amount : 0;

    const mapKey = `${currency}|${keyText}`;
    let group = groups.get(mapKey);
    if (!group) {
      group = {
        keyText,
        currency,
        count: 0,
        total: 0,
        lastDate: "",
        displayCounts: new Map<string, number>(),
      };
      groups.set(mapKey, group);
    }

    group.count += 1;
    group.total += amount;

    const localDate = localDateOf(tx);
    if (localDate && localDate > group.lastDate) {
      group.lastDate = localDate;
    }

    const displayCandidate = cleaned.trim();
    if (displayCandidate) {
      group.displayCounts.set(
        displayCandidate,
        (group.displayCounts.get(displayCandidate) ?? 0) + 1,
      );
    }
  }

  const candidates: CandidateGroup[] = [];
  for (const group of groups.values()) {
    if (group.count < MIN_OCCURRENCES) continue;
    const slug = suggestTagSlug(group.keyText);
    if (!slug) continue;
    candidates.push({
      keyText: group.keyText,
      currency: group.currency,
      displayName: mostFrequentDisplay(group.displayCounts) || group.keyText,
      slug,
      count: group.count,
      total: roundMoney(finiteOrZero(group.total), group.currency),
      lastDate: group.lastDate,
    });
  }

  // Count is dimensionless, so it can order across currencies; totals only
  // order rows here and are always displayed per-currency, never summed.
  candidates.sort(
    (a, b) =>
      b.count - a.count ||
      b.total - a.total ||
      a.displayName.localeCompare(b.displayName),
  );

  return candidates.slice(0, MAX_GROUPS);
}

export function TagCandidatesView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const dateLocale = language === "id" ? idLocale : enUS;
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<UtilityAnalysisTransaction[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  const groups = useMemo(
    () => (rows === null ? [] : buildCandidateGroups(rows)),
    [rows],
  );
  const scannedCount = rows?.length ?? 0;

  const handleAnalyze = async () => {
    if (loading) return;
    setLoading(true);
    setLoadFailed(false);
    try {
      const today = new Date();
      const fetched = await getUtilityAnalysisTransactions({
        startDate: format(subDays(today, WINDOW_DAYS), "yyyy-MM-dd"),
        endDate: format(today, "yyyy-MM-dd"),
        types: ["expense"],
        limit: ROW_LIMIT,
      });
      setRows(fetched);
    } catch {
      setRows([]);
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <ToolShell
      title={t.utilities.tagCandidatesTitle}
      description={t.utilities.tagCandidatesDesc}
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
        {loading && rows === null ? (
          <ul className="flex flex-col gap-2.5">
            {[1, 2, 3].map((i) => (
              <li
                key={i}
                className="glass-soft rounded-xl px-3.5 py-3 flex items-start justify-between gap-3 min-w-0"
              >
                <div className="flex flex-col gap-1.5 min-w-0">
                  <Skeleton className="h-3.5 w-36 max-w-[45vw] rounded-full" />
                  <div className="flex items-center gap-1.5">
                    <Skeleton className="h-5 w-24 rounded-md" />
                    <Skeleton className="h-2.5 w-20 rounded-full" />
                  </div>
                  <Skeleton className="h-2.5 w-24 max-w-full rounded-full" />
                </div>
                <div className="flex flex-col items-end gap-1.5 shrink-0">
                  <Skeleton className="h-2.5 w-12 rounded-full" />
                  <Skeleton className="h-3.5 w-20 rounded-full" />
                </div>
              </li>
            ))}
          </ul>
        ) : rows === null ? (
          <EmptyState
            title={t.utilities.toolResultLabel}
            description={t.utilities.toolNoCandidateYet}
          />
        ) : groups.length === 0 ? (
          <EmptyState
            title={t.utilities.toolResultLabel}
            description={t.utilities.needNoData}
          />
        ) : (
          <>
            <ul className="flex flex-col gap-2.5">
              {groups.map((group) => (
                <li
                  key={`${group.keyText}|${group.currency}`}
                  className="glass-soft rounded-xl px-3.5 py-3 flex items-start justify-between gap-3 min-w-0"
                >
                  <div className="flex flex-col gap-1 min-w-0">
                    <p className="text-sm font-bold text-foreground truncate">
                      {group.displayName}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="glass-soft rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold text-foreground">
                        #{group.slug}
                      </span>
                      <span className="text-[11px] text-foreground-secondary">
                        {t.utilities.tagCandidatesOccurrences.replace(
                          "{count}",
                          String(group.count),
                        )}
                      </span>
                    </div>
                    {group.lastDate ? (
                      <p className="text-[11px] text-foreground-secondary">
                        {format(parseISO(group.lastDate), "d MMM yyyy", {
                          locale: dateLocale,
                        })}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-col items-end gap-0.5 shrink-0">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                      {t.utilities.totalLabel}
                    </p>
                    <p className="text-sm font-extrabold font-mono tnum text-foreground">
                      {formatMoney(group.total, group.currency)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
            <Link
              href="/tags?tab=rules"
              prefetch={false}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-semibold gloss-strong hover:brightness-105 cursor-pointer select-none text-center sm:text-sm shrink-0 self-start w-full sm:w-auto"
            >
              {t.utilities.tagCandidatesOpenTags}
            </Link>
          </>
        )}
        {rows !== null ? (
          <div className="flex flex-col gap-1">
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.toolScannedCount.replace(
                "{count}",
                String(scannedCount),
              )}
            </p>
            {scannedCount === ROW_LIMIT ? (
              <p className="text-[11px] text-foreground-secondary">
                {t.utilities.toolTruncatedWarning}
              </p>
            ) : null}
          </div>
        ) : null}
      </ToolSection>
    </ToolShell>
  );
}
