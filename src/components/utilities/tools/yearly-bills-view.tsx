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

const WINDOW_DAYS = 365;
const ROW_LIMIT = 5000;
const MIN_OCCURRENCES = 2;
const MIN_MEDIAN_GAP_DAYS = 60;
const MAX_MEDIAN_GAP_DAYS = 400;
const MAX_ROWS = 20;

interface YearlyBillCandidate {
  key: string;
  currency: string;
  merchant: string;
  category: string;
  occurrences: number;
  lastDateKey: string;
  nextDateKey: string;
  typicalAmount: number;
  annualized: number;
  setAsidePerMonth: number;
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
 * Rare-bill candidates from 365 days of expenses: grouped by cleaned
 * merchant + category + currency (same-day payments merge into one
 * occurrence). A candidate needs >= 2 occurrences with a median gap of
 * 60–400 days; the typical amount is the median of its daily totals.
 */
function detectCandidates(
  rows: UtilityAnalysisTransaction[],
  timeZone: string,
): YearlyBillCandidate[] {
  interface Group {
    key: string;
    currency: string;
    merchantKey: string;
    merchantNames: string[];
    categoryNames: string[];
    byDay: Map<string, { date: Date; amount: number }>;
  }
  const groups = new Map<string, Group>();
  for (const tx of rows) {
    if (tx.type !== "expense") continue;
    const amount = Number(tx.amount);
    if (!Number.isFinite(amount) || !(amount > 0)) continue;
    const parsed = parseISO(tx.transaction_date);
    if (Number.isNaN(parsed.getTime())) continue;
    const currency = tx.currency || "IDR";
    const cleaned = getCleanDescription(tx.description).trim();
    const merchantKey = normalizeText(cleaned);
    const categoryName = tx.category?.name?.trim() || "-";
    const key = `${currency}|${merchantKey}|${normalizeText(categoryName)}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        currency,
        merchantKey,
        merchantNames: [],
        categoryNames: [],
        byDay: new Map(),
      };
      groups.set(key, group);
    }
    if (cleaned) group.merchantNames.push(cleaned);
    group.categoryNames.push(categoryName);
    const dayKey = instantToDateStringInTimeZone(tx.transaction_date, timeZone);
    const existing = group.byDay.get(dayKey);
    if (existing) {
      existing.amount += amount;
    } else {
      group.byDay.set(dayKey, { date: parseISO(dayKey), amount });
    }
  }

  const candidates: YearlyBillCandidate[] = [];
  for (const group of groups.values()) {
    const days = [...group.byDay.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dateKey, value]) => ({
        dateKey,
        date: value.date,
        amount: value.amount,
      }));
    if (days.length < MIN_OCCURRENCES) continue;

    const gaps: number[] = [];
    for (let i = 1; i < days.length; i += 1) {
      gaps.push(differenceInCalendarDays(days[i].date, days[i - 1].date));
    }
    const medianGapDays = medianOf(gaps);
    if (
      !Number.isFinite(medianGapDays) ||
      medianGapDays < MIN_MEDIAN_GAP_DAYS ||
      medianGapDays > MAX_MEDIAN_GAP_DAYS
    ) {
      continue;
    }

    const typicalAmount = medianOf(days.map((day) => day.amount));
    if (!Number.isFinite(typicalAmount) || !(typicalAmount > 0)) continue;
    const annualized = (typicalAmount * 365) / medianGapDays;
    const last = days[days.length - 1];

    candidates.push({
      key: group.key,
      currency: group.currency,
      merchant:
        mostFrequent(group.merchantNames) || group.merchantKey || "-",
      category: mostFrequent(group.categoryNames) || "-",
      occurrences: days.length,
      lastDateKey: last.dateKey,
      nextDateKey: dateKeyOf(addDays(last.date, Math.round(medianGapDays))),
      typicalAmount,
      annualized,
      setAsidePerMonth: annualized / 12,
    });
  }
  return candidates;
}

export function YearlyBillsView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const timeZone = useTimeZone();
  const [loading, setLoading] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [scannedCount, setScannedCount] = useState(0);
  const [rows, setRows] = useState<UtilityAnalysisTransaction[] | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState("IDR");

  const dateLocale = language === "id" ? idLocale : enUS;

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
        types: ["expense"],
        limit: ROW_LIMIT,
      });
      setScannedCount(fetched.length);
      setRows(fetched);

      const candidateCurrencies = sortCurrencies([
        ...new Set(detectCandidates(fetched, timeZone).map((c) => c.currency)),
      ]);
      setSelectedCurrency((prev) =>
        candidateCurrencies.includes(prev)
          ? prev
          : candidateCurrencies.includes("IDR")
            ? "IDR"
            : (candidateCurrencies[0] ?? "IDR"),
      );
      setAnalyzed(true);
    } catch {
      setRows([]);
      setAnalyzed(true);
    } finally {
      setLoading(false);
    }
  };

  const candidates = useMemo(
    () => (rows ? detectCandidates(rows, timeZone) : []),
    [rows, timeZone],
  );

  const currencies = useMemo(
    () => sortCurrencies([...new Set(candidates.map((c) => c.currency))]),
    [candidates],
  );

  const effectiveCurrency =
    currencies.length > 0 && !currencies.includes(selectedCurrency)
      ? (currencies[0] ?? "IDR")
      : selectedCurrency;

  const displayed = useMemo(
    () =>
      candidates
        .filter((candidate) => candidate.currency === effectiveCurrency)
        .sort((a, b) => b.setAsidePerMonth - a.setAsidePerMonth)
        .slice(0, MAX_ROWS),
    [candidates, effectiveCurrency],
  );

  const totalSetAside = displayed.reduce(
    (sum, candidate) => sum + candidate.setAsidePerMonth,
    0,
  );

  const fmt = (value: number) =>
    formatMoney(Number.isFinite(value) ? value : 0, effectiveCurrency);

  const formatDateKey = (dateKey: string): string => {
    const parsed = parseISO(dateKey);
    if (Number.isNaN(parsed.getTime())) return dateKey;
    return format(parsed, "d MMM yyyy", { locale: dateLocale });
  };

  return (
    <ToolShell
      title={t.utilities.yearlyBillsTitle}
      description={t.utilities.yearlyBillsDesc}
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
        <ToolSection title={t.utilities.toolResultLabel}>
          <div className="grid grid-cols-1 gap-2">
            <div className="glass-soft rounded-xl p-3.5 flex flex-col gap-2 min-w-0">
              <Skeleton className="h-2.5 w-36 max-w-full rounded-full" />
              <Skeleton className="h-5 w-44 max-w-full rounded-full" />
            </div>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2 items-start">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="glass-soft rounded-xl px-3.5 py-3 flex items-start justify-between gap-3 min-w-0"
              >
                <div className="flex flex-col gap-2 min-w-0">
                  <Skeleton className="h-3.5 w-40 max-w-[40vw] rounded-full" />
                  <Skeleton className="h-2.5 w-32 max-w-full rounded-full" />
                  <Skeleton className="h-2.5 w-48 max-w-full rounded-full" />
                  <Skeleton className="h-2.5 w-44 max-w-full rounded-full" />
                </div>
                <div className="flex flex-col items-end gap-2 shrink-0">
                  <Skeleton className="h-3.5 w-24 rounded-full" />
                  <Skeleton className="h-2.5 w-28 rounded-full" />
                </div>
              </div>
            ))}
          </div>
        </ToolSection>
      ) : !analyzed ? (
        <ToolSection>
          <p className="text-xs text-foreground-secondary">
            {t.utilities.toolNoCandidateYet}
          </p>
        </ToolSection>
      ) : candidates.length === 0 ? (
        <EmptyState
          title={t.utilities.toolNoCandidateYet}
          description={t.utilities.yearlyBillsDesc}
        />
      ) : displayed.length > 0 ? (
        <ToolSection title={t.utilities.toolResultLabel}>
          <div className="grid grid-cols-1 gap-2">
            <MetricTile
              label={t.utilities.yearlyBillsTotalSetAside}
              value={fmt(totalSetAside)}
            />
          </div>
          <ul className="grid grid-cols-1 lg:grid-cols-2 gap-2 items-start">
            {displayed.map((candidate) => (
              <li
                key={candidate.key}
                className="glass-soft rounded-xl px-3.5 py-3 flex items-start justify-between gap-3 min-w-0"
              >
                <div className="flex flex-col gap-0.5 min-w-0">
                  <p className="text-sm font-bold text-foreground truncate">
                    {candidate.merchant}
                  </p>
                  <p className="text-[11px] text-foreground-secondary truncate">
                    {candidate.category}
                    {" / "}
                    {t.utilities.purchasesCount.replace(
                      "{count}",
                      String(candidate.occurrences),
                    )}
                  </p>
                  <p className="text-[11px] text-foreground-secondary">
                    {t.utilities.yearlyBillsLastNext
                      .replace("{last}", formatDateKey(candidate.lastDateKey))
                      .replace("{next}", formatDateKey(candidate.nextDateKey))}
                  </p>
                  <p className="text-[11px] text-foreground-secondary">
                    {t.utilities.yearlyBillsTypical}: {fmt(candidate.typicalAmount)}
                    {" / "}
                    {t.utilities.yearlyBillsAnnualized}: {fmt(candidate.annualized)}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-0.5 shrink-0">
                  <p className="text-sm font-extrabold font-mono tnum text-foreground">
                    {formatMoney(candidate.setAsidePerMonth, candidate.currency)}
                  </p>
                  <p className="text-[11px] text-foreground-secondary">
                    {t.utilities.yearlyBillsSetAsidePerMonth}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-foreground-secondary">
            {t.utilities.toolDisclaimerEstimate}
          </p>
        </ToolSection>
      ) : null}
    </ToolShell>
  );
}
