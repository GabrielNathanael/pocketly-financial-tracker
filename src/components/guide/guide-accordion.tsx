"use client";

import React from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import type { GuideSection } from "@/components/guide/guide-data";

interface GuideAccordionProps {
  section: GuideSection;
  isOpen: boolean;
  onToggle: () => void;
}

export function GuideAccordion({
  section: sec,
  isOpen,
  onToggle,
}: GuideAccordionProps) {
  const IconComponent = sec.icon;

  return (
    <div className="rounded-xl glass overflow-hidden transition-all">
      {/* Header Accordion Toggle */}
      <button
        type="button"
        onClick={onToggle}
        className="w-full flex items-center justify-between p-4 sm:p-5 text-left hover:bg-surface-subtle/50 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-3.5 min-w-0 pr-2">
          <div
            className={cn(
              "w-9 h-9 rounded-lg border flex items-center justify-center shrink-0",
              sec.color,
            )}
          >
            <IconComponent className="w-4 h-4" />
          </div>
          <div className="flex flex-col min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-xs sm:text-sm font-bold text-foreground truncate">
                {sec.data.title}
              </h2>
              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded glass-soft text-foreground-secondary">
                {sec.badge}
              </span>
            </div>
            <p className="text-[11px] text-foreground-secondary mt-0.5 leading-relaxed">
              {sec.data.subtitle}
            </p>
          </div>
        </div>

        <div className="shrink-0 text-foreground-secondary">
          {isOpen ? (
            <ChevronUp className="w-4 h-4" />
          ) : (
            <ChevronDown className="w-4 h-4" />
          )}
        </div>
      </button>

      {/* Collapsible Content */}
      {isOpen && (
        <div className="px-4 pb-4 sm:px-5 sm:pb-5 pt-1 border-t border-border flex flex-col gap-3">
          <p className="text-xs text-foreground-secondary leading-relaxed">
            {sec.data.content}
          </p>

          {/* Step by step checklist */}
          <div className="flex flex-col gap-2 p-3.5 rounded-lg glass">
            {sec.data.steps.map((step, sIdx) => (
              <div key={sIdx} className="flex items-start gap-2 text-xs">
                <CheckCircle2 className="w-4 h-4 text-success shrink-0 mt-0.5" />
                <span className="text-foreground">{step}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
