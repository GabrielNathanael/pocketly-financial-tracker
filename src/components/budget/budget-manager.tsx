'use client'

import React, { useState, useMemo, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Budget, EnrichedBudget, Category } from '@/types/database'
import { BudgetCard } from '@/components/budget/budget-card'
import { BudgetProgressBar } from '@/components/budget/budget-progress-bar'
import { BudgetFormModal } from '@/components/budget/budget-form'
import { EmptyState } from '@/components/ui/empty-state'
import { Mascot } from '@/components/ui/mascot'
import { getCurrencyConfig, normalizeCurrencyCode } from '@/lib/constants/currencies'
import { getNextMonth, getPrevMonth, formatDate } from '@/lib/utils/date'
import { useLanguage } from '@/lib/i18n/language-context'
import { ChevronLeft, ChevronRight, Plus, Search, X, Loader2 } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { MoneyValue } from '@/components/ui/money-display'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

interface BudgetManagerProps {
  budgets: EnrichedBudget[]
  categories?: Category[]
  currentPeriod: string
}

type BudgetStatusFilter = 'all' | 'over' | 'warning' | 'healthy' | 'unset'
type BudgetCurrencyFilter = 'all' | (string & {})

export function BudgetManager({
  budgets: budgetsProp,
  categories = [],
  currentPeriod,
}: BudgetManagerProps) {
  const router = useRouter()
  const { t } = useLanguage()

  const [isPending, startTransition] = useTransition()
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [selectedBudget, setSelectedBudget] = useState<EnrichedBudget | null>(null)
  const [statusFilter, setStatusFilter] = useState<BudgetStatusFilter>('all')
  const [currencyFilter, setCurrencyFilter] = useState<BudgetCurrencyFilter>('all')
  const [search, setSearch] = useState('')

  // Local copy of the server list so a save can patch the affected card
  // from the action's returned row instead of a full route refresh.
  // Reset whenever fresh server props arrive (month navigation, refresh).
  const [budgetsState, setBudgetsState] = useState(budgetsProp)
  const [prevBudgetsProp, setPrevBudgetsProp] = useState(budgetsProp)
  if (budgetsProp !== prevBudgetsProp) {
    setPrevBudgetsProp(budgetsProp)
    setBudgetsState(budgetsProp)
  }
  const budgets = budgetsState

  // Derived effective currency filter: if the selected currency is absent
  // this period (e.g. after navigating months), fall back to "all" for
  // display and filtering without mutating state in an effect.
  const effectiveCurrencyFilter: BudgetCurrencyFilter =
    currencyFilter !== 'all' &&
    budgets.some((b) => (b.currency || 'IDR') === currencyFilter)
      ? currencyFilter
      : 'all'

  const handlePrevMonth = () => {
    const prev = getPrevMonth(currentPeriod)
    startTransition(() => {
      router.push(`/budget?period=${prev}`)
    })
  }

  const handleNextMonth = () => {
    const next = getNextMonth(currentPeriod)
    startTransition(() => {
      router.push(`/budget?period=${next}`)
    })
  }

  const handleEdit = (b: EnrichedBudget) => {
    setSelectedBudget(b)
    setIsModalOpen(true)
  }

  const handleAddNew = () => {
    setSelectedBudget(null)
    setIsModalOpen(true)
  }

  // Patch the saved budget into local state from the action's returned
  // row (actual_spent is preserved from the entry it replaces/upgrades).
  // Falls back to a route refresh for deletes and for currency changes
  // whose new-currency actuals cannot be derived locally.
  const handleBudgetSaved = (saved?: Budget | null) => {
    if (!saved) {
      router.refresh()
      return
    }
    const savedCurrency = normalizeCurrencyCode(saved.currency)
    const editedExisting =
      selectedBudget &&
      !selectedBudget.id.startsWith('virtual-') &&
      !selectedBudget.id.startsWith('carried-')
        ? budgetsState.find((b) => b.id === saved.id)
        : undefined
    const isCurrencyChange =
      !!editedExisting && normalizeCurrencyCode(editedExisting.currency) !== savedCurrency
    const targetEntry = budgetsState.find(
      (b) =>
        b.category_id === saved.category_id &&
        normalizeCurrencyCode(b.currency) === savedCurrency,
    )
    if (isCurrencyChange && !targetEntry) {
      router.refresh()
      return
    }
    const actualSource =
      (editedExisting && !isCurrencyChange ? editedExisting : undefined) ?? targetEntry
    const category = categories.find((c) => c.id === saved.category_id)
    const patched: EnrichedBudget = {
      id: saved.id,
      user_id: saved.user_id,
      category_id: saved.category_id,
      amount: Number(saved.amount) || 0,
      currency: saved.currency,
      period_start_date: saved.period_start_date,
      created_at: saved.created_at || new Date().toISOString(),
      category: actualSource?.category ?? category,
      actual_spent: actualSource?.actual_spent ?? 0,
    }
    const removeIds = new Set(
      [patched.id, actualSource?.id, editedExisting?.id].filter(
        (id): id is string => !!id,
      ),
    )
    setBudgetsState((current) => {
      const next = [...current.filter((b) => !removeIds.has(b.id)), patched]
      // Mirror the server sort: active budgets first, then category name.
      return next.sort((a, b) => {
        if ((a.amount || 0) > 0 && (b.amount || 0) <= 0) return -1
        if ((b.amount || 0) > 0 && (a.amount || 0) <= 0) return 1
        return (a.category?.name || '').localeCompare(b.category?.name || '')
      })
    })
  }

  // Filtered Budgets
  const filteredBudgets = useMemo(() => {
    return budgets.filter((b) => {
      // 1. Currency filter
      if (effectiveCurrencyFilter !== 'all' && (b.currency || 'IDR') !== effectiveCurrencyFilter) return false

      // 2. Status filter
      const spent = b.actual_spent || 0
      const limit = b.amount || 0
      const isUnset = limit <= 0
      const isOver = limit > 0 && spent > limit
      const isWarning = limit > 0 && !isOver && (spent / limit) >= 0.8
      const isHealthy = limit > 0 && (spent / limit) < 0.8

      if (statusFilter === 'over' && !isOver) return false
      if (statusFilter === 'warning' && !isWarning) return false
      if (statusFilter === 'healthy' && !isHealthy) return false
      if (statusFilter === 'unset' && !isUnset) return false

      // 3. Search query
      if (search.trim()) {
        const q = search.toLowerCase()
        const matchCat = (b.category?.name || '').toLowerCase().includes(q)
        return matchCat
      }

      return true
    })
  }, [budgets, effectiveCurrencyFilter, statusFilter, search])

  // Per-currency period totals over budgets that have a limit set.
  // Amounts are never summed across currencies.
  const periodTotals = useMemo(() => {
    const map = new Map<string, { limit: number; spent: number }>()
    budgets.forEach((b) => {
      const cur = b.currency || 'IDR'
      if (effectiveCurrencyFilter !== 'all' && cur !== effectiveCurrencyFilter) return
      if ((b.amount || 0) <= 0) return
      const entry = map.get(cur) || { limit: 0, spent: 0 }
      entry.limit += b.amount || 0
      entry.spent += b.actual_spent || 0
      map.set(cur, entry)
    })
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([currency, v]) => ({
        currency,
        limit: v.limit,
        spent: v.spent,
        remaining: v.limit - v.spent,
        pct: v.limit > 0 ? (v.spent / v.limit) * 100 : 0,
      }))
  }, [budgets, effectiveCurrencyFilter])

  const hasActiveFilters = statusFilter !== 'all' || effectiveCurrencyFilter !== 'all' || search !== ''

  const handleResetFilters = () => {
    setStatusFilter('all')
    setCurrencyFilter('all')
    setSearch('')
  }

  const statusOptions: Array<{ label: string; value: BudgetStatusFilter }> = [
    { label: t.budgets.filterAllStatus, value: 'all' },
    { label: t.budgets.filterOverBudget, value: 'over' },
    { label: t.budgets.filterWarning, value: 'warning' },
    { label: t.budgets.filterHealthy, value: 'healthy' },
    { label: t.budgets.filterUnset, value: 'unset' },
  ]

  const statusCounts = useMemo(() => {
    const counts: Record<BudgetStatusFilter, number> = {
      all: 0,
      over: 0,
      warning: 0,
      healthy: 0,
      unset: 0,
    }
    budgets.forEach((b) => {
      if (effectiveCurrencyFilter !== 'all' && (b.currency || 'IDR') !== effectiveCurrencyFilter) return
      counts.all++
      const spent = b.actual_spent || 0
      const limit = b.amount || 0
      if (limit <= 0) counts.unset++
      else if (spent > limit) counts.over++
      else if (spent / limit >= 0.8) counts.warning++
      else counts.healthy++
    })
    return counts
  }, [budgets, effectiveCurrencyFilter])

  // Currency filter options: ONLY currencies actually present in this period's budgets.
  const currencyOptions: Array<{ label: string; value: BudgetCurrencyFilter }> = useMemo(() => {
    const present = [...new Set(budgets.map((b) => b.currency || 'IDR'))]
    const priority = ['IDR', 'USD', 'SGD']
    present.sort((a, b) => {
      const pa = priority.indexOf(a)
      const pb = priority.indexOf(b)
      if (pa !== -1 || pb !== -1) return (pa === -1 ? 99 : pa) - (pb === -1 ? 99 : pb)
      return a.localeCompare(b)
    })
    return [
      { label: t.budgets.filterAllCurrencies, value: 'all' as BudgetCurrencyFilter },
      ...present.map((code) => ({
        label: `${code} - ${getCurrencyConfig(code).name}`,
        value: code as BudgetCurrencyFilter,
      })),
    ]
  }, [budgets, t.budgets.filterAllCurrencies])

  return (
    <div className="flex flex-col gap-4">
      {/* Dynamic Bilingual Header */}
      <div className="min-w-0">
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
          {t.nav.budget}
        </h1>
        <p className="text-sm text-foreground-secondary mt-1">
          {t.budgets.subtitle}
        </p>
      </div>

      {/* Month Navigator Header & Add Budget Button */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center justify-between p-2 sm:p-2.5 rounded-xl glass-soft flex-1">
          <button
            onClick={handlePrevMonth}
            disabled={isPending}
            className="p-1.5 rounded-md text-foreground-secondary hover:text-foreground hover:glass-soft transition-colors cursor-pointer disabled:opacity-50"
            title="Bulan Sebelumnya"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <div className="flex flex-col items-center">
            <div className="flex items-center gap-1.5">
              <span className="text-xs sm:text-sm font-bold text-foreground">
                {formatDate(currentPeriod, 'MMMM yyyy')}
              </span>
              {isPending && <Loader2 className="w-3.5 h-3.5 text-info animate-spin" />}
            </div>
          </div>

          <button
            onClick={handleNextMonth}
            disabled={isPending}
            className="p-1.5 rounded-md text-foreground-secondary hover:text-foreground hover:glass-soft transition-colors cursor-pointer disabled:opacity-50"
            title="Bulan Berikutnya"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {categories.length > 0 && (
          <button
            type="button"
            onClick={handleAddNew}
            className="h-10 px-4 rounded-xl glass-soft hover:opacity-90 text-xs font-bold transition-all active:scale-95 inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-xs shrink-0"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>{t.budgets.modalTitle}</span>
          </button>
        )}
      </div>

      {/* Period Summary (per currency, budgets with a limit only) */}
      {periodTotals.length > 0 && (
        <div className="p-3 sm:p-4 rounded-xl glass-soft flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.budgets.periodSummary}
            </h2>
            <Mascot
              mood={periodTotals.some((row) => row.remaining < 0) ? 'worried' : 'trophy'}
              interactive={false}
              showTip={false}
              className="w-10 h-10 shrink-0"
            />
          </div>
          {periodTotals.map((row, index) => (
            <div
              key={row.currency}
              className={`flex min-w-0 flex-col gap-1.5 ${
                index > 0 ? 'border-t border-border/60 pt-2.5' : ''
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <span className="shrink-0 rounded glass-soft px-2 py-0.5 font-mono text-[10px] font-bold text-foreground">
                  {row.currency}
                </span>
                <span className="min-w-0 truncate text-[11px] font-mono text-foreground-secondary">
                  {row.pct.toFixed(0)}% {t.budgets.consumed}
                </span>
              </div>
              <BudgetProgressBar spent={row.spent} budget={row.limit} />
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[11px] font-mono tnum sm:text-xs">
                <span className="min-w-0 leading-snug text-foreground-secondary break-words [overflow-wrap:anywhere]">
                  <MoneyValue
                    amount={row.spent}
                    currency={row.currency}
                    className="font-bold text-foreground break-words [overflow-wrap:anywhere]"
                  />{' '}
                  /{' '}
                  <MoneyValue
                    amount={row.limit}
                    currency={row.currency}
                    className="break-words [overflow-wrap:anywhere]"
                  />
                </span>
                <span
                  className={`ml-auto min-w-0 text-right font-bold break-words [overflow-wrap:anywhere] ${
                    row.remaining >= 0 ? 'text-success' : 'text-destructive'
                  }`}
                >
                  {row.remaining >= 0 ? t.common.remaining : t.common.deficit}{' '}
                  <MoneyValue
                    amount={Math.abs(row.remaining)}
                    currency={row.currency}
                    className="break-words [overflow-wrap:anywhere]"
                  />
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="p-3 sm:p-4 rounded-xl glass-soft flex flex-col gap-2.5">
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="z-10 w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-foreground-secondary pointer-events-none" />
            <input
              type="text"
              placeholder={t.budgets.searchPlaceholder}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="glass-soft w-full pl-8.5 pr-3 py-1.5 sm:py-2 text-xs rounded-lg text-foreground placeholder:text-foreground-secondary focus:outline-none focus:border-foreground transition-colors"
            />
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="text-xs text-destructive hover:underline flex items-center gap-1 cursor-pointer font-semibold shrink-0"
            >
              <X className="w-3.5 h-3.5" />
              <span>{t.budgets.reset}</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2 pt-1 border-t border-border sm:flex sm:items-center sm:justify-between">
          {/* Status Filter — dropdown like the Aging select in Debts */}
          <Select
            value={statusFilter}
            onValueChange={(val) => setStatusFilter(val as BudgetStatusFilter)}
          >
            <SelectTrigger className="h-9 sm:h-8 w-full sm:w-44 text-[11px]" aria-label={t.budgets.filterAllStatus}>
              <SelectValue placeholder={t.budgets.filterAllStatus} />
            </SelectTrigger>
            <SelectContent>
              {statusOptions.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label} ({statusCounts[item.value]})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Currency Filter — icon Select kayak di list Transaksi */}
          <Select
            value={effectiveCurrencyFilter}
            onValueChange={(val) => setCurrencyFilter(val as BudgetCurrencyFilter)}
          >
            <SelectTrigger className="h-9 sm:h-8 w-full sm:w-auto sm:min-w-28 sm:max-w-44 text-[11px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {currencyOptions.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Grid of category cards or Skeleton Loader during isPending */}
      {isPending ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 animate-in fade-in-50 duration-200">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="p-4 rounded-xl glass flex flex-col gap-3"
            >
              <div className="flex items-center justify-between gap-3 min-w-0">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <Skeleton className="w-8 h-8 rounded-lg glass-soft shrink-0" />
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Skeleton className="h-3.5 w-24 rounded-md glass-soft" />
                      <Skeleton className="h-4 w-10 rounded glass-soft shrink-0" />
                    </div>
                    <Skeleton className="h-2.5 w-20 rounded-md glass-soft" />
                  </div>
                </div>
                <Skeleton className="h-7 w-14 rounded-md glass-soft shrink-0" />
              </div>
              <Skeleton className="h-1.5 w-full rounded-full glass-soft" />
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-2 text-xs pt-0.5">
                <div className="flex flex-col gap-1 min-w-0">
                  <Skeleton className="h-2.5 w-10 rounded glass-soft" />
                  <Skeleton className="h-4 w-16 rounded-md glass-soft" />
                </div>
                <div className="flex flex-col items-end sm:items-center gap-1 min-w-0">
                  <Skeleton className="h-2.5 w-8 rounded glass-soft" />
                  <Skeleton className="h-4 w-14 rounded-md glass-soft" />
                </div>
                <div className="col-span-2 sm:col-span-1 flex flex-col items-start sm:items-end gap-1 min-w-0">
                  <Skeleton className="h-2.5 w-12 rounded glass-soft" />
                  <Skeleton className="h-4 w-16 rounded-md glass-soft" />
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : filteredBudgets.length === 0 ? (
        budgets.length === 0 ? (
          <EmptyState
            icon="PieChart"
            title={t.budgets.firstRunTitle}
            description={t.budgets.firstRunDesc}
            actionLabel={categories.length > 0 ? t.budgets.modalTitle : undefined}
            onAction={categories.length > 0 ? handleAddNew : undefined}
            mascot="search"
          />
        ) : (
          <EmptyState
            icon="PieChart"
            title={t.budgets.emptyNoMatchTitle}
            description={t.budgets.emptyNoMatchDesc}
            mascot="search"
          />
        )
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {filteredBudgets.map((b) => (
            <BudgetCard key={b.id} budget={b} onEditClick={() => handleEdit(b)} />
          ))}
        </div>
      )}

      {/* Add / Edit Budget Modal */}
      <BudgetFormModal
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false)
          setSelectedBudget(null)
        }}
        budget={selectedBudget}
        categories={categories}
        periodStartDate={currentPeriod}
        onSuccess={handleBudgetSaved}
      />
    </div>
  )
}
