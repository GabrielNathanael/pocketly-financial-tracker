'use client'

import React, { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import {
  processRecurringPayment,
  toggleRecurringActive,
  updateRecurringTransaction,
  deleteRecurringTransaction,
  type RecurringHistoryTx,
  type RecurringLifetimeStats,
  type RecurringListItem,
} from '@/actions/recurring'
import {
  Account,
  Category,
} from '@/types/database'
import { type ForexRatesMap } from '@/lib/utils/currency'
import { diffDateStrings, formatDate, instantToDateStringInTimeZone } from '@/lib/utils/date'
import { useTimeZone, useTodayDateStringInTimeZone } from '@/lib/timezone/timezone-context'
import { useLanguage } from '@/lib/i18n/language-context'
import { cn } from '@/lib/utils/cn'
import { DynamicIcon } from '@/components/ui/dynamic-icon'
import { usePreferredCurrency } from '@/lib/storage/preferred-currency'
import { FxAsOfNote, MoneyValue, MoneyWithConversion } from '@/components/ui/money-display'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { RecurringFormModal } from '@/components/recurring/recurring-form-modal'
import {
  ArrowLeft,
  Calendar,
  Wallet,
  History,
  Loader2,
  CheckCircle2,
  PauseCircle,
  PlayCircle,
  Edit2,
  Trash2,
  Repeat,
  MoreVertical,
  ArrowUpRight,
  ArrowDownLeft,
  ChevronRight,
} from 'lucide-react'
import { addDays, addWeeks, addMonths, addYears, parseISO } from 'date-fns'

interface RecurringDetailViewProps {
  recurring: RecurringListItem
  latestActualAmount?: number | null
  lifetimeStats?: RecurringLifetimeStats | null
  recentHistory?: RecurringHistoryTx[]
  totalHistoryCount?: number
  accounts: Account[]
  categories: Category[]
  rates?: ForexRatesMap
  ratesAsOf?: string | null
}

export function RecurringDetailView({
  recurring: recurringProp,
  latestActualAmount,
  lifetimeStats,
  recentHistory = [],
  totalHistoryCount = 0,
  accounts: accountsProp,
  categories,
  rates,
  ratesAsOf,
}: RecurringDetailViewProps) {
  const router = useRouter()
  const { t, language } = useLanguage()
  const timeZone = useTimeZone()
  const todayStr = useTodayDateStringInTimeZone()
  const displayCurrency = usePreferredCurrency()
  const [busy, setBusy] = useState<'pay' | 'toggle' | 'auto' | 'delete' | null>(null)

  // Local copies so pay/toggle/edit can patch from action results
  // instead of a full route refresh. Reset on fresh props.
  const [recurringState, setRecurringState] = useState(recurringProp)
  const [prevRecurringProp, setPrevRecurringProp] = useState(recurringProp)
  if (recurringProp !== prevRecurringProp) {
    setPrevRecurringProp(recurringProp)
    setRecurringState(recurringProp)
  }
  const recurring = recurringState
  const [accountsState, setAccountsState] = useState(accountsProp)
  const [prevAccountsProp, setPrevAccountsProp] = useState(accountsProp)
  if (accountsProp !== prevAccountsProp) {
    setPrevAccountsProp(accountsProp)
    setAccountsState(accountsProp)
  }
  const accounts = accountsState
  const [editOpen, setEditOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [isActionsOpen, setIsActionsOpen] = useState(false)

  const isExpense = recurring.type === 'expense'
  const isPaused = !recurring.is_active
  const showConverted = recurring.currency?.toUpperCase() !== displayCurrency?.toUpperCase()
  const amount = Number(recurring.amount)

  let annualMultiplier = 12
  if (recurring.frequency === 'daily') annualMultiplier = 365
  else if (recurring.frequency === 'weekly') annualMultiplier = 52
  else if (recurring.frequency === 'yearly') annualMultiplier = 1
  const intervalCount = Math.max(1, Number(recurring.interval_count) || 1)
  const annualTotal = (amount * annualMultiplier) / intervalCount
  const monthlyNormalized = annualTotal / 12
  const showMonthlyNormalized = !(recurring.frequency === 'monthly' && intervalCount === 1)

  const nextDueStr = recurring.next_due_date ? recurring.next_due_date.slice(0, 10) : null
  const nextDueDiff = nextDueStr ? diffDateStrings(todayStr, nextDueStr) : null
  const nextDueDiffLabel = (() => {
    if (nextDueDiff === null) return null
    if (nextDueDiff < 0) {
      return t.recurring.overdueShort.replace('{days}', String(Math.abs(nextDueDiff)))
    }
    if (nextDueDiff === 0) return t.recurring.dueTodayShort
    return t.recurring.dueInDaysShort.replace('{days}', String(nextDueDiff))
  })()

  // Next 3 upcoming dates (excluding end_date overflow).
  const upcomingDates: string[] = []
  if (!isPaused && nextDueStr) {
    try {
      let cursor = parseISO(nextDueStr)
      const endDateStr = recurring.end_date ? recurring.end_date.slice(0, 10) : null
      for (let i = 0; i < 3; i++) {
        if (i > 0) {
          if (recurring.frequency === 'daily') cursor = addDays(cursor, intervalCount)
          else if (recurring.frequency === 'weekly') cursor = addWeeks(cursor, intervalCount)
          else if (recurring.frequency === 'yearly') cursor = addYears(cursor, intervalCount)
          else cursor = addMonths(cursor, intervalCount)
        }
        const iso = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`
        if (endDateStr && iso > endDateStr) break
        upcomingDates.push(iso)
      }
    } catch {
      // ignore invalid date
    }
  }

  // Drift between the template nominal and the latest actual transaction
  // (template edited mid-history, manual entry, or a price change).
  const amountDrift =
    latestActualAmount != null && Math.abs(latestActualAmount - amount) > 0.005
      ? latestActualAmount - amount
      : null

  const freqLabel =
    recurring.frequency === 'daily'
      ? t.recurring.frequencyDaily
      : recurring.frequency === 'weekly'
        ? t.recurring.frequencyWeekly
        : recurring.frequency === 'yearly'
          ? t.recurring.frequencyYearly
          : t.recurring.frequencyMonthly

  const runAction = async (
    kind: 'pay' | 'toggle' | 'delete',
    action: () => Promise<{ error?: string }>,
    successMessage: string,
  ) => {
    setBusy(kind)
    try {
      const res = await action()
      if (res.error) {
        toast.error(res.error)
        return
      }
      toast.success(successMessage)
      if (kind === 'delete') router.push('/recurring')
      else router.refresh()
    } catch {
      toast.error(t.recurring.unexpectedError)
    } finally {
      setBusy(null)
    }
  }

  const handlePay = async () => {
    setBusy('pay')
    try {
      const res = await processRecurringPayment(recurring.id)
      if (res.error) {
        toast.error(res.error)
        return
      }
      toast.success(t.recurring.processSuccess)
      window.dispatchEvent(new CustomEvent("pocky:react", { detail: { mood: "celebrate" } }))
      if ("nextDueDate" in res && res.nextDueDate) {
        const nextDueDate = res.nextDueDate
        const shouldDeactivate = "shouldDeactivate" in res ? res.shouldDeactivate : false
        setRecurringState((prev) => ({
          ...prev,
          next_due_date: nextDueDate,
          is_active: shouldDeactivate ? false : prev.is_active,
        }))
        const amount = Number(recurring.amount) || 0
        if (recurring.account_id && amount > 0) {
          const delta = recurring.type === 'income' ? amount : -amount
          setAccountsState((prev) =>
            prev.map((acc) =>
              acc.id === recurring.account_id
                ? { ...acc, current_balance: Number(acc.current_balance) + delta }
                : acc,
            ),
          )
        }
      } else {
        router.refresh()
      }
    } catch {
      toast.error(t.recurring.unexpectedError)
    } finally {
      setBusy(null)
    }
  }

  const handleToggle = async () => {
    setBusy('toggle')
    try {
      const nextActive = !recurring.is_active
      const res = await toggleRecurringActive(recurring.id, nextActive)
      if (res.error) {
        toast.error(res.error)
        return
      }
      setRecurringState((prev) => ({
        ...prev,
        is_active: nextActive,
        auto_process: nextActive ? prev.auto_process : false,
      }))
      toast.success(nextActive ? t.recurring.scheduleResumed : t.recurring.schedulePaused)
    } catch {
      toast.error(t.recurring.unexpectedError)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <Link
          href="/recurring"
          className="h-9 w-9 p-0 flex items-center justify-center shrink-0 rounded-xl glass-soft text-foreground-secondary hover:text-foreground transition-colors"
          aria-label={t.common.back}
          title={t.common.back}
        >
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <div className="flex items-center gap-2 shrink-0">
          <Link
            href={`/recurring/${recurring.id}/history`}
            className="h-9 w-9 p-0 flex items-center justify-center shrink-0 rounded-xl glass-soft text-foreground-secondary hover:text-foreground transition-colors"
            aria-label={t.recurring.viewFullHistory}
            title={t.recurring.viewFullHistory}
          >
            <History className="w-4 h-4" />
          </Link>
          <Popover open={isActionsOpen} onOpenChange={setIsActionsOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                disabled={busy !== null}
                aria-label={language === 'en' ? 'More actions' : 'Aksi lainnya'}
                className="h-9 w-9 p-0 cursor-pointer rounded-xl flex items-center justify-center shrink-0"
              >
                <MoreVertical className="w-4 h-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" side="bottom" sideOffset={8} className="w-72 p-2">
              <div className="flex flex-col gap-1.5">
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={async () => {
                    const next = !recurring.auto_process
                    setBusy('auto')
                    try {
                      const res = await updateRecurringTransaction(recurring.id, { autoProcess: next })
                      if (res.error) {
                        toast.error(res.error)
                      } else {
                        setRecurringState((prev) => ({ ...prev, auto_process: next }))
                        toast.success(t.recurring.saveSuccess)
                      }
                    } finally {
                      setBusy(null)
                    }
                  }}
                  className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl hover:glass-soft transition-colors cursor-pointer disabled:opacity-50 text-left"
                >
                  <span className="flex items-center gap-2 text-xs font-semibold text-foreground">
                    {busy === 'auto' ? (
                      <Loader2 className="w-4 h-4 animate-spin text-foreground-secondary" />
                    ) : (
                      <Repeat className={cn('w-4 h-4', recurring.auto_process ? 'text-success' : 'text-foreground-secondary')} />
                    )}
                    {t.recurring.autoProcessLabel}
                  </span>
                  <span
                    className={cn(
                      'inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold shrink-0',
                      recurring.auto_process ? 'celestial-success-chip' : 'glass-soft text-foreground-secondary',
                    )}
                  >
                    {recurring.auto_process ? t.recurring.autoProcessOn : t.recurring.autoProcessOff}
                  </span>
                </button>

                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => {
                    setIsActionsOpen(false)
                    setEditOpen(true)
                  }}
                  className="w-full h-9 justify-start gap-2 rounded-xl cursor-pointer text-xs"
                >
                  <Edit2 className="w-4 h-4" />
                  {t.common.edit}
                </Button>

                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => {
                    setIsActionsOpen(false)
                    void handleToggle()
                  }}
                  className="w-full h-9 justify-start gap-2 rounded-xl cursor-pointer text-xs"
                >
                  {isPaused ? <PlayCircle className="w-4 h-4" /> : <PauseCircle className="w-4 h-4" />}
                  {isPaused ? t.recurring.activate : t.recurring.pause}
                </Button>

                <Button
                  variant="danger"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => {
                    setIsActionsOpen(false)
                    setDeleteOpen(true)
                  }}
                  className="w-full h-9 justify-start gap-2 rounded-xl cursor-pointer text-xs"
                >
                  <Trash2 className="w-4 h-4" />
                  {t.common.delete}
                </Button>
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      {/* Hero */}
      <div className="p-4 sm:p-5 rounded-2xl glass flex flex-col gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="w-11 h-11 rounded-xl glass-soft flex items-center justify-center shrink-0">
            <DynamicIcon
              name={recurring.category?.icon || (isExpense ? 'CreditCard' : 'Wallet')}
              className="w-5 h-5 text-foreground"
            />
          </div>
          <div className="flex flex-col gap-1 min-w-0 flex-1">
            <h1 className="text-base sm:text-lg font-bold tracking-tight text-foreground break-words leading-snug">
              {recurring.name}
            </h1>
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={cn(
                  'px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider shrink-0 inline-flex items-center gap-1',
                  isPaused ? 'celestial-warning-chip' : 'celestial-success-chip',
                )}
              >
                {isPaused ? (
                  <><PauseCircle className="w-3 h-3" /><span>{t.recurring.statusPaused}</span></>
                ) : (
                  <><CheckCircle2 className="w-3 h-3" /><span>{t.recurring.statusActive}</span></>
                )}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-foreground-secondary">
              {recurring.category && <span className="truncate">{recurring.category.name}</span>}
              <span className="truncate">{freqLabel}</span>
              <span className="inline-flex items-center gap-1 truncate">
                <Wallet className="w-3 h-3 shrink-0" />
                <span className="truncate">{recurring.account?.name || '-'} ({recurring.currency})</span>
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-baseline gap-1.5 flex-wrap pt-3 border-t border-border/60">
          <MoneyWithConversion
            amount={isExpense ? -amount : amount}
            currency={recurring.currency}
            displayCurrency={displayCurrency}
            rates={rates}
            showSign={!isExpense}
            amountClassName={cn(
              'text-2xl sm:text-3xl font-black font-mono tracking-tight tnum',
              isExpense ? 'text-destructive' : 'text-success',
            )}
            approxClassName="text-[11px] font-mono tnum text-foreground-secondary"
          />
          <span className="text-xs font-mono text-foreground-secondary">
            / {freqLabel.toLowerCase()}
          </span>
        </div>
      </div>
      {ratesAsOf && showConverted && (
        <FxAsOfNote asOf={ratesAsOf} className="-mt-2 block" />
      )}

      {/* Summary Panel (unified) */}
      <div className="rounded-2xl glass divide-y divide-border/60 overflow-hidden">
        <div className="px-3.5 py-3 flex items-center justify-between gap-3">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.recurring.nextDueDate}
          </span>
          <div className="flex items-center gap-2 flex-wrap justify-end">
            <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold font-mono text-foreground">
              <Calendar className="w-3.5 h-3.5 text-foreground-secondary shrink-0" />
              {formatDate(recurring.next_due_date, 'd MMM yyyy', language)}
            </span>
            {nextDueDiffLabel && !isPaused && (
              <span
                className={cn(
                  'inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold border shrink-0',
                  (nextDueDiff ?? 0) < 0
                    ? 'celestial-destructive-chip'
                    : (nextDueDiff ?? 0) === 0
                      ? 'celestial-warning-chip'
                      : 'glass-soft text-foreground-secondary border-border',
                )}
              >
                {nextDueDiffLabel}
              </span>
            )}
          </div>
        </div>

        <div className="px-3.5 py-3 flex items-center justify-between gap-3">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.recurring.paymentAccount}
          </span>
          <span className="glass-soft max-w-[14rem] truncate rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary shrink-0 inline-flex items-center gap-1">
            <Wallet className="w-3 h-3 shrink-0" />
            <span className="truncate">{recurring.account?.name || '-'} ({recurring.currency})</span>
          </span>
        </div>

        <div className="px-3.5 py-3 flex items-center justify-between gap-3">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.recurring.annualProjection}
          </span>
          <div className="flex flex-col items-end">
            <MoneyWithConversion
              amount={annualTotal}
              currency={recurring.currency}
              displayCurrency={displayCurrency}
              rates={rates}
              amountClassName="text-xs sm:text-sm font-bold font-mono text-foreground"
              approxClassName="text-[10px] font-mono tnum text-foreground-secondary"
              className="items-end"
            />
            {showMonthlyNormalized && (
              <span className="text-[10px] font-mono tnum text-foreground-secondary">
                ≈ <MoneyValue amount={monthlyNormalized} currency={recurring.currency} /> / {t.recurring.monthShort}
              </span>
            )}
          </div>
        </div>

        <div className="px-3.5 py-3 flex items-center justify-between gap-3">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.recurring.autoProcessLabel}
          </span>
          <span
            className={cn(
              'inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold shrink-0 border',
              recurring.auto_process ? 'celestial-success-chip' : 'glass-soft text-foreground-secondary border-border',
            )}
          >
            {recurring.auto_process ? t.recurring.autoProcessOn : t.recurring.autoProcessOff}
          </span>
        </div>

        {lifetimeStats && lifetimeStats.count > 0 && (
          <div className="px-3.5 py-3 flex items-center justify-between gap-3">
            <div className="flex flex-col min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                {isExpense ? t.recurring.totalSpentLabel : t.recurring.totalReceivedLabel}
              </span>
              {lifetimeStats.firstDate && (
                <span className="text-[10px] text-foreground-secondary">
                  {t.recurring.sinceLabel}
                  {formatDate(instantToDateStringInTimeZone(lifetimeStats.firstDate, timeZone), 'MMM yyyy', language)}
                  {' '}({lifetimeStats.count}×)
                </span>
              )}
            </div>
            <MoneyWithConversion
              amount={lifetimeStats.totalAmount}
              currency={recurring.currency}
              displayCurrency={displayCurrency}
              rates={rates}
              amountClassName={cn(
                'text-xs sm:text-sm font-bold font-mono tnum',
                isExpense ? 'text-foreground' : 'text-success',
              )}
              approxClassName="text-[10px] font-mono tnum text-foreground-secondary"
              className="items-end"
            />
          </div>
        )}

        {latestActualAmount != null && amountDrift !== null && (
          <div className="px-3.5 py-3 flex items-center justify-between gap-3 celestial-warning-chip">
            <span className="text-[10px] font-bold uppercase tracking-wider text-warning">
              {t.recurring.latestActualLabel}
            </span>
            <span className="text-right">
              <MoneyValue
                amount={latestActualAmount}
                currency={recurring.currency}
                className="text-xs sm:text-sm font-bold font-mono text-foreground tnum block"
              />
              <span className="text-[10px] font-mono font-bold text-warning tnum block">
                ({amountDrift > 0 ? '+' : ''}
                <MoneyValue amount={amountDrift} currency={recurring.currency} />{' '}
                {t.recurring.amountDiffFromTemplate})
              </span>
            </span>
          </div>
        )}
      </div>

      {/* Actions */}
      <div className="w-full">
        {isPaused ? (
          <Button
            size="sm"
            disabled={busy !== null}
            onClick={() => void handleToggle()}
            className="w-full h-10 py-0 px-3 cursor-pointer text-xs font-bold !glass-soft rounded-xl flex items-center justify-center gap-1.5 shadow-sm"
          >
            {busy === 'toggle' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <PlayCircle className="w-4 h-4" />
            )}
            {t.recurring.activate}
          </Button>
        ) : (
          <Button
            size="sm"
            disabled={busy !== null}
            onClick={() => void handlePay()}
            className="w-full h-10 py-0 px-3 cursor-pointer text-xs font-bold !glass-soft rounded-xl flex items-center justify-center gap-1.5 shadow-sm"
          >
            {busy === 'pay' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <CheckCircle2 className="w-4 h-4" />
            )}
            {t.recurring.payNowRecord}
          </Button>
        )}
      </div>

      {/* Upcoming dates */}
      {upcomingDates.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-foreground-secondary px-0.5">
            {t.recurring.upcomingScheduleTitle}
          </h2>
          <div className="rounded-2xl glass divide-y divide-border/60 overflow-hidden">
            {upcomingDates.map((iso, idx) => (
              <div key={iso} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <Calendar className="w-3.5 h-3.5 text-foreground-secondary shrink-0" />
                  <span className="font-mono font-semibold text-foreground">
                    {formatDate(iso, 'd MMM yyyy', language)}
                  </span>
                  {idx === 0 && (
                    <span className="rounded-md px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider celestial-primary-chip">
                      {t.recurring.upcomingNextBadge}
                    </span>
                  )}
                </div>
                <MoneyValue
                  amount={isExpense ? -amount : amount}
                  currency={recurring.currency}
                  showSign={!isExpense}
                  className={cn(
                    'font-mono font-bold tnum shrink-0',
                    isExpense ? 'text-destructive' : 'text-success',
                  )}
                />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Recent history preview */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-foreground-secondary">
            {t.recurring.recentPaymentsTitle}
            {totalHistoryCount > 0 && (
              <span className="ml-1.5 font-mono text-foreground-secondary/80">({totalHistoryCount})</span>
            )}
          </h2>
          <Link
            href={`/recurring/${recurring.id}/history`}
            className="inline-flex items-center gap-0.5 text-xs font-semibold text-primary hover:underline"
          >
            <span>{t.recurring.viewAllLink}</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {recentHistory.length === 0 ? (
          <div className="rounded-2xl glass-soft p-4 text-center text-xs text-foreground-secondary">
            {t.recurring.noRecentPayments}
          </div>
        ) : (
          <div className="rounded-2xl glass divide-y divide-border/60 overflow-hidden">
            {recentHistory.map((tx) => {
              const txAmount = Number(tx.amount)
              const txIsExpense = tx.type === 'expense'
              const drifted = Math.abs(txAmount - amount) > 0.005
              const txDate = tx.transaction_date ? instantToDateStringInTimeZone(tx.transaction_date, timeZone) : ''
              return (
                <div key={tx.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={cn(
                        'w-7 h-7 rounded-lg glass-soft flex items-center justify-center shrink-0',
                        txIsExpense ? 'text-destructive' : 'text-success',
                      )}
                    >
                      {txIsExpense ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownLeft className="w-3.5 h-3.5" />}
                    </span>
                    <div className="flex flex-col min-w-0">
                      <span className="text-xs font-semibold text-foreground font-mono">
                        {txDate ? formatDate(txDate, 'd MMM yyyy', language) : '-'}
                      </span>
                      <span className="text-[10px] text-foreground-secondary truncate">
                        {tx.account?.name || '-'}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-col items-end shrink-0">
                    <MoneyValue
                      amount={txIsExpense ? -txAmount : txAmount}
                      currency={recurring.currency}
                      showSign={!txIsExpense}
                      className={cn(
                        'text-xs font-mono font-bold tnum',
                        txIsExpense ? 'text-destructive' : 'text-success',
                      )}
                    />
                    {drifted && (
                      <span className="text-[9px] font-bold text-warning">
                        {t.recurring.diffFromTemplate}
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      <RecurringFormModal
        isOpen={editOpen}
        onClose={() => setEditOpen(false)}
        accounts={accounts}
        categories={categories}
        editItem={recurring}
        onSuccess={(saved) => {
          toast.success(t.recurring.saveSuccess)
          if (saved) {
            const category = categories.find((c) => c.id === saved.category_id)
            const account = accounts.find((a) => a.id === saved.account_id)
            setRecurringState((prev) => ({
              ...prev,
              ...saved,
              category: category
                ? { name: category.name, icon: category.icon ?? null }
                : prev.category,
              account: account
                ? { name: account.name, currency: account.currency }
                : prev.account,
            }))
          } else {
            router.refresh()
          }
        }}
      />

      <ConfirmDialog
        isOpen={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={async () => {
          setDeleteOpen(false)
          await runAction(
            'delete',
            () => deleteRecurringTransaction(recurring.id),
            t.recurring.deleteSuccess,
          )
        }}
        title={t.common.delete}
        message={t.recurring.deleteConfirm}
        isLoading={busy === 'delete'}
        variant="danger"
      />
    </div>
  )
}
