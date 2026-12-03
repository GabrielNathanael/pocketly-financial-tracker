/**
 * Currency codes are ISO 4217-like 3-letter strings.
 * `KnownCurrencyCode` is the strict union for fully supported currencies.
 * `CurrencyCode`/`IsoCurrencyCode` are extensible for forward-compatible ISO codes
 * without losing autocomplete for known currencies.
 */
export type KnownCurrencyCode = 'IDR' | 'USD' | 'SGD'
export type IsoCurrencyCode = KnownCurrencyCode | (string & {})
/**
 * Backward-compatible currency type name.
 * Widened to IsoCurrencyCode so app/DB flows can carry any valid ISO code
 * while keeping KnownCurrencyCode for stricter known-currency logic.
 */
export type CurrencyCode = IsoCurrencyCode

export interface CurrencyConfig {
  code: string
  symbol: string
  name: string
  /** Minor-unit digits used for display/rounding (e.g. IDR 0, USD 2). */
  decimals: number
  /** ISO 4217 numeric minor units; defaults to decimals for known currencies. */
  minorUnit?: number
  locale?: string
}

const KNOWN_CURRENCY_CONFIG: Record<KnownCurrencyCode, CurrencyConfig> = {
  IDR: {
    code: 'IDR',
    symbol: 'Rp',
    name: 'Indonesian Rupiah',
    decimals: 0,
    minorUnit: 0,
    locale: 'id-ID',
  },
  USD: {
    code: 'USD',
    symbol: '$',
    name: 'US Dollar',
    decimals: 2,
    minorUnit: 2,
    locale: 'en-US',
  },
  SGD: {
    code: 'SGD',
    symbol: 'S$',
    name: 'Singapore Dollar',
    decimals: 2,
    minorUnit: 2,
    locale: 'en-SG',
  },
}

/**
 * Common ISO 4217 currencies for pickers and metadata lookup.
 * Known currencies are included and remain fully configured.
 */
