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

/** Single transaction card — mirrors TransactionCard at every breakpoint:
    category line, then description + account chip lines stacked with
    mt-0.5/gap-0.5 (tags row omitted, it is variable-height). Bar heights use
    the real text line-boxes (16/20px category, ~16px meta, ~19px account
    chip, 16/20px amount) so the loaded card does not jump. */
export function TransactionCardSkeleton() {
  return (
    <div className="glass flex items-center justify-between p-3 sm:p-3.5 rounded-xl">
      {/* Left side: category icon + category / description / account */}
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <Skeleton className="w-8 h-8 rounded-lg shrink-0" />
        <div className="flex min-w-0 flex-1 flex-col">
          <Skeleton className="h-4 w-28 max-w-full rounded-md sm:h-5 sm:w-36" />
          <div className="mt-0.5 flex flex-col gap-0.5">
            <Skeleton className="h-4 w-32 max-w-full rounded-md sm:w-44" />
            {/* Account pill(s): split-payment cards show one pill per account
                (max 3, then +n) on this same line when they fit, so a second
                pill placeholder keeps the loaded height stable on wider
                screens without reserving a wrapped second line on mobile. */}
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <div className="glass-soft flex h-5 w-28 max-w-full shrink-0 items-center gap-1.5 rounded-full px-2 sm:w-36">
                <Skeleton className="h-3 w-3 shrink-0 rounded-sm glass-strong" />
                <Skeleton className="h-2.5 w-20 max-w-full rounded-full glass-strong sm:w-28" />
              </div>
              <div className="glass-soft hidden h-5 w-20 shrink-0 items-center gap-1.5 rounded-full px-2 min-[480px]:flex">
                <Skeleton className="h-3 w-3 shrink-0 rounded-sm glass-strong" />
                <Skeleton className="h-2.5 w-10 max-w-full rounded-full glass-strong" />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Right side: amount + date + time */}
      <div className="ml-3 flex shrink-0 flex-col items-end">
        <Skeleton className="h-4 w-20 rounded-md sm:h-5 sm:w-26" />
        <Skeleton className="h-3 w-14 rounded-md" />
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
