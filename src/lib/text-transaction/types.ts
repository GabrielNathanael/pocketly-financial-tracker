/**
 * Tipe untuk fitur parse-to-draft teks bebas -> draft transaksi Quick Add.
 *
 * RawAiTextDraft adalah bentuk JSON mentah yang diminta dari model (sudah
 * disanitasi + divalidasi Zod di server action). ResolvedTextDraft adalah
 * hasil resolver deterministik: nama akun/kategori sudah menjadi ID milik
 * user, nominal sudah dinormalisasi, dan field yang ambigu ditandai lewat
 * `attention` — bukan tebakan model.
 */

import type { TransactionChargeRow } from "@/lib/utils/transaction-charges";

export type TextParseMarkKind = "warning" | "guess";

export interface TextParseFieldMark {
  kind: TextParseMarkKind;
  /** Kode alasan yang dipetakan hook ke string i18n saat icon diketuk. */
  code: string;
}

export type TextParseMarks = Partial<
  Record<"amount" | "account" | "category", TextParseFieldMark>
>;

export interface RawAiTextDraft {
  type: "expense" | "income" | null;
  amount: number | null;
  /** Kode mata uang dari model (informasional; bukti eksplisit di teks yang dipakai resolver). */
  currency: string | null;
  accountName: string | null;
  categoryName: string | null;
  description: string | null;
  /** yyyy-mm-dd, sudah diselesaikan model dari konteks "hari ini" yang diberikan server. */
  date: string | null;
  tags: string[];
  memo: string | null;
  items: { name: string; quantity: number; price: number; subtotal: number | null }[];
  unsupported: "transfer" | null;
  /** Potongan teks asli untuk transaksi ini (bulk parse); resolver memakai ini sebagai konteks per item. */
  sourceText: string | null;
}

export interface ResolvedTextItem {
  name: string;
  quantity: string;
  price: string;
  subtotal?: string;
}

export interface ResolvedTextDraft {
  type?: "expense" | "income";
  amount?: number;
  accountId?: string;
  /** named = disebut eksplisit di kalimat; currency = dipilih dari bukti mata uang. */
  accountSource?: "named" | "currency";
  categoryId?: string;
  description?: string;
  date?: string;
  /** Mata uang akun terpilih (atau bukti eksplisit); informasional untuk client. */
  currency?: string;
  tags: string[];
  memo?: string;
  items: ResolvedTextItem[];
  unsupported?: "transfer";
  /** Potongan teks asli item ini (bulk parse), untuk tampilan & konteks kartu draft. */
  sourceText?: string;
  attention: {
    amount?: "missing" | "currency";
    account?: "unmatched" | "ambiguous";
    category?: "unmatched";
  };
}

/** Bentuk minimal akun untuk resolver (subset kolom accounts). */
export interface TextParseAccountRef {
  id: string;
  name: string;
  currency: string;
  is_default?: boolean;
}

/** Bentuk minimal kategori untuk resolver (subset kolom categories). */
export interface TextParseCategoryRef {
  id: string;
  name: string;
  type: string;
}

/** Baris rincian dalam draft bulk (bentuk form Quick Add, semua string). */
export interface BulkDraftItemRow {
  name: string;
  quantity: string;
  price: string;
  subtotal?: string;
  discountMode?: "%" | "amount";
  portion?: boolean;
  shareCount?: string;
  mySubtotal?: string;
}

/**
 * Data satu draft dalam antrean bulk. Field sengaja meniru state form
 * Quick Add (bukan payload server langsung) supaya draft yang sama bisa
 * diedit lewat form yang sudah ada sebelum disimpan massal.
 */
export interface BulkDraftData {
  type: "expense" | "income";
  amount: number;
  accountId: string;
  /** Split-payment legs; absent = single leg from accountId. */
  payments?: Array<{ accountId: string; amount: number }>;
  categoryId: string;
  description: string;
  /** yyyy-mm-dd lokal, sesuai state tanggal form. */
  date: string;
  tags: string[];
  memo: string;
  items: BulkDraftItemRow[];
  /** Bill-level charges dari scan struk (opsional: draft teks/manual tidak punya). */
  charges?: TransactionChargeRow[];
}

/** Satu item antrean bulk (manual atau hasil AI) yang ditinjau sebelum disimpan. */
export interface BulkDraftItem {
  id: string;
  source: "manual" | "ai";
  included: boolean;
  /** Diisi bila draft tidak bisa disimpan sebagai transaksi biasa (transfer internal). */
  blocked?: "transfer";
  /** Error server dari percobaan simpan massal terakhir, untuk ditampilkan di kartu. */
  saveError?: string;
  marks: TextParseMarks;
  data: BulkDraftData;
}
