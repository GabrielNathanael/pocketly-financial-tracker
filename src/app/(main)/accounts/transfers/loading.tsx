import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export default function TransferHistoryLoading() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5" aria-busy="true" aria-live="polite">
      <Skeleton className="h-4 w-28 rounded-md" />
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8 w-48 rounded-md" />
        <Skeleton className="h-4 w-72 max-w-full rounded-md" />
      </div>
      {/* Filter bar stacks on mobile (select + date range), one row on sm+ */}
      <Skeleton className="h-28 w-full rounded-xl sm:h-16" />
      <Skeleton className="h-3 w-24 rounded-md" />
      <div className="flex flex-col gap-2.5">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-28 w-full rounded-xl" />
        ))}
      </div>
    </div>
  )
}
