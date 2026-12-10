"use client";

import React, { useSyncExternalStore } from "react";
import { Ghost } from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";
import {
  getDaysTogether,
  getPetCount,
  getPockyLevel,
  setPockyLevel,
  type PockyLevel,
} from "@/lib/pocky/presence";
import { cn } from "@/lib/utils/cn";

function subscribeLevel(onChange: () => void) {
  window.addEventListener("pocky:level-change", onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener("pocky:level-change", onChange);
    window.removeEventListener("storage", onChange);
  };
}
const getServerLevel = (): PockyLevel => "santai";

const LEVELS: PockyLevel[] = ["rame", "santai", "diam"];
const MILESTONES = [10, 25, 50, 100];

/**
 * Pocky presence level (Rame/Santai/Diam) — the quiet/lively control
 * lives here in Settings, not on the companion bubble. Applies
 * immediately app-wide (companion subscribes to the same store).
 */
export function PockyPresenceCard() {
  const { language } = useLanguage();
  const isId = language === "id";
  const level = useSyncExternalStore(subscribeLevel, getPockyLevel, getServerLevel);

  const days = useSyncExternalStore(subscribeLevel, getDaysTogether, () => 1);
  const pets = useSyncExternalStore(subscribeLevel, getPetCount, () => 0);

  const labels: Record<PockyLevel, string> = {
    rame: isId ? "Rame" : "Lively",
    santai: isId ? "Santai" : "Calm",
    diam: isId ? "Diam" : "Silent",
  };
  const descriptions: Record<PockyLevel, string> = {
    rame: isId
      ? "Pocky lebih sering menyapa dan ngobrol."
      : "Pocky greets and chats more often.",
    santai: isId
      ? "Tenang — Pocky sesekali muncul, tidak mengganggu."
      : "Calm — Pocky shows up now and then, never nagging.",
    diam: isId
      ? "Pocky bersembunyi total. Mascot inline di halaman tetap ada, tanpa bubble."
      : "Pocky hides completely. Inline mascots stay, without bubbles.",
  };

  const nextMilestone = MILESTONES.find((m) => m > pets);
  const statsLine = [
    isId ? `Bersama ${days} hari` : `Together ${days} days`,
    isId ? `${pets} elusan` : `${pets} pets`,
    nextMilestone
      ? isId
        ? `milestone berikutnya ${nextMilestone}`
        : `next milestone ${nextMilestone}`
      : isId
        ? "semua milestone tercapai"
        : "all milestones reached",
  ].join(" · ");

  return (
    <div className="p-4 sm:p-5 rounded-xl glass flex flex-col gap-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-surface-subtle border border-border text-foreground flex items-center justify-center shrink-0">
            <Ghost className="w-4 h-4" />
          </div>
          <div className="flex flex-col min-w-0">
            <h3 className="text-sm font-semibold text-foreground">Pocky</h3>
            <p className="text-xs text-foreground-secondary">
              {descriptions[level]}
            </p>
          </div>
        </div>

        <div
          className="grid grid-cols-3 w-full sm:w-auto p-1 bg-surface-subtle/60 border border-border/60 rounded-xl shrink-0"
          role="group"
          aria-label="Pocky"
        >
          {LEVELS.map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={level === l}
              onClick={() => setPockyLevel(l)}
              className={cn(
                "px-3.5 py-2 rounded-lg text-xs whitespace-nowrap transition-all cursor-pointer font-medium text-center",
                level === l
                  ? "gloss-strong text-foreground font-bold shadow-sm"
                  : "text-foreground-secondary hover:text-foreground",
              )}
            >
              {labels[l]}
            </button>
          ))}
        </div>
      </div>

      <p className="text-[11px] text-foreground-secondary border-t border-border/60 pt-3">
        {statsLine}
      </p>
    </div>
  );
}
