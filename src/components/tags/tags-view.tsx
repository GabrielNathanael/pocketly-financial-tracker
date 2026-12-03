"use client";

import { useState } from "react";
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

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: "analytics", label: t.tags.tabAnalytics },
    { id: "rules", label: t.tags.tabRules },
    { id: "manage", label: t.tags.tabManage },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-xl font-bold text-foreground">{t.tags.title}</h1>
        <p className="mt-1 text-sm text-foreground-secondary">{t.tags.subtitle}</p>
        {tab === "analytics" && ratesAsOf && (
          <FxAsOfNote asOf={ratesAsOf} className="mt-2 block" />
        )}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={cn(
              "rounded-lg px-3 py-2 text-xs font-bold transition-colors",
              tab === item.id
                ? "gloss-strong border border-primary/20"
                : "glass-soft text-foreground-secondary hover:text-foreground",
            )}
          >
            {item.label}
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
