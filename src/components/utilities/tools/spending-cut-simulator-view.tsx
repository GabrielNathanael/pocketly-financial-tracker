"use client";

import { useMemo, useState } from "react";
import { format, subDays } from "date-fns";
import {
  CurrencySelect,
  FieldLabel,
  InfoPopover,
  MetricTile,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { usePersistentState } from "../use-persistent-state";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Mascot } from "@/components/ui/mascot";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import { useLanguage } from "@/lib/i18n/language-context";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import {
  formatInstantInTimeZone,
  zonedTodayLocalNoon,
} from "@/lib/utils/date";
import { roundMoney } from "@/lib/utils/currency";

const WINDOW_DAYS = 90;
const MONTHS_IN_WINDOW = 3;
const ROW_LIMIT = 5000;
const MAX_TOP_CATEGORIES = 8;
const DEFAULT_CUT_PERCENT = 20;

// CurrencySelect/ToolSelect triggers clip text to one line in the shared
// select primitives; override locally (structural selectors) so long
// category labels, which embed money amounts, wrap fully. Portal dropdown
// lists live outside this subtree and keep the shared behavior.
const SELECT_TEXT_WRAP_CLASS =
  "[&>div>button]:overflow-visible [&>div>button>div]:overflow-visible [&>div>button>div]:whitespace-normal [&>div>button>div]:break-words [&>div>button>div>span]:overflow-visible [&>div>button>div>span]:whitespace-normal [&>div>button>div>span]:break-words [&>button]:overflow-visible [&_[role=combobox]]:overflow-visible [&_[role=combobox]>span]:overflow-visible [&_[role=combobox]>span]:whitespace-normal [&_[role=combobox]>span]:break-words";

interface CategoryGroup {
  key: string;
  categoryId: string | null;
  name: string;
  currency: string;
  total90d: number;
}

