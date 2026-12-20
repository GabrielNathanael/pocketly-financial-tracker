"use server";

/**
 * Pocky AI server actions (migration 066).
 *
 * The chat pipeline itself lives in the plain server lib
 * `src/lib/pocky/ai/orchestrate.ts`, so a streaming route handler can call it;
 * `pockyChat` stays here as the compatibility wrapper around it. This file
 * keeps the actions that must run as server actions: confirming a draft card,
 * draft editor options, conversation history and memory management.
 *
 * Everything reads and writes through the caller's RLS client with an explicit
 * `user_id` filter.
 */

import { z } from "zod";
import { getCachedAuthClient } from "@/lib/supabase/auth-cache";
import { runWithPockyAuditSource } from "@/lib/pocky/audit-source";
import { getServerLanguage } from "@/lib/i18n/server-language";
import { getUserTimeZone } from "@/lib/utils/timezone-server";
import { getTodayDateStringInTimeZone, instantToDateStringInTimeZone, zonedDateToUtc } from "@/lib/utils/date";
import { deepEqual } from "@/lib/utils/deep-equal";
import { DEFAULT_CURRENCY, normalizeCurrencyCode, normalizeCurrencyCodeStrict } from "@/lib/constants/currencies";
import {
  getPockyMemories as loadPockyMemories,
  prunePockyMemories,
  upsertPockyMemory,
} from "@/lib/pocky/ai/memory";
import type { PockyLanguage } from "@/lib/pocky/ai/deterministic";
import type {
  PockyActionCard,
  PockyActionKind,
  PockyActionReceipt,
  PockyActionStatus,
  PockyChatInput,
  PockyChatResult,
  PockyConversationSummary,
  PockyMemoryItem,
  PockyStoredMessage,
} from "@/lib/pocky/ai/types";
import { sanitizeStoredActionCard } from "@/lib/pocky/ai/types";
import { orchestratePockyTurn } from "@/lib/pocky/ai/orchestrate";
import {
  buildTransactionSnapshot,
  readTransactionSnapshot,
  type TransactionSnapshot,
} from "@/lib/pocky/ai/transaction-update";
import {
  buildAccountDeleteSnapshot,
  buildAccountUpdateSnapshot,
  buildBudgetSnapshot,
  buildCategoryDeleteSnapshot,
  buildCategoryUpdateSnapshot,
  buildCryptoTradeDeleteSnapshot,
  buildDebtDeleteSnapshot,
  buildDebtPaymentDeleteSnapshot,
  buildDebtUpdateSnapshot,
  buildEtfTradeDeleteSnapshot,
  buildGoalDeleteSnapshot,
  buildGoalDepositDeleteSnapshot,
  buildGoalUpdateSnapshot,
  buildPinnedTemplateSnapshot,
  buildRecurringPauseSnapshot,
  buildRecurringSnapshot,
  buildStockTradeDeleteSnapshot,
  buildTagRuleSnapshot,
  buildTagRuleToggleSnapshot,
  buildTransactionDeleteSnapshot,
  buildTransactionTagsSnapshot,
  buildTransferSnapshot,
  CATEGORY_DELETE_SNAPSHOT_MAX_BUDGETS,
  DEBT_SNAPSHOT_MAX_ALLOCATIONS,
  DEBT_SNAPSHOT_MAX_INSTALLMENTS,
  DEBT_SNAPSHOT_MAX_PAYMENTS,
  DEBT_SNAPSHOT_MAX_TRANSACTIONS,
  GOAL_DELETE_SNAPSHOT_MAX_DEPOSITS,
  isEntityDeleteSnapshot,
  matchGoalDepositLedger,
  planGoalDepositRestore,
  readAccountDeleteSnapshot,
  readCategoryDeleteSnapshot,
  readDebtDeleteSnapshot,
  readDebtPaymentDeleteSnapshot,
  readEntitySnapshot,
  readGoalDeleteSnapshot,
  readGoalDepositDeleteSnapshot,
  readTradeDeleteSnapshot,
  type AccountDeleteRefs,
  type CategoryDeleteRefs,
  type GoalDeleteDepositEntry,
  type GoalDeleteSnapshot,
  type GoalDepositDeleteSnapshot,
  type TransactionDeleteSnapshot,
} from "@/lib/pocky/ai/entity-snapshots";
import { goalUpdateBlockedReason } from "@/lib/pocky/ai/entity-updates";
import { isProtectedSystemCategoryName } from "@/lib/utils/category-i18n";
import { createTransaction, deleteTransaction, updateTransaction } from "@/actions/transactions";
import { createAccount, deleteAccount, setDefaultAccount, updateAccount } from "@/actions/accounts";
import { deleteBudget, setBudget } from "@/actions/budgets";
import {
  createSavingsGoal,
  deleteGoalDeposit,
  deleteSavingsGoal,
  recordGoalDeposit,
  updateSavingsGoal,
} from "@/actions/goals";
import {
  createRecurringTransaction,
  deleteRecurringTransaction,
  toggleRecurringActive,
} from "@/actions/recurring";
import {
  addDebtPayment,
  createDebt,
  deleteDebt,
  deleteDebtPayment,
  updateDebt,
} from "@/actions/debts";
import { createTransfer, deleteTransfer } from "@/actions/transfers";
import { createCategory, deleteCategory, updateCategory } from "@/actions/categories";
import { refreshAssetPricesAction } from "@/actions/asset-prices";
import { fetchAndSaveForexRates } from "@/actions/exchange-rate";
import { recordStockBuy, recordStockSell, deleteStockTrade } from "@/actions/investments";
import {
  recordCryptoBuy,
  recordCryptoSell,
  deleteCryptoTrade,
  createInvestmentCashTransfer,
} from "@/actions/crypto";
import { recordEtfTrade, deleteEtfTrade } from "@/actions/etf";
import { createTagRule, deleteTagRule, setTagRuleActive } from "@/actions/tag-rules";
import { mergeTags, removeTagEverywhere, captureTagSnapshot, restoreTransactionTags } from "@/actions/tag-manager";
import { createDbPinnedTemplate, deleteDbPinnedTemplate } from "@/actions/pinned";
import type { TransactionItem } from "@/lib/utils/transaction-items";
import type { CurrencyCode, Json } from "@/types/database";

type PockySupabase = Awaited<ReturnType<typeof getCachedAuthClient>>["supabase"];

// ---------------------------------------------------------------------------
// Bilingual copy (only the entries still rendered from this file)
// ---------------------------------------------------------------------------

const COPY = {
  unauthorized: {
    id: "Sesi kamu habis. Login dulu ya.",
    en: "Your session expired. Please sign in again.",
  },
  empty: {
    id: "Pesannya kosong. Tulis sesuatu dulu ya.",
    en: "The message is empty. Write something first.",
  },
  storage: {
    id: "Chat-nya belum bisa gue simpan sekarang. Coba lagi sebentar lagi.",
    en: "I can't save this chat right now. Try again in a moment.",
  },
  rateCooldown: {
    id: "Pelan-pelan ya - tunggu beberapa detik sebelum kirim pesan lagi.",
    en: "Easy there - wait a few seconds before sending another message.",
  },
  rateDaily: {
    id: "Kuota chat hari ini sudah habis. Coba lagi besok ya.",
    en: "Today's chat quota is used up. Try again tomorrow.",
  },
  invalidPayload: {
    id: "Datanya tidak valid. Coba ulangi dari chat ya.",
    en: "That data isn't valid. Try again from the chat.",
  },
  unsupportedKind: {
    id: "Jenis aksi ini belum didukung.",
    en: "This action type isn't supported yet.",
  },
  alreadyExecuted: {
    id: "Aksi ini sudah diproses sebelumnya, jadi tidak dijalankan dua kali.",
    en: "This action was already processed, so it wasn't run twice.",
  },
  transactionMissing: {
    id: "Transaksinya sudah tidak ada. Mungkin sudah dihapus sebelumnya.",
    en: "That transaction no longer exists. It may have been deleted already.",
  },
  splitAmountUpdate: {
    id: "Transaksi ini dibayar dari beberapa akun. Ubah nominalnya lewat halaman transaksi ya.",
    en: "This transaction is paid from several accounts. Change the amount from the transaction page.",
  },
  noChanges: {
    id: "Tidak ada perubahan yang perlu disimpan.",
    en: "Nothing changed, so there was nothing to save.",
  },
  systemCategoryRename: {
    id: "Nama kategori sistem tidak bisa diubah. Kamu masih bisa mengganti ikonnya.",
    en: "A system category's name can't be changed. You can still change its icon.",
  },
  goalUpdatePaused: {
    id: "Goal ini sedang dijeda. Lanjutkan dulu goal-nya sebelum mengubah target atau tanggalnya.",
    en: "This goal is paused. Resume it before changing its target or deadline.",
  },
  goalUpdateChallenge: {
    id: "Goal tantangan menabung mengatur target dan tanggalnya sendiri. Ubah lewat halaman goal ya.",
    en: "A savings challenge derives its target and deadline. Change it from the goal page.",
  },
  goalDeleteRestricted: {
    id: "Goal tantangan atau yang dijeda belum bisa dihapus lewat Pocky karena Undo belum bisa memulihkannya persis.",
    en: "Challenge or paused goals can't be deleted through Pocky yet because Undo can't restore them exactly.",
  },
  goalDepositDeleteRestricted: {
    id: "Goal yang dijeda belum bisa dihapus setorannya lewat Pocky karena Undo belum bisa memulihkannya persis.",
    en: "Deposits of a paused goal can't be deleted through Pocky yet because Undo can't restore them exactly.",
  },
  goalRestoreChanged: {
    id: "Goal hasil Undo sudah berubah, jadi pemulihan tidak dilanjutkan. Hapus goal itu dulu kalau ingin memulihkan ulang.",
    en: "The restored goal changed since Undo started, so the restore stopped. Delete that goal first to restore it again.",
  },
  goalRestoreIncomplete: {
    id: "Undo belum selesai: {reason} Coba lagi.",
    en: "Undo didn't finish: {reason} Try again.",
  },
  goalDepositRestorePaused: {
    id: "Goal-nya sedang dijeda. Aktifkan kembali dulu sebelum Undo.",
    en: "The goal is paused. Resume it before undoing.",
  },
  receiptMissing: {
    id: "Catatan aksi ini tidak ditemukan.",
    en: "That action record wasn't found.",
  },
  alreadyUndone: {
    id: "Aksi ini sudah dibatalkan sebelumnya.",
    en: "This action was already undone.",
  },
  undoBusy: {
    id: "Aksi ini sudah dibatalkan atau Undo-nya sedang berjalan.",
    en: "This action was already undone or its Undo is still running.",
  },
  notUndoable: {
    id: "Aksi ini tidak bisa dibatalkan.",
    en: "This action can't be undone.",
  },
  entityMissing: {
    id: "Datanya sudah tidak ada. Mungkin sudah dihapus sebelumnya.",
    en: "That record no longer exists. It may have been deleted already.",
  },
  tagRuleSlotTaken: {
    id: "Rule tag dengan kriteria yang sama sudah ada. Hapus atau ubah rule itu dulu sebelum Undo.",
    en: "A tag rule with the same criteria already exists. Remove or change it before undoing.",
  },
  budgetSlotTaken: {
    id: "Budget untuk kategori, periode, dan mata uang ini sudah ada. Hapus dulu sebelum Undo.",
    en: "A budget for this category, period and currency already exists. Remove it before undoing.",
  },
  undoNoLongerPossible: {
    id: "Kondisi datanya berubah, jadi aksi ini tidak lagi bisa di-undo. Buat draft ulang ya.",
    en: "The data changed, so this action can no longer be undone. Please create the draft again.",
  },
  restoreChanged: {
    id: "Data hasil Undo sudah berubah, jadi pemulihan tidak dilanjutkan. Hapus data itu dulu kalau ingin memulihkan ulang.",
    en: "The restored data changed since Undo started, so the restore stopped. Delete it first to restore it again.",
  },
  restoreIncomplete: {
    id: "Undo belum selesai: {reason} Coba lagi.",
    en: "Undo didn't finish: {reason} Try again.",
  },
  restoreRetry: {
    id: "Undo belum selesai. Coba lagi ya.",
    en: "Undo didn't finish. Please try again.",
  },
  forexRefreshFailed: {
    id: "Gagal memperbarui kurs. Coba lagi sebentar lagi.",
    en: "Couldn't refresh exchange rates. Try again in a moment.",
  },
  actionNotRecorded: {
    id: "Aksi ini tidak tercatat di chat, jadi tidak dijalankan. Buat draft ulang ya.",
    en: "This action isn't recorded in the chat, so it wasn't run. Please create the draft again.",
  },
  cardChanged: {
    id: "Kartu ini sudah berubah di tempat lain. Muat ulang chat lalu coba lagi.",
    en: "This card changed elsewhere. Reload the chat and try again.",
  },
  cardLocked: {
    id: "Kartu ini sudah diproses, jadi tidak bisa diubah lagi.",
    en: "This card was already processed, so it can't be edited anymore.",
  },
  actionUncertain: {
    id: "Aksi ini mungkin sudah berjalan sebagian. Cek datanya dulu sebelum mencoba lagi.",
    en: "This action may have partially run. Check your data before trying again.",
  },
  receiptNotStored: {
    id: "Aksi berhasil, tapi catatan Undo-nya gagal disimpan. Aksi ini tidak bisa dibatalkan lewat chat.",
    en: "The action succeeded, but its Undo record couldn't be saved. It can't be undone from the chat.",
  },
  undoUnavailable: {
    id: "Aksi berhasil, tapi Undo tidak tersedia karena datanya tidak bisa ditemukan kembali dengan pasti.",
    en: "The action succeeded, but Undo isn't available because its data couldn't be found again exactly.",
  },
  undoStateChanged: {
    id: "Status Undo berubah di tengah jalan. Muat ulang chat-nya ya.",
    en: "The Undo state changed midway. Reload the chat.",
  },
  releaseFailed: {
    id: "Aksi gagal, tapi status kartunya gagal dikembalikan. Muat ulang chat sebelum mencoba lagi.",
    en: "The action failed, but its card status couldn't be released. Reload the chat before retrying.",
  },
} as const;

function copy(entry: { id: string; en: string }, language: PockyLanguage): string {
  return language === "en" ? entry.en : entry.id;
}

// ---------------------------------------------------------------------------
// Chat turn (compatibility wrapper around the orchestrator)
// ---------------------------------------------------------------------------

/**
 * Old chat-action entry point, kept for existing callers. The pipeline lives
 * in orchestratePockyTurn; this only resolves auth/language/timezone (the
 * caller's request context) and maps the turn back to the legacy result shape.
 */
export async function pockyChat(input: PockyChatInput): Promise<PockyChatResult> {
  const language = await getServerLanguage();
  const { supabase, user } = await getCachedAuthClient();
  if (!user) {
    return { ok: false, reply: copy(COPY.unauthorized, language), error: "unauthorized" };
  }
  const timeZone = await getUserTimeZone();
  const result = await orchestratePockyTurn(
    { supabase, userId: user.id, language, timeZone },
    input,
  );

  // Guard failures (empty message, rate limit, storage) never opened a
  // conversation: keep their legacy error codes for the chat sheet.
  const failed = !result.conversationId;
  return {
    ok: !failed && !result.providerFailed,
    reply: result.reply,
    ...(result.conversationId ? { conversationId: result.conversationId } : {}),
    ...(result.messageId ? { messageId: result.messageId } : {}),
    actionCard: result.actionCard,
    ...(result.extraActions ? { extraActions: result.extraActions } : {}),
    source: result.source,
    toolCalls: result.toolCalls,
    ...(failed ? { error: guardError(result.reply, language) } : {}),
  };
}

/** Maps a guard reply back to the error code the chat sheet classifies. */
function guardError(reply: string, language: PockyLanguage): string {
  if (reply === copy(COPY.rateCooldown, language) || reply === copy(COPY.rateDaily, language)) {
    return "rate_limited";
  }
  if (reply === copy(COPY.empty, language)) return "invalid_input";
  return "storage_error";
}

// ---------------------------------------------------------------------------
// Action confirmation (Fase C)
// ---------------------------------------------------------------------------

