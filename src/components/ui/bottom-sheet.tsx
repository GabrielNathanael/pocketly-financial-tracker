"use client";

import React, { useEffect, useId, useState, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { useLanguage } from "@/lib/i18n/language-context";
import { lockBodyScroll, unlockBodyScroll } from "@/lib/utils/scroll-lock";

function getFocusable(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => !el.hasAttribute("disabled") && el.getAttribute("aria-hidden") !== "true");
}

interface BottomSheetProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  className?: string;
  /**
   * Surface treatment for the sheet panel itself. Defaults to the classic
   * frosted `glass-strong`; use `glass-soft-solid` when a lighter sheet must
   * stay readable over the dimmed page scrim.
   */
  surfaceClassName?: string;
  wrapperClassName?: string;
  bodyClassName?: string;
  renderHeader?: (closeSheet: () => void) => React.ReactNode;
  dragFromBodyAtTop?: boolean;
  /** Extra classes for the mobile drag-handle strip (e.g. to match the header surface). */
  dragHandleClassName?: string;
  /**
   * Called before the sheet starts its closing animation (X, backdrop, swipe).
   * Return false to keep the sheet open (e.g. while an unsaved-changes dialog
   * is shown). Return true to let it close normally.
   */
  onRequestClose?: () => boolean;
}

