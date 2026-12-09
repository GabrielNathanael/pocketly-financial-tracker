import {
  DEFAULT_CURRENCY,
  normalizeCurrencyCodeStrict,
} from "@/lib/constants/currencies";
import type { SplitBillFull } from "@/types/split-bill";

export function normalizeCurrency(v?: string | null): string {
  return normalizeCurrencyCodeStrict(v) || DEFAULT_CURRENCY;
}

export function uid(prefix: string) {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

export function toNum(v: unknown, fallback = 0) {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? n : fallback;
}

export function formatQty(v: number): string {
  const n = Number(v) || 0;
  return Number.isInteger(n) ? String(n) : n.toFixed(4).replace(/\.?0+$/, "");
}

/**
 * Signature dari seluruh data yang disimpan ke DB.
 * Dipakai untuk mendeteksi perubahan (autosave) tanpa membandingkan object.
 */
export function payloadSignature(p: {
  id?: string;
  title: string;
  bill_date: string;
  currency: string;
  subtotal_amount: number;
  grand_total_amount: number;
  participants: Array<{
    id?: string;
    name: string;
    is_me?: boolean;
    avatar_style?: string | null;
    avatar_seed?: string | null;
  }>;
  items: Array<{
    id?: string;
    name: string;
    quantity: number;
    unit_price: number;
    line_subtotal: number;
    item_discount?: number;
    item_discount_mode?: "percent" | "fixed";
    distribution_mode?: "qty" | "share";
  }>;
  charges: Array<{
    id?: string;
    name: string;
    kind: string;
    amount_mode: string;
    amount_value: number;
  }>;
  assignments: Array<{
    item_key: string;
    participant_key: string;
    share_quantity: number;
  }>;
  share_participants?: Array<{
    item_key: string;
    participant_key: string;
  }>;
}): string {
  return JSON.stringify({
    t: p.title,
    d: p.bill_date,
    c: p.currency,
    s: p.subtotal_amount,
    g: p.grand_total_amount,
    p: p.participants.map((x) => [
      x.id,
      x.name,
      !!x.is_me,
      x.avatar_style ?? "",
      x.avatar_seed ?? "",
    ]),
    i: p.items.map((x) => [
      x.id,
      x.name,
      x.quantity,
      x.unit_price,
      x.line_subtotal,
      x.item_discount ?? 0,
      x.item_discount_mode ?? "fixed",
      x.distribution_mode ?? "qty",
    ]),
    ch: p.charges.map((x) => [
      x.id,
      x.name,
      x.kind,
      x.amount_mode,
      x.amount_value,
    ]),
    a: p.assignments.map((x) => [
      x.item_key,
      x.participant_key,
      x.share_quantity,
    ]),
    sp: (p.share_participants || []).map((x) => [
      x.item_key,
      x.participant_key,
    ]),
  });
}

export type LocalParticipant = {
  key: string;
  name: string;
  is_me: boolean;
  contact_id?: string | null;
  avatar_style?: string | null;
  avatar_seed?: string | null;
};
export type LocalItem = {
  key: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_subtotal: number;
  item_discount: number;
  item_discount_mode?: "percent" | "fixed";
  distribution_mode?: "qty" | "share";
  share_participant_keys?: string[];
};
export type LocalCharge = {
  key: string;
  name: string;
  kind: "tax" | "service" | "discount" | "other";
  amount_mode: "percent" | "fixed";
  amount_value: number;
};
export type LocalAssignment = {
  item_key: string;
  participant_key: string;
  share_quantity: number;
};

/** Delay autosave setelah perubahan terakhir (ms). */
export const AUTOSAVE_DEBOUNCE_MS = 2000;
/** Jeda minimum antar autosave (ms) — biar tidak spam server. */
export const AUTOSAVE_MIN_GAP_MS = 5000;

export async function compressImage(file: File): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    const objectUrl = URL.createObjectURL(file);
    img.src = objectUrl;
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const maxDim = 1600;
      let w = img.width;
      let h = img.height;
      if (w > maxDim || h > maxDim) {
        const s = maxDim / Math.max(w, h);
        w = Math.round(w * s);
        h = Math.round(h * s);
      }
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("no canvas"));
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("compress failed"))),
        "image/jpeg",
        0.72,
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("read failed"));
    };
  });
}

export function buildMyPortionDescription(
  title: string,
  _items?: LocalItem[],
  _assignments?: LocalAssignment[],
  _myKey?: string,
  language: "id" | "en" = "id",
): string {
  const prefix = language === "id" ? "Patungan" : "Split Bill";
  return `${prefix} - ${title || (language === "id" ? "Patungan" : "Split Bill")}`.slice(
    0,
    2000,
  );
}

export function buildInitialMyPortionDescription(
  bill: SplitBillFull,
  _myId?: string,
  language: "id" | "en" = "id",
): string {
  const prefix = language === "id" ? "Patungan" : "Split Bill";
  return `${prefix} - ${bill.title || (language === "id" ? "Patungan" : "Split Bill")}`.slice(
    0,
    2000,
  );
}
