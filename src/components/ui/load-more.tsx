"use client";

import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/i18n/language-context";
import { cn } from "@/lib/utils/cn";

interface LoadMoreProps {
  shown: number;
  total: number;
  onLoadMore: () => void;
  onLoadAll?: () => void;
  loading?: boolean;
  /** Items that will be loaded by the next "load more" action. */
  nextCount?: number;
  className?: string;
}

export function LoadMore({
  shown,
  total,
  onLoadMore,
  onLoadAll,
  loading = false,
  nextCount,
  className,
}: LoadMoreProps) {
  const { t, language } = useLanguage();
  const [activeAction, setActiveAction] = useState<"more" | "all" | null>(null);
  const remaining = Math.max(0, total - shown);
  const count = nextCount ?? remaining;

  useEffect(() => {
    if (!loading) setActiveAction(null);
  }, [loading]);

  if (remaining <= 0) return null;

  const loadingMore = loading && activeAction !== "all";
  const loadingAll = loading && activeAction === "all";

  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-2xl border-2 border-border/40 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between",
        className,
      )}
    >
      <p className="text-[11px] tabular-nums text-foreground-secondary">
        <span className="font-semibold text-foreground">{shown}</span>
        {" "}
        {language === "en" ? "of" : "dari"}
        {" "}
        <span className="font-semibold text-foreground">{total}</span>
        {" "}
        {language === "en" ? "items" : "data"}
      </p>

      <div className="flex items-center gap-2 w-full sm:w-auto">
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setActiveAction("more");
            onLoadMore();
          }}
          disabled={loading}
          aria-busy={loadingMore}
          className="min-w-[9.5rem] flex-1 sm:flex-initial cursor-pointer text-xs font-semibold"
        >
          {loadingMore ? (
            <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5" />
              {t.common.loadMore}
              {count > 0 ? <span className="text-foreground-secondary">+{count}</span> : null}
            </>
          )}
        </Button>
        {onLoadAll ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setActiveAction("all");
              onLoadAll();
            }}
            disabled={loading}
            aria-busy={loadingAll}
            className="min-w-[6.5rem] flex-1 sm:flex-initial cursor-pointer text-xs text-foreground-secondary hover:text-foreground"
          >
            {loadingAll ? (
              <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
            ) : (
              t.common.showAll
            )}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
