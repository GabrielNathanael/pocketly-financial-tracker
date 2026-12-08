import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import {
  TransactionCardSkeleton,
  TransactionGroupHeaderSkeleton,
} from '@/components/transactions/transaction-skeleton'

export function TransactionsSkeleton() {
  return (
    <div className="flex flex-col gap-4 animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      {/* 1. Header Skeleton — title grows text-2xl → text-3xl at sm */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <Skeleton className="h-6 w-32 rounded-md sm:h-8 sm:w-40" />
          <Skeleton className="h-3.5 w-48 max-w-full rounded-md sm:w-64" />
        </div>
      </div>

      {/* 2. Filter Card Skeleton (1:1 with TransactionFilters) */}
      <div className="glass-soft flex flex-col gap-2 p-3 sm:p-4 rounded-xl">
        {/* Row 1: Search Input & Filter Button — inputs are 28px mobile / 32px sm */}
        <div className="flex items-center gap-2">
          <Skeleton className="h-7 flex-1 rounded-lg glass sm:h-8" />
          <Skeleton className="h-7 w-7 shrink-0 rounded-lg glass sm:h-8 sm:w-8" />
        </div>

        {/* Row 2: Type Filter Pills, Bulk Toggle & Sort Dropdown.
            Expense/Income labels are hidden below sm (icon-only pills),
            so their skeleton widths collapse to icon size on mobile. */}
        <div className="flex items-center justify-between gap-1.5 pt-0.5">
          <div className="flex items-center gap-1 shrink-0">
            <Skeleton className="h-6 w-12 rounded-md glass sm:h-7 sm:w-14" />
            <Skeleton className="h-6 w-7 rounded-md glass sm:h-7 sm:w-[6.75rem]" />
            <Skeleton className="h-6 w-7 rounded-md glass sm:h-7 sm:w-[6rem]" />
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Skeleton className="h-7.5 w-7.5 rounded-md glass sm:h-8 sm:w-8" />
            <Skeleton className="h-7.5 w-25 rounded-md glass sm:h-8 sm:w-31.25" />
          </div>
        </div>
      </div>

      {/* 3. Grouped Transaction List Skeleton */}
      <div className="flex flex-col gap-4">
        {/* Date Group 1 */}
        <div className="flex flex-col gap-1.5">
          <TransactionGroupHeaderSkeleton />

          <div className="flex flex-col gap-1.5">
            {[1, 2, 3].map((i) => (
              <TransactionCardSkeleton key={i} />
            ))}
          </div>
        </div>

        {/* Date Group 2 */}
        <div className="flex flex-col gap-1.5">
          <TransactionGroupHeaderSkeleton />

          <div className="flex flex-col gap-1.5">
            {[1, 2].map((i) => (
              <TransactionCardSkeleton key={i} />
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
