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
import { DEFAULT_CURRENCY, normalizeCurrencyCode } from "@/lib/constants/currencies";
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
import {
  accountCardPayloadSchema,
  accountUpdateCardPayloadSchema,
  budgetCardPayloadSchema,
  categoryCardPayloadSchema,
  categoryUpdateCardPayloadSchema,
  cryptoTradeCardPayloadSchema,
  cryptoTradeUpdateCardPayloadSchema,
  cryptoSwapCardPayloadSchema,
  cryptoSwapUpdateCardPayloadSchema,
  debtCardPayloadSchema,
  debtPaymentCardPayloadSchema,
  debtUpdateCardPayloadSchema,
  depositRolloverCardPayloadSchema,
  entityDeleteCardPayloadSchema,
  entityToggleCardPayloadSchema,
  etfTradeCardPayloadSchema,
  etfTradeUpdateCardPayloadSchema,
  goalCardPayloadSchema,
  goalDepositCardPayloadSchema,
  goalUpdateCardPayloadSchema,
  investmentCashTransferCardPayloadSchema,
  investmentAssetCardPayloadSchema,
  investmentAssetEventCardPayloadSchema,
  investmentAssetEventUpdateCardPayloadSchema,
  legacyInvestmentIncomeCardPayloadSchema,
  pinnedTemplateCardPayloadSchema,
  recurringCardPayloadSchema,
  refreshPricesCardPayloadSchema,
  stockTradeCardPayloadSchema,
  stockTradeUpdateCardPayloadSchema,
  tagMergeCardPayloadSchema,
  tagRemoveCardPayloadSchema,
  tagRuleCardPayloadSchema,
  transactionCardPayloadSchema,
  transactionDeleteCardPayloadSchema,
  transactionUpdateCardPayloadSchema,
  transferCardPayloadSchema,
} from "@/lib/pocky/action-schemas";
import { orchestratePockyTurn, recordPockyCheckpointEvent } from "@/lib/pocky/ai/orchestrate";
import {
  normalizeSteeringContent,
  partitionPendingSteering,
  POCKY_STEERING_RESTORE_READ_MAX,
  type PendingSteeringEntry,
} from "@/lib/pocky/ai/steering";
import {
  deleteSteeringRow,
  deleteSteeringRows,
  insertSteeringRow,
  listUnconsumedSteering,
  updateSteeringContent,
} from "@/lib/pocky/ai/steering-store";
import { COPY, copy } from "@/lib/pocky/copy";
import { actionReceipts, resultEntityId, undoPockyActionWithClient } from "@/lib/pocky/undo";
import { buildTransactionSnapshot } from "@/lib/pocky/ai/transaction-update";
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
  matchGoalDepositLedger,
  type AccountDeleteRefs,
  type CategoryDeleteRefs,
  type TransactionDeleteSnapshot,
} from "@/lib/pocky/ai/entity-snapshots";
import { goalUpdateBlockedReason } from "@/lib/pocky/ai/entity-updates";
import { isProtectedSystemCategoryName } from "@/lib/utils/category-i18n";
import { createTransaction, deleteTransaction, updateTransaction } from "@/actions/transactions";
import { createAccount, deleteAccount, updateAccount } from "@/actions/accounts";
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
import {
  recordStockBuy,
  recordStockSell,
  updateStockTrade,
  deleteStockTrade,
  createLegacyInvestmentIncome,
  deleteLegacyInvestmentIncome,
} from "@/actions/investments";
import {
  addInvestmentAssetEvent,
  createInvestmentAssetAndBuy,
  deleteInvestmentAssetEvent,
  updateInvestmentAssetEvent,
} from "@/actions/investment-assets";
import {
  recordCryptoBuy,
  recordCryptoSell,
  recordCryptoSwap,
  deleteCryptoSwap,
  updateCryptoSwap,
  updateCryptoTrade,
  deleteCryptoTrade,
  createInvestmentCashTransfer,
} from "@/actions/crypto";
import { recordEtfTrade, updateEtfTrade, deleteEtfTrade } from "@/actions/etf";
import { createTagRule, deleteTagRule, setTagRuleActive } from "@/actions/tag-rules";
import { mergeTags, removeTagEverywhere, captureTagSnapshot } from "@/actions/tag-manager";
import { createDbPinnedTemplate, deleteDbPinnedTemplate } from "@/actions/pinned";
import type { TransactionItem } from "@/lib/utils/transaction-items";
import type { Json } from "@/types/database";

