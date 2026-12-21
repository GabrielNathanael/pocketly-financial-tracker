"use server";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { DEFAULT_CURRENCY, isSupportedAppCurrencyCode, normalizeCurrencyCodeStrict } from "@/lib/constants/currencies";
import { callGeminiJson } from "@/lib/ocr/gemini";
import { reconcileScanCharges } from "@/lib/ocr/reconcile-scan";
import { computeBillChargesNet } from "@/lib/utils/split-bill";
import { getCurrencyMinorUnit } from "@/lib/utils/currency";

function normalizeScanCurrency(value: unknown): string {
  const code = normalizeCurrencyCodeStrict(typeof value === "string" ? value : DEFAULT_CURRENCY);
  return code && isSupportedAppCurrencyCode(code) ? code : DEFAULT_CURRENCY;
}

export interface SplitBillScanItem {
  name: string;
  quantity: number;
  unit_price: number;
  line_subtotal: number;
  /** Nilai diskon per baris: nominal (fixed) atau persen (percent). */
  item_discount?: number;
  item_discount_mode?: "percent" | "fixed";
}

export interface SplitBillScanCharge {
  name: string;
  kind: "tax" | "service" | "discount" | "other";
  amount_mode: "percent" | "fixed";
  amount_value: number;
}

export interface SplitBillScanResult {
  merchant: string;
  date?: string;
  currency?: string;
  subtotal: number;
  grand_total: number;
  items: SplitBillScanItem[];
  charges: SplitBillScanCharge[];
  rawText: string;
}

