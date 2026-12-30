'use client'

import React, { useState, useMemo, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Account, Category } from '@/types/database'
import type { RecurringSuggestionTx } from '@/actions/transactions'
import { getCleanDescription } from '@/lib/utils/description'
import { clearFormDraft } from '@/lib/storage/form-draft'
import { convertAmountSafe, ForexRatesMap } from '@/lib/utils/currency'
import { DEFAULT_CURRENCY } from '@/lib/constants/currencies'
import { usePreferredCurrency } from '@/lib/storage/preferred-currency'
import { useLanguage } from '@/lib/i18n/language-context'
import { FxAsOfNote, MoneyValue, MoneyWithConversion } from '@/components/ui/money-display'
import { processRecurringPayment, toggleRecurringActive, deleteRecurringTransaction, updateRecurringTransaction, type RecurringListItem } from '@/actions/recurring'
import { RecurringFormModal } from '@/components/recurring/recurring-form-modal'
import { SegmentedSwitch } from '@/components/ui/segmented-switch'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DynamicIcon } from '@/components/ui/dynamic-icon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { EmptyState } from '@/components/ui/empty-state'
import { Mascot, type MascotMood } from '@/components/ui/mascot'
import { cn } from '@/lib/utils/cn'
import { addDays, addMonths, parseISO, differenceInCalendarDays, format } from 'date-fns'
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
  X,
} from 'lucide-react'

const DISMISSED_STORAGE_KEY = 'pocketly-recurring-suggestions-dismissed-v1'

function subscribeDismissedStorage(callback: () => void) {
  window.addEventListener('storage', callback)
  return () => window.removeEventListener('storage', callback)
}

function getDismissedSnapshot() {
  try {
    return localStorage.getItem(DISMISSED_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

function getDismissedServerSnapshot() {
  return ''
}

function parseDismissedSnapshot(raw: string): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed)
      ? parsed.filter((v) => typeof v === 'string')
      : []
  } catch {
    return []
  }
}

interface RecurringManagerProps {
  recurringTransactions: RecurringListItem[]
  transactions?: RecurringSuggestionTx[]
  accounts: Account[]
  categories: Category[]
  rates?: ForexRatesMap
  ratesAsOf?: string | null
}

type TabType = 'all' | 'expense' | 'income' | 'paused'

