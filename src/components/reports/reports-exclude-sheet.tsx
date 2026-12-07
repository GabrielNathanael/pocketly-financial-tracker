"use client";

import type { Dispatch, SetStateAction } from "react";
import { format, parseISO } from "date-fns";
import type { Locale } from "date-fns";
import { Check, RotateCcw, Search, X } from "lucide-react";
import type { Category, EnrichedTransaction } from "@/types/database";
import { formatCurrency } from "@/lib/utils/currency";
import { useLanguage } from "@/lib/i18n/language-context";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { getCleanDescription } from "@/lib/utils/description";
import { DynamicIcon } from "@/components/ui/dynamic-icon";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { CompactCurrencyList } from "@/components/ui/multi-currency-kpi";

export interface ReportsExcludeSheetCategoryItem {
  id: string;
  name: string;
  category: Category | null;
  total: number;
  count: number;
  totalByCurrency: Record<string, number>;
}

interface ReportsExcludeSheetProps {
  isExcludeSheetOpen: boolean;
  onClose: () => void;
  excludeSection: "categories" | "tags" | "transactions";
  onExcludeSectionChange: Dispatch<
    SetStateAction<"categories" | "tags" | "transactions">
  >;
  excludedCategoryIds: string[];
  excludedTags: string[];
  excludedTransactionIds: string[];
  sheetCategoryType: "expense" | "income";
  onSheetCategoryTypeChange: Dispatch<SetStateAction<"expense" | "income">>;
  categorySearchQuery: string;
  onCategorySearchQueryChange: Dispatch<SetStateAction<string>>;
  tagSearchQuery: string;
  onTagSearchQueryChange: Dispatch<SetStateAction<string>>;
  txSearchQuery: string;
  onTxSearchQueryChange: Dispatch<SetStateAction<string>>;
  filteredSheetCategories: ReportsExcludeSheetCategoryItem[];
  filteredSheetTags: string[];
  filteredSheetTransactions: EnrichedTransaction[];
  onToggleExcludeCategory: (catId: string) => void;
  onToggleExcludeTag: (tag: string) => void;
  onToggleExcludeTransaction: (txId: string) => void;
  isMultiCurrencyPeriod: boolean;
  reportCurrency: string;
  moreCurrenciesLabel: (n: number) => string;
  dateFnsLocale: Locale;
  onClearAllExclusions: () => void;
  totalExclusionCount: number;
}

