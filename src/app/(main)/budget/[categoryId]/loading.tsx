import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export default function CategoryBudgetHistoryLoading() {
  return (
    <div className="flex flex-col gap-5 max-w-xl mx-auto animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      {/* Back button */}
      <div>
        <Skeleton className="h-4 w-28 rounded-md" />
      </div>

      {/* Category Header Card */}
      <div className="p-5 rounded-xl glass flex items-center gap-3.5">
        <Skeleton className="w-10 h-10 rounded-lg glass-strong shrink-0" />
        <div className="flex flex-col min-w-0 gap-1.5">
          <div className="flex items-center gap-2">
            <Skeleton className="h-5 w-32 rounded-md glass-strong" />
            <Skeleton className="h-5 w-10 rounded glass-strong" />
          </div>
          <Skeleton className="h-3 w-40 rounded-md glass-strong" />
        </div>
      </div>

      {/* Monthly History Cards */}
      <div className="flex flex-col gap-2.5">
        <Skeleton className="h-3.5 w-32 rounded-md px-0.5" />
        <div className="flex flex-col gap-2.5">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="p-4 rounded-xl glass flex flex-col gap-2.5"
            >
              <div className="flex items-center justify-between">
                <Skeleton className="h-3.5 w-28 rounded-md glass-strong" />
                <Skeleton className="h-3.5 w-20 rounded-md glass-strong" />
              </div>
              <Skeleton className="h-1.5 w-full rounded-full glass-strong" />
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between text-xs pt-1 border-t border-border font-mono tnum">
                <div className="min-w-0 flex flex-col gap-1">
                  <Skeleton className="h-2.5 w-20 rounded glass-strong" />
                  <Skeleton className="h-3.5 w-24 rounded-md glass-strong" />
                </div>
                <div className="min-w-0 sm:text-right flex flex-col gap-1 sm:items-end">
                  <Skeleton className="h-2.5 w-16 rounded glass-strong" />
                  <Skeleton className="h-3.5 w-20 rounded-md glass-strong" />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
