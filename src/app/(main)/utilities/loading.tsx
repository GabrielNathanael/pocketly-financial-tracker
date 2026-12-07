import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export default function UtilitiesLoading() {
  return (
    <div className="flex flex-col gap-6 animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <div className="flex flex-col gap-1.5">
        <Skeleton className="h-8 w-40 rounded-md sm:h-10" />
        <Skeleton className="h-4 w-64 max-w-full rounded-md" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
        {[1, 2].map((i) => (
          <div key={i} className="p-5 bg-surface border border-border rounded-2xl flex flex-col gap-4 min-w-0">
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
            <Skeleton className="h-9 w-full rounded-xl" />
          </div>
        ))}
      </div>
    </div>
  )
}
