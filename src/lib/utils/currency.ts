import {
  CurrencyCode,
  DEFAULT_CURRENCY,
  getCurrencyConfig,
  isKnownCurrencyCode,
  isValidCurrencyCodeFormat,
  normalizeCurrencyCode,
  normalizeCurrencyCodeOrNull,
  normalizeCurrencyCodeStrict,
} from '@/lib/constants/currencies'

export type { CurrencyCode }
export { isValidCurrencyCodeFormat, normalizeCurrencyCodeOrNull, normalizeCurrencyCodeStrict }

export interface ForexRatesMap {
  [currencyCode: string]: number
}

export function getRequiredForexCurrencies(
  sourceCurrencies: Iterable<string>,
  displayCurrency: string = DEFAULT_CURRENCY,
): string[] {
  const sources = Array.from(
    new Set(
      Array.from(sourceCurrencies)
        .map((currency) => normalizeCurrencyCode(currency))
        .filter((currency) => /^[A-Z]{3}$/.test(currency)),
    ),
  );
  if (sources.length === 0) return [];

  const display = normalizeCurrencyCode(displayCurrency)
  const needsIdr = sources.some((currency) => currency !== 'IDR')
  const needsDisplay = sources.some((currency) => currency !== display)
  if (!needsIdr && !needsDisplay) return []

  const targets = new Set(sources.filter((currency) => currency !== 'USD'))
  if (needsIdr) targets.add('IDR')
  if (needsDisplay && display !== 'USD') targets.add(display)
  return Array.from(targets)
}

const MINIMAL_USD_RATES: ForexRatesMap = { USD: 1 }



function toFiniteNumber(amount: number | null | undefined): number {
  const value = Number(amount)
  return Number.isFinite(value) ? value : 0
}

export function getCurrencyMinorUnit(currency?: string | null): number {
  const config = getCurrencyConfig(currency)
  const minorUnit = config.minorUnit ?? config.decimals ?? 2
  return Number.isInteger(minorUnit) && minorUnit >= 0 ? minorUnit : 2
}

export function getMinorUnit(currency?: string | null): number {
  return getCurrencyMinorUnit(currency)
}

function minorUnitFactor(currency?: string | null): number {
  return 10 ** getCurrencyMinorUnit(currency)
}

function roundScaled(value: number): number {
  // Round half away from zero on integer minor units to avoid common float artifacts.
  if (!Number.isFinite(value)) return 0
  return value >= 0 ? Math.round(value + Number.EPSILON) : -Math.round(Math.abs(value) + Number.EPSILON)
}

export function toMinorUnits(amount: number | null | undefined, currency?: string | null): number {
  const value = toFiniteNumber(amount)
  return roundScaled(value * minorUnitFactor(currency))
}

export function fromMinorUnits(minorUnits: number | null | undefined, currency?: string | null): number {
  const value = toFiniteNumber(minorUnits)
  return value / minorUnitFactor(currency)
}

export function roundMoney(amount: number | null | undefined, currency: string = DEFAULT_CURRENCY): number {
  return fromMinorUnits(toMinorUnits(amount, currency), currency)
}

function getFallbackRate(code: string): number | null {
  const normalized = normalizeCurrencyCode(code)
  return normalized === 'USD' ? 1 : null
}

/**
 * Returns a bootstrap/default USD-base rate for known currencies, or null when unavailable.
 * Safe for any ISO code; unknown currencies return null instead of a magic fallback.
 */
export function getDefaultForexRate(currency: string): number | null {
  return getFallbackRate(currency)
}

function normalizeRateMatrix(rates: ForexRatesMap | number = MINIMAL_USD_RATES): ForexRatesMap {
  if (typeof rates === 'number') {
    // Legacy: numeric USD->IDR rate. Keep only if valid; no magic fallback.
    const matrix: ForexRatesMap = { USD: 1 }
    if (Number.isFinite(rates) && rates > 0) {
      matrix.IDR = rates
    }
    return matrix
  }

  const matrix: ForexRatesMap = { USD: 1 }
  for (const [key, value] of Object.entries(rates || {})) {
    const normalizedKey = normalizeCurrencyCode(key)
    const numericValue = Number(value)
    if (normalizedKey && Number.isFinite(numericValue) && numericValue > 0) {
      matrix[normalizedKey] = numericValue
    }
  }
  return matrix
}

function resolveRate(code: string, matrix: ForexRatesMap): number | null {
  const normalized = normalizeCurrencyCode(code)
  if (normalized === 'USD') return 1
  const direct = matrix[normalized]
  if (typeof direct === 'number' && Number.isFinite(direct) && direct > 0) return direct
  return null
}

