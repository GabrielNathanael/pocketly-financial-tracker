"use client";

import { useMemo, useState } from "react";
import { format, parseISO, subDays } from "date-fns";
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
import {
  detectYearlyBillGroups,
  YEARLY_BILL_HISTORY_DAYS,
  YEARLY_BILL_MAX_MEDIAN_GAP_DAYS,
  YEARLY_BILL_MIN_MEDIAN_GAP_DAYS,
  YEARLY_BILL_MIN_PERIODIC_OCCURRENCES,
  YEARLY_BILL_WINDOW_DAYS,
  type YearlyBillGroup,
  type YearlyBillInputRow,
} from "@/lib/utilities/yearly-bills";
import {
  diffDateStrings,
  formatInstantInTimeZone,
  instantToDateStringInTimeZone,
  zonedTodayLocalNoon,
} from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";

const ROW_LIMIT = 5000;
const MAX_ROWS = 20;

function sortCurrencies(currencies: string[]): string[] {
  return [...currencies].sort((a, b) => {
    if (a === "IDR") return -1;
    if (b === "IDR") return 1;
    return a.localeCompare(b);
  });
}

/** Project ledger rows into the pure helper's input shape. */
function toBillRows(
  rows: UtilityAnalysisTransaction[],
  timeZone: string,
): YearlyBillInputRow[] {
  const out: YearlyBillInputRow[] = [];
  for (const tx of rows) {
    if (tx.type !== "expense") continue;
    const amount = Number(tx.amount);
    if (!Number.isFinite(amount) || !(amount > 0)) continue;
    const dateKey = instantToDateStringInTimeZone(tx.transaction_date, timeZone);
    if (!dateKey) continue;
    out.push({
      dateKey,
      amount,
      currency: tx.currency || "IDR",
      merchant: getCleanDescription(tx.description).trim() || "-",
      category: tx.category?.name?.trim() || "-",
    });
  }
  return out;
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
      // Multi-year history: a yearly cycle is only claimed when occurrences
      // span >= 2 years, which a single 366-day window can never show.
      const startDate = format(subDays(now, YEARLY_BILL_HISTORY_DAYS), "yyyy-MM-dd");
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
        ...new Set(
          detectYearlyBillGroups(toBillRows(fetched, timeZone)).map(
            (c) => c.currency,
          ),
        ),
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
    () => (rows ? detectYearlyBillGroups(toBillRows(rows, timeZone)) : []),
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
        .sort((a, b) => {
          // Proven bills first (soonest projected date), then recurring
          // merchants by most recent payment.
          if (a.periodic !== b.periodic) return a.periodic ? -1 : 1;
          if (a.periodic && b.periodic) {
            return (a.nextDateKey ?? "").localeCompare(b.nextDateKey ?? "");
          }
          return b.lastDateKey.localeCompare(a.lastDateKey);
        }),
    [candidates, effectiveCurrency],
  );

  const displayed = currencyCandidates.slice(0, MAX_ROWS);

  // Only proven periodic bills feed the sinking-fund totals: a recurring
  // merchant has no annualized amount or set-aside by design. Sum every
  // candidate for the currency, not only the sliced rows shown.
  const periodicCandidates = currencyCandidates.filter((c) => c.periodic);
  const totalSetAside = periodicCandidates.reduce(
    (sum, candidate) => sum + (candidate.setAsidePerMonth ?? 0),
    0,
  );
  const totalAnnualized = periodicCandidates.reduce(
    (sum, candidate) => sum + (candidate.annualized ?? 0),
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
    .replace("{historyDays}", String(YEARLY_BILL_HISTORY_DAYS))
    .replace("{windowDays}", String(YEARLY_BILL_WINDOW_DAYS))
    .replace("{minOccurrences}", String(YEARLY_BILL_MIN_PERIODIC_OCCURRENCES))
    .replace("{minGap}", String(YEARLY_BILL_MIN_MEDIAN_GAP_DAYS))
    .replace("{maxGap}", String(YEARLY_BILL_MAX_MEDIAN_GAP_DAYS));

  const urgencyBadge = (candidate: YearlyBillGroup) => {
    if (!candidate.periodic || !candidate.nextDateKey) {
      return {
        label: t.utilities.yearlyBillsRecurringMerchant,
        className: "border-border bg-surface-subtle text-foreground-secondary",
      };
    }
    const daysUntil = diffDateStrings(todayKey, candidate.nextDateKey);
    if (daysUntil < 0) {
      // The next date is a projection, not a due date: a past projection
      // only means no newer payment is recorded, never that a bill was missed.
      return {
        label: t.utilities.yearlyBillsNotRecorded,
        className: "border-border bg-surface-subtle text-foreground-secondary",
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
              description={t.utilities.yearlyBillsNoExpenses.replace(
                "{historyDays}",
                String(YEARLY_BILL_HISTORY_DAYS),
              )}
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
              {periodicCandidates.length > 0 ? (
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
              ) : (
                <p className="text-[11px] text-foreground-secondary break-words">
                  {t.utilities.yearlyBillsRecurringOnly}
                </p>
              )}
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
                      {candidate.nextDateKey ? (
                        <span className="text-[11px] text-foreground-secondary break-words">
                          {t.utilities.yearlyBillsNext.replace(
                            "{date}",
                            formatDateKey(candidate.nextDateKey),
                          )}
                        </span>
                      ) : null}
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
                      {candidate.annualized !== null ? (
                        <span className="text-[11px] text-foreground-secondary break-words">
                          {t.utilities.yearlyBillsAnnualized}:{" "}
                          {fmt(candidate.annualized)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  {candidate.setAsidePerMonth !== null ? (
                    <div className="flex flex-col items-start gap-0.5 min-w-0 text-left break-words sm:items-end sm:text-right sm:shrink-0">
                      <p className="text-sm font-extrabold font-mono tnum text-foreground break-words [overflow-wrap:anywhere]">
                        {formatMoney(candidate.setAsidePerMonth, candidate.currency)}
                      </p>
                      <p className="text-[11px] text-foreground-secondary break-words">
                        {t.utilities.yearlyBillsSetAsidePerMonth}
                      </p>
                    </div>
                  ) : null}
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
