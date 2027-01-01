"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { ArrowRight, Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n/language-context";
import { utilities } from "@/lib/i18n/modules/utilities";
import {
  UTILITY_TOOL_GROUPS,
  type UtilityToolDef,
  type UtilityToolKey,
} from "@/lib/utilities/tool-registry";

type UtilityTool = UtilityToolDef & {
  title: string;
  desc: string;
  groupLabel: string;
  // Lowercased ID + EN title/description + aliases so search matches
  // either language and common synonyms regardless of the active UI.
  searchText: string;
};

function ToolCard({ tool, showGroup }: { tool: UtilityTool; showGroup?: boolean }) {
  const Icon = tool.icon;
  return (
    <Link
      href={tool.href}
      prefetch={false}
      className="p-4 bg-surface border border-border rounded-2xl flex items-start gap-3 min-w-0 hover:glass-strong transition-colors"
    >
      <div className="glass-soft w-9 h-9 rounded-xl flex items-center justify-center text-foreground shrink-0">
        <Icon className="w-4 h-4" />
      </div>
      <div className="flex-1 min-w-0">
        {showGroup && (
          <div className="mb-1">
            <span className="inline-flex items-center rounded-full glass-soft px-2 py-0.5 text-[9px] font-semibold text-foreground-secondary">
              {tool.groupLabel}
            </span>
          </div>
        )}
        <div className="text-xs font-bold text-foreground truncate">
          {tool.title}
        </div>
        <p className="text-[11px] text-foreground-secondary mt-0.5 line-clamp-2">
          {tool.desc}
        </p>
      </div>
      <ArrowRight className="w-3.5 h-3.5 text-foreground-secondary shrink-0 mt-1" />
    </Link>
  );
}

// Tools home: static launcher only — no feature fetches anything here.
// Search only filters these static titles/descriptions client-side (both
// ID and EN, whatever the active language); each tool loads its own data
// on its own route. Groups are by job: analyses read your ledger, quick
// calculators are instant manual math, planners & simulators model
// scenarios/forwards, data health is housekeeping.
export function UtilitiesHome() {
  const { t } = useLanguage();
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  // Tool definitions (href, icon, i18n keys, aliases) live in the shared
  // registry so global search indexes the exact same list.
  const withGroupLocale = (labelKey: UtilityToolKey, defs: UtilityToolDef[]) => {
    const label = t.utilities[labelKey];
    const searchLabel =
      `${utilities.id[labelKey]} ${utilities.en[labelKey]}`.toLowerCase();
    const tools: UtilityTool[] = defs.map((def) => ({
      ...def,
      title: t.utilities[def.titleKey],
      desc: t.utilities[def.descKey],
      groupLabel: label,
      searchText:
        `${utilities.id[def.titleKey]} ${utilities.id[def.descKey]} ${utilities.en[def.titleKey]} ${utilities.en[def.descKey]} ${(def.aliases ?? []).join(" ")} ${searchLabel}`.toLowerCase(),
    }));
    return { label, tools };
  };

  const groups = UTILITY_TOOL_GROUPS.map((group) =>
    withGroupLocale(group.labelKey, group.tools),
  );

  const trimmedQuery = query.trim();
  const normalizedQuery = trimmedQuery.toLowerCase();
  const queryTokens = normalizedQuery.split(/\s+/).filter(Boolean);
  const isSearching = queryTokens.length > 0;
  const filteredGroups = isSearching
    ? groups.map((group) => ({
        ...group,
        tools: group.tools.filter((tool) =>
          queryTokens.every((token) => tool.searchText.includes(token)),
        ),
      }))
    : groups;
  const filteredTools = filteredGroups.flatMap((group) => group.tools);

  const clearSearch = () => {
    setQuery("");
    searchRef.current?.focus();
  };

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

      <div className="relative">
        <Input
          ref={searchRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t.utilities.toolsSearchPlaceholder}
          aria-label={t.utilities.toolsSearchPlaceholder}
          leftIcon={<Search className="w-4 h-4" />}
          className="glass-soft pl-10 pr-10 py-2.5 rounded-full text-xs font-medium"
        />
        {query && (
          <button
            type="button"
            onClick={clearSearch}
            aria-label={t.utilities.toolsSearchClear}
            className="z-10 absolute right-3 top-1/2 -translate-y-1/2 flex items-center justify-center w-6 h-6 rounded-full text-foreground-secondary hover:text-foreground transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {isSearching ? (
        filteredTools.length === 0 ? (
          <div className="p-6 bg-surface border border-border rounded-2xl flex flex-col items-center gap-3 text-center">
            <div className="glass-soft w-9 h-9 rounded-xl flex items-center justify-center text-foreground">
              <Search className="w-4 h-4" />
            </div>
            <p className="text-xs text-foreground-secondary">
              {t.utilities.toolsSearchNoResults.replace("{query}", trimmedQuery)}
            </p>
            <button
              type="button"
              onClick={clearSearch}
              className="inline-flex items-center gap-1.5 rounded-full glass px-3 py-1.5 text-[11px] font-bold text-foreground hover:glass-strong transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              {t.utilities.toolsSearchClear}
            </button>
          </div>
        ) : (
          <section className="flex flex-col gap-3">
            <div>
              <h2 className="text-sm font-bold text-foreground">
                {t.utilities.toolsSearchResults
                  .replace("{count}", String(filteredTools.length))
                  .replace("{query}", trimmedQuery)}
              </h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {filteredTools.map((tool) => (
                <ToolCard key={tool.href} tool={tool} showGroup />
              ))}
            </div>
          </section>
        )
      ) : (
        groups.map((group) => (
          <section key={group.label} className="flex flex-col gap-3">
            <div>
              <h2 className="text-sm font-bold text-foreground">
                {group.label}
              </h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {group.tools.map((tool) => (
                <ToolCard key={tool.href} tool={tool} />
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
