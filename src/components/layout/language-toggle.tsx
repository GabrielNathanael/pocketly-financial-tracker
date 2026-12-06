"use client";

import React, { useSyncExternalStore } from "react";
import { useLanguage } from "@/lib/i18n/language-context";
import { cn } from "@/lib/utils/cn";
import type { Language } from "@/lib/i18n/translations";

const subscribe = () => () => {};
const getSnapshot = () => true;
const getServerSnapshot = () => false;

const LANGUAGES: Array<{ id: Language; shortLabel: string; ariaLabel: string }> = [
  { id: "id", shortLabel: "ID", ariaLabel: "Bahasa Indonesia" },
  { id: "en", shortLabel: "EN", ariaLabel: "English" },
];

/**
 * Compact ID / EN segmented switcher matching ThemeToggle sizing and glass tokens.
 */
export function LanguageToggle({ className }: { className?: string }) {
  const { language, setLanguage } = useLanguage();
  const mounted = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  return (
    <div
      className={cn("h-8 p-0.5 glass rounded-lg inline-flex items-center", className)}
      role="group"
      aria-label="Language"
    >
      {LANGUAGES.map(({ id, shortLabel, ariaLabel }) => {
        const isActive = mounted && language === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => setLanguage(id)}
            aria-label={ariaLabel}
            aria-pressed={isActive}
            title={ariaLabel}
            className={cn(
              "px-2 py-1 rounded-md text-[11px] leading-4 tracking-wide transition-all cursor-pointer",
              isActive
                ? "gloss-strong font-bold"
                : "font-semibold text-foreground-secondary hover:text-foreground",
            )}
          >
            {shortLabel}
          </button>
        );
      })}
    </div>
  );
}
