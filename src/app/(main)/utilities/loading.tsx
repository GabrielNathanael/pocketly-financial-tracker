import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export default function UtilitiesLoading() {
  return (
    <div className="flex flex-col gap-6 animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <div className="flex flex-col">
        <Skeleton className="h-8 w-48 rounded-md sm:h-10" />
        <Skeleton className="mt-1 h-4 w-72 max-w-full rounded-md" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
        {/* Spending groups pocket */}
        <div className="p-5 bg-surface border border-border rounded-2xl flex flex-col gap-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <Skeleton className="w-9 h-9 rounded-xl shrink-0" />
              <Skeleton className="h-4 w-36 rounded-md" />
            </div>
            <Skeleton className="h-5 w-16 rounded-md" />
          </div>
          <div className="flex flex-col gap-2 flex-1">
            {[1, 2, 3].map((j) => (
              <Skeleton key={j} className="h-12 w-full rounded-xl" />
            ))}
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-9 flex-1 rounded-xl" />
            <Skeleton className="h-9 w-24 rounded-xl shrink-0" />
          </div>
        </div>

        {/* Purchase interval pocket */}
        <div className="p-5 bg-surface border border-border rounded-2xl flex flex-col gap-4 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Skeleton className="w-9 h-9 rounded-xl shrink-0" />
            <Skeleton className="h-4 w-36 rounded-md" />
          </div>
          <div className="flex flex-wrap gap-1.5 flex-1 content-start">
            <Skeleton className="h-9 w-24 rounded-full" />
            <Skeleton className="h-9 w-32 rounded-full" />
            <Skeleton className="h-9 w-20 rounded-full" />
          </div>
          <Skeleton className="h-10 w-full rounded-xl" />
        </div>
      </div>
    </div>
  )
}
