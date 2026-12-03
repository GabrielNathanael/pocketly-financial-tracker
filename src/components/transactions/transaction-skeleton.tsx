'use client'

import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

interface TransactionSkeletonListProps {
  count?: number
}

export function TransactionSkeletonList({ count = 5 }: TransactionSkeletonListProps) {
  return (
    <div className="flex flex-col gap-4 animate-in fade-in-50 duration-200">
      <div className="flex flex-col gap-1.5">
        {/* Group Header Skeleton */}
        <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-0.5 px-1">
          <Skeleton className="h-3.5 w-32 rounded-md" />
          <Skeleton className="h-3.5 w-20 rounded-md" />
        </div>

        {/* Cards Skeleton */}
        <div className="flex flex-col gap-1.5">
          {Array.from({ length: count }).map((_, i) => (
            <div
              key={i}
              className="glass flex items-center justify-between p-3 sm:p-3.5 rounded-xl"
            >
              {/* Left side: Icon + Titles */}
              <div className="flex items-center gap-3 min-w-0">
                <Skeleton className="w-8 h-8 rounded-lg shrink-0 glass-soft" />
                <div className="flex flex-col gap-1.5 min-w-0">
                  <Skeleton className="h-3.5 w-28 sm:w-36 rounded-md glass-soft" />
                  <Skeleton className="h-2.5 w-20 sm:w-28 rounded-md glass-soft" />
                </div>
              </div>

              {/* Right side: Amount + Date */}
              <div className="ml-3 flex shrink-0 flex-col items-end gap-1">
                <Skeleton className="h-4 w-24 rounded-md glass-soft sm:w-28" />
                <Skeleton className="h-2.5 w-14 rounded-md glass-soft" />
                <Skeleton className="h-2 w-10 rounded-md glass-soft" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
