"use client";

import { useState } from "react";
import { format, parseISO, subDays } from "date-fns";
import { id as idLocale, enUS } from "date-fns/locale";
import { ToolSection, ToolShell, useUtilityMoney } from "@/components/utilities/tool-ui";
import { Button } from "@/components/ui/button";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import { useLanguage } from "@/lib/i18n/language-context";
import { medianOf } from "@/lib/utilities/tool-math";
import { getCleanDescription } from "@/lib/utils/description";
import { roundMoney } from "@/lib/utils/currency";

const WINDOW_DAYS = 180;
const ROW_LIMIT = 5000;
const MAX_DUPLICATE_GROUPS = 20;
const MAX_ANOMALIES = 10;
const ANOMALY_RATIO_THRESHOLD = 2;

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

interface DuplicateGroup {
  date: string;
  merchant: string;
  categoryName: string;
  currency: string;
  amountEach: number;
  count: number;
  total: number;
}

interface Anomaly {
  category: string;
  currency: string;
  currentTotal: number;
  ratio: number;
}

export function DuplicateDetectorView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const [loading, setLoading] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [scannedCount, setScannedCount] = useState(0);
  const [duplicates, setDuplicates] = useState<DuplicateGroup[]>([]);
  const [anomalies, setAnomalies] = useState<Anomaly[]>([]);

  const dateLocale = language === "id" ? idLocale : enUS;

  const analyze = async () => {
    if (loading) return;
    setLoading(true);
    try {
      const now = new Date();
      const todayKey = format(now, "yyyy-MM-dd");
      const startDate = format(subDays(now, WINDOW_DAYS), "yyyy-MM-dd");
      const rows = await getUtilityAnalysisTransactions({
        startDate,
        endDate: todayKey,
        types: ["expense"],
        limit: ROW_LIMIT,
      });
      setScannedCount(rows.length);

      interface DupAccumulator {
        date: string;
        currency: string;
        amountEach: number;
        merchants: string[];
        categoryName: string;
        count: number;
      }
      const dupGroups = new Map<string, DupAccumulator>();

      // category|currency -> yyyy-MM -> total
      const monthlyTotals = new Map<string, Map<string, number>>();

      for (const tx of rows) {
        const localDate = localDateOf(tx);
        if (!localDate) continue;
        const currency = tx.currency || "IDR";
        const amount = Number.isFinite(tx.amount) ? tx.amount : 0;
        const cleaned = getCleanDescription(tx.description);
        const merchantKey = normalizeKey(cleaned);

        if (merchantKey) {
          const rounded = roundMoney(amount, currency);
          const key = `${localDate} | ${rounded} | ${currency} | ${merchantKey}`;
          let group = dupGroups.get(key);
          if (!group) {
            group = {
              date: localDate,
              currency,
              amountEach: rounded,
              merchants: [],
              categoryName: tx.category?.name ?? "-",
              count: 0,
            };
            dupGroups.set(key, group);
          }
          group.merchants.push(cleaned);
          group.count += 1;
        }

        const categoryName = tx.category?.name ?? "-";
        const monthKey = `${categoryName}|${currency}`;
        let byMonth = monthlyTotals.get(monthKey);
        if (!byMonth) {
          byMonth = new Map<string, number>();
          monthlyTotals.set(monthKey, byMonth);
        }
        const month = localDate.slice(0, 7);
        byMonth.set(month, (byMonth.get(month) ?? 0) + amount);
      }

      const duplicateResults: DuplicateGroup[] = [];
      for (const group of dupGroups.values()) {
        if (group.count < 2) continue;
        duplicateResults.push({
          date: group.date,
          merchant: mostFrequent(group.merchants),
          categoryName: group.categoryName,
          currency: group.currency,
          amountEach: group.amountEach,
          count: group.count,
          total: roundMoney(group.amountEach * group.count, group.currency),
        });
      }
      duplicateResults.sort((a, b) =>
        a.date === b.date
          ? a.merchant.localeCompare(b.merchant)
          : b.date.localeCompare(a.date),
      );

      const anomalyResults: Anomaly[] = [];
      for (const [monthKey, byMonth] of monthlyTotals) {
        const months = [...byMonth.keys()].sort();
        if (months.length < 3) continue;
        const latestMonth = months[months.length - 1];
        const currentTotal = byMonth.get(latestMonth) ?? 0;
        const previousTotals = months
          .slice(0, -1)
          .map((m) => byMonth.get(m) ?? 0)
          .filter((v) => Number.isFinite(v) && v > 0);
        if (previousTotals.length < 2) continue;
        const median = medianOf(previousTotals);
        if (!Number.isFinite(median) || median <= 0) continue;
        const ratio = currentTotal / median;
        if (!Number.isFinite(ratio) || ratio < ANOMALY_RATIO_THRESHOLD) {
          continue;
        }
        const separatorIndex = monthKey.lastIndexOf("|");
        anomalyResults.push({
          category: monthKey.slice(0, separatorIndex),
          currency: monthKey.slice(separatorIndex + 1),
          currentTotal,
          ratio,
        });
      }
      anomalyResults.sort((a, b) =>
        b.ratio === a.ratio
          ? a.category.localeCompare(b.category)
          : b.ratio - a.ratio,
      );

      setDuplicates(duplicateResults.slice(0, MAX_DUPLICATE_GROUPS));
      setAnomalies(anomalyResults.slice(0, MAX_ANOMALIES));
      setAnalyzed(true);
    } catch {
      setDuplicates([]);
      setAnomalies([]);
      setAnalyzed(true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <ToolShell
      title={t.utilities.duplicateDetectorTitle}
      description={t.utilities.duplicateDetectorDesc}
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

      <ToolSection title={t.utilities.duplicateDetectorDuplicates}>
        {duplicates.length === 0 ? (
          <p className="text-xs text-foreground-secondary">
            {analyzed ? t.utilities.toolNoCandidateYet : t.utilities.analyzeNow}
          </p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {duplicates.map((group) => (
              <li
                key={`${group.date}|${group.currency}|${group.amountEach}|${group.merchant}`}
                className="glass-soft rounded-xl px-3.5 py-3 flex items-start justify-between gap-3 min-w-0"
              >
                <div className="flex flex-col gap-0.5 min-w-0">
                  <p className="text-sm font-bold text-foreground truncate">
                    {group.merchant}
                  </p>
                  <p className="text-[11px] text-foreground-secondary">
                    {format(parseISO(group.date), "d MMM yyyy", {
                      locale: dateLocale,
                    })}{" "}
                    · {group.categoryName}
                  </p>
                  <p className="text-[11px] text-foreground-secondary">
                    {t.utilities.duplicateDetectorEach.replace(
                      "{amount}",
                      formatMoney(group.amountEach, group.currency),
                    )}{" "}
                    ·{" "}
                    {t.utilities.duplicateDetectorCount.replace(
                      "{count}",
                      String(group.count),
                    )}
                  </p>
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
        )}
      </ToolSection>

      <ToolSection title={t.utilities.duplicateDetectorAnomalies}>
        {anomalies.length === 0 ? (
          <p className="text-xs text-foreground-secondary">
            {analyzed ? t.utilities.toolNoCandidateYet : t.utilities.analyzeNow}
          </p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {anomalies.map((anomaly) => (
              <li
                key={`${anomaly.category}|${anomaly.currency}`}
                className="glass-soft rounded-xl px-3.5 py-3 flex items-start justify-between gap-3 min-w-0"
              >
                <div className="flex flex-col gap-0.5 min-w-0">
                  <p className="text-sm font-bold text-foreground truncate">
                    {anomaly.category}
                  </p>
                  <p className="text-[11px] text-foreground-secondary">
                    {t.utilities.duplicateDetectorVsMedian.replace(
                      "{times}",
                      anomaly.ratio.toFixed(1),
                    )}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-0.5 shrink-0">
                  <p className="text-sm font-extrabold font-mono tnum text-foreground">
                    {formatMoney(anomaly.currentTotal, anomaly.currency)}
                  </p>
                  <p className="text-[11px] text-foreground-secondary">
                    {anomaly.currency}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </ToolSection>
    </ToolShell>
  );
}
