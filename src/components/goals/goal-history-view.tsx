'use client'

import React, { useState } from 'react'
import Link from 'next/link'
import { EnrichedSavingsGoalDeposit } from '@/types/database'
import { getGoalDepositsPage, type GoalListItem } from '@/actions/goals'
import { MoneyValue } from '@/components/ui/money-display'
import { formatDate, formatInstantInTimeZone } from '@/lib/utils/date'
import { useTimeZone } from '@/lib/timezone/timezone-context'
import { useLanguage } from '@/lib/i18n/language-context'
import { usePrivacyMode } from '@/lib/storage/privacy-mode'
import { cn } from '@/lib/utils/cn'
import { Modal } from '@/components/ui/modal'
import { EmptyState } from '@/components/ui/empty-state'
import { Button } from '@/components/ui/button'
import { ArrowLeft, ArrowDownLeft, ArrowUpRight, History } from 'lucide-react'

interface GoalHistoryViewProps {
  goal: GoalListItem
  initialDeposits: EnrichedSavingsGoalDeposit[]
  totalDeposits: number
}

export function GoalHistoryView({ goal, initialDeposits, totalDeposits }: GoalHistoryViewProps) {
  const { t, language } = useLanguage()
  const timeZone = useTimeZone()
  const isPrivate = usePrivacyMode()
  const [selectedDeposit, setSelectedDeposit] = useState<EnrichedSavingsGoalDeposit | null>(null)
  // Server-paginated deposits: first page arrives as props, load-more
  // appends subsequent pages (previously every deposit of every goal
  // was downloaded and sliced locally in 25s).
  const [deposits, setDeposits] = useState(initialDeposits)
  const [prevInitialDeposits, setPrevInitialDeposits] = useState(initialDeposits)
  if (initialDeposits !== prevInitialDeposits) {
    setPrevInitialDeposits(initialDeposits)
    setDeposits(initialDeposits)
  }
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [loadMoreFailed, setLoadMoreFailed] = useState(false)

  const handleLoadMore = async (showAll = false) => {
    if (isLoadingMore || deposits.length >= totalDeposits) return
    setIsLoadingMore(true)
    setLoadMoreFailed(false)
    try {
      let offset = deposits.length
      for (;;) {
        const page = await getGoalDepositsPage(goal.id, offset, 25)
        if (page.deposits.length === 0) break
        setDeposits((prev) => {
          const seen = new Set(prev.map((d) => d.id))
          return [...prev, ...page.deposits.filter((d) => !seen.has(d.id))]
        })
        offset += page.deposits.length
        if (!showAll || offset >= totalDeposits || page.deposits.length < 25) break
      }
    } catch {
      setLoadMoreFailed(true)
    } finally {
      setIsLoadingMore(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="flex flex-col gap-1.5">
        <Link
          href={`/goals/${goal.id}`}
          className="inline-flex items-center gap-1.5 min-h-10 py-2 text-xs font-bold text-foreground-secondary hover:text-foreground transition-colors w-fit"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          {t.goals.backToGoal}
        </Link>
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-foreground flex items-center gap-2 min-w-0">
            <History className="w-4 h-4 text-foreground-secondary shrink-0" />
            <span className="truncate">{t.goals.historyTitleLabel}</span>
          </h1>
          <span className="text-xs font-mono text-foreground-secondary shrink-0">
            {totalDeposits} {t.goals.historyEntriesLabel}
          </span>
        </div>
        <p title={goal.name} className="text-[11px] text-foreground-secondary truncate">{goal.name}</p>
      </div>

      {/* Deposit & Withdrawal History */}
      {deposits.length === 0 ? (
        <EmptyState
          mascot="sleepy"
          mascotSize="sm"
          title={t.goals.emptyHistoryLabel}
          description=""
        />
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-2">
            {deposits.map((dep) => {
              const isDeposit = dep.type === 'deposit'
              return (
                <button
                  type="button"
                  key={dep.id}
                  onClick={() => setSelectedDeposit(dep)}
                  className="w-full text-left p-3 rounded-xl glass flex items-center gap-3 group transition-all cursor-pointer hover:ring-1 hover:ring-border-strong focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <div
                    className={cn(
                      'w-7 h-7 rounded-lg flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform border',
                      isDeposit
                        ? 'bg-success-muted text-success border-success/20'
                        : 'bg-destructive-muted text-destructive border-destructive/20',
                    )}
                  >
                    {isDeposit ? <ArrowDownLeft className="w-4 h-4" /> : <ArrowUpRight className="w-4 h-4" />}
                  </div>

                  <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                    <div className="flex flex-col gap-0.5 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                      <span
                        className={cn(
                          'text-xs font-semibold text-foreground truncate transition-colors',
                          isDeposit && 'group-hover:text-success'
                        )}
                      >
                        {isDeposit ? t.goals.depositTypeLabel : t.goals.withdrawalTypeLabel}
                        {dep.account && (
                          <span className="ml-1.5 font-medium text-foreground-secondary">
                            {dep.account.name}
                          </span>
                        )}
                      </span>
                      <span
                        className={cn(
                          'text-xs font-bold break-words [overflow-wrap:anywhere] sm:shrink-0 inline-flex items-baseline',
                          isDeposit ? 'text-success' : 'text-destructive',
                        )}
                      >
                        <span>{isDeposit ? '+' : '-'}</span>
                        <MoneyValue amount={Number(dep.amount)} currency={dep.currency} className="font-bold text-inherit" />
                      </span>
                    </div>

                    <div className="flex items-center gap-2 text-[11px] text-foreground-secondary">
                      <span className="whitespace-nowrap shrink-0">
                        {formatDate(dep.deposit_date, 'd MMM yyyy', language)}
                      </span>
                      {dep.notes && <span className="truncate">{dep.notes}</span>}
                    </div>
                  </div>
                </button>
              )
            })}
          </div>

          {/* Pagination controls */}
          {deposits.length < totalDeposits && (
            <div className="pt-1 flex flex-col sm:flex-row items-center justify-between gap-2 p-2.5 rounded-xl glass-soft text-xs">
              <span className="text-foreground-secondary font-medium text-center sm:text-left text-[11px]">
                {t.common.showing}{' '}
                <span className="font-bold text-foreground">
                  {deposits.length}
                </span>{' '}
                / {totalDeposits}
              </span>
              {loadMoreFailed && (
                <span className="text-[11px] font-semibold text-destructive">
                  {t.goals.errorUnexpected}
                </span>
              )}
              <div className="flex items-center gap-1.5 w-full sm:w-auto">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void handleLoadMore(false)}
                  disabled={isLoadingMore}
                  isLoading={isLoadingMore}
                  className="flex-1 sm:flex-initial text-xs font-bold cursor-pointer h-9 px-2.5"
                >
                  {t.common.loadMore} (+{Math.min(25, totalDeposits - deposits.length)})
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void handleLoadMore(true)}
                  disabled={isLoadingMore}
                  className="flex-1 sm:flex-initial text-xs text-foreground-secondary hover:text-foreground cursor-pointer h-9 px-2"
                >
                  {t.common.showAll}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Deposit Slip Sub-Modal */}
      {selectedDeposit && (
        <Modal
          isOpen={!!selectedDeposit}
          onClose={() => setSelectedDeposit(null)}
          title={
            selectedDeposit.type === 'deposit'
              ? t.goals.depositReceiptTitle
              : t.goals.withdrawalReceiptTitle
          }
          description={`${goal.name}, ${formatDate(selectedDeposit.deposit_date, 'd MMMM yyyy', language)}`}
          maxWidth="sm"
        >
          <div className="flex flex-col gap-4 pt-1">
            {/* Amount Badge Card */}
            <div className="p-4 rounded-xl glass-strong flex flex-col items-center justify-center text-center">
              <span className="text-[10px] uppercase font-bold tracking-wider text-foreground-secondary">
                {selectedDeposit.type === 'deposit'
                  ? t.goals.allocatedFundsAmountLabel
                  : t.goals.withdrawnFundsAmountLabel}
              </span>
              <span
                className={cn(
                  'text-2xl font-black mt-1 inline-flex items-baseline',
                  selectedDeposit.type === 'deposit' ? 'text-success' : 'text-destructive',
                )}
              >
                <span>{selectedDeposit.type === 'deposit' ? '+' : '-'}</span>
                <MoneyValue amount={Number(selectedDeposit.amount)} currency={selectedDeposit.currency} className="text-2xl font-black text-inherit" />
              </span>
            </div>

            {/* Info Grid */}
            <div className="flex flex-col gap-2 text-xs">
              <div className="flex items-center justify-between gap-3 p-2.5 rounded-lg glass">
                <span className="text-foreground-secondary">{t.goals.receiptGoalLabel}</span>
                <span title={goal.name} className="font-bold text-foreground min-w-0 truncate">{goal.name}</span>
              </div>
              <div className="flex items-center justify-between gap-3 p-2.5 rounded-lg glass">
                <span className="text-foreground-secondary">{t.goals.sourceAccountShortLabel}</span>
                <span title={selectedDeposit.account?.name} className="font-bold text-foreground min-w-0 truncate">
                  {selectedDeposit.account?.name || '-'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 p-2.5 rounded-lg glass">
                <span className="text-foreground-secondary">{t.goals.receiptDateLabel}</span>
                <span className="font-mono font-bold text-foreground">
                  {selectedDeposit.created_at
                    ? formatInstantInTimeZone(selectedDeposit.created_at, timeZone, { dateStyle: 'medium', timeStyle: 'short' }, language === 'en' ? 'en-US' : 'id-ID')
                    : formatDate(selectedDeposit.deposit_date, 'd MMM yyyy', language)}
                </span>
              </div>
              {selectedDeposit.notes && (
                <div className="flex flex-col gap-1 p-2.5 rounded-lg glass">
                  <span className="text-foreground-secondary">{t.goals.receiptNotesLabel}</span>
                  <span className="font-medium text-foreground break-words [overflow-wrap:anywhere]">{selectedDeposit.notes}</span>
                </div>
              )}
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={() => setSelectedDeposit(null)}
              className="w-full mt-2 cursor-pointer"
            >
              {t.common.close}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  )
}
