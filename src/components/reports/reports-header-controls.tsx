"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bot,
  Calendar,
  ChevronDown,
  ChevronUp,
  Printer,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { TagMultiSelect } from "@/components/tags/tag-multi-select";
import { MultiCurrencyKpi } from "@/components/ui/multi-currency-kpi";
import { useLanguage } from "@/lib/i18n/language-context";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { formatCurrency } from "@/lib/utils/currency";
import { cn } from "@/lib/utils/cn";
import { AiCashflowExportCard } from "@/components/reports/ai-cashflow-export-card";

export type ReportsPeriodType =
  | "this_month"
  | "last_month"
  | "this_year"
  | "custom";

interface ReportsHeaderControlsProps {
  onPrint: () => void;
  isGeneratingPdf: boolean;
  period: ReportsPeriodType;
  onPeriodChange: (period: ReportsPeriodType) => void;
  availableTags: string[];
  selectedTags: string[];
  onSelectedTagsChange: (nextTags: string[]) => void;
  onClearSelectedTags: () => void;
  categoryTab: "expense" | "income";
  onOpenExcludeSheet: () => void;
  totalExclusionCount: number;
  customRange: { start: string; end: string };
  onCustomRangeChange: (range: { start: string; end: string }) => void;
  isMultiCurrencyPeriod: boolean;
  excludedExpenseByCurrency: Record<string, number>;
  excludedIncomeByCurrency: Record<string, number>;
  totalExcludedExpense: number;
  totalExcludedIncome: number;
  reportCurrency: string;
  excludedCategoryIds: string[];
  excludedTags: string[];
  excludedTransactionIds: string[];
  onClearAllExclusions: () => void;
  moreCurrenciesLabel: (n: number) => string;
}

