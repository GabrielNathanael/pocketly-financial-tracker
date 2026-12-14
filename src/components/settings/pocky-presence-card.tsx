"use client";

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Ghost, Heart } from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";
import { updateBirthDate } from "@/actions/user-settings";
import {
  getCompanionEnabled,
  getDaysTogether,
  getNextPetDayMilestone,
  getPetDays,
  getPockyLevel,
  getPockySize,
  setCompanionEnabled,
  setPockyLevel,
  setPockySize,
  POCKY_STATS_EVENT,
  type PockyLevel,
  type PockySize,
} from "@/lib/pocky/presence";
import { pullPockyStats } from "@/lib/pocky/sync";
import { cn } from "@/lib/utils/cn";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import { DatePicker } from "@/components/ui/date-picker";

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
function subscribeStats(onChange: () => void) {
  window.addEventListener(POCKY_STATS_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(POCKY_STATS_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}
const getServerStats = (): string => "1|0";
function getStatsSnapshot(): string {
  return `${getDaysTogether()}|${getPetDays()}`;
}

const LEVELS: PockyLevel[] = ["rame", "santai"];
const SIZES: PockySize[] = ["kecil", "sedang", "besar"];

/**
 * Pocky presence level (Rame/Santai/Diam) — the quiet/lively control
 * lives here in Settings, not on the companion bubble. Applies
 * immediately app-wide (companion subscribes to the same store).
 */
export function PockyPresenceCard({
  initialBirthDate,
}: {
  initialBirthDate?: string | null;
}) {
  const { language } = useLanguage();
  const isId = language === "id";
  const [birthDate, setBirthDate] = useState(initialBirthDate ?? "");
  const [birthdaySaving, setBirthdaySaving] = useState(false);
  const [birthdayStatus, setBirthdayStatus] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);
  const lastSavedBirthDateRef = useRef(initialBirthDate ?? "");

  // Merge the durable counters once on open: the companion can be disabled,
  // so this card cannot rely on its pull.
  useEffect(() => {
    void pullPockyStats();
  }, []);

  const handleBirthDateChange = async (value: string) => {
    setBirthDate(value);
    if (value === lastSavedBirthDateRef.current) return;
    setBirthdaySaving(true);
    setBirthdayStatus(null);
    const result = await updateBirthDate(value || null);
    setBirthdaySaving(false);
    if (result.success) {
      lastSavedBirthDateRef.current = value;
      setBirthdayStatus({ type: "ok", text: isId ? "Tersimpan" : "Saved" });
    } else {
      setBirthdayStatus({
        type: "error",
        text: result.error ?? (isId ? "Gagal menyimpan." : "Could not save."),
      });
    }
  };
  const level = useSyncExternalStore(subscribeLevel, getPockyLevel, getServerLevel);
  const size = useSyncExternalStore(subscribeSize, getPockySize, getServerSize);
  const companionEnabled = useSyncExternalStore(
    subscribeCompanion,
    getCompanionEnabled,
    getServerCompanionEnabled
  );
  const statsRaw = useSyncExternalStore(subscribeStats, getStatsSnapshot, getServerStats);
  const [daysTogether = 1, petDays = 0] = statsRaw
    .split("|")
    .map((part) => Number.parseInt(part, 10) || 0);
  const nextPetDayMilestone = getNextPetDayMilestone(petDays);
  // Closeness level: one level per pet-day milestone reached
  // (7/30/100/365), then one more per 365-day cycle.
  const reachedPetDayMilestones = [7, 30, 100, 365].filter(
    (milestone) => petDays >= milestone,
  ).length;
  const petDayCycles = petDays >= 365 ? Math.floor((petDays - 365) / 365) : 0;
  const closenessLevel = reachedPetDayMilestones + 1 + petDayCycles;
  const filledHearts = Math.min(
    5,
    reachedPetDayMilestones + (petDays >= 365 ? 1 : 0),
  );
  // Closeness titles by level (past level 5 the number keeps climbing
  // on 365-day cycles while the title stays at the final term).
  const closenessTitles = isId
    ? ["Tetangga Baru", "Kawan Jalan", "Sahabat Saku", "Sahabat Karib", "Kawan Seumur Hidup"]
    : ["New Neighbor", "Travel Buddy", "Pocket Pal", "Close Friend", "Lifelong Friend"];
  const closenessTitle =
    closenessTitles[Math.min(closenessLevel, 5) - 1];
  const prevPetDayMilestone =
    petDays < 7 ? 0 : petDays < 30 ? 7 : petDays < 100 ? 30 : petDays < 365 ? 100 : Math.floor(petDays / 365) * 365;
  const petDayProgress = Math.min(
    100,
    Math.max(0, ((petDays - prevPetDayMilestone) / (nextPetDayMilestone - prevPetDayMilestone)) * 100),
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
          containerClassName="w-full shrink-0 glass rounded-lg sm:w-auto"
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
          containerClassName="w-full shrink-0 glass rounded-lg sm:w-auto"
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
          containerClassName="w-full shrink-0 glass rounded-lg sm:w-auto"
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

      <div className="flex flex-col gap-2 border-t border-border/60 pt-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3">
          <div className="min-w-0">
            <p className="text-xs font-bold text-foreground">
              {isId ? "Tanggal lahir" : "Birth date"}
            </p>
            <p className="text-xs text-foreground-secondary">
              {isId
                ? "Pocky bakal ucapin selamat ulang tahun."
                : "Pocky will wish you a happy birthday."}
            </p>
          </div>
          <DatePicker
            value={birthDate}
            onChange={(value) => void handleBirthDateChange(value)}
            disabled={birthdaySaving}
            clearable
            showQuickActions={false}
            placeholder={isId ? "Pilih tanggal" : "Pick a date"}
            className="w-full shrink-0 sm:w-44"
          />
        </div>
        {birthdayStatus && (
          <p
            className={
              birthdayStatus.type === "ok"
                ? "text-xs text-foreground-secondary"
                : "text-xs text-warning"
            }
          >
            {birthdayStatus.text}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-2 border-t border-border/60 pt-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-3">
          <p className="text-xs font-bold text-foreground">
            {isId ? "Kedekatan" : "Closeness"}
          </p>
          <p className="text-xs font-bold text-foreground-secondary sm:text-right sm:min-w-0">
            {`Level ${closenessLevel} — ${closenessTitle}`}
          </p>
        </div>

        <div className="flex items-center gap-1" aria-hidden="true">
          {Array.from({ length: 5 }, (_, index) => (
            <Heart
              key={index}
              className={
                index < filledHearts
                  ? "h-4 w-4 text-[var(--token-primary)]"
                  : "h-4 w-4 text-foreground-secondary opacity-40"
              }
              fill={index < filledHearts ? "currentColor" : "none"}
            />
          ))}
        </div>

        <p className="text-xs leading-relaxed text-foreground-secondary">
          {petDays > 0
            ? isId
              ? `Sudah bersama ${daysTogether} hari. Pocky sudah dielus ${petDays} hari. ${nextPetDayMilestone - petDays} hari lagi menuju level berikutnya.`
              : `Together for ${daysTogether} days. Pocky has been petted for ${petDays} days. ${nextPetDayMilestone - petDays} more days to the next level.`
            : isId
              ? "Belum ada hari elusan. Tekan dan tahan Pocky ya."
              : "No petting days yet. Press and hold Pocky."}
        </p>

        {petDays > 0 && (
          <div className="flex flex-col gap-1">
            <div
              className="h-1.5 rounded-full bg-surface-subtle overflow-hidden"
              role="progressbar"
              aria-valuenow={Math.round(petDayProgress)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={
                isId
                  ? `Menuju ${nextPetDayMilestone} hari elusan`
                  : `Towards ${nextPetDayMilestone} petting days`
              }
            >
              <div
                className="h-full rounded-full bg-[var(--token-primary)] transition-[width] duration-300"
                style={{ width: `${petDayProgress}%` }}
              />
            </div>
            <p className="text-xs text-foreground-secondary">
              {isId
                ? `${petDays} dari ${nextPetDayMilestone} hari`
                : `${petDays} of ${nextPetDayMilestone} days`}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
