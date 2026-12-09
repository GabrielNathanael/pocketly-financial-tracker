/**
 * Pure geometry for the draggable receipt crop box. All rects handled
 * here are in "stage pixels" (CSS pixels of the displayed image) unless
 * named otherwise; the sheet stores its crop rect as fractions of the
 * (rotated) natural image and converts through these helpers.
 */

export type FractionRect = { x: number; y: number; w: number; h: number };

export type PixelRect = { x: number; y: number; width: number; height: number };

export type DragMode =
  | "move"
  | "nw"
  | "n"
  | "ne"
  | "e"
  | "se"
  | "s"
  | "sw"
  | "w";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Fit `naturalW`×`naturalH` inside the available box, preserving aspect. */
export function fitSize(
  naturalW: number,
  naturalH: number,
  availW: number,
  availH: number,
): { width: number; height: number } {
  if (naturalW <= 0 || naturalH <= 0 || availW <= 0 || availH <= 0) {
    return { width: 0, height: 0 };
  }
  const scale = Math.min(availW / naturalW, availH / naturalH);
  return { width: naturalW * scale, height: naturalH * scale };
}

export function fractionsToPx(
  rect: FractionRect,
  width: number,
  height: number,
): PixelRect {
  return {
    x: rect.x * width,
    y: rect.y * height,
    width: rect.w * width,
    height: rect.h * height,
  };
}

export function pxToFractions(
  rect: PixelRect,
  width: number,
  height: number,
): FractionRect {
  if (width <= 0 || height <= 0) return { x: 0, y: 0, w: 1, h: 1 };
  return {
    x: rect.x / width,
    y: rect.y / height,
    w: rect.width / width,
    h: rect.height / height,
  };
}

/**
 * Clamp a pixel rect inside the bounds, enforcing a minimum size
 * (shrunk if the bounds themselves are smaller than 2× the minimum).
 */
export function clampRectPx(
  rect: PixelRect,
  boundsW: number,
  boundsH: number,
  minW: number,
  minH: number,
): PixelRect {
  const effMinW = Math.min(minW, boundsW);
  const effMinH = Math.min(minH, boundsH);
  const width = clamp(rect.width, effMinW, boundsW);
  const height = clamp(rect.height, effMinH, boundsH);
  return {
    x: clamp(rect.x, 0, boundsW - width),
    y: clamp(rect.y, 0, boundsH - height),
    width,
    height,
  };
}

/**
 * Apply a pointer drag of (dx, dy) stage pixels to `start`: "move" shifts
 * the rect, a handle mode resizes from the grabbed side(s). The result is
 * always clamped inside the bounds with the minimum size enforced by
 * pinning the opposite edge.
 */
export function applyDrag(
  start: PixelRect,
  mode: DragMode,
  dx: number,
  dy: number,
  boundsW: number,
  boundsH: number,
  minW: number,
  minH: number,
): PixelRect {
  const effMinW = Math.min(minW, boundsW);
  const effMinH = Math.min(minH, boundsH);
  let { x, y, width, height } = start;

  if (mode === "move") {
    x = clamp(start.x + dx, 0, boundsW - start.width);
    y = clamp(start.y + dy, 0, boundsH - start.height);
    return { x, y, width, height };
  }

  if (mode.includes("w")) {
    const left = clamp(start.x + dx, 0, start.x + start.width - effMinW);
    x = left;
    width = start.width - (left - start.x);
  }
  if (mode.includes("e")) {
    width = clamp(start.width + dx, effMinW, boundsW - start.x);
  }
  if (mode.includes("n")) {
    const top = clamp(start.y + dy, 0, start.y + start.height - effMinH);
    y = top;
    height = start.height - (top - start.y);
  }
  if (mode.includes("s")) {
    height = clamp(start.height + dy, effMinH, boundsH - start.y);
  }

  return clampRectPx({ x, y, width, height }, boundsW, boundsH, minW, minH);
}
