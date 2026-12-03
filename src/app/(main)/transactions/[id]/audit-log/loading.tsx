import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export default function TransactionAuditLogLoading() {
  return (
    <div className="flex flex-col gap-5 max-w-lg mx-auto animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      {/* Back Link Skeleton */}
      <div>
        <Skeleton className="h-4 w-32 rounded-md" />
      </div>

      {/* Title & Subtitle Skeleton */}
      <div className="flex flex-col gap-0.5">
        <Skeleton className="h-6 w-44 rounded-md" />
        <Skeleton className="h-3.5 w-72 max-w-full rounded-md" />
      </div>

      {/* Log Entry Cards Skeleton */}
      <div className="flex flex-col gap-3">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="p-4 rounded-xl glass flex flex-col gap-2.5"
          >
            {/* Badge + Title row */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Skeleton className="h-5 w-16 rounded-md glass-strong" />
                <Skeleton className="h-4 w-28 rounded-md glass-strong" />
              </div>
              <Skeleton className="h-3.5 w-32 rounded-md glass-strong shrink-0" />
            </div>

            {/* Summary text */}
            <Skeleton className="h-3.5 w-full rounded-md glass-strong" />
            <Skeleton className="h-3.5 w-4/5 rounded-md glass-strong" />

            {/* Changes diff block */}
            {i === 1 && (
              <div className="p-2.5 rounded-lg glass-soft flex flex-col gap-1">
                <div className="flex items-start justify-between gap-2">
                  <Skeleton className="h-3 w-16 rounded glass shrink-0" />
                  <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
                    <Skeleton className="h-3 w-16 rounded glass" />
                    <Skeleton className="h-3 w-3 rounded glass" />
                    <Skeleton className="h-3 w-20 rounded glass" />
                  </div>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <Skeleton className="h-3 w-12 rounded glass shrink-0" />
                  <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
                    <Skeleton className="h-3 w-14 rounded glass" />
                    <Skeleton className="h-3 w-3 rounded glass" />
                    <Skeleton className="h-3 w-14 rounded glass" />
                  </div>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
