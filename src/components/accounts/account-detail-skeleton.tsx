import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export function AccountDetailSkeleton() {
  return (
    <div className="flex flex-col gap-5 max-w-2xl mx-auto animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      {/* Back button */}
      <div>
        <Skeleton className="h-4 w-28 rounded-md" />
      </div>

      {/* Hero Account Overview Card */}
      <div className="glass-strong p-5 sm:p-6 rounded-2xl flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Skeleton className="w-10 h-10 rounded-xl" />
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-5 w-36 rounded-md" />
              <Skeleton className="h-3 w-20 rounded-md" />
            </div>
          </div>
          <Skeleton className="h-6 w-16 rounded-full" />
        </div>

        <div className="flex flex-col gap-1 pt-2 border-t border-border">
          <Skeleton className="h-3 w-24 rounded-md" />
          <Skeleton className="h-8 w-44 rounded-lg" />
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2 pt-2 border-t border-border">
          <Skeleton className="h-9 flex-1 rounded-xl" />
          <Skeleton className="h-9 w-20 rounded-xl" />
        </div>
      </div>

      {/* Mutations Section Skeleton */}
      <div className="flex flex-col gap-3">
        <Skeleton className="h-4 w-32 rounded-md" />
        <div className="flex flex-col gap-2">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="glass p-3.5 rounded-xl flex items-center justify-between"
            >
              <div className="flex items-center gap-3">
                <Skeleton className="w-8 h-8 rounded-lg glass-strong" />
                <div className="flex flex-col gap-1">
                  <Skeleton className="h-3.5 w-28 rounded-md glass-strong" />
                  <Skeleton className="h-2.5 w-16 rounded-md glass-strong" />
                </div>
              </div>
              <Skeleton className="h-4 w-20 rounded-md glass-strong" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
