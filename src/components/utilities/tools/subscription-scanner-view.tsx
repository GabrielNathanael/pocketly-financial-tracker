"use client";

import { useState } from "react";
import { differenceInCalendarDays, format, parseISO, subDays } from "date-fns";
import { id as idLocale, enUS } from "date-fns/locale";
import {
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import { getRecurringForDueCenter } from "@/actions/recurring";
import { useLanguage } from "@/lib/i18n/language-context";
import { medianOf } from "@/lib/utilities/tool-math";
import { getCleanDescription } from "@/lib/utils/description";

const WINDOW_DAYS = 365;
const ROW_LIMIT = 5000;
const MAX_ITEMS = 20;
const MIN_GAP_DAYS = 15;
const MAX_GAP_DAYS = 50;
const MAX_AMOUNT_RATIO = 1.25;

function localDateOf(tx: UtilityAnalysisTransaction): string {
  const parsed = parseISO(tx.transaction_date);
  return Number.isNaN(parsed.getTime()) ? "" : format(parsed, "yyyy-MM-dd");
}

function normalizeKey(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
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

interface Candidate {
  merchant: string;
  currency: string;
  monthly: number;
  perYear: number;
  lastDate: string;
  count: number;
}

export function SubscriptionScannerView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const [loading, setLoading] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [scannedCount, setScannedCount] = useState(0);
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);

  const dateLocale = language === "id" ? idLocale : enUS;

  const analyze = async () => {
    if (loading) return;
    setLoading(true);
    try {
      const now = new Date();
      const todayKey = format(now, "yyyy-MM-dd");
      const startDate = format(subDays(now, WINDOW_DAYS), "yyyy-MM-dd");
      const [rows, recurringItems] = await Promise.all([
        getUtilityAnalysisTransactions({
          startDate,
          endDate: todayKey,
          types: ["expense"],
          limit: ROW_LIMIT,
        }),
        getRecurringForDueCenter(),
      ]);
      setScannedCount(rows.length);

      const suppressedNames = new Set<string>();
      for (const item of recurringItems) {
        if (!item.is_active || item.type !== "expense") continue;
        const key = normalizeKey(item.name ?? "");
        if (key) suppressedNames.add(key);
      }

      interface Group {
        currency: string;
        merchantKey: string;
        merchants: string[];
        dates: Set<string>;
        amounts: number[];
        lastDate: string;
        count: number;
      }
      const groups = new Map<string, Group>();

      for (const tx of rows) {
        const localDate = localDateOf(tx);
        if (!localDate) continue;
        const cleaned = getCleanDescription(tx.description);
        const merchantKey = normalizeKey(cleaned);
        if (merchantKey.length < 3) continue;
        const currency = tx.currency || "IDR";
        const key = `${currency}|${merchantKey}`;
        let group = groups.get(key);
        if (!group) {
          group = {
            currency,
            merchantKey,
            merchants: [],
            dates: new Set<string>(),
            amounts: [],
            lastDate: localDate,
            count: 0,
          };
          groups.set(key, group);
        }
        group.merchants.push(cleaned);
        group.dates.add(localDate);
        if (localDate > group.lastDate) group.lastDate = localDate;
        group.count += 1;
        if (Number.isFinite(tx.amount)) group.amounts.push(tx.amount);
      }

      const results: Candidate[] = [];

      for (const group of groups.values()) {
        if (group.count < 3 || group.dates.size < 3) continue;
        if (suppressedNames.has(group.merchantKey)) continue;

        const uniqueDates = [...group.dates].sort();
        const gaps: number[] = [];
        for (let i = 1; i < uniqueDates.length; i += 1) {
          const gap = differenceInCalendarDays(
            parseISO(uniqueDates[i]),
            parseISO(uniqueDates[i - 1]),
          );
          if (Number.isFinite(gap) && gap > 0) gaps.push(gap);
        }
        if (gaps.length === 0) continue;
        const medianGap = medianOf(gaps);
        if (
          !Number.isFinite(medianGap) ||
          medianGap < MIN_GAP_DAYS ||
          medianGap > MAX_GAP_DAYS
        ) {
          continue;
        }

        const positiveAmounts = group.amounts.filter((v) => v > 0);
        if (positiveAmounts.length === 0) continue;
        const monthly = medianOf(positiveAmounts);
        if (!Number.isFinite(monthly) || monthly <= 0) continue;
        const minAmount = Math.min(...positiveAmounts);
        const maxAmount = Math.max(...positiveAmounts);
        if (!(minAmount > 0) || maxAmount / minAmount > MAX_AMOUNT_RATIO) {
          continue;
        }

        results.push({
          merchant: mostFrequent(group.merchants),
          currency: group.currency,
          monthly,
          // Annualise by actual cadence, not a flat ×12.
          perYear: monthly * (365 / medianGap),
          lastDate: group.lastDate,
          count: group.count,
        });
      }

      // Rank within each currency — pooled numeric ranking across currencies
      // would let the largest-denomination currency fill every slot.
      const byCurrency = new Map<string, Candidate[]>();
      for (const candidate of results) {
        const list = byCurrency.get(candidate.currency) ?? [];
        list.push(candidate);
        byCurrency.set(candidate.currency, list);
      }
      const ranked: Candidate[] = [];
      for (const currency of [...byCurrency.keys()].sort()) {
        const list = byCurrency.get(currency) ?? [];
        list.sort((a, b) =>
          b.perYear === a.perYear
            ? a.merchant.localeCompare(b.merchant)
            : b.perYear - a.perYear,
        );
        ranked.push(...list.slice(0, MAX_ITEMS));
      }
      setCandidates(ranked);
      setAnalyzed(true);
    } catch {
      setCandidates([]);
      setAnalyzed(true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <ToolShell
      title={t.utilities.subscriptionScannerTitle}
      description={t.utilities.subscriptionScannerDesc}
    >
      <ToolSection>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            onClick={analyze}
            isLoading={loading}
            disabled={loading}
            aria-label={t.utilities.analyzeNow}
          >
            {loading ? t.utilities.analyzing : t.utilities.analyzeNow}
          </Button>
          {analyzed && !loading ? (
            <div className="flex flex-col gap-0.5 min-w-0">
              <p className="text-[11px] text-foreground-secondary">
                {t.utilities.toolScannedCount.replace(
                  "{count}",
                  String(scannedCount),
                )}
              </p>
              {scannedCount >= ROW_LIMIT ? (
                <p className="text-[11px] font-semibold text-foreground-secondary">
                  {t.utilities.toolTruncatedWarning}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </ToolSection>

      {!analyzed ? (
        <ToolSection>
          <p className="text-xs text-foreground-secondary">
            {t.utilities.toolNoCandidateYet}
          </p>
        </ToolSection>
      ) : null}

      {analyzed && candidates && candidates.length > 0 ? (
        <ToolSection>
          <ul className="flex flex-col gap-2.5">
            {candidates.map((candidate) => {
              const perYearLabel = `${formatMoney(candidate.perYear, candidate.currency)} ${t.utilities.subscriptionScannerPerYear}`;
              const lastLabel = t.utilities.subscriptionScannerLast.replace(
                "{date}",
                format(parseISO(candidate.lastDate), "d MMM yyyy", {
                  locale: dateLocale,
                }),
              );
              return (
                <li
                  key={`${candidate.currency}|${candidate.merchant}`}
                  className="glass-soft rounded-xl px-3.5 py-3 flex items-start justify-between gap-3 min-w-0"
                >
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <p className="text-sm font-bold text-foreground truncate">
                      {candidate.merchant}
                    </p>
                    <p className="text-[11px] text-foreground-secondary">
                      {t.utilities.toolMonthlyLabel}:{" "}
                      {formatMoney(candidate.monthly, candidate.currency)}
                    </p>
                    <p className="text-[11px] text-foreground-secondary">
                      {lastLabel} ·{" "}
                      {t.utilities.purchasesCount.replace(
                        "{count}",
                        String(candidate.count),
                      )}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-0.5 shrink-0">
                    <p className="text-sm font-extrabold font-mono tnum text-foreground">
                      {perYearLabel}
                    </p>
                    <p className="text-[11px] text-foreground-secondary">
                      {candidate.currency}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </ToolSection>
      ) : null}

      {analyzed && candidates && candidates.length === 0 ? (
        <EmptyState
          title={t.utilities.toolNoCandidateYet}
          description={t.utilities.subscriptionScannerDesc}
        />
      ) : null}
    </ToolShell>
  );
}
