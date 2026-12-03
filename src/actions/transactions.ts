"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  AuditLog,
  EnrichedTransaction,
  TransactionType,
  CurrencyCode,
} from "@/types/database";
import { transactionSchema } from "@/lib/validations/transaction";
import { formatCurrency, normalizeCurrencyCodeStrict, roundMoney } from "@/lib/utils/currency";
import type { TransactionItem } from "@/lib/utils/transaction-items";
import { getLocalDateRangeBoundsUTC } from "@/lib/utils/date";
import { getUserTimeZone } from "@/lib/utils/timezone-server";
import { buildTransactionTags, normalizeTag } from "@/lib/tags/tag-utils";
import { applyTagRules, fetchActiveTagRules } from "@/lib/tags/tag-rules";

export interface TransactionFilterParams {
  categoryId?: string;
  /** Beberapa kategori sekaligus (OR, karena satu transaksi hanya punya satu kategori). */
  categories?: string[];
  accountId?: string;
  type?: TransactionType | "all";
  startDate?: string;
  endDate?: string;
  timeZone?: string;
  search?: string;
  tag?: string;
  /** Beberapa tag sekaligus (dari URL `tags=a,b`). */
  tags?: string[];
  /** `all` = harus punya semua tag (AND). Default = salah satu (OR). */
  tagMode?: "any" | "all";
  sort?: "date_desc" | "date_asc" | "amount_desc" | "amount_asc";
  limit?: number;
}

export async function getTransactions(
  params: TransactionFilterParams = {},
): Promise<EnrichedTransaction[]> {
  const supabase = await createServerSupabaseClient();
  let query = supabase.from("transactions").select(`
      *,
      account:accounts(*),
      category:categories(*)
    `);

  if (params.accountId && params.accountId !== "all") {
    query = query.eq("account_id", params.accountId);
  }

  if (params.categoryId && params.categoryId !== "all") {
    query = query.eq("category_id", params.categoryId);
  }

  const categoryIds = (params.categories ?? []).filter((id) => !!id && id !== "all");
  if (categoryIds.length > 0) {
    query = query.in("category_id", categoryIds);
  }

  if (params.type && params.type !== "all") {
    query = query.eq("type", params.type);
  }

  if (params.tag && params.tag !== "all") {
    const cleanTag = normalizeTag(params.tag);
    if (cleanTag) query = query.contains("tags", [cleanTag]);
  }

  const multiTags = (params.tags ?? [])
    .map((t) => normalizeTag(t))
    .filter((t): t is string => !!t);
  if (multiTags.length > 0) {
    if (params.tagMode === "all") {
      // Mode lama: `contains` = array containment (@>): harus punya semua tag.
      query = query.contains("tags", multiTags);
    } else {
      // Default: PostgREST `ov` = array overlap (&&): cukup punya salah satu.
      query = query.or(`tags.ov.{${multiTags.join(",")}}`);
    }
  }

  if (params.startDate || params.endDate) {
    const timeZone = params.timeZone ?? (await getUserTimeZone());
    if (params.startDate && params.endDate) {
      const { startUtc, endUtcExclusive } = getLocalDateRangeBoundsUTC(
        params.startDate,
        params.endDate,
        timeZone,
      );
      query = query.gte("transaction_date", startUtc);
      query = query.lt("transaction_date", endUtcExclusive);
    } else if (params.startDate) {
      const { startUtc } = getLocalDateRangeBoundsUTC(
        params.startDate,
        params.startDate,
        timeZone,
      );
      query = query.gte("transaction_date", startUtc);
    } else if (params.endDate) {
      const { endUtcExclusive } = getLocalDateRangeBoundsUTC(
        params.endDate,
        params.endDate,
        timeZone,
      );
      query = query.lt("transaction_date", endUtcExclusive);
    }
  }

  if (params.search && params.search.trim()) {
    const rawSearch = params.search.trim();
    const searchTag = rawSearch.startsWith("#") ? normalizeTag(rawSearch) : null;
    if (searchTag) {
      query = query.contains("tags", [searchTag]);
    } else {
      query = query.ilike("description", `%${rawSearch}%`);
    }
  }

  switch (params.sort) {
    case "date_asc":
      query = query.order("transaction_date", { ascending: true });
      break;
    case "amount_desc":
      query = query.order("amount", { ascending: false });
      break;
    case "amount_asc":
      query = query.order("amount", { ascending: true });
      break;
    case "date_desc":
    default:
      query = query.order("transaction_date", { ascending: false });
      break;
  }

  if (params.limit) {
    query = query.limit(params.limit);
  }

  const { data, error } = await query;

  if (error) {
    console.error("Error fetching transactions:", error);
    return [];
  }

  const rawTransactions = (data as unknown as EnrichedTransaction[]) || [];

  // Keep transactions even when their debt or savings-goal card is deleted.
  // The cash ledger is independent history and must not be purged implicitly.
  return rawTransactions;
}

