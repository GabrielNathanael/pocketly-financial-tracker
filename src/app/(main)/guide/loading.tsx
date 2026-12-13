import React from "react";
import { Skeleton } from "@/components/ui/skeleton";

export default function GuideLoading() {
  return (
    <div
      className="flex flex-col gap-6 max-w-3xl mx-auto animate-in fade-in-50 duration-150"
      aria-busy="true"
      aria-live="polite"
    >
      {/* Top Nav Back */}
      <div className="flex items-center justify-between">
        <Skeleton className="h-4 w-20 rounded-md" />
        <Skeleton className="h-6 w-24 rounded-md glass-soft" />
      </div>

      {/* Hero Header */}
      <div className="p-5 sm:p-6 rounded-xl glass-strong flex flex-col gap-2.5">
        <div className="flex items-center gap-3">
          <Skeleton className="w-10 h-10 rounded-lg shrink-0" />
          <div className="flex flex-col gap-1.5 flex-1 min-w-0">
            <Skeleton className="h-5 sm:h-6 w-40 max-w-full rounded-md" />
            <Skeleton className="h-3.5 w-64 max-w-full rounded-md" />
          </div>
        </div>
      </div>

      {/* Search + expand/collapse */}
      <div className="flex items-center gap-2">
        <Skeleton className="h-10 flex-1 rounded-lg glass-soft" />
        <Skeleton className="h-10 w-24 rounded-lg glass-soft" />
      </div>

      {/* Quick jump chips */}
      <div className="flex flex-wrap gap-2">
        {[1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} className="h-7 w-24 rounded-full glass-soft" />
        ))}
      </div>

      {/* Guide Accordions */}
      <div className="flex flex-col gap-4">
        {/* Group heading */}
        <div className="flex flex-col gap-3">
          <Skeleton className="h-2.5 w-28 rounded-md glass-soft mx-1" />

          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="rounded-xl glass overflow-hidden transition-all"
            >
              {/* Header */}
              <div className="w-full flex items-center justify-between p-4 sm:p-5">
                <div className="flex items-center gap-3.5 min-w-0 pr-2">
                  <Skeleton className="hidden sm:block w-5 h-3 rounded-md shrink-0 glass-soft" />
                  <Skeleton className="w-9 h-9 rounded-lg shrink-0 glass-strong" />
                  <div className="flex flex-col min-w-0 gap-1 flex-1">
                    <Skeleton className="h-4 w-32 max-w-full rounded-md glass-strong" />
                    <Skeleton className="h-3 w-56 max-w-full rounded-md glass-strong" />
                  </div>
                </div>

                <Skeleton className="w-4 h-4 rounded shrink-0 glass-strong" />
              </div>

              {/* Collapsible Content (only the first section is open by default) */}
              {i === 1 && (
                <div className="px-4 pb-4 sm:px-5 sm:pb-5 pt-1 border-t border-border flex flex-col gap-3">
                  <div className="flex flex-col gap-1.5">
                    <Skeleton className="h-3 w-full rounded-md glass-strong" />
                    <Skeleton className="h-3 w-[92%] rounded-md glass-strong" />
                  </div>

                  <div className="flex flex-col gap-2.5 p-3.5 rounded-lg glass">
                    {[1, 2, 3].map((step) => (
                      <div key={step} className="flex items-start gap-2.5">
                        <Skeleton className="w-5 h-5 rounded-full shrink-0 glass-strong" />
                        <Skeleton
                          className={`h-3 mt-1 rounded-md glass-strong ${
                            step === 1 ? "w-full" : step === 2 ? "w-[88%]" : "w-[76%]"
                          }`}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
