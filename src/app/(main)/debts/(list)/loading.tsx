import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export default function DebtsLoading() {
  return (
    <div
      className="flex flex-col gap-5 animate-in fade-in-50 duration-150"
      aria-busy="true"
      aria-live="polite"
    >
      {/* Bilingual header: title + subtitle */}
      <div className="flex flex-col gap-1.5">
        <Skeleton className="h-8 w-44 rounded-md sm:h-9" />
        <Skeleton className="h-4 w-60 rounded-md" />
      </div>

      {/* Overview stats: grid 1 / sm:2 with icon + stacked label/amount */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {[1, 2].map((i) => (
          <div
            key={i}
            className="p-4 sm:p-5 rounded-xl glass-strong flex items-center gap-3.5"
          >
            <Skeleton className="w-10 h-10 rounded-lg shrink-0" />
            <div className="flex flex-col gap-1.5 min-w-0">
              <Skeleton className="h-2.5 w-20 rounded-md" />
              <Skeleton className="h-6 w-32 rounded-md" />
            </div>
          </div>
        ))}
      </div>

      {/* Filter tabs + select on the left, add button on the right */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar text-xs">
          <Skeleton className="h-[30px] w-16 rounded-md" />
          <Skeleton className="h-[30px] w-12 rounded-md" />
          <Skeleton className="h-[30px] w-20 rounded-md" />
          <Skeleton className="h-8 w-[7.5rem] rounded-lg shrink-0" />
        </div>
        <Skeleton className="h-8 w-24 rounded-lg shrink-0 self-start sm:self-auto" />
      </div>

      {/* Debt cards: responsive 1 / sm:2 grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="p-4 rounded-xl glass flex flex-col gap-3"
          >
            {/* Identity row: icon, name + meta, status badge */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <Skeleton className="w-8 h-8 rounded-lg shrink-0 glass-soft" />
                <div className="flex flex-col gap-1 min-w-0">
                  <Skeleton className="h-4 w-28 rounded-md glass-strong" />
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-2.5 w-12 rounded-md glass-strong" />
                    <Skeleton className="h-2.5 w-14 rounded-md glass-strong" />
                  </div>
                </div>
              </div>
              <Skeleton className="h-5 w-14 rounded-md shrink-0 glass-strong" />
            </div>

            {/* Progress track */}
            <Skeleton className="h-1.5 w-full rounded-full glass-strong" />

            {/* Remaining / principal amounts */}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between pt-0.5">
              <div className="flex flex-col gap-1">
                <Skeleton className="h-2.5 w-16 rounded-md glass-strong" />
                <Skeleton className="h-3.5 w-24 rounded-md glass-strong" />
              </div>
              <div className="flex flex-col gap-1 sm:items-end">
                <Skeleton className="h-2.5 w-16 rounded-md glass-strong" />
                <Skeleton className="h-3.5 w-24 rounded-md glass-strong" />
              </div>
            </div>

            {/* Record payment footer */}
            <div className="pt-2 border-t border-border flex justify-end">
              <Skeleton className="h-3 w-20 rounded-md glass-strong" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
