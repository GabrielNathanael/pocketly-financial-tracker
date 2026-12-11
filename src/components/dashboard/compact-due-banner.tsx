'use client'

import React from 'react'
import Link from 'next/link'
import type { DashboardRecurringTransaction } from '@/actions/recurring'
import type { DashboardGoal } from '@/actions/goals'
import type { EnrichedDebtWithPayments } from '@/actions/debts'
import { installmentRemaining, summarizeDebt } from '@/lib/debts/debt-schedule'
import { goalNextDueInfo } from '@/lib/goals/challenge'
import { useLanguage } from '@/lib/i18n/language-context'
import { usePreferredCurrency } from '@/lib/storage/preferred-currency'
import { convertAmountSafe, type ForexRatesMap } from '@/lib/utils/currency'
import { MoneyValue } from '@/components/ui/money-display'
import { Mascot } from '@/components/ui/mascot'
import {
  CalendarClock,
  ArrowRight,
} from 'lucide-react'
import { diffDateStrings, zonedTodayLocalNoon } from '@/lib/utils/date'
import { useTimeZone, useTodayDateStringInTimeZone } from '@/lib/timezone/timezone-context'

interface CompactDueBannerProps {
  recurringTransactions: DashboardRecurringTransaction[]
  debts: EnrichedDebtWithPayments[]
  goals: DashboardGoal[]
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
  const timeZone = useTimeZone()
  const todayStr = useTodayDateStringInTimeZone()
  const today = zonedTodayLocalNoon(timeZone)

  let overdueCount = 0
  let todayCount = 0
  let upcomingWeekCount = 0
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
    const diff = diffDateStrings(todayStr, rec.next_due_date.slice(0, 10))

    if (diff < 0) {
      overdueCount++
      addUrgentAmount(Number(rec.amount), rec.currency)
    } else if (diff === 0) {
      todayCount++
      addUrgentAmount(Number(rec.amount), rec.currency)
    } else if (diff <= 7) {
      upcomingWeekCount++
    }
  })

  // 2. Debts — canonical overdue semantics: count contracts once, sum
  // ALL overdue installments' remaining amounts (not just the next one).
  debts.forEach((debt) => {
    if (debt.status !== 'active') return
    if (!debt.installments?.length) {
      // Legacy debts without schedule rows: synthetic next-due fallback.
      const summary = summarizeDebt(debt, today)
      const nextDue = summary.nextDueDate ?? debt.due_date
      if (!nextDue) return
      const diff = diffDateStrings(todayStr, nextDue.slice(0, 10))
      const nextAmount = summary.nextDueAmount > 0 ? summary.nextDueAmount : Number(debt.remaining_amount)
      if (diff < 0) {
        overdueCount++
        addUrgentAmount(nextAmount, debt.currency)
      } else if (diff === 0) {
        todayCount++
        addUrgentAmount(nextAmount, debt.currency)
      } else if (diff <= 7) {
        upcomingWeekCount++
      }
      return
    }

    let overdueAmount = 0
    let todayAmount = 0
    let hasOverdue = false
    let hasToday = false
    let nextFutureDiff = Infinity
    for (const inst of debt.installments) {
      const rem = installmentRemaining(inst)
      if (rem.total <= 0 || !inst.due_date) continue
      const diff = diffDateStrings(todayStr, inst.due_date.slice(0, 10))
      if (diff < 0) {
        hasOverdue = true
        overdueAmount += rem.total
      } else if (diff === 0) {
        hasToday = true
        todayAmount += rem.total
      } else if (diff < nextFutureDiff) {
        nextFutureDiff = diff
      }
    }
    if (hasOverdue) {
      overdueCount++
      addUrgentAmount(overdueAmount + todayAmount, debt.currency)
    } else if (hasToday) {
      todayCount++
      addUrgentAmount(todayAmount, debt.currency)
    } else if (nextFutureDiff <= 7) {
      upcomingWeekCount++
    }
  })

  // 3. Goals — same next-due semantics as Due Center (challenge goals use
  // their next period, regular goals their deadline), overdue included.
  let upcomingGoalsCount = 0
  goals.forEach((goal) => {
    if (goal.status !== 'in_progress') return
    const dueInfo = goalNextDueInfo(goal, today, timeZone)
    if (!dueInfo.dueDateStr) return
    const diff = diffDateStrings(todayStr, dueInfo.dueDateStr.slice(0, 10))
    if (diff < 0) {
      overdueCount++
      addUrgentAmount(dueInfo.amount, goal.currency)
    } else if (diff === 0) {
      todayCount++
      addUrgentAmount(dueInfo.amount, goal.currency)
    } else if (diff <= 7) {
      upcomingGoalsCount++
    }
  })

  const totalUrgentCount = overdueCount + todayCount

  // If completely clear
  if (totalUrgentCount === 0 && upcomingWeekCount === 0 && upcomingGoalsCount === 0) {
    return (
      <div className="py-2.5 px-4 rounded-2xl glass flex items-center justify-between text-xs text-foreground-secondary">
        <div className="flex items-center gap-2.5 min-w-0">
          <Mascot mood="happy" interactive={false} showTip={false} className="w-8 h-8 shrink-0" />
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
        {totalUrgentCount > 0 ? (
          <Mascot mood="alarm" interactive={false} showTip={false} className="w-9 h-9 shrink-0" />
        ) : (
          <div className="w-9 h-9 rounded-xl bg-warning-muted text-warning border border-warning/20 flex items-center justify-center shrink-0">
            <CalendarClock className="w-4.5 h-4.5" />
          </div>
        )}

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
          <p className="text-[11px] leading-relaxed text-foreground-secondary mt-0.5">
            {[
              overdueCount > 0 ? `${overdueCount} ${t.dashboard.overdueLabel}` : null,
              todayCount > 0 ? `${todayCount} ${t.dashboard.dueTodayLabel}` : null,
              upcomingWeekCount > 0
                ? t.dashboard.upcomingBillsLabel.replace('{count}', String(upcomingWeekCount))
                : null,
              upcomingGoalsCount > 0 ? `${upcomingGoalsCount} ${t.dashboard.goalsDeadlineLabel}` : null,
            ]
              .filter(Boolean)
              .join(', ')}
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
