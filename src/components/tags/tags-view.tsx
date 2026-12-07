"use client";

import { useState } from "react";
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

type Tab = "analytics" | "rules" | "manage";

interface Props {
  rules: TagRule[];
  stats: TagStat[];
  allTags: string[];
  categories: Category[];
  accounts: Account[];
  initialAnalytics: TagAnalytics | null;
  rates?: ForexRatesMap | null;
  ratesAsOf?: string | null;
}

export function TagsView({
  rules,
  stats,
  allTags,
  categories,
  accounts,
  initialAnalytics,
  rates,
  ratesAsOf,
}: Props) {
  const { t } = useLanguage();
  const [tab, setTab] = useState<Tab>("analytics");

  const tabs = [
    { id: "analytics", label: t.tags.tabAnalytics, icon: BarChart3 },
    { id: "rules", label: t.tags.tabRules, icon: SlidersHorizontal },
    { id: "manage", label: t.tags.tabManage, icon: Tags },
  ] as const;

  const activeTabIndex = tabs.findIndex((item) => item.id === tab);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">{t.tags.title}</h1>
        <p className="mt-1 text-sm text-foreground-secondary">{t.tags.subtitle}</p>
        {tab === "analytics" && ratesAsOf && (
          <FxAsOfNote asOf={ratesAsOf} className="mt-2 block" />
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
            onClick={() => setTab(id)}
            aria-pressed={tab === id}
            className={cn(
              "relative z-10 flex min-h-10.5 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-center text-xs font-bold transition-colors sm:min-h-11",
              tab === id
                ? "text-foreground"
                : "text-foreground-secondary hover:text-foreground",
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{label}</span>
          </button>
        ))}
      </div>

      {tab === "analytics" && (
        <TagAnalyticsPanel
          stats={stats}
          initialAnalytics={initialAnalytics}
          rates={rates}
        />
      )}
      {tab === "rules" && (
        <TagRulesManager
          initialRules={rules}
          allTags={allTags}
          categories={categories}
          accounts={accounts}
        />
      )}
      {tab === "manage" && <TagManagePanel stats={stats} allTags={allTags} />}
    </div>
  );
}