export function hasForexRate(
  currency: string,
  rates: ForexRatesMap | number = MINIMAL_USD_RATES
): boolean {
  const normalized = normalizeCurrencyCode(currency)
  if (normalized === 'USD') return true
  const matrix = normalizeRateMatrix(rates)
  return resolveRate(normalized, matrix) !== null
}

/** Detects whether a conversion rate is missing for a currency pair. */
export function isForexRateMissing(
  fromCurrency: string,
  toCurrency: string,
  rates: ForexRatesMap | number = MINIMAL_USD_RATES
): boolean {
  const from = normalizeCurrencyCode(fromCurrency)
  const to = normalizeCurrencyCode(toCurrency)
  if (from === to) return false
  const matrix = normalizeRateMatrix(rates)
  return resolveRate(from, matrix) === null || resolveRate(to, matrix) === null
}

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
  options?: { showSign?: boolean; compact?: boolean; decimals?: number }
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

  if (invalidInputCode) {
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

/**
 * Safe conversion that returns null when a required rate is missing.
 * Rates are interpreted as USD-base matrix values (1 USD = rate[currency]).
 */
export function convertAmountSafe(
  amount: number,
  fromCurrency: CurrencyCode | string,
  toCurrency: CurrencyCode | string,
  rates: ForexRatesMap | number = MINIMAL_USD_RATES
): number | null {
  const numericAmount = toFiniteNumber(amount)
  if (!numericAmount) return 0

  const from = normalizeCurrencyCode(fromCurrency)
  const to = normalizeCurrencyCode(toCurrency)
  if (from === to) return numericAmount

  const matrix = normalizeRateMatrix(rates)
  const fromRate = resolveRate(from, matrix)
  const toRate = resolveRate(to, matrix)

  if (!fromRate || !toRate) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn(`[currency] Missing forex rate for ${from}->${to}`)
    }
    return null
  }

  return (numericAmount / fromRate) * toRate
}

/**
 * Internal-only legacy compatibility conversion.
 *
 * Prefer `convertAmountSafe` for financial/domain math so missing rates can be
 * handled explicitly. This wrapper returns 0 when a cross-currency rate is
 * missing (and never invents magic rates for unknown currencies), which can
 * hide data-quality issues if used in totals without checking `hasForexRate`.
 *
 * @internal Legacy/internal-only; not exported. Use convertAmountSafe.
 * @deprecated Use convertAmountSafe; this returns 0 on missing FX rate.
 */
function convertAmount(
  amount: number,
  fromCurrency: CurrencyCode | string,
  toCurrency: CurrencyCode | string,
  rates: ForexRatesMap | number = MINIMAL_USD_RATES
): number {
  const converted = convertAmountSafe(amount, fromCurrency, toCurrency, rates)
  return converted === null ? 0 : converted
}

export function tryConvertAmount(
  amount: number,
  fromCurrency: CurrencyCode | string,
  toCurrency: CurrencyCode | string,
  rates: ForexRatesMap | number = MINIMAL_USD_RATES
): number | null {
  return convertAmountSafe(amount, fromCurrency, toCurrency, rates)
}

/**
 * Internal-only legacy cross-rate helper.
 *
 * @internal Legacy/internal-only; not exported. Prefer convertAmountSafe/explicit null handling.
 * @deprecated Returns 0 on missing rate; prefer convertAmountSafe/explicit null handling.
 */
function getCrossRate(
  fromCurrency: CurrencyCode | string,
  toCurrency: CurrencyCode | string,
  rates: ForexRatesMap = MINIMAL_USD_RATES
): number {
  const from = normalizeCurrencyCode(fromCurrency)
  const to = normalizeCurrencyCode(toCurrency)
  if (from === to) return 1
  return convertAmount(1, from, to, rates)
}

export function formatNaturalForexRate(
  fromCurrency: string,
  toCurrency: string,
  exchangeRateUsed: number
): {
  baseCurrency: string
  quoteCurrency: string
  rateValue: number
  formattedText: string
} {
  const from = normalizeCurrencyCode(fromCurrency)
  const to = normalizeCurrencyCode(toCurrency)
  const rawRate = Number(exchangeRateUsed)

  if (from === to) {
    return {
      baseCurrency: from,
      quoteCurrency: to,
      rateValue: 1,
      formattedText: `1 ${from} = 1 ${to}`,
    }
  }

  if (!Number.isFinite(rawRate) || rawRate <= 0) {
    return {
      baseCurrency: from,
      quoteCurrency: to,
      rateValue: 0,
      formattedText: `1 ${from} = ? ${to}`,
    }
  }

  // Smart direction: show "1 stronger = N weaker" using USD unit values when available.
  // rawRate is interpreted as "from -> to" rate in the existing call sites; prefer
  // cross-rate logic via rates map in getNaturalPairInfo instead when possible.
  if (rawRate < 1) {
    const invRate = 1 / rawRate
    return {
      baseCurrency: to,
      quoteCurrency: from,
      rateValue: invRate,
      formattedText: `1 ${to} = ${formatCurrency(invRate, from)}`,
    }
  }

  return {
    baseCurrency: from,
    quoteCurrency: to,
    rateValue: rawRate,
    formattedText: `1 ${from} = ${formatCurrency(rawRate, to)}`,
  }
}

