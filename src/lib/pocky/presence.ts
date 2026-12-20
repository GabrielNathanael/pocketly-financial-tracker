/**
 * Pocky presence engine — local, cumulative, positive-only memory.
 *
 * Speech is rare and gated by level + per-trigger cooldowns. Everything is
 * stored in localStorage; all access is SSR-safe and try/catch-guarded so
 * private-mode / unavailable storage degrades to in-memory defaults.
 */

export type PockyLevel = "rame" | "santai";

export type PockySize = "kecil" | "sedang" | "besar";

/** Aggregate closeness counters mirrored to the user's durable DB row. */
export interface MascotStatsSnapshot {
  /** ISO timestamp of the earliest sighting, or null when unknown. */
  firstSeen: string | null;
  petDays: number;
  /** Latest petted day (YYYY-MM-DD in the effective app timezone). */
  lastPetDay: string | null;
  pets: number;
}

/** Companion pixel widths per size (base / md breakpoint). */
export const POCKY_SIZE_DIMS: Record<PockySize, { base: number; md: number }> = {
  kecil: { base: 48, md: 56 },
  sedang: { base: 64, md: 80 },
  besar: { base: 80, md: 96 },
};

const LEVEL_KEY = "pocky:level";
const SIZE_KEY = "pocky:size";
const COMPANION_KEY = "pocky:companion-enabled";
const PETS_KEY = "pocky:pets";
const PET_DAYS_KEY = "pocky:pet-days";
const LAST_PET_DAY_KEY = "pocky:last-pet-day";
const DISMISSALS_KEY = "pocky:dismissals";
const FIRST_SEEN_KEY = "pocky:firstSeen";
const BUBBLE_PREFIX = "pocky:bubble:";

/** Same-tab notification that pet stats changed (Settings subscribes). */
export const POCKY_STATS_EVENT = "pocky:stats-change";

function notifyStatsChange(): void {
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new Event(POCKY_STATS_EVENT));
    } catch {
      // Ignored (mocked/minimal window, etc.)
    }
  }
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function isPockyLevel(value: string | null): value is PockyLevel {
  return value === "rame" || value === "santai";
}

function readStorage(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignored (private mode, quota, SSR, etc.)
  }
}

function readCount(key: string): number {
  const raw = readStorage(key);
  const parsed = raw === null ? 0 : Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function incrementCount(key: string): number {
  const next = readCount(key) + 1;
  writeStorage(key, String(next));
  return next;
}

/** Current presence level. Defaults to "santai" (also on SSR/no storage). */
export function getPockyLevel(): PockyLevel {
  const stored = readStorage(LEVEL_KEY);
  return isPockyLevel(stored) ? stored : "santai";
}

export function setPockyLevel(level: PockyLevel): void {
  writeStorage(LEVEL_KEY, level);
  // Notify same-tab listeners (e.g. Mascot) subscribed via useSyncExternalStore;
  // cross-tab updates arrive through the native "storage" event instead.
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new Event("pocky:level-change"));
    } catch {
      // Ignored (mocked/minimal window, etc.)
    }
  }
}

function isPockySize(value: string | null): value is PockySize {
  return value === "kecil" || value === "sedang" || value === "besar";
}

/** Current Pocky size. Defaults to "sedang" (also on SSR/no storage). */
export function getPockySize(): PockySize {
  const stored = readStorage(SIZE_KEY);
  return isPockySize(stored) ? stored : "sedang";
}

export function setPockySize(size: PockySize): void {
  writeStorage(SIZE_KEY, size);
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new Event("pocky:size-change"));
    } catch {
      // Ignored (mocked/minimal window, etc.)
    }
  }
}

/**
 * Hard on/off for the floating companion (separate from the presence
 * level): when disabled the floating mascot is not mounted at all — no
 * listeners, timers, or animation. Inline mascots and the chat sheet are
 * unaffected: the preference hides the mascot, never the chat.
 * Defaults to enabled (also on SSR/no storage).
 */
export function getCompanionEnabled(): boolean {
  return readStorage(COMPANION_KEY) !== "0";
}

