import React from "react";
import { Skeleton } from "@/components/ui/skeleton";

export default function AuditLogLoading() {
  return (
    <div
      className="flex flex-col gap-5 max-w-4xl mx-auto animate-in fade-in-50 duration-150"
      aria-busy="true"
      aria-live="polite"
    >
      {/* Header Bar */}
      <div className="flex items-center justify-between">
        <Skeleton className="h-4 w-28 rounded-md" />
        <Skeleton className="h-6 w-20 rounded" />
      </div>

      {/* Page Title */}
      <div className="p-4 sm:p-5 rounded-xl glass flex items-center gap-3.5">
        <Skeleton className="w-10 h-10 rounded-lg shrink-0" />
        <div className="min-w-0 flex-1 flex flex-col gap-1.5">
          <Skeleton className="h-5 w-32 rounded-md" />
          <Skeleton className="h-3.5 w-56 max-w-full rounded-md" />
        </div>
      </div>

      {/* Filter Panel */}
      <div className="p-4 rounded-xl glass flex flex-col gap-3">
        {/* Row 1: Search & Date Range */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <Skeleton className="h-9 rounded-lg sm:col-span-2" />
          <Skeleton className="h-9 rounded-lg" />
        </div>

        {/* Row 2: Module Chips */}
        <div className="flex flex-col gap-1 pt-1 border-t border-border">
          <div className="flex items-center justify-between">
            <Skeleton className="h-2.5 w-16 rounded" />
            <Skeleton className="h-3 w-20 rounded" />
          </div>
          <div className="flex items-center gap-1.5 overflow-hidden py-0.5">
            {[72, 88, 64, 96, 80, 76, 92, 68].map((w, i) => (
              <Skeleton
                key={i}
                className="h-6 rounded-md shrink-0"
                style={{ width: `${w}px` }}
              />
            ))}
          </div>
        </div>

        {/* Row 3: Action Chips */}
        <div className="flex items-center gap-1.5 overflow-hidden pt-1">
          {[56, 64, 72, 60].map((w, i) => (
            <Skeleton
              key={i}
              className="h-6 rounded-md shrink-0"
              style={{ width: `${w}px` }}
            />
          ))}
        </div>
      </div>

      {/* Logs List */}
      <div className="flex flex-col gap-3">
        {[1, 2, 3, 4, 5].map((i) => (
          <div
            key={i}
            className="p-4 sm:p-5 rounded-xl glass flex flex-col gap-3"
          >
            {/* Header row */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap min-w-0">
                <Skeleton className="h-5 w-20 rounded shrink-0" />
                <Skeleton className="h-5 w-16 rounded-md shrink-0" />
                <Skeleton className="h-4 w-40 max-w-full rounded-md" />
              </div>
              <Skeleton className="h-3.5 w-36 rounded-md shrink-0" />
            </div>

            {/* Summary */}
            <Skeleton className="h-3.5 w-full max-w-md rounded-md" />

            {/* Change diff (show on some items for realism) */}
            {i % 2 === 0 && (
              <div className="flex flex-col gap-1.5 p-3 rounded-lg glass">
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <Skeleton className="h-3 w-16 rounded shrink-0" />
                  <div className="flex items-center gap-2 justify-end">
                    <Skeleton className="h-5 w-20 rounded" />
                    <Skeleton className="h-3 w-3 rounded shrink-0" />
                    <Skeleton className="h-5 w-20 rounded" />
                  </div>
                </div>
              </div>
            )}
          </div>
        ))}

        {/* Pagination */}
        <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 p-3.5 rounded-xl glass text-xs">
          <Skeleton className="h-4 w-32 rounded-md" />
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <Skeleton className="h-8 flex-1 sm:flex-initial sm:w-24 rounded-md" />
            <Skeleton className="h-4 w-10 rounded-md shrink-0" />
            <Skeleton className="h-8 flex-1 sm:flex-initial sm:w-24 rounded-md" />
          </div>
        </div>
      </div>
    </div>
  );
}
