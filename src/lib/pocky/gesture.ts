/**
 * Pointer-gesture classification for Pocky.
 *
 * One press can mean two things here: a tap/hold that stays on Pocky
 * (handled by the caller — poke on release, pet/melt on hold) or a
 * translation away from Pocky (drag). Only the drag intent is classified
 * here: net displacement past the drag threshold or leaving the expanded
 * mascot bounds means dragging. Thresholds scale with the mascot width
 * so the same gesture feels the same on the small companion and the big
 * preview. There is deliberately no stroke/pet classification: rubbing
 * back-and-forth stays `undecided` (a poke on release), never a pet.
 *
 * Pure and DOM-free: callers feed client coordinates plus whether the
 * point is inside the (expanded) mascot bounds.
 */

export type PockyGestureIntent = "undecided" | "drag";

export interface PockyGestureTracker {
  intent: PockyGestureIntent;
  width: number;
  startX: number;
  startY: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Net travel (px) that promotes an undecided press to a drag. */
export function pockyDragThreshold(width: number): number {
  return clamp(width * 0.5, 36, 64);
}

export function createPockyGestureTracker(
  x: number,
  y: number,
  width: number,
): PockyGestureTracker {
  return {
    intent: "undecided",
    width: Math.max(width, 1),
    startX: x,
    startY: y,
  };
}

/**
 * Feed one pointermove sample. `insideBounds` should use the mascot rect
 * expanded by a margin (roughly a quarter of its width): leaving it means
 * the press is carrying Pocky away, not tapping/holding. The drag intent
 * sticks until the tracker is discarded.
 */
export function updatePockyGesture(
  tracker: PockyGestureTracker,
  x: number,
  y: number,
  insideBounds: boolean,
): PockyGestureIntent {
  if (tracker.intent !== "undecided") return tracker.intent;

  const net = Math.hypot(x - tracker.startX, y - tracker.startY);
  if (net >= pockyDragThreshold(tracker.width) || !insideBounds) {
    tracker.intent = "drag";
  }
  return tracker.intent;
}
