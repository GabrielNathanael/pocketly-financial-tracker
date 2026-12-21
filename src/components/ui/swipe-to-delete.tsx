"use client";

import React, { useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { useLanguage } from "@/lib/i18n/language-context";

/** Lebar area hapus yang terbuka setelah swipe pendek. */
const ACTION_WIDTH = 88;
/** Jarak minimum sebelum arah gesture dikunci (horizontal vs vertikal). */
const AXIS_LOCK_PX = 10;
/** Rasio dx/dy minimum agar gesture dianggap swipe horizontal. */
const HORIZONTAL_RATIO = 1.2;
/** Swipe sejauh ini (atau 45% lebar baris) langsung menghapus saat dilepas. */
const DELETE_THRESHOLD = ACTION_WIDTH * 1.6;

interface SwipeToDeleteProps {
  onDelete: () => void;
  children: React.ReactNode;
  /** Classes untuk wrapper terluar (mis. border-b baris). */
  className?: string;
  /** Classes untuk lapisan konten yang bergeser. */
  contentClassName?: string;
  disabled?: boolean;
}

/**
 * Baris yang bisa digeser ke kiri untuk menghapus (khusus perangkat sentuh).
 * Swipe pendek membuka tombol hapus; swipe panjang langsung menghapus.
 * Area merah hanya digambar selebar bagian yang tergeser, jadi tampilan
 * baris tidak berubah saat diam (baris punya latar transparan).
 *
 * Posisi selama gesture ditulis langsung ke DOM (tanpa re-render per frame),
 * mengikuti pola drag di komponen lain (mis. quick-add-bulk-review-view).
 */
export function SwipeToDelete({
  onDelete,
  children,
  className,
  contentClassName,
  disabled = false,
}: SwipeToDeleteProps) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const openRef = useRef(false);
  const offsetRef = useRef(0);
  const startRef = useRef<{
    x: number;
    y: number;
    base: number;
    width: number;
  } | null>(null);
  const axisRef = useRef<"none" | "x" | "y">("none");
  const didSwipeRef = useRef(false);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const actionRef = useRef<HTMLDivElement | null>(null);

  const applyOffset = (value: number, animated: boolean) => {
    offsetRef.current = value;
    const content = contentRef.current;
    if (content) {
      content.style.transition = animated
        ? "transform 200ms ease-out"
        : "none";
      content.style.transform = `translateX(${value}px)`;
    }
    const action = actionRef.current;
    if (action) {
      action.style.transition = animated ? "width 200ms ease-out" : "none";
      action.style.width = `${Math.max(0, -value)}px`;
    }
  };

  const setOpenState = (next: boolean) => {
    openRef.current = next;
    setOpen(next);
  };

  const handleTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    didSwipeRef.current = false;
    if (disabled) return;
    const touch = event.touches[0];
    if (!touch) return;
    // Jangan rebut gesture dari field yang sedang diedit (pilih teks,
    // geser kursor); swipe tetap jalan saat field belum fokus.
    const target = event.target as HTMLElement | null;
    const editable = target?.closest("input, textarea, select");
    if (editable && editable === document.activeElement) return;

    axisRef.current = "none";
    startRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      base: openRef.current ? -ACTION_WIDTH : 0,
      width: event.currentTarget.getBoundingClientRect().width,
    };
  };

  const handleTouchMove = (event: React.TouchEvent<HTMLDivElement>) => {
    const start = startRef.current;
    const touch = event.touches[0];
    if (!start || !touch || disabled) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;

    if (axisRef.current === "none") {
      if (Math.abs(dx) < AXIS_LOCK_PX && Math.abs(dy) < AXIS_LOCK_PX) return;
      if (Math.abs(dx) > Math.abs(dy) * HORIZONTAL_RATIO) {
        axisRef.current = "x";
      } else {
        // Scroll vertikal: biarkan daftar bergulir, jangan geser baris.
        axisRef.current = "y";
        return;
      }
    }
    if (axisRef.current !== "x") return;

    // Sudah jelas swipe horizontal: hentikan gelembung ke BottomSheet agar
    // lembar tidak ikut terseret turun oleh gerakan vertikal kecil.
    event.stopPropagation();

    let next = start.base + dx;
    if (next > 0) next *= 0.2; // resistensi saat menarik ke kanan dari posisi tertutup
    if (next < -ACTION_WIDTH) {
      next = -ACTION_WIDTH - (-ACTION_WIDTH - next) * 0.5; // resistensi melewati tombol
    }
    next = Math.max(-start.width, Math.min(0, next));
    if (Math.abs(dx) > 12) didSwipeRef.current = true;
    applyOffset(next, false);
  };

  const finishGesture = (cancelled = false) => {
    const start = startRef.current;
    startRef.current = null;
    const wasHorizontal = axisRef.current === "x";
    axisRef.current = "none";
    if (!start || !wasHorizontal) return;

    const current = offsetRef.current;
    if (cancelled) {
      applyOffset(openRef.current ? -ACTION_WIDTH : 0, true);
      return;
    }
    const deleteThreshold = Math.max(DELETE_THRESHOLD, start.width * 0.45);
    if (current <= -deleteThreshold) {
      setOpenState(false);
      applyOffset(0, false);
      onDelete();
      return;
    }
    if (current <= -ACTION_WIDTH / 2) {
      setOpenState(true);
      applyOffset(-ACTION_WIDTH, true);
    } else {
      setOpenState(false);
      applyOffset(0, true);
    }
  };

  // Setelah swipe, klik bawaan browser pada elemen di bawah jari dibatalkan.
  const handleClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!didSwipeRef.current) return;
    didSwipeRef.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div
      className={cn("relative shrink-0 touch-pan-y overflow-hidden", className)}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={() => finishGesture()}
      onTouchCancel={() => finishGesture(true)}
      onClickCapture={handleClickCapture}
    >
      {/* Area hapus: lebarnya mengikuti jarak geser sehingga tidak terlihat
          saat baris diam (konten baris transparan). */}
      <div
        ref={actionRef}
        aria-hidden={!open}
        className="absolute inset-y-0 right-0 overflow-hidden rounded-l-xl bg-destructive"
        style={{ width: 0 }}
      >
        <button
          type="button"
          tabIndex={open ? 0 : -1}
          aria-label={t.common.delete}
          onClick={() => {
            setOpenState(false);
            applyOffset(0, false);
            onDelete();
          }}
          className="absolute inset-y-0 right-0 flex w-[88px] flex-col items-center justify-center gap-0.5 text-destructive-foreground"
        >
          <Trash2 className="h-4 w-4" />
          <span className="text-[9px] font-semibold">{t.common.delete}</span>
        </button>
      </div>

      <div
        ref={contentRef}
        className={cn("relative z-10", contentClassName)}
      >
        {children}
      </div>
    </div>
  );
}
