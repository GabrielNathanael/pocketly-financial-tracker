/**
 * Currency formatting (pure).
 * Internal sub-module of `./currency` — prefer importing from there.
 */
import {
  CurrencyCode,
  DEFAULT_CURRENCY,
  getCurrencyConfig,
  isKnownCurrencyCode,
} from "@/lib/constants/currencies";
import { toFiniteNumber } from "./currency-minor-unit";

function formatWithIntl(
  absValue: number,
  currency: string,
  decimals: number,
  locale?: string
): string | null {
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(absValue)
  } catch {
    return null
  }
}

function formatUnknownCurrency(absValue: number, currency: string, decimals: number, locale?: string): string {
  const intl = formatWithIntl(absValue, currency, decimals, locale)
  if (intl) return intl
  const num = new Intl.NumberFormat(locale || 'en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(absValue)
  return `${currency} ${num}`
}

/**
 * Like `formatWithIntl`, but replaces the currency symbol part with an explicit
 * symbol (e.g. config `S$`) while preserving Intl's number formatting and
 * symbol placement. Fixes collisions where two codes share a symbol in a
 * locale (e.g. USD `$` + SGD `$` in `en-SG`).
 */
function formatWithIntlSymbol(
  absValue: number,
  currency: string,
  decimals: number,
  locale: string | undefined,
  symbol: string
): string | null {
  try {
    const parts = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).formatToParts(absValue)
    return parts.map((part) => (part.type === 'currency' ? symbol : part.value)).join('')
  } catch {
    return null
  }
}

type CompactUnit = { threshold: number; suffix: string }

const DEFAULT_COMPACT_UNITS: CompactUnit[] = [
  { threshold: 1_000_000_000_000, suffix: 'T' },
  { threshold: 1_000_000_000, suffix: 'B' },
  { threshold: 1_000_000, suffix: 'M' },
  { threshold: 1_000, suffix: 'K' },
]

const IDR_COMPACT_UNITS: CompactUnit[] = [
  { threshold: 1_000_000_000, suffix: 'M' },
  { threshold: 1_000_000, suffix: 'jt' },
  { threshold: 1_000, suffix: 'rb' },
]

function compactSymbolSeparator(symbol: string, code: string): string {
  if (!symbol) return ''
  // Multi-letter/alphanumeric symbols (Rp, RM, kr, CHF, AED...) read better with a space.
  if (symbol === code) return ' '
  return /^[A-Za-z0-9]{2,}$/.test(symbol) ? ' ' : ''
}

function formatCompactNumber(value: number, decimals: number, locale?: string): string {
  if (locale) {
    try {
      return new Intl.NumberFormat(locale, {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      }).format(value)
    } catch {
      // fall through to fixed formatting
    }
  }
  return value.toFixed(decimals)
}

function formatCompactCurrencyValue(
  absValue: number,
  code: string,
  config: { symbol: string; locale?: string }
): string | null {
  const isIdr = code === 'IDR'
  const units = isIdr ? IDR_COMPACT_UNITS : DEFAULT_COMPACT_UNITS
  const unit = units.find((candidate) => absValue >= candidate.threshold)
  if (!unit) return null

  const scaled = absValue / unit.threshold
  // Keep IDR's established readability: 2 decimals for Miliar, 1 for juta/ribu.
  const decimals = isIdr ? (unit.suffix === 'M' ? 2 : 1) : 1
  const locale = isIdr ? (config.locale || 'id-ID') : config.locale
  const number = formatCompactNumber(scaled, decimals, locale)
  const symbol = config.symbol || code
  const sep = compactSymbolSeparator(symbol, code)
  return `${symbol}${sep}${number} ${unit.suffix}`.replace(/\s+/g, ' ').trim()
}

/**
 * Compact currency label for chart axes and tight UI.
 * Returns a short, symbol-aware string (e.g. "$1.2M", "Rp 1,2 jt", "€1.2K").
 */
export function formatCurrencyCompactAxis(
  amount: number | null | undefined,
  currency: CurrencyCode | string = DEFAULT_CURRENCY
): string {
  return formatCurrency(amount, currency, { compact: true })
}

export function formatCurrency(
  amount: number | null | undefined,
  currency: CurrencyCode | string = DEFAULT_CURRENCY,
  options?: { showSign?: boolean; compact?: boolean; decimals?: number; hideSymbol?: boolean }
): string {
  const value = toFiniteNumber(amount)
  const isNegative = value < 0
  const absValue = Math.abs(value)
  const rawCode = currency == null ? DEFAULT_CURRENCY : String(currency).trim().toUpperCase()
  const code = /^[A-Z]{3}$/.test(rawCode) ? rawCode : DEFAULT_CURRENCY
  const invalidInputCode = currency != null && !/^[A-Z]{3}$/.test(rawCode)
  const config = invalidInputCode
    ? { code: rawCode || '???', symbol: rawCode || '???', name: 'Unknown Currency', decimals: 2, minorUnit: 2 }
    : getCurrencyConfig(code)
  const displayCode = invalidInputCode ? (rawCode || '???') : code
  const decimals =
    options?.decimals !== undefined
      ? Math.max(0, Math.floor(options.decimals))
      : !invalidInputCode && code === 'IDR' && absValue % 1 !== 0
        ? 2
        : Number.isInteger(config.minorUnit ?? config.decimals)
          ? (config.minorUnit ?? config.decimals ?? 2)
          : 2

  let formatted = ''

  if (options?.hideSymbol) {
    // Plain grouped number, no symbol/code: for contexts where the currency
    // is already shown next to the amount (e.g. Quick Add's amount card).
    formatted = formatCompactNumber(absValue, decimals, invalidInputCode ? undefined : config.locale)
  } else if (invalidInputCode) {
    // Never silently format an invalid/missing currency code as IDR.
    formatted = formatUnknownCurrency(absValue, displayCode, decimals, undefined)
  } else if (options?.compact) {
    formatted =
      formatCompactCurrencyValue(absValue, code, {
        symbol: config.symbol || code,
        locale: config.locale,
      }) || formatUnknownCurrency(absValue, code, decimals, config.locale)
  } else if (isKnownCurrencyCode(code)) {
    if (code === 'IDR') {
      const parts = new Intl.NumberFormat(config.locale || 'id-ID', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      }).format(absValue)
      formatted = `Rp ${parts}`
    } else {
      // Honor the app's explicit currency symbol (e.g. SGD `S$` vs USD `$`),
      // which `Intl` alone can collapse to the same symbol in a locale.
      const symbol = config.symbol || code
      formatted =
        formatWithIntlSymbol(absValue, code, decimals, config.locale, symbol) ||
        formatUnknownCurrency(absValue, code, decimals, config.locale)
    }
  } else {
    // Any ISO 4217 code: honor the app's explicit symbol when known;
    // never fall back to IDR/Rp formatting for other currencies.
    const symbol = config.symbol || code
    formatted =
      formatWithIntlSymbol(absValue, code, decimals, config.locale, symbol) ||
      formatUnknownCurrency(absValue, code, decimals, config.locale)
  }

  if (isNegative) return `-${formatted}`
  if (options?.showSign && value > 0) return `+${formatted}`
  return formatted
}
