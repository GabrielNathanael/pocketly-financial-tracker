"use client";

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { Mascot, type MascotMood } from "@/components/ui/mascot";
import { useLanguage } from "@/lib/i18n/language-context";
import {
  canShowBubble,
  getDaysTogether,
  getPockyLevel,
  markBubbleShown,
  type PockyLevel,
} from "@/lib/pocky/presence";
import { cn } from "@/lib/utils/cn";

const ROUTE_MOODS: Array<[string, MascotMood]> = [
  ["/budget", "worried"],
  ["/debts", "worried"],
  ["/due-center", "alarm"],
  ["/goals", "happy"],
  ["/guide", "happy"],
  ["/split-bill", "happy"],
  ["/investments", "idle"],
  ["/net-worth", "idle"],
  ["/reports", "idle"],
  ["/transactions", "idle"],
  ["/recurring", "idle"],
];

function routeMood(pathname: string): MascotMood {
  const hour = new Date().getHours();
  const night = hour >= 23 || hour < 5;
  for (const [prefix, mood] of ROUTE_MOODS) {
    if (pathname.startsWith(prefix)) {
      if (night && mood !== "worried" && mood !== "alarm") return "sleepy";
      return mood;
    }
  }
  return night ? "sleepy" : "idle";
}

const noopSubscribe = () => () => {};
function subscribeLevel(onChange: () => void) {
  window.addEventListener("pocky:level-change", onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener("pocky:level-change", onChange);
    window.removeEventListener("storage", onChange);
  };
}
const getServerLevel = (): PockyLevel => "santai";

function clampPos(x: number, y: number, w: number, h: number) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const bottomReserve = vw < 768 ? 92 : 16;
  return {
    x: Math.min(Math.max(x, 8), Math.max(vw - w - 8, 8)),
    y: Math.min(Math.max(y, 8), Math.max(vh - h - bottomReserve, 8)),
  };
}

function loadStoredPos(): { x: number; y: number } | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = localStorage.getItem("pocky:pos");
    if (!raw) return null;
    const { xr, yr } = JSON.parse(raw) as { xr: number; yr: number };
    const w = 80;
    const h = 86;
    return clampPos(xr * (window.innerWidth - w), yr * (window.innerHeight - h), w, h);
  } catch {
    return null;
  }
}

type BubbleState = { id: string; en: string } | null;

/**
 * Pocky floating companion — one instance for the whole (main) app.
 * Quiet by default: docked small at the screen edge, expression
 * follows the route (night hours → sleepy). Speech is rare and
 * budgeted (presence lib cooldowns + first-contact only); petting
 * triggers the baked squish segment. Hidden entirely when an inline
 * EmptyState mascot is on screen (one Pocky per viewport), while
 * typing, while the keyboard is open, on sensitive settings routes,
 * and at level "diam". Free-dragged anywhere (persisted, double-click
 * resets to the dock); hem waves like cloth while carried (baked into
 * the Lottie); landing squishes once; bubbles center over the mascot
 * when they fit and hug the near edge otherwise.
 */
