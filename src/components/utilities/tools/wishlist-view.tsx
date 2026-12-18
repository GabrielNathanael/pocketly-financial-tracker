"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { addMonths, format } from "date-fns";
import { id as idLocale, enUS } from "date-fns/locale";
import { Pencil, PiggyBank, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Mascot } from "@/components/ui/mascot";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import {
  CurrencySelect,
  FieldLabel,
  InfoPopover,
  MetricTile,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { useLanguage } from "@/lib/i18n/language-context";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import {
  convertAmountSafe,
  roundMoney,
  type ForexRatesMap,
} from "@/lib/utils/currency";
import { zonedTodayLocalNoon } from "@/lib/utils/date";
import { cn } from "@/lib/utils/cn";
import {
  createWishlistItem,
  deleteWishlistItem,
  saveWishlistSettings,
  updateWishlistItem,
  type WishlistItemRecord,
} from "@/actions/wishlist";
import { getAllLatestForexRatesMeta } from "@/actions/exchange-rate";

type Importance = "low" | "medium" | "high";

interface WishlistRow {
  id: string;
  name: string;
  /** Price as entered, in this item's own currency. */
  price: string;
  currency: string;
  importance: Importance;
}

interface WishlistViewProps {
  initialItems: WishlistItemRecord[];
  initialMonthlySaving: number;
  initialCurrency: string;
  initialLoadFailed?: boolean;
}

const IMPORTANCE_WEIGHT: Record<Importance, number> = {
  low: 1,
  medium: 2,
  high: 3,
};

// ~100 years: beyond this an estimate is meaningless and date-fns overflows
// to Invalid Date, which makes format() throw.
const MAX_ESTIMATE_MONTHS = 1200;

// Priority badges stay neutral for every level (no per-priority color).
const PRIORITY_CHIP_CLASS: Record<Importance, string> = {
  high: "glass-soft text-foreground-secondary",
  medium: "glass-soft text-foreground-secondary",
  low: "glass-soft text-foreground-secondary",
};

// Stacked-bar segments use the celestial chart palette (globals.css
// --token-chart-*, exposed as bg-chart-*), never the solid primary purple.
const PRIORITY_SEGMENT_CLASS: Record<Importance, string> = {
  high: "bg-chart-3",
  medium: "bg-chart-2",
  low: "bg-chart-4",
};

const labelClassName =
  "text-[10px] font-bold uppercase tracking-wider text-foreground-secondary";

function recordToRow(record: WishlistItemRecord): WishlistRow {
  return {
    id: record.id,
    name: record.name,
    price: String(Number(record.price ?? 0)),
    currency: record.currency || "IDR",
    importance: record.importance,
  };
}

/**
 * Wishlist as a chronological unlock timeline (YNAB Wish Farm style):
 * funding order still follows priority (high to low, cheapest first within
 * a priority), but items are presented grouped by the month they become
 * affordable at the assumed monthly saving, with a funded-share bar per
 * item. Adding/editing an item and adjusting the monthly-saving assumption
 * happen in bottom sheets; every change persists through server actions.
 */
export function WishlistView({
  initialItems,
  initialMonthlySaving,
  initialCurrency,
  initialLoadFailed = false,
}: WishlistViewProps) {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const timeZone = useTimeZone();
  const dateFnsLocale = language === "id" ? idLocale : enUS;

  // Planning currency: the monthly saving and all converted totals are
  // expressed in this currency. Each item keeps its own currency.
  const [currency, setCurrency] = useState(initialCurrency || "IDR");
  const [rates, setRates] = useState<ForexRatesMap>({ USD: 1 });
  const [refreshingRates, setRefreshingRates] = useState(true);
  const [monthlySavingInput, setMonthlySavingInput] = useState(
    String(initialMonthlySaving),
  );
  const [items, setItems] = useState<WishlistRow[]>(() =>
    initialItems.map(recordToRow),
  );

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftPrice, setDraftPrice] = useState("");
  const [draftCurrency, setDraftCurrency] = useState("IDR");
  const [draftImportance, setDraftImportance] =
    useState<Importance>("medium");
  const [savingItem, setSavingItem] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletingItem, setDeletingItem] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);

  const [assumptionOpen, setAssumptionOpen] = useState(false);
  const [assumptionMonthlyDraft, setAssumptionMonthlyDraft] = useState("");
  const [assumptionCurrencyDraft, setAssumptionCurrencyDraft] =
    useState("IDR");
  const [assumptionRateMissing, setAssumptionRateMissing] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  // Latest stored USD-base rates, used only to convert item prices into the
  // planning currency for ranking/totals. Same-currency items always work
  // even before (or if) rates fail to load.
  const refreshRates = async () => {
    setRefreshingRates(true);
    try {
      const meta = await getAllLatestForexRatesMeta();
      setRates(meta.rates);
    } catch {
      // Keep the previous rates; items needing a missing rate show an
      // inline reason with a retry affordance instead of a silent dash.
    } finally {
      setRefreshingRates(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const meta = await getAllLatestForexRatesMeta();
        if (!cancelled) setRates(meta.rates);
      } catch {
        // Keep the previous rates; retry affordance remains in the UI.
      } finally {
        if (!cancelled) setRefreshingRates(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (formOpen && editingId == null) {
      nameInputRef.current?.focus();
    }
  }, [formOpen, editingId]);

  const openAdd = () => {
    setEditingId(null);
    setDraftName("");
    setDraftPrice("");
    setDraftCurrency(currency);
    setDraftImportance("medium");
    setConfirmDelete(false);
    setFormOpen(true);
  };

  const openEdit = (item: WishlistRow) => {
    setEditingId(item.id);
    setDraftName(item.name);
    setDraftPrice(item.price);
    setDraftCurrency(item.currency);
    setDraftImportance(item.importance);
    setConfirmDelete(false);
    setFormOpen(true);
  };

  const draftPriceValue = parseNumberInput(draftPrice);
  const canSaveItem =
    draftName.trim() !== "" && draftPriceValue > 0 && !savingItem;

  const saveItem = async () => {
    if (draftName.trim() === "" || draftPriceValue <= 0) return;
    const payload = {
      name: draftName.trim(),
      price: roundMoney(draftPriceValue, draftCurrency),
      currency: draftCurrency,
      importance: draftImportance,
    };
    setSavingItem(true);
    try {
      if (editingId != null) {
        const updated = await updateWishlistItem(editingId, payload);
        if (!updated) {
          toast.error(t.utilities.toolLoadFailed);
          return;
        }
        setItems((prev) =>
          prev.map((item) =>
            item.id === updated.id ? recordToRow(updated) : item,
          ),
        );
      } else {
        const created = await createWishlistItem(payload);
        if (!created) {
          toast.error(t.utilities.toolLoadFailed);
          return;
        }
        setItems((prev) => [...prev, recordToRow(created)]);
      }
      toast.success(t.utilities.wishlistSaved);
      setFormOpen(false);
    } finally {
      setSavingItem(false);
    }
  };

  const removeItem = async (id: string) => {
    const snapshot = items;
    setItems((prev) => prev.filter((item) => item.id !== id));
    if (editingId === id) setFormOpen(false);
    setConfirmDelete(false);
    const ok = await deleteWishlistItem(id);
    if (!ok) {
      setItems(snapshot);
      toast.error(t.utilities.toolLoadFailed);
    }
  };

  const handleConfirmDelete = async () => {
    if (editingId == null) return;
    setDeletingItem(true);
    try {
      await removeItem(editingId);
    } finally {
      setDeletingItem(false);
    }
  };

  const openAssumption = () => {
    setAssumptionMonthlyDraft(monthlySavingInput);
    setAssumptionCurrencyDraft(currency);
    setAssumptionRateMissing(false);
    setAssumptionOpen(true);
  };

  // Switching the planning currency inside the assumption sheet converts the
  // draft monthly-saving amount only when a rate is available; otherwise the
  // currency stays as-is (never relabel the same number) and a notice shows.
  // Nothing is applied or persisted until the sheet is saved.
  const handleAssumptionCurrencyChange = (nextCurrency: string) => {
    if (nextCurrency === assumptionCurrencyDraft) return;
    const convertedMonthly = convertAmountSafe(
      Math.max(0, parseNumberInput(assumptionMonthlyDraft)),
      assumptionCurrencyDraft,
      nextCurrency,
      rates,
    );
    if (convertedMonthly == null) {
      setAssumptionRateMissing(true);
      return;
    }
    setAssumptionRateMissing(false);
    setAssumptionMonthlyDraft(
      String(roundMoney(convertedMonthly, nextCurrency)),
    );
    setAssumptionCurrencyDraft(nextCurrency);
  };

  const saveAssumption = async () => {
    const monthlySaving = roundMoney(
      Math.max(0, parseNumberInput(assumptionMonthlyDraft)),
      assumptionCurrencyDraft,
    );
    setSavingSettings(true);
    try {
      const saved = await saveWishlistSettings({
        monthlySaving,
        currency: assumptionCurrencyDraft,
      });
      if (!saved) {
        toast.error(t.utilities.toolLoadFailed);
        return;
      }
      setCurrency(saved.currency);
      setMonthlySavingInput(String(saved.monthlySaving));
      setAssumptionOpen(false);
      toast.success(t.utilities.wishlistSettingsSaved);
    } finally {
      setSavingSettings(false);
    }
  };

  const importanceOptions: Array<{ value: Importance; label: string }> = [
    { value: "high", label: t.utilities.wishlistImportanceHigh },
    { value: "medium", label: t.utilities.wishlistImportanceMedium },
    { value: "low", label: t.utilities.wishlistImportanceLow },
  ];

  const importanceLabel = (importance: Importance): string =>
    importanceOptions.find((option) => option.value === importance)?.label ??
    importance;

  const result = useMemo(() => {
    const monthlySaving = roundMoney(
      Math.max(0, parseNumberInput(monthlySavingInput)),
      currency,
    );
    const parsed = items.map((item, sourceIndex) => {
      const price = roundMoney(
        Math.max(0, parseNumberInput(item.price)),
        item.currency,
      );
      const converted = convertAmountSafe(
        price,
        item.currency,
        currency,
        rates,
      );
      return {
        item,
        sourceIndex,
        price,
        priceBase:
          converted == null ? null : roundMoney(converted, currency),
      };
    });
    const ranked = [...parsed].sort((a, b) => {
      const byImportance =
        IMPORTANCE_WEIGHT[b.item.importance] -
        IMPORTANCE_WEIGHT[a.item.importance];
      if (byImportance !== 0) return byImportance;
      const aBase = a.priceBase ?? Number.POSITIVE_INFINITY;
      const bBase = b.priceBase ?? Number.POSITIVE_INFINITY;
      return aBase === bBase ? 0 : aBase - bBase;
    });
    let cumulative = 0;
    let cumulativeKnown = true;
    const rows: Array<
      (typeof ranked)[number] & {
        cumulative: number;
        monthsToAfford: number | null;
      }
    > = [];
    for (const entry of ranked) {
      if (entry.priceBase == null) cumulativeKnown = false;
      if (cumulativeKnown && entry.priceBase != null) {
        cumulative = roundMoney(cumulative + entry.priceBase, currency);
      }
      const monthsToAfford = !cumulativeKnown
        ? null
        : cumulative <= 0
          ? 0
          : monthlySaving > 0
            ? Math.ceil(cumulative / monthlySaving)
            : null;
      rows.push({ ...entry, cumulative, monthsToAfford });
    }
    const totalCost = parsed.every((entry) => entry.priceBase != null)
      ? roundMoney(
          parsed.reduce((sum, entry) => sum + (entry.priceBase ?? 0), 0),
          currency,
        )
      : null;
    const totalMonths =
      totalCost == null
        ? null
        : totalCost <= 0
          ? 0
          : monthlySaving > 0
            ? Math.ceil(totalCost / monthlySaving)
            : null;
    return { rows, totalCost, totalMonths, monthlySaving };
  }, [items, monthlySavingInput, currency, rates]);

  // Presentation-only regrouping: rank order (priority, then cheapest) is
  // preserved inside each unlock-month group; groups sort by month, with
  // unestimable items (missing forex / zero saving) last.
  const timelineGroups = useMemo(() => {
    const byKey = new Map<string, { months: number | null; rows: typeof result.rows }>();
    for (const row of result.rows) {
      const key = row.monthsToAfford == null ? "unknown" : String(row.monthsToAfford);
      const group = byKey.get(key) ?? { months: row.monthsToAfford, rows: [] };
      group.rows.push(row);
      byKey.set(key, group);
    }
    return [...byKey.values()].sort((a, b) => {
      if (a.months == null) return 1;
      if (b.months == null) return -1;
      return a.months - b.months;
    });
  }, [result]);

  const priorityGroups = (["high", "medium", "low"] as const)
    .map((importance) => {
      const groupRows = result.rows.filter(
        (row) => row.item.importance === importance,
      );
      const subtotal =
        groupRows.length > 0 &&
        groupRows.every((row) => row.priceBase != null)
          ? roundMoney(
              groupRows.reduce((sum, row) => sum + (row.priceBase ?? 0), 0),
              currency,
            )
          : null;
      return { importance, rows: groupRows, subtotal };
    })
    .filter((group) => group.rows.length > 0);

  const requiredMonthlyFor = (months: number): number | null =>
    result.totalCost == null
      ? null
      : roundMoney(result.totalCost / months, currency);

  const money = (value: number) => formatMoney(value, currency);
  const moneyIn = (value: number, itemCurrency: string) =>
    formatMoney(value, itemCurrency);

  // Null when the estimate is non-finite or absurdly far out (date-fns would
  // produce Invalid Date and format() would throw); callers fall back to the
  // no-estimate text.
  const monthLabel = (months: number): string | null => {
    if (!Number.isFinite(months) || months < 0 || months > MAX_ESTIMATE_MONTHS) {
      return null;
    }
    return format(addMonths(zonedTodayLocalNoon(timeZone), months), "MMM yyyy", {
      locale: dateFnsLocale,
    });
  };

  const totalMonthsLabel =
    result.totalMonths != null && result.totalMonths > 0
      ? monthLabel(result.totalMonths)
      : null;

  const allAffordableText =
    totalMonthsLabel != null
      ? t.utilities.wishlistHeroAllAffordableBy.replace(
          "{date}",
          totalMonthsLabel,
        )
      : result.totalMonths === 0
        ? t.utilities.wishlistAffordableNow
        : t.utilities.wishlistNoEstimate;

  const assumptionPill = (
    <button
      type="button"
      onClick={openAssumption}
      className="glass-soft flex min-h-11 w-full max-w-full cursor-pointer flex-wrap items-center gap-1.5 rounded-full px-3.5 py-2 text-xs text-foreground sm:w-fit"
    >
      <PiggyBank className="h-3.5 w-3.5 shrink-0 text-foreground-secondary" />
      <span className="font-mono font-bold tnum break-all">
        {money(result.monthlySaving)}
      </span>
      <span className="text-foreground-secondary">
        {t.utilities.wishlistPerMonth}
      </span>
      <span className="text-foreground-secondary">
        {t.utilities.wishlistSetMonthlySaving}
      </span>
      <Pencil className="h-3.5 w-3.5 shrink-0 text-foreground-secondary" />
    </button>
  );

  return (
    <ToolShell
      title={t.utilities.wishlistTitle}
      description={t.utilities.wishlistDesc}
      headerAction={
        <Button
          type="button"
          size="icon"
          variant="outline"
          onClick={openAdd}
          aria-label={t.utilities.wishlistAddItem}
          title={t.utilities.wishlistAddItem}
          className="h-11 w-11 shrink-0 rounded-full"
        >
          <Plus className="h-4 w-4" />
        </Button>
      }
    >
      {initialLoadFailed ? (
        <section className="bg-surface border border-border rounded-2xl px-5 py-8 flex items-start gap-3">
          <Mascot
            mood="worried"
            interactive={false}
            showTip={false}
            className="w-10 shrink-0"
          />
          <div className="flex min-w-0 flex-1 flex-col items-start gap-3">
            <p className="break-words text-xs leading-relaxed text-foreground-secondary">
              {t.utilities.toolLoadFailed}
            </p>
            <Button
              type="button"
              variant="outline"
              onClick={() => window.location.reload()}
              className="min-h-11 max-w-full"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {t.utilities.wishlistRetryLoad}
            </Button>
          </div>
        </section>
      ) : result.rows.length === 0 ? (
        <section className="bg-surface border border-border rounded-2xl px-5 py-10 flex flex-col items-center gap-3 text-center">
          <Mascot
            mood="shrug"
            interactive={false}
            showTip={false}
            className="w-16 shrink-0"
          />
          <h2 className="text-sm font-extrabold text-foreground">
            {t.utilities.wishlistEmptyTitle}
          </h2>
          <p className="max-w-xs text-xs leading-relaxed text-foreground-secondary">
            {t.utilities.wishlistEmptyDesc}
          </p>
          <Button type="button" onClick={openAdd} className="mt-1 min-h-11">
            <Plus className="h-3.5 w-3.5" />
            {t.utilities.wishlistAddFirst}
          </Button>
          <p className="max-w-xs text-[11px] leading-relaxed text-foreground-secondary">
            {t.utilities.wishlistAssumptionEmptyHint}
          </p>
          {assumptionPill}
        </section>
      ) : (
        <ToolSection>
          <div className="flex flex-col gap-3">
            <MetricTile
              label={t.utilities.wishlistTotalCost}
              info={t.utilities.wishlistPlanningCurrencyInfo}
              value={
                result.totalCost != null ? money(result.totalCost) : "—"
              }
              sublabel={
                result.totalCost != null
                  ? allAffordableText
                  : t.utilities.wishlistForexUnavailable
              }
              size="hero"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <MetricTile
                label={t.utilities.wishlistRequiredMonthly6mo}
                info={t.utilities.wishlistMonthlySavingInfo}
                value={
                  requiredMonthlyFor(6) != null
                    ? `${money(requiredMonthlyFor(6) as number)} ${t.utilities.wishlistPerMonth}`
                    : "—"
                }
              />
              <MetricTile
                label={t.utilities.wishlistRequiredMonthly12mo}
                info={t.utilities.wishlistMonthlySavingInfo}
                value={
                  requiredMonthlyFor(12) != null
                    ? `${money(requiredMonthlyFor(12) as number)} ${t.utilities.wishlistPerMonth}`
                    : "—"
                }
              />
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-foreground-secondary">
              <span>
                {t.utilities.wishlistSummaryCount.replace(
                  "{count}",
                  String(result.rows.length),
                )}
              </span>
              {result.totalMonths != null && result.totalMonths > 0 && (
                <span>
                  {t.utilities.wishlistMonthsEstimate.replace(
                    "{count}",
                    String(result.totalMonths),
                  )}
                </span>
              )}
            </div>
            {priorityGroups.some(
              (group) => group.subtotal != null && group.subtotal > 0,
            ) && (
              <div
                aria-hidden="true"
                className="flex h-2.5 w-full overflow-hidden rounded-full"
              >
                {priorityGroups.map((group) =>
                  group.subtotal != null && group.subtotal > 0 ? (
                    <span
                      key={group.importance}
                      style={{ flex: `${group.subtotal} 1 0px` }}
                      className={cn(
                        PRIORITY_SEGMENT_CLASS[group.importance],
                        "min-w-1",
                      )}
                    />
                  ) : null,
                )}
              </div>
            )}
            <div className="flex flex-col gap-1.5">
              <FieldLabel info={t.utilities.wishlistMonthlySavingInfo}>
                {t.utilities.wishlistMonthlySaving}
              </FieldLabel>
              {assumptionPill}
            </div>
          </div>

          <p className="px-1 text-[11px] leading-relaxed text-foreground-secondary">
            {t.utilities.wishlistOrderRule}
          </p>

          <div className="flex items-center gap-1.5 px-1">
            <span className="text-sm font-bold text-foreground">
              {t.utilities.wishlistTimelineTitle}
            </span>
            <InfoPopover text={t.utilities.wishlistEtaInfo} />
          </div>

          <ol className="relative flex flex-col gap-5">
            <span
              aria-hidden="true"
              className="absolute bottom-2 left-[5px] top-2 w-px bg-border"
            />
            {timelineGroups.map((group) => (
              <li key={group.months == null ? "unknown" : group.months} className="relative flex flex-col gap-2 pl-6">
                <span
                  aria-hidden="true"
                  className="absolute left-0 top-1.5 h-[11px] w-[11px] rounded-full border-2 border-border bg-surface"
                />
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-xs font-extrabold text-foreground">
                    {group.months == null
                      ? t.utilities.wishlistNoEstimate
                      : group.months === 0
                        ? t.utilities.wishlistThisMonth
                        : (monthLabel(group.months) ??
                          t.utilities.wishlistNoEstimate)}
                  </span>
                  <span className="text-[11px] text-foreground-secondary">
                    {t.utilities.wishlistSummaryCount.replace(
                      "{count}",
                      String(group.rows.length),
                    )}
                  </span>
                </div>

                <div className="glass-soft divide-y divide-border overflow-hidden rounded-2xl">
                  {group.rows.map((row) => {
                    const fundedPct =
                      result.totalCost != null &&
                      result.totalCost > 0 &&
                      row.priceBase != null &&
                      row.monthsToAfford != null
                        ? Math.min(
                            100,
                            Math.round((row.cumulative / result.totalCost) * 100),
                          )
                        : null;
                    return (
                      <div
                        key={row.item.id}
                        onClick={() => openEdit(row.item)}
                        className="flex min-w-0 cursor-pointer gap-2 p-3.5"
                      >
                        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="min-w-0 flex-[1_1_9rem] break-words text-sm font-bold leading-snug text-foreground line-clamp-2">
                              {row.item.name.trim() ||
                                `${t.utilities.itemNameLabel} ${row.sourceIndex + 1}`}
                            </span>
                            <span
                              className={cn(
                                "shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold",
                                PRIORITY_CHIP_CLASS[row.item.importance],
                              )}
                            >
                              {importanceLabel(row.item.importance)}
                            </span>
                          </div>

                          {row.priceBase != null ? (
                            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                              <span className="break-all font-mono text-sm font-extrabold tnum text-foreground">
                                {money(row.priceBase)}
                              </span>
                              {row.item.currency !== currency && (
                                <span className="break-all font-mono text-[11px] tnum text-foreground-secondary">
                                  {moneyIn(row.price, row.item.currency)}
                                </span>
                              )}
                            </div>
                          ) : (
                            <div className="flex flex-col gap-1.5">
                              <span className="break-all font-mono text-sm font-extrabold tnum text-foreground">
                                {moneyIn(row.price, row.item.currency)}
                              </span>
                              <span className="text-[11px] leading-relaxed text-foreground-secondary">
                                {t.utilities.wishlistForexUnavailable}
                              </span>
                              <button
                                type="button"
                                disabled={refreshingRates}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void refreshRates();
                                }}
                                className="glass-soft inline-flex min-h-11 w-fit cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-2 text-[11px] font-bold text-foreground disabled:opacity-60"
                              >
                                <RefreshCw className="h-3.5 w-3.5" />
                                {t.utilities.wishlistRetryRates}
                              </button>
                            </div>
                          )}

                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <span className="text-xs font-bold text-foreground">
                              {row.monthsToAfford == null
                                ? t.utilities.wishlistNoEstimate
                                : row.monthsToAfford === 0
                                  ? t.utilities.wishlistAffordableNow
                                  : (monthLabel(row.monthsToAfford) ??
                                    t.utilities.wishlistNoEstimate)}
                            </span>
                            {row.monthsToAfford != null &&
                              row.monthsToAfford > 0 && (
                                <span className="text-[11px] text-foreground-secondary">
                                  {t.utilities.wishlistMonthsEstimate.replace(
                                    "{count}",
                                    String(row.monthsToAfford),
                                  )}
                                </span>
                              )}
                          </div>

                          {fundedPct != null && (
                            <div className="flex flex-col gap-1">
                              <div
                                aria-hidden="true"
                                className="h-2 w-full overflow-hidden rounded-full bg-surface-subtle"
                              >
                                <div
                                  className="h-full rounded-full bg-chart-2"
                                  style={{ width: `${fundedPct}%` }}
                                />
                              </div>
                              <span className="flex flex-wrap items-center gap-1 text-[11px] text-foreground-secondary">
                                {t.utilities.wishlistFundedSharePct.replace(
                                  "{pct}",
                                  String(fundedPct),
                                )}
                                <InfoPopover
                                  text={t.utilities.wishlistFundedShareInfo}
                                />
                              </span>
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          aria-label={t.utilities.wishlistEditItem}
                          title={t.utilities.wishlistEditItem}
                          onClick={(e) => {
                            e.stopPropagation();
                            openEdit(row.item);
                          }}
                          className="glass-soft inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center self-start rounded-full text-foreground-secondary hover:text-foreground"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </li>
            ))}
          </ol>

          <Button
            type="button"
            variant="outline"
            onClick={openAdd}
            className="min-h-11 w-full"
          >
            <Plus className="h-3.5 w-3.5" />
            {t.utilities.wishlistAddItem}
          </Button>
        </ToolSection>
      )}

      <BottomSheet
        isOpen={formOpen}
        onClose={() => {
          setFormOpen(false);
          setConfirmDelete(false);
        }}
        title={
          editingId != null
            ? t.utilities.wishlistEditItem
            : t.utilities.wishlistNewItem
        }
        className="!bg-surface !bg-none"
      >
        {formOpen && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label className={labelClassName}>
                {t.utilities.itemNameLabel}
              </label>
              <Input
                ref={nameInputRef}
                type="text"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                className="font-semibold"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className={labelClassName}>
                {t.utilities.wishlistPrice}
              </label>
              <Input
                type="number"
                currency={draftCurrency}
                step="any"
                placeholder="0"
                value={draftPrice}
                onChange={(e) => setDraftPrice(e.target.value)}
                className="font-mono tnum"
              />
            </div>

            <CurrencySelect
              label={t.utilities.toolCurrencyLabel}
              value={draftCurrency}
              onChange={setDraftCurrency}
            />

            <div className="flex flex-col gap-1.5">
              <FieldLabel info={t.utilities.wishlistPriorityInfo}>
                {t.utilities.wishlistImportance}
              </FieldLabel>
              <SegmentedSwitch
                ariaLabel={t.utilities.wishlistImportance}
                layout="grid"
                gridColumnsClassName="grid-cols-3"
                containerClassName="glass-soft rounded-xl w-full min-w-0"
                buttonClassName="px-2 py-2 min-h-11 min-w-0 whitespace-normal break-words text-center text-[11px] leading-tight"
                value={draftImportance}
                onChange={(value) => setDraftImportance(value as Importance)}
                options={importanceOptions}
              />
            </div>

            <Button
              type="button"
              onClick={() => void saveItem()}
              isLoading={savingItem}
              disabled={!canSaveItem}
              className="min-h-11 w-full"
            >
              {t.utilities.wishlistSaveItem}
            </Button>

            {editingId != null &&
              (confirmDelete ? (
                <div className="glass-soft flex flex-col gap-2 rounded-2xl p-3.5">
                  <p className="text-xs font-bold text-foreground">
                    {t.utilities.wishlistDeleteConfirmTitle}
                  </p>
                  <p className="text-[11px] leading-relaxed text-foreground-secondary">
                    {t.utilities.wishlistDeleteConfirmDesc}
                  </p>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setConfirmDelete(false)}
                      className="min-h-11 flex-1"
                    >
                      {t.common.cancel}
                    </Button>
                    <Button
                      type="button"
                      variant="danger"
                      onClick={() => void handleConfirmDelete()}
                      isLoading={deletingItem}
                      className="min-h-11 flex-1"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {t.utilities.wishlistDeleteConfirm}
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setConfirmDelete(true)}
                  className="min-h-11 w-full text-destructive hover:text-destructive"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t.utilities.wishlistRemoveItem}
                </Button>
              ))}
          </div>
        )}
      </BottomSheet>

      <BottomSheet
        isOpen={assumptionOpen}
        onClose={() => setAssumptionOpen(false)}
        title={t.utilities.wishlistMonthlySaving}
        className="!bg-surface !bg-none"
      >
        {assumptionOpen && (
          <div className="flex flex-col gap-4">
            <CurrencySelect
              label={t.utilities.toolCurrencyLabel}
              info={t.utilities.wishlistPlanningCurrencyInfo}
              value={assumptionCurrencyDraft}
              onChange={handleAssumptionCurrencyChange}
            />
            {assumptionRateMissing ? (
              <p className="text-[11px] leading-relaxed text-destructive">
                {t.utilities.wishlistForexUnavailable}
              </p>
            ) : null}
            <div className="flex flex-col gap-1.5">
              <FieldLabel info={t.utilities.wishlistMonthlySavingInfo}>
                {t.utilities.wishlistMonthlySaving}
              </FieldLabel>
              <Input
                type="number"
                currency={assumptionCurrencyDraft}
                step="any"
                placeholder="0"
                value={assumptionMonthlyDraft}
                onChange={(e) => setAssumptionMonthlyDraft(e.target.value)}
                className="font-mono tnum"
              />
            </div>
            <p className="text-[11px] leading-relaxed text-foreground-secondary">
              {t.utilities.wishlistAssumptionHint}
            </p>
            <Button
              type="button"
              onClick={() => void saveAssumption()}
              isLoading={savingSettings}
              className="min-h-11 w-full"
            >
              {t.common.save}
            </Button>
          </div>
        )}
      </BottomSheet>
    </ToolShell>
  );
}
