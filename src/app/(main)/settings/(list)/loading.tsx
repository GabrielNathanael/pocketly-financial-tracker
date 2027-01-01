import React from "react";
import { Skeleton } from "@/components/ui/skeleton";

const CARD = "p-4 sm:p-5 rounded-xl glass";
const ICON = "w-10 h-10 rounded-xl glass-soft border border-border shrink-0";
const SMALL_ICON = "w-9 h-9 rounded-lg glass-soft border border-border shrink-0";

function SectionLabel({ width }: { width: string }) {
  return (
    <div className="px-1">
      <Skeleton className={`h-2.5 ${width} rounded-md`} />
    </div>
  );
}

function TextBars({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <Skeleton className={`h-3.5 ${title} rounded-md`} />
      <Skeleton className={`h-2.5 ${description} rounded-md`} />
    </div>
  );
}

function RowCard({
  title,
  description,
  control,
  iconClassName = ICON,
}: {
  title: string;
  description: string;
  control?: React.ReactNode;
  iconClassName?: string;
}) {
  return (
    <div
      className={`${CARD} flex flex-col sm:flex-row sm:items-center justify-between gap-4`}
    >
      <div className="flex items-center gap-3 min-w-0">
        <Skeleton className={iconClassName} />
        <TextBars title={title} description={description} />
      </div>
      {control}
    </div>
  );
}

