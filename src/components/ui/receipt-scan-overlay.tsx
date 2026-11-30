"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils/cn";

type Size = { w: number; h: number };

/**
 * Scan effect bound to the *actual* rendered receipt bounds.
 * The sweep travels the full height of the receipt (top -> bottom, one direction)
 * and the viewfinder corners hug the receipt edges.
 */
function ScanEffect({ showCorners }: { showCorners: boolean }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {showCorners && (
        <>
          <span className="absolute left-0 top-0 h-6 w-6 border-l-2 border-t-2 border-camera-ink/90 rounded-tl-lg" />
          <span className="absolute right-0 top-0 h-6 w-6 border-r-2 border-t-2 border-camera-ink/90 rounded-tr-lg" />
          <span className="absolute bottom-0 left-0 h-6 w-6 border-b-2 border-l-2 border-camera-ink/90 rounded-bl-lg" />
          <span className="absolute bottom-0 right-0 h-6 w-6 border-b-2 border-r-2 border-camera-ink/90 rounded-br-lg" />
        </>
      )}

      {/* Beam: glow trail above a bright scan line, travels top -> bottom of the receipt */}
      <div className="receipt-scan-trail absolute left-0 right-0 h-20 bg-linear-to-b from-transparent via-aurora-azure to-aurora-lavender">
        <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-linear-to-r from-transparent via-camera-ink to-transparent scan-beam-glow" />
      </div>
    </div>
  );
}

export function ReceiptScanOverlay({
  imageUrl,
  scanning,
  progress,
  status,
  error,
  onClose,
  onRetry,
  retryLabel,
  closeLabel,
  className,
  contained = false,
  backdrop = true,
  padding = "p-0",
  imageClassName,
  showStatus = true,
  showCorners = true,
}: {
  imageUrl?: string | null;
  scanning?: boolean;
  progress?: number;
  status?: string;
  error?: string | null;
  onClose?: () => void;
  onRetry?: () => void;
  retryLabel?: string;
  closeLabel?: string;
  className?: string;
  /** Render as a contained block instead of fixed full-screen overlay */
  contained?: boolean;
  /** Dark backdrop behind the receipt (full-screen mode only) */
  backdrop?: boolean;
  /** Padding around the receipt inside the overlay */
  padding?: string;
  /** Extra classes for the receipt image (e.g. rounding) */
  imageClassName?: string;
  /** Render the status/progress/error bar */
  showStatus?: boolean;
  /** Render viewfinder corner brackets */
  showCorners?: boolean;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Size | null>(null);
  const [natural, setNatural] = useState<{ url: string; w: number; h: number } | null>(null);

  // Probe the receipt's natural size so the effect can bind to the real image bounds.
  useEffect(() => {
    if (!imageUrl) return;
    let cancelled = false;
    const probe = new window.Image();
    probe.onload = () => {
      if (cancelled) return;
      setNatural({ url: imageUrl, w: probe.naturalWidth, h: probe.naturalHeight });
    };
    probe.onerror = () => {
      if (cancelled) return;
      setNatural((prev) => (prev && prev.url === imageUrl ? null : prev));
    };
    probe.src = imageUrl;
    return () => {
      cancelled = true;
    };
  }, [imageUrl]);

  // Track the space available for the receipt.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      setBox((prev) => (prev && prev.w === w && prev.h === h ? prev : { w, h }));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Exact rendered size of the receipt (object-contain math).
  const frame = useMemo<Size | null>(() => {
    if (!natural || !box) return null;
    if (!imageUrl || natural.url !== imageUrl) return null;
    if (!natural.w || !natural.h || !box.w || !box.h) return null;
    const scale = Math.min(box.w / natural.w, box.h / natural.h);
    if (!Number.isFinite(scale) || scale <= 0) return null;
    return { w: Math.max(1, Math.round(natural.w * scale)), h: Math.max(1, Math.round(natural.h * scale)) };
  }, [natural, box, imageUrl]);

  const showScan = !!scanning && !error;

  return (
    <div
      className={cn(
        contained ? "absolute inset-0 z-10" : "fixed inset-0 z-80",
        "flex items-center justify-center overflow-hidden",
        className,
      )}
    >
      {backdrop && !contained && <div className="absolute inset-0 bg-camera-scrim" />}

      {/* Receipt area */}
      <div ref={boxRef} className={cn("relative flex items-center justify-center w-full h-full", padding)}>
        {imageUrl ? (
          <div
            className="relative shrink-0 overflow-hidden"
            style={frame ? { width: frame.w, height: frame.h } : { maxWidth: "100%", maxHeight: "100%" }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={imageUrl}
              alt="Receipt preview"
              className={cn(
                "block",
                frame ? "h-full w-full object-contain" : "max-h-full max-w-full object-contain",
                imageClassName,
              )}
            />
            {showScan && frame && <ScanEffect showCorners={showCorners} />}
          </div>
        ) : null}
      </div>

      {/* Close */}
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label={closeLabel || "Close"}
          className="absolute left-4 top-[max(1rem,env(safe-area-inset-top))] w-10 h-10 rounded-full bg-camera-scrim/35 backdrop-blur-md border border-camera-ink/40 text-camera-ink flex items-center justify-center z-10"
        >
          <X className="h-5 w-5" />
        </button>
      )}

      {/* Status / progress / error */}
      {showStatus && (showScan || error) && (
        <div className="absolute inset-x-0 bottom-0 px-4 pt-6 pb-[max(1rem,env(safe-area-inset-bottom))] bg-linear-to-t from-camera-scrim/80 via-camera-scrim/45 to-transparent z-10">
          {showScan && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-semibold text-camera-ink">{status}</p>
                {typeof progress === "number" && (
                  <span className="text-xs font-mono font-bold text-camera-ink/90 bg-camera-ink/15 px-2 py-1 rounded-md shrink-0">
                    {Math.round(progress)}%
                  </span>
                )}
              </div>
              {typeof progress === "number" && (
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-camera-ink/25">
                  <div
                    className="h-full rounded-full bg-camera-ink transition-all duration-300"
                    style={{ width: `${Math.max(8, Math.round(progress))}%` }}
                  />
                </div>
              )}
            </div>
          )}
          {error && (
            <div className="flex flex-col gap-2">
              <p className="text-sm font-semibold text-camera-ink">{status || "Error"}</p>
              {error && <p className="text-[11px] text-camera-ink wrap-break-word">{error}</p>}
              {(onRetry || onClose) && (
                <div className="flex items-center gap-2 mt-1">
                  {onRetry && (
                    <button type="button" onClick={onRetry} className="flex-1 h-11 rounded-xl bg-camera-ink text-camera-void text-xs font-bold">
                      {retryLabel || "Retry"}
                    </button>
                  )}
                  {onClose && (
                    <button type="button" onClick={onClose} className="h-11 px-4 rounded-xl border border-camera-ink/50 text-camera-ink text-xs font-semibold bg-camera-scrim/20">
                      {closeLabel || "Close"}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
