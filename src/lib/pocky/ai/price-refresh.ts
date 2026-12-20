/**
 * Scope detection for the refresh draft.
 *
 * "assets" refreshes the cached stock/crypto/ETF prices, "forex" refreshes the
 * shared exchange-rate cache (kurs). Pure string work, so it runs both in the
 * orchestrator and in node:test (tests/pocky-price-refresh.test.mjs).
 */

import { normalizePockyText } from "./router.ts";

export type PriceRefreshScope = "assets" | "forex";

/** Asset-price phrasings ("refresh harga saham terbaru"). */
const ASSET_REFRESH_VERBS = [
  "refresh harga",
  "update harga",
  "perbarui harga",
  "ambil harga terbaru",
  "refresh market prices",
  "update market prices",
  "refresh prices",
  "update prices",
] as const;

/**
 * Exchange-rate phrasings ("refresh kurs", "update kurs dolar"). Checked
 * before the asset verbs: the two lists never share a prefix.
 */
const FOREX_REFRESH_VERBS = [
  "refresh kurs",
  "update kurs",
  "perbarui kurs",
  "ambil kurs terbaru",
  "kurs terbaru",
  "sinkron kurs",
  "sync kurs",
  "refresh exchange rate",
  "refresh exchange rates",
  "update exchange rate",
  "update exchange rates",
  "sync exchange rate",
  "sync exchange rates",
] as const;

function startsWithVerb(normalized: string, verbs: readonly string[]): boolean {
  return verbs.some((verb) => normalized === verb || normalized.startsWith(`${verb} `));
}

/**
 * Which refresh a message asks for, or null when it is not a refresh request.
 * The scope is a prefix decision: a message that starts with the asset verb
 * stays an asset refresh even if it also mentions kurs.
 */
export function detectPriceRefreshScope(message: string): PriceRefreshScope | null {
  const normalized = normalizePockyText(message ?? "");
  if (!normalized) return null;
  if (startsWithVerb(normalized, FOREX_REFRESH_VERBS)) return "forex";
  if (startsWithVerb(normalized, ASSET_REFRESH_VERBS)) return "assets";
  return null;
}