export default function SettingsLoading() {
  return (
    <div
      className="flex flex-col gap-6 max-w-xl mx-auto"
      aria-busy="true"
      aria-live="polite"
    >
      <div className="flex flex-col gap-1.5">
        <Skeleton className="h-8 w-48 rounded-md sm:h-10" />
        <Skeleton className="h-4 w-72 max-w-full rounded-md" />
      </div>

      <div className="flex flex-col gap-4 rounded-xl glass p-4 sm:p-5">
        <div className="flex min-w-0 items-center gap-3.5">
          <Skeleton className="h-14 w-14 rounded-full glass-soft shrink-0" />
          <div className="min-w-0 flex-1 flex flex-col gap-1.5">
            <Skeleton className="h-2.5 w-14 rounded-md" />
            <Skeleton className="h-4 w-52 max-w-full rounded-md" />
          </div>
        </div>
        <div className="flex flex-col gap-2 border-t border-border/60 pt-4 sm:flex-row sm:items-center sm:justify-end">
          <Skeleton className="h-9 w-full sm:w-36 rounded-lg glass-soft border border-border" />
          <Skeleton className="h-9 w-full sm:w-24 rounded-lg glass-soft border border-border" />
        </div>
      </div>

      <section className="flex flex-col gap-3">
        <SectionLabel width="w-20" />
        <div className="flex flex-col gap-3">
          <RowCard
            title="w-40"
            description="w-56"
            control={
              <Skeleton className="h-9 w-full sm:w-52 rounded-lg glass-soft border border-border shrink-0" />
            }
          />

          <RowCard
            title="w-28"
            description="w-52"
            control={
              <Skeleton className="h-9 w-full sm:w-64 rounded-lg glass-soft border border-border shrink-0" />
            }
          />

          <div className={`${CARD} flex flex-col gap-4`}>
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div className="min-w-0 flex flex-col gap-1.5">
                <Skeleton className="h-3.5 w-32 rounded-md" />
                <Skeleton className="h-2.5 w-56 max-w-full rounded-md" />
                <div className="mt-1 flex flex-col gap-1">
                  <Skeleton className="h-2.5 w-44 max-w-full rounded-md" />
                  <Skeleton className="h-2.5 w-36 max-w-full rounded-md" />
                </div>
              </div>
              <Skeleton className="h-8 w-28 rounded-lg glass-soft border border-border self-start sm:self-auto shrink-0" />
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <Skeleton className="h-2.5 w-20 rounded-md" />
              </div>
              <div className="flex flex-col gap-2">
                {[1, 2, 3].map((i) => (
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
                <Skeleton className="h-10 w-full rounded-xl border border-border/60 glass-soft" />
              </div>
            </div>
          </div>

          <RowCard
            title="w-28"
            description="w-52"
            control={
              <div className="grid grid-cols-2 w-full sm:w-auto p-1 glass rounded-lg gap-1 shrink-0">
                <Skeleton className="h-8 w-full sm:w-28 rounded-lg glass-soft" />
                <Skeleton className="h-8 w-full sm:w-20 rounded-lg glass" />
              </div>
            }
          />

          <div
            className={`${CARD} flex flex-col sm:flex-row sm:items-center justify-between gap-4`}
          >
            <TextBars title="w-32" description="w-48" />
            <div className="p-0.5 glass-soft rounded-lg grid grid-cols-3 w-full sm:w-auto gap-0.5">
              {[1, 2, 3].map((i) => (
                <Skeleton
                  key={i}
                  className="h-7 w-full sm:w-20 rounded-md glass"
                />
              ))}
            </div>
          </div>

          {/* Pocky presence card */}
          <div className={`${CARD} flex flex-col gap-3`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <Skeleton className={ICON} />
                <div className="flex flex-col gap-1.5 min-w-0">
                  <Skeleton className="h-3.5 w-16 rounded-md" />
                  <Skeleton className="h-2.5 w-52 max-w-full rounded-md" />
                </div>
              </div>
              <div className="grid grid-cols-2 w-full sm:w-auto p-1 glass rounded-lg gap-1 shrink-0">
                <Skeleton className="h-8 w-full sm:w-20 rounded-lg glass-soft" />
                <Skeleton className="h-8 w-full sm:w-20 rounded-lg glass" />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-border/60 pt-3">
              <Skeleton className="h-3.5 w-24 rounded-md" />
              <div className="grid grid-cols-3 w-full sm:w-auto p-1 glass rounded-lg gap-1 shrink-0">
                {[1, 2, 3].map((i) => (
                  <Skeleton
                    key={i}
                    className="h-8 w-full sm:w-20 rounded-lg glass-soft"
                  />
                ))}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-border/60 pt-3">
              <Skeleton className="h-3.5 w-28 rounded-md" />
              <div className="grid grid-cols-2 w-full sm:w-auto p-1 glass rounded-lg gap-1 shrink-0">
                <Skeleton className="h-8 w-full sm:w-20 rounded-lg glass-soft" />
                <Skeleton className="h-8 w-full sm:w-20 rounded-lg glass" />
              </div>
            </div>

            {/* Birth date row: label + description on the left, date control right */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 border-t border-border/60 pt-3">
              <div className="min-w-0 flex flex-col gap-1.5">
                <Skeleton className="h-3.5 w-24 rounded-md" />
                <Skeleton className="h-2.5 w-56 max-w-full rounded-md" />
              </div>
              <Skeleton className="h-9 w-full sm:w-44 rounded-lg glass-soft border border-border shrink-0" />
            </div>

            <div className="flex flex-col gap-2 border-t border-border/60 pt-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-3">
                <Skeleton className="h-3.5 w-24 rounded-md" />
                <Skeleton className="h-3.5 w-40 max-w-full rounded-md sm:shrink-0" />
              </div>
              <div className="flex items-center gap-1" aria-hidden="true">
                {[1, 2, 3, 4, 5].map((i) => (
                  <Skeleton key={i} className="h-4 w-4 rounded-md" />
                ))}
              </div>
              <div className="flex flex-col gap-1.5">
                <Skeleton className="h-2.5 w-full max-w-sm rounded-md" />
                <Skeleton className="h-2.5 w-56 max-w-full rounded-md" />
              </div>
              <div className="flex flex-col gap-1">
                <Skeleton className="h-1.5 w-full rounded-full" />
                <Skeleton className="h-2.5 w-28 rounded-md" />
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <SectionLabel width="w-28" />
        <div className="flex flex-col gap-3">
          <div
            className={`${CARD} flex flex-col sm:flex-row sm:items-center justify-between gap-4`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <Skeleton className={SMALL_ICON} />
              <div className="flex flex-col gap-1.5 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <Skeleton className="h-3 w-28 rounded-md" />
                  <Skeleton className="h-4 w-16 rounded-full glass-soft border border-border" />
                </div>
                <Skeleton className="h-2.5 w-56 max-w-full rounded-md" />
              </div>
            </div>
            <Skeleton className="h-8 w-full sm:w-24 rounded-lg glass-soft shrink-0 self-start sm:self-auto" />
          </div>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <SectionLabel width="w-24" />
        <div className="flex flex-col gap-3">
          <RowCard
            title="w-36"
            description="w-56"
            control={
              <Skeleton className="h-9 w-28 rounded-xl glass-soft shrink-0 self-start sm:self-auto" />
            }
          />
          <RowCard
            title="w-40"
            description="w-56"
            control={
              <Skeleton className="h-9 w-28 rounded-xl glass-soft shrink-0 self-start sm:self-auto" />
            }
          />

          {/* Backup & restore group, matching the live layout */}
          <div className="flex flex-col gap-3 pt-1">
            <SectionLabel width="w-28" />

            {/* Export card */}
            <div className={`${CARD} flex flex-col gap-4`}>
              <div className="flex items-center gap-2.5">
                <Skeleton className="w-8 h-8 rounded-lg glass-soft border border-border shrink-0" />
                <TextBars title="w-32" description="w-56" />
              </div>
              <div className="flex flex-col gap-3 pt-3.5 border-t border-border">
                <Skeleton className="h-2.5 w-28 rounded-md" />
                <div className="flex flex-wrap gap-1.5">
                  {["w-10", "w-16", "w-16", "w-16", "w-12"].map((w, i) => (
                    <Skeleton
                      key={i}
                      className={`h-7 ${w} rounded-lg glass-soft border border-border`}
                    />
                  ))}
                </div>
                <div className="flex flex-wrap gap-2 pt-0.5">
                  <Skeleton className="h-8 w-32 rounded-lg glass-soft border border-border" />
                  <Skeleton className="h-8 w-28 rounded-lg glass-soft border border-border" />
                </div>
              </div>
            </div>

            {/* Import card */}
            <div className={`${CARD} flex flex-col gap-4`}>
              <div className="flex items-center gap-2.5">
                <Skeleton className="w-8 h-8 rounded-lg glass-soft border border-border shrink-0" />
                <TextBars title="w-28" description="w-64" />
              </div>
              <div className="flex flex-col gap-3 pt-3.5 border-t border-border">
                <Skeleton className="h-11 w-full rounded-xl glass-soft border border-dashed border-border" />
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
