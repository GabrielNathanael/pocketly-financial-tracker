import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export default function DebtDetailLoading() {
  return (
    <div
      className="flex flex-col gap-4 sm:gap-5 max-w-xl mx-auto w-full px-0.5 animate-in fade-in-50 duration-150"
      aria-busy="true"
      aria-live="polite"
    >
      {/* Top Navigation: back-to-debts link (left) + history icon button (right) */}
      <div className="flex items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold min-w-0">
          <Skeleton className="w-4 h-4 rounded-sm shrink-0" />
          <Skeleton className="h-3.5 w-32 max-w-full rounded-md" />
        </div>
        <Skeleton className="h-9 w-9 rounded-xl glass-soft shrink-0" />
      </div>

      {/* Main Debt Overview Card */}
      <div className="p-4 sm:p-6 rounded-2xl glass-strong flex flex-col gap-4 sm:gap-5 min-w-0">
        {/* Header with Type & Status */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Skeleton className="w-10 h-10 rounded-xl glass-soft shrink-0" />
            <div className="flex flex-col min-w-0">
              <Skeleton className="h-5 sm:h-6 w-40 sm:w-48 max-w-full rounded-md mb-1" />
              <Skeleton className="h-2.5 w-20 rounded-md" />
            </div>
          </div>
          <Skeleton className="h-5 w-16 rounded-md shrink-0" />
        </div>

        {/* Thermometer: % label + due chip, progress bar */}
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <Skeleton className="h-2.5 w-20 rounded-md" />
            <Skeleton className="h-5 w-44 max-w-full rounded-md" />
          </div>
          <Skeleton className="w-full h-2 rounded-full" />
        </div>

        {/* Amount stack: 2x2 grid (remaining, total, principal, interest+fee) */}
        <div className="grid grid-cols-2 gap-2 pt-2 sm:pt-3 border-t border-border">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="p-3 sm:p-3.5 rounded-xl glass min-w-0">
              <Skeleton className="h-2.5 w-24 max-w-full rounded-md mb-1.5 block glass-strong" />
              <Skeleton className="h-5 sm:h-6 w-28 max-w-full rounded-md block glass-strong" />
            </div>
          ))}
        </div>

        {/* Promise-to-pay / simulator slot */}
        <Skeleton className="h-14 w-full rounded-xl glass-soft" />

        {/* Terms Notes */}
        <div className="p-3 rounded-xl glass-soft flex items-start gap-2.5">
          <Skeleton className="w-4 h-4 rounded-md shrink-0 mt-0.5 glass" />
          <div className="flex flex-col min-w-0 flex-1">
            <Skeleton className="h-2.5 w-20 rounded-md mb-1 glass" />
            <Skeleton className="h-3 w-full rounded-md glass" />
          </div>
        </div>

        {/* Actions: primary full-width, then Edit + history icon + Write Off */}
        <div className="flex flex-col gap-2 pt-2 border-t border-border">
          <Skeleton className="h-10 w-full rounded-xl" />
          <div className="flex gap-2">
            <Skeleton className="h-10 flex-1 rounded-xl min-w-0" />
            <Skeleton className="h-10 w-10 rounded-xl shrink-0" />
            <Skeleton className="h-10 flex-1 rounded-xl min-w-0" />
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            <Skeleton className="h-3 w-16 rounded-md" />
            <Skeleton className="h-3 w-14 rounded-md" />
          </div>
        </div>
      </div>

      {/* Installment schedule */}
      <div className="flex flex-col gap-2.5">
        <Skeleton className="h-4 w-44 max-w-full rounded-md" />
        <div className="flex flex-col gap-2">
          {[1, 2, 3].map((i) => (
            <div key={i} className="p-3 rounded-xl glass flex flex-col gap-2 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                  <Skeleton className="h-3 w-8 rounded-md glass-strong" />
                  <Skeleton className="h-3 w-24 rounded-md glass-strong" />
                  <Skeleton className="h-3 w-20 rounded-md glass-strong" />
                </div>
                <Skeleton className="h-5 w-16 rounded-md shrink-0 glass-strong" />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="flex flex-col gap-1 min-w-0">
                  <Skeleton className="h-2 w-14 max-w-full rounded-md glass-strong" />
                  <Skeleton className="h-3.5 w-16 max-w-full rounded-md glass-strong" />
                </div>
                <div className="flex flex-col gap-1 min-w-0">
                  <Skeleton className="h-2 w-14 max-w-full rounded-md glass-strong" />
                  <Skeleton className="h-3.5 w-12 max-w-full rounded-md glass-strong" />
                </div>
                <div className="flex flex-col gap-1 items-end min-w-0">
                  <Skeleton className="h-2 w-14 max-w-full rounded-md glass-strong" />
                  <Skeleton className="h-3.5 w-12 max-w-full rounded-md glass-strong" />
                </div>
              </div>
              <Skeleton className="h-1.5 w-full rounded-full glass-strong" />
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
                <Skeleton className="h-3 w-44 max-w-full rounded-md glass-strong" />
                <Skeleton className="h-8 w-28 rounded-lg glass-strong shrink-0" />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Recent payments */}
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <Skeleton className="h-4 w-36 rounded-md" />
          <Skeleton className="h-3 w-24 rounded-md" />
        </div>
        <div className="flex flex-col gap-2">
          {[1, 2].map((i) => (
            <div key={i} className="p-3 rounded-xl glass min-w-0">
              <div className="flex flex-col gap-1 min-w-0">
                <Skeleton className="h-4 w-28 max-w-full rounded-md glass-strong" />
                <Skeleton className="h-2.5 w-24 rounded-md glass-strong" />
                <div className="flex flex-wrap gap-1 mt-0.5">
                  <Skeleton className="h-4 w-24 rounded glass-strong" />
                  <Skeleton className="h-4 w-20 rounded glass-strong" />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
