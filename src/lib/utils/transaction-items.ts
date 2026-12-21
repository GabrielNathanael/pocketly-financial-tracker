import { formatCurrency, getCurrencyMinorUnit } from "@/lib/utils/currency";
import { findBracketTag } from "@/lib/utils/bracket-tags";

/**
 * Shared helpers for the `[Items: ...]` compound description format.
 *
 * Storage examples:
 * - Legacy (no qty):            `Beras (Rp 75.000), Gula (Rp 20.000)`
 * - With qty (paren = UNIT):    `KOL BEIJING x0.414 (Rp 24.900), TAHU x4 (Rp 2.000)`
 * - With qty + printed subtotal: `KOL BEIJING x0.414 (Rp 24.900) = Rp 10.309`
 *
 * The `= Rp SUBTOTAL` suffix is the line total AS PRINTED on the receipt
 * (already rounded by the POS), copied from OCR. It must be stored explicitly
 * so weighed items (0.414 x 24.900 = 10.308,6 on paper 10.309) survive the
 * round-trip create -> detail -> edit without a 0,4 stale remainder.
 */

export interface TransactionItem {
  name: string;
  /** Plain string number, dot decimal e.g. "0.414" / "4" / "1" */
  quantity: string;
  /** Unit price as plain string number e.g. "24900" */
  price: string;
  /** Printed line total as plain string number, if stored */
  subtotal?: string;
  /**
   * Input mode of the per-item discount panel ("%" or nominal "amount").
   * Metadata only: the net line total lives in `subtotal`, so old rows
   * without this field still parse (the form falls back to "%").
   */
  discountMode?: "%" | "amount";
  /**
   * True when this row belongs to a transaction recorded from Split Bill
   * ("catat porsi saya"). The flag is written into the JSONB items column so
   * the summary knows the stored charges are MY portion, not the full receipt.
   */
  portion?: boolean;
  /** Number of people sharing this line item (for split/patungan). Optional. */
  shareCount?: string;
  /** User's own portion of this line item (manual / rounded override). Optional. */
  mySubtotal?: string;
}

/**
 * Reverse-parse angka dari string hasil formatCurrency, misal "Rp 6.000",
 * "$6.00", atau "S$1.340,50". HARUS sinkron dengan formatCurrency:
 * - IDR (id-ID): titik = pemisah ribuan, koma = desimal
 * - USD/SGD (en-US/en-SG): koma = pemisah ribuan, titik = desimal
 */
export function parseFormattedPriceToPlainString(raw: string): string {
  const s = raw.trim();
  const isUsdOrSgd = /^\$|^S\$|USD|SGD/i.test(s);

  let numeric = s.replace(/[^0-9.,-]/g, "");

  if (isUsdOrSgd) {
    numeric = numeric.replace(/,/g, "");
  } else {
    numeric = numeric.replace(/\./g, "").replace(",", ".");
  }

  const num = parseFloat(numeric);
  return isNaN(num) ? "" : String(num);
}

/**
 * Line total for one row: prefer the printed subtotal copied from the
 * receipt, otherwise fall back to qty * price rounded to the currency's
 * decimals (IDR -> whole rupiah, USD/SGD -> cents).
 *
 * The fallback rounding matters for legacy rows saved before the explicit
 * `= Rp SUBTOTAL` suffix existed: `KOL BEIJING x0.414 (Rp 24.900)` has no
 * stored subtotal, so 0.414 * 24.900 = 10.308,6 must round to 10.309
 * (as the POS printed) instead of showing Rp 10.308,60.
 */
export function getItemTotal(
  item: TransactionItem,
  currency: string = "IDR",
): number {
  const printed = parseFloat(item.subtotal ?? "");
  if (!isNaN(printed) && printed > 0) return printed;
  const qRaw = parseFloat(item.quantity);
  const q = Number.isFinite(qRaw) && qRaw > 0 ? qRaw : 1;
  const p = parseFloat(item.price) || 0;
  const factor = 10 ** getCurrencyMinorUnit(currency);
  return Math.round(q * p * factor) / factor;
}

/**
 * Original line amount before any printed/override subtotal, rounded to the
 * currency's minor unit (IDR -> whole rupiah, USD/SGD -> cents). This is the
 * comparison basis for discount detection — never a replacement for the
 * stored/printed subtotal, which always wins for the line total itself.
 */
