'use client'

import { useSyncExternalStore } from 'react'
import {
  getStorageScopeUserId,
  STORAGE_SCOPE_CHANGED_EVENT,
} from './form-draft'

const STORAGE_KEY = 'pocketly_fx_show_all'
const FX_SHOW_ALL_EVENT = 'pocketly_fx_show_all_changed'

/** Scoped key: `pocketly_fx_show_all:{scope}` ("anon" before login). */
function scopedFxShowAllKey(): string {
  return `${STORAGE_KEY}:${getStorageScopeUserId() ?? 'anon'}`
}

function readFxShowAllRaw(): string | null {
  try {
    const scoped = localStorage.getItem(scopedFxShowAllKey())
    if (scoped !== null) return scoped
    if (getStorageScopeUserId() === null) {
      return localStorage.getItem(STORAGE_KEY)
    }
    return null
  } catch {
    return null
  }
}

let cachedState: boolean | null = null

function getFxShowAllSnapshot(): boolean {
  if (typeof window === 'undefined') return false
  if (cachedState !== null) return cachedState
  // Default OFF: rate lists show only currencies the user actually has.
  // Turning it on also lists every other currency (active ones first).
  cachedState = readFxShowAllRaw() === 'true'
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

export function useFxShowAll(): boolean {
  return useSyncExternalStore(subscribeFxShowAll, getFxShowAllSnapshot, () => false)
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
  cachedState = val
  window.dispatchEvent(new Event(FX_SHOW_ALL_EVENT))
}
