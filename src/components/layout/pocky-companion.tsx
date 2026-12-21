"use client";

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";

import { Mascot, type MascotMood } from "@/components/ui/mascot";
import { PockyChatSheet } from "@/components/pocky/pocky-chat-sheet";
import type { PockyPageContext } from "@/lib/pocky/ai/types";
import { useLanguage } from "@/lib/i18n/language-context";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import {
  canShowBubble,
  getCompanionEnabled,
  getDaysTogether,
  getPeekSide,
  getPeekVisibleWidth,
  getPockySize,
  markBubbleShown,
  recordDismiss,
  setPeekSide,
  POCKY_SIZE_DIMS,
  type PockyPeekSide,
  type PockySize,
} from "@/lib/pocky/presence";
import { pullPockyStats } from "@/lib/pocky/sync";
import { getPockySignals, type PockySignals } from "@/actions/pocky-signals";
import {
  buildPockyExplanation,
  type PockyOverrideSource,
} from "@/lib/pocky/mood-reason";
import {
  pockyDragThreshold,
  type PockyGestureIntent,
} from "@/lib/pocky/gesture";
import { isPockyBirthday } from "@/lib/pocky/birthday";
import { cn } from "@/lib/utils/cn";

// Pocky clock follows the effective app timezone from TimezoneProvider
// (manual Settings choice → detected device zone → cookie → UTC), not raw
// device time — so greetings/night-sleepy agree with the data signals
// server-side. The context value is server-rendered, so render-time use
// is hydration-safe (unlike a document.cookie read).

function pockyHour(tz?: string): number {
  try {
    const s = new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      hourCycle: "h23",
      ...(tz ? { timeZone: tz } : {}),
    }).format(new Date());
    const h = parseInt(s, 10);
    return Number.isFinite(h) ? h % 24 : new Date().getHours();
  } catch {
    return new Date().getHours();
  }
}

function pockyYmd(tz?: string): { md: string; ymd: string } {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      ...(tz ? { timeZone: tz } : {}),
      year: "numeric",
      month: "numeric",
      day: "numeric",
    }).formatToParts(new Date());
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    const m = get("month");
    const d = get("day");
    const y = get("year");
    if (m && d && y) {
      return {
        md: `${Number(m)}/${Number(d)}`,
        ymd: `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`,
      };
    }
  } catch {
    // fall through to device-local date below
  }
  const n = new Date();
  return {
    md: `${n.getMonth() + 1}/${n.getDate()}`,
    ymd: `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`,
  };
}

function pockyIsNight(tz?: string): boolean {
  const hour = pockyHour(tz);
  return hour >= 23 || hour < 5;
}

/** Time-of-day buckets the greeting copy names (pagi/siang/sore/malam). */
type PockyGreetingBucket = "pagi" | "siang" | "sore" | "malam";

function pockyGreetingBucket(hour: number): PockyGreetingBucket {
  if (hour >= 5 && hour < 11) return "pagi";
  if (hour >= 11 && hour < 15) return "siang";
  if (hour >= 15 && hour < 19) return "sore";
  return "malam";
}

const noopSubscribe = () => () => {};
function subscribeSize(onChange: () => void) {
  window.addEventListener("pocky:size-change", onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener("pocky:size-change", onChange);
    window.removeEventListener("storage", onChange);
  };
}
const getServerSize = (): PockySize => "sedang";
function subscribeCompanion(onChange: () => void) {
  window.addEventListener("pocky:companion-change", onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener("pocky:companion-change", onChange);
    window.removeEventListener("storage", onChange);
  };
}
const getServerCompanionEnabled = (): boolean => true;
function subscribePeek(onChange: () => void) {
  window.addEventListener("pocky:peek-change", onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener("pocky:peek-change", onChange);
    window.removeEventListener("storage", onChange);
  };
}
const getServerPeekSide = (): PockyPeekSide | null => null;

/**
 * Companion gate: the "Floating Pocky" preference only hides the floating
 * mascot (its listeners, timers, and Lottie instance never start while it is
 * off). The chat sheet stays mounted on its own so toggling the mascot off
 * mid-conversation never tears down an open chat.
 */
export function PockyCompanionGate({
  birthDate,
}: {
  birthDate?: string | null;
}) {
  const enabled = useSyncExternalStore(
    subscribeCompanion,
    getCompanionEnabled,
    getServerCompanionEnabled
  );
  // Sheet state starts closed so the server render and first client render
  // agree (no hydration mismatch); the chat entry button flips it open.
  const [chatOpen, setChatOpen] = useState(false);
  const [chatContext, setChatContext] = useState<PockyChatLaunchContext | null>(
    null
  );
  return (
    <>
      {enabled && (
        <PockyCompanion
          birthDate={birthDate}
          onOpenChat={(context) => {
            setChatContext(context ?? null);
            setChatOpen(true);
          }}
        />
      )}
      <PockyChatSheet
        isOpen={chatOpen}
        onClose={() => {
          setChatOpen(false);
          setChatContext(null);
        }}
        initialPrompt={chatContext?.initialPrompt}
        pageContext={chatContext?.pageContext}
      />
    </>
  );
}
// Literal class strings (Tailwind must see them statically).
const SIZE_CLASSES: Record<PockySize, string> = {
  kecil: "w-12 md:w-14",
  sedang: "w-16 md:w-20",
  besar: "w-20 md:w-24",
};

/**
 * Signal moods that own the expression. A reaction (react/wave/landing/
 * idle-sleepy) may still play inside Mascot as a layered segment, but the
 * companion never swaps these out from under it. Only an explicit drag
 * (`carried`) may replace them; the signal bubble still speaks its text.
 */
const PROTECTED_BASE_MOODS: ReadonlySet<MascotMood> = new Set(["alarm", "worried"]);

/** Desktop sidebar width (bottom-nav aside w-64, visible at md+). */
const SIDEBAR_WIDTH = 256;