export function getItemBaseTotal(
  item: TransactionItem,
  currency: string = "IDR",
): number {
  const qRaw = parseFloat(item.quantity);
  const q = Number.isFinite(qRaw) && qRaw > 0 ? qRaw : 1;
  const p = parseFloat(item.price) || 0;
  const factor = 10 ** getCurrencyMinorUnit(currency);
  return Math.round(q * p * factor) / factor;
}

/**
 * Discount implied by the stored/printed subtotal vs the rounded base,
 * snapped to minor units so float residue (e.g. 0.4000000001) can't leak
 * into the displayed amount.
 */
export function getItemDiscountAmount(
  item: TransactionItem,
  currency: string = "IDR",
): number {
  const factor = 10 ** getCurrencyMinorUnit(currency);
  const discount = getItemBaseTotal(item, currency) - getItemTotal(item, currency);
  return Math.round(discount * factor) / factor;
}

/**
 * True only when the subtotal sits at least one minor unit below the rounded
 * base. POS rounding of weighed items (0.306 x 12.900 = 3.947,40 printed as
 * 3.947) leaves a sub-unit residue that must not be labelled a discount;
 * a real discount / manual subtotal override of >= 1 minor unit still counts.
 */
export function hasItemDiscount(
  item: TransactionItem,
  currency: string = "IDR",
): boolean {
  if (getItemTotal(item, currency) <= 0) return false;
  const factor = 10 ** getCurrencyMinorUnit(currency);
  return Math.round(getItemDiscountAmount(item, currency) * factor) >= 1;
}

/**
 * True when a recorded transaction came from Split Bill's "record my
 * portion" flow. New rows carry `portion: true` on every item; older rows
 * are recognized by the "Split Bill - {title}" description prefix written
 * by buildMyPortionDescriptionFromRows.
 */
export function isPortionTransaction(
  items: TransactionItem[],
  description?: string | null,
): boolean {
  if (items.some((item) => item.portion)) return true;
  return /^split bill\s*-/i.test(String(description ?? "").trim());
}

/**
 * One person's share of `full` split by `shares`, rounded to the currency's
 * minor unit by the digit behind the rounding point: 0-4 down, 5-9 up
 * (IDR: 13900 / 3 = 4633,33 -> 4633; 4633,67 -> 4634). Standard rounding
 * (Math.round), NOT ceil — ceil sent every fraction up.
 */
export function getShareAmount(
  full: number,
  shares: number,
  currency: string = "IDR",
): number {
  const factor = 10 ** getCurrencyMinorUnit(currency);
  return Math.round((full / shares) * factor) / factor;
}

/**
 * User's own portion for a line item.
 * Prefer explicit mySubtotal, else split subtotal by shareCount (rounded),
 * else fall back to the full receipt subtotal.
 */
export function getItemMyTotal(
  item: TransactionItem,
  currency: string = "IDR",
): number {
  const explicit = parseFloat(item.mySubtotal ?? "");
  if (!isNaN(explicit) && explicit > 0) return explicit;

  const full = getItemTotal(item, currency);
  const shares = parseFloat(item.shareCount ?? "");
  if (!isNaN(shares) && shares >= 2) {
    return getShareAmount(full, shares, currency);
  }
  return full;
}

/**
 * True when a draft item row carries no real content: name, price, stored
 * subtotal and manual portion are all blank, and quantity / share count are
 * still at their defaults. Rows of a recorded Split Bill portion (`portion`)
 * always count as content. Used to auto-remove empty rows from the item
 * editors and to keep them out of saved payloads.
 */
export function isEmptyItemRow(item: TransactionItem): boolean {
  if (
    item.name.trim() ||
    item.price.trim() ||
    item.subtotal?.trim() ||
    item.mySubtotal?.trim()
  ) {
    return false;
  }
  const quantity = parseFloat(item.quantity);
  if (Number.isFinite(quantity) && quantity > 0 && quantity !== 1) return false;
  const shares = parseFloat(item.shareCount ?? "");
  if (Number.isFinite(shares) && shares > 1) return false;
  return !item.portion;
}

/**
 * Rescale an explicit `mySubtotal` after the line total changes (per-item
 * discount applied/cleared, subtotal edited, qty/price edited). Without
 * this the stored portion stays at the old gross share and blocks saving
 * even after the amount is adjusted to the discounted portion.
 *
 * - Auto-suggested portions (exactly the share-count suggestion for the
 *   old total) are recomputed as the share of the new total.
 * - Manual overrides are scaled by the same ratio as the line total.
 * Returns the new mySubtotal string, or undefined when the item has no
 * explicit portion to adjust (getItemMyTotal then derives it live).
 */
