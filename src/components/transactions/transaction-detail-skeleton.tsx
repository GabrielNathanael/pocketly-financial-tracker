"use client";

import React from 'react'
import { useParams } from 'next/navigation'
import { ViewTransition } from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export function TransactionDetailSkeleton({ transactionId }: { transactionId?: string } = {}) {
  const params = useParams<{ id: string }>()
  const sharedTransactionId = transactionId ?? params.id

  return (
    <div className="flex flex-col gap-5 max-w-lg mx-auto animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      {/* Top Bar Navigation Skeleton */}
      <div className="flex items-center justify-between">
        <Skeleton className="h-4 w-36 rounded-md" />
        <Skeleton className="h-4 w-24 rounded-md" />
      </div>

      {/* Hero Detail Card Skeleton */}
      <ViewTransition
        name={sharedTransactionId ? `transaction-${sharedTransactionId}` : undefined}
        share={sharedTransactionId ? "shared-morph" : undefined}
        default="none"
      >
      <div className="glass p-5 sm:p-6 rounded-xl flex flex-col gap-4">
        {/* Amount & Type */}
        <div className="min-w-0">
          <div className="flex items-start justify-between gap-3">
            <Skeleton className="h-3.5 w-20 rounded-md shrink-0" />
            <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-0.5">
              <Skeleton className="h-2.5 w-28 rounded-md" />
              <Skeleton className="h-2.5 w-24 rounded-md" />
            </div>
          </div>
          <Skeleton className="mt-0.5 h-10 w-48 max-w-full rounded-lg sm:h-11" />
        </div>

        {/* Info Items Stack (Account, Category) */}
        <div className="flex flex-col gap-2.5 pt-2 border-t border-border">
          {/* Account item */}
          <div className="p-3 rounded-lg glass-soft flex items-center gap-3">
            <Skeleton className="w-8 h-8 rounded shrink-0 glass" />
            <div className="flex flex-col gap-1.5 min-w-0 flex-1">
              <Skeleton className="h-2.5 w-16 rounded-md glass" />
              <Skeleton className="h-3.5 w-32 rounded-md glass" />
            </div>
          </div>

          {/* Category item */}
          <div className="p-3 rounded-lg glass-soft flex items-center gap-3">
            <Skeleton className="w-8 h-8 rounded shrink-0 glass" />
            <div className="flex flex-col gap-1.5 min-w-0 flex-1">
              <Skeleton className="h-2.5 w-16 rounded-md glass" />
              <Skeleton className="h-3.5 w-28 rounded-md glass" />
            </div>
          </div>
        </div>

        {/* Date item */}
        <div className="p-3 rounded-lg glass-soft flex items-center gap-2">
          <Skeleton className="w-4 h-4 rounded shrink-0 glass" />
          <Skeleton className="h-3.5 w-44 rounded-md glass" />
        </div>

        {/* Notes item */}
        <div className="flex flex-col gap-1.5 p-3 rounded-lg glass-soft">
          <Skeleton className="h-2.5 w-16 rounded-md glass" />
          <Skeleton className="h-3.5 w-full max-w-56 rounded-md glass" />
        </div>

        {/* Tags item */}
        <div className="flex flex-col gap-1.5 p-3 rounded-lg glass-soft">
          <Skeleton className="h-2.5 w-14 rounded-md glass" />
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <Skeleton className="h-6 w-16 rounded-lg glass" />
            <Skeleton className="h-6 w-24 rounded-lg glass" />
            <Skeleton className="h-6 w-12 rounded-lg glass" />
          </div>
        </div>

        {/* Items breakdown item */}
        <div className="flex flex-col gap-2 p-3.5 rounded-lg glass-soft">
          <Skeleton className="h-2.5 w-28 rounded-md glass" />
          <div className="flex flex-col gap-1.5">
            {[0, 1].map((i) => (
              <div key={i} className="flex items-center justify-between gap-2 p-2 rounded glass-soft">
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Skeleton className="h-3.5 w-28 rounded-md" />
                  <Skeleton className="h-3 w-20 rounded-md" />
                </div>
                <Skeleton className="h-3.5 w-16 shrink-0 rounded-md" />
              </div>
            ))}
          </div>
          {/* Charges (pajak/service/diskon global) — hanya muncul di detail
              bila struk punya charges; skeleton tetap memperkirakannya
              supaya tinggi blok rincian tidak melonjak setelah termuat. */}
          <div className="flex flex-col gap-1.5">
            <Skeleton className="h-2.5 w-20 rounded-md glass" />
            {[0, 1].map((i) => (
              <div key={i} className="flex items-center justify-between gap-2">
                <Skeleton className="h-3 w-24 rounded-md" />
                <Skeleton className="h-3 w-16 shrink-0 rounded-md" />
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-1 border-t border-border pt-1">
            <div className="flex items-center justify-between">
              <Skeleton className="h-3 w-24 rounded-md" />
              <Skeleton className="h-3 w-16 rounded-md" />
            </div>
            <div className="flex items-center justify-between">
              <Skeleton className="h-3 w-28 rounded-md" />
              <Skeleton className="h-3 w-16 rounded-md" />
            </div>
          </div>
        </div>

        {/* Action Buttons Toolbar Skeleton */}
        <div className="flex items-center gap-2 pt-3 border-t border-border">
          <Skeleton className="h-8 flex-1 rounded-lg" />
          <Skeleton className="h-8 flex-1 rounded-lg" />
          <Skeleton className="h-8 w-10 shrink-0 rounded-lg" />
        </div>
      </div>
      </ViewTransition>
    </div>
  )
}
