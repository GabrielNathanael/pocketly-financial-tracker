'use client'

import React, { useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Account, type RecurringFrequency } from '@/types/database'
import { calculateNextDueDate } from '@/lib/utils/recurring'
import type { DebtListItem } from '@/actions/debts'
import { installmentRemaining } from '@/lib/debts/debt-schedule'
import { processRecurringPayment, processRecurringCatchUp, type DueCenterRecurringItem } from '@/actions/recurring'
import type { DueCenterGoal, GoalListItem } from '@/actions/goals'
import { getCreditCardsForDueCenter, type CreditCardDueItem } from '@/actions/credit-cards'
import { DebtPaymentModal } from '@/components/debts/debt-payment-modal'
import { GoalDepositModal } from '@/components/goals/goal-deposit-modal'
import { TransferModal } from '@/components/accounts/transfer-modal'
import { BottomSheet } from '@/components/ui/bottom-sheet'
import { Button } from '@/components/ui/button'
import { useLanguage } from '@/lib/i18n/language-context'
import { formatCurrency } from '@/lib/utils/currency'
import { MoneyValue } from '@/components/ui/money-display'
import { usePrivacyMode, maskCurrency } from '@/lib/storage/privacy-mode'
import { DynamicIcon } from '@/components/ui/dynamic-icon'
import { Mascot } from '@/components/ui/mascot'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  AlertTriangle,
  Search,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react'
import { cn } from '@/lib/utils/cn'
import { challengeNextDue, goalNextDueInfo, isValidChallengeConfig } from '@/lib/goals/challenge'
import { useTimeZone, useTodayDateStringInTimeZone } from '@/lib/timezone/timezone-context'
import { diffDateStrings, instantToDateStringInTimeZone, zonedTodayLocalNoon } from '@/lib/utils/date'
import {
  addDays,
  differenceInCalendarDays,
  eachMonthOfInterval,
  format,
  getDaysInMonth,
  startOfMonth,
} from 'date-fns'
import { id as idLocale, enUS } from 'date-fns/locale'
import { toast } from 'sonner'

/**
 * Parse a DATE-string (yyyy-MM-dd) as LOCAL noon from its parts. `parseISO`
 * treats it as UTC midnight, so formatting it locally shifts the day
 * backwards anywhere west of UTC — calendar keys must never round-trip
 * through instants.
 */
function parseDateKey(value: string): Date {
  const [y, m, d] = value.slice(0, 10).split('-').map(Number)
  return new Date(y || 1970, (m || 1) - 1, d || 1, 12, 0, 0, 0)
}

interface DueCenterViewProps {
  recurringTransactions: DueCenterRecurringItem[]
  debts: DebtListItem[]
  goals: DueCenterGoal[]
  accounts: Account[]
}

interface DueItem {
  id: string
  source: 'recurring' | 'debt' | 'goal' | 'credit_card'
  rawId: string
  title: string
  subtitle: string
  amount: number
  currency: string
  dueDate: string
  daysDiff: number
  icon: string
  color?: string
  link: string
  ctaText: string
  accountName?: string
  categoryName?: string
}

