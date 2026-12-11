"use client";

import { useMemo, useState } from "react";
import {
  addDays,
  differenceInCalendarDays,
  format,
  parseISO,
  subDays,
} from "date-fns";
import {
  MetricTile,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import { useLanguage } from "@/lib/i18n/language-context";
import { getCleanDescription } from "@/lib/utils/description";
import { medianOf } from "@/lib/utilities/tool-math";
import { instantToDateStringInTimeZone, zonedTodayLocalNoon } from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";

const WINDOW_DAYS = 180;
const ROW_LIMIT = 5000;
const MIN_OCCURRENCES = 3;
const MIN_MEDIAN_INTERVAL_DAYS = 25;
const MAX_MEDIAN_INTERVAL_DAYS = 35;
const STABLE_TOLERANCE = 0.25;
const MIN_STABLE_SHARE = 0.6;
const POST_WINDOW_DAYS = 7;
const PRE_WINDOW_DAYS = 7;
const MAX_CATEGORY_DELTAS = 5;

interface PaydayOccurrence {
  dateKey: string;
  date: Date;
  amount: number;
}

interface PaydaySeries {
  currency: string;
  label: string;
  occurrences: PaydayOccurrence[];
  medianAmount: number;
  medianIntervalDays: number;
}

interface CategoryDelta {
  category: string;
  postPerDay: number;
  prePerDay: number;
  deltaPerDay: number;
}

interface PaydayResult {
  postPerDay: number;
  prePerDay: number;
  cycles: number;
  categoryDeltas: CategoryDelta[];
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
 * Best payday series per currency. Income is grouped by cleaned
 * description (+ category fallback) and account; same-day credits merge
 * into one occurrence. A series needs >= 3 monthly occurrences whose
 * median gap is 25–35 days and whose amounts are mostly within ±25% of
 * the median amount.
 */
function detectSeriesByCurrency(
  rows: UtilityAnalysisTransaction[],
  timeZone: string,
): Map<string, PaydaySeries> {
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
    const key = `${currency}|${tx.account_id ?? ""}|${descKey}`;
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

  const best = new Map<string, { score: number; series: PaydaySeries }>();
  for (const group of groups.values()) {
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

    const current = best.get(group.currency);
    if (
      !current ||
      score > current.score ||
      (score === current.score &&
        occurrences.length > current.series.occurrences.length)
    ) {
      best.set(group.currency, {
        score,
        series: {
          currency: group.currency,
          label: mostFrequent(group.names) || "-",
          occurrences,
          medianAmount,
          medianIntervalDays,
        },
      });
    }
  }

  const result = new Map<string, PaydaySeries>();
  for (const [currency, entry] of best) {
    result.set(currency, entry.series);
  }
  return result;
}

/**
 * Paired completed cycles only: each consecutive payday pair contributes
 * a post window (payday..payday+6) and a pre window (nextPayday-7..
 * nextPayday-1). When a short interval makes the windows overlap, an
 * expense in the overlap counts toward the post window only.
 */
function computeCycles(
  rows: UtilityAnalysisTransaction[],
  series: PaydaySeries,
  timeZone: string,
): PaydayResult {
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

  let cycles = 0;
  let postTotal = 0;
  let preTotal = 0;
  const postByCategory = new Map<string, number>();
  const preByCategory = new Map<string, number>();

  for (let i = 0; i < series.occurrences.length - 1; i += 1) {
    const payday = series.occurrences[i].date;
    const nextPayday = series.occurrences[i + 1].date;
    const postStart = dateKeyOf(payday);
    const postEnd = dateKeyOf(addDays(payday, POST_WINDOW_DAYS - 1));
    const preStart = dateKeyOf(addDays(nextPayday, -PRE_WINDOW_DAYS));
    const preEnd = dateKeyOf(addDays(nextPayday, -1));
    cycles += 1;
    for (const expense of expenses) {
      if (expense.dateKey >= postStart && expense.dateKey <= postEnd) {
        postTotal += expense.amount;
        postByCategory.set(
          expense.category,
          (postByCategory.get(expense.category) ?? 0) + expense.amount,
        );
      } else if (expense.dateKey >= preStart && expense.dateKey <= preEnd) {
        preTotal += expense.amount;
        preByCategory.set(
          expense.category,
          (preByCategory.get(expense.category) ?? 0) + expense.amount,
        );
      }
    }
  }

  const postPerDay = cycles > 0 ? postTotal / (POST_WINDOW_DAYS * cycles) : 0;
  const prePerDay = cycles > 0 ? preTotal / (PRE_WINDOW_DAYS * cycles) : 0;

  const categoryNames = new Set<string>([
    ...postByCategory.keys(),
    ...preByCategory.keys(),
  ]);
  const categoryDeltas: CategoryDelta[] = [...categoryNames]
    .map((category) => {
      const post = (postByCategory.get(category) ?? 0) / (POST_WINDOW_DAYS * Math.max(1, cycles));
      const pre = (preByCategory.get(category) ?? 0) / (PRE_WINDOW_DAYS * Math.max(1, cycles));
      return {
        category,
        postPerDay: Number.isFinite(post) ? post : 0,
        prePerDay: Number.isFinite(pre) ? pre : 0,
        deltaPerDay: (Number.isFinite(post) ? post : 0) - (Number.isFinite(pre) ? pre : 0),
      };
    })
    .sort((a, b) => b.deltaPerDay - a.deltaPerDay)
    .slice(0, MAX_CATEGORY_DELTAS);

  return { postPerDay, prePerDay, cycles, categoryDeltas };
}

export function PaydayPatternView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const timeZone = useTimeZone();
  const [loading, setLoading] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [scannedCount, setScannedCount] = useState(0);
  const [rows, setRows] = useState<UtilityAnalysisTransaction[] | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState("IDR");

  const analyze = async () => {
    if (loading) return;
    setLoading(true);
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

      const seriesByCurrency = detectSeriesByCurrency(fetched, timeZone);
      const currencies = sortCurrencies([...seriesByCurrency.keys()]);
      setSelectedCurrency((prev) =>
        currencies.includes(prev)
          ? prev
          : currencies.includes("IDR")
            ? "IDR"
            : (currencies[0] ?? "IDR"),
      );
      setAnalyzed(true);
    } catch {
      setRows([]);
      setAnalyzed(true);
    } finally {
      setLoading(false);
    }
  };

  const seriesByCurrency = useMemo(
    () => (rows ? detectSeriesByCurrency(rows, timeZone) : new Map<string, PaydaySeries>()),
    [rows, timeZone],
  );

  const currencies = useMemo(
    () => sortCurrencies([...seriesByCurrency.keys()]),
    [seriesByCurrency],
  );

  const effectiveCurrency =
    currencies.length > 0 && !currencies.includes(selectedCurrency)
      ? (currencies[0] ?? "IDR")
      : selectedCurrency;

  const series = seriesByCurrency.get(effectiveCurrency) ?? null;

  const result = useMemo(
    () => (rows && series ? computeCycles(rows, series, timeZone) : null),
    [rows, series, timeZone],
  );

  const multiplier =
    result && result.prePerDay > 0 ? result.postPerDay / result.prePerDay : null;

  const fmt = (value: number) =>
    formatMoney(Number.isFinite(value) ? value : 0, effectiveCurrency);

  return (
    <ToolShell
      title={t.utilities.paydayTitle}
      description={t.utilities.paydayDesc}
    >
      <ToolSection>
        <div className="flex flex-wrap items-end gap-3">
          <Button
            onClick={analyze}
            isLoading={loading}
            disabled={loading}
            aria-label={t.utilities.analyzeNow}
          >
            {loading ? t.utilities.analyzing : t.utilities.analyzeNow}
          </Button>
          {analyzed && currencies.length > 0 ? (
            <ToolSelect
              label={t.utilities.toolCurrencyLabel}
              value={effectiveCurrency}
              onChange={setSelectedCurrency}
              options={currencies.map((code) => ({ value: code, label: code }))}
              className="w-40"
            />
          ) : null}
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

      {loading && !analyzed ? (
        <>
          <ToolSection>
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
          </ToolSection>
          <ToolSection>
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
          </ToolSection>
        </>
      ) : !analyzed ? (
        <ToolSection>
          <p className="text-xs text-foreground-secondary">
            {t.utilities.toolNoCandidateYet}
          </p>
        </ToolSection>
      ) : null}

      {analyzed && !series ? (
        <EmptyState
          title={t.utilities.toolNoCandidateYet}
          description={t.utilities.paydayDesc}
        />
      ) : null}

      {analyzed && series && result ? (
        <>
          <ToolSection>
            <p className="text-xs text-foreground-secondary">
              {t.utilities.paydaySeries}:{" "}
              <span className="font-bold text-foreground">{series.label}</span>
              {" / "}
              {fmt(series.medianAmount)}
              {" / "}
              {t.utilities.gapDays.replace(
                "{days}",
                String(Math.round(series.medianIntervalDays)),
              )}
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <MetricTile
                label={t.utilities.paydayPostPerDay}
                value={fmt(result.postPerDay)}
              />
              <MetricTile
                label={t.utilities.paydayPrePerDay}
                value={fmt(result.prePerDay)}
              />
              <MetricTile
                label={t.utilities.paydayMultiplier}
                value={
                  multiplier !== null && Number.isFinite(multiplier)
                    ? `×${Number(multiplier.toFixed(2))}`
                    : "—"
                }
              />
              <MetricTile
                label={t.utilities.paydayCycles}
                value={String(result.cycles)}
              />
            </div>
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.toolDisclaimerEstimate}
            </p>
          </ToolSection>

          {result.categoryDeltas.length > 0 ? (
            <ToolSection title={t.utilities.paydayTopCategories}>
              <ul className="flex flex-col gap-2.5">
                {result.categoryDeltas.map((delta) => (
                  <li
                    key={delta.category}
                    className="glass-soft rounded-xl px-3.5 py-3 flex items-start justify-between gap-3 min-w-0"
                  >
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <p className="text-sm font-bold text-foreground truncate">
                        {delta.category}
                      </p>
                      <p className="text-[11px] text-foreground-secondary">
                        {t.utilities.paydayPostVsPre
                          .replace("{post}", fmt(delta.postPerDay))
                          .replace("{pre}", fmt(delta.prePerDay))}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-0.5 shrink-0">
                      <p className="text-sm font-extrabold font-mono tnum text-foreground">
                        {t.utilities.avgPerDay.replace(
                          "{amount}",
                          fmt(delta.deltaPerDay),
                        )}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </ToolSection>
          ) : null}
        </>
      ) : null}
    </ToolShell>
  );
}
