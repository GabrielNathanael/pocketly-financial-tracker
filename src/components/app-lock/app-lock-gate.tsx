"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Lock } from "lucide-react";
import { useAppLockConfig } from "@/lib/storage/app-lock";
import { AppLockScreen } from "@/components/app-lock/lock-screen";

/**
 * Re-lock 5 minutes after unlock. The relock is enforced by a foreground
 * timer (scheduled on every unlock) and re-checked on return from
 * background/app-switch, so short switches inside the window do not force
 * a biometric prompt again. Semantics are deliberately "since unlock",
 * not "since last backgrounded".
 */
const UNLOCK_GRACE_MS = 5 * 60_000;
const UNLOCK_AT_KEY = "pocketly_app_lock_unlocked_at";

interface AppLockGateProps {
  children: React.ReactNode;
  initialLocked?: boolean;
}

export function AppLockGate({ children, initialLocked = false }: AppLockGateProps) {
  const config = useAppLockConfig();
  const shouldLock = Boolean(config.enabled && config.credentialId);
  const credentialId = config.credentialId;

  const [unlocked, setUnlocked] = useState(false);
  // False during SSR + hydration: the server snapshot has no credential, so
  // `initialLocked` (from the cookie hint in the root layout) is the source
  // of truth for the first paint. Flips true after mount so a stale cookie
  // hint cannot keep a disabled lock covering the app forever.
  const [mounted, setMounted] = useState(false);
  const unlockedAtRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const coverRef = useRef<HTMLDivElement | null>(null);

  // Synchronous (non-React) cover, toggled straight from native event
  // handlers (no React render round-trip). Shown the moment the app is hidden so
  // the OS recent-apps snapshot / a BFCache restore can never paint the
  // unlocked frame: on return the cover stays up until the relock check has
  // decided, and is only removed once the lock screen (or the unlocked app)
  // is actually committed.
  const showCover = useCallback(() => {
    coverRef.current?.style.setProperty("display", "flex");
  }, []);

  const hideCover = useCallback(() => {
    coverRef.current?.style.setProperty("display", "none");
  }, []);

  const clearRelockTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const expireUnlock = useCallback(() => {
    unlockedAtRef.current = 0;
    clearRelockTimer();
    setUnlocked(false);
    try {
      sessionStorage.removeItem(UNLOCK_AT_KEY);
    } catch {
      // Ignore storage errors.
    }
  }, [clearRelockTimer]);

  const scheduleRelock = useCallback(
    (delayMs: number) => {
      clearRelockTimer();
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        expireUnlock();
      }, delayMs);
    },
    [clearRelockTimer, expireUnlock],
  );

  const markUnlocked = useCallback(() => {
    if (!credentialId) return;
    const now = Date.now();
    unlockedAtRef.current = now;
    setUnlocked(true);
    hideCover();
    try {
      sessionStorage.setItem(UNLOCK_AT_KEY, String(now));
    } catch {
      // In-memory unlock still works for this page context.
    }
    // Foreground relock: without this the app would stay unlocked forever
    // while simply left open in the foreground.
    scheduleRelock(UNLOCK_GRACE_MS);
  }, [credentialId, hideCover, scheduleRelock]);

  /** Returns true when the app is (still) within its unlock grace window. */
  const relockIfNeeded = useCallback((): boolean => {
    if (!shouldLock) return true;
    const last = unlockedAtRef.current;
    if (last === 0 || Date.now() - last >= UNLOCK_GRACE_MS) {
      expireUnlock();
      return false;
    }
    return true;
  }, [shouldLock, expireUnlock]);

  useEffect(() => {
    queueMicrotask(() => setMounted(true));
  }, []);

  useEffect(() => {
    return () => clearRelockTimer();
  }, [clearRelockTimer]);

  // Restore an unlock from this browser tab (survives reloads/page discards).
  useEffect(() => {
    if (!shouldLock) return;
    try {
      const stored = Number(sessionStorage.getItem(UNLOCK_AT_KEY) || 0);
      if (stored > 0 && Date.now() - stored < UNLOCK_GRACE_MS) {
        unlockedAtRef.current = stored;
        queueMicrotask(() => setUnlocked(true));
        scheduleRelock(UNLOCK_GRACE_MS - (Date.now() - stored));
      } else if (stored > 0) {
        queueMicrotask(() => expireUnlock());
      }
    } catch {
      // Storage unavailable: stay locked until an explicit unlock.
    }
  }, [shouldLock, scheduleRelock, expireUnlock]);

  useEffect(() => {
    if (!shouldLock) return;

    const onHide = () => showCover();
    const onShow = () => {
      // Decide BEFORE revealing: if the grace window expired while away,
      // keep the cover up until the React lock screen has committed
      // (state updates flush before the next frame/rAF).
      if (relockIfNeeded()) {
        hideCover();
      } else {
        requestAnimationFrame(() => hideCover());
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") showCover();
      else onShow();
    };
    const onFocus = () => {
      if (document.visibilityState !== "hidden") onShow();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    document.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      document.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onHide);
      hideCover();
    };
  }, [shouldLock, relockIfNeeded, showCover, hideCover]);

  // Server fallback: while the client config (hence credentialId) is not
  // known yet, `initialLocked` from the cookie drives the first paint, so
  // the solid cover below is already in the SSR HTML and no content can be
  // painted before hydration. Once the real config resolves, `shouldLock`
  // takes over; for a disabled lock `mounted` drops the stale hint.
  const locked = shouldLock ? !unlocked : initialLocked && !mounted;

  // Keep the app mounted behind the lock screen instead of unmounting it, so
  // an in-progress bottom sheet/form is not destroyed by a brief app switch.
  return (
    <>
      <div className="contents" inert={locked} aria-hidden={locked}>
        {children}
      </div>
      {locked &&
        (credentialId ? (
          <AppLockScreen credentialId={credentialId} onUnlocked={markUnlocked} />
        ) : (
          <div
            className="fixed inset-0 z-[120] flex items-center justify-center bg-[radial-gradient(circle_at_50%_45%,#3A2A55_0%,#1A1426_65%)] text-white"
            aria-busy="true"
          >
            <div className="flex flex-col items-center gap-2">
              <Lock className="h-10 w-10 text-white/85" />
              <span className="text-lg font-black tracking-tight">Pocketly</span>
            </div>
          </div>
        ))}
      <div
        ref={coverRef}
        aria-hidden="true"
        className="fixed inset-0 z-[10000] items-center justify-center bg-[radial-gradient(circle_at_50%_45%,#3A2A55_0%,#1A1426_65%)] text-white"
        style={{ display: "none" }}
      >
        <div className="flex flex-col items-center gap-2">
          <Lock className="w-10 h-10 text-white/85" />
          <span className="text-lg font-black tracking-tight">Pocketly</span>
          <span className="text-xs font-mono text-white/50">••••••••</span>
        </div>
      </div>
    </>
  );
}
