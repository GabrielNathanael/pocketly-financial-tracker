/**
 * Cross-page Quick Add opener. The Quick Add sheet itself lives in the shell
 * (BottomNav), so feature pages (transactions empty states, dashboard) ask it
 * to open by dispatching this window event instead of importing the sheet.
 */
export const OPEN_QUICK_ADD_EVENT = "pocketly:open-quick-add";

export function openQuickAdd(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(OPEN_QUICK_ADD_EVENT));
}
