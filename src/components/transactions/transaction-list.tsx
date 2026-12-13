"use client";

import React from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { EnrichedTransaction } from "@/types/database";
import { TransactionCard } from "@/components/transactions/transaction-card";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import {
  diffDateStrings,
  formatDate,
  instantToDateStringInTimeZone,
} from "@/lib/utils/date";
import {
  useTimeZone,
  useTodayDateStringInTimeZone,
} from "@/lib/timezone/timezone-context";
import { type ForexRatesMap } from "@/lib/utils/currency";
import { MoneyValue } from "@/components/ui/money-display";
import { useLanguage } from "@/lib/i18n/language-context";
import { useUndo } from "@/lib/context/undo-context";

interface TransactionListProps {
  transactions: EnrichedTransaction[];
  /** Active account filter (migration 056 split payment): when set, day-net
   * headers credit only that account's leg of each split transaction. */
  accountId?: string;
  onAddClick?: () => void;
  /** @deprecated Historical aggregates show per-currency native totals; kept for backward compat. */
  exchangeRates?: ForexRatesMap;
  /** @deprecated Historical aggregates show per-currency native totals; kept for backward compat. */
  ratesAsOf?: string | null;
  bulkMode?: boolean;
  selectedIds?: string[];
  onToggleSelect?: (id: string) => void;
  /** Exact filtered total from the server (defaults to loaded length). */
  totalCount?: number;
  /** Whether more server pages exist beyond the loaded transactions. */
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  onShowAll?: () => void;
  openSwipeId: string | null;
  onSwipeActionsChange: (id: string | null) => void;
  onRequestDelete: (transaction: EnrichedTransaction) => void;
}

const BATCH_SIZE = 50;

/** Ledger day header with Today/Yesterday relative to the effective TZ. */
function formatLedgerHeaderInTimeZone(
  dateKey: string,
  todayStr: string,
  lang: "id" | "en",
): string {
  const diff = diffDateStrings(todayStr, dateKey);
  if (diff === 0 || diff === -1) {
    const prefix =
      diff === 0
        ? lang === "en"
          ? "Today"
          : "Hari Ini"
        : lang === "en"
          ? "Yesterday"
          : "Kemarin";
    const formatted = formatDate(
      dateKey,
      lang === "en" ? "MMMM d, yyyy" : "d MMMM yyyy",
      lang,
    );
    return `${prefix} • ${formatted}`;
  }
  return formatDate(
    dateKey,
    lang === "en" ? "EEEE, MMMM d, yyyy" : "EEEE, d MMMM yyyy",
    lang,
  );
}