export function rescaleMySubtotalForNewTotal(
  item: TransactionItem,
  newFullTotal: number,
  currency: string = "IDR",
): string | undefined {
  const explicit = parseFloat(item.mySubtotal ?? "");
  if (!Number.isFinite(explicit) || explicit <= 0) return undefined;
  const oldFull = getItemTotal(item, currency);
  if (oldFull <= 0) return undefined;

  const factor = 10 ** getCurrencyMinorUnit(currency);
  const roundMinor = (v: number) => Math.round(v * factor) / factor;
  const shares = parseFloat(item.shareCount ?? "");
  if (!isNaN(shares) && shares >= 2) {
    const autoShare = getShareAmount(oldFull, shares, currency);
    if (Math.abs(autoShare - explicit) <= 1 / factor) {
      return String(getShareAmount(Math.max(0, newFullTotal), shares, currency));
    }
  }
  return String(roundMinor((explicit * Math.max(0, newFullTotal)) / oldFull));
}

/**
 * Split "[Items: a (Rp 1.000), b (Rp 2.000,50)]" correctly.
 * - Commas inside parentheses (decimal/thousands) are not separators.
 * - Commas inside a `$1,340.50` style subtotal `= $1,340.50` are not separators
 *   because they are not followed by a space.
 * - Commas inside nested share metadata `[÷3, mine Rp 8.334]` are not
 *   separators either — track bracket depth alongside paren depth.
 * - Real separator is `", "` at depth 0.
 */
export function splitItemsRespectingParens(itemsText: string): string[] {
  const result: string[] = [];
  let depth = 0;
  let bracketDepth = 0;
  let current = "";

  for (let i = 0; i < itemsText.length; i++) {
    const ch = itemsText[i];
    if (ch === "(") depth++;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === "[") bracketDepth++;
    if (ch === "]") bracketDepth = Math.max(0, bracketDepth - 1);

    if (ch === "," && depth === 0 && bracketDepth === 0) {
      const next = itemsText[i + 1];
      // Separator only if comma is followed by whitespace (or end).
      // Decimal/thousands commas are followed by a digit: "10.309,60" / "$1,340"
      if (next === " " || next === undefined) {
        result.push(current);
        current = "";
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) result.push(current);
  return result.map((s) => s.trim()).filter(Boolean);
}

function parseSingleItem(raw: string): TransactionItem | null {
  let text = raw.trim();
  if (!text) return null;

  // Per-item share metadata written by formatItemsSummary:
  // " [÷3, mine Rp 8.334]" or " [split, mine Rp 8.334]". Strip it first so
  // the printed-subtotal (`= Rp ...`) capture below doesn't swallow the
  // bracket digits, and so getItemMyTotal can recover the user's portion
  // on the description-only fallback path (JSONB items carry these fields
  // directly). The closing bracket is optional because split-bill
  // descriptions clip the summary at 2000 chars, which can cut it off.
  let shareCount: string | undefined;
  let mySubtotal: string | undefined;
  const shareMatch = text.match(
    /\s*\[(?:÷\s*([0-9]+(?:[.,][0-9]+)?)|split)\s*,\s*mine\s+(.+?)\s*\]?$/i,
  );
  if (shareMatch && shareMatch.index !== undefined) {
    if (shareMatch[1]) shareCount = shareMatch[1].replace(",", ".");
    const mine = parseFormattedPriceToPlainString(shareMatch[2]);
    if (mine) mySubtotal = mine;
    text = text.slice(0, shareMatch.index).trim();
    if (!text) return null;
  }

  let main = text;
  let subtotal: string | undefined;

  // Explicit printed subtotal: ") = Rp 10.309" at the end
  const eqMatch = text.match(/\)\s*=\s*(.+)$/);
  if (eqMatch && eqMatch.index !== undefined) {
    const parsedSub = parseFormattedPriceToPlainString(eqMatch[1]);
    if (parsedSub) subtotal = parsedSub;
    main = text.slice(0, eqMatch.index + 1); // keep up to ")"
  }

  // Price is inside the LAST "(...)" — names may contain their own parens
  const lastOpen = main.lastIndexOf("(");
  const lastClose = main.lastIndexOf(")");
  if (lastOpen === -1 || lastClose === -1 || lastClose < lastOpen) {
    // No price at all: treat whole text as name
    const bare: TransactionItem = { name: text, quantity: "1", price: "", subtotal };
    if (shareCount) bare.shareCount = shareCount;
    if (mySubtotal) bare.mySubtotal = mySubtotal;
    return bare;
  }

  const priceText = main.slice(lastOpen + 1, lastClose);
  const price = parseFormattedPriceToPlainString(priceText);
  const nameQty = main.slice(0, lastOpen).trim();

  // Extract trailing " xQTY" suffix (dot or comma decimal)
  const qtyMatch = nameQty.match(/\s+x([0-9]+(?:[.,][0-9]+)?)\s*$/i);
  let name = nameQty;
  let quantity = "1";
  if (qtyMatch) {
    quantity = qtyMatch[1].replace(",", ".");
    name = nameQty.slice(0, qtyMatch.index).trim();
  }

  if (!name) return null;
  const item: TransactionItem = { name, quantity, price, subtotal };
  if (shareCount) item.shareCount = shareCount;
  if (mySubtotal) item.mySubtotal = mySubtotal;
  return item;
}

