"use client";

import { useMemo, useState } from "react";
import {
  addDays,
  differenceInCalendarDays,
  format,
  parseISO,
  subDays,
} from "date-fns";
import { id as idLocale, enUS } from "date-fns/locale";
import {
  InfoPopover,
  MetricTile,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Mascot } from "@/components/ui/mascot";
import { Skeleton } from "@/components/ui/skeleton";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import { useLanguage } from "@/lib/i18n/language-context";
import { getCleanDescription } from "@/lib/utils/description";
import { medianOf } from "@/lib/utilities/tool-math";
import {
  buildCompletePaydayCycles,
  MIN_VALID_PAYDAY_CYCLES,
  summarizePaydayCycles,
  type PaydaySummary,
} from "@/lib/utilities/payday";
import {
  formatInstantInTimeZone,
  instantToDateStringInTimeZone,
  zonedTodayLocalNoon,
} from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";

const WINDOW_DAYS = 180;
const ROW_LIMIT = 5000;
const MIN_OCCURRENCES = 3;
const MIN_MEDIAN_INTERVAL_DAYS = 25;
const MAX_MEDIAN_INTERVAL_DAYS = 35;
const STABLE_TOLERANCE = 0.25;
const MIN_STABLE_SHARE = 0.6;
const PRE_WINDOW_DAYS = 7;
const MAX_CATEGORY_DELTAS = 5;

interface PaydayOccurrence {
  dateKey: string;
  date: Date;
  amount: number;
}

interface PaydaySeries {
  /** Stable group key (currency|description) for candidate selection. */
  key: string;
  currency: string;
  label: string;
  occurrences: PaydayOccurrence[];
  medianAmount: number;
  medianIntervalDays: number;
}

function sortCurrencies(currencies: string[]): string[] {
  return [...currencies].sort((a, b) => {
    if (a === "IDR") return -1;
    if (b === "IDR") return 1;
    return a.localeCompare(b);
  });
}

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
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

function dateKeyOf(date: Date): string {
  return format(date, "yyyy-MM-dd");
}

/**
 * All qualifying payday series per currency, best first. Income is
 * grouped by cleaned description (+ category fallback) only;
 * same-day credits merge into one occurrence. Split income is grouped
 * together too: `account_id` is only the primary leg, so grouping by
 * account would fragment one payday split across several accounts into
 * separate series. A series needs >= 3
 * monthly occurrences whose median gap is 25–35 days and whose amounts
 * are mostly within ±25% of the median amount. Detection math is
 * unchanged — every qualifying group is retained (sorted by the
 * existing score desc, occurrences desc on ties) instead of best-only.
 */
