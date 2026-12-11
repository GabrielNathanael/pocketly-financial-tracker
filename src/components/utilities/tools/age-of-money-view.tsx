"use client";

import { useMemo, useState } from "react";
import {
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
import { instantToDateStringInTimeZone, zonedTodayLocalNoon } from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";

const WINDOW_DAYS = 180;
const ROW_LIMIT = 5000;
const RECENT_WINDOW_DAYS = 30;
const EPSILON = 1e-9;

interface AgeResult {
  avgAgeDays: number | null;
  matchedTotal: number;
  coveragePercent: number | null;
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

  return {
    avgAgeDays: matchedTotal > EPSILON ? weightedAgeSum / matchedTotal : null,
    matchedTotal,
    coveragePercent:
      expenseTotal30 > EPSILON
        ? (matchedTotal / expenseTotal30) * 100
        : null,
  };
}

export function AgeOfMoneyView() {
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
    } catch {
      setRows([]);
      setAnalyzed(true);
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

  return (
    <ToolShell
      title={t.utilities.ageOfMoneyTitle}
      description={t.utilities.ageOfMoneyDesc}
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
        <ToolSection>
          <Skeleton className="h-3.5 w-24 rounded-full" />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[1, 2, 3].map((i) => (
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
        </ToolSection>
      ) : !analyzed ? (
        <ToolSection>
          <p className="text-xs text-foreground-secondary">
            {t.utilities.toolNoCandidateYet}
          </p>
        </ToolSection>
      ) : null}

      {analyzed && currencies.length === 0 ? (
        <EmptyState
          title={t.utilities.toolNoCandidateYet}
          description={t.utilities.ageOfMoneyDesc}
        />
      ) : null}

      {analyzed && result && currencies.length > 0 ? (
        <ToolSection title={t.utilities.toolResultLabel}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <MetricTile
              label={t.utilities.ageOfMoneyAvgAge}
              value={
                result.avgAgeDays !== null &&
                Number.isFinite(result.avgAgeDays)
                  ? t.utilities.gapDays.replace(
                      "{days}",
                      result.avgAgeDays.toFixed(1),
                    )
                  : "—"
              }
            />
            <MetricTile
              label={t.utilities.ageOfMoneyMatched}
              value={fmt(result.matchedTotal)}
            />
            <MetricTile
              label={t.utilities.ageOfMoneyCoverage}
              value={
                result.coveragePercent !== null &&
                Number.isFinite(result.coveragePercent)
                  ? `${result.coveragePercent.toFixed(1)}%`
                  : "—"
              }
            />
          </div>
          <p className="text-[11px] text-foreground-secondary">
            {t.utilities.ageOfMoneyAssumptions}
          </p>
          <p className="text-[11px] text-foreground-secondary">
            {t.utilities.toolDisclaimerEstimate}
          </p>
        </ToolSection>
      ) : null}
    </ToolShell>
  );
}
