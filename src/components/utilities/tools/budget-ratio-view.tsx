"use client";

import { useEffect, useMemo, useState } from "react";
import { format, parseISO, subDays } from "date-fns";
import {
  FieldLabel,
  InfoPopover,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Mascot } from "@/components/ui/mascot";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "sonner";
import {
  getCategoryBuckets,
  setCategoryBucket,
} from "@/actions/category-buckets";
import {
  getUtilityAnalysisTransactions,
  type UtilityAnalysisTransaction,
} from "@/actions/utilities-tools";
import { useLanguage } from "@/lib/i18n/language-context";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { zonedTodayLocalNoon } from "@/lib/utils/date";
import {
  BUDGET_BUCKETS,
  BUDGET_MONTH_FACTOR as MONTH_FACTOR,
  BUDGET_RATIO_TARGETS,
  BUDGET_WINDOW_DAYS as WINDOW_DAYS,
  fromStoredBudgetBucket as fromStoredBucket,
  isBudgetBucket as isBucket,
  isExcludedIncomeName,
  monthlyFrom90DayWindow,
  normalizeBudgetCategoryName as normalizeName,
  percentOfAverageIncome,
  resolveBudgetBucket,
  toStoredBudgetBucket as toStoredBucket,
  type BudgetBucket as Bucket,
} from "@/lib/utilities/budget-ratio";

const ROW_LIMIT = 5000;
const NO_CATEGORY_KEY = "__none__";
// Radix Select cannot hold an empty-string value; "" = unclassified.
const EMPTY_SELECT_VALUE = "__empty__";

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function sortCurrencies(currencies: string[]): string[] {
  return [...currencies].sort((a, b) => {
    if (a === "IDR") return -1;
    if (b === "IDR") return 1;
    return a.localeCompare(b);
  });
}

interface CategoryGroup {
  /** categoryId when available, `name:<normalized>` fallback, or NO_CATEGORY_KEY. */
  key: string;
  categoryId: string | null;
  name: string;
  total90d: number;
  assigned: Bucket | null;
  /** Effective bucket comes only from the name-default rule (no stored/override). */
  isDefault: boolean;
}