export function setCompanionEnabled(enabled: boolean): void {
  writeStorage(COMPANION_KEY, enabled ? "1" : "0");
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new Event("pocky:companion-change"));
    } catch {
      // Ignored (mocked/minimal window, etc.)
    }
  }
}

export type PockyPeekSide = "left" | "right";

const PEEK_KEY = "pocky:peek";

/**
 * Peek mode: Pocky is slid mostly off the left/right screen edge (only a
 * slice showing) until the user taps that slice or drags it back in.
 * Persisted like the free-drag position so the preference survives
 * navigation and reloads; null = fully visible.
 */
export function getPeekSide(): PockyPeekSide | null {
  const stored = readStorage(PEEK_KEY);
  return stored === "left" || stored === "right" ? stored : null;
}

export function setPeekSide(side: PockyPeekSide | null): void {
  if (side) {
    writeStorage(PEEK_KEY, side);
  } else if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(PEEK_KEY);
    } catch {
      // Ignored (private mode, quota, SSR, etc.)
    }
  }
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new Event("pocky:peek-change"));
    } catch {
      // Ignored (mocked/minimal window, etc.)
    }
  }
}

/**
 * Visible slice width while peeking: 60% of the mascot (min 28px tap
 * target for the smallest size). The peek pose is composed for this
 * fraction at near-natural scale — head inside the slice with its
 * right cheek/arm tucked just behind the edge line, eyes safe.
 */
export function getPeekVisibleWidth(mascotWidth: number): number {
  return Math.min(mascotWidth, Math.max(Math.round(mascotWidth * 0.6), 28));
}

/**
 * Increments the cumulative pet-episode count and returns the new count.
 * One hold-pet episode counts once — taps (pokes) do not — so the count
 * measures deliberate petting, not raw taps. Values written by older
 * counting schemes stay as-is (historical total).
 */
export function recordPet(): number {
  const next = incrementCount(PETS_KEY);
  notifyStatsChange();
  return next;
}

/** Cumulative hold-pet episodes (the legacy `pocky:pets` total). */
export function getPetCount(): number {
  return readCount(PETS_KEY);
}

/**
 * Unique days (effective-zone YYYY-MM-DD) on which Pocky was petted at
 * least once. This is the un-grindable companionship metric shown in
 * Settings: 100 petted days means 100 days, not 100 quick taps.
 */
export function getPetDays(): number {
  return readCount(PET_DAYS_KEY);
}

/** Latest petted day (YYYY-MM-DD) recorded locally, or null. */
export function getLastPetDay(): string | null {
  const raw = readStorage(LAST_PET_DAY_KEY);
  return raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
}

/** Earliest sighting as an ISO timestamp, or null when nothing is stored yet. */
export function getFirstSeenAt(): string | null {
  const raw = readStorage(FIRST_SEEN_KEY);
  if (raw === null || raw.trim() === "") return null;
  const trimmed = raw.trim();
  const ms = /^-?\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : Date.parse(trimmed);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * Records a petting day. Pass today's date string in the effective app
 * timezone (never device-local). Returns the total and whether this
 * call was the first petting of that day.
 */
export function recordPetDay(ymd: string): { days: number; isNewDay: boolean } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
    return { days: getPetDays(), isNewDay: false };
  }
  if (readStorage(LAST_PET_DAY_KEY) === ymd) {
    return { days: getPetDays(), isNewDay: false };
  }
  writeStorage(LAST_PET_DAY_KEY, ymd);
  const days = incrementCount(PET_DAYS_KEY);
  notifyStatsChange();
  return { days, isNewDay: true };
}

/**
 * Merges a durable copy of the closeness counters into local storage.
 *
 * Counters only ever grow and the first sighting only ever moves earlier, so
 * a stale or partial DB row can never lower what this device already knows.
 * Returns whether anything changed (listeners are notified when it did).
 */
