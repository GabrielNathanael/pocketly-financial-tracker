"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { addDays, format, parseISO, startOfMonth } from "date-fns";
import { id as idLocale, enUS } from "date-fns/locale";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { Category } from "@/types/database";
import { formatCurrency } from "@/lib/utils/currency";
import { formatCategoryName } from "@/lib/utils/category-i18n";
import { useLanguage } from "@/lib/i18n/language-context";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { useUnsavedChanges } from "@/lib/context/unsaved-changes-context";
import { getCleanDescription } from "@/lib/utils/description";
import { cn } from "@/lib/utils/cn";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { Skeleton } from "@/components/ui/skeleton";
import { Mascot } from "@/components/ui/mascot";
import { Input } from "@/components/ui/input";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  getUtilityExpenseTransactions,
  type UtilityExpenseTransaction,
} from "@/actions/transactions";
import {
  createSpendingNeed,
  deleteSpendingNeed,
  updateSpendingNeed,
  type ManualTxMeta,
  type SpendingNeed,
} from "@/actions/utilities-needs";
import {
  analyzeSpendingNeed,
  type NeedAnalysisResult,
  type NeedAnalysisRow,
} from "@/actions/need-analysis";
import { instantToDateStringInTimeZone, zonedTodayLocalNoon } from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";

interface NeedAnalysisViewProps {
  categories: Category[];
  initialNeeds: SpendingNeed[];
  initialGroupId?: string;
  initialNew?: boolean;
  initialLoadFailed?: boolean;
}

interface NeedDefinition {
  name: string;
  categoryIds: string[];
  keywords: string[];
  manualIds: string[];
  manualMeta: Record<string, ManualTxMeta>;
  excludedIds: string[];
  excludedItems: Record<string, string[]>;
}

const EMPTY_NEED: NeedDefinition = {
  name: "",
  categoryIds: [],
  keywords: [],
  manualIds: [],
  manualMeta: {},
  excludedIds: [],
  excludedItems: {},
};

function defFromNeed(need: SpendingNeed): NeedDefinition {
  return {
    name: need.name,
    categoryIds: [...need.categoryIds],
    keywords: [...need.keywords],
    manualIds: [...need.manualIds],
    manualMeta: { ...need.manualMeta },
    excludedIds: [...need.excludedIds],
    excludedItems: JSON.parse(
      JSON.stringify(need.excludedItems),
    ) as Record<string, string[]>,
  };
}

function cloneDef(def: NeedDefinition): NeedDefinition {
  return JSON.parse(JSON.stringify(def)) as NeedDefinition;
}

function dateKeyOf(tx: UtilityExpenseTransaction, timeZone: string): string {
  return instantToDateStringInTimeZone(tx.transaction_date, timeZone);
}

type TxPaymentLegName = {
  account_id?: string;
  account?: { name: string } | null;
};

/**
 * Split-payment leg account names, read defensively: the need-analysis action
 * embeds legs, but the manual-search rows only carry them when
 * getUtilityExpenseTransactions is called with includePayments.
 */
