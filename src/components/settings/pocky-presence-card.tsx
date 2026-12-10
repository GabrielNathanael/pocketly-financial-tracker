"use client";

import React, { useSyncExternalStore } from "react";
import { Ghost } from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";
import {
  getCompanionEnabled,
  getPockyLevel,
  getPockySize,
  setCompanionEnabled,
  setPockyLevel,
  setPockySize,
  type PockyLevel,
  type PockySize,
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
function subscribeSize(onChange: () => void) {
  window.addEventListener("pocky:size-change", onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener("pocky:size-change", onChange);
    window.removeEventListener("storage", onChange);
  };
}
const getServerSize = (): PockySize => "sedang";
function subscribeCompanion(onChange: () => void) {
  window.addEventListener("pocky:companion-change", onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener("pocky:companion-change", onChange);
    window.removeEventListener("storage", onChange);
  };
}
const getServerCompanionEnabled = (): boolean => true;

const LEVELS: PockyLevel[] = ["rame", "santai"];
const SIZES: PockySize[] = ["kecil", "sedang", "besar"];

/**
 * Pocky presence level (Rame/Santai/Diam) — the quiet/lively control
 * lives here in Settings, not on the companion bubble. Applies
 * immediately app-wide (companion subscribes to the same store).
 */
export function PockyPresenceCard() {
  const { language } = useLanguage();
  const isId = language === "id";
  const level = useSyncExternalStore(subscribeLevel, getPockyLevel, getServerLevel);
  const size = useSyncExternalStore(subscribeSize, getPockySize, getServerSize);
  const companionEnabled = useSyncExternalStore(
    subscribeCompanion,
    getCompanionEnabled,
    getServerCompanionEnabled
  );

  const labels: Record<PockyLevel, string> = {
    rame: isId ? "Rame" : "Lively",
    santai: isId ? "Santai" : "Calm",
  };
  const sizeLabels: Record<PockySize, string> = {
    kecil: isId ? "Kecil" : "Small",
    sedang: isId ? "Sedang" : "Regular",
    besar: isId ? "Besar" : "Large",
  };
  const descriptions: Record<PockyLevel, string> = {
    rame: isId
      ? "Pocky lebih sering menyapa dan ngobrol."
      : "Pocky greets and chats more often.",
    santai: isId
      ? "Tenang — Pocky sesekali muncul, tidak mengganggu."
      : "Calm — Pocky shows up now and then, never nagging.",
  };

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
          className="grid grid-cols-2 w-full sm:w-auto p-1 bg-surface-subtle/60 border border-border/60 rounded-xl shrink-0"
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

      <div
        className={cn(
          "flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-border/60 pt-3",
          !companionEnabled && "opacity-50 pointer-events-none"
        )}
      >
        <p className="text-xs font-bold text-foreground">
          {isId ? "Ukuran Pocky" : "Pocky size"}
        </p>
        <div
          className="grid grid-cols-3 w-full sm:w-auto p-1 bg-surface-subtle/60 border border-border/60 rounded-xl shrink-0"
          role="group"
          aria-label={isId ? "Ukuran Pocky" : "Pocky size"}
        >
          {SIZES.map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={size === s}
              onClick={() => setPockySize(s)}
              className={cn(
                "px-3.5 py-2 rounded-lg text-xs whitespace-nowrap transition-all cursor-pointer font-medium text-center",
                size === s
                  ? "gloss-strong text-foreground font-bold shadow-sm"
                  : "text-foreground-secondary hover:text-foreground",
              )}
            >
              {sizeLabels[s]}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-3">
        <p className="text-xs font-bold text-foreground">
          {isId ? "Pocky melayang" : "Floating Pocky"}
        </p>
        <button
          type="button"
          role="switch"
          aria-checked={companionEnabled}
          aria-label={isId ? "Pocky melayang" : "Floating Pocky"}
          onClick={() => setCompanionEnabled(!companionEnabled)}
          className="shrink-0 cursor-pointer"
        >
          <span
            className={cn(
              "relative block h-5 w-9 shrink-0 rounded-full border transition-colors",
              companionEnabled
                ? "gloss-strong border border-primary/20"
                : "glass-soft",
            )}
          >
            <span
              className={cn(
                "absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all",
                companionEnabled
                  ? "left-[18px] bg-surface-inverse"
                  : "left-0.5 bg-foreground-muted",
              )}
            />
          </span>
        </button>
      </div>
    </div>
  );
}