export function ReportsHeaderControls({
  onPrint,
  isGeneratingPdf,
  period,
  onPeriodChange,
  availableTags,
  selectedTags,
  onSelectedTagsChange,
  onClearSelectedTags,
  categoryTab,
  onOpenExcludeSheet,
  totalExclusionCount,
  customRange,
  onCustomRangeChange,
  isMultiCurrencyPeriod,
  excludedExpenseByCurrency,
  excludedIncomeByCurrency,
  totalExcludedExpense,
  totalExcludedIncome,
  reportCurrency,
  excludedCategoryIds,
  excludedTags,
  excludedTransactionIds,
  onClearAllExclusions,
  moreCurrenciesLabel,
}: ReportsHeaderControlsProps) {
  const { t } = useLanguage();
  const isPrivate = usePrivacyMode();
  const [aiExportOpen, setAiExportOpen] = useState(false);
  const aiDropdownRef = useRef<HTMLDivElement>(null);
  const aiButtonRef = useRef<HTMLButtonElement>(null);
  // Viewport-anchored position for the AI export panel, measured from the
  // trigger button. A fixed panel with a measured max-height always fits the
  // viewport (mobile and desktop, at any scroll position/banner state),
  // unlike a `max-h-[calc(100dvh-…)]` on an in-flow dropdown whose available
  // space depends on the trigger's offset from the viewport top.
  const [aiPanelPos, setAiPanelPos] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);

  const updateAiPanelPos = useCallback(() => {
    const btn = aiButtonRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const margin = 16;
    const gap = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(430, vw - margin * 2);
    const left = Math.min(
      Math.max(rect.right - width, margin),
      Math.max(margin, vw - margin - width),
    );
    const belowSpace = vh - margin - (rect.bottom + gap);
    const aboveSpace = rect.top - gap - margin;
    if (belowSpace >= 260 || belowSpace >= aboveSpace) {
      setAiPanelPos({
        top: rect.bottom + gap,
        left,
        width,
        maxHeight: Math.max(belowSpace, 160),
      });
    } else {
      setAiPanelPos({
        bottom: vh - rect.top + gap,
        left,
        width,
        maxHeight: Math.max(aboveSpace, 160),
      });
    }
  }, []);

  const toggleAiExport = useCallback(() => {
    // Measure before opening so the panel paints at the right spot/size.
    if (!aiExportOpen) updateAiPanelPos();
    setAiExportOpen((v) => !v);
  }, [aiExportOpen, updateAiPanelPos]);

  // Close the AI export dropdown on outside click / Escape, and keep it
  // anchored to the trigger while the page scrolls or the viewport resizes.
  useEffect(() => {
    if (!aiExportOpen) return;
    updateAiPanelPos();
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      // The DatePicker calendar is portaled outside this panel; interacting
      // with it must not count as an outside click.
      if (
        target instanceof Element &&
        target.closest("[data-radix-popper-content-wrapper], [data-radix-popover-content]")
      ) {
        return;
      }
      if (aiDropdownRef.current && !aiDropdownRef.current.contains(target)) {
        setAiExportOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAiExportOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", updateAiPanelPos);
    window.addEventListener("scroll", updateAiPanelPos, { passive: true });
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", updateAiPanelPos);
      window.removeEventListener("scroll", updateAiPanelPos);
    };
  }, [aiExportOpen, updateAiPanelPos]);

  return (
    <>
        {/* Header with Title & Action Buttons */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
              {t.nav.analytics}
            </h1>
            <p className="text-sm text-foreground-secondary mt-1">
              {t.reports.subtitle}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div className="relative" ref={aiDropdownRef}>
              <Button
                ref={aiButtonRef}
                onClick={toggleAiExport}
                size="sm"
                variant="outline"
                className="h-11 gap-1.5 rounded-full px-4 text-sm font-bold"
                aria-expanded={aiExportOpen}
                aria-label={t.reports.aiExportTitle || "Export for AI"}
                title={t.reports.aiExportTitle || "Export for AI"}
              >
                <Bot className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t.reports.aiExportTitle || "Export for AI"}</span>
                {aiExportOpen ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </Button>
              {aiExportOpen && (
                <div
                  className={cn(
                    "fixed z-50 overflow-hidden rounded-xl shadow-xl",
                    // Fallback only until the measured position is available.
                    // NOTE: spaces around +/- in calc() are required (written
                    // as underscores in Tailwind arbitrary values) — without
                    // them the browser drops the declaration entirely.
                    !aiPanelPos &&
                      "inset-x-4 top-[calc(env(safe-area-inset-top,0px)_+_4.5rem)]",
                  )}
                  style={
                    aiPanelPos
                      ? {
                          top: aiPanelPos.top,
                          bottom: aiPanelPos.bottom,
                          left: aiPanelPos.left,
                          width: aiPanelPos.width,
                        }
                      : undefined
                  }
                >
                  <AiCashflowExportCard
                    open={aiExportOpen}
                    onOpenChange={setAiExportOpen}
                    style={
                      aiPanelPos ? { maxHeight: aiPanelPos.maxHeight } : undefined
                    }
                  />
                </div>
              )}
            </div>
            <Button
              onClick={onPrint}
              size="sm"
              disabled={isGeneratingPdf}
              aria-label={t.reports.printBtn}
              title={t.reports.printBtn}
              className="h-11 gap-1.5 rounded-full px-4 text-sm font-bold !gloss-strong"
            >
              <Printer className="w-3.5 h-3.5" />
              {isGeneratingPdf ? (
                <span>…</span>
              ) : (
                <span className="hidden sm:inline">{t.reports.printBtn}</span>
              )}
            </Button>
          </div>
        </div>

        {/* Period Selector & Tag Filter Row */}
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            {/* Period Segmented Controls */}
            <div className="glass-soft grid grid-cols-2 sm:grid-cols-4 p-1 rounded-xl gap-1 flex-1">
              <button
                type="button"
                onClick={() => onPeriodChange("this_month")}
                className={cn(
                  "py-2 px-3 rounded-lg text-xs font-bold transition-colors text-center cursor-pointer",
                  period === "this_month"
                    ? "glass text-foreground"
                    : "text-foreground-secondary hover:text-foreground",
                )}
              >
                {t.reports.periodThisMonth}
              </button>
              <button
                type="button"
                onClick={() => onPeriodChange("last_month")}
                className={cn(
                  "py-2 px-3 rounded-lg text-xs font-bold transition-colors text-center cursor-pointer",
                  period === "last_month"
                    ? "glass text-foreground"
                    : "text-foreground-secondary hover:text-foreground",
                )}
              >
                {t.reports.periodLastMonth}
              </button>
              <button
                type="button"
                onClick={() => onPeriodChange("this_year")}
                className={cn(
                  "py-2 px-3 rounded-lg text-xs font-bold transition-colors text-center cursor-pointer",
                  period === "this_year"
                    ? "glass text-foreground"
                    : "text-foreground-secondary hover:text-foreground",
                )}
              >
                {t.reports.periodThisYear}
              </button>
              <button
                type="button"
                onClick={() => onPeriodChange("custom")}
                className={cn(
                  "py-2 px-3 rounded-lg text-xs font-bold transition-colors text-center cursor-pointer",
                  period === "custom"
                    ? "glass text-foreground"
                    : "text-foreground-secondary hover:text-foreground",
                )}
              >
                {t.reports.periodCustom}
              </button>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
              {/* Filter tag — sama seperti halaman transaksi */}
              {availableTags.length > 0 && (
                <div className="flex-1 sm:w-44 shrink-0">
                  <TagMultiSelect
                    tags={selectedTags}
                    mode="any"
                    options={availableTags.map((tag) => ({ value: tag, label: tag }))}
                    prefix="#"
                    onChange={onSelectedTagsChange}
                    label={t.transactions.tagLabel}
                    anyLabel={t.tags.multiModeAny}
                    allLabel={t.tags.multiModeAll}
                    searchPlaceholder={t.tags.manageSearch}
                    showMode={false}
                  />
                </div>
              )}

              {/* Exclude Categories Trigger Button */}
              <Button
                type="button"
                variant="outline"
                onClick={onOpenExcludeSheet}
                className={cn(
                  "h-10 px-3 text-xs font-semibold rounded-xl flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition-colors",
                  availableTags.length === 0 ? "w-full sm:w-auto" : "",
                  totalExclusionCount > 0
                    ? "glass border border-border-strong text-foreground font-bold"
                    : "glass-soft text-foreground",
                )}
                title={t.reports.exclude}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>{t.reports.exclude}</span>
                {totalExclusionCount > 0 && (
                  <span className="ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] font-mono glass-strong border border-border-strong text-foreground font-bold">
                    {totalExclusionCount}
                  </span>
                )}
              </Button>
            </div>
          </div>

          {/* Custom Range Picker */}
          {period === "custom" && (
            <div className="glass-soft p-3.5 rounded-xl flex items-center justify-between gap-3">
              <span className="text-xs font-semibold text-foreground-secondary flex items-center gap-1.5 shrink-0">
                <Calendar className="w-3.5 h-3.5" />
                <span>{t.reports.periodLabel}:</span>
              </span>
              <DateRangePicker
                startDate={customRange.start}
                endDate={customRange.end}
                onChange={(s, e) => onCustomRangeChange({ start: s, end: e })}
                placeholder={t.reports.periodLabel}
              />
            </div>
          )}

          {/* Active Tag Pill Indicator */}
          {selectedTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <span className="shrink-0 text-[10px] font-medium text-foreground-secondary">
                {t.reports.filteredByTag}
              </span>
              {selectedTags.map((tag) => (
                <span
                  key={tag}
                  className="max-w-full break-words rounded-md px-1.5 py-0.5 text-[10px] leading-4 glass-soft [overflow-wrap:anywhere]"
                >
                  #{tag}
                </span>
              ))}
              <button
                type="button"
                onClick={onClearSelectedTags}
                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-foreground-secondary transition-colors hover:text-foreground hover:glass-soft"
                title={t.reports.clearTagFilter}
                aria-label={t.reports.clearTagFilter}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {/* Active Exclusion Banner */}
          {totalExclusionCount > 0 && (
            <div className="p-4 rounded-xl glass flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="flex items-start sm:items-center gap-2.5 text-foreground min-w-0">
                <SlidersHorizontal className="w-4 h-4 shrink-0 text-foreground-secondary mt-0.5 sm:mt-0" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-bold">{totalExclusionCount} {t.reports.excludedItems}</span>
                    <span className="text-[11px] text-foreground-secondary">
                      {isMultiCurrencyPeriod ? (
                        <span className="flex flex-col gap-0.5 min-w-0">
                          <span>{categoryTab === "expense" ? t.reports.hiddenExpense : t.reports.hiddenIncome}:</span>
                          <MultiCurrencyKpi
                            byCurrency={categoryTab === "expense" ? excludedExpenseByCurrency : excludedIncomeByCurrency}
                            isPrivate={isPrivate}
                            compact
                            maxVisible={2}
                            moreLabel={moreCurrenciesLabel}

                            className="text-[11px] gap-0.5"
                          />
                        </span>
                      ) : (
                        categoryTab === "expense"
                          ? `${t.reports.hiddenExpense}: ${maskCurrency(formatCurrency(totalExcludedExpense, reportCurrency), isPrivate)}`
                          : `${t.reports.hiddenIncome}: ${maskCurrency(formatCurrency(totalExcludedIncome, reportCurrency), isPrivate)}`
                      )}
                    </span>
                  </div>
                  <div className="text-[11px] text-foreground-secondary truncate">
                    {[
                      excludedCategoryIds.length > 0 ? `${excludedCategoryIds.length} ${t.reports.categoriesExcluded}` : null,
                      excludedTags.length > 0 ? `${excludedTags.length} ${t.reports.tagsExcluded}` : null,
                      excludedTransactionIds.length > 0 ? `${excludedTransactionIds.length} ${t.reports.transactionsExcluded}` : null,
                    ].filter(Boolean).join(" · ")}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                <button
                  type="button"
                  onClick={onOpenExcludeSheet}
                  className="text-xs font-semibold text-foreground underline hover:opacity-80 cursor-pointer"
                >
                  {t.reports.adjust}
                </button>
                <button
                  type="button"
                  onClick={onClearAllExclusions}
                  className="text-xs font-bold px-2.5 py-1 rounded-lg glass-soft border border-border text-foreground hover:border-border-strong cursor-pointer transition-colors"
                >
                  {t.reports.resetAll}
                </button>
              </div>
            </div>
          )}
        </div>
    </>
  );
}
