"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useAppLockConfig } from "@/lib/storage/app-lock";
import { AppLockScreen } from "@/components/app-lock/lock-screen";

/** Short app switches should not force a biometric prompt again. */
const UNLOCK_GRACE_MS = 15 * 60_000;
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
  const unlockedAtRef = useRef(0);

  const markUnlocked = useCallback(() => {
    if (!credentialId) return;
    const now = Date.now();
    unlockedAtRef.current = now;
    setUnlocked(true);
    try {
      sessionStorage.setItem(UNLOCK_AT_KEY, String(now));
    } catch {
      // In-memory unlock still works for this page context.
    }
  }, [credentialId]);

  const relockIfNeeded = useCallback(() => {
    if (!shouldLock) return;
    const last = unlockedAtRef.current;
    if (last === 0 || Date.now() - last >= UNLOCK_GRACE_MS) {
      unlockedAtRef.current = 0;
      setUnlocked(false);
      try {
        sessionStorage.removeItem(UNLOCK_AT_KEY);
      } catch {
        // Ignore storage errors.
      }
    }
  }, [shouldLock]);

  // Restore an unlock from this browser tab (survives reloads/page discards).
  useEffect(() => {
    if (!shouldLock) return;
    try {
      const stored = Number(sessionStorage.getItem(UNLOCK_AT_KEY) || 0);
      if (stored > 0 && Date.now() - stored < UNLOCK_GRACE_MS) {
        unlockedAtRef.current = stored;
        queueMicrotask(() => setUnlocked(true));
        const remaining = UNLOCK_GRACE_MS - (Date.now() - stored);
        const timeout = window.setTimeout(relockIfNeeded, remaining);
        return () => window.clearTimeout(timeout);
      }
    } catch {
      // Storage unavailable: stay locked until an explicit unlock.
    }
  }, [shouldLock, relockIfNeeded]);

  useEffect(() => {
    if (!shouldLock) return;

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") relockIfNeeded();
    };
    const onPageShow = () => relockIfNeeded();
    const onFocus = () => {
      if (document.visibilityState !== "hidden") relockIfNeeded();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("focus", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("focus", onFocus);
    };
  }, [shouldLock, relockIfNeeded]);

  const isUnlocked = !shouldLock || unlocked;
  const locked = !isUnlocked || (initialLocked && !unlocked && credentialId !== null);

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
          <div className="fixed inset-0 z-[120] bg-canvas" aria-busy="true" />
        ))}
    </>
  );
}
