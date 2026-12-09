"use client";

/**
 * Client wrapper untuk parse-to-draft teks (pola sama seperti
 * receipt-gemini-client): memanggil server action dan mengubah hasil
 * { success | error } menjadi return/throw agar hook client sederhana.
 */

import {
  parseTransactionTextWithGemini,
  parseTransactionTextsWithGemini,
} from "@/actions/transaction-text-parse";
import type { ResolvedTextDraft } from "./types";

export async function parseTransactionText(
  text: string,
): Promise<ResolvedTextDraft> {
  const res = await parseTransactionTextWithGemini(text);
  if (!res.success) {
    throw new Error(res.error);
  }
  return res.data;
}

/** Bulk: teks multi-transaksi -> array draft untuk antrean review. */
export async function parseTransactionTexts(
  text: string,
): Promise<ResolvedTextDraft[]> {
  const res = await parseTransactionTextsWithGemini(text);
  if (!res.success) {
    throw new Error(res.error);
  }
  return res.data;
}
