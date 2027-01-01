'use client'

import React, { useState, useMemo } from 'react'
import { EnrichedTransaction } from '@/types/database'
import { formatCurrency } from '@/lib/utils/currency'
import { usePrivacyMode, maskCurrency } from '@/lib/storage/privacy-mode'
import { usePreferredCurrency } from '@/lib/storage/preferred-currency'
import { useLanguage } from '@/lib/i18n/language-context'
import { DynamicIcon } from '@/components/ui/dynamic-icon'
import { ViewportAnimation } from '@/components/ui/viewport-animation'
import { BarChart3, ArrowUpRight, ArrowDownRight } from 'lucide-react'
import { cn } from '@/lib/utils/cn'
import { SegmentedSwitch } from '@/components/ui/segmented-switch'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  startOfWeek,
  endOfWeek,
  startOfMonth,
  endOfMonth,
  subMonths,
  format,
} from 'date-fns'
import { useTimeZone } from '@/lib/timezone/timezone-context'
import { instantToDateStringInTimeZone, zonedTodayLocalNoon } from '@/lib/utils/date'

interface CashflowChartWidgetProps {
  transactions: EnrichedTransaction[]
}

type PeriodFilter = 'this_week' | 'this_month' | 'last_month'

// Celestial hues cycle across the category distribution bars.
const CATEGORY_BAR_COLORS = [
  'celestial-bar-primary',
  'celestial-bar-info',
  'celestial-bar-success',
  'celestial-bar-warning',
  'celestial-bar-destructive',
]

