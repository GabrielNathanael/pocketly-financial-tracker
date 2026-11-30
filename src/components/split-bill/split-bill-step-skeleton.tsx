"use client";

import React from "react";
import { Skeleton } from "@/components/ui/skeleton";

export function DetailHeaderSkeleton() {
  return (
    <div className="flex items-center justify-between gap-3 pt-1">
      <div className="flex items-center gap-2 min-w-0">
        <Skeleton className="w-10 h-10 shrink-0 rounded-full" />
        <Skeleton className="w-10 h-10 shrink-0 rounded-full" />
        <div className="min-w-0 flex flex-col gap-1.5">
          <Skeleton className="h-6 w-36 sm:w-52 rounded-md" />
          <Skeleton className="h-3 w-28 rounded-md" />
        </div>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <Skeleton className="w-10 h-10 rounded-full" />
        <Skeleton className="w-10 h-10 rounded-full" />
      </div>
    </div>
  );
}

export function DetailStepperSkeleton({ active }: { active: 1 | 2 | 3 | 4 }) {
  const widths = [88, 86, 112, 86];
  return (
    <div className="flex items-center gap-1 overflow-hidden py-2 border-b border-border/70">
      {([1, 2, 3, 4] as const).map((i) => (
        <Skeleton
          key={i}
          className={`h-8 shrink-0 rounded-full ${i === active ? "gloss-strong" : "glass-soft"}`}
          style={{ width: `${widths[i - 1]}px` }}
        />
      ))}
    </div>
  );
}

function Step1EditSkeleton() {
  return (
    <div className="glass rounded-xl p-4 flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Skeleton className="h-3 w-20 rounded glass-strong" />
        <Skeleton className="h-10 w-full rounded-lg glass-strong" />
      </div>
      <div className="flex flex-col gap-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="glass-soft rounded-lg p-3 flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <Skeleton className="h-9 flex-1 rounded-md glass" />
              <Skeleton className="w-8 h-8 rounded glass" />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[0, 1, 2, 3].map((j) => (
                <div key={j} className="flex flex-col gap-1">
                  <Skeleton className="h-2.5 w-10 rounded glass" />
                  <Skeleton className="h-8 w-full rounded-md glass" />
                </div>
              ))}
            </div>
            <Skeleton className="h-3 w-24 rounded glass" />
          </div>
        ))}
        <Skeleton className="h-9 w-full rounded-lg glass-strong" />
      </div>
      <div className="flex items-center justify-between">
        <Skeleton className="h-3.5 w-16 rounded glass-strong" />
        <Skeleton className="h-4 w-24 rounded glass-strong" />
      </div>
      <div className="border-t border-border pt-3 flex flex-col gap-2">
        <Skeleton className="h-2.5 w-20 rounded glass-strong" />
        <Skeleton className="h-10 w-full rounded-lg glass-strong" />
        <Skeleton className="h-2.5 w-40 rounded glass-strong" />
      </div>
    </div>
  );
}

function Step1ReviewSkeleton() {
  return (
    <div className="glass rounded-xl p-4 flex flex-col gap-4">
      <Skeleton className="h-4 w-24 rounded glass-strong" />
      <div className="flex flex-col divide-y divide-border">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0 flex flex-col gap-1.5">
              <Skeleton className="h-4 w-32 sm:w-44 rounded glass-strong" />
              <Skeleton className="h-3 w-28 rounded glass-strong" />
            </div>
            <Skeleton className="h-4 w-20 shrink-0 rounded glass-strong" />
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between pt-1">
        <Skeleton className="h-3.5 w-16 rounded glass-strong" />
        <Skeleton className="h-4 w-24 rounded glass-strong" />
      </div>
      <div className="flex flex-col gap-1.5">
        {[0, 1].map((i) => (
          <div key={i} className="flex items-center justify-between">
            <Skeleton className="h-3.5 w-24 rounded glass-strong" />
            <Skeleton className="h-3.5 w-16 rounded glass-strong" />
          </div>
        ))}
      </div>
      <div className="border-t border-border pt-3 flex flex-col gap-1.5">
        <Skeleton className="h-2.5 w-24 rounded glass-strong" />
        <Skeleton className="h-8 w-36 rounded glass-strong" />
      </div>
    </div>
  );
}