const transactionCardPayloadSchema = z.object({
  accountId: z.string().uuid(),
  categoryId: z.string().uuid(),
  type: z.enum(["expense", "income"]),
  amount: z.number().finite().positive(),
  currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
  description: z.string().max(500).nullable().optional(),
  transactionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

/**
 * The delete card names its target row plus display-only fields. Only
 * `transactionId` is used: the row is reloaded user-scoped before deleting, so
 * the rest can never redirect the action to another transaction.
 */
const transactionDeleteCardPayloadSchema = z.object({
  transactionId: z.string().uuid(),
  amount: z.number().finite().optional(),
  description: z.string().max(500).nullable().optional(),
  transactionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  accountId: z.string().uuid().optional(),
});

/**
 * An update card names the target row plus only the fields the user changed.
 * Everything else (account legs, tags, items, category, date) is re-read from
 * the current row at execution time - the payload can never redirect the
 * update to another row or smuggle in unlisted columns.
 */
const transactionUpdateCardPayloadSchema = z
  .object({
    transactionId: z.string().uuid(),
    amount: z.number().finite().positive().optional(),
    description: z.string().max(500).nullable().optional(),
    categoryId: z.string().uuid().optional(),
    transactionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  })
  .refine(
    (data) =>
      data.amount !== undefined ||
      data.description !== undefined ||
      data.categoryId !== undefined ||
      data.transactionDate !== undefined,
    { message: "At least one change is required" },
  );

/**
 * Update cards for modules whose Undo receipt stores the pre-update snapshot
 * and replays it through the same domain update action (migration 073). Each
 * card names its target row plus the editable values; the executor reloads the
 * row user-scoped and re-validates everything else.
 */
const accountUpdateCardPayloadSchema = z
  .object({
    accountId: z.string().uuid(),
    name: z.string().trim().min(1).max(50).optional(),
    type: z.enum(["bank", "cash", "ewallet", "credit_card", "investment"]).optional(),
    icon: z.string().max(100).nullable().optional(),
  })
  .refine((data) => data.name !== undefined || data.type !== undefined || data.icon !== undefined, {
    message: "At least one change is required",
  });

const categoryUpdateCardPayloadSchema = z
  .object({
    categoryId: z.string().uuid(),
    name: z.string().trim().min(1).max(255).optional(),
    icon: z.string().max(100).optional(),
  })
  .refine((data) => data.name !== undefined || data.icon !== undefined, {
    message: "At least one change is required",
  });

const goalUpdateCardPayloadSchema = z
  .object({
    goalId: z.string().uuid(),
    name: z.string().trim().min(1).max(255).optional(),
    targetAmount: z.number().finite().positive().optional(),
    targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    /** Display context for the editor's amount input; never sent to the action. */
    currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined || data.targetAmount !== undefined || data.targetDate !== undefined,
    { message: "At least one change is required" },
  );

const debtUpdateCardPayloadSchema = z
  .object({
    debtId: z.string().uuid(),
    counterpartyName: z.string().trim().min(1).max(255).optional(),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    notes: z.string().max(500).nullable().optional(),
  })
  .refine(
    (data) =>
      data.counterpartyName !== undefined ||
      data.dueDate !== undefined ||
      data.notes !== undefined,
    { message: "At least one change is required" },
  );

/** Exactly the fields createDbPinnedTemplate accepts. */
const pinnedTemplateCardPayloadSchema = z.object({
  name: z.string().trim().min(1).max(255),
  accountId: z.string().uuid(),
  categoryId: z.string().uuid(),
  type: z.enum(["expense", "income"]),
  amount: z.number().finite().positive(),
  currency: z.string().regex(/^[A-Za-z]{3}$/),
  description: z.string().max(500).nullable().optional(),
});

/**
 * Delete and toggle cards name their target row plus display-only labels.
 * Only `targetId` is used: the row is reloaded user-scoped before acting, so
 * the labels can never redirect the action to another entity.
 */
const entityDeleteCardPayloadSchema = z.object({
  targetId: z.string().uuid(),
  name: z.string().max(255).optional(),
  amountLabel: z.string().max(120).optional(),
  dateLabel: z.string().max(120).optional(),
  statusLabel: z.string().max(120).optional(),
  /**
   * Draft-time undo assessment for account/category deletes (the only
   * deletes that may run without an exact restore). Display/eligibility only:
   * the executor re-checks before deleting and never trusts it for safety.
   */
  undoable: z.boolean().optional(),
});

const entityToggleCardPayloadSchema = z.object({
  targetId: z.string().uuid(),
  isActive: z.boolean(),
  name: z.string().max(255).optional(),
  statusLabel: z.string().max(120).optional(),
});

const budgetCardPayloadSchema = z.object({
  categoryId: z.string().uuid(),
  amount: z.number().finite().positive(),
  currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
  periodStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const goalCardPayloadSchema = z.object({
  name: z.string().trim().min(1).max(255),
  targetAmount: z.number().finite().positive(),
  currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().max(500).nullable().optional(),
  // Savings challenge: re-validated like the goal form before createSavingsGoal
  // (which is authoritative for the target total).
  challengeConfig: z
    .object({
      frequency: z.enum(["weekly", "daily"]),
      startAmount: z.number().finite().positive(),
      stepAmount: z.number().finite(),
      periods: z.number().int().min(1).max(366),
    })
    .nullable()
    .optional(),
  challengePreset: z
    .enum(["weekly52Up", "weekly52Down", "daily365", "weeklyFlat", "custom"])
    .nullable()
    .optional(),
  challengeStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

const recurringCardPayloadSchema = z.object({
  name: z.string().trim().min(1).max(255),
  type: z.enum(["income", "expense"]),
  amount: z.number().finite().positive(),
  currency: z.string().regex(/^[A-Za-z]{3}$/),
  accountId: z.string().uuid(),
  categoryId: z.string().uuid().nullable().optional(),
  frequency: z.enum(["daily", "weekly", "monthly", "yearly"]),
  intervalCount: z.number().int().min(1),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  nextDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  isActive: z.boolean().optional(),
  autoProcess: z.boolean().optional(),
  notes: z.string().max(500).nullable().optional(),
});

const debtPaymentCardPayloadSchema = z.object({
  debtId: z.string().uuid(),
  amount: z.number().finite().positive(),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  accountId: z.string().uuid().nullable().optional(),
});

const accountCardPayloadSchema = z.object({
  name: z.string().trim().min(1).max(255),
  type: z.enum(["bank", "cash", "ewallet", "credit_card", "investment"]),
  currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
  initialBalance: z.number().finite().min(0),
});

const debtCardPayloadSchema = z.object({
  type: z.enum(["debt", "receivable"]),
  counterpartyName: z.string().trim().min(1).max(255),
  initialAmount: z.number().finite().positive(),
  currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
});

const transferCardPayloadSchema = z
  .object({
    fromAccountId: z.string().uuid(),
    toAccountId: z.string().uuid(),
    amount: z.number().finite().positive(),
    receivedAmount: z.number().finite().positive().optional(),
    transferFee: z.number().finite().min(0).optional(),
    feeCurrency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
    description: z.string().max(255).nullable().optional(),
    transferDate: z.string().min(1),
    transferDateLocal: z.string().min(1),
  })
  .refine((data) => data.fromAccountId !== data.toAccountId, {
    message: "Destination account must be different from source account",
    path: ["toAccountId"],
  });

const investmentCashTransferCardPayloadSchema = z
  .object({
    fromAccountId: z.string().uuid(),
    toAccountId: z.string().uuid(),
    grossAmount: z.number().finite().positive(),
    description: z.string().max(255).nullable().optional(),
    transferDate: z.string().min(1),
  })
  .refine((data) => data.fromAccountId !== data.toAccountId, {
    message: "Destination account must be different from source account",
    path: ["toAccountId"],
  });

const goalDepositCardPayloadSchema = z.object({
  goalId: z.string().uuid(),
  accountId: z.string().uuid(),
  type: z.literal("deposit").optional(),
  amount: z.number().finite().positive(),
  currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
  depositDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().max(255).nullable().optional(),
});

const categoryCardPayloadSchema = z.object({
  name: z.string().trim().min(1).max(255),
  type: z.enum(["expense", "income"]),
  icon: z.string().trim().max(100).optional(),
});

const refreshPricesCardPayloadSchema = z.object({
  scope: z.enum(["assets", "forex"]).optional(),
});

const stockTradeCardPayloadSchema = z.object({
  side: z.enum(["buy", "sell"]),
  ticker: z.string().trim().min(1).max(20),
  holdingId: z.string().uuid().optional(),
  accountId: z.string().uuid().optional(),
  lots: z.number().finite().positive(),
  netAmount: z.number().finite().positive(),
  tradeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const cryptoTradeCardPayloadSchema = z.object({
  side: z.enum(["buy", "sell"]),
  symbol: z.string().trim().min(1).max(20),
  name: z.string().trim().max(100).optional(),
  holdingId: z.string().uuid().optional(),
  accountId: z.string().uuid().optional(),
  quantity: z.number().finite().positive(),
  grossAmount: z.number().finite().positive(),
  pricePerUnit: z.number().finite().positive(),
  tradeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const etfTradeCardPayloadSchema = z.object({
  side: z.enum(["buy", "sell"]),
  ticker: z.string().trim().min(1).max(20),
  holdingId: z.string().uuid().optional(),
  accountId: z.string().uuid(),
  quantity: z.number().finite().positive(),
  grossAmount: z.number().finite().positive(),
  pricePerUnit: z.number().finite().positive(),
  tradeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const tagRuleCardPayloadSchema = z.object({
  field: z.enum(["description", "category", "account", "type"]),
  operator: z.enum(["contains", "equals"]),
  value: z.string().trim().min(1).max(200),
  tags: z.array(z.string().trim().min(1).max(40)).min(1).max(10),
  isActive: z.boolean().optional(),
});

const tagMergeCardPayloadSchema = z.object({
  sourceTags: z.array(z.string().trim().min(1).max(40)).min(1).max(10),
  targetTag: z.string().trim().min(1).max(40),
});

const tagRemoveCardPayloadSchema = z.object({
  tag: z.string().trim().min(1).max(40),
});

/** Reads the persisted card lifecycle; rows written before it read as pending. */
function readActionStatus(toolCalls: Json | null): PockyActionStatus {
  if (!toolCalls || typeof toolCalls !== "object" || Array.isArray(toolCalls)) return "pending";
  const status = (toolCalls as Record<string, unknown>).actionStatus;
  return status === "confirmed" || status === "cancelled" ? status : "pending";
}

type PockyRpcResponse = { data: unknown; error: { message?: string } | null };

type PockyActionRpcName =
  | "claim_pocky_action"
  | "release_pocky_action"
  | "cancel_pocky_action"
  | "update_pocky_action_card";

/**
 * Narrow RPC view of migration 078: the generated Database type (owned
 * elsewhere) does not know these functions yet. Arguments are plain values,
 * never dynamic SQL.
 */
function pockyActionRpc(
  supabase: PockySupabase,
  fn: PockyActionRpcName,
  params: Record<string, unknown>,
): Promise<PockyRpcResponse> {
  const rpc = supabase.rpc.bind(supabase) as unknown as (
    fn: string,
    params: Record<string, unknown>,
  ) => Promise<PockyRpcResponse>;
  return rpc(fn, params);
}

/** The stored card out of a tool_calls JSON object, whitelisted. */
function toolCallsActionCard(toolCalls: unknown): PockyActionCard | null {
  if (!toolCalls || typeof toolCalls !== "object" || Array.isArray(toolCalls)) return null;
  return sanitizeStoredActionCard((toolCalls as Record<string, unknown>).actionCard);
}

type ActionClaim =
  | { ok: true; messageId: string; card: PockyActionCard }
  | { ok: false; error: string };

/**
 * Atomically claims a stored draft (pending -> confirmed, migration 078)
 * before it is executed, so a reload, a double tap or an auto-confirm racing
 * the sheet can never run the same domain action twice.
 *
 * A missing/invalid message id, a message that is no longer pending, or an
 * unreadable card all refuse the execution: an action is never run without its
 * stored record. The returned card is the STORED one - execution uses it,
 * never the client's copy.
 */
async function claimActionMessage(
  supabase: PockySupabase,
  messageId: string | undefined,
  language: PockyLanguage,
): Promise<ActionClaim> {
  if (!messageId) return { ok: false, error: copy(COPY.actionNotRecorded, language) };
  const parsedId = z.string().uuid().safeParse(messageId);
  if (!parsedId.success) {
    return { ok: false, error: copy(COPY.actionNotRecorded, language) };
  }

  let claim: PockyRpcResponse;
  try {
    claim = await pockyActionRpc(supabase, "claim_pocky_action", {
      p_message_id: parsedId.data,
    });
  } catch (error) {
    console.error("[pocky-chat] failed to claim the action message", error);
    return { ok: false, error: copy(COPY.storage, language) };
  }
  if (claim.error) {
    console.error("[pocky-chat] failed to claim the action message", claim.error);
    return { ok: false, error: copy(COPY.storage, language) };
  }
  // No row: already confirmed/cancelled elsewhere, or not this user's message.
  if (!claim.data) return { ok: false, error: copy(COPY.alreadyExecuted, language) };

  const card = toolCallsActionCard(claim.data);
  if (!card) {
    // A malformed stored card must not stay locked: release it (no write ran).
    await releaseActionMessage(supabase, parsedId.data);
    return { ok: false, error: copy(COPY.invalidPayload, language) };
  }
  return { ok: true, messageId: parsedId.data, card };
}

/**
 * Puts a claimed draft back to pending (migration 078). Only called when the
 * execution error guarantees that no domain write happened - see
 * isPreWriteError for the rule. False when the release itself failed (the card
 * then stays confirmed and the caller must say so).
 */
async function releaseActionMessage(
  supabase: PockySupabase,
  messageId: string,
): Promise<boolean> {
  try {
    const { error } = await pockyActionRpc(supabase, "release_pocky_action", {
      p_message_id: messageId,
    });
    if (error) {
      console.error("[pocky-chat] failed to release the action message", error);
      return false;
    }
    return true;
  } catch (error) {
    console.error("[pocky-chat] failed to release the action message", error);
    return false;
  }
}

/**
 * Errors that are returned BEFORE any domain write is attempted: the card's
 * payload/row/snapshot checks, a read failure, or a guard that runs before its
 * insert/update/RPC.
 *
 * Everything else - a thrown error, or an error string returned by a domain
 * action - is treated as "may have written". Inspecting the domain actions
 * shows that a returned error is not proof of no write (for example
 * createTransaction inserts first and can still fail while reading the row
 * back). So the claim stays confirmed: the action can never run twice, and the
 * user is told to check the data. The cost is that a failed action which in
 * fact wrote nothing cannot be retried from the same card; the user creates a
 * new draft. That is deliberate - a lost retry is cheaper than duplicated
 * money.
 */
function isPreWriteError(error: string | undefined, language: PockyLanguage): boolean {
  if (!error) return true;
  const safe = [
    COPY.unauthorized,
    COPY.invalidPayload,
    COPY.unsupportedKind,
    COPY.transactionMissing,
    COPY.splitAmountUpdate,
    COPY.noChanges,
    COPY.systemCategoryRename,
    COPY.goalUpdatePaused,
    COPY.goalUpdateChallenge,
    COPY.goalDeleteRestricted,
    COPY.goalDepositDeleteRestricted,
    COPY.goalRestoreChanged,
    COPY.goalRestoreIncomplete,
    COPY.goalDepositRestorePaused,
    COPY.receiptMissing,
    COPY.alreadyUndone,
    COPY.notUndoable,
    COPY.entityMissing,
    COPY.tagRuleSlotTaken,
    COPY.budgetSlotTaken,
    COPY.undoNoLongerPossible,
    COPY.restoreChanged,
    COPY.restoreIncomplete,
    COPY.restoreRetry,
    COPY.forexRefreshFailed,
    COPY.storage,
    COPY.actionNotRecorded,
    COPY.cardChanged,
    COPY.cardLocked,
  ];
  return safe.some((entry) => copy(entry, language) === error);
}

/**
 * Undo receipt data of a successful card: a create points at the row Undo
 * deletes, an update carries the pre-update snapshot Undo restores, and a
 * delete (migration 074) carries the snapshot Undo re-creates.
 */
interface ActionReceiptData {
  action: "create" | "update" | "delete";
  kind: PockyActionKind;
  entityId: string;
  entityTable: string;
  /** JSON-safe whitelist, only for an update/delete receipt. */
  snapshot?: Json | null;
}

interface ActionExecutionResult {
  success?: boolean;
  error?: string;
  redirectTo?: string;
  /** Present when the action wrote something Undo can reverse. */
  receipt?: ActionReceiptData;
  /**
   * The action wrote something but its row could not be read back, so no
   * Undo receipt could be built. Surfaced on the card, never silently lost.
   */
  undoUnavailable?: boolean;
}

/** Reads `data.id` out of a domain action result (error unions included). */
function resultEntityId(result: unknown): string | null {
  if (!result || typeof result !== "object" || !("data" in result)) return null;
  const data = (result as { data?: unknown }).data;
  if (!data || typeof data !== "object" || !("id" in data)) return null;
  const id = (data as { id?: unknown }).id;
  return typeof id === "string" && id ? id : null;
}

/** Receipt fields for one successful create (empty when no id came back). */
function createdEntity(
  kind: PockyActionKind,
  entityId: string | null,
  entityTable: string,
): { receipt?: ActionReceiptData } {
  return entityId
    ? { receipt: { action: "create", kind, entityId, entityTable } }
    : {};
}

/**
 * Receipt for one successful delete: Undo re-creates the row from the
 * whitelisted snapshot through the same domain create action.
 */
function deletedEntity(
  kind: PockyActionKind,
  entityId: string,
  entityTable: string,
  snapshot: unknown,
): { receipt: ActionReceiptData } {
  return {
    receipt: {
      action: "delete",
      kind,
      entityId,
      entityTable,
      snapshot: snapshot as unknown as Json,
    },
  };
}

/**
 * Receipt for one successful update: Undo replays the whitelisted pre-update
 * snapshot through the same domain update action. Toggles share it (the
 * snapshot is the previous on/off value re-applied by the same setter).
 */
function updatedEntity(
  kind: PockyActionKind,
  entityId: string,
  entityTable: string,
  snapshot: unknown,
): { receipt: ActionReceiptData } {
  return {
    receipt: {
      action: "update",
      kind,
      entityId,
      entityTable,
      snapshot: snapshot as unknown as Json,
    },
  };
}

/**
 * Whether one ledger row really belongs to this goal: either it carries the
 * goal's Ref tag, or its description is exactly the shape recordGoalDeposit
 * writes for this goal name (title, optional notes, no other goal's name
 * sharing the prefix).
 */
function isGoalLedgerDescription(
  description: string,
  goalName: string,
  goalId: string,
): boolean {
  if (description.includes(`[Ref:goal-${goalId}]`)) return true;
  for (const prefix of [`Alokasi Tabungan: ${goalName}`, `Penarikan Tabungan: ${goalName}`]) {
    if (!description.startsWith(prefix)) continue;
    const rest = description.slice(prefix.length);
    if (rest === "" || rest.startsWith(" • ") || rest.startsWith(" [Ref:")) return true;
  }
  return false;
}

/**
 * One ledger transaction that may belong to a goal deposit, with exactly the
 * columns the delete needs to snapshot and to re-create on failure.
 */
interface GoalDepositLedgerRow {
  id: string;
  account_id: string;
  category_id: string | null;
  type: string;
  amount: number | string;
  currency: string;
  description: string | null;
  transaction_date: string;
  tags: unknown;
  items: unknown;
}

/**
 * Loads the one ledger transaction a goal deposit wrote. The deposit row has
 * no transaction id, so the link is rebuilt from exactly what
 * recordGoalDeposit stored: the goal Ref tag (or the exact legacy
 * description), type, amount, currency, account and the deposit date in the
 * user's timezone. Zero or several candidates return null - never a guess.
 */
async function loadGoalDepositLedger(
  supabase: PockySupabase,
  userId: string,
  goal: { id: string; name: string },
  deposit: {
    type: string | null;
    amount: number | string | null;
    currency: string | null;
    account_id: string | null;
    deposit_date: string | null;
    notes: string | null;
  },
  timeZone: string,
): Promise<GoalDepositLedgerRow | null> {
  const depositDate = (deposit.deposit_date ?? "").slice(0, 10);
  if (!depositDate) return null;

  const columns =
    "id, account_id, category_id, type, amount, currency, description, transaction_date, tags, items";
  const safeGoalName = goal.name.replace(/[%_,()]/g, " ").trim();
  const refSelect = supabase
    .from("transactions")
    .select(columns)
    .eq("user_id", userId)
    .ilike("description", `%[Ref:goal-${goal.id}]%`);
  const nameSelect = safeGoalName
    ? supabase
        .from("transactions")
        .select(columns)
        .eq("user_id", userId)
        .or(
          `description.ilike.%Alokasi Tabungan: ${safeGoalName}%,description.ilike.%Penarikan Tabungan: ${safeGoalName}%`,
        )
    : null;
  const [refResult, nameResult] = await Promise.all([
    refSelect,
    nameSelect ?? Promise.resolve({ data: null, error: null }),
  ]);
  if (refResult.error || nameResult.error) {
    console.error(
      "[pocky-chat] failed to load the goal deposit transactions",
      refResult.error ?? nameResult.error,
    );
    return null;
  }
  const byId = new Map<string, GoalDepositLedgerRow>();
  for (const row of [
    ...((refResult.data ?? []) as GoalDepositLedgerRow[]),
    ...((nameResult.data ?? []) as GoalDepositLedgerRow[]),
  ]) {
    byId.set(row.id, row);
  }
  // The date is the only part matchGoalDepositLedger cannot check: the same
  // instant is a different calendar day depending on the user's zone.
  const rowsOnDate = [...byId.values()].filter((row) =>
    row.transaction_date
      ? instantToDateStringInTimeZone(row.transaction_date, timeZone) === depositDate
      : false,
  );
  return matchGoalDepositLedger(goal, deposit, rowsOnDate) as GoalDepositLedgerRow | null;
}

/**
 * Counts the rows deleteAccount would cascade or unlink (same set the undo
 * snapshot validates): transfers, recurring rows, goal deposits and the
 * balance-event history. Null when a count could not be read - the caller
 * then refuses instead of promising or silently dropping Undo.
 */
async function loadAccountDeleteRefs(
  supabase: PockySupabase,
  userId: string,
  accountId: string,
): Promise<AccountDeleteRefs | null> {
  const [transferOut, transferIn, recurring, deposits, events] = await Promise.all([
    supabase
      .from("transfers")
      .select("*", { count: "exact", head: true })
      .eq("from_account_id", accountId)
      .eq("user_id", userId),
    supabase
      .from("transfers")
      .select("*", { count: "exact", head: true })
      .eq("to_account_id", accountId)
      .eq("user_id", userId),
    supabase
      .from("recurring_transactions")
      .select("*", { count: "exact", head: true })
      .eq("account_id", accountId)
      .eq("user_id", userId),
    supabase
      .from("savings_goal_deposits")
      .select("*", { count: "exact", head: true })
      .eq("account_id", accountId)
      .eq("user_id", userId),
    supabase
      .from("account_balance_events")
      .select("*", { count: "exact", head: true })
      .eq("account_id", accountId)
      .eq("user_id", userId),
  ]);
  if (
    transferOut.error ||
    transferIn.error ||
    recurring.error ||
    deposits.error ||
    events.error
  ) {
    console.error(
      "[pocky-chat] failed to count account references before deleting",
      transferOut.error ?? transferIn.error ?? recurring.error ?? deposits.error ?? events.error,
    );
    return null;
  }
  return {
    transferCount: (transferOut.count ?? 0) + (transferIn.count ?? 0),
    recurringCount: recurring.count ?? 0,
    goalDepositCount: deposits.count ?? 0,
    balanceEventCount: events.count ?? 0,
  };
}

/** Counts the rows deleteCategory would unlink (recurring, goals, children). */
async function loadCategoryDeleteRefs(
  supabase: PockySupabase,
  userId: string,
  categoryId: string,
): Promise<CategoryDeleteRefs | null> {
  const [recurring, goals, children] = await Promise.all([
    supabase
      .from("recurring_transactions")
      .select("*", { count: "exact", head: true })
      .eq("category_id", categoryId)
      .eq("user_id", userId),
    supabase
      .from("savings_goals")
      .select("*", { count: "exact", head: true })
      .eq("category_id", categoryId)
      .eq("user_id", userId),
    supabase
      .from("categories")
      .select("*", { count: "exact", head: true })
      .eq("parent_id", categoryId)
      .eq("user_id", userId),
  ]);
  if (recurring.error || goals.error || children.error) {
    console.error(
      "[pocky-chat] failed to count category references before deleting",
      recurring.error ?? goals.error ?? children.error,
    );
    return null;
  }
  return {
    recurringCount: recurring.count ?? 0,
    goalCount: goals.count ?? 0,
    childCategoryCount: children.count ?? 0,
  };
}

/**
 * debt_payments columns the generated Database type does not know yet
 * (migration 032). The executor reads the rows with select("*"), so the values
 * exist at runtime; this narrow view keeps the cast in one place.
 */
interface DebtPaymentLedgerRow {
  id: string;
  debt_id: string;
  amount: number;
  payment_date: string;
  currency: string | null;
  amount_base: number | null;
  exchange_rate_used: number | null;
  exchange_rate_as_of: string | null;
  linked_transaction_id: string | null;
  created_at: string;
}

/**
 * Loads ledger rows (plus their split legs) into the transaction delete
 * snapshots Undo later re-creates through createTransaction. Null when any row
 * cannot be replayed exactly or vanished between the two reads - the caller
 * then refuses the delete instead of losing a ledger row.
 */
async function loadTransactionDeleteSnapshots(
  supabase: PockySupabase,
  userId: string,
  transactionIds: ReadonlyArray<string>,
  cap: number,
): Promise<TransactionDeleteSnapshot[] | null> {
  const ids = [...new Set(transactionIds)];
  if (ids.length === 0) return [];
  if (ids.length > cap) return null;
  const [txResult, splitResult] = await Promise.all([
    supabase
      .from("transactions")
      .select(
        "id, type, amount, currency, category_id, account_id, transaction_date, description, tags, items",
      )
      .in("id", ids)
      .eq("user_id", userId),
    supabase
      .from("transaction_splits")
      .select("transaction_id, account_id, amount, sort_order")
      .in("transaction_id", ids)
      .eq("user_id", userId)
      .order("sort_order", { ascending: true }),
  ]);
  if (txResult.error || splitResult.error) {
    console.error(
      "[pocky-chat] failed to load the ledger rows of a debt snapshot",
      txResult.error ?? splitResult.error,
    );
    return null;
  }
  const rows = txResult.data ?? [];
  // A row disappeared between the id query and this read: refuse.
  if (rows.length !== ids.length) return null;
  const splitsByTransaction = new Map<
    string,
    Array<{ account_id: string; amount: number; sort_order: number }>
  >();
  for (const split of splitResult.data ?? []) {
    const list = splitsByTransaction.get(split.transaction_id) ?? [];
    list.push({
      account_id: split.account_id,
      amount: split.amount,
      sort_order: split.sort_order,
    });
    splitsByTransaction.set(split.transaction_id, list);
  }
  const snapshots: TransactionDeleteSnapshot[] = [];
  for (const row of rows) {
    const snapshot = buildTransactionDeleteSnapshot(row, splitsByTransaction.get(row.id) ?? []);
    if (!snapshot) return null;
    snapshots.push(snapshot);
  }
  return snapshots;
}

/** The cash account of a trade, as the restore snapshot stores it. */
async function loadTradeAccount(
  supabase: PockySupabase,
  userId: string,
  accountId: string,
): Promise<{ id: string; current_balance: number } | null> {
  const { data, error } = await supabase
    .from("accounts")
    .select("id, current_balance")
    .eq("id", accountId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    console.error("[pocky-chat] failed to load the trade cash account", error);
    return null;
  }
  return data;
}

/**
 * The one fee expense linked to a trade, as a transaction delete snapshot.
 * null when none exists; undefined when it cannot be replayed exactly (more
 * than one linked row, or a row the snapshot builder refuses) - the caller
 * then refuses the delete instead of leaving an un-undoable fee.
 */
async function loadTradeFeeTransaction(
  supabase: PockySupabase,
  userId: string,
  column: "stock_trade_id" | "crypto_trade_id" | "etf_trade_id",
  tradeId: string,
): Promise<TransactionDeleteSnapshot | null | undefined> {
  const { data, error } = await supabase
    .from("transactions")
    .select("id")
    .eq(column, tradeId)
    .eq("user_id", userId)
    .limit(2);
  if (error) {
    console.error("[pocky-chat] failed to load the trade fee transaction", error);
    return undefined;
  }
  const rows = data ?? [];
  if (rows.length === 0) return null;
  if (rows.length > 1) return undefined;
  const snapshots = await loadTransactionDeleteSnapshots(supabase, userId, [rows[0].id], 1);
  if (!snapshots || snapshots.length !== 1) return undefined;
  return snapshots[0];
}

/**
 * Execute a stock/crypto/ETF SELL delete with its exact restore receipt. The
 * row is reloaded user-scoped (the payload is never trusted), the snapshot is
 * captured BEFORE the domain delete and an incomplete one refuses the delete.
 */
async function executeTradeDelete(
  kind: "stockTradeDelete" | "cryptoTradeDelete" | "etfTradeDelete",
  payload: Record<string, unknown>,
  supabase: PockySupabase,
  userId: string,
  language: PockyLanguage,
): Promise<ActionExecutionResult> {
  const parsed = entityDeleteCardPayloadSchema.safeParse(payload);
  if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
  const tradeId = parsed.data.targetId;

  if (kind === "stockTradeDelete") {
    const { data: trade, error } = await supabase
      .from("stock_trades")
      .select(
        "id, account_id, holding_id, ticker, currency, type, net_amount, buy_cost, realized_pnl, lots, shares, price_per_share, stamp_duty, notes, trade_date, created_at",
      )
      .eq("id", tradeId)
      .eq("user_id", userId)
      .maybeSingle();
    if (error) {
      console.error("[pocky-chat] failed to load the stock trade to delete", error);
      return { error: copy(COPY.storage, language) };
    }
    if (!trade) return { error: copy(COPY.entityMissing, language) };
    if (trade.type !== "sell") return { error: copy(COPY.notUndoable, language) };

    const account = await loadTradeAccount(supabase, userId, trade.account_id);
    if (!account) return { error: copy(COPY.entityMissing, language) };
    const { data: holding, error: holdingError } = await supabase
      .from("stock_holdings")
      .select(
        "id, account_id, ticker, currency, lots, total_shares, total_cost, avg_buy_price, notes, created_at, updated_at",
      )
      .eq("user_id", userId)
      .eq("account_id", trade.account_id)
      .ilike("ticker", trade.ticker)
      .maybeSingle();
    if (holdingError) {
      console.error("[pocky-chat] failed to load the stock holding to restore", holdingError);
      return { error: copy(COPY.storage, language) };
    }
    const fee = await loadTradeFeeTransaction(supabase, userId, "stock_trade_id", trade.id);
    if (fee === undefined) return { error: copy(COPY.notUndoable, language) };

    const snapshot = buildStockTradeDeleteSnapshot({
      trade,
      holding: holding ?? null,
      account,
      feeTransaction: fee,
    });
    if (!snapshot) return { error: copy(COPY.notUndoable, language) };

    const result = await deleteStockTrade(trade.id);
    if ("error" in result && result.error) return { error: result.error };
    return {
      success: true,
      redirectTo: "/investments",
      ...deletedEntity(kind, trade.id, "stock_trades", snapshot),
    };
  }

  if (kind === "cryptoTradeDelete") {
    const { data: trade, error } = await supabase
      .from("crypto_trades")
      .select(
        "id, account_id, holding_id, symbol, type, currency, quantity, requested_amount, gross_amount, fee_amount, fee_currency, price_per_unit, cost_basis, realized_pnl, notes, trade_date, created_at",
      )
      .eq("id", tradeId)
      .eq("user_id", userId)
      .maybeSingle();
    if (error) {
      console.error("[pocky-chat] failed to load the crypto trade to delete", error);
      return { error: copy(COPY.storage, language) };
    }
    if (!trade) return { error: copy(COPY.entityMissing, language) };
    if (trade.type !== "sell") return { error: copy(COPY.notUndoable, language) };

    const account = await loadTradeAccount(supabase, userId, trade.account_id);
    if (!account) return { error: copy(COPY.entityMissing, language) };
    const { data: holding, error: holdingError } = await supabase
      .from("crypto_holdings")
      .select(
        "id, account_id, symbol, name, quantity, cost_basis, average_buy_price, price_currency, notes, created_at, updated_at",
      )
      .eq("user_id", userId)
      .eq("account_id", trade.account_id)
      .ilike("symbol", trade.symbol)
      .maybeSingle();
    if (holdingError) {
      console.error("[pocky-chat] failed to load the crypto holding to restore", holdingError);
      return { error: copy(COPY.storage, language) };
    }
    const fee = await loadTradeFeeTransaction(supabase, userId, "crypto_trade_id", trade.id);
    if (fee === undefined) return { error: copy(COPY.notUndoable, language) };

    const snapshot = buildCryptoTradeDeleteSnapshot({
      trade,
      holding: holding ?? null,
      account,
      feeTransaction: fee,
    });
    if (!snapshot) return { error: copy(COPY.notUndoable, language) };

    const result = await deleteCryptoTrade(trade.id);
    if ("error" in result && result.error) return { error: result.error };
    return {
      success: true,
      redirectTo: "/investments",
      ...deletedEntity(kind, trade.id, "crypto_trades", snapshot),
    };
  }

  const { data: trade, error } = await supabase
    .from("etf_trades")
    .select(
      "id, account_id, ticker, currency, type, quantity, price_per_unit, gross_amount, fee_amount, buy_cost, realized_pnl, notes, trade_date, created_at",
    )
    .eq("id", tradeId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    console.error("[pocky-chat] failed to load the ETF trade to delete", error);
    return { error: copy(COPY.storage, language) };
  }
  if (!trade) return { error: copy(COPY.entityMissing, language) };
  if (trade.type !== "sell") return { error: copy(COPY.notUndoable, language) };

  const account = await loadTradeAccount(supabase, userId, trade.account_id);
  if (!account) return { error: copy(COPY.entityMissing, language) };
  const { data: holding, error: holdingError } = await supabase
    .from("etf_holdings")
    .select(
      "id, account_id, ticker, currency, quantity, total_cost, avg_buy_price, broker_name, notes, created_at, updated_at",
    )
    .eq("user_id", userId)
    .eq("account_id", trade.account_id)
    .ilike("ticker", trade.ticker)
    .maybeSingle();
  if (holdingError) {
    console.error("[pocky-chat] failed to load the ETF holding to restore", holdingError);
    return { error: copy(COPY.storage, language) };
  }
  const fee = await loadTradeFeeTransaction(supabase, userId, "etf_trade_id", trade.id);
  if (fee === undefined) return { error: copy(COPY.notUndoable, language) };

  const snapshot = buildEtfTradeDeleteSnapshot({
    trade,
    holding: holding ?? null,
    account,
    feeTransaction: fee,
  });
  if (!snapshot) return { error: copy(COPY.notUndoable, language) };

  const result = await deleteEtfTrade(trade.id);
  if ("error" in result && result.error) return { error: result.error };
  return {
    success: true,
    redirectTo: "/investments",
    ...deletedEntity(kind, trade.id, "etf_trades", snapshot),
  };
}

/** Re-validates and executes one confirmed card through its domain action. */
async function executeConfirmedCard(
  card: PockyActionCard,
  context: { supabase: PockySupabase; userId: string; language: PockyLanguage },
): Promise<ActionExecutionResult> {
  const { supabase, userId, language } = context;
  switch (card.kind) {
    case "transaction": {
      const parsed = transactionCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      const result = await createTransaction({
        accountId: payload.accountId,
        categoryId: payload.categoryId,
        type: payload.type,
        amount: payload.amount,
        ...(payload.currency ? { currency: payload.currency } : {}),
        description: payload.description ?? null,
        transactionDate: payload.transactionDate,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/transactions",
        ...createdEntity("transaction", resultEntityId(result), "transactions"),
      };
    }
    case "transactionDelete": {
      const parsed = transactionDeleteCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      // Never trust the payload: reload the row user-scoped first, so a stale
      // (already deleted) or forged card can never remove another user's row.
      const { data: row, error: loadError } = await supabase
        .from("transactions")
        .select(
          "id, type, amount, currency, category_id, account_id, transaction_date, description, tags, items",
        )
        .eq("id", parsed.data.transactionId)
        .eq("user_id", userId)
        .maybeSingle();
      if (loadError) {
        console.error("[pocky-chat] failed to load the transaction to delete", loadError);
        return { error: copy(COPY.storage, language) };
      }
      if (!row) return { error: copy(COPY.transactionMissing, language) };

      const { data: splitRows, error: splitError } = await supabase
        .from("transaction_splits")
        .select("account_id, amount, sort_order")
        .eq("transaction_id", row.id)
        .eq("user_id", userId)
        .order("sort_order", { ascending: true });
      if (splitError) {
        // Without the legs a restore could collapse a split payment.
        console.error("[pocky-chat] failed to load the transaction legs", splitError);
        return { error: copy(COPY.storage, language) };
      }

      // Snapshot BEFORE the delete: Undo re-creates exactly this row through
      // createTransaction. Null means it cannot be replayed safely, so the
      // delete is refused instead of leaving an un-undoable change.
      const snapshot = buildTransactionDeleteSnapshot(row, splitRows ?? []);
      if (!snapshot) return { error: copy(COPY.notUndoable, language) };

      // deleteTransaction keeps its own guards (managed rows, balance checks).
      const result = await deleteTransaction(row.id);
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/transactions",
        ...deletedEntity("transactionDelete", row.id, "transactions", snapshot),
      };
    }
    case "transactionUpdate": {
      const parsed = transactionUpdateCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      // Never trust the payload: reload the row user-scoped and take every
      // untouched field from it, never from the client.
      const { data: current, error: loadError } = await supabase
        .from("transactions")
        .select(
          "id, type, amount, currency, category_id, account_id, transaction_date, description, tags, items",
        )
        .eq("id", payload.transactionId)
        .eq("user_id", userId)
        .maybeSingle();
      if (loadError) {
        console.error("[pocky-chat] failed to load the transaction to update", loadError);
        return { error: copy(COPY.storage, language) };
      }
      if (!current) return { error: copy(COPY.transactionMissing, language) };

      const { data: splitRows, error: splitError } = await supabase
        .from("transaction_splits")
        .select("account_id, amount, sort_order")
        .eq("transaction_id", current.id)
        .eq("user_id", userId)
        .order("sort_order", { ascending: true });
      if (splitError) {
        // Without the legs a restore could collapse a split payment.
        console.error("[pocky-chat] failed to load the transaction legs", splitError);
        return { error: copy(COPY.storage, language) };
      }

      // Snapshot BEFORE the write: Undo replays exactly these values through
      // updateTransaction. Null means the row cannot be restored safely, so
      // the update is refused instead of leaving an un-undoable change.
      const snapshot = buildTransactionSnapshot(current, splitRows ?? []);
      if (!snapshot) return { error: copy(COPY.notUndoable, language) };

      const currentAmount = Number(current.amount) || 0;
      const nextAmount = payload.amount ?? currentAmount;
      // Pocky cannot reallocate split legs, so changing the total of a
      // multi-leg row is refused instead of guessing a new per-account split.
      if (
        snapshot.payments &&
        snapshot.payments.length > 1 &&
        payload.amount !== undefined &&
        Math.abs(payload.amount - currentAmount) > 0.005
      ) {
        return { error: copy(COPY.splitAmountUpdate, language) };
      }

      const result = await updateTransaction(current.id, {
        accountId: snapshot.accountId,
        categoryId: payload.categoryId ?? snapshot.categoryId,
        type: snapshot.type,
        amount: nextAmount,
        ...(snapshot.currency ? { currency: snapshot.currency } : {}),
        description:
          payload.description !== undefined ? payload.description : snapshot.description,
        tags: snapshot.tags,
        ...(snapshot.items ? { items: snapshot.items as TransactionItem[] } : {}),
        ...(snapshot.payments && snapshot.payments.length > 1
          ? { payments: snapshot.payments }
          : {}),
        transactionDate: payload.transactionDate ?? snapshot.transactionDate,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/transactions",
        receipt: {
          action: "update",
          kind: "transactionUpdate",
          entityId: current.id,
          entityTable: "transactions",
          snapshot: snapshot as unknown as Json,
        },
      };
    }
    // -----------------------------------------------------------------------
    // Update drafts whose Undo replays a snapshot through the same domain
    // update action (migration 073). The target is reloaded user-scoped and
    // snapshotted BEFORE the write: a row that cannot be restored exactly is
    // refused, never updated without its receipt.
    // -----------------------------------------------------------------------
    case "accountUpdate": {
      const parsed = accountUpdateCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      const { data: current, error: loadError } = await supabase
        .from("accounts")
        .select("id, name, type, icon, currency, is_active")
        .eq("id", payload.accountId)
        .eq("user_id", userId)
        .maybeSingle();
      if (loadError) {
        console.error("[pocky-chat] failed to load the account to update", loadError);
        return { error: copy(COPY.storage, language) };
      }
      if (!current) return { error: copy(COPY.entityMissing, language) };
      const snapshot = buildAccountUpdateSnapshot(current);
      if (!snapshot) return { error: copy(COPY.notUndoable, language) };

      const nextName = payload.name ?? snapshot.name;
      const nextType = payload.type ?? snapshot.type;
      const nextIcon = payload.icon !== undefined ? payload.icon : snapshot.icon;
      if (
        nextName === current.name &&
        nextType === current.type &&
        nextIcon === current.icon
      ) {
        return { error: copy(COPY.noChanges, language) };
      }
      // updateAccount keeps its own guards (investment holdings, credit-card
      // settings, currency immutability) and reports their refusal back here.
      const result = await updateAccount(current.id, {
        name: nextName,
        type: nextType,
        currency: snapshot.currency,
        // Ignored by the action; only the validation schema requires it.
        initialBalance: 0,
        icon: nextIcon,
        isActive: snapshot.isActive,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/accounts",
        ...updatedEntity("accountUpdate", current.id, "accounts", snapshot),
      };
    }
    case "categoryUpdate": {
      const parsed = categoryUpdateCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      const { data: current, error: loadError } = await supabase
        .from("categories")
        .select("id, name, type, icon")
        .eq("id", payload.categoryId)
        .eq("user_id", userId)
        .maybeSingle();
      if (loadError) {
        console.error("[pocky-chat] failed to load the category to update", loadError);
        return { error: copy(COPY.storage, language) };
      }
      if (!current) return { error: copy(COPY.entityMissing, language) };
      const snapshot = buildCategoryUpdateSnapshot(current);
      if (!snapshot) return { error: copy(COPY.notUndoable, language) };

      const nextName = payload.name ?? snapshot.name;
      const nextIcon = payload.icon ?? snapshot.icon;
      if (nextName === current.name && nextIcon === current.icon) {
        return { error: copy(COPY.noChanges, language) };
      }
      // updateCategory preserves a system category's canonical name instead of
      // renaming it: refuse the rename explicitly rather than report success
      // for a name that did not change.
      if (nextName !== current.name && isProtectedSystemCategoryName(current.name)) {
        return { error: copy(COPY.systemCategoryRename, language) };
      }
      const result = await updateCategory(current.id, {
        name: nextName,
        type: snapshot.type,
        icon: nextIcon,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/categories",
        ...updatedEntity("categoryUpdate", current.id, "categories", snapshot),
      };
    }
    case "goalUpdate": {
      const parsed = goalUpdateCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      const { data: current, error: loadError } = await supabase
        .from("savings_goals")
        .select("id, name, target_amount, target_date, status, challenge_config")
        .eq("id", payload.goalId)
        .eq("user_id", userId)
        .maybeSingle();
      if (loadError) {
        console.error("[pocky-chat] failed to load the goal to update", loadError);
        return { error: copy(COPY.storage, language) };
      }
      if (!current) return { error: copy(COPY.entityMissing, language) };
      const snapshot = buildGoalUpdateSnapshot(current);
      if (!snapshot) return { error: copy(COPY.notUndoable, language) };

      const currentAmount = snapshot.targetAmount;
      const nextName = payload.name ?? snapshot.name;
      const nextAmount = payload.targetAmount ?? currentAmount;
      const nextDate = payload.targetDate ?? snapshot.targetDate;
      const amountChanged = Math.abs(nextAmount - currentAmount) > 0.005;
      const dateChanged = nextDate !== snapshot.targetDate;
      if (nextName === snapshot.name && !amountChanged && !dateChanged) {
        return { error: copy(COPY.noChanges, language) };
      }
      // Never send status/challenge fields: only name/target/deadline go
      // through updateSavingsGoal. A challenge schedule derives its target and
      // deadline, and a paused goal is mid-transition, so those two are
      // refused for both instead of silently rewritten.
      const blocked = goalUpdateBlockedReason(
        { status: current.status, hasChallenge: !!current.challenge_config },
        { targetAmount: amountChanged, targetDate: dateChanged },
      );
      if (blocked === "challenge") {
        return { error: copy(COPY.goalUpdateChallenge, language) };
      }
      if (blocked === "paused") {
        return { error: copy(COPY.goalUpdatePaused, language) };
      }
      const result = await updateSavingsGoal(current.id, {
        ...(nextName !== snapshot.name ? { name: nextName } : {}),
        ...(amountChanged ? { targetAmount: nextAmount } : {}),
        ...(dateChanged ? { targetDate: nextDate } : {}),
      });
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/goals",
        ...updatedEntity("goalUpdate", current.id, "savings_goals", snapshot),
      };
    }
    case "debtUpdate": {
      const parsed = debtUpdateCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      const { data: current, error: loadError } = await supabase
        .from("debts")
        .select("id, counterparty_name, due_date, notes")
        .eq("id", payload.debtId)
        .eq("user_id", userId)
        .maybeSingle();
      if (loadError) {
        console.error("[pocky-chat] failed to load the debt to update", loadError);
        return { error: copy(COPY.storage, language) };
      }
      if (!current) return { error: copy(COPY.entityMissing, language) };
      const snapshot = buildDebtUpdateSnapshot(current);
      if (!snapshot) return { error: copy(COPY.notUndoable, language) };

      const nextName = payload.counterpartyName ?? snapshot.counterpartyName;
      const nextNotes = payload.notes !== undefined ? payload.notes : snapshot.notes;
      const nextDue = payload.dueDate !== undefined ? payload.dueDate : snapshot.dueDate;
      const dueChanged = nextDue !== snapshot.dueDate;
      if (nextName === snapshot.counterpartyName && nextNotes === snapshot.notes && !dueChanged) {
        return { error: copy(COPY.noChanges, language) };
      }
      // updateDebt rewrites the header only (plus the single-row schedule date
      // it keeps in sync) - it never regenerates installments or allocations.
      const result = await updateDebt(current.id, {
        counterpartyName: nextName,
        ...(dueChanged ? { dueDate: nextDue } : {}),
        notes: nextNotes,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/debts",
        ...updatedEntity("debtUpdate", current.id, "debts", snapshot),
      };
    }
    // -----------------------------------------------------------------------
    // Delete drafts whose Undo re-creates the row from a snapshot (migration
    // 074). Each target is reloaded user-scoped here and snapshotted BEFORE
    // the delete: a row that cannot be restored exactly is refused, never
    // deleted without its receipt.
    // -----------------------------------------------------------------------
    case "goalDelete": {
      const parsed = entityDeleteCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const { data: goal, error: loadError } = await supabase
        .from("savings_goals")
        .select(
          "id, name, target_amount, current_amount, currency, target_date, category_id, icon, status, notes, challenge_config, challenge_preset, challenge_start_date, paused_at",
        )
        .eq("id", parsed.data.targetId)
        .eq("user_id", userId)
        .maybeSingle();
      if (loadError) {
        console.error("[pocky-chat] failed to load the goal to delete", loadError);
        return { error: copy(COPY.storage, language) };
      }
      if (!goal) return { error: copy(COPY.entityMissing, language) };

      const { data: depositRows, error: depositError } = await supabase
        .from("savings_goal_deposits")
        .select("id, type, amount, currency, deposit_date, account_id, notes, created_at")
        .eq("goal_id", goal.id)
        .eq("user_id", userId)
        .order("deposit_date", { ascending: true })
        .order("created_at", { ascending: true })
        // One past the cap tells the snapshot builder to refuse.
        .limit(GOAL_DELETE_SNAPSHOT_MAX_DEPOSITS + 1);
      if (depositError) {
        console.error("[pocky-chat] failed to load the goal deposits", depositError);
        return { error: copy(COPY.storage, language) };
      }

      // Exactly the transactions deleteSavingsGoal removes: the Ref tag
      // first, the legacy name prefix as fallback (same queries, same
      // re-filter). Anything unmatched refuses the delete below.
      const safeGoalName = goal.name.replace(/[%_,()]/g, " ").trim();
      const refSelect = supabase
        .from("transactions")
        .select("id")
        .eq("user_id", userId)
        .ilike("description", `%[Ref:goal-${goal.id}]%`);
      const nameSelect = safeGoalName
        ? supabase
            .from("transactions")
            .select("id, description")
            .eq("user_id", userId)
            .or(
              `description.ilike.%Alokasi Tabungan: ${safeGoalName}%,description.ilike.%Penarikan Tabungan: ${safeGoalName}%`,
            )
        : null;
      const [refResult, nameResult] = await Promise.all([
        refSelect,
        nameSelect ?? Promise.resolve({ data: null, error: null }),
      ]);
      if (refResult.error || nameResult.error) {
        console.error(
          "[pocky-chat] failed to load the goal transactions",
          refResult.error ?? nameResult.error,
        );
        return { error: copy(COPY.storage, language) };
      }
      const linkedTxIds = new Set<string>();
      for (const row of refResult.data ?? []) linkedTxIds.add(row.id);
      for (const row of nameResult.data ?? []) {
        const description = row.description ?? "";
        if (
          description.startsWith(`Alokasi Tabungan: ${goal.name}`) ||
          description.startsWith(`Penarikan Tabungan: ${goal.name}`)
        ) {
          linkedTxIds.add(row.id);
        }
      }

      const ledger: Array<unknown> = [];
      if (linkedTxIds.size > 0) {
        const ids = [...linkedTxIds];
        const [txResult, splitResult] = await Promise.all([
          supabase
            .from("transactions")
            .select(
              "id, type, amount, currency, category_id, account_id, transaction_date, description, tags, items",
            )
            .in("id", ids)
            .eq("user_id", userId),
          supabase
            .from("transaction_splits")
            .select("transaction_id, account_id, amount, sort_order")
            .in("transaction_id", ids)
            .eq("user_id", userId)
            .order("sort_order", { ascending: true }),
        ]);
        if (txResult.error || splitResult.error) {
          console.error(
            "[pocky-chat] failed to load the goal ledger rows",
            txResult.error ?? splitResult.error,
          );
          return { error: copy(COPY.storage, language) };
        }
        const rows = txResult.data ?? [];
        // A row vanished between the id query and this read: refuse.
        if (rows.length !== ids.length) return { error: copy(COPY.entityMissing, language) };
        for (const row of rows) {
          // The name fallback matches by prefix, so it can also match another
          // goal whose name starts with this one ("Trip" vs "Trip Jepang").
          // Its ledger row would be deleted but could never be replayed from
          // this goal's deposits: refuse instead of losing it.
          if (!isGoalLedgerDescription(row.description ?? "", goal.name, goal.id)) {
            return { error: copy(COPY.notUndoable, language) };
          }
        }
        const splitsByTransaction = new Map<
          string,
          Array<{ account_id: string; amount: number; sort_order: number }>
        >();
        for (const split of splitResult.data ?? []) {
          const list = splitsByTransaction.get(split.transaction_id) ?? [];
          list.push({
            account_id: split.account_id,
            amount: split.amount,
            sort_order: split.sort_order,
          });
          splitsByTransaction.set(split.transaction_id, list);
        }
        for (const row of rows) {
          ledger.push(buildTransactionDeleteSnapshot(row, splitsByTransaction.get(row.id) ?? []));
        }
      }

      // Snapshot BEFORE the delete: a goal whose header, deposits or ledger
      // rows cannot be replayed exactly is refused, never deleted.
      const snapshot = buildGoalDeleteSnapshot(goal, depositRows ?? [], ledger);
      if (!snapshot) {
        const restricted =
          goal.status === "paused" || !!goal.challenge_config || !!goal.paused_at;
        return {
          error: copy(restricted ? COPY.goalDeleteRestricted : COPY.notUndoable, language),
        };
      }

      // deleteSavingsGoal removes the deposits (cascade) and the linked
      // transactions; the balance trigger reverses those transactions.
      const result = await deleteSavingsGoal(goal.id);
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/goals",
        ...deletedEntity("goalDelete", goal.id, "savings_goals", snapshot),
      };
    }
    case "goalDepositDelete": {
      const parsed = entityDeleteCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      // Never trust the payload: reload the deposit user-scoped, then its goal.
      const { data: deposit, error: loadError } = await supabase
        .from("savings_goal_deposits")
        .select("id, goal_id, account_id, type, amount, currency, deposit_date, notes")
        .eq("id", parsed.data.targetId)
        .eq("user_id", userId)
        .maybeSingle();
      if (loadError) {
        console.error("[pocky-chat] failed to load the goal deposit to delete", loadError);
        return { error: copy(COPY.storage, language) };
      }
      if (!deposit) return { error: copy(COPY.entityMissing, language) };

      const { data: goal, error: goalLoadError } = await supabase
        .from("savings_goals")
        .select("id, name, current_amount, currency, status, paused_at")
        .eq("id", deposit.goal_id)
        .eq("user_id", userId)
        .maybeSingle();
      if (goalLoadError) {
        console.error("[pocky-chat] failed to load the goal of the deposit", goalLoadError);
        return { error: copy(COPY.storage, language) };
      }
      if (!goal) return { error: copy(COPY.entityMissing, language) };

      const timeZone = await getUserTimeZone();
      const ledger = await loadGoalDepositLedger(supabase, userId, goal, deposit, timeZone);
      // Snapshot BEFORE the delete: a deposit whose ledger row cannot be
      // matched exactly is refused, never deleted without its receipt.
      const snapshot = ledger
        ? buildGoalDepositDeleteSnapshot(goal, deposit, ledger)
        : null;
      if (!snapshot) {
        const restricted = goal.status === "paused" || !!goal.paused_at;
        return {
          error: copy(
            restricted ? COPY.goalDepositDeleteRestricted : COPY.notUndoable,
            language,
          ),
        };
      }

      // deleteGoalDeposit removes the ledger row first, then moves the goal
      // amount and the deposit row; the balance trigger reverses the ledger.
      const result = await deleteGoalDeposit({ depositId: deposit.id });
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/goals",
        ...deletedEntity("goalDepositDelete", deposit.id, "savings_goal_deposits", snapshot),
      };
    }
    case "accountDelete": {
      const parsed = entityDeleteCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      // Never trust the payload: reload the row user-scoped first.
      const { data: row, error: loadError } = await supabase
        .from("accounts")
        .select(
          "id, name, type, currency, icon, color, initial_balance, current_balance, is_active, is_default, credit_limit, statement_day, due_day, interest_rate_monthly, min_payment_pct, late_fee_pct, late_fee_cap",
        )
        .eq("id", parsed.data.targetId)
        .eq("user_id", userId)
        .maybeSingle();
      if (loadError) {
        console.error("[pocky-chat] failed to load the account to delete", loadError);
        return { error: copy(COPY.storage, language) };
      }
      if (!row) return { error: copy(COPY.entityMissing, language) };

      // Pre-check the undo BEFORE deleting: the refs are exactly the rows the
      // delete would cascade/unlink. Null snapshot = delete without receipt.
      const refs = await loadAccountDeleteRefs(supabase, userId, row.id);
      if (!refs) return { error: copy(COPY.storage, language) };
      const snapshot = buildAccountDeleteSnapshot(row, refs);
      if (!snapshot && parsed.data.undoable === true) {
        // The card promised Undo; a race must not turn it into a silent loss.
        return { error: copy(COPY.undoNoLongerPossible, language) };
      }

      const result = await deleteAccount(row.id);
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/accounts",
        ...(snapshot
          ? deletedEntity("accountDelete", row.id, "accounts", snapshot)
          : {}),
      };
    }
    case "categoryDelete": {
      const parsed = entityDeleteCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const { data: row, error: loadError } = await supabase
        .from("categories")
        .select("id, name, type, icon, is_default, parent_id")
        .eq("id", parsed.data.targetId)
        .eq("user_id", userId)
        .maybeSingle();
      if (loadError) {
        console.error("[pocky-chat] failed to load the category to delete", loadError);
        return { error: copy(COPY.storage, language) };
      }
      if (!row) return { error: copy(COPY.entityMissing, language) };

      const { data: budgetRows, error: budgetError } = await supabase
        .from("budgets")
        .select("id, category_id, amount, currency, period_start_date")
        .eq("user_id", userId)
        .eq("category_id", row.id)
        .order("period_start_date", { ascending: true })
        // One past the cap tells the snapshot builder to refuse.
        .limit(CATEGORY_DELETE_SNAPSHOT_MAX_BUDGETS + 1);
      if (budgetError) {
        console.error("[pocky-chat] failed to load the category budgets", budgetError);
        return { error: copy(COPY.storage, language) };
      }
      const refs = await loadCategoryDeleteRefs(supabase, userId, row.id);
      if (!refs) return { error: copy(COPY.storage, language) };
      const snapshot = buildCategoryDeleteSnapshot(row, budgetRows ?? [], refs);
      if (!snapshot && parsed.data.undoable === true) {
        return { error: copy(COPY.undoNoLongerPossible, language) };
      }

      // deleteCategory keeps its own guards (system category, used rows).
      const result = await deleteCategory(row.id);
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/categories",
        ...(snapshot
          ? deletedEntity("categoryDelete", row.id, "categories", snapshot)
          : {}),
      };
    }
    // -----------------------------------------------------------------------
    // Debt deletes (migration 075). The rows are derived from each other, so
    // Undo restores the exact snapshot through the restore_pocky_debt_snapshot
    // RPC instead of replaying a domain create action. The ledger rows are
    // captured first and re-created separately.
    // -----------------------------------------------------------------------
    case "debtDelete": {
      const parsed = entityDeleteCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      // Never trust the payload: reload the debt user-scoped first.
      const { data: debt, error: debtError } = await supabase
        .from("debts")
        .select(
          "id, type, counterparty_name, initial_amount, remaining_amount, currency, status, due_date, notes, created_at, start_date, interest_rate_percent, upfront_fee_amount, written_off_amount, schedule_frequency, schedule_interval_count, schedule_interval_unit, planned_payment_amount",
        )
        .eq("id", parsed.data.targetId)
        .eq("user_id", userId)
        .maybeSingle();
      if (debtError) {
        console.error("[pocky-chat] failed to load the debt to delete", debtError);
        return { error: copy(COPY.storage, language) };
      }
      if (!debt) return { error: copy(COPY.entityMissing, language) };

      const [installmentsResult, paymentsResult, allocationsResult] = await Promise.all([
        supabase
          .from("debt_installments")
          .select("*")
          .eq("debt_id", debt.id)
          .eq("user_id", userId)
          .order("sequence", { ascending: true })
          // One past the cap tells the snapshot builder to refuse.
          .limit(DEBT_SNAPSHOT_MAX_INSTALLMENTS + 1),
        supabase
          .from("debt_payments")
          .select("*")
          .eq("debt_id", debt.id)
          .order("payment_date", { ascending: true })
          .limit(DEBT_SNAPSHOT_MAX_PAYMENTS + 1),
        supabase
          .from("debt_payment_allocations")
          .select("*")
          .eq("debt_id", debt.id)
          .eq("user_id", userId)
          .limit(DEBT_SNAPSHOT_MAX_ALLOCATIONS + 1),
      ]);
      if (installmentsResult.error || paymentsResult.error || allocationsResult.error) {
        console.error(
          "[pocky-chat] failed to load the debt schedule before deleting",
          installmentsResult.error ?? paymentsResult.error ?? allocationsResult.error,
        );
        return { error: copy(COPY.storage, language) };
      }

      // Exactly the ledger rows deleteDebt removes when it deletes
      // transactions: every payment link plus every debt Ref-tagged row.
      const ledgerIds = new Set<string>();
      const paymentRows = (paymentsResult.data ?? []) as unknown as DebtPaymentLedgerRow[];
      for (const payment of paymentRows) {
        if (payment.linked_transaction_id) ledgerIds.add(payment.linked_transaction_id);
      }
      const { data: refRows, error: refError } = await supabase
        .from("transactions")
        .select("id")
        .eq("user_id", userId)
        .ilike("description", `%[Ref:debt-${debt.id}]%`)
        .limit(DEBT_SNAPSHOT_MAX_TRANSACTIONS + 1);
      if (refError) {
        console.error("[pocky-chat] failed to load the debt ledger rows", refError);
        return { error: copy(COPY.storage, language) };
      }
      for (const row of refRows ?? []) ledgerIds.add(row.id);
      const ledger = await loadTransactionDeleteSnapshots(
        supabase,
        userId,
        [...ledgerIds],
        DEBT_SNAPSHOT_MAX_TRANSACTIONS,
      );
      if (!ledger) return { error: copy(COPY.notUndoable, language) };

      // Snapshot BEFORE the delete: a debt whose exact rows cannot be
      // captured is refused, never deleted without its receipt.
      const snapshot = buildDebtDeleteSnapshot(
        debt,
        installmentsResult.data ?? [],
        paymentRows,
        allocationsResult.data ?? [],
        ledger,
      );
      if (!snapshot) return { error: copy(COPY.notUndoable, language) };

      // deleteTransactions: the ledger rows go too, so Undo re-creates them
      // from the snapshots above and points the payments at the new ids.
      const result = await deleteDebt(debt.id, { deleteTransactions: true });
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/debts",
        ...deletedEntity("debtDelete", debt.id, "debts", snapshot),
      };
    }
    case "debtPaymentDelete": {
      const parsed = entityDeleteCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const { data: paymentData, error: paymentError } = await supabase
        .from("debt_payments")
        .select("*")
        .eq("id", parsed.data.targetId)
        .maybeSingle();      if (paymentError) {
        console.error("[pocky-chat] failed to load the debt payment to delete", paymentError);
        return { error: copy(COPY.storage, language) };
      }
      const payment = (paymentData as unknown as DebtPaymentLedgerRow | null) ?? null;
      if (!payment) return { error: copy(COPY.entityMissing, language) };

      const { data: debt, error: debtError } = await supabase
        .from("debts")
        .select("id, initial_amount, remaining_amount, written_off_amount, status, due_date")
        .eq("id", payment.debt_id)
        .eq("user_id", userId)
        .maybeSingle();
      if (debtError) {
        console.error("[pocky-chat] failed to load the debt of the payment", debtError);
        return { error: copy(COPY.storage, language) };
      }
      if (!debt) return { error: copy(COPY.entityMissing, language) };

      const [installmentsResult, allocationsResult] = await Promise.all([
        supabase
          .from("debt_installments")
          .select("*")
          .eq("debt_id", debt.id)
          .eq("user_id", userId)
          .order("sequence", { ascending: true })
          .limit(DEBT_SNAPSHOT_MAX_INSTALLMENTS + 1),
        supabase
          .from("debt_payment_allocations")
          .select("*")
          .eq("debt_id", debt.id)
          .eq("user_id", userId)
          .limit(DEBT_SNAPSHOT_MAX_ALLOCATIONS + 1),
      ]);
      if (installmentsResult.error || allocationsResult.error) {
        console.error(
          "[pocky-chat] failed to load the debt schedule of the payment",
          installmentsResult.error ?? allocationsResult.error,
        );
        return { error: copy(COPY.storage, language) };
      }

      // deleteDebtPayment deletes the ledger row first; Undo re-creates it.
      const ledger = payment.linked_transaction_id
        ? await loadTransactionDeleteSnapshots(supabase, userId, [payment.linked_transaction_id], 1)
        : [];
      if (!ledger) return { error: copy(COPY.notUndoable, language) };

      // Snapshot BEFORE the delete: an internally inconsistent debt (the
      // restore could never verify it) is refused instead.
      const snapshot = buildDebtPaymentDeleteSnapshot({
        debt,
        payment,
        allocations: (allocationsResult.data ?? []).filter(
          (row) => row.payment_id === payment.id,
        ),
        installments: installmentsResult.data ?? [],
        allAllocations: allocationsResult.data ?? [],
        transaction: ledger[0] ?? null,
      });
      if (!snapshot) return { error: copy(COPY.notUndoable, language) };

      const result = await deleteDebtPayment(payment.id, debt.id);
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/debts",
        ...deletedEntity("debtPaymentDelete", payment.id, "debt_payments", snapshot),
      };
    }
    // -----------------------------------------------------------------------
    // Trade sell deletes (migration 076). The holding is re-derived from the
    // remaining trades by the delete, so Undo restores the exact snapshot
    // through the restore_pocky_trade_snapshot RPC instead of replaying a
    // sell action. Only sells are captured: a deleted buy is already restored
    // exactly by re-creating it through the buy action.
    // -----------------------------------------------------------------------
    case "stockTradeDelete":
      return executeTradeDelete("stockTradeDelete", card.payload, supabase, userId, language);
    case "cryptoTradeDelete":
      return executeTradeDelete("cryptoTradeDelete", card.payload, supabase, userId, language);
    case "etfTradeDelete":
      return executeTradeDelete("etfTradeDelete", card.payload, supabase, userId, language);
    case "pinnedTemplateDelete": {
      const parsed = entityDeleteCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const { data: row, error: loadError } = await supabase
        .from("pinned_templates")
        .select("id, name, account_id, category_id, type, amount, currency, description")
        .eq("id", parsed.data.targetId)
        .eq("user_id", userId)
        .maybeSingle();
      if (loadError) {
        console.error("[pocky-chat] failed to load the template to delete", loadError);
        return { error: copy(COPY.storage, language) };
      }
      if (!row) return { error: copy(COPY.entityMissing, language) };
      const snapshot = buildPinnedTemplateSnapshot(row);
      if (!snapshot) return { error: copy(COPY.notUndoable, language) };
      const result = await deleteDbPinnedTemplate(row.id);
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/dashboard",
        ...deletedEntity("pinnedTemplateDelete", row.id, "pinned_templates", snapshot),
      };
    }
    case "tagRuleDelete": {
      const parsed = entityDeleteCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const { data: row, error: loadError } = await supabase
        .from("tag_rules")
        .select("id, field, operator, value, tags, is_active, priority")
        .eq("id", parsed.data.targetId)
        .eq("user_id", userId)
        .maybeSingle();
      if (loadError) {
        console.error("[pocky-chat] failed to load the tag rule to delete", loadError);
        return { error: copy(COPY.storage, language) };
      }
      if (!row) return { error: copy(COPY.entityMissing, language) };
      const snapshot = buildTagRuleSnapshot(row);
      if (!snapshot) return { error: copy(COPY.notUndoable, language) };
      const result = await deleteTagRule(row.id);
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/tags",
        ...deletedEntity("tagRuleDelete", row.id, "tag_rules", snapshot),
      };
    }
    case "tagRuleToggle": {
      const parsed = entityToggleCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const { data: row, error: loadError } = await supabase
        .from("tag_rules")
        .select("id, is_active")
        .eq("id", parsed.data.targetId)
        .eq("user_id", userId)
        .maybeSingle();
      if (loadError) {
        console.error("[pocky-chat] failed to load the tag rule to toggle", loadError);
        return { error: copy(COPY.storage, language) };
      }
      if (!row) return { error: copy(COPY.entityMissing, language) };
      const snapshot = buildTagRuleToggleSnapshot(row);
      if (!snapshot) return { error: copy(COPY.notUndoable, language) };
      const result = await setTagRuleActive(row.id, parsed.data.isActive);
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/tags",
        ...updatedEntity("tagRuleToggle", row.id, "tag_rules", snapshot),
      };
    }
    case "budgetDelete": {
      const parsed = entityDeleteCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const { data: row, error: loadError } = await supabase
        .from("budgets")
        .select("id, category_id, amount, currency, period_start_date")
        .eq("id", parsed.data.targetId)
        .eq("user_id", userId)
        .maybeSingle();
      if (loadError) {
        console.error("[pocky-chat] failed to load the budget to delete", loadError);
        return { error: copy(COPY.storage, language) };
      }
      if (!row) return { error: copy(COPY.entityMissing, language) };
      const snapshot = buildBudgetSnapshot(row);
      if (!snapshot) return { error: copy(COPY.notUndoable, language) };
      const result = await deleteBudget(row.id);
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/budget",
        ...deletedEntity("budgetDelete", row.id, "budgets", snapshot),
      };
    }
    case "recurringDelete": {
      const parsed = entityDeleteCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const { data: row, error: loadError } = await supabase
        .from("recurring_transactions")
        .select(
          "id, name, type, amount, currency, account_id, category_id, frequency, interval_count, start_date, next_due_date, end_date, is_active, auto_process, notes, anchor_day, last_processed_date",
        )
        .eq("id", parsed.data.targetId)
        .eq("user_id", userId)
        .maybeSingle();
      if (loadError) {
        console.error("[pocky-chat] failed to load the recurring schedule to delete", loadError);
        return { error: copy(COPY.storage, language) };
      }
      if (!row) return { error: copy(COPY.entityMissing, language) };
      const snapshot = buildRecurringSnapshot(row);
      if (!snapshot) return { error: copy(COPY.notUndoable, language) };
      const result = await deleteRecurringTransaction(row.id);
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/recurring",
        ...deletedEntity("recurringDelete", row.id, "recurring_transactions", snapshot),
      };
    }
    case "recurringPause": {
      const parsed = entityToggleCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const { data: row, error: loadError } = await supabase
        .from("recurring_transactions")
        .select("id, is_active")
        .eq("id", parsed.data.targetId)
        .eq("user_id", userId)
        .maybeSingle();
      if (loadError) {
        console.error("[pocky-chat] failed to load the recurring schedule to toggle", loadError);
        return { error: copy(COPY.storage, language) };
      }
      if (!row) return { error: copy(COPY.entityMissing, language) };
      const snapshot = buildRecurringPauseSnapshot(row);
      if (!snapshot) return { error: copy(COPY.notUndoable, language) };
      const result = await toggleRecurringActive(row.id, parsed.data.isActive);
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/recurring",
        ...updatedEntity("recurringPause", row.id, "recurring_transactions", snapshot),
      };
    }
    case "transferDelete":
    case "investmentCashTransferDelete": {
      const parsed = entityDeleteCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const { data: row, error: loadError } = await supabase
        .from("transfers")
        .select(
          "id, from_account_id, to_account_id, amount, net_amount, fee_amount, fee_currency, exchange_rate_used, exchange_rate_as_of, exchange_rate_source, description, transfer_date",
        )
        .eq("id", parsed.data.targetId)
        .eq("user_id", userId)
        .maybeSingle();
      if (loadError) {
        console.error("[pocky-chat] failed to load the transfer to delete", loadError);
        return { error: copy(COPY.storage, language) };
      }
      if (!row) return { error: copy(COPY.entityMissing, language) };
      const snapshotModule =
        card.kind === "transferDelete" ? "transfer" : "investmentCashTransfer";
      const snapshot = buildTransferSnapshot(row, snapshotModule);
      if (!snapshot) return { error: copy(COPY.notUndoable, language) };
      const result = await deleteTransfer(row.id);
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/accounts/transfers",
        ...deletedEntity(card.kind, row.id, "transfers", snapshot),
      };
    }
    case "pinnedTemplate": {
      const parsed = pinnedTemplateCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      const result = await createDbPinnedTemplate({
        name: payload.name,
        accountId: payload.accountId,
        categoryId: payload.categoryId,
        type: payload.type,
        amount: payload.amount,
        currency: payload.currency,
        description: payload.description ?? null,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/dashboard",
        ...createdEntity("pinnedTemplate", resultEntityId(result), "pinned_templates"),
      };
    }
    case "budget": {
      const parsed = budgetCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      let periodStartDate = payload.periodStartDate;
      if (!periodStartDate) {
        const timeZone = await getUserTimeZone();
        periodStartDate = `${getTodayDateStringInTimeZone(timeZone).slice(0, 7)}-01`;
      }
      // setBudget upserts by (category, currency, period): when the slot
      // already exists it OVERWRITES the previous amount. That previous row is
      // captured as an update snapshot receipt, so Undo puts the old amount
      // back instead of deleting a budget that predates the chat. Only a real
      // create gets a create receipt. An unreadable check is treated as "may
      // exist": the action still runs, but the card says Undo is unavailable.
      const { data: existingBudget, error: existingBudgetError } = await supabase
        .from("budgets")
        .select("id, category_id, amount, currency, period_start_date")
        .eq("user_id", userId)
        .eq("category_id", payload.categoryId)
        .eq("currency", normalizeCurrencyCode(payload.currency))
        .eq("period_start_date", periodStartDate)
        .maybeSingle();
      if (existingBudgetError) {
        console.error(
          "[pocky-chat] failed to check the budget before execution",
          existingBudgetError,
        );
      }
      const previousBudget = existingBudget ? buildBudgetSnapshot(existingBudget) : null;
      const result = await setBudget({
        categoryId: payload.categoryId,
        amount: payload.amount,
        ...(payload.currency ? { currency: payload.currency } : {}),
        periodStartDate,
      });
      if ("error" in result && result.error) return { error: result.error };
      const createReceipt = createdEntity("budget", resultEntityId(result), "budgets");
      return {
        success: true,
        redirectTo: "/budget",
        ...(previousBudget
          ? updatedEntity("budget", previousBudget.id, "budgets", previousBudget)
          : existingBudget || existingBudgetError
            ? { undoUnavailable: true }
            : createReceipt.receipt
              ? createReceipt
              : { undoUnavailable: true }),
      };
    }
    case "goal": {
      const parsed = goalCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      const result = await createSavingsGoal({
        name: payload.name,
        targetAmount: payload.targetAmount,
        initialSaved: 0,
        currency: payload.currency ?? DEFAULT_CURRENCY,
        targetDate: payload.targetDate,
        categoryId: null,
        icon: "Target",
        status: "in_progress",
        notes: payload.notes ?? null,
        challengeConfig: payload.challengeConfig ?? null,
        challengePreset: payload.challengePreset ?? null,
        challengeStartDate: payload.challengeStartDate ?? null,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/goals",
        ...createdEntity("goal", resultEntityId(result), "savings_goals"),
      };
    }
    case "recurring": {
      const parsed = recurringCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      const result = await createRecurringTransaction({
        name: payload.name,
        type: payload.type,
        amount: payload.amount,
        currency: payload.currency,
        accountId: payload.accountId,
        categoryId: payload.categoryId ?? null,
        frequency: payload.frequency,
        intervalCount: payload.intervalCount,
        startDate: payload.startDate,
        nextDueDate: payload.nextDueDate,
        endDate: payload.endDate ?? null,
        isActive: payload.isActive ?? true,
        autoProcess: payload.autoProcess ?? false,
        notes: payload.notes ?? null,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/recurring",
        ...createdEntity("recurring", resultEntityId(result), "recurring_transactions"),
      };
    }
    case "debtPayment": {
      const parsed = debtPaymentCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      const result = await addDebtPayment({
        debtId: payload.debtId,
        amount: payload.amount,
        paymentDate: payload.paymentDate,
        accountId: payload.accountId ?? null,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/debts",
        ...createdEntity("debtPayment", resultEntityId(result), "debt_payments"),
      };
    }
    case "account": {
      const parsed = accountCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      const result = await createAccount({
        name: payload.name,
        type: payload.type,
        currency: payload.currency ?? DEFAULT_CURRENCY,
        initialBalance: payload.initialBalance,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/accounts",
        ...createdEntity("account", resultEntityId(result), "accounts"),
      };
    }
    case "debt": {
      const parsed = debtCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      const result = await createDebt({
        type: payload.type,
        counterpartyName: payload.counterpartyName,
        initialAmount: payload.initialAmount,
        ...(payload.currency ? { currency: payload.currency } : {}),
        dueDate: payload.dueDate ?? null,
        notes: payload.notes ?? null,
        accountId: null,
        recordTransaction: false,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/debts",
        ...createdEntity("debt", resultEntityId(result), "debts"),
      };
    }
    case "transfer": {
      const parsed = transferCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      const result = await createTransfer({
        fromAccountId: payload.fromAccountId,
        toAccountId: payload.toAccountId,
        amount: payload.amount,
        ...(payload.receivedAmount !== undefined
          ? { receivedAmount: payload.receivedAmount }
          : {}),
        transferFee: payload.transferFee ?? 0,
        ...(payload.feeCurrency ? { feeCurrency: payload.feeCurrency } : {}),
        description: payload.description ?? null,
        transferDate: payload.transferDate,
        transferDateLocal: payload.transferDateLocal,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/accounts/transfers",
        ...createdEntity("transfer", resultEntityId(result), "transfers"),
      };
    }
    case "goalDeposit": {
      const parsed = goalDepositCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      const result = await recordGoalDeposit({
        goalId: payload.goalId,
        accountId: payload.accountId,
        type: payload.type ?? "deposit",
        amount: payload.amount,
        currency: payload.currency ?? DEFAULT_CURRENCY,
        depositDate: payload.depositDate,
        notes: payload.notes ?? null,
      });
      if ("error" in result && result.error) return { error: result.error };
      // The deposit row id lets Undo reverse the deposit through
      // deleteGoalDeposit (deleteCreatedEntity).
      return {
        success: true,
        redirectTo: "/goals",
        ...createdEntity(
          "goalDeposit",
          typeof result.depositId === "string" ? result.depositId : null,
          "savings_goal_deposits",
        ),
      };
    }
    case "category": {
      const parsed = categoryCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      const result = await createCategory({
        name: payload.name,
        type: payload.type,
        icon: payload.icon ?? "Tag",
      });
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/categories",
        ...createdEntity("category", resultEntityId(result), "categories"),
      };
    }
    case "refreshPrices": {
      const parsed = refreshPricesCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      // Both scopes only rewrite caches (asset prices / the shared exchange
      // rate cache): full mode may auto-confirm them, and neither leaves
      // anything of the user's to undo.
      if (parsed.data.scope === "forex") {
        try {
          await fetchAndSaveForexRates();
        } catch (error) {
          // Provider/storage failures are thrown; never leak their details.
          console.error("[pocky-chat] failed to refresh exchange rates", error);
          return { error: copy(COPY.forexRefreshFailed, language) };
        }
        return { success: true, redirectTo: "/settings/exchange-rates" };
      }
      const result = await refreshAssetPricesAction();
      if ("error" in result && result.error) return { error: result.error };
      return { success: true, redirectTo: "/investments" };
    }
    case "investmentCashTransfer": {
      const parsed = investmentCashTransferCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      // Date-only payloads anchor at noon in the user's zone (same rule as
      // createTransfer); the exact instant is reused for the read-back below.
      const transferDate = /^\d{4}-\d{2}-\d{2}$/.test(payload.transferDate)
        ? zonedDateToUtc(payload.transferDate, await getUserTimeZone(), 12, 0, 0)
        : payload.transferDate;
      const result = await createInvestmentCashTransfer({
        fromAccountId: payload.fromAccountId,
        toAccountId: payload.toAccountId,
        grossAmount: payload.grossAmount,
        ...(payload.description ? { description: payload.description } : {}),
        transferDate,
      });
      if ("error" in result && result.error) return { error: result.error };
      // No fee is drafted, so the transfer row is all that was written. The
      // action returns no id: read the row back by its exact stored values
      // (newest first). A miss only hides Undo.
      const { data: transferRow } = await supabase
        .from("transfers")
        .select("id")
        .eq("user_id", userId)
        .eq("from_account_id", payload.fromAccountId)
        .eq("to_account_id", payload.toAccountId)
        .eq("amount", payload.grossAmount)
        .eq("transfer_date", transferDate)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return {
        success: true,
        redirectTo: "/accounts/transfers",
        ...createdEntity("investmentCashTransfer", transferRow?.id ?? null, "transfers"),
        ...(transferRow?.id ? {} : { undoUnavailable: true }),
      };
    }
    case "stockTrade": {
      const parsed = stockTradeCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      if (payload.side === "buy") {
        if (!payload.accountId) return { error: copy(COPY.invalidPayload, language) };
        const result = await recordStockBuy({
          accountId: payload.accountId,
          ticker: payload.ticker,
          lots: payload.lots,
          netAmount: payload.netAmount,
          tradeDate: payload.tradeDate,
        });
        if ("error" in result && result.error) return { error: result.error };
      } else {
        if (!payload.holdingId) return { error: copy(COPY.invalidPayload, language) };
        const result = await recordStockSell({
          holdingId: payload.holdingId,
          lots: payload.lots,
          netAmount: payload.netAmount,
          tradeDate: payload.tradeDate,
        });
        if ("error" in result && result.error) return { error: result.error };
      }
      // The trade action returns no id, so the row it just wrote is read back
      // by the exact values it stored (newest first). A miss only hides Undo.
      const { data: stockTradeRow } = await supabase
        .from("stock_trades")
        .select("id")
        .eq("user_id", userId)
        .eq("ticker", payload.ticker.trim().toUpperCase())
        .eq("type", payload.side)
        .eq("lots", payload.lots)
        .eq("net_amount", payload.netAmount)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return {
        success: true,
        redirectTo: "/investments",
        ...createdEntity("stockTrade", stockTradeRow?.id ?? null, "stock_trades"),
        ...(stockTradeRow?.id ? {} : { undoUnavailable: true }),
      };
    }
    case "cryptoTrade": {
      const parsed = cryptoTradeCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      if (payload.side === "buy") {
        if (!payload.accountId) return { error: copy(COPY.invalidPayload, language) };
        const result = await recordCryptoBuy({
          accountId: payload.accountId,
          symbol: payload.symbol,
          ...(payload.name ? { name: payload.name } : {}),
          quantity: payload.quantity,
          grossAmount: payload.grossAmount,
          pricePerUnit: payload.pricePerUnit,
          tradeDate: payload.tradeDate,
        });
        if ("error" in result && result.error) return { error: result.error };
      } else {
        if (!payload.holdingId) return { error: copy(COPY.invalidPayload, language) };
        const result = await recordCryptoSell({
          holdingId: payload.holdingId,
          quantity: payload.quantity,
          grossAmount: payload.grossAmount,
          pricePerUnit: payload.pricePerUnit,
          tradeDate: payload.tradeDate,
        });
        if ("error" in result && result.error) return { error: result.error };
      }
      // Same read-back as stock trades: exact stored values, newest first.
      const { data: cryptoTradeRow } = await supabase
        .from("crypto_trades")
        .select("id")
        .eq("user_id", userId)
        .eq("symbol", payload.symbol.trim().toUpperCase())
        .eq("type", payload.side)
        .eq("quantity", payload.quantity)
        .eq("gross_amount", payload.grossAmount)
        .eq("price_per_unit", payload.pricePerUnit)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return {
        success: true,
        redirectTo: "/investments",
        ...createdEntity("cryptoTrade", cryptoTradeRow?.id ?? null, "crypto_trades"),
        ...(cryptoTradeRow?.id ? {} : { undoUnavailable: true }),
      };
    }
    case "etfTrade": {
      const parsed = etfTradeCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      const result = await recordEtfTrade({
        accountId: payload.accountId,
        ticker: payload.ticker,
        type: payload.side,
        quantity: payload.quantity,
        pricePerUnit: payload.pricePerUnit,
        tradeDate: payload.tradeDate,
      });
      if ("error" in result && result.error) return { error: result.error };
      // Same read-back as stock trades; the action may round the quantity, so
      // a rounded value simply means no entry is found and Undo stays hidden.
      const { data: etfTradeRow } = await supabase
        .from("etf_trades")
        .select("id")
        .eq("user_id", userId)
        .eq("ticker", payload.ticker.trim().toUpperCase())
        .eq("type", payload.side)
        .eq("quantity", payload.quantity)
        .eq("price_per_unit", payload.pricePerUnit)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return {
        success: true,
        redirectTo: "/investments",
        ...createdEntity("etfTrade", etfTradeRow?.id ?? null, "etf_trades"),
        ...(etfTradeRow?.id ? {} : { undoUnavailable: true }),
      };
    }
    case "tagRule": {
      const parsed = tagRuleCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      const result = await createTagRule({
        field: payload.field,
        operator: payload.operator,
        value: payload.value,
        tags: payload.tags,
        isActive: payload.isActive ?? true,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/tags",
        ...createdEntity("tagRule", resultEntityId(result), "tag_rules"),
      };
    }
    case "tagMerge": {
      const parsed = tagMergeCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      // Snapshot BEFORE the rewrite: Undo writes the captured tags of every
      // tagged transaction back. An incomplete snapshot (read failure or over
      // the cap) refuses the merge instead of leaving an un-undoable change.
      const tagEntries = await captureTagSnapshot(userId);
      const snapshot = tagEntries
        ? buildTransactionTagsSnapshot(tagEntries, {
            kind: "merge",
            sourceTags: payload.sourceTags,
            targetTag: payload.targetTag,
          })
        : null;
      if (!snapshot) return { error: copy(COPY.notUndoable, language) };
      const result = await mergeTags(payload.sourceTags, payload.targetTag);
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/tags",
        ...updatedEntity(
          "tagMerge",
          `tag:${payload.targetTag}`,
          "transactions",
          snapshot,
        ),
      };
    }
    case "tagRemove": {
      const parsed = tagRemoveCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      // Same snapshot rule as tagMerge: capture first, refuse when incomplete.
      const tagEntries = await captureTagSnapshot(userId);
      const snapshot = tagEntries
        ? buildTransactionTagsSnapshot(tagEntries, {
            kind: "remove",
            tag: payload.tag,
          })
        : null;
      if (!snapshot) return { error: copy(COPY.notUndoable, language) };
      const result = await removeTagEverywhere(payload.tag);
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/tags",
        ...updatedEntity("tagRemove", `tag:${payload.tag}`, "transactions", snapshot),
      };
    }
    default:
      return { error: copy(COPY.unsupportedKind, language) };
  }
}

/**
 * Shared confirm pipeline: claim the stored draft atomically, execute the
 * STORED card through its domain action, release it back to pending only when
 * the failure guarantees that nothing was written.
 *
 * `confirmPockyAction` resolves the request auth around it; the streaming
 * chat route passes its own already-resolved client so an access-mode
 * auto-confirm needs no second auth round-trip. Not a separate write path:
 * every caller lands in the same claim + executeConfirmedCard pair.
 */
export async function confirmPockyActionWithClient(input: {
  supabase: PockySupabase;
  userId: string;
  language: PockyLanguage;
  card: PockyActionCard;
  messageId?: string;
}): Promise<{
  success?: boolean;
  error?: string;
  redirectTo?: string;
  /** Receipt written for this action, when Undo is possible (migration 070). */
  receiptId?: string;
  /**
   * The stored card stays confirmed (executed, or it may have run): it must
   * never be offered for a second execution.
   */
  claimed?: boolean;
  /** Warning for a card that ran but has no usable Undo record. */
  actionError?: string;
}> {
  const { supabase, userId, language, card, messageId } = input;
  if (!card || typeof card !== "object") {
    return { error: copy(COPY.invalidPayload, language) };
  }
  const claim = await claimActionMessage(supabase, messageId, language);
  if (!claim.ok) return { error: claim.error };

  // Execute exactly what was stored, never the client's copy. The submitted
  // card is only compared for drift (an unsaved edit or a stale tab): a
  // mismatch refuses instead of running something the user did not see.
  const submitted = JSON.parse(JSON.stringify({ kind: card.kind, payload: card.payload }));
  const stored = JSON.parse(
    JSON.stringify({ kind: claim.card.kind, payload: claim.card.payload }),
  );
  if (!deepEqual(submitted, stored)) {
    // Nothing ran yet: releasing the claim is safe.
    await releaseActionMessage(supabase, claim.messageId);
    return { error: copy(COPY.cardChanged, language) };
  }

  let result: ActionExecutionResult;
  try {
    // Attribute every audit row this action writes to Pocky (migration 071):
    // the domain actions create their own clients inside this context.
    result = await runWithPockyAuditSource(
      { actionId: claim.messageId },
      () => executeConfirmedCard(claim.card, { supabase, userId, language }),
    );
  } catch (error) {
    // The action threw after it may have written (a provider/DB failure is
    // not proof of no write): keep the claim so a retry can never duplicate
    // it, and tell the user to check the data.
    console.error("[pocky-chat] action threw after it may have written", error);
    return {
      claimed: true,
      actionError: copy(COPY.actionUncertain, language),
      error: copy(COPY.actionUncertain, language),
    };
  }

  if (!result.success) {
    if (isPreWriteError(result.error, language)) {
      const released = await releaseActionMessage(supabase, claim.messageId);
      if (released) return result;
      return {
        error: result.error,
        claimed: true,
        actionError: copy(COPY.releaseFailed, language),
      };
    }
    console.error("[pocky-chat] action failed after it may have written", result.error);
    return {
      claimed: true,
      actionError: copy(COPY.actionUncertain, language),
      error: copy(COPY.actionUncertain, language),
    };
  }

  // The action ran: keep an undo receipt for it. A failed insert never fails
  // the action that already happened, but the card says Undo is unavailable.
  const receipt = await insertActionReceipt(
    supabase,
    userId,
    claim.messageId,
    result.receipt,
  );
  const warning = receipt.error
    ? copy(COPY.receiptNotStored, language)
    : !receipt.id && result.undoUnavailable
      ? copy(COPY.undoUnavailable, language)
      : undefined;
  return {
    success: true,
    claimed: true,
    ...(result.redirectTo ? { redirectTo: result.redirectTo } : {}),
    ...(receipt.id ? { receiptId: receipt.id } : {}),
    ...(warning ? { actionError: warning } : {}),
  };
}

/**
 * Stores the undo receipt of an executed card. A failure here is reported back
 * (never thrown): the domain write already succeeded and must not be reported
 * as failed just because its Undo bookkeeping could not be saved.
 */
async function insertActionReceipt(
  supabase: PockySupabase,
  userId: string,
  messageId: string,
  receipt: ActionReceiptData | undefined,
): Promise<{ id?: string; error?: boolean }> {
  if (!receipt) return {};
  const { data, error } = await actionReceipts(supabase)
    .insert({
      user_id: userId,
      message_id: messageId,
      kind: receipt.kind,
      entity_id: receipt.entityId,
      entity_table: receipt.entityTable,
      action: receipt.action,
      ...(receipt.snapshot ? { snapshot: receipt.snapshot } : {}),
    })
    .select("id")
    .single();
  if (error) {
    console.error("[pocky-chat] failed to store the action receipt", error);
    return { error: true };
  }
  return data?.id ? { id: data.id } : {};
}

/** One receipt row including the migration 073 columns. */
interface ActionReceiptRow {
  id: string;
  kind: string;
  entity_id: string | null;
  action: string;
  snapshot: unknown;
  undone_at: string | null;
}

/**
 * Migration 073 added `action`/`snapshot` to pocky_action_receipts, but the
 * generated Database type (owned elsewhere) does not know them yet. This
 * narrow view keeps the cast in one place: the columns are written and read
 * as plain values, never as dynamic SQL.
 */
function actionReceipts(supabase: PockySupabase) {
  return supabase.from("pocky_action_receipts") as unknown as {
    insert: (row: Record<string, unknown>) => {
      select: (columns: string) => {
        single: () => Promise<{
          data: { id: string } | null;
          error: { message?: string } | null;
        }>;
      };
    };
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        eq: (column: string, value: string) => {
          maybeSingle: () => Promise<{
            data: ActionReceiptRow | null;
            error: { message?: string } | null;
          }>;
        };
      };
    };
    update: (row: Record<string, unknown>) => ReceiptUpdateBuilder;
  };
}

/**
 * The chained PostgREST update builder used by the Undo claim:
 * `.eq(...)/.is(...)` narrow the row, `.select(...).maybeSingle()` returns what
 * matched (so a conditional claim can tell whether it won).
 */
interface ReceiptUpdateBuilder extends PromiseLike<{ error: { message?: string } | null }> {
  eq: (column: string, value: string) => ReceiptUpdateBuilder;
  is: (column: string, value: null) => ReceiptUpdateBuilder;
  select: (columns: string) => {
    maybeSingle: () => Promise<{
      data: ActionReceiptRow | null;
      error: { message?: string } | null;
    }>;
  };
}

/**
 * Execute a draft the user explicitly confirmed. The card is re-validated here
 * (never trusted) and every write goes through the existing domain action with
 * its own ownership checks.
 *
 * The stored card is claimed atomically (pending -> confirmed, migration 078)
 * and the STORED card is what runs: `card` is only compared with it for drift.
 * The claim is released back to pending only when the failure guarantees that
 * nothing was written, so the same draft can never be executed twice.
 */
export async function confirmPockyAction(
  card: PockyActionCard,
  messageId?: string,
): Promise<{
  success?: boolean;
  error?: string;
  redirectTo?: string;
  receiptId?: string;
  claimed?: boolean;
  actionError?: string;
}> {
  const language = await getServerLanguage();
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { error: "Unauthorized" };
  if (!card || typeof card !== "object") {
    return { error: copy(COPY.invalidPayload, language) };
  }

  return confirmPockyActionWithClient({
    supabase,
    userId: user.id,
    language,
    card,
    messageId,
  });
}

/**
 * Cancels a still-pending stored draft (pending -> cancelled, migration 078).
 * The sheet applies it optimistically and rolls back when this fails.
 */
export async function cancelPockyAction(
  messageId: string,
): Promise<{ success?: boolean; error?: string }> {
  const language = await getServerLanguage();
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { error: copy(COPY.unauthorized, language) };
  const parsed = z.string().uuid().safeParse(messageId);
  if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };

  const { data, error } = await pockyActionRpc(supabase, "cancel_pocky_action", {
    p_message_id: parsed.data,
  });
  if (error) {
    console.error("[pocky-chat] failed to cancel the action message", error);
    return { error: copy(COPY.storage, language) };
  }
  if (data) return { success: true };

  // Nothing matched: already cancelled is still the desired end state.
  const { data: message } = await supabase
    .from("pocky_messages")
    .select("tool_calls")
    .eq("id", parsed.data)
    .eq("user_id", user.id)
    .maybeSingle();
  if (message && readActionStatus(message.tool_calls) === "cancelled") {
    return { success: true };
  }
  return { error: copy(COPY.alreadyExecuted, language) };
}

/**
 * Persists an inline edit of a pending draft card. Same whitelist as a stored
 * card read, and the DB function only writes while the card is still pending -
 * so an edit can never overwrite a card that was confirmed meanwhile, and a
 * reload shows the edited draft instead of discarding it.
 */
export async function updatePockyActionCard(
  messageId: string,
  card: PockyActionCard,
): Promise<{ success?: boolean; error?: string }> {
  const language = await getServerLanguage();
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { error: copy(COPY.unauthorized, language) };
  const parsed = z.string().uuid().safeParse(messageId);
  if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
  const sanitized = sanitizeStoredActionCard(card);
  if (!sanitized) return { error: copy(COPY.invalidPayload, language) };

  const { data, error } = await pockyActionRpc(supabase, "update_pocky_action_card", {
    p_message_id: parsed.data,
    p_card: sanitized,
  });
  if (error) {
    console.error("[pocky-chat] failed to persist the edited action card", error);
    return { error: copy(COPY.storage, language) };
  }
  if (!data) return { error: copy(COPY.cardLocked, language) };
  return { success: true };
}

// ---------------------------------------------------------------------------
// Undo of executed actions (migration 070)
// ---------------------------------------------------------------------------

/**
 * Undo one confirmed Pocky action. A create receipt deletes the row it made
 * through the matching domain delete action; an update receipt (migration
 * 073) restores its snapshot through the same domain update/setter; a delete
 * receipt (migration 074) re-creates the row from its snapshot through the
 * same domain create action.
 *
 * The receipt is claimed FIRST with one conditional UPDATE
 * (`undone_at IS NULL` -> now) so two Undo taps can never both restore the
 * same action. When the restore fails the claim is cleared again (matched on
 * the claimed timestamp) so it can be retried; when it succeeds the final mark
 * is re-asserted and a lost mark is reported instead of a false success.
 */
export async function undoPockyAction(
  receiptId: string,
): Promise<{ success?: boolean; error?: string }> {
  const language = await getServerLanguage();
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { error: copy(COPY.unauthorized, language) };
  const parsed = z.string().uuid().safeParse(receiptId);
  if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };

  // Claim: only one caller can flip undone_at from NULL.
  const claimedAt = new Date().toISOString();
  const { data: receipt, error } = await actionReceipts(supabase)
    .update({ undone_at: claimedAt })
    .eq("id", parsed.data)
    .eq("user_id", user.id)
    .is("undone_at", null)
    .select("id, kind, entity_id, action, snapshot, undone_at")
    .maybeSingle();
  if (error) {
    console.error("[pocky-chat] failed to claim the action receipt", error);
    return { error: copy(COPY.storage, language) };
  }
  if (!receipt) {
    // Tell "already undone / in progress" apart from "not found".
    const { data: existing } = await supabase
      .from("pocky_action_receipts")
      .select("id")
      .eq("id", parsed.data)
      .eq("user_id", user.id)
      .maybeSingle();
    return { error: copy(existing ? COPY.undoBusy : COPY.receiptMissing, language) };
  }
  // The exact stored value is the claim token: only this caller can clear it.
  const claimToken = receipt.undone_at ?? claimedAt;

  const clearClaim = async () => {
    const { error: clearError } = await actionReceipts(supabase)
      .update({ undone_at: null })
      .eq("id", parsed.data)
      .eq("user_id", user.id)
      .eq("undone_at", claimToken);
    if (clearError) {
      console.error("[pocky-chat] failed to clear the undo claim", clearError);
    }
  };

  if (!receipt.entity_id) {
    await clearClaim();
    return { error: copy(COPY.notUndoable, language) };
  }
  // Captured before the callback: property narrowing does not survive into it.
  const entityId = receipt.entity_id;
  const action = receipt.action;
  const snapshot = receipt.snapshot;

  // Same attribution as the forward action; the receipt has no message id in
  // scope here, so only the source marker is stamped.
  let undo: { error?: string };
  try {
    undo = await runWithPockyAuditSource({}, () =>
      action === "update"
        ? restoreUpdatedEntity(snapshot, language)
        : action === "delete"
          ? restoreDeletedEntity(supabase, user.id, parsed.data, snapshot, language)
          : deleteCreatedEntity(supabase, receipt.kind, entityId, language),
    );
  } catch (error) {
    // The restore may have partially run, but every restore helper stores its
    // progress in the receipt before moving on, so clearing the claim lets a
    // retry continue instead of starting over.
    console.error("[pocky-chat] undo threw", error);
    await clearClaim();
    return { error: copy(COPY.restoreRetry, language) };
  }
  if (undo.error) {
    await clearClaim();
    return { error: undo.error };
  }

  // Re-assert the mark: success is only reported when this final CAS row is
  // still ours (someone clearing it meanwhile means the state changed).
  const { data: finalMark, error: markError } = await actionReceipts(supabase)
    .update({ undone_at: new Date().toISOString() })
    .eq("id", parsed.data)
    .eq("user_id", user.id)
    .eq("undone_at", claimToken)
    .select("id")
    .maybeSingle();
  if (markError) {
    console.error("[pocky-chat] failed to mark the action receipt undone", markError);
    return { error: copy(COPY.storage, language) };
  }
  if (!finalMark) return { error: copy(COPY.undoStateChanged, language) };
  return { success: true };
}

/**
 * Undo of an update: a toggle snapshot re-runs its setter with the previous
 * value; the transaction snapshot is replayed through the same domain update
 * action (never a raw SQL write, never a delete); a tag snapshot writes the
 * captured `transactions.tags` arrays back (only that column, no tag rules).
 */
async function restoreUpdatedEntity(
  snapshotValue: unknown,
  language: PockyLanguage,
): Promise<{ error?: string }> {
  const entity = readEntitySnapshot(snapshotValue);
  if (entity) {
    switch (entity.module) {
      case "tagRuleToggle": {
        const result = await setTagRuleActive(entity.id, entity.isActive);
        return "error" in result && result.error ? { error: result.error } : {};
      }
      case "recurringPause": {
        const result = await toggleRecurringActive(entity.id, entity.isActive);
        return "error" in result && result.error ? { error: result.error } : {};
      }
      case "accountUpdate": {
        const result = await updateAccount(entity.id, {
          name: entity.name,
          type: entity.type,
          currency: entity.currency,
          // Ignored by the action; only the validation schema requires it.
          initialBalance: 0,
          icon: entity.icon,
          isActive: entity.isActive,
        });
        return "error" in result && result.error ? { error: result.error } : {};
      }
      case "categoryUpdate": {
        const result = await updateCategory(entity.id, {
          name: entity.name,
          type: entity.type,
          icon: entity.icon,
        });
        return "error" in result && result.error ? { error: result.error } : {};
      }
      case "goalUpdate": {
        const result = await updateSavingsGoal(entity.id, {
          name: entity.name,
          targetAmount: entity.targetAmount,
          targetDate: entity.targetDate,
        });
        return "error" in result && result.error ? { error: result.error } : {};
      }
      case "debtUpdate": {
        const result = await updateDebt(entity.id, {
          counterpartyName: entity.counterpartyName,
          dueDate: entity.dueDate,
          notes: entity.notes,
        });
        return "error" in result && result.error ? { error: result.error } : {};
      }
      case "budget": {
        // The forward action upserted this slot; Undo writes the captured
        // previous amount back through the same setter.
        const result = await setBudget({
          categoryId: entity.categoryId,
          amount: entity.amount,
          currency: entity.currency,
          periodStartDate: entity.periodStartDate,
        });
        return "error" in result && result.error ? { error: result.error } : {};
      }
      case "transactionTags": {
        // Writes the captured tags column back directly (no create/edit
        // path), so tag rules never re-run on Undo. The stored action lets the
        // restore skip rows edited after the action.
        const result = await restoreTransactionTags(entity.entries, entity.action);
        return "error" in result && result.error ? { error: result.error } : {};
      }
      default:
        return { error: copy(COPY.notUndoable, language) };
    }
  }

  const snapshot: TransactionSnapshot | null = readTransactionSnapshot(snapshotValue);
  if (!snapshot) return { error: copy(COPY.notUndoable, language) };

  const result = await updateTransaction(snapshot.id, {
    accountId: snapshot.accountId,
    categoryId: snapshot.categoryId,
    type: snapshot.type,
    amount: snapshot.amount,
    ...(snapshot.currency ? { currency: snapshot.currency } : {}),
    description: snapshot.description,
    tags: snapshot.tags,
    ...(snapshot.items ? { items: snapshot.items as TransactionItem[] } : {}),
    // Single-leg rows stay on the legacy path (the parent sync trigger keeps
    // their sole leg); split rows must replace their legs atomically.
    ...(snapshot.payments && snapshot.payments.length > 1
      ? { payments: snapshot.payments }
      : {}),
    transactionDate: snapshot.transactionDate,
  });
  if ("error" in result && result.error) return { error: result.error };
  return {};
}

/** createTransaction input replaying one stored transaction delete snapshot. */
function transactionDeleteCreateInput(
  snapshot: TransactionDeleteSnapshot,
): Parameters<typeof createTransaction>[0] {
  return {
    accountId: snapshot.accountId,
    categoryId: snapshot.categoryId,
    type: snapshot.type,
    amount: snapshot.amount,
    currency: snapshot.currency as CurrencyCode,
    description: snapshot.description,
    tags: snapshot.tags,
    ...(snapshot.items ? { items: snapshot.items as unknown as TransactionItem[] } : {}),
    ...(snapshot.payments && snapshot.payments.length > 1
      ? { payments: snapshot.payments }
      : {}),
    transactionDate: snapshot.transactionDate,
  };
}

/**
 * Undo of a delete: re-create the row from its whitelisted snapshot through
 * the same domain create action the module uses. The restored row gets a new
 * id - the receipt is marked undone once this succeeds, so it can never run
 * twice.
 *
 * Known limitations, kept deliberately small:
 * - recurring: transactions generated by the deleted schedule were unlinked
 *   (transactions.recurring_id is ON DELETE SET NULL) and are not re-linked;
 *   the restored next_due_date still prevents processing a period twice.
 * - transfer/investmentCashTransfer: the linked fee expense is regenerated
 *   from the transfer row's fee fields (new id, module fee category), exactly
 *   like the original create path.
 * - transactionDelete: the row is re-created with a NEW id (the receipt keeps
 *   the deleted one), so nothing that pointed at the old id is re-linked -
 *   dangling refs only, since live split-bill/debt/transfer/trade links block
 *   deletion. Tag rules run again on create, so a tag a rule would add may
 *   come back even if it had been removed before the delete. The balance
 *   guard can refuse the restore when the account changed in between; the
 *   receipt then stays un-undone and the undo can be retried.
 */
async function restoreDeletedEntity(
  supabase: PockySupabase,
  userId: string,
  receiptId: string,
  snapshotValue: unknown,
  language: PockyLanguage,
): Promise<{ error?: string }> {
  const snapshot = readEntitySnapshot(snapshotValue);
  if (!snapshot || !isEntityDeleteSnapshot(snapshot)) {
    return { error: copy(COPY.notUndoable, language) };
  }

  switch (snapshot.module) {
    case "pinnedTemplate": {
      const result = await createDbPinnedTemplate({
        name: snapshot.name,
        accountId: snapshot.accountId,
        categoryId: snapshot.categoryId,
        type: snapshot.type,
        amount: snapshot.amount,
        currency: snapshot.currency as CurrencyCode,
        description: snapshot.description,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {};
    }
    case "tagRule": {
      // The unique expression index (user_id, field, operator, lower(value))
      // would reject the insert anyway; checking first gives a clear error.
      const { data: rows, error } = await supabase
        .from("tag_rules")
        .select("id, value")
        .eq("user_id", userId)
        .eq("field", snapshot.field)
        .eq("operator", snapshot.operator)
        .limit(50);
      if (error) {
        console.error("[pocky-chat] failed to check the tag rule slot", error);
        return { error: copy(COPY.storage, language) };
      }
      const wanted = snapshot.value.toLowerCase();
      if ((rows ?? []).some((row) => row.value.toLowerCase() === wanted)) {
        return { error: copy(COPY.tagRuleSlotTaken, language) };
      }
      const result = await createTagRule({
        field: snapshot.field,
        operator: snapshot.operator,
        value: snapshot.value,
        tags: snapshot.tags,
        isActive: snapshot.isActive,
        priority: snapshot.priority,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {};
    }
    case "budget": {
      // setBudget upserts by slot: a newer budget there would be overwritten.
      const { data: existing, error } = await supabase
        .from("budgets")
        .select("id")
        .eq("user_id", userId)
        .eq("category_id", snapshot.categoryId)
        .eq("currency", snapshot.currency)
        .eq("period_start_date", snapshot.periodStartDate)
        .maybeSingle();
      if (error) {
        console.error("[pocky-chat] failed to check the budget slot", error);
        return { error: copy(COPY.storage, language) };
      }
      if (existing) return { error: copy(COPY.budgetSlotTaken, language) };
      const result = await setBudget({
        categoryId: snapshot.categoryId,
        amount: snapshot.amount,
        currency: snapshot.currency,
        periodStartDate: snapshot.periodStartDate,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {};
    }
    case "transactionDelete": {
      // Re-creates the row through the same domain path as a manual create:
      // the leg trigger applies the same balance effect, and multi-leg rows go
      // through the splits RPC. The restored row gets a NEW id; the receipt
      // keeps the deleted one for reference.
      const result = await createTransaction(transactionDeleteCreateInput(snapshot));
      if ("error" in result && result.error) return { error: result.error };
      return {};
    }
    case "goalDelete":
      return restoreGoalDelete(supabase, userId, receiptId, snapshotValue, language);
    case "goalDepositDelete":
      return restoreGoalDepositDelete(supabase, userId, receiptId, snapshotValue, language);
    case "accountDelete":
      return restoreAccountDelete(supabase, userId, receiptId, snapshotValue, language);
    case "categoryDelete":
      return restoreCategoryDelete(supabase, userId, receiptId, snapshotValue, language);
    case "debtDelete":
      return restoreDebtDelete(supabase, userId, receiptId, snapshotValue, language);
    case "debtPaymentDelete":
      return restoreDebtPaymentDelete(supabase, userId, receiptId, snapshotValue, language);
    case "stockTradeDelete":
    case "cryptoTradeDelete":
    case "etfTradeDelete":
      return restoreTradeDelete(supabase, userId, receiptId, snapshotValue, language);
    case "recurring": {
      const result = await createRecurringTransaction({
        name: snapshot.name,
        type: snapshot.type,
        amount: snapshot.amount,
        currency: snapshot.currency,
        accountId: snapshot.accountId,
        categoryId: snapshot.categoryId,
        frequency: snapshot.frequency,
        intervalCount: snapshot.intervalCount,
        startDate: snapshot.startDate,
        nextDueDate: snapshot.nextDueDate,
        endDate: snapshot.endDate,
        isActive: snapshot.isActive,
        autoProcess: snapshot.autoProcess,
        notes: snapshot.notes,
      });
      if ("error" in result && result.error) return { error: result.error };
      // The create action derives anchor_day from next_due_date; after a
      // processed period those differ, so the original day and the
      // last-processed cursor are restored as metadata (no ledger effect).
      const restoredId = resultEntityId(result);
      if (restoredId && (snapshot.anchorDay !== null || snapshot.lastProcessedDate !== null)) {
        const { error: metaError } = await supabase
          .from("recurring_transactions")
          .update({
            ...(snapshot.anchorDay !== null ? { anchor_day: snapshot.anchorDay } : {}),
            ...(snapshot.lastProcessedDate !== null
              ? { last_processed_date: snapshot.lastProcessedDate }
              : {}),
          })
          .eq("id", restoredId)
          .eq("user_id", userId);
        if (metaError) {
          console.error(
            "[pocky-chat] recurring restored, but its anchor day could not be reset",
            metaError,
          );
        }
      }
      return {};
    }
    case "transfer": {
      const result = await createTransfer({
        fromAccountId: snapshot.fromAccountId,
        toAccountId: snapshot.toAccountId,
        amount: snapshot.amount,
        ...(snapshot.receivedAmount !== null
          ? { receivedAmount: snapshot.receivedAmount }
          : {}),
        transferFee: snapshot.feeAmount,
        ...(snapshot.feeCurrency ? { feeCurrency: snapshot.feeCurrency } : {}),
        ...(snapshot.exchangeRateUsed !== null
          ? { exchangeRateUsed: snapshot.exchangeRateUsed }
          : {}),
        exchangeRateAsOf: snapshot.exchangeRateAsOf,
        exchangeRateSource: snapshot.exchangeRateSource,
        description: snapshot.description,
        transferDate: snapshot.transferDate,
        transferDateLocal: snapshot.transferDate,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {};
    }
    case "investmentCashTransfer": {
      const result = await createInvestmentCashTransfer({
        fromAccountId: snapshot.fromAccountId,
        toAccountId: snapshot.toAccountId,
        grossAmount: snapshot.amount,
        feeAmount: snapshot.feeAmount,
        description: snapshot.description,
        transferDate: snapshot.transferDate,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {};
    }
    default:
      return { error: copy(COPY.notUndoable, language) };
  }
}

/**
 * Matches a re-created goal's deposit rows against the snapshot prefix.
 * recordGoalDeposit stores the same type/amount/currency/date/account/notes, so
 * the rows it already replayed are recognized without trusting a counter; a
 * row that does not match the next entry means the goal was changed by hand
 * and returns null.
 */
function matchedGoalDepositPrefix(
  expected: GoalDeleteDepositEntry[],
  rows: Array<{
    type: string | null;
    amount: number | string | null;
    currency: string | null;
    deposit_date: string | null;
    account_id: string | null;
    notes: string | null;
  }>,
): number | null {
  if (rows.length > expected.length) return null;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const entry = expected[index];
    if (row.type !== entry.type) return null;
    if (Math.abs(Number(row.amount) - entry.amount) > 0.005) return null;
    if (normalizeCurrencyCodeStrict(row.currency) !== entry.currency) return null;
    if ((row.deposit_date ?? "").slice(0, 10) !== entry.depositDate) return null;
    if (row.account_id !== entry.accountId) return null;
    if ((row.notes ?? null) !== entry.notes) return null;
  }
  return rows.length;
}

/** Goal amount after replaying the first `count` snapshot entries. */
function goalAmountAfter(entries: GoalDeleteDepositEntry[], count: number): number {
  let amount = 0;
  for (let index = 0; index < count; index += 1) {
    const entry = entries[index];
    amount += entry.type === "deposit" ? entry.amount : -entry.amount;
  }
  return amount;
}

/**
 * Stores the re-created goal id in the receipt snapshot so a retry continues
 * in that goal instead of creating a second one. False when the write failed.
 */
async function writeGoalRestoreProgress(
  supabase: PockySupabase,
  userId: string,
  receiptId: string,
  snapshot: GoalDeleteSnapshot,
  goalId: string | null,
): Promise<boolean> {
  const next: GoalDeleteSnapshot = { ...snapshot, restore: goalId ? { goalId } : null };
  // No undone_at filter: the caller holds the undo claim (undone_at is set)
  // while this progress is stored.
  const { error } = await actionReceipts(supabase)
    .update({ snapshot: next as unknown as Json })
    .eq("id", receiptId)
    .eq("user_id", userId);
  if (error) {
    console.error("[pocky-chat] failed to store the goal restore progress", error);
    return false;
  }
  return true;
}

/**
 * Undo of a goal delete: re-create the header with createSavingsGoal, then
 * replay every deposit in its original order through recordGoalDeposit (which
 * re-creates the ledger transaction and moves the goal amount).
 *
 * The restored goal has a NEW id, so a retry must not start over: the id is
 * written into the receipt snapshot as soon as the goal exists, and the
 * deposits already replayed are matched back from their rows before the replay
 * continues. Any failure keeps the receipt un-undone and returns a retryable
 * error; nothing is ever reported undone twice.
 */
async function restoreGoalDelete(
  supabase: PockySupabase,
  userId: string,
  receiptId: string,
  snapshotValue: unknown,
  language: PockyLanguage,
): Promise<{ error?: string }> {
  const snapshot = readGoalDeleteSnapshot(snapshotValue);
  if (!snapshot) return { error: copy(COPY.notUndoable, language) };

  let goalId: string | null = snapshot.restore?.goalId ?? null;
  let replayed = 0;
  if (goalId) {
    const { data: goal, error } = await supabase
      .from("savings_goals")
      .select("id, name, target_amount, currency, current_amount")
      .eq("id", goalId)
      .eq("user_id", userId)
      .maybeSingle();
    if (error) {
      console.error("[pocky-chat] failed to load the goal being restored", error);
      return { error: copy(COPY.storage, language) };
    }
    if (!goal) {
      // The re-created goal is gone (the user deleted it): start over.
      if (!(await writeGoalRestoreProgress(supabase, userId, receiptId, snapshot, null))) {
        return { error: copy(COPY.storage, language) };
      }
      goalId = null;
    } else {
      if (
        goal.name !== snapshot.name ||
        normalizeCurrencyCodeStrict(goal.currency) !== snapshot.currency ||
        Math.abs(Number(goal.target_amount) - snapshot.targetAmount) > 0.005
      ) {
        return { error: copy(COPY.goalRestoreChanged, language) };
      }
      const { data: depositRows, error: depositError } = await supabase
        .from("savings_goal_deposits")
        .select("type, amount, currency, deposit_date, account_id, notes")
        .eq("goal_id", goalId)
        .eq("user_id", userId)
        .order("deposit_date", { ascending: true })
        .order("created_at", { ascending: true })
        .limit(GOAL_DELETE_SNAPSHOT_MAX_DEPOSITS + 1);
      if (depositError) {
        console.error("[pocky-chat] failed to load the restored goal deposits", depositError);
        return { error: copy(COPY.storage, language) };
      }
      const matched = matchedGoalDepositPrefix(snapshot.deposits, depositRows ?? []);
      if (
        matched === null ||
        Math.abs(Number(goal.current_amount) - goalAmountAfter(snapshot.deposits, matched)) > 0.005
      ) {
        return { error: copy(COPY.goalRestoreChanged, language) };
      }
      replayed = matched;
    }
  }

  if (!goalId) {
    let categoryId: string | null = null;
    if (snapshot.categoryId) {
      const { data: category, error } = await supabase
        .from("categories")
        .select("id")
        .eq("id", snapshot.categoryId)
        .eq("user_id", userId)
        .maybeSingle();
      if (error) {
        console.error("[pocky-chat] failed to load the goal category", error);
        return { error: copy(COPY.storage, language) };
      }
      // If the category was deleted meanwhile the FK would have nulled it.
      categoryId = category?.id ?? null;
    }
    const created = await createSavingsGoal({
      name: snapshot.name,
      targetAmount: snapshot.targetAmount,
      initialSaved: 0,
      currency: snapshot.currency,
      targetDate: snapshot.targetDate,
      categoryId,
      icon: snapshot.icon,
      status: "in_progress",
      notes: snapshot.notes,
    });
    if ("error" in created && created.error) return { error: created.error };
    const createdId = resultEntityId(created);
    const storedTarget =
      created && typeof created === "object" && "data" in created && created.data &&
      typeof created.data === "object" && "target_amount" in created.data
        ? Number((created.data as { target_amount?: unknown }).target_amount)
        : NaN;
    // createSavingsGoal rounds the target by the currency: a stored target that
    // does not survive that rounding cannot be restored exactly.
    if (
      !createdId ||
      !Number.isFinite(storedTarget) ||
      Math.abs(storedTarget - snapshot.targetAmount) > 0.005
    ) {
      if (createdId) await deleteSavingsGoal(createdId);
      return { error: copy(COPY.notUndoable, language) };
    }
    if (!(await writeGoalRestoreProgress(supabase, userId, receiptId, snapshot, createdId))) {
      // Roll back so a retry cannot create a second goal.
      await deleteSavingsGoal(createdId);
      return { error: copy(COPY.storage, language) };
    }
    goalId = createdId;
    replayed = 0;
  }

  const restoredGoalId = goalId;
  for (let index = replayed; index < snapshot.deposits.length; index += 1) {
    const entry = snapshot.deposits[index];
    const result = await recordGoalDeposit({
      goalId: restoredGoalId,
      accountId: entry.accountId,
      type: entry.type,
      amount: entry.amount,
      currency: entry.currency,
      depositDate: entry.depositDate,
      notes: entry.notes,
    });
    if ("error" in result && result.error) {
      return {
        error: copy(COPY.goalRestoreIncomplete, language).replace(
          "{reason}",
          () => result.error ?? "",
        ),
      };
    }
  }

  // Final check: the replay must land on the captured amount.
  const { data: restored, error: finalError } = await supabase
    .from("savings_goals")
    .select("current_amount")
    .eq("id", restoredGoalId)
    .eq("user_id", userId)
    .maybeSingle();
  if (finalError) {
    console.error("[pocky-chat] failed to verify the restored goal", finalError);
    return { error: copy(COPY.storage, language) };
  }
  if (!restored || Math.abs(Number(restored.current_amount) - snapshot.currentAmount) > 0.005) {
    return { error: copy(COPY.goalRestoreChanged, language) };
  }
  return {};
}

/**
 * Stores the re-created deposit id in the receipt snapshot so a retry never
 * deposits twice. False when the write failed (the caller keeps the receipt
 * un-undone and the next attempt recognizes the replay by its fields).
 */
async function writeGoalDepositRestoreProgress(
  supabase: PockySupabase,
  userId: string,
  receiptId: string,
  snapshot: GoalDepositDeleteSnapshot,
  depositId: string | null,
): Promise<boolean> {
  const next: GoalDepositDeleteSnapshot = {
    ...snapshot,
    restore: depositId ? { depositId } : null,
  };
  // No undone_at filter: the caller holds the undo claim (undone_at is set)
  // while this progress is stored.
  const { error } = await actionReceipts(supabase)
    .update({ snapshot: next as unknown as Json })
    .eq("id", receiptId)
    .eq("user_id", userId);
  if (error) {
    console.error("[pocky-chat] failed to store the goal deposit restore progress", error);
    return false;
  }
  return true;
}

/**
 * Undo of a goal deposit delete: replay the deposit through recordGoalDeposit
 * (the same path that wrote it), which re-creates the ledger row and moves the
 * goal amount back.
 *
 * The restored deposit gets a NEW id: the receipt stores it as soon as the
 * replay succeeds, and planGoalDepositRestore recognizes an already-replayed
 * entry when only that progress write was lost. Any failure keeps the receipt
 * un-undone and returns a retryable error; nothing is ever deposited twice.
 */
async function restoreGoalDepositDelete(
  supabase: PockySupabase,
  userId: string,
  receiptId: string,
  snapshotValue: unknown,
  language: PockyLanguage,
): Promise<{ error?: string }> {
  const snapshot = readGoalDepositDeleteSnapshot(snapshotValue);
  if (!snapshot) return { error: copy(COPY.notUndoable, language) };

  const { data: goal, error } = await supabase
    .from("savings_goals")
    .select("id, name, currency, current_amount, status, paused_at")
    .eq("id", snapshot.goalId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    console.error("[pocky-chat] failed to load the goal of the deposit restore", error);
    return { error: copy(COPY.storage, language) };
  }
  if (!goal) return { error: copy(COPY.goalRestoreChanged, language) };
  // A renamed or re-currencied goal would replay a different ledger row.
  if (
    goal.name !== snapshot.goalName ||
    normalizeCurrencyCodeStrict(goal.currency) !== snapshot.goalCurrency
  ) {
    return { error: copy(COPY.goalRestoreChanged, language) };
  }
  if (goal.status === "paused" || goal.paused_at) {
    return { error: copy(COPY.goalDepositRestorePaused, language) };
  }

  const { data: depositRows, error: depositsError } = await supabase
    .from("savings_goal_deposits")
    .select("id, type, amount, currency, deposit_date, account_id, notes")
    .eq("goal_id", snapshot.goalId)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(GOAL_DELETE_SNAPSHOT_MAX_DEPOSITS);
  if (depositsError) {
    console.error("[pocky-chat] failed to load the deposits of the restored goal", depositsError);
    return { error: copy(COPY.storage, language) };
  }

  const plan = planGoalDepositRestore(snapshot, Number(goal.current_amount), depositRows ?? []);
  if (plan.state === "changed") return { error: copy(COPY.goalRestoreChanged, language) };
  if (plan.state === "done") {
    // A previous replay succeeded but its progress write was lost: store the
    // id again so the next retry is unambiguous, then finish.
    if (!snapshot.restore && plan.depositId) {
      await writeGoalDepositRestoreProgress(supabase, userId, receiptId, snapshot, plan.depositId);
    }
    return {};
  }

  const result = await recordGoalDeposit({
    goalId: snapshot.goalId,
    accountId: snapshot.accountId,
    type: snapshot.type,
    amount: snapshot.amount,
    currency: snapshot.currency,
    depositDate: snapshot.depositDate,
    notes: snapshot.notes,
  });
  if ("error" in result && result.error) {
    return {
      error: copy(COPY.goalRestoreIncomplete, language).replace(
        "{reason}",
        () => result.error ?? "",
      ),
    };
  }
  const restoredId = typeof result.depositId === "string" ? result.depositId : null;
  if (restoredId) {
    await writeGoalDepositRestoreProgress(supabase, userId, receiptId, snapshot, restoredId);
  }

  // Final check: the replay must land back on the captured amount.
  const { data: restored, error: finalError } = await supabase
    .from("savings_goals")
    .select("current_amount")
    .eq("id", snapshot.goalId)
    .eq("user_id", userId)
    .maybeSingle();
  if (finalError) {
    console.error("[pocky-chat] failed to verify the restored goal deposit", finalError);
    return { error: copy(COPY.storage, language) };
  }
  if (
    !restored ||
    Math.abs(Number(restored.current_amount) - snapshot.goalAmountBefore) > 0.005
  ) {
    return { error: copy(COPY.goalRestoreChanged, language) };
  }
  return {};
}

/**
 * Stores restore progress in the receipt snapshot so a retry continues where
 * the last attempt stopped instead of re-creating the row. False when the
 * write failed (the caller then rolls back or keeps the receipt un-undone).
 */
async function writeRestoreProgress(
  supabase: PockySupabase,
  userId: string,
  receiptId: string,
  snapshot: { restore: unknown },
  restore: unknown,
): Promise<boolean> {
  const next = { ...snapshot, restore };
  // No undone_at filter: the caller holds the undo claim (undone_at is set)
  // while this progress is stored.
  const { error } = await actionReceipts(supabase)
    .update({ snapshot: next as unknown as Json })
    .eq("id", receiptId)
    .eq("user_id", userId);
  if (error) {
    console.error("[pocky-chat] failed to store the restore progress", error);
    return false;
  }
  return true;
}

/**
 * Undo of an account delete: re-create it with createAccount (which writes the
 * captured balance to initial_balance AND current_balance), replay the stored
 * active flag through updateAccount and the default flag through
 * setDefaultAccount.
 *
 * The restored account gets a NEW id. The id is written into the receipt
 * snapshot as soon as the account exists, and a retry continues from there
 * (active/default steps) instead of creating a second account. Any failure
 * keeps the receipt un-undone and returns a retryable error.
 */
async function restoreAccountDelete(
  supabase: PockySupabase,
  userId: string,
  receiptId: string,
  snapshotValue: unknown,
  language: PockyLanguage,
): Promise<{ error?: string }> {
  const snapshot = readAccountDeleteSnapshot(snapshotValue);
  if (!snapshot) return { error: copy(COPY.notUndoable, language) };

  let accountId = snapshot.restore?.accountId ?? null;
  if (accountId) {
    const { data: existing, error } = await supabase
      .from("accounts")
      .select("id, name, type, currency, initial_balance, current_balance")
      .eq("id", accountId)
      .eq("user_id", userId)
      .maybeSingle();
    if (error) {
      console.error("[pocky-chat] failed to load the account being restored", error);
      return { error: copy(COPY.storage, language) };
    }
    if (!existing) {
      // The restored account is gone (deleted by hand): start over.
      if (!(await writeRestoreProgress(supabase, userId, receiptId, snapshot, null))) {
        return { error: copy(COPY.storage, language) };
      }
      accountId = null;
    } else if (
      existing.name !== snapshot.name ||
      existing.type !== snapshot.type ||
      normalizeCurrencyCodeStrict(existing.currency) !== snapshot.currency ||
      Math.abs(Number(existing.initial_balance) - snapshot.initialBalance) > 0.005 ||
      Math.abs(Number(existing.current_balance) - snapshot.initialBalance) > 0.005
    ) {
      return { error: copy(COPY.restoreChanged, language) };
    }
  }

  if (!accountId) {
    const created = await createAccount({
      name: snapshot.name,
      type: snapshot.type,
      currency: snapshot.currency,
      initialBalance: snapshot.initialBalance,
      icon: snapshot.icon,
      color: snapshot.color,
      ...(snapshot.creditCard
        ? {
            creditLimit: snapshot.creditCard.creditLimit,
            statementDay: snapshot.creditCard.statementDay,
            dueDay: snapshot.creditCard.dueDay,
            interestRateMonthly: snapshot.creditCard.interestRateMonthly,
            minPaymentPct: snapshot.creditCard.minPaymentPct,
            lateFeePct: snapshot.creditCard.lateFeePct,
            lateFeeCap: snapshot.creditCard.lateFeeCap,
          }
        : {}),
    });
    if ("error" in created && created.error) return { error: created.error };
    const createdId = resultEntityId(created);
    if (!createdId) return { error: copy(COPY.notUndoable, language) };
    // Verify the balance came back in both columns before writing progress.
    const { data: stored, error: storedError } = await supabase
      .from("accounts")
      .select("initial_balance, current_balance")
      .eq("id", createdId)
      .eq("user_id", userId)
      .maybeSingle();
    if (
      storedError ||
      !stored ||
      Math.abs(Number(stored.initial_balance) - snapshot.initialBalance) > 0.005 ||
      Math.abs(Number(stored.current_balance) - snapshot.initialBalance) > 0.005
    ) {
      await deleteAccount(createdId);
      return { error: copy(COPY.notUndoable, language) };
    }
    if (
      !(await writeRestoreProgress(supabase, userId, receiptId, snapshot, {
        accountId: createdId,
      }))
    ) {
      // Roll back so a retry cannot create a second account.
      await deleteAccount(createdId);
      return { error: copy(COPY.storage, language) };
    }
    accountId = createdId;
  }

  const { data: current, error: currentError } = await supabase
    .from("accounts")
    .select("id, is_active, is_default")
    .eq("id", accountId)
    .eq("user_id", userId)
    .maybeSingle();
  if (currentError) {
    console.error("[pocky-chat] failed to verify the restored account", currentError);
    return { error: copy(COPY.storage, language) };
  }
  if (!current) return { error: copy(COPY.restoreChanged, language) };

  // createAccount always writes an active account: replay the stored flag.
  if (current.is_active !== snapshot.isActive) {
    const result = await updateAccount(accountId, {
      name: snapshot.name,
      type: snapshot.type,
      currency: snapshot.currency,
      // Ignored by the action; only the validation schema requires it.
      initialBalance: 0,
      icon: snapshot.icon,
      color: snapshot.color,
      isActive: snapshot.isActive,
      ...(snapshot.creditCard
        ? {
            creditLimit: snapshot.creditCard.creditLimit,
            statementDay: snapshot.creditCard.statementDay,
            dueDay: snapshot.creditCard.dueDay,
            interestRateMonthly: snapshot.creditCard.interestRateMonthly,
            minPaymentPct: snapshot.creditCard.minPaymentPct,
            lateFeePct: snapshot.creditCard.lateFeePct,
            lateFeeCap: snapshot.creditCard.lateFeeCap,
          }
        : {}),
    });
    if ("error" in result && result.error) return { error: result.error };
  }

  if (snapshot.isDefault && !current.is_default) {
    const result = await setDefaultAccount(accountId);
    if ("error" in result && result.error) return { error: result.error };
  }
  return {};
}

/**
 * Undo of a category delete: re-create the header with createCategory, then
 * replay every cascaded budget through setBudget.
 *
 * Same progress rule as the goal/account restores: the new category id is
 * stored in the receipt as soon as it exists, and budgets already replayed by
 * an earlier attempt are recognized by their slot (identical amount = skip,
 * different amount = the slot is taken, refuse). Any failure keeps the receipt
 * un-undone and returns a retryable error.
 */
async function restoreCategoryDelete(
  supabase: PockySupabase,
  userId: string,
  receiptId: string,
  snapshotValue: unknown,
  language: PockyLanguage,
): Promise<{ error?: string }> {
  const snapshot = readCategoryDeleteSnapshot(snapshotValue);
  if (!snapshot) return { error: copy(COPY.notUndoable, language) };

  let categoryId = snapshot.restore?.categoryId ?? null;
  if (categoryId) {
    const { data: existing, error } = await supabase
      .from("categories")
      .select("id, name, type, icon")
      .eq("id", categoryId)
      .eq("user_id", userId)
      .maybeSingle();
    if (error) {
      console.error("[pocky-chat] failed to load the category being restored", error);
      return { error: copy(COPY.storage, language) };
    }
    if (!existing) {
      // The restored category is gone (deleted by hand): start over.
      if (!(await writeRestoreProgress(supabase, userId, receiptId, snapshot, null))) {
        return { error: copy(COPY.storage, language) };
      }
      categoryId = null;
    } else if (
      existing.name !== snapshot.name ||
      existing.type !== snapshot.type ||
      existing.icon !== snapshot.icon
    ) {
      return { error: copy(COPY.restoreChanged, language) };
    }
  }

  if (!categoryId) {
    const created = await createCategory({
      name: snapshot.name,
      type: snapshot.type,
      icon: snapshot.icon,
    });
    if ("error" in created && created.error) return { error: created.error };
    const createdId = resultEntityId(created);
    if (!createdId) return { error: copy(COPY.notUndoable, language) };
    if (
      !(await writeRestoreProgress(supabase, userId, receiptId, snapshot, {
        categoryId: createdId,
      }))
    ) {
      // Roll back so a retry cannot create a second category.
      await deleteCategory(createdId);
      return { error: copy(COPY.storage, language) };
    }
    categoryId = createdId;
  }

  for (const entry of snapshot.budgets) {
    const { data: existing, error } = await supabase
      .from("budgets")
      .select("id, amount")
      .eq("user_id", userId)
      .eq("category_id", categoryId)
      .eq("currency", entry.currency)
      .eq("period_start_date", entry.periodStartDate)
      .maybeSingle();
    if (error) {
      console.error("[pocky-chat] failed to check the budget slot", error);
      return { error: copy(COPY.storage, language) };
    }
    if (existing) {
      // Already replayed by an earlier attempt; a different amount means
      // someone else filled the slot and Undo must not overwrite it.
      if (Math.abs(Number(existing.amount) - entry.amount) > 0.005) {
        return { error: copy(COPY.budgetSlotTaken, language) };
      }
      continue;
    }
    const result = await setBudget({
      categoryId,
      amount: entry.amount,
      currency: entry.currency,
      periodStartDate: entry.periodStartDate,
    });
    if ("error" in result && result.error) {
      return {
        error: copy(COPY.restoreIncomplete, language).replace(
          "{reason}",
          () => result.error ?? "",
        ),
      };
    }
  }
  return {};
}

/** Existing user-owned transaction ids out of `ids`; null when the read failed. */
async function existingTransactionIds(
  supabase: PockySupabase,
  userId: string,
  ids: ReadonlyArray<string>,
): Promise<Set<string> | null> {
  if (ids.length === 0) return new Set();
  const { data, error } = await supabase
    .from("transactions")
    .select("id")
    .in("id", [...ids])
    .eq("user_id", userId);
  if (error) {
    console.error("[pocky-chat] failed to load the restored transactions", error);
    return null;
  }
  return new Set((data ?? []).map((row) => row.id));
}

/**
 * Narrow RPC view of migration 075: the generated Database type (owned
 * elsewhere) does not know restore_pocky_debt_snapshot yet. The arguments are
 * plain JSON values, never dynamic SQL.
 */
function restoreDebtSnapshotRpc(
  supabase: PockySupabase,
  args: { kind: string; snapshot: Json; linkedTransactions: Json },
): Promise<{ data: unknown; error: { message?: string } | null }> {
  const rpc = supabase.rpc.bind(supabase) as unknown as (
    fn: string,
    params: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message?: string } | null }>;
  return rpc("restore_pocky_debt_snapshot", {
    p_kind: args.kind,
    p_snapshot: args.snapshot,
    p_linked_transactions: args.linkedTransactions,
  });
}

/** User-safe copy for a failed debt restore (never the raw SQL detail). */
function debtRestoreError(message: string | undefined, language: PockyLanguage): string {
  const code = message ?? "";
  if (
    code.includes("POCKY_RESTORE_CONFLICT") ||
    code.includes("POCKY_RESTORE_VERIFY_FAILED") ||
    code.includes("POCKY_RESTORE_DEBT_MISSING") ||
    code.includes("POCKY_RESTORE_LINK")
  ) {
    return copy(COPY.restoreChanged, language);
  }
  if (code.includes("POCKY_RESTORE_UNAUTHORIZED") || code.includes("POCKY_RESTORE_INVALID")) {
    return copy(COPY.notUndoable, language);
  }
  return copy(COPY.restoreRetry, language);
}

/**
 * Undo of a debt delete: re-create every captured ledger row through
 * createTransaction (new ids, progress stored in the receipt), then call the
 * restore RPC which re-inserts the debt, schedule, payments and allocations
 * with their original ids and points the payments at the new ledger ids.
 *
 * The RPC verifies the restored derived columns and reports already_restored
 * on a retry, so a ledger row is never created twice.
 */
async function restoreDebtDelete(
  supabase: PockySupabase,
  userId: string,
  receiptId: string,
  snapshotValue: unknown,
  language: PockyLanguage,
): Promise<{ error?: string }> {
  const snapshot = readDebtDeleteSnapshot(snapshotValue);
  if (!snapshot) return { error: copy(COPY.notUndoable, language) };

  const mapping: Record<string, string> = { ...(snapshot.restore?.transactionIds ?? {}) };
  // Progress whose ledger row was deleted by hand is dropped and re-created
  // below: that delete already reversed its balance effect.
  const alive = await existingTransactionIds(supabase, userId, Object.values(mapping));
  if (!alive) return { error: copy(COPY.storage, language) };
  for (const [oldId, newId] of Object.entries(mapping)) {
    if (!alive.has(newId)) delete mapping[oldId];
  }

  const missing = snapshot.transactions.filter((transaction) => !mapping[transaction.id]);
  if (missing.length > 0) {
    const created: string[] = [];
    for (const transaction of missing) {
      const result = await createTransaction(transactionDeleteCreateInput(transaction));
      if ("error" in result && result.error) {
        for (const id of created) await deleteTransaction(id);
        return { error: result.error };
      }
      const createdId = resultEntityId(result);
      if (!createdId) {
        for (const id of created) await deleteTransaction(id);
        return { error: copy(COPY.notUndoable, language) };
      }
      mapping[transaction.id] = createdId;
      created.push(createdId);
    }
    // Stored before the RPC: a retry after a failed RPC reuses these ids.
    if (
      !(await writeRestoreProgress(supabase, userId, receiptId, snapshot, {
        transactionIds: mapping,
      }))
    ) {
      for (const id of created) await deleteTransaction(id);
      return { error: copy(COPY.storage, language) };
    }
  }

  const { error } = await restoreDebtSnapshotRpc(supabase, {
    kind: "debtDelete",
    snapshot: snapshot as unknown as Json,
    linkedTransactions: mapping as unknown as Json,
  });
  if (error) return { error: debtRestoreError(error.message, language) };
  return {};
}

/**
 * Undo of a debt payment delete: re-create its ledger row through
 * createTransaction (new id, progress stored in the receipt), then call the
 * restore RPC which re-inserts the payment and allocations, writes back the
 * installment paid columns and the debt's derived columns, and points the
 * payment at the new ledger id.
 */
async function restoreDebtPaymentDelete(
  supabase: PockySupabase,
  userId: string,
  receiptId: string,
  snapshotValue: unknown,
  language: PockyLanguage,
): Promise<{ error?: string }> {
  const snapshot = readDebtPaymentDeleteSnapshot(snapshotValue);
  if (!snapshot) return { error: copy(COPY.notUndoable, language) };

  const mapping: Record<string, string> = {};
  if (snapshot.transaction) {
    let restoredId = snapshot.restore?.transactionId ?? null;
    if (restoredId) {
      const alive = await existingTransactionIds(supabase, userId, [restoredId]);
      if (!alive) return { error: copy(COPY.storage, language) };
      if (!alive.has(restoredId)) restoredId = null;
    }
    if (!restoredId) {
      const result = await createTransaction(transactionDeleteCreateInput(snapshot.transaction));
      if ("error" in result && result.error) return { error: result.error };
      restoredId = resultEntityId(result);
      if (!restoredId) return { error: copy(COPY.notUndoable, language) };
      if (
        !(await writeRestoreProgress(supabase, userId, receiptId, snapshot, {
          transactionId: restoredId,
        }))
      ) {
        await deleteTransaction(restoredId);
        return { error: copy(COPY.storage, language) };
      }
    }
    mapping[snapshot.transaction.id] = restoredId;
  }

  const { error } = await restoreDebtSnapshotRpc(supabase, {
    kind: "debtPaymentDelete",
    snapshot: snapshot as unknown as Json,
    linkedTransactions: mapping as unknown as Json,
  });
  if (error) return { error: debtRestoreError(error.message, language) };
  return {};
}

/**
 * Narrow RPC view of migration 076: the generated Database type (owned
 * elsewhere) does not know restore_pocky_trade_snapshot yet. The arguments are
 * plain JSON values, never dynamic SQL.
 */
function restoreTradeSnapshotRpc(
  supabase: PockySupabase,
  args: { kind: string; snapshot: Json; feeTransactionId: string | null },
): Promise<{ data: unknown; error: { message?: string } | null }> {
  const rpc = supabase.rpc.bind(supabase) as unknown as (
    fn: string,
    params: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message?: string } | null }>;
  return rpc("restore_pocky_trade_snapshot", {
    p_kind: args.kind,
    p_snapshot: args.snapshot,
    p_fee_transaction_id: args.feeTransactionId,
  });
}

/** User-safe copy for a failed trade restore (never the raw SQL detail). */
function tradeRestoreError(message: string | undefined, language: PockyLanguage): string {
  const code = message ?? "";
  if (
    code.includes("POCKY_RESTORE_CONFLICT") ||
    code.includes("POCKY_RESTORE_VERIFY_FAILED") ||
    code.includes("POCKY_RESTORE_LINK")
  ) {
    return copy(COPY.restoreChanged, language);
  }
  if (code.includes("POCKY_RESTORE_UNAUTHORIZED") || code.includes("POCKY_RESTORE_INVALID")) {
    return copy(COPY.notUndoable, language);
  }
  return copy(COPY.restoreRetry, language);
}

/**
 * Undo of a trade sell delete: re-create the fee expense through
 * createTransaction (new id, progress stored in the receipt), then call the
 * restore RPC which re-inserts the trade and holding with their original ids,
 * re-links the fee and puts the cash balance back. The RPC verifies the
 * restored rows and reports already_restored on a retry, so the fee is never
 * created twice.
 */
async function restoreTradeDelete(
  supabase: PockySupabase,
  userId: string,
  receiptId: string,
  snapshotValue: unknown,
  language: PockyLanguage,
): Promise<{ error?: string }> {
  const snapshot = readTradeDeleteSnapshot(snapshotValue);
  if (!snapshot) return { error: copy(COPY.notUndoable, language) };

  let feeTransactionId = snapshot.restore?.feeTransactionId ?? null;
  if (feeTransactionId) {
    // Progress whose fee row was deleted by hand is dropped and re-created
    // below: that delete already reversed its balance effect.
    const alive = await existingTransactionIds(supabase, userId, [feeTransactionId]);
    if (!alive) return { error: copy(COPY.storage, language) };
    if (!alive.has(feeTransactionId)) feeTransactionId = null;
  }

  if (snapshot.feeTransaction && !feeTransactionId) {
    const result = await createTransaction(transactionDeleteCreateInput(snapshot.feeTransaction));
    if ("error" in result && result.error) return { error: result.error };
    const createdId = resultEntityId(result);
    if (!createdId) return { error: copy(COPY.notUndoable, language) };
    // Stored before the RPC: a retry after a failed RPC reuses this id.
    if (
      !(await writeRestoreProgress(supabase, userId, receiptId, snapshot, {
        feeTransactionId: createdId,
      }))
    ) {
      await deleteTransaction(createdId);
      return { error: copy(COPY.storage, language) };
    }
    feeTransactionId = createdId;
  }

  const { error } = await restoreTradeSnapshotRpc(supabase, {
    kind: snapshot.module,
    snapshot: snapshot as unknown as Json,
    feeTransactionId,
  });
  if (error) return { error: tradeRestoreError(error.message, language) };
  return {};
}

/** Runs the domain delete matching one receipt kind. */
async function deleteCreatedEntity(
  supabase: PockySupabase,
  kind: string,
  entityId: string,
  language: PockyLanguage,
): Promise<{ error?: string }> {
  switch (kind) {
    case "transaction":
      return deleteTransaction(entityId);
    case "budget":
      return deleteBudget(entityId);
    case "goal":
      return deleteSavingsGoal(entityId);
    case "goalDeposit":
      return deleteGoalDeposit({ depositId: entityId });
    case "recurring":
      return deleteRecurringTransaction(entityId);
    case "debtPayment": {
      const { data, error } = await supabase
        .from("debt_payments")
        .select("debt_id")
        .eq("id", entityId)
        .maybeSingle();
      if (error || !data) {
        if (error) console.error("[pocky-chat] failed to load the debt payment", error);
        return { error: copy(COPY.notUndoable, language) };
      }
      return deleteDebtPayment(entityId, data.debt_id);
    }
    case "account":
      return deleteAccount(entityId);
    case "debt":
      return deleteDebt(entityId);
    case "transfer":
      return deleteTransfer(entityId);
    case "investmentCashTransfer":
      // The draft never records a withdrawal fee, so the transfer row is all
      // that was written and deleteTransfer reverses both balances.
      return deleteTransfer(entityId);
    case "category":
      return deleteCategory(entityId);
    case "stockTrade":
      return deleteStockTrade(entityId);
    case "cryptoTrade":
      return deleteCryptoTrade(entityId);
    case "etfTrade":
      return deleteEtfTrade(entityId);
    case "tagRule":
      return deleteTagRule(entityId);
    case "pinnedTemplate":
      return deleteDbPinnedTemplate(entityId);
    default:
      // refreshPrices, tag rewrites: nothing to delete.
      return { error: copy(COPY.notUndoable, language) };
  }
}

// ---------------------------------------------------------------------------
// Access mode (ask / full)
// ---------------------------------------------------------------------------

const POCKY_ACCESS_MODES = ["ask", "full"] as const;
type PockyAccessMode = (typeof POCKY_ACCESS_MODES)[number];

/** Unknown/missing values read as "ask": the safe default. */
function normalizePockyAccessMode(value: unknown): PockyAccessMode {
  return value === "full" ? "full" : "ask";
}

/** The stored access mode for the signed-in user ("ask" when unavailable). */
export async function getPockyAccessMode(): Promise<PockyAccessMode> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return "ask";
  const { data, error } = await supabase
    .from("user_settings")
    .select("pocky_access_mode")
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) {
    console.error("[pocky-chat] failed to load the access mode", error);
    return "ask";
  }
  return normalizePockyAccessMode(data?.pocky_access_mode);
}

/** Persist the access mode; the chat route reads it again server-side. */
export async function updatePockyAccessMode(
  mode: string,
): Promise<{ success?: boolean; mode?: PockyAccessMode; error?: string }> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { error: "Unauthorized" };
  if (!POCKY_ACCESS_MODES.includes(mode as PockyAccessMode)) {
    return { error: "Invalid access mode" };
  }
  const next = normalizePockyAccessMode(mode);
  const { error } = await supabase
    .from("user_settings")
    .upsert(
      { user_id: user.id, pocky_access_mode: next, updated_at: new Date().toISOString() },
      { onConflict: "user_id" },
    );
  if (error) {
    console.error("[pocky-chat] failed to save the access mode", error);
    return { error: "Failed to save the access mode" };
  }
  return { success: true, mode: next };
}

// ---------------------------------------------------------------------------
// AI consent (account-level, migration 079)
// ---------------------------------------------------------------------------

/**
 * The one-time AI consent lives on user_settings.pocky_consent_at, so it
 * follows the account instead of one browser. localStorage in the chat sheet
 * is only a fast mirror from here on.
 *
 * The chat route does not enforce this yet: legacy clients still carry only
 * the localStorage flag, so the server-side gate ships after they are gone.
 * pocky_access_mode (ask/full) is unrelated.
 */

/** Whether the signed-in user already accepted the Pocky AI consent. */
export async function getPockyConsent(): Promise<{
  consented: boolean;
  at: string | null;
}> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { consented: false, at: null };
  const { data, error } = await supabase
    .from("user_settings")
    .select("pocky_consent_at")
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) {
    console.error("[pocky-chat] failed to load the AI consent", error);
    return { consented: false, at: null };
  }
  const at = data?.pocky_consent_at ?? null;
  return at ? { consented: true, at } : { consented: false, at: null };
}

/**
 * Records the AI consent for the signed-in user and returns the stored value.
 *
 * Idempotent: only a NULL timestamp is filled, so the first acceptance is the
 * one kept and a concurrent grant can never overwrite it. No revalidate is
 * needed - the sheet reads the value on open and the chat route does not gate
 * on it yet.
 */
export async function grantPockyConsent(): Promise<{
  success?: boolean;
  at?: string | null;
  error?: string;
}> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { error: "Unauthorized" };

  const now = new Date().toISOString();
  // Two attempts cover the race where a settings row with a NULL consent
  // appears between the conditional update and the read below.
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data: updated, error: updateError } = await supabase
      .from("user_settings")
      .update({ pocky_consent_at: now, updated_at: now })
      .eq("user_id", user.id)
      .is("pocky_consent_at", null)
      .select("pocky_consent_at")
      .maybeSingle();
    if (updateError) {
      console.error("[pocky-chat] failed to save the AI consent", updateError);
      return { error: "Failed to save the AI consent" };
    }
    if (updated?.pocky_consent_at) {
      return { success: true, at: updated.pocky_consent_at };
    }

    const { data: existing, error: readError } = await supabase
      .from("user_settings")
      .select("pocky_consent_at")
      .eq("user_id", user.id)
      .maybeSingle();
    if (readError) {
      console.error("[pocky-chat] failed to read the AI consent", readError);
      return { error: "Failed to save the AI consent" };
    }
    if (existing?.pocky_consent_at) {
      return { success: true, at: existing.pocky_consent_at };
    }
    if (!existing) {
      // No settings row yet: create it without clobbering a concurrent one.
      const { error: insertError } = await supabase.from("user_settings").upsert(
        { user_id: user.id, pocky_consent_at: now, updated_at: now },
        { onConflict: "user_id", ignoreDuplicates: true },
      );
      if (insertError) {
        console.error("[pocky-chat] failed to create the AI consent", insertError);
        return { error: "Failed to save the AI consent" };
      }
    }
  }

  const { data: stored, error: storedError } = await supabase
    .from("user_settings")
    .select("pocky_consent_at")
    .eq("user_id", user.id)
    .maybeSingle();
  if (storedError || !stored?.pocky_consent_at) {
    if (storedError) {
      console.error("[pocky-chat] failed to read the AI consent", storedError);
    }
    return { error: "Failed to save the AI consent" };
  }
  return { success: true, at: stored.pocky_consent_at };
}

// ---------------------------------------------------------------------------
// Feedback (thumbs on a persisted reply)
// ---------------------------------------------------------------------------

const feedbackSchema = z.object({
  messageId: z.string().uuid(),
  rating: z.union([z.literal(1), z.literal(-1)]),
  reason: z.string().trim().max(200).nullable().optional(),
});

/**
 * Store (or replace) the user's thumbs rating for one Pocky reply. The
 * message is checked for ownership first; RLS enforces it again on write.
 */
export async function submitPockyFeedback(input: {
  messageId: string;
  rating: 1 | -1;
  reason?: string | null;
}): Promise<{ success?: boolean; error?: string }> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { error: "Unauthorized" };
  const parsed = feedbackSchema.safeParse(input);
  if (!parsed.success) return { error: "Invalid feedback" };
  const { messageId, rating, reason } = parsed.data;

  const { data: message, error: messageError } = await supabase
    .from("pocky_messages")
    .select("id")
    .eq("id", messageId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (messageError) {
    console.error("[pocky-chat] failed to load feedback message", messageError);
    return { error: "Failed to save feedback" };
  }
  if (!message) return { error: "Message not found" };

  const { error } = await supabase.from("pocky_feedback").upsert(
    {
      message_id: messageId,
      user_id: user.id,
      rating,
      // Reasons only make sense for a negative rating.
      reason: rating === -1 ? (reason ?? null) : null,
    },
    { onConflict: "message_id,user_id" },
  );
  if (error) {
    console.error("[pocky-chat] failed to save feedback", error);
    return { error: "Failed to save feedback" };
  }
  return { success: true };
}

// ---------------------------------------------------------------------------
// Draft editor options (inline edit before confirmation)
// ---------------------------------------------------------------------------

/**
 * Minimal account/category choices for editing a transaction draft in the
 * chat sheet. Read-only, user-scoped, active accounts only; empty lists on
 * any failure so the UI can show its own retry copy.
 */
export async function getPockyDraftOptions(): Promise<{
  accounts: Array<{ id: string; name: string; currency: string; type: string }>;
  categories: Array<{ id: string; name: string; type: "income" | "expense" }>;
  debts: Array<{ id: string; name: string; currency: string }>;
  goals: Array<{ id: string; name: string; currency: string }>;
}> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { accounts: [], categories: [], debts: [], goals: [] };

  const [accountsResult, categoriesResult, debtsResult, goalsResult] = await Promise.all([
    supabase
      .from("accounts")
      .select("id, name, currency, type")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .order("name", { ascending: true }),
    supabase
      .from("categories")
      .select("id, name, type")
      .eq("user_id", user.id)
      .order("name", { ascending: true }),
    supabase
      .from("debts")
      .select("id, counterparty_name, currency, status")
      .eq("user_id", user.id)
      .order("counterparty_name", { ascending: true }),
    supabase
      .from("savings_goals")
      .select("id, name, currency, status")
      .eq("user_id", user.id)
      .order("name", { ascending: true }),
  ]);

  if (accountsResult.error) {
    console.error("[pocky-chat] failed to load draft accounts", accountsResult.error);
  }
  if (categoriesResult.error) {
    console.error("[pocky-chat] failed to load draft categories", categoriesResult.error);
  }
  if (debtsResult.error) {
    console.error("[pocky-chat] failed to load draft debts", debtsResult.error);
  }
  if (goalsResult.error) {
    console.error("[pocky-chat] failed to load draft goals", goalsResult.error);
  }

  return {
    accounts: (accountsResult.data ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      currency: row.currency,
      type: row.type,
    })),
    categories: (categoriesResult.data ?? [])
      .filter((row) => row.type === "income" || row.type === "expense")
      .map((row) => ({ id: row.id, name: row.name, type: row.type })),
    debts: (debtsResult.data ?? [])
      .filter((row) => !row.status || row.status === "active")
      .map((row) => ({
        id: row.id,
        name: row.counterparty_name ?? "",
        currency: row.currency ?? "",
      })),
    goals: (goalsResult.data ?? [])
      .filter((row) => !row.status || row.status === "in_progress")
      .map((row) => ({
        id: row.id,
        name: row.name ?? "",
        currency: row.currency ?? "",
      })),
  };
}

