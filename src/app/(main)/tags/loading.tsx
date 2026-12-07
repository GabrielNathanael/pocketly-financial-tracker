import { Skeleton } from "@/components/ui/skeleton";
import { Card } from "@/components/ui/card";

export default function TagsLoading() {
  return (
    <div
      className="flex flex-col gap-5 animate-in fade-in-50 duration-150"
      aria-busy="true"
      aria-live="polite"
    >
      <div>
        <Skeleton className="h-9 w-32 rounded-md sm:w-36" />
        <Skeleton className="mt-1 h-4 w-full max-w-72 rounded-md" />
      </div>

      <div className="flex flex-wrap gap-1.5">
        <Skeleton className="h-9 w-20 rounded-lg" />
        <Skeleton className="h-9 w-20 rounded-lg" />
        <Skeleton className="h-9 w-16 rounded-lg" />
      </div>

      <div className="flex flex-col gap-4">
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
            {[1, 2].map((i) => (
              <div key={i} className="glass-soft rounded-xl px-3 py-3">
                <Skeleton className="h-3 w-12 rounded" />
                <div className="mt-2 flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-3">
                    <Skeleton className="h-3 w-16 rounded" />
                    <Skeleton className="h-3 w-24 rounded" />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <Skeleton className="h-3 w-16 rounded" />
                    <Skeleton className="h-3 w-24 rounded" />
                  </div>
                  <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-1.5">
                    <Skeleton className="h-3 w-10 rounded" />
                    <Skeleton className="h-3 w-24 rounded" />
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Skeleton className="h-9 w-36 rounded-lg" />
          </div>
        </Card>

        <Card className="p-4">
          <Skeleton className="h-4 w-36 rounded-md" />
          <div className="mt-3 flex flex-col gap-1">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="flex w-full items-start justify-between gap-3 rounded-lg px-2 py-1.5"
              >
                <Skeleton className="h-3 w-24 rounded pt-0.5" />
                <div className="flex shrink-0 flex-col items-end gap-0.5">
                  <Skeleton className="h-3 w-20 rounded" />
                  <Skeleton className="h-3 w-16 rounded" />
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Skeleton className="h-4 w-28 rounded-md" />
          </div>
          <div className="mt-3 flex flex-col gap-2">
            {[1, 2, 3].map((i) => (
              <div key={i} className="flex items-center justify-between gap-3 border-t border-border py-2 first:border-t-0 first:pt-0">
                <Skeleton className="h-3 w-20 rounded" />
                <Skeleton className="h-3 w-12 rounded" />
                <Skeleton className="h-3 w-20 rounded" />
                <Skeleton className="h-3 w-20 rounded" />
                <Skeleton className="h-3 w-20 rounded" />
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-4">
          <Skeleton className="h-4 w-36 rounded-md" />
          <div className="mt-3 flex flex-col divide-y divide-border">
            {[1, 2, 3].map((i) => (
              <div key={i} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <Skeleton className="h-3 w-32 max-w-full rounded" />
                  <Skeleton className="mt-1 h-3 w-40 max-w-full rounded" />
                </div>
                <Skeleton className="h-3 w-20 shrink-0 rounded" />
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