interface SpendingCutPrefs {
  cut: number;
  currency: string;
  categoryKey: string | null;
  categoryId: string | null;
}

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function clampCutPercent(value: number): number {
  return Number.isFinite(value) ? Math.min(90, Math.max(0, value)) : 0;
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
  const { t, language } = useLanguage();
  const timeZone = useTimeZone();
  const formatMoney = useUtilityMoney();
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [analyzedAt, setAnalyzedAt] = useState<Date | null>(null);
  const [scannedCount, setScannedCount] = useState(0);
  const [groups, setGroups] = useState<CategoryGroup[]>([]);
  const [selectedCurrency, setSelectedCurrency] = useState("IDR");
  const [selectedCategoryKey, setSelectedCategoryKey] = useState<string | null>(
    null,
  );
  const [cut, setCut] = useState(DEFAULT_CUT_PERCENT);
  const [prefs, setPrefs, resetPrefs] = usePersistentState<SpendingCutPrefs>(
    "spending-cut-prefs",
    { cut: 20, currency: "IDR", categoryKey: null, categoryId: null },
  );
  const [prefsApplied, setPrefsApplied] = useState(false);

  const money = (value: number, currency: string) =>
    formatMoney(roundMoney(finiteOrZero(value), currency), currency);

  const analyze = async () => {
    if (loading) return;
    setLoading(true);
    setLoadFailed(false);
    try {
      const today = zonedTodayLocalNoon(timeZone);
      const startDate = format(subDays(today, WINDOW_DAYS - 1), "yyyy-MM-dd");
      const endDate = format(today, "yyyy-MM-dd");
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

      // Restore the saved preference when it still exists in the fresh data;
      // fall back to the previous IDR-first/top defaults otherwise. This
      // keeps a manual selection intact across re-analyzes.
      const prefSnapshot = prefs;
      const prefCurrencyMatched = currenciesPresent.includes(
        prefSnapshot.currency,
      );
      const chosenCurrency = prefCurrencyMatched
        ? prefSnapshot.currency
        : defaultCurrency;
      const groupsInCurrency = sortByAvgDesc(
        nextGroups.filter((group) => group.currency === chosenCurrency),
      );
      const matchedByCategoryId =
        prefSnapshot.categoryId !== null
          ? groupsInCurrency.find(
              (group) => group.categoryId === prefSnapshot.categoryId,
            )
          : undefined;
      const matchedByCategoryKey = prefSnapshot.categoryKey
        ? groupsInCurrency.find((group) => group.key === prefSnapshot.categoryKey)
        : undefined;
      const chosenGroup =
        matchedByCategoryId ?? matchedByCategoryKey ?? groupsInCurrency[0] ?? null;
      const hasCategoryPref =
        prefSnapshot.categoryId !== null || prefSnapshot.categoryKey !== null;

      setGroups(nextGroups);
      setSelectedCurrency(chosenCurrency);
      setSelectedCategoryKey(chosenGroup?.key ?? null);
      setCut(clampCutPercent(prefSnapshot.cut));
      setPrefsApplied(
        hasCategoryPref &&
          (matchedByCategoryId !== undefined ||
            matchedByCategoryKey !== undefined ||
            prefCurrencyMatched),
      );
      setAnalyzed(true);
      setAnalyzedAt(new Date());
    } catch {
      setLoadFailed(true);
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

  const safeCut = clampCutPercent(cut);
  const cutFraction = safeCut / 100;
  const cutLabel = t.utilities.spendingCutSimulatorCut.replace(
    "{percent}",
    String(safeCut),
  );

  const handleCurrencyChange = (value: string) => {
    setSelectedCurrency(value);
    const nextGroups = sortByAvgDesc(
      groups.filter((group) => group.currency === value),
    );
    const preservedById =
      selectedGroup && selectedGroup.categoryId !== null
        ? nextGroups.find(
            (group) => group.categoryId === selectedGroup.categoryId,
          )
        : undefined;
    const preservedGroup =
      preservedById ??
      (selectedGroup
        ? nextGroups.find((group) => group.key === selectedGroup.key)
        : undefined) ??
      nextGroups[0] ??
      null;
    setSelectedCategoryKey(preservedGroup?.key ?? null);
    setPrefs({
      cut: safeCut,
      currency: value,
      categoryKey: preservedGroup?.key ?? null,
      categoryId: preservedGroup?.categoryId ?? null,
    });
  };

  const handleCategorySelect = (group: CategoryGroup) => {
    setSelectedCategoryKey(group.key);
    setPrefs({
      cut: safeCut,
      currency: group.currency,
      categoryKey: group.key,
      categoryId: group.categoryId,
    });
  };

  const handleCategoryKeyChange = (key: string) => {
    const group = groupsForCurrency.find((item) => item.key === key);
    if (group) handleCategorySelect(group);
  };

  const handleCutChange = (next: number) => {
    const clamped = clampCutPercent(next);
    setCut(clamped);
    setPrefs({
      cut: clamped,
      currency: effectiveCurrency,
      categoryKey: selectedGroup?.key ?? selectedCategoryKey,
      categoryId: selectedGroup?.categoryId ?? null,
    });
  };

  const handleResetPrefs = () => {
    resetPrefs();
    setPrefsApplied(false);
    setCut(DEFAULT_CUT_PERCENT);
    const presentCurrencies = orderCurrencies([
      ...new Set(groups.map((group) => group.currency)),
    ]);
    const defaultCurrency = pickDefaultCurrency(presentCurrencies);
    setSelectedCurrency(defaultCurrency);
    const defaultGroups = sortByAvgDesc(
      groups.filter((group) => group.currency === defaultCurrency),
    );
    setSelectedCategoryKey(defaultGroups[0]?.key ?? null);
  };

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

  const maxAvgMonthly = groupsForCurrency.reduce(
    (max, group) => Math.max(max, avgMonthlyOf(group)),
    0,
  );

  const categoryOptions = groupsForCurrency.map((group) => ({
    value: group.key,
    label: `${group.name} — ${money(avgMonthlyOf(group), group.currency)}`,
  }));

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

  const analyzeButtonLabel = loading
    ? t.utilities.analyzing
    : analyzed
      ? t.utilities.analyzeAgain
      : t.utilities.analyzeNow;

  return (
    <ToolShell
      title={t.utilities.spendingCutSimulatorTitle}
      description={t.utilities.spendingCutSimulatorDesc}
    >
      <ToolSection title={t.utilities.toolResultLabel}>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            onClick={analyze}
            isLoading={loading}
            disabled={loading}
            aria-label={analyzeButtonLabel}
          >
            {analyzeButtonLabel}
          </Button>
          {analyzedAtLabel ? (
            <div className="flex flex-col gap-0.5 min-w-0 max-w-full">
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
                <p className="text-[11px] font-semibold text-foreground-secondary">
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

        {loading && !analyzed ? (
          <>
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
          </>
        ) : !analyzed ? (
          <EmptyState
            title={t.utilities.toolResultLabel}
            description={t.utilities.toolNoCandidateYet}
          />
        ) : analyzed && groups.length === 0 ? (
          <EmptyState
            mascot="shrug"
            title={t.utilities.toolResultLabel}
            description={t.utilities.needNoData}
          />
        ) : analyzed && groups.length > 0 && selectedGroup ? (
        <>
          <div className="sticky top-3 z-20 glass-strong border border-border rounded-2xl p-3 sm:p-4 flex flex-col gap-3 min-w-0">
            <div className="flex flex-col gap-1 min-w-0 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
              <div className="flex items-start gap-1 min-w-0">
                <p className="text-xl min-[420px]:text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground break-words [overflow-wrap:anywhere] min-w-0">
                  {t.utilities.spendingCutSimulatorHeroSaving.replace(
                    "{amount}",
                    money(monthlySaving, selectedGroup.currency),
                  )}
                </p>
                <InfoPopover
                  text={t.utilities.spendingCutSimulatorHeroInfo}
                />
              </div>
              <p className="text-xl sm:text-2xl font-extrabold tracking-tight text-foreground break-words min-w-0">
                {safeCut}%
              </p>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-foreground-secondary">
              <span className="min-w-0 max-w-full break-words">
                {selectedGroup.name}
              </span>
              <span className="min-w-0 max-w-full break-words">
                {t.utilities.spendingCutSimulatorAvgMonthly}:{" "}
                {money(avgMonthly, selectedGroup.currency)}
              </span>
              <span className="min-w-0 max-w-full break-words">
                {t.utilities.spendingCutSimulatorRemainingMonthly}:{" "}
                {money(remainingMonthly, selectedGroup.currency)}
              </span>
            </div>
            <div className="flex flex-col gap-1.5">
              <FieldLabel info={t.utilities.spendingCutSimulatorCutInfo}>
                {cutLabel}
              </FieldLabel>
              <div className="w-full [&_[role=slider]]:h-6 [&_[role=slider]]:w-6">
                <Slider
                  min={0}
                  max={90}
                  step={5}
                  value={[safeCut]}
                  onValueChange={([next]) => handleCutChange(next ?? 0)}
                  aria-label={cutLabel}
                  className="w-full"
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-foreground-secondary">
                <span>0%</span>
                <span>90%</span>
              </div>
            </div>
          </div>

          {prefsApplied ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <p className="text-[11px] text-foreground-secondary">
                {t.utilities.spendingCutSimulatorPrefsApplied}
              </p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleResetPrefs}
                className="min-h-8 shrink-0 px-2 py-1"
              >
                {t.utilities.resetToDefaults}
              </Button>
            </div>
          ) : null}

          <div
            className={`border-t border-border pt-4 flex flex-col gap-4 min-w-0 transition-opacity ${
              loading ? "opacity-60 pointer-events-none" : ""
            }`}
          >
            <h3 className="text-sm font-bold text-foreground">
              {t.utilities.spendingCutSimulatorTopCategories}
            </h3>
              {currencies.length > 1 ||
              groupsForCurrency.length > MAX_TOP_CATEGORIES ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {currencies.length > 1 ? (
                    <CurrencySelect
                      label={t.utilities.toolCurrencyLabel}
                      info={t.utilities.spendingCutSimulatorCurrencyInfo}
                      value={effectiveCurrency}
                      onChange={handleCurrencyChange}
                      options={currencies}
                      className={SELECT_TEXT_WRAP_CLASS}
                    />
                  ) : null}
                  {groupsForCurrency.length > MAX_TOP_CATEGORIES ? (
                    <ToolSelect
                      label={t.utilities.categoriesLabel}
                      info={t.utilities.spendingCutSimulatorCategoryInfo}
                      value={selectedGroup.key}
                      onChange={handleCategoryKeyChange}
                      options={categoryOptions}
                      className={SELECT_TEXT_WRAP_CLASS}
                    />
                  ) : null}
                </div>
              ) : null}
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
                  const groupRemainingMonthly = roundMoney(
                    groupAvg * (1 - cutFraction),
                    group.currency,
                  );
                  const proportion =
                    maxAvgMonthly > 0
                      ? Math.min(
                          100,
                          Math.max(
                            0,
                            (avgMonthlyOf(group) / maxAvgMonthly) * 100,
                          ),
                        )
                      : 0;
                  const cutWidth = proportion * cutFraction;
                  const isSelected = group.key === selectedGroup.key;
                  return (
                    <li key={group.key}>
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => handleCategorySelect(group)}
                        className={`flex w-full flex-col gap-3 sm:flex-row sm:items-start sm:justify-between rounded-xl border px-3.5 py-3 text-left cursor-pointer transition-colors min-w-0 ${
                          isSelected
                            ? "border-primary/60 bg-primary/10"
                            : "glass-soft border-transparent hover:border-border"
                        }`}
                      >
                        <div className="flex flex-col gap-1.5 min-w-0 flex-1 w-full sm:w-auto">
                          <p className="text-sm font-bold text-foreground line-clamp-2 break-words min-w-0">
                            {group.name}
                          </p>
                          <p className="text-[11px] text-foreground-secondary break-words min-w-0 max-w-full">
                            {t.utilities.toolMonthlyLabel}:{" "}
                            {money(groupAvg, group.currency)}
                          </p>
                          <div
                            aria-hidden="true"
                            className="relative h-1.5 w-full max-w-56 overflow-hidden rounded-full bg-surface-subtle"
                          >
                            <div
                              className="absolute inset-y-0 left-0 rounded-full bg-primary/30"
                              style={{ width: `${proportion}%` }}
                            />
                            <div
                              className="absolute inset-y-0 left-0 rounded-full bg-primary"
                              style={{ width: `${cutWidth}%` }}
                            />
                          </div>
                        </div>
                        <div className="flex min-w-0 max-w-full flex-wrap items-baseline gap-x-2 gap-y-0.5 sm:flex-col sm:items-end sm:gap-0.5 sm:text-right">
                          <p className="text-sm font-extrabold font-mono tnum text-foreground break-words min-w-0 max-w-full">
                            {money(groupMonthlySaving, group.currency)}
                          </p>
                          <p className="text-[11px] text-foreground-secondary break-words min-w-0 max-w-full">
                            {t.utilities.spendingCutSimulatorMonthlySaving}
                          </p>
                          <p className="text-[11px] text-foreground-secondary break-words min-w-0 max-w-full">
                            {t.utilities.spendingCutSimulatorRemainingMonthly}:{" "}
                            {money(groupRemainingMonthly, group.currency)}
                          </p>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="border-t border-border pt-4 grid grid-cols-2 gap-2 lg:grid-cols-3">
                <MetricTile
                  label={t.utilities.spendingCutSimulatorAvgMonthly}
                  value={money(avgMonthly, selectedGroup.currency)}
                  sublabel={t.utilities.toolMonthlyLabel}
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
          </div>
          </>
        ) : null}
      </ToolSection>
    </ToolShell>
  );
}
