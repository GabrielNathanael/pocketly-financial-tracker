/**
 * Deterministic Pocky router.
 *
 * Keyword patterns (Indonesian + English) map a free-form message to a
 * domain + intent for free, before any LLM call. The LLM quota is only spent
 * when nothing matches (see docs/pocky-ai-spec.md §3b and Lampiran A.3).
 *
 * Pure and dependency-free: the same function runs in the server action and
 * in node:test.
 */

import type { PockyDomain, PockyRouterResult } from "./types.ts";

interface PockyRoutePattern {
  domain: PockyDomain;
  intent: string;
  /** Phrases matched as whole words against the normalized text. */
  keywords: readonly string[];
}

/**
 * Lowercase, strip emoji/punctuation, collapse whitespace.
 *
 * Letters, digits and combining marks survive; everything else becomes a
 * space. Matching happens on this normalized form, so patterns only ever need
 * lowercase words without punctuation.
 */
export function normalizePockyText(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Ordered most-specific first: a message can contain keywords from several
 * rows, so the first match wins. Compound intents come before their broader
 * keyword ("tagihan kartu" before "tagihan", "utang teman" before "utang"),
 * and greetings sit last so "halo pocky, saldo gue berapa" still routes to
 * balances.
 */
const PATTERNS: readonly PockyRoutePattern[] = [
  {
    domain: "planning",
    intent: "card",
    // Credit-card phrasing only: a bare "kartu" would hijack debit/ATM
    // questions ("kartu debit gimana") that have nothing to do with credit.
    keywords: ["kartu kredit", "credit card", "tagihan kartu", "tagihan kartu kredit"],
  },
  {
    domain: "social",
    intent: "splitbills",
    keywords: ["split bill", "splitbill", "patungan", "utang teman", "shared bill"],
  },
  // "tag" is more specific than the generic "transaksi" search below.
  {
    domain: "insight",
    intent: "tags",
    keywords: ["tag", "tags", "label"],
  },
  {
    domain: "ledger",
    intent: "search",
    keywords: [
      "transaksi",
      "transactions",
      "cari transaksi",
      "search transaction",
      "belanja di",
      "belanja",
    ],
  },
  {
    domain: "ledger",
    intent: "balances",
    keywords: ["saldo", "balance", "dompet", "wallet", "rekening"],
  },
  {
    domain: "ledger",
    intent: "spending",
    keywords: [
      "habis berapa",
      "pengeluaran",
      "spending",
      "boros",
      "expense",
      "keluar berapa",
    ],
  },
  {
    domain: "planning",
    intent: "budget",
    keywords: ["budget", "anggaran", "sisa budget"],
  },
  {
    domain: "planning",
    intent: "due",
    keywords: ["tagihan", "jatuh tempo", "due", "bill", "tenggat"],
  },
  {
    domain: "planning",
    intent: "goals",
    keywords: ["goal", "target", "tabungan"],
  },
  {
    domain: "planning",
    intent: "debts",
    keywords: ["utang", "hutang", "piutang", "debt"],
  },
  {
    domain: "planning",
    intent: "recurring",
    keywords: ["langganan", "recurring", "subscribe", "subscription"],
  },
  {
    domain: "wealth",
    intent: "investments",
    keywords: [
      "investasi",
      "portfolio",
      "portofolio",
      "saham",
      "crypto",
      "kripto",
      "etf",
      "investment",
      // Common asset names/phrasings so "harga bitcoin" reaches the wealth
      // tools (lookupAssetPrice) instead of the general set.
      "bitcoin",
      "btc",
      "ethereum",
      "eth",
      "koin",
      "coin",
      "ticker",
      "harga saham",
      "ihsg",
      "reksadana",
      "obligasi",
      "bond",
    ],
  },
  {
    domain: "wealth",
    intent: "networth",
    keywords: ["net worth", "networth", "kekayaan", "aset", "asset"],
  },
  {
    domain: "wealth",
    intent: "rates",
    keywords: ["kurs", "exchange rate", "usd", "sgd", "idr", "nilai tukar"],
  },
  {
    domain: "insight",
    intent: "reports",
    keywords: ["laporan", "report", "insight", "analisa", "analisis", "ringkasan"],
  },
  {
    domain: "insight",
    intent: "utilities",
    keywords: ["utility", "utilitas", "kalkulator", "calculator", "simulasi"],
  },
  {
    domain: "help",
    intent: "guide",
    keywords: [
      "gimana cara",
      "how to",
      "bisa apa",
      "help",
      "fitur",
      "cara pakai",
      "guide",
    ],
  },
  {
    domain: "help",
    intent: "settings",
    keywords: [
      "setting",
      "settings",
      "timezone",
      "bahasa",
      "currency",
      "mata uang",
    ],
  },
  {
    domain: "general",
    intent: "greeting",
    keywords: [
      "hai pocky",
      "halo pocky",
      "hello pocky",
      "hi pocky",
      "hey pocky",
      "pocky",
      "pagi",
      "siang",
      "sore",
      "malam",
      "hello",
      "halo",
      "hai",
      "hi",
      "hey",
    ],
  },
];

function matchesKeyword(normalized: string, keyword: string): boolean {
  // Pad both sides so a keyword only matches whole words/phrases
  // ("tag" must not match "tagihan", "hi" must not match "this").
  return ` ${normalized} `.includes(` ${keyword} `);
}

/** Route one message to the first matching domain/intent, or the fallback. */
export function routePockyMessage(text: string): PockyRouterResult {
  const normalized = normalizePockyText(text);
  if (normalized.length > 0) {
    for (const entry of PATTERNS) {
      if (entry.keywords.some((keyword) => matchesKeyword(normalized, keyword))) {
        return { domain: entry.domain, intent: entry.intent };
      }
    }
  }
  return { domain: "general", intent: "unknown" };
}
