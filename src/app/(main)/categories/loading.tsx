import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

export default function CategoriesLoading() {
  return (
    <div className="flex flex-col gap-4 animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      {/* Header */}
      <div className="flex flex-col gap-1.5">
        <Skeleton className="h-8 w-44 rounded-md sm:h-9" />
        <Skeleton className="h-4 w-64 rounded-md" />
      </div>

      {/* Tab Switcher & Add Button */}
      <div className="flex items-center justify-between gap-2">
        <div className="glass-soft inline-flex p-0.5 rounded-lg shrink-0 gap-0.5">
          <Skeleton className="h-7 w-20 sm:w-24 rounded-md" />
          <Skeleton className="h-7 w-16 sm:w-20 rounded-md" />
        </div>
        <Skeleton className="h-8 w-16 sm:w-28 rounded-md shrink-0" />
      </div>

      {/* Categories Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
        {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
          <div
            key={i}
            className="glass flex items-center gap-3 p-3 rounded-xl min-h-14.5"
          >
            <Skeleton className="w-8 h-8 rounded-lg glass-soft shrink-0" />
            <div className="flex flex-col gap-1 min-w-0">
              <Skeleton className="h-3.5 w-20 rounded-md" />
              <Skeleton className="h-2.5 w-14 rounded-md" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
