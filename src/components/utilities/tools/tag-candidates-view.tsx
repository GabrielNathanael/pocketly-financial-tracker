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
  instantToDateStringInTimeZone,
  zonedTodayLocalNoon,
} from "@/lib/utils/date";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Mascot } from "@/components/ui/mascot";
import { Skeleton } from "@/components/ui/skeleton";
import {
  InfoPopover,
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
  examples: string[];
  slug: string;
  count: number;
  total: number;
  lastDate: string;
}

interface CandidateGroupsResult {
  groups: CandidateGroup[];
  /** Rows passing the untagged + clean-description + length>=3 filters. */
  untaggedValidTotal: number;
  /** Sum of counts of groups meeting MIN_OCCURRENCES, before slicing to MAX_GROUPS. */
  candidateTxnTotal: number;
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

function localDateOf(
  tx: UtilityAnalysisTransaction,
  timeZone: string,
): string {
  if (!tx.transaction_date) return "";
  const parsed = parseISO(tx.transaction_date);
  if (Number.isNaN(parsed.getTime())) return "";
  return instantToDateStringInTimeZone(tx.transaction_date, timeZone);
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

/** Display variants ordered by count desc; ties keep first-seen order. */
function topDisplayVariants(
  displayCounts: Map<string, number>,
  limit = 3,
): string[] {
  return Array.from(displayCounts.entries())
    .map(([value, count], index) => ({ value, count, index }))
    .sort((a, b) => b.count - a.count || a.index - b.index)
    .slice(0, limit)
    .map((entry) => entry.value);
}

function buildCandidateGroups(
  rows: UtilityAnalysisTransaction[],
  timeZone: string,
): CandidateGroupsResult {
  const groups = new Map<string, GroupAccumulator>();
  let untaggedValidTotal = 0;

  for (const tx of rows) {
    // Untagged rows only.
    if ((tx.tags ?? []).length !== 0) continue;

    const cleaned = getCleanDescription(tx.description);
    const keyText = cleaned
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
    if (!keyText || keyText.length < 3) continue;
    untaggedValidTotal += 1;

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

    const localDate = localDateOf(tx, timeZone);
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
    const examples = topDisplayVariants(group.displayCounts);
    candidates.push({
      keyText: group.keyText,
      currency: group.currency,
      displayName: examples[0] || group.keyText,
      examples,
      slug,
      count: group.count,
      total: roundMoney(finiteOrZero(group.total), group.currency),
      lastDate: group.lastDate,
    });
  }

  // Count is dimensionless, so it can order across currencies. Totals are
  // only comparable inside one currency (they are never summed or
  // converted); across currencies fall back to recency, then name.
  candidates.sort(
    (a, b) =>
      b.count - a.count ||
      (a.currency === b.currency ? b.total - a.total : 0) ||
      b.lastDate.localeCompare(a.lastDate) ||
      a.displayName.localeCompare(b.displayName),
  );

  const candidateTxnTotal = candidates.reduce((sum, group) => sum + group.count, 0);

  return {
    groups: candidates.slice(0, MAX_GROUPS),
    untaggedValidTotal,
    candidateTxnTotal,
  };
}

export function TagCandidatesView() {
  const { t, language } = useLanguage();
  const timeZone = useTimeZone();
  const formatMoney = useUtilityMoney();
  const dateLocale = language === "id" ? idLocale : enUS;
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<UtilityAnalysisTransaction[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [hasAnalyzedEver, setHasAnalyzedEver] = useState(false);
  const [analyzedAt, setAnalyzedAt] = useState<Date | null>(null);

  const analysis = useMemo(
    () =>
      rows === null
        ? { groups: [] as CandidateGroup[], untaggedValidTotal: 0, candidateTxnTotal: 0 }
        : buildCandidateGroups(rows, timeZone),
    [rows, timeZone],
  );
  const { groups, untaggedValidTotal, candidateTxnTotal } = analysis;
  const scannedCount = rows?.length ?? 0;

  const analyzedAtLabel = analyzedAt
    ? t.utilities.analyzedAt.replace(
        "{time}",
        new Intl.DateTimeFormat(language === "id" ? "id-ID" : "en-US", {
          day: "numeric",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          timeZone,
        }).format(analyzedAt),
      )
    : null;

  const coveragePctLabel =
    untaggedValidTotal > 0
      ? new Intl.NumberFormat(language === "id" ? "id-ID" : "en-US", {
          style: "percent",
          maximumFractionDigits: 1,
        }).format(candidateTxnTotal / untaggedValidTotal)
      : null;

  const handleAnalyze = async () => {
    if (loading) return;
    setLoading(true);
    setLoadFailed(false);
    try {
      const today = zonedTodayLocalNoon(timeZone);
      const fetched = await getUtilityAnalysisTransactions({
        startDate: format(subDays(today, WINDOW_DAYS), "yyyy-MM-dd"),
        endDate: format(today, "yyyy-MM-dd"),
        types: ["expense"],
        limit: ROW_LIMIT,
      });
      setRows(fetched);
      setHasAnalyzedEver(true);
      setAnalyzedAt(new Date());
    } catch {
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
            aria-label={analyzedAt ? t.utilities.analyzeAgain : t.utilities.analyzeNow}
            className="w-full sm:w-auto"
          >
            {loading
              ? t.utilities.analyzing
              : analyzedAt
                ? t.utilities.analyzeAgain
                : t.utilities.analyzeNow}
          </Button>
          <p className="text-[11px] text-foreground-secondary">
            {t.utilities.tagCandidatesScope}
          </p>
          {analyzedAtLabel ? (
            <p className="text-[11px] text-foreground-secondary">{analyzedAtLabel}</p>
          ) : null}
          {loadFailed && hasAnalyzedEver ? (
            <p className="text-xs font-bold text-destructive">
              {t.utilities.toolLoadFailed}
            </p>
          ) : null}
        </div>
        <div className="flex flex-col gap-3 border-t border-border pt-4 min-w-0">
          <div className="flex items-center gap-1">
            <h3 className="text-sm font-bold text-foreground">
              {t.utilities.toolResultLabel}
            </h3>
            <InfoPopover text={t.utilities.tagCandidatesCandidatesInfo} />
          </div>
        <div
          aria-busy={loading || undefined}
          className={
            loading && rows !== null
              ? "flex flex-col gap-3 opacity-50 pointer-events-none transition-opacity"
              : "flex flex-col gap-3 transition-opacity"
          }
        >
          {rows !== null && untaggedValidTotal > 0 ? (
            <div className="flex flex-col gap-0.5">
              <div className="flex flex-wrap items-center gap-1">
                <p className="text-sm font-bold text-foreground min-w-0 break-words">
                  {t.utilities.tagCandidatesCoverage
                    .replace("{count}", String(candidateTxnTotal))
                    .replace("{total}", String(untaggedValidTotal))}
                </p>
                <InfoPopover text={t.utilities.tagCandidatesCoverageInfo} />
              </div>
              {coveragePctLabel ? (
                <p className="text-[11px] text-foreground-secondary">
                  {t.utilities.tagCandidatesCoveragePct.replace(
                    "{pct}",
                    coveragePctLabel,
                  )}
                </p>
              ) : null}
            </div>
          ) : null}
          {loading && rows === null ? (
          <ul className="flex flex-col gap-2.5">
            {[1, 2, 3].map((i) => (
              <li
                key={i}
                className="glass-soft rounded-xl px-3.5 py-3 flex flex-col gap-3 min-w-0 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="flex flex-col gap-1.5 min-w-0 flex-1">
                  <Skeleton className="h-3.5 w-36 max-w-full rounded-full" />
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <Skeleton className="h-5 w-24 max-w-full rounded-md" />
                    <Skeleton className="h-2.5 w-20 max-w-full rounded-full" />
                  </div>
                  <Skeleton className="h-2.5 w-24 max-w-full rounded-full" />
                </div>
                <div className="flex flex-col items-end gap-1.5 min-w-0 sm:shrink-0">
                  <Skeleton className="h-2.5 w-12 max-w-full rounded-full" />
                  <Skeleton className="h-3.5 w-20 max-w-full rounded-full" />
                </div>
              </li>
            ))}
          </ul>
        ) : rows === null && loadFailed && !hasAnalyzedEver ? (
          <div className="glass-soft flex flex-col items-center justify-center rounded-xl px-4 py-10 text-center">
            <div className="flex items-center justify-center gap-2.5 min-w-0">
              <Mascot mood="worried" interactive={false} showTip={false} className="w-10 h-10 shrink-0" />
              <p className="text-sm font-bold text-destructive break-words min-w-0">
                {t.utilities.toolLoadFailed}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              onClick={handleAnalyze}
              isLoading={loading}
              disabled={loading}
              className="mt-3 min-h-[44px]"
            >
              {t.utilities.dataHealthRetry}
            </Button>
          </div>
        ) : rows === null ? (
          <EmptyState
            title={t.utilities.toolResultLabel}
            description={t.utilities.toolNoCandidateYet}
          />
        ) : groups.length === 0 ? (
          scannedCount === 0 ? (
            <EmptyState
              mascot="shrug"
              mascotSize="sm"
              title={t.utilities.toolResultLabel}
              description={t.utilities.tagCandidatesNoExpenses}
            />
          ) : untaggedValidTotal === 0 ? (
            <EmptyState
              mascot="proud"
              mascotSize="sm"
              title={t.utilities.toolResultLabel}
              description={t.utilities.tagCandidatesAllTagged}
            />
          ) : (
            <EmptyState
              mascot="search"
              mascotSize="sm"
              title={t.utilities.tagCandidatesNoGroupTitle}
              description={t.utilities.tagCandidatesDispersedBelowThreshold}
            />
          )
        ) : (
          <>
            <ul className="flex flex-col gap-2.5">
              {groups.map((group) => (
                <li
                  key={`${group.keyText}|${group.currency}`}
                  className="glass-soft rounded-xl px-3.5 py-3 flex flex-col gap-3 min-w-0 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="flex flex-col gap-1 min-w-0 flex-1">
                    <p
                      className="text-sm font-bold text-foreground line-clamp-2 break-words"
                      title={group.displayName}
                    >
                      {group.displayName}
                    </p>
                    {group.examples.length > 0 ? (
                      <ul className="flex flex-col gap-0.5">
                        {group.examples.map((example) => (
                          <li
                            key={example}
                            className="text-[11px] text-foreground-secondary line-clamp-2 break-words"
                            title={example}
                          >
                            {example}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span
                        className="glass-soft rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold text-foreground max-w-full break-all whitespace-normal leading-snug"
                        title={`#${group.slug}`}
                      >
                        #{group.slug}
                      </span>
                      <span className="text-[11px] text-foreground-secondary min-w-0 break-words">
                        {t.utilities.tagCandidatesOccurrences.replace(
                          "{count}",
                          String(group.count),
                        )}
                      </span>
                    </div>
                    {group.lastDate ? (
                      <p className="text-[11px] text-foreground-secondary break-words">
                        {format(parseISO(group.lastDate), "d MMM yyyy", {
                          locale: dateLocale,
                        })}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-col gap-2 min-w-0 sm:items-end sm:shrink-0">
                    <div className="flex flex-col gap-0.5 min-w-0 sm:items-end">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary break-words">
                        {t.utilities.totalLabel}
                      </p>
                      <p className="text-sm font-extrabold font-mono tnum text-foreground break-words [overflow-wrap:anywhere] leading-snug">
                        {formatMoney(group.total, group.currency)}
                      </p>
                    </div>
                    <Link
                      href={`/tags?tab=rules&keyword=${encodeURIComponent(group.keyText)}&tag=${group.slug}`}
                      prefetch={false}
                      className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold glass-soft hover:brightness-105 cursor-pointer select-none text-center whitespace-normal break-words leading-snug sm:shrink-0"
                    >
                      {t.utilities.tagCandidatesCreateRule}
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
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
        </div>
        </div>
      </ToolSection>
    </ToolShell>
  );
}
