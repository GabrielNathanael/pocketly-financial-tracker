"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "@/lib/i18n/language-context";
import { cropImageToFile } from "@/lib/ocr/crop-image";

type Box = { x: number; y: number; w: number; h: number };
type Corner = "nw" | "ne" | "sw" | "se";
type DragState = {
  mode: Corner | "move";
  startX: number;
  startY: number;
  orig: Box;
} | null;

const MIN_PX = 56;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Full-screen, client-only receipt cropper with a deliberately simple
 * interaction, like a gallery crop: the photo stays put and the user
 * drags the box to move it or drags a corner dot to resize it. The
 * result is a new JPEG File produced on a canvas — nothing is uploaded
 * here; callers swap it in for the original photo file.
 *
 * Callers mount this only while a photo is open for cropping, so every
 * open starts with the box covering the whole photo.
 */
export function ReceiptCropSheet({
  file,
  imageUrl,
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
  onCancel: () => void;
  onConfirm: (file: File) => void | Promise<void>;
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
  const [box, setBox] = useState<Box>({ x: 0, y: 0, w: 1, h: 1 });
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
      await onConfirm(cropped);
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
      {/* Header */}
      <div className="relative shrink-0 flex items-center justify-between gap-2 px-3 py-2 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <button
          type="button"
          onClick={onCancel}
          disabled={applying}
          aria-label={t.common.cancel}
          className="w-10 h-10 rounded-full border border-camera-ink/20 flex items-center justify-center text-camera-ink hover:bg-camera-ink/10 transition-colors disabled:opacity-40"
        >
          <X className="w-5 h-5" />
        </button>
        <p className="text-sm font-bold text-camera-ink">
          {t.quickAdd.cropTitle}
        </p>
        <div className="w-10" />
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

            {/* Crop box: drag inside to move, drag a corner dot to resize */}
            <div
              className="absolute border-2 border-white cursor-grab active:cursor-grabbing touch-none"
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
              <div className="absolute inset-y-0 left-1/3 w-px bg-white/35 pointer-events-none" />
              <div className="absolute inset-y-0 left-2/3 w-px bg-white/35 pointer-events-none" />
              <div className="absolute inset-x-0 top-1/3 h-px bg-white/35 pointer-events-none" />
              <div className="absolute inset-x-0 top-2/3 h-px bg-white/35 pointer-events-none" />
              {corners.map((corner) => (
                <div
                  key={corner.id}
                  data-crop-handle={corner.id}
                  className={`absolute w-11 h-11 flex items-center justify-center ${corner.className}`}
                >
                  <span className="block w-3.5 h-3.5 rounded-full bg-white shadow ring-1 ring-black/30 pointer-events-none" />
                </div>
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

      {/* Actions */}
      <div className="shrink-0 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-camera-ink/10 flex items-center gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={applying}
          className="h-12 flex-1 rounded-xl border border-camera-ink/20 bg-camera-ink/10 text-camera-ink text-xs font-semibold active:scale-[0.98] transition-transform disabled:opacity-40"
        >
          {t.common.cancel}
        </button>
        <button
          type="button"
          onClick={() => void handleConfirm()}
          disabled={applying || !naturalSize}
          className="h-12 flex-[2] rounded-xl bg-camera-ink text-camera-void text-sm font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-transform disabled:opacity-40"
        >
          {applying && <Loader2 className="w-4 h-4 animate-spin" />}
          {t.quickAdd.cropApply}
        </button>
      </div>
    </div>,
    document.body,
  );
}
