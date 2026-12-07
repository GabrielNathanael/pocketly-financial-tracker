"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  addDays,
  differenceInCalendarDays,
  format,
  parseISO,
} from "date-fns";
import { id as idLocale, enUS } from "date-fns/locale";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Loader2,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { EnrichedTransaction } from "@/types/database";
import { formatCurrency } from "@/lib/utils/currency";
import { useLanguage } from "@/lib/i18n/language-context";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { getCleanDescription } from "@/lib/utils/description";
import {
  getItemTotal,
  normalizeStoredItems,
  parseItemsFromDescription,
  type TransactionItem,
} from "@/lib/utils/transaction-items";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { cn } from "@/lib/utils/cn";
import { getTransactions } from "@/actions/transactions";
import { searchItemSuggestions, type ItemSuggestion } from "@/actions/utilities";
import { getIntervalDismissals, saveIntervalDismissals } from "@/actions/utilities-needs";
import { readRecentItems, recordRecentItem } from "@/components/utilities/recent-items";
import { Skeleton } from "@/components/ui/skeleton";

interface PurchaseIntervalViewProps {
  initialItem?: string;
  initialSearchOpen?: boolean;
}

function dateKeyOf(tx: EnrichedTransaction): string {
  return tx.transaction_date.slice(0, 10);
}

function linesOf(tx: EnrichedTransaction): TransactionItem[] {
  const stored = normalizeStoredItems(tx.items);
  return stored.length > 0 ? stored : parseItemsFromDescription(tx.description);
}

function lineKey(index: number, item: TransactionItem): string {
  return `${index}:${item.name}`;
}