/** Parse the inner text of `[Items: ...]` into structured items. */
export function parseItemsSummary(itemsText: string): TransactionItem[] {
  return splitItemsRespectingParens(itemsText)
    .map(parseSingleItem)
    .filter((i): i is TransactionItem => !!i && !!i.name);
}

/** Extract structured items from a full compound description. */
export function parseItemsFromDescription(
  rawDesc?: string | null,
): TransactionItem[] {
  if (!rawDesc) return [];
  // Balanced parser: split-bill metadata uses nested `[÷3, mine Rp …]` brackets.
  const tag = findBracketTag(rawDesc, "Items");
  if (!tag) return [];
  return parseItemsSummary(tag.inner);
}

/**
 * Normalisasi isi kolom JSONB `transactions.items` jadi bentuk TransactionItem.
 * Aman dipakai buat data yang ditulis versi lama / format tak terduga.
 */
export function normalizeStoredItems(raw: unknown): TransactionItem[] {
  if (!Array.isArray(raw)) return [];
  const out: TransactionItem[] = [];
  for (const it of raw) {
    if (!it || typeof it !== "object") continue;
    const rec = it as Record<string, unknown>;
    const name = String(rec.name ?? "").trim();
    if (!name) continue;
    const item: TransactionItem = {
      name: name.slice(0, 200),
      quantity: rec.quantity != null ? String(rec.quantity) : "1",
      price: rec.price != null ? String(rec.price) : "",
    };
    if (rec.subtotal != null && String(rec.subtotal).trim() !== "") {
      item.subtotal = String(rec.subtotal);
    }
    if (rec.discountMode === "%" || rec.discountMode === "amount") {
      item.discountMode = rec.discountMode;
    }
    if (rec.portion === true) {
      item.portion = true;
    }
    if (rec.shareCount != null && String(rec.shareCount).trim() !== "") {
      item.shareCount = String(rec.shareCount);
    }
    if (rec.mySubtotal != null && String(rec.mySubtotal).trim() !== "") {
      item.mySubtotal = String(rec.mySubtotal);
    }
    out.push(item);
  }
  return out;
}

/** Format structured items back into the `[Items: ...]` inner text. */
export function formatItemsSummary(
  items: TransactionItem[],
  currency: string,
): string {
  const validItems = items.filter(
    (i) => i.name.trim() && parseFloat(i.price) > 0,
  );
  return validItems
    .map((i) => {
      const qRaw = parseFloat(i.quantity);
      const q = Number.isFinite(qRaw) && qRaw > 0 ? qRaw : 1;
      const p = parseFloat(i.price) || 0;
      const sub = getItemTotal(i, currency);
      const mySub = getItemMyTotal(i, currency);
      const shares = parseFloat(i.shareCount ?? "");
      const isShared =
        (!isNaN(shares) && shares >= 2) || (i.mySubtotal != null && mySub !== sub);
      const label = q !== 1 ? `${i.name.trim()} x${q}` : i.name.trim();
      const unit = formatCurrency(p, currency);
      // Store printed subtotal explicitly whenever qty != 1 so the
      // rounded POS total (10.309) is preserved, not recomputed.
      // Also keep it when a printed subtotal differs from qty * unit
      // (discount / rounding), even for qty == 1.
      const needsSubtotal =
        sub > 0 && (q !== 1 || (i.subtotal != null && sub !== p));
      const base = needsSubtotal
        ? `${label} (${unit}) = ${formatCurrency(sub, currency)}`
        : `${label} (${unit})`;
      if (!isShared) return base;
      const shareInfo =
        !isNaN(shares) && shares >= 2 ? `÷${shares}` : "split";
      return `${base} [${shareInfo}, mine ${formatCurrency(mySub, currency)}]`;
    })
    .join(", ");
}