function detectCandidatesByCurrency(
  rows: UtilityAnalysisTransaction[],
  timeZone: string,
): Map<string, PaydaySeries[]> {
  interface Group {
    currency: string;
    names: string[];
    byDay: Map<string, { date: Date; amount: number }>;
  }
  const groups = new Map<string, Group>();
  for (const tx of rows) {
    if (tx.type !== "income") continue;
    const amount = Number(tx.amount);
    if (!Number.isFinite(amount) || !(amount > 0)) continue;
    const parsed = parseISO(tx.transaction_date);
    if (Number.isNaN(parsed.getTime())) continue;
    const currency = tx.currency || "IDR";
    const cleaned = getCleanDescription(tx.description).trim();
    const descKey =
      normalizeText(cleaned) || normalizeText(tx.category?.name ?? "");
    // No account_id in the key: split-income rows credit several accounts
    // under one parent transaction whose account_id is only the primary leg.
    const key = `${currency}|${descKey}`;
    let group = groups.get(key);
    if (!group) {
      group = { currency, names: [], byDay: new Map() };
      groups.set(key, group);
    }
    if (cleaned) group.names.push(cleaned);
    const dayKey = instantToDateStringInTimeZone(tx.transaction_date, timeZone);
    const existing = group.byDay.get(dayKey);
    if (existing) {
      existing.amount += amount;
    } else {
      group.byDay.set(dayKey, { date: parseISO(dayKey), amount });
    }
  }

  const candidates = new Map<string, Array<{ score: number; series: PaydaySeries }>>();
  for (const [groupKey, group] of groups) {
    const occurrences: PaydayOccurrence[] = [...group.byDay.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dateKey, value]) => ({
        dateKey,
        date: value.date,
        amount: value.amount,
      }));
    if (occurrences.length < MIN_OCCURRENCES) continue;

    const amounts = occurrences.map((occurrence) => occurrence.amount);
    const medianAmount = medianOf(amounts);
    if (!(medianAmount > 0)) continue;
    const low = medianAmount * (1 - STABLE_TOLERANCE);
    const high = medianAmount * (1 + STABLE_TOLERANCE);
    const stableShare =
      amounts.filter((amount) => amount >= low && amount <= high).length /
      amounts.length;
    if (stableShare < MIN_STABLE_SHARE) continue;

    const intervals: number[] = [];
    for (let i = 1; i < occurrences.length; i += 1) {
      intervals.push(
        differenceInCalendarDays(
          occurrences[i].date,
          occurrences[i - 1].date,
        ),
      );
    }
    const medianIntervalDays = medianOf(intervals);
    if (
      medianIntervalDays < MIN_MEDIAN_INTERVAL_DAYS ||
      medianIntervalDays > MAX_MEDIAN_INTERVAL_DAYS
    ) {
      continue;
    }
    const intervalShare =
      intervals.filter(
        (days) =>
          days >= MIN_MEDIAN_INTERVAL_DAYS && days <= MAX_MEDIAN_INTERVAL_DAYS,
      ).length / Math.max(1, intervals.length);
    const score =
      occurrences.length + stableShare * 10 + intervalShare * 10;

    const entry = {
      score,
      series: {
        key: groupKey,
        currency: group.currency,
        label: mostFrequent(group.names) || "-",
        occurrences,
        medianAmount,
        medianIntervalDays,
      } satisfies PaydaySeries,
    };
    const list = candidates.get(group.currency);
    if (list) {
      list.push(entry);
    } else {
      candidates.set(group.currency, [entry]);
    }
  }

  const result = new Map<string, PaydaySeries[]>();
  for (const [currency, entries] of candidates) {
    result.set(
      currency,
      [...entries]
        .sort(
          (a, b) =>
            b.score - a.score ||
            b.series.occurrences.length - a.series.occurrences.length,
        )
        .map((entry) => entry.series),
    );
  }
  return result;
}

/**
 * Complete cycles only: each consecutive payday pair contributes a post
 * window (payday..payday+6, must have fully passed) and a pre window
 * (nextPayday-7..nextPayday-1, must lie inside the fetched range). The pure
 * helper assigns every expense to at most one window so overlapping cycles
 * (interval < 14 days) never double count, and normalizes by observed days.
 */
function computeCycles(
  rows: UtilityAnalysisTransaction[],
  series: PaydaySeries,
  timeZone: string,
  rangeStartKey: string,
  todayKey: string,
): PaydaySummary {
  const expenses: Array<{ dateKey: string; amount: number; category: string }> =
    [];
  for (const tx of rows) {
    if (tx.type !== "expense") continue;
    if ((tx.currency || "IDR") !== series.currency) continue;
    const amount = Number(tx.amount);
    if (!Number.isFinite(amount) || !(amount > 0)) continue;
    const parsed = parseISO(tx.transaction_date);
    if (Number.isNaN(parsed.getTime())) continue;
    expenses.push({
      dateKey: instantToDateStringInTimeZone(tx.transaction_date, timeZone),
      amount,
      category: tx.category?.name?.trim() || "-",
    });
  }

  const cycles = buildCompletePaydayCycles(
    series.occurrences.map((occurrence) => occurrence.dateKey),
    rangeStartKey,
    todayKey,
  );
  return summarizePaydayCycles(cycles, expenses, MAX_CATEGORY_DELTAS);
}

