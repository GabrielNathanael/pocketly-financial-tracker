/**
 * Pocky presence engine — local, cumulative, positive-only memory.
 *
 * Speech is rare and gated by level + per-trigger cooldowns. Everything is
 * stored in localStorage; all access is SSR-safe and try/catch-guarded so
 * private-mode / unavailable storage degrades to in-memory defaults.
 */

export type PockyLevel = "rame" | "santai" | "diam";

const LEVEL_KEY = "pocky:level";
const PETS_KEY = "pocky:pets";
const DISMISSALS_KEY = "pocky:dismissals";
const FIRST_SEEN_KEY = "pocky:firstSeen";
const BUBBLE_PREFIX = "pocky:bubble:";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function isPockyLevel(value: string | null): value is PockyLevel {
  return value === "rame" || value === "santai" || value === "diam";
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

/** Increments the cumulative pet count and returns the new count. */
export function recordPet(): number {
  return incrementCount(PETS_KEY);
}

/** Current cumulative pet count (0 when nothing recorded yet). */
export function getPetCount(): number {
  return readCount(PETS_KEY);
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
 * - "diam" never shows.
 * - "rame": 6h cooldown per trigger.
 * - "santai": 3-day cooldown per trigger, doubled once dismissals >= 2.
 * No recorded timestamp (or an expired one) allows showing.
 */
export function canShowBubble(triggerKey: string): boolean {
  const level = getPockyLevel();
  if (level === "diam") return false;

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
