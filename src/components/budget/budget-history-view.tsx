'use client'

import React, { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Category, EnrichedBudget } from '@/types/database'
import { CategoryHistoryItem } from '@/actions/budgets'
import { DynamicIcon } from '@/components/ui/dynamic-icon'
import { BudgetProgressBar } from '@/components/budget/budget-progress-bar'
import { BudgetFormModal } from '@/components/budget/budget-form'
import { MoneyValue } from '@/components/ui/money-display'
import { DEFAULT_CURRENCY } from '@/lib/constants/currencies'
import { useLanguage } from '@/lib/i18n/language-context'
import { ArrowLeft, AlertTriangle, ArrowRight, Pencil } from 'lucide-react'

interface BudgetHistoryViewProps {
  category: Category
  currency?: string
  history: CategoryHistoryItem[]
}

export function BudgetHistoryView({ category, currency = DEFAULT_CURRENCY, history }: BudgetHistoryViewProps) {
  const { t } = useLanguage()
  const router = useRouter()
  const [isEditOpen, setIsEditOpen] = useState(false)

  const current = history[0]
  const currentLimit = current?.budgetAmount ?? 0
  const currentSpent = current?.actualSpent ?? 0
  const currentRemaining = currentLimit - currentSpent
  const isOver = currentLimit > 0 && currentSpent > currentLimit

  const budgetForEdit: EnrichedBudget = {
    id: current?.budgetId || `virtual-${category.id}-${currency}`,
    user_id: category.user_id,
    category_id: category.id,
    amount: currentLimit,
    currency,
    period_start_date: current?.periodStart || '',
    created_at: '',
    category,
    actual_spent: currentSpent,
  }

  return (
    <div className="flex flex-col gap-5 max-w-xl mx-auto">
      <div>
        <Link
          href="/budget"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground-secondary hover:text-foreground dark:hover:text-foreground"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t.budgets.backToBudgets}</span>
        </Link>
      </div>

      {/* Category Header Card */}
      <div className="p-5 rounded-xl glass flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-lg glass-soft text-foreground flex items-center justify-center shrink-0">
              <DynamicIcon name={category.icon} className="w-5 h-5" />
            </div>

            <div className="flex flex-col min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <h1 className="text-base font-bold text-foreground truncate">
                  {category.name}
                </h1>
                <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded glass-soft text-foreground-secondary shrink-0">
                  {currency}
                </span>
              </div>
              <p className="text-xs text-foreground-secondary">
                {current?.periodLabel || t.budgets.currentPeriod}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.budgets.currentPeriod}
            </span>
            <span className="text-[11px] font-mono text-foreground-secondary">
              {currentLimit > 0
                ? `${Math.min(999, (currentSpent / currentLimit) * 100).toFixed(0)}% ${t.budgets.consumed}`
                : t.budgets.noLimitSet}
            </span>
          </div>
          {currentLimit > 0 && <BudgetProgressBar spent={currentSpent} budget={currentLimit} />}
          <div className="grid grid-cols-3 gap-3 text-xs font-mono tnum pt-1">
            <div className="min-w-0">
              <span className="text-[10px] font-sans text-foreground-secondary uppercase tracking-wider block">{t.budgets.actualSpent}</span>
              <MoneyValue amount={currentSpent} currency={currency} className="font-bold text-foreground break-words [overflow-wrap:anywhere]" />
            </div>
            <div className="min-w-0 text-center">
              <span className="text-[10px] font-sans text-foreground-secondary uppercase tracking-wider block">{t.budgets.totalLimit}</span>
              {currentLimit > 0 ? (
                <MoneyValue amount={currentLimit} currency={currency} className="font-medium text-foreground-secondary break-words [overflow-wrap:anywhere]" />
              ) : (
                <span className="font-medium text-foreground-secondary">—</span>
              )}
            </div>
            <div className="min-w-0 text-right">
              <span className="text-[10px] font-sans text-foreground-secondary uppercase tracking-wider block">
                {currentLimit > 0 ? (isOver ? t.common.deficit : t.common.remaining) : t.common.remaining}
              </span>
              {currentLimit > 0 ? (
                <MoneyValue amount={Math.abs(currentRemaining)} currency={currency} className={`font-bold break-words [overflow-wrap:anywhere] ${isOver ? 'text-destructive' : 'text-success'}`} />
              ) : (
                <span className="font-medium text-foreground-secondary">—</span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 pt-1 border-t border-border/60">
          <button
            type="button"
            onClick={() => setIsEditOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg glass-soft px-3 py-2 text-xs font-semibold text-foreground hover:glass transition-colors cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5" />
            {t.budgets.editLimit}
          </button>
          <Link
            href={`/transactions?categoryId=${encodeURIComponent(category.id)}&type=expense`}
            className="inline-flex items-center gap-1.5 rounded-lg glass-soft px-3 py-2 text-xs font-semibold text-foreground hover:glass transition-colors"
          >
            {t.budgets.viewTransactions}
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* 6-Month Historical List */}
      <div className="flex flex-col gap-2.5">
        <h2 className="text-xs font-bold uppercase tracking-wider text-foreground px-0.5">
          {t.budgets.historyTitle}
        </h2>

        {history.map((item) => {
          const isOver = item.budgetAmount > 0 && item.actualSpent > item.budgetAmount
          const pct = item.budgetAmount > 0 ? (item.actualSpent / item.budgetAmount) * 100 : 0

          return (
            <div
              key={item.periodStart}
              className="p-4 rounded-xl glass flex flex-col gap-2.5"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-foreground">
                  {item.periodLabel}
                </span>
                <span
                  className={`text-xs font-mono font-bold flex items-center gap-1 ${
                    isOver ? 'text-destructive' : 'text-foreground-secondary'
                  }`}
                >
                  {isOver && <AlertTriangle className="w-3.5 h-3.5" />}
                  {item.budgetAmount > 0 ? `${pct.toFixed(0)}% ${t.budgets.consumed}` : '—'}
                </span>
              </div>

              {item.budgetAmount > 0 && (
                <BudgetProgressBar spent={item.actualSpent} budget={item.budgetAmount} />
              )}

              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between text-xs pt-1 border-t border-border font-mono tnum">
                <div className="min-w-0">
                  <span className="text-[10px] font-sans text-foreground-secondary uppercase tracking-wider block">
                    {t.budgets.actualSpent}
                  </span>
                  <MoneyValue
                    amount={item.actualSpent}
                    currency={currency}
                    className="font-bold text-foreground break-words [overflow-wrap:anywhere]"
                  />
                </div>
                <div className="min-w-0 sm:text-right">
                  <span className="text-[10px] font-sans text-foreground-secondary uppercase tracking-wider block">
                    {t.budgets.totalLimit}
                  </span>
                  {item.budgetAmount > 0 ? (
                    <MoneyValue
                      amount={item.budgetAmount}
                      currency={currency}
                      className="font-medium text-foreground-secondary break-words [overflow-wrap:anywhere]"
                    />
                  ) : (
                    <span className="font-medium text-foreground-secondary break-words [overflow-wrap:anywhere]">—</span>
                  )}
                </div>
              </div>
            </div>
          )
        })}
      </div>

      <BudgetFormModal
        isOpen={isEditOpen}
        onClose={() => setIsEditOpen(false)}
        budget={budgetForEdit}
        categories={[]}
        periodStartDate={current?.periodStart || ''}
        onSuccess={() => {
          setIsEditOpen(false)
          router.refresh()
        }}
      />
    </div>
  )
}