function paymentLegsOf(tx: {
  payments?: TxPaymentLegName[];
}): TxPaymentLegName[] | null {
  const legs = tx.payments;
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

function NeedRow({
  row,
  expanded,
  onToggleExpanded,
  onToggleItem,
  action,
  hideExcludedLines = false,
}: {
  row: NeedAnalysisRow;
  expanded: boolean;
  onToggleExpanded: () => void;
  onToggleItem: (key: string, excluded: boolean) => void;
  action: { title: string; onClick: () => void; icon: ReactNode };
  /** Included tab: excluded lines live in the Excluded tab instead of dimmed here. */
  hideExcludedLines?: boolean;
}) {
  const { t, language } = useLanguage();
  const isPrivate = usePrivacyMode();
  const dateFnsLocale = language === "id" ? idLocale : enUS;
  const fmt = (value: number, cur: string) =>
    maskCurrency(formatCurrency(value, cur), isPrivate);
  const { tx, lines, excludedKeys, effective: effectiveAmount } = row;
  const fullAmount = Number(tx.amount) || 0;
  const visibleLines = hideExcludedLines
    ? lines.filter((item) => !excludedKeys.includes(item.key))
    : lines;

  return (
    <div className="py-2.5">
      <div
        className="flex items-center justify-between gap-2 cursor-pointer"
        onClick={() => visibleLines.length > 0 && onToggleExpanded()}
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
            {format(parseISO(row.dateKey), "d MMM yyyy", {
              locale: dateFnsLocale,
            })}
            {tx.category?.name ? <span className="ml-2">{tx.category.name}</span> : ""}
          </div>
          {(() => {
            const legs = paymentLegsOf(tx);
            return legs ? <PaymentLegPills legs={legs} /> : null;
          })()}
        </div>
        <span className="flex items-center gap-1.5 min-w-0">
          <span className="text-right min-w-0">
            <span className="block min-w-0 break-words [overflow-wrap:anywhere] font-mono text-xs font-bold tnum text-foreground">
              -{fmt(effectiveAmount, tx.currency)}
            </span>
            {effectiveAmount !== fullAmount && (
              <span className="block min-w-0 break-words [overflow-wrap:anywhere] font-mono text-[9px] tnum text-foreground-secondary line-through">
                -{fmt(fullAmount, tx.currency)}
              </span>
            )}
          </span>
          {visibleLines.length > 0 && (
            <ChevronDown
              className={cn(
                "w-4 h-4 text-foreground-secondary shrink-0 transition-transform",
                expanded && "rotate-180",
              )}
            />
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              action.onClick();
            }}
            title={action.title}
            aria-label={action.title}
            className="w-8 h-8 rounded-full glass-soft inline-flex items-center justify-center text-foreground-secondary hover:text-destructive cursor-pointer shrink-0"
          >
            {action.icon}
          </button>
        </span>
      </div>

      {expanded && visibleLines.length > 0 && (
        <div className="mt-2 pl-4 flex flex-col gap-1.5">
          {visibleLines.map((item) => {
            const key = item.key;
            const excluded = excludedKeys.includes(key);
            return (
              <div
                key={key}
                className={cn(
                  "flex items-center justify-between gap-2 py-1",
                  excluded && "opacity-50",
                )}
              >
                <span
                  className={cn(
                    "flex-1 break-words text-[11px] font-bold text-foreground min-w-0",
                    excluded && "line-through",
                  )}
                >
                  {item.name}
                </span>
                <span className="flex items-center gap-1.5 min-w-0">
                  <span className="min-w-0 break-words [overflow-wrap:anywhere] text-right font-mono text-[10px] tnum text-foreground-secondary">
                    {fmt(item.myTotal, tx.currency)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onToggleItem(key, excluded)}
                    title={
                      excluded ? t.utilities.restoreItem : t.utilities.excludeItem
                    }
                    aria-label={
                      excluded ? t.utilities.restoreItem : t.utilities.excludeItem
                    }
                    className="w-7 h-7 rounded-full glass-soft inline-flex items-center justify-center text-foreground-secondary hover:text-foreground cursor-pointer shrink-0"
                  >
                    {excluded ? (
                      <RotateCcw className="w-3 h-3" />
                    ) : (
                      <X className="w-3 h-3" />
                    )}
                  </button>
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface AnalysisSnapshot {
  def: NeedDefinition;
  range: { start: string; end: string };
  result: NeedAnalysisResult;
}

type PeriodKey = "this_month" | "last30" | "last90" | "all" | "custom";

function presetRange(key: PeriodKey, current: { start: string; end: string }, timeZone: string) {
  const today = zonedTodayLocalNoon(timeZone);
  const end = format(today, "yyyy-MM-dd");
  switch (key) {
    case "last30":
      return { start: format(addDays(today, -29), "yyyy-MM-dd"), end };
    case "last90":
      return { start: format(addDays(today, -89), "yyyy-MM-dd"), end };
    case "all":
      return { start: "2000-01-01", end };
    case "custom":
      return current;
    default:
      return { start: format(startOfMonth(today), "yyyy-MM-dd"), end };
  }
}

const labelClassName =
  "text-[10px] font-bold uppercase tracking-wider text-foreground-secondary";

const inputClassName =
  "glass-soft w-full px-4 py-2.5 rounded-full text-xs font-medium text-foreground placeholder:text-foreground-secondary focus:outline-none focus:border-border-strong transition-colors";

// Spending by Group - pocket cards first. Tapping a card opens its analysis
// detail directly; definitions are edited in a sheet/drawer (Save or
// Save & Analyze in its sticky footer). Analyze itself never writes.
export function NeedAnalysisView({
  categories,
  initialNeeds,
  initialGroupId,
  initialNew,
  initialLoadFailed,
}: NeedAnalysisViewProps) {
  const { t, language } = useLanguage();
  const isPrivate = usePrivacyMode();
  const dateFnsLocale = language === "id" ? idLocale : enUS;
  const timeZone = useTimeZone();

  const initialNeed = initialGroupId
    ? initialNeeds.find((n) => n.id === initialGroupId)
    : undefined;
  const [screen, setScreen] = useState<"pockets" | "detail">(
    initialNeed ? "detail" : "pockets",
  );
  const [needsList, setNeedsList] = useState<SpendingNeed[]>(initialNeeds);
  const [selectedId, setSelectedId] = useState(initialNeed?.id ?? "");
  const [draft, setDraft] = useState<NeedDefinition>(() =>
    initialNeed ? defFromNeed(initialNeed) : cloneDef(EMPTY_NEED),
  );
  const [savedDraft, setSavedDraft] = useState<NeedDefinition>(() =>
    initialNeed ? defFromNeed(initialNeed) : cloneDef(EMPTY_NEED),
  );
  const [formOpen, setFormOpen] = useState(
    () => Boolean(initialNew) && !initialGroupId,
  );
  const [keywordDraft, setKeywordDraft] = useState("");
  const [catQuery, setCatQuery] = useState("");
  const [catOpen, setCatOpen] = useState(false);
  const [manualQuery, setManualQuery] = useState("");
  const [manualResults, setManualResults] = useState<UtilityExpenseTransaction[]>([]);
  const [manualLoading, setManualLoading] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [periodKey, setPeriodKey] = useState<PeriodKey>("this_month");
  const [range, setRange] = useState(() => presetRange("this_month", { start: "", end: "" }, timeZone));
  const [applied, setApplied] = useState<AnalysisSnapshot | null>(null);
  const [detailTab, setDetailTab] = useState<"included" | "excluded">("included");
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SpendingNeed | null>(null);

  const fmt = (value: number, cur: string) =>
    maskCurrency(formatCurrency(value, cur), isPrivate);

  const isDirty = JSON.stringify(draft) !== JSON.stringify(savedDraft);
  const hasRules =
    draft.categoryIds.length > 0 ||
    draft.keywords.length > 0 ||
    draft.manualIds.length > 0;
  const nameValid = draft.name.trim().length > 0;

  // Combobox kategori selalu mulai bersih setiap form ditutup.
  const [prevFormOpen, setPrevFormOpen] = useState(formOpen);
  if (formOpen !== prevFormOpen) {
    setPrevFormOpen(formOpen);
    if (!formOpen) {
      setCatOpen(false);
      setCatQuery("");
    }
  }

  useEffect(() => {
    const q = manualQuery.trim();
    if (q.length < 2) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setManualLoading(true);
      void getUtilityExpenseTransactions({
        search: q,
        sort: "date_desc",
        limit: 12,
        includePayments: true,
      })
        .then((data) => {
          if (!cancelled) setManualResults(data);
        })
        .catch(() => {
          if (!cancelled) setManualResults([]);
        })
        .finally(() => {
          if (!cancelled) setManualLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [manualQuery]);

  const analysisCacheRef = useRef<Map<string, NeedAnalysisResult>>(new Map());
  const analysisRequestRef = useRef(0);

  const analyzeWith = async (
    def: NeedDefinition,
    rangeToUse: { start: string; end: string },
    opts?: { keepView?: boolean },
  ) => {
    // Latest request wins: a slow older response must not overwrite a newer
    // analysis. Bumped before the cache check so a cache hit also
    // invalidates any in-flight request.
    const requestId = ++analysisRequestRef.current;
    const cacheKey = JSON.stringify({
      def,
      s: rangeToUse.start,
      e: rangeToUse.end,
    });
    const showResult = (result: NeedAnalysisResult) => {
      setApplied({ def: cloneDef(def), range: { ...rangeToUse }, result });
      if (!opts?.keepView) {
        setExpandedIds([]);
        setDetailTab("included");
        setScreen("detail");
      }
    };
    const cached = analysisCacheRef.current.get(cacheKey);
    if (cached) {
      showResult(cached);
      setIsAnalyzing(false);
      return;
    }
    setIsAnalyzing(true);
    try {
      // All matching, exclusion, charge reconciliation and averaging happen
      // in the action; the view only renders its result.
      const result = await analyzeSpendingNeed({
        categoryIds: def.categoryIds,
        keywords: def.keywords,
        manualIds: def.manualIds,
        excludedIds: def.excludedIds,
        excludedItems: def.excludedItems,
        startDate: rangeToUse.start,
        endDate: rangeToUse.end,
      });
      analysisCacheRef.current.set(cacheKey, result);
      if (analysisRequestRef.current !== requestId) return;
      showResult(result);
    } catch {
      if (analysisRequestRef.current !== requestId) return;
      toast.error(t.utilities.toolLoadFailed);
      if (!applied) setScreen("pockets");
    } finally {
      if (analysisRequestRef.current === requestId) setIsAnalyzing(false);
    }
  };

  /** Re-run the analysis for an edited definition, keeping the current view. */
  const rerunWith = (def: NeedDefinition) => {
    if (!applied) return;
    void analyzeWith(def, applied.range, { keepView: true });
  };

  const openDetail = (need: SpendingNeed) => {
    const def = defFromNeed(need);
    setSelectedId(need.id);
    setDraft(cloneDef(def));
    setSavedDraft(cloneDef(def));
    setFormOpen(false);
    setOpenMenuId(null);
    const r = presetRange("this_month", range, timeZone);
    setPeriodKey("this_month");
    setRange(r);
    setScreen("detail");
    void analyzeWith(def, r);
  };

  const openEditor = (need: SpendingNeed | null) => {
    setOpenMenuId(null);
    if (need) {
      setSelectedId(need.id);
      setDraft(defFromNeed(need));
      setSavedDraft(defFromNeed(need));
    } else {
      setSelectedId("");
      setDraft(cloneDef(EMPTY_NEED));
      setSavedDraft(cloneDef(EMPTY_NEED));
    }
    setManualOpen(false);
    setExpandedIds([]);
    setFormOpen(true);
  };

  // Deep links from the Tools home: ?group=<id> opens that group's analysis,
  // ?new=1 opens the editor for a fresh group.
  useEffect(() => {
    if (!initialGroupId) return;
    const timer = window.setTimeout(() => {
      const need = initialNeeds.find((n) => n.id === initialGroupId);
      if (need) openDetail(need);
    }, 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const persistDraft = async (def: NeedDefinition): Promise<SpendingNeed | null> => {
    const saved = selectedId
      ? await updateSpendingNeed(selectedId, def)
      : await createSpendingNeed(def);
    if (!saved) return null;
    setNeedsList((prev) => {
      const exists = prev.some((n) => n.id === saved.id);
      return exists
        ? prev.map((n) => (n.id === saved.id ? saved : n))
        : [saved, ...prev];
    });
    setSelectedId(saved.id);
    const savedDef = defFromNeed(saved);
    setDraft(cloneDef(savedDef));
    setSavedDraft(cloneDef(savedDef));
    return saved;
  };

  const handleSave = async (thenAnalyze: boolean): Promise<boolean> => {
    if (isSaving) return false;
    if (!nameValid) {
      toast.error(t.utilities.nameRequired);
      return false;
    }
    setIsSaving(true);
    try {
      const saved = await persistDraft(draft);
      if (!saved) {
        toast.error(t.utilities.saveFailed);
        return false;
      }
      toast.success(t.utilities.groupSavedToast);
      setFormOpen(false);
      if (thenAnalyze) {
        void analyzeWith(defFromNeed(saved), range);
      }
      return true;
    } finally {
      setIsSaving(false);
    }
  };

  // --- Unsaved-changes guard ----------------------------------------------
  useUnsavedChanges({
    dirty: isDirty,
    onSave: () => handleSave(false),
    onDiscard: () => setDraft(cloneDef(savedDraft)),
  });

  const applyPeriod = (key: PeriodKey) => {
    setPeriodKey(key);
    if (key === "custom") return;
    const r = presetRange(key, range, timeZone);
    setRange(r);
    void analyzeWith(draft, r);
  };

  const goToPockets = () => {
    if (isDirty) {
      setShowDiscardConfirm(true);
      return;
    }
    setScreen("pockets");
    setApplied(null);
  };

  const removeTarget = async () => {
    if (!deleteTarget) return;
    const ok = await deleteSpendingNeed(deleteTarget.id);
    setDeleteTarget(null);
    setOpenMenuId(null);
    if (!ok) {
      toast.error(t.utilities.saveFailed);
      return;
    }
    setNeedsList((prev) => prev.filter((n) => n.id !== deleteTarget.id));
    if (selectedId === deleteTarget.id) {
      setSelectedId("");
      setDraft(cloneDef(EMPTY_NEED));
      setSavedDraft(cloneDef(EMPTY_NEED));
      setApplied(null);
      setFormOpen(false);
      setScreen("pockets");
    }
  };

  // The action already matched, excluded, reconciled charges and averaged;
  // these are plain reads of its result (no duplicated math here).
  const resultRows = applied?.result.rows ?? [];
  const statsByCurrency = applied?.result.stats ?? [];
  const excludedTxs = applied?.result.excludedRows ?? [];

  // A row whose lines are all excluded no longer contributes anything to the
  // Included tab; its items are listed under Excluded instead.
  const includedRows = resultRows.filter(
    (row) =>
      row.lines.length === 0 ||
      row.lines.some((line) => !row.excludedKeys.includes(line.key)),
  );

  // Item-level exclusions are shown in the Excluded tab (same pattern as
  // Buying Cycle), not as dimmed lines inside the Included rows.
  const excludedItemEntries = useMemo(() => {
    const out: Array<{
      row: NeedAnalysisRow;
      item: NeedAnalysisRow["lines"][number];
      key: string;
    }> = [];
    for (const row of applied?.result.rows ?? []) {
      for (const key of row.excludedKeys) {
        const item = row.lines.find((line) => line.key === key);
        if (item) out.push({ row, item, key });
      }
    }
    return out;
  }, [applied]);

  const toggleCategory = (id: string) => {
    setDraft({
      ...draft,
      categoryIds: draft.categoryIds.includes(id)
        ? draft.categoryIds.filter((c) => c !== id)
        : [...draft.categoryIds, id],
    });
  };

  const addKeyword = () => {
    const kw = keywordDraft.trim();
    if (!kw) return;
    if (!draft.keywords.some((k) => k.toLowerCase() === kw.toLowerCase())) {
      setDraft({ ...draft, keywords: [...draft.keywords, kw] });
    }
    setKeywordDraft("");
  };

  const addManual = (tx: UtilityExpenseTransaction) => {
    setDraft({
      ...draft,
      manualIds: draft.manualIds.includes(tx.id)
        ? draft.manualIds
        : [...draft.manualIds, tx.id],
      manualMeta: {
        ...draft.manualMeta,
        [tx.id]: {
          description:
            getCleanDescription(tx.description) || tx.category?.name || "",
          dateKey: dateKeyOf(tx, timeZone),
          currency: tx.currency,
          amount: Number(tx.amount) || 0,
          categoryName: tx.category?.name,
        },
      },
      excludedIds: draft.excludedIds.filter((x) => x !== tx.id),
    });
  };

  const toggleItemExcluded = (
    txId: string,
    key: string,
    excluded: boolean,
  ) => {
    // Start from the keys the action resolved (stable ids, legacy keys
    // migrated), so the saved list is normalized on the first toggle.
    const row = applied
      ? [...applied.result.rows, ...applied.result.excludedRows].find(
          (r) => r.tx.id === txId,
        )
      : undefined;
    const current = row?.excludedKeys ?? draft.excludedItems[txId] ?? [];
    const nextKeys = excluded
      ? current.filter((k) => k !== key)
      : [...new Set([...current, key])];
    const nextDef: NeedDefinition = {
      ...draft,
      excludedItems: { ...draft.excludedItems, [txId]: nextKeys },
    };
    setDraft(nextDef);
    rerunWith(nextDef);
  };

  const excludeTransaction = (id: string) => {
    const nextDef: NeedDefinition = {
      ...draft,
      excludedIds: [...new Set([...draft.excludedIds, id])],
    };
    setDraft(nextDef);
    rerunWith(nextDef);
  };

  const restoreTransaction = (id: string) => {
    const nextDef: NeedDefinition = {
      ...draft,
      excludedIds: draft.excludedIds.filter((x) => x !== id),
    };
    setDraft(nextDef);
    rerunWith(nextDef);
  };

  const toggleExpanded = (id: string) =>
    setExpandedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );


  const filteredCategories = useMemo(() => {
    const q = catQuery.trim().toLowerCase();
    const list = q
      ? categories.filter((c) =>
          formatCategoryName(c.name, language).toLowerCase().includes(q),
        )
      : categories;
    return list;
  }, [categories, catQuery, language]);

  const selectedCategories = useMemo(
    () => categories.filter((c) => draft.categoryIds.includes(c.id)),
    [categories, draft.categoryIds],
  );

  const periodChips: { key: PeriodKey; label: string }[] = [
    { key: "this_month", label: t.utilities.periodThisMonth },
    { key: "last30", label: t.utilities.period30h },
    { key: "last90", label: t.utilities.period90h },
    { key: "all", label: t.utilities.periodAll },
    { key: "custom", label: t.utilities.periodCustom },
  ];

  const formSheet = (
    <BottomSheet
      isOpen={formOpen}
      onClose={() => setFormOpen(false)}
      title={
        selectedId
          ? t.utilities.editingGroup.replace(
              "{name}",
              draft.name || t.utilities.needTitle,
            )
          : t.utilities.newGroupUnsaved
      }
      className="!bg-surface !bg-none"
    >
      {formOpen ? (
        <div className="flex flex-col gap-5 min-w-0">
          <div className="flex flex-col gap-1">
            <label className={labelClassName}>
              {t.utilities.needNameLabel}
            </label>
            <Input
              type="text"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder={t.utilities.needNamePlaceholder}
              className={inputClassName}
            />
          </div>

          <div className="flex flex-col gap-1">
            <label className={labelClassName}>
              {t.utilities.categoriesLabel}
            </label>
            <PopoverPrimitive.Root
              open={catOpen}
              onOpenChange={(next) => {
                setCatOpen(next);
                if (!next) setCatQuery("");
              }}
            >
              <PopoverPrimitive.Trigger asChild>
                <div
                  role="button"
                  tabIndex={0}
                  aria-haspopup="listbox"
                  aria-expanded={catOpen}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setCatOpen((v) => !v);
                    }
                  }}
                  className="glass-soft flex w-full cursor-pointer flex-col gap-2 rounded-2xl px-3.5 py-3 text-xs font-medium text-foreground transition-colors focus:border-border-strong focus:outline-none"
                >
                  {selectedCategories.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {selectedCategories.map((c) => (
                        <span
                          key={c.id}
                          className="inline-flex max-w-full items-center gap-1 rounded-full border border-border-strong bg-surface px-3 py-1.5 text-[11px] font-bold text-foreground"
                        >
                          <span className="min-w-0 whitespace-normal break-words">
                            {formatCategoryName(c.name, language)}
                          </span>
                          <button
                            type="button"
                            aria-label={formatCategoryName(c.name, language)}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleCategory(c.id);
                            }}
                            className="shrink-0 cursor-pointer text-foreground-secondary hover:text-destructive"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="flex w-full items-center gap-2">
                    <Search className="h-3.5 w-3.5 shrink-0 text-foreground-secondary" />
                    <span className="min-w-0 flex-1 break-words text-left text-foreground-secondary">
                      {t.quickAdd.searchCategory}
                    </span>
                    <ChevronDown
                      className={cn(
                        "h-4 w-4 shrink-0 text-foreground-secondary transition-transform",
                        catOpen && "rotate-180",
                      )}
                    />
                  </div>
                </div>
              </PopoverPrimitive.Trigger>
              <PopoverPrimitive.Portal>
                <PopoverPrimitive.Content
                  align="start"
                  sideOffset={4}
                  className="glass-soft z-[60] w-[var(--radix-popover-trigger-width)] min-w-52 max-w-sm overflow-hidden rounded-xl p-1 text-foreground animate-in fade-in-0 zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2"
                >
                  <div className="mb-1 border-b border-border p-1 pb-1.5">
                    <div className="relative flex items-center">
                      <Search className="pointer-events-none absolute left-2.5 z-10 h-3.5 w-3.5 text-foreground-secondary" />
                      <input
                        type="text"
                        value={catQuery}
                        onChange={(e) => setCatQuery(e.target.value)}
                        placeholder={t.quickAdd.searchCategory}
                        className="w-full rounded-md py-1.5 pl-8 pr-7 text-xs text-foreground glass placeholder:text-foreground-secondary transition-all focus:border-border-strong focus:outline-none"
                      />
                      {catQuery && (
                        <button
                          type="button"
                          aria-label={t.common.close}
                          onClick={() => setCatQuery("")}
                          className="absolute right-2 flex h-6 w-6 items-center justify-center rounded-full text-foreground-secondary hover:text-foreground"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex max-h-60 flex-col gap-0.5 overflow-y-auto overscroll-contain p-0.5">
                    {filteredCategories.length === 0 ? (
                      <div className="py-4 text-center text-xs text-foreground-secondary">
                        {t.quickAdd.noCategoryFound}
                      </div>
                    ) : (
                      filteredCategories.map((c) => {
                        const checked = draft.categoryIds.includes(c.id);
                        return (
                          <button
                            key={c.id}
                            type="button"
                            role="checkbox"
                            aria-checked={checked}
                            onClick={() => toggleCategory(c.id)}
                            className={cn(
                              "relative flex min-h-11 w-full cursor-pointer select-none items-center gap-2 rounded-md py-1.5 pl-2.5 pr-2.5 text-left text-xs outline-none transition-colors",
                              checked
                                ? "font-semibold glass-soft text-foreground"
                                : "text-foreground-secondary hover:glass-soft hover:text-foreground",
                            )}
                          >
                            <span
                              aria-hidden="true"
                              className={cn(
                                "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                                checked
                                  ? "border-border-strong bg-surface text-foreground"
                                  : "border-border text-transparent",
                              )}
                            >
                              <Check className="h-3 w-3" strokeWidth={3} />
                            </span>
                            <span className="min-w-0 flex-1 font-semibold">
                              {formatCategoryName(c.name, language)}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                  {selectedCategories.length > 0 && (
                    <div className="flex items-center justify-between border-t border-border px-2.5 pb-1 pt-2">
                      <span className="text-[11px] font-bold text-foreground-secondary">
                        {t.utilities.categoriesSelectedCount.replace(
                          "{count}",
                          String(selectedCategories.length),
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setDraft({ ...draft, categoryIds: [] })
                        }
                        className="cursor-pointer text-[11px] font-bold text-foreground-secondary hover:text-destructive"
                      >
                        {t.utilities.categoriesClearAll}
                      </button>
                    </div>
                      )}
                </PopoverPrimitive.Content>
              </PopoverPrimitive.Portal>
            </PopoverPrimitive.Root>
          </div>

          <div className="flex flex-col gap-1">
            <label className={labelClassName}>
              {t.utilities.keywordsLabel}
            </label>
            {draft.keywords.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-1.5">
                {draft.keywords.map((kw) => (
                  <span
                    key={kw}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-surface border border-border-strong text-[11px] font-bold text-foreground"
                  >
                    {kw}
                    <button
                      type="button"
                      aria-label={kw}
                      onClick={() =>
                        setDraft({
                          ...draft,
                          keywords: draft.keywords.filter((k) => k !== kw),
                        })
                      }
                      className="cursor-pointer text-foreground-secondary hover:text-destructive"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="flex items-center gap-2">
              <Input
                type="text"
                value={keywordDraft}
                onChange={(e) => setKeywordDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addKeyword();
                  }
                }}
                placeholder={t.utilities.keywordPlaceholder}
                className="glass-soft px-4 py-2.5 rounded-full text-xs font-medium"
              />
              <button
                type="button"
                onClick={addKeyword}
                className="px-4 py-2.5 rounded-full glass text-xs font-bold cursor-pointer hover:bg-surface border border-border shrink-0"
              >
                {t.utilities.addKeyword}
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <button
              type="button"
              onClick={() => setManualOpen((v) => !v)}
              aria-expanded={manualOpen}
              className="flex items-center justify-between gap-2 cursor-pointer py-0.5"
            >
              <span className={labelClassName}>
                {t.utilities.manualLabel}
                {draft.manualIds.length > 0 && (
                  <span className="ml-1.5 inline-flex items-center rounded-full glass-soft px-2 py-0.5 text-[10px] font-bold normal-case tracking-normal text-foreground">
                    {draft.manualIds.length}
                  </span>
                )}
              </span>
              <ChevronDown
                className={cn(
                  "w-4 h-4 text-foreground-secondary transition-transform",
                  manualOpen && "rotate-180",
                )}
              />
            </button>
            {manualOpen && (
              <>
                <div className="mt-1">
                  <Input
                    type="text"
                    value={manualQuery}
                    onChange={(e) => setManualQuery(e.target.value)}
                    placeholder={t.utilities.manualSearchPlaceholder}
                    leftIcon={<Search className="w-4 h-4" />}
                    className="glass-soft pl-10 pr-4 py-2.5 rounded-full text-xs font-medium"
                  />
                </div>
                {manualQuery.trim().length >= 2 && (
                  <div className="rounded-2xl bg-surface-subtle px-3 py-1.5 flex flex-col max-h-56 overflow-y-auto">
                    {manualLoading ? (
                      <div className="flex flex-col gap-1.5 py-2">
                        {[1, 2, 3].map((i) => (
                          <Skeleton key={i} className="h-11 w-full rounded-full" />
                        ))}
                      </div>
                    ) : manualResults.length === 0 ? (
                      <p className="text-[11px] text-foreground-secondary py-2 px-1">
                        {t.utilities.noManualResults}
                      </p>
                    ) : (
                      manualResults.map((tx) => {
                        const added = draft.manualIds.includes(tx.id);
                        return (
                          <div
                            key={tx.id}
                            className="flex items-center justify-between gap-2 py-2"
                          >
                            <div className="flex-1 min-w-0">
                              <div className="line-clamp-2 break-words text-xs font-bold text-foreground">
                                {getCleanDescription(tx.description) ||
                                  tx.category?.name ||
                                  t.reports.uncategorized}
                              </div>
                              <div className="text-[10px] font-mono text-foreground-secondary break-words">
                                {format(parseISO(dateKeyOf(tx, timeZone)), "d MMM yyyy", {
                                  locale: dateFnsLocale,
                                })}
                                {tx.category?.name ? <span className="ml-2">{tx.category.name}</span> : ""}
                              </div>
                              {(() => {
                                const legs = paymentLegsOf(tx);
                                return legs ? <PaymentLegPills legs={legs} /> : null;
                              })()}
                            </div>
                            <span className="flex items-center gap-1.5 min-w-0">
                              <span className="min-w-0 break-words [overflow-wrap:anywhere] text-right font-mono text-xs font-bold tnum text-foreground">
                                -{fmt(Number(tx.amount) || 0, tx.currency)}
                              </span>
                              {added ? (
                                <span className="text-success px-1.5 py-1">
                                  <Check className="w-3.5 h-3.5" />
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => addManual(tx)}
                                  aria-label={t.utilities.addKeyword}
                                  className="w-7 h-7 rounded-full glass-soft inline-flex items-center justify-center text-foreground-secondary hover:text-foreground cursor-pointer shrink-0"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
                {draft.manualIds.length > 0 && (
                  <div className="rounded-2xl bg-surface-subtle px-3 py-1.5 mt-2 flex flex-col">
                    {draft.manualIds.map((id) => {
                      const meta = draft.manualMeta[id];
                      if (!meta) return null;
                      return (
                        <div
                          key={id}
                          className="flex items-center justify-between gap-2 text-[11px] font-bold text-foreground-secondary py-2"
                        >
                          <span className="flex-1 min-w-0 break-words">
                            {meta.description || meta.categoryName || id}
                          </span>
                          <span className="flex items-center gap-2 min-w-0">
                            <span className="min-w-0 break-words [overflow-wrap:anywhere] text-right font-mono tnum">
                              -{fmt(meta.amount, meta.currency)}
                            </span>
                            <button
                              type="button"
                              aria-label={t.utilities.excludeTx}
                              onClick={() =>
                                setDraft({
                                  ...draft,
                                  manualIds: draft.manualIds.filter(
                                    (x) => x !== id,
                                  ),
                                })
                              }
                              className="shrink-0 cursor-pointer hover:text-destructive"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>

        <div className="pt-4 flex gap-2">
          <button
            type="button"
            onClick={() => void handleSave(false)}
            disabled={!nameValid || isSaving}
            className="flex-1 px-4 py-2.5 rounded-xl glass text-xs font-bold cursor-pointer inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {isSaving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Check className="w-4 h-4" />
            )}
            {t.utilities.saveChanges}
          </button>
          <button
            type="button"
            onClick={() => void handleSave(true)}
            disabled={!nameValid || !hasRules || isSaving}
            className="flex-1 px-4 py-2.5 rounded-xl bg-foreground text-foreground-inverse text-xs font-bold cursor-pointer inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {isSaving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Search className="w-4 h-4" />
            )}
            {t.utilities.saveAndAnalyze}
          </button>
        </div>
        </div>
      ) : null}
    </BottomSheet>
  );

  if (screen === "detail" && applied) {
    const breakdownColors = [
      "celestial-bar-primary",
      "celestial-bar-info",
      "celestial-bar-success",
      "celestial-bar-warning",
      "celestial-bar-destructive",
    ];
    return (
      <div className={`w-full max-w-3xl mx-auto flex flex-col ${isDirty ? "pb-28" : ""}`}>
        <div className="rounded-2xl bg-surface border border-border flex flex-col overflow-hidden">
        <div className="px-4 py-4 flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={goToPockets}
            aria-label={t.utilities.backToUtilities}
            title={t.utilities.backToUtilities}
            className="w-9 h-9 rounded-full bg-surface-subtle text-foreground-secondary hover:text-foreground cursor-pointer shrink-0 inline-flex items-center justify-center"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="flex-1 min-w-0">
            <h1 className="text-base font-bold tracking-tight text-foreground break-words">
              {applied.def.name || t.utilities.needTitle}
            </h1>
            <div className="flex flex-col">
              <p className="text-[11px] text-foreground-secondary break-words">
                {t.utilities.includedCount.replace(
                  "{count}",
                  String(includedRows.length),
                )}
              </p>
              <p className="text-[11px] text-foreground-secondary break-words">
                <span>
                  {format(parseISO(applied.result.windowStart), "d MMM yyyy", {
                    locale: dateFnsLocale,
                  })}
                </span>
                <span>{" – "}</span>
                <span>
                  {format(parseISO(applied.result.windowEnd), "d MMM yyyy", {
                    locale: dateFnsLocale,
                  })}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setFormOpen(true)}
            aria-label={t.utilities.manageGroup}
            title={t.utilities.manageGroup}
            className="px-3.5 py-2 rounded-full bg-foreground text-foreground-inverse text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 shrink-0"
          >
            <Pencil className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t.utilities.manageGroup}</span>
          </button>
        </div>

        <div className="px-4 py-4 flex flex-col gap-3">
          <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
          {periodChips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={() => applyPeriod(chip.key)}
              disabled={isAnalyzing}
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
                // so the header never parses an empty date string.
                if (!start || !end) return;
                const next = { start, end };
                setRange(next);
                void analyzeWith(draft, next);
              }}
              className="w-full"
            />
          )}
        </div>

        {resultRows.length === 0 && excludedTxs.length === 0 ? (
          <p className="text-[11px] text-foreground-secondary px-4 py-4">
            {t.utilities.needNoData}
          </p>
        ) : (
          <>
            <div className="flex flex-col">
              {statsByCurrency.map((s) => {
                const cur = s.currency;
                const topCats = s.categories.slice(0, 3);
                return (
                  <div key={cur} className="px-4 py-4 flex flex-col gap-3 min-w-0">
                    <div className="flex flex-col gap-3">
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                          {t.utilities.totalLabel} {cur}
                        </div>
                        <div className="min-w-0 break-words [overflow-wrap:anywhere] font-mono text-2xl font-bold tnum text-foreground mt-0.5">
                          -{fmt(s.total, cur)}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-2 gap-y-2.5">
                        <div className="min-w-0 px-1">
                          <div className="text-[10px] font-bold leading-tight text-foreground-secondary">
                            {t.utilities.avgPerDayLabel}
                          </div>
                          <div className="min-w-0 break-words [overflow-wrap:anywhere] font-mono text-xs font-bold tnum text-foreground mt-0.5">
                            -{fmt(s.avgPerDay, cur)}
                          </div>
                        </div>
                        <div className="min-w-0 px-1">
                          <div className="text-[10px] font-bold leading-tight text-foreground-secondary">
                            {t.utilities.avgPerPurchaseDayLabel}
                          </div>
                          <div className="min-w-0 break-words [overflow-wrap:anywhere] font-mono text-xs font-bold tnum text-foreground mt-0.5">
                            -{fmt(s.avgPerPurchaseDay, cur)}
                          </div>
                        </div>
                        <div className="min-w-0 px-1">
                          <div className="text-[10px] font-bold leading-tight text-foreground-secondary">
                            {t.reports.transactionCount}
                          </div>
                          <div className="min-w-0 break-words [overflow-wrap:anywhere] font-mono text-xs font-bold tnum text-foreground mt-0.5">
                            {s.count}
                          </div>
                        </div>
                        <div className="min-w-0 px-1">
                          <div className="text-[10px] font-bold leading-tight text-foreground-secondary">
                            {t.utilities.purchaseDaysLabel}
                          </div>
                          <div className="min-w-0 break-words [overflow-wrap:anywhere] font-mono text-xs font-bold tnum text-foreground mt-0.5">
                            {s.purchaseDays}
                          </div>
                        </div>
                      </div>
                    </div>
                    {topCats.length > 1 && (
                      <div className="flex flex-col gap-1.5">
                        <div className="flex h-2 rounded-full overflow-hidden celestial-bar-track">
                          {topCats.map((cat, i) => (
                            <div
                              key={cat.name ?? "uncategorized"}
                              className={breakdownColors[i % breakdownColors.length]}
                              style={{
                                width: `${s.total > 0 ? Math.max(2, (cat.amount / s.total) * 100) : 0}%`,
                              }}
                            />
                          ))}
                        </div>
                        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-foreground-secondary">
                          {topCats.map((cat, i) => (
                            <span key={cat.name ?? "uncategorized"} className="inline-flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
                              <span
                                className={cn(
                                  "w-2 h-2 rounded-full shrink-0",
                                  breakdownColors[i % breakdownColors.length],
                                )}
                              />
                              <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                                {cat.name ?? t.reports.uncategorized}
                              </span>
                              <span className="min-w-0 break-words [overflow-wrap:anywhere] font-mono tnum">
                                {fmt(cat.amount, cur)}
                              </span>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="px-4 py-4">
              <SegmentedSwitch
                ariaLabel="Detail"
                layout="inline"
                containerClassName="glass-soft rounded-xl"
                buttonClassName="px-3 py-1.5 text-[11px]"
                options={[
                  {
                    value: "included",
                    label: t.utilities.tabIncluded.replace(
                      "{count}",
                      String(includedRows.length),
                    ),
                  },
                  {
                    value: "excluded",
                    label: t.utilities.tabExcluded.replace(
                      "{count}",
                      String(excludedTxs.length + excludedItemEntries.length),
                    ),
                  },
                ]}
                value={detailTab}
                onChange={(value) =>
                  setDetailTab(value as "included" | "excluded")
                }
              />
            </div>

            <div className="px-4 py-3 flex flex-col">
              {detailTab === "included" ? (
                includedRows.map((row) => (
                  <NeedRow
                    key={row.tx.id}
                    row={row}
                    expanded={expandedIds.includes(row.tx.id)}
                    onToggleExpanded={() => toggleExpanded(row.tx.id)}
                    onToggleItem={(key, excluded) =>
                      toggleItemExcluded(row.tx.id, key, excluded)
                    }
                    hideExcludedLines
                    action={{
                      title: t.utilities.excludeTx,
                      onClick: () => excludeTransaction(row.tx.id),
                      icon: <X className="w-4 h-4" />,
                    }}
                  />
                ))
              ) : (
                <>
                  {excludedTxs.map((row) => (
                    <NeedRow
                      key={row.tx.id}
                      row={row}
                      expanded={expandedIds.includes(row.tx.id)}
                      onToggleExpanded={() => toggleExpanded(row.tx.id)}
                      onToggleItem={(key, excluded) =>
                        toggleItemExcluded(row.tx.id, key, excluded)
                      }
                      action={{
                        title: t.utilities.restoreTx,
                        onClick: () => restoreTransaction(row.tx.id),
                        icon: <RotateCcw className="w-4 h-4" />,
                      }}
                    />
                  ))}
                  {excludedItemEntries.map(({ row, item, key }) => (
                    <div
                      key={`${row.tx.id}:${key}`}
                      className="flex items-center justify-between gap-2 py-2.5 min-w-0"
                    >
                      <div className="flex-1 min-w-0">
                        <div className="block line-clamp-2 break-words text-xs font-bold text-foreground">
                          {item.name}
                        </div>
                        <div className="text-[10px] font-mono text-foreground-secondary break-words">
                          {format(parseISO(row.dateKey), "d MMM yyyy", {
                            locale: dateFnsLocale,
                          })}
                          <span className="ml-2">
                            {getCleanDescription(row.tx.description) ||
                              row.tx.category?.name ||
                              t.reports.uncategorized}
                          </span>
                        </div>
                      </div>
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span className="min-w-0 break-words [overflow-wrap:anywhere] text-right font-mono text-[10px] tnum text-foreground-secondary">
                          {fmt(item.myTotal, row.tx.currency)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            toggleItemExcluded(row.tx.id, key, true)
                          }
                          title={t.utilities.restoreItem}
                          aria-label={t.utilities.restoreItem}
                          className="w-8 h-8 rounded-full glass-soft inline-flex items-center justify-center text-foreground-secondary hover:text-foreground cursor-pointer shrink-0"
                        >
                          <RotateCcw className="w-4 h-4" />
                        </button>
                      </span>
                    </div>
                  ))}
                </>
              )}
            </div>
          </>
        )}
        </div>

        {isDirty && (
          <div className="fixed bottom-[calc(env(safe-area-inset-bottom,0px)+4.5rem)] md:bottom-4 left-4 right-4 sm:left-auto sm:right-6 sm:w-[380px] z-40 bg-surface border border-border rounded-2xl p-2 flex gap-2 shadow-xl">
            <button
              type="button"
              onClick={() => setDraft(cloneDef(savedDraft))}
              className="flex-1 px-4 py-2.5 rounded-xl glass text-xs font-bold cursor-pointer inline-flex items-center justify-center gap-2"
            >
              <RotateCcw className="w-4 h-4" />
              {t.common.cancel}
            </button>
            <button
              type="button"
              onClick={() => void handleSave(false)}
              disabled={!nameValid || isSaving}
              className="flex-1 px-4 py-2.5 rounded-xl bg-foreground text-foreground-inverse text-xs font-bold cursor-pointer inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {isSaving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Check className="w-4 h-4" />
              )}
              {t.utilities.saveCuration}
            </button>
          </div>
        )}

        {formSheet}
        {showDiscardConfirm && (
          <ConfirmDialog
            isOpen
            onClose={() => setShowDiscardConfirm(false)}
            onConfirm={() => {
              setDraft(cloneDef(savedDraft));
              setShowDiscardConfirm(false);
              setApplied(null);
              setScreen("pockets");
            }}
            title={t.utilities.discardTitle}
            message={t.utilities.discardMessage}
            confirmText={t.utilities.discardAndSwitch}
            cancelText={t.utilities.keepEditing}
            variant="primary"
          />
        )}
      </div>
    );
  }

  if (screen === "detail" && !applied) {
    // Header & filter come from props/state already in hand (selected need +
    // chosen range); only the analysis body is fetched, so only it skeletonizes.
    return (
      <div className="w-full max-w-3xl mx-auto flex flex-col">
        <div className="rounded-2xl bg-surface border border-border flex flex-col overflow-hidden">
          <div className="px-4 py-4 flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={goToPockets}
              aria-label={t.utilities.backToUtilities}
              title={t.utilities.backToUtilities}
              className="w-9 h-9 rounded-full bg-surface-subtle text-foreground-secondary hover:text-foreground cursor-pointer shrink-0 inline-flex items-center justify-center"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="flex-1 min-w-0">
              <h1 className="text-base font-bold tracking-tight text-foreground break-words">
                {draft.name || t.utilities.needTitle}
              </h1>
              <p className="text-[11px] text-foreground-secondary break-words">
                <span>
                  {format(parseISO(range.start), "d MMM yyyy", {
                    locale: dateFnsLocale,
                  })}
                </span>
                <span>{" – "}</span>
                <span>
                  {format(parseISO(range.end), "d MMM yyyy", {
                    locale: dateFnsLocale,
                  })}
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setFormOpen(true)}
              aria-label={t.utilities.manageGroup}
              title={t.utilities.manageGroup}
              className="px-3.5 py-2 rounded-full bg-foreground text-foreground-inverse text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 shrink-0"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t.utilities.manageGroup}</span>
            </button>
          </div>

          <div className="px-4 py-4 flex flex-col gap-3">
            <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
              {periodChips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  onClick={() => applyPeriod(chip.key)}
                  disabled={isAnalyzing}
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
                  // so the header never parses an empty date string.
                  if (!start || !end) return;
                  const next = { start, end };
                  setRange(next);
                  void analyzeWith(draft, next);
                }}
                className="w-full"
              />
            )}
          </div>

          <div className="px-4 py-4 flex flex-col gap-3">
            <div className="flex flex-col gap-2">
              <Skeleton className="h-3 w-24 rounded-full" />
              <Skeleton className="h-8 w-56 max-w-full rounded-lg" />
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-2 gap-y-2.5">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="flex flex-col gap-1.5 px-1 min-w-0">
                  <Skeleton className="h-2.5 w-20 max-w-full rounded-full" />
                  <Skeleton className="h-3.5 w-16 max-w-full rounded-full" />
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
              <div key={i} className="flex items-center justify-between gap-3">
                <div className="flex flex-1 flex-col gap-2 min-w-0">
                  <Skeleton className="h-3 w-44 max-w-full rounded-full" />
                  <Skeleton className="h-2.5 w-28 max-w-full rounded-full" />
                </div>
                <span className="flex items-center gap-2 shrink-0">
                  <Skeleton className="h-3.5 w-20 rounded-full" />
                  <Skeleton className="w-8 h-8 rounded-full" />
                </span>
              </div>
            ))}
          </div>
        </div>

        {formSheet}
      </div>
    );
  }

  // ---- Screen: pockets ----
  return (
    <div className="w-full max-w-5xl mx-auto flex flex-col">
      <div className="rounded-2xl bg-surface border border-border flex flex-col">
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
          <h1 className="text-base font-bold tracking-tight text-foreground break-words">
            {t.utilities.needTitle}
          </h1>
          <p className="text-[11px] text-foreground-secondary break-words">
            {t.utilities.needPageSubtitle}
          </p>
        </div>
        <button
          type="button"
          onClick={() => openEditor(null)}
          aria-label={t.utilities.newGroup}
          title={t.utilities.newGroup}
          className="px-3.5 py-2 rounded-full bg-foreground text-foreground-inverse text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span className="hidden sm:inline">{t.utilities.newGroup}</span>
        </button>
      </div>

      {initialLoadFailed ? (
        <p className="text-xs font-bold text-destructive px-4 pt-3.5">
          {t.utilities.toolLoadFailed}
        </p>
      ) : null}
      {needsList.length === 0 ? (
        <div className={`flex items-center gap-3 px-4 py-3.5 ${initialLoadFailed ? "pt-1.5" : ""}`}>
          <Mascot mood="shrug" interactive={false} showTip={false} className="w-12 h-12 shrink-0" />
          <p className="flex-1 min-w-0 break-words text-[11px] text-foreground-secondary">
            {t.utilities.selectGroupHint}
          </p>
        </div>
      ) : (
        <div className="px-4 py-3 flex flex-col">
          {needsList.map((need) => (
            <div
              key={need.id}
              className="relative py-3.5 flex flex-col gap-2 min-w-0"
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => openDetail(need)}
                  className="flex-1 min-w-0 text-left cursor-pointer"
                >
                  <span className="block break-words text-sm font-bold text-foreground">
                    {need.name}
                  </span>
                </button>
                <div className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setOpenMenuId((prev) => (prev === need.id ? null : need.id))
                    }
                    aria-label={t.utilities.editRules}
                    className="w-8 h-8 rounded-full glass-soft inline-flex items-center justify-center text-foreground-secondary hover:text-foreground cursor-pointer"
                  >
                    <MoreHorizontal className="w-4 h-4" />
                  </button>
                  {openMenuId === need.id && (
                    <div className="absolute right-0 top-full mt-1 z-30 bg-surface border border-border rounded-xl p-1.5 w-44 flex flex-col shadow-xl">
                      <button
                        type="button"
                        onClick={() => openEditor(need)}
                        className="flex items-center gap-2 px-3 py-2 rounded-xl text-left text-xs font-bold text-foreground hover:glass cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        {t.utilities.editRules}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenuId(null);
                          setDeleteTarget(need);
                        }}
                        className="flex items-center gap-2 px-3 py-2 rounded-xl text-left text-xs font-bold text-destructive hover:glass cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {t.utilities.deleteNeed}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => openDetail(need)}
                className="flex flex-col gap-2 text-left cursor-pointer min-w-0"
              >
                <div className="flex flex-wrap gap-1.5">
                  {need.categoryIds.length > 0 && (
                    <span className="inline-flex items-center rounded-full glass-soft px-2 py-0.5 text-[10px] font-bold text-foreground-secondary">
                      {need.categoryIds.length} {t.utilities.categoriesLabel}
                    </span>
                  )}
                  {need.keywords.length > 0 && (
                    <span className="inline-flex items-center rounded-full glass-soft px-2 py-0.5 text-[10px] font-bold text-foreground-secondary">
                      {need.keywords.length} {t.utilities.keywordsLabel}
                    </span>
                  )}
                  {need.manualIds.length > 0 && (
                    <span className="inline-flex items-center rounded-full glass-soft px-2 py-0.5 text-[10px] font-bold text-foreground-secondary">
                      {need.manualIds.length} {t.utilities.manualLabel}
                    </span>
                  )}
                </div>
                <span className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono text-foreground-secondary">
                    {format(parseISO(need.updatedAt), "d MMM yyyy", {
                      locale: dateFnsLocale,
                    })}
                  </span>
                  <span className="text-[10px] font-bold text-primary">
                    {t.utilities.tapToAnalyze}
                  </span>
                </span>
              </button>
            </div>
          ))}
        </div>
      )}
      </div>

      {formSheet}
      {deleteTarget && (
        <ConfirmDialog
          isOpen
          onClose={() => setDeleteTarget(null)}
          onConfirm={() => void removeTarget()}
          title={t.utilities.deleteGroupTitle}
          message={t.utilities.deleteGroupMessage.replace(
            "{name}",
            deleteTarget.name,
          )}
          confirmText={t.utilities.deleteNeed}
          variant="danger"
        />
      )}
    </div>
  );
}
