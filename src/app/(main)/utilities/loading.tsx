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
        {[1, 2].map((j) => (
          <div key={j} className="p-5 bg-surface border border-border rounded-2xl flex flex-col gap-3 min-w-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <Skeleton className="w-9 h-9 rounded-xl shrink-0" />
              <Skeleton className="h-4 w-36 rounded-md" />
            </div>
            <Skeleton className="h-4 w-full rounded-md" />
            <Skeleton className="h-7 w-28 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  )
}
