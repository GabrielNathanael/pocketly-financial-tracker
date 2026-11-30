import React from "react";
import { Skeleton } from "@/components/ui/skeleton";

export default function InvestmentsLoading() {
  return (
    <div
      className="mx-auto flex w-full max-w-7xl flex-col gap-3.5 px-1 pb-20 sm:gap-4 sm:px-2 animate-in fade-in-50 duration-150"
      aria-busy="true"
      aria-live="polite"
    >
      {/* 1. Header Card */}
      <div className="rounded-2xl border border-border bg-surface p-3.5 shadow-2xs sm:p-5">
        {/* Baris judul: ikon + teks kiri, dua tombol kanan (refresh kotak + tambah) */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <Skeleton className="h-9 w-9 rounded-xl shrink-0" />
            <div className="flex min-w-0 flex-col gap-1.5">
              <Skeleton className="h-4 w-28 max-w-full rounded-md sm:h-5 sm:w-44" />
              <Skeleton className="h-2.5 w-36 max-w-full rounded-md sm:h-3 sm:w-60" />
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Skeleton className="h-9 w-9 rounded-xl" />
            <Skeleton className="h-9 w-9 rounded-full sm:w-32" />
          </div>
        </div>

        {/* Baris Total Portfolio + Unrealized P&L */}
        <div className="mt-3 rounded-xl bg-canvas px-4 py-3 dark:bg-surface-subtle">
          <div className="flex items-end justify-between gap-3">
            <span className="flex min-w-0 flex-col">
              <Skeleton className="h-2.5 w-24 rounded" />
              <Skeleton className="mt-1 h-6 w-32 max-w-full rounded-md sm:h-8 sm:w-40" />
            </span>
            <span className="flex shrink-0 flex-col items-end">
              <Skeleton className="h-2.5 w-24 rounded" />
              <Skeleton className="mt-1 h-3.5 w-20 rounded" />
              <Skeleton className="mt-0.5 h-2.5 w-14 rounded" />
            </span>
          </div>
          <Skeleton className="mt-1.5 h-2.5 w-36 max-w-full rounded" />
        </div>
      </div>

      {/* 2. 3-Tab Segmented Control */}
      <div className="grid grid-cols-3 gap-1 rounded-2xl border border-border bg-surface-muted p-1">
        {[1, 2, 3].map((i) => (
          <Skeleton
            key={i}
            className={`min-h-[42px] sm:min-h-[44px] rounded-xl ${i === 1 ? "glass" : "glass-soft"}`}
          />
        ))}
      </div>

      {/* 3. Portfolio Holdings Grid */}
      <div className="grid gap-3 sm:grid-cols-2">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="overflow-hidden rounded-2xl border border-border bg-surface shadow-2xs"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 px-4 py-3.5 bg-surface-subtle sm:px-5 sm:py-4">
              <div className="flex min-w-0 items-center gap-3">
                <Skeleton className="h-9 w-9 rounded-full shrink-0" />
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Skeleton className="h-3.5 w-16 rounded-md" />
                  <Skeleton className="h-2.5 w-12 rounded-md" />
                </div>
              </div>
              <Skeleton className="h-3 w-12 shrink-0 rounded-md sm:w-16" />
            </div>

            {/* Body */}
            <div className="p-4 sm:p-5 flex flex-col gap-3">
              {/* Quantity (kiri) + Modal (kanan) */}
              <div className="grid grid-cols-2 gap-3">
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Skeleton className="h-2.5 w-14 rounded-md" />
                  <Skeleton className="h-3.5 w-20 max-w-full rounded-md sm:w-24" />
                </div>
                <div className="flex min-w-0 flex-col items-end gap-1.5">
                  <Skeleton className="h-2.5 w-10 rounded-md" />
                  <Skeleton className="h-3.5 w-16 max-w-full rounded-md sm:w-20" />
                </div>
              </div>

              {/* Avg — label kiri, value kanan */}
              <div className="flex items-center justify-between gap-2 border-t border-border pt-2.5">
                <Skeleton className="h-2.5 w-20 max-w-full rounded-md sm:w-24" />
                <Skeleton className="h-3.5 w-24 max-w-full rounded-md sm:w-28" />
              </div>

              {/* Buy/Sell buttons */}
              <div className="flex items-center gap-2 border-t border-border pt-3">
                <Skeleton className="h-10 sm:h-11 flex-1 rounded-xl" />
                <Skeleton className="h-10 sm:h-11 flex-1 rounded-xl" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
