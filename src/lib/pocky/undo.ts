/**
 * Server-side undo core for executed Pocky actions (migration 070).
 *
 * Plain server lib (no "use server"): the `undoPockyAction` server action and
 * the chat orchestrator both call it, so orchestrate.ts never has to import
 * the actions file (which imports the orchestrator).
 *
 * Every read and write goes through the caller's RLS client with an explicit
 * user id, and the receipt id always comes from a stored row the user owns -
 * never from the client.
 */

import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { runWithPockyAuditSource } from "@/lib/pocky/audit-source";
import { COPY, copy } from "@/lib/pocky/copy";
import type { PockyLanguage } from "@/lib/pocky/ai/deterministic";
import {
  GOAL_DELETE_SNAPSHOT_MAX_DEPOSITS,
  isEntityDeleteSnapshot,
  planGoalDepositRestore,
  readAccountDeleteSnapshot,
  readCategoryDeleteSnapshot,
  readDebtDeleteSnapshot,
  readDebtPaymentDeleteSnapshot,
  readEntitySnapshot,
  readGoalDeleteSnapshot,
  readGoalDepositDeleteSnapshot,
  readTradeDeleteSnapshot,
  type GoalDeleteDepositEntry,
  type GoalDeleteSnapshot,
  type GoalDepositDeleteSnapshot,
  type TransactionDeleteSnapshot,
} from "@/lib/pocky/ai/entity-snapshots";
import {
  readTransactionSnapshot,
  type TransactionSnapshot,
} from "@/lib/pocky/ai/transaction-update";
import { normalizeCurrencyCodeStrict } from "@/lib/constants/currencies";
import { createAccount, deleteAccount, setDefaultAccount, updateAccount } from "@/actions/accounts";
import { deleteBudget, setBudget } from "@/actions/budgets";
import { createCategory, deleteCategory, updateCategory } from "@/actions/categories";
import { createTransaction, deleteTransaction, updateTransaction } from "@/actions/transactions";
import { createDbPinnedTemplate, deleteDbPinnedTemplate } from "@/actions/pinned";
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
import { deleteDebt, deleteDebtPayment, updateDebt } from "@/actions/debts";
import { createTransfer, deleteTransfer } from "@/actions/transfers";
import { createInvestmentCashTransfer, deleteCryptoTrade, deleteCryptoSwap, recordCryptoSwap, updateCryptoTrade } from "@/actions/crypto";
import { deleteEtfTrade, updateEtfTrade } from "@/actions/etf";
import {
  deleteStockTrade,
  updateStockTrade,
  createLegacyInvestmentIncome,
  deleteLegacyInvestmentIncome,
} from "@/actions/investments";
import {
  addInvestmentAssetEvent,
  deleteInvestmentAsset,
  deleteInvestmentAssetEvent,
  updateInvestmentAssetEvent,
} from "@/actions/investment-assets";
import { createTagRule, deleteTagRule, setTagRuleActive } from "@/actions/tag-rules";
import { restoreTransactionTags } from "@/actions/tag-manager";
import { sanitizeStoredActionCard } from "@/lib/pocky/ai/types";
import { selectUndoReceipt, type UndoReceiptCandidate } from "@/lib/pocky/ai/undo-intent";
import {
  UNDO_PRE_WRITE_COPY_KEYS,
  undoFailureKeepsClaim,
} from "@/lib/pocky/undo-claim.ts";
import type { TransactionItem } from "@/lib/utils/transaction-items";
import type { CurrencyCode, Database, Json } from "@/types/database";

type PockySupabase = SupabaseClient<Database>;

/** Reads `data.id` out of a domain action result (error unions included). */
export function resultEntityId(result: unknown): string | null {
  if (!result || typeof result !== "object" || !("data" in result)) return null;
  const data = (result as { data?: unknown }).data;
  if (!data || typeof data !== "object" || !("id" in data)) return null;
  const id = (data as { id?: unknown }).id;
  return typeof id === "string" && id ? id : null;
}

