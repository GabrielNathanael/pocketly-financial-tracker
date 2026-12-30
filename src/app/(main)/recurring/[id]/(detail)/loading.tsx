import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export default function RecurringDetailLoading() {
  return (
    <div
      className="flex flex-col gap-5 animate-in fade-in-50 duration-150"
      aria-busy="true"
      aria-live="polite"
    >
      {/* Header: icon-only back button (left) + history & more actions (right) */}
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-9 w-9 shrink-0 rounded-xl" />
        <div className="flex items-center gap-2 shrink-0">
          <Skeleton className="h-9 w-9 shrink-0 rounded-xl" />
          <Skeleton className="h-9 w-9 shrink-0 rounded-xl" />
        </div>
      </div>

      {/* Hero card: icon + title/status/meta, baseline amount + /freq */}
      <div className="p-4 sm:p-5 rounded-2xl glass flex flex-col gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <Skeleton className="w-11 h-11 rounded-xl shrink-0" />
          <div className="flex flex-col gap-1.5 min-w-0 flex-1">
            <Skeleton className="h-5 sm:h-6 w-44 max-w-full rounded-md" />
            <Skeleton className="h-4 w-16 rounded-md" />
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Skeleton className="h-3 w-16 rounded-md" />
              <Skeleton className="h-3 w-14 rounded-md" />
              <Skeleton className="h-3 w-28 rounded-md" />
            </div>
          </div>
        </div>
        <div className="flex items-baseline gap-1.5 pt-3 border-t border-border/60">
          <Skeleton className="h-7 sm:h-8 w-36 rounded-md" />
          <Skeleton className="h-3.5 w-16 rounded-md" />
        </div>
      </div>

      {/* Unified Summary Panel */}
      <div className="rounded-2xl glass divide-y divide-border/60 overflow-hidden">
        {[1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="px-3.5 py-3 flex items-center justify-between gap-3">
            <Skeleton className="h-2.5 w-24 rounded-md glass-soft" />
            <Skeleton className="h-4 w-28 rounded-md glass-soft" />
          </div>
        ))}
      </div>

      {/* Primary CTA */}
      <Skeleton className="h-10 w-full rounded-xl" />

      {/* Upcoming schedule */}
      <div className="flex flex-col gap-2">
        <Skeleton className="h-3 w-32 rounded-md" />
        <div className="rounded-2xl glass divide-y divide-border/60 overflow-hidden">
          {[1, 2, 3].map((i) => (
            <div key={i} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <Skeleton className="w-3.5 h-3.5 rounded glass-soft" />
                <Skeleton className="h-3.5 w-24 rounded-md glass-soft" />
              </div>
              <Skeleton className="h-3.5 w-20 rounded-md glass-soft" />
            </div>
          ))}
        </div>
      </div>

      {/* Recent payments preview */}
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