export function DueCenterView({
  recurringTransactions: recurringTransactionsProp,
  debts,
  goals,
  accounts: accountsProp,
}: DueCenterViewProps) {
  const { t, language } = useLanguage()
  const router = useRouter()
  const isPrivate = usePrivacyMode()
  const dateFnsLocale = language === 'id' ? idLocale : enUS
  const timeZone = useTimeZone()
  const todayStr = useTodayDateStringInTimeZone()
  // Local noon whose calendar components are the effective-today date, so
  // date-fns calendar math reasons about the effective zone, not device local.
  const effectiveToday = zonedTodayLocalNoon(timeZone)
  const [filterSource, setFilterSource] = useState<'all' | 'recurring' | 'debt' | 'goal' | 'credit_card'>('all')
  const [filterUrgency, setFilterUrgency] = useState<'all' | 'overdue' | 'today' | 'soon' | 'later'>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [processingId, setProcessingId] = useState<string | null>(null)
  const [paymentDebtId, setPaymentDebtId] = useState<string | null>(null)
  const [paymentContext, setPaymentContext] = useState<{
    amount: number
    sequence: number
    dueDate: string
  } | null>(null)
  const [depositGoalState, setDepositGoalState] = useState<{ id: string; amount: number } | null>(null)
  const [confirmRecurring, setConfirmRecurring] = useState<{
    id: string
    occurrenceDate: string
  } | null>(null)
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string | null>(null)
  const [payCardState, setPayCardState] = useState<{
    accountId: string
    amount?: number
    currency?: string
  } | null>(null)
  // Credit-card statements come from their own action; fetched here (the
  // page passes the other sources as props) and refetched after a payment.
  const [creditCardDues, setCreditCardDues] = useState<CreditCardDueItem[]>([])
  const [creditCardRefreshKey, setCreditCardRefreshKey] = useState(0)

  React.useEffect(() => {
    let active = true
    getCreditCardsForDueCenter()
      .then((rows) => {
        if (active) setCreditCardDues(rows)
      })
      .catch(() => {
        // Keep the rest of the due center usable when statements fail.
      })
    return () => {
      active = false
    }
  }, [creditCardRefreshKey])

  // Local copies so a quick-pay can patch the schedule (next due date +
  // account balance) immediately instead of a full route refresh.
  // Reset whenever fresh server props arrive.
  const [recurringTransactions, setRecurringTransactions] = useState(recurringTransactionsProp)
  const [prevRecurringProp, setPrevRecurringProp] = useState(recurringTransactionsProp)
  if (recurringTransactionsProp !== prevRecurringProp) {
    setPrevRecurringProp(recurringTransactionsProp)
    setRecurringTransactions(recurringTransactionsProp)
  }
  const [accountsState, setAccountsState] = useState(accountsProp)
  const [prevAccountsProp, setPrevAccountsProp] = useState(accountsProp)
  if (accountsProp !== prevAccountsProp) {
    setPrevAccountsProp(accountsProp)
    setAccountsState(accountsProp)
  }
  const accounts = accountsState

  const paymentDebt = paymentDebtId ? debts.find((d) => d.id === paymentDebtId) ?? null : null
  const depositGoal = depositGoalState
    ? (goals.find((g) => g.id === depositGoalState.id) ?? null)
    : null
  const confirmRec = confirmRecurring
    ? (recurringTransactions.find((r) => r.id === confirmRecurring.id) ?? null)
    : null
  const confirmNextDue =
    confirmRec && confirmRecurring
      ? calculateNextDueDate(
          confirmRecurring.occurrenceDate,
          confirmRec.frequency as RecurringFrequency,
          confirmRec.interval_count || 1,
          confirmRec.anchor_day ??
            (Number(String(confirmRec.start_date ?? confirmRecurring.occurrenceDate).substring(8, 10)) ||
              undefined),
        )
      : null
  const confirmOverdueCount = (() => {
    if (!confirmRec || !confirmRecurring || confirmRecurring.occurrenceDate >= todayStr) return 0
    let count = 0
    let cursor = confirmRecurring.occurrenceDate
    while (cursor <= todayStr && count < 36) {
      count++
      cursor = calculateNextDueDate(
        cursor,
        confirmRec.frequency as RecurringFrequency,
        confirmRec.interval_count || 1,
        confirmRec.anchor_day ??
          (Number(String(confirmRec.start_date ?? confirmRecurring.occurrenceDate).substring(8, 10)) ||
            undefined),
      )
    }
    return count
  })()

  const items: DueItem[] = []

  // 1. Process Recurring Transactions
  recurringTransactions.forEach((rec) => {
    if (!rec.is_active) return
    const daysDiff = diffDateStrings(todayStr, rec.next_due_date)

    items.push({
      id: `rec-${rec.id}`,
      rawId: rec.id,
      source: 'recurring',
      title: rec.name,
      subtitle: rec.category?.name || t.dueCenter.recurringBill,
      amount: Number(rec.amount),
      currency: rec.currency,
      dueDate: rec.next_due_date,
      daysDiff,
      icon: rec.category?.icon || 'Repeat',
      link: `/recurring/${rec.id}`,
      ctaText: t.dueCenter.viewDetails,
      accountName: rec.account?.name,
      categoryName: rec.category?.name,
    })
  })

  // 2. Process Debts — next unpaid installment (not the whole remaining balance)
  debts.forEach((debt) => {
    if (debt.status !== 'active') return
    const summary = debt.summary
    const nextDue = summary.nextDueDate ?? debt.due_date
    if (!nextDue) return
    const daysDiff = diffDateStrings(todayStr, nextDue)
    const remainingAmount = summary.nextDueAmount > 0 ? summary.nextDueAmount : Number(debt.remaining_amount)

    items.push({
      id: `debt-${debt.id}`,
      rawId: debt.id,
      source: 'debt',
      title: `${debt.type === 'debt' ? t.dueCenter.payDebt : t.dueCenter.collectLoan}: ${debt.counterparty_name}`,
      subtitle:
        summary.installmentCount > 1 && summary.nextSequence !== null
          ? t.debts.installmentOf.replace('{n}', String(summary.nextSequence)).replace('{m}', String(summary.installmentCount))
          : debt.notes || t.dueCenter.debtDue,
      amount: remainingAmount,
      currency: debt.currency,
      dueDate: nextDue,
      daysDiff,
      icon: 'Scale',
      link: `/debts/${debt.id}`,
      ctaText: t.dueCenter.viewDetails,
    })
  })

  // Challenge goals surface their next scheduled period here (date + amount
  // needed), not the far-away final deadline with the full remaining total.
  const getGoalDueInfo = (goal: DueCenterGoal) =>
    goalNextDueInfo(goal, zonedTodayLocalNoon(timeZone), timeZone)

  // 3. Process Goals
  goals.forEach((goal) => {
    if (goal.status !== 'in_progress' || !goal.target_date) return
    const dueInfo = getGoalDueInfo(goal)
    if (!dueInfo.dueDateStr) return
    const daysDiff = diffDateStrings(todayStr, dueInfo.dueDateStr)
    const remainingAmount = dueInfo.amount

    items.push({
      id: `goal-${goal.id}`,
      rawId: goal.id,
      source: 'goal',
      title: goal.name,
      subtitle: t.dueCenter.goalDue,
      amount: remainingAmount,
      currency: goal.currency,
      dueDate: dueInfo.dueDateStr,
      daysDiff,
      icon: goal.icon || 'Target',
      link: `/goals/${goal.id}`,
      ctaText: t.dueCenter.depositGoal,
      categoryName: goal.category?.name,
    })
  })

  // 4. Process Credit Card Statements — payment is a transfer into the card,
  // never an expense, so it stays out of the calendar cash totals below.
  creditCardDues.forEach((card) => {
    const rawDaysDiff = diffDateStrings(todayStr, card.dueDate)
    // A statement flagged overdue is treated as overdue even if the stored
    // due date has not gone past today yet.
    const daysDiff = card.status === 'overdue' ? Math.min(rawDaysDiff, -1) : rawDaysDiff
    const statusLabel =
      card.status === 'overdue'
        ? t.dueCenter.creditCardStatusOverdue
        : card.status === 'partial'
          ? t.dueCenter.creditCardStatusPartial
          : t.dueCenter.creditCardStatusOpen

    items.push({
      id: `card-${card.accountId}-${card.statementId}`,
      rawId: card.accountId,
      source: 'credit_card',
      title: card.accountName,
      subtitle: statusLabel,
      amount: Number(card.totalDue) || 0,
      currency: card.currency,
      dueDate: card.dueDate,
      daysDiff,
      icon: 'CreditCard',
      link: `/accounts/${card.accountId}`,
      ctaText: t.dueCenter.payCard,
      accountName: card.accountName,
    })
  })

  // Sort by urgency: most overdue first, then closest due date
  items.sort((a, b) => a.daysDiff - b.daysDiff)

  // Compute urgency counts
  const overdueCount = items.filter((i) => i.daysDiff < 0).length
  const todayCount = items.filter((i) => i.daysDiff === 0).length
  const soonCount = items.filter((i) => i.daysDiff > 0 && i.daysDiff <= 7).length
  const laterCount = items.filter((i) => i.daysDiff > 7).length

  // Filter by source, urgency, and search query
  const filteredItems = items.filter((item) => {
    if (filterSource !== 'all' && item.source !== filterSource) return false
    
    if (filterUrgency === 'overdue' && item.daysDiff >= 0) return false
    if (filterUrgency === 'today' && item.daysDiff !== 0) return false
    if (filterUrgency === 'soon' && (item.daysDiff <= 0 || item.daysDiff > 7)) return false
    if (filterUrgency === 'later' && item.daysDiff <= 7) return false

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase()
      return (
        item.title.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        (item.accountName && item.accountName.toLowerCase().includes(q))
      )
    }
    return true
  })

  // Recurring occurrences over the next 30 days (from today), grouped by date.
  // Future occurrences are stepped with the same frequency rules the processor
  // uses; totals stay per currency and are never summed across currencies.
  const recurringTimeline = React.useMemo(() => {
    const stepDate = (date: Date, frequency: string, interval: number, anchorDay?: number | null): Date =>
      parseDateKey(
        calculateNextDueDate(
          format(date, 'yyyy-MM-dd'),
          frequency as RecurringFrequency,
          interval,
          anchorDay,
        ),
      )

    const todayStart = zonedTodayLocalNoon(timeZone)
    const horizon = addDays(todayStart, 30)

    type Occurrence = {
      dateKey: string
      name: string
      amount: number
      currency: string
      type: string
      icon: string
      recurringId: string
    }
    const occurrences: Occurrence[] = []

    recurringTransactions.forEach((rec) => {
      if (!rec.is_active) return
      let current = parseDateKey(rec.next_due_date)
      if (Number.isNaN(current.getTime())) return
      const endLimit = rec.end_date ? parseDateKey(rec.end_date) : null
      const interval = rec.interval_count || 1
      const anchorDay =
        rec.anchor_day ?? (Number(String(rec.start_date ?? rec.next_due_date).substring(8, 10)) || undefined)
      let guard = 0
      // String compare: `current` is local midnight while todayStart is noon,
      // so a direct `<` would step an occurrence due today away to next period.
      while (format(current, 'yyyy-MM-dd') < todayStr && guard++ < 400) {
        current = stepDate(current, rec.frequency, interval, anchorDay)
      }
      // Separate budget for horizon collection: a far-past rule must not
      // spend the whole guard just stepping up to today.
      let horizonGuard = 0
      while (current <= horizon && horizonGuard++ < 400) {
        if (!endLimit || current <= endLimit) {
          occurrences.push({
            dateKey: format(current, 'yyyy-MM-dd'),
            name: rec.name,
            amount: Number(rec.amount) || 0,
            currency: rec.currency || rec.account?.currency || 'IDR',
            type: rec.type,
            icon: rec.category?.icon || 'Repeat',
            recurringId: rec.id,
          })
        }
        current = stepDate(current, rec.frequency, interval, anchorDay)
      }
    })

    occurrences.sort((a, b) => a.dateKey.localeCompare(b.dateKey))

    const byDate = new Map<
      string,
      {
        items: Occurrence[]
        expenseByCur: Map<string, number>
        incomeByCur: Map<string, number>
      }
    >()
    occurrences.forEach((occ) => {
      const group =
        byDate.get(occ.dateKey) ||
        { items: [] as Occurrence[], expenseByCur: new Map(), incomeByCur: new Map() }
      group.items.push(occ)
      const totals = occ.type === 'income' ? group.incomeByCur : group.expenseByCur
      totals.set(occ.currency, (totals.get(occ.currency) || 0) + occ.amount)
      byDate.set(occ.dateKey, group)
    })

    return Array.from(byDate.entries()).map(([dateKey, group]) => ({
      dateKey,
      items: group.items,
      expenseByCur: group.expenseByCur,
      incomeByCur: group.incomeByCur,
    }))
  }, [recurringTransactions, timeZone, todayStr])

  const earliestOverdueDate = filteredItems.reduce<Date | null>((min, item) => {
    if (item.daysDiff >= 0) return min
    const d = parseDateKey(item.dueDate)
    return !min || d < min ? d : min
  }, null)
  // Cap the strip at ~12 months back so one ancient overdue item cannot
  // render years of empty month grids; older items stay reachable via the
  // overdue chip/day popovers of the months that still render... items in
  // capped months remain in the counts above.
  const stripFloor = addDays(effectiveToday, -366)
  const timelineMonths = eachMonthOfInterval({
    start: startOfMonth(
      earliestOverdueDate && earliestOverdueDate < stripFloor ? stripFloor : (earliestOverdueDate ?? effectiveToday),
    ),
    end: addDays(effectiveToday, 30),
  })
  const weekdayLabels = Array.from({ length: 7 }, (_, i) =>
    format(addDays(new Date(2023, 0, 1), i), 'EEE', { locale: dateFnsLocale }),
  )
  const todayStart = effectiveToday
  const todayKey = todayStr

  // Unified 30-day calendar entries: recurring occurrences plus debt due
  // dates and goal deadlines inside the horizon, honoring the source filter.
  // Goal amounts are savings milestones (not cash out), so they tint the day
  // but stay out of the cash totals; displayed amounts stay native.
  const calendarDays = React.useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    const todayStart = zonedTodayLocalNoon(timeZone)
    const todayKeyLocal = todayStr
    const horizon = addDays(todayStart, 30)

    type CalItem = {
      kind: 'recurring' | 'debt' | 'goal' | 'credit_card'
      id: string
      name: string
      amount: number
      currency: string
      // 'transfer' (credit-card payment) tints the day but is never cash
      // expense/income, so it stays out of the day totals.
      type: 'expense' | 'income' | 'goal' | 'transfer'
      icon: string
      href: string
      debtId?: string
      dateStr: string
      debtType?: string
      sequence?: number
      metaText?: string
      creditCardAccountId?: string
      creditCardPayAmount?: number
    }
    type CalDay = {
      dateKey: string
      items: CalItem[]
      expenseByCur: Map<string, number>
      incomeByCur: Map<string, number>
    }

    const byDate = new Map<string, CalDay>()
    let calendarOverdueCount = 0
    // Canonical count is per contract: a debt with three overdue
    // installments counts once here, matching the list/banner semantics.
    const overdueDebtIds = new Set<string>()
    const addItem = (dateKey: string, item: CalItem) => {
      const day =
        byDate.get(dateKey) ||
        ({
          dateKey,
          items: [] as CalItem[],
          expenseByCur: new Map<string, number>(),
          incomeByCur: new Map<string, number>(),
        } satisfies CalDay)
      day.items.push(item)
      // Cash totals only count from today forward (the 30-day header totals);
      // overdue items still tint their own day cells and appear in popovers.
      if (dateKey >= todayKeyLocal) {
        if (item.type === 'expense') {
          day.expenseByCur.set(
            item.currency,
            (day.expenseByCur.get(item.currency) || 0) + item.amount,
          )
        } else if (item.type === 'income') {
          day.incomeByCur.set(
            item.currency,
            (day.incomeByCur.get(item.currency) || 0) + item.amount,
          )
        }
      }
      byDate.set(dateKey, day)
    }

    const matchesSearch = (name: string) =>
      !query || name.toLowerCase().includes(query)
    const matchesUrgency = (date: Date) => {
      if (filterUrgency === 'all') return true
      const diff = differenceInCalendarDays(date, todayStart)
      if (filterUrgency === 'overdue') return diff < 0
      if (filterUrgency === 'today') return diff === 0
      if (filterUrgency === 'soon') return diff > 0 && diff <= 7
      return diff > 7
    }

    if (filterSource === 'all' || filterSource === 'recurring') {
      recurringTimeline.forEach((day) => {
        day.items.forEach((occ) => {
          if (!matchesSearch(occ.name)) return
          if (!matchesUrgency(parseDateKey(day.dateKey))) return
          addItem(day.dateKey, {
            kind: 'recurring',
            dateStr: day.dateKey,
            id: occ.recurringId,
            name: occ.name,
            amount: occ.amount,
            currency: occ.currency,
            type: occ.type === 'income' ? 'income' : 'expense',
            icon: occ.icon,
            href: `/recurring/${occ.recurringId}`,
          })
        })
      })
    }

    // Overdue recurring occurrences stay on their actual past dates so the
    // calendar strip can navigate back to them (they are not in the 30-day
    // cash totals above — addItem only totals from today forward).
    if (filterSource === 'all' || filterSource === 'recurring') {
      recurringTransactions.forEach((rec) => {
        if (!rec.is_active) return
        const dueStr = String(rec.next_due_date).slice(0, 10)
        const due = parseDateKey(dueStr)
        if (Number.isNaN(due.getTime()) || dueStr >= todayKeyLocal) return
        if (!matchesSearch(rec.name)) return
        calendarOverdueCount += 1
        if (!matchesUrgency(due)) return
        addItem(dueStr, {
          kind: 'recurring',
          dateStr: dueStr,
          id: rec.id,
          name: rec.name,
          amount: Number(rec.amount) || 0,
          currency: rec.currency || rec.account?.currency || 'IDR',
          type: rec.type === 'income' ? 'income' : 'expense',
          icon: rec.category?.icon || 'Repeat',
          href: `/recurring/${rec.id}`,
        })
      })
    }

    if (filterSource === 'all' || filterSource === 'debt') {
      debts.forEach((debt) => {
        if (debt.status !== 'active') return
        if (!matchesSearch(debt.counterparty_name)) return
        debt.installments.forEach((inst) => {
          if (!inst.due_date) return
          const rem = installmentRemaining(inst)
          if (rem.total <= 0) return
          const dueStr = String(inst.due_date).slice(0, 10)
          const due = parseDateKey(dueStr)
          if (Number.isNaN(due.getTime()) || due > horizon) return
          if (differenceInCalendarDays(due, todayStart) < 0 && !overdueDebtIds.has(debt.id)) {
            overdueDebtIds.add(debt.id)
            calendarOverdueCount += 1
          }
          if (!matchesUrgency(due)) return
          addItem(dueStr, {
            kind: 'debt',
            dateStr: dueStr,
            id: `${debt.id}-${inst.sequence}`,
            name: `${debt.type === 'debt' ? t.dueCenter.payDebt : t.dueCenter.collectLoan}: ${debt.counterparty_name}`,
            amount: rem.total,
            currency: debt.currency,
            type: debt.type === 'debt' ? 'expense' : 'income',
            icon: 'Scale',
            href: `/debts/${debt.id}`,
            debtId: debt.id,
            debtType: debt.type,
            sequence: inst.sequence,
            metaText: t.debts.installmentOf
              .replace('{n}', String(inst.sequence))
              .replace('{m}', String(debt.installments.length)),
          })
        })
      })
    }

    if (filterSource === 'all' || filterSource === 'goal') {
      goals.forEach((goal) => {
        if (goal.status !== 'in_progress' || !goal.target_date) return
        const dueInfo = getGoalDueInfo(goal)
        if (!dueInfo.dueDateStr) return
        const due = parseDateKey(dueInfo.dueDateStr)
        if (Number.isNaN(due.getTime()) || due > horizon) return
        if (!matchesSearch(goal.name)) return
        if (differenceInCalendarDays(due, todayStart) < 0) calendarOverdueCount += 1
        if (!matchesUrgency(due)) return
        let goalMetaText: string | undefined
        if (isValidChallengeConfig(goal.challenge_config)) {
          const anchor =
            goal.challenge_start_date ??
            instantToDateStringInTimeZone(goal.created_at, timeZone)
          const next = challengeNextDue(
            goal.challenge_config,
            anchor,
            Number(goal.current_amount),
            zonedTodayLocalNoon(timeZone),
          )
          if (next) {
            goalMetaText = t.dueCenter.goalPeriodLabel
              .replace('{n}', String(next.index + 1))
              .replace('{m}', String(goal.challenge_config.periods))
          }
        }
        addItem(String(dueInfo.dueDateStr).slice(0, 10), {
          kind: 'goal',
          dateStr: dueInfo.dueDateStr,
          id: goal.id,
          name: goal.name,
          amount: dueInfo.amount,
          currency: goal.currency,
          type: 'goal',
          icon: goal.icon || 'Target',
          href: `/goals/${goal.id}`,
          metaText: goalMetaText,
        })
      })
    }

    if (filterSource === 'all' || filterSource === 'credit_card') {
      creditCardDues.forEach((card) => {
        if (!matchesSearch(card.accountName)) return
        const due = parseDateKey(card.dueDate)
        if (Number.isNaN(due.getTime()) || due > horizon) return
        if (differenceInCalendarDays(due, todayStart) < 0 || card.status === 'overdue') {
          calendarOverdueCount += 1
        }
        if (!matchesUrgency(due)) return
        const payAmount =
          card.remaining > 0 ? card.remaining : Number(card.totalDue) || 0
        addItem(String(card.dueDate).slice(0, 10), {
          kind: 'credit_card',
          dateStr: card.dueDate,
          id: `${card.accountId}-${card.statementId}`,
          name: card.accountName,
          amount: payAmount,
          currency: card.currency,
          type: 'transfer',
          icon: 'CreditCard',
          href: `/accounts/${card.accountId}`,
          metaText:
            card.status === 'overdue'
              ? t.dueCenter.creditCardStatusOverdue
              : card.status === 'partial'
                ? t.dueCenter.creditCardStatusPartial
                : t.dueCenter.creditCardStatusOpen,
          creditCardAccountId: card.accountId,
          creditCardPayAmount: payAmount,
        })
      })
    }

    const days = Array.from(byDate.values()).sort((a, b) =>
      a.dateKey.localeCompare(b.dateKey),
    )
    const expenseTotals = new Map<string, number>()
    const incomeTotals = new Map<string, number>()
    days.forEach((day) => {
      day.expenseByCur.forEach((total, cur) => {
        expenseTotals.set(cur, (expenseTotals.get(cur) || 0) + total)
      })
      day.incomeByCur.forEach((total, cur) => {
        incomeTotals.set(cur, (incomeTotals.get(cur) || 0) + total)
      })
    })

    return { days, byDate, expenseTotals, incomeTotals, overdueCount: calendarOverdueCount }
  }, [
    recurringTimeline,
    debts,
    goals,
    creditCardDues,
    filterSource,
    t.dueCenter.payDebt,
    t.dueCenter.collectLoan,
    t.dueCenter.goalPeriodLabel,
    t.dueCenter.creditCardStatusOpen,
    t.dueCenter.creditCardStatusPartial,
    t.dueCenter.creditCardStatusOverdue,
    t.debts.installmentOf,
    searchQuery,
    filterUrgency,
    recurringTransactions,
    timeZone,
    todayStr,
  ])

  const effectiveSelectedDate = selectedCalendarDate ?? todayKey
  const selectedDay = calendarDays.byDate.get(effectiveSelectedDate)
  const selectedOverdueDays =
    selectedDay && effectiveSelectedDate < todayKey
      ? Math.abs(diffDateStrings(effectiveSelectedDate, todayStr))
      : 0

  // Scroll the selected day's panel into view after the user taps a day
  // (on mobile the panel sits below the month grid and off-screen).
  const dayPanelRef = useRef<HTMLDivElement | null>(null)
  const dayPanelMountedRef = useRef(false)
  React.useEffect(() => {
    if (!dayPanelMountedRef.current) {
      dayPanelMountedRef.current = true
      return
    }
    dayPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [selectedCalendarDate])

  // Month pager: one calendar month at a time, driven by arrows or a
  // horizontal swipe. There is no overflow scroller here on purpose: iOS
  // Safari glitches and flickers the scroll indicator of a snap container,
  // and a pager simply has no scrollbar to flicker.
  const currentMonthIndex = timelineMonths.findIndex(
    (m) => format(m, 'yyyy-MM') === todayKey.slice(0, 7),
  )
  const [visibleMonthIndex, setVisibleMonthIndex] = useState(() =>
    currentMonthIndex >= 0 ? currentMonthIndex : 0,
  )
  const activeMonthIndex = Math.min(visibleMonthIndex, timelineMonths.length - 1)
  const activeMonth = timelineMonths[activeMonthIndex]
  const monthSwipeStartXRef = useRef<number | null>(null)

  // Direct Pay Recurring handler. `catchUp` processes every overdue period
  // on its original due date instead of a single period booked today.
  const handleQuickPayRecurring = async (
    recurringId: string,
    options?: { catchUp?: boolean },
  ) => {
    setProcessingId(recurringId)
    try {
      const res = options?.catchUp
        ? await processRecurringCatchUp(recurringId)
        : await processRecurringPayment(recurringId)
      const processedCount =
        "processed" in res ? res.processed : res.error ? 0 : 1
      if (res.error && processedCount === 0) {
        toast.error('Gagal Memproses Tagihan', { description: res.error })
      } else {
        if (res.error) {
          // Partial catch-up (e.g. balance ran out): some periods were
          // booked, the rest are still overdue — say so honestly.
          toast.error('Gagal Memproses Tagihan', { description: res.error })
        } else {
          toast.success(t.dueCenter.billPaymentSuccess)
        }
        window.dispatchEvent(new CustomEvent("pocky:react", { detail: { mood: "celebrate" } }))
        const nextDueDate = "nextDueDate" in res ? res.nextDueDate : undefined
        if (nextDueDate) {
          // Patch locally (next schedule + affected account balance)
          // instead of a full route refresh per payment.
          const recItem = recurringTransactions.find((r) => r.id === recurringId)
          const shouldDeactivate = "shouldDeactivate" in res ? res.shouldDeactivate : false
          setRecurringTransactions((prev) =>
            prev.map((rec) =>
              rec.id === recurringId
                ? { ...rec, next_due_date: nextDueDate, is_active: shouldDeactivate ? false : rec.is_active }
                : rec,
            ),
          )
          const amount = (Number(recItem?.amount) || 0) * processedCount
          if (recItem?.account_id && amount > 0) {
            const delta = recItem.type === 'income' ? amount : -amount
            setAccountsState((prev) =>
              prev.map((acc) =>
                acc.id === recItem.account_id
                  ? { ...acc, current_balance: Number(acc.current_balance) + delta }
                  : acc,
              ),
            )
          }
        } else {
          router.refresh()
        }
      }
    } catch (err: unknown) {
      toast.error('Terjadi Kesalahan', {
        description: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setProcessingId(null)
    }
  }

  // Per-currency totals as pills: native amounts only, never summed across
  // currencies. Expense = destructive tint, income = success tint.
  const totalChips = (
    expenseByCur: Map<string, number>,
    incomeByCur: Map<string, number>,
  ) => (
    <span className="flex flex-wrap items-center gap-1.5">
      {Array.from(expenseByCur.entries()).map(([cur, total]) => (
        <span
          key={`exp-${cur}`}
          className="inline-flex items-center rounded-md border celestial-destructive-chip px-1.5 py-0.5 font-mono text-[10px] font-bold tnum"
        >
          -{maskCurrency(formatCurrency(total, cur), isPrivate)}
        </span>
      ))}
      {Array.from(incomeByCur.entries()).map(([cur, total]) => (
        <span
          key={`inc-${cur}`}
          className="inline-flex items-center rounded-md border celestial-success-chip px-1.5 py-0.5 font-mono text-[10px] font-bold tnum"
        >
          +{maskCurrency(formatCurrency(total, cur), isPrivate)}
        </span>
      ))}
    </span>
  )

  // Agenda: the already-computed filtered items grouped by urgency, with
  // the same quick actions as the calendar day panel. Rendered above the
  // calendar so overdue/today items are visible without tapping tiny cells.
  const isTrueFirstRun =
    recurringTransactions.every((r) => !r.is_active) &&
    debts.every((d) => d.status !== 'active') &&
    goals.every((g) => g.status !== 'in_progress') &&
    creditCardDues.length === 0

  const agendaGroups = [
    { key: 'overdue', label: t.dueCenter.agendaOverdue, items: filteredItems.filter((i) => i.daysDiff < 0) },
    { key: 'today', label: t.dueCenter.agendaToday, items: filteredItems.filter((i) => i.daysDiff === 0) },
    { key: 'soon', label: t.dueCenter.agendaSoon, items: filteredItems.filter((i) => i.daysDiff > 0 && i.daysDiff <= 7) },
    { key: 'later', label: t.dueCenter.agendaLater, items: filteredItems.filter((i) => i.daysDiff > 7) },
  ].filter((group) => group.items.length > 0)

  const renderAgendaAction = (item: DueItem) => {
    const buttonClass =
      'px-2 py-1 rounded-md glass text-[10px] font-bold cursor-pointer hover:glass-strong'
    if (item.source === 'recurring') {
      const rec = recurringTransactions.find((r) => r.id === item.rawId)
      return (
        <button
          type="button"
          className={buttonClass}
          onClick={() =>
            setConfirmRecurring({ id: item.rawId, occurrenceDate: item.dueDate.slice(0, 10) })
          }
        >
          {rec?.type === 'income' ? t.dueCenter.receiveBill : t.dueCenter.payBill}
        </button>
      )
    }
    if (item.source === 'debt') {
      const debt = debts.find((d) => d.id === item.rawId)
      const inst = debt?.installments.find(
        (i) => i.due_date?.slice(0, 10) === item.dueDate.slice(0, 10),
      )
      return (
        <button
          type="button"
          className={buttonClass}
          onClick={() => {
            setPaymentContext({
              amount: item.amount,
              sequence: inst?.sequence ?? 0,
              dueDate: item.dueDate.slice(0, 10),
            })
            setPaymentDebtId(item.rawId)
          }}
        >
          {debt?.type === 'receivable' ? t.dueCenter.receivePayment : t.dueCenter.payInstallment}
        </button>
      )
    }
    if (item.source === 'goal') {
      return (
        <button
          type="button"
          className={buttonClass}
          onClick={() => setDepositGoalState({ id: item.rawId, amount: item.amount })}
        >
          {t.dueCenter.depositGoal}
        </button>
      )
    }
    const card = creditCardDues.find(
      (c) => `card-${c.accountId}-${c.statementId}` === item.id,
    )
    const payAmount = card
      ? card.remaining > 0
        ? card.remaining
        : Number(card.totalDue) || 0
      : item.amount
    return (
      <button
        type="button"
        className={buttonClass}
        onClick={() =>
          setPayCardState({ accountId: item.rawId, amount: payAmount, currency: item.currency })
        }
      >
        {t.dueCenter.payCard}
      </button>
    )
  }

  const renderAgendaItem = (item: DueItem) => (
    <div key={item.id} className="flex items-center justify-between gap-2 text-xs">
      <Link href={item.link} className="flex items-center gap-2 min-w-0 hover:text-primary">
        <DynamicIcon name={item.icon} className="w-3.5 h-3.5 shrink-0" />
        <span className="min-w-0">
          <span className="block truncate">{item.title}</span>
          <span className="block text-[10px] font-medium text-foreground-secondary">
            {item.subtitle}
            {' · '}
            {format(parseDateKey(item.dueDate), 'd MMM', { locale: dateFnsLocale })}
          </span>
        </span>
      </Link>
      <span className="flex items-center gap-1.5 shrink-0">
        <MoneyValue
          amount={item.amount}
          currency={item.currency}
          className="font-mono font-bold tnum"
        />
        {renderAgendaAction(item)}
      </span>
    </div>
  )

  return (
    <div className="flex flex-col gap-6 min-w-0">
      {/* Header */}
      <div className="min-w-0">
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
          {t.nav.dueDatesBills}
        </h1>
        <p className="text-sm text-foreground-secondary mt-1">
          {t.dueCenter.subtitle}
        </p>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 p-3 sm:p-4 rounded-2xl glass-soft">
        {/* Search Bar */}
        <div className="relative flex-1 min-w-0">
          <Search className="z-10 w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-foreground-secondary pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t.dueCenter.searchPlaceholder}
            className="glass-soft w-full pl-9 pr-3.5 py-2 rounded-xl text-xs font-medium text-foreground placeholder:text-foreground-secondary focus:outline-none focus:border-border-strong transition-colors"
          />
        </div>

        {/* Dropdown Filters Container */}
        <div className="flex items-center gap-2.5">
          {/* Source Select */}
          <div className="flex-1 md:flex-none md:w-44 min-w-0">
            <Select
              value={filterSource}
              onValueChange={(val) =>
                setFilterSource(val as "all" | "recurring" | "debt" | "goal" | "credit_card")
              }
            >
              <SelectTrigger className="w-full px-3 py-2 rounded-xl text-xs font-semibold">
                <SelectValue placeholder={t.dueCenter.allSources} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">
                  {t.dueCenter.allSourcesCount.replace('{count}', String(items.length))}
                </SelectItem>
                <SelectItem value="recurring">
                  {t.dueCenter.recurringCount.replace('{count}', String(items.filter((i) => i.source === 'recurring').length))}
                </SelectItem>
                <SelectItem value="debt">
                  {t.dueCenter.debtsCount.replace('{count}', String(items.filter((i) => i.source === 'debt').length))}
                </SelectItem>
                <SelectItem value="goal">
                  {t.dueCenter.goalsCount.replace('{count}', String(items.filter((i) => i.source === 'goal').length))}
                </SelectItem>
                <SelectItem value="credit_card">
                  {t.dueCenter.creditCardsCount.replace('{count}', String(items.filter((i) => i.source === 'credit_card').length))}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Urgency Select */}
          <div className="flex-1 md:flex-none md:w-44 min-w-0">
            <Select
              value={filterUrgency}
              onValueChange={(val) =>
                setFilterUrgency(val as "all" | "overdue" | "today" | "soon" | "later")
              }
            >
              <SelectTrigger className="w-full px-3 py-2 rounded-xl text-xs font-semibold">
                <SelectValue placeholder={t.dueCenter.allUrgencies} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">
                  {t.dueCenter.allUrgencies}
                </SelectItem>
                <SelectItem value="overdue">
                  {t.dueCenter.overdueFilter.replace('{count}', String(overdueCount))}
                </SelectItem>
                <SelectItem value="today">
                  {t.dueCenter.dueTodayFilter.replace('{count}', String(todayCount))}
                </SelectItem>
                <SelectItem value="soon">
                  {t.dueCenter.dueSoonFilter.replace('{count}', String(soonCount))}
                </SelectItem>
                <SelectItem value="later">
                  {t.dueCenter.laterFilter.replace('{count}', String(laterCount))}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      {/* Agenda — grouped urgency queue above the calendar */}
      {agendaGroups.length > 0 && (
        <section className="p-5 glass rounded-xl flex flex-col gap-4 min-w-0">
          <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
            {t.dueCenter.agendaTitle}
          </h2>
          {agendaGroups.map((group) => (
            <div key={group.key} className="flex flex-col gap-2">
              <div className="flex items-center gap-1.5">
                {group.key === 'overdue' && (
                  <AlertTriangle className="w-3 h-3 shrink-0 text-destructive" aria-hidden="true" />
                )}
                <h3
                  className={cn(
                    'text-[11px] font-bold uppercase tracking-wider',
                    group.key === 'overdue' ? 'text-destructive' : 'text-foreground-secondary',
                  )}
                >
                  {group.label}
                </h3>
                <span className="text-[10px] font-mono text-foreground-secondary">
                  {group.items.length}
                </span>
              </div>
              <div className="flex flex-col gap-2">
                {group.items.slice(0, group.key === 'later' ? 5 : 8).map(renderAgendaItem)}
              </div>
            </div>
          ))}
        </section>
      )}

      {/* Due Calendar — the page's main surface. Covers overdue months
          through the next 30 days; one month is visible at a time
          (swipe/scroll sideways) and the selected day's items and actions
          flow in the panel beneath the grid. */}
      {(calendarDays.days.length > 0 || calendarDays.overdueCount > 0) && (
        <section className="p-5 glass rounded-xl flex flex-col gap-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="glass-soft w-6 h-6 rounded-md flex items-center justify-center text-foreground shrink-0">
                <CalendarDays className="w-3.5 h-3.5" />
              </div>
              <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
                {t.dueCenter.calendarTitle}
              </h2>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {calendarDays.overdueCount > 0 && (
                <button
                  type="button"
                  onClick={() => setFilterUrgency('overdue')}
                  aria-pressed={filterUrgency === 'overdue'}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md border celestial-destructive-chip px-2 py-1 text-[10px] font-bold transition-colors hover:bg-destructive/12 hover:',
                    filterUrgency === 'overdue' && 'ring-1 ring-destructive/30',
                  )}
                >
                  <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>
                    {t.dueCenter.overdueFilter.replace(
                      '{count}',
                      String(calendarDays.overdueCount),
                    )}
                  </span>
                </button>
              )}
              {(calendarDays.expenseTotals.size > 0 ||
                calendarDays.incomeTotals.size > 0) &&
                totalChips(calendarDays.expenseTotals, calendarDays.incomeTotals)}
            </div>
          </div>

          {calendarDays.days.length > 0 && (
            <>
          <div
            className="mx-auto w-full max-w-[640px] px-1"
            onTouchStart={(e) => {
              monthSwipeStartXRef.current = e.touches[0]?.clientX ?? null
            }}
            onTouchEnd={(e) => {
              const start = monthSwipeStartXRef.current
              monthSwipeStartXRef.current = null
              if (start === null) return
              const dx = (e.changedTouches[0]?.clientX ?? start) - start
              if (Math.abs(dx) < 48) return
              setVisibleMonthIndex((idx) =>
                Math.max(0, Math.min(timelineMonths.length - 1, idx + (dx < 0 ? 1 : -1))),
              )
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-foreground">
                {format(activeMonth, 'MMMM yyyy', { locale: dateFnsLocale })}
              </h3>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setVisibleMonthIndex((idx) => Math.max(0, idx - 1))}
                  disabled={activeMonthIndex <= 0}
                  aria-label={t.dueCenter.previousMonth}
                  className="glass-soft flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-foreground transition-colors hover:glass disabled:cursor-default disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setVisibleMonthIndex((idx) =>
                      Math.min(timelineMonths.length - 1, idx + 1),
                    )
                  }
                  disabled={activeMonthIndex >= timelineMonths.length - 1}
                  aria-label={t.dueCenter.nextMonth}
                  className="glass-soft flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-foreground transition-colors hover:glass disabled:cursor-default disabled:opacity-40"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div className="grid grid-cols-7 gap-1 mt-2 text-center text-[9px] font-bold uppercase text-foreground-secondary">
              {weekdayLabels.map((label, i) => (
                <span key={i}>{label}</span>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1 mt-1">
              {Array.from({ length: startOfMonth(activeMonth).getDay() }).map((_, i) => (
                <div key={`pad-${i}`} className="h-9 sm:h-10" />
              ))}
              {Array.from({ length: getDaysInMonth(activeMonth) }, (_, i) => {
                const day = i + 1
                const dateKey = `${format(activeMonth, 'yyyy-MM')}-${String(day).padStart(2, '0')}`
                const entry = calendarDays.byDate.get(dateKey)
                const isSelected = dateKey === effectiveSelectedDate
                const isOverdueDay = Boolean(entry) && dateKey < todayKey
                const overdueDays = isOverdueDay
                  ? Math.abs(diffDateStrings(dateKey, todayStr))
                  : 0
                const dayDateLabel = format(parseDateKey(dateKey), 'd MMM yyyy', {
                  locale: dateFnsLocale,
                })
                const overdueLabel = isOverdueDay
                  ? t.dueCenter.overdueAlert.replace('{days}', String(overdueDays))
                  : null
                return (
                  <button
                    key={dateKey}
                    type="button"
                    onClick={() => setSelectedCalendarDate(dateKey)}
                    title={overdueLabel ? `${dayDateLabel} · ${overdueLabel}` : dayDateLabel}
                    aria-label={overdueLabel ? `${dayDateLabel}, ${overdueLabel}` : dayDateLabel}
                    className={cn(
                      'relative h-9 sm:h-10 rounded-md p-1 flex items-start justify-start text-[10px] font-bold tnum leading-none transition-colors',
                      entry
                        ? 'cursor-pointer text-foreground'
                        : 'bg-secondary/40 text-foreground-secondary cursor-pointer',
                      isOverdueDay && 'border border-destructive/30 text-destructive',
                      dateKey === todayKey &&
                        !isSelected &&
                        'ring-1 ring-inset ring-foreground/40',
                      isSelected && 'ring-2 ring-inset ring-foreground/60',
                    )}
                    style={
                      entry
                        ? {
                            // Not a heatmap: one flat tint marks days
                            // that have any filtered schedule; overdue
                            // days use the destructive tint.
                            backgroundColor: isOverdueDay
                              ? 'var(--token-celestial-destructive-fill)'
                              : 'color-mix(in srgb, var(--token-chart-2) 38%, transparent)',
                          }
                        : undefined
                    }
                  >
                    {day}
                    {isOverdueDay && (
                      <AlertTriangle
                        aria-hidden="true"
                        className="absolute right-1 top-1 w-2.5 h-2.5 text-destructive"
                      />
                    )}
                  </button>
                )
              })}
            </div>
          </div>

          <div ref={dayPanelRef} className="border-t border-border pt-3 flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-foreground">
                {format(parseDateKey(effectiveSelectedDate), 'EEEE, d MMMM', {
                  locale: dateFnsLocale,
                })}
              </span>
              <span className="flex flex-wrap items-center justify-end gap-1.5">
                {selectedOverdueDays > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-md border celestial-destructive-chip px-1.5 py-0.5 text-[10px] font-bold">
                    <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                    {t.dueCenter.overdueAlert.replace(
                      '{days}',
                      String(selectedOverdueDays),
                    )}
                  </span>
                )}
                {selectedDay &&
                  totalChips(selectedDay.expenseByCur, selectedDay.incomeByCur)}
              </span>
            </div>
            {selectedDay ? (
              selectedDay.items.map((item, idx) =>
                item.kind === 'credit_card' ? (
                  <div
                    key={`${item.kind}-${item.id}-${idx}`}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <Link
                      href={item.href}
                      className="flex items-center gap-2 min-w-0 hover:text-primary"
                    >
                      <DynamicIcon name={item.icon} className="w-3.5 h-3.5 shrink-0" />
                      <span className="min-w-0">
                        <span className="block truncate">{item.name}</span>
                        {item.metaText && (
                          <span className="block text-[10px] font-medium text-foreground-secondary">
                            {item.metaText}
                          </span>
                        )}
                      </span>
                    </Link>
                    <span className="flex items-center gap-1.5 shrink-0">
                      <MoneyValue
                        amount={item.amount}
                        currency={item.currency}
                        className="font-mono font-bold tnum"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!item.creditCardAccountId) return
                          setPayCardState({
                            accountId: item.creditCardAccountId,
                            amount: item.creditCardPayAmount,
                            currency: item.currency,
                          })
                        }}
                        className="px-2 py-1 rounded-md glass text-[10px] font-bold cursor-pointer hover:glass-strong"
                      >
                        {t.dueCenter.payCard}
                      </button>
                    </span>
                  </div>
                ) : item.kind === 'debt' ? (
                  <div
                    key={`${item.kind}-${item.id}-${idx}`}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <DynamicIcon name={item.icon} className="w-3.5 h-3.5 shrink-0" />
                      <Link href={item.href} className="min-w-0 hover:text-primary">
                        <span className="block truncate">{item.name}</span>
                        {item.metaText && (
                          <span className="block text-[10px] font-medium text-foreground-secondary">
                            {item.metaText}
                          </span>
                        )}
                      </Link>
                    </span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      <MoneyValue
                        amount={item.amount}
                        currency={item.currency}
                        className="font-mono font-bold tnum"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!item.debtId) return
                          setPaymentContext({
                            amount: item.amount,
                            sequence: item.sequence ?? 0,
                            dueDate: item.dateStr,
                          })
                          setPaymentDebtId(item.debtId)
                        }}
                        className="px-2 py-1 rounded-md glass text-[10px] font-bold cursor-pointer hover:glass-strong"
                      >
                        {item.debtType === 'receivable'
                          ? t.dueCenter.receivePayment
                          : t.dueCenter.payInstallment}
                      </button>
                    </span>
                  </div>
                ) : (
                  <div
                    key={`${item.kind}-${item.id}-${idx}`}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <Link
                      href={item.href}
                      className="flex items-center gap-2 min-w-0 hover:text-primary"
                    >
                      <DynamicIcon name={item.icon} className="w-3.5 h-3.5 shrink-0" />
                      <span className="min-w-0">
                        <span className="block truncate">{item.name}</span>
                        {item.metaText && (
                          <span className="block text-[10px] font-medium text-foreground-secondary">
                            {item.metaText}
                          </span>
                        )}
                      </span>
                    </Link>
                    <span className="flex items-center gap-1.5 shrink-0">
                      <MoneyValue
                        amount={item.amount}
                        currency={item.currency}
                        className={cn(
                          'font-mono font-bold tnum',
                          item.type === 'income'
                            ? 'text-success'
                            : item.kind === 'goal'
                              ? 'text-foreground-secondary'
                              : 'text-foreground',
                        )}
                      />
                      {item.kind === 'recurring' && (
                        <button
                          type="button"
                          disabled={processingId === item.id}
                          onClick={() =>
                            setConfirmRecurring({ id: item.id, occurrenceDate: item.dateStr })
                          }
                          className="px-2 py-1 rounded-md glass text-[10px] font-bold cursor-pointer hover:glass-strong disabled:opacity-50"
                        >
                          {processingId === item.id
                            ? t.dueCenter.processing
                            : item.type === 'income'
                              ? t.dueCenter.receiveBill
                              : t.dueCenter.payBill}
                        </button>
                      )}
                      {item.kind === 'goal' && (
                        <button
                          type="button"
                          onClick={() =>
                            setDepositGoalState({ id: item.id, amount: item.amount })
                          }
                          className="px-2 py-1 rounded-md glass text-[10px] font-bold cursor-pointer hover:glass-strong"
                        >
                          {t.dueCenter.depositGoal}
                        </button>
                      )}
                    </span>
                  </div>
                ),
              )
            ) : (
              <p className="text-[11px] text-foreground-secondary py-1">
                {t.dueCenter.noScheduleThisDay}
              </p>
            )}
          </div>
            </>
          )}

        </section>
      )}

      {calendarDays.days.length === 0 && calendarDays.overdueCount === 0 && (
        <div className="p-10 rounded-2xl glass-soft text-center flex flex-col items-center justify-center gap-3">
          <div className="w-12 h-12 rounded-2xl celestial-success-chip border flex items-center justify-center">
            <Mascot mood="proud" interactive={false} showTip={false} className="w-12 h-12" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-foreground">
              {isTrueFirstRun ? t.dueCenter.firstRunTitle : t.dueCenter.allClear}
            </h3>
            <p className="text-xs text-foreground-secondary mt-1 max-w-md">
              {isTrueFirstRun ? t.dueCenter.firstRunDesc : t.dueCenter.noMatches}
            </p>
          </div>
          {isTrueFirstRun && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Link
                href="/recurring"
                className="px-3 py-1.5 rounded-md glass text-xs font-bold cursor-pointer hover:glass-strong"
              >
                {t.dueCenter.createRecurring}
              </Link>
              <Link
                href="/debts"
                className="px-3 py-1.5 rounded-md glass text-xs font-bold cursor-pointer hover:glass-strong"
              >
                {t.dueCenter.createDebt}
              </Link>
              <Link
                href="/goals"
                className="px-3 py-1.5 rounded-md glass text-xs font-bold cursor-pointer hover:glass-strong"
              >
                {t.dueCenter.createGoal}
              </Link>
            </div>
          )}
        </div>
      )}

      <DebtPaymentModal
        isOpen={!!paymentDebt}
        onClose={() => {
          setPaymentDebtId(null)
          setPaymentContext(null)
        }}
        debt={paymentDebt}
        accounts={accounts}
        presetAmount={paymentContext?.amount}
        contextInstallment={paymentContext}
        onSuccess={() => {
          setPaymentDebtId(null)
          setPaymentContext(null)
          router.refresh()
        }}
      />

      <GoalDepositModal
        isOpen={!!depositGoal}
        onClose={() => setDepositGoalState(null)}
        goal={(depositGoal as unknown as GoalListItem | null) ?? null}
        accounts={accounts}
        initialAmount={
          depositGoalState && !isValidChallengeConfig(depositGoal?.challenge_config)
            ? String(depositGoalState.amount)
            : undefined
        }
        onSuccess={() => {
          setDepositGoalState(null)
          router.refresh()
        }}
      />

      <TransferModal
        isOpen={!!payCardState}
        onClose={() => setPayCardState(null)}
        accounts={accounts}
        defaultToAccountId={payCardState?.accountId}
        defaultAmount={payCardState?.amount}
        defaultAmountCurrency={payCardState?.currency}
        onSuccess={() => {
          setPayCardState(null)
          // Statements and account balances both changed: refetch the card
          // dues and let the server page re-render the rest.
          setCreditCardRefreshKey((key) => key + 1)
          router.refresh()
        }}
      />

      <BottomSheet
        isOpen={!!confirmRecurring && !!confirmRec}
        onClose={() => setConfirmRecurring(null)}
        title={t.dueCenter.confirmRecurringTitle}
        className="max-w-sm"
      >
        {confirmRec && confirmRecurring && (
          <div className="flex flex-col gap-3.5">
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="font-bold truncate">{confirmRec.name}</span>
              <MoneyValue
                amount={Number(confirmRec.amount)}
                currency={confirmRec.currency}
                className="font-mono font-bold shrink-0"
              />
            </div>
            <dl className="flex flex-col gap-1.5 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-foreground-secondary">{t.common.account}</dt>
                <dd className="font-semibold truncate">{confirmRec.account?.name || '-'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-foreground-secondary">{t.dueCenter.confirmOccurrenceLabel}</dt>
                <dd className="font-semibold font-mono">
                  {format(parseDateKey(confirmRecurring.occurrenceDate), 'd MMM yyyy', { locale: dateFnsLocale })}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-foreground-secondary">{t.dueCenter.confirmExecutionLabel}</dt>
                <dd className="font-semibold font-mono">
                  {confirmOverdueCount > 1
                    ? t.dueCenter.confirmCatchUpDates
                    : format(parseDateKey(todayStr), 'd MMM yyyy', { locale: dateFnsLocale })}
                </dd>
              </div>
              {confirmNextDue && (
                <div className="flex justify-between gap-2">
                  <dt className="text-foreground-secondary">{t.dueCenter.confirmNextDueLabel}</dt>
                  <dd className="font-semibold font-mono">
                    {format(parseDateKey(confirmNextDue), 'd MMM yyyy', { locale: dateFnsLocale })}
                    {confirmRec.end_date && confirmNextDue > confirmRec.end_date.slice(0, 10)
                      ? ` (${t.dueCenter.confirmLastOccurrence})`
                      : ''}
                  </dd>
                </div>
              )}
            </dl>
            {confirmRecurring.occurrenceDate > todayStr && (
              <p className="rounded-lg celestial-warning-chip border px-2.5 py-2 text-[11px] font-semibold">
                {t.dueCenter.confirmEarlyNote}
              </p>
            )}
            {confirmOverdueCount > 1 && (
              <p className="rounded-lg celestial-warning-chip border px-2.5 py-2 text-[11px] font-semibold">
                {t.dueCenter.confirmOverdueNote.replace('{count}', String(confirmOverdueCount))}
              </p>
            )}
            <div className="flex items-center justify-end gap-2 mt-1 pt-2 border-t border-border">
              <Button
                type="button"
                variant="outline"
                onClick={() => setConfirmRecurring(null)}
                disabled={processingId === confirmRecurring.id}
              >
                {t.common.cancel}
              </Button>
              <Button
                type="button"
                isLoading={processingId === confirmRecurring.id}
                onClick={async () => {
                  await handleQuickPayRecurring(confirmRecurring.id, {
                    catchUp: confirmOverdueCount > 1,
                  })
                  setConfirmRecurring(null)
                }}
              >
                {confirmRec.type === 'income'
                  ? t.dueCenter.receiveBill
                  : t.dueCenter.payBill}
              </Button>
            </div>
          </div>
        )}
      </BottomSheet>
    </div>
  )
}
