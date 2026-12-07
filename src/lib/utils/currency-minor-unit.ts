/**
 * Minor-unit handling for currency amounts (pure).
 * Internal sub-module of `./currency` — prefer importing from there.
 */
import { DEFAULT_CURRENCY, getCurrencyConfig } from "@/lib/constants/currencies";

/** Shared within the currency sub-modules only; not re-exported by `./currency`. */
export function toFiniteNumber(amount: number | null | undefined): number {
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
