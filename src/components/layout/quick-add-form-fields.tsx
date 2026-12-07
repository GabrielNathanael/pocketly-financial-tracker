"use client";

import type { ChangeEventHandler } from "react";
import { AlignLeft, Check, Hash, ListPlus, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { TagInput } from "@/components/tags/tag-input";
import type { Account, Category, TransactionType } from "@/types/database";
import { formatCategoryName } from "@/lib/utils/category-i18n";
import { useLanguage } from "@/lib/i18n/language-context";
import { cn } from "@/lib/utils/cn";

interface QuickAddAccountCategoryFieldsProps {
  txDate: string;
  onTxDateChange: (value: string) => void;
  accounts: Account[];
  selectedAccountId: string;
  onAccountChange: (value: string) => void;
  filteredCategories: Category[];
  selectedCategoryId: string;
  onCategoryChange: (value: string) => void;
  type: TransactionType;
}

export function QuickAddAccountCategoryFields({
  txDate,
  onTxDateChange,
  accounts,
  selectedAccountId,
  onAccountChange,
  filteredCategories,
  selectedCategoryId,
  onCategoryChange,
  type,
}: QuickAddAccountCategoryFieldsProps) {
  const { language, t } = useLanguage();

  return (
    <>
      {/* 3. Date Picker (Placed above Account & Category) */}
      <DatePicker value={txDate} onChange={onTxDateChange} />

      {/* 4. Account Selector */}
      <div className="flex flex-col gap-1">
        <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
          {t.quickAdd.account}
        </label>
        <SearchableSelect
          value={selectedAccountId}
          onValueChange={onAccountChange}
          options={accounts.map((a) => ({
            value: a.id,
            label: a.name,
            icon: a.icon || "Wallet",
            badge: `(${a.currency})`,
          }))}
          placeholder={t.quickAdd.selectAccount}
          searchPlaceholder={t.quickAdd.searchAccount}
          emptyText={t.quickAdd.noAccountFound}
          triggerClassName="py-2.5 rounded-xl"
        />
      </div>

      {/* 5. Category Selector */}
      <div className="flex flex-col gap-1">
        <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
          {t.quickAdd.category}
        </label>
        <SearchableSelect
          value={selectedCategoryId}
          onValueChange={onCategoryChange}
          options={filteredCategories.map((c) => ({
            value: c.id,
            label: formatCategoryName(c.name, language),
            icon: c.icon || "Tag",
            iconColor:
              type === "expense" ? "text-destructive" : "text-success",
          }))}
          placeholder={t.quickAdd.selectCategory}
          searchPlaceholder={t.quickAdd.searchCategory}
          emptyText={t.quickAdd.noCategoryFound}
          triggerClassName="py-2.5 rounded-xl"
        />
      </div>
    </>
  );
}

interface QuickAddDescriptionToolbarProps {
  description: string;
  onDescriptionChange: (value: string) => void;
  highlightScan: boolean;
  fileInputRef: { current: HTMLInputElement | null };
  onReceiptUpload: ChangeEventHandler<HTMLInputElement>;
  showItemsBreakdown: boolean;
  onToggleItemsBreakdown: () => void;
  itemsCount: number;
  showFreeMemo: boolean;
  onToggleFreeMemo: () => void;
  showTags: boolean;
  onToggleTags: () => void;
  tagsCount: number;
}

export function QuickAddDescriptionToolbar({
  description,
  onDescriptionChange,
  highlightScan,
  fileInputRef,
  onReceiptUpload,
  showItemsBreakdown,
  onToggleItemsBreakdown,
  itemsCount,
  showFreeMemo,
  onToggleFreeMemo,
  showTags,
  onToggleTags,
  tagsCount,
}: QuickAddDescriptionToolbarProps) {
  const { t } = useLanguage();

  return (
    <div className="flex flex-col gap-2">
      <input
        type="text"
        value={description}
        onChange={(e) => onDescriptionChange(e.target.value)}
        placeholder={t.quickAdd.notePlaceholder}
        className={cn(
          "w-full px-3 py-2 rounded-xl glass text-xs font-medium text-foreground placeholder:text-foreground-secondary focus:outline-none focus:!border-border-strong transition-all",
          highlightScan
            ? "!border-info/30 ring-2 ring-info/30"
            : "",
        )}
      />

      {/* Hidden File Input for Receipt Photo */}
      <input
        type="file"
        ref={fileInputRef}
        accept="image/*"
        className="hidden"
        onChange={onReceiptUpload}
      />

      {/* Action Toolbar Grid (3 Columns: Items, Memo, Tags) */}
      <div className="grid grid-cols-3 gap-1.5">
        {/* Breakdown Items Button */}
        <button
          type="button"
          onClick={onToggleItemsBreakdown}
          className={cn(
            "py-1.5 px-1 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer select-none",
            showItemsBreakdown
              ? "gloss-strong shadow-xs"
              : "glass text-foreground-secondary hover:text-foreground hover:glass-strong",
          )}
        >
          <ListPlus className="w-3 h-3 shrink-0" />
          <span className="truncate">{t.quickAdd.items}</span>
          {itemsCount > 0 && (
            <span className="px-1 py-0.2 rounded-full bg-primary-foreground/20 text-[9px] font-bold">
              {itemsCount}
            </span>
          )}
        </button>

        {/* Free Text Memo Button */}
        <button
          type="button"
          onClick={onToggleFreeMemo}
          className={cn(
            "py-1.5 px-1 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer select-none",
            showFreeMemo
              ? "gloss-strong shadow-xs"
              : "glass text-foreground-secondary hover:text-foreground hover:glass-strong",
          )}
        >
          <AlignLeft className="w-3 h-3 shrink-0" />
          <span className="truncate">{t.quickAdd.memo}</span>
        </button>

        {/* Tags (#tags) Button */}
        <button
          type="button"
          onClick={onToggleTags}
          className={cn(
            "py-1.5 px-1 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer select-none",
            showTags
              ? "gloss-strong shadow-xs"
              : "glass text-foreground-secondary hover:text-foreground hover:glass-strong",
          )}
        >
          <Hash className="w-3 h-3 shrink-0" />
          <span className="truncate">Tags</span>
          {tagsCount > 0 && (
            <span className="px-1 py-0.2 rounded-full bg-primary-foreground/20 text-[9px] font-bold">
              {tagsCount}
            </span>
          )}
        </button>
      </div>
    </div>
  );
}

interface QuickAddMemoTagsDrawersProps {
  showFreeMemo: boolean;
  freeTextMemo: string;
  onFreeTextMemoChange: (value: string) => void;
  showTags: boolean;
  tags: string[];
  onTagsChange: (tags: string[]) => void;
  tagSuggestions: string[];
  tagInput: string;
  onTagInputChange: (value: string) => void;
}

export function QuickAddMemoTagsDrawers({
  showFreeMemo,
  freeTextMemo,
  onFreeTextMemoChange,
  showTags,
  tags,
  onTagsChange,
  tagSuggestions,
  tagInput,
  onTagInputChange,
}: QuickAddMemoTagsDrawersProps) {
  const { t } = useLanguage();

  return (
    <>
      {/* 8. Expandable Free Text Memo Drawer */}
      {showFreeMemo && (
        <div className="p-3 rounded-xl glass">
          <textarea
            rows={2}
            value={freeTextMemo}
            onChange={(e) => onFreeTextMemoChange(e.target.value)}
            placeholder={t.quickAdd.memoPlaceholder}
            className="w-full p-2 rounded-lg glass text-xs text-foreground placeholder:text-foreground-secondary focus:outline-none"
          />
        </div>
      )}

      {/* 6.5 Expandable Tags (#tags) Drawer */}
      {showTags && (
        <div className="p-3 rounded-xl glass flex flex-col gap-2 animate-in fade-in duration-150">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.transactions.tagLabel}
          </span>
          <TagInput
            value={tags}
            onChange={onTagsChange}
            suggestions={tagSuggestions}
            inputValue={tagInput}
            onInputChange={onTagInputChange}
            placeholder={
              tags.length === 0
                ? t.transactions.tagPlaceholder
                : t.common.moreTagsPlaceholder
            }
            suggestionsLabel={t.tags.manageSearch}
            removeLabel={(tag) => t.tags.removeTagAria.replace("{tag}", tag)}
          />
        </div>
      )}
    </>
  );
}