export function RecurringManager({
  recurringTransactions: recurringTransactionsProp,
  transactions = [],
  accounts: accountsProp,
  categories,
  rates,
  ratesAsOf,
}: RecurringManagerProps) {
  const router = useRouter()
  const { t, language } = useLanguage()
  const displayCurrency = usePreferredCurrency()
  const dateFnsLocale = language === 'id' ? idLocale : enUS

  const [activeTab, setActiveTab] = useState<TabType>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editingItem, setEditingItem] = useState<RecurringListItem | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [processingId, setProcessingId] = useState<string | null>(null)
  const [togglingId, setTogglingId] = useState<string | null>(null)
  const [togglingAutoId, setTogglingAutoId] = useState<string | null>(null)

  // Local copies so process/toggle/edit/delete can patch from action
  // results instead of waiting for a route refresh. Reset on fresh props.
  const [recurringState, setRecurringState] = useState(recurringTransactionsProp)
  const [prevRecurringProp, setPrevRecurringProp] = useState(recurringTransactionsProp)
  if (recurringTransactionsProp !== prevRecurringProp) {
    setPrevRecurringProp(recurringTransactionsProp)
    setRecurringState(recurringTransactionsProp)
  }
  const recurringTransactions = recurringState
  const [accountsState, setAccountsState] = useState(accountsProp)
  const [prevAccountsProp, setPrevAccountsProp] = useState(accountsProp)
  if (accountsProp !== prevAccountsProp) {
    setPrevAccountsProp(accountsProp)
    setAccountsState(accountsProp)
  }
  const accounts = accountsState
  const [suggestionPrefill, setSuggestionPrefill] =
    useState<Partial<RecurringListItem> | null>(null)
  // Dismissed detection suggestions persist per device (localStorage),
  // read via useSyncExternalStore so SSR/hydration stays consistent.
  const [dismissedOverride, setDismissedOverride] = useState<string[] | null>(null)
  const dismissedSnapshot = useSyncExternalStore(
    subscribeDismissedStorage,
    getDismissedSnapshot,
    getDismissedServerSnapshot,
  )
  const dismissedSuggestions =
    dismissedOverride ?? parseDismissedSnapshot(dismissedSnapshot)

  const today = new Date()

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

  // Detected recurring candidates from recent transaction history:
  // same cleaned description + account + currency, amounts within 10% of
  // their median, at weekly or monthly cadence, not already templated.
  const detectedSuggestions = useMemo(() => {
    const isSavingsTransferTx = (tx: RecurringSuggestionTx) => {
      const catName = (tx.category?.name || '').toLowerCase()
      const desc = tx.description || ''
      return (
        catName === 'savings' ||
        catName === 'tabungan' ||
        catName === 'alokasi tabungan' ||
        desc.includes('[Ref:goal-') ||
        desc.startsWith('Alokasi Tabungan:') ||
        desc.startsWith('Penarikan Tabungan:')
      )
    }
    const medianOf = (nums: number[]): number => {
      if (nums.length === 0) return 0
      const sorted = [...nums].sort((a, b) => a - b)
      const mid = Math.floor(sorted.length / 2)
      return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
    }

    type Group = {
      type: 'expense' | 'income'
      accountId: string
      currency: string
      normalizedDesc: string
      txs: RecurringSuggestionTx[]
    }
    const groups = new Map<string, Group>()
    transactions.forEach((tx) => {
      if (tx.type !== 'expense' && tx.type !== 'income') return
      // Split payments have no single source account to template against;
      // the suggestion feed may not include legs yet, so read defensively.
      if (
        (((tx as unknown as { payments?: unknown[] }).payments?.length ?? 0) > 1)
      )
        return
      if (isSavingsTransferTx(tx)) return
      const clean = getCleanDescription(tx.description) || tx.category?.name || ''
      const normalizedDesc = clean.trim().toLowerCase()
      if (normalizedDesc.length < 3) return
      const currency = tx.currency || tx.account?.currency || DEFAULT_CURRENCY
      const key = `${tx.type}|${tx.account_id}|${currency}|${normalizedDesc}`
      const group =
        groups.get(key) ||
        ({
          type: tx.type,
          accountId: tx.account_id,
          currency,
          normalizedDesc,
          txs: [],
        } as Group)
      group.txs.push(tx)
      groups.set(key, group)
    })

    const modeOf = (values: string[]): string | null => {
      const counts = new Map<string, number>()
      values.forEach((v) => counts.set(v, (counts.get(v) || 0) + 1))
      return (
        Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || null
      )
    }

    const results: {
      signature: string
      name: string
      type: 'expense' | 'income'
      amount: number
      currency: string
      accountId: string
      categoryId: string | null
      frequency: 'weekly' | 'monthly'
      occurrences: number
      lastDateKey: string
      firstDateKey: string
      nextDueDate: string
    }[] = []

    groups.forEach((group) => {
      const amounts = group.txs
        .map((tx) => Number(tx.amount) || 0)
        .filter((v) => v > 0)
      if (amounts.length < 3) return
      const median = medianOf(amounts)
      if (!(median > 0)) return

      const kept = group.txs.filter((tx) => {
        const amt = Number(tx.amount) || 0
        return amt > 0 && Math.abs(amt - median) <= median * 0.1
      })
      if (kept.length < 3) return

      const dates = kept
        .map((tx) => parseISO(tx.transaction_date))
        .filter((d) => !Number.isNaN(d.getTime()))
        .sort((a, b) => a.getTime() - b.getTime())
      if (dates.length < 3) return

      const intervals: number[] = []
      for (let i = 1; i < dates.length; i++) {
        intervals.push(differenceInCalendarDays(dates[i], dates[i - 1]))
      }
      const medInterval = medianOf(intervals)
      const frequency =
        medInterval >= 20 && medInterval <= 40
          ? ('monthly' as const)
          : medInterval >= 5 && medInterval <= 9
            ? ('weekly' as const)
            : null
      if (!frequency) return

      const alreadyTemplated = recurringTransactions.some((rec) => {
        if (rec.type !== group.type || rec.account_id !== group.accountId) return false
        if ((rec.currency || rec.account?.currency || DEFAULT_CURRENCY) !== group.currency) return false
        const existingName = (getCleanDescription(rec.name) || rec.name)
          .trim()
          .toLowerCase()
        return (
          existingName.length >= 3 &&
          (group.normalizedDesc === existingName ||
            group.normalizedDesc.includes(existingName) ||
            existingName.includes(group.normalizedDesc))
        )
      })
      if (alreadyTemplated) return

      const signature = `${group.type}|${group.accountId}|${group.currency}|${group.normalizedDesc}|${Math.round(median)}`
      if (dismissedSuggestions.includes(signature)) return

      const lastDate = dates[dates.length - 1]
      const nextDue =
        frequency === 'monthly' ? addMonths(lastDate, 1) : addDays(lastDate, 7)

      results.push({
        signature,
        name:
          modeOf(
            kept.map(
              (tx) =>
                getCleanDescription(tx.description) ||
                tx.category?.name ||
                group.normalizedDesc,
            ),
          ) || group.normalizedDesc,
        type: group.type,
        amount: Math.round(median * 100) / 100,
        currency: group.currency,
        accountId: group.accountId,
        categoryId: modeOf(
          kept.map((tx) => tx.category_id || '').filter(Boolean),
        ),
        frequency,
        occurrences: kept.length,
        lastDateKey: format(lastDate, 'yyyy-MM-dd'),
        firstDateKey: format(dates[0], 'yyyy-MM-dd'),
        nextDueDate: format(nextDue, 'yyyy-MM-dd'),
      })
    })

    results.sort(
      (a, b) =>
        b.occurrences - a.occurrences ||
        b.lastDateKey.localeCompare(a.lastDateKey),
    )
    return results.slice(0, 3)
  }, [transactions, recurringTransactions, dismissedSuggestions])

  const dismissSuggestion = (signature: string) => {
    const next = [...dismissedSuggestions, signature]
    setDismissedOverride(next)
    try {
      localStorage.setItem(DISMISSED_STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Storage unavailable — dismissal lasts for this session only.
    }
  }

  const createFromSuggestion = (
    s: (typeof detectedSuggestions)[number],
  ) => {
    clearFormDraft('recurring:new')
    setEditingItem(null)
    setSuggestionPrefill({
      name: s.name,
      type: s.type,
      amount: s.amount,
      account_id: s.accountId,
      category_id: s.categoryId || undefined,
      currency: s.currency,
      frequency: s.frequency,
      interval_count: 1,
      start_date: s.firstDateKey,
      next_due_date: s.nextDueDate,
      auto_process: false,
    } as Partial<RecurringListItem>)
    setModalOpen(true)
  }

  // Empty state copy differs per tab (and for search): a paused tab being
  // empty is good news, not an invitation to create a schedule.
  const recurringEmptyState: {
    icon: string
    title: string
    description: string
    action: boolean
    mascot: MascotMood
  } = searchQuery.trim()
    ? {
        icon: 'Search',
        title: t.recurring.emptySearchTitle,
        description: t.recurring.emptySearchDesc,
        action: false,
        mascot: 'search',
      }
    : activeTab === 'expense'
      ? {
          icon: 'TrendingDown',
          title: t.recurring.emptyExpenseTitle,
          description: t.recurring.emptyExpenseDesc,
          action: true,
          mascot: 'idle',
        }
      : activeTab === 'income'
        ? {
            icon: 'TrendingUp',
            title: t.recurring.emptyIncomeTitle,
            description: t.recurring.emptyIncomeDesc,
            action: true,
            mascot: 'sleepy',
          }
        : activeTab === 'paused'
          ? {
              icon: 'PauseCircle',
              title: t.recurring.emptyPausedTitle,
              description: t.recurring.emptyPausedDesc,
              action: false,
              mascot: 'proud',
            }
          : {
              icon: 'RefreshCw',
              title: t.recurring.emptyTitle,
              description: t.recurring.emptyDesc,
              action: true,
              mascot: 'idle',
            }

  // Handle Process / Pay Now Action — patches the schedule's next due
  // date (and the source account's balance) locally from the result.
  const handleProcess = async (item: RecurringListItem) => {
    setProcessingId(item.id)
    try {
      const res = await processRecurringPayment(item.id)
      if (res.error) {
        toast.error(res.error)
      } else {
        toast.success(t.recurring.processSuccess)
        window.dispatchEvent(new CustomEvent("pocky:react", { detail: { mood: "celebrate" } }))
        if ("nextDueDate" in res && res.nextDueDate) {
          const nextDueDate = res.nextDueDate
          const shouldDeactivate = "shouldDeactivate" in res ? res.shouldDeactivate : false
          setRecurringState((prev) =>
            prev.map((rec) =>
              rec.id === item.id
                ? { ...rec, next_due_date: nextDueDate, is_active: shouldDeactivate ? false : rec.is_active }
                : rec,
            ),
          )
          const amount = Number(item.amount) || 0
          if (item.account_id && amount > 0) {
            const delta = item.type === 'income' ? amount : -amount
            setAccountsState((prev) =>
              prev.map((acc) =>
                acc.id === item.account_id
                  ? { ...acc, current_balance: Number(acc.current_balance) + delta }
                  : acc,
              ),
            )
          }
        } else {
          router.refresh()
        }
      }
    } catch {
      toast.error(t.recurring.processFailed)
    } finally {
      setProcessingId(null)
    }
  }

  // Handle Toggle Active/Pause
  const handleToggleActive = async (item: RecurringListItem) => {
    setTogglingId(item.id)
    try {
      const res = await toggleRecurringActive(item.id, !item.is_active)
      if (res.error) {
        toast.error(res.error)
      } else {
        const nextActive = !item.is_active
        setRecurringState((prev) =>
          prev.map((rec) =>
            rec.id === item.id
              ? { ...rec, is_active: nextActive, auto_process: nextActive ? rec.auto_process : false }
              : rec,
          ),
        )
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
  const handleToggleAutoProcess = async (item: RecurringListItem) => {
    setTogglingAutoId(item.id)
    try {
      const nextValue = !item.auto_process
      const res = await updateRecurringTransaction(item.id, { autoProcess: nextValue })
      if (res.error) {
        toast.error(res.error)
      } else {
        setRecurringState((prev) =>
          prev.map((rec) => (rec.id === item.id ? { ...rec, auto_process: nextValue } : rec)),
        )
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
        setRecurringState((prev) => prev.filter((rec) => rec.id !== deletingId))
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
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
            {t.recurring.title}
          </h1>
          <p className="text-sm text-foreground-secondary mt-1">
            {t.recurring.subtitle}
          </p>
          {ratesAsOf && (
            <FxAsOfNote asOf={ratesAsOf} className="mt-1 block" />
          )}
        </div>

        <Button
          onClick={() => {
            setEditingItem(null)
            setModalOpen(true)
          }}
          size="sm"
          aria-label={t.recurring.addBtn}
          title={t.recurring.addBtn}
          className="h-11 gap-1.5 rounded-full px-4 text-sm font-bold !glass-soft shrink-0 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span className="hidden sm:inline">{t.recurring.addBtn}</span>
        </Button>
      </div>

      {/* Scorecard: 4 Metric Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        {/* Card 1: Monthly Outflow */}
        <div className="p-3 sm:p-3.5 rounded-xl glass-soft flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between gap-1 min-h-5.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary leading-tight">
              {t.recurring.monthlyCommitment}
            </span>
            <TrendingDown className="w-3.5 h-3.5 text-destructive shrink-0" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold font-mono text-destructive tracking-tight tnum">
              <MoneyValue compact amount={monthlyOutflow > 0 ? -monthlyOutflow : 0} currency={displayCurrency} />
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
        <div className="p-3 sm:p-3.5 rounded-xl glass-soft flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between gap-1 min-h-5.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary leading-tight">
              {t.recurring.monthlyIncome}
            </span>
            <TrendingUp className="w-3.5 h-3.5 text-success shrink-0" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold font-mono text-success tracking-tight tnum">
              <MoneyValue compact amount={monthlyInflow} currency={displayCurrency} showSign={monthlyInflow > 0} />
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
        <div className="p-3 sm:p-3.5 rounded-xl glass-soft flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between gap-1 min-h-5.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary leading-tight">
              {t.recurring.netCommitment}
            </span>
            <Scale className="w-3.5 h-3.5 text-foreground shrink-0" />
          </div>
          <div className="min-w-0">
            <h3
              className={cn(
                'text-sm sm:text-base font-bold font-mono tracking-tight tnum',
                netMonthly >= 0 ? 'text-success' : 'text-destructive'
              )}
            >
              <MoneyValue compact amount={netMonthly} currency={displayCurrency} showSign={netMonthly > 0} />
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
        <div className="p-3 sm:p-3.5 rounded-xl glass-soft flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between gap-1 min-h-5.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary leading-tight">
              {t.recurring.dueSoonBadge}
            </span>
            <Mascot
              mood={dueSoonCount > 0 ? 'alarm' : 'proud'}
              interactive={false}
              showTip={false}
              className="w-10 h-10 shrink-0"
            />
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
      {/* Detected recurring suggestions from recent transaction history */}
      {detectedSuggestions.length > 0 && (
        <div className="p-3 sm:p-4 rounded-xl glass-soft flex flex-col gap-2.5">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-warning shrink-0" />
            <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
              {t.recurring.suggestionsTitle}
            </h2>
          </div>
          {detectedSuggestions.map((s) => (
            <div
              key={s.signature}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg glass p-2.5"
            >
              <div className="min-w-0">
                <div className="text-xs font-bold text-foreground truncate">
                  {s.name}
                </div>
                <div className="text-[11px] text-foreground-secondary font-mono tnum">
                  {s.frequency === 'monthly'
                    ? t.recurring.frequencyMonthly
                    : t.recurring.frequencyWeekly}
                  {' • '}
                  {s.occurrences}× •{' '}
                  {format(parseISO(s.lastDateKey), 'd MMM yyyy', {
                    locale: dateFnsLocale,
                  })}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <MoneyValue
                  amount={s.amount}
                  currency={s.currency}
                  className="font-mono font-bold text-xs tnum mr-1"
                />
                <button
                  type="button"
                  onClick={() => dismissSuggestion(s.signature)}
                  aria-label={t.common.close}
                  title={t.common.close}
                  className="p-1.5 rounded-md glass-soft text-foreground-secondary hover:text-foreground cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => createFromSuggestion(s)}
                  className="px-2.5 py-1.5 rounded-lg glass text-[11px] font-bold cursor-pointer hover:glass-strong"
                >
                  {t.recurring.addBtn}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Filter Tabs & Search Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        {/* Segmented Tabs: 2x2 grid on mobile so the long ID/EN labels
            ("Pengeluaran & Tagihan", "Pemasukan Rutin") are never truncated;
            single row of 4 from sm up, as before. */}
        <SegmentedSwitch
          ariaLabel="Filter"
          layout="grid"
          gridColumnsClassName="grid-cols-2 sm:grid-cols-4"
          paddingPx={4}
          gapPx={4}
          containerClassName="glass-soft rounded-xl w-full sm:w-auto sm:min-w-[460px]"
          buttonClassName="px-2 sm:px-3 py-1.5 text-xs min-w-0 leading-tight whitespace-normal break-words"
          options={[
            {
              value: 'all',
              label: t.recurring.tabAll,
              ariaLabel: t.recurring.tabAll,
              title: t.recurring.tabAll,
            },
            {
              value: 'expense',
              label: t.recurring.tabExpenses,
              ariaLabel: t.recurring.tabExpenses,
              title: t.recurring.tabExpenses,
            },
            {
              value: 'income',
              label: t.recurring.tabIncome,
              ariaLabel: t.recurring.tabIncome,
              title: t.recurring.tabIncome,
            },
            {
              value: 'paused',
              label: t.recurring.tabPaused,
              ariaLabel: t.recurring.tabPaused,
              title: t.recurring.tabPaused,
            },
          ]}
          value={activeTab}
          onChange={(value) => setActiveTab(value as TabType)}
        />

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
          icon={recurringEmptyState.icon}
          title={recurringEmptyState.title}
          description={recurringEmptyState.description}
          mascot={recurringEmptyState.mascot}
          actionLabel={
            recurringEmptyState.action ? t.recurring.addBtn : undefined
          }
          onAction={
            recurringEmptyState.action
              ? () => {
                  setEditingItem(null)
                  setModalOpen(true)
                }
              : undefined
          }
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
                            ? 'celestial-success-chip border'
 : 'celestial-destructive-chip border'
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
                        <div className="flex items-center gap-1.5 text-[11px] text-foreground-secondary mt-0.5 min-w-0 flex-wrap">
                          <span className="truncate">{item.category?.name || t.common.custom}</span>
                          <span className="glass-soft max-w-[14rem] truncate rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary shrink-0">
                            {item.account?.name || 'Account'} ({item.currency})
                          </span>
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
                      className="p-1.5 rounded-lg text-foreground-secondary hover:text-destructive hover:bg-destructive/12 transition-colors cursor-pointer"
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
                        : '!glass-soft'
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
          setSuggestionPrefill(null)
        }}
        accounts={accounts}
        categories={categories}
        editItem={editingItem}
        initialData={!editingItem ? suggestionPrefill : null}
        onSuccess={(saved) => {
          toast.success(t.recurring.saveSuccess)
          if (saved) {
            const category = categories.find((c) => c.id === saved.category_id)
            const account = accounts.find((a) => a.id === saved.account_id)
            const item: RecurringListItem = {
              ...saved,
              category: category ? { name: category.name, icon: category.icon ?? null } : null,
              account: account ? { name: account.name, currency: account.currency } : null,
            }
            setRecurringState((prev) => {
              const exists = prev.some((r) => r.id === saved.id)
              const next = exists
                ? prev.map((r) => (r.id === saved.id ? item : r))
                : [...prev, item]
              return next.sort((a, b) => a.next_due_date.localeCompare(b.next_due_date))
            })
          } else {
            router.refresh()
          }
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
