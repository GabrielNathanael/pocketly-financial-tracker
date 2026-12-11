/**
 * Pocky presence engine — local, cumulative, positive-only memory.
 *
 * Speech is rare and gated by level + per-trigger cooldowns. Everything is
 * stored in localStorage; all access is SSR-safe and try/catch-guarded so
 * private-mode / unavailable storage degrades to in-memory defaults.
 */

export type PockyLevel = "rame" | "santai";

export type PockySize = "kecil" | "sedang" | "besar";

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
const DISMISSALS_KEY = "pocky:dismissals";
const FIRST_SEEN_KEY = "pocky:firstSeen";
const BUBBLE_PREFIX = "pocky:bubble:";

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
 * level): when disabled the companion is not mounted at all — no
 * listeners, timers, or animation. Inline mascots are unaffected.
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

/** Increments the cumulative pet count and returns the new count. */
export function recordPet(): number {
  return incrementCount(PETS_KEY);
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

/** Increments the dismissal count and returns the new count. */
export function recordDismiss(): number {
  return incrementCount(DISMISSALS_KEY);
}
