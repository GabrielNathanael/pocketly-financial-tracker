"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { EnrichedTransaction } from "@/types/database";
import { DynamicIcon } from "@/components/ui/dynamic-icon";
import { MoneyValue } from "@/components/ui/money-display";
import { type ForexRatesMap } from "@/lib/utils/currency";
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
  /** @deprecated Historical transactions show native currency only; kept for backward compat. */
  rates?: ForexRatesMap | null;
  /** @deprecated Historical transactions show native currency only; kept for backward compat. */
  displayCurrency?: string;
}

export function TransactionCard({
  transaction,
  bulkMode = false,
  selected = false,
  onToggleSelect,
  rates: _rates,
  displayCurrency: _displayCurrency,
}: TransactionCardProps) {
  const router = useRouter();
  const { language, t } = useLanguage();
  const isIncome = transaction.type === "income";
  const cat = transaction.category;
  const acc = transaction.account;
  const cleanDesc = getCleanDescription(transaction.description);

  const allTags = buildTransactionTags(transaction.description, transaction.tags ?? []);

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
        "glass flex items-center justify-between p-3 sm:p-3.5 rounded-xl transition-colors cursor-pointer group",
        bulkMode
          ? selected
            ? "outline-1 outline-primary"
            : "hover:outline-1 hover:outline-primary/40"
          : "hover:outline-1 hover:outline-border-strong",
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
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
              selected ? "gloss-strong border border-primary/20" : "border-border glass-soft"
            }`}
          >
            {selected && <span className="text-[11px] font-bold">✓</span>}
          </span>
        )}
        <div className="w-8 h-8 rounded-lg glass-soft text-foreground flex items-center justify-center shrink-0">
          <DynamicIcon name={cat?.icon || "Tag"} className="w-4 h-4" />
        </div>

        <div className="flex min-w-0 flex-col">
          <span className="truncate text-xs font-bold text-foreground sm:text-sm">
            {formatCategoryName(cat?.name || "Uncategorized", language)}
          </span>
          <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-foreground-secondary">
            {cleanDesc && (
              <>
                <span className="max-w-32.5 truncate text-foreground-secondary sm:max-w-55">
                  {cleanDesc}
                </span>
                <span className="shrink-0">•</span>
              </>
            )}
            <span className="min-w-0 truncate">{acc?.name || t.common.account}</span>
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
                    "glass-soft text-[9px] font-bold px-1.5 py-0.5 rounded-md",
                    bulkMode
                      ? "text-foreground-secondary"
                      : "cursor-pointer text-primary hover:text-primary-hover",
                  )}
                >
                  #{tag}
                </span>
              ))}
              {allTags.length > 3 && (
                <span className="text-[9px] text-foreground-secondary">
                  +{allTags.length - 3}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="ml-3 flex shrink-0 flex-col items-end">
        <MoneyValue
          amount={isIncome ? Number(transaction.amount) : -Number(transaction.amount)}
          currency={transaction.currency}
          showSign
          className={cn(
            "whitespace-nowrap text-right text-xs font-mono font-bold tracking-tight sm:text-sm",
            isIncome ? "text-success" : "text-foreground",
          )}
        />
        <span className="text-right font-mono leading-tight text-foreground-secondary">
          <span className="block text-[10px]">
            {formatDate(transaction.transaction_date, "dd MMM")}
          </span>
          <span className="block text-[9px]">
            {new Date(transaction.transaction_date).toLocaleTimeString(
              language === "en" ? "en-US" : "id-ID",
              { hour: "2-digit", minute: "2-digit", hour12: language === "en" },
            )}
          </span>
        </span>
      </div>
    </Link>
  );
}