export function PaydayPatternView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const timeZone = useTimeZone();
  const dateLocale = language === "id" ? idLocale : enUS;
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [analyzedAt, setAnalyzedAt] = useState<Date | null>(null);
  const [scannedCount, setScannedCount] = useState(0);
  const [rows, setRows] = useState<UtilityAnalysisTransaction[] | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState("IDR");
  const [selectedSeriesKey, setSelectedSeriesKey] = useState<string | null>(
    null,
  );
  const [showAllCycles, setShowAllCycles] = useState(false);

  const analyze = async () => {
    if (loading) return;
    setLoading(true);
    setLoadFailed(false);
    try {
      const now = zonedTodayLocalNoon(timeZone);
      const startDate = format(subDays(now, WINDOW_DAYS), "yyyy-MM-dd");
      const endDate = format(now, "yyyy-MM-dd");
      const fetched = await getUtilityAnalysisTransactions({
        startDate,
        endDate,
        types: ["income", "expense"],
        limit: ROW_LIMIT,
      });
      setScannedCount(fetched.length);
      setRows(fetched);

      const candidatesByCurrencyLocal = detectCandidatesByCurrency(
        fetched,
        timeZone,
      );
      const currencies = sortCurrencies([
        ...candidatesByCurrencyLocal.keys(),
      ]);
      const nextCurrency = currencies.includes(selectedCurrency)
        ? selectedCurrency
        : currencies.includes("IDR")
          ? "IDR"
          : (currencies[0] ?? "IDR");
      setSelectedCurrency(nextCurrency);
      setSelectedSeriesKey(
        candidatesByCurrencyLocal.get(nextCurrency)?.[0]?.key ?? null,
      );
      setShowAllCycles(false);
      setAnalyzed(true);
      setAnalyzedAt(new Date());
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };

  const candidatesByCurrency = useMemo(
    () =>
      rows
        ? detectCandidatesByCurrency(rows, timeZone)
        : new Map<string, PaydaySeries[]>(),
    [rows, timeZone],
  );

  const currencies = useMemo(
    () => sortCurrencies([...candidatesByCurrency.keys()]),
    [candidatesByCurrency],
  );

  const effectiveCurrency =
    currencies.length > 0 && !currencies.includes(selectedCurrency)
      ? (currencies[0] ?? "IDR")
      : selectedCurrency;

  const candidatesForCurrency =
    candidatesByCurrency.get(effectiveCurrency) ?? [];

  const series =
    candidatesForCurrency.find(
      (candidate) => candidate.key === selectedSeriesKey,
    ) ??
    candidatesForCurrency[0] ??
    null;

  const handleCurrencyChange = (value: string) => {
    setSelectedCurrency(value);
    setSelectedSeriesKey(
      candidatesByCurrency.get(value)?.[0]?.key ?? null,
    );
    setShowAllCycles(false);
  };

  const handleSeriesChange = (value: string) => {
    setSelectedSeriesKey(value);
    setShowAllCycles(false);
  };

  const todayKey = dateKeyOf(zonedTodayLocalNoon(timeZone));
  // Same inclusive range the analyze fetch uses (today − WINDOW_DAYS .. today).
  const rangeStartKey = dateKeyOf(subDays(parseISO(todayKey), WINDOW_DAYS));

  const result = useMemo(() => {
    if (!rows) return null;
    const candidates = candidatesByCurrency.get(effectiveCurrency) ?? [];
    const s =
      candidates.find((candidate) => candidate.key === selectedSeriesKey) ??
      candidates[0] ??
      null;
    return s
      ? computeCycles(rows, s, timeZone, rangeStartKey, todayKey)
      : null;
  }, [
    rows,
    candidatesByCurrency,
    effectiveCurrency,
    selectedSeriesKey,
    timeZone,
    rangeStartKey,
    todayKey,
  ]);

  const multiplier = result?.enoughData ? result.multiplier : null;

  const fmt = (value: number) =>
    formatMoney(Number.isFinite(value) ? value : 0, effectiveCurrency);

  const fmtMultiplier = (value: number | null) =>
    value !== null && Number.isFinite(value)
      ? `×${Number(value.toFixed(2))}`
      : "—";

  const formatCalendarDate = (dateKey: string) => {
    const parsed = parseISO(dateKey);
    if (Number.isNaN(parsed.getTime())) return dateKey;
    return format(parsed, "d MMM yyyy", { locale: dateLocale });
  };

  const analyzedAtLabel = analyzedAt
    ? t.utilities.analyzedAt.replace(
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
      )
    : null;

  const lastOccurrence = series
    ? (() => {
        const past = series.occurrences.filter((o) => o.dateKey < todayKey);
        return past.length > 0 ? past[past.length - 1] : null;
      })()
    : null;
  const nextPaydayDate = (() => {
    if (!series || !lastOccurrence) return null;
    const intervalDays = Math.max(1, Math.round(series.medianIntervalDays));
    let next = addDays(lastOccurrence.date, intervalDays);
    // The last occurrence can be months old (no recent payday in the
    // window): advance by whole intervals until the estimate is not past.
    if (dateKeyOf(next) < todayKey) {
      const daysBehind = differenceInCalendarDays(
        zonedTodayLocalNoon(timeZone),
        next,
      );
      next = addDays(next, Math.ceil(daysBehind / intervalDays) * intervalDays);
    }
    return next;
  })();

  const decayEntries = result
    ? [
        ...result.dailyPre.map((value, index) => ({
          key: `pre-${index - PRE_WINDOW_DAYS}`,
          label: String(index - PRE_WINDOW_DAYS),
          value,
          kind: "pre" as const,
        })),
        ...result.dailyPost.map((value, index) => ({
          key: `post-${index}`,
          label: String(index),
          value,
          kind: "post" as const,
        })),
      ]
    : [];
  const maxDaily = decayEntries.reduce(
    (max, entry) => Math.max(max, Number.isFinite(entry.value) ? entry.value : 0),
    0,
  );

  const cyclesNewestFirst = result
    ? [...result.cycleSummaries].reverse()
    : [];
  const visibleCycles = showAllCycles
    ? cyclesNewestFirst
    : cyclesNewestFirst.slice(0, 3);

  const maxCategoryDelta = result?.categoryDeltas[0]?.deltaPerDay ?? 0;

  const resultsClassName = loading
    ? "flex flex-col gap-4 opacity-50 pointer-events-none transition-opacity"
    : "flex flex-col gap-4";

  return (
    <ToolShell
      title={t.utilities.paydayTitle}
      description={t.utilities.paydayDesc}
    >
      <ToolSection>
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3 min-w-0">
            <Button
              onClick={analyze}
              isLoading={loading}
              disabled={loading}
              aria-label={
                loading
                  ? t.utilities.analyzing
                  : analyzed
                    ? t.utilities.analyzeAgain
                    : t.utilities.analyzeNow
              }
            >
              {loading
                ? t.utilities.analyzing
                : analyzed
                  ? t.utilities.analyzeAgain
                  : t.utilities.analyzeNow}
            </Button>
            <div
              inert={!analyzed || currencies.length === 0 || loading}
              className={
                analyzed && currencies.length > 0 && !loading
                  ? "h-[68px] min-w-0 flex-1 sm:w-40 sm:flex-none"
                  : "h-[68px] min-w-0 flex-1 opacity-50 pointer-events-none sm:w-40 sm:flex-none"
              }
            >
              <ToolSelect
                label={t.utilities.toolCurrencyLabel}
                info={t.utilities.paydayCurrencyInfo}
                value={currencies.length > 0 ? effectiveCurrency : selectedCurrency}
                onChange={handleCurrencyChange}
                options={
                  currencies.length > 0
                    ? currencies.map((code) => ({
                        value: code,
                        label: code,
                      }))
                    : [{ value: selectedCurrency, label: selectedCurrency }]
                }
                className="w-full"
              />
            </div>
          </div>
          <p className="text-[11px] text-foreground-secondary break-words">
            {t.utilities.paydayCriteriaCaption}
          </p>
          {analyzedAtLabel ? (
            <div className="flex flex-col gap-0.5 min-w-0">
              <p className="text-[11px] text-foreground-secondary break-words">
                {analyzedAtLabel}
              </p>
              <p className="text-[11px] text-foreground-secondary break-words">
                {t.utilities.toolScannedCount.replace(
                  "{count}",
                  String(scannedCount),
                )}
              </p>
              {scannedCount === ROW_LIMIT ? (
                <p className="text-[11px] font-semibold text-foreground-secondary break-words">
                  {t.utilities.toolTruncatedWarning}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
        {loadFailed ? (
          <div className="flex items-center gap-2.5 min-w-0">
            <Mascot mood="worried" interactive={false} showTip={false} className="w-10 h-10 shrink-0" />
            <p className="text-xs font-bold break-words text-destructive min-w-0 flex-1">
              {t.utilities.toolLoadFailed}
            </p>
          </div>
        ) : null}
        <div className="flex flex-col gap-4 border-t border-border pt-4 min-w-0">
          {loading && !analyzed ? (
            <>
              <div className="flex flex-col gap-4 min-w-0">
                <Skeleton className="h-3 w-44 max-w-full rounded-full" />
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="glass-soft rounded-xl p-3.5 min-w-0 flex flex-col gap-2"
                >
                  <Skeleton className="h-2.5 w-20 max-w-full rounded-full" />
                  <Skeleton className="h-4 w-16 max-w-full rounded-full" />
                </div>
              ))}
            </div>
                <Skeleton className="h-2.5 w-56 max-w-full rounded-full" />
              </div>
              <div className="flex flex-col gap-4 border-t border-border pt-4 min-w-0">
                <Skeleton className="h-3.5 w-36 max-w-full rounded-full" />
            <ul className="flex flex-col gap-2.5">
              {[1, 2, 3].map((i) => (
                <li
                  key={i}
                  className="glass-soft rounded-xl px-3.5 py-3 flex items-start justify-between gap-3 min-w-0"
                >
                  <div className="flex flex-col gap-2 min-w-0">
                    <Skeleton className="h-3.5 w-32 max-w-[40vw] rounded-full" />
                    <Skeleton className="h-2.5 w-44 max-w-full rounded-full" />
                  </div>
                  <Skeleton className="h-3.5 w-20 shrink-0 rounded-full" />
                </li>
              ))}
                </ul>
              </div>
            </>
          ) : !analyzed ? (
            <p className="text-xs text-foreground-secondary">
              {t.utilities.paydayPreAnalyzePrompt}
            </p>
          ) : null}

      {analyzed && !series ? (
        <EmptyState
          mascot="search"
          mascotSize="sm"
          title={t.utilities.paydayNoSeriesAfterAnalyze}
          description={t.utilities.paydayNoPatternCriteria}
        />
      ) : null}

          {analyzed && series && result ? (
            <div className={resultsClassName}>
              <div className="flex flex-col gap-4 min-w-0">
                <div className="flex flex-wrap items-end justify-between gap-3 min-w-0">
              <h2 className="text-sm font-bold text-foreground">
                {t.utilities.toolResultLabel}
              </h2>
              {candidatesForCurrency.length > 1 ? (
                <ToolSelect
                  label={t.utilities.paydayCandidateSelectLabel}
                  info={t.utilities.paydayCandidateInfo}
                  value={series.key}
                  onChange={handleSeriesChange}
                  options={candidatesForCurrency.map((candidate) => ({
                    value: candidate.key,
                    label: candidate.label,
                  }))}
                  className="w-full min-w-0 sm:w-40 sm:shrink-0"
                />
              ) : null}
            </div>

            <div className="flex flex-col gap-2 min-w-0">
              <div className="flex flex-col gap-0.5 min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.utilities.paydaySeries}
                </p>
                <p className="text-lg font-extrabold tracking-tight text-foreground break-words">
                  {series.label}
                </p>
              </div>
              <MetricTile
                label={t.utilities.paydayNextPayday}
                info={t.utilities.paydayNextPaydayInfo}
                value={
                  nextPaydayDate
                    ? formatCalendarDate(dateKeyOf(nextPaydayDate))
                    : "—"
                }
                sublabel={
                  lastOccurrence
                    ? t.utilities.paydayLastPayday.replace(
                        "{date}",
                        formatCalendarDate(lastOccurrence.dateKey),
                      )
                    : undefined
                }
                size="hero"
              />
              <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-foreground-secondary">
                <span className="min-w-0 break-words">
                  {t.utilities.paydayMedianAmount.replace(
                    "{amount}",
                    fmt(series.medianAmount),
                  )}
                </span>
                <InfoPopover text={t.utilities.paydayMedianAmountInfo} />
              </div>
              <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-foreground-secondary">
                <span className="min-w-0 break-words">
                  {t.utilities.paydayMedianGap.replace(
                    "{days}",
                    String(Math.round(series.medianIntervalDays)),
                  )}
                </span>
                <InfoPopover text={t.utilities.paydayMedianGapInfo} />
              </div>
              </div>
              </div>

              <div className="flex flex-col gap-4 border-t border-border pt-4 min-w-0">
                <div className="flex flex-col gap-2 min-w-0">
                  <div className="flex items-center gap-1 min-w-0">
                    <h3 className="text-sm font-bold text-foreground">
                      {t.utilities.paydayDailyDecayTitle}
                    </h3>
                    <InfoPopover text={t.utilities.paydayDailyDecayInfo} />
                  </div>
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    aria-hidden="true"
                    className="h-2 w-3 shrink-0 rounded-full bg-foreground"
                  />
                  <span className="text-[11px] text-foreground-secondary">
                    {t.utilities.paydayPostPerDay}
                  </span>
                </div>
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    aria-hidden="true"
                    className="h-2 w-3 shrink-0 rounded-full bg-foreground/25"
                  />
                  <span className="text-[11px] text-foreground-secondary">
                    {t.utilities.paydayPrePerDay}
                  </span>
                </div>
              </div>
              <div
                aria-hidden="true"
                className="flex h-28 w-full min-w-0 items-end gap-1 px-1"
              >
                {decayEntries.map((entry) => (
                  <div
                    key={entry.key}
                    title={`${entry.label}: ${fmt(entry.value)}`}
                    className="flex h-full min-w-0 flex-1 items-end"
                  >
                    <div
                      className={
                        entry.kind === "post"
                          ? "w-full rounded-t-md bg-foreground transition-all"
                          : "w-full rounded-t-md bg-foreground/25 transition-all"
                      }
                      style={{
                        height: `${
                          maxDaily > 0
                            ? Math.max(3, (entry.value / maxDaily) * 100)
                            : 3
                        }%`,
                      }}
                    />
                  </div>
                ))}
              </div>
              <div
                aria-hidden="true"
                className="flex w-full min-w-0 gap-1 px-1 text-[10px] leading-tight text-foreground-secondary"
              >
                {decayEntries.map((entry) => (
                  <span
                    key={entry.key}
                    className="min-w-0 flex-1 text-center break-words"
                  >
                    {entry.label}
                  </span>
                ))}
              </div>
              {/* The bars above are decorative; give each day's value to
                  screen readers here. */}
              <ul className="sr-only">
                {decayEntries.map((entry) => (
                  <li key={entry.key}>
                    {entry.kind === "post"
                      ? t.utilities.paydayPostPerDay
                      : t.utilities.paydayPrePerDay}{" "}
                    {entry.label}: {fmt(entry.value)}
                  </li>
                ))}
              </ul>
            </div>

            {result.enoughData ? (
              <MetricTile
                label={t.utilities.paydayMultiplier}
                info={t.utilities.paydayMultiplierInfo}
                value={fmtMultiplier(multiplier)}
              />
            ) : (
              <div className="glass-soft rounded-xl px-3.5 py-3 flex items-start gap-3 min-w-0">
                <Mascot
                  mood="shrug"
                  interactive={false}
                  showTip={false}
                  className="w-9 h-9 shrink-0"
                />
                <p className="min-w-0 flex-1 text-xs leading-relaxed text-foreground-secondary break-words">
                  {t.utilities.paydayNotEnoughCycles.replace(
                    "{count}",
                    String(MIN_VALID_PAYDAY_CYCLES),
                  )}
                </p>
              </div>
            )}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <MetricTile
                label={t.utilities.paydayPostPerDay}
                value={fmt(result.postPerDay)}
              />
              <MetricTile
                label={t.utilities.paydayPrePerDay}
                value={fmt(result.prePerDay)}
              />
              <MetricTile
                label={t.utilities.paydayCycles}
                value={String(result.cycles)}
              />
            </div>
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.paydayCompleteCyclesNote}
            </p>
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.toolDisclaimerEstimate}
            </p>
              </div>

              <div className="flex flex-col gap-4 border-t border-border pt-4 min-w-0">
                <h3 className="text-sm font-bold text-foreground">
                  {t.utilities.paydayCyclesTitle}
                </h3>
                <ul className="flex flex-col gap-2.5">
              {visibleCycles.map((cycle) => (
                <li
                  key={cycle.paydayKey}
                  className="glass-soft rounded-xl px-3.5 py-3 flex flex-col gap-2 min-w-0 sm:flex-row sm:items-start sm:justify-between sm:gap-3"
                >
                  <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                    <p className="text-sm font-bold text-foreground break-words">
                      {formatCalendarDate(cycle.paydayKey)}
                    </p>
                    <p className="text-[11px] text-foreground-secondary break-words">
                      {t.utilities.paydayPostPerDay}: {fmt(cycle.postPerDay)}
                    </p>
                    <p className="text-[11px] text-foreground-secondary break-words">
                      {t.utilities.paydayPrePerDay}: {fmt(cycle.prePerDay)}
                    </p>
                  </div>
                  <div className="flex items-baseline justify-between gap-2 min-w-0 sm:flex-col sm:items-end sm:gap-0.5 sm:shrink-0">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                      {t.utilities.paydayMultiplier}
                    </p>
                    <p className="text-sm font-extrabold font-mono tnum text-foreground break-words">
                      {fmtMultiplier(cycle.multiplier)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
            {cyclesNewestFirst.length > 3 && !showAllCycles ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setShowAllCycles(true)}
                className="self-start"
              >
                {t.utilities.showMore}
              </Button>
            ) : null}
              </div>

              <div className="flex flex-col gap-4 border-t border-border pt-4 min-w-0">
                <h3 className="text-sm font-bold text-foreground">
                  {t.utilities.paydayTopCategories}
                </h3>
            {result.categoryDeltas.length > 0 ? (
              <ul className="flex flex-col gap-2.5">
                {result.categoryDeltas.map((delta) => (
                  <li
                    key={delta.category}
                    className="glass-soft rounded-xl px-3.5 py-3 flex flex-col gap-2 min-w-0 sm:flex-row sm:items-start sm:justify-between sm:gap-3"
                  >
                    <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                      <p className="text-sm font-bold text-foreground line-clamp-2 break-words">
                        {delta.category}
                      </p>
                      <p className="text-[11px] text-foreground-secondary break-words">
                        {t.utilities.paydayPostVsPre
                          .replace("{post}", fmt(delta.postPerDay))
                          .replace("{pre}", fmt(delta.prePerDay))}
                      </p>
                      <div
                        aria-hidden="true"
                        className="mt-1 h-1.5 w-full max-w-40 rounded-full bg-secondary overflow-hidden"
                      >
                        <div
                          className="h-full rounded-full bg-foreground transition-all"
                          style={{
                            width: `${
                              maxCategoryDelta > 0
                                ? (delta.deltaPerDay / maxCategoryDelta) * 100
                                : 0
                            }%`,
                          }}
                        />
                      </div>
                    </div>
                    <div className="flex min-w-0 sm:flex-col sm:items-end sm:gap-0.5 sm:shrink-0">
                      <p className="text-sm font-extrabold font-mono tnum text-foreground break-words">
                        {t.utilities.avgPerDay.replace(
                          "{amount}",
                          fmt(delta.deltaPerDay),
                        )}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-foreground-secondary">
                {t.utilities.paydayNoCategoryDeltas}
              </p>
                )}
              </div>
            </div>
          ) : null}
        </div>
      </ToolSection>
    </ToolShell>
  );
}