export async function getTransactionById(
  id: string,
): Promise<EnrichedTransaction | null> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("transactions")
    .select(
      `
      *,
      account:accounts(*),
      category:categories(*)
    `,
    )
    .eq("id", id)
    .single();

  if (error) return null;
  return data as unknown as EnrichedTransaction;
}

/** @deprecated Gunakan buildTransactionTags dari @/lib/tags/tag-utils. */
function extractTags(
  description?: string | null,
  explicitTags?: string[],
): string[] {
  return buildTransactionTags(description, explicitTags);
}

export async function createTransaction(input: {
  accountId: string;
  categoryId: string;
  type: TransactionType;
  amount: number;
  currency?: CurrencyCode;
  description?: string | null;
  tags?: string[];
  /** Rincian item (disimpan di kolom JSONB `transactions.items`) */
  items?: TransactionItem[];
  transactionDate: string;
}) {
  const validation = transactionSchema.safeParse(input);
  if (!validation.success) {
    const firstIssue = validation.error.issues[0];
    return { error: firstIssue?.message || "Invalid input" };
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "Unauthorized" };
  }

  // Demo Account Safeguard: Cap at 50 transactions to prevent spam scripts
  if (user.email?.toLowerCase() === "demo@pocketly.app") {
    const { count } = await supabase
      .from("transactions")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id);

    if (count && count >= 50) {
      return {
        error:
          "Batas kuota akun demo tercapai (Maksimal 50 transaksi). Silakan hapus beberapa transaksi demo untuk mencoba menambah yang baru.",
      };
    }
  }

  // 1. Fetch Account Details
  const { data: acc, error: accError } = await supabase
    .from("accounts")
    .select("id, name, currency, current_balance")
    .eq("id", input.accountId)
    .eq("user_id", user.id)
    .single();

  if (accError || !acc) {
    return { error: "Akun tidak ditemukan" };
  }

  const accountCurrency = normalizeCurrencyCodeStrict(acc.currency as string | null | undefined);
  if (!accountCurrency) {
    return { error: "Akun memiliki currency yang tidak valid/tidak didukung." };
  }
  const txCurrency = input.currency
    ? normalizeCurrencyCodeStrict(input.currency)
    : accountCurrency;
  if (input.currency && !txCurrency) {
    return { error: "Unsupported or invalid currency code." };
  }
  if (txCurrency !== accountCurrency) {
    return {
      error: "Currency transaksi harus sama dengan currency akun.",
    };
  }
  const amount = roundMoney(input.amount, accountCurrency);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { error: "Amount must be greater than 0" };
  }
  // Aturan tag hanya dijalankan saat pembuatan. Saat edit, tag yang sudah
  // diubah/dihapus user tidak akan ditambahkan lagi oleh aturan.
  const computedTags = extractTags(input.description, input.tags);
  const activeRules = await fetchActiveTagRules(supabase, user.id);
  const finalTags = applyTagRules(
    activeRules,
    {
      description: input.description,
      categoryId: input.categoryId,
      accountId: input.accountId,
      type: input.type,
    },
    computedTags,
  );

  // 2. Strict Non-Negative Balance Guard for Expense
  if (input.type === "expense") {
    const currentBal = roundMoney(Number(acc.current_balance) || 0, accountCurrency);
    if (currentBal - amount < 0) {
      return {
        error: `Saldo ${acc.name} tidak mencukupi. (Tersedia: ${formatCurrency(currentBal, accountCurrency)}, Dibutuhkan: ${formatCurrency(amount, accountCurrency)})`,
      };
    }
  }

  // 3. Insert Transaction
  const { data, error } = await supabase
    .from("transactions")
    .insert({
      user_id: user.id,
      account_id: input.accountId,
      category_id: input.categoryId,
      type: input.type,
      amount,
      currency: txCurrency,
      description: input.description?.trim() || null,
      tags: finalTags,
      // Rincian item (JSONB) - null kalau nggak ada item.
      items: (input.items && input.items.length > 0 ? input.items : null) as unknown as import("@/types/database").Json | null,
      transaction_date: input.transactionDate || new Date().toISOString(),
    })
    .select(`*, category:categories(*), account:accounts(*)`)
    .single();

  if (error) {
    return { error: error.message };
  }

  revalidatePath("/transactions");
  revalidatePath("/dashboard");
  revalidatePath("/");
  revalidatePath("/budget");
  revalidatePath("/accounts");
  revalidatePath("/audit-log");
  revalidatePath("/tags");
  return { data };
}

