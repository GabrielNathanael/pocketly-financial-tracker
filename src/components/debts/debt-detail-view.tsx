'use client'

import React, { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { EnrichedDebtWithPayments, deleteDebt, writeOffDebt, rescheduleInstallment } from '@/actions/debts'
import { Account } from '@/types/database'
import { type ForexRatesMap } from '@/lib/utils/currency'
import { diffDateStrings, formatDate, zonedTodayLocalNoon } from '@/lib/utils/date'
import { useTimeZone, useTodayDateStringInTimeZone } from '@/lib/timezone/timezone-context'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DatePicker } from '@/components/ui/date-picker'
import { Slider } from '@/components/ui/slider'
import { DebtForm } from '@/components/debts/debt-form'
import { BottomSheet } from '@/components/ui/bottom-sheet'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { DebtPaymentModal } from '@/components/debts/debt-payment-modal'
import { useLanguage } from '@/lib/i18n/language-context'
import { usePreferredCurrency } from '@/lib/storage/preferred-currency'
import { FxAsOfNote, MoneyValue, MoneyWithConversion } from '@/components/ui/money-display'
import { Mascot } from '@/components/ui/mascot'
import {
  summarizeDebt,
  installmentStatus,
  simulatePayoff,
  deriveBasePayment,
  resolveScheduleInterval,
  toNum,
} from '@/lib/debts/debt-schedule'
import { cn } from '@/lib/utils/cn'
import { toast } from 'sonner'
import {
  ArrowLeft,
  ArrowDownRight,
  ArrowUpRight,
  Plus,
  Trash2,
  Calendar,
  Edit2,
  FileText,
  History,
  Clock,
  Eraser,
  MoreVertical,
} from 'lucide-react'

interface DebtDetailViewProps {
  debt: EnrichedDebtWithPayments
  accounts: Account[]
  rates?: ForexRatesMap | null
  ratesAsOf?: string | null
}