// ---------------------------------------------------------------------------
// History & memory management
// ---------------------------------------------------------------------------

/**
 * Recent conversations for the history view. A DB failure is returned (not
 * swallowed into an empty list) so the sheet can show its retry state.
 */
export async function listPockyConversations(): Promise<{
  items: PockyConversationSummary[];
  error?: string;
}> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { items: [] };
  const { data, error } = await supabase
    .from("pocky_conversations")
    .select("id, title, updated_at")
    .eq("user_id", user.id)
    .is("archived_at", null)
    .order("updated_at", { ascending: false })
    .limit(50);
  if (error) {
    console.error("[pocky-chat] failed to list conversations", error);
    return { items: [], error: "Failed to load history" };
  }
  return {
    items: (data ?? []).map((row) => ({
      id: row.id,
      title: row.title,
      updatedAt: row.updated_at,
    })),
  };
}

/** Tool entries stored next to a reply, without the action-card bookkeeping. */
function readToolCalls(toolCalls: Json | null): Record<string, unknown> | null {
  if (!toolCalls || typeof toolCalls !== "object" || Array.isArray(toolCalls)) return null;
  const entries = Object.entries(toolCalls as Record<string, unknown>).filter(
    ([key]) => key !== "actionCard" && key !== "actionStatus",
  );
  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

/** The stored card of one message, whitelisted (bounded strings + details). */
function readActionCard(toolCalls: Json | null): PockyActionCard | null {
  if (!toolCalls || typeof toolCalls !== "object" || Array.isArray(toolCalls)) return null;
  return sanitizeStoredActionCard((toolCalls as Record<string, unknown>).actionCard);
}

/**
 * Stored messages of one conversation, oldest first. A DB failure is returned
 * (not swallowed into an empty thread) so the sheet can say so.
 */
export async function getPockyConversationMessages(
  conversationId: string,
): Promise<{ messages: PockyStoredMessage[]; error?: string }> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { messages: [] };
  const id = z.string().uuid().safeParse(conversationId);
  if (!id.success) return { messages: [] };

  const { data: conversation } = await supabase
    .from("pocky_conversations")
    .select("id")
    .eq("id", id.data)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!conversation) return { messages: [] };

  const { data, error } = await supabase
    .from("pocky_messages")
    .select("id, role, content, tool_calls, source, created_at")
    .eq("conversation_id", id.data)
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) {
    console.error("[pocky-chat] failed to load messages", error);
    return { messages: [], error: "Failed to load messages" };
  }

  const rows = (data ?? []).filter((row) => row.role === "user" || row.role === "assistant");
  const feedbackByMessage = new Map<string, { rating: 1 | -1; reason: string | null }>();
  const receiptsByMessage = new Map<string, PockyActionReceipt>();
  if (rows.length > 0) {
    const { data: feedbackRows, error: feedbackError } = await supabase
      .from("pocky_feedback")
      .select("message_id, rating, reason")
      .eq("user_id", user.id)
      .in("message_id", rows.map((row) => row.id));
    if (feedbackError) console.error("[pocky-chat] failed to load feedback", feedbackError);
    for (const row of feedbackRows ?? []) {
      feedbackByMessage.set(row.message_id, {
        rating: row.rating === -1 ? -1 : 1,
        reason: row.reason,
      });
    }

    // Undo receipts survive a reload: newest first, one per message.
    const { data: receiptRows, error: receiptError } = await supabase
      .from("pocky_action_receipts")
      .select("id, message_id, kind, undone_at")
      .eq("user_id", user.id)
      .in("message_id", rows.map((row) => row.id))
      .order("created_at", { ascending: false });
    if (receiptError) {
      console.error("[pocky-chat] failed to load action receipts", receiptError);
    }
    for (const row of receiptRows ?? []) {
      if (receiptsByMessage.has(row.message_id)) continue;
      receiptsByMessage.set(row.message_id, {
        id: row.id,
        kind: row.kind,
        undoneAt: row.undone_at,
      });
    }
  }

  return {
    messages: rows.reverse().map((row) => {
      const actionCard = readActionCard(row.tool_calls);
      return {
        id: row.id,
        role: row.role as "user" | "assistant",
        content: row.content,
        actionCard,
        // Old rows predate the status field: a stored card reads as pending.
        ...(actionCard ? { actionStatus: readActionStatus(row.tool_calls) } : {}),
        ...(actionCard
          ? { actionReceipt: receiptsByMessage.get(row.id) ?? null }
          : {}),
        toolCalls: readToolCalls(row.tool_calls),
        source:
          row.source === "llm" || row.source === "deterministic" || row.source === "fallback"
            ? row.source
            : null,
        feedback: feedbackByMessage.get(row.id) ?? null,
        createdAt: row.created_at,
      };
    }),
  };
}

