import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export default function DueCenterLoading() {
  return (
    <div className="flex flex-col gap-6 animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      {/* Header Skeleton */}
      <div>
        <Skeleton className="h-8 w-52 rounded-md sm:h-10" />
        <Skeleton className="h-4 w-72 max-w-full rounded-md mt-1" />
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 p-3 sm:p-4 rounded-2xl glass-soft">
        <div className="relative flex-1 min-w-0">
          <Skeleton className="h-9 w-full rounded-xl" />
        </div>
        <div className="flex items-center gap-2.5">
          <div className="flex-1 md:flex-none md:w-44 min-w-0">
            <Skeleton className="h-9 w-full rounded-xl" />
          </div>
          <div className="flex-1 md:flex-none md:w-44 min-w-0">
            <Skeleton className="h-9 w-full rounded-xl" />
          </div>
        </div>
      </div>

      {/* Calendar card: one month per view, selected-day panel below the grid */}
      <div className="p-5 glass rounded-xl flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Skeleton className="w-6 h-6 rounded-md shrink-0" />
            <Skeleton className="h-3 w-36 rounded-md" />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Skeleton className="h-[22px] w-24 rounded-md" />
            <Skeleton className="h-[22px] w-20 rounded-md" />
          </div>
        </div>

        <div className="overflow-x-auto pb-2">
          <div className="w-full shrink-0">
            <div className="mx-auto w-full max-w-[640px] px-1">
              <Skeleton className="h-3 w-24 rounded-md" />
              <div className="grid grid-cols-7 gap-1 mt-2">
                {Array.from({ length: 7 }).map((_, i) => (
                  <Skeleton key={i} className="h-2 rounded" />
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1 mt-1">
                {Array.from({ length: 35 }).map((_, i) => (
                  <Skeleton key={i} className="h-9 sm:h-10 rounded-md" />
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Selected day panel */}
        <div className="border-t border-border pt-3 flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Skeleton className="h-3.5 w-40 rounded-md" />
            <div className="flex flex-wrap items-center gap-1.5">
              <Skeleton className="h-[22px] w-20 rounded-md" />
              <Skeleton className="h-[22px] w-16 rounded-md" />
            </div>
          </div>
          {[1, 2].map((i) => (
            <div key={i} className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Skeleton className="w-3.5 h-3.5 rounded shrink-0" />
                <Skeleton className="h-3 w-32 rounded-md" />
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Skeleton className="h-3 w-20 rounded-md" />
                <Skeleton className="h-6 w-16 rounded-md" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
