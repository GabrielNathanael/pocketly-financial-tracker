"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "@/lib/i18n/language-context";
import { cropImageToFile } from "@/lib/ocr/crop-image";

/** Normalized crop box (0..1 of the photo), shared with callers so a
 *  re-opened cropper can restore the previous selection. */
export type CropBox = { x: number; y: number; w: number; h: number };
type Box = CropBox;
type Corner = "nw" | "ne" | "sw" | "se";
type DragState = {
  mode: Corner | "move";
  startX: number;
  startY: number;
  orig: Box;
} | null;

const MIN_PX = 56;
const FULL_BOX: Box = { x: 0, y: 0, w: 1, h: 1 };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Keep a restored box inside the photo and never degenerate. */
function normalizeBox(box?: CropBox | null): Box {
  if (!box) return FULL_BOX;
  const w = clamp(box.w, 0.01, 1);
  const h = clamp(box.h, 0.01, 1);
  return {
    x: clamp(box.x, 0, 1 - w),
    y: clamp(box.y, 0, 1 - h),
    w,
    h,
  };
}

/**
 * Full-screen, client-only receipt cropper with a deliberately simple
 * interaction, like a gallery crop: the photo stays put and the user
 * drags the box to move it or drags a corner dot to resize it. The
 * result is a new JPEG File produced on a canvas — nothing is uploaded
 * here; callers swap it in for the original photo file.
 *
 * Callers mount this only while a photo is open for cropping. The first
 * open starts with the box covering the whole photo; re-opening the same
 * photo passes the previous selection back through `initialBox`, so the
 * user can keep adjusting instead of starting over (like a gallery).
 */
