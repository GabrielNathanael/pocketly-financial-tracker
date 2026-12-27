import React from "react";
import { Skeleton } from "@/components/ui/skeleton";

export default function InvestmentsLoading() {
  return (
    <div
      className="mx-auto flex w-full max-w-7xl flex-col gap-3.5 px-1 pb-20 sm:gap-4 sm:px-2 animate-in fade-in-50 duration-150"
      aria-busy="true"
      aria-live="polite"
    >
      {/* Header: mirrors portfolio-investment-view header */}
      <div className="glass-strong rounded-2xl p-3.5 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-3">
          <div className="flex min-w-0 flex-1 basis-56 items-center gap-2.5">
            <div className="min-w-0">
              <Skeleton className="h-8 w-56 max-w-full rounded-md sm:h-9 sm:w-72 glass" />
              <Skeleton className="mt-1 h-5 w-44 max-w-full rounded-md sm:w-56 glass" />
            </div>
          </div>
          {/* Actions: refresh (text + chevron) + add asset */}
          <div className="grid w-full shrink-0 grid-cols-2 gap-2 sm:flex sm:w-auto sm:items-center sm:gap-1.5">
            <Skeleton className="min-h-11 rounded-xl glass sm:h-11 sm:w-28 sm:rounded-full" />
            <Skeleton className="min-h-11 rounded-xl glass sm:h-11 sm:w-36 sm:rounded-full" />
          </div>
        </div>

        <div className="mt-3">
          <div className="glass-soft rounded-xl px-4 py-3">
            <div className="flex flex-col items-start gap-2.5 min-[480px]:flex-row min-[480px]:items-end min-[480px]:justify-between min-[480px]:gap-3">
              <span className="flex min-w-0 flex-col">
                <Skeleton className="h-2.5 w-40 max-w-full rounded glass" />
                <Skeleton className="mt-1 h-6 w-32 max-w-full rounded-md sm:h-8 sm:w-40 glass" />
              </span>
              <span className="flex flex-col items-start min-[480px]:shrink-0 min-[480px]:items-end">
                <Skeleton className="h-2.5 w-32 max-w-full rounded glass" />
                <Skeleton className="mt-1 h-3.5 w-20 rounded glass" />
                <Skeleton className="mt-0.5 h-2.5 w-14 rounded glass" />
              </span>
            </div>
          </div>

          {/* Market/FX as-of notes (below the total box, like the real header) */}
          <div className="mt-2 flex flex-col gap-1 px-1">
            {[1, 2].map((i) => (
              <div key={i} className="flex items-center justify-between gap-1">
                <Skeleton className="h-3.5 w-28 rounded glass" />
                <Skeleton className="h-3.5 w-32 rounded glass" />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Segmented tabs (Portfolio / Trade Book / Reports) */}
      <div className="glass-soft grid w-full grid-cols-3 gap-1 rounded-2xl p-1 sm:max-w-md lg:max-w-none">
        {[1, 2, 3].map((i) => (
          <Skeleton
            key={i}
            className={`min-h-10.5 rounded-lg sm:min-h-11 ${i === 1 ? "glass" : "glass-soft"}`}
          />
        ))}
      </div>

      {/* Holdings filter: class select + search (matches HoldingsFilterBar) */}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Skeleton className="h-10 w-full rounded-xl glass sm:w-56" />
        <Skeleton className="h-10 w-full rounded-xl glass sm:flex-1" />
      </div>

      {/* Holdings grid (matches AssetCardShell layout) */}
      <div className="grid gap-3 sm:grid-cols-2">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="flex h-full flex-col overflow-hidden glass rounded-2xl">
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

            <div className="flex flex-1 flex-col divide-y divide-secondary px-4 py-1">
              {[1, 2, 3, 4].map((row) => (
                <div key={row} className="flex items-center justify-between gap-3 py-2">
                  <Skeleton className="h-3 w-20 max-w-full rounded-md glass-strong" />
                  <Skeleton className="h-3 w-24 max-w-full rounded-md glass-strong" />
                </div>
              ))}
            </div>

            <div className="mt-3 border-t border-border px-4 pb-4 pt-3 dark:border-border sm:mt-4">
              <div className="flex gap-2">
                <Skeleton className="min-h-10 flex-1 rounded-xl glass-strong sm:min-h-11" />
                <Skeleton className="min-h-10 flex-1 rounded-xl glass-strong sm:min-h-11" />
                <Skeleton className="min-h-10 flex-1 rounded-xl glass-strong sm:min-h-11" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

