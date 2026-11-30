"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { EnrichedTransaction } from "@/types/database";
import { DynamicIcon } from "@/components/ui/dynamic-icon";
import { formatCurrency } from "@/lib/utils/currency";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { formatDate } from "@/lib/utils/date";
import { getCleanDescription } from "@/lib/utils/description";
import { formatCategoryName } from "@/lib/utils/category-i18n";
import { useLanguage } from "@/lib/i18n/language-context";
import { cn } from "@/lib/utils/cn";
import { buildTransactionTags } from "@/lib/tags/tag-utils";

interface TransactionCardProps {
  transaction: EnrichedTransaction;
  bulkMode?: boolean;
  selected?: boolean;
  onToggleSelect?: (id: string) => void;
}

export function TransactionCard({
  transaction,
  bulkMode = false,
  selected = false,
  onToggleSelect,
}: TransactionCardProps) {
  const router = useRouter();
  const { language, t } = useLanguage();
  const isPrivate = usePrivacyMode();
  const isIncome = transaction.type === "income";
  const cat = transaction.category;
  const acc = transaction.account;
  const cleanDesc = getCleanDescription(transaction.description);

  const allTags = buildTransactionTags(transaction.description, transaction.tags ?? []);

  const formattedAmount = `${isIncome ? "+" : "-"}${formatCurrency(transaction.amount, transaction.currency)}`;

  return (
    <Link
      href={`/transactions/${transaction.id}`}
      aria-disabled={bulkMode}
      onClick={(event) => {
        if (!bulkMode) return;
        // Mode bulk: kartu tidak boleh membuka detail, klik = pilih transaksi.
        event.preventDefault();
        onToggleSelect?.(transaction.id);
      }}
      className={cn(
        "flex items-center justify-between p-3 sm:p-3.5 rounded-xl bg-surface border transition-colors cursor-pointer group",
        bulkMode
          ? selected
            ? "border-primary bg-primary/5"
            : "border-border hover:border-primary/40"
          : "border-border hover:border-border-strong",
      )}
    >
      <div className="flex items-center gap-3 min-w-0">
        {bulkMode && (
          <span
            role="checkbox"
            aria-checked={selected}
            tabIndex={0}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onToggleSelect?.(transaction.id);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                event.stopPropagation();
                onToggleSelect?.(transaction.id);
              }
            }}
            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
              selected ? "border-primary bg-primary" : "border-border bg-surface"
            }`}
          >
            {selected && <span className="text-[11px] font-bold text-primary-foreground">✓</span>}
          </span>
        )}
        <div className="w-8 h-8 rounded-lg bg-secondary border border-border text-foreground flex items-center justify-center shrink-0">
          <DynamicIcon name={cat?.icon || "Tag"} className="w-4 h-4" />
        </div>

        <div className="flex flex-col min-w-0">
          <span className="text-xs sm:text-sm font-bold text-foreground truncate">
            {formatCategoryName(cat?.name || "Uncategorized", language)}
          </span>
          <div className="flex items-center gap-1.5 text-[11px] text-foreground-secondary truncate">
            {cleanDesc && (
              <>
                <span className="truncate max-w-32.5 sm:max-w-55 text-foreground-secondary">
                  {cleanDesc}
                </span>
                <span>•</span>
              </>
            )}
            <span>{acc?.name || t.common.account}</span>
          </div>

          {allTags.length > 0 && (
            <div className="flex items-center gap-1 mt-1 overflow-hidden">
              {allTags.slice(0, 3).map((tag) => (
                <span
                  key={tag}
                  {...(bulkMode
                    ? {}
                    : {
                        role: "button",
                        tabIndex: 0,
                        onClick: (event: React.MouseEvent) => {
                          event.preventDefault();
                          event.stopPropagation();
                          router.push(`/tags?tag=${encodeURIComponent(tag)}`);
                        },
                        onKeyDown: (event: React.KeyboardEvent) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            event.stopPropagation();
                            router.push(`/tags?tag=${encodeURIComponent(tag)}`);
                          }
                        },
                      })}
                  className={cn(
                    "text-[9px] font-bold px-1.5 py-0.5 rounded-md border",
                    bulkMode
                      ? "bg-secondary border-border text-foreground-secondary"
                      : "cursor-pointer bg-primary/10 border-primary/20 text-primary hover:bg-primary/20",
                  )}
                >
                  #{tag}
                </span>
              ))}
              {allTags.length > 3 && (
                <span className="text-[9px] text-foreground-muted">
                  +{allTags.length - 3}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-col items-end shrink-0 ml-3">
        <span
          className={cn(
            "text-xs sm:text-sm font-mono font-bold tracking-tight tnum",
            isIncome ? "text-success" : "text-foreground",
          )}
        >
          {maskCurrency(formattedAmount, isPrivate)}
        </span>
        <span className="text-right font-mono leading-tight text-foreground-muted">
          <span className="block text-[10px]">
            {formatDate(transaction.transaction_date, "dd MMM")}
          </span>
          <span className="block text-[9px]">
            {new Date(transaction.transaction_date).toLocaleTimeString(
              language === "en" ? "en-US" : "id-ID",
              { hour: "2-digit", minute: "2-digit" },
            )}
          </span>
        </span>
      </div>
    </Link>
  );
}
