/**
 * Local-first sync for Pocky's closeness counters.
 *
 * LocalStorage stays the instant/offline cache and the UI keeps reading from
 * it. The DB is a durable mirror: pulled once per session and pushed at most
 * once per new petted day (plus an idle/page-hide flush), never per click.
 * Every exchange merges monotonically, so being offline or racing two devices
 * can only ever lose the newest increment, never reset the relationship.
 */

import { getMascotStats, syncMascotStats } from "@/actions/mascot-stats";
import {
  getFirstSeenAt,
  getLastPetDay,
  getPetCount,
  getPetDays,
  mergeMascotStats,
} from "./presence";

/** Let a burst of petting settle before writing `pets` to the server. */
const IDLE_SYNC_MS = 30_000;

let idleTimer: ReturnType<typeof setTimeout> | null = null;
let syncing = false;
let pullPromise: Promise<void> | null = null;
let flushBound = false;

function bindFlush(): void {
  if (flushBound || typeof window === "undefined") return;
  flushBound = true;
  window.addEventListener("pagehide", () => {
    void flushPockyStats();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void flushPockyStats();
  });
}

/**
 * Pulls the durable row once and merges it into local storage.
 * Safe to call from several components; repeats share one request.
 */
export function pullPockyStats(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (pullPromise) return pullPromise;

  pullPromise = (async () => {
    try {
      const result = await getMascotStats();
      if (result.data) mergeMascotStats(result.data);
      // Offline / signed out: keep local values and allow a later retry.
      else if (result.error) pullPromise = null;
    } catch {
      // Offline or signed out: keep local values and try again later.
      pullPromise = null;
    }
  })();

  return pullPromise;
}

/**
 * Queues a write of the local aggregates.
 *
 * `now` is for a new petted day (the only counter that must survive);
 * `idle` debounces ordinary petting so a whole session writes at most once
 * after the user stops.
 */
export function schedulePockyStatsSync(urgency: "now" | "idle" = "idle"): void {
  if (typeof window === "undefined") return;
  bindFlush();
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(
    () => {
      idleTimer = null;
      void flushPockyStats();
    },
    urgency === "now" ? 0 : IDLE_SYNC_MS,
  );
}

/** Pushes the local aggregates immediately (page hide, new day, tests). */
export async function flushPockyStats(): Promise<void> {
  if (typeof window === "undefined" || syncing) return;
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }

  const firstSeen = getFirstSeenAt();
  const petDays = getPetDays();
  const lastPetDay = getLastPetDay();
  const pets = getPetCount();
  if (!firstSeen && petDays === 0 && pets === 0 && !lastPetDay) return;

  syncing = true;
  try {
    const result = await syncMascotStats({ firstSeen, petDays, lastPetDay, pets });
    if (result.success && result.data) mergeMascotStats(result.data);
  } catch {
    // Offline: the local cache already holds everything; the next flush retries.
  } finally {
    syncing = false;
  }
}
