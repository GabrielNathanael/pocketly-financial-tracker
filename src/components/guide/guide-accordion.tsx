"use client";

import React from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import type { GuideSection } from "@/components/guide/guide-data";

interface GuideAccordionProps {
  section: GuideSection;
  index: number;
  isOpen: boolean;
  onToggle: () => void;
}

export function GuideAccordion({
  section: sec,
  index,
  isOpen,
  onToggle,
}: GuideAccordionProps) {
  const IconComponent = sec.icon;
  const panelId = `guide-panel-${sec.key}`;

  return (
    <div
      id={`guide-${sec.key}`}
      className="rounded-xl glass overflow-hidden transition-all scroll-mt-24"
    >
      {/* Header Accordion Toggle */}
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        aria-controls={panelId}
        className="w-full flex items-center justify-between gap-3 p-4 sm:p-5 text-left hover:bg-surface-subtle/50 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-3.5 min-w-0">
          <span className="hidden sm:block font-mono text-[10px] font-bold text-foreground-tertiary w-5 shrink-0">
            {String(index).padStart(2, "0")}
          </span>
          <div
            className={cn(
              "w-9 h-9 rounded-lg border flex items-center justify-center shrink-0",
              sec.color,
            )}
          >
            <IconComponent className="w-4 h-4" />
          </div>
          <div className="flex flex-col min-w-0">
            <h2 className="text-xs sm:text-sm font-bold text-foreground">
              {sec.data.title}
            </h2>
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
        <div
          id={panelId}
          role="region"
          aria-label={sec.data.title}
          className="px-4 pb-4 sm:px-5 sm:pb-5 pt-1 border-t border-border flex flex-col gap-3"
        >
          <p className="text-xs text-foreground-secondary leading-relaxed">
            {sec.data.content}
          </p>

          {/* Step by step */}
          <ol className="flex flex-col gap-2.5 rounded-lg glass p-3.5">
            {sec.data.steps.map((step, sIdx) => (
              <li key={sIdx} className="flex items-start gap-2.5 text-xs">
                <span className="mt-px flex h-5 w-5 items-center justify-center rounded-full bg-surface-muted border border-border font-mono text-[10px] font-bold text-foreground-secondary shrink-0">
                  {sIdx + 1}
                </span>
                <span className="text-foreground leading-relaxed">{step}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
