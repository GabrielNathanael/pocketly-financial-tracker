import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export default function DueCenterLoading() {
  return (
    <div className="flex flex-col gap-6 animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      {/* Header Skeleton */}
      <div>
        <Skeleton className="h-7 sm:h-8 w-44 rounded-md" />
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

      {/* Due Items Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 sm:gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="p-4 rounded-2xl glass flex flex-col justify-between gap-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <Skeleton className="w-10 h-10 rounded-xl shrink-0" />
                <div className="flex flex-col gap-1.5 min-w-0">
                  <Skeleton className="h-4 w-32 rounded-md" />
                  <Skeleton className="h-3 w-24 rounded-md" />
                </div>
              </div>
              <Skeleton className="h-6 w-20 rounded-lg shrink-0" />
            </div>
            <div className="pt-3 border-t border-border flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <Skeleton className="h-2.5 w-16 rounded-md" />
                <Skeleton className="h-5 w-28 rounded-md" />
              </div>
              <div className="flex items-center gap-2 w-full">
                <Skeleton className="h-9 flex-1 rounded-xl" />
                <Skeleton className="h-9 flex-1 rounded-xl" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
