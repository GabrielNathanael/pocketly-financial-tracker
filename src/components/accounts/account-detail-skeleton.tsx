"use client";

import React from 'react'
import { useParams } from 'next/navigation'
import { ViewTransition } from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export function AccountDetailSkeleton({ accountId }: { accountId?: string } = {}) {
  const params = useParams<{ id: string }>()
  const sharedAccountId = accountId ?? params.id

  return (
    <div className="flex flex-col gap-5 max-w-xl mx-auto animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      {/* Back button */}
      <Skeleton className="h-4 w-28 rounded-md" />

      {/* Hero Account Overview Card (1:1 with AccountDetailView) */}
      <ViewTransition
        name={sharedAccountId ? `account-${sharedAccountId}` : undefined}
        share={sharedAccountId ? "shared-morph" : undefined}
        default="none"
      >
      <div className="glass-soft p-4 sm:p-6 rounded-xl flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <Skeleton className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl shrink-0" />
            <div className="flex flex-col gap-1.5 min-w-0">
              <Skeleton className="h-5 w-36 rounded-md" />
              <Skeleton className="h-3 w-24 rounded-md" />
            </div>
          </div>

          {/* Action buttons */}
          <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap sm:flex-nowrap pt-1 sm:pt-0">
            <Skeleton className="h-8 sm:h-9 flex-1 sm:flex-initial sm:w-24 rounded-lg" />
            <Skeleton className="h-8 sm:h-9 flex-1 sm:flex-initial sm:w-32 rounded-lg" />
          </div>
        </div>

        <div className="pt-3 border-t border-border flex flex-col gap-1">
          <Skeleton className="h-2.5 w-24 rounded-md" />
          <Skeleton className="h-8 sm:h-9 w-44 rounded-lg" />
          <Skeleton className="h-2.5 w-28 rounded-md" />
        </div>
      </div>
      </ViewTransition>

      {/* Mutation History (1:1 with AccountDetailView) */}
      <div className="flex flex-col gap-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-0.5">
          <Skeleton className="h-3.5 w-32 rounded-md" />
          <Skeleton className="h-9 w-full sm:w-64 rounded-lg shrink-0" />
        </div>

        <div className="flex flex-col gap-1.5">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="glass flex items-center justify-between p-3 sm:p-3.5 rounded-xl"
            >
              <div className="flex items-center gap-3 min-w-0">
                <Skeleton className="w-8 h-8 rounded-lg shrink-0" />
                <div className="flex flex-col gap-1.5 min-w-0">
                  <Skeleton className="h-3.5 w-28 sm:w-36 rounded-md" />
                  <Skeleton className="h-2.5 w-20 sm:w-28 rounded-md" />
                </div>
              </div>
              <div className="ml-3 flex min-w-0 max-w-[45%] flex-col items-end">
                <Skeleton className="h-3.5 w-20 sm:w-24 rounded-md" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
