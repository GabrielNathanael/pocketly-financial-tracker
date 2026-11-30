import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export default function DueCenterLoading() {
  return (
    <div className="flex flex-col gap-5 animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      {/* Header Skeleton */}
      <div className="flex flex-col gap-1.5">
        <Skeleton className="h-6 w-36 rounded-md" />
        <Skeleton className="h-3.5 w-52 rounded-md" />
      </div>

      {/* Hero Summary Card */}
      <div className="p-4 sm:p-5 rounded-2xl glass-strong shadow-2xs flex items-center justify-between">
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-3 w-28 rounded-md" />
          <Skeleton className="h-7 w-40 rounded-lg" />
        </div>
        <Skeleton className="w-10 h-10 rounded-xl" />
      </div>

      {/* Due Items List */}
      <div className="flex flex-col gap-2.5">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="p-3.5 sm:p-4 rounded-xl glass shadow-2xs flex items-center justify-between"
          >
            <div className="flex items-center gap-3">
              <Skeleton className="w-8 h-8 rounded-lg glass-strong" />
              <div className="flex flex-col gap-1.5">
                <Skeleton className="h-4 w-32 rounded-md glass-strong" />
                <Skeleton className="h-2.5 w-24 rounded-md glass-strong" />
              </div>
            </div>
            <div className="flex flex-col items-end gap-1.5">
              <Skeleton className="h-4 w-24 rounded-md glass-strong" />
              <Skeleton className="h-2.5 w-16 rounded-md glass-strong" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
