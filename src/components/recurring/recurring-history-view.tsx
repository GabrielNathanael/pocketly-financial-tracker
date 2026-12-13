'use client'

import React, { useState } from 'react'
import Link from 'next/link'
import {
  ArrowLeft,
  ArrowUpRight,
  ArrowDownLeft,
  History,
} from 'lucide-react'
import {
  getRecurringPaymentHistoryPage,
  type RecurringHistoryTx,
  type RecurringListItem,
} from '@/actions/recurring'
import { MoneyValue } from '@/components/ui/money-display'
import { formatDate, instantToDateStringInTimeZone } from '@/lib/utils/date'
import { useTimeZone } from '@/lib/timezone/timezone-context'
import { useLanguage } from '@/lib/i18n/language-context'
import { cn } from '@/lib/utils/cn'
import { Button } from '@/components/ui/button'

interface RecurringHistoryViewProps {
  recurring: RecurringListItem
  initialHistory: RecurringHistoryTx[]
  totalHistory: number
}

export function RecurringHistoryView({
  recurring,
  initialHistory,
  totalHistory,
}: RecurringHistoryViewProps) {
  const { t, language } = useLanguage()
  const timeZone = useTimeZone()
  // Server-paginated history: first page arrives as props, load-more
  // appends subsequent pages (previously capped at 30 enriched rows
  // total, sliced locally in 25s).
  const [history, setHistory] = useState(initialHistory)
  const [prevInitialHistory, setPrevInitialHistory] = useState(initialHistory)
  if (initialHistory !== prevInitialHistory) {
    setPrevInitialHistory(initialHistory)
    setHistory(initialHistory)
  }
  const [isLoadingMore, setIsLoadingMore] = useState(false)

  const handleLoadMore = async (showAll = false) => {
    if (isLoadingMore || history.length >= totalHistory) return
    setIsLoadingMore(true)
    try {
      let offset = history.length
      for (;;) {
        const page = await getRecurringPaymentHistoryPage(recurring.id, offset, 25)
        if (page.transactions.length === 0) break
        setHistory((prev) => {
          const seen = new Set(prev.map((tx) => tx.id))
          return [...prev, ...page.transactions.filter((tx) => !seen.has(tx.id))]
        })
        offset += page.transactions.length
        if (!showAll || offset >= totalHistory || page.transactions.length < 25) break
      }
    } catch {
      // Leave the button available for a retry.
    } finally {
      setIsLoadingMore(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Link
          href={`/recurring/${recurring.id}`}
          className="p-2 rounded-xl glass-soft text-foreground-secondary hover:text-foreground transition-colors shrink-0"
          aria-label={t.common.back}
          title={t.common.back}
        >
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-foreground flex items-center gap-1.5">
            <History className="w-4 h-4 text-foreground-secondary shrink-0" />
            {t.recurring.paymentHistory}
          </h1>
          <p className="text-[11px] text-foreground-secondary truncate">
            {recurring.name}
          </p>
        </div>
      </div>

      {/* Payment History */}
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between px-0.5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
            {t.recurring.paymentHistory}
          </h2>
          <span className="text-xs font-mono text-foreground-secondary">
            {t.recurring.historyCount.replace('{count}', String(totalHistory))}
          </span>
        </div>

        {history.length === 0 ? (
          <div className="p-8 text-center glass-soft border-dashed rounded-2xl text-foreground-secondary text-xs">
            {t.recurring.noHistory}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="flex flex-col gap-2">
              {history.map((tx) => {
                const isTxExpense = tx.type === 'expense'
                return (
                  <Link
                    key={tx.id}
                    href={`/transactions/${tx.id}`}
                    className="p-3 rounded-xl glass flex items-center gap-3 group cursor-pointer transition-all hover:ring-1 hover:ring-primary/30"
                  >
                    <div
                      className={cn(
                        'w-7 h-7 rounded-lg flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform border',
                        isTxExpense
                          ? 'bg-destructive-muted text-destructive border-destructive/20'
                          : 'bg-success-muted text-success border-success/20',
                      )}
                    >
                      {isTxExpense ? <ArrowUpRight className="w-4 h-4" /> : <ArrowDownLeft className="w-4 h-4" />}
                    </div>
                    <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-foreground truncate group-hover:text-primary transition-colors">
                          {tx.description || recurring.name}
                        </span>
                        <div className="flex flex-col items-end shrink-0">
                          <span
                            className={cn(
                              'text-xs font-mono font-bold',
                              isTxExpense ? 'text-destructive' : 'text-success',
                            )}
                          >
                            {isTxExpense ? '-' : '+'}
                            <MoneyValue amount={Number(tx.amount)} currency={tx.currency} className="text-xs font-bold text-inherit" />
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-col gap-1 text-[10px] text-foreground-secondary">
                        <div className="flex items-center gap-2">
                          <span className="whitespace-nowrap shrink-0">
                            {formatDate(instantToDateStringInTimeZone(tx.transaction_date, timeZone), 'd MMM yyyy', language)}
                          </span>
                          {(!tx.payments || tx.payments.length <= 1) && tx.account && (
                            <span className="truncate">{tx.account.name}</span>
                          )}
                        </div>
                        {tx.payments && tx.payments.length > 1 ? (
                          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                            {tx.payments.slice(0, 3).map((leg) => (
                              <span
                                key={leg.account_id}
                                className="glass-soft flex min-w-0 max-w-full items-center gap-1.5 self-start rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary"
                              >
                                <span className="truncate">
                                  {leg.account?.name || tx.account?.name || ''}
                                </span>
                              </span>
                            ))}
                            {tx.payments.length > 3 && (
                              <span className="inline-flex shrink-0 items-center rounded-full bg-foreground/10 px-2 py-0.5 text-[10px] font-bold text-foreground-secondary">
                                +{tx.payments.length - 3}
                              </span>
                            )}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </Link>
                )
              })}
            </div>

            {history.length < totalHistory && (
              <div className="pt-1 flex flex-col sm:flex-row items-center justify-between gap-2 p-2.5 rounded-xl glass-soft text-xs">
                <span className="text-foreground-secondary font-medium text-center sm:text-left text-[11px]">
                  {t.common.showing}{' '}
                  <span className="font-bold text-foreground">
                    {history.length}
                  </span>{' '}
                  / {totalHistory}
                </span>
                <div className="flex items-center gap-1.5 w-full sm:w-auto">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void handleLoadMore(false)}
                    disabled={isLoadingMore}
                    isLoading={isLoadingMore}
                    className="flex-1 sm:flex-initial text-xs font-bold cursor-pointer h-7 px-2.5"
                  >
                    {t.common.loadMore} (+{Math.min(25, totalHistory - history.length)})
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void handleLoadMore(true)}
                    disabled={isLoadingMore}
                    className="flex-1 sm:flex-initial text-xs text-foreground-secondary hover:text-foreground cursor-pointer h-7 px-2"
                  >
                    {t.common.showAll}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
