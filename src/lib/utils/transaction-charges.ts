import { findBracketTag } from "@/lib/utils/bracket-tags";
import {
  getItemMyTotal,
  getItemTotal,
  parseFormattedPriceToPlainString,
  type TransactionItem,
} from "@/lib/utils/transaction-items";
import { formatCurrency, getCurrencyMinorUnit } from "@/lib/utils/currency";
import { computeChargeAmounts } from "@/lib/utils/split-bill";

/**
 * Charges transaksi personal (pajak / service / diskon global / lainnya)
 * hasil OCR struk. Bentuknya meniru charge Split Bill supaya hitungannya
 * bisa memakai mesin yang sama (`computeChargeAmounts`): diskon bill-level
 * dulu, service/other dari basis setelah diskon, lalu pajak dari basis
 * setelah diskon + service. Charge fixed selalu memakai nominal tercetak.
 *
 * Tidak ada tabel/kolom DB khusus: charges disimpan sebagai bracket teks
 * `[Charges: ...]` di description (sama seperti `[Items: ...]`), contoh:
 *   [Charges: Service 5% = Rp8.288; Pajak 11% = Rp16.575; Diskon = −Rp5.000]
 */

export type TransactionChargeKind = "tax" | "service" | "discount" | "other";

export interface TransactionChargeRow {
  kind: TransactionChargeKind;
  amount_mode: "percent" | "fixed";
  amount_value: number;
  /** Hanya dipakai untuk kind "other" (mis. "Parkir", "Tips"). */
  name: string;
}

/** Hitung nominal tiap charge secara berjenjang (reuse mesin Split Bill). */
export function computeTransactionCharges(
  itemsNetSubtotal: number,
  charges: TransactionChargeRow[],
) {
  return computeChargeAmounts(itemsNetSubtotal, charges);
}

export interface TransactionItemsTotals {
  /** Sum of net line totals (after per-item discounts). */
  itemsTotal: number;
  /** Sum of the user's portion of each line. */
  myPortionTotal: number;
  /** Net bill-level charges (tax + service + other − discount). */
  chargesNet: number;
  /** Any line is shared with other people. */
  hasSharedItems: boolean;
  /** Transaction is a Split Bill "my portion" record. */
  isPortion: boolean;
  /** Amount the breakdown should match. */
  expectedTotal: number;
}

/**
 * Single source of truth for the item summary numbers (quick add, edit form,
 * detail view and the shared summary component all call this).
 *
 * Matching rule: a Split Bill portion record stores MY charges, so they are
 * part of the expected amount. A regular shared transaction stores the FULL
 * receipt charges, which are not allocated to the portion, so only the
 * portion is expected. Everything else matches items + charges.
 */
export function computeTransactionItemsTotals(
  items: TransactionItem[],
  charges: TransactionChargeRow[],
  opts?: { currency?: string; isPortion?: boolean },
): TransactionItemsTotals {
  const currency = opts?.currency ?? "IDR";
  const itemsTotal = items.reduce(
    (sum, item) => sum + getItemTotal(item, currency),
    0,
  );
  const myPortionTotal = items.reduce(
    (sum, item) => sum + getItemMyTotal(item, currency),
    0,
  );
  const chargesNet = computeTransactionCharges(itemsTotal, charges).net;
  const hasSharedItems = items.some((item) => {
    const shares = parseFloat(item.shareCount ?? "");
    return (!isNaN(shares) && shares >= 2) || item.mySubtotal != null;
  });
  const isPortion = opts?.isPortion ?? items.some((item) => item.portion);
  const rawExpected = isPortion
    ? myPortionTotal + chargesNet
    : hasSharedItems
      ? myPortionTotal
      : itemsTotal + chargesNet;
  const factor = 10 ** getCurrencyMinorUnit(currency);
  const expectedTotal = Math.round(rawExpected * factor) / factor;
  return {
    itemsTotal,
    myPortionTotal,
    chargesNet,
    hasSharedItems,
    isPortion,
    expectedTotal,
  };
}

/**
 * Total yang diharapkan dari sebuah rincian item. Charges hanya ikut
 * dihitung bila item tidak dibagi: kalau ada item patungan, nominal
 * transaksi adalah porsi pengguna dan charges tidak dialokasikan ke porsi
 * itu. Form (save guard) dan detail memakai aturan yang sama supaya
 * selisih "di luar rincian item" tidak muncul palsu.
 */
