import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

// Mirrors UtilitiesHome (utilities-home.tsx): page header, the search
// pill, then one uniform card-grid section per tool group (data
// analyses / quick calculators / planners / data health). Per-tool
// route skeletons live in each sub-route's own loading.tsx.
function MenuCardSkeleton() {
  return (
    <div className="p-4 bg-surface border border-border rounded-2xl flex items-start gap-3 min-w-0">
      <Skeleton className="w-9 h-9 rounded-xl shrink-0" />
      <div className="flex-1 min-w-0">
        <Skeleton className="h-3.5 w-28 max-w-full rounded-md" />
        <Skeleton className="mt-1.5 h-3 w-full rounded-md" />
        <Skeleton className="mt-1 h-3 w-2/3 rounded-md" />
      </div>
      <Skeleton className="w-4 h-4 rounded-md shrink-0 mt-1" />
    </div>
  )
}

function MenuSectionSkeleton({ count }: { count: number }) {
  return (
    <section className="flex flex-col gap-3" aria-hidden="true">
      <Skeleton className="h-4 w-44 max-w-full rounded-md" />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {Array.from({ length: count }, (_, i) => (
          <MenuCardSkeleton key={i} />
        ))}
      </div>
    </section>
  )
}

export default function UtilitiesLoading() {
  return (
    <div className="flex flex-col gap-6 animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <div className="flex flex-col">
        <Skeleton className="h-8 w-40 rounded-md sm:h-10 sm:w-52" />
        <Skeleton className="mt-1 h-4 w-72 max-w-full rounded-md" />
      </div>

      {/* Search pill */}
      <Skeleton className="h-10 w-full rounded-full" />

      {/* Tool groups: 15 data analyses, 9 quick calculators, 9 planners, 3 data-health */}
      <MenuSectionSkeleton count={15} />
      <MenuSectionSkeleton count={9} />
      <MenuSectionSkeleton count={9} />
      <MenuSectionSkeleton count={3} />
    </div>
  )
}
