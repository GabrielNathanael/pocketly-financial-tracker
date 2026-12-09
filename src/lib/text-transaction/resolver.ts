/**
 * Resolver deterministik untuk parse-to-draft teks bebas.
 *
 * Prinsip: model hanya mengusulkan (tipe, nominal, nama akun/kategori,
 * deskripsi, tanggal, tag, memo, item). Semua keputusan yang berdampak ke
 * data — pencocokan nama ke ID milik user, deteksi mata uang dari bukti
 * tekstual, normalisasi nominal "rb/jt", validasi tanggal, dan penyaringan
 * tag — dilakukan di sini secara deterministik dan bisa diunit-test tanpa
 * memanggil model. Tidak ada penulisan ke database di file ini.
 */

import { normalizeCurrencyCodeStrict } from "../constants/currencies.ts";
import { extractHashtags, normalizeTagList } from "../tags/tag-utils.ts";
import type {
  RawAiTextDraft,
  ResolvedTextDraft,
  TextParseAccountRef,
  TextParseCategoryRef,
} from "./types";

const ACCOUNT_FILLER_TOKENS = new Set([
  "kartu",
  "rekening",
  "akun",
  "dompet",
  "card",
  "account",
  "wallet",
]);

export function normalizeName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function nameTokens(raw: string, stripFiller = false): string[] {
  return normalizeName(raw)
    .split(" ")
    .filter((t) => t.length > 0 && (!stripFiller || !ACCOUNT_FILLER_TOKENS.has(t)));
}

type NameMatch<T> =
  | { status: "matched"; item: T }
  | { status: "ambiguous" }
  | { status: "unmatched" }
  | { status: "none" };

/**
 * Cocokkan nama usulan model ke daftar entitas milik user.
 * Urutan: exact (setelah normalisasi) -> exact tanpa kata pengisi akun
 * ("kartu BCA" ~ "BCA") -> containment token unik. Lebih dari satu kandidat
 * di level mana pun = ambiguous, tidak pernah dipilih acak.
 */
function matchByName<T extends { name: string }>(
  input: string | null | undefined,
  items: T[],
): NameMatch<T> {
  if (!input || !input.trim()) return { status: "none" };
  const normInput = normalizeName(input);
  if (!normInput) return { status: "none" };

  const exact = items.filter((it) => normalizeName(it.name) === normInput);
  if (exact.length === 1) return { status: "matched", item: exact[0] };
  if (exact.length > 1) return { status: "ambiguous" };

  const strip = (s: string) => nameTokens(s, true).join(" ");
  const strippedInput = strip(input);
  if (strippedInput) {
    const stripped = items.filter((it) => strip(it.name) === strippedInput);
    if (stripped.length === 1) return { status: "matched", item: stripped[0] };
    if (stripped.length > 1) return { status: "ambiguous" };
  }

  const inputTokens = new Set(nameTokens(input, true));
  if (inputTokens.size === 0) return { status: "unmatched" };
  const contains = items.filter((it) => {
    const itemTokens = new Set(nameTokens(it.name, true));
    if (itemTokens.size === 0) return false;
    const itemSubset = [...itemTokens].every((t) => inputTokens.has(t));
    const inputSubset = [...inputTokens].every((t) => itemTokens.has(t));
    return itemSubset || inputSubset;
  });
  if (contains.length === 1) return { status: "matched", item: contains[0] };
  if (contains.length > 1) return { status: "ambiguous" };
  return { status: "unmatched" };
}

/** Akun milik user yang namanya muncul di kalimat (untuk deteksi transfer internal). */
function accountsMentionedInText<T extends { name: string }>(
  rawText: string,
  accounts: T[],
): T[] {
  const rawNormalized = ` ${normalizeName(rawText)} `;
  const rawTokens = new Set(nameTokens(rawText, true));
  return accounts.filter((a) => {
    const n = normalizeName(a.name);
    if (n && rawNormalized.includes(` ${n} `)) return true;
    const toks = nameTokens(a.name, true);
    return toks.length > 0 && toks.every((t) => rawTokens.has(t));
  });
}

