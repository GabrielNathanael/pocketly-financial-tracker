import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export default function AuditLogLoading() {
  return (
    <div className="flex flex-col gap-5 animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      {/* Header */}
      <div className="flex flex-col gap-1.5">
        <Skeleton className="h-6 w-36 rounded-md" />
        <Skeleton className="h-3.5 w-60 rounded-md" />
      </div>

      {/* Filter / Search Bar */}
      <div className="flex items-center gap-2 p-3 rounded-xl glass-soft shadow-2xs">
        <Skeleton className="h-8 flex-1 rounded-lg glass" />
        <Skeleton className="h-8 w-28 rounded-lg glass" />
      </div>

      {/* Logs List */}
      <div className="flex flex-col gap-2.5">
        {[1, 2, 3, 4, 5].map((i) => (
          <div
            key={i}
            className="p-3.5 rounded-xl glass flex items-center justify-between shadow-2xs"
          >
            <div className="flex items-center gap-3">
              <Skeleton className="w-8 h-8 rounded-lg glass-strong" />
              <div className="flex flex-col gap-1.5">
                <Skeleton className="h-3.5 w-36 rounded-md glass-strong" />
                <Skeleton className="h-2.5 w-24 rounded-md glass-strong" />
              </div>
            </div>
            <Skeleton className="h-4 w-20 rounded-md glass-strong" />
          </div>
        ))}
      </div>
    </div>
  )
}
