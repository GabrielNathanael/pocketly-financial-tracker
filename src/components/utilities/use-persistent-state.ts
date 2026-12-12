"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  getStorageScopeUserId,
  STORAGE_SCOPE_CHANGED_EVENT,
} from "@/lib/storage/form-draft";

/**
 * localStorage-backed state for utility calculator profiles/preferences:
 * silent autosave (200ms debounce), per-user scoped keys (mirrors the
 * form-draft scope), cleared per user on scope change.
 *
 * Returns [value, setValue, reset]. The stored value is applied after mount,
 * so the first render uses `initial` (same pattern as useDraftState).
 */
export function usePersistentState<T>(key: string, initial: T) {
  const initialRef = useRef(initial);
  const [scope, setScope] = useState<string>(
    () => getStorageScopeUserId() ?? "anon",
  );
  const [value, setValueState] = useState<T>(initial);
  const loadedRef = useRef(false);

  const storageKey = `pocketly_utility_pref:${scope}:${key}`;

  useEffect(() => {
    const handler = () =>
      setScope(getStorageScopeUserId() ?? "anon");
    window.addEventListener(STORAGE_SCOPE_CHANGED_EVENT, handler);
    return () => window.removeEventListener(STORAGE_SCOPE_CHANGED_EVENT, handler);
  }, []);

  // Load (or reset to initial when nothing stored for this scope).
  useEffect(() => {
    loadedRef.current = false;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { value: T };
        if (parsed && typeof parsed === "object" && "value" in parsed) {
          queueMicrotask(() => setValueState(parsed.value));
          loadedRef.current = true;
          return;
        }
      }
    } catch {
      // Corrupt/blocked storage: fall through to the initial value.
    }
    queueMicrotask(() => setValueState(initialRef.current));
    loadedRef.current = true;
  }, [storageKey]);

  const setValue = useCallback(
    (next: T | ((prev: T) => T)) => {
      setValueState((prev) =>
        typeof next === "function" ? (next as (p: T) => T)(prev) : next,
      );
    },
    [],
  );

  const reset = useCallback(() => {
    try {
      window.localStorage.removeItem(storageKey);
    } catch {
      // Ignore storage errors.
    }
    setValueState(initialRef.current);
  }, [storageKey]);

  useEffect(() => {
    if (!loadedRef.current) return;
    const timeout = window.setTimeout(() => {
      try {
        window.localStorage.setItem(
          storageKey,
          JSON.stringify({ value, savedAt: Date.now() }),
        );
      } catch {
        // Storage full/blocked: keep working with in-memory state.
      }
    }, 200);
    return () => window.clearTimeout(timeout);
  }, [storageKey, value]);

  return [value, setValue, reset] as const;
}
