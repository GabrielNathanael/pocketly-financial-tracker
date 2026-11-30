import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export default function DashboardLoading() {
  return (
    <div className="flex flex-col gap-6 animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      {/* 0. Compact Due Banner Skeleton */}
      <div className="p-3 sm:p-3.5 rounded-xl glass shadow-2xs flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <Skeleton className="w-6 h-6 rounded-lg glass-strong" />
          <Skeleton className="h-3.5 w-36 sm:w-48 rounded-md glass-strong" />
        </div>
        <Skeleton className="h-6 w-16 rounded-md glass-strong" />
      </div>

      {/* 1. Main Aggregate Balance Card Skeleton */}
      <div className="p-5 sm:p-6 rounded-2xl glass-strong shadow-2xs flex flex-col gap-4">
        <div className="flex items-start justify-between">
          <div className="flex flex-col gap-1.5">
            <Skeleton className="h-3 w-28 rounded-md" />
            <Skeleton className="h-8 sm:h-9 w-48 sm:w-60 rounded-lg" />
          </div>
          <Skeleton className="h-7 w-16 rounded-lg" />
        </div>

        {/* Income / Expense Stats 2 Columns */}
        <div className="grid grid-cols-2 gap-3 pt-3 border-t border-border">
          <div className="p-3 rounded-xl glass-soft flex flex-col gap-1">
            <Skeleton className="h-2.5 w-16 rounded-md glass" />
            <Skeleton className="h-4 sm:h-5 w-24 rounded-md glass" />
          </div>
          <div className="p-3 rounded-xl glass-soft flex flex-col gap-1">
            <Skeleton className="h-2.5 w-16 rounded-md glass" />
            <Skeleton className="h-4 sm:h-5 w-24 rounded-md glass" />
          </div>
        </div>
      </div>

      {/* 2. Chart Widget Card Skeleton */}
      <div className="p-4 sm:p-5 rounded-2xl glass shadow-2xs flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <Skeleton className="h-4 w-32 rounded-md glass-strong" />
          <Skeleton className="h-7 w-24 rounded-lg glass-strong" />
        </div>
        <Skeleton className="h-40 sm:h-48 w-full rounded-xl glass-strong" />
      </div>

      {/* 3. Accounts Widget Skeleton */}
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between px-1">
          <Skeleton className="h-4 w-28 rounded-md" />
          <Skeleton className="h-3 w-16 rounded-md" />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="p-3 rounded-xl glass flex items-center justify-between"
            >
              <div className="flex items-center gap-2">
                <Skeleton className="w-7 h-7 rounded-lg glass-strong" />
                <div className="flex flex-col gap-1">
                  <Skeleton className="h-3 w-16 rounded-md glass-strong" />
                  <Skeleton className="h-2.5 w-12 rounded-md glass-strong" />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 4. Recent Transactions Skeleton */}
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between px-1">
          <Skeleton className="h-4 w-32 rounded-md" />
          <Skeleton className="h-3 w-16 rounded-md" />
        </div>
        <div className="flex flex-col gap-2">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="flex items-center justify-between p-3 rounded-xl glass shadow-2xs"
            >
              <div className="flex items-center gap-3">
                <Skeleton className="w-8 h-8 rounded-lg glass-strong" />
                <div className="flex flex-col gap-1">
                  <Skeleton className="h-3.5 w-28 rounded-md glass-strong" />
                  <Skeleton className="h-2.5 w-18 rounded-md glass-strong" />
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
