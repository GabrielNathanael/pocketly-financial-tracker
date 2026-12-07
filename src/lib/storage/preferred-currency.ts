'use client'

import { useSyncExternalStore } from 'react'
import {
  CurrencyCode,
  DEFAULT_CURRENCY,
  normalizeCurrencyCode,
} from '@/lib/constants/currencies'
import {
  getStorageScopeUserId,
  STORAGE_SCOPE_CHANGED_EVENT,
} from './form-draft'

export const PREFERRED_CURRENCY_KEY = 'pocketly_preferred_display_currency'
export const PREFERRED_CURRENCY_EVENT = 'pocketly_preferred_currency_updated'

/** Scoped key: `pocketly_preferred_display_currency:{scope}` ("anon" before login). */
function scopedPreferredCurrencyKey(): string {
  return `${PREFERRED_CURRENCY_KEY}:${getStorageScopeUserId() ?? 'anon'}`
}

function readPreferredCurrencyRaw(): string | null {
  try {
    const scoped = localStorage.getItem(scopedPreferredCurrencyKey())
    if (scoped !== null) return scoped
    // Pre-scope fallback: only while no user scope is known, read the
    // legacy unscoped key written before scoping existed.
    if (getStorageScopeUserId() === null) {
      return localStorage.getItem(PREFERRED_CURRENCY_KEY)
    }
    return null
  } catch {
    return null
  }
}

type SetPreferredCurrencyOptions = {
  syncServer?: boolean
}

export function normalizePreferredCurrency(
  code?: string | null,
  allowedCodes?: readonly string[]
): CurrencyCode {
  const normalized = normalizeCurrencyCode(code)
  const isValidCode = /^[A-Z]{3}$/.test(normalized)
  if (!isValidCode) return DEFAULT_CURRENCY

  if (allowedCodes && allowedCodes.length > 0) {
    const normalizedAllowed = new Set(
      allowedCodes.map((value) => normalizeCurrencyCode(value)).filter((value) => /^[A-Z]{3}$/.test(value))
    )
    return (normalizedAllowed.has(normalized) ? normalized : DEFAULT_CURRENCY) as CurrencyCode
  }

  // Accept any valid 3-letter ISO-like code by default; storage is future-proof.
  return normalized as CurrencyCode
}

export function getPreferredCurrency(): CurrencyCode {
  if (typeof window === 'undefined') return DEFAULT_CURRENCY
  return normalizePreferredCurrency(readPreferredCurrencyRaw())
}

export function setPreferredCurrency(
  code: CurrencyCode | string,
  options?: SetPreferredCurrencyOptions,
): void {
  if (typeof window === 'undefined') return
  try {
    const normalized = normalizePreferredCurrency(code)
    localStorage.setItem(scopedPreferredCurrencyKey(), normalized)
    window.dispatchEvent(new Event(PREFERRED_CURRENCY_EVENT))
    if (options?.syncServer) {
      void import('@/actions/user-settings')
        .then(({ updatePreferredDisplayCurrency }) =>
          updatePreferredDisplayCurrency(normalized),
        )
        .catch(() => {
          // Best-effort sync; local preference remains the fast source.
        })
    }
  } catch {
    // Ignored
  }
}

export function syncPreferredCurrencyFromServer(code?: string | null): void {
  if (typeof window === 'undefined' || !code) return
  try {
    const normalized = normalizePreferredCurrency(code)
    const current = readPreferredCurrencyRaw()
    if (current !== normalized) {
      localStorage.setItem(scopedPreferredCurrencyKey(), normalized)
      window.dispatchEvent(new Event(PREFERRED_CURRENCY_EVENT))
    }
  } catch {
    // Ignored
  }
}

function subscribePreferredCurrency(callback: () => void) {
  window.addEventListener(PREFERRED_CURRENCY_EVENT, callback)
  window.addEventListener(STORAGE_SCOPE_CHANGED_EVENT, callback)
  return () => {
    window.removeEventListener(PREFERRED_CURRENCY_EVENT, callback)
    window.removeEventListener(STORAGE_SCOPE_CHANGED_EVENT, callback)
  }
}

export function usePreferredCurrency(): CurrencyCode {
  return useSyncExternalStore(subscribePreferredCurrency, getPreferredCurrency, () => DEFAULT_CURRENCY)
}
