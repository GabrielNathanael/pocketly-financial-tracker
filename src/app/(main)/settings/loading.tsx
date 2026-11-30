import React from 'react'
import { Skeleton } from '@/components/ui/skeleton'

const CARD = 'p-4 sm:p-5 rounded-xl bg-surface border border-border'
const ICON = 'w-9 h-9 rounded-lg bg-surface-subtle border border-border shrink-0'

function TextBars({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <Skeleton className={`h-3 ${title} rounded-md bg-surface-muted`} />
      <Skeleton className={`h-2.5 ${description} rounded-md bg-surface-subtle`} />
    </div>
  )
}

function RowCard({
  title,
  description,
  control,
}: {
  title: string
  description: string
  control?: React.ReactNode
}) {
  return (
    <div className={`${CARD} flex flex-col sm:flex-row sm:items-center justify-between gap-4`}>
      <div className="flex items-center gap-3 min-w-0">
        <Skeleton className={ICON} />
        <TextBars title={title} description={description} />
      </div>
      {control}
    </div>
  )
}

export default function SettingsLoading() {
  return (
    <div className="flex flex-col gap-4 max-w-xl mx-auto animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      {/* 1. Header */}
      <div className="flex flex-col gap-1.5">
        <Skeleton className="h-6 w-40 rounded-md bg-surface-muted" />
        <Skeleton className="h-3 w-64 max-w-full rounded-md bg-surface-subtle" />
      </div>

      {/* 2. Account Info */}
      <div className={`${CARD} flex flex-col gap-3`}>
        <div className="flex items-center gap-3">
          <Skeleton className={ICON} />
          <div className="flex flex-col gap-1.5 min-w-0">
            <Skeleton className="h-3 w-36 rounded-md bg-surface-muted" />
            <Skeleton className="h-3 w-48 max-w-full rounded-md bg-surface-subtle" />
          </div>
        </div>
      </div>

      {/* 3. Audit Log Shortcut */}
      <RowCard
        title="w-44"
        description="w-56"
        control={<Skeleton className="h-8 w-32 rounded-lg bg-surface-muted shrink-0 self-start sm:self-auto" />}
      />

      {/* 4. Primary Display Currency */}
      <RowCard
        title="w-36"
        description="w-56"
        control={<Skeleton className="h-9 w-full sm:w-48 rounded-lg bg-surface-subtle border border-border shrink-0" />}
      />

      {/* 5. Forex Sync + Live Rates Matrix */}
      <div className={`${CARD} flex flex-col gap-3.5`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <TextBars title="w-32" description="w-56" />
          <Skeleton className="h-8 w-24 rounded-lg bg-surface-subtle border border-border self-start sm:self-auto" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-border">
          {[1, 2, 3].map((i) => (
            <div key={i} className="p-2.5 rounded-lg bg-canvas dark:bg-surface-subtle border border-border flex flex-col gap-1.5">
              <Skeleton className="h-2.5 w-14 rounded-md bg-surface-subtle" />
              <Skeleton className="h-3.5 w-24 rounded-md bg-surface-muted" />
            </div>
          ))}
        </div>
      </div>

      {/* 6. Language Switcher */}
      <RowCard
        title="w-28"
        description="w-52"
        control={
          <div className="grid grid-cols-2 w-full sm:w-auto p-1 bg-surface-subtle rounded-lg border border-border gap-1">
            <Skeleton className="h-6 w-full sm:w-24 rounded-md bg-surface-muted" />
            <Skeleton className="h-6 w-full sm:w-20 rounded-md bg-surface-subtle" />
          </div>
        }
      />

      {/* 7. Theme Settings */}
      <div className={`${CARD} flex flex-col sm:flex-row sm:items-center justify-between gap-4`}>
        <TextBars title="w-32" description="w-48" />
        <div className="p-0.5 bg-muted rounded-lg border border-border grid grid-cols-3 w-full sm:w-auto gap-0.5">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-7 w-full sm:w-20 rounded-md bg-surface-muted" />
          ))}
        </div>
      </div>

      {/* 8. App Lock */}
      <div className={`${CARD} flex flex-col sm:flex-row sm:items-center justify-between gap-4`}>
        <div className="flex items-center gap-3 min-w-0">
          <Skeleton className={ICON} />
          <div className="flex flex-col gap-1.5 min-w-0">
            <div className="flex items-center gap-2">
              <Skeleton className="h-3 w-28 rounded-md bg-surface-muted" />
              <Skeleton className="h-4 w-14 rounded-full bg-surface-subtle border border-border" />
            </div>
            <Skeleton className="h-2.5 w-56 max-w-full rounded-md bg-surface-subtle" />
          </div>
        </div>
        <Skeleton className="h-8 w-24 rounded-lg bg-surface-muted shrink-0 self-start sm:self-auto" />
      </div>

      {/* 9. Privacy Screen Card */}
      <RowCard
        title="w-40"
        description="w-56"
        control={
          <div className="inline-flex items-center gap-2.5 px-3 py-2 rounded-xl bg-surface-subtle border border-border self-start sm:self-auto">
            <Skeleton className="relative w-8 h-4.5 rounded-full bg-border">
              <span className="absolute top-0.5 left-0.5 w-3.5 h-3.5 rounded-full bg-surface shadow-xs" />
            </Skeleton>
            <Skeleton className="h-3 w-8 rounded-md bg-surface-muted" />
          </div>
        }
      />

      {/* 10. User Guide */}
      <RowCard
        title="w-40"
        description="w-56"
        control={<Skeleton className="h-8 w-28 rounded-lg bg-surface-muted shrink-0 self-start sm:self-auto" />}
      />

      {/* 11. Export Data Card */}
      <div className={`${CARD} flex flex-col gap-4`}>
        <div className="flex items-center gap-2.5">
          <Skeleton className="w-8 h-8 rounded-lg bg-surface-subtle border border-border shrink-0" />
          <TextBars title="w-32" description="w-56" />
        </div>
        <div className="flex flex-col gap-3 pt-3.5 border-t border-border">
          <Skeleton className="h-2.5 w-28 rounded-md bg-surface-subtle" />
          <div className="flex flex-wrap gap-1.5">
            {['w-10', 'w-16', 'w-16', 'w-16', 'w-12'].map((w, i) => (
              <Skeleton key={i} className={`h-7 ${w} rounded-lg bg-surface-subtle border border-border`} />
            ))}
          </div>
          <div className="flex flex-wrap gap-2 pt-0.5">
            <Skeleton className="h-8 w-28 rounded-lg bg-surface-subtle border border-border" />
            <Skeleton className="h-8 w-24 rounded-lg bg-surface-subtle border border-border" />
          </div>
        </div>
      </div>

      {/* 12. Sign Out */}
      <div className={`${CARD} flex items-center justify-between gap-4`}>
        <TextBars title="w-28" description="w-44" />
        <Skeleton className="h-8 w-20 rounded-lg bg-surface-muted shrink-0" />
      </div>
    </div>
  )
}
