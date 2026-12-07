import React from "react";
import { Skeleton } from "@/components/ui/skeleton";

export default function InvestmentsLoading() {
  return (
    <div
      className="mx-auto flex w-full max-w-7xl flex-col gap-3.5 px-1 pb-20 sm:gap-4 sm:px-2 animate-in fade-in-50 duration-150"
      aria-busy="true"
      aria-live="polite"
    >
      {/* Header */}
      <div className="glass-strong rounded-2xl p-3.5 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <Skeleton className="h-9 w-9 shrink-0 rounded-xl glass" />
            <div className="flex min-w-0 flex-col gap-1.5">
              <Skeleton className="h-6 w-36 max-w-full rounded-md sm:h-8 sm:w-52 glass" />
              <Skeleton className="h-3.5 w-48 max-w-full rounded-md sm:h-4 sm:w-64 glass" />
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Skeleton className="h-11 w-11 rounded-full glass" />
            <Skeleton className="h-11 w-11 rounded-full sm:w-36 glass" />
          </div>
        </div>

        <div className="mt-3">
          <div className="glass-soft rounded-xl px-4 py-3">
            <div className="flex items-end justify-between gap-3">
              <span className="flex min-w-0 flex-col">
                <Skeleton className="h-2.5 w-24 rounded glass" />
                <Skeleton className="mt-1 h-6 w-32 max-w-full rounded-md sm:h-8 sm:w-40 glass" />
              </span>
              <span className="flex shrink-0 flex-col items-end">
                <Skeleton className="h-2.5 w-20 rounded glass" />
                <Skeleton className="mt-1 h-3.5 w-20 rounded glass" />
                <Skeleton className="mt-0.5 h-2.5 w-14 rounded glass" />
              </span>
            </div>
            <Skeleton className="mt-1.5 h-2.5 w-36 max-w-full rounded glass" />
          </div>
        </div>
      </div>

      {/* Segmented tabs */}
      <div className="glass-soft grid grid-cols-3 gap-1 rounded-2xl p-1">
        {[1, 2, 3].map((i) => (
          <Skeleton
            key={i}
            className={`min-h-10.5 rounded-xl sm:min-h-11 ${i === 1 ? "glass" : "glass-soft"}`}
          />
        ))}
      </div>

      {/* Portfolio holdings grid */}
      <div className="grid gap-3 sm:grid-cols-2">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="overflow-hidden glass rounded-2xl">
            <div className="flex items-center justify-between gap-3 px-4 py-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <Skeleton className="h-8 w-8 shrink-0 rounded-full sm:h-9 sm:w-9 glass-strong" />
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Skeleton className="h-3.5 w-14 rounded-md glass-strong" />
                  <Skeleton className="h-2.5 w-16 rounded-md glass-strong" />
                </div>
              </div>
              <div className="flex min-w-0 max-w-[58%] flex-col items-end gap-1">
                <Skeleton className="h-5 w-24 max-w-full rounded-full glass-strong" />
                <Skeleton className="h-4 w-20 max-w-full rounded-md glass-strong" />
                <Skeleton className="h-2.5 w-12 rounded-md glass-strong" />
              </div>
            </div>

            <div className="flex flex-col divide-y divide-secondary px-4 py-1">
              {[1, 2, 3, 4].map((row) => (
                <div key={row} className="flex items-center justify-between gap-3 py-2">
                  <Skeleton className="h-3 w-20 max-w-full rounded-md glass-strong" />
                  <Skeleton className="h-3 w-24 max-w-full rounded-md glass-strong" />
                </div>
              ))}
            </div>

            <div className="px-4 pb-4">
              <div className="mt-3.5 flex gap-2 border-t border-border pt-3 dark:border-border sm:mt-4">
                <Skeleton className="min-h-10 flex-1 rounded-xl sm:min-h-11 glass-strong" />
                <Skeleton className="min-h-10 flex-1 rounded-xl sm:min-h-11 glass-strong" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
