import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export default function GoalDetailLoading() {
  return (
    <div
      className="flex flex-col gap-5 animate-in fade-in-50 duration-150"
      aria-busy="true"
      aria-live="polite"
    >
      {/* Header: back button + title/subtitle on the left, history button on the right */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Skeleton className="h-10 w-10 rounded-xl border border-border shrink-0" />
          <div className="min-w-0">
            <Skeleton className="h-5 sm:h-6 w-44 rounded-md mb-1" />
            <Skeleton className="h-2.5 w-28 rounded-md" />
          </div>
        </div>
        <Skeleton className="h-10 w-10 rounded-xl border border-border shrink-0" />
      </div>

      {/* Hero: icon + status/category, percentage, segmented tracker, amount labels */}
      <div className="p-4 sm:p-5 rounded-2xl glass-strong flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Skeleton className="w-12 h-12 rounded-xl shrink-0" />
            <div className="flex flex-col gap-1.5 min-w-0">
              <div className="flex items-center gap-2">
                <Skeleton className="h-4 w-16 rounded-md" />
                <Skeleton className="h-4 w-14 rounded-md" />
              </div>
              <Skeleton className="h-2.5 w-20 rounded-md" />
            </div>
          </div>
          <div className="flex flex-col items-end gap-1 shrink-0">
            <Skeleton className="h-6 sm:h-7 w-12 rounded-md" />
            <Skeleton className="h-2.5 w-16 rounded-md" />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          {/* Segmented tracker (challenge) / progress track (regular) */}
          <div className="flex gap-1">
            {Array.from({ length: 26 }).map((_, i) => (
              <Skeleton key={i} className="h-3 flex-1 rounded-[4px]" />
            ))}
          </div>
          <div className="flex items-center justify-between">
            <Skeleton className="h-2.5 w-24 rounded-md" />
            <Skeleton className="h-2.5 w-20 rounded-md" />
          </div>
          <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex flex-col gap-1 min-w-0">
              <Skeleton className="h-2.5 w-16 rounded-md" />
              <Skeleton className="h-4 w-28 rounded-md" />
            </div>
            <div className="flex flex-col gap-1 min-w-0 sm:items-end">
              <Skeleton className="h-2.5 w-16 rounded-md" />
              <Skeleton className="h-4 w-24 rounded-md" />
            </div>
          </div>
        </div>
      </div>

      {/* Target / Schedule info: one grouped card with divided rows */}
      <div className="rounded-2xl glass divide-y divide-border/60">
        <div className="px-3 py-3 sm:px-3.5 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <Skeleton className="h-2.5 w-24 rounded-md glass-strong" />
          <Skeleton className="h-3.5 w-24 rounded-md glass-strong" />
        </div>
        <div className="px-3 py-3 sm:px-3.5 flex items-center justify-between">
          <Skeleton className="h-2.5 w-24 rounded-md glass-strong" />
          <Skeleton className="h-3.5 w-20 rounded-md glass-strong" />
        </div>
        <div className="px-3 py-3 sm:px-3.5 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <Skeleton className="h-2.5 w-28 rounded-md glass-strong" />
          <Skeleton className="h-3.5 w-24 rounded-md glass-strong" />
        </div>
        <div className="px-3 py-3 sm:px-3.5 grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1 min-w-0">
            <Skeleton className="h-2.5 w-20 rounded-md glass-strong" />
            <Skeleton className="h-3.5 w-24 rounded-md glass-strong" />
          </div>
          <div className="flex flex-col gap-1 min-w-0">
            <Skeleton className="h-2.5 w-20 rounded-md glass-strong" />
            <Skeleton className="h-3.5 w-24 rounded-md glass-strong" />
          </div>
        </div>
      </div>

      {/* Savings challenge schedule: header, stat rows, tracker, upcoming, cancel */}
      <div className="p-4 sm:p-5 rounded-2xl glass ring-1 ring-primary/30 flex flex-col gap-3">
        <div className="flex items-center gap-2.5">
          <Skeleton className="w-8 h-8 rounded-lg shrink-0" />
          <div className="flex flex-col gap-1.5 min-w-0">
            <div className="flex items-center gap-1.5">
              <Skeleton className="h-4 w-32 rounded-md" />
              <Skeleton className="h-4 w-20 rounded-md" />
            </div>
            <Skeleton className="h-2.5 w-28 rounded-md" />
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-2.5 w-28 rounded-md" />
            <Skeleton className="h-3.5 w-24 rounded-md" />
          </div>
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-2.5 w-32 rounded-md" />
            <Skeleton className="h-3.5 w-24 rounded-md" />
          </div>
        </div>
        <Skeleton className="h-3 w-56 rounded-md" />
        <div className="flex flex-col gap-1.5 pt-2 border-t border-border/60">
          <Skeleton className="h-2.5 w-24 rounded-md" />
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center justify-between gap-2">
              <Skeleton className="h-3 w-28 rounded-md" />
              <Skeleton className="h-3 w-20 rounded-md" />
              <Skeleton className="h-3 w-24 rounded-md" />
            </div>
          ))}
        </div>
        <Skeleton className="h-9 w-full rounded-xl" />
      </div>

      {/* Actions: full-width deposit button + secondary button row */}
      <div className="flex flex-col gap-2 pt-3 border-t border-border w-full">
        <Skeleton className="h-10 w-full rounded-xl" />
        <div className="flex gap-2 w-full">
          <Skeleton className="h-10 flex-1 rounded-xl border border-border" />
          <Skeleton className="h-10 flex-1 rounded-xl border border-border" />
          <Skeleton className="h-10 flex-1 rounded-xl border border-border" />
        </div>
      </div>
    </div>
  )
}