export function ReceiptCropSheet({
  file,
  imageUrl,
  initialBox,
  onCancel,
  onConfirm,
}: {
  file: File;
  /**
   * Object URL for `file`, owned by the parent preview (created in an
   * event handler, revoked when the preview is replaced/closed). The
   * sheet must NOT create/revoke its own URL in an effect: in dev,
   * Strict Mode simulates unmount+remount on mount, which would revoke
   * the URL and leave the sheet stuck on a broken image forever.
   */
  imageUrl: string;
  /** Previous crop selection to restore (gallery-style re-crop). */
  initialBox?: CropBox | null;
  onCancel: () => void;
  onConfirm: (file: File, box: CropBox) => void | Promise<void>;
}) {
  const { t } = useLanguage();
  const [containerSize, setContainerSize] = useState<{
    w: number;
    h: number;
  } | null>(null);
  const [naturalSize, setNaturalSize] = useState<{
    w: number;
    h: number;
  } | null>(null);
  const [box, setBox] = useState<Box>(() => normalizeBox(initialBox));
  const [applying, setApplying] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const dragRef = useRef<DragState>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () =>
      setContainerSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The preview already loaded this exact URL, so it may come from cache
  // and the load event can be missed; pick the size up if already complete.
  useEffect(() => {
    const img = imgRef.current;
    if (img?.complete && img.naturalWidth > 0) {
      setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
    }
  }, []);

  if (typeof document === "undefined") return null;

  const padding = 24;
  const disp = (() => {
    if (!containerSize || !naturalSize) return null;
    const availW = Math.max(1, containerSize.w - padding * 2);
    const availH = Math.max(1, containerSize.h - padding * 2);
    const scale = Math.min(availW / naturalSize.w, availH / naturalSize.h);
    const w = Math.max(1, naturalSize.w * scale);
    const h = Math.max(1, naturalSize.h * scale);
    return {
      x: (containerSize.w - w) / 2,
      y: (containerSize.h - h) / 2,
      w,
      h,
    };
  })();

  const boxPx = disp
    ? {
        left: disp.x + box.x * disp.w,
        top: disp.y + box.y * disp.h,
        width: box.w * disp.w,
        height: box.h * disp.h,
      }
    : null;

  const onBoxPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (applying || !disp) return;
    const handleEl = (e.target as HTMLElement).closest<HTMLElement>(
      "[data-crop-handle]",
    );
    const corner = handleEl?.dataset.cropHandle as Corner | undefined;
    dragRef.current = {
      mode: corner ?? "move",
      startX: e.clientX,
      startY: e.clientY,
      orig: { ...box },
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onBoxPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || !disp) return;
    const dx = (e.clientX - drag.startX) / disp.w;
    const dy = (e.clientY - drag.startY) / disp.h;
    const minW = Math.min(1, MIN_PX / disp.w);
    const minH = Math.min(1, MIN_PX / disp.h);
    const o = drag.orig;

    if (drag.mode === "move") {
      setBox({
        ...o,
        x: clamp(o.x + dx, 0, 1 - o.w),
        y: clamp(o.y + dy, 0, 1 - o.h),
      });
      return;
    }

    const right = o.x + o.w;
    const bottom = o.y + o.h;
    let { x, y, w, h } = o;
    if (drag.mode === "se") {
      w = clamp(o.w + dx, minW, 1 - o.x);
      h = clamp(o.h + dy, minH, 1 - o.y);
    } else if (drag.mode === "sw") {
      x = clamp(o.x + dx, 0, right - minW);
      w = right - x;
      h = clamp(o.h + dy, minH, 1 - o.y);
    } else if (drag.mode === "ne") {
      w = clamp(o.w + dx, minW, 1 - o.x);
      y = clamp(o.y + dy, 0, bottom - minH);
      h = bottom - y;
    } else {
      // nw
      x = clamp(o.x + dx, 0, right - minW);
      y = clamp(o.y + dy, 0, bottom - minH);
      w = right - x;
      h = bottom - y;
    }
    setBox({ x, y, w, h });
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  const handleConfirm = async () => {
    if (applying || !naturalSize) return;
    setApplying(true);
    try {
      const cropped = await cropImageToFile(file, {
        x: box.x * naturalSize.w,
        y: box.y * naturalSize.h,
        width: box.w * naturalSize.w,
        height: box.h * naturalSize.h,
      });
      await onConfirm(cropped, box);
    } catch {
      toast.error(t.quickAdd.cropFailed);
    } finally {
      setApplying(false);
    }
  };

  const corners: Array<{ id: Corner; className: string }> = [
    { id: "nw", className: "-top-[22px] -left-[22px] cursor-nwse-resize" },
    { id: "ne", className: "-top-[22px] -right-[22px] cursor-nesw-resize" },
    { id: "sw", className: "-bottom-[22px] -left-[22px] cursor-nesw-resize" },
    { id: "se", className: "-bottom-[22px] -right-[22px] cursor-nwse-resize" },
  ];

  return createPortal(
    <div className="fixed inset-0 z-[100] flex flex-col bg-camera-scrim select-none">
      {/* Header: close / title / confirm, like a photo editor */}
      <div className="relative shrink-0 grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 py-2 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <button
          type="button"
          onClick={onCancel}
          disabled={applying}
          aria-label={t.common.cancel}
          className="justify-self-start w-10 h-10 rounded-full flex items-center justify-center text-camera-ink hover:bg-camera-ink/10 transition-colors disabled:opacity-40"
        >
          <X className="w-5 h-5" />
        </button>
        <p className="text-sm font-semibold text-camera-ink">
          {t.quickAdd.cropTitle}
        </p>
        <button
          type="button"
          onClick={() => void handleConfirm()}
          disabled={applying || !naturalSize}
          aria-label={t.quickAdd.cropApply}
          title={t.quickAdd.cropApply}
          className="justify-self-end w-10 h-10 rounded-full bg-camera-ink text-camera-void flex items-center justify-center active:scale-95 transition-transform disabled:opacity-40"
        >
          {applying ? (
            <Loader2 className="w-5 h-5 animate-spin" />
          ) : (
            <Check className="w-5 h-5 stroke-3" />
          )}
        </button>
      </div>

      {/* Photo + draggable/resizable crop box */}
      <div
        ref={containerRef}
        className="relative flex-1 min-h-0 overflow-hidden touch-none"
      >
        {!loadFailed && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            ref={imgRef}
            src={imageUrl}
            alt=""
            draggable={false}
            onLoad={(e) =>
              setNaturalSize({
                w: e.currentTarget.naturalWidth,
                h: e.currentTarget.naturalHeight,
              })
            }
            onError={() => setLoadFailed(true)}
            className={
              disp
                ? "absolute select-none"
                : "absolute inset-0 h-full w-full object-contain p-6"
            }
            style={
              disp
                ? { left: disp.x, top: disp.y, width: disp.w, height: disp.h }
                : undefined
            }
          />
        )}

        {boxPx && containerSize && (
          <>
            {/* Dimmed area outside the box */}
            <div
              className="absolute left-0 top-0 bg-black/55 pointer-events-none"
              style={{ width: containerSize.w, height: boxPx.top }}
            />
            <div
              className="absolute left-0 bg-black/55 pointer-events-none"
              style={{
                top: boxPx.top + boxPx.height,
                width: containerSize.w,
                height: Math.max(
                  0,
                  containerSize.h - (boxPx.top + boxPx.height),
                ),
              }}
            />
            <div
              className="absolute left-0 bg-black/55 pointer-events-none"
              style={{
                top: boxPx.top,
                width: boxPx.left,
                height: boxPx.height,
              }}
            />
            <div
              className="absolute bg-black/55 pointer-events-none"
              style={{
                top: boxPx.top,
                left: boxPx.left + boxPx.width,
                width: Math.max(
                  0,
                  containerSize.w - (boxPx.left + boxPx.width),
                ),
                height: boxPx.height,
              }}
            />

            {/* Crop frame: thin border + thirds grid, with bracketed corners */}
            <div
              className="absolute cursor-grab active:cursor-grabbing touch-none"
              style={{
                left: boxPx.left,
                top: boxPx.top,
                width: boxPx.width,
                height: boxPx.height,
              }}
              onPointerDown={onBoxPointerDown}
              onPointerMove={onBoxPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              <div className="absolute inset-0 border border-white/80 pointer-events-none" />
              <div className="absolute inset-y-0 left-1/3 w-px bg-white/25 pointer-events-none" />
              <div className="absolute inset-y-0 left-2/3 w-px bg-white/25 pointer-events-none" />
              <div className="absolute inset-x-0 top-1/3 h-px bg-white/25 pointer-events-none" />
              <div className="absolute inset-x-0 top-2/3 h-px bg-white/25 pointer-events-none" />
              {/* Corner brackets (visual) */}
              <span className="absolute -top-px -left-px w-5 h-5 border-t-[3px] border-l-[3px] border-white pointer-events-none" />
              <span className="absolute -top-px -right-px w-5 h-5 border-t-[3px] border-r-[3px] border-white pointer-events-none" />
              <span className="absolute -bottom-px -left-px w-5 h-5 border-b-[3px] border-l-[3px] border-white pointer-events-none" />
              <span className="absolute -bottom-px -right-px w-5 h-5 border-b-[3px] border-r-[3px] border-white pointer-events-none" />
              {/* Large invisible touch targets for resizing */}
              {corners.map((corner) => (
                <div
                  key={corner.id}
                  data-crop-handle={corner.id}
                  className={`absolute w-11 h-11 ${corner.className}`}
                />
              ))}
            </div>
          </>
        )}

        {!disp && !loadFailed && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <Loader2 className="w-6 h-6 animate-spin text-camera-ink" />
          </div>
        )}
        {loadFailed && (
          <div className="absolute inset-0 flex items-center justify-center px-6 pointer-events-none">
            <p className="text-sm font-semibold text-camera-ink text-center">
              {t.quickAdd.cropFailed}
            </p>
          </div>
        )}
      </div>

      {/* Footer hint (photo-editor style, actions live in the header) */}
      <div className="shrink-0 px-6 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] text-center">
        <p className="text-[11px] font-medium text-camera-ink/60">
          {t.quickAdd.cropHint}
        </p>
      </div>
    </div>,
    document.body,
  );
}
