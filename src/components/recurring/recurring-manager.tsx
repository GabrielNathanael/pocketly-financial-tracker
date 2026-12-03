'use client'

import React, { useState, useMemo } from 'react'
import Link from 'next/link'
import { Account, Category, EnrichedRecurringTransaction } from '@/types/database'
import { convertAmountSafe, ForexRatesMap } from '@/lib/utils/currency'
import { DEFAULT_CURRENCY } from '@/lib/constants/currencies'
import { usePreferredCurrency } from '@/lib/storage/preferred-currency'
import { useLanguage } from '@/lib/i18n/language-context'
import { FxAsOfNote, MoneyValue, MoneyWithConversion } from '@/components/ui/money-display'
import { processRecurringPayment, toggleRecurringActive, deleteRecurringTransaction, updateRecurringTransaction } from '@/actions/recurring'
import { RecurringFormModal } from '@/components/recurring/recurring-form-modal'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DynamicIcon } from '@/components/ui/dynamic-icon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { EmptyState } from '@/components/ui/empty-state'
import { cn } from '@/lib/utils/cn'
import { parseISO, differenceInCalendarDays, format } from 'date-fns'
import { id as idLocale, enUS } from 'date-fns/locale'
import { toast } from 'sonner'
import {
  Plus,
  Search,
  Calendar,
  AlertCircle,
  AlertTriangle,
  Clock,
  CheckCircle2,
  PauseCircle,
  PlayCircle,
  Repeat,
  Edit2,
  Trash2,
  Flame,
  TrendingUp,
  TrendingDown,
  Scale,
  Sparkles,
  Loader2,
} from 'lucide-react'

interface RecurringManagerProps {
  recurringTransactions: EnrichedRecurringTransaction[]
  accounts: Account[]
  categories: Category[]
  rates?: ForexRatesMap
  ratesAsOf?: string | null
}

type TabType = 'all' | 'expense' | 'income' | 'paused'