interface QuickAddFooterBarProps {
  error: string | null;
  isLoading: boolean;
  saveDisabled: boolean;
  onClose: () => void;
  onSave: () => void;
}

export function QuickAddFooterBar({
  error,
  isLoading,
  saveDisabled,
  onClose,
  onSave,
}: QuickAddFooterBarProps) {
  const { t } = useLanguage();

  return (
    <>
      {error && (
        <p className="text-xs font-semibold text-destructive text-center pt-1">
          {error}
        </p>
      )}

      {/* Action Footer Bar */}
      <div className="mt-auto flex items-center justify-between gap-2 pt-2 border-t border-border">
        <button
          type="button"
          onClick={onClose}
          disabled={isLoading}
          className="px-4 py-2 rounded-xl text-xs font-bold text-foreground-secondary hover:text-foreground glass hover:glass-strong active:scale-95 transition-all cursor-pointer"
        >
          {t.common.cancel}
        </button>

        <Button
          type="button"
          onClick={onSave}
          disabled={saveDisabled}
          className="flex-1 py-2.5 h-auto font-bold text-xs rounded-xl active:scale-95 shadow-sm"
        >
          {isLoading ? (
            <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
          ) : (
            <Check className="w-3.5 h-3.5 mr-1 stroke-3" />
          )}
          <span>{t.quickAdd.recordBtn}</span>
        </Button>
      </div>
    </>
  );
}