export function CashflowChartWidget({
  transactions,
}: CashflowChartWidgetProps) {
  const { t } = useLanguage()
  const isPrivate = usePrivacyMode()
  const preferredCurrency = usePreferredCurrency()
  const timeZone = useTimeZone()
  const [period, setPeriod] = useState<PeriodFilter>('this_month')
  const [activeTab, setActiveTab] = useState<'cashflow' | 'categories'>('cashflow')
  const [selectedCurrency, setSelectedCurrency] = useState<string | null>(null)

  // Filter transactions by selected period. Period boundaries come from the
  // effective today (zoned noon) and inclusion compares effective-TZ date
  // strings, so a tx near midnight lands on the same calendar day the
  // server-side ledger shows.
  const filteredTransactions = useMemo(() => {
    const effectiveToday = zonedTodayLocalNoon(timeZone)
    let start: Date
    let end: Date
    if (period === 'this_week') {
      start = startOfWeek(effectiveToday, { weekStartsOn: 1 })
      end = endOfWeek(effectiveToday, { weekStartsOn: 1 })
    } else if (period === 'this_month') {
      start = startOfMonth(effectiveToday)
      end = endOfMonth(effectiveToday)
    } else {
      const lastMonth = subMonths(effectiveToday, 1)
      start = startOfMonth(lastMonth)
      end = endOfMonth(lastMonth)
    }
    const startStr = format(start, 'yyyy-MM-dd')
    const endStr = format(end, 'yyyy-MM-dd')
    return transactions.filter((tx) => {
      const txDateStr = instantToDateStringInTimeZone(tx.transaction_date, timeZone)
      return txDateStr >= startStr && txDateStr <= endStr
    })
  }, [transactions, period, timeZone])

  // 8.7: historical aggregation must not use latest FX. Aggregate per currency.
  const { currencyTotals, categoryDistributionByCurrency, currencies } = useMemo(() => {
    const totalsMap = new Map<string, { income: number; expense: number; transactionCount: number }>()
    const catMap = new Map<string, { id: string; name: string; icon: string; countsByCurrency: Record<string, number>; amountsByCurrency: Record<string, number> }>()

    const isSavingsTransfer = (tx: { category?: { name?: string } | null; description?: string | null }) => {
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

    for (const tx of filteredTransactions) {
      if (isSavingsTransfer(tx)) continue
      if (tx.type !== 'income' && tx.type !== 'expense') continue
      const amt = Number(tx.amount) || 0
      const cur = tx.currency || 'IDR'
      const totals = totalsMap.get(cur) || { income: 0, expense: 0, transactionCount: 0 }
      if (tx.type === 'income') totals.income += amt
      else totals.expense += amt
      totals.transactionCount += 1
      totalsMap.set(cur, totals)

      if (tx.type === 'expense') {
        const catId = tx.category_id || 'other'
        const catName = tx.category?.name || 'Other'
        const catIcon = tx.category?.icon || 'Tag'
        const existing = catMap.get(catId) || { id: catId, name: catName, icon: catIcon, countsByCurrency: {}, amountsByCurrency: {} }
        existing.countsByCurrency[cur] = (existing.countsByCurrency[cur] || 0) + 1
        existing.amountsByCurrency[cur] = (existing.amountsByCurrency[cur] || 0) + amt
        catMap.set(catId, existing)
      }
    }

    const sortedCurrencies = Array.from(totalsMap.keys()).sort((a, b) => {
      if (a === preferredCurrency) return -1
      if (b === preferredCurrency) return 1
      return a.localeCompare(b)
    })

    const currencyTotals = sortedCurrencies.map((currency) => {
      const t0 = totalsMap.get(currency)!
      return {
        currency,
        income: t0.income,
        expense: t0.expense,
        net: t0.income - t0.expense,
        transactionCount: t0.transactionCount,
      }
    })

    const categoryDistributionByCurrency = Array.from(catMap.values())

    return { currencyTotals, categoryDistributionByCurrency, currencies: sortedCurrencies }
  }, [filteredTransactions, preferredCurrency])

  const activeCurrency =
    selectedCurrency && currencies.includes(selectedCurrency)
      ? selectedCurrency
      : currencies.includes(preferredCurrency)
        ? preferredCurrency
        : currencies[0] || preferredCurrency
  const activeTotals = currencyTotals.find((item) => item.currency === activeCurrency) || {
    currency: activeCurrency,
    income: 0,
    expense: 0,
    net: 0,
    transactionCount: 0,
  }
  const categoriesForCurrency = categoryDistributionByCurrency
    .filter((category) => (category.amountsByCurrency[activeCurrency] || 0) > 0)
    .sort((a, b) => {
      const amountDifference =
        (b.amountsByCurrency[activeCurrency] || 0) -
        (a.amountsByCurrency[activeCurrency] || 0)
      return (
        amountDifference ||
        (b.countsByCurrency[activeCurrency] || 0) -
          (a.countsByCurrency[activeCurrency] || 0)
      )
    })
  const chartMax = Math.max(activeTotals.income, activeTotals.expense, 1)
  const incomeWidth = Math.min(
    100,
    Math.max(2, (activeTotals.income / chartMax) * 100),
  )
  const expenseWidth = Math.min(
    100,
    Math.max(2, (activeTotals.expense / chartMax) * 100),
  )

  const periodOptions = [
    { id: 'this_week', label: t.dashboard.periodThisWeek },
    { id: 'this_month', label: t.dashboard.periodThisMonth },
    { id: 'last_month', label: t.dashboard.periodLastMonth },
  ]

  return (
    <div className="p-4 sm:p-5 rounded-xl glass flex flex-col gap-4">
      {/* Header with Period Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg glass-soft text-foreground flex items-center justify-center shrink-0">
            <BarChart3 className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
              {t.dashboard.cashflowAnalyticsTitle}
            </h2>
            <span className="text-[11px] text-foreground-secondary">
              {activeTotals.transactionCount} {t.dashboard.transactionsInPeriod}
            </span>
          </div>
        </div>

        {/* Period Chips (shared SegmentedSwitch, portfolio sliding-indicator pattern) */}
        <SegmentedSwitch
          ariaLabel="Period"
          layout="grid"
          paddingPx={4}
          gapPx={4}
          containerClassName="glass-soft rounded-xl w-full sm:w-[320px]"
          buttonClassName="px-2 py-1.5 min-w-0"
          options={periodOptions.map((p) => ({
            value: p.id,
            label: p.label,
            title: p.label,
          }))}
          value={period}
          onChange={(value) => setPeriod(value as PeriodFilter)}
        />
      </div>

      {currencies.length > 1 && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-foreground-secondary">
            {t.common.currency}
          </span>
          <Select value={activeCurrency} onValueChange={setSelectedCurrency}>
            <SelectTrigger
              aria-label={t.common.currency}
              className="w-28 py-2 text-xs sm:w-32"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {currencies.map((currency) => (
                <SelectItem key={currency} value={currency}>
                  {currency}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {/* Keep historical totals in their native currency; the selector scopes every view. */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3 font-mono tnum text-xs">
        {/* Income Card */}
        <div className="p-2.5 sm:p-3 rounded-lg glass flex flex-col gap-1 min-w-0 overflow-hidden">
          <span className="text-[10px] font-sans font-bold uppercase tracking-wider text-success flex items-center gap-1">
            <ArrowUpRight className="w-3 h-3 stroke-[2.5]" />
            {t.dashboard.inflow}
          </span>
          <div className="flex flex-col gap-0.5">
            <span className="text-xs sm:text-sm font-bold text-success truncate block">
              {maskCurrency(formatCurrency(activeTotals.income, activeCurrency), isPrivate)}
            </span>
          </div>
        </div>

        {/* Expense Card */}
        <div className="p-2.5 sm:p-3 rounded-lg glass flex flex-col gap-1 min-w-0 overflow-hidden">
          <span className="text-[10px] font-sans font-bold uppercase tracking-wider text-destructive flex items-center gap-1">
            <ArrowDownRight className="w-3 h-3 stroke-[2.5]" />
            {t.dashboard.outflow}
          </span>
          <div className="flex flex-col gap-0.5">
            <span className="text-xs sm:text-sm font-bold text-destructive truncate block">
              {maskCurrency(formatCurrency(activeTotals.expense, activeCurrency), isPrivate)}
            </span>
          </div>
        </div>

        {/* Net Delta Card */}
        <div className="col-span-2 sm:col-span-1 p-2.5 sm:p-3 rounded-lg glass flex flex-col gap-1 min-w-0 overflow-hidden">
          <span className="text-[10px] font-sans font-bold uppercase tracking-wider text-foreground-secondary">
            {t.dashboard.netSavings}
          </span>
          <div className="flex flex-col gap-0.5">
            <span
              className={cn('text-xs sm:text-sm font-bold truncate block', activeTotals.net >= 0 ? 'text-success' : 'text-destructive')}
            >
              {maskCurrency(`${activeTotals.net >= 0 ? '+' : ''}${formatCurrency(activeTotals.net, activeCurrency)}`, isPrivate)}
            </span>
          </div>
        </div>
      </div>

      {/* Sub-view Switcher Tabs */}
      <div className="flex items-center justify-between pt-1 border-t border-border">
        <SegmentedSwitch
          ariaLabel="View"
          layout="grid"
          paddingPx={2}
          gapPx={0}
          containerClassName="glass-soft rounded-lg w-full sm:w-auto"
          buttonClassName="px-3 py-1.5 text-xs whitespace-nowrap min-w-0"
          options={[
            {
              value: 'cashflow',
              label: t.dashboard.cashflowCompareTab,
              ariaLabel: t.dashboard.cashflowCompareTab,
              title: t.dashboard.cashflowCompareTab,
            },
            {
              value: 'categories',
              label: `${t.dashboard.categoryDistTab} (${categoriesForCurrency.length})`,
              ariaLabel: t.dashboard.categoryDistTab,
              title: t.dashboard.categoryDistTab,
            },
          ]}
          value={activeTab}
          onChange={(value) => setActiveTab(value as typeof activeTab)}
        />
      </div>

      {/* View 1: Comparative Cashflow Bars */}
      {activeTab === 'cashflow' && (
        <div className="flex flex-col gap-4">
          {!currencyTotals.length ? (
            <div className="py-6 text-center text-xs text-foreground-secondary">{t.dashboard.noExpenseInPeriod}</div>
          ) : (
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-xs font-mono gap-2">
                    <span className="font-sans font-medium text-foreground">{t.dashboard.totalIncome}</span>
                    <span className="font-bold text-success tnum truncate">{maskCurrency(formatCurrency(activeTotals.income, activeCurrency), isPrivate)}</span>
                  </div>
                  <div className="w-full celestial-bar-track h-3 rounded-full overflow-hidden">
                    <ViewportAnimation
                      className="h-full w-full"
                      resetKey={`${period}:${activeCurrency}:${activeTotals.income}:${activeTotals.expense}`}
                    >
                      {(isInViewport) => (
                        <div
                          className={cn('h-full celestial-bar-success rounded-full transition-[width] duration-700 ease-in-out', isInViewport && 'chart-bar-enter')}
                          style={{ width: `${incomeWidth}%` }}
                        />
                      )}
                    </ViewportAnimation>
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-xs font-mono gap-2">
                    <span className="font-sans font-medium text-foreground">{t.dashboard.totalExpense}</span>
                    <span className="font-bold text-destructive tnum truncate">{maskCurrency(formatCurrency(activeTotals.expense, activeCurrency), isPrivate)}</span>
                  </div>
                  <div className="w-full celestial-bar-track h-3 rounded-full overflow-hidden">
                    <ViewportAnimation
                      className="h-full w-full"
                      resetKey={`${period}:${activeCurrency}:${activeTotals.income}:${activeTotals.expense}`}
                    >
                      {(isInViewport) => (
                        <div
                          className={cn('h-full celestial-bar-destructive rounded-full transition-[width] duration-700 ease-in-out', isInViewport && 'chart-bar-enter')}
                          style={{ width: `${expenseWidth}%` }}
                        />
                      )}
                    </ViewportAnimation>
                  </div>
                </div>
              </div>
          )}
        </div>
      )}

      {/* View 2: Category Breakdown List & Bars */}
      {activeTab === 'categories' && (
        <div className="flex flex-col gap-2.5">
          {categoriesForCurrency.length === 0 ? (
            <div className="py-6 text-center text-xs text-foreground-secondary">
              {t.dashboard.noExpenseInPeriod}
            </div>
          ) : (
            categoriesForCurrency.map((cat, idx) => {
              const amount = cat.amountsByCurrency[activeCurrency] || 0
              const count = cat.countsByCurrency[activeCurrency] || 0
              const pct = activeTotals.expense > 0 ? (amount / activeTotals.expense) * 100 : 0

              return (
                <div key={cat.id} className="flex flex-col gap-1">
                  <div className="flex items-start justify-between text-xs gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="w-5 h-5 rounded glass-soft text-foreground flex items-center justify-center shrink-0">
                        <DynamicIcon name={cat.icon} className="w-3 h-3" />
                      </div>
                      <span className="font-medium text-foreground truncate">{cat.name}</span>
                      <span className="text-[10px] text-foreground-secondary font-mono">({count}x)</span>
                    </div>

                    <div className="flex shrink-0 flex-col items-end font-mono">
                      <span className="font-bold text-foreground tnum whitespace-nowrap text-right">
                        {maskCurrency(formatCurrency(amount, activeCurrency), isPrivate)}
                      </span>
                      <span className="text-[10px] text-foreground-secondary text-right tnum">
                        {isPrivate ? '••%' : `${pct.toFixed(0)}%`}
                      </span>
                    </div>
                  </div>

                  <div className="w-full celestial-bar-track h-1.5 rounded-full overflow-hidden">
                    <ViewportAnimation
                      className="h-full w-full"
                      resetKey={`${period}:${activeCurrency}:${cat.name}:${count}:${amount}`}
                    >
                      {(isInViewport) => (
                        <div
                          className={cn('h-full rounded-full transition-[width] duration-700 ease-in-out', isInViewport && 'chart-bar-enter', CATEGORY_BAR_COLORS[idx % CATEGORY_BAR_COLORS.length])}
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      )}
                    </ViewportAnimation>
                  </div>
                </div>
              )
            })
          )}
        </div>
      )}
    </div>
  )
}