/** Teks setelah pola transfer/kirim/pindah ... ke — calon tujuan. */
function transferDestinationText(rawText: string): string | null {
  const m = rawText.match(
    /\b(?:transfer|kirim|kasih|pindah)(?:\s+uang|\s+duit)?\s+(?:dari\s+\S+\s+)?ke\s+([A-Za-z][A-Za-z .'_-]{0,39})/i,
  );
  return m?.[1]?.trim() || null;
}

/**
 * Bukti mata uang dari teks asli user — bukan dari klaim model.
 * "rb/jt/ribu/juta/Rp" = IDR, "$/USD/dollar" = USD, "S$/SGD" = SGD.
 * Urutan penting: SGD dideteksi sebelum USD ("S$" mengandung "$").
 */
export function detectExplicitCurrency(text: string): string | null {
  const t = text.toLowerCase();
  if (/\bsgd\b|s\$|singapore dollar|dollar singapura|dolar singapura/.test(t)) {
    return "SGD";
  }
  if (/\bidr\b|\brp\b|rupiah/.test(t)) return "IDR";
  if (/\busd\b|\$\s?\d|dollar|dolar/.test(t)) return "USD";
  if (/\d\s*(rb|ribu|jt|juta)\b/.test(t)) return "IDR";
  return null;
}

const UNIT_MULTIPLIER: Record<string, number> = {
  rb: 1_000,
  ribu: 1_000,
  k: 1_000,
  thousand: 1_000,
  jt: 1_000_000,
  juta: 1_000_000,
  million: 1_000_000,
};

/**
 * Ubah token angka (kemungkinan berformat Indonesia "35.000" / "1,5") dan
 * unit ("rb", "jt", "k") menjadi nominal major-unit. Mengembalikan null
 * untuk input yang tidak valid / tidak positif.
 */
export function parseMoneyAmount(
  numStr: string,
  unit?: string | null,
): number | null {
  const multiplier = unit ? (UNIT_MULTIPLIER[unit.toLowerCase()] ?? 1) : 1;
  const s = numStr.trim().replace(/\s+/g, "");
  if (!/^\d[\d.,]*$/.test(s)) return null;

  let value: number;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) {
    // Format ribuan Indonesia: 35.000 atau 1.500.000,5
    value = Number(s.replace(/\./g, "").replace(",", "."));
  } else if (/^\d+,\d{3}$/.test(s) && !unit) {
    // Format ribuan ala US tanpa unit: 15,500
    value = Number(s.replace(/,/g, ""));
  } else if (/^\d+,\d+$/.test(s)) {
    // Desimal koma: 1,5 (jt/k) atau 15,50
    value = Number(s.replace(",", "."));
  } else if (/^\d+\.\d{3}$/.test(s) && unit) {
    // 35.000 dengan unit rb/thousand -> titik adalah pemisah ribuan
    value = Number(s.replace(/\./g, ""));
  } else {
    value = Number(s);
  }
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * multiplier * 100) / 100;
}

const MONEY_TOKEN_REGEX =
  /(rp|s\$|\$)?\s*(\d{1,3}(?:[.,]\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?)(?:\s*(rb|ribu|jt|juta|thousand|million|k)\b)?/gi;

/**
 * Fallback nominal deterministik dari teks asli, dipakai hanya kalau model
 * tidak mengeluarkan nominal. Kandidat ber-simbol/unit didahulukan supaya
 * "2 kopi 35rb" mengambil 35rb, bukan angka 2.
 */
export function parseAmountFallback(text: string): number | null {
  let best: { score: number; value: number } | null = null;
  for (const match of text.matchAll(MONEY_TOKEN_REGEX)) {
    const symbol = match[1];
    const unit = match[3];
    const value = parseMoneyAmount(match[2], unit);
    if (value == null) continue;
    // Lewati tahun (1900-2099 polos tanpa simbol/unit).
    if (!symbol && !unit && value >= 1900 && value <= 2099 && Number.isInteger(value)) {
      continue;
    }
    const score = (symbol ? 1 : 0) + (unit ? 2 : 0);
    if (!best || score > best.score) best = { score, value };
    if (score >= 3) break;
  }
  return best?.value ?? null;
}

/**
 * Bersihkan angka dari output model sebelum masuk skema Zod: model kadang
 * mengeluarkan string berformat ("35.000", "Rp 35rb") alih-alih number JSON.
 * Nilai yang tidak bisa dibersihkan menjadi null (field dianggap tidak ada).
 */
export function cleanNumericValue(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw !== "string") return null;
  const unitMatch = raw.match(/\b(rb|ribu|jt|juta|thousand|million|k)\b/i);
  const numMatch = raw.replace(/[^\d.,]/g, "");
  if (!numMatch) return null;
  return parseMoneyAmount(numMatch, unitMatch?.[1] ?? null);
}