function CategoryRow({
  group,
  currency,
  formatMoney,
  percentLabel,
  unclassifiedLabel,
  bucketLabels,
  defaultLabel,
  noCategoryHint,
  selectAriaLabel,
  onAssign,
}: {
  group: CategoryGroup;
  currency: string;
  formatMoney: (value: number, currency: string) => string;
  percentLabel: string;
  unclassifiedLabel: string;
  bucketLabels: Record<Bucket, string>;
  defaultLabel: string;
  noCategoryHint: string;
  /** Accessible name for the bucket select (category name + bucket words). */
  selectAriaLabel: string;
  onAssign: (group: CategoryGroup, value: string) => void;
}) {
  const monthly = group.total90d * MONTH_FACTOR;
  const assignable = group.key !== NO_CATEGORY_KEY;
  return (
    <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3 min-w-0">
      <div className="flex-1 min-w-0">
        <div className="flex items-start gap-1.5 min-w-0">
          <p className="text-xs font-semibold leading-snug text-foreground flex-1 min-w-0 line-clamp-2 break-words">
            {group.name}
          </p>
          {group.isDefault ? (
            <Badge variant="outline" className="shrink-0">
              {defaultLabel}
            </Badge>
          ) : null}
        </div>
        <p className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-[11px] leading-snug text-foreground-secondary">
          <span className="break-words">{formatMoney(monthly, currency)}</span>
          <span className="break-words">{percentLabel}</span>
        </p>
        {!assignable ? (
          <p className="text-[11px] text-foreground-secondary">
            {noCategoryHint}
          </p>
        ) : null}
      </div>
      {assignable ? (
        <div className="w-full sm:w-60 shrink-0">
          <Select
            value={group.assigned ?? EMPTY_SELECT_VALUE}
            onValueChange={(value) =>
              onAssign(
                group,
                value === EMPTY_SELECT_VALUE ? "" : value,
              )
            }
          >
            <SelectTrigger
              aria-label={selectAriaLabel}
              className="w-full px-3 py-2.5 text-[13px] leading-snug font-semibold [&>span]:overflow-visible [&>span]:whitespace-normal [&>span]:break-words"
            >
              <SelectValue placeholder={unclassifiedLabel} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={EMPTY_SELECT_VALUE}>
                {unclassifiedLabel}
              </SelectItem>
              {BUDGET_BUCKETS.map((bucket) => (
                <SelectItem key={bucket} value={bucket}>
                  {bucketLabels[bucket]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
    </div>
  );
}

export function BudgetRatioView() {
  const { t, language } = useLanguage();
  const timeZone = useTimeZone();
  const formatMoney = useUtilityMoney();
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [analyzedAtMs, setAnalyzedAtMs] = useState<number | null>(null);
  const [scannedCount, setScannedCount] = useState(0);
  const [rows, setRows] = useState<UtilityAnalysisTransaction[] | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState("IDR");
  // DB-backed assignments keyed by categoryId (categories.bucket).
  const [storedBuckets, setStoredBuckets] = useState<Record<string, Bucket>>(
    {},
  );
  const [nameToId, setNameToId] = useState<Record<string, string>>({});
  // Session-only overrides the DB bucket enum cannot store ("excluded") and
  // assignments for rows without a category id (keyed `name:<normalized>`).
  const [localOverrides, setLocalOverrides] = useState<Record<string, Bucket>>(
    {},
  );

  useEffect(() => {
    let cancelled = false;
    getCategoryBuckets()
      .then((bucketRows) => {
        if (cancelled) return;
        const byId: Record<string, Bucket> = {};
        const names: Record<string, string> = {};
        for (const row of bucketRows) {
          const normalized = normalizeName(row.name);
          if (!names[normalized]) names[normalized] = row.id;
          if (!row.bucket) continue;
          const stored = fromStoredBucket(row.bucket);
          if (stored) byId[row.id] = stored;
        }
        setStoredBuckets(byId);
        setNameToId(names);
      })
      .catch(() => {
        // Buckets fall back to the name-default rules / unclassified rows.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleAssign = async (group: CategoryGroup, value: string) => {
    const next: Bucket | null = isBucket(value) ? value : null;
    const categoryId = group.categoryId;
    const key = group.key;
    const prevStored = categoryId ? storedBuckets[categoryId] : undefined;
    const prevLocal = localOverrides[key];

    // Optimistic update.
    if (next === "excluded" && !categoryId) {
      setLocalOverrides((prev) => ({ ...prev, [key]: "excluded" }));
    } else if (next) {
      if (categoryId) {
        setStoredBuckets((prev) => ({ ...prev, [categoryId]: next }));
        setLocalOverrides((prev) => {
          if (!(key in prev)) return prev;
          const copy = { ...prev };
          delete copy[key];
          return copy;
        });
      } else {
        setLocalOverrides((prev) => ({ ...prev, [key]: next }));
      }
    } else {
      setLocalOverrides((prev) => {
        if (!(key in prev)) return prev;
        const copy = { ...prev };
        delete copy[key];
        return copy;
      });
      if (categoryId) {
        setStoredBuckets((prev) => {
          if (!(categoryId in prev)) return prev;
          const copy = { ...prev };
          delete copy[categoryId];
          return copy;
        });
      }
    }

    // No DB write without a category id (excluded persists like other buckets).
    if (!categoryId) return;

    let ok = false;
    try {
      ok = await setCategoryBucket(categoryId, toStoredBucket(next));
    } catch {
      ok = false;
    }
    if (!ok) {
      setStoredBuckets((prev) => {
        const copy = { ...prev };
        if (prevStored) copy[categoryId] = prevStored;
        else delete copy[categoryId];
        return copy;
      });
      setLocalOverrides((prev) => {
        const copy = { ...prev };
        if (prevLocal) copy[key] = prevLocal;
        else delete copy[key];
        return copy;
      });
      toast.error(t.utilities.budgetRatioBucketSaveFailed);
    } else {
      toast.success(t.utilities.budgetRatioBucketSaved);
    }
  };

  const analyze = async () => {
    if (loading) return;
    setLoading(true);
    setLoadFailed(false);
    try {
      const today = zonedTodayLocalNoon(timeZone);
      const startDate = format(subDays(today, WINDOW_DAYS - 1), "yyyy-MM-dd");
      const endDate = format(today, "yyyy-MM-dd");
      const fetched = await getUtilityAnalysisTransactions({
        startDate,
        endDate,
        types: ["expense", "income"],
        limit: ROW_LIMIT,
      });
      setScannedCount(fetched.length);
      setRows(fetched);

      const present = new Set<string>();
      for (const tx of fetched) {
        const parsed = parseISO(tx.transaction_date);
        if (Number.isNaN(parsed.getTime())) continue;
        if (!Number.isFinite(Number(tx.amount)) || !(Number(tx.amount) > 0)) {
          continue;
        }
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
      setAnalyzedAtMs(Date.now());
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
      if (!Number.isFinite(Number(tx.amount)) || !(Number(tx.amount) > 0)) {
        continue;
      }
      present.add(tx.currency || "IDR");
    }
    return sortCurrencies([...present]);
  }, [rows]);

  const effectiveCurrency =
    currencies.length > 0 && !currencies.includes(selectedCurrency)
      ? (currencies[0] ?? "IDR")
      : selectedCurrency;

  const bucketLabels: Record<Bucket, string> = {
    needs: t.utilities.budgetRatioNeeds,
    wants: t.utilities.budgetRatioWants,
    savingsDebt: t.utilities.budgetRatioSavingsDebt,
    excluded: t.utilities.budgetRatioExcludedLabel,
  };

  const derived = useMemo(() => {
    const totals90d: Record<Bucket, number> = {
      needs: 0,
      wants: 0,
      savingsDebt: 0,
      excluded: 0,
    };
    const unclassified = new Map<string, CategoryGroup>();
    const assignedGroups = new Map<string, CategoryGroup>();
    let incomeTotal90d = 0;
    let count = 0;

    const addGroup = (
      target: Map<string, CategoryGroup>,
      key: string,
      categoryId: string | null,
      name: string,
      assigned: Bucket | null,
      isDefault: boolean,
      amount: number,
    ) => {
      const existing = target.get(key);
      if (existing) {
        existing.total90d += amount;
      } else {
        target.set(key, {
          key,
          categoryId,
          name,
          total90d: amount,
          assigned,
          isDefault,
        });
      }
    };

    for (const tx of rows ?? []) {
      if ((tx.currency || "IDR") !== effectiveCurrency) continue;
      const amount = Number(tx.amount);
      if (!Number.isFinite(amount) || !(amount > 0)) continue;
      const parsed = parseISO(tx.transaction_date);
      if (Number.isNaN(parsed.getTime())) continue;
      count += 1;

      if (tx.type === "income") {
        if (!isExcludedIncomeName(tx.category?.name)) {
          incomeTotal90d += amount;
        }
        continue;
      }
      if (tx.type !== "expense") continue;

      // Goal deposits count once in the savings bucket, whatever category
      // the ledger row carries.
      if (tx.description?.includes("[Ref:goal-")) {
        totals90d.savingsDebt += amount;
        continue;
      }

      const normalized = normalizeName(tx.category?.name);
      if (!normalized) {
        addGroup(unclassified, NO_CATEGORY_KEY, null, "-", null, false, amount);
        continue;
      }
      const {
        bucket: assigned,
        isDefault,
        categoryId,
        key,
      } = resolveBudgetBucket({
        normalizedName: normalized,
        categoryId: tx.category_id ?? null,
        storedBuckets,
        nameToId,
        sessionOverrides: localOverrides,
      });
      const groupName = tx.category?.name?.trim() || normalized;
      if (assigned) {
        totals90d[assigned] += amount;
        addGroup(
          assignedGroups,
          key,
          categoryId,
          groupName,
          assigned,
          isDefault,
          amount,
        );
      } else {
        addGroup(
          unclassified,
          key,
          categoryId,
          groupName,
          null,
          false,
          amount,
        );
      }
    }

    const monthly = (bucket: Bucket) => monthlyFrom90DayWindow(totals90d[bucket]);
    const avgIncomeMonthly = monthlyFrom90DayWindow(incomeTotal90d);
    const percentOf = (monthlyAmount: number): number | null =>
      percentOfAverageIncome(monthlyAmount, avgIncomeMonthly);

    const unclassifiedList = [...unclassified.values()].sort(
      (a, b) => b.total90d - a.total90d,
    );
    const assignedList = [...assignedGroups.values()].sort(
      (a, b) => b.total90d - a.total90d,
    );
    const unclassifiedMonthly = unclassifiedList.reduce(
      (sum, group) => sum + monthlyFrom90DayWindow(group.total90d),
      0,
    );

    return {
      monthly,
      avgIncomeMonthly,
      percentOf,
      unclassifiedList,
      assignedList,
      unclassifiedMonthly,
      count,
    };
  }, [rows, effectiveCurrency, storedBuckets, nameToId, localOverrides]);

  const fmtPct = (pct: number | null): string =>
    pct === null
      ? "—"
      : `${finiteOrZero(pct).toFixed(1).replace(".", language === "id" ? "," : ".")}%`;

  const formatDelta = (delta: number): string => {
    const abs = finiteOrZero(Math.abs(delta))
      .toFixed(1)
      .replace(".", language === "id" ? "," : ".");
    return `${delta > 0 ? "+" : delta < 0 ? "-" : ""}${abs}`;
  };

  const hasData = analyzed && derived.count > 0;
  const fmt = (value: number) =>
    formatMoney(finiteOrZero(value), effectiveCurrency);

  const unclassifiedPercent = derived.percentOf(derived.unclassifiedMonthly);
  const excludedMonthly = derived.monthly("excluded");
  const excludedPercent = derived.percentOf(excludedMonthly);
  const isTentative = derived.unclassifiedMonthly > 0;

  const needsMonthly = derived.monthly("needs");
  const wantsMonthly = derived.monthly("wants");
  const savingsMonthly = derived.monthly("savingsDebt");
  const compositionTotal =
    needsMonthly + wantsMonthly + savingsMonthly + derived.unclassifiedMonthly;
  const compositionSegments = [
    {
      label: bucketLabels.needs,
      value: needsMonthly,
      className: "bg-success",
    },
    { label: bucketLabels.wants, value: wantsMonthly, className: "bg-info" },
    {
      label: bucketLabels.savingsDebt,
      value: savingsMonthly,
      className: "bg-warning",
    },
    {
      label: t.utilities.budgetRatioUnclassifiedLabel,
      value: derived.unclassifiedMonthly,
      className: "bg-foreground/30",
    },
  ].map((segment) => ({
    ...segment,
    pct:
      compositionTotal > 0
        ? (segment.value / compositionTotal) * 100
        : 0,
  }));

  const classificationTitle =
    derived.unclassifiedList.length > 0 && derived.assignedList.length > 0
      ? t.utilities.budgetRatioClassificationMixedTitle
      : derived.unclassifiedList.length > 0
        ? t.utilities.budgetRatioClassificationPendingTitle
        : t.utilities.budgetRatioClassificationDoneTitle;
  const showClassificationSubheads =
    derived.unclassifiedList.length > 0 && derived.assignedList.length > 0;

  const analyzedAtLabel = analyzedAtMs
    ? t.utilities.analyzedAt.replace(
        "{time}",
        new Intl.DateTimeFormat(language === "id" ? "id-ID" : "en-US", {
          hour: "2-digit",
          minute: "2-digit",
          timeZone,
        }).format(analyzedAtMs),
      )
    : null;

  const targetBars = [
    { bucket: "needs" as Bucket, target: BUDGET_RATIO_TARGETS.needs, fillClass: "bg-success" },
    { bucket: "wants" as Bucket, target: BUDGET_RATIO_TARGETS.wants, fillClass: "bg-info" },
    { bucket: "savingsDebt" as Bucket, target: BUDGET_RATIO_TARGETS.savingsDebt, fillClass: "bg-warning" },
  ];

  return (
    <ToolShell
      title={t.utilities.budgetRatioTitle}
      description={t.utilities.budgetRatioDesc}
    >
      <ToolSection>
        <div className="flex flex-wrap items-end gap-3">
          <Button
            onClick={analyze}
            isLoading={loading}
            disabled={loading}
            aria-label={t.utilities.analyzeNow}
          >
            {loading
              ? t.utilities.analyzing
              : analyzed
                ? t.utilities.analyzeAgain
                : t.utilities.analyzeNow}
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
        {analyzedAtLabel ? (
          <p className="text-[11px] text-foreground-secondary">
            {analyzedAtLabel}
          </p>
        ) : null}
        {loadFailed ? (
          <p className="text-xs font-bold text-destructive">
            {t.utilities.toolLoadFailed}
          </p>
        ) : null}
      </ToolSection>

      {loading && !analyzed ? (
        <ToolSection>
          <div className="flex flex-col gap-4 min-w-0">
            <Skeleton className="h-3.5 w-24 rounded-full" />
            {[1, 2, 3].map((i) => (
              <div key={i} className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Skeleton className="h-3 w-20 rounded-full" />
                  <Skeleton className="h-3 w-28 rounded-full" />
                </div>
                <Skeleton className="h-2 w-full rounded-full" />
              </div>
            ))}
            <Skeleton className="h-2.5 w-64 max-w-full rounded-full" />
          </div>
          <div className="flex flex-col gap-4 border-t border-border pt-4 min-w-0">
            <Skeleton className="h-3.5 w-40 max-w-full rounded-full" />
            <div className="flex flex-col gap-2.5">
              {[1, 2].map((i) => (
                <div
                  key={i}
                  className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3 min-w-0"
                >
                  <div className="flex-1 flex flex-col gap-2 min-w-0">
                    <Skeleton className="h-3 w-32 max-w-[40vw] rounded-full" />
                    <Skeleton className="h-2.5 w-44 max-w-full rounded-full" />
                  </div>
                  <Skeleton className="h-11 w-full sm:w-60 shrink-0 rounded-lg" />
                </div>
              ))}
            </div>
          </div>
        </ToolSection>
      ) : !analyzed ? (
        <ToolSection>
          <div className="flex items-center gap-3 min-w-0">
            <Mascot
              mood="idle"
              interactive={false}
              showTip={false}
              className="w-10 h-10 shrink-0"
            />
            <p className="text-xs text-foreground-secondary min-w-0 break-words">
              {t.utilities.toolNoCandidateYet}
            </p>
          </div>
        </ToolSection>
      ) : null}

      {hasData ? (
        <div
          className={`flex flex-col gap-5 transition-opacity ${
            loading ? "opacity-50 pointer-events-none" : ""
          }`}
          aria-busy={loading || undefined}
        >
          <ToolSection>
            <div className="flex flex-col gap-3 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <FieldLabel info={t.utilities.budgetRatioTentativeInfo}>
                  {t.utilities.budgetRatioTentativeSectionTitle}
                </FieldLabel>
                <Badge variant={isTentative ? "warning" : "success"}>
                  {isTentative
                    ? t.utilities.budgetRatioTentativeBadge
                    : t.utilities.budgetRatioFinalBadge}
                </Badge>
              </div>
              <div
                className="flex h-3 w-full overflow-hidden rounded-full bg-secondary"
                role="img"
                aria-label={t.utilities.budgetRatioExpenseComposition}
              >
                {compositionSegments
                  .filter((segment) => segment.pct > 0)
                  .map((segment) => (
                    <div
                      key={segment.label}
                      className={segment.className}
                      style={{ width: `${segment.pct}%` }}
                    />
                  ))}
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                {compositionSegments.map((segment) => (
                  <span
                    key={segment.label}
                    className="inline-flex items-center gap-1.5 text-[11px] text-foreground-secondary"
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${segment.className}`}
                    />
                    <span className="min-w-0 break-words">{segment.label}</span>
                    <span className="font-semibold text-foreground break-words">
                      {fmtPct(segment.pct)}
                    </span>
                  </span>
                ))}
              </div>
              {isTentative ? (
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-foreground-secondary">
                  <span>{t.utilities.budgetRatioUnclassifiedLabel}</span>
                  <span className="font-bold text-foreground break-words">
                    {fmt(derived.unclassifiedMonthly)}
                  </span>
                  <span className="break-words">{fmtPct(unclassifiedPercent)}</span>
                  <span>{t.utilities.budgetRatioOfIncome}</span>
                </div>
              ) : null}
            </div>

            {derived.unclassifiedList.length > 0 ||
            derived.assignedList.length > 0 ? (
              <div className="flex flex-col gap-3 border-t border-border pt-4 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <FieldLabel info={t.utilities.budgetRatioBucketsInfo}>
                    {t.utilities.budgetRatioClassifySectionTitle}
                  </FieldLabel>
                  <span className="text-[11px] text-foreground-secondary">
                    {classificationTitle}
                  </span>
                  <span className="text-[11px] text-foreground-secondary">
                    {t.utilities.budgetRatioSavedToCategories}
                  </span>
                </div>
                {derived.unclassifiedList.length > 0 ? (
                  <div className="flex flex-col gap-2.5">
                    {showClassificationSubheads ? (
                      <p className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                        {t.utilities.budgetRatioUnclassifiedTitle}
                      </p>
                    ) : null}
                    {derived.unclassifiedList.map((group) => (
                      <CategoryRow
                        key={group.key}
                        group={group}
                        currency={effectiveCurrency}
                        formatMoney={formatMoney}
                        percentLabel={fmtPct(
                          derived.percentOf(group.total90d * MONTH_FACTOR),
                        )}
                        unclassifiedLabel={
                          t.utilities.budgetRatioUnclassifiedLabel
                        }
                        bucketLabels={bucketLabels}
                        defaultLabel={t.utilities.budgetRatioDefaultChip}
                        noCategoryHint={t.utilities.budgetRatioNoCategoryHint}
                        selectAriaLabel={t.utilities.budgetRatioBucketSelectAria.replace(
                          "{category}",
                          group.name,
                        )}
                        onAssign={handleAssign}
                      />
                    ))}
                  </div>
                ) : null}
                {derived.assignedList.length > 0 ? (
                  <div className="flex flex-col gap-2.5">
                    {showClassificationSubheads ? (
                      <p className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                        {t.utilities.budgetRatioAssignedSectionTitle}
                      </p>
                    ) : null}
                    {derived.assignedList.map((group) => (
                      <CategoryRow
                        key={group.key}
                        group={group}
                        currency={effectiveCurrency}
                        formatMoney={formatMoney}
                        percentLabel={fmtPct(
                          derived.percentOf(group.total90d * MONTH_FACTOR),
                        )}
                        unclassifiedLabel={
                          t.utilities.budgetRatioUnclassifiedLabel
                        }
                        bucketLabels={bucketLabels}
                        defaultLabel={t.utilities.budgetRatioDefaultChip}
                        noCategoryHint={t.utilities.budgetRatioNoCategoryHint}
                        selectAriaLabel={t.utilities.budgetRatioBucketSelectAria.replace(
                          "{category}",
                          group.name,
                        )}
                        onAssign={handleAssign}
                      />
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="flex flex-col gap-3 border-t border-border pt-4 min-w-0">
              <FieldLabel info={t.utilities.budgetRatioResultInfo}>
                {t.utilities.toolResultLabel}
              </FieldLabel>
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-foreground-secondary">
                <span>{t.utilities.budgetRatioAvgIncome}</span>
                <InfoPopover text={t.utilities.budgetRatioIncomeInfo} />
                <span className="text-sm font-bold leading-snug text-foreground break-words">
                  {fmt(derived.avgIncomeMonthly)}
                </span>
              </div>
              <div className="flex flex-col gap-3">
                {targetBars.map(({ bucket, target, fillClass }) => {
                  const actual = derived.percentOf(derived.monthly(bucket));
                  const fillPct =
                    actual === null
                      ? 0
                      : Math.min(100, Math.max(0, finiteOrZero(actual)));
                  const delta = actual === null ? null : actual - target;
                  return (
                    <div key={bucket} className="flex flex-col gap-1 min-w-0">
                      <div className="flex flex-col gap-0.5 min-w-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                        <p className="text-xs font-semibold leading-snug text-foreground break-words">
                          {bucketLabels[bucket]}
                        </p>
                        <p className="text-[11px] leading-snug text-foreground-secondary break-words sm:shrink-0 sm:text-right">
                          <span className="font-bold text-foreground">
                            {fmtPct(actual)}
                          </span>{" "}
                          <span>
                            {delta === null
                              ? "—"
                              : t.utilities.budgetRatioDeltaFromTarget
                                  .replace("{delta}", formatDelta(delta))
                                  .replace("{target}", String(target))}
                          </span>
                        </p>
                      </div>
                      <div className="relative h-2 w-full overflow-hidden rounded-full bg-secondary">
                        <div
                          className={`absolute left-0 top-0 h-full rounded-full ${fillClass}`}
                          style={{ width: `${fillPct}%` }}
                        />
                        <div
                          className="absolute top-0 h-full w-[2px] bg-foreground"
                          style={{ left: `${target}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="text-[11px] text-foreground-secondary">
                {t.utilities.budgetRatioExcludedNote.replace(
                  "{amount}",
                  fmt(excludedMonthly),
                ).replace("{percent}", fmtPct(excludedPercent))}
              </p>
              <p className="text-[11px] text-foreground-secondary">
                {t.utilities.toolDisclaimerEstimate}
              </p>
            </div>
          </ToolSection>
        </div>
      ) : null}

      {analyzed && !hasData ? (
        <EmptyState
          title={t.utilities.needNoData}
          description={t.utilities.budgetRatioDesc}
          mascot="search"
          mascotSize="sm"
        />
      ) : null}
    </ToolShell>
  );
}