export async function updateTransaction(
  id: string,
  input: {
    accountId: string;
    categoryId: string;
    type: TransactionType;
    amount: number;
    currency?: CurrencyCode;
    description?: string | null;
    tags?: string[];
    /** Rincian item (disimpan di kolom JSONB `transactions.items`) */
    items?: TransactionItem[];
    transactionDate: string;
  },
) {
  const validation = transactionSchema.safeParse(input);
  if (!validation.success) {
    const firstIssue = validation.error.issues[0];
    return { error: firstIssue?.message || "Invalid input" };
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { error: "Unauthorized" };
  }

  // 1. Fetch Existing Transaction
  const { data: oldTxRaw, error: oldTxErr } = await supabase
    .from("transactions")
    .select("*, account:accounts(*)")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();

  if (oldTxErr || !oldTxRaw) {
    return { error: "Transaksi tidak ditemukan" };
  }
  const oldTx = oldTxRaw as unknown as {
    account_id: string;
    account: { current_balance: number | string } | null;
    amount: number | string;
    type: TransactionType;
    currency?: string;
  };

  // 2. Fetch Target Account
  const { data: targetAcc, error: targetAccErr } = await supabase
    .from("accounts")
    .select("id, name, currency, current_balance")
    .eq("id", input.accountId)
    .eq("user_id", user.id)
    .single();

  if (targetAccErr || !targetAcc) {
    return { error: "Akun tujuan tidak ditemukan" };
  }

  const targetCurrency = normalizeCurrencyCodeStrict(targetAcc.currency as string | null | undefined);
  if (!targetCurrency) {
    return { error: "Akun tujuan memiliki currency yang tidak valid/tidak didukung." };
  }
  const txCurrency = input.currency
    ? normalizeCurrencyCodeStrict(input.currency)
    : targetCurrency;
  if (input.currency && !txCurrency) {
    return { error: "Unsupported or invalid currency code." };
  }
  if (txCurrency !== targetCurrency) {
    return {
      error: "Currency transaksi harus sama dengan currency akun.",
    };
  }
  const amount = roundMoney(input.amount, targetCurrency);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { error: "Amount must be greater than 0" };
  }

  const computedTags = extractTags(input.description, input.tags);

  // 3. Strict Non-Negative Balance Guard
  let oldTxCurrency: string = targetCurrency;
  if (oldTx.currency) {
    const normalizedOldCurrency = normalizeCurrencyCodeStrict(oldTx.currency);
    if (!normalizedOldCurrency) {
      return { error: "Transaksi lama memiliki currency yang tidak valid/tidak didukung." };
    }
    oldTxCurrency = normalizedOldCurrency;
  }
  const oldAmount = roundMoney(Number(oldTx.amount) || 0, oldTxCurrency);
  const newAmount = amount;

  if (oldTx.account_id === input.accountId) {
    // Same Account: Compute net delta
    const currentBal = Number(targetAcc.current_balance) || 0;
    const oldEffect = oldTx.type === "expense" ? -oldAmount : oldAmount;
    const newEffect = input.type === "expense" ? -newAmount : newAmount;
    const delta = newEffect - oldEffect;
    const projectedBal = currentBal + delta;

    if (projectedBal < 0) {
      return {
        error: `Perubahan gagal: Saldo ${targetAcc.name} akan menjadi minus (${formatCurrency(projectedBal, targetCurrency)}).`,
      };
    }
  } else {
    // Different Account: Check old account and new account separately
    // Old account loses oldEffect
    const { data: oldAcc } = await supabase
      .from("accounts")
      .select("id, name, currency, current_balance")
      .eq("id", oldTx.account_id)
      .single();

    if (oldAcc) {
      const oldBal = Number(oldAcc.current_balance) || 0;
      const revertOldEffect = oldTx.type === "income" ? -oldAmount : oldAmount;
      if (oldBal + revertOldEffect < 0) {
        return {
          error: `Perubahan gagal: Saldo akun asal (${oldAcc.name}) akan menjadi minus jika transaksi dipindahkan.`,
        };
      }
    }

    // New account receives newEffect
    if (input.type === "expense") {
      const targetBal = Number(targetAcc.current_balance) || 0;
      if (targetBal - newAmount < 0) {
        return {
          error: `Perubahan gagal: Saldo akun tujuan (${targetAcc.name}) tidak mencukupi untuk pengeluaran ${formatCurrency(newAmount, targetCurrency)}.`,
        };
      }
    }
  }

  const { error } = await supabase
    .from("transactions")
    .update({
      account_id: input.accountId,
      category_id: input.categoryId,
      type: input.type,
      amount,
      currency: txCurrency,
      description: input.description?.trim() || null,
      tags: computedTags,
      // Rincian item (JSONB) - null kalau nggak ada item.
      items: (input.items && input.items.length > 0 ? input.items : null) as unknown as import("@/types/database").Json | null,
      transaction_date: input.transactionDate,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);

  if (error) {
    return { error: error.message };
  }

  revalidatePath("/transactions");
  revalidatePath(`/transactions/${id}`);
  revalidatePath("/dashboard");
  revalidatePath("/");
  revalidatePath("/budget");
  revalidatePath("/accounts");
  revalidatePath("/audit-log");
  revalidatePath("/tags");
  return { success: true };
}

