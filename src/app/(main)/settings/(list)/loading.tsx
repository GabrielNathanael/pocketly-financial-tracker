import React from "react";
import { Skeleton } from "@/components/ui/skeleton";

const CARD = "p-4 sm:p-5 rounded-xl glass";
const ICON = "w-10 h-10 rounded-xl glass-strong border border-border shrink-0";
const SMALL_ICON = "w-9 h-9 rounded-lg glass-strong border border-border shrink-0";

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
      className="flex flex-col gap-6 max-w-xl mx-auto animate-in fade-in-50 duration-150"
      aria-busy="true"
      aria-live="polite"
    >
      <div className="flex flex-col gap-1.5">
        <Skeleton className="h-7 w-40 rounded-md" />
        <Skeleton className="h-3.5 w-64 max-w-full rounded-md" />
      </div>

      <div className="rounded-2xl glass p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-col gap-1.5 min-w-0">
          <Skeleton className="h-2.5 w-14 rounded-md" />
          <Skeleton className="h-4 w-52 max-w-full rounded-md" />
        </div>
        <Skeleton className="h-8 w-24 rounded-lg glass-strong border border-border shrink-0 self-start sm:self-auto" />
      </div>

      <section className="flex flex-col gap-3">
        <SectionLabel width="w-20" />
        <div className="flex flex-col gap-3">
          <RowCard
            title="w-40"
            description="w-56"
            control={
              <Skeleton className="h-9 w-full sm:w-52 rounded-lg glass-strong border border-border shrink-0" />
            }
          />

          <RowCard
            title="w-28"
            description="w-52"
            control={
              <Skeleton className="h-9 w-full sm:w-64 rounded-lg glass-strong border border-border shrink-0" />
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
              <Skeleton className="h-8 w-28 rounded-lg glass-strong border border-border self-start sm:self-auto shrink-0" />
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
              <div className="grid grid-cols-2 w-full sm:w-auto p-1 bg-surface-subtle/60 border border-border/60 rounded-xl gap-1 shrink-0">
                <Skeleton className="h-8 w-full sm:w-28 rounded-lg glass-strong" />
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
                  <Skeleton className="h-4 w-16 rounded-full glass-strong border border-border" />
                </div>
                <Skeleton className="h-2.5 w-56 max-w-full rounded-md" />
              </div>
            </div>
            <Skeleton className="h-8 w-full sm:w-24 rounded-lg glass-strong shrink-0 self-start sm:self-auto" />
          </div>

          <div
            className={`${CARD} flex flex-col sm:flex-row sm:items-center justify-between gap-4`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <Skeleton className={SMALL_ICON} />
              <div className="flex flex-col gap-1.5 min-w-0">
                <Skeleton className="h-3 w-32 rounded-md" />
                <Skeleton className="h-2.5 w-56 max-w-full rounded-md" />
              </div>
            </div>
            <div className="inline-flex items-center gap-2.5 px-3 py-2 rounded-xl glass-soft self-start sm:self-auto shrink-0">
              <Skeleton className="relative w-8 h-4.5 rounded-full glass">
                <span className="absolute top-0.5 left-0.5 w-3.5 h-3.5 rounded-full bg-surface shadow-xs" />
              </Skeleton>
              <Skeleton className="h-3 w-8 rounded-md glass" />
            </div>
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
              <Skeleton className="h-9 w-28 rounded-xl glass-strong shrink-0 self-start sm:self-auto" />
            }
          />
          <RowCard
            title="w-40"
            description="w-56"
            control={
              <Skeleton className="h-9 w-28 rounded-xl glass-strong shrink-0 self-start sm:self-auto" />
            }
          />

          <div className={`${CARD} flex flex-col gap-4`}>
            <div className="flex items-center gap-2.5">
              <Skeleton className="w-8 h-8 rounded-lg glass-strong border border-border shrink-0" />
              <TextBars title="w-32" description="w-56" />
            </div>
            <div className="flex flex-col gap-3 pt-3.5 border-t border-border">
              <Skeleton className="h-2.5 w-28 rounded-md" />
              <div className="flex flex-wrap gap-1.5">
                {["w-10", "w-16", "w-16", "w-16", "w-12"].map((w, i) => (
                  <Skeleton
                    key={i}
                    className={`h-7 ${w} rounded-lg glass-strong border border-border`}
                  />
                ))}
              </div>
              <div className="flex flex-wrap gap-2 pt-0.5">
                <Skeleton className="h-8 w-28 rounded-lg glass-strong border border-border" />
                <Skeleton className="h-8 w-24 rounded-lg glass-strong border border-border" />
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
