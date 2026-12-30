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
  type RecurringListItem,
} from '@/actions/recurring'
import {
  Account,
  Category,
} from '@/types/database'
import { type ForexRatesMap } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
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
} from 'lucide-react'

interface RecurringDetailViewProps {
  recurring: RecurringListItem
  latestActualAmount?: number | null
  accounts: Account[]
  categories: Category[]
  rates?: ForexRatesMap
  ratesAsOf?: string | null
}

export function RecurringDetailView({
  recurring: recurringProp,
  latestActualAmount,
  accounts: accountsProp,
  categories,
  rates,
  ratesAsOf,
}: RecurringDetailViewProps) {
  const router = useRouter()
  const { t, language } = useLanguage()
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
  const annualTotal = amount * annualMultiplier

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
      <div className="flex items-center gap-3">
        <Link
          href="/recurring"
          className="h-9 w-9 p-0 flex items-center justify-center shrink-0 rounded-xl glass-soft text-foreground-secondary hover:text-foreground transition-colors"
          aria-label={t.common.back}
          title={t.common.back}
        >
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-foreground truncate">
            {recurring.name}
          </h1>
        </div>
        <div className="flex items-center gap-2 ml-auto shrink-0">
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
      <div className="p-4 sm:p-5 rounded-2xl glass-soft flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-12 h-12 rounded-xl glass-soft flex items-center justify-center shrink-0">
            <DynamicIcon
              name={recurring.category?.icon || (isExpense ? 'CreditCard' : 'Wallet')}
              className="w-6 h-6 text-foreground"
            />
          </div>
          <div className="flex flex-col min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-base font-bold text-foreground truncate">
                {recurring.name}
              </span>
              <span
                className={cn(
                  'px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider shrink-0 flex items-center gap-1 border',
                  isPaused
                    ? 'celestial-warning-chip'
 : 'celestial-success-chip',
                )}
              >
                {isPaused ? (
                  <><PauseCircle className="w-3 h-3" /><span>{t.recurring.statusPaused}</span></>
                ) : (
                  <><CheckCircle2 className="w-3 h-3" /><span>{t.recurring.statusActive}</span></>
                )}
              </span>
            </div>
            <div className="flex flex-col items-start gap-1.5 mt-1 min-w-0">
              <div className="flex items-center gap-2 text-xs text-foreground-secondary flex-wrap">
                <span className="glass-soft rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary shrink-0">
                  {freqLabel}
                </span>
                {recurring.category && <span className="truncate">{recurring.category.name}</span>}
              </div>
              <span className="glass-soft max-w-full truncate rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary inline-flex items-center gap-1">
                <Wallet className="w-3 h-3 shrink-0" />
                <span className="truncate">{recurring.account?.name || '-'} ({recurring.currency})</span>
              </span>
            </div>
          </div>
        </div>

        <div className="flex sm:flex-col items-baseline sm:items-end justify-between sm:justify-center shrink-0 border-t sm:border-t-0 pt-2 sm:pt-0 border-border">
          <div className="flex flex-col sm:items-end">
            <MoneyWithConversion
              amount={isExpense ? -amount : amount}
              currency={recurring.currency}
              displayCurrency={displayCurrency}
              rates={rates}
              showSign={!isExpense}
              amountClassName={cn(
                'text-lg sm:text-2xl font-black font-mono tracking-tight',
                isExpense ? 'text-destructive' : 'text-success',
              )}
              approxClassName="text-[10px] font-mono tnum text-foreground-secondary"
              className="sm:items-end"
            />
          </div>
          <span className="text-[10px] font-mono uppercase tracking-wider text-foreground-secondary">
            / {freqLabel.toLowerCase()}
          </span>
        </div>
      </div>
      {ratesAsOf && showConverted && (
        <FxAsOfNote asOf={ratesAsOf} className="-mt-2 block" />
      )}

      {/* Schedule */}
      <div className="flex flex-col gap-2.5">
        <div className="p-3 sm:p-3.5 rounded-xl glass flex items-center justify-between">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.recurring.nextDueDate}
          </span>
          <div className="flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-foreground-secondary" />
            <span className="text-xs sm:text-sm font-bold font-mono text-foreground">
              {formatDate(recurring.next_due_date, 'd MMM yyyy', language)}
            </span>
          </div>
        </div>

        <div className="p-3 sm:p-3.5 rounded-xl glass flex items-center justify-between">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.recurring.paymentAccount}
          </span>
          <div className="flex items-center gap-1.5 min-w-0 flex-wrap justify-end">
            <span className="glass-soft max-w-[14rem] truncate rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary shrink-0 inline-flex items-center gap-1">
              <Wallet className="w-3 h-3 shrink-0" />
              <span className="truncate">{recurring.account?.name || '-'} ({recurring.currency})</span>
            </span>
          </div>
        </div>

        <div className="p-3 sm:p-3.5 rounded-xl glass flex items-center justify-between gap-3">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.recurring.annualProjection}
          </span>
          <MoneyWithConversion
            amount={annualTotal}
            currency={recurring.currency}
            displayCurrency={displayCurrency}
            rates={rates}
            amountClassName="text-xs sm:text-sm font-bold font-mono text-foreground"
            approxClassName="text-[10px] font-mono tnum text-foreground-secondary"
            className="items-end"
          />
        </div>

        {latestActualAmount != null && amountDrift !== null && (
          <div className="p-3 sm:p-3.5 rounded-xl border celestial-warning-chip flex items-center justify-between gap-3">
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
      <div className="pt-3 border-t border-border w-full">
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
