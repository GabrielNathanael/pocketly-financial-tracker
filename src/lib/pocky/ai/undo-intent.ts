/**
 * Pure undo intent for Pocky chat: "batalkan aksi tadi", "undo", "revert that
 * action" - and the receipt selection rules the chat undo uses.
 *
 * Dependency-free (only the text normalizer) so node:test can exercise it.
 * An undo phrase refers to the PREVIOUS action; a delete command that names a
 * module ("batalkan transfer", "undo transaction") is not an undo - the delete
 * draft builders run first and this module must never hijack their message.
 */

import { escapeRegExp } from "./text.ts";
import { normalizePockyText } from "./router.ts";

/**
 * Verbs that can ask to undo the previous action. `needsReference` verbs are
 * too vague on their own ("kembalikan", "cancel"): they only count with a word
 * pointing at an earlier action ("cancel the last action").
 */
const UNDO_VERBS: ReadonlyArray<{ word: string; needsReference: boolean }> = [
  { word: "undo", needsReference: false },
  { word: "batalkan", needsReference: false },
  { word: "batalin", needsReference: false },
  { word: "kembalikan", needsReference: true },
  { word: "balikin", needsReference: true },
  { word: "cancel", needsReference: true },
  { word: "revert", needsReference: true },
  { word: "rollback", needsReference: true },
];

/** Leading politeness words that may precede the verb ("tolong undo ..."). */
const FILLER_WORDS = new Set([
  "tolong",
  "mohon",
  "coba",
  "bisa",
  "bisakah",
  "please",
  "pls",
  "can",
  "could",
  "you",
  "pocky",
  "hey",
  "hai",
  "halo",
  "hi",
  "ya",
  "dong",
  "the",
  "my",
  "our",
  "what",
  "just",
]);

/** Words that point at an earlier action instead of a new one. */
const REFERENCE_TERMS = new Set([
  "aksi",
  "action",
  "actions",
  "tadi",
  "barusan",
  "terakhir",
  "sebelumnya",
  "pesan",
  "message",
  "yang",
  "itu",
  "ini",
  "it",
  "that",
  "this",
  "last",
  "previous",
  "one",
  "did",
  "done",
]);

/**
 * Module/entity names: a message that names one is an ordinary command
 * ("batalkan transfer", "hapus budget", "undo transaction") handled by the
 * draft builders or the normal chat path, never by the chat undo.
 */
const MODULE_TERMS = [
  "transaksi",
  "transaction",
  "transactions",
  "transfer",
  "akun",
  "account",
  "accounts",
  "kategori",
  "category",
  "categories",
  "tag",
  "tags",
  "budget",
  "anggaran",
  "goal",
  "target",
  "tabungan",
  "utang",
  "hutang",
  "piutang",
  "debt",
  "debts",
  "langganan",
  "recurring",
  "subscription",
  "cicilan",
  "installment",
  "tagihan",
  "bill",
  "saham",
  "stock",
  "stocks",
  "crypto",
  "kripto",
  "etf",
  "investasi",
  "investment",
  "trade",
  "rdn",
  "aset",
  "asset",
  "kurs",
  "harga",
  "price",
  "template",
  "rule",
  "aturan",
  "setoran",
  "deposit",
  "pembayaran",
  "payment",
  "kartu",
  "card",
  "split",
  "patungan",
  "pin",
  "top up",
  "topup",
] as const;

/** Longest first so "top up" wins over a hypothetical "top". */
const MODULE_PATTERN = new RegExp(
  `\\b(?:${[...MODULE_TERMS]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join("|")})\\b`,
);

/**
 * Drops leading markdown blockquote lines: a quoted reply arrives as
 * "> quoted text\n\nundo" and the quote must never decide the intent.
 */
function stripLeadingQuote(text: string): string {
  return text.replace(/^\s*(?:>[^\n]*(?:\n|$)\s*)+/, "");
}

/**
 * True when `text` asks to undo the previous Pocky action.
 *
 * Recognized (ID/EN): "undo", "batalkan aksi tadi/terakhir", "kembalikan aksi
 * tadi/terakhir", "undo that", "cancel the last action", "revert that action"
 * - with optional politeness prefixes and an optional leading quote.
 *
 * Rejected: anything that names a module/entity ("batalkan transfer", "hapus
 * budget", "undo transfer"), a non-undo verb ("hapus", "buat"), and an undo
 * verb followed by unrelated content ("undo kopi 25rb").
 */
export function detectUndoIntent(text: string): boolean {
  if (typeof text !== "string") return false;
  const normalized = normalizePockyText(stripLeadingQuote(text));
  if (!normalized) return false;

  const tokens = normalized.split(" ");
  let verb: (typeof UNDO_VERBS)[number] | null = null;
  let verbIndex = -1;
  for (let index = 0; index < tokens.length; index += 1) {
    const matched = UNDO_VERBS.find((entry) => entry.word === tokens[index]);
    if (matched) {
      verb = matched;
      verbIndex = index;
      break;
    }
    if (!FILLER_WORDS.has(tokens[index])) return false;
  }
  if (!verb) return false;

  const restText = tokens.slice(verbIndex + 1).join(" ");
  // Naming a module means a normal command, not an undo of the last action.
  if (MODULE_PATTERN.test(restText)) return false;
  // Everything after the verb must point back at an earlier action: this is
  // what keeps "batalkan kopi 25rb" from silently undoing something else.
  const restTokens = restText ? restText.split(" ") : [];
  if (restTokens.some((token) => !REFERENCE_TERMS.has(token) && !FILLER_WORDS.has(token))) {
    return false;
  }
  if (verb.needsReference && !restTokens.some((token) => REFERENCE_TERMS.has(token))) {
    return false;
  }
  return true;
}

/** One receipt row the chat undo may target. */
export interface UndoReceiptCandidate {
  id: string;
  messageId: string;
  kind: string;
  /** ISO timestamp of the receipt. */
  createdAt: string;
  undoneAt: string | null;
}

/**
 * Picks the receipt a chat undo should revert, or null.
 *
 * Precedence:
 * 1. Already-undone receipts are never targets (an action undoes once).
 * 2. With a replied message id only that message's receipts are eligible.
 * 3. Otherwise the newest receipt wins; equal timestamps keep input order.
 */
export function selectUndoReceipt(
  candidates: readonly UndoReceiptCandidate[],
  replyToMessageId?: string | null,
): UndoReceiptCandidate | null {
  let best: UndoReceiptCandidate | null = null;
  for (const candidate of candidates) {
    if (candidate.undoneAt) continue;
    if (replyToMessageId && candidate.messageId !== replyToMessageId) continue;
    if (!best || candidate.createdAt > best.createdAt) best = candidate;
  }
  return best;
}