/**
 * History search: matches the conversation title or any message content
 * (ILIKE, backed by the pg_trgm indexes from migration 068). Empty query
 * falls back to the plain recent list.
 */
export async function searchPockyConversations(
  query: string,
): Promise<PockyConversationSummary[]> {
  const trimmed = typeof query === "string" ? query.trim().slice(0, 120) : "";
  if (!trimmed) return (await listPockyConversations()).items;

  const { supabase, user } = await getCachedAuthClient();
  if (!user) return [];
  // Escape LIKE metacharacters: a query of "%" (or "_") must be searched
  // literally, not turn into a wildcard that matches every conversation.
  const escaped = trimmed.replace(/[\\%_]/g, (ch) => `\\${ch}`);
  const like = `%${escaped}%`;

  const [titleResult, messageResult] = await Promise.all([
    supabase
      .from("pocky_conversations")
      .select("id")
      .eq("user_id", user.id)
      .is("archived_at", null)
      .ilike("title", like)
      .limit(50),
    supabase
      .from("pocky_messages")
      .select("conversation_id")
      .eq("user_id", user.id)
      .ilike("content", like)
      .limit(200),
  ]);
  if (titleResult.error) {
    console.error("[pocky-chat] failed to search conversation titles", titleResult.error);
  }
  if (messageResult.error) {
    console.error("[pocky-chat] failed to search message content", messageResult.error);
  }

  const ids = new Set<string>();
  for (const row of titleResult.data ?? []) ids.add(row.id);
  for (const row of messageResult.data ?? []) ids.add(row.conversation_id);
  if (ids.size === 0) return [];

  const { data, error } = await supabase
    .from("pocky_conversations")
    .select("id, title, updated_at")
    .eq("user_id", user.id)
    .is("archived_at", null)
    .in("id", [...ids])
    .order("updated_at", { ascending: false })
    .limit(50);
  if (error) {
    console.error("[pocky-chat] failed to load searched conversations", error);
    return [];
  }
  return (data ?? []).map((row) => ({
    id: row.id,
    title: row.title,
    updatedAt: row.updated_at,
  }));
}

