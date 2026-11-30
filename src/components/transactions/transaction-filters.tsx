"use client";

import React, { useState, useTransition } from "react";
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
import { Search, Filter, X, ArrowDownRight, ArrowUpRight, Loader2, Square, CheckSquare } from "lucide-react";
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

  // Cuma satu dropdown filter yang boleh terbuka dalam satu waktu.
  const dropdownProps = (key: string) => ({
    open: activeDropdown === key,
    onOpenChange: (next: boolean) => setActiveDropdown(next ? key : null),
  });

  const isPending = externalIsPending !== undefined ? externalIsPending : internalIsPending;

  // Current values
  const currentSearch = searchParams.get("search") || "";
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

  const expenseCategories = categories.filter((c) => c.type === "expense");
  const incomeCategories = categories.filter((c) => c.type === "income");

  const currentExpenseCategoryVal = expenseCategories.some(
    (c) => c.id === currentCategoryId,
  )
    ? currentCategoryId
    : "all";

  const currentIncomeCategoryVal = incomeCategories.some(
    (c) => c.id === currentCategoryId,
  )
    ? currentCategoryId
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
    if (currentCategories.length > 0) {
      updateFilters({ type: newType, categories: null });
      return;
    }
    if (newType !== "all" && currentCategoryId !== "all") {
      const selectedCat = categories.find((c) => c.id === currentCategoryId);
      if (selectedCat && selectedCat.type !== newType) {
        updateFilters({ type: newType, categoryId: null });
        return;
      }
    }
    updateFilters({ type: newType });
  };

  const hasAdvancedFilters =
    currentAccountId !== "all" ||
    currentCategoryId !== "all" ||
    currentCategories.length > 0 ||
    currentTag !== "all" ||
    currentTags.length > 0 ||
    currentStartDate !== "" ||
    currentEndDate !== "";

  const handleReset = () => {
    if (onReset) {
      onReset();
      return;
    }
    startTransition(() => {
      router.replace(pathname);
    });
  };

  return (
    <div className="flex flex-col gap-2 p-3 sm:p-4 rounded-xl bg-surface border border-border shadow-2xs">
      {/* Row 1: Search Bar & Advanced Filter Toggle */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          {isPending ? (
            <Loader2 className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-info animate-spin pointer-events-none" />
          ) : (
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-foreground-muted pointer-events-none" />
          )}
          <input
            type="text"
            placeholder={t.common.search}
            defaultValue={currentSearch}
            onChange={(e) => {
              const val = e.target.value;
              const timer = setTimeout(() => {
                updateFilters({ search: val });
              }, 300);
              return () => clearTimeout(timer);
            }}
            className={cn(
              "w-full pl-8.5 pr-3 py-1.5 sm:py-2 text-xs bg-canvas dark:bg-surface-subtle border border-border rounded-lg text-foreground placeholder:text-foreground-muted focus:outline-none focus:border-primary transition-all",
              isPending && "bg-info-muted/40 border-info/30"
            )}
          />
        </div>

        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          className={cn(
            "p-1.5 sm:p-2 rounded-lg border transition-colors shrink-0 flex items-center justify-center cursor-pointer",
            hasAdvancedFilters || isOpen
              ? "bg-primary text-primary-foreground border-transparent"
              : "bg-secondary text-foreground-secondary border-border hover:bg-secondary-hover",
          )}
          title={t.common.filter}
        >
          <Filter className="w-4 h-4" />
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
                ? "bg-primary text-primary-foreground border-transparent"
                : "bg-surface text-foreground-secondary border-border hover:bg-secondary",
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
                : "bg-surface text-foreground-secondary border-border hover:bg-surface-hover",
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
                : "bg-surface text-foreground-secondary border-border hover:bg-surface-hover",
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
            className={cn(
              "inline-flex h-7.5 sm:h-8 w-7.5 sm:w-8 items-center justify-center rounded-md border transition-colors cursor-pointer",
              bulkMode
                ? "bg-primary text-primary-foreground border-transparent"
                : "bg-surface text-foreground-secondary border-border hover:bg-secondary",
            )}
          >
            {bulkMode ? <CheckSquare className="w-3.5 h-3.5" /> : <Square className="w-3.5 h-3.5" />}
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
              value={currentAccountId}
              onValueChange={(val) => updateFilters({ accountId: val })}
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
                updateFilters({
                  categoryId: val === "all" ? null : val,
                  type: currentType === "income" ? "all" : currentType,
                })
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
                updateFilters({
                  categoryId: val === "all" ? null : val,
                  type: currentType === "expense" ? "all" : currentType,
                })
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
              {...dropdownProps("multiCategory")}
              tags={currentCategories}
              mode="any"
              options={categories.map((category) => ({
                value: category.id,
                label: formatCategoryName(category.name, language),
              }))}
              onChange={(nextCategories) =>
                updateFilters({ categories: nextCategories.join(",") })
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
              {...dropdownProps("multiTag")}
              tags={currentTags}
              mode="any"
              options={availableTags.map((tag) => ({ value: tag, label: tag }))}
              prefix="#"
              onChange={(nextTags) =>
                updateFilters({
                  tag: null,
                  tags: nextTags.join(","),
                  tagMode: null,
                })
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
              startDate={currentStartDate}
              endDate={currentEndDate}
              onChange={(start, end) =>
                updateFilters({ startDate: start, endDate: end })
              }
              placeholder={t.transactions.dateRange}
            />
          </div>

          {hasAdvancedFilters && (
            <div className="sm:col-span-2 lg:col-span-3 flex justify-end pt-1">
              <button
                type="button"
                onClick={handleReset}
                className="text-xs text-destructive hover:underline flex items-center gap-1 cursor-pointer font-semibold"
              >
                <X className="w-3.5 h-3.5" />
                <span>{t.common.resetFilter}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
