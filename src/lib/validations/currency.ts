import { z } from 'zod'
import { DEFAULT_CURRENCY, normalizeCurrencyCode } from '@/lib/constants/currencies'

/**
 * Accept any ISO 4217-like 3-letter currency code.
 * Normalized to uppercase. DB/FK and domain rules remain the source of truth for
 * whether a specific currency is supported in a given context.
 */
export const currencyCodeSchema = z
  .string()
  .trim()
  .min(3, 'Invalid currency code')
  .max(3, 'Invalid currency code')
  .transform((value) => normalizeCurrencyCode(value))
  .refine((value) => /^[A-Z]{3}$/.test(value), 'Invalid currency code')

export const optionalCurrencyCodeSchema = currencyCodeSchema.optional()

export const defaultedCurrencyCodeSchema = currencyCodeSchema.default(DEFAULT_CURRENCY)
