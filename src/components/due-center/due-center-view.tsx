'use client'

import React, { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Account, type RecurringFrequency } from '@/types/database'
import { calculateNextDueDate } from '@/lib/utils/recurring'
import type { DebtListItem } from '@/actions/debts'
import { installmentRemaining } from '@/lib/debts/debt-schedule'
import { processRecurringPayment, type DueCenterRecurringItem } from '@/actions/recurring'
import type { DueCenterGoal } from '@/actions/goals'
import { DebtPaymentModal } from '@/components/debts/debt-payment-modal'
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
} from 'lucide-react'
import { cn } from '@/lib/utils/cn'
import { goalNextDueInfo } from '@/lib/goals/challenge'
import {
  addDays,
  differenceInCalendarDays,
  eachMonthOfInterval,
  format,
  getDaysInMonth,
  parseISO,
  startOfDay,
  startOfMonth,
} from 'date-fns'
import { id as idLocale, enUS } from 'date-fns/locale'
import { toast } from 'sonner'

interface DueCenterViewProps {
  recurringTransactions: DueCenterRecurringItem[]
  debts: DebtListItem[]
  goals: DueCenterGoal[]
  accounts: Account[]
}

interface DueItem {
  id: string
  source: 'recurring' | 'debt' | 'goal'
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
  const [filterSource, setFilterSource] = useState<'all' | 'recurring' | 'debt' | 'goal'>('all')
  const [filterUrgency, setFilterUrgency] = useState<'all' | 'overdue' | 'today' | 'soon' | 'later'>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [processingId, setProcessingId] = useState<string | null>(null)
  const [paymentDebtId, setPaymentDebtId] = useState<string | null>(null)
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string | null>(null)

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

  const today = new Date()
  const items: DueItem[] = []

