"use client";

import { useMemo, useState } from "react";
import { format, subDays } from "date-fns";
import {
  CurrencySelect,
  FieldLabel,
  MetricTile,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import { useLanguage } from "@/lib/i18n/language-context";
import { roundMoney } from "@/lib/utils/currency";

const WINDOW_DAYS = 90;
const MONTHS_IN_WINDOW = 3;
const ROW_LIMIT = 5000;
const MAX_TOP_CATEGORIES = 8;
const DEFAULT_CUT_PERCENT = 20;

interface CategoryGroup {
  key: string;
  categoryId: string | null;
  name: string;
  currency: string;
  total90d: number;
}

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

/** Currencies present in the data, IDR first, then alphabetical. */
function orderCurrencies(currencies: string[]): string[] {
  return [...currencies].sort((a, b) => {
    if (a === "IDR") return -1;
    if (b === "IDR") return 1;
    return a.localeCompare(b);
  });
}

function pickDefaultCurrency(currencies: string[]): string {
  return currencies.includes("IDR") ? "IDR" : (currencies[0] ?? "IDR");
}

/** Average monthly spend for a group: 90-day total over 3 months. */
function avgMonthlyOf(group: CategoryGroup): number {
  return finiteOrZero(group.total90d / MONTHS_IN_WINDOW);
}

function sortByAvgDesc(groups: CategoryGroup[]): CategoryGroup[] {
  return [...groups].sort((a, b) => {
    const diff = avgMonthlyOf(b) - avgMonthlyOf(a);
    if (diff !== 0) return diff;
    return a.name.localeCompare(b.name);
  });
}

export function SpendingCutSimulatorView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const [loading, setLoading] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [scannedCount, setScannedCount] = useState(0);
  const [groups, setGroups] = useState<CategoryGroup[]>([]);
  const [selectedCurrency, setSelectedCurrency] = useState("IDR");
  const [selectedCategoryKey, setSelectedCategoryKey] = useState<string | null>(
    null,
  );
  const [cut, setCut] = useState(DEFAULT_CUT_PERCENT);

  const money = (value: number, currency: string) =>
    formatMoney(roundMoney(finiteOrZero(value), currency), currency);

  const analyze = async () => {
    if (loading) return;
    setLoading(true);
    try {
      const now = new Date();
      const startDate = format(subDays(now, WINDOW_DAYS), "yyyy-MM-dd");
      const endDate = format(now, "yyyy-MM-dd");
      const rows: UtilityAnalysisTransaction[] =
        await getUtilityAnalysisTransactions({
          startDate,
          endDate,
          types: ["expense"],
          limit: ROW_LIMIT,
        });
      setScannedCount(rows.length);

      const groupMap = new Map<string, CategoryGroup>();
      for (const tx of rows) {
        const amount = Number(tx.amount);
        if (!Number.isFinite(amount)) continue;
        const currency = tx.currency || "IDR";
        const name = tx.category?.name?.trim() || "-";
        const categoryId = tx.category_id ?? null;
        const key = JSON.stringify([currency, categoryId, name]);
        let group = groupMap.get(key);
        if (!group) {
          group = { key, categoryId, name, currency, total90d: 0 };
          groupMap.set(key, group);
        }
        group.total90d += amount;
      }

      const nextGroups = [...groupMap.values()].filter(
        (group) => finiteOrZero(group.total90d) > 0,
      );
      const currenciesPresent = orderCurrencies([
        ...new Set(nextGroups.map((group) => group.currency)),
      ]);
      const defaultCurrency = pickDefaultCurrency(currenciesPresent);
      const defaultGroups = sortByAvgDesc(
        nextGroups.filter((group) => group.currency === defaultCurrency),
      );

      setGroups(nextGroups);
      setSelectedCurrency(defaultCurrency);
      setSelectedCategoryKey(defaultGroups[0]?.key ?? null);
      setAnalyzed(true);
    } catch {
      setGroups([]);
      setScannedCount(0);
      setSelectedCategoryKey(null);
      setAnalyzed(true);
    } finally {
      setLoading(false);
    }
  };

  const currencies = useMemo(
    () => orderCurrencies([...new Set(groups.map((group) => group.currency))]),
    [groups],
  );

  const effectiveCurrency =
    currencies.length > 0 && !currencies.includes(selectedCurrency)
      ? (currencies[0] ?? "IDR")
      : selectedCurrency;

  const groupsForCurrency = useMemo(
    () =>
      sortByAvgDesc(
        groups.filter((group) => group.currency === effectiveCurrency),
      ),
    [groups, effectiveCurrency],
  );

  const selectedGroup =
    groupsForCurrency.find((group) => group.key === selectedCategoryKey) ??
    groupsForCurrency[0] ??
    null;

  const topGroups = groupsForCurrency.slice(0, MAX_TOP_CATEGORIES);

  const safeCut = Number.isFinite(cut)
    ? Math.min(90, Math.max(0, cut))
    : 0;
  const cutFraction = safeCut / 100;
  const cutLabel = t.utilities.spendingCutSimulatorCut.replace(
    "{percent}",
    String(safeCut),
  );

  const avgMonthly = selectedGroup
    ? roundMoney(avgMonthlyOf(selectedGroup), selectedGroup.currency)
    : 0;
  const monthlySaving = selectedGroup
    ? roundMoney(avgMonthly * cutFraction, selectedGroup.currency)
    : 0;
  const yearlySaving = selectedGroup
    ? roundMoney(monthlySaving * 12, selectedGroup.currency)
    : 0;
  const remainingMonthly = selectedGroup
    ? roundMoney(avgMonthly * (1 - cutFraction), selectedGroup.currency)
    : 0;

  const categoryOptions = groupsForCurrency.map((group) => ({
    value: group.key,
    label: `${group.name} — ${money(avgMonthlyOf(group), group.currency)}`,
  }));

  return (
    <ToolShell
      title={t.utilities.spendingCutSimulatorTitle}
      description={t.utilities.spendingCutSimulatorDesc}
    >
      <ToolSection>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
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
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {[1, 2].map((i) => (
              <div key={i} className="flex flex-col gap-1.5 min-w-0">
                <Skeleton className="h-2.5 w-20 max-w-full rounded-full" />
                <Skeleton className="h-10 w-full rounded-lg" />
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-1.5">
            <Skeleton className="h-2.5 w-32 max-w-full rounded-full" />
            <Skeleton className="h-2 w-full rounded-full" />
            <div className="flex items-center justify-between">
              <Skeleton className="h-2.5 w-8 rounded-full" />
              <Skeleton className="h-2.5 w-8 rounded-full" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="glass-soft rounded-xl p-3.5 min-w-0">
                <div className="flex flex-col gap-1.5">
                  <Skeleton className="h-2.5 w-20 max-w-full rounded-full" />
                  <Skeleton className="h-4 w-24 max-w-full rounded-full" />
                  {i === 1 || i === 2 || i === 4 ? (
                    <Skeleton className="h-2.5 w-16 max-w-full rounded-full" />
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </ToolSection>
      ) : !analyzed ? (
        <ToolSection title={t.utilities.toolResultLabel}>
          <EmptyState
            title={t.utilities.toolResultLabel}
            description={t.utilities.toolNoCandidateYet}
          />
        </ToolSection>
      ) : null}

      {analyzed && groups.length === 0 ? (
        <ToolSection title={t.utilities.toolResultLabel}>
          <EmptyState
            title={t.utilities.toolResultLabel}
            description={t.utilities.needNoData}
          />
        </ToolSection>
      ) : null}

      {analyzed && groups.length > 0 && selectedGroup ? (
        <>
          <ToolSection title={t.utilities.toolResultLabel}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <CurrencySelect
                label={t.utilities.toolCurrencyLabel}
                value={effectiveCurrency}
                onChange={setSelectedCurrency}
                options={currencies}
              />
              <ToolSelect
                label={t.utilities.categoriesLabel}
                value={selectedGroup.key}
                onChange={setSelectedCategoryKey}
                options={categoryOptions}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <FieldLabel>{cutLabel}</FieldLabel>
              <Slider
                min={0}
                max={90}
                step={5}
                value={[safeCut]}
                onValueChange={([next]) => {
                  setCut(
                    Number.isFinite(next)
                      ? Math.min(90, Math.max(0, next))
                      : 0,
                  );
                }}
                aria-label={cutLabel}
                className="w-full"
              />
              <div className="flex items-center justify-between text-[11px] text-foreground-secondary">
                <span>0%</span>
                <span>90%</span>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              <MetricTile
                label={t.utilities.spendingCutSimulatorAvgMonthly}
                value={money(avgMonthly, selectedGroup.currency)}
                sublabel={t.utilities.toolMonthlyLabel}
              />
              <MetricTile
                label={t.utilities.spendingCutSimulatorMonthlySaving}
                value={money(monthlySaving, selectedGroup.currency)}
                sublabel={cutLabel}
              />
              <MetricTile
                label={t.utilities.spendingCutSimulatorYearlySaving}
                value={money(yearlySaving, selectedGroup.currency)}
              />
              <MetricTile
                label={t.utilities.spendingCutSimulatorRemainingMonthly}
                value={money(remainingMonthly, selectedGroup.currency)}
                sublabel={t.utilities.toolMonthlyLabel}
              />
            </div>
          </ToolSection>

          <ToolSection title={t.utilities.spendingCutSimulatorTopCategories}>
            <ul className="flex flex-col gap-2.5">
              {topGroups.map((group) => {
                const groupAvg = roundMoney(
                  avgMonthlyOf(group),
                  group.currency,
                );
                const groupMonthlySaving = roundMoney(
                  groupAvg * cutFraction,
                  group.currency,
                );
                const isSelected = group.key === selectedGroup.key;
                return (
                  <li
                    key={group.key}
                    className={`glass-soft rounded-xl px-3.5 py-3 flex items-start justify-between gap-3 min-w-0 border ${
                      isSelected
                        ? "border-border-strong"
                        : "border-transparent"
                    }`}
                  >
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <p className="text-sm font-bold text-foreground truncate">
                        {group.name}
                      </p>
                      <p className="text-[11px] text-foreground-secondary">
                        {t.utilities.toolMonthlyLabel}:{" "}
                        {money(groupAvg, group.currency)}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-0.5 shrink-0">
                      <p className="text-sm font-extrabold font-mono tnum text-foreground">
                        {money(groupMonthlySaving, group.currency)}
                      </p>
                      <p className="text-[11px] text-foreground-secondary">
                        {t.utilities.spendingCutSimulatorMonthlySaving}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </ToolSection>
        </>
      ) : null}
    </ToolShell>
  );
}
