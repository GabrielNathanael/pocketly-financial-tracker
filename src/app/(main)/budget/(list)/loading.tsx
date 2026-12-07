import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export default function BudgetLoading() {
  return (
    <div className="flex flex-col gap-4 animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      {/* 1. Header */}
      <div className="flex flex-col gap-1.5">
        <Skeleton className="h-8 w-40 rounded-md sm:h-9" />
        <Skeleton className="h-4 w-56 rounded-md" />
      </div>

      {/* 2. Month Navigator Bar & Add Button */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center justify-between p-2 sm:p-2.5 rounded-xl glass-soft flex-1">
          <Skeleton className="w-7 h-7 rounded-md glass" />
          <div className="flex flex-col items-center gap-1">
            <Skeleton className="h-4 w-28 rounded-md glass" />
            <Skeleton className="h-2.5 w-16 rounded-md glass" />
          </div>
          <Skeleton className="w-7 h-7 rounded-md glass" />
        </div>

        <Skeleton className="h-10 w-full sm:w-36 rounded-xl shrink-0" />
      </div>

      {/* 3. Aggregate Overview Card */}
      <div className="p-4 sm:p-5 rounded-xl glass-strong flex flex-col gap-3 font-mono">
        <div className="flex items-center justify-between text-xs">
          <div className="flex flex-col gap-1">
            <Skeleton className="h-3 w-36 rounded-md" />
          </div>
          <Skeleton className="h-3 w-20 rounded-md" />
        </div>
        <Skeleton className="h-2 w-full rounded-full" />
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-2 pt-2 border-t border-border text-xs tnum">
          <div className="min-w-0 flex flex-col gap-1">
            <Skeleton className="h-2.5 w-14 rounded-md" />
            <Skeleton className="h-4 w-20 rounded-md" />
          </div>
          <div className="text-right sm:text-center min-w-0 flex flex-col items-end sm:items-center gap-1">
            <Skeleton className="h-2.5 w-10 rounded-md" />
            <Skeleton className="h-4 w-20 rounded-md" />
          </div>
          <div className="col-span-2 sm:col-span-1 text-left sm:text-right min-w-0 flex flex-col items-start sm:items-end gap-1">
            <Skeleton className="h-2.5 w-14 rounded-md" />
            <Skeleton className="h-4 w-20 rounded-md" />
          </div>
        </div>
      </div>

      {/* 4. Filter & Search Bar */}
      <div className="p-3 sm:p-4 rounded-xl glass-soft flex flex-col gap-2.5">
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 sm:h-9 flex-1 min-w-0 rounded-lg glass" />
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 border-t border-border">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-7 w-16 rounded-md glass shrink-0" />
            ))}
          </div>
          <Skeleton className="h-8 w-28 rounded-md glass shrink-0" />
        </div>
      </div>

      {/* 5. Category Budgets Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="p-4 rounded-xl glass flex flex-col gap-3"
          >
            <div className="flex items-center justify-between gap-3 min-w-0">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <Skeleton className="w-8 h-8 rounded-lg glass-strong shrink-0" />
                <div className="flex flex-col gap-1.5 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Skeleton className="h-3.5 w-24 rounded-md glass-strong" />
                    <Skeleton className="h-4 w-10 rounded glass-strong shrink-0" />
                  </div>
                  <Skeleton className="h-2.5 w-20 rounded-md glass-strong" />
                </div>
              </div>
              <Skeleton className="h-6 w-14 rounded-md glass-strong shrink-0" />
            </div>
            <Skeleton className="h-1.5 w-full rounded-full glass-strong" />
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-2 text-xs pt-0.5">
              <div className="flex flex-col gap-1 min-w-0">
                <Skeleton className="h-2.5 w-10 rounded glass-strong" />
                <Skeleton className="h-3 w-16 rounded-md glass-strong" />
              </div>
              <div className="flex flex-col items-end sm:items-center gap-1 min-w-0">
                <Skeleton className="h-2.5 w-8 rounded glass-strong" />
                <Skeleton className="h-3 w-14 rounded-md glass-strong" />
              </div>
              <div className="col-span-2 sm:col-span-1 flex flex-col items-start sm:items-end gap-1 min-w-0">
                <Skeleton className="h-2.5 w-12 rounded glass-strong" />
                <Skeleton className="h-3 w-16 rounded-md glass-strong" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
