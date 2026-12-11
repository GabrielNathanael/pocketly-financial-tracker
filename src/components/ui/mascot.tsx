"use client";

import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import lottie, { type AnimationItem } from "lottie-web";
import { useLanguage } from "@/lib/i18n/language-context";
import { recordPet } from "@/lib/pocky/presence";

export type MascotMood =
  | "happy"
  | "idle"
  | "surprised"
  | "worried"
  | "proud"
  | "celebrate"
  | "sleepy"
  | "search"
  | "shrug"
  | "alarm"
  | "pet"
  | "carried"
  | "trophy"
  | "peek";

/** Timeline order in the EffectCraft comp (30fps, 90 frames per mood, pet = 36, peek = 90). */
const SEGMENTS: Record<MascotMood, [number, number]> = {
  happy: [0, 90],
  idle: [90, 180],
  surprised: [180, 270],
  worried: [270, 360],
  proud: [360, 450],
  celebrate: [450, 540],
  sleepy: [540, 630],
  search: [630, 720],
  shrug: [720, 810],
  alarm: [810, 900],
  pet: [900, 936],
  carried: [936, 1026],
  trophy: [1026, 1116],
  peek: [1116, 1206],
};

const MOOD_CYCLE: MascotMood[] = [
  "happy",
  "idle",
  "surprised",
  "worried",
  "proud",
  "celebrate",
  "trophy",
  "sleepy",
  "search",
  "shrug",
  "alarm",
];

type Tip = { id: string; en: string };

const MOOD_TIPS: Record<MascotMood, Tip> = {
  happy: { id: "Hai! Aku Pocky, teman sakumu.", en: "Hi! I'm Pocky, your pocket buddy." },
  idle: { id: "Santai. Aku temenin di sini.", en: "Easy does it. I'm right here." },
  surprised: { id: "Eh? Ada yang kosong nih.", en: "Huh? Something's missing here." },
  worried: { id: "Pelan-pelan ya, cek lagi angkanya.", en: "Easy now, let's recheck those numbers." },
  proud: { id: "Beres semua hari ini. Bangga deh.", en: "All sorted for today. So proud." },
  celebrate: { id: "Beres! Keren banget!", en: "All done! Amazing!" },
  sleepy: { id: "Istirahat dulu ya. Besok kita lanjut lagi.", en: "Rest a bit. We'll continue tomorrow." },
  search: { id: "Nggak ketemu nih. Coba kata lain?", en: "Not found. Try another keyword?" },
  shrug: { id: "Kosong melompong. Pelan-pelan saja.", en: "Totally empty. No rush at all." },
  alarm: { id: "Ada yang jatuh tempo. Cek satu-satu ya.", en: "Something's due. Let's check them one by one." },
  pet: { id: "Hehe, geli!", en: "Hehe, that tickles!" },
  carried: { id: "Hei, pelan-pelan dong...", en: "Hey, easy there..." },
  trophy: { id: "Piala buat kamu! Kerja bagus!", en: "A trophy for you! Great work!" },
  peek: { id: "Ngintip dulu ya...", en: "Peeking for a bit..." },
};

const PET_TIPS: Tip[] = [
  { id: "Hehe, geli!", en: "Hehe, that tickles!" },
  { id: "Lagi dong.", en: "Again please." },
  { id: "Pocky suka dielus.", en: "Pocky loves pets." },
  { id: "Ehehe... cukup? Jangan, lanjut aja!", en: "Ehehe... enough? Nope, keep going!" },
  { id: "Sini-sini, terusin.", en: "Come here, keep going." },
  { id: "Hihihi, merinding.", en: "Hehe, goosebumps." },
  { id: "Pocky se-saku sama kamu.", en: "Pocky shares your pocket." },
  { id: "Pelan-pelan ya... bohong, lanjut!", en: "Gently now... just kidding, keep going!" },
];

/** Stroke-direction tip pools: downward strokes read as headpats,
 * upward strokes as tickles (chosen per retrigger by dy sign). */
