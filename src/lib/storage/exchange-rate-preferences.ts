'use client'

import { useCallback, useEffect, useSyncExternalStore } from 'react'
import {
  getStorageScopeUserId,
  STORAGE_SCOPE_CHANGED_EVENT,
} from './form-draft'

const STORAGE_KEY = 'pocketly_fx_show_all'
const FX_SHOW_ALL_EVENT = 'pocketly_fx_show_all_changed'

/**
 * Cookie mirror of the toggle, read by the settings pages on the server so
 * SSR renders the stored preference immediately. Without it the server
 * snapshot is always `false` (active currencies only) and the client flips
 * to "show all" after hydration — and again after the async auth scope
 * resolves — making the list visibly flash between the two states.
 * Keep in sync with the literal cookie name read in the settings pages.
 */
export const FX_SHOW_ALL_COOKIE_NAME = 'pocketly_fx_show_all'

/** Scoped key: `pocketly_fx_show_all:{scope}` ("anon" before login). */
function scopedFxShowAllKey(): string {
  return `${STORAGE_KEY}:${getStorageScopeUserId() ?? 'anon'}`
}

function writeFxShowAllCookie(val: boolean): void {
  try {
    document.cookie = `${FX_SHOW_ALL_COOKIE_NAME}=${val ? '1' : '0'}; path=/; max-age=31536000; SameSite=Lax`
  } catch {
    // Ignored: localStorage remains the client-side source of truth.
  }
}

function readFxShowAllCookie(): boolean | null {
  try {
    const match = document.cookie
      .split('; ')
      .find((c) => c.startsWith(`${FX_SHOW_ALL_COOKIE_NAME}=`))
    if (!match) return null
    const value = match.slice(FX_SHOW_ALL_COOKIE_NAME.length + 1)
    if (value === '1') return true
    if (value === '0') return false
    return null
  } catch {
    return null
  }
}

function readFxShowAll(): boolean {
  try {
    const scopeId = getStorageScopeUserId()
    if (scopeId !== null) {
      const scoped = localStorage.getItem(`${STORAGE_KEY}:${scopeId}`)
      if (scoped !== null) return scoped === 'true'
    } else {
      // Scope not resolved yet (auth sync is async): fall back to the anon
      // scoped key, then the cookie, so the first client render already
      // matches the server-rendered preference instead of flashing `false`.
      const scopedAnon = localStorage.getItem(scopedFxShowAllKey())
      if (scopedAnon !== null) return scopedAnon === 'true'
    }
    const cookie = readFxShowAllCookie()
    if (cookie !== null) return cookie
    if (scopeId === null) {
      return localStorage.getItem(STORAGE_KEY) === 'true'
    }
    return false
  } catch {
    return false
  }
}

let cachedState: boolean | null = null

function getFxShowAllSnapshot(): boolean {
  if (typeof window === 'undefined') return false
  if (cachedState !== null) return cachedState
  // Default OFF: rate lists show only currencies the user actually has.
  // Turning it on also lists every other currency (active ones first).
  cachedState = readFxShowAll()
  return cachedState
}

function subscribeFxShowAll(callback: () => void) {
  const handler = () => {
    cachedState = null
    callback()
  }
  window.addEventListener(FX_SHOW_ALL_EVENT, handler)
  window.addEventListener(STORAGE_SCOPE_CHANGED_EVENT, handler)
  window.addEventListener('storage', handler)
  return () => {
    window.removeEventListener(FX_SHOW_ALL_EVENT, handler)
    window.removeEventListener(STORAGE_SCOPE_CHANGED_EVENT, handler)
    window.removeEventListener('storage', handler)
  }
}

export function useFxShowAll(initial?: boolean): boolean {
  const getServerSnapshot = useCallback(() => initial ?? false, [initial])
  const value = useSyncExternalStore(subscribeFxShowAll, getFxShowAllSnapshot, getServerSnapshot)
  // Once the per-user scope is known, mirror the resolved value into the
  // cookie so the next SSR render starts from the right state (also migrates
  // legacy localStorage-only toggles).
  useEffect(() => {
    if (getStorageScopeUserId() === null) return
    writeFxShowAllCookie(value)
  }, [value])
  return value
}

export function getFxShowAll(): boolean {
  return getFxShowAllSnapshot()
}

export function setFxShowAll(val: boolean): void {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(scopedFxShowAllKey(), String(val))
  } catch {
    // Ignored: in-memory state below still applies for this session.
  }
  writeFxShowAllCookie(val)
  cachedState = val
  window.dispatchEvent(new Event(FX_SHOW_ALL_EVENT))
}