/**
 * Format a currency pair using USD-base rates with "1 stronger = N weaker" rule.
 */
export function formatSmartForexPair(
  baseCurrency: string,
  quoteCurrency: string,
  rates: ForexRatesMap = MINIMAL_USD_RATES
): string {
  const base = normalizeCurrencyCode(baseCurrency)
  const quote = normalizeCurrencyCode(quoteCurrency)
  if (base === quote) return `1 ${base} = 1 ${quote}`

  const matrix = normalizeRateMatrix(rates)
  const baseRate = resolveRate(base, matrix)
  const quoteRate = resolveRate(quote, matrix)
  if (!baseRate || !quoteRate) return `1 ${base} = ? ${quote}`

  const baseUnitInUSD = base === 'USD' ? 1 : 1 / baseRate
  const quoteUnitInUSD = quote === 'USD' ? 1 : 1 / quoteRate

  if (baseUnitInUSD >= quoteUnitInUSD) {
    // 1 base = (quoteRate/baseRate) quote
    const rate = quoteRate / baseRate
    return `1 ${base} = ${formatCurrency(rate, quote)}`
  } else {
    // 1 quote = (baseRate/quoteRate) base
    const rate = baseRate / quoteRate
    return `1 ${quote} = ${formatCurrency(rate, base)}`
  }
}

export function getNaturalPairInfo(
  fromCurrency: string,
  toCurrency: string,
  rates: ForexRatesMap = MINIMAL_USD_RATES
) {
  const from = normalizeCurrencyCode(fromCurrency)
  const to = normalizeCurrencyCode(toCurrency)

  if (from === to) {
    return {
      baseCurrency: from,
      quoteCurrency: to,
      isFromBase: true,
      defaultRate: 1,
      calculateReceived: (sent: number) => sent,
      calculateSent: (recv: number) => recv,
      calculateNaturalRate: () => 1,
    }
  }

  if (from === 'IDR' || to === 'IDR') {
    const foreign = from === 'IDR' ? to : from
    const idrPerForeign = getCrossRate(foreign, 'IDR', rates)
    const isFromIdr = from === 'IDR'

    return {
      baseCurrency: foreign,
      quoteCurrency: 'IDR',
      isFromBase: !isFromIdr,
      defaultRate: idrPerForeign > 0 ? idrPerForeign : 0,
      calculateReceived: (sent: number, naturalRate: number) => {
        if (!naturalRate || naturalRate <= 0) return 0
        return isFromIdr ? sent / naturalRate : sent * naturalRate
      },
      calculateSent: (recv: number, naturalRate: number) => {
        if (!naturalRate || naturalRate <= 0) return 0
        return isFromIdr ? recv * naturalRate : recv / naturalRate
      },
      calculateNaturalRate: (sent: number, recv: number) => {
        if (!sent || !recv || recv <= 0 || sent <= 0) return 0
        return isFromIdr ? sent / recv : recv / sent
      },
    }
  }

  const fromRate = getCrossRate(from, 'USD', rates)
  const toRate = getCrossRate(to, 'USD', rates)
  const base =
    from === 'USD' || to === 'USD'
      ? 'USD'
      : fromRate > 0 && toRate > 0
        ? fromRate <= toRate
          ? from
          : to
        : from
  const quote = base === from ? to : from
  const defaultRate = getCrossRate(base, quote, rates)
  const isFromBase = from === base

  return {
    baseCurrency: base,
    quoteCurrency: quote,
    isFromBase,
    defaultRate: defaultRate > 0 ? defaultRate : 0,
    calculateReceived: (sent: number, naturalRate: number) => {
      if (!naturalRate || naturalRate <= 0) return 0
      return isFromBase ? sent * naturalRate : sent / naturalRate
    },
    calculateSent: (recv: number, naturalRate: number) => {
      if (!naturalRate || naturalRate <= 0) return 0
      return isFromBase ? recv / naturalRate : recv * naturalRate
    },
    calculateNaturalRate: (sent: number, recv: number) => {
      if (!sent || !recv || recv <= 0 || sent <= 0) return 0
      return isFromBase ? recv / sent : sent / recv
    },
  }
}

export function parseFormattedNumber(input: string): number {
  const cleaned = input.replace(/[^0-9.-]+/g, '')
  const num = parseFloat(cleaned)
  return Number.isNaN(num) ? 0 : num
}