export function TransactionList({
  transactions,
  accountId,
  onAddClick,
  exchangeRates: _exchangeRates,
  ratesAsOf: _ratesAsOf,
  bulkMode = false,
  selectedIds = [],
  onToggleSelect,
  totalCount,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  onShowAll,
  openSwipeId,
  onSwipeActionsChange,
  onRequestDelete,
}: TransactionListProps) {
  const { t, language } = useLanguage();
  const { isPendingDelete } = useUndo();
  const timeZone = useTimeZone();
  const todayStr = useTodayDateStringInTimeZone();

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
        mascot="search"
      />
    );
  }

  // Server-paginated: everything loaded is rendered (pages are appended
  // by the parent view); there is no client-side slicing anymore.
  const paginatedTransactions = visibleTransactions;
  const displayTotal = totalCount ?? transactions.length;

  const groups = new Map<string, EnrichedTransaction[]>();

  for (const tx of paginatedTransactions) {
    const dateKey = instantToDateStringInTimeZone(tx.transaction_date, timeZone);
    const list = groups.get(dateKey) || [];
    list.push(tx);
    groups.set(dateKey, list);
  }

  const sortedDates = Array.from(groups.keys()).sort(
    (a, b) => new Date(b).getTime() - new Date(a).getTime(),
  );

  return (
    <div
      className="flex flex-col gap-4"
      onClick={() => {
        if (openSwipeId) onSwipeActionsChange(null);
      }}
    >
      {sortedDates.map((dateKey) => {
        const dayTxs = groups.get(dateKey) || [];
        const dayNetsByCurrency = dayTxs.reduce<Record<string, number>>((acc, tx) => {
          if (accountId) {
            // Account-filtered view: a split transaction contributes only
            // that account's leg (signed by type, in the leg's currency),
            // not the parent logical total.
            const legs = tx.payments ?? [];
            let currency: string;
            let amount: number;
            if (legs.length === 0) {
              // Pre-migration read: the parent row is the only leg.
              if (tx.account_id !== accountId) return acc;
              currency = tx.currency;
              amount = Number(tx.amount) || 0;
            } else {
              const leg = legs.find((l) => l.account_id === accountId);
              if (!leg) return acc;
              currency = leg.currency || tx.currency;
              amount = Number(leg.amount) || 0;
            }
            const signed = tx.type === "income" ? amount : -amount;
            acc[currency] = (acc[currency] ?? 0) + signed;
            return acc;
          }
          const currency = tx.currency;
          const amount = Number(tx.amount) || 0;
          const signed = tx.type === "income" ? amount : -amount;
          acc[currency] = (acc[currency] ?? 0) + signed;
          return acc;
        }, {});
        const dayNetEntries = Object.entries(dayNetsByCurrency).sort(([a], [b]) =>
          a.localeCompare(b),
        );

        return (
          <div key={dateKey} className="flex flex-col gap-1.5">
            {/* Day Header Row with clean non-repetitive date */}
            <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-0.5 px-1 text-xs">
              <span className="min-w-0 truncate text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                {formatLedgerHeaderInTimeZone(dateKey, todayStr, language)}
              </span>
              <div className="flex flex-wrap justify-end gap-x-2 gap-y-0.5 text-right font-mono font-bold text-foreground-secondary tnum">
                {dayNetEntries.slice(0, 2).map(([currency, net]) => (
                  <MoneyValue
                    key={currency}
                    amount={net}
                    currency={currency}
                    showSign
                    className="whitespace-nowrap"
                  />
                ))}
                {dayNetEntries.length > 2 && (
                  <Popover>
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        className="inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold text-foreground-secondary hover:text-foreground glass-soft border border-border/60"
                      >
                        +{dayNetEntries.length - 2}
                      </button>
                    </PopoverTrigger>
                    <PopoverContent align="end" className="w-auto min-w-[180px] max-w-[min(320px,calc(100vw-2rem))] p-2">
                      <div className="flex flex-col gap-1">
                        {dayNetEntries.map(([currency, net]) => (
                          <div key={currency} className="flex items-center justify-between gap-4 rounded-md px-2 py-1.5 text-xs">
                            <span className="font-semibold text-foreground-secondary">{currency}</span>
                            <MoneyValue
                              amount={net}
                              currency={currency}
                              showSign
                              className="font-bold text-foreground whitespace-nowrap"
                            />
                          </div>
                        ))}
                      </div>
                    </PopoverContent>
                  </Popover>
                )}
              </div>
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
                  swipeActionsOpen={openSwipeId === tx.id}
                  onSwipeActionsChange={(open) =>
                    onSwipeActionsChange(open ? tx.id : null)
                  }
                  onRequestDelete={onRequestDelete}
                />
              ))}
            </div>
          </div>
        );
      })}

      {/* Pagination Load More Controls */}
      {hasMore && (
        <div className="glass flex flex-col items-center justify-between gap-3 rounded-xl p-3.5 text-xs sm:flex-row">
          <span className="text-foreground-secondary font-medium text-center sm:text-left">
            {t.common.showing}{" "}
            <span className="font-bold text-foreground">
              {paginatedTransactions.length}
            </span>{" "}
            / {displayTotal}
          </span>
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <Button
              variant="outline"
              size="sm"
              onClick={onLoadMore}
              disabled={isLoadingMore}
              isLoading={isLoadingMore}
              className="flex-1 sm:flex-initial text-xs font-bold cursor-pointer"
            >
              {t.common.loadMore} (+
              {Math.max(
                0,
                Math.min(BATCH_SIZE, displayTotal - transactions.length),
              )}
              )
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={onShowAll}
              disabled={isLoadingMore}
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
