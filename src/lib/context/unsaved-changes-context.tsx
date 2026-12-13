'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useRouter } from 'next/navigation'
import { UnsavedChangesDialog } from '@/components/ui/unsaved-changes-dialog'

/**
 * Shared "unsaved changes" guard.
 *
 * A form registers itself with `useUnsavedChanges({ dirty, onSave, onDiscard })`.
 * While the top-most registered form is dirty:
 * - programmatic exits (guarded links / `useGuardedRouter().back()`) are queued
 *   and the dialog asks Save / Discard / Keep editing;
 * - browser back and mobile swipe-back are intercepted with a history sentinel
 *   (pushState + popstate) and the same dialog;
 * - reload / tab close fall back to the native `beforeunload` prompt.
 */

export interface UnsavedChangesGuardOptions {
  /** Whether the form currently has changes worth keeping. */
  dirty: boolean
  /**
   * Persist the form. Return `false` (or a promise of it) when saving failed
   * or validation rejected it, so the guard keeps the user on the form.
   */
  onSave?: () => boolean | void | Promise<boolean | void>
  /** Throw the draft away (e.g. clear a stored form draft). */
  onDiscard?: () => void
}

interface GuardEntry {
  id: symbol
  dirty: boolean
  getOptions: () => UnsavedChangesGuardOptions
}

interface UnsavedChangesContextValue {
  isBlocked: boolean
  /** Whether the top-most guard is dirty right now (reads latest state). */
  isBlockedNow: () => boolean
  /**
   * Run `action` now when nothing is blocking, otherwise open the dialog and
   * run it after Save/Discard. Returns true when the action ran immediately.
   */
  requestNavigation: (action: () => void) => boolean
  /**
   * Swallow the next popstate event. For components that manage their own
   * history sentinel (e.g. exiting an in-page edit mode with history.back()).
   */
  suppressNextPopState: () => void
  setGuard: (
    id: symbol,
    dirty: boolean,
    getOptions: () => UnsavedChangesGuardOptions
  ) => void
  removeGuard: (id: symbol) => void
}

const UnsavedChangesContext = createContext<UnsavedChangesContextValue | null>(null)

const SENTINEL_KEY = '__pocketlyUnsavedGuard'