const HEADPAT_TIPS: Tip[] = [
  { id: "Hehe, kepala dielus.", en: "Hehe, headpat zone." },
  { id: "Pelan-pelan ya.", en: "Easy there." },
  { id: "Hmm... nyaman di kepala.", en: "Hmm... cozy head." },
];
const TICKLE_TIPS: Tip[] = [
  { id: "Hihihi, geli!", en: "Hehe, tickles!" },
  { id: "Ehehe... geli!", en: "Ehehe... ticklish!" },
  { id: "Tangan nakal ya!", en: "Sneaky hands!" },
];

/** Cumulative-pet milestones get their own line instead of the rotation.
 * The count stays internal — the lines never announce how many pets it took. */
const PET_MILESTONES: Record<number, Tip> = {
  10: { id: "Kita resmi sahabatan ya.", en: "We're officially buddies now." },
  25: { id: "Pocky meleleh nih...", en: "Pocky is melting..." },
  50: { id: "Kamu favoritnya Pocky deh.", en: "You're Pocky's favorite." },
  100: { id: "Pocky nggak mau pergi dari sakumu.", en: "Pocky never wants to leave your pocket." },
};

interface MascotProps {
  /** Controlled mood. Omit for free-running (click cycles moods). */
  mood?: MascotMood;
  onMoodChange?: (mood: MascotMood) => void;
  /** Speech-bubble text. Defaults to the (language-aware) tip for the active mood. */
  tip?: string;
  showTip?: boolean;
  /** Bubble horizontal alignment so edge-docked mascots never clip off-screen. */
  bubbleAlign?: "center" | "start" | "end";
  interactive?: boolean;
  /**
   * When true (floating companion), dragging switches to the `carried`
   * pose. Inline mascots leave this false: stroking them is petting,
   * and a stretched "carried" pose in-place reads as a bug.
   */
  carriedOnDrag?: boolean;
  /**
   * Floating companion only: supplies the spoken line for a pet (why the
   * current expression is showing) instead of the playful pet rotation.
   * Milestone and 3-tap-burst interruptions still outrank it. Inline
   * mascots omit this and keep the playful rotation.
   */
  petTipProvider?: () => Tip | null;
  className?: string;
}

/**
 * Pocky — Pocketly's ghost mascot, animated in EffectCraft and
 * exported as Lottie (/mascot/pocky-ghost.json, 14 segments).
 * This component only plays the active mood's segment (looping
 * inside it), plays the one-shot `pet` squish segment on
 * pointer down / drag, cycles moods on click, and renders the
 * language-aware speech bubble. Reduced-motion users get a
 * static frame instead of playback.
 */
