import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { TransactionCardSkeleton } from '@/components/transactions/transaction-skeleton'

export default function DashboardLoading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-live="polite">
      {/* 0. Compact Due Banner Skeleton — mirrors CompactDueBanner's shared
          geometry in every state (stacked on mobile, row from sm): icon +
          wrapping title/detail lines + full-width CTA. The second detail
          line exists on mobile only, where the real sentence wraps. */}
      <div className="p-3.5 sm:p-4 rounded-2xl glass flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-1 items-center gap-3 min-w-0">
          <Skeleton className="w-9 h-9 rounded-xl glass-soft shrink-0" />
          <div className="flex flex-1 flex-col gap-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Skeleton className="h-3.5 w-32 sm:w-40 rounded-md glass-soft" />
              <Skeleton className="h-5 w-20 rounded-md glass-soft" />
            </div>
            <Skeleton className="h-2.5 w-44 sm:w-56 rounded-md glass-soft" />
            <Skeleton className="h-2.5 w-28 rounded-md glass-soft sm:hidden" />
          </div>
        </div>
        <Skeleton className="h-9 w-full sm:w-32 rounded-xl glass-soft shrink-0" />
      </div>

      {/* 1. Main Aggregate Balance Card Skeleton */}
      <div className="flex flex-col gap-3">
        <div className="p-5 sm:p-6 rounded-xl glass-soft flex flex-col gap-4">
          {/* Header row */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <Skeleton className="h-3 w-28 rounded-md" />
              <Skeleton className="h-5 w-5 rounded-md" />
            </div>
            <Skeleton className="h-3.5 w-24 rounded-md shrink-0" />
          </div>

          {/* Big balance */}
          <div className="flex flex-col gap-1 min-w-0">
            <Skeleton className="h-9 sm:h-10 w-52 sm:w-64 rounded-lg" />
            <Skeleton className="h-3 w-32 rounded-md" />
          </div>

          {/* Income / Expense 2 columns */}
          <div className="grid grid-cols-2 gap-3 pt-3 border-t border-border">
            <div className="flex flex-col gap-1 min-w-0">
              <div className="flex items-center gap-1">
                <Skeleton className="w-4 h-4 rounded-full shrink-0" />
                <Skeleton className="h-2.5 w-20 rounded-md" />
              </div>
              <Skeleton className="h-4 sm:h-5 w-24 rounded-md" />
            </div>
            <div className="flex flex-col gap-1 min-w-0">
              <div className="flex items-center gap-1">
                <Skeleton className="w-4 h-4 rounded-full shrink-0" />
                <Skeleton className="h-2.5 w-20 rounded-md" />
              </div>
              <Skeleton className="h-4 sm:h-5 w-24 rounded-md" />
            </div>
          </div>
        </div>
      </div>

      {/* 2. Cashflow Chart Widget Skeleton */}
      <div className="p-4 sm:p-5 rounded-xl glass flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Skeleton className="w-8 h-8 rounded-lg glass-soft shrink-0" />
            <div className="flex flex-col gap-1">
              <Skeleton className="h-3 w-36 rounded-md glass-soft" />
              <Skeleton className="h-2.5 w-28 rounded-md glass-soft" />
            </div>
          </div>
          <div className="flex items-center gap-1.5 w-full sm:w-auto">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-7 flex-1 sm:flex-none sm:w-20 rounded-md glass-soft" />
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className={`p-2.5 sm:p-3 rounded-lg glass flex flex-col gap-1 min-w-0 ${i === 3 ? 'col-span-2 sm:col-span-1' : ''}`}
            >
              <Skeleton className="h-2.5 w-14 rounded-md glass-soft" />
              <Skeleton className="h-4 w-20 rounded-md glass-soft" />
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between pt-1 border-t border-border">
          <div className="grid grid-cols-2 w-full sm:w-auto p-0.5 glass-soft rounded-lg gap-0.5">
            <Skeleton className="h-7 sm:w-28 rounded-md glass-soft" />
            <Skeleton className="h-7 sm:w-28 rounded-md glass-soft" />
          </div>
        </div>

        <div className="flex flex-col gap-4">
          {[1, 2].map((i) => (
            <div key={i} className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <Skeleton className="h-3 w-24 rounded-md glass-soft" />
                <Skeleton className="h-3 w-20 rounded-md glass-soft" />
              </div>
              <div className="w-full bg-secondary h-3 rounded-full overflow-hidden border border-border">
                <Skeleton className="h-full w-2/3 rounded-full glass-soft" />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 3. Safe To Spend Widget Skeleton */}
      <div className="glass relative isolate flex flex-col overflow-hidden rounded-2xl p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex flex-col gap-1.5">
            <Skeleton className="h-4 w-36 rounded-md glass-soft" />
            <Skeleton className="h-3 w-20 rounded-md glass-soft" />
          </div>
          <Skeleton className="h-3.5 w-14 rounded-md glass-soft shrink-0" />
        </div>

        <div className="mt-2 flex flex-col gap-4 sm:mt-3">
          <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
            <div className="order-2 flex min-w-0 flex-col items-center gap-2 sm:order-1 sm:items-start">
              <div className="flex items-end gap-2">
                <Skeleton className="h-8 sm:h-10 w-40 sm:w-52 rounded-lg glass-soft" />
                <Skeleton className="h-4 w-14 rounded-md glass-soft mb-1" />
              </div>
              <Skeleton className="h-3.5 w-28 rounded-md glass-soft" />
            </div>
            <Skeleton className="order-1 h-24 w-24 shrink-0 rounded-2xl glass-soft sm:order-2 sm:h-28 sm:w-28" />
          </div>

          <div className="grid grid-cols-1 gap-2 border-t border-border/50 pt-4 sm:grid-cols-2 sm:gap-x-8 sm:gap-y-2">
            <div className="flex items-center justify-between gap-3 min-w-0">
              <Skeleton className="h-3.5 w-28 rounded-md glass-soft" />
              <Skeleton className="h-4 w-24 rounded-md glass-soft" />
            </div>
            <div className="flex items-center justify-between gap-3 min-w-0">
              <Skeleton className="h-3.5 w-32 rounded-md glass-soft" />
              <Skeleton className="h-4 w-24 rounded-md glass-soft" />
            </div>
          </div>
        </div>
      </div>

      {/* 4. Pinned Transactions Widget Skeleton */}
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between px-0.5">
          <div className="flex items-center gap-1.5">
            <Skeleton className="h-3.5 w-3.5 rounded-sm" />
            <Skeleton className="h-3 w-32 rounded-md" />
          </div>
          <div className="hidden sm:flex items-center gap-1">
            <Skeleton className="h-6 w-6 rounded-md" />
            <Skeleton className="h-6 w-6 rounded-md" />
          </div>
        </div>
        <div className="flex items-center gap-2.5 overflow-x-auto pb-2 pt-0.5 no-scrollbar">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="relative min-w-40 sm:min-w-47.5 shrink-0 p-3.5 rounded-xl glass flex flex-col justify-between gap-3"
            >
              <div className="flex flex-col gap-1 pr-4">
                <Skeleton className="h-3 w-24 rounded-md glass-soft" />
                <div className="flex items-center gap-1.5">
                  <Skeleton className="h-2.5 w-14 rounded-md glass-soft" />
                  <Skeleton className="h-5 w-20 rounded-full glass-soft" />
                </div>
              </div>
              <div className="flex items-center justify-between pt-2.5 border-t border-border">
                <Skeleton className="h-3 w-20 rounded-md glass-soft" />
                <Skeleton className="w-5 h-5 rounded glass-soft" />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 5. Accounts Widget Skeleton */}
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2 px-0.5 flex-wrap">
          <Skeleton className="h-3 w-28 rounded-md" />
          <div className="flex items-center gap-2 sm:gap-2.5 ml-auto">
            <div className="hidden sm:flex items-center gap-1">
              <Skeleton className="h-6 w-6 rounded-md" />
              <Skeleton className="h-6 w-6 rounded-md" />
            </div>
            <Skeleton className="h-3 w-14 rounded-md" />
            <Skeleton className="h-3 w-20 rounded-md" />
          </div>
        </div>
        <div className="flex items-center gap-2.5 overflow-x-auto pb-1.5 -mx-4 px-4 sm:mx-0 sm:px-0 no-scrollbar">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="flex flex-col justify-between p-3.5 rounded-xl glass shrink-0 w-44 sm:w-48 h-28"
            >
              <div className="flex items-center justify-between mb-2">
                <Skeleton className="w-7 h-7 rounded-md glass-soft" />
                <Skeleton className="h-4 w-10 rounded glass-soft" />
              </div>
              <div className="flex flex-col gap-1 min-w-0">
                <Skeleton className="h-3 w-20 rounded-md glass-soft" />
                <Skeleton className="h-4 w-28 rounded-md glass-soft" />
              </div>
            </div>
          ))}
          <div className="flex flex-col items-center justify-center p-3.5 rounded-xl border border-dashed border-border-strong shrink-0 w-28 h-28 gap-1">
            <Skeleton className="w-8 h-8 rounded-full glass-soft" />
            <Skeleton className="h-3 w-12 rounded-md glass-soft" />
          </div>
        </div>
      </div>

      {/* 6. Budget Overview Widget Skeleton */}
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between px-0.5">
          <Skeleton className="h-3 w-28 rounded-md" />
          <Skeleton className="h-3 w-20 rounded-md" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {[1, 2, 3].map((i) => (
            <div key={i} className="p-3.5 rounded-xl glass flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 min-w-0">
                  <Skeleton className="w-6 h-6 rounded-md glass-soft shrink-0" />
                  <Skeleton className="h-3 w-16 rounded-md glass-soft" />
                  <Skeleton className="h-3 w-8 rounded glass-soft" />
                </div>
                <Skeleton className="h-3 w-8 rounded-md glass-soft shrink-0" />
              </div>
              <div className="w-full h-1.5 bg-border rounded-full overflow-hidden">
                <Skeleton className="h-full w-2/3 rounded-full glass-soft" />
              </div>
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <Skeleton className="h-2.5 w-16 rounded-md glass-soft" />
                <Skeleton className="h-2.5 w-16 rounded-md glass-soft" />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 7. Recent Transactions Skeleton — shared card skeleton, mirrors
          TransactionCard (also used in the Transactions list) */}
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between px-0.5">
          <Skeleton className="h-3 w-32 rounded-md" />
          <Skeleton className="h-3 w-20 rounded-md" />
        </div>
        <div className="flex flex-col gap-1.5">
          {[1, 2, 3, 4, 5].map((i) => (
            <TransactionCardSkeleton key={i} />
          ))}
        </div>
      </div>
    </div>
  )
}