/** One receipt row including the migration 073 columns. */
export interface ActionReceiptRow {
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
export function actionReceipts(supabase: PockySupabase) {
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
export interface ReceiptUpdateBuilder extends PromiseLike<{ error: { message?: string } | null }> {
  eq: (column: string, value: string) => ReceiptUpdateBuilder;
  is: (column: string, value: null) => ReceiptUpdateBuilder;
  select: (columns: string) => {
    maybeSingle: () => Promise<{
      data: ActionReceiptRow | null;
      error: { message?: string } | null;
    }>;
  };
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
 * same action. When the restore fails the claim is only cleared again when a
 * retry is provably harmless (see undo-claim.ts): a pre-write error, or a
 * restore path that persists its progress. Otherwise the claim stays and the
 * user is told the restore may have partially run; when it succeeds the final
 * mark is re-asserted and a lost mark is reported instead of a false success.
 */
export async function undoPockyActionWithClient(
  supabase: PockySupabase,
  userId: string,
  receiptId: string,
  language: PockyLanguage,
): Promise<{ success?: boolean; error?: string }> {
  const parsed = z.string().uuid().safeParse(receiptId);
  if (!parsed.success) return { error: copy(COPY.invalidPayload, language) };

  // Claim: only one caller can flip undone_at from NULL.
  const claimedAt = new Date().toISOString();
  const { data: receipt, error } = await actionReceipts(supabase)
    .update({ undone_at: claimedAt })
    .eq("id", parsed.data)
    .eq("user_id", userId)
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
      .eq("user_id", userId)
      .maybeSingle();
    return { error: copy(existing ? COPY.undoBusy : COPY.receiptMissing, language) };
  }
  // The exact stored value is the claim token: only this caller can clear it.
  const claimToken = receipt.undone_at ?? claimedAt;

  const clearClaim = async () => {
    const { error: clearError } = await actionReceipts(supabase)
      .update({ undone_at: null })
      .eq("id", parsed.data)
      .eq("user_id", userId)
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
  const snapshotModule = readEntitySnapshot(snapshot)?.module ?? null;
  // Localized texts of the errors that prove the restore stopped before its
  // first write. Everything else may have written.
  const preWriteErrors = UNDO_PRE_WRITE_COPY_KEYS.map((key) => copy(COPY[key], language));
  const keepsClaim = (message: string | undefined) =>
    undoFailureKeepsClaim({ action, snapshotModule, error: message, preWriteErrors });

  // Same attribution as the forward action; the receipt has no message id in
  // scope here, so only the source marker is stamped.
  let undo: { error?: string };
  try {
    undo = await runWithPockyAuditSource({}, () =>
      action === "update"
        ? restoreUpdatedEntity(supabase, userId, snapshot, language)
        : action === "delete"
          ? restoreDeletedEntity(supabase, userId, parsed.data, snapshot, language)
          : deleteCreatedEntity(supabase, receipt.kind, entityId, language),
    );
  } catch (error) {
    // A throw is never proof that nothing was written. Clear the claim only
    // when a retry is harmless for this restore path; otherwise keep it so a
    // retry can never duplicate a row or a balance move.
    console.error("[pocky-chat] undo threw", error);
    const retryError = copy(COPY.restoreRetry, language);
    if (keepsClaim(retryError)) return { error: copy(COPY.actionUncertain, language) };
    await clearClaim();
    return { error: retryError };
  }
  if (undo.error) {
    if (keepsClaim(undo.error)) {
      console.error("[pocky-chat] undo failed after it may have written", undo.error);
      return { error: copy(COPY.actionUncertain, language) };
    }
    await clearClaim();
    return { error: undo.error };
  }

  // Re-assert the mark: success is only reported when this final CAS row is
  // still ours (someone clearing it meanwhile means the state changed).
  const { data: finalMark, error: markError } = await actionReceipts(supabase)
    .update({ undone_at: new Date().toISOString() })
    .eq("id", parsed.data)
    .eq("user_id", userId)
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
  supabase: PockySupabase,
  userId: string,
  snapshotValue: unknown,
  language: PockyLanguage,
): Promise<{ error?: string }> {
  if (snapshotValue && typeof snapshotValue === "object") {
    const customKind = (snapshotValue as { kind?: unknown }).kind;
    if (customKind === "stockTradeUpdate") {
      const snap = snapshotValue as {
        id?: string;
        accountId?: string | null;
        ticker?: string;
        lots?: number;
        netAmount?: number;
        tradeDate?: string;
        notes?: string | null;
        skipCashImpact?: boolean;
      };
      if (!snap.id || !snap.ticker || !(snap.netAmount && snap.netAmount > 0)) {
        return { error: copy(COPY.notUndoable, language) };
      }
      const result = await updateStockTrade({
        id: snap.id,
        ...(snap.accountId ? { accountId: snap.accountId } : {}),
        ticker: snap.ticker,
        ...(snap.lots && snap.lots > 0 ? { lots: snap.lots } : {}),
        netAmount: snap.netAmount,
        ...(snap.tradeDate ? { tradeDate: snap.tradeDate } : {}),
        notes: snap.notes ?? null,
        skipCashImpact: Boolean(snap.skipCashImpact),
      });
      if ("error" in result && result.error) return { error: result.error };
      return {};
    }
    if (customKind === "cryptoTradeUpdate") {
      const snap = snapshotValue as {
        id?: string;
        accountId?: string | null;
        quantity?: number;
        grossAmount?: number;
        requestedAmount?: number;
        feeAmount?: number;
        pricePerUnit?: number;
        tradeDate?: string;
        notes?: string | null;
        skipCashImpact?: boolean;
      };
      if (
        !snap.id ||
        !(snap.quantity && snap.quantity > 0) ||
        !(snap.grossAmount && snap.grossAmount > 0) ||
        !(snap.pricePerUnit && snap.pricePerUnit > 0)
      ) {
        return { error: copy(COPY.notUndoable, language) };
      }
      const result = await updateCryptoTrade({
        id: snap.id,
        ...(snap.accountId ? { accountId: snap.accountId } : {}),
        quantity: snap.quantity,
        grossAmount: snap.grossAmount,
        requestedAmount: snap.requestedAmount ?? snap.grossAmount,
        feeAmount: snap.feeAmount ?? 0,
        pricePerUnit: snap.pricePerUnit,
        ...(snap.tradeDate ? { tradeDate: snap.tradeDate } : {}),
        notes: snap.notes ?? null,
        skipCashImpact: Boolean(snap.skipCashImpact),
      });
      if ("error" in result && result.error) return { error: result.error };
      return {};
    }
    if (customKind === "etfTradeUpdate") {
      const snap = snapshotValue as {
        id?: string;
        accountId?: string | null;
        quantity?: number;
        pricePerUnit?: number;
        feeAmount?: number;
        tradeDate?: string;
        notes?: string | null;
        skipCashImpact?: boolean;
      };
      if (
        !snap.id ||
        !(snap.quantity && snap.quantity > 0) ||
        !(snap.pricePerUnit && snap.pricePerUnit > 0)
      ) {
        return { error: copy(COPY.notUndoable, language) };
      }
      const result = await updateEtfTrade({
        id: snap.id,
        ...(snap.accountId ? { accountId: snap.accountId } : {}),
        quantity: snap.quantity,
        pricePerUnit: snap.pricePerUnit,
        feeAmount: snap.feeAmount ?? 0,
        ...(snap.tradeDate ? { tradeDate: snap.tradeDate } : {}),
        notes: snap.notes ?? null,
        skipCashImpact: Boolean(snap.skipCashImpact),
      });
      if ("error" in result && result.error) return { error: result.error };
      return {};
    }
    if (customKind === "depositRollover") {
      const snap = snapshotValue as {
        eventId?: string;
        assetId?: string;
        prevStartDate?: string | null;
        prevMaturityDate?: string | null;
        prevInterestRate?: number | null;
        prevTaxRate?: number | null;
        prevStatus?: string | null;
      };
      if (!snap.eventId || !snap.assetId) {
        return { error: copy(COPY.notUndoable, language) };
      }
      const del = await deleteInvestmentAssetEvent(snap.eventId);
      if (del.error) return { error: del.error };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: restoreErr } = await (supabase.from("investment_assets") as any)
        .update({
          start_date: snap.prevStartDate ?? null,
          maturity_date: snap.prevMaturityDate ?? null,
          interest_rate: snap.prevInterestRate ?? null,
          tax_rate: snap.prevTaxRate ?? null,
          ...(snap.prevStatus ? { status: snap.prevStatus } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq("id", snap.assetId)
        .eq("user_id", userId);
      if (restoreErr) return { error: restoreErr.message };
      return {};
    }
  }
  if (
    snapshotValue &&
    typeof snapshotValue === "object" &&
    (snapshotValue as { kind?: unknown }).kind === "investmentAssetEventUpdate"
  ) {
    const snap = snapshotValue as {
      id?: string;
      quantityDelta?: number;
      unitPrice?: number;
      grossAmount?: number;
      feeAmount?: number;
      taxAmount?: number;
      accountId?: string | null;
      skipCashImpact?: boolean;
      eventDate?: string;
      notes?: string | null;
    };
    if (!snap.id) return { error: copy(COPY.notUndoable, language) };
    const result = await updateInvestmentAssetEvent({
      id: snap.id,
      quantityDelta: snap.quantityDelta,
      unitPrice: snap.unitPrice,
      grossAmount: snap.grossAmount ?? 0,
      feeAmount: snap.feeAmount ?? 0,
      taxAmount: snap.taxAmount ?? 0,
      accountId: snap.accountId ?? null,
      skipCashImpact: Boolean(snap.skipCashImpact),
      ...(snap.eventDate ? { eventDate: snap.eventDate } : {}),
      notes: snap.notes ?? null,
    });
    if (result.error) return { error: result.error };
    return {};
  }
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
  if (snapshotValue && typeof snapshotValue === "object") {
    const customKind = (snapshotValue as { kind?: unknown }).kind;
    if (customKind === "investmentAssetEventDelete") {
      const snap = snapshotValue as {
        assetId?: string;
        eventType?: "buy" | "sell" | "income" | "revalue";
        accountId?: string | null;
        skipCashImpact?: boolean;
        quantityDelta?: number;
        unitPrice?: number;
        grossAmount?: number;
        feeAmount?: number;
        taxAmount?: number;
        eventDate?: string;
        notes?: string | null;
      };
      if (!snap.assetId || !snap.eventType) return { error: copy(COPY.notUndoable, language) };
      const result = await addInvestmentAssetEvent({
        assetId: snap.assetId,
        eventType: snap.eventType,
        accountId: snap.skipCashImpact ? null : snap.accountId ?? null,
        skipCashImpact: Boolean(snap.skipCashImpact),
        quantityDelta: snap.quantityDelta ?? 0,
        unitPrice: snap.unitPrice ?? 0,
        grossAmount: snap.grossAmount ?? 0,
        feeAmount: snap.feeAmount ?? 0,
        taxAmount: snap.taxAmount ?? 0,
        ...(snap.eventDate ? { eventDate: snap.eventDate } : {}),
        notes: snap.notes ?? null,
      });
      if (result.error) return { error: result.error };
      return {};
    }
    if (customKind === "legacyInvestmentIncomeDelete") {
      const snap = snapshotValue as {
        assetKind?: "stock" | "crypto" | "etf";
        symbol?: string;
        amount?: number;
        feeAmount?: number;
        currency?: string;
        accountId?: string | null;
        skipCashImpact?: boolean;
        incomeDate?: string;
        notes?: string | null;
      };
      if (!snap.assetKind || !snap.symbol || !(snap.amount && snap.amount > 0) || !snap.currency) {
        return { error: copy(COPY.notUndoable, language) };
      }
      const result = await createLegacyInvestmentIncome({
        assetKind: snap.assetKind,
        symbol: snap.symbol,
        amount: snap.amount,
        feeAmount: snap.feeAmount ?? 0,
        currency: snap.currency,
        accountId: snap.skipCashImpact ? null : snap.accountId ?? null,
        skipCashImpact: Boolean(snap.skipCashImpact),
        ...(snap.incomeDate ? { incomeDate: snap.incomeDate } : {}),
        notes: snap.notes ?? null,
      });
      if ("error" in result && result.error) return { error: result.error };
      return {};
    }
  }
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
    case "cryptoSwapDelete" as any: {
      const snapshot = snapshotValue as any;
      if (!snapshot || snapshot.kind !== "cryptoSwapDelete") return { error: copy(COPY.notUndoable, language) };
      const result = await recordCryptoSwap({
        accountId: snapshot.accountId,
        sourceSymbol: snapshot.sourceSymbol,
        destinationSymbol: snapshot.destinationSymbol,
        sourceQuantity: snapshot.sourceQuantity,
        destinationQuantity: snapshot.destinationQuantity,
        executionRate: snapshot.executionRate,
        quoteAmount: snapshot.quoteAmount,
        quoteCurrency: snapshot.quoteCurrency,
        feeAssetKind: snapshot.feeAssetKind ?? "none",
        feeAssetSymbol: snapshot.feeAssetSymbol ?? null,
        feeQuantity: snapshot.feeQuantity ?? 0,
        feeQuoteAmount: snapshot.feeQuoteAmount ?? 0,
        feeCashAmount: snapshot.feeCashAmount ?? 0,
        feeCurrency: snapshot.feeCurrency ?? snapshot.quoteCurrency,
        notes: snapshot.notes ?? null,
        tradeDate: snapshot.tradeDate,
      });
      if ("error" in result && result.error) return { error: result.error };
      const restoredId = resultEntityId(result);
      if (restoredId) {
        await (supabase as any)
          .from("pocky_action_receipts")
          .update({ entity_id: restoredId })
          .eq("id", receiptId)
          .eq("user_id", userId);
      }
      return {};
    }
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
    case "cryptoSwap":
      return deleteCryptoSwap(entityId);
    case "etfTrade":
      return deleteEtfTrade(entityId);
    case "investmentAsset":
      return deleteInvestmentAsset(entityId);
    case "investmentAssetEvent":
      return deleteInvestmentAssetEvent(entityId);
    case "legacyInvestmentIncome":
      return deleteLegacyInvestmentIncome(entityId);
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
// Chat undo: which receipt does "batalkan aksi tadi" target?
// ---------------------------------------------------------------------------

/** Receipt resolved for one chat undo message. */
export interface UndoReceiptTarget {
  receiptId: string;
  messageId: string;
  kind: string;
  /** Card title stored with the message, for the success reply. */
  title: string | null;
}

/** Card title out of a message's stored tool_calls, whitelisted. */
function storedActionTitle(toolCalls: Json | null): string | null {
  if (!toolCalls || typeof toolCalls !== "object" || Array.isArray(toolCalls)) return null;
  const card = sanitizeStoredActionCard((toolCalls as Record<string, unknown>).actionCard);
  const title = card?.title.trim();
  return title ? title : null;
}

/**
 * Resolves the receipt a chat undo should revert, or null when there is none.
 *
 * Security: the message and receipt lookups are scoped to the caller's user id
 * (and the replied message to this conversation), through the caller's RLS
 * client. The client only sends a replied MESSAGE id - never a receipt id -
 * and a message outside this conversation resolves to nothing.
 *
 * Rules:
 * - With `replyToMessageId`: that message (in this conversation, owned by this
 *   user) and its newest un-undone receipt.
 * - Without: the newest un-undone receipt among this conversation's messages
 *   (bounded to the latest 200 messages, like the history loader).
 */
export async function findUndoReceiptTarget(args: {
  supabase: PockySupabase;
  userId: string;
  conversationId: string;
  replyToMessageId?: string;
}): Promise<UndoReceiptTarget | null> {
  const { supabase, userId, conversationId } = args;
  const replied = z.string().uuid().safeParse(args.replyToMessageId);
  if (args.replyToMessageId && !replied.success) return null;

  if (replied.success) {
    const { data: message, error } = await supabase
      .from("pocky_messages")
      .select("id, tool_calls")
      .eq("id", replied.data)
      .eq("conversation_id", conversationId)
      .eq("user_id", userId)
      .maybeSingle();
    if (error || !message) return null;

    const { data: receipt, error: receiptError } = await supabase
      .from("pocky_action_receipts")
      .select("id, message_id, kind")
      .eq("message_id", message.id)
      .eq("user_id", userId)
      .is("undone_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (receiptError || !receipt) return null;
    return {
      receiptId: receipt.id,
      messageId: receipt.message_id,
      kind: receipt.kind,
      title: storedActionTitle(message.tool_calls),
    };
  }

  const { data: messageRows, error: messagesError } = await supabase
    .from("pocky_messages")
    .select("id, tool_calls")
    .eq("conversation_id", conversationId)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(200);
  if (messagesError) {
    console.error("[pocky-chat] failed to load messages for the chat undo", messagesError);
    return null;
  }
  const rows = messageRows ?? [];
  if (rows.length === 0) return null;

  const titles = new Map(rows.map((row) => [row.id, storedActionTitle(row.tool_calls)]));
  const { data: receiptRows, error: receiptError } = await supabase
    .from("pocky_action_receipts")
    .select("id, message_id, kind, undone_at, created_at")
    .eq("user_id", userId)
    .in("message_id", [...titles.keys()])
    .order("created_at", { ascending: false });
  if (receiptError) {
    console.error("[pocky-chat] failed to load receipts for the chat undo", receiptError);
    return null;
  }

  const candidates: UndoReceiptCandidate[] = (receiptRows ?? []).map((row) => ({
    id: row.id,
    messageId: row.message_id,
    kind: row.kind,
    createdAt: row.created_at,
    undoneAt: row.undone_at,
  }));
  const target = selectUndoReceipt(candidates);
  if (!target) return null;
  return {
    receiptId: target.id,
    messageId: target.messageId,
    kind: target.kind,
    title: titles.get(target.messageId) ?? null,
  };
}
