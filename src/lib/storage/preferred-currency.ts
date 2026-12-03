'use client'

import { useSyncExternalStore } from 'react'
import {
  CurrencyCode,
  DEFAULT_CURRENCY,
  normalizeCurrencyCode,
} from '@/lib/constants/currencies'

export const PREFERRED_CURRENCY_KEY = 'pocketly_preferred_display_currency'
export const PREFERRED_CURRENCY_EVENT = 'pocketly_preferred_currency_updated'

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
  try {
    const saved = localStorage.getItem(PREFERRED_CURRENCY_KEY)
    return normalizePreferredCurrency(saved)
  } catch {
    // Ignored
  }
  return DEFAULT_CURRENCY
}

export function setPreferredCurrency(
  code: CurrencyCode | string,
  options?: SetPreferredCurrencyOptions,
): void {
  if (typeof window === 'undefined') return
  try {
    const normalized = normalizePreferredCurrency(code)
    localStorage.setItem(PREFERRED_CURRENCY_KEY, normalized)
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
    const current = localStorage.getItem(PREFERRED_CURRENCY_KEY)
    if (current !== normalized) {
      localStorage.setItem(PREFERRED_CURRENCY_KEY, normalized)
      window.dispatchEvent(new Event(PREFERRED_CURRENCY_EVENT))
    }
  } catch {
    // Ignored
  }
}

function subscribePreferredCurrency(callback: () => void) {
  window.addEventListener(PREFERRED_CURRENCY_EVENT, callback)
  return () => window.removeEventListener(PREFERRED_CURRENCY_EVENT, callback)
}

export function usePreferredCurrency(): CurrencyCode {
  return useSyncExternalStore(subscribePreferredCurrency, getPreferredCurrency, () => DEFAULT_CURRENCY)
}
