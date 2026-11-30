"use client";

import React, { useState } from "react";
import { EnrichedTransaction } from "@/types/database";
import { TransactionCard } from "@/components/transactions/transaction-card";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { formatLedgerDateHeader, getLocalDateString } from "@/lib/utils/date";
import {
  formatCurrency,
  convertAmount,
  type ForexRatesMap,
} from "@/lib/utils/currency";
import { usePreferredCurrency } from "@/lib/storage/preferred-currency";
import { useLanguage } from "@/lib/i18n/language-context";
import { useUndo } from "@/lib/context/undo-context";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";

interface TransactionListProps {
  transactions: EnrichedTransaction[];
  onAddClick?: () => void;
  exchangeRates?: ForexRatesMap;
  bulkMode?: boolean;
  selectedIds?: string[];
  onToggleSelect?: (id: string) => void;
}

const BATCH_SIZE = 50;

export function TransactionList({
  transactions,
  onAddClick,
  exchangeRates,
  bulkMode = false,
  selectedIds = [],
  onToggleSelect,
}: TransactionListProps) {
  const { t, language } = useLanguage();
  const { isPendingDelete } = useUndo();
  const displayCurrency = usePreferredCurrency();
  const isPrivate = usePrivacyMode();
  const [displayLimit, setDisplayLimit] = useState(BATCH_SIZE);

  const visibleTransactions = transactions.filter(
    (tx) => !isPendingDelete(tx.id),
  );

  if (visibleTransactions.length === 0) {
    return (
      <EmptyState
        icon="Receipt"
        title={t.transactions.emptyTitle}
        description={t.transactions.emptyDesc}
        actionLabel={onAddClick ? t.transactions.addBtn : undefined}
        onAction={onAddClick}
      />
    );
  }

  const paginatedTransactions = visibleTransactions.slice(0, displayLimit);
  const hasMore = displayLimit < visibleTransactions.length;

  const groups = new Map<string, EnrichedTransaction[]>();

  for (const tx of paginatedTransactions) {
    const dateKey = getLocalDateString(tx.transaction_date);
    const list = groups.get(dateKey) || [];
    list.push(tx);
    groups.set(dateKey, list);
  }

  const sortedDates = Array.from(groups.keys()).sort(
    (a, b) => new Date(b).getTime() - new Date(a).getTime(),
  );

  return (
    <div className="flex flex-col gap-4">
      {sortedDates.map((dateKey) => {
        const dayTxs = groups.get(dateKey) || [];
        const dayNet = dayTxs.reduce((sum, t) => {
          const amtConverted = convertAmount(
            Number(t.amount),
            t.currency,
            displayCurrency,
            exchangeRates,
          );
          return sum + (t.type === "income" ? amtConverted : -amtConverted);
        }, 0);
        const formattedDayNet = `${dayNet >= 0 ? "+" : ""}${formatCurrency(dayNet, displayCurrency)}`;

        return (
          <div key={dateKey} className="flex flex-col gap-1.5">
            {/* Day Header Row with clean non-repetitive date */}
            <div className="flex items-center justify-between px-1 text-xs">
              <span className="font-bold text-foreground-secondary uppercase tracking-wider text-[10px]">
                {formatLedgerDateHeader(dateKey, language)}
              </span>
              <span className="font-mono font-bold text-foreground-secondary tnum">
                {maskCurrency(formattedDayNet, isPrivate)}
              </span>
            </div>

            {/* Day Transactions */}
            <div className="flex flex-col gap-1.5">
              {dayTxs.map((tx) => (
                <TransactionCard
                  key={tx.id}
                  transaction={tx}
                  bulkMode={bulkMode}
                  selected={selectedIds.includes(tx.id)}
                  onToggleSelect={onToggleSelect}
                />
              ))}
            </div>
          </div>
        );
      })}

      {/* Pagination Load More Controls */}
      {hasMore && (
        <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 p-3.5 rounded-xl bg-surface border border-border text-xs">
          <span className="text-foreground-secondary font-medium text-center sm:text-left">
            {t.common.showing}{" "}
            <span className="font-bold text-foreground">
              {paginatedTransactions.length}
            </span>{" "}
            / {visibleTransactions.length}
          </span>
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setDisplayLimit((prev) => prev + BATCH_SIZE)}
              className="flex-1 sm:flex-initial text-xs font-bold cursor-pointer"
            >
              {t.common.loadMore} (+
              {Math.min(
                BATCH_SIZE,
                visibleTransactions.length - paginatedTransactions.length,
              )}
              )
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setDisplayLimit(visibleTransactions.length)}
              className="flex-1 sm:flex-initial text-xs text-foreground-secondary hover:text-foreground cursor-pointer"
            >
              {t.common.showAll}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
