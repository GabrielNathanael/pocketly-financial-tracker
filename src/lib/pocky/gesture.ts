/**
 * Pointer-gesture classification for Pocky.
 *
 * One press can mean three things: a tap (poke), a stroke back-and-forth
 * (pet), or a translation away from Pocky (drag). The intent is decided
 * from the stroke itself — reversals and path length mean petting, net
 * displacement or leaving the mascot bounds mean dragging — instead of
 * the old fixed pixel thresholds that made stroking impossible on the
 * floating companion. Thresholds scale with the mascot width so the same
 * gesture feels the same on the small companion and the big preview.
 *
 * Pure and DOM-free: callers feed client coordinates plus whether the
 * point is inside the (expanded) mascot bounds.
 */

export type PockyGestureIntent = "undecided" | "pet" | "drag";

export interface PockyGestureTracker {
  intent: PockyGestureIntent;
  width: number;
  startX: number;
  startY: number;
  /** Last point that formed a significant leg of the stroke. */
  anchorX: number;
  anchorY: number;
  lastX: number;
  lastY: number;
  signX: number;
  signY: number;
  reversals: number;
  pathLength: number;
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
    anchorX: x,
    anchorY: y,
    lastX: x,
    lastY: y,
    signX: 0,
    signY: 0,
    reversals: 0,
    pathLength: 0,
  };
}

/**
 * Feed one pointermove sample. `insideBounds` should use the mascot rect
 * expanded by a margin (roughly a quarter of its width) so ordinary
 * strokes across the body stay inside while carrying Pocky away exits.
 * The first classified intent sticks until the tracker is discarded.
 */
export function updatePockyGesture(
  tracker: PockyGestureTracker,
  x: number,
  y: number,
  insideBounds: boolean,
): PockyGestureIntent {
  if (tracker.intent !== "undecided") return tracker.intent;

  const { width } = tracker;
  tracker.pathLength += Math.hypot(x - tracker.lastX, y - tracker.lastY);
  tracker.lastX = x;
  tracker.lastY = y;

  const minLeg = clamp(width * 0.15, 8, 16);
  const dx = x - tracker.anchorX;
  const dy = y - tracker.anchorY;
  if (dx >= minLeg) {
    if (tracker.signX < 0) tracker.reversals += 1;
    tracker.signX = 1;
    tracker.anchorX = x;
  } else if (dx <= -minLeg) {
    if (tracker.signX > 0) tracker.reversals += 1;
    tracker.signX = -1;
    tracker.anchorX = x;
  }
  if (dy >= minLeg) {
    if (tracker.signY < 0) tracker.reversals += 1;
    tracker.signY = 1;
    tracker.anchorY = y;
  } else if (dy <= -minLeg) {
    if (tracker.signY > 0) tracker.reversals += 1;
    tracker.signY = -1;
    tracker.anchorY = y;
  }

  const net = Math.hypot(x - tracker.startX, y - tracker.startY);
  const petPath = clamp(width * 0.55, 36, 56);
  if (tracker.reversals >= 1 && tracker.pathLength >= petPath && insideBounds) {
    tracker.intent = "pet";
  } else if (net >= pockyDragThreshold(width) || !insideBounds) {
    tracker.intent = "drag";
  }
  return tracker.intent;
}
