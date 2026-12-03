import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export default function ReportsLoading() {
  return (
    <div className="animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      {/* 0. AI Cashflow Export Card Skeleton */}
      <div className="mb-4 p-3 sm:p-5 rounded-xl glass flex flex-col gap-3 sm:gap-4">
        <div className="flex items-start justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <Skeleton className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg shrink-0 glass-strong" />
            <div className="min-w-0 flex flex-col gap-1">
              <Skeleton className="h-3.5 sm:h-4 w-36 sm:w-44 rounded-md glass-strong" />
              <Skeleton className="h-3 w-full max-w-72 rounded-md glass-strong" />
            </div>
          </div>
          <Skeleton className="h-8 w-8 sm:w-20 rounded-md shrink-0 glass-strong" />
        </div>
      </div>

      <div className="flex flex-col gap-6">
        {/* 1. Header with Title & Action Buttons */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-col gap-1.5 min-w-0">
          <Skeleton className="h-6 w-36 rounded-md" />
          <Skeleton className="h-3.5 w-56 max-w-full rounded-md" />
        </div>

        <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
          <Skeleton className="h-8 w-16 rounded-xl" />
          <Skeleton className="h-8 w-24 rounded-xl" />
        </div>
      </div>

      {/* 2. Period Selector + Filter Row */}
      <div className="flex flex-col gap-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="grid grid-cols-2 sm:grid-cols-4 p-1 glass-soft rounded-xl gap-1 flex-1">
            <Skeleton className="h-8 rounded-lg glass" />
            <Skeleton className="h-8 rounded-lg glass" />
            <Skeleton className="h-8 rounded-lg glass" />
            <Skeleton className="h-8 rounded-lg glass" />
          </div>
          <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
            <Skeleton className="h-10 flex-1 sm:w-44 rounded-xl glass-soft" />
            <Skeleton className="h-10 w-24 rounded-xl glass-soft shrink-0" />
          </div>
        </div>
      </div>

      {/* 3. 4 Health Scorecard Metric Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="p-4 rounded-xl glass flex flex-col justify-between gap-2 min-w-0"
          >
            <div className="flex items-center justify-between gap-1 min-h-7">
              <Skeleton className="h-3 w-20 rounded-md glass-strong" />
              <Skeleton className="w-3.5 h-3.5 rounded glass-strong shrink-0" />
            </div>
            <Skeleton className="h-6 w-28 max-w-full rounded-md mt-1 glass-strong" />
            <Skeleton className="h-4 w-20 rounded-full glass-strong" />
          </div>
        ))}
      </div>

      {/* 4. Smart Insights */}
      <div className="p-5 glass rounded-xl flex flex-col gap-3.5 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
          <div className="flex items-center gap-2">
            <Skeleton className="w-6 h-6 rounded-md glass-strong shrink-0" />
            <Skeleton className="h-3.5 w-32 rounded-md glass-strong" />
          </div>
          <Skeleton className="h-3 w-40 rounded-md glass-strong" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="glass-soft p-3.5 rounded-xl flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Skeleton className="w-6 h-6 rounded-lg glass shrink-0" />
                  <Skeleton className="h-3 w-24 rounded-md glass" />
                </div>
                <Skeleton className="h-5 w-14 rounded-md glass shrink-0" />
              </div>
              <Skeleton className="h-3 w-full rounded-md glass" />
              <Skeleton className="h-3 w-4/5 rounded-md glass" />
            </div>
          ))}
        </div>
      </div>

      {/* 5. Period Comparison */}
      <div className="p-5 glass rounded-xl flex flex-col gap-4 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Skeleton className="w-4 h-4 rounded-md glass-strong shrink-0" />
            <Skeleton className="h-4 w-36 rounded-md glass-strong" />
          </div>
          <Skeleton className="h-3 w-32 rounded-md glass-strong" />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="glass-soft p-3 rounded-lg flex flex-col gap-1 min-w-0 overflow-hidden">
              <Skeleton className="h-2.5 w-16 rounded-md glass" />
              <Skeleton className="h-4 w-24 max-w-full rounded-md glass" />
              <div className="pt-1 border-t border-border/40 mt-0.5">
                <Skeleton className="h-2.5 w-full rounded-md glass" />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 6. Cashflow Trend Chart */}
      <div className="p-5 glass rounded-xl flex flex-col gap-4 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Skeleton className="h-4 w-36 rounded-md glass-strong" />
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5">
              <Skeleton className="w-2 h-2 rounded-full glass-strong" />
              <Skeleton className="h-2.5 w-10 rounded-md glass-strong" />
            </div>
            <div className="flex items-center gap-1.5">
              <Skeleton className="w-2 h-2 rounded-full glass-strong" />
              <Skeleton className="h-2.5 w-10 rounded-md glass-strong" />
            </div>
          </div>
        </div>
        <Skeleton className="h-[200px] w-full rounded-xl glass-strong" />
      </div>

      {/* 7. Donut + Category Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 p-5 glass rounded-xl flex flex-col items-center justify-between gap-4 min-w-0">
          <div className="w-full flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Skeleton className="w-4 h-4 rounded-md glass-strong shrink-0" />
              <Skeleton className="h-4 w-36 rounded-md glass-strong" />
            </div>
          </div>
          <Skeleton className="h-8 w-48 max-w-full rounded-xl glass-soft" />
          <Skeleton className="h-[240px] w-[240px] max-w-full rounded-full glass-strong" />
          <Skeleton className="h-2.5 w-40 rounded-md glass-strong" />
        </div>
        <div className="lg:col-span-7 p-5 glass rounded-xl flex flex-col gap-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-4 w-36 rounded-md glass-strong" />
            <Skeleton className="h-3 w-20 rounded-md glass-strong" />
          </div>
          <div className="flex flex-col gap-2.5">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="glass-soft p-2.5 rounded-lg flex flex-col gap-1.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Skeleton className="w-2.5 h-2.5 rounded-full glass shrink-0" />
                    <Skeleton className="w-6 h-6 rounded-md glass shrink-0" />
                    <Skeleton className="h-3 w-24 rounded-md glass" />
                  </div>
                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                    <Skeleton className="h-3 w-16 rounded-md glass" />
                    <Skeleton className="h-2.5 w-10 rounded-md glass" />
                  </div>
                </div>
                <Skeleton className="h-1.5 w-full rounded-full glass" />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 8. Account Utilization + Top Expenses */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="p-5 glass rounded-xl flex flex-col gap-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-4 w-32 rounded-md glass-strong" />
            <Skeleton className="h-3 w-14 rounded-md glass-strong" />
          </div>
          <div className="flex flex-col gap-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="flex flex-col gap-1.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Skeleton className="w-6 h-6 rounded-md glass-strong shrink-0" />
                    <Skeleton className="h-3 w-24 rounded-md glass-strong" />
                  </div>
                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                    <Skeleton className="h-3 w-16 rounded-md glass-strong" />
                    <Skeleton className="h-2.5 w-8 rounded-md glass-strong" />
                  </div>
                </div>
                <Skeleton className="h-1.5 w-full rounded-full glass-strong" />
              </div>
            ))}
          </div>
        </div>
        <div className="p-5 glass rounded-xl flex flex-col gap-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-4 w-32 rounded-md glass-strong" />
            <Skeleton className="w-4 h-4 rounded glass-strong shrink-0" />
          </div>
          <div className="flex flex-col divide-y divide-border/40">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <Skeleton className="w-8 h-8 rounded-lg glass-strong shrink-0" />
                  <div className="flex flex-col gap-1 min-w-0">
                    <Skeleton className="h-3 w-28 rounded-md glass-strong" />
                    <Skeleton className="h-2.5 w-20 rounded-md glass-strong" />
                  </div>
                </div>
                <Skeleton className="h-3 w-20 rounded-md glass-strong shrink-0" />
              </div>
            ))}
          </div>
        </div>
      </div>
      </div>
    </div>
  )
}
