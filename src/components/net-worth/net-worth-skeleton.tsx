import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export function NetWorthSkeleton() {
  return (
    <div className="flex flex-col gap-4 max-w-4xl mx-auto animate-in fade-in-50 duration-150" aria-busy="true">
      {/* Hero */}
      <div className="glass-strong p-5 sm:p-8 rounded-2xl flex flex-col gap-4">
        <Skeleton className="h-3 w-40 rounded" />
        <Skeleton className="h-10 w-64 rounded-lg" />
        <Skeleton className="h-3 w-56 rounded" />
      </div>

      {/* Trend chart */}
      <div className="p-4 sm:p-5 glass rounded-2xl flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <Skeleton className="h-4 w-36 rounded glass-strong" />
          <div className="flex items-center gap-1">
            {[1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-6 w-8 rounded-md glass-strong" />
            ))}
          </div>
        </div>
        <Skeleton className="h-50 w-full rounded-xl glass-strong" />
      </div>

      {/* Allocation */}
      <div className="p-4 sm:p-5 glass rounded-2xl flex flex-col gap-3">
        <Skeleton className="h-4 w-32 rounded glass-strong" />
        <div className="grid grid-cols-1 sm:grid-cols-[220px_1fr] gap-5 items-center">
          <Skeleton className="mx-auto h-50 w-50 rounded-full glass-strong" />
          <div className="flex flex-col gap-2">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-14 w-full rounded-xl glass-strong" />
            ))}
          </div>
        </div>
      </div>

      {/* Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-5 glass rounded-2xl flex flex-col gap-3">
          <Skeleton className="h-4 w-32 rounded glass-strong" />
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-12 w-full rounded-xl glass-strong" />
          ))}
        </div>
        <div className="p-5 glass rounded-2xl flex flex-col gap-3">
          <Skeleton className="h-4 w-32 rounded glass-strong" />
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-12 w-full rounded-xl glass-strong" />
          ))}
        </div>
      </div>
    </div>
  )
}