export function PockyCompanion() {
  const pathname = usePathname();
  const { language } = useLanguage();
  const isId = language === "id";

  const mounted = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const level = useSyncExternalStore(subscribeLevel, getPockyLevel, getServerLevel);

  const [moodOverride, setMoodOverride] = useState<{ mood: MascotMood; pathname: string } | null>(null);
  const [bubble, setBubble] = useState<BubbleState>(null);
  const [focusSuppressed, setFocusSuppressed] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [hasInline, setHasInline] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(loadStoredPos);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    w: number;
    h: number;
    moved: boolean;
  } | null>(null);
  const [shrunk, setShrunk] = useState(false);
  const [entered, setEntered] = useState(false);
  const [hop, setHop] = useState(false);

  const moodTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bubbleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastScrollYRef = useRef(0);
  const lastScrollAtRef = useRef(0);
  const lastInteractRef = useRef(0);
  const lastWaveRef = useRef(0);

  const isSensitiveRoute =
    pathname.startsWith("/settings") || pathname.startsWith("/audit-log");
  const suppressed = isSensitiveRoute || focusSuppressed || keyboardOpen;
  const baseMood = routeMood(pathname);
  const mood = moodOverride && moodOverride.pathname === pathname ? moodOverride.mood : baseMood;

  const showBubble = useCallback((tip: { id: string; en: string }, key?: string) => {
    if (key && !canShowBubble(key)) return;
    if (key) markBubbleShown(key);
    setBubble(tip);
    if (bubbleTimerRef.current) clearTimeout(bubbleTimerRef.current);
    bubbleTimerRef.current = setTimeout(() => setBubble(null), 7000);
  }, []);

  // entrance slide-in
  useEffect(() => {
    lastInteractRef.current = Date.now();
    const raf = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  // alive, not furniture: wave moments on idle and sleepy after long
  // idle. No timer peek — unexplained edge movement reads as a glitch.
  // Interaction resets every clock.
  useEffect(() => {
    const activity = setInterval(() => {
      const now = Date.now();
      const idleMs = now - lastInteractRef.current;
      if (idleMs > 75000) {
        setMoodOverride({ mood: "sleepy", pathname });
        return;
      }
      if (idleMs > 24000 && now - lastWaveRef.current > 24000) {
        lastWaveRef.current = now;
        setHop(true);
        setMoodOverride({ mood: "happy", pathname });
        if (moodTimerRef.current) clearTimeout(moodTimerRef.current);
        moodTimerRef.current = setTimeout(() => setMoodOverride(null), 3000);
        // Level "rame" adds a little speech to the wave; "santai" stays
        // gesture-only. canShowBubble applies the per-level cooldown.
        if (getPockyLevel() === "rame") {
          showBubble(
            { id: "Hai! Aku masih di sini.", en: "Hey! Still here." },
            "idle-wave"
          );
        }
      }
    }, 1000);
    return () => {
      clearInterval(activity);
    };
  }, [pathname, showBubble]);

  // Greeting on open: first contact ever, or a quiet return-visit note
  // once we've actually shared a day or more. Both level/cooldown-gated.
  useEffect(() => {
    const welcomeTimer = setTimeout(() => {
      const days = getDaysTogether();
      if (days >= 2) {
        showBubble(
          {
            id: `Balik lagi! Kita udah bareng ${days} hari.`,
            en: `Welcome back! We've been together ${days} days.`,
          },
          "return-visit"
        );
      } else {
        showBubble(
          { id: "Hai, aku Pocky. Aku tinggal di sakumu.", en: "Hi, I'm Pocky. I live in your pocket." },
          "first-contact"
        );
      }
    }, 4500);
    return () => clearTimeout(welcomeTimer);
  }, [showBubble]);

  // suppress signals: inline mascot present / typing focus / keyboard open
  useEffect(() => {
    const checkInline = () => {
      setHasInline(!!document.querySelector("[data-pocky-inline]"));
    };
    const raf = requestAnimationFrame(checkInline);
    const observer = new MutationObserver(checkInline);
    observer.observe(document.body, { childList: true, subtree: true });

    const onFocusIn = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) {
        setFocusSuppressed(true);
      }
    };
    const onFocusOut = () => setFocusSuppressed(false);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);

    const vv = window.visualViewport;
    const onResize = () => {
      if (!vv) return;
      setKeyboardOpen(window.innerHeight - vv.height > 140);
    };
    vv?.addEventListener("resize", onResize);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      vv?.removeEventListener("resize", onResize);
    };
  }, []);

  // fast scroll -> shrink toward the edge
  useEffect(() => {
    let restore: ReturnType<typeof setTimeout> | null = null;
    const onScroll = () => {
      const now = Date.now();
      const dy = Math.abs(window.scrollY - lastScrollYRef.current);
      const dt = Math.max(now - lastScrollAtRef.current, 1);
      lastScrollYRef.current = window.scrollY;
      lastScrollAtRef.current = now;
      if (dy / dt > 0.4) {
        setShrunk(true);
        if (restore) clearTimeout(restore);
        restore = setTimeout(() => setShrunk(false), 900);
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (restore) clearTimeout(restore);
    };
  }, []);

  // external momentary reactions (e.g. pinned quick-log success)
  useEffect(() => {
    const onReact = (e: Event) => {
      const detail = (e as CustomEvent<{ mood?: MascotMood }>).detail;
      const m = detail?.mood;
      if (!m || m === "pet") return;
      setMoodOverride({ mood: m, pathname });
      if (moodTimerRef.current) clearTimeout(moodTimerRef.current);
      moodTimerRef.current = setTimeout(() => setMoodOverride(null), 2600);
    };
    window.addEventListener("pocky:react", onReact);
    return () => window.removeEventListener("pocky:react", onReact);
  }, [pathname]);

  if (!mounted || suppressed || hasInline) return null;
  // Level Diam: companion stays hidden entirely (pet bubble excluded by design here:
  // the companion itself is the unprompted presence being opted out of).
  if (level === "diam" && !bubble) return null;

  const freePos = pos !== null;
  // Adaptive bubble placement: centered over the mascot whenever the
  // 176px bubble fits on screen, otherwise hugging the nearer edge so
  // it never clips. (Mascot width mirrors the w-16 md:w-20 classes.)
  const vw = typeof window !== "undefined" ? window.innerWidth : 0;
  const mascotW = vw >= 768 ? 80 : 64;
  const centerX = freePos
    ? pos.x + mascotW / 2
    : vw - (vw >= 768 ? 24 : 12) - mascotW / 2;
  const bubbleMode: "center" | "start" | "end" =
    vw > 0 && centerX - 96 >= 8 && centerX + 96 <= vw - 8
      ? "center"
      : freePos && pos.x <= vw / 2
        ? "start"
        : "end";
  const dockTransform =
    [
      !freePos && !entered ? "translateX(115%)" : null,
      shrunk ? (freePos ? "scale(0.8)" : "translateX(38%) scale(0.75)") : null,
    ]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <div
      className={cn(
        "fixed z-30 touch-none transition-transform duration-300",
        !freePos && "right-3 md:right-6 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:bottom-6",
        shrunk && "opacity-70"
      )}
      style={
        freePos
          ? { left: pos.x, top: pos.y, transform: dockTransform, transformOrigin: "50% 85%" }
          : { transform: dockTransform, transformOrigin: "50% 85%" }
      }
      onPointerDownCapture={() => setBubble(null)}
      onPointerDown={(e) => {
        lastInteractRef.current = Date.now();
        lastWaveRef.current = Date.now();
        setMoodOverride(null);
        const rect = e.currentTarget.getBoundingClientRect();
        dragRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origX: rect.left,
          origY: rect.top,
          w: rect.width,
          h: rect.height,
          moved: false,
        };
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* synthetic or already-released pointer — drag still tracks via bubbling */
        }
      }}
      onPointerMove={(e) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== e.pointerId) return;
        const dx = e.clientX - drag.startX;
        const dy = e.clientY - drag.startY;
        if (!drag.moved && Math.hypot(dx, dy) > 14) {
          drag.moved = true;
          setMoodOverride({ mood: "carried", pathname });
          try {
            navigator.vibrate?.(10);
          } catch {
            /* ignore */
          }
        }
        if (drag.moved) {
          setPos(clampPos(drag.origX + dx, drag.origY + dy, drag.w, drag.h));
        }
      }}
      onPointerUp={(e) => {
        const drag = dragRef.current;
        dragRef.current = null;
        if (!drag || drag.pointerId !== e.pointerId) return;
        if (drag.moved) {
          // Landing squish: being put down squishes once (pet segment
          // as a one-shot reaction), then back to the route mood.
          setMoodOverride({ mood: "pet", pathname });
          if (moodTimerRef.current) clearTimeout(moodTimerRef.current);
          moodTimerRef.current = setTimeout(() => setMoodOverride(null), 1400);
          try {
            navigator.vibrate?.([8, 24, 8]);
          } catch {
            /* ignore */
          }
          setPos((current) => {
            if (current) {
              try {
                const vw = window.innerWidth - drag.w;
                const vh = window.innerHeight - drag.h;
                localStorage.setItem(
                  "pocky:pos",
                  JSON.stringify({ xr: vw > 0 ? current.x / vw : 0, yr: vh > 0 ? current.y / vh : 0 })
                );
              } catch {
                /* ignore */
              }
            }
            return current;
          });
        }
      }}
      onPointerCancel={() => {
        if (dragRef.current?.moved) {
          setMoodOverride(null);
        }
        dragRef.current = null;
      }}
      onDoubleClick={() => {
        setPos(null);
        try {
          localStorage.removeItem("pocky:pos");
        } catch {
          /* ignore */
        }
      }}
    >
      <div
        className={cn(
          "relative flex flex-col items-center",
          hop && "pocky-hop",
          // Gentle idle float so the docked companion feels airborne
          // rather than pasted on — paused while being carried.
          mood !== "carried" && "pocky-float"
        )}
        onAnimationEnd={() => setHop(false)}
      >
        {bubble && (
          <div
            className={cn(
              "absolute bottom-full z-10 mb-1 w-44",
              bubbleMode === "center"
                ? "left-1/2 -translate-x-1/2"
                : bubbleMode === "end"
                  ? "right-0 translate-x-[12%]"
                  : "left-0 -translate-x-[12%]"
            )}
          >
            <div className="glass-strong rounded-2xl px-3 py-2 text-center text-[11px] font-bold leading-snug text-foreground shadow-lg">
              {isId ? bubble.id : bubble.en}
            </div>
            <div
              className={cn(
                "glass-strong h-3 w-3 -translate-y-[7px] rotate-45",
                bubbleMode === "center"
                  ? "mx-auto"
                  : bubbleMode === "end"
                    ? "ml-auto mr-5"
                    : "ml-5 mr-auto"
              )}
            />
          </div>
        )}

        <Mascot
          mood={mood}
          onMoodChange={(next) => setMoodOverride({ mood: next, pathname })}
          showTip={false}
          bubbleAlign={bubbleMode}
          interactive
          carriedOnDrag
          className="w-16 md:w-20"
        />
      </div>
    </div>
  );
}
