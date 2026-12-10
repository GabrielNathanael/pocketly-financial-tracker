"use client";

import { useMemo, useState } from "react";
import { format, parseISO, subDays } from "date-fns";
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

const WINDOW_DAYS = 90;
const ROW_LIMIT = 5000;
// 30.4375 = average days per month (365.25 / 12); monthly = 90d total * 30.4375 / 90.
const MONTH_FACTOR = 30.4375 / WINDOW_DAYS;
const STORAGE_KEY = "pocketly-utility-503020-map-v1";
const NO_CATEGORY_KEY = "__none__";

type Bucket = "needs" | "wants" | "savingsDebt" | "excluded";
type CategoryMap = Record<string, Bucket>;

function normalizeName(name: string | null | undefined): string {
  return (name ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function buildBucketMap(
  bucket: Bucket,
  names: string[],
): Record<string, Bucket> {
  const map: Record<string, Bucket> = {};
  for (const name of names) map[normalizeName(name)] = bucket;
  return map;
}

// Default buckets matched by category NAME (EN canonical names are what the
// default categories store; ID aliases cover localized/user-created names).
const DEFAULT_CATEGORY_BUCKETS: Record<string, Bucket> = {
  ...buildBucketMap("needs", [
    "Housing",
    "Housing & Utilities",
    "Tempat Tinggal",
    "Rumah & Tagihan",
    "Groceries",
    "Belanja & Kebutuhan",
    "Belanja Bulanan",
    "Bills & Utilities",
    "Tagihan & Utilitas",
    "Tagihan",
    "Transportation",
    "Transportasi & Bensin",
    "Transportasi",
    "Health & Medical",
    "Health & Wellness",
    "Kesehatan & Medis",
    "Kesehatan",
    "Education",
    "Pendidikan",
    "Family & Kids",
    "Keluarga & Anak",
    "Keluarga",
  ]),
  ...buildBucketMap("wants", [
    "Food & Drinks",
    "Makanan & Minuman",
    "Makanan",
    "Entertainment",
    "Hiburan & Rekreasi",
    "Hiburan",
    "Langganan & Digital",
    "Game",
    "Games",
    "Gim",
    "Shopping",
    "Belanja",
    "Travel",
    "Liburan",
    "Perjalanan",
    "Personal Care",
    "Perawatan Diri",
    "Giving",
    "Donasi & Amal",
    "Donasi",
  ]),
  ...buildBucketMap("savingsDebt", [
    "Savings",
    "Tabungan",
    "Investment",
    "Investasi",
    "Loan & Debt",
    "Pinjaman & Utang",
    "Pinjaman & Hutang",
    "Pinjaman",
    "Utang",
    "Hutang",
  ]),
  ...buildBucketMap("excluded", [
    "Discrepancy",
    "Selisih",
    "Transfer Fee",
    "Biaya Transfer",
    "Trading Fees",
    "Trading Fee",
    "Biaya Trading",
  ]),
};

// Income categories that are not real income (borrowed funds, savings
// withdrawals, adjustments) stay out of the denominator.
const INCOME_EXCLUDED_NAMES = new Set([
  "loan & debt",
  "pinjaman & utang",
  "pinjaman & hutang",
  "pinjaman",
  "utang",
  "hutang",
  "savings",
  "tabungan",
  "discrepancy",
  "selisih",
]);

const BUCKET_VALUES: Bucket[] = ["needs", "wants", "savingsDebt", "excluded"];

function isBucket(value: unknown): value is Bucket {
  return (
    value === "needs" ||
    value === "wants" ||
    value === "savingsDebt" ||
    value === "excluded"
  );
}

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

/**
 * User category assignments from localStorage. Read via the lazy state
 * initializer (the pattern used elsewhere in this codebase): on the server
 * `window` is undefined so this returns `{}`, and the map only affects UI
 * rendered after the user clicks Analyze, so there is no hydration-visible
 * difference.
 */
function loadCategoryMap(): CategoryMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const clean: CategoryMap = {};
    for (const [key, value] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      if (isBucket(value)) clean[key] = value;
    }
    return clean;
  } catch {
    return {};
  }
}

function sortCurrencies(currencies: string[]): string[] {
  return [...currencies].sort((a, b) => {
    if (a === "IDR") return -1;
    if (b === "IDR") return 1;
    return a.localeCompare(b);
  });
}

interface CategoryGroup {
  /** Normalized category name (map key), or NO_CATEGORY_KEY for null names. */
  key: string;
  name: string;
  total90d: number;
  assigned: Bucket | null;
}

