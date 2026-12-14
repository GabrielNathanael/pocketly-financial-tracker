"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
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
  Check,
  ChevronDown,
  ChevronRight,
  Loader2,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { formatCurrency } from "@/lib/utils/currency";
import { useLanguage } from "@/lib/i18n/language-context";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { getCleanDescription } from "@/lib/utils/description";
import {
  getItemMyTotal,
  normalizeStoredItems,
  parseItemsFromDescription,
  type TransactionItem,
} from "@/lib/utils/transaction-items";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { cn } from "@/lib/utils/cn";
import {
  getUtilityExpenseTransactions,
  type UtilityExpenseTransaction,
} from "@/actions/transactions";
import { searchItemSuggestions, type ItemSuggestion } from "@/actions/utilities";
import { getIntervalDismissals, saveIntervalDismissals } from "@/actions/utilities-needs";
import { readRecentItems, recordRecentItem } from "@/components/utilities/recent-items";
import { Skeleton } from "@/components/ui/skeleton";
import { Mascot } from "@/components/ui/mascot";
import { instantToDateStringInTimeZone, zonedTodayLocalNoon } from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { Input } from "@/components/ui/input";

interface PurchaseIntervalViewProps {
  initialItem?: string;
  initialSearchOpen?: boolean;
}

function dateKeyOf(tx: UtilityExpenseTransaction, timeZone: string): string {
  return instantToDateStringInTimeZone(tx.transaction_date, timeZone);
}

function linesOf(tx: UtilityExpenseTransaction): TransactionItem[] {
  const stored = normalizeStoredItems(tx.items);
  return stored.length > 0 ? stored : parseItemsFromDescription(tx.description);
}

function lineKey(index: number, item: TransactionItem): string {
  return `${index}:${item.name}`;
}

type TxPaymentLegName = {
  account_id?: string;
  account?: { name: string } | null;
};

/**
 * Split-payment leg account names, read defensively: `payments` is only
 * present once getUtilityExpenseTransactions is wired with
 * includePayments (cross-agent follow-up), so this must tolerate its
 * absence on UtilityExpenseTransaction.
 */
function paymentLegsOf(tx: UtilityExpenseTransaction): TxPaymentLegName[] | null {
  const legs = (tx as unknown as { payments?: TxPaymentLegName[] }).payments;
  return legs && legs.length > 1 ? legs : null;
}

function PaymentLegPills({ legs }: { legs: TxPaymentLegName[] }) {
  return (
    <span className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
      {legs.slice(0, 3).map((leg, i) => (
        <span
          key={`${leg.account_id ?? "leg"}-${i}`}
          className="glass-soft flex min-w-0 max-w-full items-center gap-1.5 self-start rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary"
        >
          <span className="truncate">{leg.account?.name ?? ""}</span>
        </span>
      ))}
      {legs.length > 3 && (
        <span className="inline-flex shrink-0 items-center rounded-full bg-foreground/10 px-2 py-0.5 text-[10px] font-bold text-foreground-secondary">
          +{legs.length - 3}
        </span>
      )}
    </span>
  );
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
  tx: UtilityExpenseTransaction;
  lines: TransactionItem[];
  amount: number;
  qty: number | null;
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="py-2.5 min-w-0">
      <div className="text-[9px] font-bold uppercase tracking-wider text-foreground-secondary break-words [overflow-wrap:anywhere]">
        {label}
      </div>
      <div className="text-sm font-bold font-mono tnum text-foreground break-words [overflow-wrap:anywhere] min-w-0 mt-0.5">
        {value}
      </div>
    </div>
  );
}

type PeriodKey = "last30" | "last90" | "last180" | "last365" | "custom";

