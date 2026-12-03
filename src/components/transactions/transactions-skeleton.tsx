import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export function TransactionsSkeleton() {
  return (
    <div className="flex flex-col gap-4 animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      {/* 1. Header Skeleton */}
      <div className="flex items-center justify-between">
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-6 w-32 rounded-md" />
          <Skeleton className="h-3.5 w-48 rounded-md" />
        </div>
      </div>

      {/* 2. Filter Card Skeleton (1:1 with TransactionFilters) */}
      <div className="glass-soft flex flex-col gap-2 p-3 sm:p-4 rounded-xl">
        {/* Row 1: Search Input & Filter Button */}
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 sm:h-9 flex-1 rounded-lg glass" />
          <Skeleton className="h-8 sm:h-9 w-8 sm:w-9 rounded-lg shrink-0 glass" />
        </div>

        {/* Row 2: Type Filter Pills, Bulk Toggle & Sort Dropdown */}
        <div className="flex items-center justify-between gap-1.5 pt-0.5">
          <div className="flex items-center gap-1 shrink-0">
            <Skeleton className="h-7 w-14 rounded-md glass" />
            <Skeleton className="h-7 w-20 rounded-md glass" />
            <Skeleton className="h-7 w-20 rounded-md glass" />
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Skeleton className="h-7.5 sm:h-8 w-7.5 sm:w-8 rounded-md glass" />
            <Skeleton className="h-7.5 sm:h-8 w-24 sm:w-[7.8125rem] rounded-md glass" />
          </div>
        </div>
      </div>

      {/* 3. Grouped Transaction List Skeleton */}
      <div className="flex flex-col gap-4">
        {/* Date Group 1 */}
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-0.5 px-1">
            <Skeleton className="h-3.5 w-28 rounded-md" />
            <Skeleton className="h-3.5 w-20 rounded-md" />
          </div>

          <div className="flex flex-col gap-1.5">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="glass flex items-center justify-between p-3 sm:p-3.5 rounded-xl"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Skeleton className="w-8 h-8 rounded-lg shrink-0 glass-soft" />
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <Skeleton className="h-3.5 w-28 sm:w-36 rounded-md glass-soft" />
                    <Skeleton className="h-2.5 w-20 sm:w-28 rounded-md glass-soft" />
                  </div>
                </div>
                <div className="ml-3 flex shrink-0 flex-col items-end gap-1">
                  <Skeleton className="h-4 w-20 rounded-md glass-soft sm:w-24" />
                  <Skeleton className="h-2.5 w-14 rounded-md glass-soft" />
                  <Skeleton className="h-2 w-10 rounded-md glass-soft" />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Date Group 2 */}
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-0.5 px-1">
            <Skeleton className="h-3.5 w-32 rounded-md" />
            <Skeleton className="h-3.5 w-20 rounded-md" />
          </div>

          <div className="flex flex-col gap-1.5">
            {[1, 2].map((i) => (
              <div
                key={i}
                className="glass flex items-center justify-between p-3 sm:p-3.5 rounded-xl"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Skeleton className="w-8 h-8 rounded-lg shrink-0 glass-soft" />
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <Skeleton className="h-3.5 w-28 sm:w-36 rounded-md glass-soft" />
                    <Skeleton className="h-2.5 w-20 sm:w-28 rounded-md glass-soft" />
                  </div>
                </div>
                <div className="ml-3 flex shrink-0 flex-col items-end gap-1">
                  <Skeleton className="h-4 w-20 rounded-md glass-soft sm:w-24" />
                  <Skeleton className="h-2.5 w-14 rounded-md glass-soft" />
                  <Skeleton className="h-2 w-10 rounded-md glass-soft" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