/** Terapkan cleanNumericValue ke field numerik pada objek mentah model. */
export function normalizeModelNumbers(
  data: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...data };
  if ("amount" in out) out.amount = cleanNumericValue(out.amount);
  if (Array.isArray(out.items)) {
    out.items = out.items.map((it) => {
      if (!it || typeof it !== "object") return it;
      const item = { ...(it as Record<string, unknown>) };
      if ("quantity" in item) item.quantity = cleanNumericValue(item.quantity) ?? undefined;
      if ("price" in item) item.price = cleanNumericValue(item.price) ?? undefined;
      if ("subtotal" in item) {
        item.subtotal = cleanNumericValue(item.subtotal);
      }
      return item;
    });
  }
  return out;
}

function isValidDraftDate(dateStr: string, today: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const parsed = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dateStr) {
    return false;
  }
  if (dateStr < "2000-01-01") return false;
  // Boleh sedikit masa depan (jadwal), tidak boleh jauh.
  const todayMs = Date.parse(`${today}T00:00:00Z`);
  const maxMs = todayMs + 366 * 24 * 60 * 60 * 1000;
  return Date.parse(`${dateStr}T00:00:00Z`) <= maxMs;
}

export interface ResolveTextDraftArgs {
  rawText: string;
  model: RawAiTextDraft;
  accounts: TextParseAccountRef[];
  categories: TextParseCategoryRef[];
  /** yyyy-mm-dd di timezone user (dihitung server). */
  today: string;
  /** Potongan teks asli item ini saat bulk parse; diteruskan ke hasil. */
  sourceText?: string;
}

/**
 * Ubah usulan model menjadi draft siap-isi form. Fungsi murni: tidak ada
 * I/O, tidak ada penulisan database — aman diunit-test.
 */
