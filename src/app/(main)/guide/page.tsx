"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useLanguage } from "@/lib/i18n/language-context";
import { ArrowLeft, BookOpen, Search, X } from "lucide-react";
import { GuideAccordion } from "@/components/guide/guide-accordion";
import {
  GUIDE_GROUP_ORDER,
  GUIDE_INITIAL_OPEN_SECTIONS,
  getGuideSections,
} from "@/components/guide/guide-data";
import { Mascot } from "@/components/ui/mascot";

export default function GuidePage() {
  const { t } = useLanguage();
  const g = t.guide;
  const [openSections, setOpenSections] = useState<Record<string, boolean>>(
    GUIDE_INITIAL_OPEN_SECTIONS,
  );
  const [query, setQuery] = useState("");

  const allSections = useMemo(() => getGuideSections(g), [g]);

  const toggleSection = (key: string) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const allOpen = allSections.every((sec) => !!openSections[sec.key]);
  const toggleAll = () => {
    if (allOpen) {
      setOpenSections({});
    } else {
      setOpenSections(
        Object.fromEntries(allSections.map((sec) => [sec.key, true])),
      );
    }
  };

  const jumpTo = (key: string) => {
    setOpenSections((prev) => ({ ...prev, [key]: true }));
    requestAnimationFrame(() => {
      document
        .getElementById(`guide-${key}`)
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const normalizedQuery = query.trim().toLowerCase();
  const filteredSections = useMemo(() => {
    if (!normalizedQuery) return allSections;
    return allSections.filter((sec) => {
      const haystack = [
        sec.data.short,
        sec.data.title,
        sec.data.subtitle,
        sec.data.content,
        ...sec.data.steps,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [allSections, normalizedQuery]);

  const groups = GUIDE_GROUP_ORDER.map((groupKey) => ({
    key: groupKey,
    label: g.groups[groupKey],
    sections: filteredSections.filter((sec) => sec.group === groupKey),
  })).filter((group) => group.sections.length > 0);

  return (
    <div className="flex flex-col gap-5 max-w-3xl mx-auto">
      {/* Top Nav Back */}
      <div className="flex items-center justify-between">
        <Link
          href="/dashboard"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground-secondary hover:text-foreground transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t.common.back}</span>
        </Link>
        <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded glass-soft text-foreground-secondary">
          {g.badge}
        </span>
      </div>

      {/* Hero Header */}
      <div className="p-5 sm:p-6 rounded-xl glass-strong flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-surface-inverse text-foreground-inverse flex items-center justify-center shrink-0">
            <BookOpen className="w-5 h-5" />
          </div>
          <Mascot
            mood="happy"
            interactive={false}
            showTip={false}
            className="w-16 h-16 shrink-0"
          />
          <div>
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-foreground">
              {g.title}
            </h1>
            <p className="text-xs text-foreground-secondary mt-0.5">
              {g.subtitle}
            </p>
          </div>
        </div>
      </div>

      {/* Search + expand/collapse */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-foreground-secondary pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={g.searchPlaceholder}
            className="w-full pl-9 pr-9 py-2.5 rounded-lg glass text-xs sm:text-sm text-foreground placeholder:text-foreground-secondary focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-foreground-secondary hover:text-foreground transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={toggleAll}
          className="shrink-0 px-3 py-2.5 rounded-lg glass text-[11px] font-semibold text-foreground-secondary hover:text-foreground transition-colors cursor-pointer"
        >
          {allOpen ? g.collapseAll : g.expandAll}
        </button>
      </div>

      {/* Quick jump chips */}
      <div className="flex flex-wrap gap-2">
        {allSections.map((sec) => {
          const Icon = sec.icon;
          return (
            <button
              key={sec.key}
              type="button"
              onClick={() => jumpTo(sec.key)}
              className="inline-flex items-center gap-1.5 shrink-0 px-2.5 py-1.5 rounded-full glass text-[11px] font-medium text-foreground-secondary hover:text-foreground transition-colors cursor-pointer"
            >
              <Icon className="w-3.5 h-3.5" />
              {sec.data.short}
            </button>
          );
        })}
      </div>

      {/* Interactive Guide Sections */}
      {groups.map((group) => (
        <section key={group.key} className="flex flex-col gap-3">
          <h2 className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary px-1">
            {group.label}
          </h2>
          {group.sections.map((sec) => (
            <GuideAccordion
              key={sec.key}
              section={sec}
              index={allSections.indexOf(sec) + 1}
              isOpen={!!openSections[sec.key]}
              onToggle={() => toggleSection(sec.key)}
            />
          ))}
        </section>
      ))}

      {groups.length === 0 && (
        <div className="p-8 rounded-xl glass text-center text-xs text-foreground-secondary">
          {g.noResults}
        </div>
      )}
    </div>
  );
}