export function RecurringManager({
  recurringTransactions,
  accounts,
  categories,
  rates,
  ratesAsOf,
}: RecurringManagerProps) {
  const { t, language } = useLanguage()
  const displayCurrency = usePreferredCurrency()
  const dateFnsLocale = language === 'id' ? idLocale : enUS

  const [activeTab, setActiveTab] = useState<TabType>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editingItem, setEditingItem] = useState<EnrichedRecurringTransaction | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [processingId, setProcessingId] = useState<string | null>(null)
  const [togglingId, setTogglingId] = useState<string | null>(null)
  const [togglingAutoId, setTogglingAutoId] = useState<string | null>(null)

  const today = new Date()
  const hasConversion =
    !!rates &&
    recurringTransactions.some(
      (item) => (item.currency || item.account?.currency || DEFAULT_CURRENCY) !== displayCurrency
    )

  // Calculate Monthly Normalized Recurring Commitment
  const { monthlyOutflow, monthlyInflow, netMonthly, dueSoonCount, hasMissingRate } = useMemo(() => {
    const now = new Date()
    let outSum = 0
    let inSum = 0
    let dueSoon = 0
    let hasMissingRate = false

    recurringTransactions.forEach((item) => {
      if (!item.is_active) return

      let monthlyMultiplier = 1
      if (item.frequency === 'daily') monthlyMultiplier = 30
      else if (item.frequency === 'weekly') monthlyMultiplier = 4.33
      else if (item.frequency === 'yearly') monthlyMultiplier = 1 / 12

      const sourceCurrency = item.currency || item.account?.currency || DEFAULT_CURRENCY
      const converted = convertAmountSafe(
        item.amount,
        sourceCurrency,
        displayCurrency,
        rates
      )

      if (converted === null) {
        hasMissingRate = true
      } else if (item.type === 'expense') {
        outSum += converted * monthlyMultiplier
      } else {
        inSum += converted * monthlyMultiplier
      }

      try {
        const dueDate = parseISO(item.next_due_date)
        const daysDiff = differenceInCalendarDays(dueDate, now)
        if (daysDiff <= 7) {
          dueSoon += 1
        }
      } catch {
        // ignore
      }
    })

    return {
      monthlyOutflow: outSum,
      monthlyInflow: inSum,
      netMonthly: inSum - outSum,
      dueSoonCount: dueSoon,
      hasMissingRate,
    }
  }, [recurringTransactions, displayCurrency, rates])

  // Filter items based on tab and search query
  const filteredItems = useMemo(() => {
    return recurringTransactions.filter((item) => {
      if (activeTab === 'paused') {
        if (item.is_active) return false
      } else if (activeTab === 'expense') {
        if (item.type !== 'expense' || !item.is_active) return false
      } else if (activeTab === 'income') {
        if (item.type !== 'income' || !item.is_active) return false
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase()
        const matchesName = item.name.toLowerCase().includes(q)
        const matchesCat = item.category?.name.toLowerCase().includes(q) || false
        const matchesAcc = item.account?.name.toLowerCase().includes(q) || false
        if (!matchesName && !matchesCat && !matchesAcc) return false
      }

      return true
    })
  }, [recurringTransactions, activeTab, searchQuery])

  // Handle Process / Pay Now Action
  const handleProcess = async (item: EnrichedRecurringTransaction) => {
    setProcessingId(item.id)
    try {
      const res = await processRecurringPayment(item.id)
      if (res.error) {
        toast.error(res.error)
      } else {
        toast.success(t.recurring.processSuccess)
      }
    } catch {
      toast.error(t.recurring.processFailed)
    } finally {
      setProcessingId(null)
    }
  }

  // Handle Toggle Active/Pause
  const handleToggleActive = async (item: EnrichedRecurringTransaction) => {
    setTogglingId(item.id)
    try {
      const res = await toggleRecurringActive(item.id, !item.is_active)
      if (res.error) {
        toast.error(res.error)
      } else {
        toast.success(
          !item.is_active
            ? t.recurring.scheduleResumed
            : t.recurring.schedulePaused
        )
      }
    } catch {
      toast.error('Error toggling status')
    } finally {
      setTogglingId(null)
    }
  }

  // Handle Auto-process toggle (cron will log the transaction automatically)
  const handleToggleAutoProcess = async (item: EnrichedRecurringTransaction) => {
    setTogglingAutoId(item.id)
    try {
      const nextValue = !item.auto_process
      const res = await updateRecurringTransaction(item.id, { autoProcess: nextValue })
      if (res.error) {
        toast.error(res.error)
      } else {
        toast.success(
          nextValue
            ? t.recurring.autoProcessEnabled
            : t.recurring.autoProcessDisabled
        )
      }
    } catch {
      toast.error(t.recurring.unexpectedError)
    } finally {
      setTogglingAutoId(null)
    }
  }

  // Handle Confirm Delete
  const handleConfirmDelete = async () => {
    if (!deletingId) return
    setIsDeleting(true)
    try {
      const res = await deleteRecurringTransaction(deletingId)
      if (res.error) {
        toast.error(res.error)
      } else {
        toast.success(t.recurring.deleteSuccess)
      }
    } catch {
      toast.error('Failed to delete schedule')
    } finally {
      setIsDeleting(false)
      setDeletingId(null)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-foreground">
            {t.recurring.title}
          </h1>
          <p className="text-xs text-foreground-secondary font-mono leading-relaxed mt-0.5">
            {t.recurring.subtitle}
          </p>
          {hasConversion && ratesAsOf && (
            <FxAsOfNote asOf={ratesAsOf} className="mt-1" />
          )}
        </div>

        <Button
          onClick={() => {
            setEditingItem(null)
            setModalOpen(true)
          }}
          size="sm"
          className="gap-1.5 cursor-pointer text-xs font-bold !gloss-strong self-start sm:self-auto shrink-0 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>{t.recurring.addBtn}</span>
        </Button>
      </div>

      {/* Scorecard: 4 Metric Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        {/* Card 1: Monthly Outflow */}
        <div className="p-3 sm:p-3.5 rounded-xl glass-strong flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between gap-1 min-h-5.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary leading-tight">
              {t.recurring.monthlyCommitment}
            </span>
            <TrendingDown className="w-3.5 h-3.5 text-destructive shrink-0" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold font-mono text-destructive tracking-tight tnum truncate">
              <MoneyValue amount={monthlyOutflow > 0 ? -monthlyOutflow : 0} currency={displayCurrency} />
            </h3>
            <span className="text-[10px] font-mono text-foreground-secondary mt-0.5 block truncate">
              /{t.recurring.perMonth}
            </span>
            {hasMissingRate && (
              <span className="text-[10px] text-foreground-secondary block">
                {language === 'en' ? 'Some rates unavailable' : 'Sebagian kurs tidak tersedia'}
              </span>
            )}
          </div>
        </div>

        {/* Card 2: Monthly Inflow */}
        <div className="p-3 sm:p-3.5 rounded-xl glass-strong flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between gap-1 min-h-5.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary leading-tight">
              {t.recurring.monthlyIncome}
            </span>
            <TrendingUp className="w-3.5 h-3.5 text-success shrink-0" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold font-mono text-success tracking-tight tnum truncate">
              <MoneyValue amount={monthlyInflow} currency={displayCurrency} showSign={monthlyInflow > 0} />
            </h3>
            <span className="text-[10px] font-mono text-foreground-secondary mt-0.5 block truncate">
              /{t.recurring.perMonth}
            </span>
            {hasMissingRate && (
              <span className="text-[10px] text-foreground-secondary block">
                {language === 'en' ? 'Some rates unavailable' : 'Sebagian kurs tidak tersedia'}
              </span>
            )}
          </div>
        </div>

        {/* Card 3: Net Cashflow */}
        <div className="p-3 sm:p-3.5 rounded-xl glass-strong flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between gap-1 min-h-5.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary leading-tight">
              {t.recurring.netCommitment}
            </span>
            <Scale className="w-3.5 h-3.5 text-foreground shrink-0" />
          </div>
          <div className="min-w-0">
            <h3
              className={cn(
                'text-sm sm:text-base font-bold font-mono tracking-tight tnum truncate',
                netMonthly >= 0 ? 'text-success' : 'text-destructive'
              )}
            >
              <MoneyValue amount={netMonthly} currency={displayCurrency} showSign={netMonthly > 0} />
            </h3>
            <span className="text-[10px] font-mono text-foreground-secondary mt-0.5 block truncate">
              {netMonthly >= 0
                ? t.recurring.surplusCash
                : t.recurring.deficitNote}
            </span>
            {hasMissingRate && (
              <span className="text-[10px] text-foreground-secondary block">
                {language === 'en' ? 'Some rates unavailable' : 'Sebagian kurs tidak tersedia'}
              </span>
            )}
          </div>
        </div>

        {/* Card 4: Due in 7 Days */}
        <div className="p-3 sm:p-3.5 rounded-xl glass-strong flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between gap-1 min-h-5.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary leading-tight">
              {t.recurring.dueSoonBadge}
            </span>
            <Flame className="w-3.5 h-3.5 text-warning shrink-0" />
          </div>
          <div>
            <div className="flex items-baseline gap-1">
              <span className="text-base sm:text-lg font-bold font-mono tracking-tight text-foreground">
                {dueSoonCount}
              </span>
              <span className="text-[11px] font-medium text-foreground-secondary">
                {t.recurring.itemsLabel}
              </span>
            </div>
            <div className="mt-0.5 flex items-center gap-1">
              {dueSoonCount > 0 ? (
                <span className="text-[10px] font-bold text-warning flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" />
                  <span>{t.recurring.actionRequired}</span>
                </span>
              ) : (
                <span className="text-[10px] font-bold text-success flex items-center gap-1">
                  <Sparkles className="w-3 h-3" />
                  <span>{t.recurring.allSettled}</span>
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
      {/* Filter Tabs & Search Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        {/* Segmented Tabs without truncation */}
        <div className="flex items-center gap-1 p-1 glass-soft rounded-xl overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('all')}
            className={cn(
              'px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer',
              activeTab === 'all'
                ? 'glass text-foreground'
                : 'text-foreground-secondary hover:text-foreground'
            )}
          >
            {t.recurring.tabAll}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('expense')}
            className={cn(
              'px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer',
              activeTab === 'expense'
                ? 'glass text-foreground'
                : 'text-foreground-secondary hover:text-foreground'
            )}
          >
            {t.recurring.tabExpenses}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('income')}
            className={cn(
              'px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer',
              activeTab === 'income'
                ? 'glass text-foreground'
                : 'text-foreground-secondary hover:text-foreground'
            )}
          >
            {t.recurring.tabIncome}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('paused')}
            className={cn(
              'px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer',
              activeTab === 'paused'
                ? 'glass text-foreground'
                : 'text-foreground-secondary hover:text-foreground'
            )}
          >
            {t.recurring.tabPaused}
          </button>
        </div>

        {/* Search Bar */}
        <div className="relative w-full sm:w-64">
          <Search className="z-10 w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-foreground-secondary pointer-events-none" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t.common.search}
            className="pl-8 text-xs h-9"
          />
        </div>
      </div>

      {/* Recurring Items List */}
      {filteredItems.length === 0 ? (
        <EmptyState
          icon="RefreshCw"
          title={t.recurring.emptyTitle}
          description={t.recurring.emptyDesc}
          actionLabel={t.recurring.addBtn}
          onAction={() => {
            setEditingItem(null)
            setModalOpen(true)
          }}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredItems.map((item) => {
            const isIncome = item.type === 'income'
            let daysUntil = 0
            try {
              daysUntil = differenceInCalendarDays(parseISO(item.next_due_date), today)
            } catch {
              // ignore
            }

            const isDueNow = daysUntil <= 0
            const isDueSoon = daysUntil > 0 && daysUntil <= 7

            return (
              <div
                key={item.id}
                className={cn(
                  'p-4 sm:p-5 rounded-2xl flex flex-col justify-between gap-4 transition-all',
                  !item.is_active
                    ? 'glass-soft'
                    : isDueNow
                      ? 'glass ring-1 ring-destructive/30'
                      : isDueSoon
                        ? 'glass ring-1 ring-warning/30'
                        : 'glass hover:ring-1 hover:ring-primary/30'
                )}
              >
                {/* Card Clickable Top & Middle Area */}
                <Link
                  href={`/recurring/${item.id}`}
                  className="cursor-pointer flex flex-col gap-4"
                >
                  {/* Card Top: Icon, Name, Category, Badges */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div
                        className={cn(
                          'w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border',
                          isIncome
                            ? 'bg-success-muted text-success border border-success/20'
                            : 'bg-destructive-muted text-destructive border border-destructive/20'
                        )}
                      >
                        <DynamicIcon
                          name={item.category?.icon || (isIncome ? 'TrendingUp' : 'Receipt')}
                          className="w-5 h-5"
                        />
                      </div>

                      <div className="flex flex-col min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-sm font-bold text-foreground truncate">
                            {item.name}
                          </span>
                          {!item.is_active && (
                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-md glass-soft text-foreground-secondary shrink-0">
                              {t.recurring.statusPaused}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] text-foreground-secondary truncate mt-0.5">
                          <span>{item.category?.name || t.common.custom}</span>
                          <span>•</span>
                          <span>{item.account?.name || 'Account'} ({item.currency})</span>
                        </div>
                      </div>
                    </div>

                    {/* Frequency Badge */}
                    <span className="text-[10px] font-bold font-mono px-2 py-0.5 rounded-md glass-soft text-foreground shrink-0">
                      {item.frequency === 'daily'
                        ? t.recurring.frequencyDaily
                        : item.frequency === 'weekly'
                          ? t.recurring.frequencyWeekly
                          : item.frequency === 'monthly'
                            ? t.recurring.frequencyMonthly
                            : t.recurring.frequencyYearly}
                    </span>
                  </div>

                  {/* Card Middle: Amount & Next Due Date */}
                  <div className="flex items-end justify-between gap-3 pt-2 border-t border-border">
                    <div className="min-w-0">
                      <span className="text-[10px] uppercase font-bold tracking-wider text-foreground-secondary block truncate">
                        {t.recurring.nextDue}
                      </span>
                      <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                        <Calendar className="w-3.5 h-3.5 text-foreground-secondary shrink-0" />
                        <span className="text-xs font-mono font-bold text-foreground truncate">
                          {format(parseISO(item.next_due_date), 'dd MMM yyyy', { locale: dateFnsLocale })}
                        </span>
                      </div>

                      {/* Countdown indicator */}
                      {item.is_active && (
                        <div className="mt-1">
                          {daysUntil < 0 ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-destructive">
                              <AlertCircle className="w-3 h-3 shrink-0" />
                              <span>{t.recurring.overdue.replace('{days}', String(Math.abs(daysUntil)))}</span>
                            </span>
                          ) : daysUntil === 0 ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-destructive animate-pulse">
                              <Flame className="w-3 h-3 shrink-0" />
                              <span>{t.recurring.dueToday}</span>
                            </span>
                          ) : daysUntil <= 7 ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-warning">
                              <Clock className="w-3 h-3 shrink-0" />
                              <span>{t.recurring.dueInDays.replace('{days}', String(daysUntil))}</span>
                            </span>
                          ) : null}
                        </div>
                      )}
                    </div>

                    <div className="text-right flex flex-col items-end min-w-0 shrink-0 max-w-[50%]">
                      <MoneyWithConversion
                        amount={isIncome ? item.amount : -item.amount}
                        currency={item.currency}
                        displayCurrency={displayCurrency}
                        rates={rates}
                        showSign={isIncome}
                        truncate
                        amountClassName={cn(
                          'text-base sm:text-lg font-mono font-bold tracking-tight tnum',
                          isIncome ? 'text-success' : 'text-foreground'
                        )}
                        approxClassName="text-[10px] font-mono tnum text-foreground-secondary"
                        className="items-end min-w-0"
                      />
                    </div>
                  </div>
                </Link>

                {/* Card Bottom Actions */}
                <div className="pt-2 border-t border-border flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {/* Toggle Active Button */}
                    <button
                      type="button"
                      disabled={togglingId === item.id}
                      onClick={() => handleToggleActive(item)}
                      className="p-1.5 rounded-lg text-foreground-secondary hover:text-foreground hover:glass-soft transition-colors cursor-pointer"
                      title={item.is_active ? t.recurring.pause : t.recurring.resume}
                    >
                      {togglingId === item.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : item.is_active ? (
                        <PauseCircle className="w-3.5 h-3.5" />
                      ) : (
                        <PlayCircle className="w-3.5 h-3.5 text-success" />
                      )}
                    </button>

                    {/* Auto-process Toggle Button */}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={!!item.auto_process}
                      aria-label={t.recurring.autoProcessLabel}
                      title={t.recurring.autoProcessLabel}
                      disabled={togglingAutoId === item.id}
                      onClick={() => handleToggleAutoProcess(item)}
                      className={cn(
                        'p-1.5 rounded-lg transition-colors cursor-pointer',
                        item.auto_process
                          ? 'text-primary glass-soft'
                          : 'text-foreground-secondary hover:text-foreground hover:glass-soft'
                      )}
                    >
                      {togglingAutoId === item.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Repeat className="w-3.5 h-3.5" />
                      )}
                    </button>

                    {/* Edit Button */}
                    <button
                      type="button"
                      onClick={() => {
                        setEditingItem(item)
                        setModalOpen(true)
                      }}
                      className="p-1.5 rounded-lg text-foreground-secondary hover:text-foreground hover:glass-soft transition-colors cursor-pointer"
                      title={t.common.edit}
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>

                    {/* Delete Button */}
                    <button
                      type="button"
                      onClick={() => setDeletingId(item.id)}
                      className="p-1.5 rounded-lg text-foreground-secondary hover:text-destructive hover:bg-destructive-muted transition-colors cursor-pointer"
                      title={t.common.delete}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Process / Log Now Action */}
                  <Button
                    size="sm"
                    disabled={processingId === item.id || !item.is_active}
                    onClick={() => handleProcess(item)}
                    className={cn(
                      'text-xs font-bold gap-1.5 cursor-pointer h-8 px-3.5 whitespace-nowrap shrink-0',
                      isDueNow
                        ? 'bg-destructive hover:bg-destructive-hover text-destructive-foreground'
                        : '!gloss-strong'
                    )}
                  >
                    {processingId === item.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    <span>{t.recurring.processNow}</span>
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Form Modal */}
      <RecurringFormModal
        isOpen={modalOpen}
        onClose={() => {
          setModalOpen(false)
          setEditingItem(null)
        }}
        accounts={accounts}
        categories={categories}
        editItem={editingItem}
        onSuccess={() => {
          toast.success(t.recurring.saveSuccess)
        }}
      />

      {/* Delete Confirmation Dialog */}
      <ConfirmDialog
        isOpen={Boolean(deletingId)}
        onClose={() => setDeletingId(null)}
        onConfirm={handleConfirmDelete}
        title={t.common.delete}
        message={t.recurring.deleteConfirm}
        isLoading={isDeleting}
        variant="danger"
      />
    </div>
  )
}
