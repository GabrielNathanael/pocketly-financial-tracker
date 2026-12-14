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
  diffDateStrings,
  formatInstantInTimeZone,
  instantToDateStringInTimeZone,
  zonedTodayLocalNoon,
} from "@/lib/utils/date";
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
  medianGapDays: number;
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
 * merchant + category + currency (same-day payments merge into one day,
 * so `occurrences` counts distinct payment days). A candidate needs
 * >= 2 occurrences with a median gap of 60–400 days; the typical amount
 * is the median of its daily totals.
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
      medianGapDays,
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
  const [loadFailed, setLoadFailed] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [analyzedAt, setAnalyzedAt] = useState<Date | null>(null);
  const [scannedCount, setScannedCount] = useState(0);
  const [rows, setRows] = useState<UtilityAnalysisTransaction[] | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState("IDR");

  const dateLocale = language === "id" ? idLocale : enUS;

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
      setAnalyzedAt(new Date());
      setAnalyzed(true);
    } catch {
      setLoadFailed(true);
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

  const currencyCandidates = useMemo(
    () =>
      candidates
        .filter((candidate) => candidate.currency === effectiveCurrency)
        .sort((a, b) => a.nextDateKey.localeCompare(b.nextDateKey)),
    [candidates, effectiveCurrency],
  );

  const displayed = currencyCandidates.slice(0, MAX_ROWS);

  // Sum every candidate for the currency, not only the sliced rows shown.
  const totalSetAside = currencyCandidates.reduce(
    (sum, candidate) => sum + candidate.setAsidePerMonth,
    0,
  );
  const totalAnnualized = currencyCandidates.reduce(
    (sum, candidate) => sum + candidate.annualized,
    0,
  );

  const todayKey = useMemo(
    () => format(zonedTodayLocalNoon(timeZone), "yyyy-MM-dd"),
    [timeZone],
  );

  const analyzedAtLabel = useMemo(() => {
    if (!analyzedAt) return null;
    return t.utilities.analyzedAt.replace(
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
    );
  }, [analyzedAt, timeZone, language, t]);

  const scopeCaption = t.utilities.yearlyBillsScope
    .replace("{windowDays}", String(WINDOW_DAYS))
    .replace("{minOccurrences}", String(MIN_OCCURRENCES))
    .replace("{minGap}", String(MIN_MEDIAN_GAP_DAYS))
    .replace("{maxGap}", String(MAX_MEDIAN_GAP_DAYS));

  const urgencyBadge = (candidate: YearlyBillCandidate) => {
    const daysUntil = diffDateStrings(todayKey, candidate.nextDateKey);
    if (daysUntil < 0) {
      return {
        label: t.utilities.yearlyBillsOverdue,
        className: "border-destructive/20 bg-destructive-muted text-destructive",
      };
    }
    if (daysUntil === 0) {
      return {
        label: t.utilities.yearlyBillsDueToday,
        className: "border-warning/20 bg-warning-muted text-warning",
      };
    }
    if (daysUntil <= 30) {
      return {
        label: t.utilities.yearlyBillsInDays.replace(
          "{days}",
          String(daysUntil),
        ),
        className: "border-warning/20 bg-warning-muted text-warning",
      };
    }
    return null;
  };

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
        <div className="flex flex-col gap-3 min-w-0 sm:flex-row sm:flex-wrap sm:items-end">
          <Button
            onClick={analyze}
            isLoading={loading}
            disabled={loading}
            aria-label={
              analyzed ? t.utilities.analyzeAgain : t.utilities.analyzeNow
            }
          >
            {loading
              ? t.utilities.analyzing
              : analyzed
                ? t.utilities.analyzeAgain
                : t.utilities.analyzeNow}
          </Button>
          {analyzed && currencies.length > 1 ? (
            <ToolSelect
              label={t.utilities.toolCurrencyLabel}
              info={t.utilities.yearlyBillsCurrencyInfo}
              value={effectiveCurrency}
              onChange={setSelectedCurrency}
              options={currencies.map((code) => ({ value: code, label: code }))}
              className="w-full min-w-0 sm:w-40 sm:shrink-0"
            />
          ) : null}
          {analyzedAtLabel ? (
            <div className="flex flex-col gap-0.5 min-w-0 break-words">
              <p className="text-[11px] text-foreground-secondary">
                {analyzedAtLabel}
              </p>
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
        <p className="text-[11px] text-foreground-secondary break-words">{scopeCaption}</p>
        {loadFailed ? (
          <div className="flex items-center gap-2.5 min-w-0">
            <Mascot mood="worried" interactive={false} showTip={false} className="w-10 h-10 shrink-0" />
            <p className="text-xs font-bold break-words text-destructive min-w-0 flex-1">
              {t.utilities.toolLoadFailed}
            </p>
          </div>
        ) : null}
        <div
          aria-busy={loading}
          className={
            loading && analyzed
              ? "flex flex-col gap-4 border-t border-border pt-4 min-w-0 opacity-50 pointer-events-none transition-opacity"
              : "flex flex-col gap-4 border-t border-border pt-4 min-w-0 transition-opacity"
          }
        >
          {loading && !analyzed ? (
            <>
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
                className="glass-soft rounded-xl px-3.5 py-3 flex flex-col gap-2 min-w-0 sm:flex-row sm:items-start sm:justify-between sm:gap-3"
              >
                <div className="flex flex-col gap-2 min-w-0 flex-1 w-full">
                  <Skeleton className="h-3.5 w-40 max-w-[40vw] rounded-full" />
                  <Skeleton className="h-2.5 w-32 max-w-full rounded-full" />
                  <Skeleton className="h-2.5 w-48 max-w-full rounded-full" />
                  <Skeleton className="h-2.5 w-44 max-w-full rounded-full" />
                </div>
                <div className="flex flex-col items-start gap-2 min-w-0 sm:items-end sm:shrink-0">
                  <Skeleton className="h-3.5 w-24 rounded-full" />
                  <Skeleton className="h-2.5 w-28 rounded-full" />
                </div>
              </div>
            ))}
          </div>
            </>
          ) : !analyzed ? (
            <p className="text-xs text-foreground-secondary">
              {t.utilities.toolNoCandidateYet}
            </p>
          ) : scannedCount === 0 ? (
            <EmptyState
              mascot="shrug"
              mascotSize="sm"
              title={t.utilities.toolResultLabel}
              description={t.utilities.yearlyBillsNoExpenses}
            />
          ) : candidates.length === 0 ? (
            <EmptyState
              mascot="search"
              mascotSize="sm"
              title={t.utilities.toolResultLabel}
              description={t.utilities.yearlyBillsNoCandidates}
            />
          ) : displayed.length > 0 ? (
            <>
              <div className="flex flex-col gap-3 min-w-0">
                <h2 className="text-sm font-bold text-foreground">
                  {t.utilities.yearlyBillsDetectedHeading}
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <MetricTile
                    label={t.utilities.yearlyBillsTotalSetAside}
                    info={t.utilities.yearlyBillsSetAsideInfo}
                    value={fmt(totalSetAside)}
                    size="hero"
                  />
                  <MetricTile
                    label={t.utilities.yearlyBillsTotalAnnual}
                    info={t.utilities.yearlyBillsAnnualInfo}
                    value={fmt(totalAnnualized)}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-3 border-t border-border pt-4 min-w-0">
                <div className="flex items-center gap-1 min-w-0">
                  <h2 className="text-sm font-bold text-foreground">
                    {t.utilities.yearlyBillsListHeading}
                  </h2>
                  <InfoPopover text={t.utilities.yearlyBillsListInfo} />
                </div>
          <ul className="grid grid-cols-1 lg:grid-cols-2 gap-2 items-start">
            {displayed.map((candidate) => {
              const badge = urgencyBadge(candidate);
              return (
                <li
                  key={candidate.key}
                  className="glass-soft rounded-xl px-3.5 py-3 flex flex-col gap-2 min-w-0 sm:flex-row sm:items-start sm:justify-between sm:gap-3"
                >
                  <div className="flex flex-col gap-0.5 min-w-0 flex-1 w-full">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <p className="text-sm font-bold text-foreground line-clamp-2 break-words min-w-0">
                        {candidate.merchant}
                      </p>
                      {badge ? (
                        <span
                          className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-bold break-words ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 min-w-0">
                      <span className="text-[11px] text-foreground-secondary break-words">
                        {candidate.category}
                      </span>
                      <span className="text-[11px] text-foreground-secondary break-words">
                        {t.utilities.purchaseDaysCount.replace(
                          "{count}",
                          String(candidate.occurrences),
                        )}
                      </span>
                      <span className="text-[11px] text-foreground-secondary break-words">
                        {t.utilities.yearlyBillsLast.replace(
                          "{date}",
                          formatDateKey(candidate.lastDateKey),
                        )}
                      </span>
                      <span className="text-[11px] text-foreground-secondary break-words">
                        {t.utilities.yearlyBillsNext.replace(
                          "{date}",
                          formatDateKey(candidate.nextDateKey),
                        )}
                      </span>
                    </div>
                    <p className="text-[11px] text-foreground-secondary break-words">
                      {t.utilities.yearlyBillsMedianGap.replace(
                        "{days}",
                        String(Math.round(candidate.medianGapDays)),
                      )}
                    </p>
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 min-w-0">
                      <span className="text-[11px] text-foreground-secondary break-words">
                        {t.utilities.yearlyBillsTypical}:{" "}
                        {fmt(candidate.typicalAmount)}
                      </span>
                      <span className="text-[11px] text-foreground-secondary break-words">
                        {t.utilities.yearlyBillsAnnualized}:{" "}
                        {fmt(candidate.annualized)}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-col items-start gap-0.5 min-w-0 text-left break-words sm:items-end sm:text-right sm:shrink-0">
                    <p className="text-sm font-extrabold font-mono tnum text-foreground break-words [overflow-wrap:anywhere]">
                      {formatMoney(candidate.setAsidePerMonth, candidate.currency)}
                    </p>
                    <p className="text-[11px] text-foreground-secondary break-words">
                      {t.utilities.yearlyBillsSetAsidePerMonth}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="text-[11px] text-foreground-secondary break-words">
            {t.utilities.showingOf
              .replace("{shown}", String(displayed.length))
              .replace("{total}", String(currencyCandidates.length))}
          </p>
          <p className="text-[11px] text-foreground-secondary break-words">
            {t.utilities.toolDisclaimerEstimate}
          </p>
              </div>
            </>
          ) : null}
        </div>
      </ToolSection>
    </ToolShell>
  );
}