export async function deleteTransaction(id: string) {
  const supabase = await createServerSupabaseClient();

  // 1. Fetch transaction and account before delete
  const { data: txRaw, error: txErr } = await supabase
    .from("transactions")
    .select("*, account:accounts(*)")
    .eq("id", id)
    .single();

  if (txErr || !txRaw) {
    return { error: "Transaksi tidak ditemukan" };
  }
  const tx = txRaw as unknown as {
    amount: number | string;
    type: TransactionType;
    account: { current_balance: number | string; name?: string; currency?: string } | null;
  };

  // 2. Strict Guard: Deleting an Income transaction reduces account balance
  if (tx.type === "income" && tx.account) {
    const currentBal = Number(tx.account.current_balance) || 0;
    const txAmount = Number(tx.amount) || 0;
    const projectedBal = currentBal - txAmount;

    if (projectedBal < 0) {
      return {
        error: `Gagal menghapus pemasukan: Saldo ${tx.account.name} saat ini (${formatCurrency(currentBal, tx.account.currency)}) tidak mencukupi untuk menarik kembali dana sebesar ${formatCurrency(txAmount, tx.account.currency)}.`,
      };
    }
  }

  const { error } = await supabase.from("transactions").delete().eq("id", id);

  if (error) {
    return { error: error.message };
  }

  revalidatePath("/transactions");
  revalidatePath("/dashboard");
  revalidatePath("/");
  revalidatePath("/budget");
  revalidatePath("/accounts");
  revalidatePath("/audit-log");
  revalidatePath("/tags");
  return { success: true };
}

export async function getTransactionAuditLogs(
  transactionId: string,
): Promise<AuditLog[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("audit_logs")
    .select("*")
    .eq("table_name", "transactions")
    .eq("record_id", transactionId)
    .order("changed_at", { ascending: false });

  if (error) {
    console.error("Error fetching audit logs:", error);
    return [];
  }

  return (data as unknown as AuditLog[]) || [];
}

export interface GlobalAuditLogsOptions {
  limit?: number;
  offset?: number;
  start?: string;
  end?: string;
  module?: string;
  action?: string;
  search?: string;
}

/**
 * Audit rows only snapshot the transfer table, which stores account IDs —
 * not names. Resolve them from `accounts` so the log shows real names
 * instead of the generic "Source Account → Destination Account" fallback.
 */
