"use client";

import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import lottie, { type AnimationItem } from "lottie-web";
import { useLanguage } from "@/lib/i18n/language-context";
import { recordPet, recordPetDay } from "@/lib/pocky/presence";
import {
  createPockyGestureTracker,
  updatePockyGesture,
  type PockyGestureIntent,
  type PockyGestureTracker,
} from "@/lib/pocky/gesture";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { getTodayDateStringInTimeZone } from "@/lib/utils/date";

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
  | "peek"
  | "love";

/** Timeline order in the EffectCraft comp (30fps, 90 frames per mood, pet = 36, peek/love = 90). */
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
  love: [1206, 1296],
};

/**
 * Moods where a melt/celebrate reaction would talk over the situation
 * (overdue bills, over-limit budgets, night-time sleepiness). Petting
 * during these moods still squishes and speaks the reason line, but the
 * love/celebrate segments stay in the pocket.
 */
const SENSITIVE_MOODS: ReadonlySet<MascotMood> = new Set([
  "alarm",
  "worried",
  "sleepy",
]);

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
  love: { id: "Meleleh... Pocky suka banget.", en: "Melting... Pocky loves this." },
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

/** Pet-episode milestones get their own line instead of the rotation.
 * The count is petting episodes (classified strokes), not raw taps, so
 * the rungs keep widening instead of ending at a spammable 100. The
 * bubble lines never announce how many pets it took; the totals live
 * in Settings. */
const PET_MILESTONES: Record<number, Tip> = {
  10: { id: "Kita resmi sahabatan ya.", en: "We're officially buddies now." },
  25: { id: "Pocky meleleh nih...", en: "Pocky is melting..." },
  50: { id: "Kamu favoritnya Pocky deh.", en: "You're Pocky's favorite." },
  100: { id: "Pocky nggak mau pergi dari sakumu.", en: "Pocky never wants to leave your pocket." },
  150: { id: "Pocky masih di sini saja. Belum bosan.", en: "Pocky is still right here. Not bored." },
  250: { id: "Kamu rajin sekali mengelus ya.", en: "You really like petting Pocky." },
  400: { id: "Saku Pocky sudah hangat nih.", en: "Pocky's pocket feels warm now." },
  700: { id: "Hihihi, Pocky sampai lupa waktu.", en: "Hehe, Pocky lost track of time." },
  1200: { id: "Eh, masih lanjut? Pocky temani saja.", en: "Still going? Pocky will keep you company." },
};

interface MascotProps {
  /** Controlled mood. Defaults to "happy" when omitted. */
  mood?: MascotMood;
  /** Speech-bubble text. Defaults to the (language-aware) tip for the active mood. */
  tip?: string;
  showTip?: boolean;
  /** Bubble horizontal alignment so edge-docked mascots never clip off-screen. */
  bubbleAlign?: "center" | "start" | "end";
  interactive?: boolean;
  /**
   * Floating companion only: notified (capture-phase, before the
   * companion's own pointer handlers run) when the classified gesture
   * intent changes, so the companion can lock its drag while Pocky is
   * being petted instead of both sides guessing from raw pixels.
   */
  onGestureIntent?: (intent: PockyGestureIntent) => void;
  /**
   * Floating companion only: supplies the spoken line for a poke or the
   * first pet episode (why the current expression is showing) instead of
   * the playful rotation. The companion gates how often the sequence
   * advances; milestone and love interruptions still outrank it. Inline
   * mascots omit this and keep the playful rotation.
   *
   * Return `false` for an animation-only poke (no bubble, no playful
   * fallback — the companion uses this for idle-clear, where there is
   * nothing to report). `null` keeps the playful-rotation fallback.
   */
  petTipProvider?: () => Tip | null | false;
  className?: string;
}