function CategoryRow({
  group,
  currency,
  formatMoney,
  percentLabel,
  unclassifiedLabel,
  bucketLabels,
  onAssign,
}: {
  group: CategoryGroup;
  currency: string;
  formatMoney: (value: number, currency: string) => string;
  percentLabel: string;
  unclassifiedLabel: string;
  bucketLabels: Record<Bucket, string>;
  onAssign: (key: string, value: string) => void;
}) {
  const monthly = group.total90d * MONTH_FACTOR;
  const assignable = group.key !== NO_CATEGORY_KEY;
  return (
    <div className="flex items-center gap-3 min-w-0">
      <div className="flex-1 min-w-0">
        <p className="text-xs font-semibold text-foreground truncate">
          {group.name}
        </p>
        <p className="text-[11px] text-foreground-secondary truncate">
          {`${formatMoney(monthly, currency)} / ${percentLabel}`}
        </p>
      </div>
      {assignable ? (
        <ToolSelect
          value={group.assigned ?? ""}
          onChange={(value) => onAssign(group.key, value)}
          options={[
            { value: "", label: unclassifiedLabel },
            ...BUCKET_VALUES.map((bucket) => ({
              value: bucket,
              label: bucketLabels[bucket],
            })),
          ]}
          className="w-40 sm:w-48 shrink-0"
        />
      ) : null}
    </div>
  );
}

