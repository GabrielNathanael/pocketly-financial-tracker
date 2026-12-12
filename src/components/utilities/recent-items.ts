import { getStorageScopeUserId } from "@/lib/storage/form-draft";

const RECENT_ITEMS_KEY = "pocketly-utility-recent-items-v1";
const MAX_KEYWORD_LENGTH = 80;

/** Per-user scoped key, mirroring privacy-mode ("anon" before login). */
function scopedRecentItemsKey(): string {
  return `${RECENT_ITEMS_KEY}:${getStorageScopeUserId() ?? "anon"}`;
}

export function readRecentItems(): string[] {
  try {
    const raw = window.localStorage.getItem(scopedRecentItemsKey());
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string").slice(0, 3)
      : [];
  } catch {
    return [];
  }
}

export function recordRecentItem(raw: string) {
  const kw = raw.trim().toLowerCase().slice(0, MAX_KEYWORD_LENGTH);
  if (!kw) return;
  try {
    const current = readRecentItems();
    const next = [kw, ...current.filter((x) => x !== kw)].slice(0, 3);
    window.localStorage.setItem(scopedRecentItemsKey(), JSON.stringify(next));
  } catch {
    // Storage unavailable — recents just won't persist on this device.
  }
}
