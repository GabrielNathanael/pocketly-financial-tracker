'use client'

import React from 'react'
import Link from 'next/link'
import { Category } from '@/types/database'
import { CategoryHistoryItem } from '@/actions/budgets'
import { DynamicIcon } from '@/components/ui/dynamic-icon'
import { BudgetProgressBar } from '@/components/budget/budget-progress-bar'
import { MoneyValue } from '@/components/ui/money-display'
import { DEFAULT_CURRENCY } from '@/lib/constants/currencies'
import { useLanguage } from '@/lib/i18n/language-context'
import { ArrowLeft, AlertTriangle } from 'lucide-react'

interface BudgetHistoryViewProps {
  category: Category
  currency?: string
  history: CategoryHistoryItem[]
}

export function BudgetHistoryView({ category, currency = DEFAULT_CURRENCY, history }: BudgetHistoryViewProps) {
  const { t } = useLanguage()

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
      <div className="p-5 rounded-xl glass flex items-center gap-3.5">
        <div className="w-10 h-10 rounded-lg glass-soft text-foreground flex items-center justify-center shrink-0">
          <DynamicIcon name={category.icon} className="w-5 h-5" />
        </div>

        <div className="flex flex-col min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="text-base font-bold text-foreground">
              {category.name}
            </h1>
            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded glass-soft text-foreground-secondary">
              {currency}
            </span>
          </div>
          <p className="text-xs text-foreground-secondary font-mono">
            {t.budgets.historySubtitle}
          </p>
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
    </div>
  )
}
