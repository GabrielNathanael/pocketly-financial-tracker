"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  mapId,
  orderCategoriesByDepth,
  reconcileCategoryIds,
  rewriteEmbeddedIds,
  validateBackupShape,
  type BackupRow,
} from "@/lib/import/backup-mapping";
import { getServerLanguage } from "@/lib/i18n/server-language";

/**
 * JSON backup import (restore).
 *
 * v1 policy: restore into an EMPTY account only (fresh signup / new
 * workspace). Balances are reconciled at the end to the exported values, so
 * a partial backup cannot silently corrupt a live ledger.
 *
 * Balance mechanics relied on: account INSERT resets current_balance to
 * initial_balance; transaction INSERT auto-creates one default split leg and
 * moves balances per leg (056); transfer INSERT moves balances. The importer
 * therefore inserts parents raw, then rewrites/extends their legs, and
 * finally reconciles `accounts.current_balance` and
 * `debts.remaining_amount` to the exported snapshot.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

const EMBED_KEYS = new Set([
  "account",
  "category",
  "payments",
  "deposits",
  "installments",
  "allocations",
  "from_account",
  "to_account",
  "transaction",
  "splits",
  "holding",
]);

function cleanRow(row: BackupRow, drop: string[] = []): BackupRow {
  const out: BackupRow = {};
  const extraDrop = new Set(drop);
  for (const [key, value] of Object.entries(row)) {
    if (key === "id" || key === "user_id") continue;
    if (EMBED_KEYS.has(key) || extraDrop.has(key)) continue;
    out[key] = value;
  }
  return out;
}

function newId(): string {
  return crypto.randomUUID();
}

interface ImportContext {
  supabase: Db;
  userId: string;
  createdIds: Map<string, string[]>;
  imported: Record<string, number>;
  warnings: string[];
}

async function insertChunked(
  ctx: ImportContext,
  table: string,
  rows: BackupRow[],
): Promise<void> {
  if (rows.length === 0) return;
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const { error } = await ctx.supabase.from(table).insert(chunk);
    if (error) {
      throw new Error(`${table}: ${error.message}`);
    }
    const created = ctx.createdIds.get(table) ?? [];
    created.push(...chunk.map((row) => String(row.id)));
    ctx.createdIds.set(table, created);
  }
  ctx.imported[table] = (ctx.imported[table] ?? 0) + rows.length;
}

/** Insert one section, generating ids and applying per-table field hooks. */
async function importSection(
  ctx: ImportContext,
  table: string,
  rows: BackupRow[] | undefined,
  opts: {
    hasUserId?: boolean;
    map: Map<string, string>;
    fields?: (row: BackupRow) => BackupRow;
  },
): Promise<void> {
  if (!rows || rows.length === 0) return;
  const prepared = rows.map((row) => {
    const id = newId();
    if (row.id != null) opts.map.set(String(row.id), id);
    return {
      ...cleanRow(row),
      id,
      ...(opts.hasUserId === false ? {} : { user_id: ctx.userId }),
      ...(opts.fields ? opts.fields(row) : {}),
    };
  });
  await insertChunked(ctx, table, prepared);
}

const CLEANUP_ORDER = [
  "savings_goal_deposits",
  "debt_payment_allocations",
  "debt_payments",
  "transactions",
  "etf_trades",
  "crypto_trades",
  "stock_trades",
  "etf_holdings",
  "crypto_holdings",
  "stock_holdings",
  "transfers",
  "budgets",
  "debt_installments",
  "debts",
  "recurring_transactions",
  "savings_goals",
  "credit_card_statements",
  "accounts",
  "categories",
];

async function rollbackImport(ctx: ImportContext): Promise<void> {
  for (const table of CLEANUP_ORDER) {
    const ids = ctx.createdIds.get(table);
    if (!ids || ids.length === 0) continue;
    try {
      await ctx.supabase.from(table).delete().in("id", ids);
    } catch {
      // Best effort: the caller still reports the original failure.
    }
  }
}

function failMessage(lang: "id" | "en", message: string): string {
  return lang === "en" ? `Import failed: ${message}` : `Impor gagal: ${message}`;
}

