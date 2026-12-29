'use client'

import React from 'react'
import { cn } from '@/lib/utils/cn'

interface BudgetProgressBarProps {
  spent: number
  budget: number
  className?: string
}

export function BudgetProgressBar({ spent, budget, className }: BudgetProgressBarProps) {
  const percentage = budget > 0 ? (spent / budget) * 100 : 0
  const clampedPercentage = Math.min(100, Math.max(0, percentage))

  // Semantic severity: healthy -> success, watch -> info, warning -> warning, over -> destructive.
  let barColor = 'celestial-bar-success'
  if (percentage >= 100) {
    barColor = 'celestial-bar-destructive'
  } else if (percentage >= 85) {
    barColor = 'celestial-bar-warning'
  } else if (percentage >= 70) {
    barColor = 'celestial-bar-info'
  }

  return (
    <div className={cn('w-full flex flex-col gap-1', className)}>
      <div className="w-full h-1.5 celestial-bar-track rounded-full overflow-hidden">
        <div
          className={cn('h-full rounded-full transition-all duration-300 ease-out', barColor)}
          style={{ width: `${clampedPercentage}%` }}
        />
      </div>
    </div>
  )
}
