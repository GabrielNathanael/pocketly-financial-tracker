'use client'

import { useEffect, useState } from 'react'

const DRAFT_PREFIX = 'pocketly_form_draft:'
const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000
const SAVE_DEBOUNCE_MS = 200

type StoredDraft<T> = { value: T; savedAt: number }

// Pending debounced writes, so clearFormDraft() can cancel them too.
const pendingWrites = new Map<string, number>()

function storageKey(formKey: string, field: string) {
  return `${DRAFT_PREFIX}${formKey}:${field}`
}

/**
 * Per-field form draft persisted in sessionStorage so an in-progress entry
 * survives app-lock re-mounts, page reloads and mobile tab discards.
 *
 * Returns [value, setValue, restored]. `restored` becomes true after the
 * stored value (if any) has been applied — use it to avoid effects that set
 * dynamic defaults from overwriting a restored draft.
 */
export function useDraftState<T>(formKey: string, field: string, initial: T) {
  const key = storageKey(formKey, field)
  const [value, setValue] = useState<T>(initial)
  const [restored, setRestored] = useState(false)

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(key)
      if (raw) {
        const parsed = JSON.parse(raw) as StoredDraft<T>
        if (
          parsed &&
          typeof parsed === 'object' &&
          'value' in parsed &&
          Date.now() - (parsed.savedAt || 0) < DRAFT_TTL_MS
        ) {
          queueMicrotask(() => setValue(parsed.value))
        }
      }
    } catch {
      // Corrupt or unavailable storage: fall back to the initial value.
    }
    queueMicrotask(() => setRestored(true))
  }, [key])

  useEffect(() => {
    if (!restored) return
    const timeout = window.setTimeout(() => {
      pendingWrites.delete(key)
      try {
        sessionStorage.setItem(
          key,
          JSON.stringify({ value, savedAt: Date.now() } satisfies StoredDraft<T>),
        )
      } catch {
        // Storage full or blocked: keep working with in-memory state.
      }
    }, SAVE_DEBOUNCE_MS)
    pendingWrites.set(key, timeout)
    return () => {
      window.clearTimeout(timeout)
      pendingWrites.delete(key)
    }
  }, [key, value, restored])

  return [value, setValue, restored] as const
}

/** Remove every persisted field of a form (call after a successful submit). */
export function clearFormDraft(formKey: string): void {
  if (typeof window === 'undefined') return
  const prefix = `${DRAFT_PREFIX}${formKey}:`
  try {
    const keys: string[] = []
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i)
      if (key?.startsWith(prefix)) keys.push(key)
    }
    keys.forEach((key) => sessionStorage.removeItem(key))
  } catch {
    // Ignore storage errors.
  }
  for (const [key, timeout] of pendingWrites) {
    if (key.startsWith(prefix)) {
      window.clearTimeout(timeout)
      pendingWrites.delete(key)
    }
  }
}

/** Wrap an explicit close/cancel handler so a discarded form leaves no draft behind. */
export function clearDraftOnClose(formKey: string, onClose: () => void): () => void {
  return () => {
    clearFormDraft(formKey)
    onClose()
  }
}

/** Check whether a specific field has a stored draft (e.g. before applying defaults). */
export function hasFormDraft(formKey: string, field: string): boolean {
  if (typeof window === 'undefined') return false
  try {
    return sessionStorage.getItem(storageKey(formKey, field)) !== null
  } catch {
    return false
  }
}
