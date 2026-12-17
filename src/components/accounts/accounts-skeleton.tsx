import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export function AccountsSkeleton() {
  return (
    <div className="flex flex-col gap-5 animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      {/* Header (1:1 with AccountsManager) */}
      <div className="flex flex-col gap-1.5">
        <Skeleton className="h-7 w-32 rounded-md" />
        <Skeleton className="h-3 w-48 rounded-md" />
      </div>

      {/* Total Liquidity Banner Card (1:1 with AccountsManager) */}
      <div className="glass-strong p-5 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0 flex flex-col gap-1">
          <Skeleton className="h-2.5 w-32 rounded-md" />
          <Skeleton className="h-8 sm:h-9 w-52 sm:w-60 rounded-lg mt-0.5" />
          <Skeleton className="h-3 w-40 rounded-md mt-0.5" />
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2 shrink-0">
          <Skeleton className="h-8 w-8 rounded-lg" />
          <Skeleton className="h-8 w-24 rounded-lg" />
          <Skeleton className="h-8 w-28 rounded-lg" />
        </div>
      </div>

      {/* Account List Grid (1:1 with AccountCard) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="glass flex items-center justify-between p-4 rounded-xl"
          >
            <div className="flex items-center gap-3 min-w-0">
              <Skeleton className="w-9 h-9 rounded-lg shrink-0" />
              <div className="flex flex-col gap-1.5 min-w-0">
                <Skeleton className="h-3.5 w-28 sm:w-36 rounded-md" />
                <Skeleton className="h-2.5 w-20 sm:w-24 rounded-md" />
              </div>
            </div>

            <div className="flex items-center gap-2 min-w-0 ml-3">
              <div className="flex flex-col items-end min-w-0 gap-1">
                <Skeleton className="h-4 w-20 sm:w-24 rounded-md" />
                <Skeleton className="h-2.5 w-14 rounded-md" />
              </div>
              <Skeleton className="w-4 h-4 rounded shrink-0" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
