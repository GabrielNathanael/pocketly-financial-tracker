"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { parseISO, format } from "date-fns";
import { id as idLocale, enUS } from "date-fns/locale";
import { ArrowRight, Plus, Repeat, Search, ShoppingBasket } from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";
import type { SpendingNeedSummary } from "@/actions/utilities-needs";
import { readRecentItems } from "@/components/utilities/recent-items";
import { Skeleton } from "@/components/ui/skeleton";

interface UtilitiesHomeProps {
  total: number;
  recent: SpendingNeedSummary[];
}

// Tools home: two feature pockets. The spending-group card previews the most
// recent saved groups (tap = straight to that group's analysis); the
// purchase card previews the most frequently bought items (tap = straight
// to that item's cycle detail).
export function UtilitiesHome({ total, recent: recentNeeds }: UtilitiesHomeProps) {
  const { t, language } = useLanguage();
  const dateFnsLocale = language === "id" ? idLocale : enUS;
  const [recentItems, setRecentItems] = useState<string[]>([]);
  const [recentsLoaded, setRecentsLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (!cancelled) {
        setRecentItems(readRecentItems());
        setRecentsLoaded(true);
      }
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
            {t.utilities.title}
          </h1>
          <p className="text-sm text-foreground-secondary mt-1">
            {t.utilities.subtitle}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
        {/* Spending groups pocket */}
        <section className="p-5 bg-surface border border-border rounded-2xl flex flex-col gap-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="glass-soft w-9 h-9 rounded-xl flex items-center justify-center text-foreground shrink-0">
                <ShoppingBasket className="w-4 h-4" />
              </div>
              <h2 className="text-sm font-bold text-foreground truncate">
                {t.utilities.needTitle}
              </h2>
            </div>
            <span className="inline-flex items-center rounded-md glass-soft px-1.5 py-0.5 text-[10px] font-bold text-foreground-secondary shrink-0">
              {t.utilities.groupsCount.replace("{count}", String(total))}
            </span>
          </div>

          <div className="flex flex-col gap-2 flex-1">
            {recentNeeds.length === 0 ? (
              <p className="text-[11px] text-foreground-secondary py-1">
                {t.utilities.selectGroupHint}
              </p>
            ) : (
              recentNeeds.map((need) => (
                <Link
                  key={need.id}
                  href={`/utilities/need-analysis?group=${need.id}`}
                  className="glass-soft rounded-xl px-3.5 py-3 flex items-center justify-between gap-3 min-w-0 hover:glass-strong transition-colors"
                >
                  <span className="min-w-0 flex flex-col gap-1.5">
                    <span className="block truncate text-xs font-bold text-foreground">
                      {need.name}
                    </span>
                    {(need.categoryCount > 0 ||
                      need.keywordCount > 0 ||
                      need.manualCount > 0) && (
                      <span className="flex flex-wrap gap-1.5">
                        {need.categoryCount > 0 && (
                          <span className="inline-flex items-center rounded-full bg-surface border border-border px-2 py-0.5 text-[10px] font-bold text-foreground-secondary">
                            {need.categoryCount} {t.utilities.categoriesLabel}
                          </span>
                        )}
                        {need.keywordCount > 0 && (
                          <span className="inline-flex items-center rounded-full bg-surface border border-border px-2 py-0.5 text-[10px] font-bold text-foreground-secondary">
                            {need.keywordCount} {t.utilities.keywordsLabel}
                          </span>
                        )}
                        {need.manualCount > 0 && (
                          <span className="inline-flex items-center rounded-full bg-surface border border-border px-2 py-0.5 text-[10px] font-bold text-foreground-secondary">
                            {need.manualCount} {t.utilities.manualLabel}
                          </span>
                        )}
                      </span>
                    )}
                  </span>
                  <span className="text-[10px] font-mono text-foreground-secondary shrink-0">
                    {format(parseISO(need.updatedAt), "d MMM yyyy", {
                      locale: dateFnsLocale,
                    })}
                  </span>
                </Link>
              ))
            )}
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/utilities/need-analysis"
              className="flex-1 px-4 py-2.5 rounded-xl glass text-xs font-bold cursor-pointer inline-flex items-center justify-center gap-1.5"
            >
              {t.utilities.viewAllGroups}
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
            <Link
              href="/utilities/need-analysis?new=1"
              className="px-4 py-2.5 rounded-xl bg-foreground text-foreground-inverse text-xs font-bold cursor-pointer inline-flex items-center justify-center gap-1.5 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              {t.utilities.newGroup}
            </Link>
          </div>
        </section>

        {/* Purchase interval pocket */}
        <section className="p-5 bg-surface border border-border rounded-2xl flex flex-col gap-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="glass-soft w-9 h-9 rounded-xl flex items-center justify-center text-foreground shrink-0">
                <Repeat className="w-4 h-4" />
              </div>
              <h2 className="text-sm font-bold text-foreground truncate">
                {t.utilities.intervalTitle}
              </h2>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 flex-1 content-start">
            {!recentsLoaded ? (
              <>
                <Skeleton className="h-9 w-24 rounded-full" />
                <Skeleton className="h-9 w-32 rounded-full" />
                <Skeleton className="h-9 w-20 rounded-full" />
              </>
            ) : recentItems.length === 0 ? (
              <p className="text-[11px] text-foreground-secondary py-1">
                {t.utilities.purchaseKeywordHint}
              </p>
            ) : (
              recentItems.map((label) => (
                <Link
                  key={label}
                  href={`/utilities/purchase-interval?item=${encodeURIComponent(label)}`}
                  className="inline-flex items-center min-h-[36px] px-3 rounded-full glass-soft hover:glass-strong text-xs font-bold text-foreground transition-colors"
                >
                  <span className="truncate max-w-[160px]">{label}</span>
                </Link>
              ))
            )}
          </div>

          <Link
            href="/utilities/purchase-interval?search=1"
            className="px-4 py-2.5 rounded-xl bg-foreground text-foreground-inverse text-xs font-bold cursor-pointer inline-flex items-center justify-center gap-1.5"
          >
            <Search className="w-3.5 h-3.5" />
            {t.utilities.findOtherItem}
          </Link>
        </section>
      </div>
    </div>
  );
}