function Step2Skeleton() {
  return (
    <div className="glass rounded-xl p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-4 w-24 rounded glass-strong" />
          <Skeleton className="h-2.5 w-52 rounded glass-strong" />
        </div>
        <Skeleton className="h-8 w-24 rounded-md glass-strong" />
      </div>
      <div className="flex flex-wrap gap-2 items-center">
        <Skeleton className="h-9 w-full sm:w-56 rounded-lg glass-strong" />
        <Skeleton className="h-9 w-28 rounded-md glass-strong" />
      </div>
      <div className="flex flex-col gap-1.5 pt-2 border-t border-surface-subtle">
        <Skeleton className="h-2.5 w-16 rounded glass-strong" />
        <div className="flex flex-wrap gap-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="glass-soft flex items-center gap-1.5 px-2 py-1.5 rounded-lg">
              <Skeleton className="w-8 h-8 rounded-full glass" />
              <Skeleton className="h-3.5 w-16 rounded glass" />
            </div>
          ))}
        </div>
      </div>
      <Skeleton className="h-2.5 w-full max-w-sm rounded glass-strong" />
    </div>
  );
}

function Step3Skeleton() {
  return (
    <div className="glass rounded-xl p-4 flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex flex-col gap-1.5">
          <Skeleton className="h-4 w-28 rounded glass-strong" />
          <Skeleton className="h-2.5 w-64 max-w-full rounded glass-strong" />
        </div>
        <Skeleton className="h-8 w-36 shrink-0 rounded-xl glass-strong" />
      </div>
      <div className="flex flex-wrap gap-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="glass-soft flex items-center gap-2 px-3 py-2 rounded-xl">
            <Skeleton className="w-6 h-6 rounded-full glass" />
            <Skeleton className="h-3.5 w-14 rounded glass" />
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="glass-soft p-3 rounded-lg flex flex-col gap-2">
            <div className="flex items-start justify-between gap-2">
              <div className="flex flex-col gap-1.5 min-w-0">
                <Skeleton className="h-4 w-32 rounded glass" />
                <Skeleton className="h-2.5 w-24 rounded glass" />
              </div>
              <Skeleton className="h-5 w-20 rounded-full glass" />
            </div>
            <div className="flex items-center gap-2">
              <Skeleton className="h-8 w-8 rounded-md glass" />
              <Skeleton className="h-8 w-20 rounded-md glass" />
              <Skeleton className="h-8 w-8 rounded-md glass" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Step4Skeleton() {
  return (
    <div className="flex flex-col gap-4">
      <div className="glass-strong rounded-2xl p-4 sm:p-5 flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-1.5">
            <Skeleton className="h-4 w-36 rounded" />
            <Skeleton className="h-2.5 w-28 rounded" />
          </div>
          <Skeleton className="h-6 w-20 rounded-full" />
        </div>
        <div className="flex flex-col gap-2">
          {[0, 1].map((i) => (
            <div key={i} className="flex items-center justify-between py-1">
              <Skeleton className="h-3.5 w-28 rounded" />
              <Skeleton className="h-3.5 w-24 rounded" />
            </div>
          ))}
        </div>
        <div className="border-t border-border pt-3 flex items-center justify-between">
          <Skeleton className="h-3.5 w-20 rounded" />
          <Skeleton className="h-6 w-28 rounded" />
        </div>
      </div>
      <div className="glass rounded-2xl p-4 flex flex-col gap-3">
        <Skeleton className="h-4 w-32 rounded glass-strong" />
        {[0, 1].map((i) => (
          <div key={i} className="flex items-center justify-between gap-3 py-2 border-b border-border last:border-b-0">
            <div className="flex items-center gap-2 min-w-0">
              <Skeleton className="w-8 h-8 rounded-full glass-strong" />
              <Skeleton className="h-3.5 w-24 rounded glass-strong" />
            </div>
            <Skeleton className="h-4 w-20 rounded glass-strong" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function SplitBillDetailStepSkeleton({ step, editing }: { step: 1 | 2 | 3 | 4; editing?: boolean }) {
  if (step === 1) return editing ? <Step1EditSkeleton /> : <Step1ReviewSkeleton />;
  if (step === 2) return <Step2Skeleton />;
  if (step === 3) return <Step3Skeleton />;
  return <Step4Skeleton />;
}
