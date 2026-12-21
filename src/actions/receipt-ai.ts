"use server";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isSupportedAppCurrencyCode, normalizeCurrencyCodeStrict } from "@/lib/constants/currencies";
import type { ParsedReceipt } from "@/lib/ocr/receipt-types";
import { callGeminiJson } from "@/lib/ocr/gemini";
import { reconcileScanCharges } from "@/lib/ocr/reconcile-scan";
import { computeChargeAmounts } from "@/lib/utils/split-bill";
import { getCurrencyMinorUnit } from "@/lib/utils/currency";

export async function scanReceiptWithGemini(
  formData: FormData,
): Promise<ParsedReceipt> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const file = formData.get("file");
  const mimeType = String(formData.get("mimeType") || "image/jpeg");
  const currency = String(formData.get("currency") || "IDR").toUpperCase();
  if (!(file instanceof Blob)) {
    throw new Error("Gagal memproses gambar struk");
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  const base64 = buffer.toString("base64");
  const currencyCode = (currency || "IDR").toUpperCase();
  const prompt = `Kamu adalah OCR struk belanja. Baca foto struk ini dan kembalikan HANYA JSON valid (tanpa markdown) dengan struktur:
{
  "merchant": "nama toko string",
  "date": "yyyy-mm-dd atau null",
  "currency": "IDR",
  "total": 140963,
  "items": [{"name": "KOL BEIJING", "quantity": 0.414, "price": 24900, "subtotal": 10309, "item_discount": 0, "item_discount_mode": "fixed"}],
  "charges": [
    { "name": "", "kind": "discount", "amount_mode": "fixed", "amount_value": 29250 },
    { "name": "", "kind": "service", "amount_mode": "fixed", "amount_value": 8288 },
    { "name": "", "kind": "tax", "amount_mode": "fixed", "amount_value": 16575 }
  ]
}

Konteks:
- Mata uang akun yang dipilih saat ini: ${currencyCode} (kode ISO). Ini hanya konteks, BUKAN jawaban default.
- Deteksi mata uang dari struk (simbol/kode/nama mata uang yang tercetak). Kembalikan kode ISO 4217 3 huruf yang paling yakin.

Aturan:
- currency adalah kode ISO 4217 3 huruf yang terdeteksi dari struk. Jika benar-benar tidak yakin, pakai "${currencyCode}".
- total adalah TOTAL BELANJA (yang dibayar, bukan kembalian).
- items adalah semua barang yang terbaca di struk.
- quantity adalah jumlah bungkus/item/bobot (angka, 1 kalau tidak tercantum, boleh desimal seperti 0.5 untuk kiloan).
- price adalah harga SATUAN per bungkus/kilo persis tertulis di kolom harga satuan, bukan subtotal.
- subtotal adalah angka kolom paling kanan per baris. SALIN PERSIS angka yang tercetak di struk (sudah dibulatkan POS/merchant), JANGAN hitung ulang quantity x price.
- Jika baris cuma punya 1 angka harga (tidak ada kolom subtotal terpisah), isi subtotal dengan angka itu, jangan mengarang.
- item_discount = nilai diskon yang tercetak khusus untuk baris itu (mis. baris "Diskon" tepat di bawah item, atau keterangan promo pada baris itemnya). 0 kalau tidak ada diskon per baris. Jangan mengarang diskon, dan jangan memakai diskon global struk sebagai item_discount.
- item_discount_mode = "percent" jika diskon baris tertulis sebagai persen (mis. "10%") TANPA nominal rupiahnya, "fixed" jika nominal/angka uangnya tercetak. Jika tidak ada diskon, pakai "fixed" dengan item_discount 0.
- Jika item tidak terbaca, kosongkan array items.
- charges = pajak / service charge / diskon global / biaya lain yang tercetak sebagai baris terpisah di bagian bawah struk (sebelum total bayar). Baris yang sudah tercermin langsung di subtotal item (diskon per baris) JANGAN ikut dimasukkan lagi ke charges.
- Baris RINGKASAN/rekap diskon dalam bahasa apa pun (mis. "Total Diskon", "Total Discount", "Anda hemat", "You saved", "Savings") BUKAN charge: itu rekap dari diskon item, jangan dimasukkan ke charges.
- Diskon global asli hanya potongan yang TIDAK berasal dari item (mis. voucher, promo member, potongan pembayaran). Kalau struk punya diskon per item DAN potongan tambahan seperti itu, keduanya boleh muncul: diskon item di items, potongan tambahan di charges.
- name = label biaya KHUSUS untuk kind "other" (mis. "Parkir", "Tips"); untuk tax/service/discount isi string kosong karena labelnya ditentukan aplikasi dari kind.
- kind = salah satu dari: "tax" (pajak), "service" (biaya layanan/restaurant), "discount" (potongan/diskon global), "other".
- amount_mode = "fixed" kalau nominal rupiah baris tersebut tercetak di struk, walaupun labelnya mengandung persen (mis. "Service Charge 5%" dengan nominal 8.288 menjadi fixed 8288; "Diskon 10%" dengan nominal −29.250 menjadi fixed 29250). Pakai "percent" HANYA kalau hanya persen yang tercetak dan nominal barisnya tidak tercetak/tidak terbaca.
- amount_value = nominal tercetak apa adanya untuk fixed (mis. 8288), atau angka persennya apa adanya untuk percent (mis. 10 untuk 10%). Untuk diskon selalu kirim nilai positif (tanpa tanda minus).
- Baris Pembulatan: kalau negatif, kirim sebagai kind "discount" fixed sebesar nilai mutlaknya; kalau positif, kirim sebagai kind "other" fixed sebesar nilainya.
- Kalau tidak ada biaya sama sekali, array charges kosong.
- total, price, subtotal, item_discount, amount_value kembalikan sebagai angka (number) dalam unit mata uang yang tercetak di struk (kecuali amount_value/item_discount saat modenya percent: angka persennya). Gunakan desimal jika tercetak/berlaku untuk mata uang tersebut (mis. 12.34), dan jangan memaksakan pembulatan ke bilangan bulat kecuali memang begitu di struk.
- Baca pemisah ribuan/desimal sesuai yang tercetak di struk (format bisa berbeda-beda).
- Jangan tambah teks lain di luar JSON.`;

  const { data, rawText } = await callGeminiJson({
    prompt,
    imageBase64: base64,
    mimeType,
  });

  const parsed = data as {
    merchant?: string;
    date?: string | null;
    currency?: string;
    total?: number;
    items?: {
      name: string;
      quantity?: number;
      price: number;
      subtotal?: number | null;
      item_discount?: number | null;
      item_discount_mode?: string | null;
    }[];
    charges?: {
      name?: string;
      kind?: string;
      amount_mode?: string;
      amount_value?: number;
    }[];
  };

  let itemsNetTotal = 0;
  let itemDiscountsTotal = 0;
  const items = Array.isArray(parsed.items)
    ? parsed.items
        .filter((it) => it && typeof it.name === "string" && Number(it.price) > 0)
        .map((it) => {
          const quantity = Number(it.quantity) > 0 ? Number(it.quantity) : 1;
          const unitPrice = Number(it.price);
          const printedSubtotal =
            it.subtotal != null && Number(it.subtotal) > 0 ? Number(it.subtotal) : undefined;
          // Printed line total copied from the receipt. If the model
          // omitted it / returned null, callers fall back to
          // quantity * price — unless a per-line discount was read, in
          // which case the net line total is quantity * price minus the
          // discount (same convention as the split-bill scan: the form
          // detects the discount implicitly as base − subtotal).
          const line = printedSubtotal ?? quantity * unitPrice;
          const discMode = it.item_discount_mode === "percent" ? "percent" : "fixed";
          const rawDiscount = Number(it.item_discount) || 0;
          const discountAmount =
            discMode === "percent"
              ? (line * Math.min(Math.max(rawDiscount, 0), 100)) / 100
              : Math.min(Math.max(rawDiscount, 0), line);
          const netLine = Math.max(0, line - discountAmount);
          itemsNetTotal += netLine;
          itemDiscountsTotal += discountAmount;
          const hasSubtotal = printedSubtotal != null || discountAmount > 0;
          // Mode diskon per item ikut dikembalikan supaya form bisa menampilkan
          // panel diskon dalam mode yang sama dengan struk (persen vs nominal).
          // Nominalnya tetap dilebur ke `subtotal` (net) seperti sebelumnya.
          const discountMode: "%" | "amount" | undefined =
            discountAmount > 0
              ? discMode === "percent"
                ? "%"
                : "amount"
              : undefined;
          return {
            name: String(it.name).slice(0, 80),
            quantity: String(quantity),
            price: String(unitPrice),
            ...(hasSubtotal && netLine > 0
              ? { subtotal: String(Number(netLine.toFixed(2))) }
              : {}),
            ...(discountMode ? { discountMode } : {}),
          };
        })
    : [];

  // Bill-level charges (tax/service/global discount/other). Normalization
  // mirrors the split-bill scan: kind allowlist, discount value unsigned,
  // percent clamped to 0–100, non-positive values dropped.
  const allowedChargeKinds = new Set(["tax", "service", "discount", "other"]);
  const charges = (Array.isArray(parsed.charges) ? parsed.charges : [])
    .map((c) => {
      const kind = allowedChargeKinds.has(String(c?.kind))
        ? (String(c.kind) as "tax" | "service" | "discount" | "other")
        : "other";
      const amountMode: "percent" | "fixed" = c?.amount_mode === "fixed" ? "fixed" : "percent";
      const rawValue = Number(c?.amount_value) || 0;
      const unsignedValue = kind === "discount" ? Math.abs(rawValue) : rawValue;
      const amountValue =
        amountMode === "percent"
          ? Math.min(Math.max(unsignedValue, 0), 100)
          : Math.max(unsignedValue, 0);
      return {
        name: kind === "other" ? String(c?.name || "").slice(0, 100) : "",
        kind,
        amount_mode: amountMode,
        amount_value: amountValue,
      };
    })
    .filter((c) => c.amount_value > 0);

  const total = Number(parsed.total) || 0;

  // Baris ringkasan ("Total Diskon") sering kebaca sebagai charge diskon
  // global. Bandingkan dua bacaan dengan total struk; hanya buang charge
  // diskon fixed kalau nilainya sama dengan jumlah diskon item dan bacaan
  // tanpa charge itu cocok dengan total yang tercetak.
  const reconciled = reconcileScanCharges({
    charges,
    itemsNet: itemsNetTotal,
    itemDiscounts: itemDiscountsTotal,
    chargesNet: computeChargeAmounts(itemsNetTotal, charges).net,
    printedTotal: total,
    tolerance: 1 / 10 ** getCurrencyMinorUnit(currencyCode),
  });
  const date =
    parsed.date && /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.date))
      ? String(parsed.date)
      : undefined;

  const merchantRaw = String(parsed.merchant || "").trim();
  // Nggak ada yang kebaca sama sekali (mis. foto bukan struk) -> error, jangan
  // diam-diam bikin transaksi kosong.
  if (items.length === 0 && total <= 0 && !merchantRaw) {
    throw new Error(
      "Tidak ada data yang terbaca dari struk ini. Pastikan foto struk jelas.",
    );
  }

  const modelCurrency = normalizeCurrencyCodeStrict(parsed.currency);
  const detectedCurrency =
    (modelCurrency && isSupportedAppCurrencyCode(modelCurrency) ? modelCurrency : undefined) ||
    (isSupportedAppCurrencyCode(currencyCode) ? normalizeCurrencyCodeStrict(currencyCode) || undefined : undefined) ||
    normalizeCurrencyCodeStrict(currencyCode) ||
    undefined;

  return {
    amount: total,
    description: (merchantRaw || "Struk belanja").slice(0, 120),
    date,
    currency: detectedCurrency,
    items,
    charges: reconciled.charges,
    rawText,
  };
}
