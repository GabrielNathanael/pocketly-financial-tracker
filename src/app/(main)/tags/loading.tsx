"use client";

import { useSearchParams } from "next/navigation";
import { Skeleton } from "@/components/ui/skeleton";
import {
  TagsPanelSkeleton,
  type TagsTab,
} from "@/components/tags/tags-panel-skeleton";

// The page is a single route whose active tab lives in ?tab=, so the route
// fallback resolves the tab the same way page.tsx does and mirrors it with
// the matching panel skeleton (previously every tab got the analytics shape).
function resolveTab(value: string | null): TagsTab {
  return value === "rules" || value === "manage" ? value : "analytics";
}

export default function TagsLoading() {
  const searchParams = useSearchParams();
  const tab = resolveTab(searchParams.get("tab"));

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

      <TagsPanelSkeleton tab={tab} />
    </div>
  );
}