export function Mascot({
  mood,
  onMoodChange,
  tip,
  showTip = true,
  bubbleAlign = "center",
  interactive = true,
  carriedOnDrag = false,
  petTipProvider,
  className,
}: MascotProps) {
  const { language } = useLanguage();
  const [internalMood, setInternalMood] = useState<MascotMood>("happy");
  const [petTip, setPetTip] = useState<Tip | null>(null);

  const hostRef = useRef<HTMLDivElement>(null);
  const animRef = useRef<AnimationItem | null>(null);
  const readyRef = useRef(false);
  const reducedMotionRef = useRef(false);
  const segmentRef = useRef<[number, number]>(SEGMENTS.happy);
  const moodRef = useRef<MascotMood>("happy");
  const prevMoodRef = useRef<MascotMood>("happy");
  const petPlayingRef = useRef(false);
  const dragCarriedRef = useRef(false);
  const lastDragEndRef = useRef(0);
  const tapTimesRef = useRef<number[]>([]);
  const burstCooldownUntilRef = useRef(0);
  const milestoneLockUntilRef = useRef(0);
  const milestoneLockTipRef = useRef<Tip | null>(null);
  const petPointerIdRef = useRef<number | null>(null);
  const lastPetAtRef = useRef(0);
  const [pressed, setPressed] = useState(false);
  const lastPetPointRef = useRef<{ x: number; y: number } | null>(null);
  const [boop, setBoop] = useState(false);
  const boopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef<{ x: number; y: number; at: number } | null>(null);
  const [holdSquish, setHoldSquish] = useState(false);
  const downPointRef = useRef<{ x: number; y: number } | null>(null);
  const holdingRef = useRef(false);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
      if (boopTimerRef.current) clearTimeout(boopTimerRef.current);
    },
    []
  );

  const doBoop = () => {
    setPetTip({ id: "Boop.", en: "Boop." });
    setBoop(true);
    if (boopTimerRef.current) clearTimeout(boopTimerRef.current);
    boopTimerRef.current = setTimeout(() => setBoop(false), 150);
    try {
      navigator.vibrate?.(6);
    } catch {
      /* ignore */
    }
    lastPetAtRef.current = Date.now();
  };

  const cancelHold = useCallback(() => {
    holdingRef.current = false;
    downPointRef.current = null;
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    setHoldSquish(false);
  }, []);

  const startHoldWatch = (x: number, y: number) => {
    downPointRef.current = { x, y };
    holdingRef.current = true;
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    holdTimerRef.current = setTimeout(() => {
      if (!holdingRef.current || dragCarriedRef.current) return;
      setHoldSquish(true);
      // A provider-supplied reason line already spoke at pointer-down;
      // the cozy hold line would only talk over it.
      if (!petTipProvider) setPetTip({ id: "Hmm... nyaman.", en: "Hmm... cozy." });
      if (readyRef.current && animRef.current && !reducedMotionRef.current) {
        petPlayingRef.current = true;
        segmentRef.current = SEGMENTS.pet;
        animRef.current.playSegments(SEGMENTS.pet, true);
      }
    }, 900);
  };

  const activeMood = mood ?? internalMood;
  const activeTip: Tip = petTip ?? MOOD_TIPS[activeMood];
  const tipText = tip ?? (language === "id" ? activeTip.id : activeTip.en);
  const effectiveShowTip = showTip;

  const playSegment = useCallback((range: [number, number]) => {
    segmentRef.current = range;
    const anim = animRef.current;
    if (!anim || !readyRef.current) return;
    if (reducedMotionRef.current) {
      anim.goToAndStop(Math.floor((range[0] + range[1]) / 2), true);
    } else {
      anim.playSegments(range, true);
    }
  }, []);

  useEffect(() => {
    if (!hostRef.current) return;
    reducedMotionRef.current = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    const anim = lottie.loadAnimation({
      container: hostRef.current,
      path: "/mascot/pocky-ghost.json",
      renderer: "svg",
      loop: false,
      autoplay: true,
    });
    animRef.current = anim;

    const onComplete = () => {
      // While carried (drag in progress), `carried` always re-loops —
      // interrupting pet/alarm segments can fire late `complete` events
      // that must not resurrect the mood segment mid-drag.
      if (dragCarriedRef.current) {
        playSegment(SEGMENTS.carried);
      } else if (petPlayingRef.current) {
        petPlayingRef.current = false;
        milestoneLockUntilRef.current = 0;
        setPetTip(null);
        playSegment(SEGMENTS[moodRef.current]);
      } else {
        playSegment(segmentRef.current);
      }
    };
    anim.addEventListener("complete", onComplete);
    anim.addEventListener("DOMLoaded", () => {
      readyRef.current = true;
      playSegment(segmentRef.current);
    });

    return () => {
      anim.removeEventListener("complete", onComplete);
      anim.destroy();
      animRef.current = null;
      readyRef.current = false;
    };
  }, [playSegment]);

  useEffect(() => {
    moodRef.current = activeMood;
    // Leaving peek (companion tap restores Pocky): stamp the pet clock so
    // the click event that follows that tap is swallowed by cycleMood's
    // recent-pet guard instead of cycling the fresh happy mood to idle
    // (notably on touch devices, where the synthetic click lands right
    // after the restore re-enables interactivity).
    if (prevMoodRef.current === "peek" && activeMood !== "peek") {
      lastPetAtRef.current = Date.now();
    }
    prevMoodRef.current = activeMood;
    // `carried` is an explicit drag signal from the companion — it always
    // wins over a playing pet. Other mood changes wait for the pet to end
    // so a quick tap doesn't clobber the reaction mid-squish.
    if (activeMood === "carried") {
      dragCarriedRef.current = true;
      if (petPlayingRef.current) {
        petPlayingRef.current = false;
        setPetTip(null);
      }
      // The window-level cancel may already have started `carried` on
      // this very event — don't restart it (visible jump).
      if (segmentRef.current !== SEGMENTS.carried) playSegment(SEGMENTS.carried);
      return;
    }
    // Landing squish: the companion drops with mood "pet" — reuse the
    // pet segment as a one-shot reaction and clear any carried state.
    if (activeMood === "pet") {
      dragCarriedRef.current = false;
      if (!petPlayingRef.current) playSegment(SEGMENTS.pet);
      return;
    }
    // Internal drag in progress on an uncontrolled/inline mascot: the
    // release handler resumes the mood. Don't fight it from here.
    if (dragCarriedRef.current) return;
    if (petPlayingRef.current) return;
    playSegment(SEGMENTS[activeMood]);
  }, [activeMood, playSegment]);

  // Window-level safety net: when an ancestor captures the pointer (the
  // floating companion does, for free-dragging), pointermove/up never
  // reach this component's own handlers. Listen at window instead so
  // drag travel still cancels the pet and releasing always un-presses.
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (
        holdingRef.current &&
        downPointRef.current &&
        Math.hypot(e.clientX - downPointRef.current.x, e.clientY - downPointRef.current.y) > 10
      ) {
        cancelHold();
      }
      if (!petPlayingRef.current) return;
      // Inline mascots (carriedOnDrag=false) stroke-pet instead: travel
      // never cancels their squish into a carried pose.
      if (!carriedOnDrag) return;
      if (petPointerIdRef.current !== null && e.pointerId !== petPointerIdRef.current) return;
      if ((e.buttons & 1) !== 1) return;
      const p = lastPetPointRef.current;
      if (!p) return;
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 14) {
        petPlayingRef.current = false;
        setPetTip(null);
        // Drag intent: play `carried` directly instead of the (possibly
        // stale) mood segment — the mood effect usually lags one event
        // behind, and replaying the old mood here won the race against
        // `carried` on continuous drags (e.g. alarm on Due Center).
        dragCarriedRef.current = true;
        playSegment(SEGMENTS.carried);
      }
    };
    const onUp = () => {
      cancelHold();
      setPressed(false);
      if (dragCarriedRef.current) {
        dragCarriedRef.current = false;
        lastDragEndRef.current = Date.now();
        if (!petPlayingRef.current) playSegment(SEGMENTS[moodRef.current]);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [playSegment, carriedOnDrag, cancelHold]);

  const triggerPet = (
    x?: number,
    y?: number,
    pointerId?: number,
    tipKind?: "down" | "up"
  ) => {
    if (!interactive) return;
    // Peeking Pocky is pulled back by tapping its slice (handled by the
    // companion) — a peek tap must not also squish/cycle like a pet.
    if (activeMood === "peek") return;
    // Never start a pet while being carried — drag pose owns playback.
    if (dragCarriedRef.current) return;
    // Re-tapping mid-pet restarts the squish/hearts instead of being
    // swallowed — petting feels responsive. Every tap/stroke counts as
    // a pet (spam-clicking reaches milestones instead of stalling).
    const alreadyPetting = petPlayingRef.current;
    petPlayingRef.current = true;
    if (pointerId !== undefined) petPointerIdRef.current = pointerId;
    try {
      navigator.vibrate?.(12);
    } catch {
      /* ignore */
    }
    lastPetAtRef.current = Date.now();
    if (x !== undefined && y !== undefined) {
      lastPetPointRef.current = { x, y };
    }
    const count = recordPet();
    const milestoneTip = PET_MILESTONES[count] ?? null;
    const now = Date.now();
    tapTimesRef.current = [...tapTimesRef.current.filter((t) => now - t < 1600), now];
    const rotatingTip =
      count >= 10 ? PET_TIPS[(count - 1) % PET_TIPS.length] : PET_TIPS[0];
    const directionalTip =
      tipKind === "down"
        ? HEADPAT_TIPS[(count - 1) % HEADPAT_TIPS.length]
        : tipKind === "up"
          ? TICKLE_TIPS[(count - 1) % TICKLE_TIPS.length]
          : null;

    // Milestone (10/25/50/100 pets): unmissable — celebrate segment +
    // tip locked for 3s so spam taps right after can't bury it under
    // the burst text. Reduced-motion just shows the locked tip.
    if (milestoneTip) {
      milestoneLockUntilRef.current = now + 3000;
      milestoneLockTipRef.current = milestoneTip;
      tapTimesRef.current = [];
      setPetTip(milestoneTip);
      segmentRef.current = SEGMENTS.celebrate;
      if (reducedMotionRef.current) {
        petPlayingRef.current = false;
      } else if (readyRef.current && animRef.current) {
        animRef.current.playSegments(SEGMENTS.celebrate, true);
      }
      setTimeout(() => {
        setPetTip((prev) => (prev === milestoneTip ? null : prev));
      }, 3200);
      return;
    }
    const milestoneLocked = now < milestoneLockUntilRef.current;

    // Three quick taps earn a celebration burst — but at most once per
    // 4s, and never over a locked milestone tip. (Before, every 3rd
    // spam tap re-burst and its text stuck for the whole spam run.)
    if (
      tapTimesRef.current.length >= 3 &&
      !reducedMotionRef.current &&
      !milestoneLocked &&
      now >= burstCooldownUntilRef.current
    ) {
      tapTimesRef.current = [];
      burstCooldownUntilRef.current = now + 4000;
      try {
        navigator.vibrate?.([15, 30, 15]);
      } catch {
        /* ignore */
      }
      setPetTip({ id: "Saku Pocky sampai goyang nih.", en: "You're rattling Pocky's whole pocket." });
      segmentRef.current = SEGMENTS.celebrate;
      if (readyRef.current && animRef.current) {
        animRef.current.playSegments(SEGMENTS.celebrate, true);
      }
      return;
    }
    // Companion reason lines (petTipProvider) outrank the playful rotation
    // but never a locked milestone tip; milestone/burst pets returned above
    // without advancing the provider sequence.
    const providerTip = !milestoneLocked ? (petTipProvider?.() ?? null) : null;
    if (alreadyPetting) {
      segmentRef.current = SEGMENTS.pet;
      // Rotate the tip on every restart tap; a locked milestone tip
      // outranks rotation until it expires or the pet completes.
      if (!milestoneLocked) setPetTip(providerTip ?? directionalTip ?? rotatingTip);
      if (readyRef.current && animRef.current && !reducedMotionRef.current) {
        animRef.current.playSegments(SEGMENTS.pet, true);
      }
      return;
    }
    // Below 10 pets Pocky always uses the default pet tip, from 10 on
    // the pet tips rotate (counted above, on every tap/stroke).
    setPetTip(
      milestoneLocked && milestoneLockTipRef.current
        ? milestoneLockTipRef.current
        : (providerTip ?? directionalTip ?? rotatingTip)
    );
    segmentRef.current = SEGMENTS.pet;
    if (readyRef.current && animRef.current) {
      if (reducedMotionRef.current) {
        animRef.current.goToAndStop(918, true);
        petPlayingRef.current = false;
        if (!milestoneLocked) setPetTip(null);
      } else {
        animRef.current.playSegments(SEGMENTS.pet, true);
      }
    }
  };

  const cycleMood = () => {
    if (!interactive) return;
    if (activeMood === "peek") return;
    // A tap that just petted shouldn't also cycle the mood on release,
    // and neither should the click that follows a drag.
    if (Date.now() - lastPetAtRef.current < 700) return;
    if (Date.now() - lastDragEndRef.current < 300) return;
    const current = moodRef.current === "pet" ? "happy" : moodRef.current;
    const idx = MOOD_CYCLE.indexOf(current);
    const next = MOOD_CYCLE[(idx + 1) % MOOD_CYCLE.length];
    if (!mood) setInternalMood(next);
    onMoodChange?.(next);
  };

  return (
    <div
      className={`relative inline-block touch-none select-none ${
        interactive ? "cursor-pointer transition-transform duration-150 hover:scale-[1.05]" : ""
      } ${className ?? ""}`}
      onPointerDown={(e) => {
        if (interactive) {
          setPressed(true);
          startHoldWatch(e.clientX, e.clientY);
          const nowTap = Date.now();
          const lt = lastTapRef.current;
          const isBoop =
            !!lt &&
            nowTap - lt.at < 280 &&
            Math.hypot(e.clientX - lt.x, e.clientY - lt.y) < 28;
          lastTapRef.current = { x: e.clientX, y: e.clientY, at: nowTap };
          if (isBoop && !dragCarriedRef.current) {
            doBoop();
            return;
          }
          triggerPet(e.clientX, e.clientY, e.pointerId);
        }
      }}
      onPointerUp={() => {
        cancelHold();
        setPressed(false);
      }}
      onPointerLeave={() => {
        cancelHold();
        setPressed(false);
      }}
      onPointerCancel={() => {
        cancelHold();
        setPressed(false);
      }}
      onPointerMove={(e) => {
        if (!interactive) return;
        if (
          holdingRef.current &&
          downPointRef.current &&
          Math.hypot(e.clientX - downPointRef.current.x, e.clientY - downPointRef.current.y) > 10
        ) {
          cancelHold();
        }
        // Drag intent wins over pet ONLY in carried mode (companion):
        // past ~14px of travel, cancel the squish and jump straight to
        // `carried` (same rule as the window-level cancel — never
        // replay the stale mood segment). Inline mascots instead treat
        // travel as stroking: fall through and re-pet below.
        if (petPlayingRef.current && carriedOnDrag) {
          const p = lastPetPointRef.current;
          if (
            p &&
            e.buttons === 1 &&
            Math.hypot(e.clientX - p.x, e.clientY - p.y) > 14
          ) {
            petPlayingRef.current = false;
            setPetTip(null);
            dragCarriedRef.current = true;
            playSegment(SEGMENTS.carried);
          }
          return;
        }
        // Already being carried: stroke-retriggering pet here would
        // fight the drag every move event (pet/alarm flicker).
        if (dragCarriedRef.current) return;
        if (e.buttons !== 1 || !lastPetPointRef.current) return;
        const dx = e.clientX - lastPetPointRef.current.x;
        const dy = e.clientY - lastPetPointRef.current.y;
        if (Math.hypot(dx, dy) > 24) {
          triggerPet(
            e.clientX,
            e.clientY,
            e.pointerId,
            dy > 6 ? "down" : dy < -6 ? "up" : undefined
          );
        }
      }}
      onClick={cycleMood}
      role={interactive ? "button" : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-label={
        interactive
          ? language === "id"
            ? "Pocky si hantu saku — elus atau klik untuk bereaksi"
            : "Pocky the pocket ghost — pet or click to react"
          : undefined
      }
      onKeyDown={(e) => {
        if (interactive && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          cycleMood();
        }
      }}
    >
      {(effectiveShowTip || petTip) && (
        <div
          className={`absolute bottom-full z-10 mb-1 w-44 ${
            bubbleAlign === "end"
              ? "right-0"
              : bubbleAlign === "start"
                ? "left-0"
                : "left-1/2 -translate-x-1/2"
          }`}
        >
          <div className="glass-strong rounded-2xl px-3 py-2 text-center text-[11px] font-bold leading-snug text-foreground shadow-lg">
            {tipText}
          </div>
          <div
            className={`glass-strong h-3 w-3 -translate-y-[7px] rotate-45 ${
              bubbleAlign === "end"
                ? "ml-auto mr-5"
                : bubbleAlign === "start"
                  ? "ml-5 mr-auto"
                  : "mx-auto"
            }`}
          />
        </div>
      )}

      {/* Gentle sway on a wrapper (not the host): the host's inline
          pressed-scale would be overridden by a CSS animation transform.
          Interactive mascots only — static placements stay calm. */}
      <div className={interactive ? "pocky-sway" : undefined}>
        <div
          ref={hostRef}
          className="w-full transition-transform duration-150 [&>svg]:block [&>svg]:h-auto [&>svg]:w-full"
          style={{
            aspectRatio: "1300 / 1400",
            transform: holdSquish
              ? "scale(0.93, 0.88)"
              : pressed
                ? "scale(0.97, 0.93)"
                : boop
                  ? "scale(0.94, 0.92)"
                  : undefined,
          }}
          aria-hidden="true"
        />
      </div>

    </div>
  );
}
