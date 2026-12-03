import React from "react";
import { Skeleton } from "@/components/ui/skeleton";

export default function SplitBillHistoryLoading() {
  return (
    <div
      className="max-w-3xl mx-auto flex flex-col gap-4 animate-in fade-in-50 duration-150"
      aria-busy="true"
      aria-live="polite"
    >
      {/* Header: back + judul */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <Skeleton className="w-10 h-10 shrink-0 rounded-full" />
          <div className="min-w-0 flex flex-col gap-1.5">
            <Skeleton className="h-4 w-28 rounded-md" />
            <Skeleton className="h-2.5 w-20 rounded-md" />
          </div>
        </div>
      </div>

      {/* Filter status */}
      <div className="flex items-center gap-2">
        {[1, 2, 3].map((i) => (
          <Skeleton
            key={i}
            className="h-8 w-20 shrink-0 rounded-full"
          />
        ))}
      </div>

      {/* List patungan */}
      <div className="flex flex-col gap-2">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="flex items-center gap-3 p-3.5 rounded-2xl glass"
          >
            <Skeleton className="w-10 h-10 shrink-0 rounded-xl glass-soft" />
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <Skeleton className="h-3.5 w-28 sm:w-36 rounded-md glass-strong" />
                <Skeleton className="h-4 w-12 shrink-0 rounded-full glass-strong" />
              </div>
              <Skeleton className="h-2.5 w-24 sm:w-28 mt-1 rounded-md glass-strong" />
              <Skeleton className="h-3.5 w-20 sm:w-24 mt-0.5 rounded-md glass-strong" />
            </div>
            <Skeleton className="w-8 h-8 shrink-0 rounded-lg glass-strong" />
          </div>
        ))}
      </div>
    </div>
  );
}