/** Rename one conversation (trimmed, bounded, user-scoped). */
export async function renamePockyConversation(
  conversationId: string,
  title: string,
): Promise<{ success?: boolean; error?: string; title?: string }> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { error: "Unauthorized" };
  const id = z.string().uuid().safeParse(conversationId);
  if (!id.success) return { error: "Invalid conversation id" };
  const nextTitle = typeof title === "string" ? title.trim().slice(0, 120) : "";
  if (!nextTitle) return { error: "Title is required" };

  const { error } = await supabase
    .from("pocky_conversations")
    .update({ title: nextTitle, updated_at: new Date().toISOString() })
    .eq("id", id.data)
    .eq("user_id", user.id);
  if (error) {
    console.error("[pocky-chat] failed to rename conversation", error);
    return { error: "Failed to rename conversation" };
  }
  return { success: true, title: nextTitle };
}

export async function deletePockyConversation(
  conversationId: string,
): Promise<{ success?: boolean; error?: string }> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { error: "Unauthorized" };
  const id = z.string().uuid().safeParse(conversationId);
  if (!id.success) return { error: "Invalid conversation id" };
  const { error } = await supabase
    .from("pocky_conversations")
    .delete()
    .eq("id", id.data)
    .eq("user_id", user.id);
  if (error) {
    console.error("[pocky-chat] failed to delete conversation", error);
    return { error: "Failed to delete conversation" };
  }
  return { success: true };
}

