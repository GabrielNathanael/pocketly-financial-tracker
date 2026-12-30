import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export default function GoalDetailLoading() {
  return (
    <div
      className="flex flex-col gap-5 animate-in fade-in-50 duration-150"
      aria-busy="true"
      aria-live="polite"
    >
      {/* Header: icon-only back button (left) + history & more actions (right) */}
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-10 w-10 rounded-xl shrink-0" />
        <div className="flex items-center gap-2 shrink-0">
          <Skeleton className="h-10 w-10 rounded-xl shrink-0" />
          <Skeleton className="h-10 w-10 rounded-xl shrink-0" />
        </div>
      </div>

      {/* Hero: icon + title/status/category, percentage, progress bar, amounts */}
      <div className="p-4 sm:p-5 rounded-2xl glass-soft flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Skeleton className="w-12 h-12 rounded-xl shrink-0" />
            <div className="flex flex-col gap-1.5 min-w-0">
              <Skeleton className="h-5 sm:h-6 w-40 max-w-full rounded-md" />
              <Skeleton className="h-4 w-16 rounded-md" />
              <Skeleton className="h-2.5 w-20 rounded-md" />
            </div>
          </div>
          <div className="flex flex-col items-end gap-1 shrink-0">
            <Skeleton className="h-6 sm:h-7 w-12 rounded-md" />
            <Skeleton className="h-2.5 w-16 rounded-md" />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-3 w-full rounded-full" />
          <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex flex-col gap-1 min-w-0">
              <Skeleton className="h-2.5 w-16 rounded-md" />
              <Skeleton className="h-4 w-28 rounded-md" />
            </div>
            <div className="flex flex-col gap-1 min-w-0 sm:items-end">
              <Skeleton className="h-2.5 w-16 rounded-md" />
              <Skeleton className="h-4 w-24 rounded-md" />
            </div>
          </div>
        </div>
      </div>

      {/* Unified Summary Panel */}
      <div className="rounded-2xl glass divide-y divide-border/60 overflow-hidden">
        <div className="px-3 py-3 sm:px-3.5 flex items-center justify-between gap-3">
          <Skeleton className="h-2.5 w-24 rounded-md glass-soft" />
          <Skeleton className="h-3.5 w-24 rounded-md glass-soft" />
        </div>
        <div className="px-3 py-3 sm:px-3.5 flex items-center justify-between gap-3">
          <Skeleton className="h-2.5 w-24 rounded-md glass-soft" />
          <Skeleton className="h-3.5 w-20 rounded-md glass-soft" />
        </div>
        <div className="px-3 py-3 sm:px-3.5 flex items-center justify-between gap-3">
          <Skeleton className="h-2.5 w-28 rounded-md glass-soft" />
          <Skeleton className="h-3.5 w-24 rounded-md glass-soft" />
        </div>
        <div className="px-3 py-3 sm:px-3.5 grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1 min-w-0">
            <Skeleton className="h-2.5 w-20 rounded-md glass-soft" />
            <Skeleton className="h-3.5 w-24 rounded-md glass-soft" />
          </div>
          <div className="flex flex-col gap-1 min-w-0">
            <Skeleton className="h-2.5 w-20 rounded-md glass-soft" />
            <Skeleton className="h-3.5 w-24 rounded-md glass-soft" />
          </div>
        </div>
      </div>

      {/* Primary CTA */}
      <Skeleton className="h-10 w-full rounded-xl" />

      {/* Recent activity preview */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <Skeleton className="h-3 w-32 rounded-md" />
          <Skeleton className="h-3 w-20 rounded-md" />
        </div>
        <div className="rounded-2xl glass divide-y divide-border/60 overflow-hidden">
          {[1, 2, 3].map((i) => (
            <div key={i} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Skeleton className="w-7 h-7 rounded-lg shrink-0 glass-soft" />
                <div className="flex flex-col gap-1 min-w-0">
                  <Skeleton className="h-3 w-24 rounded-md glass-soft" />
                  <Skeleton className="h-2.5 w-16 rounded-md glass-soft" />
                </div>
              </div>
              <Skeleton className="h-3.5 w-20 rounded-md glass-soft shrink-0" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
