'use client'

import { useSyncExternalStore } from 'react'
import {
  getStorageScopeUserId,
  STORAGE_SCOPE_CHANGED_EVENT,
} from './form-draft'

const STORAGE_KEY = 'pocketly_privacy_mode'
const PRIVACY_EVENT = 'pocketly_privacy_mode_changed'

/** Scoped key: `pocketly_privacy_mode:{scope}` ("anon" before login). */
function scopedPrivacyKey(): string {
  return `${STORAGE_KEY}:${getStorageScopeUserId() ?? 'anon'}`
}

function readPrivacyRaw(): string | null {
  try {
    const scoped = localStorage.getItem(scopedPrivacyKey())
    if (scoped !== null) return scoped
    // Pre-scope fallback: only while no user scope is known, read the
    // legacy unscoped key written before scoping existed.
    if (getStorageScopeUserId() === null) {
      return localStorage.getItem(STORAGE_KEY)
    }
    return null
  } catch {
    return null
  }
}

let cachedState: boolean | null = null

function getPrivacySnapshot(): boolean {
  if (typeof window === 'undefined') return false
  if (cachedState !== null) return cachedState
  const val = readPrivacyRaw()
  // Default OFF: masking only when the user explicitly enables it via the
  // eye/masking button.
  cachedState = val === 'true'
  return cachedState
}

function subscribePrivacy(callback: () => void) {
  const handler = () => {
    cachedState = null
    callback()
  }
  window.addEventListener(PRIVACY_EVENT, handler)
  window.addEventListener(STORAGE_SCOPE_CHANGED_EVENT, handler)
  window.addEventListener('storage', handler)
  return () => {
    window.removeEventListener(PRIVACY_EVENT, handler)
    window.removeEventListener(STORAGE_SCOPE_CHANGED_EVENT, handler)
    window.removeEventListener('storage', handler)
  }
}

export function usePrivacyMode(): boolean {
  return useSyncExternalStore(subscribePrivacy, getPrivacySnapshot, () => false)
}

/** Current stored privacy-mode value (client only). */
export function getPrivacyMode(): boolean {
  return getPrivacySnapshot()
}

export function togglePrivacyMode(): boolean {
  if (typeof window === 'undefined') return false
  const current = getPrivacySnapshot()
  const next = !current
  localStorage.setItem(scopedPrivacyKey(), String(next))
  cachedState = next
  window.dispatchEvent(new Event(PRIVACY_EVENT))
  return next
}

export function setPrivacyMode(val: boolean): void {
  if (typeof window === 'undefined') return
  localStorage.setItem(scopedPrivacyKey(), String(val))
  cachedState = val
  window.dispatchEvent(new Event(PRIVACY_EVENT))
}

/**
 * Masks formatted currency string into bullet dots while preserving signs and symbols.
 * Example:
 * "Rp 48.500.000" -> "Rp ••••••••"
 * "+Rp 15.000.000" -> "+Rp ••••••"
 * "-$ 420.00" -> "-$ ••••"
 */
export function maskCurrency(formatted: string, isPrivate: boolean): string {
  if (!isPrivate) return formatted

  const isNegative = formatted.startsWith('-')
  const isPositive = formatted.startsWith('+')
  const prefix = isNegative ? '-' : isPositive ? '+' : ''
  const clean = formatted.replace(/^[-+]/, '').trim()

  // Match currency prefix (e.g. "Rp", "$", "S$")
  const match = clean.match(/^([^\d\s]+|\b[A-Z]{2,3}\b)\s*/i)
  const symbol = match ? match[0] : ''

  return `${prefix}${symbol}••••••••`
}
