'use client'

import React from 'react'
import { cn } from '@/lib/utils/cn'

export type BudgetSeverity = 'healthy' | 'warning' | 'over' | 'unset'

export function getBudgetSeverity(spent: number, limit: number): BudgetSeverity {
  if (limit <= 0) return 'unset'
  const percentage = (spent / limit) * 100
  if (percentage >= 100) return 'over'
  if (percentage >= 70) return 'warning'
  return 'healthy'
}

interface BudgetProgressBarProps {
  spent: number
  budget: number
  className?: string
}

export function BudgetProgressBar({ spent, budget, className }: BudgetProgressBarProps) {
  const percentage = budget > 0 ? (spent / budget) * 100 : 0
  const clampedPercentage = Math.min(100, Math.max(0, percentage))
  const severity = getBudgetSeverity(spent, budget)

  // Semantic severity: healthy -> success, watch -> info, warning -> warning, over -> destructive.
  let barColor = 'celestial-bar-success'
  if (severity === 'over') {
    barColor = 'celestial-bar-destructive'
  } else if (severity === 'warning') {
    barColor = percentage >= 85 ? 'celestial-bar-warning' : 'celestial-bar-info'
  }

  const isOverspent = percentage > 100

  return (
    <div className={cn('w-full flex flex-col gap-1', className)}>
      <div className="w-full h-1.5 celestial-bar-track rounded-full overflow-hidden">
        <div
          className={cn(
            'relative h-full rounded-full transition-all duration-300 ease-out',
            barColor,
            isOverspent && 'overflow-hidden'
          )}
          style={{ width: `${clampedPercentage}%` }}
        >
          {isOverspent && (
            <span
              aria-hidden="true"
              className="absolute inset-0 opacity-40"
              style={{
                backgroundImage:
                  'repeating-linear-gradient(135deg, rgba(255,255,255,0.75) 0 3px, transparent 3px 7px)',
              }}
            />
          )}
        </div>
      </div>
    </div>
  )
}