export function DebtDetailView({ debt, accounts, rates, ratesAsOf }: DebtDetailViewProps) {
  const router = useRouter()
  const timeZone = useTimeZone()
  const todayStr = useTodayDateStringInTimeZone()
  const todayNoon = useMemo(() => zonedTodayLocalNoon(timeZone), [timeZone])
  const { t, language } = useLanguage()
  const displayCurrency = usePreferredCurrency()
  const [isEditOpen, setIsEditOpen] = useState(false)
  const [isPaymentOpen, setIsPaymentOpen] = useState(false)
  const [presetAmount, setPresetAmount] = useState<number | undefined>(undefined)
  const [showDeleteDebtConfirm, setShowDeleteDebtConfirm] = useState(false)
  const [deleteTransactions, setDeleteTransactions] = useState(false)
  const [isDeletingDebt, setIsDeletingDebt] = useState(false)

  const [isWriteOffOpen, setIsWriteOffOpen] = useState(false)
  const [writeOffAmount, setWriteOffAmount] = useState('')
  const [writeOffError, setWriteOffError] = useState<string | null>(null)
  const [isWritingOff, setIsWritingOff] = useState(false)
  const [isActionsOpen, setIsActionsOpen] = useState(false)

  const [rescheduleTarget, setRescheduleTarget] = useState<{ id: string; sequence: number; dueDate: string } | null>(null)
  const [newDueDate, setNewDueDate] = useState('')
  const [rescheduleError, setRescheduleError] = useState<string | null>(null)
  const [isRescheduling, setIsRescheduling] = useState(false)

  const [extraPay, setExtraPay] = useState(0)

  const isDebt = debt.type === 'debt'
  const summary = useMemo(() => summarizeDebt(debt, todayNoon), [debt, todayNoon])
  const isPaid = summary.isSettled
  const isWrittenOff = debt.status === 'written_off' || (isPaid && summary.writtenOffTotal > 0)
  const progress = Math.min(100, Math.max(0, summary.settledPercent))
  const showConverted = debt.currency !== displayCurrency
  const nextDaysDiff = summary.nextDueDate ? diffDateStrings(todayStr, summary.nextDueDate) : null

  const debtIntervalCount = debt.schedule_interval_count
  const debtIntervalUnit = debt.schedule_interval_unit
  const debtFrequency = debt.schedule_frequency
  const resolvedInterval = useMemo(
    () =>
      resolveScheduleInterval({
        schedule_interval_count: debtIntervalCount,
        schedule_interval_unit: debtIntervalUnit,
        schedule_frequency: debtFrequency,
      }),
    [debtIntervalCount, debtIntervalUnit, debtFrequency],
  )

  const basePayment = useMemo(() => deriveBasePayment(debt, summary), [debt, summary])

  const simulation = useMemo(() => {
    // Simulation assumes a repeating per-period payment, which only exists
    // for scheduled installments — a single-row "no schedule" obligation
    // would always simulate to exactly one period.
    if (isDebt !== true || isPaid || !(basePayment > 0) || summary.principalRemaining <= 0 || summary.installmentCount <= 1) return null
    return simulatePayoff({
      principalRemaining: summary.principalRemaining,
      currency: debt.currency,
      annualRatePercent: toNum(debt.interest_rate_percent),
      basePayment,
      extraPerPeriod: extraPay,
      interval: resolvedInterval,
      firstDueDate: summary.nextDueDate,
    })
  }, [isDebt, isPaid, basePayment, summary.principalRemaining, summary.nextDueDate, summary.installmentCount, debt.currency, debt.interest_rate_percent, resolvedInterval, extraPay])

  const simInterestSaved = simulation?.interestSaved ?? 0
  const simPeriodsSaved = simulation?.periodsSaved ?? 0
  const simSavedInterestParts = t.debts.simulatorSavedInterest.split('{amount}')

  const sliderMax = Math.max(1, Math.round(basePayment))
  const sliderStep = Math.max(1, Math.round(basePayment / 100) || 1)

  const openPayment = (preset?: number) => {
    setPresetAmount(preset)
    setIsPaymentOpen(true)
  }

  const handleDeleteDebt = async () => {
    setIsDeletingDebt(true)
    setShowDeleteDebtConfirm(false)
    try {
      const res = await deleteDebt(debt.id, { deleteTransactions })
      if (res?.error) {
        toast.error(t.debts.deleteDebtFailed, { description: res.error })
      } else {
        toast.success(t.debts.deleteDebtSuccess)
        router.push('/debts')
      }
    } catch (err) {
      const msg = (err as Error).message
      toast.error(t.common.error, { description: msg })
    } finally {
      setIsDeletingDebt(false)
    }
  }

  const handleWriteOff = async (e: React.FormEvent) => {
    e.preventDefault()
    const amount = parseFloat(writeOffAmount)
    if (isNaN(amount) || amount <= 0) {
      setWriteOffError(t.debts.writeOffAmount + ' > 0')
      return
    }
    setIsWritingOff(true)
    setWriteOffError(null)
    try {
      const res = await writeOffDebt({ debtId: debt.id, amount })
      if (res?.error) {
        setWriteOffError(res.error)
        toast.error(t.debts.writeOffTitle, { description: res.error })
      } else {
        toast.success(t.debts.writeOffSuccess)
        setIsWriteOffOpen(false)
        setWriteOffAmount('')
        router.refresh()
      }
    } catch (err) {
      setWriteOffError((err as Error).message)
    } finally {
      setIsWritingOff(false)
    }
  }

  const handleReschedule = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!rescheduleTarget || !newDueDate) return
    setIsRescheduling(true)
    setRescheduleError(null)
    try {
      const res = await rescheduleInstallment({ installmentId: rescheduleTarget.id, newDueDate })
      if (res?.error) {
        setRescheduleError(res.error)
        toast.error(t.debts.rescheduleTitle, { description: res.error })
      } else {
        toast.success(t.debts.rescheduleSuccess)
        setRescheduleTarget(null)
        router.refresh()
      }
    } catch (err) {
      setRescheduleError((err as Error).message)
    } finally {
      setIsRescheduling(false)
    }
  }

  const dueDiffLabel = (days: number | null): string | null => {
    if (days === null) return null
    if (days < 0) return t.debts.overdueDays.replace('{days}', String(Math.abs(days)))
    if (days === 0) return t.debts.dueToday
    return t.debts.dueInDays.replace('{days}', String(days))
  }

  const stateLabel = (state: ReturnType<typeof installmentStatus>['state']): string => {
    switch (state) {
      case 'settled': return t.debts.paidStatus
      case 'overdue': return t.debts.agingOverdue1_30
      case 'due_today': return t.debts.dueToday
      case 'partial': return t.debts.activeStatus
      default: return t.debts.activeStatus
    }
  }

  const stateChipClass = (state: ReturnType<typeof installmentStatus>['state']): string => {
    switch (state) {
      case'settled': return'celestial-success-chip'
      case'overdue': return'celestial-destructive-chip'
      case'due_today': return'celestial-warning-chip'
      default: return 'glass-soft text-foreground-secondary border-border'
    }
  }

  const showSegments = summary.installmentCount > 1 && summary.installmentCount <= 12

  return (
    <div className="flex flex-col gap-4 sm:gap-5 max-w-xl mx-auto w-full px-0.5">
      {/* Top Navigation */}
      <div className="flex items-center justify-between gap-3">
        <Link
          href="/debts"
          className="h-9 w-9 flex items-center justify-center rounded-xl glass-soft text-foreground-secondary hover:text-foreground transition-colors shrink-0 focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={t.debts.backToDebts}
          title={t.debts.backToDebts}
        >
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <div className="flex items-center gap-2 shrink-0">
          <Link
            href={`/debts/${debt.id}/history`}
            title={t.debts.viewFullHistory}
            aria-label={t.debts.viewFullHistory}
            className="h-9 w-9 flex items-center justify-center rounded-xl glass-soft text-foreground-secondary hover:text-foreground transition-colors shrink-0"
          >
            <History className="w-4 h-4" />
          </Link>
          <Popover open={isActionsOpen} onOpenChange={setIsActionsOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                className="h-9 w-9 rounded-xl shrink-0 px-0"
                aria-label={language === 'en' ? 'More actions' : 'Opsi lainnya'}
                title={language === 'en' ? 'More actions' : 'Opsi lainnya'}
              >
                <MoreVertical className="w-4 h-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" side="bottom" sideOffset={8} className="w-72 p-2">
              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  onClick={() => { setIsActionsOpen(false); setIsEditOpen(true) }}
                  className="flex items-center gap-3 w-full p-2.5 rounded-xl hover:glass-soft transition-colors text-left cursor-pointer"
                >
                  <Edit2 className="w-4 h-4 text-foreground-secondary shrink-0" />
                  <span className="text-sm font-semibold text-foreground">{t.common.edit}</span>
                </button>
                {!isPaid && (
                  <button
                    type="button"
                    onClick={() => { setIsActionsOpen(false); setWriteOffAmount(''); setWriteOffError(null); setIsWriteOffOpen(true) }}
                    className="flex items-center gap-3 w-full p-2.5 rounded-xl hover:glass-soft transition-colors text-left cursor-pointer"
                  >
                    <Eraser className="w-4 h-4 text-foreground-secondary shrink-0" />
                    <span className="text-sm font-semibold text-foreground">{isDebt ? t.debts.writeOffBtnDebt : t.debts.writeOffBtnReceivable}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => { setIsActionsOpen(false); setDeleteTransactions(true); setShowDeleteDebtConfirm(true) }}
                  className="flex items-center gap-3 w-full p-2.5 rounded-xl hover:glass-soft transition-colors text-left cursor-pointer"
                >
                  <Trash2 className="w-4 h-4 text-destructive shrink-0" />
                  <div className="flex flex-col min-w-0">
                    <span className="text-sm font-semibold text-destructive">{t.debts.rollbackShort}</span>
                    <span className="text-[11px] text-foreground-secondary">{language === 'en' ? 'Delete record and linked transactions' : 'Hapus catatan dan transaksi terkait'}</span>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => { setIsActionsOpen(false); setDeleteTransactions(false); setShowDeleteDebtConfirm(true) }}
                  className="flex items-center gap-3 w-full p-2.5 rounded-xl hover:glass-soft transition-colors text-left cursor-pointer"
                >
                  <Trash2 className="w-4 h-4 text-warning shrink-0" />
                  <div className="flex flex-col min-w-0">
                    <span className="text-sm font-semibold text-warning">{language === 'en' ? 'Delete record' : 'Hapus catatan'}</span>
                    <span className="text-[11px] text-foreground-secondary">{language === 'en' ? 'Keep linked transactions' : 'Transaksi terkait tetap ada'}</span>
                  </div>
                </button>
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </div>
      {ratesAsOf && showConverted && (
        <FxAsOfNote asOf={ratesAsOf} className="-mt-2 block" />
      )}

      {/* Main Debt Overview Card */}
      <div className="p-4 sm:p-6 rounded-2xl glass-soft flex flex-col gap-4 sm:gap-5 min-w-0">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 glass-soft text-foreground">
              {isDebt ? <ArrowDownRight className="w-5 h-5" /> : <ArrowUpRight className="w-5 h-5" />}
            </div>
            <div className="flex flex-col min-w-0">
              <h1 className="text-base sm:text-lg font-bold text-foreground break-words line-clamp-2 leading-snug">
                {debt.counterparty_name}
              </h1>
              <span className="text-[10px] uppercase font-bold tracking-wider text-foreground-secondary">
                {isDebt ? t.debts.debtType : t.debts.receivableType}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Badge variant={isPaid ? 'success' : 'info'} className="shrink-0">
              {isPaid ? (isWrittenOff ? (isDebt ? t.debts.forgivenStatus : t.debts.writtenOffStatus) : t.debts.paidStatus) : t.debts.activeStatus}
            </Badge>
            {isPaid && !isWrittenOff && <Mascot mood="trophy" interactive={false} showTip={false} className="w-12 h-12 object-contain" />}
          </div>
        </div>

        {/* Thermometer */}
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px]">
            <span className={cn('font-bold', isPaid ? 'text-success' : 'text-foreground-secondary')}>
              {t.debts.paidPct.replace('{pct}', String(Math.round(progress)))}
            </span>
            {summary.nextSequence !== null && !isPaid && summary.installmentCount > 1 && (
              <span className="text-foreground-secondary font-semibold">
                {t.debts.installmentOf.replace('{n}', String(summary.nextSequence)).replace('{m}', String(summary.installmentCount))}
              </span>
            )}
            {!isPaid && !summary.nextDueDate && (
              <span className="inline-flex items-center gap-1 font-semibold text-foreground-secondary">
                <Calendar className="w-3 h-3 shrink-0" />
                {t.debts.agingNoDate}
              </span>
            )}
            {summary.nextDueDate && !isPaid && (
              <span className="inline-flex flex-wrap items-center gap-1.5 font-semibold text-foreground-secondary">
                <span className="inline-flex items-center gap-1">
                  <Calendar className="w-3 h-3 shrink-0" />
                  {t.debts.dueOn} {formatDate(summary.nextDueDate, 'd MMM yyyy', language)}
                </span>
                {dueDiffLabel(nextDaysDiff) && (
                  <span className={cn(
                    'inline-flex rounded-md px-1.5 py-0.5 border',
                    (nextDaysDiff ?? 0) < 0 && 'celestial-destructive-chip',
                    (nextDaysDiff ?? 0) === 0 && 'celestial-warning-chip',
                    (nextDaysDiff ?? 0) > 0 && 'glass-soft border-border',
                  )}>
                    {dueDiffLabel(nextDaysDiff)}
                  </span>
                )}
              </span>
            )}
          </div>
          {showSegments ? (
            <div className="flex gap-1" aria-hidden="true">
              {summary.installments.map((inst) => {
                const st = installmentStatus(inst, todayNoon)
                const portion = st.remaining.totalDue > 0
                  ? Math.min(100, Math.max(0, ((st.remaining.paidTotal + st.remaining.writtenOffTotal) / st.remaining.totalDue) * 100))
                  : 100
                return (
                  <div key={inst.sequence} className="h-2 flex-1 rounded-full celestial-bar-track overflow-hidden">
                    <div
                      className={cn(
                        'h-full rounded-full transition-all duration-300',
                        st.state === 'settled' ? 'celestial-bar-success' : st.state === 'overdue' ? 'celestial-bar-destructive' : isDebt ? 'celestial-bar-destructive opacity-70' : 'celestial-bar-success opacity-70',
                      )}
                      style={{ width: `${st.state === 'settled' ? 100 : portion}%` }}
                    />
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="w-full celestial-bar-track h-2 rounded-full overflow-hidden" aria-hidden="true">
              <div
                className={cn('h-full transition-all duration-300', isPaid ? 'celestial-bar-success' : isDebt ? 'celestial-bar-destructive' : 'celestial-bar-success')}
                style={{ width: `${progress}%` }}
              />
            </div>
          )}
        </div>

        {/* Unified Summary Panel */}
        <div className="rounded-2xl glass divide-y divide-border/60 overflow-hidden font-mono tnum text-xs">
          <div className="grid grid-cols-2 divide-x divide-border/60">
            <div className="px-3.5 py-3 min-w-0">
              <span className="text-[10px] font-sans text-foreground-secondary uppercase tracking-wider block break-words leading-tight">
                {t.debts.remainingTagihan}
              </span>
              <MoneyWithConversion
                amount={summary.principalRemaining}
                currency={debt.currency}
                displayCurrency={displayCurrency}
                rates={rates}
                amountClassName={cn(
                  'text-sm sm:text-base font-bold tracking-tight break-words [overflow-wrap:anywhere]',
                  isPaid ? 'text-foreground-secondary' : isDebt ? 'text-destructive' : 'text-success',
                )}
                approxClassName="block text-[10px] font-mono text-foreground-secondary break-words [overflow-wrap:anywhere]"
                className="min-w-0"
              />
            </div>
            <div className="px-3.5 py-3 min-w-0">
              <span className="text-[10px] font-sans text-foreground-secondary uppercase tracking-wider block break-words leading-tight">
                {t.debts.totalRemaining}
              </span>
              <MoneyWithConversion
                amount={summary.totalRemaining}
                currency={debt.currency}
                displayCurrency={displayCurrency}
                rates={rates}
                amountClassName="text-sm sm:text-base font-bold tracking-tight break-words [overflow-wrap:anywhere] text-foreground"
                approxClassName="block text-[10px] font-mono text-foreground-secondary break-words [overflow-wrap:anywhere]"
                className="min-w-0"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 divide-x divide-border/60">
            <div className="px-3.5 py-3 min-w-0">
              <span className="text-[10px] font-sans text-foreground-secondary uppercase tracking-wider block break-words leading-tight">
                {t.debts.principalLabel}
              </span>
              <MoneyValue
                amount={toNum(debt.initial_amount)}
                currency={debt.currency}
                className="text-sm sm:text-base font-bold text-foreground tracking-tight break-words [overflow-wrap:anywhere]"
              />
            </div>
            <div className="px-3.5 py-3 min-w-0">
              <span className="text-[10px] font-sans text-foreground-secondary uppercase tracking-wider block break-words leading-tight">
                {t.debts.interestRemaining}
              </span>
              <MoneyValue
                amount={summary.interestRemaining + summary.feeRemaining}
                currency={debt.currency}
                className="text-sm sm:text-base font-bold text-foreground tracking-tight break-words [overflow-wrap:anywhere]"
              />
              {(summary.interestRemaining > 0 || summary.feeRemaining > 0) && (
                <span className="flex flex-wrap gap-1.5 mt-1 text-[10px] font-mono">
                  <span className="inline-flex items-center gap-1 rounded-md glass-soft px-1.5 py-0.5">
                    <span className="font-sans text-foreground-secondary">{t.debts.interestRemaining}</span>
                    <MoneyValue amount={summary.interestRemaining} currency={debt.currency} className="font-semibold" />
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-md glass-soft px-1.5 py-0.5">
                    <span className="font-sans text-foreground-secondary">{t.debts.feeRemaining}</span>
                    <MoneyValue amount={summary.feeRemaining} currency={debt.currency} className="font-semibold" />
                  </span>
                </span>
              )}
            </div>
          </div>
          {summary.interestTotal - summary.interestRemaining > 0.005 && (
            <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
              <span className="text-[10px] font-sans text-foreground-secondary uppercase tracking-wider">
                {t.debts.interestPaidToDate}
              </span>
              <MoneyValue
                amount={summary.interestTotal - summary.interestRemaining}
                currency={debt.currency}
                className="text-xs font-bold font-mono text-foreground tnum"
              />
            </div>
          )}
        </div>

        {/* Terms Notes */}
        {debt.notes && (
          <div className="p-3 rounded-xl glass-soft text-xs text-foreground-secondary flex items-start gap-2.5">
            <FileText className="w-4 h-4 text-foreground-secondary shrink-0 mt-0.5" />
            <div className="flex flex-col min-w-0">
              <span className="font-bold text-[10px] uppercase tracking-wider text-foreground-secondary">
                {t.debts.termsLabel}
              </span>
              <span className="mt-0.5 leading-relaxed wrap-break-word">{debt.notes}</span>
            </div>
          </div>
        )}

        {/* Payoff simulator (payables) */}
        {isDebt && !isPaid && basePayment > 0 && summary.installmentCount > 1 && (
          <div className="p-3.5 rounded-xl glass flex flex-col gap-2.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.debts.simulatorTitle}
            </span>
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <Slider
                min={0}
                max={sliderMax}
                step={sliderStep}
                value={[extraPay]}
                onValueChange={([next]) => setExtraPay(next ?? 0)}
                aria-label={t.debts.simulatorExtraLabel}
                className="w-full"
              />
              <span className="text-xs font-mono tnum shrink-0 w-full sm:w-40">
                {t.debts.simulatorExtraLabel}:{' '}
                <MoneyValue amount={extraPay} currency={debt.currency} className="font-bold" />
              </span>
            </div>
            {simulation ? (
              extraPay > 0 ? (
                <p className="text-[11px] text-foreground-secondary leading-relaxed">
                  {simInterestSaved > 0 && simPeriodsSaved > 0 ? (
                    <>
                      {language === 'en' ? 'Saves ' : 'Hemat bunga '}
                      <MoneyValue amount={simulation.interestSaved} currency={debt.currency} className="font-bold text-success font-mono" />
                      {language === 'en'
                        ? ` & finishes ${simPeriodsSaved} installments sooner`
                        : ` & lunas ${simPeriodsSaved} cicilan lebih cepat`}
                    </>
                  ) : simInterestSaved > 0 ? (
                    <>
                      {simSavedInterestParts[0]}
                      <MoneyValue amount={simulation.interestSaved} currency={debt.currency} className="font-bold text-success font-mono" />
                      {simSavedInterestParts[1] ?? ''}
                    </>
                  ) : simPeriodsSaved > 0 ? (
                    t.debts.simulatorSavedPeriods.replace('{months}', String(simPeriodsSaved))
                  ) : (
                    t.debts.simulatorNoEffect
                  )}
                  {simulation.payoffDateSimulated && (
                    <span className="block mt-0.5 font-semibold text-foreground">{formatDate(simulation.payoffDateSimulated, 'MMM yyyy', language)}</span>
                  )}
                </p>
              ) : (
                <p className="text-[11px] text-foreground-secondary">
                  <MoneyValue amount={basePayment} currency={debt.currency} className="font-bold font-mono" /> {t.debts.perPeriod}
                  {simulation.payoffDateOriginal && (
                    <span className="block mt-0.5 font-semibold text-foreground">{formatDate(simulation.payoffDateOriginal, 'MMM yyyy', language)}</span>
                  )}
                </p>
              )
            ) : (
              <p className="text-[11px] text-foreground-secondary">{t.debts.simulatorNoRate}</p>
            )}
          </div>
        )}

        {/* Actions */}
        {!isPaid ? (
          <div className="pt-2 border-t border-border">
            <Button
              onClick={() => openPayment(summary.nextDueAmount > 0 ? summary.nextDueAmount : undefined)}
              className="h-10 w-full rounded-xl gap-1.5 min-w-0 text-xs px-3 font-bold"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span className="truncate">{t.debts.recordPayment}</span>
            </Button>
          </div>
        ) : (
          <div className="pt-2 border-t border-border">
            <div className="rounded-xl celestial-success-chip px-3 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold">
              <span>{isWrittenOff ? t.debts.writtenOffStatus : t.debts.paidStatus}</span>
              <span className="font-mono font-bold text-foreground">
                <MoneyValue amount={summary.totalPaid} currency={debt.currency} />
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Schedule */}
      <section className="flex flex-col gap-2.5">
        <h2 className="text-sm font-bold text-foreground px-0.5">
          {t.debts.scheduleSectionTitle}
          <span className="ml-1.5 text-foreground-secondary font-semibold text-xs">({summary.installmentCount} {t.debts.periodsLabel})</span>
        </h2>
        {summary.installments.length === 0 ? (
          <p className="p-4 text-center glass-soft rounded-xl text-foreground-secondary text-xs">
            {t.debts.scheduleEmpty}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {summary.installments.map((inst) => {
              const st = installmentStatus(inst, todayNoon)
              const rem = st.remaining
              const due = inst.due_date ? inst.due_date.slice(0, 10) : null
              const days = due ? diffDateStrings(todayStr, due) : null
              const paidPortion = rem.totalDue > 0
                ? Math.min(100, Math.max(0, ((rem.paidTotal + rem.writtenOffTotal) / rem.totalDue) * 100))
                : 100
              return (
                <div key={inst.id ?? inst.sequence} className={cn('p-3 rounded-xl glass flex flex-col gap-2 min-w-0', st.state === 'settled' && 'opacity-70')}>
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-bold text-foreground min-w-0">
                      <span>#{inst.sequence}</span>
                      {due && <span className="text-foreground-secondary font-semibold font-mono">{formatDate(due, 'd MMM yyyy', language)}</span>}
                      {days !== null && st.state !== 'settled' && (
                        <span className={cn(
                          'font-semibold',
                          days < 0 ? 'text-destructive' : days === 0 ? 'text-warning' : 'text-foreground-secondary',
                        )}>
                          {days < 0
                            ? t.debts.overdueDays.replace('{days}', String(Math.abs(days)))
                            : days === 0
                              ? t.debts.dueToday
                              : t.debts.dueInDays.replace('{days}', String(days))}
                        </span>
                      )}
                    </span>
                    <span className={cn(
                      'shrink-0 text-[9px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-md border',
                      stateChipClass(st.state),
                    )}>
                      {stateLabel(st.state)}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tnum">
                    <div className="min-w-0">
                      <span className="block text-[9px] font-sans font-bold uppercase tracking-wide text-foreground-secondary break-words leading-tight">{t.debts.principalLabel}</span>
                      <MoneyValue amount={toNum(inst.principal_amount)} currency={debt.currency} className="break-words [overflow-wrap:anywhere] font-semibold" />
                    </div>
                    <div className="min-w-0">
                      <span className="block text-[9px] font-sans font-bold uppercase tracking-wide text-foreground-secondary break-words leading-tight">{t.debts.interestRemaining}</span>
                      <MoneyValue amount={toNum(inst.interest_amount)} currency={debt.currency} className="break-words [overflow-wrap:anywhere]" />
                    </div>
                    <div className="min-w-0 text-right">
                      <span className="block text-[9px] font-sans font-bold uppercase tracking-wide text-foreground-secondary break-words leading-tight">{t.debts.feeRemaining}</span>
                      <MoneyValue amount={toNum(inst.fee_amount)} currency={debt.currency} className="break-words [overflow-wrap:anywhere]" />
                    </div>
                  </div>

                  <div className="w-full celestial-bar-track h-1.5 rounded-full overflow-hidden" aria-hidden="true">
                    <div
                      className={cn('h-full transition-all', st.state === 'settled' ? 'celestial-bar-success' : st.state === 'overdue' ? 'celestial-bar-destructive' : isDebt ? 'celestial-bar-destructive opacity-70' : 'celestial-bar-success opacity-70')}
                      style={{ width: `${paidPortion}%` }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[11px] font-mono tnum">
                    <span className="flex flex-wrap items-center gap-x-1.5 text-foreground-secondary min-w-0">
                      <span className="font-sans font-semibold">{t.debts.paidPct.replace('{pct}', String(Math.round(paidPortion)))}</span>
                      <MoneyValue amount={rem.paidTotal} currency={debt.currency} className="font-semibold text-foreground break-words [overflow-wrap:anywhere]" />
                      <span aria-hidden="true">/</span>
                      <MoneyValue amount={rem.totalDue} currency={debt.currency} className="break-words [overflow-wrap:anywhere]" />
                    </span>
                    {rem.total > 0 && (
                      <span className="flex items-center gap-1.5 shrink-0 ml-auto">
                        <Button
                          size="sm"
                          onClick={() => openPayment(rem.total)}
                          className="h-8 px-2.5 text-[11px] whitespace-nowrap gap-1"
                        >
                          <Plus className="w-3.5 h-3.5 shrink-0" />
                          {t.debts.recordPayment}
                        </Button>
                        {inst.id && (
                          <button
                            type="button"
                            onClick={() => { setRescheduleTarget({ id: inst.id as string, sequence: inst.sequence, dueDate: due ?? '' }); setNewDueDate(due ?? ''); setRescheduleError(null) }}
                            className="h-8 w-8 shrink-0 rounded-lg glass-soft border border-border inline-flex items-center justify-center text-foreground-secondary hover:text-foreground cursor-pointer transition-colors"
                            title={t.debts.rescheduleBtn}
                            aria-label={t.debts.rescheduleBtn}
                          >
                            <Clock className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>


      {/* Edit Sheet */}
      <BottomSheet
        isOpen={isEditOpen}
        onClose={() => setIsEditOpen(false)}
        title={t.debts.editModalTitle}
        className="max-w-md"
      >
        <DebtForm
          initialData={debt}
          counterpartySuggestions={[debt.counterparty_name]}
          onSuccess={() => {
            setIsEditOpen(false)
            router.refresh()
          }}
        />
      </BottomSheet>

      {/* Payment Modal */}
      <DebtPaymentModal
        isOpen={isPaymentOpen}
        onClose={() => { setIsPaymentOpen(false); setPresetAmount(undefined) }}
        debt={debt}
        accounts={accounts}
        presetAmount={presetAmount}
        onSuccess={() => {
          setIsPaymentOpen(false)
          setPresetAmount(undefined)
          router.refresh()
        }}
      />

      {/* Write-off Modal */}
      <BottomSheet
        isOpen={isWriteOffOpen}
        onClose={() => setIsWriteOffOpen(false)}
        title={isDebt ? t.debts.writeOffTitleDebt : t.debts.writeOffTitleReceivable}
        className="max-w-md"
      >
        <form onSubmit={handleWriteOff} className="flex flex-col gap-4">
          <p className="text-sm text-foreground-secondary leading-relaxed">
            {isDebt ? t.debts.writeOffDescDebt : t.debts.writeOffDescReceivable}
          </p>
          <div className="p-3.5 rounded-xl glass-soft flex flex-col gap-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-foreground-secondary">
              {t.debts.totalRemaining}
            </span>
            <MoneyValue
              amount={summary.totalRemaining}
              currency={debt.currency}
              className="text-base font-bold font-mono tnum break-words [overflow-wrap:anywhere]"
            />
          </div>

          <Input
            label={t.debts.writeOffAmount}
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="0"
            value={writeOffAmount}
            onChange={(e) => setWriteOffAmount(e.target.value)}
            currency={debt.currency}
            required
            className="font-mono font-bold text-sm tnum"
          />

          {writeOffError && (
            <p className="text-xs font-semibold text-destructive">{writeOffError}</p>
          )}

          <div className="flex items-center gap-2 pt-2 border-t border-border">
            <Button type="button" variant="outline" onClick={() => setIsWriteOffOpen(false)} disabled={isWritingOff} className="flex-1">
              {t.common.cancel}
            </Button>
            <Button type="submit" isLoading={isWritingOff} className="flex-1">
              {t.common.save}
            </Button>
          </div>
        </form>
      </BottomSheet>

      {/* Reschedule Modal */}
      <BottomSheet
        isOpen={!!rescheduleTarget}
        onClose={() => setRescheduleTarget(null)}
        title={t.debts.rescheduleTitle}
        className="max-w-md"
      >
        <form onSubmit={handleReschedule} className="flex flex-col gap-4">
          {rescheduleTarget && (
            <div className="p-3.5 rounded-xl glass-soft flex flex-col gap-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-foreground-secondary">
                {t.debts.installmentOf
                  .replace('{n}', String(rescheduleTarget.sequence))
                  .replace('{m}', String(summary.installmentCount))}
              </span>
              {rescheduleTarget.dueDate && (
                <span className="text-sm font-semibold text-foreground font-mono">
                  {formatDate(rescheduleTarget.dueDate, 'd MMM yyyy', language)}
                </span>
              )}
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.debts.newDueDateLabel}
            </label>
            <DatePicker value={newDueDate} onChange={setNewDueDate} />
          </div>

          {rescheduleError && <p className="text-xs font-semibold text-destructive">{rescheduleError}</p>}

          <div className="flex items-center gap-2 pt-2 border-t border-border">
            <Button type="button" variant="outline" onClick={() => setRescheduleTarget(null)} disabled={isRescheduling} className="flex-1">
              {t.common.cancel}
            </Button>
            <Button type="submit" isLoading={isRescheduling} disabled={!newDueDate} className="flex-1">
              {t.debts.rescheduleBtn}
            </Button>
          </div>
        </form>
      </BottomSheet>

      {/* Delete Debt Confirm Dialog */}
      <ConfirmDialog
        isOpen={showDeleteDebtConfirm}
        onClose={() => setShowDeleteDebtConfirm(false)}
        onConfirm={handleDeleteDebt}
        title={t.debts.deleteConfirmTitle || 'Hapus Catatan Utang/Piutang'}
        message={deleteTransactions ? t.debts.deleteRollbackConfirmMsg : t.debts.deleteKeepConfirmMsg}
        isLoading={isDeletingDebt}
      />
    </div>
  )
}