export function resolveTextDraft(args: ResolveTextDraftArgs): ResolvedTextDraft {
  const { rawText, model, accounts, categories, today } = args;
  const attention: ResolvedTextDraft["attention"] = {};

  // Transfer: hanya transfer ANTAR akun sendiri yang unsupported (form
  // Quick Add hanya menampung satu akun income/expense). Transfer/kirim
  // uang ke orang lain (mis. "transfer ke Papa") adalah pengeluaran biasa
  // ke penerima eksternal -- bukan transfer internal.
  const mentionedAccounts = accountsMentionedInText(rawText, accounts);
  const destinationText = transferDestinationText(rawText);
  const destinationAccount = destinationText
    ? matchByName(destinationText, accounts)
    : null;
  const internalTransfer =
    mentionedAccounts.length >= 2 || destinationAccount?.status === "matched";
  if (internalTransfer) {
    return {
      tags: [],
      items: [],
      attention: {},
      unsupported: "transfer",
      ...(args.sourceText ? { sourceText: args.sourceText } : {}),
    };
  }
  const modelFlaggedTransfer = model.unsupported === "transfer";
  const externalTransfer =
    !internalTransfer &&
    (modelFlaggedTransfer || /\b(transfer|kirim|kasih)\b/i.test(rawText));

  const explicitCurrency = detectExplicitCurrency(rawText);

  // --- Kategori dulu (pool mengikuti tipe model) karena kategori yang
  // cocok juga bisa menentukan tipe saat model tidak menyebutkannya.
  let resolvedType: "expense" | "income" | undefined =
    model.type ??
    (externalTransfer
      ? /\b(ke saya|ke gw|masuk|diterima)\b/i.test(rawText)
        ? "income"
        : "expense"
      : undefined);
  const categoryPool = resolvedType
    ? categories.filter((c) => c.type === resolvedType)
    : categories;
  const categoryMatch = matchByName(model.categoryName, categoryPool);
  let categoryId: string | undefined;
  if (categoryMatch.status === "matched") {
    categoryId = categoryMatch.item.id;
    if (!resolvedType) {
      resolvedType = categoryMatch.item.type === "income" ? "income" : "expense";
    }
  } else if (categoryMatch.status !== "none") {
    attention.category = "unmatched";
  }

  // --- Nominal: usulan model, fallback regex deterministik dari teks.
  let amount = model.amount ?? undefined;
  if (amount == null) {
    amount = parseAmountFallback(rawText) ?? undefined;
  }
  if (amount == null || !(amount > 0)) {
    amount = undefined;
    attention.amount = "missing";
  }

  // --- Akun: nama eksplisit menang; lalu bukti mata uang; selain itu
  // biarkan pilihan form apa adanya (tidak ditebak).
  let accountId: string | undefined;
  let accountSource: ResolvedTextDraft["accountSource"];
  let currency: string | undefined;
  const accountMatch = matchByName(model.accountName, accounts);
  if (accountMatch.status === "matched") {
    accountId = accountMatch.item.id;
    accountSource = "named";
    currency = normalizeCurrencyCodeStrict(accountMatch.item.currency) ?? undefined;
  } else if (accountMatch.status === "ambiguous") {
    attention.account = "ambiguous";
  } else if (accountMatch.status === "unmatched") {
    // Pada transfer eksternal yang ditandai model, accountName bisa saja
    // terisi nama penerima (orang), bukan akun sumber yang gagal cocok --
    // jangan ditandai sebagai akun tidak ditemukan.
    if (!modelFlaggedTransfer) attention.account = "unmatched";
  }

  if (!accountId && accountMatch.status === "none") {
    if (explicitCurrency) {
      const compatible = accounts.filter(
        (a) => (normalizeCurrencyCodeStrict(a.currency) ?? a.currency) === explicitCurrency,
      );
      const picked = compatible.find((a) => a.is_default) ?? compatible[0];
      if (picked) {
        accountId = picked.id;
        accountSource = "currency";
        currency = explicitCurrency;
      }
    } else if (amount != null) {
      const distinctCurrencies = new Set(
        accounts.map((a) => normalizeCurrencyCodeStrict(a.currency) ?? a.currency),
      );
      if (distinctCurrencies.size > 1) {
        attention.amount = "currency";
      }
    }
  }
  if (!currency && explicitCurrency) currency = explicitCurrency;

  // --- Tanggal: validasi ketat; tidak valid/di luar kewajaran -> biarkan
  // default form (hari ini).
  const date =
    model.date && isValidDraftDate(model.date, today) ? model.date : undefined;

  // --- Tag: HANYA hashtag eksplisit yang ditulis user di kalimatnya
  // ("... #motor"). Usulan tag model diabaikan total — kata benda biasa
  // seperti "kopi"/"bensin" adalah deskripsi/kategori, bukan tag, dan
  // meloloskan tag lama user lewat kosakata membuat tag nyasar.
  const tags = normalizeTagList(extractHashtags(rawText));

  let description = model.description?.trim()
    ? model.description.trim().slice(0, 120)
    : undefined;
  if (!description && externalTransfer) {
    const recipient = transferDestinationText(rawText);
    if (recipient) {
      const clean = recipient.trim();
      description = `Transfer ke ${clean.charAt(0).toUpperCase()}${clean.slice(1)}`.slice(0, 120);
    }
  }
  const memo = model.memo?.trim() ? model.memo.trim().slice(0, 200) : undefined;

  const items = model.items
    .filter((it) => it.name?.trim() && it.price > 0)
    .map((it) => ({
      name: it.name.trim().slice(0, 80),
      quantity: String(it.quantity && it.quantity > 0 ? it.quantity : 1),
      price: String(it.price),
      ...(it.subtotal != null && it.subtotal > 0
        ? { subtotal: String(it.subtotal) }
        : {}),
    }));

  // Kalau breakdown item terisi, nama item sudah tercatat di items --
  // deskripsi utama cukup merchant/konteks umumnya saja (pola yang sama
  // dengan scan struk: description = merchant). Tanpa merchant yang bisa
  // dipotong dari deskripsi model, deskripsi dibiarkan apa adanya.
  if (description && items.length > 0) {
    const merchant = description.match(/\bdi\s+([^,\[\]]+)$/i)?.[1]?.trim();
    if (merchant) {
      description =
        `${merchant.charAt(0).toUpperCase()}${merchant.slice(1)}`.slice(0, 120);
    }
  }

  return {
    ...(resolvedType ? { type: resolvedType } : {}),
    ...(amount != null ? { amount } : {}),
    ...(accountId ? { accountId, accountSource } : {}),
    ...(categoryId ? { categoryId } : {}),
    ...(description ? { description } : {}),
    ...(date ? { date } : {}),
    ...(currency ? { currency } : {}),
    tags,
    ...(memo ? { memo } : {}),
    items,
    ...(args.sourceText ? { sourceText: args.sourceText } : {}),
    attention,
  };
}
