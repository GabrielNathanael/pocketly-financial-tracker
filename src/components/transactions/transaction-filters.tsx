"use client";

import React, { useEffect, useRef, useState, useTransition } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { Account, Category, TransactionType } from "@/types/database";
import { useLanguage } from "@/lib/i18n/language-context";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { formatCategoryName } from "@/lib/utils/category-i18n";
import { Search, Filter, X, ArrowDownRight, ArrowUpRight, Loader2, Check } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { TagMultiSelect } from "@/components/tags/tag-multi-select";

interface TransactionFiltersProps {
  accounts: Account[];
  categories: Category[];
  availableTags?: string[];
  isPending?: boolean;
  onFilterChange?: (updates: Record<string, string | null>) => void;
  onReset?: () => void;
  bulkMode?: boolean;
  onToggleBulkMode?: () => void;
}

interface AdvancedFilterDraft {
  accountId: string;
  categoryId: string;
  categories: string[];
  tags: string[];
  startDate: string;
  endDate: string;
}

export function TransactionFilters({
  accounts,
  categories,
  availableTags = [],
  isPending: externalIsPending,
  onFilterChange,
  onReset,
  bulkMode = false,
  onToggleBulkMode,
}: TransactionFiltersProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { t, language } = useLanguage();

  const [isOpen, setIsOpen] = useState(false);
  const [activeDropdown, setActiveDropdown] = useState<string | null>(null);
  const [internalIsPending, startTransition] = useTransition();
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    },
    [],
  );

  // Cuma satu dropdown filter yang boleh terbuka dalam satu waktu.
  const dropdownProps = (key: string) => ({
    open: activeDropdown === key,
    onOpenChange: (next: boolean) => setActiveDropdown(next ? key : null),
  });

  const isPending = externalIsPending !== undefined ? externalIsPending : internalIsPending;

  // Current values
  const currentSearch = searchParams.get("search") || "";
  // Local input state so typing is instant; re-synced during render whenever
  // the URL value changes (reset filters, browser back/forward, chip links).
  const [searchInput, setSearchInput] = useState(currentSearch);
  const [prevCurrentSearch, setPrevCurrentSearch] = useState(currentSearch);
  if (prevCurrentSearch !== currentSearch) {
    setPrevCurrentSearch(currentSearch);
    setSearchInput(currentSearch);
  }
  const currentType =
    (searchParams.get("type") as TransactionType | "all") || "all";
  const currentAccountId = searchParams.get("accountId") || "all";
  const currentCategoryId = searchParams.get("categoryId") || "all";
  const currentCategories = (searchParams.get("categories") || "")
    .split(",")
    .filter(Boolean);
  const currentTag = searchParams.get("tag") || "all";
  const rawMultiTags = (searchParams.get("tags") || "").split(",").filter(Boolean);
  // Kompatibel dengan tautan chip lama (/transactions?tag=...) — tampil sebagai satu tag di multi-select.
  const currentTags = rawMultiTags.length > 0 ? rawMultiTags : currentTag !== "all" ? [currentTag] : [];
  const currentStartDate = searchParams.get("startDate") || "";
  const currentEndDate = searchParams.get("endDate") || "";
  const currentSort = searchParams.get("sort") || "date_desc";

  const appliedAdvancedFilters: AdvancedFilterDraft = {
    accountId: currentAccountId,
    categoryId: currentCategoryId,
    categories: currentCategories,
    tags: currentTags,
    startDate: currentStartDate,
    endDate: currentEndDate,
  };
  const appliedAdvancedKey = JSON.stringify(appliedAdvancedFilters);
  const [draftState, setDraftState] = useState<{
    key: string;
    filters: AdvancedFilterDraft;
  }>(() => ({ key: appliedAdvancedKey, filters: appliedAdvancedFilters }));
  const draftFilters =
    draftState.key === appliedAdvancedKey || isPending
      ? draftState.filters
      : appliedAdvancedFilters;
  const hasUnappliedFilters =
    JSON.stringify(draftFilters) !== appliedAdvancedKey;
  const updateDraftFilters = (updates: Partial<AdvancedFilterDraft>) => {
    setDraftState({
      key: appliedAdvancedKey,
      filters: { ...draftFilters, ...updates },
    });
  };

  const expenseCategories = categories.filter((c) => c.type === "expense");
  const incomeCategories = categories.filter((c) => c.type === "income");

  const currentExpenseCategoryVal = expenseCategories.some(
    (c) => c.id === draftFilters.categoryId,
  )
    ? draftFilters.categoryId
    : "all";

  const currentIncomeCategoryVal = incomeCategories.some(
    (c) => c.id === draftFilters.categoryId,
  )
    ? draftFilters.categoryId
    : "all";

  const updateFilters = (updates: Record<string, string | null>) => {
    if (onFilterChange) {
      onFilterChange(updates);
      return;
    }
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(updates)) {
      if (value === null || value === "" || value === "all") {
        params.delete(key);
      } else {
        params.set(key, value);
      }
    }
    startTransition(() => {
      router.replace(`${pathname}?${params.toString()}`);
    });
  };

  const handleTypeChange = (newType: "all" | "expense" | "income") => {
    const updates: Record<string, string | null> = { type: newType };
    let nextAppliedFilters = appliedAdvancedFilters;
    let nextDraftFilters = draftFilters;

    if (currentCategories.length > 0) {
      updates.categories = null;
      nextAppliedFilters = { ...nextAppliedFilters, categories: [] };
      nextDraftFilters = { ...nextDraftFilters, categories: [] };
    }
    if (currentCategories.length === 0) {
      if (newType !== "all" && currentCategoryId !== "all") {
        const appliedCategory = categories.find((c) => c.id === currentCategoryId);
        if (appliedCategory && appliedCategory.type !== newType) {
          updates.categoryId = null;
          nextAppliedFilters = { ...nextAppliedFilters, categoryId: "all" };
        }
      }
      if (newType !== "all" && nextDraftFilters.categoryId !== "all") {
        const draftCategory = categories.find(
          (category) => category.id === nextDraftFilters.categoryId,
        );
        if (draftCategory && draftCategory.type !== newType) {
          nextDraftFilters = { ...nextDraftFilters, categoryId: "all" };
        }
      }
    }

    setDraftState({
      key: JSON.stringify(nextAppliedFilters),
      filters: nextDraftFilters,
    });
    updateFilters(updates);
  };

  const handleApplyAdvancedFilters = () => {
    const selectedCategory = categories.find(
      (category) => category.id === draftFilters.categoryId,
    );
    const type =
      selectedCategory &&
      currentType !== "all" &&
      selectedCategory.type !== currentType
        ? "all"
        : currentType;

    const updates = {
      accountId: draftFilters.accountId,
      // Multi-category wins: never send both (they would AND to empty).
      categoryId:
        draftFilters.categories.length > 0 ? null : draftFilters.categoryId,
      categories: draftFilters.categories.join(","),
      tag: null,
      tags: draftFilters.tags.join(","),
      tagMode: null,
      startDate: draftFilters.startDate,
      endDate: draftFilters.endDate,
      type,
    };
    setDraftState({
      key: JSON.stringify(draftFilters),
      filters: draftFilters,
    });
    updateFilters(updates);
    setIsOpen(false);
  };

  const hasAdvancedFilters =
    currentAccountId !== "all" ||
    currentCategoryId !== "all" ||
    currentCategories.length > 0 ||
    currentTag !== "all" ||
    currentTags.length > 0 ||
    currentStartDate !== "" ||
    currentEndDate !== "" ||
    hasUnappliedFilters;

  const handleReset = () => {
    const emptyFilters: AdvancedFilterDraft = {
      accountId: "all",
      categoryId: "all",
      categories: [],
      tags: [],
      startDate: "",
      endDate: "",
    };
    setDraftState({
      key: JSON.stringify(emptyFilters),
      filters: emptyFilters,
    });
    setIsOpen(false);
    if (onReset) {
      onReset();
      return;
    }
    startTransition(() => {
      router.replace(pathname);
    });
  };

  return (
    <div className="glass-soft flex flex-col gap-2 p-3 sm:p-4 rounded-xl">
      {/* Row 1: Search Bar & Advanced Filter Toggle */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          {isPending ? (
            <Loader2 className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-info animate-spin pointer-events-none" />
          ) : (
            <Search className="z-10 w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-foreground-secondary pointer-events-none" />
          )}
          <input
            type="text"
            placeholder={t.common.search}
            value={searchInput}
            enterKeyHint="search"
            onChange={(e) => {
              const val = e.target.value;
              setSearchInput(val);
              if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
              searchDebounceRef.current = setTimeout(() => {
                updateFilters({ search: val });
              }, 500);
            }}
            className={cn(
              "glass-soft w-full pl-8.5 py-1.5 sm:py-2 text-xs rounded-lg text-foreground placeholder:text-foreground-secondary focus:outline-none focus:border-primary transition-all",
              searchInput ? "pr-8" : "pr-3",
              isPending && "celestial-info-chip"
            )}
          />
          {searchInput && (
            <button
              type="button"
              aria-label={t.common.clearSearch}
              onClick={() => {
                setSearchInput("");
                if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
                updateFilters({ search: "" });
              }}
              className="absolute right-2 top-1/2 -translate-y-1/2 flex h-5 w-5 items-center justify-center rounded-full text-foreground-secondary hover:text-foreground hover:bg-foreground/10 transition-colors cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          className={cn(
            "p-1.5 sm:p-2 rounded-lg border transition-colors shrink-0 flex items-center justify-center cursor-pointer",
            hasAdvancedFilters || isOpen
              ? "glass-soft border border-primary/20"
              : "glass-soft text-foreground-secondary hover:text-foreground",
          )}
          title={t.common.filter}
        >
          <Filter
            className={cn(
              "w-4 h-4",
              hasAdvancedFilters || isOpen
                ? "!text-primary !fill-primary"
                : "text-foreground-secondary",
            )}
          />
        </button>
      </div>

      {/* Row 2: Compact Mobile Pills & Radix Select Sort */}
      <div className="flex items-center justify-between gap-1.5 pt-0.5">
        {/* Type Filter Pills */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => handleTypeChange("all")}
            className={cn(
              "px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-md text-[11px] font-semibold transition-colors shrink-0 cursor-pointer border",
              currentType === "all"
                ? "glass-soft border border-primary/20"
                : "glass-soft text-foreground-secondary hover:text-foreground",
            )}
          >
            {t.common.all}
          </button>

          <button
            type="button"
            onClick={() => handleTypeChange("expense")}
            className={cn(
              "px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-md text-[11px] font-semibold transition-colors shrink-0 cursor-pointer border inline-flex items-center gap-1",
              currentType === "expense"
                ? "bg-destructive text-destructive-foreground border-transparent"
                : "glass-soft text-foreground-secondary hover:text-foreground",
            )}
          >
            <ArrowDownRight className="w-3 h-3 stroke-[2.5]" />
            <span className="hidden xs:inline sm:inline">
              {t.quickAdd.expense}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleTypeChange("income")}
            className={cn(
              "px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-md text-[11px] font-semibold transition-colors shrink-0 cursor-pointer border inline-flex items-center gap-1",
              currentType === "income"
                ? "bg-success text-success-foreground border-transparent"
                : "glass-soft text-foreground-secondary hover:text-foreground",
            )}
          >
            <ArrowUpRight className="w-3 h-3 stroke-[2.5]" />
            <span className="hidden xs:inline sm:inline">
              {t.quickAdd.income}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Bulk toggle — ikon saja, sejajar dengan sorting */}
          <button
            type="button"
            title={t.tags.bulkTitle}
            aria-label={t.tags.bulkTitle}
            aria-pressed={bulkMode}
            onClick={onToggleBulkMode}
            className="inline-flex h-7.5 sm:h-8 w-7.5 sm:w-8 items-center justify-center rounded-md cursor-pointer"
          >
            <span
              className={cn(
                "flex h-5 w-5 items-center justify-center rounded-md border transition-colors",
                bulkMode
                  ? "celestial-primary-chip"
                  : "border-border-strong bg-surface text-transparent",
              )}
            >
              <Check className="h-3.5 w-3.5 stroke-3" />
            </span>
          </button>

          {/* Radix UI Sort Selector */}
          <Select
            value={currentSort}
            onValueChange={(val) => updateFilters({ sort: val })}
          >
            <SelectTrigger className="h-7.5 sm:h-8 text-[11px] w-25 sm:w-31.25 shrink-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              <SelectItem value="date_desc">
                {t.transactions.sortNewest}
              </SelectItem>
              <SelectItem value="date_asc">
                {t.transactions.sortOldest}
              </SelectItem>
              <SelectItem value="amount_desc">
                {t.transactions.sortHighest}
              </SelectItem>
              <SelectItem value="amount_asc">
                {t.transactions.sortLowest}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Row 3: Collapsible Advanced Filters (2 Separate Category Selectors) */}
      {isOpen && (
        <div className="pt-2.5 border-t border-border grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {/* 1. Account Filter */}
          <div className="flex flex-col gap-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.common.account}
            </label>
            <SearchableSelect
              {...dropdownProps("account")}
              value={draftFilters.accountId}
              onValueChange={(val) => updateDraftFilters({ accountId: val })}
              options={[
                { value: "all", label: t.common.all },
                ...accounts.map((a) => ({
                  value: a.id,
                  label: a.name,
                  icon: a.icon || "Wallet",
                  badge: `(${a.currency})`,
                })),
              ]}
              placeholder={t.common.all}
              searchPlaceholder={t.transactions.searchAccountPlaceholder}
              emptyText={t.transactions.noAccountFound}
            />
          </div>

          {/* 2. Expense Category Filter */}
          <div className="flex flex-col gap-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-destructive flex items-center gap-1">
              <ArrowDownRight className="w-3 h-3" />
              <span>{t.transactions.expenseCategoryFilter}</span>
            </label>
            <SearchableSelect
              {...dropdownProps("expenseCategory")}
              value={currentExpenseCategoryVal}
              onValueChange={(val) =>
                // Single-category pick clears the multi picker (mutually exclusive).
                updateDraftFilters({ categoryId: val, categories: [] })
              }
              options={[
                { value: "all", label: t.transactions.allExpenseCategories },
                ...expenseCategories.map((c) => ({
                  value: c.id,
                  label: formatCategoryName(c.name, language),
                  icon: c.icon || "Tag",
                  iconColor: "text-destructive",
                })),
              ]}
              placeholder={t.transactions.allExpenseCategories}
              searchPlaceholder={t.transactions.searchCategoryPlaceholder}
              emptyText={t.transactions.noCategoryFound}
            />
          </div>

          {/* 3. Income Category Filter */}
          <div className="flex flex-col gap-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-success flex items-center gap-1">
              <ArrowUpRight className="w-3 h-3" />
              <span>{t.transactions.incomeCategoryFilter}</span>
            </label>
            <SearchableSelect
              {...dropdownProps("incomeCategory")}
              value={currentIncomeCategoryVal}
              onValueChange={(val) =>
                // Single-category pick clears the multi picker (mutually exclusive).
                updateDraftFilters({ categoryId: val, categories: [] })
              }
              options={[
                { value: "all", label: t.transactions.allIncomeCategories },
                ...incomeCategories.map((c) => ({
                  value: c.id,
                  label: formatCategoryName(c.name, language),
                  icon: c.icon || "Tag",
                  iconColor: "text-success",
                })),
              ]}
              placeholder={t.transactions.allIncomeCategories}
              searchPlaceholder={t.transactions.searchCategoryPlaceholder}
              emptyText={t.transactions.noCategoryFound}
            />
          </div>

          {/* Beberapa kategori sekaligus */}
          <div className="flex flex-col gap-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.tags.multiCategory}
            </label>
            <TagMultiSelect
              tags={draftFilters.categories}
              mode="any"
              options={categories.map((category) => ({
                value: category.id,
                label: formatCategoryName(category.name, language),
              }))}
              onChange={(nextCategories) =>
                // Multi-category pick clears the single selectors (mutually exclusive).
                updateDraftFilters({
                  categories: nextCategories,
                  categoryId: nextCategories.length > 0 ? "all" : draftFilters.categoryId,
                })
              }
              label={t.tags.bulkSelectCategory}
              anyLabel={t.tags.multiModeAny}
              allLabel={t.tags.multiModeAll}
              searchPlaceholder={t.transactions.searchCategoryPlaceholder}
              showMode={false}
            />
          </div>

          {/* 4. Satu filter tag saja (multi + AND/OR) */}
          <div className="flex flex-col gap-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.transactions.tagLabel}
            </label>
            <TagMultiSelect
              tags={draftFilters.tags}
              mode="any"
              options={availableTags.map((tag) => ({ value: tag, label: tag }))}
              prefix="#"
              onChange={(nextTags) =>
                updateDraftFilters({ tags: nextTags })
              }
              label={t.tags.manageSearch}
              anyLabel={t.tags.multiModeAny}
              allLabel={t.tags.multiModeAll}
              searchPlaceholder={t.tags.manageSearch}
              showMode={false}
            />
          </div>

          {/* 5. Unified Date Range Filter */}
          <div className="flex flex-col gap-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.transactions.dateRange}
            </label>
            <DateRangePicker
              startDate={draftFilters.startDate}
              endDate={draftFilters.endDate}
              onChange={(start, end) =>
                updateDraftFilters({ startDate: start, endDate: end })
              }
              placeholder={t.transactions.dateRange}
            />
          </div>

          <div className="sm:col-span-2 lg:col-span-3 flex items-center justify-between gap-2 pt-1">
            {hasAdvancedFilters ? (
              <button
                type="button"
                onClick={handleReset}
                className="text-xs text-destructive hover:underline flex items-center gap-1 cursor-pointer font-semibold"
              >
                <X className="w-3.5 h-3.5" />
                <span>{t.common.resetFilter}</span>
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={handleApplyAdvancedFilters}
              disabled={!hasUnappliedFilters || isPending}
              className="inline-flex items-center gap-1.5 rounded-lg celestial-primary-chip px-3 py-1.5 text-xs font-semibold transition-all hover:brightness-95 dark:hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {t.common.apply}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
