"use client";

import { useSyncExternalStore } from "react";
import {
  getStorageScopeUserId,
  STORAGE_SCOPE_CHANGED_EVENT,
} from "./form-draft";

export type AppLockConfigV1 = {
  version: 1;
  enabled: boolean;
  credentialId: string | null;
  createdAt?: string;
  /**
   * Storage-scope user id stamped when the config was written (absent on
   * legacy configs written before scoping). A config owned by a different
   * user is read as "no config" for the current scope — the stored value
   * itself is left untouched so the original owner can return to it.
   */
  owner?: string | null;
};

const STORAGE_KEY = "pocketly_app_lock_v1";
const APP_LOCK_COOKIE = "pocketly_app_lock";
const APP_LOCK_EVENT = "pocketly_app_lock_changed";

function syncAppLockCookie(enabled: boolean) {
  if (typeof document === "undefined") return;
  if (enabled) {
    document.cookie = `${APP_LOCK_COOKIE}=1; path=/; max-age=31536000; samesite=lax`;
  } else {
    document.cookie = `${APP_LOCK_COOKIE}=; path=/; max-age=0; samesite=lax`;
  }
}

export const APP_LOCK_DEFAULT: AppLockConfigV1 = {
  version: 1,
  enabled: false,
  credentialId: null,
};

let cachedConfig: AppLockConfigV1 | null = null;

function parseConfig(raw: string | null): AppLockConfigV1 {
  if (!raw) return APP_LOCK_DEFAULT;
  try {
    const parsed = JSON.parse(raw) as Partial<AppLockConfigV1> | null;
    if (!parsed || parsed.version !== 1) return APP_LOCK_DEFAULT;
    return {
      version: 1,
      enabled: Boolean(parsed.enabled && parsed.credentialId),
      credentialId:
        typeof parsed.credentialId === "string" && parsed.credentialId.length > 0
          ? parsed.credentialId
          : null,
      createdAt:
        typeof parsed.createdAt === "string" ? parsed.createdAt : undefined,
      owner:
        typeof parsed.owner === "string" && parsed.owner.length > 0
          ? parsed.owner
          : undefined,
    };
  } catch {
    return APP_LOCK_DEFAULT;
  }
}

/**
 * True when the stored config belongs to a different storage-scope user
 * than the current one. Legacy configs without an owner, and reads before
 * any scope is known, never count as foreign — the lock must never be
 * silently dropped for its owner.
 */
function isOwnedByOtherUser(config: AppLockConfigV1): boolean {
  if (!config.owner) return false;
  const scopeUserId = getStorageScopeUserId();
  return scopeUserId !== null && scopeUserId !== config.owner;
}

function getSnapshot(): AppLockConfigV1 {
  if (typeof window === "undefined") return APP_LOCK_DEFAULT;
  if (cachedConfig) {
    // Checked on every read (not only at parse time) because the scope can
    // change after the config was cached. The cached/stored config itself
    // is kept intact — only the returned view becomes "no config".
    return isOwnedByOtherUser(cachedConfig) ? APP_LOCK_DEFAULT : cachedConfig;
  }
  cachedConfig = parseConfig(localStorage.getItem(STORAGE_KEY));
  if (isOwnedByOtherUser(cachedConfig)) {
    // Foreign owner's config: report "no config" but leave both the stored
    // config and its cookie hint untouched for the original owner.
    return APP_LOCK_DEFAULT;
  }
  // Keep cookie hint in sync (e.g. if storage was cleared externally)
  syncAppLockCookie(cachedConfig.enabled && Boolean(cachedConfig.credentialId));
  return cachedConfig;
}

function subscribe(callback: () => void) {
  const handler = () => {
    cachedConfig = null;
    callback();
  };
  window.addEventListener(APP_LOCK_EVENT, handler);
  window.addEventListener(STORAGE_SCOPE_CHANGED_EVENT, handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener(APP_LOCK_EVENT, handler);
    window.removeEventListener(STORAGE_SCOPE_CHANGED_EVENT, handler);
    window.removeEventListener("storage", handler);
  };
}

export function useAppLockConfig(): AppLockConfigV1 {
  return useSyncExternalStore(subscribe, getSnapshot, () => APP_LOCK_DEFAULT);
}

export function getAppLockConfig(): AppLockConfigV1 {
  return getSnapshot();
}

export function setAppLockConfig(next: AppLockConfigV1): void {
  if (typeof window === "undefined") return;
  const normalized: AppLockConfigV1 = {
    version: 1,
    enabled: Boolean(next.enabled && next.credentialId),
    credentialId: next.credentialId || null,
    createdAt: next.createdAt,
    // Stamp the current storage scope as owner when available; a caller-
    // supplied owner wins. Without a known scope the config stays
    // ownerless (legacy behaviour) instead of guessing.
    owner: next.owner ?? getStorageScopeUserId() ?? undefined,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  syncAppLockCookie(normalized.enabled);
  cachedConfig = normalized;
  window.dispatchEvent(new Event(APP_LOCK_EVENT));
}

export function enableAppLock(credentialId: string): void {
  setAppLockConfig({
    version: 1,
    enabled: true,
    credentialId,
    createdAt: new Date().toISOString(),
  });
}

export function disableAppLock(): void {
  setAppLockConfig(APP_LOCK_DEFAULT);
}