export const ISO_CURRENCY_OPTIONS: CurrencyConfig[] = [
  KNOWN_CURRENCY_CONFIG.IDR,
  KNOWN_CURRENCY_CONFIG.USD,
  KNOWN_CURRENCY_CONFIG.SGD,
  { code: 'EUR', symbol: '€', name: 'Euro', decimals: 2, minorUnit: 2, locale: 'de-DE' },
  { code: 'GBP', symbol: '£', name: 'British Pound', decimals: 2, minorUnit: 2, locale: 'en-GB' },
  { code: 'JPY', symbol: '¥', name: 'Japanese Yen', decimals: 0, minorUnit: 0, locale: 'ja-JP' },
  { code: 'AUD', symbol: 'A$', name: 'Australian Dollar', decimals: 2, minorUnit: 2, locale: 'en-AU' },
  { code: 'CAD', symbol: 'C$', name: 'Canadian Dollar', decimals: 2, minorUnit: 2, locale: 'en-CA' },
  { code: 'CHF', symbol: 'CHF', name: 'Swiss Franc', decimals: 2, minorUnit: 2, locale: 'de-CH' },
  { code: 'CNY', symbol: '¥', name: 'Chinese Yuan', decimals: 2, minorUnit: 2, locale: 'zh-CN' },
  { code: 'HKD', symbol: 'HK$', name: 'Hong Kong Dollar', decimals: 2, minorUnit: 2, locale: 'en-HK' },
  { code: 'NZD', symbol: 'NZ$', name: 'New Zealand Dollar', decimals: 2, minorUnit: 2, locale: 'en-NZ' },
  { code: 'MYR', symbol: 'RM', name: 'Malaysian Ringgit', decimals: 2, minorUnit: 2, locale: 'ms-MY' },
  { code: 'THB', symbol: '฿', name: 'Thai Baht', decimals: 2, minorUnit: 2, locale: 'th-TH' },
  { code: 'PHP', symbol: '₱', name: 'Philippine Peso', decimals: 2, minorUnit: 2, locale: 'en-PH' },
  { code: 'VND', symbol: '₫', name: 'Vietnamese Dong', decimals: 0, minorUnit: 0, locale: 'vi-VN' },
  { code: 'KRW', symbol: '₩', name: 'South Korean Won', decimals: 0, minorUnit: 0, locale: 'ko-KR' },
  { code: 'INR', symbol: '₹', name: 'Indian Rupee', decimals: 2, minorUnit: 2, locale: 'en-IN' },
  { code: 'AED', symbol: 'AED', name: 'UAE Dirham', decimals: 2, minorUnit: 2, locale: 'ar-AE' },
  { code: 'SAR', symbol: 'SAR', name: 'Saudi Riyal', decimals: 2, minorUnit: 2, locale: 'ar-SA' },
  { code: 'BRL', symbol: 'R$', name: 'Brazilian Real', decimals: 2, minorUnit: 2, locale: 'pt-BR' },
  { code: 'MXN', symbol: 'MX$', name: 'Mexican Peso', decimals: 2, minorUnit: 2, locale: 'es-MX' },
  { code: 'ZAR', symbol: 'R', name: 'South African Rand', decimals: 2, minorUnit: 2, locale: 'en-ZA' },
  { code: 'TRY', symbol: '₺', name: 'Turkish Lira', decimals: 2, minorUnit: 2, locale: 'tr-TR' },
  { code: 'SEK', symbol: 'kr', name: 'Swedish Krona', decimals: 2, minorUnit: 2, locale: 'sv-SE' },
  { code: 'NOK', symbol: 'kr', name: 'Norwegian Krone', decimals: 2, minorUnit: 2, locale: 'nb-NO' },
  { code: 'DKK', symbol: 'kr', name: 'Danish Krone', decimals: 2, minorUnit: 2, locale: 'da-DK' },
  { code: 'PLN', symbol: 'zł', name: 'Polish Zloty', decimals: 2, minorUnit: 2, locale: 'pl-PL' },
  { code: 'TWD', symbol: 'NT$', name: 'New Taiwan Dollar', decimals: 2, minorUnit: 2, locale: 'zh-TW' },
  { code: 'BND', symbol: 'B$', name: 'Brunei Dollar', decimals: 2, minorUnit: 2, locale: 'ms-BN' },
  { code: 'KHR', symbol: '៛', name: 'Cambodian Riel', decimals: 2, minorUnit: 2, locale: 'km-KH' },
  { code: 'LAK', symbol: '₭', name: 'Lao Kip', decimals: 0, minorUnit: 0, locale: 'lo-LA' },
  { code: 'MMK', symbol: 'Ks', name: 'Myanmar Kyat', decimals: 0, minorUnit: 0, locale: 'my-MM' },
  { code: 'MOP', symbol: 'MOP$', name: 'Macanese Pataca', decimals: 2, minorUnit: 2, locale: 'zh-MO' },
  { code: 'PKR', symbol: '₨', name: 'Pakistani Rupee', decimals: 2, minorUnit: 2, locale: 'ur-PK' },
  { code: 'BDT', symbol: '৳', name: 'Bangladeshi Taka', decimals: 2, minorUnit: 2, locale: 'bn-BD' },
  { code: 'LKR', symbol: 'Rs', name: 'Sri Lankan Rupee', decimals: 2, minorUnit: 2, locale: 'si-LK' },
  { code: 'NPR', symbol: 'Rs', name: 'Nepalese Rupee', decimals: 2, minorUnit: 2, locale: 'ne-NP' },
  { code: 'QAR', symbol: 'QAR', name: 'Qatari Riyal', decimals: 2, minorUnit: 2, locale: 'ar-QA' },
  { code: 'KWD', symbol: 'KD', name: 'Kuwaiti Dinar', decimals: 3, minorUnit: 3, locale: 'ar-KW' },
  { code: 'BHD', symbol: 'BD', name: 'Bahraini Dinar', decimals: 3, minorUnit: 3, locale: 'ar-BH' },
  { code: 'OMR', symbol: 'OMR', name: 'Omani Rial', decimals: 3, minorUnit: 3, locale: 'ar-OM' },
  { code: 'JOD', symbol: 'JD', name: 'Jordanian Dinar', decimals: 3, minorUnit: 3, locale: 'ar-JO' },
  { code: 'ILS', symbol: '₪', name: 'Israeli New Shekel', decimals: 2, minorUnit: 2, locale: 'he-IL' },
  { code: 'EGP', symbol: 'E£', name: 'Egyptian Pound', decimals: 2, minorUnit: 2, locale: 'ar-EG' },
  { code: 'NGN', symbol: '₦', name: 'Nigerian Naira', decimals: 2, minorUnit: 2, locale: 'en-NG' },
  { code: 'KES', symbol: 'KSh', name: 'Kenyan Shilling', decimals: 2, minorUnit: 2, locale: 'en-KE' },
  { code: 'GHS', symbol: 'GH₵', name: 'Ghanaian Cedi', decimals: 2, minorUnit: 2, locale: 'en-GH' },
  { code: 'MAD', symbol: 'MAD', name: 'Moroccan Dirham', decimals: 2, minorUnit: 2, locale: 'ar-MA' },
  { code: 'RUB', symbol: '₽', name: 'Russian Ruble', decimals: 2, minorUnit: 2, locale: 'ru-RU' },
  { code: 'UAH', symbol: '₴', name: 'Ukrainian Hryvnia', decimals: 2, minorUnit: 2, locale: 'uk-UA' },
  { code: 'CZK', symbol: 'Kč', name: 'Czech Koruna', decimals: 2, minorUnit: 2, locale: 'cs-CZ' },
  { code: 'HUF', symbol: 'Ft', name: 'Hungarian Forint', decimals: 2, minorUnit: 2, locale: 'hu-HU' },
  { code: 'RON', symbol: 'lei', name: 'Romanian Leu', decimals: 2, minorUnit: 2, locale: 'ro-RO' },
  { code: 'BGN', symbol: 'лв', name: 'Bulgarian Lev', decimals: 2, minorUnit: 2, locale: 'bg-BG' },
  { code: 'ISK', symbol: 'kr', name: 'Icelandic Króna', decimals: 0, minorUnit: 0, locale: 'is-IS' },
  { code: 'CLP', symbol: 'CLP$', name: 'Chilean Peso', decimals: 0, minorUnit: 0, locale: 'es-CL' },
  { code: 'COP', symbol: 'COL$', name: 'Colombian Peso', decimals: 2, minorUnit: 2, locale: 'es-CO' },
  { code: 'PEN', symbol: 'S/', name: 'Peruvian Sol', decimals: 2, minorUnit: 2, locale: 'es-PE' },
  { code: 'ARS', symbol: 'AR$', name: 'Argentine Peso', decimals: 2, minorUnit: 2, locale: 'es-AR' },
  { code: 'UYU', symbol: '$U', name: 'Uruguayan Peso', decimals: 2, minorUnit: 2, locale: 'es-UY' },
  { code: 'FJD', symbol: 'FJ$', name: 'Fijian Dollar', decimals: 2, minorUnit: 2, locale: 'en-FJ' },
  { code: 'PGK', symbol: 'K', name: 'Papua New Guinean Kina', decimals: 2, minorUnit: 2, locale: 'en-PG' },
]