export async function getPockyMemories(): Promise<PockyMemoryItem[]> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return [];
  // Same cap as the prompt (memory.ts injects the newest 20): the panel must
  // never list memories that can never reach the model.
  // memory.ts throws on a DB error instead of returning []: the sheet shows
  // its retry state for anything thrown here.
  return loadPockyMemories(supabase, user.id, 20);
}

/**
 * Edit one memory's value in place. The row is loaded first (user-scoped) so
 * the key can never change and another user's id is a plain "not found"; the
 * write then reuses the upsert (unique per user + key) to refresh `updated_at`.
 */
export async function updatePockyMemory(
  id: string,
  value: string,
): Promise<{ success?: boolean; error?: string }> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { error: "Unauthorized" };
  const parsedId = z.string().uuid().safeParse(id);
  if (!parsedId.success) return { error: "Invalid memory id" };
  if (typeof value !== "string") return { error: "Invalid memory value" };

  const { data: memory, error } = await supabase
    .from("pocky_memories")
    .select("key")
    .eq("id", parsedId.data)
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) {
    console.error("[pocky-chat] failed to load memory for update", error);
    return { error: "Failed to update memory" };
  }
  if (!memory) return { error: "Memory not found" };

  const result = await upsertPockyMemory(supabase, user.id, memory.key, value);
  if (result.error) return { error: result.error };
  // The edit refreshes updated_at, so keep the table at the prompt cap right
  // away instead of only on the next chat save (the panel and prompt then
  // agree on exactly which rows exist).
  await prunePockyMemories(supabase, user.id);
  return { success: true };
}

export async function deletePockyMemory(
  id: string,
): Promise<{ success?: boolean; error?: string }> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { error: "Unauthorized" };
  const parsedId = z.string().uuid().safeParse(id);
  if (!parsedId.success) return { error: "Invalid memory id" };
  const { error } = await supabase
    .from("pocky_memories")
    .delete()
    .eq("id", parsedId.data)
    .eq("user_id", user.id);
  if (error) {
    console.error("[pocky-chat] failed to delete memory", error);
    return { error: "Failed to delete memory" };
  }
  return { success: true };
}