function presetRange(key: PeriodKey, current: { start: string; end: string }, timeZone: string) {
  const today = zonedTodayLocalNoon(timeZone);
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
  const timeZone = useTimeZone();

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
  const [matches, setMatches] = useState<UtilityExpenseTransaction[]>([]);
  const [isLoading, setIsLoading] = useState(Boolean(initialItem));
  const [isSaving, setIsSaving] = useState(false);
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  const [periodKey, setPeriodKey] = useState<PeriodKey>("last90");
  const [range, setRange] = useState(() =>
    presetRange("last90", { start: "", end: "" }, timeZone),
  );
  const [detailTab, setDetailTab] = useState<"included" | "excluded">("included");

  const matchesCacheRef = useRef<Map<string, UtilityExpenseTransaction[]>>(new Map());
  const applyRequestRef = useRef(0);

  // Horizontal cycle timeline: native touch/wheel scrolling on mobile, plus
  // pointer-drag scrolling with a mouse/pen on desktop.
  const timelineScrollRef = useRef<HTMLDivElement>(null);
  const timelineDragRef = useRef<{
    pointerId: number;
    startX: number;
    startScrollLeft: number;
  } | null>(null);

  const onTimelinePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
    const el = timelineScrollRef.current;
    if (!el) return;
    timelineDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startScrollLeft: el.scrollLeft,
    };
    el.setPointerCapture(e.pointerId);
  };

  const onTimelinePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = timelineDragRef.current;
    const el = timelineScrollRef.current;
    if (!drag || !el || e.pointerId !== drag.pointerId) return;
    el.scrollLeft = drag.startScrollLeft - (e.clientX - drag.startX);
  };

  const endTimelineDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (timelineDragRef.current?.pointerId === e.pointerId) {
      timelineDragRef.current = null;
    }
  };

  const [dismissedTxIds, setDismissedTxIds] = useState<string[]>([]);
  const [savedTxIds, setSavedTxIds] = useState<string[]>([]);
  const [dismissedItemKeys, setDismissedItemKeys] = useState<
    Record<string, string[]>
  >({});
  const [savedItemKeys, setSavedItemKeys] = useState<
    Record<string, string[]>
  >({});

  const fmt = (value: number, cur: string) =>
    maskCurrency(formatCurrency(value, cur), isPrivate);

  const isDirty =
    JSON.stringify(dismissedTxIds) !== JSON.stringify(savedTxIds) ||
    JSON.stringify(dismissedItemKeys) !== JSON.stringify(savedItemKeys);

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
        .catch(() => {
          if (!cancelled) setSuggestions([]);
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
    if (!kw) return;
    // No isLoading guard: the deep-link effect calls this while isLoading is
    // still at its initial `true`, so guarding on that stale state returned
    // forever and left every later search click dead. Latest request wins.
    const requestId = ++applyRequestRef.current;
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
          : getUtilityExpenseTransactions({
              search: kw,
              startDate: rangeToUse.start,
              endDate: rangeToUse.end,
              sort: "date_asc",
              limit: 1000,
              includePayments: true,
            }),
        getIntervalDismissals(kw),
      ]);
      if (!cachedMatches) matchesCacheRef.current.set(cacheKey, data);
      if (applyRequestRef.current !== requestId) return;
      setMatches(data);
      setDismissedTxIds(dismissals.transactionIds);
      setSavedTxIds(dismissals.transactionIds);
      setDismissedItemKeys(dismissals.itemExclusions);
      setSavedItemKeys(dismissals.itemExclusions);
      setScreen("detail");
    } catch {
      if (applyRequestRef.current === requestId) {
        toast.error(t.utilities.toolLoadFailed);
        setScreen("items");
      }
    } finally {
      if (applyRequestRef.current === requestId) setIsLoading(false);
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
    const r = presetRange(key, range, timeZone);
    setRange(r);
    if (appliedKw) void applyKeyword(appliedKw, r);
  };

  const saveDismissals = async () => {
    if (!appliedKw || isSaving || isLoading) return;
    setIsSaving(true);
    try {
      // Item exclusions on wholly-dismissed transactions are redundant.
      const itemExclusions = Object.fromEntries(
        Object.entries(dismissedItemKeys).filter(
          ([txId]) => !dismissedTxIds.includes(txId),
        ),
      );
      const ok = await saveIntervalDismissals(appliedKw, {
        transactionIds: dismissedTxIds,
        itemExclusions,
      });
      if (!ok) {
        toast.error(t.utilities.saveFailed);
        return;
      }
      setSavedTxIds(dismissedTxIds);
      setSavedItemKeys(itemExclusions);
      // The saved payload omits exclusions of wholly-dismissed transactions,
      // so the draft must adopt the same map or isDirty stays true and a
      // later Discard would drop them.
      setDismissedItemKeys(itemExclusions);
      toast.success(t.utilities.groupSavedToast);
    } finally {
      setIsSaving(false);
    }
  };

  const discardDismissals = () => {
    setDismissedTxIds(savedTxIds);
    setDismissedItemKeys(savedItemKeys);
  };

  const analyzed = useMemo<AnalyzedTx[]>(() => {
    if (!appliedKw) return [];
    // A #tag search is resolved server-side against transactions.tags; the
    // tag never appears in item names or the clean description, so the
    // substring re-filter below would drop every server match. Count the
    // full transaction instead.
    const isTagKeyword = appliedKw.startsWith("#");
    const out: AnalyzedTx[] = [];
    matches.forEach((tx) => {
      if (dismissedTxIds.includes(tx.id)) return;
      const lines = linesOf(tx);
      const desc = (getCleanDescription(tx.description) ?? "").toLowerCase();
      const matchingIndexes: number[] = isTagKeyword
        ? []
        : lines
            .map((item, i) =>
              item.name.toLowerCase().includes(appliedKw) ? i : -1,
            )
            .filter((i) => i >= 0);
      const excludedKeys = dismissedItemKeys[tx.id] ?? [];
      const activeMatching = matchingIndexes.filter(
        (i) => !excludedKeys.includes(lineKey(i, lines[i])),
      );

      if (matchingIndexes.length > 0) {
        if (activeMatching.length === 0) return;
        // My actual cost of the matched lines: printed subtotal (already
        // net of per-item discount) reduced to my portion when shared.
        const amount = activeMatching.reduce(
          (sum, i) => sum + getItemMyTotal(lines[i], tx.currency),
          0,
        );
        let qty: number | null = null;
        activeMatching.forEach((i) => {
          const q = parseFloat(lines[i].quantity);
          if (Number.isFinite(q)) qty = (qty ?? 0) + q;
        });
        out.push({ tx, lines, amount, qty });
      } else if (isTagKeyword || desc.includes(appliedKw)) {
        out.push({ tx, lines, amount: Number(tx.amount) || 0, qty: null });
      }
    });
    return out.sort((a, b) =>
      a.tx.transaction_date.localeCompare(b.tx.transaction_date),
    );
  }, [matches, appliedKw, dismissedTxIds, dismissedItemKeys]);

  const dismissedMatches = useMemo(
    () =>
      matches
        .filter((tx) => dismissedTxIds.includes(tx.id))
        .sort((a, b) => b.transaction_date.localeCompare(a.transaction_date)),
    [matches, dismissedTxIds],
  );

  const excludedItemEntries = useMemo(() => {
    const out: Array<{
      tx: UtilityExpenseTransaction;
      item: TransactionItem;
      key: string;
    }> = [];
    matches.forEach((tx) => {
      if (dismissedTxIds.includes(tx.id)) return;
      const lines = linesOf(tx);
      (dismissedItemKeys[tx.id] ?? []).forEach((key) => {
        const index = Number(key.split(":")[0]);
        const item = lines[index];
        if (item && lineKey(index, item) === key) {
          out.push({ tx, item, key });
        }
      });
    });
    return out.sort((a, b) =>
      b.tx.transaction_date.localeCompare(a.tx.transaction_date),
    );
  }, [matches, dismissedTxIds, dismissedItemKeys]);

  const stats = useMemo(() => {
    // One entry per purchase day: two buys on the same day must not create
    // a 0-day gap that skews median/avg/next date.
    const days = [
      ...new Set(analyzed.map((a) => dateKeyOf(a.tx, timeZone))),
    ].sort();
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
  }, [analyzed, timeZone]);

  const dismissTx = (id: string) => {
    setDismissedTxIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  };
  const restoreTx = (id: string) => {
    setDismissedTxIds((prev) => prev.filter((x) => x !== id));
  };
  const dismissItem = (txId: string, key: string) => {
    setDismissedItemKeys((prev) => {
      const current = prev[txId] ?? [];
      if (current.includes(key)) return prev;
      return { ...prev, [txId]: [...current, key] };
    });
  };
  const restoreItem = (txId: string, key: string) => {
    setDismissedItemKeys((prev) => {
      const next = (prev[txId] ?? []).filter((k) => k !== key);
      const copy = { ...prev };
      if (next.length === 0) {
        delete copy[txId];
      } else {
        copy[txId] = next;
      }
      return copy;
    });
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

  const today = zonedTodayLocalNoon(timeZone);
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
          <Input
            type="text"
            value={draft}
            autoFocus
            autoComplete="off"
            maxLength={80}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void applyKeyword(draft, range);
              }
            }}
            placeholder={t.utilities.searchItemPlaceholder}
            leftIcon={<Search className="w-4 h-4" />}
            className="glass-soft pl-10 pr-4 py-2.5 rounded-full text-sm font-medium"
          />
          <div className="flex flex-col">
          {draft.trim().length >= 2 && suggestionsLoading ? (
            <div className="flex flex-col gap-1.5 px-3">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-10 w-full rounded-xl" />
              ))}
            </div>
          ) : draft.trim().length >= 2 ? (
            suggestions.map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={() => void applyKeyword(s.label, range)}
                className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-left hover:bg-surface-subtle transition-colors cursor-pointer"
              >
                <span className="min-w-0 flex-1 line-clamp-2 break-words [overflow-wrap:anywhere] text-xs font-bold text-foreground">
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
                className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-left hover:bg-surface-subtle transition-colors cursor-pointer"
              >
                <span className="min-w-0 flex-1 line-clamp-2 break-words [overflow-wrap:anywhere] text-xs font-bold text-foreground">
                  {label}
                </span>
                <ChevronRight className="w-4 h-4 text-foreground-secondary shrink-0" />
              </button>
            ))
          )}
          {draft.trim().length >= 2 &&
            !suggestionsLoading &&
            suggestions.length === 0 && (
              <div className="flex items-center gap-2 px-3 py-2 min-w-0">
                <Mascot mood="search" interactive={false} showTip={false} className="w-9 shrink-0" />
                <p className="min-w-0 flex-1 text-[11px] text-foreground-secondary break-words [overflow-wrap:anywhere]">
                  {t.utilities.purchaseNoMatch}
                </p>
              </div>
            )}
        </div>
        </div>
      ) : null}
    </BottomSheet>
  );

  // ---- Screen: item cards ----
  if (screen === "items") {
    return (
      <div className="w-full max-w-5xl mx-auto flex flex-col">
        <div className="rounded-2xl bg-surface border border-border flex flex-col overflow-hidden">
        <div className="px-4 py-4 flex items-center gap-3 min-w-0">
          <Link
            href="/utilities"
            aria-label={t.utilities.backToUtilities}
            title={t.utilities.backToUtilities}
            className="w-9 h-9 rounded-full bg-surface-subtle text-foreground-secondary hover:text-foreground cursor-pointer shrink-0 inline-flex items-center justify-center"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div className="flex-1 min-w-0">
            <h1 className="text-base font-bold tracking-tight text-foreground break-words [overflow-wrap:anywhere]">
              {t.utilities.intervalTitle}
            </h1>
            <p className="text-[11px] text-foreground-secondary break-words">
              {t.utilities.intervalPageSubtitle}
            </p>
          </div>
        </div>

        <div className="px-3 py-3">
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="w-full rounded-xl px-3 py-2.5 flex items-center gap-2.5 text-left cursor-pointer hover:bg-surface-subtle transition-colors"
          >
            <Search className="w-4 h-4 text-foreground-secondary shrink-0" />
            <span className="text-xs text-foreground-secondary line-clamp-2 break-words [overflow-wrap:anywhere] min-w-0">
              {t.utilities.searchItemPlaceholder}
            </span>
          </button>
        </div>

        {!recentsLoaded ? (
          <div className="px-2 py-2 flex flex-col">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="flex items-center justify-between gap-3 px-3 py-2.5"
              >
                <Skeleton className="h-4 min-w-0 flex-1 rounded-full" />
                <Skeleton className="w-4 h-4 rounded-full shrink-0" />
              </div>
            ))}
          </div>
        ) : recentItems.length === 0 ? (
          <p className="text-[11px] text-foreground-secondary px-4 py-3.5">
            {t.utilities.purchaseKeywordHint}
          </p>
        ) : (
          <div className="px-2 py-2 flex flex-col">
            {recentItems.map((label) => (
              <button
                key={label}
                type="button"
                onClick={() => void applyKeyword(label, range)}
                className="flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left cursor-pointer hover:bg-surface-subtle transition-colors min-w-0"
              >
                <span className="min-w-0 flex-1 line-clamp-2 break-words [overflow-wrap:anywhere] text-sm font-bold text-foreground">
                  {label}
                </span>
                <ChevronRight className="w-4 h-4 text-foreground-secondary shrink-0" />
              </button>
            ))}
          </div>
        )}
        </div>

        {searchSheet}
      </div>
    );
  }

  // ---- Screen: cycle detail ----
  return (
    <div className={`w-full max-w-3xl mx-auto flex flex-col ${isDirty ? "pb-28" : ""}`}>
      <div className="rounded-2xl bg-surface border border-border flex flex-col overflow-hidden">
      <div className="px-4 py-4 flex items-center gap-3 min-w-0">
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
          <h1 className="text-base font-bold tracking-tight text-foreground break-words [overflow-wrap:anywhere]">
            {appliedKw}
          </h1>
          <p className="text-[11px] text-foreground-secondary break-words">
            {t.utilities.purchasesCount.replace(
              "{count}",
              isLoading ? "…" : String(analyzed.length),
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

      <div className="px-4 py-4 flex flex-col gap-3">
        <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
        {periodChips.map((chip) => (
          <button
            key={chip.key}
            type="button"
            onClick={() => applyPeriod(chip.key)}
            disabled={isLoading}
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
              // Clearing the picker emits ('',''); keep the previous range
              // instead of silently running an all-time query.
              if (!start || !end) return;
              const next = { start, end };
              setRange(next);
              if (appliedKw) void applyKeyword(appliedKw, next);
            }}
            className="w-full"
          />
        )}
        </div>

      {isLoading ? (
        <>
          <div className="px-4 py-4 flex flex-col gap-3">
            <div className="flex flex-col items-start gap-1 min-w-0 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
              <Skeleton className="h-3 w-28 max-w-full rounded-full" />
              <Skeleton className="h-3 w-24 max-w-full rounded-full" />
            </div>
            <Skeleton className="h-2 w-full rounded-full" />
            <div className="flex flex-col items-start gap-1 min-w-0 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
              <Skeleton className="h-3 w-36 max-w-full rounded-full" />
              <Skeleton className="h-3 w-36 max-w-full rounded-full" />
            </div>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-4 px-4 py-2">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="py-2.5 flex flex-col gap-1.5 min-w-0">
                <Skeleton className="h-2.5 w-16 max-w-full rounded-full" />
                <Skeleton className="h-4 w-20 max-w-full rounded-full" />
              </div>
            ))}
          </div>
          <div className="px-4 py-3 flex flex-col gap-5">
            {[1, 2].map((i) => (
              <div key={i} className="flex flex-col items-start gap-1.5 min-w-0 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                <Skeleton className="h-3 w-20 max-w-full rounded-full" />
                <span className="flex flex-col items-start gap-1.5 min-w-0 sm:items-end sm:shrink-0">
                  <Skeleton className="h-3 w-24 max-w-full rounded-full" />
                  <Skeleton className="h-2.5 w-32 max-w-full rounded-full" />
                </span>
              </div>
            ))}
          </div>
          <div className="px-4 py-4 overflow-hidden">
            <div className="flex w-full justify-between gap-1">
              {[1, 2, 3, 4, 5].map((i) => (
                <div
                  key={i}
                  className="flex w-20 shrink-0 flex-col items-center gap-2 px-1"
                >
                  <Skeleton className="h-3 w-3 rounded-full" />
                  <Skeleton className="h-3 w-10 rounded-full" />
                  <Skeleton className="h-2.5 w-12 rounded-full" />
                </div>
              ))}
            </div>
          </div>
          <div className="px-4 py-4 flex gap-1.5">
            <Skeleton className="h-7 w-36 rounded-full" />
            <Skeleton className="h-7 w-32 rounded-full" />
          </div>
          <div className="px-4 py-3 flex flex-col gap-5">
            {[1, 2, 3].map((i) => (
              <div key={i} className="flex flex-col items-start gap-1.5 min-w-0 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                <div className="flex flex-col gap-2 min-w-0">
                  <Skeleton className="h-3 w-44 max-w-full rounded-full" />
                  <Skeleton className="h-2.5 w-28 max-w-full rounded-full" />
                </div>
                <span className="flex items-center gap-1.5 min-w-0 sm:shrink-0">
                  <Skeleton className="h-3.5 w-20 max-w-full rounded-full" />
                  <Skeleton className="w-8 h-8 rounded-full" />
                </span>
              </div>
            ))}
          </div>
        </>
      ) : analyzed.length === 0 ? (
        <div className="flex items-center gap-2.5 px-4 py-4 min-w-0">
          <Mascot mood="shrug" interactive={false} showTip={false} className="w-10 h-10 shrink-0" />
          <p className="min-w-0 flex-1 text-[11px] text-foreground-secondary break-words [overflow-wrap:anywhere]">
            {t.utilities.purchaseNoMatch}
          </p>
        </div>
      ) : (
        <>
          <section className="px-4 py-4 flex flex-col gap-3 min-w-0">
            <div className="flex flex-col items-start gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary min-w-0 break-words [overflow-wrap:anywhere]">
                {t.utilities.predictionTitle}
              </span>
              <span className="font-mono text-[11px] font-bold tnum text-foreground break-words [overflow-wrap:anywhere] min-w-0 sm:shrink-0">
                {cycleStatus}
              </span>
            </div>
            <div className="h-2 rounded-full bg-muted overflow-hidden">
              <div
                className="h-full rounded-full bg-chart-2 transition-all"
                style={{ width: `${cycleProgress ?? 0}%` }}
              />
            </div>
            <div className="flex flex-col gap-0.5 text-[10px] font-mono tnum text-foreground-secondary sm:flex-row sm:items-center sm:justify-between sm:gap-2">
              <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                {t.utilities.lastPurchase}: {formatDay(stats.lastDay)}
              </span>
              <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                {t.utilities.nextEstimated}: {formatDay(stats.nextDay)}
              </span>
            </div>
          </section>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-4 px-4 py-2">
            <Metric label={t.utilities.medianGap} value={formatGap(stats.medianGap)} />
            <Metric label={t.utilities.avgGap} value={formatGap(stats.avgGap)} />
            <Metric label={t.utilities.lastPurchase} value={formatDay(stats.lastDay)} />
            <Metric label={t.utilities.nextEstimated} value={formatDay(stats.nextDay)} />
          </div>

          <div className="px-4 py-3 flex flex-col">
            {Array.from(stats.byCurrency.entries()).map(([cur, s]) => (
              <div
                key={cur}
                className="py-2.5 flex flex-col items-start gap-1 min-w-0 sm:flex-row sm:items-center sm:justify-between sm:gap-2"
              >
                <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0 text-[11px] font-mono text-foreground-secondary break-words [overflow-wrap:anywhere]">
                  <span className="break-words [overflow-wrap:anywhere]">{cur}</span>
                  <span className="break-words [overflow-wrap:anywhere]">{s.count}×</span>
                </span>
                <span className="min-w-0 break-words [overflow-wrap:anywhere] sm:shrink-0 sm:text-right">
                  <span className="block font-mono text-xs font-bold tnum text-foreground break-words [overflow-wrap:anywhere]">
                    -{fmt(s.count > 0 ? s.total / s.count : 0, cur)}
                  </span>
                  <span className="block text-[9px] text-foreground-secondary break-words [overflow-wrap:anywhere]">
                    {t.utilities.avgPerPurchase} {t.utilities.totalLabel} -
                    {fmt(s.total, cur)}
                  </span>
                </span>
              </div>
            ))}
            {stats.qtyTotal != null && (
              <div className="py-2.5 flex flex-col items-start gap-1 min-w-0 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                <span className="min-w-0 text-[11px] font-mono text-foreground-secondary break-words [overflow-wrap:anywhere]">
                  {t.utilities.totalQtyLabel}
                </span>
                <span className="font-mono text-xs font-bold tnum text-foreground break-words [overflow-wrap:anywhere] min-w-0 sm:shrink-0">
                  {formatQty(stats.qtyTotal)}
                </span>
              </div>
            )}
          </div>

          {analyzed.length > 1 && (
            <div className="px-4 py-4">
              <div
                ref={timelineScrollRef}
                onPointerDown={onTimelinePointerDown}
                onPointerMove={onTimelinePointerMove}
                onPointerUp={endTimelineDrag}
                onPointerCancel={endTimelineDrag}
                className="-mx-4 cursor-grab overflow-x-auto px-4 pb-1 select-none active:cursor-grabbing [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                <ol className="relative flex w-full min-w-max items-start justify-between">
                  <span
                    aria-hidden="true"
                    className="absolute left-10 right-10 top-[5px] h-px bg-border"
                  />
                  {analyzed.map((a, i) => {
                    const currentDate = dateKeyOf(a.tx, timeZone);
                    const previousDate =
                      i > 0 ? dateKeyOf(analyzed[i - 1].tx, timeZone) : null;
                    const gap =
                      previousDate == null
                        ? null
                        : differenceInCalendarDays(
                            parseISO(currentDate),
                            parseISO(previousDate),
                          );

                    return (
                      <li
                        key={a.tx.id}
                        className="relative z-10 flex w-20 shrink-0 flex-col items-center gap-2 px-1 text-center"
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "h-3 w-3 rounded-full border border-border-strong bg-surface",
                            i === 0 && "bg-foreground",
                          )}
                        />
                        <span className="w-full break-words [overflow-wrap:anywhere] leading-snug font-mono text-[11px] tnum text-foreground">
                          {format(parseISO(currentDate), "d MMM", {
                            locale: dateFnsLocale,
                          })}
                        </span>
                        <span className="w-full break-words [overflow-wrap:anywhere] leading-snug font-mono text-[10px] tnum text-foreground-secondary">
                          {formatGap(gap)}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            </div>
          )}

          <div className="px-4 py-4 flex gap-1.5">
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
                String(dismissedMatches.length + excludedItemEntries.length),
              )}
            </button>
          </div>

          {detailTab === "included" ? (
            <div className="px-4 py-3 flex flex-col">
              {[...analyzed].reverse().map((a) => {
                const tx = a.tx;
                const expanded = expandedIds.includes(tx.id);
                // Only the counted (keyword-matching) lines are relevant
                // evidence here; other receipt items are noise for this
                // analysis and remain one tap away on the transaction page.
                // Description-only matches count the full transaction, so
                // fall back to showing every line in that case.
                const indexedLines = a.lines.map((item, i) => ({ item, i }));
                const matchingLines = indexedLines.filter(({ item }) =>
                  item.name.toLowerCase().includes(appliedKw),
                );
                const excludedKeysForTx = dismissedItemKeys[tx.id] ?? [];
                const visibleLines =
                  matchingLines.length > 0
                    ? matchingLines.filter(
                        ({ item, i }) =>
                          !excludedKeysForTx.includes(lineKey(i, item)),
                      )
                    : indexedLines;
                return (
                  <div key={tx.id} className="py-2.5">
                    <div
                      className="flex items-center justify-between gap-2 cursor-pointer"
                      onClick={() => a.lines.length > 0 && toggleExpanded(tx.id)}
                    >
                      <div className="flex-1 min-w-0">
                        <Link
                          href={`/transactions/${tx.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="block line-clamp-2 break-words text-xs font-bold text-foreground hover:text-primary"
                        >
                          {getCleanDescription(tx.description) ||
                            tx.category?.name ||
                            t.reports.uncategorized}
                        </Link>
                        <div className="text-[10px] font-mono text-foreground-secondary break-words">
                          {format(parseISO(dateKeyOf(tx, timeZone)), "d MMM yyyy", {
                            locale: dateFnsLocale,
                          })}
                          {a.qty != null ? (
                            <span className="ml-2">x{formatQty(a.qty)}</span>
                          ) : null}
                          {tx.category?.name ? (
                            <span className="ml-2">{tx.category.name}</span>
                          ) : null}
                        </div>
                        {(() => {
                          const legs = paymentLegsOf(tx);
                          return legs ? <PaymentLegPills legs={legs} /> : null;
                        })()}
                      </div>
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span className="text-right min-w-0">
                          <span className="block min-w-0 break-words [overflow-wrap:anywhere] font-mono text-xs font-bold tnum text-foreground">
                            -{fmt(a.amount, tx.currency)}
                          </span>
                        </span>
                        {a.lines.length > 0 && (
                          <ChevronDown
                            className={cn(
                              "w-4 h-4 shrink-0 text-foreground-secondary transition-transform",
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
                          className="w-8 h-8 rounded-full glass-soft inline-flex items-center justify-center text-foreground-secondary hover:text-destructive cursor-pointer shrink-0"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </span>
                    </div>

                    {expanded && visibleLines.length > 0 && (
                      <div className="mt-2 pl-4 flex flex-col gap-1.5">
                        {visibleLines.map(({ item, i }) => (
                          <div
                            key={lineKey(i, item)}
                            className="flex items-center justify-between gap-2 py-1"
                          >
                            <span className="flex-1 break-words text-[11px] font-bold text-foreground min-w-0">
                              {item.name}
                            </span>
                            <span className="flex items-center gap-1.5 min-w-0">
                              <span className="min-w-0 break-words [overflow-wrap:anywhere] text-right font-mono text-[10px] tnum text-foreground-secondary">
                                x{formatQty(parseFloat(item.quantity) || 0)}{" "}
                                {fmt(getItemMyTotal(item, tx.currency), tx.currency)}
                              </span>
                              {matchingLines.length > 0 ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    dismissItem(tx.id, lineKey(i, item))
                                  }
                                  title={t.utilities.excludeItem}
                                  aria-label={t.utilities.excludeItem}
                                  className="w-7 h-7 rounded-full glass-soft inline-flex items-center justify-center text-foreground-secondary hover:text-destructive cursor-pointer shrink-0"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              ) : null}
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
            <div className="px-4 py-3 flex flex-col">
              {dismissedMatches.map((tx) => (
                <div
                  key={tx.id}
                  className="flex items-center justify-between gap-2 py-2.5"
                >
                  <div className="flex-1 min-w-0">
                    <div className="block line-clamp-2 break-words text-xs font-bold text-foreground">
                      {getCleanDescription(tx.description) ||
                        tx.category?.name ||
                        t.reports.uncategorized}
                    </div>
                    <div className="text-[10px] font-mono text-foreground-secondary break-words">
                      {format(parseISO(dateKeyOf(tx, timeZone)), "d MMM yyyy", {
                        locale: dateFnsLocale,
                      })}
                      {tx.category?.name ? (
                        <span className="ml-2">{tx.category.name}</span>
                      ) : null}
                    </div>
                  </div>
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span className="text-right min-w-0">
                      <span className="block min-w-0 break-words [overflow-wrap:anywhere] font-mono text-xs font-bold tnum text-foreground-secondary">
                        -{fmt(Number(tx.amount) || 0, tx.currency)}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => restoreTx(tx.id)}
                      title={t.utilities.restoreTx}
                      aria-label={t.utilities.restoreTx}
                      className="w-8 h-8 rounded-full glass-soft inline-flex items-center justify-center text-foreground-secondary hover:text-foreground cursor-pointer shrink-0"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>
                  </span>
                </div>
              ))}
              {excludedItemEntries.map(({ tx, item, key }) => (
                <div
                  key={`${tx.id}:${key}`}
                  className="flex items-center justify-between gap-2 py-2.5 min-w-0"
                >
                  <div className="flex-1 min-w-0">
                    <div className="block line-clamp-2 break-words text-xs font-bold text-foreground">
                      {item.name}
                    </div>
                    <div className="text-[10px] font-mono text-foreground-secondary break-words">
                      {format(parseISO(dateKeyOf(tx, timeZone)), "d MMM yyyy", {
                        locale: dateFnsLocale,
                      })}
                      <span className="ml-2">
                        {getCleanDescription(tx.description) ||
                          tx.category?.name ||
                          t.reports.uncategorized}
                      </span>
                    </div>
                  </div>
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span className="min-w-0 break-words [overflow-wrap:anywhere] text-right font-mono text-[10px] tnum text-foreground-secondary">
                      {fmt(getItemMyTotal(item, tx.currency), tx.currency)}
                    </span>
                    <button
                      type="button"
                      onClick={() => restoreItem(tx.id, key)}
                      title={t.utilities.restoreItem}
                      aria-label={t.utilities.restoreItem}
                      className="w-8 h-8 rounded-full glass-soft inline-flex items-center justify-center text-foreground-secondary hover:text-foreground cursor-pointer shrink-0"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      </div>

      {isDirty && (
        <div className="fixed bottom-[calc(env(safe-area-inset-bottom,0px)+4.5rem)] md:bottom-4 left-4 right-4 sm:left-auto sm:right-6 sm:w-[380px] z-40 bg-surface border border-border rounded-2xl p-2 flex gap-2 shadow-xl">
          <button
            type="button"
            onClick={discardDismissals}
            disabled={isLoading}
            className="flex-1 px-4 py-2.5 rounded-xl glass text-xs font-bold cursor-pointer inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <RotateCcw className="w-4 h-4" />
            {t.common.cancel}
          </button>
          <button
            type="button"
            onClick={() => void saveDismissals()}
            disabled={isSaving || isLoading}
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
