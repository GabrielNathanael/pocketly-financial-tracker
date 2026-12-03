'use client'

import React from 'react'
import Link from 'next/link'
import { EnrichedRecurringTransaction, EnrichedSavingsGoal, Account } from '@/types/database'
import { EnrichedDebtWithPayments } from '@/actions/debts'
import { useLanguage } from '@/lib/i18n/language-context'
import { usePreferredCurrency } from '@/lib/storage/preferred-currency'
import { convertAmountSafe, type ForexRatesMap } from '@/lib/utils/currency'
import { MoneyValue } from '@/components/ui/money-display'
import {
  CalendarClock,
  ArrowRight,
  CheckCircle2,
  BellRing,
} from 'lucide-react'
import { differenceInCalendarDays, parseISO } from 'date-fns'

interface CompactDueBannerProps {
  recurringTransactions: EnrichedRecurringTransaction[]
  debts: EnrichedDebtWithPayments[]
  goals: EnrichedSavingsGoal[]
  accounts: Account[]
  exchangeRate?: number
  rates?: ForexRatesMap
}

export function CompactDueBanner({
  recurringTransactions,
  debts,
  goals,
  exchangeRate = 15800,
  rates,
}: CompactDueBannerProps) {
  const fx = rates ?? exchangeRate
  const { t } = useLanguage()
  const displayCurrency = usePreferredCurrency()
  const today = new Date()

  let overdueCount = 0
  let todayCount = 0
  let upcomingWeekCount = 0
  let nearestUpcomingDays: number | null = null
  let totalUrgentAmount = 0
  let hasMissingUrgentRate = false

  const addUrgentAmount = (amount: number, currency: string) => {
    const converted = convertAmountSafe(Number(amount), currency, displayCurrency, fx)
    if (converted !== null) totalUrgentAmount += converted
    else hasMissingUrgentRate = true
  }

  // 1. Recurring
  recurringTransactions.forEach((rec) => {
    if (!rec.is_active) return
    const dueDate = parseISO(rec.next_due_date)
    const diff = differenceInCalendarDays(dueDate, today)

    if (diff < 0) {
      overdueCount++
      addUrgentAmount(Number(rec.amount), rec.currency)
    } else if (diff === 0) {
      todayCount++
      addUrgentAmount(Number(rec.amount), rec.currency)
    } else if (diff <= 7) {
      upcomingWeekCount++
      nearestUpcomingDays = nearestUpcomingDays === null ? diff : Math.min(nearestUpcomingDays, diff)
    }
  })

  // 2. Debts
  debts.forEach((debt) => {
    if (debt.status !== 'active' || !debt.due_date) return
    const dueDate = parseISO(debt.due_date)
    const diff = differenceInCalendarDays(dueDate, today)

    if (diff < 0) {
      overdueCount++
      addUrgentAmount(Number(debt.remaining_amount), debt.currency)
    } else if (diff === 0) {
      todayCount++
      addUrgentAmount(Number(debt.remaining_amount), debt.currency)
    } else if (diff <= 7) {
      upcomingWeekCount++
      nearestUpcomingDays = nearestUpcomingDays === null ? diff : Math.min(nearestUpcomingDays, diff)
    }
  })

  // 3. Goals (same 7-day upcoming window as bills/recurring)
  let upcomingGoalsCount = 0
  goals.forEach((goal) => {
    if (goal.status !== 'in_progress' || !goal.target_date) return
    const dueDate = parseISO(goal.target_date)
    const diff = differenceInCalendarDays(dueDate, today)
    if (diff >= 0 && diff <= 7) {
      upcomingGoalsCount++
    }
  })

  const totalUrgentCount = overdueCount + todayCount

  // If completely clear
  if (totalUrgentCount === 0 && upcomingWeekCount === 0 && upcomingGoalsCount === 0) {
    return (
      <div className="py-2.5 px-4 rounded-2xl glass flex items-center justify-between text-xs text-foreground-secondary">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-6 h-6 rounded-lg bg-success-muted text-success border border-success/20 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-3.5 h-3.5" />
          </div>
          <span className="font-medium truncate">{t.dueCenter.allClear}</span>
        </div>
        <Link
          href="/due-center"
          className="text-[11px] font-semibold text-foreground hover:underline flex items-center gap-1 shrink-0 ml-2"
        >
          <span>{t.dashboard.viewSchedule}</span>
          <ArrowRight className="w-3 h-3" />
        </Link>
      </div>
    )
  }

  return (
    <div
      className={
        totalUrgentCount > 0
          ? 'p-3.5 sm:p-4 rounded-2xl glass outline outline-1 outline-destructive/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3'
          : 'p-3.5 sm:p-4 rounded-2xl glass flex flex-col sm:flex-row sm:items-center justify-between gap-3'
      }
    >
      <div className="flex items-center gap-3 min-w-0">
        <div
          className={
            totalUrgentCount > 0
              ? 'w-9 h-9 rounded-xl bg-destructive-muted text-destructive border border-destructive/20 flex items-center justify-center shrink-0'
              : 'w-9 h-9 rounded-xl bg-warning-muted text-warning border border-warning/20 flex items-center justify-center shrink-0'
          }
        >
          {totalUrgentCount > 0 ? (
            <BellRing className="w-4.5 h-4.5" />
          ) : (
            <CalendarClock className="w-4.5 h-4.5" />
          )}
        </div>

        <div className="flex flex-col min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs sm:text-sm font-bold text-foreground">
              {totalUrgentCount > 0
                ? `${totalUrgentCount} ${t.dashboard.urgentCommitments}`
                : `${upcomingWeekCount + upcomingGoalsCount} ${t.dashboard.upcomingDues}`}
            </span>
            {totalUrgentAmount > 0 && !hasMissingUrgentRate && (
              <span className="px-2 py-0.5 rounded-md bg-destructive-muted text-destructive border border-destructive/20 font-mono font-bold text-[11px] whitespace-nowrap">
                <MoneyValue amount={totalUrgentAmount} currency={displayCurrency} />
              </span>
            )}
          </div>
          <p className="text-[11px] text-foreground-secondary truncate mt-0.5">
            {[
              overdueCount > 0 ? `${overdueCount} ${t.dashboard.overdueLabel}` : null,
              todayCount > 0 ? `${todayCount} ${t.dashboard.dueTodayLabel}` : null,
              upcomingWeekCount > 0
                ? `${upcomingWeekCount} ${
                    nearestUpcomingDays !== null
                      ? t.dashboard.upcomingInDays.replace('{days}', String(nearestUpcomingDays))
                      : t.dashboard.next7DaysLabel
                  }`
                : null,
              upcomingGoalsCount > 0 ? `${upcomingGoalsCount} ${t.dashboard.goalsDeadlineLabel}` : null,
            ]
              .filter(Boolean)
              .join(' • ')}
          </p>
        </div>
      </div>

      <Link
        href="/due-center"
        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl gloss-strong text-xs font-bold hover:opacity-90 active:scale-95 transition-all shrink-0 cursor-pointer shadow-xs"
      >
        <span>{t.dashboard.openDueCenter}</span>
        <ArrowRight className="w-3.5 h-3.5" />
      </Link>
    </div>
  )
}
