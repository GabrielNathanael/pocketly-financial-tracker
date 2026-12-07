const RECENT_ITEMS_KEY = "pocketly-utility-recent-items-v1";

export function readRecentItems(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_ITEMS_KEY);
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
  const kw = raw.trim().toLowerCase();
  if (!kw) return;
  try {
    const current = readRecentItems();
    const next = [kw, ...current.filter((x) => x !== kw)].slice(0, 3);
    window.localStorage.setItem(RECENT_ITEMS_KEY, JSON.stringify(next));
  } catch {
    // Storage unavailable — recents just won't persist on this device.
  }
}