export function BudgetRatioView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const [loading, setLoading] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [scannedCount, setScannedCount] = useState(0);
  const [rows, setRows] = useState<UtilityAnalysisTransaction[] | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState("IDR");
  const [categoryMap, setCategoryMap] = useState<CategoryMap>(loadCategoryMap);

  const handleAssign = (key: string, value: string) => {
    const next: CategoryMap = { ...categoryMap };
    if (isBucket(value)) {
      next[key] = value;
    } else {
      delete next[key];
    }
    setCategoryMap(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage full/blocked: keep the in-memory assignment for this session.
    }
  };

  const analyze = async () => {
    if (loading) return;
    setLoading(true);
    try {
      const now = new Date();
      const startDate = format(subDays(now, WINDOW_DAYS), "yyyy-MM-dd");
      const endDate = format(now, "yyyy-MM-dd");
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
    const customAssigned = new Map<string, CategoryGroup>();
    let incomeTotal90d = 0;
    let count = 0;

    const addGroup = (
      target: Map<string, CategoryGroup>,
      key: string,
      name: string,
      assigned: Bucket | null,
      amount: number,
    ) => {
      const existing = target.get(key);
      if (existing) {
        existing.total90d += amount;
      } else {
        target.set(key, { key, name, total90d: amount, assigned });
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
        if (!INCOME_EXCLUDED_NAMES.has(normalizeName(tx.category?.name))) {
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
        addGroup(unclassified, NO_CATEGORY_KEY, "-", null, amount);
        continue;
      }
      const defaultBucket = DEFAULT_CATEGORY_BUCKETS[normalized];
      if (defaultBucket) {
        totals90d[defaultBucket] += amount;
        continue;
      }
      const assigned = categoryMap[normalized] ?? null;
      if (assigned) {
        totals90d[assigned] += amount;
        addGroup(
          customAssigned,
          normalized,
          tx.category?.name?.trim() || normalized,
          assigned,
          amount,
        );
      } else {
        addGroup(
          unclassified,
          normalized,
          tx.category?.name?.trim() || normalized,
          null,
          amount,
        );
      }
    }

    const monthly = (bucket: Bucket) => totals90d[bucket] * MONTH_FACTOR;
    const avgIncomeMonthly = incomeTotal90d * MONTH_FACTOR;
    const percentOf = (monthlyAmount: number): number | null =>
      avgIncomeMonthly > 0 ? (monthlyAmount / avgIncomeMonthly) * 100 : null;

    const unclassifiedList = [...unclassified.values()].sort(
      (a, b) => b.total90d - a.total90d,
    );
    const customList = [...customAssigned.values()].sort(
      (a, b) => b.total90d - a.total90d,
    );
    const unclassifiedMonthly = unclassifiedList.reduce(
      (sum, group) => sum + group.total90d * MONTH_FACTOR,
      0,
    );

    return {
      monthly,
      avgIncomeMonthly,
      percentOf,
      unclassifiedList,
      customList,
      unclassifiedMonthly,
      count,
    };
  }, [rows, effectiveCurrency, categoryMap]);

  const fmtPct = (pct: number | null): string =>
    pct === null
      ? "—"
      : `${finiteOrZero(pct).toFixed(1).replace(".", language === "id" ? "," : ".")}%`;

  const hasData = analyzed && derived.count > 0;
  const fmt = (value: number) =>
    formatMoney(finiteOrZero(value), effectiveCurrency);

  const unclassifiedPercent = derived.percentOf(derived.unclassifiedMonthly);
  const excludedMonthly = derived.monthly("excluded");
  const excludedPercent = derived.percentOf(excludedMonthly);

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
        <>
          <ToolSection>
            <Skeleton className="h-3.5 w-24 rounded-full" />
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="glass-soft rounded-xl p-3.5 min-w-0 flex flex-col gap-2"
                >
                  <Skeleton className="h-2.5 w-20 max-w-full rounded-full" />
                  <Skeleton className="h-4 w-16 max-w-full rounded-full" />
                  <Skeleton className="h-2.5 w-20 max-w-full rounded-full" />
                </div>
              ))}
              <div className="glass-soft rounded-xl p-3.5 min-w-0 flex flex-col gap-2">
                <Skeleton className="h-2.5 w-20 max-w-full rounded-full" />
                <Skeleton className="h-4 w-24 max-w-full rounded-full" />
              </div>
            </div>
            <Skeleton className="h-2.5 w-64 max-w-full rounded-full" />
            <Skeleton className="h-2.5 w-48 max-w-full rounded-full" />
          </ToolSection>
          <ToolSection>
            <Skeleton className="h-3.5 w-40 max-w-full rounded-full" />
            <div className="flex flex-col gap-2.5">
              {[1, 2].map((i) => (
                <div key={i} className="flex items-center gap-3 min-w-0">
                  <div className="flex-1 flex flex-col gap-2 min-w-0">
                    <Skeleton className="h-3 w-32 max-w-[40vw] rounded-full" />
                    <Skeleton className="h-2.5 w-44 max-w-full rounded-full" />
                  </div>
                  <Skeleton className="h-11 w-40 sm:w-48 shrink-0 rounded-lg" />
                </div>
              ))}
            </div>
          </ToolSection>
        </>
      ) : !analyzed ? (
        <ToolSection>
          <p className="text-xs text-foreground-secondary">
            {t.utilities.toolNoCandidateYet}
          </p>
        </ToolSection>
      ) : null}

      {hasData ? (
        <>
          <ToolSection title={t.utilities.toolResultLabel}>
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              <MetricTile
                label={t.utilities.budgetRatioNeeds}
                value={fmtPct(derived.percentOf(derived.monthly("needs")))}
                sublabel={fmt(derived.monthly("needs"))}
              />
              <MetricTile
                label={t.utilities.budgetRatioWants}
                value={fmtPct(derived.percentOf(derived.monthly("wants")))}
                sublabel={fmt(derived.monthly("wants"))}
              />
              <MetricTile
                label={t.utilities.budgetRatioSavingsDebt}
                value={fmtPct(
                  derived.percentOf(derived.monthly("savingsDebt")),
                )}
                sublabel={fmt(derived.monthly("savingsDebt"))}
              />
              <MetricTile
                label={t.utilities.budgetRatioAvgIncome}
                value={fmt(derived.avgIncomeMonthly)}
              />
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
          </ToolSection>

          {derived.unclassifiedList.length > 0 ||
          derived.customList.length > 0 ? (
            <ToolSection title={t.utilities.budgetRatioUnclassifiedTitle}>
              {derived.unclassifiedList.length > 0 ? (
                <p className="text-[11px] font-semibold text-warning">
                  {t.utilities.budgetRatioUnclassifiedWarning.replace(
                    "{amount}",
                    fmt(derived.unclassifiedMonthly),
                  ).replace("{percent}", fmtPct(unclassifiedPercent))}
                </p>
              ) : null}
              <div className="flex flex-col gap-2.5">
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
                    onAssign={handleAssign}
                  />
                ))}
                {derived.customList.map((group) => (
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
                    onAssign={handleAssign}
                  />
                ))}
              </div>
            </ToolSection>
          ) : null}
        </>
      ) : null}

      {analyzed && !hasData ? (
        <EmptyState
          title={t.utilities.toolNoCandidateYet}
          description={t.utilities.needNoData}
        />
      ) : null}
    </ToolShell>
  );
}