export interface ImportBackupResult {
  success?: true;
  error?: string;
  imported?: Record<string, number>;
  warnings?: string[];
}

export async function importBackupData(payload: unknown): Promise<ImportBackupResult> {
  const lang = await getServerLanguage();
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const shape = validateBackupShape(payload);
  if (!shape.ok) {
    return {
      error:
        (lang === "en" ? "Invalid backup file: " : "File backup tidak valid: ") +
        shape.errors.join(" "),
    };
  }
  const tables = shape.tables;

  // Restore-into-empty-account gate: merging into a live ledger cannot be made
  // correct from an export alone (balance triggers would double-count).
  const [{ count: accountCount }, { count: txCount }] = await Promise.all([
    supabase.from("accounts").select("id", { count: "exact", head: true }).eq("user_id", user.id),
    supabase.from("transactions").select("id", { count: "exact", head: true }).eq("user_id", user.id),
  ]);
  if ((accountCount ?? 0) > 0 || (txCount ?? 0) > 0) {
    return {
      error:
        lang === "en"
          ? "Import only works into an empty account (no accounts or transactions yet). Use a fresh account or empty this one first."
          : "Impor hanya bisa dilakukan ke akun kosong (belum ada akun/transaksi). Gunakan akun baru atau kosongkan dulu.",
    };
  }

  const ctx: ImportContext = {
    supabase,
    userId: user.id,
    createdIds: new Map(),
    imported: {},
    warnings: [...shape.warnings],
  };

  const accountMap = new Map<string, string>();
  const categoryMap = new Map<string, string>();
  const goalMap = new Map<string, string>();
  const recurringMap = new Map<string, string>();
  const debtMap = new Map<string, string>();
  const installmentMap = new Map<string, string>();
  const budgetMap = new Map<string, string>();
  const transferMap = new Map<string, string>();
  const stockHoldingMap = new Map<string, string>();
  const cryptoHoldingMap = new Map<string, string>();
  const etfHoldingMap = new Map<string, string>();
  const stockTradeMap = new Map<string, string>();
  const cryptoTradeMap = new Map<string, string>();
  const etfTradeMap = new Map<string, string>();
  const investmentAssetMap = new Map<string, string>();
  const investmentAssetEventMap = new Map<string, string>();
  const transactionMap = new Map<string, string>();
  const paymentMap = new Map<string, string>();

  try {
    // 1) Categories first (self FK), reusing the target's seeded defaults.
    const existingCategories = (
      (await supabase
        .from("categories")
        .select("id, name, type, is_default")
        .eq("user_id", user.id)).data ?? []
    ) as Array<{ id: string; name: string; type: string; is_default: boolean }>;
    const { reuse, toInsert } = reconcileCategoryIds(
      tables.categories ?? [],
      existingCategories,
    );
    for (const [oldId, newCategoryId] of reuse) categoryMap.set(oldId, newCategoryId);
    if (reuse.size > 0) {
      ctx.warnings.push(
        lang === "en"
          ? `${reuse.size} default categories reused from the target account.`
          : `${reuse.size} kategori bawaan dipakai ulang dari akun tujuan.`,
      );
    }
    await importSection(
      ctx,
      "categories",
      orderCategoriesByDepth(toInsert),
      {
        map: categoryMap,
        fields: (row) => ({ parent_id: mapId(categoryMap, row.parent_id) }),
      },
    );

    // 2) Accounts (balances start from initial_balance; reconciled at the end).
    await importSection(ctx, "accounts", tables.accounts, { map: accountMap });

    // 2b) Credit card statements (snapshots only; they never move balances,
    // but they must follow their accounts so the FK remap resolves).
    await importSection(
      ctx,
      "credit_card_statements",
      tables.creditCardStatements,
      {
        map: new Map<string, string>(),
        fields: (row) => ({ account_id: mapId(accountMap, row.account_id) }),
      },
    );

    // 3) Goals + recurring (transactions reference recurring_id).
    await importSection(ctx, "savings_goals", tables.goals, {
      map: goalMap,
      fields: (row) => ({ category_id: mapId(categoryMap, row.category_id) }),
    });
    await importSection(ctx, "recurring_transactions", tables.recurring, {
      map: recurringMap,
      fields: (row) => ({
        account_id: mapId(accountMap, row.account_id),
        category_id: mapId(categoryMap, row.category_id),
      }),
    });

    // 4) Debts + installments (header remaining_amount reconciled at the end).
    await importSection(ctx, "debts", tables.debts, { map: debtMap });
    await importSection(ctx, "debt_installments", tables.debtInstallments, {
      map: installmentMap,
      fields: (row) => ({ debt_id: mapId(debtMap, row.debt_id) }),
    });

    // 5) Budgets + transfers (transfer trigger moves balances).
    await importSection(ctx, "budgets", tables.budgets, {
      map: budgetMap,
      fields: (row) => ({ category_id: mapId(categoryMap, row.category_id) }),
    });
    await importSection(ctx, "transfers", tables.transfers, {
      map: transferMap,
      fields: (row) => ({
        from_account_id: mapId(accountMap, row.from_account_id),
        to_account_id: mapId(accountMap, row.to_account_id),
      }),
    });

    // 6) Holdings then trades (transactions reference trade ids).
    await importSection(ctx, "stock_holdings", tables.stockHoldings, {
      map: stockHoldingMap,
      fields: (row) => ({ account_id: mapId(accountMap, row.account_id) }),
    });
    await importSection(ctx, "crypto_holdings", tables.cryptoHoldings, {
      map: cryptoHoldingMap,
      fields: (row) => ({ account_id: mapId(accountMap, row.account_id) }),
    });
    await importSection(ctx, "etf_holdings", tables.etfHoldings, {
      map: etfHoldingMap,
      fields: (row) => ({ account_id: mapId(accountMap, row.account_id) }),
    });
    await importSection(ctx, "stock_trades", tables.stockTrades, {
      map: stockTradeMap,
      fields: (row) => ({
        account_id: mapId(accountMap, row.account_id),
        holding_id: mapId(stockHoldingMap, row.holding_id),
      }),
    });
    await importSection(ctx, "crypto_trades", tables.cryptoTrades, {
      map: cryptoTradeMap,
      fields: (row) => ({
        account_id: mapId(accountMap, row.account_id),
        holding_id: mapId(cryptoHoldingMap, row.holding_id),
      }),
    });
    await importSection(ctx, "etf_trades", tables.etfTrades, {
      map: etfTradeMap,
      fields: (row) => ({ account_id: mapId(accountMap, row.account_id) }),
    });
    await importSection(ctx, "investment_assets", tables.investmentAssets, {
      map: investmentAssetMap,
      fields: (row) => ({ account_id: mapId(accountMap, row.account_id) }),
    });
    await importSection(ctx, "investment_asset_events", tables.investmentAssetEvents, {
      map: investmentAssetEventMap,
      fields: (row) => ({
        asset_id: mapId(investmentAssetMap, row.asset_id),
        account_id: mapId(accountMap, row.account_id),
      }),
    });

    // 7) Transactions (parent rows first; legs reconciled after).
    const refMap = new Map<string, string>([...goalMap, ...debtMap]);
    const txRows = tables.transactions ?? [];
    const parentRows = txRows.map((row) => {
      const id = newId();
      transactionMap.set(String(row.id), id);
      const accountId = mapId(accountMap, row.account_id);
      const categoryId = mapId(categoryMap, row.category_id);
      if (!accountId) {
        throw new Error(
          lang === "en"
            ? `transaction ${String(row.id)} references a missing account.`
            : `transaksi ${String(row.id)} merujuk akun yang tidak ada di file.`,
        );
      }
      return {
        ...cleanRow(row),
        id,
        user_id: user.id,
        account_id: accountId,
        // Kategori boleh kosong (transaksi tanpa kategori) selama skema
        // mengizinkannya; jangan gagalkan seluruh impor karenanya.
        category_id: categoryId,
        transfer_id: mapId(transferMap, row.transfer_id),
        recurring_id: mapId(recurringMap, row.recurring_id),
        stock_trade_id: mapId(stockTradeMap, row.stock_trade_id),
        crypto_trade_id: mapId(cryptoTradeMap, row.crypto_trade_id),
        etf_trade_id: mapId(etfTradeMap, row.etf_trade_id),
        investment_asset_event_id: mapId(
          investmentAssetEventMap,
          row.investment_asset_event_id,
        ),
        description: rewriteEmbeddedIds(row.description as string | null, refMap),
      };
    });
    await insertChunked(ctx, "transactions", parentRows);

    // 7b) Legs: rewrite the auto-created default leg to the first exported leg
    // and insert the rest. The leg trigger keeps balances correct.
    const legsByOldTx = new Map<string, BackupRow[]>();
    for (const leg of tables.transactionSplits ?? []) {
      const oldTxId = String(leg.transaction_id ?? "");
      if (!oldTxId) continue;
      const list = legsByOldTx.get(oldTxId) ?? [];
      list.push(leg);
      legsByOldTx.set(oldTxId, list);
    }
    // Legacy v1 payloads carry legs as an embed on the transaction row.
    for (const row of txRows) {
      const embedded = Array.isArray(row.payments) ? (row.payments as BackupRow[]) : [];
      if (embedded.length > 0 && !legsByOldTx.has(String(row.id))) {
        legsByOldTx.set(String(row.id), embedded);
      }
    }
    const newTxIds = [...transactionMap.values()];
    const defaultLegByTx = new Map<string, { id: string; account_id: string; amount: number }>();
    for (let i = 0; i < newTxIds.length; i += 500) {
      const chunk = newTxIds.slice(i, i + 500);
      const { data: legs, error } = await supabase
        .from("transaction_splits")
        .select("id, transaction_id, account_id, amount")
        .in("transaction_id", chunk);
      if (error) throw new Error(`transaction_splits: ${error.message}`);
      for (const leg of legs ?? []) {
        defaultLegByTx.set(String(leg.transaction_id), {
          id: String(leg.id),
          account_id: String(leg.account_id),
          amount: Number(leg.amount),
        });
      }
    }
    let legsRestored = 0;
    let legsSkipped = 0;
    for (const [oldTxId, exportedLegs] of legsByOldTx) {
      const newTxId = transactionMap.get(oldTxId);
      if (!newTxId) continue;
      const parent = txRows.find((row) => String(row.id) === oldTxId);
      const defaultLeg = defaultLegByTx.get(newTxId);
      if (!defaultLeg) continue;
      const legs = [...exportedLegs].sort(
        (a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0),
      );
      const first = legs[0];
      const firstAccount = mapId(accountMap, first?.account_id);
      const firstAmount = Number(first?.amount) || 0;
      if (!firstAccount || firstAmount <= 0) {
        legsSkipped += 1;
        continue;
      }
      if (firstAccount !== defaultLeg.account_id || firstAmount !== defaultLeg.amount) {
        const { error: legUpdateError } = await supabase
          .from("transaction_splits")
          .update({
            account_id: firstAccount,
            amount: firstAmount,
            currency: String(first?.currency ?? parent?.currency ?? "IDR"),
            transaction_type: parent?.type === "income" ? "income" : "expense",
            sort_order: 0,
            exchange_rate_used: 1,
          })
          .eq("id", defaultLeg.id);
        if (legUpdateError) throw new Error(`transaction_splits: ${legUpdateError.message}`);
      }
      const parentType: "income" | "expense" =
        parent?.type === "income" ? "income" : "expense";
      const rest = legs.slice(1).flatMap((leg, index) => {
        const accountId = mapId(accountMap, leg.account_id);
        const amount = Number(leg.amount) || 0;
        if (!accountId || amount <= 0) return [];
        return [
          {
            transaction_id: newTxId,
            user_id: user.id,
            account_id: accountId,
            amount,
            currency: String(leg.currency ?? parent?.currency ?? "IDR"),
            exchange_rate_used: 1,
            transaction_type: parentType,
            sort_order: index + 1,
          },
        ];
      });
      if (rest.length > 0) {
        const { error: legInsertError } = await supabase
          .from("transaction_splits")
          .insert(rest);
        if (legInsertError) throw new Error(`transaction_splits: ${legInsertError.message}`);
      }
      legsRestored += legs.length;
    }
    ctx.imported.transaction_splits = legsRestored;
    if (legsSkipped > 0) {
      ctx.warnings.push(
        lang === "en"
          ? `${legsSkipped} transaction(s) kept a single default leg (invalid legs in the file).`
          : `${legsSkipped} transaksi tetap memakai satu leg bawaan (leg di file tidak valid).`,
      );
    }

    // 8) Debt payments + allocations (linked to the restored transactions).
    await importSection(ctx, "debt_payments", tables.debtPayments, {
      map: paymentMap,
      hasUserId: false,
      fields: (row) => ({
        debt_id: mapId(debtMap, row.debt_id),
        linked_transaction_id: mapId(transactionMap, row.linked_transaction_id),
      }),
    });
    await importSection(ctx, "debt_payment_allocations", tables.debtAllocations, {
      map: new Map<string, string>(),
      fields: (row) => ({
        payment_id: mapId(paymentMap, row.payment_id),
        installment_id: mapId(installmentMap, row.installment_id),
        debt_id: mapId(debtMap, row.debt_id),
      }),
    });

    // 9) Goal deposits last (goals + accounts exist).
    await importSection(ctx, "savings_goal_deposits", tables.goalDeposits, {
      map: new Map<string, string>(),
      fields: (row) => ({
        goal_id: mapId(goalMap, row.goal_id),
        account_id: mapId(accountMap, row.account_id),
      }),
    });

    // 9b) User settings: one row per user, so upsert instead of insert.
    if (tables.userSettings?.length) {
      const settingsRow = cleanRow(tables.userSettings[0]);
      const { error: settingsError } = await supabase
        .from("user_settings")
        .upsert(
          { ...settingsRow, user_id: user.id },
          { onConflict: "user_id" },
        );
      if (settingsError) throw new Error(`user_settings: ${settingsError.message}`);
      ctx.imported.user_settings = 1;
    }

    // 10) Reconcile balances and debt principal to the exported snapshot.
    let balanceMismatch = 0;
    for (const row of tables.accounts ?? []) {
      const newAccountId = mapId(accountMap, row.id);
      if (!newAccountId) continue;
      const expected = Number(row.current_balance) || 0;
      const { data: current } = await supabase
        .from("accounts")
        .select("current_balance")
        .eq("id", newAccountId)
        .single();
      if (Math.abs((Number(current?.current_balance) || 0) - expected) > 0.005) {
        balanceMismatch += 1;
      }
      const { error: balanceError } = await supabase
        .from("accounts")
        .update({ current_balance: expected })
        .eq("id", newAccountId)
        .eq("user_id", user.id);
      if (balanceError) throw new Error(`accounts: ${balanceError.message}`);
    }
    for (const row of tables.debts ?? []) {
      const newDebtId = mapId(debtMap, row.id);
      if (!newDebtId) continue;
      const { error: debtError } = await supabase
        .from("debts")
        .update({ remaining_amount: Number(row.remaining_amount) || 0 })
        .eq("id", newDebtId)
        .eq("user_id", user.id);
      if (debtError) throw new Error(`debts: ${debtError.message}`);
    }
    if (balanceMismatch > 0) {
      ctx.warnings.push(
        lang === "en"
          ? `${balanceMismatch} account balance(s) differed from the replayed ledger and were reset to the exported snapshot.`
          : `${balanceMismatch} saldo akun berbeda dari hasil replay ledger dan direset ke snapshot export.`,
      );
    }
  } catch (err) {
    await rollbackImport(ctx);
    const message = err instanceof Error ? err.message : String(err);
    console.error("Backup import failed:", message);
    return { error: failMessage(lang, message) };
  }

  for (const path of [
    "/",
    "/dashboard",
    "/accounts",
    "/transactions",
    "/budget",
    "/goals",
    "/debts",
    "/recurring",
    "/investments",
    "/net-worth",
    "/reports",
    "/tags",
    "/settings",
  ]) {
    revalidatePath(path);
  }

  return { success: true, imported: ctx.imported, warnings: ctx.warnings };
}
