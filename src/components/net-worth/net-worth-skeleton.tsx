import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export function NetWorthSkeleton() {
  return (
    <div className="flex flex-col gap-4 max-w-4xl mx-auto animate-in fade-in-50 duration-150" aria-busy="true">
      {/* Back link */}
      <div>
        <Skeleton className="h-4 w-28 rounded" />
      </div>

      {/* Hero */}
      <div className="glass-strong relative overflow-hidden p-5 sm:p-8 rounded-2xl flex flex-col gap-3">
        <Skeleton className="h-3 w-40 rounded" />
        <Skeleton className="h-8 sm:h-12 w-64 max-w-full rounded-lg" />
        {/* Assets/debts: stacked on mobile (the real hero puts the minus
            inside the debt line), inline from sm up. */}
        <div className="flex flex-col gap-y-0.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-2">
          <Skeleton className="h-3 w-28 rounded" />
          <Skeleton className="hidden h-3 w-2 rounded sm:block" />
          <Skeleton className="h-3 w-24 rounded" />
        </div>
        <Skeleton className="h-5 w-28 rounded-full" />
      </div>

      {/* Trend chart */}
      <div className="p-4 sm:p-5 glass rounded-2xl flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <Skeleton className="h-4 w-36 rounded glass-strong" />
          <div className="flex items-center gap-1">
            {[1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-6 w-9 rounded-md glass-strong" />
            ))}
          </div>
        </div>
        <Skeleton className="h-[200px] w-full rounded-xl glass-strong" />
      </div>

      {/* Allocation */}
      <div className="p-4 sm:p-5 glass rounded-2xl">
        <Skeleton className="h-4 w-32 rounded glass-strong mb-3" />
        <div className="grid grid-cols-1 sm:grid-cols-[220px_1fr] gap-5 items-center">
          <Skeleton className="mx-auto h-[200px] w-[200px] max-w-full rounded-full glass-strong shrink-0" />
          <div className="flex flex-col gap-2 min-w-0">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div
                key={i}
                className="flex flex-col gap-1 rounded-xl p-2.5 glass-soft"
              >
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Skeleton className="h-2.5 w-2.5 rounded-full shrink-0 glass-strong" />
                    <Skeleton className="h-3 w-20 rounded glass-strong" />
                  </div>
                  <Skeleton className="h-3 w-24 rounded glass-strong shrink-0" />
                </div>
                <Skeleton className="h-1.5 w-full rounded-full glass-strong" />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 sm:p-5 glass rounded-2xl flex flex-col gap-3">
          <Skeleton className="h-4 w-36 rounded glass-strong" />
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Skeleton className="h-6 w-6 rounded-lg shrink-0 glass-strong" />
                <Skeleton className="h-3.5 w-24 rounded glass-strong" />
              </div>
              <div className="flex items-center justify-end gap-1 min-w-0 shrink">
                <Skeleton className="h-3.5 w-20 rounded glass-strong" />
                <Skeleton className="h-4 w-4 rounded-md shrink-0 glass-strong" />
              </div>
            </div>
          ))}
        </div>
        <div className="p-4 sm:p-5 glass rounded-2xl flex flex-col gap-3">
          <Skeleton className="h-4 w-36 rounded glass-strong" />
          {[1, 2, 3].map((i) => (
            <div key={i} className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Skeleton className="h-6 w-6 rounded-lg shrink-0 glass-strong" />
                <Skeleton className="h-3.5 w-24 rounded glass-strong" />
              </div>
              <div className="flex flex-col items-end gap-0.5 min-w-0 shrink-0">
                <Skeleton className="h-3.5 w-20 rounded glass-strong" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
