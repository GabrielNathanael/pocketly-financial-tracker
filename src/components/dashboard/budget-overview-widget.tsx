'use client'

import React from 'react'
import Link from 'next/link'
import { EnrichedBudget } from '@/types/database'
import { DynamicIcon } from '@/components/ui/dynamic-icon'
import { BudgetProgressBar } from '@/components/budget/budget-progress-bar'
import { MoneyValue } from '@/components/ui/money-display'
import { Mascot } from '@/components/ui/mascot'
import { useLanguage } from '@/lib/i18n/language-context'
import { ArrowRight, AlertTriangle } from 'lucide-react'

interface BudgetOverviewWidgetProps {
  budgets: EnrichedBudget[]
}

export function BudgetOverviewWidget({ budgets }: BudgetOverviewWidgetProps) {
  const { t } = useLanguage()
  const activeBudgets = budgets.filter((b) => (b.amount || 0) > 0)

  if (activeBudgets.length === 0) {
    return (
      <div className="p-4 rounded-xl glass flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div className="flex flex-1 items-center gap-3 min-w-0">
          <Mascot mood="shrug" interactive={false} showTip={false} className="w-12 h-12 shrink-0" />
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-xs font-bold uppercase tracking-wider text-foreground">
              {t.dashboard.budgetTitle}
            </span>
            <span className="text-[11px] leading-relaxed text-foreground-secondary sm:text-xs">
              {t.dashboard.noBudgetsSet}
            </span>
          </div>
        </div>
        {/* Same CTA geometry as CompactDueBanner: full-width button stacked
            under the text on mobile, auto-width on the right from sm up. */}
        <Link
          href="/budget"
          className="inline-flex min-h-9 w-full shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold shadow-xs gloss-strong transition-all hover:opacity-90 active:scale-95 sm:w-auto"
        >
          <span className="whitespace-nowrap">{t.dashboard.setLimits}</span>
          <ArrowRight className="w-3.5 h-3.5 shrink-0" />
        </Link>
      </div>
    )
  }

  const sorted = [...activeBudgets].sort((a, b) => {
    const pctA = (a.actual_spent || 0) / (a.amount || 1)
    const pctB = (b.actual_spent || 0) / (b.amount || 1)
    return pctB - pctA
  })

  const topItems = sorted.slice(0, 3)

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between px-0.5">
        <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
          {t.dashboard.budgetTitle}
        </h2>
        <Link
          href="/budget"
          className="text-xs font-semibold text-foreground-secondary hover:text-foreground flex items-center gap-0.5"
        >
          <span>{t.dashboard.allBudgets}</span>
          <ArrowRight className="w-3 h-3" />
        </Link>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        {topItems.map((b) => {
          const spent = b.actual_spent || 0
          const budget = b.amount || 0
          const percentage = (spent / budget) * 100
          const isOver = spent > budget
          const cat = b.category

          return (
            <Link
              key={b.id}
              href={`/budget/${b.category_id}?currency=${b.currency || 'IDR'}`}
              className="p-3.5 rounded-xl glass hover:glass-strong transition-all flex flex-col gap-2.5 cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-6 h-6 rounded-md glass-soft text-foreground flex items-center justify-center shrink-0">
                    <DynamicIcon name={cat?.icon || 'Tag'} className="w-3 h-3" />
                  </div>
                  <div className="flex items-center gap-1 min-w-0">
                    <span className="text-xs font-bold text-foreground truncate">
                      {cat?.name}
                    </span>
                    <span className="text-[9px] font-mono font-bold px-1 rounded glass-soft text-foreground-secondary shrink-0 whitespace-nowrap">
                      {b.currency || 'IDR'}
                    </span>
                  </div>
                </div>
                <span
                  className={`text-[11px] font-mono font-bold flex items-center gap-0.5 ${
                    isOver ? 'text-destructive' : percentage >= 85 ? 'text-warning' : 'text-success'
                  }`}
                >
                  {isOver && <AlertTriangle className="w-3 h-3" />}
                  {percentage.toFixed(0)}%
                </span>
              </div>

              <BudgetProgressBar spent={spent} budget={budget} />

              <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-foreground-secondary tnum pt-0.5 min-w-0">
                <MoneyValue amount={spent} currency={b.currency || 'IDR'} truncate className="min-w-0" />
                <span className="truncate shrink-0 max-w-[50%] text-right">
                  / <MoneyValue amount={budget} currency={b.currency || 'IDR'} />
                </span>
              </div>
            </Link>
          )
        })}
      </div>
    </div>
  )
}
