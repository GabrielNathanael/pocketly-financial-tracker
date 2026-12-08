'use client'

import React from 'react'
import Link from 'next/link'
import type { DebtListItem } from '@/actions/debts'
import { type ForexRatesMap } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { Badge } from '@/components/ui/badge'
import { useLanguage } from '@/lib/i18n/language-context'
import { usePreferredCurrency } from '@/lib/storage/preferred-currency'
import { MoneyValue, MoneyWithConversion } from '@/components/ui/money-display'
import { Button } from '@/components/ui/button'
import { installmentStatus, diffCalendarDays, toNum } from '@/lib/debts/debt-schedule'
import { cn } from '@/lib/utils/cn'
import { ArrowDownRight, ArrowUpRight, ChevronRight, Calendar, Flag, Plus } from 'lucide-react'

interface DebtCardProps {
  debt: DebtListItem
  rates?: ForexRatesMap | null
  displayCurrency?: string
  onRecordPaymentClick?: (debt: DebtListItem, presetAmount?: number) => void
}

export function DebtCard({ debt, rates, displayCurrency: displayCurrencyProp, onRecordPaymentClick }: DebtCardProps) {
  const { t, language } = useLanguage()
  const preferred = usePreferredCurrency()
  const displayCurrency = displayCurrencyProp || preferred
  const isDebt = debt.type === 'debt'
  const summary = debt.summary
  const isPaid = summary.isSettled
  const isWrittenOff = debt.status === 'written_off' || (isPaid && summary.writtenOffTotal > 0)
  const progress = Math.min(100, Math.max(0, summary.settledPercent))
  const nextDaysDiff = summary.nextDueDate ? diffCalendarDays(summary.nextDueDate) : null
  const promiseDate = debt.promise_date ? debt.promise_date.slice(0, 10) : null
  const promiseDiff = promiseDate ? diffCalendarDays(promiseDate) : null
  const promiseBroken = debt.type === 'receivable' && !isPaid && promiseDiff !== null && promiseDiff < 0

  const dueLabel = (days: number | null): string | null => {
    if (days === null) return null
    if (days < 0) return t.debts.overdueDays.replace('{days}', String(Math.abs(days)))
    if (days === 0) return t.debts.dueToday
    return t.debts.dueInDays.replace('{days}', String(days))
  }

  const nextStatus = summary.nextInstallment
    ? installmentStatus(summary.nextInstallment)
    : null
  const showSegments = summary.installmentCount > 1 && summary.installmentCount <= 12

  return (
    <div className="p-4 rounded-xl glass flex flex-col gap-3 transition-all hover:ring-1 hover:ring-border-strong min-w-0">
      <div className="flex items-start justify-between gap-2">
        <Link href={`/debts/${debt.id}`} className="flex items-center gap-2.5 min-w-0 group cursor-pointer flex-1">
          <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 glass-soft ${
            isDebt ? 'text-destructive' : 'text-success'
          }`}>
            {isDebt ? <ArrowDownRight className="w-4 h-4" /> : <ArrowUpRight className="w-4 h-4" />}
          </div>

          <div className="flex flex-col min-w-0">
            <div className="flex items-start gap-1 min-w-0">
              <span className="text-xs sm:text-sm font-bold text-foreground break-words line-clamp-2 min-w-0">
                {debt.counterparty_name}
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-foreground-secondary opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-foreground-secondary">
              <span>{isDebt ? t.debts.debtType : t.debts.receivableType}</span>
              {summary.nextDueDate && !isPaid && (
                <span className="inline-flex items-center gap-0.5 text-[10px] font-mono">
                  <Calendar className="w-3 h-3" /> {formatDate(summary.nextDueDate, 'dd MMM', language)}
                </span>
              )}
              {promiseDate && !isPaid && debt.type === 'receivable' && (
                <span className={cn(
                  'inline-flex items-center gap-0.5 text-[10px] font-semibold',
                  promiseBroken ? 'text-destructive' : 'text-foreground-secondary',
                )}>
                  <Flag className="w-3 h-3" />
                  {promiseBroken
                    ? t.debts.brokenPromise
                    : `${t.debts.promiseLabel} ${formatDate(promiseDate, 'dd MMM', language)}`}
                </span>
              )}
            </div>
          </div>
        </Link>

        <Badge variant={isPaid ? 'success' : isDebt ? 'danger' : 'success'} className="shrink-0">
          {isPaid ? (isWrittenOff ? t.debts.writtenOffStatus : t.debts.paidStatus) : t.debts.activeStatus}
        </Badge>
      </div>

      {/* Repayment thermometer */}
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2 text-[10px] font-semibold">
          <span className={isPaid ? 'text-success' : 'text-foreground-secondary'}>
            {t.debts.paidPct.replace('{pct}', String(Math.round(progress)))}
          </span>
          {summary.installmentCount > 1 && summary.nextSequence !== null && !isPaid && (
            <span className="text-foreground-secondary truncate">
              {t.debts.installmentOf.replace('{n}', String(summary.nextSequence)).replace('{m}', String(summary.installmentCount))}
            </span>
          )}
          {isPaid && summary.installmentCount > 1 && (
            <span className="text-foreground-secondary">
              {summary.installmentCount} {t.debts.periodsLabel}
            </span>
          )}
        </div>
        {showSegments ? (
          <div className="flex gap-1" aria-hidden="true">
            {debt.installments.map((inst) => {
              const st = installmentStatus(inst)
              const paidPortion = st.remaining.totalDue > 0
                ? Math.min(100, Math.max(0, ((st.remaining.paidTotal + st.remaining.writtenOffTotal) / st.remaining.totalDue) * 100))
                : 100
              return (
                <div key={inst.sequence} className="h-1.5 flex-1 rounded-full bg-surface-muted overflow-hidden">
                  <div
                    className={cn(
                      'h-full rounded-full transition-all duration-300',
                      st.state === 'settled'
                        ? 'bg-success'
                        : st.state === 'overdue'
                          ? 'bg-destructive'
                          : isDebt
                            ? 'bg-destructive/70'
                            : 'bg-success/70',
                    )}
                    style={{ width: `${st.state === 'settled' ? 100 : paidPortion}%` }}
                  />
                </div>
              )
            })}
          </div>
        ) : (
          <div className="w-full bg-surface-muted h-1.5 rounded-full overflow-hidden" aria-hidden="true">
            <div
              className={cn(
                'h-full transition-all duration-300',
                isPaid ? 'bg-success' : isDebt ? 'bg-destructive' : 'bg-success',
              )}
              style={{ width: `${progress}%` }}
            />
          </div>
        )}
        {nextStatus && !isPaid && (
          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
            <span className="font-semibold text-foreground-secondary">{t.debts.nextInstallment}:</span>
            <MoneyValue amount={summary.nextDueAmount} currency={debt.currency} className="font-mono font-bold text-foreground" />
            {dueLabel(nextDaysDiff) && (
              <span className={cn(
                'inline-flex rounded-md px-1.5 py-0.5 font-bold border',
                nextStatus.state === 'overdue' && 'bg-destructive-muted text-destructive border-destructive/20',
                nextStatus.state === 'due_today' && 'bg-warning-muted text-warning border-warning/20',
                nextStatus.state !== 'overdue' && nextStatus.state !== 'due_today' && 'glass-soft text-foreground-secondary border-border',
              )}>
                {dueLabel(nextDaysDiff)}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Amounts */}
      <div className="grid grid-cols-2 gap-2 text-xs font-mono tnum">
        <div className="min-w-0">
          <span className="text-foreground-secondary text-[10px] font-sans uppercase tracking-wider block truncate">
            {t.debts.remainingTagihan}
          </span>
          <MoneyWithConversion
            amount={summary.principalRemaining}
            currency={debt.currency}
            displayCurrency={displayCurrency}
            rates={rates}
            amountClassName={cn(
              'font-bold break-words [overflow-wrap:anywhere]',
              isPaid ? 'text-foreground-secondary' : isDebt ? 'text-destructive' : 'text-success',
            )}
            approxClassName="block text-[10px] font-mono text-foreground-secondary break-words [overflow-wrap:anywhere]"
            className="min-w-0"
          />
        </div>

        <div className="min-w-0 text-right">
          <span className="text-foreground-secondary text-[10px] font-sans uppercase tracking-wider block truncate">
            {summary.interestRemaining > 0 || summary.feeRemaining > 0 ? t.debts.totalRemaining : t.debts.principalLabel}
          </span>
          {summary.interestRemaining > 0 || summary.feeRemaining > 0 ? (
            <MoneyWithConversion
              amount={summary.totalRemaining}
              currency={debt.currency}
              displayCurrency={displayCurrency}
              rates={rates}
              amountClassName="font-bold break-words [overflow-wrap:anywhere] text-foreground"
              approxClassName="block text-[10px] font-mono text-foreground-secondary break-words [overflow-wrap:anywhere]"
              className="min-w-0"
            />
          ) : (
            <MoneyValue
              amount={toNum(debt.initial_amount)}
              currency={debt.currency}
              className="font-semibold text-foreground-secondary break-words [overflow-wrap:anywhere]"
            />
          )}
        </div>
      </div>

      {(summary.interestRemaining > 0 || summary.feeRemaining > 0) && (
        <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
          {summary.interestRemaining > 0 && (
            <span className="inline-flex items-center gap-1 rounded-md glass-soft px-1.5 py-0.5">
              <span className="font-sans text-foreground-secondary">{t.debts.interestRemaining}</span>
              <MoneyValue amount={summary.interestRemaining} currency={debt.currency} className="font-semibold" />
            </span>
          )}
          {summary.feeRemaining > 0 && (
            <span className="inline-flex items-center gap-1 rounded-md glass-soft px-1.5 py-0.5">
              <span className="font-sans text-foreground-secondary">{t.debts.feeRemaining}</span>
              <MoneyValue amount={summary.feeRemaining} currency={debt.currency} className="font-semibold" />
            </span>
          )}
        </div>
      )}

      {!isPaid && onRecordPaymentClick && (
        <div className="pt-2.5 border-t border-border flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
          <Link
            href={`/debts/${debt.id}`}
            className="text-[11px] font-semibold text-foreground-secondary hover:text-foreground transition-colors self-start whitespace-nowrap"
          >
            {t.debts.viewFullHistory}
          </Link>
          <Button
            size="sm"
            onClick={() => onRecordPaymentClick(debt, summary.nextDueAmount > 0 ? summary.nextDueAmount : undefined)}
            className="w-full sm:w-auto whitespace-nowrap gap-1.5"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            {t.debts.recordPayment}
          </Button>
        </div>
      )}
    </div>
  )
}