export function ReportsExcludeSheet({
  isExcludeSheetOpen,
  onClose,
  excludeSection,
  onExcludeSectionChange,
  excludedCategoryIds,
  excludedTags,
  excludedTransactionIds,
  sheetCategoryType,
  onSheetCategoryTypeChange,
  categorySearchQuery,
  onCategorySearchQueryChange,
  tagSearchQuery,
  onTagSearchQueryChange,
  txSearchQuery,
  onTxSearchQueryChange,
  filteredSheetCategories,
  filteredSheetTags,
  filteredSheetTransactions,
  onToggleExcludeCategory,
  onToggleExcludeTag,
  onToggleExcludeTransaction,
  isMultiCurrencyPeriod,
  reportCurrency,
  moreCurrenciesLabel,
  dateFnsLocale,
  onClearAllExclusions,
  totalExclusionCount,
}: ReportsExcludeSheetProps) {
  const { t } = useLanguage();
  const isPrivate = usePrivacyMode();
  return (
    <>
      {/* Exclude Bottom Sheet / Modal */}
      <BottomSheet
        isOpen={isExcludeSheetOpen}
        onClose={onClose}
        title={t.reports.exclude}
      >
        <div className="flex flex-col gap-3">
          <div className="glass-soft flex items-center p-1 rounded-xl w-full">
            {([
              ["categories", t.reports.excludedSectionCategories, excludedCategoryIds.length],
              ["tags", t.reports.excludedSectionTags, excludedTags.length],
              ["transactions", t.reports.excludedSectionTransactions, excludedTransactionIds.length],
            ] as const).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                onClick={() => onExcludeSectionChange(key)}
                className={cn(
                  "flex-1 py-1.5 text-xs font-bold rounded-lg transition-colors text-center cursor-pointer flex items-center justify-center gap-1.5",
                  excludeSection === key ? "glass text-foreground" : "text-foreground-secondary hover:text-foreground",
                )}
              >
                <span>{label}</span>
                {count > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full text-[10px] font-mono glass-strong border border-border-strong text-foreground">{count}</span>
                )}
              </button>
            ))}
          </div>

          {excludeSection === "categories" && (
            <>
              <p className="text-xs text-foreground-secondary leading-relaxed">{t.reports.excludeCategoriesDesc}</p>
              <div className="glass-soft flex items-center p-1 rounded-xl w-full">
                <button type="button" onClick={() => onSheetCategoryTypeChange("expense")} className={cn("flex-1 py-1.5 text-xs font-bold rounded-lg transition-colors text-center cursor-pointer", sheetCategoryType === "expense" ? "glass text-destructive" : "text-foreground-secondary hover:text-foreground")}>{t.reports.expenses}</button>
                <button type="button" onClick={() => onSheetCategoryTypeChange("income")} className={cn("flex-1 py-1.5 text-xs font-bold rounded-lg transition-colors text-center cursor-pointer", sheetCategoryType === "income" ? "glass text-success" : "text-foreground-secondary hover:text-foreground")}>{t.reports.income}</button>
              </div>
              <div className="relative">
                <Search className="z-10 w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-foreground-secondary pointer-events-none" />
                <input type="text" placeholder={t.reports.searchCategoryPlaceholder} value={categorySearchQuery} onChange={(e) => onCategorySearchQueryChange(e.target.value)} className="glass-soft w-full pl-9 pr-8 py-2 text-xs rounded-xl focus:outline-none focus:ring-1 focus:ring-ring text-foreground placeholder:text-foreground-secondary" />
                {categorySearchQuery && <button type="button" onClick={() => onCategorySearchQueryChange("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-foreground-secondary hover:text-foreground"><X className="w-3 h-3" /></button>}
              </div>
              <div className="max-h-75 overflow-y-auto space-y-2 pr-1">
                {filteredSheetCategories.length === 0 ? (
                  <div className="py-8 text-center text-xs text-foreground-secondary">{t.reports.noDataDesc}</div>
                ) : filteredSheetCategories.map((cat) => {
                  const isExcluded = excludedCategoryIds.includes(cat.id);
                  return (
                    <div key={cat.id} onClick={() => onToggleExcludeCategory(cat.id)} className={cn("flex items-start sm:items-center justify-between gap-2 p-2.5 rounded-xl transition-colors cursor-pointer select-none", isExcluded ? "border border-destructive/20 bg-destructive-muted" : "glass-soft hover:text-foreground")}>
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className={cn("w-4 h-4 rounded-md flex items-center justify-center border transition-colors shrink-0", isExcluded ? "bg-destructive border-destructive text-destructive-foreground" : "border-border bg-transparent")}>{isExcluded && <Check className="w-3 h-3 stroke-3" />}</div>
                        <div className="glass-soft w-7 h-7 rounded-lg flex items-center justify-center shrink-0"><DynamicIcon name={cat.category?.icon || (sheetCategoryType === "income" ? "TrendingUp" : "Tag")} className="w-3.5 h-3.5 text-foreground" /></div>
                        <div className="flex flex-col min-w-0">
                          <span className={cn("text-xs font-bold truncate", isExcluded ? "line-through text-foreground-secondary" : "text-foreground")}>{cat.name}</span>
                          <span className="text-[10px] text-foreground-secondary font-mono">{cat.count} {t.reports.transactionCount}</span>
                        </div>
                      </div>
                      {isMultiCurrencyPeriod ? (
                        <CompactCurrencyList
                          byCurrency={cat.totalByCurrency}
                          isPrivate={isPrivate}
                          moreLabel={moreCurrenciesLabel}

                          className="shrink-0 pl-2"
                          valueClassName={isExcluded ? "text-destructive" : "text-foreground"}
                        />
                      ) : (
                        <span className={cn("text-xs font-bold font-mono tnum shrink-0 pl-2", isExcluded ? "text-destructive" : "text-foreground")}>{maskCurrency(formatCurrency(cat.total, reportCurrency), isPrivate)}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {excludeSection === "tags" && (
            <>
              <div className="relative">
                <Search className="z-10 w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-foreground-secondary pointer-events-none" />
                <input type="text" placeholder={t.reports.searchTagPlaceholder} value={tagSearchQuery} onChange={(e) => onTagSearchQueryChange(e.target.value)} className="glass-soft w-full pl-9 pr-8 py-2 text-xs rounded-xl focus:outline-none focus:ring-1 focus:ring-ring text-foreground placeholder:text-foreground-secondary" />
                {tagSearchQuery && <button type="button" onClick={() => onTagSearchQueryChange("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-foreground-secondary hover:text-foreground"><X className="w-3 h-3" /></button>}
              </div>
              <div className="max-h-75 overflow-y-auto space-y-2 pr-1">
                {filteredSheetTags.length === 0 ? (
                  <div className="py-8 text-center text-xs text-foreground-secondary">{t.reports.noDataDesc}</div>
                ) : filteredSheetTags.map((tag) => {
                  const isExcluded = excludedTags.includes(tag);
                  return (
                    <div key={tag} onClick={() => onToggleExcludeTag(tag)} className={cn("flex items-center justify-between p-2.5 rounded-xl transition-colors cursor-pointer select-none", isExcluded ? "border border-destructive/20 bg-destructive-muted" : "glass-soft hover:text-foreground")}>
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className={cn("w-4 h-4 rounded-md flex items-center justify-center border transition-colors shrink-0", isExcluded ? "bg-destructive border-destructive text-destructive-foreground" : "border-border bg-transparent")}>{isExcluded && <Check className="w-3 h-3 stroke-3" />}</div>
                        <span className={cn("text-xs font-bold truncate", isExcluded ? "line-through text-foreground-secondary" : "text-foreground")}>#{tag}</span>
                      </div>
                      {isExcluded && <span className="text-[9px] font-bold text-destructive uppercase tracking-wider">{t.reports.excluded}</span>}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {excludeSection === "transactions" && (
            <>
              <p className="text-xs text-foreground-secondary leading-relaxed">{t.reports.excludedTransactionsHint}</p>
              <div className="relative">
                <Search className="z-10 w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-foreground-secondary pointer-events-none" />
                <input type="text" placeholder={t.reports.searchTransactionPlaceholder} value={txSearchQuery} onChange={(e) => onTxSearchQueryChange(e.target.value)} className="glass-soft w-full pl-9 pr-8 py-2 text-xs rounded-xl focus:outline-none focus:ring-1 focus:ring-ring text-foreground placeholder:text-foreground-secondary" />
                {txSearchQuery && <button type="button" onClick={() => onTxSearchQueryChange("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-foreground-secondary hover:text-foreground"><X className="w-3 h-3" /></button>}
              </div>
              <div className="max-h-75 overflow-y-auto space-y-2 pr-1">
                {filteredSheetTransactions.length === 0 ? (
                  <div className="py-8 text-center text-xs text-foreground-secondary">{t.reports.noTransactions}</div>
                ) : filteredSheetTransactions.map((tx) => {
                  const isExcluded = excludedTransactionIds.includes(tx.id);
                  const desc = getCleanDescription(tx.description) || tx.category?.name || t.common.custom;
                  const txCurrency = tx.currency || tx.account?.currency || "IDR";
                  return (
                    <div key={tx.id} onClick={() => onToggleExcludeTransaction(tx.id)} className={cn("flex items-center justify-between p-2.5 rounded-xl transition-colors cursor-pointer select-none gap-2", isExcluded ? "border border-destructive/20 bg-destructive-muted" : "glass-soft hover:text-foreground")}>
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className={cn("w-4 h-4 rounded-md flex items-center justify-center border transition-colors shrink-0", isExcluded ? "bg-destructive border-destructive text-destructive-foreground" : "border-border bg-transparent")}>{isExcluded && <Check className="w-3 h-3 stroke-3" />}</div>
                        <div className="min-w-0">
                          <p className={cn("text-xs font-bold truncate", isExcluded ? "line-through text-foreground-secondary" : "text-foreground")}>{desc}</p>
                          <p className="text-[10px] text-foreground-secondary font-mono truncate">{format(parseISO(tx.transaction_date), "dd MMM yyyy", { locale: dateFnsLocale })} • {tx.category?.name || t.reports.uncategorized}</p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <span className={cn("text-xs font-bold font-mono tnum block", tx.type === "expense" ? "text-destructive" : "text-success")}>{tx.type === "expense" ? "-" : "+"}{maskCurrency(formatCurrency(tx.amount, txCurrency), isPrivate)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          <div className="pt-2 mt-1 border-t border-border flex gap-2">
            {totalExclusionCount > 0 && (
              <Button type="button" variant="outline" onClick={onClearAllExclusions} className="py-2.5 px-3 rounded-xl font-bold text-xs cursor-pointer">
                <RotateCcw className="w-3.5 h-3.5" />
              </Button>
            )}
            <Button type="button" onClick={onClose} className="flex-1 py-2.5 rounded-xl font-bold text-xs bg-primary text-primary-foreground cursor-pointer">
              {t.reports.applyFilter.replace("{count}", String(totalExclusionCount))}
            </Button>
          </div>
        </div>
      </BottomSheet>
    </>
  );
}