async function attachTransferAccountNames(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  logs: AuditLog[],
): Promise<AuditLog[]> {
  const transferLogs = logs.filter((log) => log.table_name === "transfers");
  if (transferLogs.length === 0) return logs;

  const ids = new Set<string>();
  for (const log of transferLogs) {
    for (const snapshot of [log.new_values, log.old_values]) {
      if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
        continue;
      }
      const row = snapshot as Record<string, unknown>;
      if (typeof row.from_account_id === "string") ids.add(row.from_account_id);
      if (typeof row.to_account_id === "string") ids.add(row.to_account_id);
    }
  }
  if (ids.size === 0) return logs;

  const { data: accounts } = await supabase
    .from("accounts")
    .select("id, name")
    .in("id", Array.from(ids));

  if (!accounts?.length) return logs;
  const nameById = new Map(accounts.map((a) => [a.id, a.name]));

  for (const log of transferLogs) {
    for (const key of ["new_values", "old_values"] as const) {
      const snapshot = log[key];
      if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
        continue;
      }
      const row = snapshot as Record<string, unknown>;
      const fromName =
        typeof row.from_account_id === "string"
          ? nameById.get(row.from_account_id)
          : undefined;
      const toName =
        typeof row.to_account_id === "string"
          ? nameById.get(row.to_account_id)
          : undefined;
      if (fromName) row.from_account_name = fromName;
      if (toName) row.to_account_name = toName;
    }
  }

  return logs;
}

export async function getGlobalAuditLogs(
  options: GlobalAuditLogsOptions = {},
): Promise<{ logs: AuditLog[]; total: number }> {
  const supabase = await createServerSupabaseClient();
  const {
    limit = 50,
    offset = 0,
    start: startDate,
    end: endDate,
    module,
    action,
    search,
  } = options;

  let query = supabase
    .from("audit_logs")
    .select("*", { count: "exact" })
    .order("changed_at", { ascending: false })
    // Derived holdings are not user actions; hide even legacy rows.
    .not(
      "table_name",
      "in",
      '("stock_holdings","crypto_holdings","etf_holdings")',
    )
    .range(offset, offset + limit - 1);

  if (module && module !== "all") {
    query = query.eq("table_name", module);
  }

  if (action && action !== "all") {
    query = query.eq("action", action as "INSERT" | "UPDATE" | "DELETE");
  }

  const q = (search || "").trim().replace(/[,()\\%_]/g, "").slice(0, 100);
  if (q) {
    query = query.or(
      `table_name.ilike.%${q}%,action.ilike.%${q}%,new_values->>description.ilike.%${q}%,old_values->>description.ilike.%${q}%`,
    );
  }

  if (startDate || endDate) {
    const timeZone = await getUserTimeZone();
    if (startDate && endDate) {
      const { startUtc, endUtcExclusive } = getLocalDateRangeBoundsUTC(
        startDate,
        endDate,
        timeZone,
      );
      query = query.gte("changed_at", startUtc);
      query = query.lt("changed_at", endUtcExclusive);
    } else if (startDate) {
      const { startUtc } = getLocalDateRangeBoundsUTC(
        startDate,
        startDate,
        timeZone,
      );
      query = query.gte("changed_at", startUtc);
    } else if (endDate) {
      const { endUtcExclusive } = getLocalDateRangeBoundsUTC(
        endDate,
        endDate,
        timeZone,
      );
      query = query.lt("changed_at", endUtcExclusive);
    }
  }

  const { data, error, count } = await query;

  if (error) {
    console.error("Error fetching global audit logs:", error);
    return { logs: [], total: 0 };
  }

  return {
    logs: await attachTransferAccountNames(
      supabase,
      (data as unknown as AuditLog[]) || [],
    ),
    total: count ?? 0,
  };
}

export async function getAllUserTags(): Promise<string[]> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const { data, error } = await supabase
    .from("transactions")
    .select("tags, description")
    .eq("user_id", user.id);

  if (error || !data) return [];

  const tagSet = new Set<string>();
  data.forEach((row: { tags?: string[]; description?: string | null }) => {
    // Sertakan hashtag lama yang masih tersimpan di description.
    buildTransactionTags(row.description, row.tags).forEach((t) => tagSet.add(t));
  });

  return Array.from(tagSet).sort();
}

export async function getMostUsedCategoriesByAccount(): Promise<
  Record<string, string>
> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return {};

  const { data, error } = await (supabase.rpc as unknown as (fn: string, args: { p_user_id: string }) => Promise<{ data: unknown; error: unknown }>)(
    "get_most_used_categories_by_account",
    {
      p_user_id: user.id,
    },
  );

  if (error || !data) {
    console.error("Error fetching most used categories:", error);
    return {};
  }

  const result: Record<string, string> = {};
  (
    data as Array<{ account_id: string; type: string; category_id: string }>
  ).forEach((row) => {
    result[`${row.account_id}_${row.type}`] = row.category_id;
  });

  return result;
}