type PockySupabase = Awaited<ReturnType<typeof getCachedAuthClient>>["supabase"];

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
// Steering a running turn (migration 083)
// ---------------------------------------------------------------------------

/**
 * Queue one steering message for the running Pocky turn of a conversation.
 *
 * Only the pocky_steering row is stored: the text stays in the client tray
 * until a round of the running turn actually injects it - then the orchestrator
 * stores the user message, links it to this row and emits the `steer` event.
 * If the turn has no round left the row stays unconsumed and the client flushes
 * the text as the next turn instead. Steering is not a new request: nothing
 * here touches pocky_usage, and the orchestrator never adds a round for it.
 *
 * The conversation is verified as the caller's own before anything is written;
 * the length bound is the same 1.000-character cap as a chat message.
 */
export async function steerPockyMessage(
  conversationId: string,
  content: string,
): Promise<{ success: true; steeringId: string } | { success: false; error: string }> {
  const language = await getServerLanguage();
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { success: false, error: copy(COPY.unauthorized, language) };

  const parsedConversationId = z.string().uuid().safeParse(conversationId);
  const text = normalizeSteeringContent(content);
  if (!parsedConversationId.success || !text) {
    return { success: false, error: copy(COPY.empty, language) };
  }

  const { data: conversation, error: conversationError } = await supabase
    .from("pocky_conversations")
    .select("id")
    .eq("id", parsedConversationId.data)
    .eq("user_id", user.id)
    .maybeSingle();
  if (conversationError || !conversation) {
    return { success: false, error: copy(COPY.storage, language) };
  }

  const steering = await insertSteeringRow(supabase, {
    userId: user.id,
    conversationId: conversation.id,
    content: text,
  });
  if (!steering) return { success: false, error: copy(COPY.storage, language) };

  return { success: true, steeringId: steering.id };
}

/**
 * The durable side of the composer tray: unconsumed steering rows of one of
 * the caller's conversations, oldest first, at most 10.
 *
 * Rows older than 24h are never restorable - the pickup only injects rows of
 * the running turn, so they can never be delivered - they are deleted as stale
 * and excluded. Consumed rows are history and never returned. The read is
 * bounded above the cap so stale rows cannot crowd fresh ones out.
 */
export async function listPendingPockySteering(
  conversationId: string,
): Promise<
  | { success: true; items: PendingSteeringEntry[] }
  | { success: false; error: string }
> {
  const language = await getServerLanguage();
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { success: false, error: copy(COPY.unauthorized, language) };

  const parsedConversationId = z.string().uuid().safeParse(conversationId);
  if (!parsedConversationId.success) {
    return { success: false, error: copy(COPY.invalidPayload, language) };
  }

  const { data: conversation, error: conversationError } = await supabase
    .from("pocky_conversations")
    .select("id")
    .eq("id", parsedConversationId.data)
    .eq("user_id", user.id)
    .maybeSingle();
  if (conversationError || !conversation) {
    return { success: false, error: copy(COPY.storage, language) };
  }

  const rows = await listUnconsumedSteering(supabase, user.id, conversation.id, {
    limit: POCKY_STEERING_RESTORE_READ_MAX,
  });
  const { fresh, staleIds } = partitionPendingSteering(rows);
  if (staleIds.length > 0) {
    await deleteSteeringRows(supabase, user.id, staleIds);
  }
  return { success: true, items: fresh };
}

/**
 * Steering edit of an already delivered tray item. The update is a CAS on
 * `consumed_at IS NULL` (the query filter), so a row a round injected can
 * never be rewritten - it is history now. This message says exactly that
 * instead of a generic "record missing".
 */
const STEERING_ALREADY_DELIVERED = {
  id: "Pesan ini sudah dikirim ke Pocky, jadi tidak bisa diubah lagi.",
  en: "This message was already delivered to Pocky, so it can't be edited anymore.",
} as const;

/**
 * Edit the text of a tray item that is still waiting: only rows the caller
 * owns and no round has consumed yet can be rewritten (the consumed_at filter
 * lives in the query). Same 1.000-character cap as any message.
 */
export async function updatePockySteering(input: {
  id: string;
  content: string;
}): Promise<{ success: true } | { success: false; error: string }> {
  const language = await getServerLanguage();
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { success: false, error: copy(COPY.unauthorized, language) };

  const parsedId = z.string().uuid().safeParse(input?.id);
  const text = normalizeSteeringContent(input?.content);
  if (!parsedId.success || !text) {
    return { success: false, error: copy(COPY.empty, language) };
  }

  const outcome = await updateSteeringContent(supabase, user.id, parsedId.data, text);
  if (outcome === "missing") {
    // A round already injected it: the tray item is stale, not editable.
    return { success: false, error: copy(STEERING_ALREADY_DELIVERED, language) };
  }
  if (outcome === "error") {
    return { success: false, error: copy(COPY.storage, language) };
  }
  return { success: true };
}

