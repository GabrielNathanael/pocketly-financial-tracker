'use client'

import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

/** Day-group header row (date label left, day-net amount right) — matches TransactionList. */
export function TransactionGroupHeaderSkeleton() {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-0.5 px-1">
      <Skeleton className="h-3 w-28 sm:w-32 rounded-md" />
      <Skeleton className="h-3 w-20 sm:w-24 rounded-md" />
    </div>
  )
}

/** Single transaction card — mirrors TransactionCard at every breakpoint. */
export function TransactionCardSkeleton() {
  return (
    <div className="glass flex items-center justify-between p-3 sm:p-3.5 rounded-xl">
      {/* Left side: category icon + name/subline */}
      <div className="flex items-center gap-3 min-w-0">
        <Skeleton className="w-8 h-8 rounded-lg shrink-0" />
        <div className="flex flex-col gap-1.5 min-w-0">
          <Skeleton className="h-3.5 sm:h-4 w-28 sm:w-36 rounded-md" />
          <Skeleton className="h-2.5 w-32 sm:w-44 rounded-md" />
        </div>
      </div>

      {/* Right side: amount + date + time */}
      <div className="ml-3 flex shrink-0 flex-col items-end gap-1">
        <Skeleton className="h-3.5 sm:h-4 w-20 sm:w-26 rounded-md" />
        <Skeleton className="h-2.5 w-14 rounded-md" />
        <Skeleton className="h-2.5 w-10 rounded-md" />
      </div>
    </div>
  )
}

interface TransactionSkeletonListProps {
  count?: number
}

export function TransactionSkeletonList({ count = 5 }: TransactionSkeletonListProps) {
  return (
    <div className="flex flex-col gap-4 animate-in fade-in-50 duration-200">
      <div className="flex flex-col gap-1.5">
        <TransactionGroupHeaderSkeleton />

        <div className="flex flex-col gap-1.5">
          {Array.from({ length: count }).map((_, i) => (
            <TransactionCardSkeleton key={i} />
          ))}
        </div>
      </div>
    </div>
  )
}