  // 1. Process Recurring Transactions
  recurringTransactions.forEach((rec) => {
    if (!rec.is_active) return
    const dueDate = parseISO(rec.next_due_date)
    const daysDiff = differenceInCalendarDays(dueDate, today)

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
    const dueDate = parseISO(nextDue)
    const daysDiff = differenceInCalendarDays(dueDate, today)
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
  const getGoalDueInfo = (goal: DueCenterGoal) => goalNextDueInfo(goal)

  // 3. Process Goals
  goals.forEach((goal) => {
    if (goal.status !== 'in_progress' || !goal.target_date) return
    const dueInfo = getGoalDueInfo(goal)
    if (!dueInfo.dueDateStr) return
    const dueDate = parseISO(dueInfo.dueDateStr)
    const daysDiff = differenceInCalendarDays(dueDate, today)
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
      parseISO(
        calculateNextDueDate(
          format(date, 'yyyy-MM-dd'),
          frequency as RecurringFrequency,
          interval,
          anchorDay,
        ),
      )

    const todayStart = startOfDay(new Date())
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
      let current = parseISO(rec.next_due_date)
      if (Number.isNaN(current.getTime())) return
      const endLimit = rec.end_date ? parseISO(rec.end_date) : null
      const interval = rec.interval_count || 1
      const anchorDay =
        rec.anchor_day ?? (Number(String(rec.start_date ?? rec.next_due_date).substring(8, 10)) || undefined)
      let guard = 0
      while (current < todayStart && guard++ < 400) {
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
  }, [recurringTransactions])

  const earliestOverdueDate = filteredItems.reduce<Date | null>((min, item) => {
    if (item.daysDiff >= 0) return min
    const d = parseISO(item.dueDate)
    return !min || d < min ? d : min
  }, null)
  // Cap the strip at ~12 months back so one ancient overdue item cannot
  // render years of empty month grids; older items stay reachable via the
  // overdue chip/day popovers of the months that still render... items in
  // capped months remain in the counts above.
  const stripFloor = addDays(startOfDay(new Date()), -366)
  const timelineMonths = eachMonthOfInterval({
    start: startOfMonth(
      earliestOverdueDate && earliestOverdueDate < stripFloor ? stripFloor : (earliestOverdueDate ?? new Date()),
    ),
    end: addDays(startOfDay(new Date()), 30),
  })
  const weekdayLabels = Array.from({ length: 7 }, (_, i) =>
    format(addDays(new Date(2023, 0, 1), i), 'EEE', { locale: dateFnsLocale }),
  )
  const todayStart = startOfDay(new Date())
  const todayKey = format(todayStart, 'yyyy-MM-dd')

  // Unified 30-day calendar entries: recurring occurrences plus debt due
  // dates and goal deadlines inside the horizon, honoring the source filter.
  // Goal amounts are savings milestones (not cash out), so they tint the day
  // but stay out of the cash totals; displayed amounts stay native.
  const calendarDays = React.useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    const todayStart = startOfDay(new Date())
    const todayKeyLocal = format(todayStart, 'yyyy-MM-dd')
    const horizon = addDays(todayStart, 30)

    type CalItem = {
      kind: 'recurring' | 'debt' | 'goal'
      id: string
      name: string
      amount: number
      currency: string
      type: 'expense' | 'income' | 'goal'
      icon: string
      href: string
      debtId?: string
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
          if (!matchesUrgency(parseISO(day.dateKey))) return
          addItem(day.dateKey, {
            kind: 'recurring',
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
        const due = parseISO(rec.next_due_date)
        if (Number.isNaN(due.getTime()) || due >= todayStart) return
        if (!matchesSearch(rec.name)) return
        calendarOverdueCount += 1
        if (!matchesUrgency(due)) return
        addItem(format(due, 'yyyy-MM-dd'), {
          kind: 'recurring',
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
          const due = parseISO(inst.due_date)
          if (Number.isNaN(due.getTime()) || due > horizon) return
          if (differenceInCalendarDays(due, todayStart) < 0 && !overdueDebtIds.has(debt.id)) {
            overdueDebtIds.add(debt.id)
            calendarOverdueCount += 1
          }
          if (!matchesUrgency(due)) return
          addItem(format(due, 'yyyy-MM-dd'), {
            kind: 'debt',
            id: `${debt.id}-${inst.sequence}`,
            name: `${debt.type === 'debt' ? t.dueCenter.payDebt : t.dueCenter.collectLoan}: ${debt.counterparty_name}`,
            amount: rem.total,
            currency: debt.currency,
            type: debt.type === 'debt' ? 'expense' : 'income',
            icon: 'Scale',
            href: `/debts/${debt.id}`,
            debtId: debt.id,
          })
        })
      })
    }

    if (filterSource === 'all' || filterSource === 'goal') {
      goals.forEach((goal) => {
        if (goal.status !== 'in_progress' || !goal.target_date) return
        const dueInfo = getGoalDueInfo(goal)
        if (!dueInfo.dueDateStr) return
        const due = parseISO(dueInfo.dueDateStr)
        if (Number.isNaN(due.getTime()) || due > horizon) return
        if (!matchesSearch(goal.name)) return
        if (differenceInCalendarDays(due, todayStart) < 0) calendarOverdueCount += 1
        if (!matchesUrgency(due)) return
        addItem(format(due, 'yyyy-MM-dd'), {
          kind: 'goal',
          id: goal.id,
          name: goal.name,
          amount: dueInfo.amount,
          currency: goal.currency,
          type: 'goal',
          icon: goal.icon || 'Target',
          href: `/goals/${goal.id}`,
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
    filterSource,
    t.dueCenter.payDebt,
    t.dueCenter.collectLoan,
    searchQuery,
    filterUrgency,
    recurringTransactions,
  ])

  const effectiveSelectedDate = selectedCalendarDate ?? todayKey
  const selectedDay = calendarDays.byDate.get(effectiveSelectedDate)
  const selectedOverdueDays =
    selectedDay && effectiveSelectedDate < todayKey
      ? Math.abs(differenceInCalendarDays(parseISO(effectiveSelectedDate), todayStart))
      : 0

  // Month strip: one calendar month visible at a time, swipe/scroll sideways.
  // Desktop wheels translate to horizontal scroll while the strip can move
  // that way (page scroll takes over at either end); mouse drag works too.
  const stripRef = useRef<HTMLDivElement>(null)
  const isStripSingleMonth = timelineMonths.length <= 1

  useEffect(() => {
    if (isStripSingleMonth) return
    const el = stripRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      const maxScroll = el.scrollWidth - el.clientWidth
      if (maxScroll <= 0) return
      const primary =
        Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX
      if (!primary) return
      const unit =
        e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1
      const amount = primary * unit
      if (
        (amount > 0 && el.scrollLeft < maxScroll) ||
        (amount < 0 && el.scrollLeft > 0)
      ) {
        e.preventDefault()
        el.scrollLeft += amount
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [isStripSingleMonth])

  // Direct Pay Recurring handler
  const handleQuickPayRecurring = async (recurringId: string) => {
    setProcessingId(recurringId)
    try {
      const res = await processRecurringPayment(recurringId)
      if (res.error) {
        toast.error('Gagal Memproses Tagihan', { description: res.error })
      } else {
        toast.success(t.dueCenter.billPaymentSuccess)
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
          const amount = Number(recItem?.amount) || 0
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
          className="inline-flex items-center rounded-md border border-destructive/20 bg-destructive-muted px-1.5 py-0.5 font-mono text-[10px] font-bold tnum text-destructive"
        >
          -{maskCurrency(formatCurrency(total, cur), isPrivate)}
        </span>
      ))}
      {Array.from(incomeByCur.entries()).map(([cur, total]) => (
        <span
          key={`inc-${cur}`}
          className="inline-flex items-center rounded-md border border-success/20 bg-success-muted px-1.5 py-0.5 font-mono text-[10px] font-bold tnum text-success"
        >
          +{maskCurrency(formatCurrency(total, cur), isPrivate)}
        </span>
      ))}
    </span>
  )

  return (
    <div className="flex flex-col gap-6">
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
                setFilterSource(val as "all" | "recurring" | "debt" | "goal")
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

      {/* Next 30 Days Calendar — the page's main surface. One month is
          visible at a time (swipe/scroll sideways); the selected day's
          items and actions flow in the panel beneath the grid. */}
      {(calendarDays.days.length > 0 || calendarDays.overdueCount > 0) && (
        <section className="p-5 glass rounded-xl flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="glass-soft w-6 h-6 rounded-md flex items-center justify-center text-foreground shrink-0">
                <CalendarDays className="w-3.5 h-3.5" />
              </div>
              <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
                {t.dueCenter.next30DaysTitle}
              </h2>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {calendarDays.overdueCount > 0 && (
                <button
                  type="button"
                  onClick={() => setFilterUrgency('overdue')}
                  aria-pressed={filterUrgency === 'overdue'}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md border border-destructive/20 bg-destructive-muted px-2 py-1 text-[10px] font-bold text-destructive transition-colors hover:bg-destructive-muted hover:border-destructive/30',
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
            ref={stripRef}
            className="flex gap-4 overflow-x-auto pb-2 snap-x snap-mandatory touch-pan-x touch-pan-y"
          >
            {timelineMonths.map((monthStart) => {
              const monthKey = format(monthStart, 'yyyy-MM')
              const padding = startOfMonth(monthStart).getDay()
              const dayCount = getDaysInMonth(monthStart)
              return (
                <div key={monthKey} className="w-full shrink-0 snap-start">
                  <div className="mx-auto w-full max-w-[640px] px-1">
                    <h3 className="text-xs font-bold text-foreground">
                      {format(monthStart, 'MMMM yyyy', { locale: dateFnsLocale })}
                    </h3>
                    <div className="grid grid-cols-7 gap-1 mt-2 text-center text-[9px] font-bold uppercase text-foreground-secondary">
                      {weekdayLabels.map((label, i) => (
                        <span key={i}>{label}</span>
                      ))}
                    </div>
                    <div className="grid grid-cols-7 gap-1 mt-1">
                      {Array.from({ length: padding }).map((_, i) => (
                        <div key={`pad-${i}`} className="h-9 sm:h-10" />
                      ))}
                      {Array.from({ length: dayCount }, (_, i) => {
                        const day = i + 1
                        const dateKey = `${monthKey}-${String(day).padStart(2, '0')}`
                        const entry = calendarDays.byDate.get(dateKey)
                        const isSelected = dateKey === effectiveSelectedDate
                        const isOverdueDay = Boolean(entry) && dateKey < todayKey
                        const overdueDays = isOverdueDay
                          ? Math.abs(differenceInCalendarDays(parseISO(dateKey), todayStart))
                          : 0
                        const dayDateLabel = format(parseISO(dateKey), 'd MMM yyyy', {
                          locale: dateFnsLocale,
                        })
                        const overdueLabel = isOverdueDay
                          ? t.dueCenter.overdueAlert.replace(
                              '{days}',
                              String(overdueDays),
                            )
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
                                : 'bg-muted/40 text-foreground-secondary cursor-pointer',
                              isOverdueDay &&
                                'border border-destructive/30 text-destructive',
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
                                      ? 'var(--color-destructive-muted)'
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
                </div>
              )
            })}
          </div>

          <div className="border-t border-border pt-3 flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-foreground">
                {format(parseISO(effectiveSelectedDate), 'EEEE, d MMMM', {
                  locale: dateFnsLocale,
                })}
              </span>
              <span className="flex flex-wrap items-center justify-end gap-1.5">
                {selectedOverdueDays > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-destructive/20 bg-destructive-muted px-1.5 py-0.5 text-[10px] font-bold text-destructive">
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
                item.kind === 'debt' ? (
                  <div
                    key={`${item.kind}-${item.id}-${idx}`}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <DynamicIcon name={item.icon} className="w-3.5 h-3.5 shrink-0" />
                      <Link href={item.href} className="truncate hover:text-primary">
                        {item.name}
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
                        onClick={() => item.debtId && setPaymentDebtId(item.debtId)}
                        className="px-2 py-1 rounded-md glass text-[10px] font-bold cursor-pointer hover:glass-strong"
                      >
                        {t.dueCenter.payInstallment}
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
                      <span className="truncate">{item.name}</span>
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
                          onClick={() => handleQuickPayRecurring(item.id)}
                          className="px-2 py-1 rounded-md glass text-[10px] font-bold cursor-pointer hover:glass-strong disabled:opacity-50"
                        >
                          {processingId === item.id
                            ? t.dueCenter.processing
                            : t.dueCenter.payBill}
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
          <div className="w-12 h-12 rounded-2xl bg-success-muted text-success border border-success/20 flex items-center justify-center">
            <Mascot mood="proud" interactive={false} showTip={false} className="w-12 h-12" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-foreground">
              {t.dueCenter.allClear}
            </h3>
            <p className="text-xs text-foreground-secondary mt-1 max-w-md">
              {t.dueCenter.noMatches}
            </p>
          </div>
        </div>
      )}

      <DebtPaymentModal
        isOpen={!!paymentDebt}
        onClose={() => setPaymentDebtId(null)}
        debt={paymentDebt}
        accounts={accounts}
        onSuccess={() => {
          setPaymentDebtId(null)
          router.refresh()
        }}
      />
    </div>
  )
}