/**
 * Left-most x Pocky may occupy. On md+ the fixed sidebar (z-40) covers
 * the left 256px and Pocky renders at z-30, so a free position inside
 * it would be unreachable (covered, can't be dragged back). Clamping
 * to the sidebar's right edge keeps Pocky in the content area; left
 * peek then emerges from behind the sidebar edge like a wall.
 */
function pockyLeftBound(vw: number): number {
  return vw >= 768 ? SIDEBAR_WIDTH + 8 : 8;
}

function clampPos(x: number, y: number, w: number, h: number) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const bottomReserve = vw < 768 ? 92 : 16;
  const minX = pockyLeftBound(vw);
  return {
    x: Math.min(Math.max(x, minX), Math.max(vw - w - 8, minX)),
    y: Math.min(Math.max(y, 8), Math.max(vh - h - bottomReserve, 8)),
  };
}

function loadStoredPos(): { x: number; y: number } | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = localStorage.getItem("pocky:pos");
    if (!raw) return null;
    const { xr, yr } = JSON.parse(raw) as { xr: number; yr: number };
    const dims = POCKY_SIZE_DIMS[getPockySize()];
    const w = window.innerWidth >= 768 ? dims.md : dims.base;
    const h = Math.round(w * 1.075);
    return clampPos(xr * (window.innerWidth - w), yr * (window.innerHeight - h), w, h);
  } catch {
    return null;
  }
}

/** What a signal bubble was about, so a tap can prefill a real question. */
type BubbleAsk =
  | { kind: "overdue"; count: number }
  | { kind: "budgetOver"; name: string }
  | { kind: "dueTomorrow"; count: number }
  | { kind: "budgetNear"; name: string; pct: number }
  | { kind: "goalHalf"; name: string }
  | { kind: "goalDone"; name: string };

type BubbleTip = { id: string; en: string; ask?: BubbleAsk };
type BubbleState = BubbleTip | null;

type PendingBubble = {
  tip: BubbleTip;
  key: string;
  mood?: MascotMood;
  /** Calendar day the tip was composed for; dropped when delivered later. */
  dayKey?: string;
  /** Time-of-day bucket the greeting text names; dropped when it changed. */
  bucket?: PockyGreetingBucket;
};

/** Context handed to the chat sheet when it opens from a signal bubble. */
interface PockyChatLaunchContext {
  initialPrompt?: string;
  pageContext?: PockyPageContext;
}

/**
 * Highest-priority signal bubble whose per-key cooldown has expired.
 * Read-only: picking a candidate never stamps the cooldown — that only
 * happens when the bubble is actually displayed, so a pending bubble
 * that never gets a safe moment costs nothing.
 */
function pickSignalBubble(sig: PockySignals): PendingBubble | null {
  const slug = (s: string) =>
    s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "x";
  const candidates: PendingBubble[] = [];
  if (sig.overdueCount > 0) {
    candidates.push({
      tip: {
        id: `Ada ${sig.overdueCount} tagihan terlewat. Cek Pusat Tagihan ya.`,
        en: `You have ${sig.overdueCount} overdue bill${sig.overdueCount > 1 ? "s" : ""}. Check Due Center.`,
        ask: { kind: "overdue", count: sig.overdueCount },
      },
      key: "signal-overdue",
      mood: "alarm",
    });
  }
  const over = sig.overBudgets[0];
  if (over) {
    candidates.push({
      tip: {
        id: `Budget ${over} sudah lewat batas. Pelan-pelan ya.`,
        en: `The ${over} budget is over. Easy now.`,
        ask: { kind: "budgetOver", name: over },
      },
      key: `signal-over-${slug(over)}`,
      mood: "worried",
    });
  }
  if (sig.dueTomorrowCount > 0) {
    candidates.push({
      tip: {
        id: `Besok ada ${sig.dueTomorrowCount} tagihan.`,
        en: `${sig.dueTomorrowCount} bill${sig.dueTomorrowCount > 1 ? "s are" : " is"} due tomorrow.`,
        ask: { kind: "dueTomorrow", count: sig.dueTomorrowCount },
      },
      key: "signal-due-tomorrow",
    });
  }
  const near = sig.nearBudgets[0];
  if (near) {
    candidates.push({
      tip: {
        id: `Budget ${near.name} sudah ${near.pct}% terpakai.`,
        en: `The ${near.name} budget is already ${near.pct}% used.`,
        ask: { kind: "budgetNear", name: near.name, pct: near.pct },
      },
      key: `signal-near-${slug(near.name)}`,
    });
  }
  const half = sig.goalHalf[0];
  if (half) {
    candidates.push({
      tip: {
        id: `Goal ${half} sudah setengah jalan!`,
        en: `The ${half} goal is halfway there!`,
        ask: { kind: "goalHalf", name: half },
      },
      key: `signal-half-${slug(half)}`,
      mood: "proud",
    });
  }
  const done = sig.goalDone[0];
  if (done) {
    candidates.push({
      tip: {
        id: `Goal ${done} tercapai! Keren!`,
        en: `The ${done} goal is reached! Amazing!`,
        ask: { kind: "goalDone", name: done },
      },
      key: `signal-done-${slug(done)}`,
      mood: "celebrate",
    });
  }
  return candidates.find((c) => canShowBubble(c.key)) ?? null;
}

/**
 * Pocky floating companion — one instance for the whole (main) app.
 * Quiet by default: docked small at the screen edge, expression
 * follows the route (night hours → sleepy). Speech is rare and
 * budgeted (presence lib cooldowns + first-contact only); a tap pokes
 * (squish) and a 900ms hold pets (opens with `love`, never mood-blocked).
 * Hidden entirely when an inline
 * EmptyState mascot is on screen (one Pocky per viewport), while
 * typing, while the keyboard is open, and on sensitive settings routes.
 * Free-dragged anywhere (persisted, double-click
 * resets to the dock); releasing flush against the left/right edge
 * while dragging toward it snaps into peek mode (mostly off-screen
 * slice, persisted — tap it or drag it back in to restore); hem waves
 * like cloth while carried (baked into
 * the Lottie); landing squishes once; bubbles center over the mascot
 * when they fit and hug the near edge otherwise.
 */
