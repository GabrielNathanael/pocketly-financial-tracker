import React from "react";
import { Skeleton } from "@/components/ui/skeleton";

export default function ExchangeRatesLoading() {
  return (
    <div
      className="flex flex-col gap-4 max-w-xl mx-auto animate-in fade-in-50 duration-150"
      aria-busy="true"
      aria-live="polite"
    >
      <div className="flex items-center gap-3">
        <Skeleton className="w-8 h-8 rounded-xl shrink-0" />
        <div className="min-w-0 flex flex-col gap-1.5">
          <Skeleton className="h-6 w-40 rounded-md" />
          <Skeleton className="h-3 w-64 max-w-full rounded-md" />
        </div>
      </div>

      <div className="p-4 rounded-xl glass flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-col gap-1.5">
            <Skeleton className="h-2.5 w-44 max-w-full rounded-md" />
            <Skeleton className="h-2.5 w-36 max-w-full rounded-md" />
          </div>
          <Skeleton className="h-8 w-32 rounded-lg glass-strong border border-border shrink-0 self-start sm:self-auto" />
        </div>

        <Skeleton className="h-10 w-full rounded-xl glass-soft" />

        <div className="flex flex-col gap-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="p-3 rounded-xl border border-border/60 bg-surface-subtle/50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-3"
            >
              <div className="min-w-0 flex flex-col gap-1.5">
                <Skeleton className="h-2.5 w-10 rounded-md" />
                <Skeleton className="h-2.5 w-24 rounded-md" />
              </div>
              <Skeleton className="h-3.5 w-28 rounded-md shrink-0" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
