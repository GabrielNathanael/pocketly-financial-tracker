import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export default function DebtsLoading() {
  return (
    <div
      className="flex flex-col gap-5 animate-in fade-in-50 duration-150"
      aria-busy="true"
      aria-live="polite"
    >
      {/* Header: title block + add button */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1.5 min-w-0 flex-1">
          <Skeleton className="h-8 w-44 max-w-full rounded-md sm:h-9" />
          <Skeleton className="h-4 w-60 max-w-full rounded-md" />
          <Skeleton className="h-3 w-48 max-w-full rounded-md" />
        </div>
        <Skeleton className="h-9 w-10 sm:w-28 rounded-lg shrink-0 mt-0.5" />
      </div>

      {/* Summary cards: 2 cols on mobile, 4 on lg (matches DebtsManager) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="p-3.5 sm:p-4 rounded-xl glass-strong min-w-0 flex flex-col gap-1"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <Skeleton className="w-6 h-6 sm:w-7 sm:h-7 rounded-md shrink-0" />
              <Skeleton className="h-2.5 flex-1 max-w-28 rounded-md" />
            </div>
            <Skeleton className="h-5 sm:h-6 w-24 max-w-full rounded-md mt-1" />
            <Skeleton className="h-3 w-16 max-w-full rounded-md" />
          </div>
        ))}
      </div>

      {/* View switcher (SegmentedSwitch) */}
      <Skeleton className="h-[38px] w-full sm:max-w-md rounded-xl" />

      {/* Filter bar: type switcher + add button, then status/aging selects */}
      <div className="flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center">
        <Skeleton className="h-[38px] w-full lg:w-56 rounded-xl shrink-0" />
        <div className="grid grid-cols-2 gap-2 lg:contents">
          <Skeleton className="h-9 sm:h-8 w-full lg:w-32 rounded-lg" />
          <Skeleton className="h-9 sm:h-8 w-full lg:w-40 rounded-lg" />
        </div>
      </div>

      {/* Debt cards: 1 col mobile, 2 cols from sm */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="p-4 rounded-xl glass flex flex-col gap-3 min-w-0"
          >
            {/* Identity row: icon, name + meta, status badge */}
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5 min-w-0">
                <Skeleton className="w-9 h-9 rounded-lg shrink-0 glass-soft" />
                <div className="flex flex-col gap-1 min-w-0">
                  <Skeleton className="h-4 w-36 max-w-full rounded-md glass-strong" />
                  <Skeleton className="h-4 w-24 max-w-full rounded-md glass-strong" />
                  <div className="flex items-center gap-2 mt-0.5">
                    <Skeleton className="h-2.5 w-14 rounded-md glass-strong" />
                    <Skeleton className="h-2.5 w-16 rounded-md glass-strong" />
                  </div>
                </div>
              </div>
              <Skeleton className="h-5 w-14 rounded-md shrink-0 glass-strong" />
            </div>

            {/* Thermometer: label row + bar + next installment line */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <Skeleton className="h-2.5 w-16 rounded-md glass-strong" />
                <Skeleton className="h-2.5 w-20 rounded-md glass-strong" />
              </div>
              <Skeleton className="h-1.5 w-full rounded-full glass-strong" />
              <Skeleton className="h-3 w-44 max-w-full rounded-md glass-strong" />
            </div>

            {/* Remaining / total amounts */}
            <div className="grid grid-cols-2 gap-2">
              <div className="flex flex-col gap-1 min-w-0">
                <Skeleton className="h-2.5 w-16 rounded-md glass-strong" />
                <Skeleton className="h-4 w-24 max-w-full rounded-md glass-strong" />
              </div>
              <div className="flex flex-col gap-1 items-end min-w-0">
                <Skeleton className="h-2.5 w-16 rounded-md glass-strong" />
                <Skeleton className="h-4 w-24 max-w-full rounded-md glass-strong" />
              </div>
            </div>

            {/* Interest/fee chips */}
            <div className="flex flex-wrap gap-1.5">
              <Skeleton className="h-[18px] w-24 rounded-md glass-strong" />
              <Skeleton className="h-[18px] w-20 rounded-md glass-strong" />
            </div>

            {/* Footer: mobile button full-width on top, history link below */}
            <div className="pt-2.5 border-t border-border flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
              <Skeleton className="h-3 w-24 rounded-md glass-strong" />
              <Skeleton className="h-8 w-full sm:w-32 rounded-lg glass-strong" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