export function UnsavedChangesProvider({ children }: { children: React.ReactNode }) {
  const [guards, setGuards] = useState<GuardEntry[]>([])
  const [dialogOpen, setDialogOpen] = useState(false)
  const [saving, setSaving] = useState(false)

  const pendingActionRef = useRef<(() => void) | null>(null)
  const dialogKindRef = useRef<'navigation' | 'history'>('navigation')
  const leaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (leaveTimerRef.current) clearTimeout(leaveTimerRef.current)
    }
  }, [])

  const topGuard = guards.length > 0 ? guards[guards.length - 1] : null
  const isBlocked = !!topGuard?.dirty

  const topGuardRef = useRef<GuardEntry | null>(null)
  const isBlockedRef = useRef(false)
  useEffect(() => {
    topGuardRef.current = topGuard
  }, [topGuard])
  useEffect(() => {
    isBlockedRef.current = isBlocked
  }, [isBlocked])

  const setGuard = useCallback(
    (id: symbol, dirty: boolean, getOptions: () => UnsavedChangesGuardOptions) => {
      setGuards((prev) => {
        const index = prev.findIndex((guard) => guard.id === id)
        if (index === -1) return [...prev, { id, dirty, getOptions }]
        if (prev[index].dirty === dirty) return prev
        const next = prev.slice()
        next[index] = { id, dirty, getOptions }
        return next
      })
    },
    []
  )

  const removeGuard = useCallback((id: symbol) => {
    setGuards((prev) => (prev.some((guard) => guard.id === id) ? prev.filter((g) => g.id !== id) : prev))
  }, [])

  const requestNavigation = useCallback((action: () => void): boolean => {
    const top = topGuardRef.current
    if (!top || !top.dirty) {
      action()
      return true
    }
    pendingActionRef.current = action
    dialogKindRef.current = 'navigation'
    setDialogOpen(true)
    return false
  }, [])

  const isBlockedNow = useCallback(() => !!topGuardRef.current?.dirty, [])

  // --- Browser back / swipe-back interception -----------------------------
  const sentinelRef = useRef(false)
  const suppressPopRef = useRef(false)
  const leavingRef = useRef(false)

  const suppressNextPopState = useCallback(() => {
    suppressPopRef.current = true
  }, [])

  const pushSentinel = useCallback(() => {
    if (typeof window === 'undefined') return
    window.history.pushState(
      { ...(window.history.state || {}), [SENTINEL_KEY]: true },
      ''
    )
    sentinelRef.current = true
  }, [])

  // Keep one sentinel entry on top of the form's history entry while dirty, so
  // the first back/swipe-back lands on the same URL and can be intercepted.
  useEffect(() => {
    if (!isBlocked || sentinelRef.current) return
    pushSentinel()
  }, [isBlocked, pushSentinel])

  useEffect(() => {
    const handlePopState = () => {
      if (suppressPopRef.current) {
        suppressPopRef.current = false
        sentinelRef.current = false
        return
      }
      if (leavingRef.current) {
        leavingRef.current = false
        sentinelRef.current = false
        return
      }
      if (!isBlockedRef.current) {
        sentinelRef.current = false
        return
      }
      // Put the sentinel back so the user stays on this URL, then ask.
      pushSentinel()
      pendingActionRef.current = null
      dialogKindRef.current = 'history'
      setDialogOpen(true)
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [pushSentinel])

  // Reload / tab close: only the native browser prompt is possible.
  useEffect(() => {
    if (!isBlocked) return
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [isBlocked])

  const leave = useCallback((action: (() => void) | null) => {
    setDialogOpen(false)
    const kind = dialogKindRef.current
    // Let the dialog's exit animation finish before the form/sheet closes,
    // otherwise both animate at once and the disappearance looks janky.
    if (leaveTimerRef.current) clearTimeout(leaveTimerRef.current)
    leaveTimerRef.current = setTimeout(() => {
      leaveTimerRef.current = null
      if (kind === 'history') {
        // We are on the sentinel entry; two steps back reach the previous page.
        leavingRef.current = true
        window.history.go(-2)
        return
      }
      action?.()
    }, 180)
  }, [])

  const handleCancel = useCallback(() => {
    pendingActionRef.current = null
    setDialogOpen(false)
  }, [])

  const handleDiscard = useCallback(() => {
    const action = pendingActionRef.current
    pendingActionRef.current = null
    topGuardRef.current?.getOptions().onDiscard?.()
    leave(action)
  }, [leave])

  const handleSave = useCallback(async () => {
    const top = topGuardRef.current
    const options = top?.getOptions()
    if (!options?.onSave) {
      handleDiscard()
      return
    }

    const action = pendingActionRef.current
    const pathBefore =
      typeof window !== 'undefined'
        ? window.location.pathname + window.location.search
        : ''
    setSaving(true)
    let result: boolean | void
    try {
      result = await options.onSave()
    } catch {
      // A thrown save is a failed save: stay on the form.
      result = false
    } finally {
      setSaving(false)
    }

    if (result === false) {
      // Validation/save failed: stay on the form, keep the dialog dismissed.
      pendingActionRef.current = null
      setDialogOpen(false)
      return
    }

    // If the save itself navigated, do not run the queued action as well.
    const pathAfter =
      typeof window !== 'undefined'
        ? window.location.pathname + window.location.search
        : ''
    if (pathAfter !== pathBefore) {
      pendingActionRef.current = null
      setDialogOpen(false)
      return
    }

    pendingActionRef.current = null
    leave(action)
  }, [handleDiscard, leave])

  const options = topGuard?.getOptions()

  const value = useMemo<UnsavedChangesContextValue>(
    () => ({
      isBlocked,
      isBlockedNow,
      requestNavigation,
      suppressNextPopState,
      setGuard,
      removeGuard,
    }),
    [
      isBlocked,
      isBlockedNow,
      requestNavigation,
      suppressNextPopState,
      setGuard,
      removeGuard,
    ]
  )

  return (
    <UnsavedChangesContext.Provider value={value}>
      {children}
      <UnsavedChangesDialog
        isOpen={dialogOpen}
        onCancel={handleCancel}
        onDiscard={handleDiscard}
        onSave={handleSave}
        isSaving={saving}
        canSave={!!options?.onSave}
      />
    </UnsavedChangesContext.Provider>
  )
}

export function useUnsavedChangesContext(): UnsavedChangesContextValue {
  const context = useContext(UnsavedChangesContext)
  if (!context) {
    throw new Error('useUnsavedChangesContext must be used within UnsavedChangesProvider')
  }
  return context
}

/**
 * Register the calling form's draft with the global guard. Call it
 * unconditionally (hooks rules) and pass `dirty` computed from a snapshot
 * comparison, not a manual "touched" flag.
 */
export function useUnsavedChanges(options: UnsavedChangesGuardOptions) {
  const { setGuard, removeGuard } = useUnsavedChangesContext()
  const idRef = useRef<symbol | null>(null)
  if (idRef.current === null) idRef.current = Symbol('unsaved-changes-guard')

  const optionsRef = useRef(options)
  useEffect(() => {
    optionsRef.current = options
  }, [options])
  const dirty = options.dirty

  useEffect(() => {
    const id = idRef.current!
    setGuard(id, dirty, () => optionsRef.current)
    return () => removeGuard(id)
    // Mount-only registration; dirty updates flow through the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setGuard, removeGuard])

  useEffect(() => {
    setGuard(idRef.current!, dirty, () => optionsRef.current)
  }, [dirty, setGuard])
}

/**
 * `useRouter` with guarded `back()`/`push()`: they run immediately when the
 * form is clean and open the unsaved-changes dialog when it is dirty.
 * `replace()` stays unguarded (used for URL/filter state, not leaving a form).
 */
export function useGuardedRouter() {
  const router = useRouter()
  const { requestNavigation } = useUnsavedChangesContext()

  return useMemo(
    () => ({
      ...router,
      back: () => requestNavigation(() => router.back()),
      push: (href: string) => requestNavigation(() => router.push(href)),
    }),
    [router, requestNavigation]
  )
}