export function mergeMascotStats(
  remote: Partial<MascotStatsSnapshot> | null | undefined,
): boolean {
  if (!remote) return false;
  let changed = false;

  const remoteFirstSeen = remote.firstSeen ? Date.parse(remote.firstSeen) : NaN;
  if (Number.isFinite(remoteFirstSeen)) {
    const localFirstSeen = getFirstSeenAt();
    const localMs = localFirstSeen ? Date.parse(localFirstSeen) : NaN;
    if (!Number.isFinite(localMs) || remoteFirstSeen < localMs) {
      writeStorage(FIRST_SEEN_KEY, String(remoteFirstSeen));
      changed = true;
    }
  }

  const remotePetDays = Math.max(0, Math.floor(Number(remote.petDays) || 0));
  if (remotePetDays > getPetDays()) {
    writeStorage(PET_DAYS_KEY, String(remotePetDays));
    changed = true;
  }

  const remoteLastDay =
    remote.lastPetDay && /^\d{4}-\d{2}-\d{2}$/.test(remote.lastPetDay)
      ? remote.lastPetDay
      : null;
  const localLastDay = getLastPetDay();
  if (remoteLastDay && (!localLastDay || remoteLastDay > localLastDay)) {
    writeStorage(LAST_PET_DAY_KEY, remoteLastDay);
    changed = true;
  }

  const remotePets = Math.max(0, Math.floor(Number(remote.pets) || 0));
  if (remotePets > getPetCount()) {
    writeStorage(PETS_KEY, String(remotePets));
    changed = true;
  }

  if (changed) notifyStatsChange();
  return changed;
}

/** Petting-day milestones the Settings progress bar aims at. */
const PET_DAY_MILESTONES = [7, 30, 100, 365] as const;

/** Next petting-day milestone after `days` (365-day cycles afterwards). */
export function getNextPetDayMilestone(days: number): number {
  for (const milestone of PET_DAY_MILESTONES) {
    if (days < milestone) return milestone;
  }
  return (Math.floor(days / 365) + 1) * 365;
}

/**
 * Days since Pocky was first seen. Sets 'pocky:firstSeen' on first call,
 * returns the ceiling day-difference, minimum 1. Never a streak.
 */
export function getDaysTogether(): number {
  const now = Date.now();
  const raw = readStorage(FIRST_SEEN_KEY);

  if (raw === null || raw.trim() === "") {
    writeStorage(FIRST_SEEN_KEY, String(now));
    return 1;
  }

  // Accept both epoch-ms values we write and ISO/date strings.
  const trimmed = raw.trim();
  const firstSeen = /^-?\d+(\.\d+)?$/.test(trimmed)
    ? Number(trimmed)
    : Date.parse(trimmed);
  if (!Number.isFinite(firstSeen)) {
    writeStorage(FIRST_SEEN_KEY, String(now));
    return 1;
  }

  return Math.max(1, Math.ceil((now - firstSeen) / DAY_MS));
}

/**
 * Whether a bubble may show for `triggerKey`:
 * - "rame": 6h cooldown per trigger.
 * - "santai": 3-day cooldown per trigger, doubled once dismissals >= 2.
 * No recorded timestamp (or an expired one) allows showing.
 */
export function canShowBubble(triggerKey: string): boolean {
  const level = getPockyLevel();

  const cooldown =
    level === "rame"
      ? 6 * HOUR_MS
      : (readCount(DISMISSALS_KEY) >= 2 ? 2 : 1) * 3 * DAY_MS;

  const raw = readStorage(`${BUBBLE_PREFIX}${triggerKey}`);
  if (raw === null) return true;
  const lastShown = Number.parseInt(raw, 10);
  if (!Number.isFinite(lastShown)) return true;
  return Date.now() - lastShown >= cooldown;
}

/** Records that a bubble for `triggerKey` was shown now (starts its cooldown). */
export function markBubbleShown(triggerKey: string): void {
  writeStorage(`${BUBBLE_PREFIX}${triggerKey}`, String(Date.now()));
}

/**
 * Increments the dismissal count and returns the new count. Call this only
 * from an explicit dismiss control/gesture on a bubble - never from generic
 * pointer-down (petting the mascot or opening chat is not a dismissal and
 * must not double the santai cooldown).
 */
export function recordDismiss(): number {
  return incrementCount(DISMISSALS_KEY);
}
