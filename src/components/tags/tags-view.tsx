"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { BarChart3, SlidersHorizontal, Tags } from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";
import { cn } from "@/lib/utils/cn";
import type { Account, Category, TagRule } from "@/types/database";
import type { TagAnalytics, TagStat } from "@/actions/tag-analytics";
import type { ForexRatesMap } from "@/lib/utils/currency";
import { TagAnalyticsPanel } from "@/components/tags/tag-analytics-panel";
import { TagRulesManager } from "@/components/tags/tag-rules-manager";
import { TagManagePanel } from "@/components/tags/tag-manage-panel";
import { FxAsOfNote } from "@/components/ui/money-display";
import { Skeleton } from "@/components/ui/skeleton";
import { Card } from "@/components/ui/card";

type Tab = "analytics" | "rules" | "manage";

// Stable empty defaults: the render-phase prev-props sync below compares
// prop references, so a fresh `[]` per render would loop forever.
const EMPTY_STATS: TagStat[] = [];
const EMPTY_RULES: TagRule[] = [];
const EMPTY_CATEGORIES: Pick<Category, "id" | "name" | "type">[] = [];
const EMPTY_ACCOUNTS: Pick<Account, "id" | "name">[] = [];

/** Server-branch payload for one tab, cached for instant revisits. */
interface BranchSnapshot {
  stats: TagStat[];
  allTags: string[];
  initialRules: TagRule[];
  categories: Pick<Category, "id" | "name" | "type">[];
  accounts: Pick<Account, "id" | "name">[];
  initialAnalytics: TagAnalytics | null;
  rates?: ForexRatesMap | null;
  ratesAsOf?: string | null;
}

interface Props {
  /** Active tab comes from the server (URL ?tab=), so the page only
   *  fetches the data this tab actually renders. */
  tab: Tab;
  stats?: TagStat[];
  allTags: string[];
  initialRuleKeyword?: string;
  initialRuleTag?: string;
  initialRules?: TagRule[];
  categories?: Pick<Category, "id" | "name" | "type">[];
  accounts?: Pick<Account, "id" | "name">[];
  initialAnalytics?: TagAnalytics | null;
  rates?: ForexRatesMap | null;
  ratesAsOf?: string | null;
}

