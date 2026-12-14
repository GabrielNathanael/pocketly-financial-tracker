"use client";

import { useMemo, useState } from "react";
import { differenceInCalendarDays, format, parseISO, subDays } from "date-fns";
import {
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
import {
  formatInstantInTimeZone,
  instantToDateStringInTimeZone,
  zonedTodayLocalNoon,
} from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";

const WINDOW_DAYS = 180;
const ROW_LIMIT = 5000;
const RECENT_WINDOW_DAYS = 30;
const EPSILON = 1e-9;

interface AgeResult {
  avgAgeDays: number | null;
  matchedTotal: number;
  coveragePercent: number | null;
  /** Why avgAgeDays is null (display only): no recent spend vs no FIFO match. */
  nullReason: "no-spend" | "no-match" | null;
}

function sortCurrencies(currencies: string[]): string[] {
  return [...currencies].sort((a, b) => {
    if (a === "IDR") return -1;
    if (b === "IDR") return 1;
    return a.localeCompare(b);
  });
}

function dateKeyOf(date: Date): string {
  return format(date, "yyyy-MM-dd");
}

/**
 * FIFO age of money per currency: income lots are queued oldest-first
 * and consumed by expenses (partial lots allowed). Income sorts before
 * expenses on the same day. Only expenses from the last 30 days count
 * toward the weighted average age, the matched total, and coverage.
 */
function computeAge(
  rows: UtilityAnalysisTransaction[],
  currency: string,
  timeZone: string,
): AgeResult {
  interface Event {
    dateKey: string;
    date: Date;
    timeMs: number;
    rank: number;
    kind: "income" | "expense";
    amount: number;
  }
  const events: Event[] = [];
  for (const tx of rows) {
    if (tx.type !== "income" && tx.type !== "expense") continue;
    if ((tx.currency || "IDR") !== currency) continue;
    const amount = Number(tx.amount);
    if (!Number.isFinite(amount) || !(amount > 0)) continue;
    const parsed = parseISO(tx.transaction_date);
    if (Number.isNaN(parsed.getTime())) continue;
    const dayKey = instantToDateStringInTimeZone(tx.transaction_date, timeZone);
    events.push({
      dateKey: dayKey,
      date: parseISO(dayKey),
      timeMs: parsed.getTime(),
      rank: tx.type === "income" ? 0 : 1,
      kind: tx.type,
      amount,
    });
  }
  events.sort((a, b) => {
    if (a.dateKey !== b.dateKey) return a.dateKey.localeCompare(b.dateKey);
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.timeMs - b.timeMs;
  });

  const cutoffKey = dateKeyOf(
    subDays(zonedTodayLocalNoon(timeZone), RECENT_WINDOW_DAYS - 1),
  );

  interface Lot {
    date: Date;
    remaining: number;
  }
  const lots: Lot[] = [];
  let head = 0;
  let expenseTotal30 = 0;
  let matchedTotal = 0;
  let weightedAgeSum = 0;

  for (const event of events) {
    if (event.kind === "income") {
      lots.push({ date: event.date, remaining: event.amount });
      continue;
    }
    const inRecentWindow = event.dateKey >= cutoffKey;
    if (inRecentWindow) expenseTotal30 += event.amount;
    let left = event.amount;
    while (left > EPSILON && head < lots.length) {
      const lot = lots[head];
      if (!(lot.remaining > EPSILON)) {
        head += 1;
        continue;
      }
      const take = Math.min(lot.remaining, left);
      if (inRecentWindow) {
        const ageDays = differenceInCalendarDays(event.date, lot.date);
        matchedTotal += take;
        weightedAgeSum += take * (Number.isFinite(ageDays) ? ageDays : 0);
      }
      lot.remaining -= take;
      left -= take;
      if (!(lot.remaining > EPSILON)) head += 1;
    }
  }

  const avgAgeDays =
    matchedTotal > EPSILON ? weightedAgeSum / matchedTotal : null;
  return {
    avgAgeDays,
    matchedTotal,
    coveragePercent:
      expenseTotal30 > EPSILON
        ? (matchedTotal / expenseTotal30) * 100
        : null,
    nullReason:
      avgAgeDays !== null
        ? null
        : expenseTotal30 > EPSILON
          ? "no-match"
          : "no-spend",
  };
}

export function AgeOfMoneyView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const timeZone = useTimeZone();
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [analyzedAt, setAnalyzedAt] = useState<Date | null>(null);
  const [scannedCount, setScannedCount] = useState(0);
  const [rows, setRows] = useState<UtilityAnalysisTransaction[] | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState("IDR");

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

      const present = new Set<string>();
      for (const tx of fetched) {
        const parsed = parseISO(tx.transaction_date);
        if (Number.isNaN(parsed.getTime())) continue;
        if (!Number.isFinite(tx.amount) || !(tx.amount > 0)) continue;
        present.add(tx.currency || "IDR");
      }
      const currencies = sortCurrencies([...present]);
      setSelectedCurrency((prev) =>
        currencies.includes(prev)
          ? prev
          : currencies.includes("IDR")
            ? "IDR"
            : (currencies[0] ?? "IDR"),
      );
      setAnalyzed(true);
      setAnalyzedAt(new Date());
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };

  const currencies = useMemo(() => {
    if (!rows) return [];
    const present = new Set<string>();
    for (const tx of rows) {
      const parsed = parseISO(tx.transaction_date);
      if (Number.isNaN(parsed.getTime())) continue;
      if (!Number.isFinite(tx.amount) || !(tx.amount > 0)) continue;
      present.add(tx.currency || "IDR");
    }
    return sortCurrencies([...present]);
  }, [rows]);

  const effectiveCurrency =
    currencies.length > 0 && !currencies.includes(selectedCurrency)
      ? (currencies[0] ?? "IDR")
      : selectedCurrency;

  const result = useMemo(
    () => (rows ? computeAge(rows, effectiveCurrency, timeZone) : null),
    [rows, effectiveCurrency, timeZone],
  );

  const fmt = (value: number) =>
    formatMoney(Number.isFinite(value) ? value : 0, effectiveCurrency);

  const avgAgeDays =
    result &&
    result.avgAgeDays !== null &&
    Number.isFinite(result.avgAgeDays)
      ? result.avgAgeDays
      : null;
  const scalePercent =
    avgAgeDays !== null
      ? (Math.min(Math.max(avgAgeDays, 0), 60) / 60) * 100
      : null;
  const avgAgeSublabel =
    avgAgeDays !== null
      ? undefined
      : result?.nullReason === "no-spend"
        ? t.utilities.ageOfMoneyNoOutgoingSpend
        : result?.nullReason === "no-match"
          ? t.utilities.ageOfMoneyNoIncomeMatch
          : undefined;
  const coverageBarPercent =
    result &&
    result.coveragePercent !== null &&
    Number.isFinite(result.coveragePercent)
      ? Math.min(Math.max(result.coveragePercent, 0), 100)
      : 0;

  return (
    <ToolShell
      title={t.utilities.ageOfMoneyTitle}
      description={t.utilities.ageOfMoneyDesc}
    >
      <ToolSection>
        <h2 className="text-sm font-bold break-words text-foreground">
          {t.utilities.ageOfMoneyAnalysisLabel}
        </h2>
        <div className="flex flex-col gap-2">
          <div>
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
          </div>
          {analyzedAt ? (
            <div className="flex flex-col gap-0.5 min-w-0">
              <p className="text-xs break-words text-foreground-secondary">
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
              <p className="text-xs break-words text-foreground-secondary">
                {t.utilities.toolScannedCount.replace(
                  "{count}",
                  String(scannedCount),
                )}
              </p>
              {scannedCount === ROW_LIMIT ? (
                <p className="text-xs font-semibold break-words text-foreground-secondary">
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
        <div
          className={
            loading && analyzed
              ? "flex flex-col gap-4 border-t border-border pt-4 min-w-0 opacity-60 transition-opacity"
              : "flex flex-col gap-4 border-t border-border pt-4 min-w-0 transition-opacity"
          }
        >
          {!(analyzed && result && currencies.length > 0) ? (
            <h2 className="text-sm font-bold break-words text-foreground">
              {t.utilities.toolResultLabel}
            </h2>
          ) : null}
          {loading && !analyzed ? (
            <>
              <Skeleton className="h-3.5 w-24 max-w-full rounded-full" />
          <div className="glass-soft rounded-xl p-5 min-w-0 flex flex-col gap-2">
            <Skeleton className="h-2.5 w-28 max-w-full rounded-full" />
            <Skeleton className="h-7 w-36 max-w-full rounded-full" />
            <Skeleton className="h-2 w-full rounded-full" />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {[1, 2].map((i) => (
              <div
                key={i}
                className="glass-soft rounded-xl p-3.5 min-w-0 flex flex-col gap-2"
              >
                <Skeleton className="h-2.5 w-20 max-w-full rounded-full" />
                <Skeleton className="h-4 w-24 max-w-full rounded-full" />
              </div>
            ))}
          </div>
              <Skeleton className="h-2.5 w-64 max-w-full rounded-full" />
              <Skeleton className="h-2.5 w-48 max-w-full rounded-full" />
            </>
          ) : !analyzed ? (
            <p className="text-xs text-foreground-secondary">
              {t.utilities.ageOfMoneyStartHint}
            </p>
          ) : null}

          {analyzed && currencies.length === 0 ? (
            <EmptyState
              title={t.utilities.toolNoCandidateYet}
              description={t.utilities.ageOfMoneyDesc}
              mascot="shrug"
            />
          ) : null}

          {analyzed && result && currencies.length > 0 ? (
            <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 className="text-sm font-bold break-words text-foreground">
              {t.utilities.toolResultLabel}
            </h2>
            <ToolSelect
              label={t.utilities.toolCurrencyLabel}
              info={t.utilities.ageOfMoneyCurrencyInfo}
              value={effectiveCurrency}
              onChange={setSelectedCurrency}
              options={currencies.map((code) => ({ value: code, label: code }))}
              className="w-full min-w-0 sm:w-40 sm:shrink-0"
            />
          </div>
          <div className="flex flex-col gap-2 min-w-0">
            <MetricTile
              label={t.utilities.ageOfMoneyAvgAge}
              info={t.utilities.ageOfMoneyAvgAgeInfo}
              value={
                avgAgeDays !== null
                  ? t.utilities.gapDays.replace(
                      "{days}",
                      avgAgeDays.toFixed(1),
                    )
                  : "—"
              }
              sublabel={avgAgeSublabel}
              size="hero"
            />
            <div aria-hidden="true" className="flex flex-col gap-1.5 px-2 min-w-0">
              <div className="relative h-2 rounded-full bg-muted">
                {scalePercent !== null ? (
                  <>
                    <div
                      className="absolute inset-y-0 left-0 rounded-full bg-foreground transition-all"
                      style={{ width: `${scalePercent}%` }}
                    />
                    <div
                      className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground ring-2 ring-surface"
                      style={{ left: `${scalePercent}%` }}
                    />
                  </>
                ) : null}
              </div>
              <div className="flex justify-between gap-2 text-xs text-foreground-secondary">
                {[0, 15, 30, 60].map((tick) => (
                  <span key={tick} className="shrink-0 tabular-nums">{tick}</span>
                ))}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <MetricTile
              label={t.utilities.ageOfMoneyMatched}
              info={t.utilities.ageOfMoneyMatchedInfo}
              value={fmt(result.matchedTotal)}
            />
            <div className="flex flex-col gap-2 min-w-0">
              <MetricTile
                label={t.utilities.ageOfMoneyCoverage}
                info={t.utilities.ageOfMoneyCoverageInfo}
                value={
                  result.coveragePercent !== null &&
                  Number.isFinite(result.coveragePercent)
                    ? `${result.coveragePercent.toFixed(1)}%`
                    : "—"
                }
              />
              <div
                aria-hidden="true"
                className="h-2 rounded-full bg-muted overflow-hidden"
              >
                <div
                  className="h-full rounded-full bg-foreground transition-all"
                  style={{ width: `${coverageBarPercent}%` }}
                />
              </div>
            </div>
          </div>
          <p className="text-xs break-words text-foreground-secondary">
            {t.utilities.ageOfMoneyAssumptions}
          </p>
          <p className="text-xs break-words text-foreground-secondary">
            {t.utilities.toolDisclaimerEstimate}
          </p>
            </>
          ) : null}
        </div>
      </ToolSection>
    </ToolShell>
  );
}