export function BottomSheet({
  isOpen,
  onClose,
  title,
  children,
  className,
  surfaceClassName = "glass-strong",
  wrapperClassName,
  bodyClassName,
  renderHeader,
  dragFromBodyAtTop = false,
  dragHandleClassName,
  onRequestClose,
}: BottomSheetProps) {
  const { t } = useLanguage();
  const [dragOffset, setDragOffset] = useState<number>(0);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isClosing, setIsClosing] = useState<boolean>(false);
  const [isMounted, setIsMounted] = useState<boolean>(false);
  const [isEntered, setIsEntered] = useState<boolean>(false);
  const [isEntering, setIsEntering] = useState<boolean>(false);

  const startYRef = useRef<number>(0);
  const currentYRef = useRef<number>(0);
  const startTimeRef = useRef<number>(0);
  const isDraggingRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(false);
  const enterFrameRef = useRef<number | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lockedByMeRef = useRef(false);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const wasMountedRef = useRef(false);
  const titleId = useId();

  const closeSheet = useCallback((): boolean => {
    if (isClosing) return false;
    if (onRequestClose && !onRequestClose()) return false;
    setIsClosing(true);
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      onClose();
    }, 200);
    return true;
  }, [isClosing, onClose, onRequestClose]);

  useEffect(() => {
    if (isOpen) {
      isMountedRef.current = true;
      queueMicrotask(() => {
        setIsMounted(true);
        setDragOffset(0);
        setIsClosing(false);
        setIsEntered(false);
        setIsEntering(true);
      });
      const frame = requestAnimationFrame(() => {
        enterFrameRef.current = requestAnimationFrame(() =>
          setIsEntered(true),
        );
      });
      const enterTimer = setTimeout(() => setIsEntering(false), 300);
      enterFrameRef.current = frame;
      return () => {
        cancelAnimationFrame(frame);
        clearTimeout(enterTimer);
        if (enterFrameRef.current !== null) {
          cancelAnimationFrame(enterFrameRef.current);
          enterFrameRef.current = null;
        }
      };
    }

    if (!isMountedRef.current) return;

    queueMicrotask(() => {
      setIsEntered(false);
      setIsClosing(true);
    });
    const timeout = setTimeout(() => {
      isMountedRef.current = false;
      setIsMounted(false);
    }, 200);
    return () => clearTimeout(timeout);
  }, [isOpen]);

  useEffect(() => {
    if (isMounted) {
      if (!lockedByMeRef.current) {
        lockBodyScroll();
        lockedByMeRef.current = true;
      }
    } else if (lockedByMeRef.current) {
      unlockBodyScroll();
      lockedByMeRef.current = false;
    }

    return () => {
      if (lockedByMeRef.current) {
        unlockBodyScroll();
        lockedByMeRef.current = false;
      }
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, [isMounted]);

  useEffect(() => {
    if (isMounted && !wasMountedRef.current) {
      restoreFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      requestAnimationFrame(() => {
        const panel = panelRef.current;
        if (!panel) return;
        const focusable = getFocusable(panel);
        (focusable[0] ?? panel).focus();
      });
    }
    if (!isMounted && wasMountedRef.current) {
      restoreFocusRef.current?.focus?.();
      restoreFocusRef.current = null;
    }
    wasMountedRef.current = isMounted;
  }, [isMounted]);

  useEffect(() => {
    if (!isMounted || !isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeSheet();
        return;
      }
      if (e.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const focusable = getFocusable(panel);
      if (focusable.length === 0) {
        e.preventDefault();
        panel.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (active === first || !panel.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isMounted, isOpen, closeSheet]);

  const handleDragStart = useCallback((clientY: number) => {
    startYRef.current = clientY;
    currentYRef.current = clientY;
    startTimeRef.current = Date.now();
    isDraggingRef.current = true;
    setIsDragging(true);
  }, []);

  const handleDragMove = useCallback((clientY: number) => {
    if (!isDraggingRef.current) return;
    const deltaY = clientY - startYRef.current;
    if (deltaY > 0) {
      // Resistance factor when pulling down
      setDragOffset(deltaY);
      currentYRef.current = clientY;
    } else {
      setDragOffset(0);
    }
  }, []);

  const handleDragEnd = useCallback(() => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    setIsDragging(false);

    const deltaY = currentYRef.current - startYRef.current;
    const deltaTime = Date.now() - startTimeRef.current;
    const velocity = deltaY / Math.max(deltaTime, 1);

    // If dragged down > 80px or swiped down quickly (velocity > 0.5)
    if (deltaY > 80 || (velocity > 0.5 && deltaY > 30)) {
      // A blocked close (unsaved-changes guard) must snap the sheet back.
      if (!closeSheet()) setDragOffset(0);
    } else {
      setDragOffset(0);
    }
  }, [closeSheet]);

  // Touch event handlers for mobile
  const onTouchStart = (e: React.TouchEvent) => {
    handleDragStart(e.touches[0].clientY);
  };

  const onTouchMove = (e: React.TouchEvent) => {
    handleDragMove(e.touches[0].clientY);
  };

  const onTouchEnd = () => {
    handleDragEnd();
  };

  const onBodyTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!dragFromBodyAtTop || e.currentTarget.scrollTop > 0) return;
    handleDragStart(e.touches[0].clientY);
  };

  const onBodyTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!dragFromBodyAtTop || !isDraggingRef.current) return;
    if (e.currentTarget.scrollTop > 0) {
      isDraggingRef.current = false;
      setIsDragging(false);
      setDragOffset(0);
      return;
    }
    const clientY = e.touches[0].clientY;
    if (clientY - startYRef.current <= 0) {
      isDraggingRef.current = false;
      setIsDragging(false);
      setDragOffset(0);
      return;
    }
    handleDragMove(clientY);
  };

  if (!isMounted || typeof document === "undefined") return null;

  // Backdrop opacity fades slightly as user pulls down
  const backdropOpacity = Math.max(0.2, 1 - (dragOffset / 300) * 0.7);

  return createPortal(
    (
    <div
      className={cn(
        "fixed inset-0 z-50 flex items-end justify-center md:items-center p-0 md:p-4",
        wrapperClassName,
      )}
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-overlay transition-opacity duration-200 ease-out"
        style={{ opacity: isEntered ? backdropOpacity : 0 }}
        onClick={closeSheet}
      />

      {/* Sheet Container */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        className={cn(
          "relative w-full max-w-lg rounded-t-2xl md:rounded-xl z-10 max-h-[88dvh] md:h-auto flex flex-col overflow-hidden will-change-transform outline-none",
          surfaceClassName,
          !isDragging && !isEntering && "transition-transform duration-200 ease-out",
          isEntering && !isDragging && "bottom-sheet-enter",
          className,
        )}
        style={{
          transform:
            isClosing
              ? "translateY(100vh)"
              : dragOffset > 0
                ? `translateY(${dragOffset}px)`
                : undefined,
          transition: isClosing
            ? "transform 200ms ease-in"
            : undefined,
        }}
      >
        {/* Mobile handle indicator with generous touch target */}
        <div
          className={cn(
            "flex flex-col items-center pt-3 pb-2 md:hidden cursor-grab active:cursor-grabbing touch-none select-none",
            dragHandleClassName,
          )}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          onTouchCancel={onTouchEnd}
        >
          <div className="w-12 h-1.5 bg-foreground-muted/30 rounded-full active:scale-95 transition-transform" />
        </div>

        {/* Header - Also draggable on touch */}
        {renderHeader ? (
          <div
            className="select-none touch-none"
            onTouchStart={onTouchStart}
            onTouchMove={onTouchMove}
            onTouchEnd={onTouchEnd}
            onTouchCancel={onTouchEnd}
          >
            {renderHeader(closeSheet)}
          </div>
        ) : (
          <div
            className="flex items-center justify-between px-5 py-3 border-b border-border select-none touch-none"
            onTouchStart={onTouchStart}
            onTouchMove={onTouchMove}
            onTouchEnd={onTouchEnd}
            onTouchCancel={onTouchEnd}
          >
            <h3 id={titleId} title={title} className="font-bold text-sm sm:text-base text-foreground min-w-0 truncate">
              {title}
            </h3>
            <button
              type="button"
              onClick={closeSheet}
              aria-label={t.common.close}
              className="h-10 w-10 shrink-0 flex items-center justify-center text-foreground-secondary hover:text-foreground rounded-md hover:glass-soft transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Scrollable Body */}
        <div
          className={cn(
            "flex-1 flex flex-col min-h-0 px-5 py-4 overflow-y-auto overscroll-contain pb-8 md:pb-5",
            bodyClassName,
          )}
          onTouchStart={onBodyTouchStart}
          onTouchMove={onBodyTouchMove}
          onTouchEnd={onTouchEnd}
          onTouchCancel={onTouchEnd}
        >
          {children}
        </div>
      </div>
    </div>
    ),
    document.body,
  );
}