function medianOf(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function formatQty(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

interface AnalyzedTx {
  tx: EnrichedTransaction;
  lines: TransactionItem[];
  amount: number;
  qty: number | null;
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="glass-soft rounded-lg px-3 py-2.5 min-w-0">
      <div className="text-[9px] font-bold uppercase tracking-wider text-foreground-secondary truncate">
        {label}
      </div>
      <div className="text-sm font-bold font-mono tnum text-foreground truncate mt-0.5">
        {value}
      </div>
    </div>
  );
}

type PeriodKey = "last30" | "last90" | "last180" | "last365" | "custom";

function presetRange(key: PeriodKey, current: { start: string; end: string }) {
  const today = new Date();
  const end = format(today, "yyyy-MM-dd");
  switch (key) {
    case "last30":
      return { start: format(addDays(today, -29), "yyyy-MM-dd"), end };
    case "last180":
      return { start: format(addDays(today, -179), "yyyy-MM-dd"), end };
    case "last365":
      return { start: format(addDays(today, -364), "yyyy-MM-dd"), end };
    case "custom":
      return current;
    default:
      return { start: format(addDays(today, -89), "yyyy-MM-dd"), end };
  }
}

// Purchase Frequency — item cards first. Tapping a frequent item (or picking
// one in the search sheet) opens its cycle detail directly. Dismissals are
// draft edits until Save Changes persists them.
export function PurchaseIntervalView({
  initialItem,
  initialSearchOpen,
}: PurchaseIntervalViewProps) {
  const { t, language } = useLanguage();
  const isPrivate = usePrivacyMode();
  const dateFnsLocale = language === "id" ? idLocale : enUS;

  const [screen, setScreen] = useState<"items" | "detail">(
    initialItem ? "detail" : "items",
  );
  const [recentItems, setRecentItems] = useState<string[]>([]);
  const [recentsLoaded, setRecentsLoaded] = useState(false);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [searchOpen, setSearchOpen] = useState(Boolean(initialSearchOpen));
  const [draft, setDraft] = useState("");
  const [suggestions, setSuggestions] = useState<ItemSuggestion[]>([]);
  const [appliedKw, setAppliedKw] = useState(
    initialItem ? initialItem.trim().toLowerCase() : "",
  );
  const [matches, setMatches] = useState<EnrichedTransaction[]>([]);
  const [isLoading, setIsLoading] = useState(Boolean(initialItem));
  const [isSaving, setIsSaving] = useState(false);
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  const [periodKey, setPeriodKey] = useState<PeriodKey>("last90");
  const [range, setRange] = useState(() =>
    presetRange("last90", { start: "", end: "" }),
  );
  const [detailTab, setDetailTab] = useState<"included" | "excluded">("included");

  const matchesCacheRef = useRef<Map<string, EnrichedTransaction[]>>(new Map());

  const [dismissedTxIds, setDismissedTxIds] = useState<string[]>([]);
  const [savedTxIds, setSavedTxIds] = useState<string[]>([]);

  const fmt = (value: number, cur: string) =>
    maskCurrency(formatCurrency(value, cur), isPrivate);

  const isDirty =
    JSON.stringify(dismissedTxIds) !== JSON.stringify(savedTxIds);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (!cancelled) {
        setRecentItems(readRecentItems());
        setRecentsLoaded(true);
      }
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const q = draft.trim().toLowerCase();
    if (q.length < 2) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setSuggestionsLoading(true);
      void searchItemSuggestions(q)
        .then((result) => {
          if (!cancelled) setSuggestions(result);
        })
        .finally(() => {
          if (!cancelled) setSuggestionsLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [draft]);

  const applyKeyword = async (
    raw: string,
    rangeToUse: { start: string; end: string },
  ) => {
    const kw = raw.trim().toLowerCase();
    if (!kw || isLoading) return;
    recordRecentItem(kw);
    setRecentItems(readRecentItems());
    setDraft(kw);
    setAppliedKw(kw);
    setSearchOpen(false);
    setScreen("detail");
    setExpandedIds([]);
    setDetailTab("included");
    setIsLoading(true);
    try {
      const cacheKey = `${kw}|${rangeToUse.start}|${rangeToUse.end}`;
      const cachedMatches = matchesCacheRef.current.get(cacheKey);
      const [data, dismissals] = await Promise.all([
        cachedMatches
          ? Promise.resolve(cachedMatches)
          : getTransactions({
              type: "expense",
              search: kw,
              startDate: rangeToUse.start,
              endDate: rangeToUse.end,
              sort: "date_asc",
              limit: 1000,
            }),
        getIntervalDismissals(kw),
      ]);
      if (!cachedMatches) matchesCacheRef.current.set(cacheKey, data);
      setMatches(data);
      setDismissedTxIds(dismissals.transactionIds);
      setSavedTxIds(dismissals.transactionIds);
      setScreen("detail");
    } finally {
      setIsLoading(false);
    }
  };

  // Deep links: ?item= opens that item's cycle, ?search=1 opens search.
  useEffect(() => {
    if (!initialItem) return;
    const timer = window.setTimeout(() => {
      void applyKeyword(initialItem, range);
    }, 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyPeriod = (key: PeriodKey) => {
    setPeriodKey(key);
    if (key === "custom") return;
    const r = presetRange(key, range);
    setRange(r);
    if (appliedKw) void applyKeyword(appliedKw, r);
  };

  const saveDismissals = async () => {
    if (!appliedKw || isSaving) return;
    setIsSaving(true);
    try {
      const ok = await saveIntervalDismissals(appliedKw, {
        transactionIds: dismissedTxIds,
        itemExclusions: {},
      });
      if (!ok) {
        toast.error(t.utilities.saveFailed);
        return;
      }
      setSavedTxIds(dismissedTxIds);
      toast.success(t.utilities.groupSavedToast);
    } finally {
      setIsSaving(false);
    }
  };

  const discardDismissals = () => {
    setDismissedTxIds(savedTxIds);
  };

  const analyzed = useMemo<AnalyzedTx[]>(() => {
    if (!appliedKw) return [];
    const out: AnalyzedTx[] = [];
    matches.forEach((tx) => {
      if (dismissedTxIds.includes(tx.id)) return;
      const lines = linesOf(tx);
      const desc = (getCleanDescription(tx.description) ?? "").toLowerCase();
      const matchingIndexes = lines
        .map((item, i) => (item.name.toLowerCase().includes(appliedKw) ? i : -1))
        .filter((i) => i >= 0);
      const activeMatching = matchingIndexes;

      if (matchingIndexes.length > 0) {
        if (activeMatching.length === 0) return;
        const amount = activeMatching.reduce(
          (sum, i) => sum + getItemTotal(lines[i], tx.currency),
          0,
        );
        let qty: number | null = null;
        activeMatching.forEach((i) => {
          const q = parseFloat(lines[i].quantity);
          if (Number.isFinite(q)) qty = (qty ?? 0) + q;
        });
        out.push({ tx, lines, amount, qty });
      } else if (desc.includes(appliedKw)) {
        out.push({ tx, lines, amount: Number(tx.amount) || 0, qty: null });
      }
    });
    return out.sort((a, b) =>
      a.tx.transaction_date.localeCompare(b.tx.transaction_date),
    );
  }, [matches, appliedKw, dismissedTxIds]);

  const dismissedMatches = useMemo(
    () =>
      matches
        .filter((tx) => dismissedTxIds.includes(tx.id))
        .sort((a, b) => b.transaction_date.localeCompare(a.transaction_date)),
    [matches, dismissedTxIds],
  );

  const stats = useMemo(() => {
    const days = analyzed.map((a) => dateKeyOf(a.tx)).sort();
    const gaps = days
      .slice(1)
      .map((day, i) => differenceInCalendarDays(parseISO(day), parseISO(days[i])));
    const med = medianOf(gaps);
    const avg =
      gaps.length > 0
        ? gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length
        : null;
    const lastDay = days[days.length - 1] ?? null;
    const nextDay =
      lastDay && med != null
        ? format(addDays(parseISO(lastDay), med), "yyyy-MM-dd")
        : null;
    const byCurrency = new Map<string, { total: number; count: number }>();
    let qtyTotal: number | null = null;
    analyzed.forEach((a) => {
      const entry = byCurrency.get(a.tx.currency) ?? { total: 0, count: 0 };
      entry.total += a.amount;
      entry.count += 1;
      byCurrency.set(a.tx.currency, entry);
      if (a.qty != null) qtyTotal = (qtyTotal ?? 0) + a.qty;
    });
    return { days, gaps, medianGap: med, avgGap: avg, lastDay, nextDay, byCurrency, qtyTotal };
  }, [analyzed]);

  const dismissTx = (id: string) => {
    setDismissedTxIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  };
  const restoreTx = (id: string) => {
    setDismissedTxIds((prev) => prev.filter((x) => x !== id));
  };

  const toggleExpanded = (id: string) =>
    setExpandedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );

  const formatDay = (day: string | null) =>
    day ? format(parseISO(day), "d MMM yyyy", { locale: dateFnsLocale }) : "—";
  const formatGap = (gap: number | null) =>
    gap != null
      ? t.utilities.gapDays.replace("{days}", String(Math.round(gap * 10) / 10))
      : "—";

  const today = new Date();
  const daysSinceLast =
    stats.lastDay != null
      ? differenceInCalendarDays(today, parseISO(stats.lastDay))
      : null;
  const cycleProgress =
    stats.medianGap != null && stats.medianGap > 0 && daysSinceLast != null
      ? Math.min(100, Math.max(0, (daysSinceLast / stats.medianGap) * 100))
      : null;
  const cycleStatus = (() => {
    if (stats.nextDay == null) return "—";
    const diff = differenceInCalendarDays(parseISO(stats.nextDay), today);
    return diff >= 0
      ? t.utilities.estInDays.replace("{days}", String(diff))
      : t.utilities.estOverdueDays.replace("{days}", String(-diff));
  })();

  const periodChips: { key: PeriodKey; label: string }[] = [
    { key: "last30", label: t.utilities.period30h },
    { key: "last90", label: t.utilities.period90h },
    { key: "last180", label: t.utilities.period6m },
    { key: "last365", label: t.utilities.period1y },
    { key: "custom", label: t.utilities.periodCustom },
  ];

  const searchSheet = (
    <BottomSheet
      isOpen={searchOpen}
      onClose={() => setSearchOpen(false)}
      title={t.utilities.findOtherItem}
      className="!bg-surface !bg-none"
    >
      {searchOpen ? (
        <div className="flex flex-col gap-3 min-w-0">
          <div className="relative">
            <Search className="z-10 w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-foreground-secondary pointer-events-none" />
            <input
              type="text"
              value={draft}
              autoFocus
              autoComplete="off"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void applyKeyword(draft, range);
                }
              }}
              placeholder={t.utilities.searchItemPlaceholder}
              className="glass-soft w-full pl-10 pr-3.5 py-2.5 rounded-xl text-sm font-medium text-foreground placeholder:text-foreground-secondary focus:outline-none focus:border-border-strong transition-colors"
            />
          </div>
          <div className="flex flex-col">
          {draft.trim().length >= 2 && suggestionsLoading ? (
            <div className="flex flex-col gap-1.5 p-1">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-9 w-full rounded-lg" />
              ))}
            </div>
          ) : draft.trim().length >= 2 ? (
            suggestions.map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={() => void applyKeyword(s.label, range)}
                className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-left hover:glass cursor-pointer"
              >
                <span className="truncate text-xs font-bold text-foreground">
                  {s.label}
                </span>
                <span className="font-mono text-[10px] tnum text-foreground-secondary shrink-0">
                  {s.count}×
                </span>
              </button>
            ))
          ) : (
            recentItems.map((label) => (
              <button
                key={label}
                type="button"
                onClick={() => void applyKeyword(label, range)}
                className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-left hover:glass cursor-pointer"
              >
                <span className="truncate text-xs font-bold text-foreground">
                  {label}
                </span>
                <ChevronRight className="w-4 h-4 text-foreground-secondary shrink-0" />
              </button>
            ))
          )}
          {draft.trim().length >= 2 &&
            !suggestionsLoading &&
            suggestions.length === 0 && (
              <p className="text-[11px] text-foreground-secondary px-3 py-2">
                {t.utilities.purchaseNoMatch}
              </p>
            )}
        </div>
        </div>
      ) : null}
    </BottomSheet>
  );

  // ---- Screen: item cards ----
  if (screen === "items") {
    return (
      <div className="w-full max-w-5xl mx-auto flex flex-col gap-6">
        <div className="bg-surface border border-border rounded-2xl px-4 py-3 flex items-center gap-3 min-w-0">
          <Link
            href="/utilities"
            aria-label={t.utilities.backToUtilities}
            title={t.utilities.backToUtilities}
            className="w-9 h-9 rounded-full bg-surface-subtle text-foreground-secondary hover:text-foreground cursor-pointer shrink-0 inline-flex items-center justify-center"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div className="flex-1 min-w-0">
            <h1 className="text-base font-bold tracking-tight text-foreground truncate">
              {t.utilities.intervalTitle}
            </h1>
            <p className="text-[11px] text-foreground-secondary truncate">
              {t.utilities.intervalPageSubtitle}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className="w-full glass-soft rounded-xl px-3.5 py-3 flex items-center gap-2.5 text-left cursor-pointer hover:bg-surface border border-border transition-colors"
        >
          <Search className="w-4 h-4 text-foreground-secondary shrink-0" />
          <span className="text-xs text-foreground-secondary truncate">
            {t.utilities.searchItemPlaceholder}
          </span>
        </button>

        {!recentsLoaded ? (
          <div className="flex flex-col gap-2">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12 w-full rounded-xl" />
            ))}
          </div>
        ) : recentItems.length === 0 ? (
          <p className="text-[11px] text-foreground-secondary px-1">
            {t.utilities.purchaseKeywordHint}
          </p>
        ) : (
          <div className="bg-surface border border-border rounded-2xl flex flex-col divide-y divide-border overflow-hidden">
            {recentItems.map((label) => (
              <button
                key={label}
                type="button"
                onClick={() => void applyKeyword(label, range)}
                className="flex items-center justify-between gap-3 px-4 py-3.5 text-left cursor-pointer hover:bg-surface-subtle transition-colors min-w-0"
              >
                <span className="truncate text-sm font-bold text-foreground">
                  {label}
                </span>
                <ChevronRight className="w-4 h-4 text-foreground-secondary shrink-0" />
              </button>
            ))}
          </div>
        )}

        {searchSheet}
      </div>
    );
  }

  // ---- Screen: cycle detail ----
  return (
    <div className="w-full max-w-3xl mx-auto flex flex-col gap-5">
      <div className="bg-surface border border-border rounded-2xl px-4 py-3 flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={() => setScreen("items")}
          aria-label={t.utilities.backToItems}
          title={t.utilities.backToItems}
          className="w-9 h-9 rounded-full bg-surface-subtle text-foreground-secondary hover:text-foreground cursor-pointer shrink-0 inline-flex items-center justify-center"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div className="flex-1 min-w-0">
          <h1 className="text-base font-bold tracking-tight text-foreground truncate">
            {appliedKw}
          </h1>
          <p className="text-[11px] text-foreground-secondary truncate">
            {t.utilities.purchasesCount.replace(
              "{count}",
              String(analyzed.length),
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          aria-label={t.utilities.findOtherItem}
          title={t.utilities.findOtherItem}
          className="px-3.5 py-2 rounded-full bg-foreground text-foreground-inverse text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 shrink-0"
        >
          <Search className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">
            {t.utilities.findOtherItem}
          </span>
        </button>
      </div>

      <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
        {periodChips.map((chip) => (
          <button
            key={chip.key}
            type="button"
            onClick={() => applyPeriod(chip.key)}
            aria-pressed={periodKey === chip.key}
            className={cn(
              "px-3 py-1.5 rounded-full text-[11px] font-bold cursor-pointer shrink-0 transition-colors",
              periodKey === chip.key
                ? "bg-foreground text-foreground-inverse border border-border-strong"
                : "glass-soft text-foreground-secondary hover:text-foreground",
            )}
          >
            {chip.label}
          </button>
        ))}
      </div>
      {periodKey === "custom" && (
        <DateRangePicker
          startDate={range.start}
          endDate={range.end}
          onChange={(start, end) => {
            const next = { start, end };
            setRange(next);
            if (appliedKw) void applyKeyword(appliedKw, next);
          }}
          className="w-full"
        />
      )}

      {isLoading ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-24 w-full rounded-2xl" />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-14 rounded-lg" />
            ))}
          </div>
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-11 w-full rounded-lg" />
          ))}
        </div>
      ) : analyzed.length === 0 ? (
        <p className="text-[11px] text-foreground-secondary px-1">
          {t.utilities.purchaseNoMatch}
        </p>
      ) : (
        <>
          <section className="glass rounded-2xl p-4 flex flex-col gap-3 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                {t.utilities.predictionTitle}
              </span>
              <span className="font-mono text-[11px] font-bold tnum text-foreground">
                {cycleStatus}
              </span>
            </div>
            <div className="h-2 rounded-full bg-muted overflow-hidden">
              <div
                className="h-full rounded-full bg-chart-2 transition-all"
                style={{ width: `${cycleProgress ?? 0}%` }}
              />
            </div>
            <div className="flex items-center justify-between gap-2 text-[10px] font-mono tnum text-foreground-secondary">
              <span>
                {t.utilities.lastPurchase}: {formatDay(stats.lastDay)}
              </span>
              <span>
                {t.utilities.nextEstimated}: {formatDay(stats.nextDay)}
              </span>
            </div>
          </section>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            <Metric label={t.utilities.medianGap} value={formatGap(stats.medianGap)} />
            <Metric label={t.utilities.avgGap} value={formatGap(stats.avgGap)} />
            <Metric label={t.utilities.lastPurchase} value={formatDay(stats.lastDay)} />
            <Metric label={t.utilities.nextEstimated} value={formatDay(stats.nextDay)} />
          </div>

          <div className="flex flex-col gap-1.5">
            {Array.from(stats.byCurrency.entries()).map(([cur, s]) => (
              <div
                key={cur}
                className="glass-soft rounded-lg px-3 py-2.5 flex items-center justify-between gap-2 min-w-0"
              >
                <span className="flex items-center gap-2 text-[11px] font-mono text-foreground-secondary truncate">
                  <span>{cur}</span>
                  <span>{s.count}×</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block font-mono text-xs font-bold tnum text-foreground">
                    -{fmt(s.count > 0 ? s.total / s.count : 0, cur)}
                  </span>
                  <span className="block text-[9px] text-foreground-secondary">
                    {t.utilities.avgPerPurchase} {t.utilities.totalLabel} -
                    {fmt(s.total, cur)}
                  </span>
                </span>
              </div>
            ))}
            {stats.qtyTotal != null && (
              <div className="glass-soft rounded-lg px-3 py-2.5 flex items-center justify-between gap-2 min-w-0">
                <span className="text-[11px] font-mono text-foreground-secondary truncate">
                  {t.utilities.totalQtyLabel}
                </span>
                <span className="font-mono text-xs font-bold tnum text-foreground shrink-0">
                  {formatQty(stats.qtyTotal)}
                </span>
              </div>
            )}
          </div>

          {analyzed.length > 1 && (
            <div className="flex items-center gap-2 overflow-x-auto snap-x pb-1 -mx-1 px-1">
              {analyzed.map((a, i) => (
                <span key={a.tx.id} className="flex items-center gap-2 shrink-0 snap-start">
                  {i > 0 && (
                    <>
                      <span className="inline-flex items-center rounded-full glass-soft px-2 py-0.5 font-mono text-[10px] font-bold tnum text-foreground-secondary">
                        {t.utilities.daysGapShort.replace(
                          "{days}",
                          String(
                            differenceInCalendarDays(
                              parseISO(dateKeyOf(a.tx)),
                              parseISO(dateKeyOf(analyzed[i - 1].tx)),
                            ),
                          ),
                        )}
                      </span>
                      <ArrowRight className="w-3 h-3 text-foreground-secondary shrink-0" />
                    </>
                  )}
                  <span className="inline-flex items-center rounded-full bg-foreground text-foreground-inverse px-2.5 py-1 text-[11px] font-bold whitespace-nowrap">
                    {format(parseISO(dateKeyOf(a.tx)), "d MMM", {
                      locale: dateFnsLocale,
                    })}
                  </span>
                </span>
              ))}
            </div>
          )}

          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => setDetailTab("included")}
              aria-pressed={detailTab === "included"}
              className={cn(
                "px-3 py-1.5 rounded-full text-[11px] font-bold cursor-pointer transition-colors",
                detailTab === "included"
                  ? "bg-foreground text-foreground-inverse border border-border-strong"
                  : "glass-soft text-foreground-secondary hover:text-foreground",
              )}
            >
              {t.utilities.tabIncluded.replace("{count}", String(analyzed.length))}
            </button>
            <button
              type="button"
              onClick={() => setDetailTab("excluded")}
              aria-pressed={detailTab === "excluded"}
              className={cn(
                "px-3 py-1.5 rounded-full text-[11px] font-bold cursor-pointer transition-colors",
                detailTab === "excluded"
                  ? "bg-foreground text-foreground-inverse border border-border-strong"
                  : "glass-soft text-foreground-secondary hover:text-foreground",
              )}
            >
              {t.utilities.tabExcluded.replace(
                "{count}",
                String(dismissedMatches.length),
              )}
            </button>
          </div>

          {detailTab === "included" ? (
            <div className="flex flex-col divide-y divide-border">
              {[...analyzed].reverse().map((a) => {
                const tx = a.tx;
                const expanded = expandedIds.includes(tx.id);
                return (
                  <div key={tx.id} className="py-2">
                    <div
                      className="flex items-center justify-between gap-2 cursor-pointer"
                      onClick={() => a.lines.length > 0 && toggleExpanded(tx.id)}
                    >
                      <div className="min-w-0">
                        <Link
                          href={`/transactions/${tx.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="block truncate text-xs font-bold text-foreground hover:text-primary"
                        >
                          {getCleanDescription(tx.description) ||
                            tx.category?.name ||
                            t.reports.uncategorized}
                        </Link>
                        <div className="text-[10px] font-mono text-foreground-secondary truncate">
                          {format(parseISO(dateKeyOf(tx)), "d MMM yyyy", {
                            locale: dateFnsLocale,
                          })}
                          {a.qty != null ? <span className="ml-2">x{formatQty(a.qty)}</span> : ""}
                          {tx.category?.name ? <span className="ml-2">{tx.category.name}</span> : ""}
                        </div>
                      </div>
                      <span className="flex items-center gap-1.5 shrink-0">
                        <span className="font-mono text-xs font-bold tnum text-foreground">
                          -{fmt(a.amount, tx.currency)}
                        </span>
                        {a.lines.length > 0 && (
                          <ChevronDown
                            className={cn(
                              "w-4 h-4 text-foreground-secondary transition-transform",
                              expanded && "rotate-180",
                            )}
                          />
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            dismissTx(tx.id);
                          }}
                          title={t.utilities.excludeTx}
                          aria-label={t.utilities.excludeTx}
                          className="p-2 rounded-md glass-soft text-foreground-secondary hover:text-destructive cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </span>
                    </div>

                    {expanded && a.lines.length > 0 && (
                      <div className="mt-1.5 ml-1 pl-3 border-l border-border flex flex-col gap-1">
                        {a.lines.map((item, i) => (
                          <div
                            key={lineKey(i, item)}
                            className="flex items-center justify-between gap-2 py-1"
                          >
                            <span className="truncate text-[11px] font-bold text-foreground min-w-0">
                              {item.name}
                            </span>
                            <span className="font-mono text-[10px] tnum text-foreground-secondary shrink-0">
                              x{formatQty(parseFloat(item.quantity) || 0)}{" "}
                              {fmt(getItemTotal(item, tx.currency), tx.currency)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-col divide-y divide-border">
              {dismissedMatches.map((tx) => (
                <div
                  key={tx.id}
                  className="flex items-center justify-between gap-2 py-2"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-foreground-secondary">
                      {getCleanDescription(tx.description) ||
                        tx.category?.name ||
                        t.reports.uncategorized}
                    </div>
                    <div className="text-[10px] font-mono text-foreground-secondary truncate">
                      {format(parseISO(dateKeyOf(tx)), "d MMM yyyy", {
                        locale: dateFnsLocale,
                      })}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => restoreTx(tx.id)}
                    title={t.utilities.restoreTx}
                    aria-label={t.utilities.restoreTx}
                    className="p-2 rounded-md glass-soft text-foreground-secondary hover:text-foreground cursor-pointer shrink-0"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {isDirty && (
        <div className="fixed bottom-[calc(env(safe-area-inset-bottom,0px)+4.5rem)] sm:bottom-4 left-4 right-4 sm:left-auto sm:right-6 sm:w-[380px] z-40 bg-surface border border-border rounded-2xl p-2 flex gap-2 shadow-xl">
          <button
            type="button"
            onClick={discardDismissals}
            className="flex-1 px-4 py-2.5 rounded-xl glass text-xs font-bold cursor-pointer inline-flex items-center justify-center gap-2"
          >
            <RotateCcw className="w-4 h-4" />
            {t.common.cancel}
          </button>
          <button
            type="button"
            onClick={() => void saveDismissals()}
            disabled={isSaving}
            className="flex-1 px-4 py-2.5 rounded-xl bg-foreground text-foreground-inverse text-xs font-bold cursor-pointer inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {isSaving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Check className="w-4 h-4" />
            )}
            {t.utilities.saveChanges}
          </button>
        </div>
      )}

      {searchSheet}
    </div>
  );
}
