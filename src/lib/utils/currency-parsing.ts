/**
 * Parsing helpers for formatted currency/number input (pure).
 * Internal sub-module of `./currency` — prefer importing from there.
 */

export function parseFormattedNumber(input: string): number {
  const cleaned = input.replace(/[^0-9.-]+/g, '')
  const num = parseFloat(cleaned)
  return Number.isNaN(num) ? 0 : num
}
