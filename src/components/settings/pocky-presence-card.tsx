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
import { SegmentedSwitch } from "@/components/ui/segmented-switch";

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
    rame: isId ? "Sering" : "Often",
    santai: isId ? "Jarang" : "Rarely",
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

        <SegmentedSwitch
          ariaLabel="Pocky"
          layout="grid"
          containerClassName="w-full shrink-0 rounded-xl border border-border bg-surface-subtle/60 sm:w-auto"
          indicatorClassName="gloss-strong"
          buttonClassName="px-3.5 py-2 text-xs whitespace-nowrap"
          options={LEVELS.map((l) => ({ value: l, label: labels[l], ariaLabel: labels[l] }))}
          value={level}
          onChange={(value) => setPockyLevel(value as PockyLevel)}
        />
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
        <SegmentedSwitch
          ariaLabel={isId ? "Ukuran Pocky" : "Pocky size"}
          layout="grid"
          containerClassName="w-full shrink-0 rounded-xl border border-border bg-surface-subtle/60 sm:w-auto"
          indicatorClassName="gloss-strong"
          buttonClassName="px-3.5 py-2 text-xs whitespace-nowrap"
          options={SIZES.map((s) => ({ value: s, label: sizeLabels[s], ariaLabel: sizeLabels[s] }))}
          value={size}
          onChange={(value) => setPockySize(value as PockySize)}
        />
      </div>

      <div className="flex flex-col gap-3 border-t border-border/60 pt-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs font-bold text-foreground">
          {isId ? "Pocky melayang" : "Floating Pocky"}
        </p>
        <SegmentedSwitch
          ariaLabel={isId ? "Pocky melayang" : "Floating Pocky"}
          layout="grid"
          containerClassName="w-full shrink-0 rounded-xl border border-border bg-surface-subtle/60 sm:w-auto"
          indicatorClassName="gloss-strong"
          buttonClassName="px-3.5 py-2 text-xs whitespace-nowrap"
          options={[
            { value: "off", label: isId ? "Nonaktif" : "Off", ariaLabel: isId ? "Nonaktif" : "Off" },
            { value: "on", label: isId ? "Aktif" : "On", ariaLabel: isId ? "Aktif" : "On" },
          ]}
          value={companionEnabled ? "on" : "off"}
          onChange={(value) => setCompanionEnabled(value === "on")}
        />
      </div>
    </div>
  );
}