/**
 * Drop a waiting tray item from the steering queue (explicit delete or
 * "send now"). Idempotent: a row a round already consumed is simply gone, which
 * is a success for the caller - it must never be injected twice.
 *
 * `deleted: false` means the row was already consumed (or is gone): the caller
 * must NOT resend its text. The stored message id is returned when available so
 * the client can reconcile the delivered bubble instead.
 */
export async function deletePockySteering(id: string): Promise<
  | { success: true; deleted: boolean; messageId?: string }
  | { success: false; error: string }
> {
  const language = await getServerLanguage();
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { success: false, error: copy(COPY.unauthorized, language) };

  const parsedId = z.string().uuid().safeParse(id);
  if (!parsedId.success) {
    return { success: false, error: copy(COPY.invalidPayload, language) };
  }

  const outcome = await deleteSteeringRow(supabase, user.id, parsedId.data);
  if (outcome.status === "error") {
    return { success: false, error: copy(COPY.storage, language) };
  }
  if (outcome.status === "deleted") return { success: true, deleted: true };
  return {
    success: true,
    deleted: false,
    ...(outcome.messageId ? { messageId: outcome.messageId } : {}),
  };
}

// ---------------------------------------------------------------------------
// Action confirmation (Fase C)
// ---------------------------------------------------------------------------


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
        "id, account_id, holding_id, ticker, currency, type, net_amount, buy_cost, realized_pnl, lots, shares, price_per_share, stamp_duty, skip_cash_impact, notes, trade_date, created_at",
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

    if (!trade.account_id) return { error: copy(COPY.entityMissing, language) };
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

    const skipCash = !!(trade as { skip_cash_impact?: boolean }).skip_cash_impact;
    const snapshot = skipCash ? null : buildStockTradeDeleteSnapshot({
      trade,
      holding: holding ?? null,
      account,
      feeTransaction: fee,
    });
    if (!skipCash && !snapshot) return { error: copy(COPY.notUndoable, language) };

    const result = await deleteStockTrade(trade.id);
    if ("error" in result && result.error) return { error: result.error };
    if (skipCash) return { success: true, redirectTo: "/investments" };
    return {
      success: true,
      redirectTo: "/investments",
      ...deletedEntity(kind, trade.id, "stock_trades", snapshot!),
    };
  }

  if (kind === "cryptoTradeDelete") {
    const { data: trade, error } = await supabase
      .from("crypto_trades")
      .select(
        "id, account_id, holding_id, symbol, type, currency, quantity, requested_amount, gross_amount, fee_amount, fee_currency, price_per_unit, cost_basis, realized_pnl, skip_cash_impact, notes, trade_date, created_at",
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

    if (!trade.account_id) return { error: copy(COPY.entityMissing, language) };
    const account = await loadTradeAccount(supabase, userId, trade.account_id);
    if (!account) return { error: copy(COPY.entityMissing, language) };
    const { data: holding, error: holdingError } = await supabase
      .from("crypto_holdings")
      .select(
        "id, account_id, symbol, name, quantity, cost_basis, average_buy_price, price_currency, notes, created_at, updated_at",
      )
      .eq("user_id", userId)
      .eq("account_id", trade.account_id ?? "")
      .ilike("symbol", trade.symbol)
      .maybeSingle();
    if (holdingError) {
      console.error("[pocky-chat] failed to load the crypto holding to restore", holdingError);
      return { error: copy(COPY.storage, language) };
    }
    const fee = await loadTradeFeeTransaction(supabase, userId, "crypto_trade_id", trade.id);
    if (fee === undefined) return { error: copy(COPY.notUndoable, language) };

    const skipCash = !!(trade as { skip_cash_impact?: boolean }).skip_cash_impact;
    const snapshot = skipCash ? null : buildCryptoTradeDeleteSnapshot({
      trade,
      holding: holding ?? null,
      account,
      feeTransaction: fee,
    });
    if (!skipCash && !snapshot) return { error: copy(COPY.notUndoable, language) };

    const result = await deleteCryptoTrade(trade.id);
    if ("error" in result && result.error) return { error: result.error };
    if (skipCash) return { success: true, redirectTo: "/investments" };
    return {
      success: true,
      redirectTo: "/investments",
      ...deletedEntity(kind, trade.id, "crypto_trades", snapshot!),
    };
  }

  const { data: trade, error } = await supabase
    .from("etf_trades")
    .select(
      "id, account_id, ticker, currency, type, quantity, price_per_unit, gross_amount, fee_amount, buy_cost, realized_pnl, skip_cash_impact, notes, trade_date, created_at",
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

  if (!trade.account_id) return { error: copy(COPY.entityMissing, language) };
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

  const skipCash = !!(trade as { skip_cash_impact?: boolean }).skip_cash_impact;
  const snapshot = skipCash ? null : buildEtfTradeDeleteSnapshot({
    trade,
    holding: holding ?? null,
    account,
    feeTransaction: fee,
  });
  if (!skipCash && !snapshot) return { error: copy(COPY.notUndoable, language) };

  const result = await deleteEtfTrade(trade.id);
  if ("error" in result && result.error) return { error: result.error };
  if (skipCash) return { success: true, redirectTo: "/investments" };
  return {
    success: true,
    redirectTo: "/investments",
    ...deletedEntity(kind, trade.id, "etf_trades", snapshot!),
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
    case "cryptoSwapDelete": {
      const parsed = entityDeleteCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const swapId = parsed.data.targetId;
      const { data: swap, error } = await (supabase as any)
        .from("crypto_swaps")
        .select("*")
        .eq("id", swapId)
        .eq("user_id", userId)
        .maybeSingle();
      if (error) {
        console.error("[pocky-chat] failed to load crypto swap to delete", error);
        return { error: copy(COPY.storage, language) };
      }
      if (!swap) return { error: copy(COPY.entityMissing, language) };
      const result = await deleteCryptoSwap(swapId);
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/investments",
        ...deletedEntity("cryptoSwapDelete", swapId, "crypto_swaps", {
          kind: "cryptoSwapDelete",
          accountId: swap.account_id,
          sourceSymbol: swap.source_symbol,
          destinationSymbol: swap.destination_symbol,
          sourceQuantity: Number(swap.source_quantity) || 0,
          destinationQuantity: Number(swap.destination_quantity) || 0,
          executionRate: Number(swap.execution_rate) || 0,
          quoteAmount: Number(swap.quote_amount) || 0,
          quoteCurrency: swap.quote_currency || "IDR",
          feeAssetKind: swap.fee_asset_kind || "none",
          feeAssetSymbol: swap.fee_asset_symbol ?? null,
          feeQuantity: Number(swap.fee_quantity) || 0,
          feeQuoteAmount: Number(swap.fee_quote_amount) || 0,
          feeCashAmount: Number(swap.fee_cash_amount) || 0,
          feeCurrency: swap.fee_currency ?? swap.quote_currency ?? "IDR",
          notes: swap.notes ?? null,
          tradeDate: String(swap.trade_date || "").slice(0, 10),
        }),
      };
    }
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
    case "cryptoSwap": {
      const parsed = cryptoSwapCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const p = parsed.data;
      const result = await recordCryptoSwap({
        accountId: p.accountId,
        sourceSymbol: p.sourceSymbol,
        destinationSymbol: p.destinationSymbol,
        sourceQuantity: p.sourceQuantity,
        destinationQuantity: p.destinationQuantity,
        executionRate: p.executionRate ?? (p.sourceQuantity > 0 ? p.destinationQuantity / p.sourceQuantity : 0),
        quoteAmount: p.quoteAmount,
        quoteCurrency: p.quoteCurrency ?? "IDR",
        feeAssetKind: p.feeAssetKind ?? "none",
        feeAssetSymbol: p.feeAssetSymbol ?? null,
        feeQuantity: p.feeQuantity ?? 0,
        feeQuoteAmount: p.feeQuoteAmount ?? 0,
        feeCashAmount: p.feeCashAmount ?? 0,
        feeCurrency: p.feeCurrency ?? (p.quoteCurrency ?? "IDR"),
        notes: p.notes ?? null,
        tradeDate: p.tradeDate,
      });
      if ("error" in result && result.error) return { error: result.error };
      const { data: swapRow } = await (supabase as any)
        .from("crypto_swaps")
        .select("id")
        .eq("user_id", userId)
        .eq("account_id", p.accountId)
        .eq("source_symbol", p.sourceSymbol.trim().toUpperCase())
        .eq("destination_symbol", p.destinationSymbol.trim().toUpperCase())
        .eq("source_quantity", p.sourceQuantity)
        .eq("destination_quantity", p.destinationQuantity)
        .eq("quote_amount", p.quoteAmount)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return {
        success: true,
        redirectTo: "/investments",
        ...createdEntity("cryptoSwap", swapRow?.id ?? null, "crypto_swaps"),
        ...(swapRow?.id ? {} : { undoUnavailable: true }),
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
    case "investmentAsset": {
      const parsed = investmentAssetCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      const skip = payload.skipCashImpact === true;
      if (!skip && !payload.accountId) {
        return { error: copy(COPY.invalidPayload, language) };
      }
      const result = await createInvestmentAssetAndBuy({
        ...payload,
        accountId: skip ? null : payload.accountId ?? null,
        skipCashImpact: skip,
        feeAmount: payload.feeAmount ?? 0,
        isAro: payload.isAro ?? false,
      });
      if (result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/investments",
        ...createdEntity(
          "investmentAsset",
          typeof result.assetId === "string" ? result.assetId : null,
          "investment_assets",
        ),
        ...(result.assetId ? {} : { undoUnavailable: true }),
      };
    }
    case "investmentAssetEvent": {
      const parsed = investmentAssetEventCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      const skip = payload.eventType === "revalue" ? true : payload.skipCashImpact === true;
      if (!skip && payload.eventType !== "revalue" && !payload.accountId) {
        return { error: copy(COPY.invalidPayload, language) };
      }
      const result = await addInvestmentAssetEvent({
        assetId: payload.assetId,
        eventType: payload.eventType,
        accountId: skip ? null : payload.accountId ?? null,
        skipCashImpact: skip,
        quantityDelta: payload.quantityDelta ?? 0,
        unitPrice: payload.unitPrice ?? 0,
        grossAmount: payload.grossAmount ?? 0,
        feeAmount: payload.feeAmount ?? 0,
        taxAmount: payload.taxAmount ?? 0,
        ...(payload.sellFraction !== undefined
          ? { sellFraction: payload.sellFraction }
          : {}),
        ...(payload.eventDate ? { eventDate: payload.eventDate } : {}),
        ...(payload.notes ? { notes: payload.notes } : {}),
      });
      if (result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/investments",
        ...createdEntity(
          "investmentAssetEvent",
          typeof result.eventId === "string" ? result.eventId : null,
          "investment_asset_events",
        ),
        ...(result.eventId ? {} : { undoUnavailable: true }),
      };
    }
    case "stockTradeUpdate": {
      const parsed = stockTradeUpdateCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      const { data: before } = await supabase
        .from("stock_trades")
        .select("*")
        .eq("id", payload.id)
        .eq("user_id", userId)
        .maybeSingle();
      if (!before) return { error: copy(COPY.entityMissing, language) };
      const skipCashImpact = Boolean((before as { skip_cash_impact?: boolean }).skip_cash_impact);
      const result = await updateStockTrade({
        id: payload.id,
        ticker: payload.ticker ?? String(before.ticker),
        ...(payload.lots !== undefined ? { lots: payload.lots } : {}),
        netAmount: payload.netAmount,
        ...(payload.tradeDate ? { tradeDate: payload.tradeDate } : {}),
        ...(payload.notes !== undefined ? { notes: payload.notes } : {}),
        skipCashImpact,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/investments",
        receipt: {
          kind: "stockTradeUpdate",
          entityId: payload.id,
          entityTable: "stock_trades",
          action: "update",
          snapshot: {
            kind: "stockTradeUpdate",
            id: before.id,
            accountId: before.account_id ?? null,
            ticker: String(before.ticker),
            lots: Number(before.lots) || 0,
            netAmount: Number(before.net_amount) || 0,
            tradeDate: String(before.trade_date || ""),
            notes: before.notes ?? null,
            skipCashImpact,
          } as Json,
        },
      };
    }
    case "cryptoTradeUpdate": {
      const parsed = cryptoTradeUpdateCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      const { data: before } = await supabase
        .from("crypto_trades")
        .select("*")
        .eq("id", payload.id)
        .eq("user_id", userId)
        .maybeSingle();
      if (!before) return { error: copy(COPY.entityMissing, language) };
      const skipCashImpact = Boolean((before as { skip_cash_impact?: boolean }).skip_cash_impact);
      const feeAmount =
        payload.feeAmount !== undefined ? payload.feeAmount : Number(before.fee_amount) || 0;
      const result = await updateCryptoTrade({
        id: payload.id,
        quantity: payload.quantity,
        grossAmount: payload.grossAmount,
        requestedAmount: payload.grossAmount,
        feeAmount,
        pricePerUnit: payload.pricePerUnit,
        ...(payload.tradeDate ? { tradeDate: payload.tradeDate } : {}),
        ...(payload.notes !== undefined ? { notes: payload.notes } : {}),
        skipCashImpact,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/investments",
        receipt: {
          kind: "cryptoTradeUpdate",
          entityId: payload.id,
          entityTable: "crypto_trades",
          action: "update",
          snapshot: {
            kind: "cryptoTradeUpdate",
            id: before.id,
            accountId: before.account_id ?? null,
            quantity: Number(before.quantity) || 0,
            grossAmount: Number(before.gross_amount) || 0,
            requestedAmount: Number(before.requested_amount ?? before.gross_amount) || 0,
            feeAmount: Number(before.fee_amount) || 0,
            pricePerUnit: Number(before.price_per_unit) || 0,
            tradeDate: String(before.trade_date || ""),
            notes: before.notes ?? null,
            skipCashImpact,
          } as Json,
        },
      };
    }
    case "cryptoSwapUpdate": {
      const parsed = cryptoSwapUpdateCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const p = parsed.data;
      const { data: before } = await (supabase as any)
        .from("crypto_swaps")
        .select("id, account_id")
        .eq("id", p.id)
        .eq("user_id", userId)
        .maybeSingle();
      if (!before) return { error: copy(COPY.entityMissing, language) };
      const result = await updateCryptoSwap({
        id: p.id,
        accountId: p.accountId ?? before.account_id,
        sourceSymbol: p.sourceSymbol,
        destinationSymbol: p.destinationSymbol,
        sourceQuantity: p.sourceQuantity,
        destinationQuantity: p.destinationQuantity,
        executionRate: p.executionRate ?? (p.sourceQuantity > 0 ? p.destinationQuantity / p.sourceQuantity : 0),
        quoteAmount: p.quoteAmount,
        quoteCurrency: p.quoteCurrency ?? "IDR",
        feeAssetKind: p.feeAssetKind ?? "none",
        feeAssetSymbol: p.feeAssetSymbol ?? null,
        feeQuantity: p.feeQuantity ?? 0,
        feeQuoteAmount: p.feeQuoteAmount ?? 0,
        feeCashAmount: p.feeCashAmount ?? 0,
        feeCurrency: p.feeCurrency ?? (p.quoteCurrency ?? "IDR"),
        notes: p.notes ?? null,
        tradeDate: p.tradeDate,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/investments",
        undoUnavailable: true,
      };
    }
    case "etfTradeUpdate": {
      const parsed = etfTradeUpdateCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      const { data: before } = await supabase
        .from("etf_trades")
        .select("*")
        .eq("id", payload.id)
        .eq("user_id", userId)
        .maybeSingle();
      if (!before) return { error: copy(COPY.entityMissing, language) };
      const skipCashImpact = Boolean((before as { skip_cash_impact?: boolean }).skip_cash_impact);
      const feeAmount =
        payload.feeAmount !== undefined ? payload.feeAmount : Number(before.fee_amount) || 0;
      const result = await updateEtfTrade({
        id: payload.id,
        quantity: payload.quantity,
        pricePerUnit: payload.pricePerUnit,
        feeAmount,
        ...(payload.tradeDate ? { tradeDate: payload.tradeDate } : {}),
        ...(payload.notes !== undefined ? { notes: payload.notes } : {}),
        skipCashImpact,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/investments",
        receipt: {
          kind: "etfTradeUpdate",
          entityId: payload.id,
          entityTable: "etf_trades",
          action: "update",
          snapshot: {
            kind: "etfTradeUpdate",
            id: before.id,
            accountId: before.account_id ?? null,
            quantity: Number(before.quantity) || 0,
            pricePerUnit: Number(before.price_per_unit) || 0,
            feeAmount: Number(before.fee_amount) || 0,
            tradeDate: String(before.trade_date || ""),
            notes: before.notes ?? null,
            skipCashImpact,
          } as Json,
        },
      };
    }
    case "depositRollover": {
      const parsed = depositRolloverCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: before } = await (supabase.from("investment_assets") as any)
        .select("id, asset_class, start_date, maturity_date, interest_rate, tax_rate, status")
        .eq("id", payload.assetId)
        .eq("user_id", userId)
        .maybeSingle();
      if (!before) return { error: copy(COPY.entityMissing, language) };
      if (before.asset_class !== "deposit") {
        return { error: copy(COPY.invalidPayload, language) };
      }
      const result = await addInvestmentAssetEvent({
        assetId: payload.assetId,
        eventType: "rollover",
        accountId: null,
        skipCashImpact: true,
        quantityDelta: 0,
        unitPrice: 0,
        grossAmount: payload.grossAmount ?? 0,
        feeAmount: 0,
        taxAmount: payload.taxAmount ?? 0,
        capitalizeInterest: payload.capitalizeInterest === true,
        newStartDate: payload.newStartDate,
        newMaturityDate: payload.newMaturityDate,
        ...(payload.newInterestRate !== undefined ? { newInterestRate: payload.newInterestRate } : {}),
        ...(payload.newTaxRate !== undefined ? { newTaxRate: payload.newTaxRate } : {}),
        eventDate: payload.eventDate ?? payload.newStartDate,
        ...(payload.notes !== undefined ? { notes: payload.notes } : {}),
      });
      if (result.error) return { error: result.error };
      if (!result.eventId) {
        return {
          success: true,
          redirectTo: "/investments",
          undoUnavailable: true,
        };
      }
      return {
        success: true,
        redirectTo: "/investments",
        receipt: {
          kind: "depositRollover",
          entityId: payload.assetId,
          entityTable: "investment_assets",
          action: "update",
          snapshot: {
            kind: "depositRollover",
            eventId: result.eventId,
            assetId: payload.assetId,
            prevStartDate: before.start_date ?? null,
            prevMaturityDate: before.maturity_date ?? null,
            prevInterestRate:
              before.interest_rate !== null && before.interest_rate !== undefined
                ? Number(before.interest_rate)
                : null,
            prevTaxRate:
              before.tax_rate !== null && before.tax_rate !== undefined
                ? Number(before.tax_rate)
                : null,
            prevStatus: before.status ?? null,
          } as Json,
        },
      };
    }
    case "investmentAssetEventUpdate": {
      const parsed = investmentAssetEventUpdateCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: before } = await (supabase.from("investment_asset_events") as any)
        .select("*")
        .eq("id", payload.id)
        .eq("user_id", userId)
        .maybeSingle();
      if (!before) return { error: copy(COPY.invalidPayload, language) };
      const result = await updateInvestmentAssetEvent({
        id: payload.id,
        ...(payload.quantityDelta !== undefined ? { quantityDelta: payload.quantityDelta } : {}),
        ...(payload.unitPrice !== undefined ? { unitPrice: payload.unitPrice } : {}),
        grossAmount: payload.grossAmount,
        feeAmount: payload.feeAmount ?? 0,
        taxAmount: payload.taxAmount ?? 0,
        ...(payload.accountId !== undefined ? { accountId: payload.accountId } : {}),
        ...(payload.skipCashImpact !== undefined ? { skipCashImpact: payload.skipCashImpact } : {}),
        ...(payload.eventDate ? { eventDate: payload.eventDate } : {}),
        ...(payload.notes !== undefined ? { notes: payload.notes } : {}),
      });
      if (result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/investments",
        receipt: {
          kind: "investmentAssetEventUpdate",
          entityId: payload.id,
          entityTable: "investment_asset_events",
          action: "update",
          snapshot: {
            kind: "investmentAssetEventUpdate",
            id: before.id,
            quantityDelta: Number(before.quantity_delta) || 0,
            unitPrice: Number(before.unit_price) || 0,
            grossAmount: Number(before.gross_amount) || 0,
            feeAmount: Number(before.fee_amount) || 0,
            taxAmount: Number(before.tax_amount) || 0,
            accountId: before.account_id ?? null,
            skipCashImpact: Boolean(before.skip_cash_impact),
            eventDate: String(before.event_date || ""),
            notes: before.notes ?? null,
          } as Json,
        },
      };
    }
    case "investmentAssetEventDelete": {
      const parsed = entityDeleteCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const targetId = parsed.data.targetId;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: before } = await (supabase.from("investment_asset_events") as any)
        .select("*")
        .eq("id", targetId)
        .eq("user_id", userId)
        .maybeSingle();
      if (!before) return { error: copy(COPY.invalidPayload, language) };
      const result = await deleteInvestmentAssetEvent(targetId);
      if (result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/investments",
        receipt: {
          kind: "investmentAssetEventDelete",
          entityId: targetId,
          entityTable: "investment_asset_events",
          action: "delete",
          snapshot: {
            kind: "investmentAssetEventDelete",
            assetId: before.asset_id,
            eventType: before.event_type,
            accountId: before.account_id ?? null,
            skipCashImpact: Boolean(before.skip_cash_impact),
            quantityDelta: Number(before.quantity_delta) || 0,
            unitPrice: Number(before.unit_price) || 0,
            grossAmount: Number(before.gross_amount) || 0,
            feeAmount: Number(before.fee_amount) || 0,
            taxAmount: Number(before.tax_amount) || 0,
            eventDate: String(before.event_date || ""),
            notes: before.notes ?? null,
          } as Json,
        },
      };
    }
    case "legacyInvestmentIncome": {
      const parsed = legacyInvestmentIncomeCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const payload = parsed.data;
      const result = await createLegacyInvestmentIncome({
        assetKind: payload.assetKind,
        symbol: payload.symbol,
        amount: payload.amount,
        feeAmount: payload.feeAmount ?? 0,
        currency: payload.currency,
        accountId: payload.skipCashImpact ? null : payload.accountId ?? null,
        skipCashImpact: payload.skipCashImpact === true,
        ...(payload.incomeDate ? { incomeDate: payload.incomeDate } : {}),
        ...(payload.notes !== undefined ? { notes: payload.notes } : {}),
      });
      if ("error" in result && result.error) return { error: result.error };
      const id = "id" in result && typeof result.id === "string" ? result.id : null;
      return {
        success: true,
        redirectTo: "/investments",
        ...createdEntity("legacyInvestmentIncome", id, "legacy_investment_incomes"),
        ...(id ? {} : { undoUnavailable: true }),
      };
    }
    case "legacyInvestmentIncomeDelete": {
      const parsed = entityDeleteCardPayloadSchema.safeParse(card.payload);
      if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };
      const targetId = parsed.data.targetId;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: before } = await (supabase.from("legacy_investment_incomes") as any)
        .select("*")
        .eq("id", targetId)
        .eq("user_id", userId)
        .maybeSingle();
      if (!before) return { error: copy(COPY.invalidPayload, language) };
      const result = await deleteLegacyInvestmentIncome(targetId);
      if ("error" in result && result.error) return { error: result.error };
      return {
        success: true,
        redirectTo: "/investments",
        receipt: {
          kind: "legacyInvestmentIncomeDelete",
          entityId: targetId,
          entityTable: "legacy_investment_incomes",
          action: "delete",
          snapshot: {
            kind: "legacyInvestmentIncomeDelete",
            assetKind: before.asset_kind,
            symbol: before.symbol,
            amount: Number(before.amount) || 0,
            feeAmount: Number(before.fee_amount) || 0,
            currency: before.currency,
            accountId: before.account_id ?? null,
            skipCashImpact: !before.transaction_id,
            incomeDate: String(before.income_date || ""),
            notes: before.notes ?? null,
          } as Json,
        },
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
  // The draft is done: advance (or clear) the conversation's resume
  // checkpoint. Best-effort - it never fails the action that already ran.
  await recordPockyCheckpointEvent(supabase, userId, claim.messageId, "confirmed");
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
  if (data) {
    // The task is abandoned: drop its resume checkpoint (best-effort).
    await recordPockyCheckpointEvent(supabase, user.id, parsed.data, "cancelled");
    return { success: true };
  }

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
 * Undo one confirmed Pocky action (the card's Undo button). The restore core
 * lives in src/lib/pocky/undo.ts so the chat orchestrator can run the same
 * undo from a chat message; this action only resolves auth and language.
 */
export async function undoPockyAction(
  receiptId: string,
): Promise<{ success?: boolean; error?: string }> {
  const language = await getServerLanguage();
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { error: copy(COPY.unauthorized, language) };
  return undoPockyActionWithClient(supabase, user.id, receiptId, language);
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

/**
 * Revokes the Pocky AI consent for the signed-in user. Idempotent.
 * The chat UI already gates on consent client-side; revoking means the next
 * chat open will ask again.
 */
export async function revokePockyConsent(): Promise<{
  success?: boolean;
  error?: string;
}> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { error: "Unauthorized" };

  const { error } = await supabase
    .from("user_settings")
    .update({ pocky_consent_at: null, updated_at: new Date().toISOString() })
    .eq("user_id", user.id);

  if (error) {
    console.error("[pocky-chat] failed to revoke the AI consent", error);
    return { error: "Failed to revoke the AI consent" };
  }
  return { success: true };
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
