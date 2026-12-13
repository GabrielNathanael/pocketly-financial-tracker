import { Skeleton } from "@/components/ui/skeleton";
import { Card } from "@/components/ui/card";

export type TagsTab = "analytics" | "rules" | "manage";

/** Panel-area skeleton while a tab branch is being fetched. Each variant
 *  mirrors its panel's real structure (the three panels have different
 *  shapes: analytics cards stack, rule cards, compact manage rows). */
export function TagsPanelSkeleton({ tab }: { tab: TagsTab }) {
  if (tab === "rules") {
    return (
      <div className="flex flex-col gap-4 animate-in fade-in-50 duration-150" aria-hidden="true">
        <div className="flex items-start justify-between gap-3">
          <div>
            <Skeleton className="h-5 w-32 rounded-md" />
            <Skeleton className="mt-1 h-3 w-56 rounded-md" />
          </div>
          <Skeleton className="h-9 w-24 shrink-0 rounded-lg" />
        </div>

        {[1, 2].map((i) => (
          <Card key={i} className="flex flex-col gap-3 p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Skeleton className="h-4 w-24 rounded" />
                  <Skeleton className="h-3 w-16 rounded" />
                  <Skeleton className="h-4 w-20 rounded" />
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Skeleton className="h-5 w-16 rounded-md" />
                  <Skeleton className="h-5 w-20 rounded-md" />
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Skeleton className="h-6 w-14 rounded-lg" />
                <Skeleton className="h-8 w-8 rounded-lg" />
                <Skeleton className="h-8 w-8 rounded-lg" />
              </div>
            </div>
            <Skeleton className="h-8 w-28 rounded-lg" />
          </Card>
        ))}
      </div>
    );
  }

  if (tab === "manage") {
    return (
      <div className="flex flex-col gap-4 animate-in fade-in-50 duration-150" aria-hidden="true">
        <div>
          <Skeleton className="h-5 w-32 rounded-md" />
          <Skeleton className="mt-1 h-3 w-56 rounded-md" />
        </div>

        <Skeleton className="h-10 w-full rounded-xl" />

        <div className="flex flex-col gap-2">
          {[1, 2, 3, 4, 5].map((i) => (
            <Card key={i} className="flex items-center justify-between gap-3 p-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <Skeleton className="h-3.5 w-3.5 rounded" />
                  <Skeleton className="h-4 w-28 rounded" />
                </div>
                <Skeleton className="mt-1 h-3 w-20 rounded" />
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Skeleton className="h-8 w-8 rounded-lg" />
                <Skeleton className="h-8 w-8 rounded-lg" />
                <Skeleton className="h-8 w-8 rounded-lg" />
              </div>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  // analytics: title + tag select row, then summary / by-category /
  // by-month / recent cards (mirrors the panel's own loading skeleton).
  return (
    <div className="flex flex-col gap-4 animate-in fade-in-50 duration-150" aria-hidden="true">
      <div>
        <Skeleton className="h-5 w-28 rounded-md" />
        <Skeleton className="mt-1 h-3 w-full max-w-64 rounded-md" />
      </div>

      <div className="flex items-center gap-2">
        <Skeleton className="h-10 min-w-0 flex-1 rounded-xl" />
        <Skeleton className="h-10 w-10 shrink-0 rounded-xl sm:w-24" />
      </div>

      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Skeleton className="h-6 w-32 rounded-md" />
          <Skeleton className="h-3 w-24 rounded-md" />
        </div>
        <Skeleton className="mt-1 h-3 w-full max-w-56 rounded-md" />
        <div className="mt-3 flex flex-col gap-2">
          <div className="glass-soft rounded-xl px-3 py-3">
            <Skeleton className="h-3 w-12 rounded" />
            <div className="mt-2 flex flex-col gap-1.5">
              {[1, 2, 3].map((j) => (
                <div key={j} className="flex items-center justify-between gap-3">
                  <Skeleton className="h-3 w-16 rounded" />
                  <Skeleton className="h-3 w-24 rounded" />
                </div>
              ))}
            </div>
          </div>
        </div>
        <Skeleton className="mt-3 h-9 w-36 rounded-lg" />
      </Card>

      {[1, 2, 3].map((i) => (
        <Card key={i} className="p-4">
          <Skeleton className="h-4 w-36 rounded-md" />
          <div className="mt-3 flex flex-col gap-2.5">
            {[1, 2, 3].map((j) => (
              <div key={j} className="flex items-center justify-between gap-3">
                <Skeleton className="h-3 w-28 rounded" />
                <Skeleton className="h-3 w-20 rounded" />
              </div>
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
}
