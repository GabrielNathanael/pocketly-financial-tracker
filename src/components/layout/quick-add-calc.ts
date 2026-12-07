import { getCurrencyMinorUnit } from "@/lib/utils/currency";
import {
  getItemBaseTotal as getSharedItemBaseTotal,
  getItemTotal as getSharedItemTotal,
} from "@/lib/utils/transaction-items";
import type { ItemRow } from "./quick-add-items-breakdown";

export function getCurrencyFactor(currency: string): number {
  return 10 ** getCurrencyMinorUnit(currency);
}

export function roundToCurrency(value: number, currency: string): number {
  const factor = getCurrencyFactor(currency);
  return Math.round(value * factor) / factor;
}

// Line total for one row: prefer the printed subtotal copied from the
// receipt (already rounded by POS), otherwise fall back to qty * price
// rounded to the currency's decimals.
export function getItemTotal(item: ItemRow, currency: string): number {
  return getSharedItemTotal(item, currency);
}

// Basis diskon selalu harga asli (qty × price), bukan `subtotal` OCR,
// karena subtotal adalah hasil akhir yang sudah dipotong / dibulatkan.
// Shared rounded-base helper (lib/utils/transaction-items) — same rule as
// the edit form and detail view.
export function getItemBaseTotal(item: ItemRow, currency: string): number {
  return getSharedItemBaseTotal(item, currency);
}

export function getDiscountedTotal(
  item: ItemRow,
  mode: "%" | "amount",
  raw: string,
  currency: string,
): number {
  const base = getItemBaseTotal(item, currency);
  const value = parseFloat(raw) || 0;
  if (base <= 0 || value <= 0) return base;
  const result = mode === "%" ? base * (1 - value / 100) : base - value;
  return roundToCurrency(Math.max(0, result), currency);
}

export interface KeypadResult {
  nextAmountStr: string | null;
  limitHit: boolean;
}

// Pure core of the parent's handleKeypadPress. USD/SGD use minor units
// (typing appends cents); every other currency appends whole digits with
// a 12-character cap. `nextAmountStr === null` means "leave amount as is"
// (either a no-op key or the limit case, distinguished by `limitHit`).
export function applyKeypadPress(
  amountStr: string,
  val: string,
  currency: string,
): KeypadResult {
  const usesMinorUnits = currency === "USD" || currency === "SGD";
  if (usesMinorUnits && /^\d+$/.test(val)) {
    const digits =
      `${amountStr.replace(/\D/g, "")}${val}`.replace(/^0+/, "") || "0";
    const nextAmount =
      digits.length <= 2
        ? `0.${digits.padStart(2, "0")}`
        : `${digits.slice(0, -2)}.${digits.slice(-2)}`;
    return { nextAmountStr: nextAmount, limitHit: false };
  }

  if (amountStr === "0") {
    if (val === "000") return { nextAmountStr: null, limitHit: false };
    return { nextAmountStr: val, limitHit: false };
  }

  if (amountStr.length >= 12) {
    return { nextAmountStr: null, limitHit: true };
  }
  return { nextAmountStr: `${amountStr}${val}`, limitHit: false };
}

// Pure core of the parent's handleKeypadBackspace.
export function applyKeypadBackspace(
  amountStr: string,
  currency: string,
): KeypadResult {
  if (currency === "USD" || currency === "SGD") {
    const digits = amountStr.replace(/\D/g, "").slice(0, -1) || "0";
    return {
      nextAmountStr:
        digits.length <= 2
          ? `0.${digits.padStart(2, "0")}`
          : `${digits.slice(0, -2)}.${digits.slice(-2)}`,
      limitHit: false,
    };
  }
  if (amountStr.length <= 1) {
    return { nextAmountStr: "0", limitHit: false };
  }
  return { nextAmountStr: amountStr.slice(0, -1), limitHit: false };
}
