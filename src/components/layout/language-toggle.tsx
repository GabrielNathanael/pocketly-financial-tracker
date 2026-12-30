"use client";

import React, { useSyncExternalStore } from "react";
import { useLanguage } from "@/lib/i18n/language-context";
import { cn } from "@/lib/utils/cn";
import type { Language } from "@/lib/i18n/translations";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";

const subscribe = () => () => {};
const getSnapshot = () => true;
const getServerSnapshot = () => false;

const LANGUAGES: Array<{ id: Language; shortLabel: string; ariaLabel: string }> = [
  { id: "id", shortLabel: "ID", ariaLabel: "Bahasa Indonesia" },
  { id: "en", shortLabel: "EN", ariaLabel: "English" },
];

/**
 * Compact ID / EN segmented switcher (shared SegmentedSwitch, portfolio
 * sliding-indicator pattern). Inactive until mounted to avoid hydration
 * mismatch from the stored language.
 */
export function LanguageToggle({ className }: { className?: string }) {
  const { language, setLanguage } = useLanguage();
  const mounted = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  return (
    <SegmentedSwitch
      ariaLabel="Language"
      paddingPx={2}
      containerClassName={cn("glass rounded-lg min-h-9", className)}
      indicatorClassName="glass-soft"
      options={LANGUAGES.map(({ id, shortLabel, ariaLabel }) => ({
        value: id,
        label: shortLabel,
        ariaLabel,
        title: ariaLabel,
      }))}
      value={mounted ? language : ""}
      onChange={(value) => setLanguage(value as Language)}
      buttonClassName="px-2.5 py-1.5 text-xs tracking-wide"
    />
  );
}