export function TagsView({
  tab,
  stats = EMPTY_STATS,
  allTags,
  initialRuleKeyword,
  initialRuleTag,
  initialRules = EMPTY_RULES,
  categories = EMPTY_CATEGORIES,
  accounts = EMPTY_ACCOUNTS,
  initialAnalytics = null,
  rates,
  ratesAsOf,
}: Props) {
  const { t } = useLanguage();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();
  // Optimistic target tab: indicator moves immediately on click and the
  // panel area shows a skeleton (not the previous tab dimmed) until the
  // server branch for the new tab arrives.
  const [pendingTab, setPendingTab] = useState<Tab | null>(null);
  if (pendingTab && pendingTab === tab) {
    setPendingTab(null);
  }
  const visibleTab = pendingTab ?? tab;

  // Hybrid tab loading: first visit to a tab navigates (URL-driven,
  // server fetches only that branch); revisits render instantly from
  // the session branch cache with no navigation/fetch — the same
  // trade-off Investments uses for its trade tabs. Any mutation inside
  // a panel clears the whole cache (stats/allTags are shared across
  // tabs), so cached snapshots can never go stale from in-app edits.
  const [branchCache, setBranchCache] = useState(() => new Map<Tab, BranchSnapshot>());
  const visibleTabRef = useRef<Tab>(visibleTab);
  useEffect(() => {
    visibleTabRef.current = visibleTab;
  }, [visibleTab]);

  const propsSnapshot: BranchSnapshot = {
    stats,
    allTags,
    initialRules,
    categories,
    accounts,
    initialAnalytics: initialAnalytics ?? null,
    rates,
    ratesAsOf,
  };
  // Cache the server-backed branch whenever fresh props arrive
  // (initial mount, tab navigation, router.refresh after a mutation).
  // Render-phase prev-props sync, same pattern as pendingTab above.
  const [prevPropsSnapshot, setPrevPropsSnapshot] = useState<BranchSnapshot | null>(null);
  if (
    !prevPropsSnapshot ||
    prevPropsSnapshot.stats !== propsSnapshot.stats ||
    prevPropsSnapshot.allTags !== propsSnapshot.allTags ||
    prevPropsSnapshot.initialRules !== propsSnapshot.initialRules ||
    prevPropsSnapshot.categories !== propsSnapshot.categories ||
    prevPropsSnapshot.accounts !== propsSnapshot.accounts ||
    prevPropsSnapshot.initialAnalytics !== propsSnapshot.initialAnalytics ||
    prevPropsSnapshot.rates !== propsSnapshot.rates ||
    prevPropsSnapshot.ratesAsOf !== propsSnapshot.ratesAsOf
  ) {
    setPrevPropsSnapshot(propsSnapshot);
    setBranchCache((prev) => {
      const next = new Map(prev);
      next.set(tab, propsSnapshot);
      return next;
    });
  }

  const navigateToTab = useCallback(
    (nextTab: Tab) => {
      setPendingTab(nextTab);
      const params = new URLSearchParams(searchParams.toString());
      if (nextTab === "analytics") {
        params.delete("tab");
      } else {
        params.set("tab", nextTab);
      }
      const qs = params.toString();
      startTransition(() => {
        router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
      });
    },
    [pathname, router, searchParams],
  );

  const handleBranchDataChanged = useCallback(() => {
    setBranchCache(new Map());
    if (visibleTabRef.current !== tab) {
      // The visible branch is a cached detour with no server backing:
      // fetch it for real now so the panel re-renders from fresh data.
      navigateToTab(visibleTabRef.current);
    } else {
      router.refresh();
    }
  }, [navigateToTab, router, tab]);

  const handleTabChange = (nextTab: Tab) => {
    if (nextTab === visibleTab || isPending) return;
    if (nextTab === tab || branchCache.has(nextTab)) {
      // Server-backed tab or cached revisit: instant local switch.
      setPendingTab(nextTab === tab ? null : nextTab);
      return;
    }
    navigateToTab(nextTab);
  };

  const activeTab = visibleTab;
  const activeSnapshot: BranchSnapshot | null =
    activeTab === tab ? propsSnapshot : (branchCache.get(activeTab) ?? null);

  const tabs = [
    { id: "analytics", label: t.tags.tabAnalytics, icon: BarChart3 },
    { id: "rules", label: t.tags.tabRules, icon: SlidersHorizontal },
    { id: "manage", label: t.tags.tabManage, icon: Tags },
  ] as const;

  const activeTabIndex = tabs.findIndex((item) => item.id === visibleTab);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">{t.tags.title}</h1>
        <p className="mt-1 text-sm text-foreground-secondary">{t.tags.subtitle}</p>
        {activeTab === "analytics" && activeSnapshot?.ratesAsOf && (
          <FxAsOfNote asOf={activeSnapshot.ratesAsOf} className="mt-2 block" />
        )}
      </div>

      {/* Segmented Control 3-Tab Bar (Matches Portfolio Investment switcher) */}
      <div
        className="glass-soft relative grid grid-cols-3 gap-1 rounded-2xl p-1"
        role="group"
        aria-label={t.tags.title}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-1 left-1 w-[calc((100%-1rem)/3)] rounded-xl glass transition-transform duration-200 ease-out"
          style={{
            transform: `translateX(calc(${activeTabIndex * 100}% + ${activeTabIndex * 0.25}rem))`,
          }}
        />
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => handleTabChange(id)}
            disabled={isPending}
            aria-pressed={visibleTab === id}
            className={cn(
              "relative z-10 flex min-h-10.5 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-center text-xs font-bold transition-colors sm:min-h-11",
              visibleTab === id
                ? "text-foreground"
                : "text-foreground-secondary hover:text-foreground",
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{label}</span>
          </button>
        ))}
      </div>

      <div aria-busy={isPending}>
        {isPending || !activeSnapshot ? (
          <TagsPanelSkeleton tab={activeTab} />
        ) : (
          <>
            {activeTab === "analytics" && (
              <TagAnalyticsPanel
                stats={activeSnapshot.stats}
                initialAnalytics={activeSnapshot.initialAnalytics}
                rates={activeSnapshot.rates}
              />
            )}
            {activeTab === "rules" && (
              <TagRulesManager
                initialRuleKeyword={activeTab === tab ? initialRuleKeyword : undefined}
                initialRuleTag={activeTab === tab ? initialRuleTag : undefined}
                initialRules={activeSnapshot.initialRules}
                allTags={activeSnapshot.allTags}
                categories={activeSnapshot.categories}
                accounts={activeSnapshot.accounts}
                onDataChanged={handleBranchDataChanged}
              />
            )}
            {activeTab === "manage" && (
              <TagManagePanel
                stats={activeSnapshot.stats}
                allTags={activeSnapshot.allTags}
                onDataChanged={handleBranchDataChanged}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** Panel-area skeleton while a tab branch is being fetched. Each variant
 *  mirrors its panel's real structure (the three panels have different
 *  shapes: analytics cards stack, rule cards, compact manage rows). */
function TagsPanelSkeleton({ tab }: { tab: Tab }) {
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
