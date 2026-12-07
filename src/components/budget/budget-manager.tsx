'use client'

import React, { useState, useMemo, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { EnrichedBudget, Category } from '@/types/database'
import { BudgetCard } from '@/components/budget/budget-card'
import { BudgetFormModal } from '@/components/budget/budget-form'
import { EmptyState } from '@/components/ui/empty-state'
import { getCurrencyOptions } from '@/lib/constants/currencies'
import { getNextMonth, getPrevMonth, formatDate } from '@/lib/utils/date'
import { useLanguage } from '@/lib/i18n/language-context'
import { ChevronLeft, ChevronRight, Plus, Search, X, Loader2 } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { MoneyValue } from '@/components/ui/money-display'
import { cn } from '@/lib/utils/cn'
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
  budgets,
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

  // Filtered Budgets
  const filteredBudgets = useMemo(() => {
    return budgets.filter((b) => {
      // 1. Currency filter
      if (currencyFilter !== 'all' && (b.currency || 'IDR') !== currencyFilter) return false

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
  }, [budgets, currencyFilter, statusFilter, search])

  // Per-currency period totals over budgets that have a limit set.
  // Amounts are never summed across currencies.
  const periodTotals = useMemo(() => {
    const map = new Map<string, { limit: number; spent: number }>()
    budgets.forEach((b) => {
      const cur = b.currency || 'IDR'
      if (currencyFilter !== 'all' && cur !== currencyFilter) return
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
  }, [budgets, currencyFilter])

  const hasActiveFilters = statusFilter !== 'all' || currencyFilter !== 'all' || search !== ''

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

  const currencyOptions: Array<{ label: string; value: BudgetCurrencyFilter }> = useMemo(() => {
    const derived = getCurrencyOptions(budgets.map((b) => b.currency))
    return [
      { label: t.budgets.filterAllCurrencies, value: 'all' },
      ...derived.map((c) => ({ label: c.label, value: c.code })),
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
            className="h-10 px-4 rounded-xl gloss-strong hover:opacity-90 text-xs font-bold transition-all active:scale-95 inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-xs shrink-0"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>{t.budgets.modalTitle}</span>
          </button>
        )}
      </div>

      {/* Period Summary (per currency, budgets with a limit only) */}
      {periodTotals.length > 0 && (
        <div className="p-3 sm:p-4 rounded-xl glass-soft flex flex-col gap-1.5">
          <h2 className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.budgets.periodSummary}
          </h2>
          {periodTotals.map((row) => (
            <div
              key={row.currency}
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs font-mono tnum"
            >
              <span className="font-bold text-foreground">{row.currency}</span>
              <span className="text-foreground-secondary">
                <MoneyValue amount={row.spent} currency={row.currency} /> /{' '}
                <MoneyValue amount={row.limit} currency={row.currency} /> ({row.pct.toFixed(0)}%)
              </span>
              <span
                className={
                  row.remaining >= 0
                    ? 'text-success font-bold'
                    : 'text-destructive font-bold'
                }
              >
                {row.remaining >= 0 ? t.common.remaining : t.common.deficit}{' '}
                <MoneyValue amount={Math.abs(row.remaining)} currency={row.currency} />
              </span>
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

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 border-t border-border">
          {/* Status Filter Chips */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
            {statusOptions.map((item) => (
              <button
                key={item.value}
                type="button"
                onClick={() => setStatusFilter(item.value)}
                className={cn(
                  'px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors shrink-0 whitespace-nowrap cursor-pointer border',
                  statusFilter === item.value
                    ? 'gloss-strong border border-primary/20 shadow-2xs'
                    : 'glass-soft text-foreground-secondary'
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* Currency Filter — icon Select kayak di list Transaksi */}
          <Select
            value={currencyFilter}
            onValueChange={(val) => setCurrencyFilter(val as BudgetCurrencyFilter)}
          >
            <SelectTrigger className="h-8 w-auto min-w-28 max-w-44 shrink-0 text-[11px]">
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
                  <Skeleton className="w-8 h-8 rounded-lg glass-strong shrink-0" />
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Skeleton className="h-3.5 w-24 rounded-md glass-strong" />
                      <Skeleton className="h-4 w-10 rounded glass-strong shrink-0" />
                    </div>
                    <Skeleton className="h-2.5 w-20 rounded-md glass-strong" />
                  </div>
                </div>
                <Skeleton className="h-6 w-14 rounded-md glass-strong shrink-0" />
              </div>
              <Skeleton className="h-1.5 w-full rounded-full glass-strong" />
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-2 text-xs pt-0.5">
                <div className="flex flex-col gap-1 min-w-0">
                  <Skeleton className="h-2.5 w-10 rounded glass-strong" />
                  <Skeleton className="h-3 w-16 rounded-md glass-strong" />
                </div>
                <div className="flex flex-col items-end sm:items-center gap-1 min-w-0">
                  <Skeleton className="h-2.5 w-8 rounded glass-strong" />
                  <Skeleton className="h-3 w-14 rounded-md glass-strong" />
                </div>
                <div className="col-span-2 sm:col-span-1 flex flex-col items-start sm:items-end gap-1 min-w-0">
                  <Skeleton className="h-2.5 w-12 rounded glass-strong" />
                  <Skeleton className="h-3 w-16 rounded-md glass-strong" />
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : filteredBudgets.length === 0 ? (
        <EmptyState
          icon="PieChart"
          title={t.budgets.emptyNoMatchTitle}
          description={t.budgets.emptyNoMatchDesc}
        />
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
        onSuccess={() => router.refresh()}
      />
    </div>
  )
}
