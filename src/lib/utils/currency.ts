/**
 * Barrel for the currency sub-modules (pure functions only):
 * - `./currency-format`      — Intl formatting & compact labels
 * - `./currency-convert`     — USD-base forex rates, conversion, pair info
 * - `./currency-minor-unit`  — minor-unit rounding/scaling
 * - `./currency-parsing`     — parsing formatted numbers
 *
 * This file re-exports exactly the names it historically exported, so
 * existing `@/lib/utils/currency` imports are unchanged.
 */
export type { CurrencyCode } from "@/lib/constants/currencies";
export {
  isValidCurrencyCodeFormat,
  normalizeCurrencyCodeOrNull,
  normalizeCurrencyCodeStrict,
} from "@/lib/constants/currencies";

export type { ForexRatesMap } from "./currency-convert";
export {
  convertAmountSafe,
  formatNaturalForexRate,
  formatSmartForexPair,
  getDefaultForexRate,
  getNaturalPairInfo,
  getRequiredForexCurrencies,
  hasForexRate,
  isForexRateMissing,
  tryConvertAmount,
} from "./currency-convert";

export {
  formatCurrency,
  formatCurrencyCompactAxis,
} from "./currency-format";

export {
  fromMinorUnits,
  getCurrencyMinorUnit,
  getMinorUnit,
  roundMoney,
  toMinorUnits,
} from "./currency-minor-unit";

export { parseFormattedNumber } from "./currency-parsing";