export function PockyCompanion({
  birthDate = null,
  onOpenChat,
}: {
  birthDate?: string | null;
  /**
   * Opens the Pocky AI chat sheet. A signal bubble passes a prefilled
   * question + page context; the corner chat button passes nothing.
   */
  onOpenChat?: (context?: PockyChatLaunchContext) => void;
}) {
  const pathname = usePathname();
  const { language, t } = useLanguage();
  const timeZone = useTimeZone();
  const isId = language === "id";

  // Signal bubble -> prefilled chat question (never auto-sent: quota is
  // only spent when the user actually hits send).
  const bubbleAskQuestion = (ask: BubbleAsk): string => {
    switch (ask.kind) {
      case "overdue":
        return t.pocky.bubbleAskOverdue.replace("{count}", String(ask.count));
      case "budgetOver":
        return t.pocky.bubbleAskBudgetOver.replace("{name}", () => ask.name);
      case "dueTomorrow":
        return t.pocky.bubbleAskDueTomorrow.replace("{count}", String(ask.count));
      case "budgetNear":
        return t.pocky.bubbleAskBudgetNear
          .replace("{name}", () => ask.name)
          .replace("{pct}", String(ask.pct));
      case "goalHalf":
        return t.pocky.bubbleAskGoalHalf.replace("{name}", () => ask.name);
      case "goalDone":
        return t.pocky.bubbleAskGoalDone.replace("{name}", () => ask.name);
    }
  };
  const bubbleAskLabel = (ask: BubbleAsk): string => {
    switch (ask.kind) {
      case "overdue":
      case "dueTomorrow":
        return t.pocky.bubbleLabelDue;
      case "budgetOver":
      case "budgetNear":
        return `${t.pocky.bubbleLabelBudget}: ${ask.name}`;
      case "goalHalf":
      case "goalDone":
        return `${t.pocky.bubbleLabelGoal}: ${ask.name}`;
    }
  };

  const mounted = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const pockySize = useSyncExternalStore(subscribeSize, getPockySize, getServerSize);

  const [moodOverride, setMoodOverride] = useState<{
    mood: MascotMood;
    pathname: string;
    source?: PockyOverrideSource;
    /** Direct-manipulation feedback (peek restore) may win over a signal mood. */
    force?: boolean;
  } | null>(null);
  const [signals, setSignals] = useState<PockySignals | null>(null);
  const [bubble, setBubble] = useState<BubbleState>(null);
  const [focusSuppressed, setFocusSuppressed] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [hasInline, setHasInline] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(loadStoredPos);
  const peekSide = useSyncExternalStore(subscribePeek, getPeekSide, getServerPeekSide);
  const peekRef = useRef<PockyPeekSide | null>(peekSide);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    w: number;
    h: number;
    moved: boolean;
    /** Pointer went down while peeking: a no-move release restores. */
    wasPeeked: boolean;
    /** Peek side at pointer-down (null when fully visible). */
    peekSideAtDown: PockyPeekSide | null;
    /** Signed peek slide offset at pointer-down (undo it when dragging out). */
    peekOffset: number;
  } | null>(null);
  const [shrunk, setShrunk] = useState(false);
  const [entered, setEntered] = useState(false);
  const [hop, setHop] = useState(false);
  // Keep the left-peek mirror through the restore happy: dropping it the
  // moment happy starts swaps the waving arm to the other side mid-wave.
  const [mirrorRestore, setMirrorRestore] = useState(false);

  const moodTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Monotonic token for transient mood overrides: a stale timer must never
  // clear a newer override (a wave timer firing mid-drag used to wipe
  // `carried`). Every override write goes through setTransientOverride.
  const overrideSeqRef = useRef(0);
  const bubbleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastScrollYRef = useRef(0);
  const lastScrollAtRef = useRef(0);
  const lastInteractRef = useRef(0);
  const lastWaveRef = useRef(0);
  /** Idle wave alternates happy hop <-> dance so the dance stays a treat. */
  const nextWaveIsDanceRef = useRef(false);
  /** The long-idle sleepy override is already set for this idle stretch. */
  const idleSleepyRef = useRef(false);
  // Session-scoped pending bubbles (bounded deferral): evaluated once at
  // mount, held in refs only (never persisted), delivered at the first
  // safe breakpoint. Session cap: greeting + one signal bubble; pet
  // reactions bypass this entirely. Cooldowns stamp only on display.
  const pendingGreetingRef = useRef<PendingBubble | null>(null);
  const pendingSignalRef = useRef<PendingBubble | null>(null);
  const greetingResolvedRef = useRef(false);
  const greetingDeliveredRef = useRef(false);
  const signalDeliveredRef = useRef(false);
  const signalFetchInFlightRef = useRef(false);
  const lastSignalFetchAtRef = useRef(0);
  // Pet-reason sequence (Cara 1): full reason -> short confirmation ->
  // playful reminder -> playful rotations. Resets when the underlying
  // cause changes or after a pause between pets. One step per deliberate
  // interaction (3s gate): rapid taps/holds must not burn the whole
  // sequence — Mascot falls back to its playful tips while gated.
  const petReasonSeqRef = useRef<{ step: number; at: number; key: string } | null>(null);
  // Latest gesture intent classified by Mascot (capture phase, so it is
  // already set when this wrapper's move handler runs for the event).
  // Only `drag` is classified now; tap/hold stay undecided.
  const gestureIntentRef = useRef<PockyGestureIntent>("undecided");
  const handleGestureIntent = useCallback((intent: PockyGestureIntent) => {
    gestureIntentRef.current = intent;
  }, []);
  const breakpointAfterGreetingRef = useRef(false);
  const lastAutoBubbleAtRef = useRef(0);
  const bubbleRef = useRef<BubbleState>(null);
  // The rendered bubble element: only a pointerdown inside it counts as a
  // bubble tap (a tap anywhere else keeps the old dismiss-only behavior).
  const bubbleElRef = useRef<HTMLDivElement | null>(null);
  // The bubble's explicit dismiss control: the only gesture that counts
  // toward the santai cooldown doubling.
  const bubbleDismissRef = useRef<HTMLButtonElement | null>(null);
  const suppressedRef = useRef(false);
  const hasInlineRef = useRef(false);
  const pathnameRef = useRef(pathname);
  // Latest base mood for timer/listener callbacks that must not
  // re-subscribe (and lose their interval) every time a mood changes.
  const baseMoodRef = useRef<MascotMood>("idle");
  const lastPathChangeRef = useRef(0);

  const isSensitiveRoute =
    pathname.startsWith("/settings") || pathname.startsWith("/audit-log");
  const suppressed = isSensitiveRoute || focusSuppressed || keyboardOpen;
  // Coarse clock: isNight is recomputed on every render, so a minute tick
  // lets the sleepy mood flip by itself at 23:00 / 05:00 instead of waiting
  // for an unrelated interaction.
  const [, setClockTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(
      () => setClockTick((tick) => (tick + 1) % 1_000_000),
      60_000
    );
    return () => clearInterval(timer);
  }, []);
  const isNight = pockyIsNight(timeZone);
  const baseMood = buildPockyExplanation({
    signals,
    pathname,
    isNight,
  }).mood as MascotMood;
  const activeOverride =
    moodOverride && moodOverride.pathname === pathname ? moodOverride : null;
  // A signal mood is the main mood: interaction reactions must not replace
  // it. They still play inside Mascot as one-shot layered segments (the melt
  // is never blocked) and the base expression returns right after. An
  // explicit drag (`carried`) is the only override that may win here.
  const isProtectedBase = PROTECTED_BASE_MOODS.has(baseMood);
  const effectiveOverride =
    activeOverride &&
    (!isProtectedBase ||
      activeOverride.mood === "carried" ||
      activeOverride.force === true)
      ? activeOverride
      : null;
  // Peek wins over every signal/manual mood (the peek pose replaces the
  // expression while mostly off-screen) — except an in-progress drag-out,
  // which shows `carried` until release.
  const freePosForPeek = pos !== null;
  const activePeekSide: PockyPeekSide | null =
    peekSide && (freePosForPeek || peekSide === "right") ? peekSide : null;
  const isCarrying = effectiveOverride?.mood === "carried";
  const mood: MascotMood =
    activePeekSide && !isCarrying
      ? "peek"
      : effectiveOverride
        ? effectiveOverride.mood
        : baseMood;

  // Cara 1 pet lines for the floating companion: the explanation behind
  // the currently shown mood, walked through full -> short -> playful.
  // Milestone hold-pets never reach this (handled inside Mascot first).
  // `false` = animation-only poke (defensive guard if a tier ever has no
  // lines; idle-clear now carries playful rotations instead of silence).
  // `null` = in-gate (Mascot falls back to playful tips).
  const getPetReasonTip = useCallback((): { id: string; en: string } | null | false => {
    const explanation = buildPockyExplanation({
      signals,
      pathname,
      isNight,
      // The shown mood, not the suppressed override: during alarm a poke
      // must explain the alarm, never a reaction that never displayed.
      override: effectiveOverride,
    });
    if (explanation.lines.length === 0) return false;
    const now = Date.now();
    const prev = petReasonSeqRef.current;
    // Same cause inside the gate window: stay silent (Mascot falls
    // back to playful tips) instead of advancing the sequence.
    if (prev && prev.key === explanation.key && now - prev.at < 3000) {
      return null;
    }
    const step =
      !prev || prev.key !== explanation.key || now - prev.at > 15000
        ? 0
        : prev.step + 1;
    petReasonSeqRef.current = { step, at: now, key: explanation.key };
    const lines = explanation.lines;
    // Idle-clear lines are playful-only, so wrap them instead of clamping
    // to the last one forever; reason tiers keep full -> short -> playful
    // and then stay on the final playful line.
    const line =
      explanation.tier === "idle-clear"
        ? lines[step % lines.length]
        : step < lines.length
          ? lines[step]
          : lines[lines.length - 1];
    return line ?? null;
  }, [signals, pathname, isNight, effectiveOverride]);

  // Display an auto bubble now: stamps its per-key cooldown at the moment
  // it actually becomes visible, and auto-clears after 7s.
  const displayBubble = useCallback((pending: PendingBubble) => {
    markBubbleShown(pending.key);
    bubbleRef.current = pending.tip;
    setBubble(pending.tip);
    lastAutoBubbleAtRef.current = Date.now();
    if (bubbleTimerRef.current) clearTimeout(bubbleTimerRef.current);
    bubbleTimerRef.current = setTimeout(() => {
      bubbleRef.current = null;
      setBubble(null);
    }, 7000);
  }, []);

  const clearBubble = useCallback(() => {
    bubbleRef.current = null;
    setBubble(null);
    if (bubbleTimerRef.current) clearTimeout(bubbleTimerRef.current);
  }, []);

  // Single writer for transient mood overrides. `ms === null` keeps the
  // override until something clears it (idle-sleepy, carried). The sequence
  // token makes stale timers no-ops instead of letting them clear a newer
  // override.
  const setTransientOverride = useCallback(
    (
      nextMood: MascotMood,
      ms: number | null,
      source?: PockyOverrideSource,
      opts?: { onExpire?: () => void; force?: boolean }
    ) => {
      const seq = ++overrideSeqRef.current;
      setMoodOverride({
        mood: nextMood,
        pathname: pathnameRef.current,
        source,
        force: opts?.force,
      });
      if (moodTimerRef.current) clearTimeout(moodTimerRef.current);
      moodTimerRef.current =
        ms === null
          ? null
          : setTimeout(() => {
              if (overrideSeqRef.current !== seq) return;
              setMoodOverride(null);
              opts?.onExpire?.();
            }, ms);
    },
    []
  );

  const clearTransientOverride = useCallback(() => {
    overrideSeqRef.current += 1;
    if (moodTimerRef.current) clearTimeout(moodTimerRef.current);
    moodTimerRef.current = null;
    setMoodOverride(null);
  }, []);

  useEffect(
    () => () => {
      if (moodTimerRef.current) clearTimeout(moodTimerRef.current);
      if (bubbleTimerRef.current) clearTimeout(bubbleTimerRef.current);
    },
    []
  );

  useEffect(() => {
    suppressedRef.current = suppressed;
  }, [suppressed]);

  // Restore the durable closeness counters after cleared site data or on a
  // new device. Local-first: the UI already renders local values, this only
  // merges a possibly older/richer DB row in.
  useEffect(() => {
    void pullPockyStats();
  }, []);

  useEffect(() => {
    peekRef.current = activePeekSide;
  }, [activePeekSide]);

  useEffect(() => {
    hasInlineRef.current = hasInline;
  }, [hasInline]);

  useEffect(() => {
    pathnameRef.current = pathname;
    lastPathChangeRef.current = Date.now();
    // The sleepy override is pathname-scoped: let the next idle tick set it
    // again for the new route instead of keeping the stale "already set" flag.
    idleSleepyRef.current = false;
  }, [pathname]);

  useEffect(() => {
    baseMoodRef.current = baseMood;
  }, [baseMood]);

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
      // Peeking Pocky stays put — no wave/sleepy surprises from the edge.
      if (peekRef.current) return;
      const now = Date.now();
      const idleMs = now - lastInteractRef.current;
      // Alarm/worried own the expression: no sleepy takeover, no wave.
      if (PROTECTED_BASE_MOODS.has(baseMoodRef.current)) return;
      if (idleMs > 75000) {
        // Set the sleepy override once per idle stretch: re-setting a new
        // override object every second re-rendered the companion forever.
        if (!idleSleepyRef.current) {
          idleSleepyRef.current = true;
          setTransientOverride("sleepy", null, "idle-sleepy");
        }
        return;
      }
      idleSleepyRef.current = false;
      if (idleMs > 24000 && now - lastWaveRef.current > 24000) {
        lastWaveRef.current = now;
        const useDance = nextWaveIsDanceRef.current;
        nextWaveIsDanceRef.current = !useDance;
        if (!useDance) setHop(true);
        setTransientOverride(useDance ? "dance" : "happy", 3000, "wave");
        // Gesture only: pending greeting/signal bubbles are delivered by
        // the deferral tick below at safe moments (idle included) — the
        // wave itself never invents filler speech.
      }
    }, 1000);
    return () => {
      clearInterval(activity);
    };
  }, [setTransientOverride]);

  // Greeting candidate, computed once at mount and parked as pending.
  // The deferral tick delivers it at the first safe moment; if its
  // cooldown has not expired the greeting slot is simply resolved.
  useEffect(() => {
    const days = getDaysTogether();
    const tz = timeZone;
    const { md, ymd } = pockyYmd(tz);
    // Holiday detection runs before the first-contact / return-visit
    // split so a holiday can greet a brand-new user too. Holiday bubbles
    // stand alone — no days-together suffix. Eid windows are approximate
    // (moon-sighting can shift ±1 day) and intentionally span a few days
    // around the expected dates.
    let holiday: { id: string; en: string } | null = null;
    if (md === "1/1") {
      holiday = {
        id: "Selamat Tahun Baru! Semoga tahun ini penuh hal baik dan momen hangat buat kamu.",
        en: "Happy New Year! Here's to a year of good things and warm moments.",
      };
    } else if (md === "12/24" || md === "12/25" || md === "12/26") {
      holiday = {
        id: "Selamat Natal! Semoga harimu hangat, tenang, dan penuh orang tersayang.",
        en: "Merry Christmas! Wishing you a warm, cozy day with the people you love.",
      };
    } else if (
      ["2026-03-19", "2026-03-20", "2026-03-21", "2026-03-22", "2027-03-09", "2027-03-10", "2027-03-11", "2027-03-12"].includes(ymd)
    ) {
      holiday = {
        id: "Selamat Idulfitri! Mohon maaf lahir dan batin. Semoga hari ini hangat buat kamu dan keluarga.",
        en: "Happy Eid! Warmest wishes to you and your family.",
      };
    } else if (
      ["2026-05-25", "2026-05-26", "2026-05-27", "2026-05-28", "2027-05-15", "2027-05-16", "2027-05-17", "2027-05-18"].includes(ymd)
    ) {
      holiday = {
        id: "Selamat Idul Adha! Semoga berkah dan hangat buat kamu dan keluarga.",
        en: "Happy Eid al-Adha! Warm wishes to you and your family.",
      };
    }
    // Birthday outranks the regular/holiday greeting: it is personal and
    // only comes once a year. Its own per-day key keeps it once per day.
    const isBirthday = isPockyBirthday(birthDate, ymd);
    let pending: PendingBubble;
    if (isBirthday) {
      pending = {
        tip: {
          id: "Selamat ulang tahun! Makasih ya udah nemenin aku sampai hari ini. Semoga harimu hangat dan menyenangkan.",
          en: "Happy birthday! Thanks for having me around all this time. Hope your day is warm and lovely.",
        },
        key: `birthday:${ymd}`,
        mood: "celebrate",
        dayKey: ymd,
      };
    } else if (holiday && days < 2) {
      // First contact on a holiday: greeting first, then the intro —
      // the user should miss neither.
      pending = {
        tip: {
          id: `${holiday.id} Hai, aku Pocky. Aku tinggal di sakumu.`,
          en: `${holiday.en} Hi, I'm Pocky. I live in your pocket.`,
        },
        key: "first-contact",
        mood: "celebrate",
        dayKey: ymd,
      };
    } else if (days >= 2) {
      const hour = pockyHour(tz);
      const bucket = pockyGreetingBucket(hour);
      const greetId =
        holiday?.id ??
        (hour >= 5 && hour < 11
          ? "Selamat pagi!"
          : hour >= 11 && hour < 15
            ? "Selamat siang!"
            : hour >= 15 && hour < 19
              ? "Selamat sore!"
              : "Selamat malam!");
      const greetEn =
        holiday?.en ??
        (hour >= 5 && hour < 11
          ? "Good morning!"
          : hour >= 11 && hour < 19
            ? "Good afternoon!"
            : "Good evening!");
      // Days-together is a milestone note, not an every-greeting suffix:
      // a plain time greeting normally, the day count only on milestone
      // days (7/30/100, and yearly anniversaries).
      const isDayMilestone =
        days === 7 || days === 30 || days === 100 || days % 365 === 0;
      pending = {
        tip: holiday ?? {
          id: isDayMilestone
            ? `${greetId} Kita udah bareng ${days} hari.`
            : greetId,
          en: isDayMilestone
            ? `${greetEn} We've been together ${days} days.`
            : greetEn,
        },
        // Per-bucket-per-day key: the old shared "return-visit" key meant a
        // morning greeting blocked the night one for the whole level
        // cooldown (3 days on santai). Now each time bucket greets once
        // per day; repeat opens in the same bucket/day stay silent.
        key: holiday
          ? `return-visit:holiday:${ymd}`
          : `return-visit:${bucket}:${ymd}`,
        mood: holiday ? "celebrate" : undefined,
        // A parked greeting must not be delivered hours later with the
        // wrong time-of-day text: validate both parts at delivery.
        dayKey: ymd,
        ...(holiday ? {} : { bucket }),
      };
    } else {
      pending = {
        tip: { id: "Hai, aku Pocky. Aku tinggal di sakumu.", en: "Hi, I'm Pocky. I live in your pocket." },
        key: "first-contact",
      };
    }
    if (canShowBubble(pending.key)) {
      pendingGreetingRef.current = pending;
    } else {
      greetingResolvedRef.current = true;
    }
  }, [timeZone, birthDate]);

  // Signal snapshot: drives both the persistent signal mood and the rare
  // bubble. Fetched once at mount (not per route), refreshed right before
  // bubble delivery, and throttled on mutation breakpoints (pocky:react)
  // so resolved conditions never speak or show stale. Unlike the bubble,
  // the mood snapshot keeps refreshing after a bubble was delivered.
  // Counts/percentages only — never amounts.
  const refreshSignals = useCallback(
    (mode: "mount" | "react" | "delivery" = "mount"): Promise<void> => {
      if (signalFetchInFlightRef.current) return Promise.resolve();
      const now = Date.now();
      if (mode === "react" && now - lastSignalFetchAtRef.current < 5000) {
        return Promise.resolve();
      }
      signalFetchInFlightRef.current = true;
      lastSignalFetchAtRef.current = now;
      return getPockySignals()
        .then((sig) => {
          setSignals(sig);
          if (!signalDeliveredRef.current) {
            pendingSignalRef.current = pickSignalBubble(sig);
          }
        })
        .catch(() => {
          // keep any existing snapshot / pending candidate
        })
        .finally(() => {
          signalFetchInFlightRef.current = false;
        });
    },
    [],
  );

  useEffect(() => {
    void refreshSignals("mount");
  }, [refreshSignals]);

  // Bounded-deferral delivery tick: pending bubbles are shown only at a
  // safe settled moment (no typing/keyboard/sensitive route/inline
  // mascot, route settled, scroll settled, no bubble currently up).
  // The greeting goes first; the signal follows at the next breakpoint
  // (a pocky:react action after the greeting) or after a 10s gap.
  // Cooldowns stamp inside displayBubble — only on actual display — so
  // a pending bubble that never finds a safe moment costs nothing and
  // is simply re-evaluated next session.
  useEffect(() => {
    const tick = async () => {
      if (bubbleRef.current) return;
      if (suppressedRef.current || hasInlineRef.current || peekRef.current) return;
      const now = Date.now();
      if (now - lastPathChangeRef.current < 1500) return;
      if (lastScrollAtRef.current && now - lastScrollAtRef.current < 1200) return;

      const greeting = pendingGreetingRef.current;
      if (greeting) {
        // Parked greetings age: the day or the time-of-day bucket may have
        // rolled over while it waited. Drop it instead of showing the wrong
        // "good morning" at night (the next mount composes a fresh one).
        const { ymd } = pockyYmd(timeZone);
        const bucket = pockyGreetingBucket(pockyHour(timeZone));
        if (
          (greeting.dayKey !== undefined && greeting.dayKey !== ymd) ||
          (greeting.bucket !== undefined && greeting.bucket !== bucket)
        ) {
          pendingGreetingRef.current = null;
          greetingResolvedRef.current = true;
          return;
        }
        if (!canShowBubble(greeting.key)) {
          pendingGreetingRef.current = null;
          greetingResolvedRef.current = true;
          return;
        }
        pendingGreetingRef.current = null;
        greetingResolvedRef.current = true;
        greetingDeliveredRef.current = true;
        displayBubble(greeting);
        // Birthday/holiday greetings celebrate; signal moods keep the face.
        if (greeting.mood && !PROTECTED_BASE_MOODS.has(baseMoodRef.current)) {
          setTransientOverride(greeting.mood, 3200, "wave");
        }
        return;
      }

      if (!pendingSignalRef.current || !greetingResolvedRef.current) return;
      const gapOk = now - lastAutoBubbleAtRef.current >= 10000;
      if (!gapOk && !breakpointAfterGreetingRef.current) return;
      if (signalFetchInFlightRef.current) return;

      await refreshSignals("delivery");
      const candidate = pendingSignalRef.current;
      if (!candidate) return;
      if (!canShowBubble(candidate.key)) {
        pendingSignalRef.current = null;
        return;
      }
      // Safety may have changed while refreshing — defer to a later tick.
      if (
        bubbleRef.current ||
        suppressedRef.current ||
        hasInlineRef.current ||
        Date.now() - lastPathChangeRef.current < 1500
      ) {
        return;
      }
      pendingSignalRef.current = null;
      signalDeliveredRef.current = true;
      displayBubble(candidate);
      if (candidate.mood) {
        // The bubble text always shows; the mood itself is suppressed by
        // the base-mood guard while a signal mood owns the face.
        setTransientOverride(candidate.mood, 3000, "signal");
      }
    };
    const interval = setInterval(() => {
      void tick();
    }, 1000);
    return () => clearInterval(interval);
  }, [displayBubble, refreshSignals, setTransientOverride, timeZone]);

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

  // Crossing the md breakpoint (sidebar appears/disappears) or resizing
  // can leave a free position under the sidebar — re-clamp it visible.
  useEffect(() => {
    const onResize = () => {
      setPos((current) => {
        if (!current) return current;
        const w =
          window.innerWidth >= 768
            ? POCKY_SIZE_DIMS[pockySize].md
            : POCKY_SIZE_DIMS[pockySize].base;
        const h = Math.round(w * 1.075);
        return clampPos(current.x, current.y, w, h);
      });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [pockySize]);

  // fast scroll -> shrink toward the edge
  useEffect(() => {
    let restore: ReturnType<typeof setTimeout> | null = null;
    const onScroll = () => {
      if (peekRef.current) return;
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
      // While peeking, reactions only refresh the signal snapshot — the
      // peek pose owns the expression until the user pulls Pocky back.
      if (peekRef.current) {
        if (greetingDeliveredRef.current) breakpointAfterGreetingRef.current = true;
        void refreshSignals("react");
        return;
      }
      // A protected signal mood keeps the expression; the reaction still
      // gets its Mascot-side pet segment and the snapshot is refreshed.
      if (!PROTECTED_BASE_MOODS.has(baseMoodRef.current)) {
        setTransientOverride(m, 2600, "react");
      }
      // A completed action is a breakpoint: it can release a pending
      // signal right after the greeting, and the snapshot is re-evaluated
      // (throttled) so resolved conditions never speak or show stale.
      if (greetingDeliveredRef.current) breakpointAfterGreetingRef.current = true;
      void refreshSignals("react");
    };
    window.addEventListener("pocky:react", onReact);
    return () => window.removeEventListener("pocky:react", onReact);
  }, [refreshSignals, setTransientOverride]);

  if (!mounted || suppressed || hasInline) return null;

  const freePos = pos !== null;
  // Adaptive bubble placement: centered over the mascot whenever the
  // 176px bubble fits on screen, otherwise hugging the nearer edge so
  // it never clips. (Mascot width mirrors the w-16 md:w-20 classes.)
  const vw = typeof window !== "undefined" ? window.innerWidth : 0;
  const mascotW = vw >= 768 ? POCKY_SIZE_DIMS[pockySize].md : POCKY_SIZE_DIMS[pockySize].base;
  const centerX = freePos
    ? pos.x + mascotW / 2
    : vw - (vw >= 768 ? 24 : 12) - mascotW / 2;
  const bubbleMode: "center" | "start" | "end" =
    vw > 0 && centerX - 96 >= pockyLeftBound(vw) && centerX + 96 <= vw - 8
      ? "center"
      : freePos && pos.x <= vw / 2
        ? "start"
        : "end";
  // Peek slide: push the (edge-clamped) mascot mostly off-screen so only
  // getPeekVisibleWidth() of it shows — the part against the screen edge
  // reads as hidden behind the wall, the slice as Pocky peeking in.
  const peekVisibleW = getPeekVisibleWidth(mascotW);
  const peekEdgeInset = freePos ? 8 : vw >= 768 ? 24 : 12;
  const peekOffsetPx = !activePeekSide
    ? 0
    : (activePeekSide === "right" ? 1 : -1) * (mascotW + peekEdgeInset - peekVisibleW);
  // Tap (or keyboard-activate) the peeking slice: slide back fully visible
  // at the same spot with a welcome hop. Not a pet — no squish/count.
  const restorePeek = () => {
    setMirrorRestore(activePeekSide === "left");
    // Defer the external-store clear until after this handler's batch
    // commits: dispatching pocky:peek-change synchronously here would
    // flush an intermediate render where peek is already gone (happy,
    // unmirrored) before mirrorRestore lands — a visible wrong-way
    // flash. With the defer, happy+mirror commit together next frame.
    queueMicrotask(() => setPeekSide(null));
    setHop(true);
    // Restoring from peek is direct manipulation: the welcome hop wins even
    // over a signal mood (the alarm returns right after).
    setTransientOverride("happy", 1800, "react", {
      onExpire: () => setMirrorRestore(false),
      force: true,
    });
    try {
      navigator.vibrate?.(8);
    } catch {
      /* ignore */
    }
  };
  const dockTransform =
    [
      !freePos && !entered ? "translateX(115%)" : null,
      shrunk && !activePeekSide
        ? freePos
          ? "scale(0.8)"
          : "translateX(38%) scale(0.75)"
        : null,
      activePeekSide ? `translateX(${peekOffsetPx}px)` : null,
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
      tabIndex={activePeekSide ? 0 : undefined}
      role={activePeekSide ? "button" : undefined}
      aria-label={
        activePeekSide
          ? isId
            ? "Pocky lagi ngintip — tekan untuk menampilkan lagi"
            : "Pocky is peeking — press to show again"
          : undefined
      }
      onKeyDown={(e) => {
        if (activePeekSide && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          restorePeek();
        }
      }}
      onPointerDownCapture={(e) => {
        const tip = bubbleRef.current;
        if (!tip) return;
        // The dismiss control handles its own click (and is the only path
        // that records a dismissal), so leave this pointerdown alone.
        if (
          bubbleDismissRef.current !== null &&
          e.target instanceof Node &&
          bubbleDismissRef.current.contains(e.target)
        ) {
          return;
        }
        const tappedBubble =
          bubbleElRef.current !== null &&
          e.target instanceof Node &&
          bubbleElRef.current.contains(e.target);
        // A bubble tap opens chat with its context; a tap anywhere else only
        // hides it. Neither is a dismissal: petting the mascot, tapping the
        // chat pill or acting on a bubble must not double the santai cooldown.
        clearBubble();
        if (tappedBubble && tip.ask && onOpenChat) {
          onOpenChat({
            initialPrompt: bubbleAskQuestion(tip.ask),
            pageContext: { path: pathname, label: bubbleAskLabel(tip.ask) },
          });
        }
      }}
      onPointerDown={(e) => {
        lastInteractRef.current = Date.now();
        lastWaveRef.current = Date.now();
        clearTransientOverride();
        gestureIntentRef.current = "undecided";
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
          wasPeeked: activePeekSide !== null,
          peekSideAtDown: activePeekSide,
          peekOffset: peekOffsetPx,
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
        const shouldDrag = drag.wasPeeked
          ? Math.hypot(dx, dy) > 14
          : gestureIntentRef.current === "drag" ||
            Math.hypot(dx, dy) > pockyDragThreshold(drag.w);
        if (!drag.moved && shouldDrag) {
          drag.moved = true;
          if (drag.wasPeeked) {
            // Dragging the slice out: drop the peek slide now and rebase
            // the origin to the untransformed edge position so the
            // mascot follows the pointer without jumping.
            drag.origX -= drag.peekOffset;
            drag.wasPeeked = false;
            setPeekSide(null);
          }
          setTransientOverride("carried", null);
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
        gestureIntentRef.current = "undecided";
        if (!drag || drag.pointerId !== e.pointerId) return;
        if (!drag.moved) {
          // Tap on the peeking slice = come back out (slides via the
          // outer transition-transform), not a poke.
          if (drag.wasPeeked) restorePeek();
          return;
        }
        {
          // Peek only when the drag actually reaches the boundary it was
          // heading for: release flush against the left/right edge
          // (within 2px of the clamp) with net movement toward that
          // edge. Releasing merely near an edge — or dragging along it —
          // stays a normal free position. A drag that started from the
          // peeking slice may re-peek on the same side without net dx.
          const clamped = clampPos(
            drag.origX + (e.clientX - drag.startX),
            drag.origY + (e.clientY - drag.startY),
            drag.w,
            drag.h
          );
          const netDx = e.clientX - drag.startX;
          const flushLeft = clamped.x <= pockyLeftBound(window.innerWidth) + 2;
          const flushRight = clamped.x >= window.innerWidth - drag.w - 8 - 2;
          const enterPeekSide: PockyPeekSide | null =
            flushRight && (netDx > 16 || drag.peekSideAtDown === "right")
              ? "right"
              : flushLeft && (netDx < -16 || drag.peekSideAtDown === "left")
                ? "left"
                : null;
          if (enterPeekSide) {
            clearBubble();
            setMirrorRestore(false);
            clearTransientOverride();
            try {
              navigator.vibrate?.([8, 24, 8]);
            } catch {
              /* ignore */
            }
            setPeekSide(enterPeekSide);
          } else {
            // Landing squish: being put down squishes once (pet segment
            // as a one-shot reaction), then back to the route mood.
            setTransientOverride("pet", 1400);
            try {
              navigator.vibrate?.([8, 24, 8]);
            } catch {
              /* ignore */
            }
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
          clearTransientOverride();
        }
        gestureIntentRef.current = "undecided";
        dragRef.current = null;
      }}
      onDoubleClick={() => {
        setPos(null);
        setPeekSide(null);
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
            ref={bubbleElRef}
            className={cn(
              "absolute bottom-full z-10 mb-1 w-44",
              bubbleMode === "center"
                ? "left-1/2 -translate-x-1/2"
                : bubbleMode === "end"
                  ? "right-0 translate-x-[12%]"
                  : "left-0 -translate-x-[12%]"
            )}
          >
            <div className="glass-strong relative rounded-2xl px-3 py-2 text-center text-[11px] font-bold leading-snug text-foreground shadow-lg">
              <button
                ref={bubbleDismissRef}
                type="button"
                aria-label={t.pocky.dismissBubble}
                title={t.pocky.dismissBubble}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  recordDismiss();
                  clearBubble();
                }}
                className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-border bg-surface text-foreground-muted shadow-sm transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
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

        {/* Mirror lives on this transition-free wrapper, not on Mascot's
            root: the root carries transition-transform while interactive,
            which would animate a mirror toggle through scaleX(0) (a
            visible wrong-way squash) whenever peek/restore flips it. */}
        <div
          style={
            activePeekSide === "left" || mirrorRestore
              ? { transform: "scaleX(-1)" }
              : undefined
          }
        >
          <Mascot
            mood={mood}
            onGestureIntent={handleGestureIntent}
            petTipProvider={getPetReasonTip}
            showTip={false}
            bubbleAlign={bubbleMode}
            interactive={!activePeekSide}
            className={SIZE_CLASSES[pockySize]}
          />
        </div>

        {/* Chat entry: a small labelled speech pill. Pointer-down is
            swallowed so the drag/tap/pet gestures on the mascot itself stay
            untouched. */}
        {onOpenChat && !activePeekSide && (
          <button
            type="button"
            aria-label={t.pocky.openChat}
            title={t.pocky.openChat}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onOpenChat();
            }}
            className="absolute -right-3 -top-4 z-10 flex h-8 w-8 items-center justify-center rounded-full transition-transform hover:scale-105"
          >
            {/* Custom chat icon asset (FigCraft SVG); next/image refuses
                SVG without dangerouslyAllowSVG. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/mascot/pocky-chat-icon.svg"
              alt=""
              aria-hidden="true"
              className="h-8 w-8 object-contain"
            />
          </button>
        )}
      </div>
    </div>
  );
}
