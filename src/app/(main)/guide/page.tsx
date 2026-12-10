"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useLanguage } from "@/lib/i18n/language-context";
import { ArrowLeft, BookOpen } from "lucide-react";
import { GuideAccordion } from "@/components/guide/guide-accordion";
import {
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

  const toggleSection = (key: string) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const sections = getGuideSections(g);

  return (
    <div className="flex flex-col gap-6 max-w-3xl mx-auto">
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
          <Mascot mood="happy" interactive={false} showTip={false} className="w-16 h-16 shrink-0" />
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

      {/* Interactive Guide Sections List */}
      <div className="flex flex-col gap-3.5">
        {sections.map((sec) => {
          if (!sec.data) return null;
          const isOpen = !!openSections[sec.key];

          return (
            <GuideAccordion
              key={sec.key}
              section={sec}
              isOpen={isOpen}
              onToggle={() => toggleSection(sec.key)}
            />
          );
        })}
      </div>
    </div>
  );
}