/**
 * Pocky — Pocketly's ghost mascot, animated in EffectCraft and
 * exported as Lottie (/mascot/pocky-ghost.json, 15 segments).
 * This component only plays the active mood's segment (looping
 * inside it). Pointer input is classified before it means anything:
 * a tap pokes (one-shot `pet` squish), a stroke back-and-forth pets
 * (the `love` melt on first classification), and travel away is left
 * to the companion's drag. Reduced-motion users get a static frame
 * instead of playback.
 */
export function Mascot({
  mood,
  tip,
  showTip = true,
  bubbleAlign = "center",
  interactive = true,
  onGestureIntent,
  petTipProvider,
  className,
}: MascotProps) {
  const { language } = useLanguage();
  const timeZone = useTimeZone();
  const [petTip, setPetTip] = useState<Tip | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const animRef = useRef<AnimationItem | null>(null);
  const readyRef = useRef(false);
  const reducedMotionRef = useRef(false);
  const segmentRef = useRef<[number, number]>(SEGMENTS.happy);
  const moodRef = useRef<MascotMood>(mood ?? "happy");
  const prevMoodRef = useRef<MascotMood>(mood ?? "happy");
  const petPlayingRef = useRef(false);
  const dragCarriedRef = useRef(false);
  const loveLockUntilRef = useRef(0);
  const milestoneLockUntilRef = useRef(0);
  const milestoneLockTipRef = useRef<Tip | null>(null);
  /** Classified stroke episode in progress (pointer still down). */
  const petEpisodeActiveRef = useRef(false);
  const gestureRef = useRef<PockyGestureTracker | null>(null);
  const gesturePointerIdRef = useRef<number | null>(null);
  const gestureStartedAtRef = useRef(0);
  const boopPointerIdRef = useRef<number | null>(null);
  const holdFiredPointerIdRef = useRef<number | null>(null);
  /** Session-only poke rotation (pokes are not counted as pets). */
  const pokeCountRef = useRef(0);
  const petTipProviderRef = useRef(petTipProvider);
  const onGestureIntentRef = useRef(onGestureIntent);
  const triggerPokeRef = useRef<(() => void) | null>(null);
  const triggerPetEpisodeRef = useRef<
    ((tipKind?: "down" | "up") => void) | null
  >(null);
  const tipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPetAtRef = useRef(0);
  const [pressed, setPressed] = useState(false);
  const [boop, setBoop] = useState(false);
  const boopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef<{ x: number; y: number; at: number } | null>(null);
  const [holdSquish, setHoldSquish] = useState(false);
  const downPointRef = useRef<{ x: number; y: number } | null>(null);
  const holdingRef = useRef(false);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    petTipProviderRef.current = petTipProvider;
    onGestureIntentRef.current = onGestureIntent;
  });

  useEffect(
    () => () => {
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
      if (boopTimerRef.current) clearTimeout(boopTimerRef.current);
      if (tipTimerRef.current) clearTimeout(tipTimerRef.current);
    },
    []
  );

  const doBoop = () => {
    setPetTip({ id: "Boop.", en: "Boop." });
    setBoop(true);
    if (boopTimerRef.current) clearTimeout(boopTimerRef.current);
    boopTimerRef.current = setTimeout(() => setBoop(false), 900);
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
      // A classified pet episode already owns the reaction (love).
      if (petEpisodeActiveRef.current) return;
      holdFiredPointerIdRef.current = gesturePointerIdRef.current;
      setHoldSquish(true);
      // A provider-supplied reason line already spoke for this press;
      // the cozy hold line would only talk over it.
      if (!petTipProviderRef.current) setPetTip({ id: "Hmm... nyaman.", en: "Hmm... cozy." });
      if (readyRef.current && animRef.current && !reducedMotionRef.current) {
        petPlayingRef.current = true;
        segmentRef.current = SEGMENTS.pet;
        animRef.current.playSegments(SEGMENTS.pet, true);
      }
    }, 900);
  };

  const activeMood = mood ?? "happy";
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
        // Still stroking: keep the reaction looping for the episode
        // instead of cutting back to the mood segment mid-pet.
        if (petEpisodeActiveRef.current) {
          if (segmentRef.current === SEGMENTS.love) {
            loveLockUntilRef.current = Date.now() + 3000;
          }
          playSegment(segmentRef.current);
          return;
        }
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
    // Leaving peek (companion tap restores Pocky): stamp the pet clock
    // so the restore tap is not replayed as a poke when interactivity
    // comes back on the same press.
    if (prevMoodRef.current === "peek" && activeMood !== "peek") {
      lastPetAtRef.current = Date.now();
    }
    prevMoodRef.current = activeMood;
    // Love/pet episode lock: a classified stroke must not be cut short
    // by a stray carried mood from the companion.
    if (
      activeMood === "carried" &&
      (petEpisodeActiveRef.current || Date.now() < loveLockUntilRef.current)
    ) {
      return;
    }
    // `carried` is an explicit drag signal from the companion — it always
    // wins over a playing pet. Other mood changes wait for the pet to end
    // so a quick tap doesn't clobber the reaction mid-squish.
    if (activeMood === "carried") {
      dragCarriedRef.current = true;
      if (petPlayingRef.current) {
        petPlayingRef.current = false;
        setPetTip(null);
      }
      // The companion's drag may already have started `carried` on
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
    // Drag in progress (companion `carried`): the pointerup handler
    // clears the latch and this effect resumes the mood. Don't fight it.
    if (dragCarriedRef.current) return;
    if (petPlayingRef.current) return;
    playSegment(SEGMENTS[activeMood]);
  }, [activeMood, playSegment]);

  // Gesture classification at window capture phase. The floating
  // companion captures the pointer for dragging, so this component's
  // own move handlers may never run — and a capture-phase window
  // listener runs before the companion's synthetic handlers on the
  // same event, which lets a classified pet lock the companion's drag
  // before it starts. Release classifies the tap (poke) here for the
  // same reason.
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (
        holdingRef.current &&
        downPointRef.current &&
        Math.hypot(e.clientX - downPointRef.current.x, e.clientY - downPointRef.current.y) > 10
      ) {
        cancelHold();
      }
      if (!interactive || moodRef.current === "peek") return;
      if (
        gesturePointerIdRef.current === null ||
        e.pointerId !== gesturePointerIdRef.current
      ) {
        return;
      }
      if ((e.buttons & 1) !== 1) return;
      const tracker = gestureRef.current;
      if (!tracker) return;
      const rect = rootRef.current?.getBoundingClientRect();
      const margin = rect ? Math.max(16, rect.width * 0.25) : 16;
      const insideBounds =
        !rect ||
        (e.clientX >= rect.left - margin &&
          e.clientX <= rect.right + margin &&
          e.clientY >= rect.top - margin &&
          e.clientY <= rect.bottom + margin);
      const prevIntent = tracker.intent;
      const intent = updatePockyGesture(tracker, e.clientX, e.clientY, insideBounds);
      if (intent !== prevIntent) {
        onGestureIntentRef.current?.(intent);
        if (intent === "pet" && !petEpisodeActiveRef.current) {
          petEpisodeActiveRef.current = true;
          const dy = e.clientY - tracker.startY;
          triggerPetEpisodeRef.current?.(
            dy > 6 ? "down" : dy < -6 ? "up" : undefined,
          );
        }
      }
    };
    const onUp = (e: PointerEvent) => {
      cancelHold();
      setPressed(false);
      // A finished drag clears the carried latch (the mood effect then
      // resumes the committed mood). Peek drag-outs have no tracker
      // here, so this runs regardless of the tracked pointer.
      dragCarriedRef.current = false;
      if (
        gesturePointerIdRef.current === null ||
        e.pointerId !== gesturePointerIdRef.current
      ) {
        return;
      }
      const intent = gestureRef.current?.intent ?? "undecided";
      const isBoop = boopPointerIdRef.current === e.pointerId;
      const holdFired = holdFiredPointerIdRef.current === e.pointerId;
      const duration = Date.now() - gestureStartedAtRef.current;
      petEpisodeActiveRef.current = false;
      gestureRef.current = null;
      gesturePointerIdRef.current = null;
      boopPointerIdRef.current = null;
      holdFiredPointerIdRef.current = null;
      onGestureIntentRef.current?.("undecided");
      // A short press that was never classified as pet/drag is a poke.
      if (intent === "undecided" && !isBoop && !holdFired && duration < 900) {
        triggerPokeRef.current?.();
      }
    };
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
    return () => {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
    };
  }, [cancelHold, interactive]);

  /**
   * Fires a one-shot reaction segment. Returns true when reduced motion
   * parked on the static frame (no `complete` event will follow, so the
   * caller clears the tip itself).
   */
  const fireReactionSegment = (segment: MascotMood, reducedFrame: number): boolean => {
    petPlayingRef.current = true;
    segmentRef.current = SEGMENTS[segment];
    if (reducedMotionRef.current) {
      animRef.current?.goToAndStop(reducedFrame, true);
      petPlayingRef.current = false;
      return true;
    }
    playSegment(SEGMENTS[segment]);
    return false;
  };

  const clearTipLater = (tip: Tip, ms: number) => {
    if (tipTimerRef.current) clearTimeout(tipTimerRef.current);
    tipTimerRef.current = setTimeout(() => {
      setPetTip((prev) => (prev === tip ? null : prev));
    }, ms);
  };

  /**
   * Tap poke: one squish + the reason line for the current mood (the
   * companion gates how often that sequence advances). Pokes are never
   * counted as pets — progress comes from classified stroke episodes.
   */
  const triggerPoke = () => {
    if (!interactive) return;
    // Peeking Pocky is pulled back by tapping its slice (handled by the
    // companion) — a peek tap must not also squish like a poke.
    if (moodRef.current === "peek") return;
    if (dragCarriedRef.current) return;
    if (petEpisodeActiveRef.current) return;
    const now = Date.now();
    if (now < loveLockUntilRef.current) {
      lastPetAtRef.current = now;
      return;
    }
    try {
      navigator.vibrate?.(12);
    } catch {
      /* ignore */
    }
    lastPetAtRef.current = now;
    const milestoneLocked = now < milestoneLockUntilRef.current;
    let tip: Tip | null = null;
    if (!milestoneLocked) {
      const providerTip = petTipProviderRef.current?.() ?? null;
      if (providerTip === false) {
        // Animation-only poke: squish (+ vibrate above) and nothing else.
        // Clear any stale bubble so silence is actually silent.
        if (tipTimerRef.current) clearTimeout(tipTimerRef.current);
        setPetTip(null);
        fireReactionSegment("pet", 918);
        return;
      }
      tip = providerTip;
    }
    if (!tip) {
      if (milestoneLocked && milestoneLockTipRef.current) {
        tip = milestoneLockTipRef.current;
      } else {
        tip = PET_TIPS[pokeCountRef.current % PET_TIPS.length];
        pokeCountRef.current += 1;
      }
    }
    setPetTip(tip);
    if (fireReactionSegment("pet", 918)) clearTipLater(tip, 1600);
  };

  /**
   * First classified stroke of a pet episode: counts once (episode +
   * petted day) and opens with `love` — unless the current mood is
   * sensitive, where a squish plus the spoken reason wins instead.
   */
  const triggerPetEpisode = (tipKind?: "down" | "up") => {
    if (!interactive) return;
    if (moodRef.current === "peek") return;
    if (dragCarriedRef.current) return;
    petEpisodeActiveRef.current = true;
    const now = Date.now();
    try {
      navigator.vibrate?.([15, 30, 15]);
    } catch {
      /* ignore */
    }
    lastPetAtRef.current = now;
    const count = recordPet();
    recordPetDay(getTodayDateStringInTimeZone(timeZone));
    const milestoneTip = PET_MILESTONES[count] ?? null;
    const sensitive = SENSITIVE_MOODS.has(moodRef.current);
    const reduced = reducedMotionRef.current;

    // Milestone episode: celebrate segment + tip locked for 3s (a plain
    // squish while the mood is sensitive or motion is reduced).
    if (milestoneTip) {
      milestoneLockUntilRef.current = now + 3000;
      milestoneLockTipRef.current = milestoneTip;
      loveLockUntilRef.current = now + 3000;
      setPetTip(milestoneTip);
      const muted = sensitive || reduced;
      if (fireReactionSegment(muted ? "pet" : "celebrate", muted ? 918 : 495)) {
        clearTipLater(milestoneTip, 3200);
      }
      return;
    }

    if (!sensitive && !reduced) {
      const tip = MOOD_TIPS.love;
      loveLockUntilRef.current = now + 3000;
      setPetTip(tip);
      fireReactionSegment("love", 1251);
      return;
    }

    // The provider's animation-only sentinel (`false`, idle-clear pokes)
    // does not apply to pet episodes: a classified stroke still gets its
    // directional reaction line here.
    const rawProviderTip = petTipProviderRef.current?.() ?? null;
    const providerTip = rawProviderTip === false ? null : rawProviderTip;
    const directionalTip =
      tipKind === "down"
        ? HEADPAT_TIPS[(count - 1) % HEADPAT_TIPS.length]
        : tipKind === "up"
          ? TICKLE_TIPS[(count - 1) % TICKLE_TIPS.length]
          : null;
    const tip =
      providerTip ?? directionalTip ?? PET_TIPS[(count - 1) % PET_TIPS.length];
    setPetTip(tip);
    if (fireReactionSegment("pet", 918)) clearTipLater(tip, 1600);
  };

  useEffect(() => {
    triggerPokeRef.current = triggerPoke;
    triggerPetEpisodeRef.current = triggerPetEpisode;
  });

  return (
    <div
      ref={rootRef}
      className={`relative inline-block touch-none select-none ${
        interactive ? "cursor-pointer transition-transform duration-150 hover:scale-[1.05]" : ""
      } ${className ?? ""}`}
      onPointerDown={(e) => {
        if (!interactive) return;
        // A second finger never steals the tracked press.
        if (gesturePointerIdRef.current !== null) return;
        setPressed(true);
        startHoldWatch(e.clientX, e.clientY);
        const width = rootRef.current?.getBoundingClientRect().width ?? 80;
        gestureRef.current = createPockyGestureTracker(e.clientX, e.clientY, width);
        gesturePointerIdRef.current = e.pointerId;
        gestureStartedAtRef.current = Date.now();
        petEpisodeActiveRef.current = false;
        boopPointerIdRef.current = null;
        holdFiredPointerIdRef.current = null;
        const nowTap = Date.now();
        const lt = lastTapRef.current;
        const isBoop =
          !!lt &&
          nowTap - lt.at < 280 &&
          Math.hypot(e.clientX - lt.x, e.clientY - lt.y) < 28;
        lastTapRef.current = { x: e.clientX, y: e.clientY, at: nowTap };
        if (isBoop && !dragCarriedRef.current) {
          boopPointerIdRef.current = e.pointerId;
          doBoop();
        }
      }}
      onPointerLeave={() => {
        cancelHold();
      }}
      role={interactive ? "button" : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-label={
        interactive
          ? language === "id"
            ? "Pocky si hantu saku — sentuh buat poke, usap buat mengelus"
            : "Pocky the pocket ghost — tap to poke, stroke to pet"
          : undefined
      }
      onKeyDown={(e) => {
        if (interactive && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          triggerPoke();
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
            // Slower in/out than the class duration-150 so the boop
            // shrink reads as a deliberate squeeze, not a flicker.
            transitionDuration: "280ms",
            transform: holdSquish
              ? "scale(0.93, 0.88)"
              : boop
                ? "scale(0.78, 0.74)"
                : pressed
                  ? "scale(0.97, 0.93)"
                  : undefined,
          }}
          aria-hidden="true"
        />
      </div>

    </div>
  );
}