const ISO_CURRENCY_CATALOG: Record<string, CurrencyConfig> = Object.fromEntries(
  ISO_CURRENCY_OPTIONS.map((currency) => [currency.code, currency])
)

/** Known/supported currencies kept for backward compatibility. */
export const SUPPORTED_CURRENCIES: Record<KnownCurrencyCode, CurrencyConfig> = KNOWN_CURRENCY_CONFIG

export const KNOWN_CURRENCY_CODES: KnownCurrencyCode[] = ['IDR', 'USD', 'SGD']
/** Backward-compatible export; currently known currencies. */
export const CURRENCY_CODES: KnownCurrencyCode[] = [...KNOWN_CURRENCY_CODES]
export const CURRENCIES = CURRENCY_CODES

export const CURRENCY_LIST: CurrencyConfig[] = Object.values(SUPPORTED_CURRENCIES)

export const DEFAULT_CURRENCY: KnownCurrencyCode = 'IDR'

export function isKnownCurrencyCode(code: string): code is KnownCurrencyCode {
  return code in SUPPORTED_CURRENCIES
}

export function normalizeCurrencyCode(code?: string | null): string {
  return String(code || DEFAULT_CURRENCY).trim().toUpperCase()
}

/**
 * Strict currency normalization for data parsing/validation.
 * Returns null when code is missing/empty/invalid format instead of masking to IDR.
 */