export function getExpectedItemsTotal(
  itemsTotal: number,
  myPortionTotal: number,
  hasSharedItems: boolean,
  chargesNet: number,
): number {
  return hasSharedItems ? myPortionTotal : itemsTotal + chargesNet;
}

const PERCENT_SUFFIX_RE = /\s+(\d+(?:[.,]\d+)?)%\s*$/;

function inferKind(label: string): { kind: TransactionChargeKind; name: string } {
  const key = label.trim().toLowerCase();
  if (key === "pajak" || key === "tax") return { kind: "tax", name: "" };
  if (key === "service" || key === "layanan" || key === "service charge") {
    return { kind: "service", name: "" };
  }
  if (key === "diskon" || key === "discount" || key === "potongan") {
    return { kind: "discount", name: "" };
  }
  return { kind: "other", name: label.trim() };
}

/**
 * Parse isi bracket `[Charges: ...]` jadi baris charge.
 * Format per segmen (pemisah "; "): `Label [pct%] = [−]nominal`.
 * Bila persen tertulis, mode dikembalikan sebagai percent (nominal hasil
 * hitung ulang); bila tidak, nominal menjadi fixed.
 */
export function parseChargesSummary(inner: string): TransactionChargeRow[] {
  const out: TransactionChargeRow[] = [];
  for (const rawSegment of inner.split(";")) {
    const segment = rawSegment.trim();
    if (!segment) continue;
    const eq = segment.indexOf("=");
    if (eq === -1) continue;
    const left = segment.slice(0, eq).trim();
    const right = segment.slice(eq + 1).trim();
    if (!left || !right) continue;

    const pctMatch = left.match(PERCENT_SUFFIX_RE);
    const percent = pctMatch ? parseFloat(pctMatch[1].replace(",", ".")) : null;
    const label = pctMatch ? left.slice(0, pctMatch.index).trim() : left;
    if (!label) continue;

    // Strip the sign first: parseFormattedPriceToPlainString detects the
    // number format from the leading currency symbol, which a leading
    // "−" (discount) would hide (e.g. "−$5.00" misread as IDR thousands).
    const unsignedRight = right.replace(/^[−\-+]\s*/, "");
    const amount = Math.abs(parseFloat(parseFormattedPriceToPlainString(unsignedRight)) || 0);
    const { kind, name } = inferKind(label);

    if (percent != null && Number.isFinite(percent) && percent > 0) {
      out.push({
        kind,
        amount_mode: "percent",
        amount_value: Math.min(percent, 100),
        name,
      });
    } else if (amount > 0) {
      out.push({ kind, amount_mode: "fixed", amount_value: amount, name });
    }
  }
  return out;
}

/** Ekstrak charges dari bracket `[Charges: ...]` di description mentah. */
export function parseChargesFromDescription(
  rawDesc?: string | null,
): TransactionChargeRow[] {
  if (!rawDesc) return [];
  const tag = findBracketTag(rawDesc, "Charges");
  return tag ? parseChargesSummary(tag.inner) : [];
}

function formatPercent(value: number): string {
  return String(Number(value.toFixed(2)));
}

/**
 * Bentuk bracket `[Charges: ...]` (lengkap dengan kurungnya) dari state form.
 * Nominal yang ditulis adalah hasil hitung berjenjang saat ini, jadi
 * struk yang dibuka lagi untuk edit tetap menampilkan angka yang sama —
 * kecuali persennya ikut tertulis, yang memungkinkan hitung ulang bila
 * item berubah. Mengembalikan "" bila tidak ada charge bernilai.
 */
export function formatChargesBracket(
  charges: TransactionChargeRow[],
  itemsNetSubtotal: number,
  currency: string,
  labelFor: (kind: TransactionChargeKind, name: string) => string,
): string {
  if (!charges.length) return "";
  const { amounts } = computeTransactionCharges(itemsNetSubtotal, charges);
  const segments: string[] = [];
  charges.forEach((ch, idx) => {
    const amount = amounts[idx] || 0;
    if (!(amount > 0)) return;
    const label = (labelFor(ch.kind, ch.name) || "").replace(/[;=\[\]]/g, " ").trim();
    if (!label) return;
    const signed = `${ch.kind === "discount" ? "−" : ""}${formatCurrency(amount, currency)}`;
    segments.push(
      ch.amount_mode === "percent"
        ? `${label} ${formatPercent(ch.amount_value)}% = ${signed}`
        : `${label} = ${signed}`,
    );
  });
  return segments.length ? ` [Charges: ${segments.join("; ")}]` : "";
}