const num = (v: unknown, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

/**
 * Scan struk buat Split Bill pakai Gemini Vision.
 * Hasilnya: merchant, tanggal, item (qty + harga satuan + subtotal + diskon per baris),
 * dan biaya tambahan (pajak / service / diskon) baik persen maupun nominal.
 */
export async function scanReceiptForSplitBill(formData: FormData): Promise<SplitBillScanResult> {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const file = formData.get("file");
  const mimeType = String(formData.get("mimeType") || "image/jpeg");
  if (!(file instanceof Blob)) throw new Error("Gagal memproses gambar struk");

  const currency = normalizeScanCurrency(formData.get("currency"));

  const buffer = Buffer.from(await file.arrayBuffer());
  const base64 = buffer.toString("base64");

  const prompt = `Kamu adalah OCR struk belanja untuk aplikasi patungan (split bill). Baca foto struk ini dan kembalikan HANYA JSON valid (tanpa markdown) dengan struktur:
{
  "merchant": "nama toko string",
  "date": "yyyy-mm-dd atau null",
  "currency": "IDR",
  "subtotal": 141000,
  "grand_total": 162150,
  "items": [
    { "name": "Nasi Goreng Spesial", "quantity": 2, "unit_price": 35000, "line_subtotal": 70000, "item_discount": 0, "item_discount_mode": "fixed" }
  ],
  "charges": [
    { "name": "", "kind": "discount", "amount_mode": "fixed", "amount_value": 29250 },
    { "name": "", "kind": "service", "amount_mode": "fixed", "amount_value": 8288 },
    { "name": "", "kind": "tax", "amount_mode": "fixed", "amount_value": 16575 }
  ]
}

Konteks:
- Mata uang transaksi: ${currency} (kode ISO). Utamakan nilai/format yang benar-benar tercetak di struk.
- Struk bisa jadi lebih dari 1 halaman, dan bisa berupa struk toko, restoran, cafe, minimarket, atau marketplace.

Aturan item:
- items = SEMUA barang/baris yang tercetak di struk, apa adanya (jangan gabung, jangan buang).
- name = nama barang apa yang tertulis (maksimal 80 karakter).
- quantity = jumlah yang tertulis (angka). Boleh desimal untuk timbang/kiloan (mis. 0.414). Kalau tidak ada kolom qty, pakai 1.
- unit_price = harga SATUAN persis dari kolom harga satuan. Kalau tidak ada kolom harga satuan, pakai angka harga yang tercetak.
- line_subtotal = angka kolom paling kanan per baris (total baris yang tercetak). SALIN PERSIS, jangan hitung ulang. Kalau tidak ada, pakai unit_price x quantity.
- item_discount = nilai diskon yang tercetak di baris itu. 0 kalau tidak ada diskon per baris. Jangan mengarang diskon.
- item_discount_mode = "percent" jika diskon baris tertulis sebagai persen (mis. "10%"), "fixed" jika nominal/angka uang. Jika tidak ada diskon, pakai "fixed".

Aturan biaya (charges):
- charges = pajak / service charge / diskon_struct / biaya lain yang tercetak sebagai baris terpisah di bagian bawah struk.
- Baris RINGKASAN/rekap diskon dalam bahasa apa pun (mis. "Total Diskon", "Total Discount", "Anda hemat", "You saved", "Savings") BUKAN charge: itu rekap dari diskon item, jangan dimasukkan ke charges.
- Diskon global asli hanya potongan yang TIDAK berasal dari item (mis. voucher, promo member, potongan pembayaran). Kalau struk punya diskon per item DAN potongan tambahan seperti itu, keduanya boleh muncul: diskon item di items, potongan tambahan di charges.
- name = label biaya KHUSUS untuk kind "other" (mis. "Parkir", "Tips"); untuk tax/service/discount isi string kosong karena labelnya ditentukan aplikasi dari kind.
- kind = salah satu dari: "tax" (pajak), "service" (biaya layanan/restaurant), "discount" (potongan/diskon), "other".
- amount_mode = "fixed" kalau nominal rupiah baris tersebut tercetak di struk, walaupun labelnya mengandung persen (mis. "Service Charge 5%" dengan nominal 8.288 menjadi fixed 8288). Pakai "percent" HANYA kalau hanya persen yang tercetak dan nominal barisnya tidak tercetak/tidak terbaca.
- amount_value = nominal tercetak apa adanya untuk fixed (mis. 8288), atau angka persennya apa adanya untuk percent (mis. 10 untuk 10%).
- Baris Pembulatan: kalau negatif, kirim sebagai kind "discount" fixed sebesar nilai mutlaknya; kalau positif, kirim sebagai kind "other" fixed sebesar nilainya.
- Kalau tidak ada biaya sama sekali, array charges kosong.

Aturan total:
- subtotal = total barang SEBELUM pajak/service (kalau tercetak, pakai yang tercetak; kalau tidak, jumlahkan line_subtotal - item_discount).
- grand_total = TOTAL yang dibayar (bukan kembalian). Pakai angka yang tercetak.

Format angka:
- Kembalikan semua angka sebagai number (bukan string).
- Jangan memaksakan pembulatan; pakai desimal kalau memang tercetak (mis. 12.34).
- Baca pemisah ribuan/desimal sesuai yang tercetak.
- Jangan tambah teks lain di luar JSON.`;

  const { data, rawText } = await callGeminiJson({
    prompt,
    imageBase64: base64,
    mimeType,
    maxOutputTokens: 8192,
  });

  const parsed = data as {
    merchant?: string;
    date?: string | null;
    currency?: string;
    subtotal?: number;
    grand_total?: number;
    items?: {
      name?: string;
      quantity?: number;
      unit_price?: number;
      line_subtotal?: number;
      item_discount?: number;
      item_discount_mode?: string;
    }[];
    charges?: {
      name?: string;
      kind?: string;
      amount_mode?: string;
      amount_value?: number;
    }[];
  };

  const items: SplitBillScanItem[] = (Array.isArray(parsed.items) ? parsed.items : [])
    .map((it) => {
      const name = String(it?.name || "").trim().slice(0, 80);
      const quantity = num(it?.quantity, 1) > 0 ? num(it?.quantity, 1) : 1;
      const unitPrice = Math.max(0, num(it?.unit_price, 0));
      const lineSubtotal = Math.max(0, num(it?.line_subtotal, unitPrice * quantity));
      const itemDiscountMode: "percent" | "fixed" = it?.item_discount_mode === "percent" ? "percent" : "fixed";
      const rawDiscount = num(it?.item_discount, 0);
      const itemDiscount = itemDiscountMode === "percent"
        ? Math.min(Math.max(rawDiscount, 0), 100)
        : Math.min(Math.max(rawDiscount, 0), lineSubtotal);
      return {
        name,
        quantity,
        unit_price: unitPrice,
        line_subtotal: lineSubtotal,
        item_discount: itemDiscount,
        item_discount_mode: itemDiscountMode,
      };
    })
    .filter((it) => it.name.length > 0);

  const allowedKinds = new Set(["tax", "service", "discount", "other"]);
  const charges: SplitBillScanCharge[] = (Array.isArray(parsed.charges) ? parsed.charges : [])
    .map((c) => {
      const kind = allowedKinds.has(String(c?.kind)) ? (String(c.kind) as SplitBillScanCharge["kind"]) : "other";
      const amountMode: SplitBillScanCharge["amount_mode"] = c?.amount_mode === "fixed" ? "fixed" : "percent";
      const rawValue = num(c?.amount_value, 0);
      const unsignedValue = kind === "discount" ? Math.abs(rawValue) : rawValue;
      const amountValue = amountMode === "percent" ? Math.min(Math.max(unsignedValue, 0), 100) : Math.max(unsignedValue, 0);
      return {
        name: kind === "other" ? String(c?.name || "").slice(0, 100) : "",
        kind,
        amount_mode: amountMode,
        amount_value: amountValue,
      };
    })
    .filter((c) => c.amount_value > 0);

  const itemTotals = items.reduce(
    (acc, i) => {
      const disc = i.item_discount_mode === "percent"
        ? (i.line_subtotal * Math.min(Math.max(i.item_discount || 0, 0), 100)) / 100
        : Math.min(Math.max(i.item_discount || 0, 0), i.line_subtotal);
      acc.net += Math.max(0, i.line_subtotal - disc);
      acc.discounts += disc;
      return acc;
    },
    { net: 0, discounts: 0 },
  );
  const itemsSubtotal = itemTotals.net;
  const subtotal = num(parsed.subtotal, 0) > 0 ? num(parsed.subtotal, 0) : Math.round(itemsSubtotal * 100) / 100;

  const chargesNet = computeBillChargesNet(itemsSubtotal, charges).net;
  // Baris ringkasan ("Total Diskon") sering kebaca sebagai charge diskon
  // global. Bandingkan dua bacaan dengan total struk; hanya buang charge
  // diskon fixed kalau nilainya sama dengan jumlah diskon item dan bacaan
  // tanpa charge itu cocok dengan total yang tercetak.
  const reconciled = reconcileScanCharges({
    charges,
    itemsNet: itemsSubtotal,
    itemDiscounts: itemTotals.discounts,
    chargesNet,
    printedTotal: num(parsed.grand_total, 0),
    tolerance: 1 / 10 ** getCurrencyMinorUnit(currency),
  });
  const finalChargesNet = computeBillChargesNet(itemsSubtotal, reconciled.charges).net;
  const computedGrand = Math.round((itemsSubtotal + finalChargesNet) * 100) / 100;
  const grandTotal = num(parsed.grand_total, 0) > 0 ? num(parsed.grand_total, 0) : computedGrand;

  const date =
    parsed.date && /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.date)) ? String(parsed.date) : undefined;

  // Nggak ada barang yang kebaca -> error (jangan bikin patungan kosong).
  if (items.length === 0) {
    throw new Error(
      "Tidak ada item yang terbaca dari struk ini. Pastikan foto struk jelas.",
    );
  }

  const modelCurrency = normalizeCurrencyCodeStrict(parsed.currency);
  const requestedCurrency = normalizeCurrencyCodeStrict(currency);
  const finalCurrency =
    (modelCurrency && isSupportedAppCurrencyCode(modelCurrency) ? modelCurrency : undefined) ||
    (requestedCurrency && isSupportedAppCurrencyCode(requestedCurrency) ? requestedCurrency : undefined) ||
    normalizeScanCurrency(modelCurrency || currency);

  return {
    merchant: String(parsed.merchant || "Struk Belanja").slice(0, 120),
    date,
    currency: finalCurrency,
    subtotal,
    grand_total: grandTotal,
    items,
    charges: reconciled.charges,
    rawText,
  };
}
