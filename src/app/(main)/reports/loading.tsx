import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export default function ReportsLoading() {
  return (
    <div className="animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <div className="flex flex-col gap-6">
        {/* 1. Header with Title & Action Buttons (AI export + PDF) */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-col gap-1.5 min-w-0">
            <Skeleton className="h-8 w-44 rounded-md sm:h-9" />
            <Skeleton className="h-4 w-64 max-w-full rounded-md" />
          </div>
          <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
            <Skeleton className="h-8 w-28 rounded-xl" />
            <Skeleton className="h-8 w-24 rounded-xl" />
          </div>
        </div>

        {/* 2. Period Selector + Tag Filter + Exclude Row */}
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

        {/* 3. KPI Cards: label, figure, prior-period delta */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="p-4 glass rounded-xl flex flex-col gap-1.5 min-w-0"
            >
              <div className="flex min-h-7 items-center">
                <Skeleton className="h-3 w-20 rounded-md glass-strong" />
              </div>
              <div className="flex min-h-7 items-center">
                <Skeleton className="h-6 w-28 max-w-full rounded-md glass-strong" />
              </div>
              <div className="flex items-center gap-1">
                <Skeleton className="h-2.5 w-16 rounded-md glass-strong" />
                <Skeleton className="h-2.5 w-10 rounded-md glass-strong" />
              </div>
            </div>
          ))}
        </div>

        {/* 4. Smart Insights carousel: one slide visible (1 card mobile, 2 on md+) */}
        <div className="p-5 glass rounded-xl flex flex-col gap-3.5 min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
            <div className="flex items-center gap-2">
              <Skeleton className="w-6 h-6 rounded-md glass-strong shrink-0" />
              <Skeleton className="h-3.5 w-32 rounded-md glass-strong" />
            </div>
            <Skeleton className="h-8 w-36 max-w-full rounded-lg glass-strong" />
          </div>
          <div className="overflow-hidden">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {[1, 2].map((i) => (
                <div
                  key={i}
                  className={`glass-soft p-3.5 rounded-xl flex-col gap-2.5 ${i === 1 ? 'flex' : 'hidden md:flex'}`}
                >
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
          <div className="flex items-center justify-center gap-1.5 pt-1">
            <Skeleton className="h-1.5 w-5 rounded-full" />
            <Skeleton className="h-1.5 w-1.5 rounded-full" />
            <Skeleton className="h-1.5 w-1.5 rounded-full" />
          </div>
        </div>

        {/* 5. Cashflow Trend Chart */}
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

        {/* 6. Donut + Category Breakdown */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 p-5 glass rounded-xl flex flex-col items-center justify-between gap-4 min-w-0">
            <div className="w-full flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Skeleton className="w-4 h-4 rounded-md glass-strong shrink-0" />
                <Skeleton className="h-4 w-36 rounded-md glass-strong" />
              </div>
            </div>
            <Skeleton className="h-8 w-60 max-w-full rounded-xl glass-soft" />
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

        {/* 7. Spending Calendar: one month per view */}
        <div className="p-5 glass rounded-xl flex flex-col gap-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Skeleton className="w-4 h-4 rounded glass-strong shrink-0" />
              <Skeleton className="h-3.5 w-36 rounded-md glass-strong" />
            </div>
            <Skeleton className="h-7 w-28 rounded-lg glass-strong" />
          </div>
          <div className="overflow-x-auto pb-2">
            <div className="w-full shrink-0">
              <div className="mx-auto w-full max-w-[640px] px-1">
                <Skeleton className="h-3 w-24 rounded-md glass-strong" />
                <div className="grid grid-cols-7 gap-1 mt-2">
                  {Array.from({ length: 7 }).map((_, i) => (
                    <Skeleton key={i} className="h-2 rounded glass-strong" />
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1 mt-1">
                  {Array.from({ length: 35 }).map((_, i) => (
                    <Skeleton key={i} className="h-9 sm:h-10 rounded-md glass-strong" />
                  ))}
                </div>
              </div>
            </div>
          </div>
          <div className="flex justify-center">
            <Skeleton className="h-2.5 w-56 max-w-full rounded-md glass-strong" />
          </div>
        </div>

        {/* 8. Account Utilization */}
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
      </div>
    </div>
  )
}