export function normalizeCurrencyCodeStrict(code?: string | null): string | null {
  if (code == null) return null;
  const normalized = String(code).trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(normalized)) return null;
  return normalized;
}

/** Alias for strict normalization; returns null for missing/invalid currency codes. */
export function normalizeCurrencyCodeOrNull(code?: string | null): string | null {
  return normalizeCurrencyCodeStrict(code);
}

export function isValidCurrencyCodeFormat(code?: string | null): code is string {
  return normalizeCurrencyCodeStrict(code) !== null;
}

/** True when code is in the app's supported/common ISO currency catalog (aligned with DB seeded currencies). */
export function isSupportedAppCurrencyCode(code?: string | null): code is string {
  const normalized = normalizeCurrencyCodeStrict(code);
  return !!normalized && normalized in ISO_CURRENCY_CATALOG;
}

function getDefaultIsoCurrencyConfig(code: string): CurrencyConfig {
  const normalized = normalizeCurrencyCode(code)
  return {
    code: normalized || DEFAULT_CURRENCY,
    symbol: normalized || DEFAULT_CURRENCY,
    name: normalized || 'Unknown Currency',
    decimals: 2,
    minorUnit: 2,
  }
}

/**
 * Returns config for known/common ISO currencies, or a safe generated config for unknown ISO codes.
 * Unknown currencies never inherit IDR formatting/symbols.
 */
export function getCurrencyConfig(code?: string | null): CurrencyConfig {
  const normalized = normalizeCurrencyCode(code)
  const known = SUPPORTED_CURRENCIES[normalized as KnownCurrencyCode]
  if (known) return known

  const common = ISO_CURRENCY_CATALOG[normalized]
  if (common) return common

  return getDefaultIsoCurrencyConfig(normalized)
}

export interface CurrencyOption extends CurrencyConfig {
  label: string;
}

/**
 * Picker options including known + common ISO currencies, deduped, with IDR/USD/SGD first.
 * Extra codes can be appended (e.g. existing user data) while preserving order and dedupe.
 */
export function getCurrencyPickerOptions(extraCodes: Array<string | null | undefined> = []): CurrencyConfig[] {
  const options: CurrencyConfig[] = []
  const seen = new Set<string>()

  const append = (code?: string | null) => {
    const normalized = normalizeCurrencyCode(code)
    if (!normalized || seen.has(normalized)) return
    seen.add(normalized)
    options.push(getCurrencyConfig(normalized))
  }

  for (const currency of ISO_CURRENCY_OPTIONS) append(currency.code)
  for (const code of extraCodes) append(code)

  return options
}

/** Picker options with display label (`CODE - Name`) for searchable selects/filters. */
export function getCurrencyOptions(extraCodes: Array<string | null | undefined> = []): CurrencyOption[] {
  return getCurrencyPickerOptions(extraCodes).map((currency) => ({
    ...currency,
    label: `${currency.code} - ${currency.name}`,
  }))
}
