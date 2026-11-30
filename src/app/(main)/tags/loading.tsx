import { Skeleton } from "@/components/ui/skeleton";

export default function TagsLoading() {
  return (
    <div className="flex flex-col gap-5 animate-in fade-in-50 duration-150" aria-busy="true" aria-live="polite">
      <Skeleton className="h-7 w-32 rounded-md bg-surface-muted" />
      <Skeleton className="h-4 w-72 rounded-md bg-surface-muted" />
      <div className="flex gap-2">
        <Skeleton className="h-9 w-20 rounded-lg bg-surface-muted" />
        <Skeleton className="h-9 w-28 rounded-lg bg-surface-muted" />
        <Skeleton className="h-9 w-24 rounded-lg bg-surface-muted" />
      </div>
      <Skeleton className="h-40 w-full rounded-xl bg-surface-muted" />
      <Skeleton className="h-64 w-full rounded-xl bg-surface-muted" />
    </div>
  );
}
