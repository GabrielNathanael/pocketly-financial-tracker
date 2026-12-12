"use server";

import { cache } from "react";
import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  EnrichedTransaction,
  TransactionType,
  CurrencyCode,
} from "@/types/database";
import { transactionSchema } from "@/lib/validations/transaction";
import { formatCurrency, normalizeCurrencyCodeStrict, roundMoney } from "@/lib/utils/currency";
import type { TransactionItem } from "@/lib/utils/transaction-items";
import { getLocalDateRangeBoundsUTC, zonedDateToUtc } from "@/lib/utils/date";
import { getUserTimeZone, resolveUserTimeZone } from "@/lib/utils/timezone-server";
import { buildTransactionTags, normalizeTag } from "@/lib/tags/tag-utils";
import { getCachedAuthClient } from "@/lib/supabase/auth-cache";
import { applyTagRules, fetchActiveTagRules } from "@/lib/tags/tag-rules";
import { getServerLanguage } from "@/lib/i18n/server-language";

/**
 * A plain YYYY-MM-DD input is a calendar-date choice: anchor it at noon
 * in the effective timezone so the stored instant renders on that exact
 * day for any viewer within ±12h (and in the effective zone itself).
 * Full ISO instants from other callers pass through unchanged.
 */
async function normalizeTransactionDateInput(value?: string | null): Promise<string> {
  if (!value?.trim()) return new Date().toISOString();
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return zonedDateToUtc(trimmed, await getUserTimeZone(), 12, 0, 0);
  }
  return trimmed;
}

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
  /** Offset for server-side pagination (used with limit via range()). */
  offset?: number;
}

// React cache(): the auth check + server client are created ONCE per
// server request and shared by every read below (and across action files
// via the shared helper). During a dashboard cold start the layout and
// the page call getTransactions() four times with different filters
// (limit 50 / 5 / 100 / month range) plus getAllUserTags() and
// getMostUsedCategoriesByAccount() — previously each repeated its own
// supabase.auth.getUser() network validation. Queries themselves are
// NOT cached (their params differ and money data must stay fresh); only
// the identity check is shared, and it is discarded when the request ends.
const getAuthClient = getCachedAuthClient;

/**
 * Shared WHERE-filter application for getTransactions and
 * getTransactionsCount, so the count can never diverge from the list
 * query it describes. Sorting/pagination stay with the callers.
 *
 * IMPORTANT: this helper is deliberately SYNCHRONOUS. Supabase query
 * builders are thenables — if this function were `async`, returning the
 * builder would make the async machinery await (i.e. EXECUTE) the query
 * and hand back the {data,error} result instead of the builder, and the
 * caller's subsequent .order()/.range() would throw. The timezone is
 * therefore resolved by callers (resolveTransactionFilterTimeZone) and
 * passed in.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function applyTransactionFilters(query: any, params: TransactionFilterParams, timeZoneForFilter?: string): any {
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
    const timeZone = timeZoneForFilter ?? params.timeZone;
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

  return query;
}

/** Timezone for date filtering, resolved by callers before the sync filter helper runs. */
async function resolveTransactionFilterTimeZone(
  params: TransactionFilterParams,
): Promise<string | undefined> {
  if (!(params.startDate || params.endDate) || params.timeZone) return params.timeZone;
  return getUserTimeZone();
}

async function getTransactionsUncached(
  params: TransactionFilterParams = {},
): Promise<EnrichedTransaction[]> {
  const { supabase, user } = await getAuthClient();
  if (!user) return [];
  let query = supabase.from("transactions").select(`
      *,
      account:accounts(*),
      category:categories(*)
    `).eq("user_id", user.id);

  query = applyTransactionFilters(
    query,
    params,
    await resolveTransactionFilterTimeZone(params),
  );

  switch (params.sort) {
    case "date_asc":
      // created_at breaks exact-timestamp ties (e.g. several recurring
      // entries generated in the same cron run) in recording order.
      query = query
        .order("transaction_date", { ascending: true })
        .order("created_at", { ascending: true });
      break;
    case "amount_desc":
      query = query.order("amount", { ascending: false });
      break;
    case "amount_asc":
      query = query.order("amount", { ascending: true });
      break;
    case "date_desc":
    default:
      query = query
        .order("transaction_date", { ascending: false })
        .order("created_at", { ascending: false });
      break;
  }

  if (params.offset !== undefined) {
    const offset = Math.max(0, Math.trunc(params.offset) || 0);
    const pageLimit = params.limit
      ? Math.min(Math.max(Math.trunc(params.limit), 1), 500)
      : 50;
    query = query.range(offset, offset + pageLimit - 1);
  } else if (params.limit) {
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

// React cache(): memoized for ONE server request, keyed by a canonical
// serialization of the filter params. Identical reads issued by several
// callers in the same render (layout batch + page + widget data loaders)
// now share one query instead of repeating it; distinct filters still
// query separately, and the next request always re-reads — money data
// is never served stale across requests by this cache.
function getTransactionsCacheKey(params: TransactionFilterParams): string {
  return JSON.stringify({
    categoryId: params.categoryId,
    categories: params.categories,
    accountId: params.accountId,
    type: params.type,
    startDate: params.startDate,
    endDate: params.endDate,
    timeZone: params.timeZone,
    search: params.search,
    tag: params.tag,
    tags: params.tags,
    tagMode: params.tagMode,
    sort: params.sort,
    limit: params.limit,
    offset: params.offset,
  });
}

const getTransactionsCached = cache(async (paramsKey: string): Promise<EnrichedTransaction[]> => {
  return getTransactionsUncached(JSON.parse(paramsKey) as TransactionFilterParams);
});

export async function getTransactions(
  params: TransactionFilterParams = {},
): Promise<EnrichedTransaction[]> {
  return getTransactionsCached(getTransactionsCacheKey(params));
}

/**
 * Exact filtered count (head query, no rows transferred). Used by the
 * transactions page header / "showing X of N" footer now that the list
 * itself is server-paginated — previously the count was simply
 * `transactions.length` because every matching row was already loaded.
 * Cached per request under the same canonical key as getTransactions.
 */
async function getTransactionsCountUncached(
  params: TransactionFilterParams = {},
): Promise<number> {
  const { supabase, user } = await getAuthClient();
  if (!user) return 0;
  let query = supabase
    .from("transactions")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id);
  query = applyTransactionFilters(
    query,
    params,
    await resolveTransactionFilterTimeZone(params),
  );
  const { count, error } = await query;
  if (error) {
    console.error("Error counting transactions:", error);
    return 0;
  }
  return count ?? 0;
}

const getTransactionsCountCached = cache(async (paramsKey: string): Promise<number> => {
  return getTransactionsCountUncached(JSON.parse(paramsKey) as TransactionFilterParams);
});

export async function getTransactionsCount(
  params: TransactionFilterParams = {},
): Promise<number> {
  return getTransactionsCountCached(getTransactionsCacheKey(params));
}

/** One page slice for client-side "load more" (offset/limit via range()). */
export async function getTransactionsPage(
  params: TransactionFilterParams,
  offset: number,
  limit: number,
): Promise<EnrichedTransaction[]> {
  return getTransactions({ ...params, offset, limit });
}

/** Lightweight existence check (id only) — e.g. the audit-log page. */
export async function transactionExists(id: string): Promise<boolean> {
  const { supabase, user } = await getAuthClient();
  if (!user) return false;
  const { data, error } = await supabase
    .from("transactions")
    .select("id")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();
  return !error && !!data;
}

export async function getTransactionById(
  id: string,
): Promise<EnrichedTransaction | null> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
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
    .eq("user_id", user.id)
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

  // Validasi kepemilikan kategori dari client sebelum INSERT.
  const { data: cat, error: catError } = await supabase
    .from("categories")
    .select("id")
    .eq("id", input.categoryId)
    .eq("user_id", user.id)
    .single();

  if (catError || !cat) {
    return { error: "Kategori tidak ditemukan" };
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
      transaction_date: await normalizeTransactionDateInput(input.transactionDate),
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

type ManagedTxKind = "goal" | "debt" | "recurring" | "investment";

/**
 * Ledger rows generated by Goals/Debts/Recurring are managed from their own
 * module: editing them here moves the account balance (DB trigger) without
 * updating the owning record. Detect them via description ref tags
 * ([Ref:goal-…] / [Ref:debt-…]), the recurring FK (migration 047), or the
 * debt_payments.linked_transaction_id back-reference.
 */
async function getManagedTxKind(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId: string,
  tx: {
    id: string;
    description?: string | null;
    recurring_id?: string | null;
    stock_trade_id?: string | null;
    crypto_trade_id?: string | null;
    etf_trade_id?: string | null;
  },
): Promise<ManagedTxKind | null> {
  const desc = tx.description ?? "";
  if (desc.includes("[Ref:goal-")) return "goal";
  if (desc.includes("[Ref:debt-")) return "debt";
  if (tx.recurring_id) return "recurring";
  if (tx.stock_trade_id || tx.crypto_trade_id || tx.etf_trade_id) return "investment";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = await (supabase.from("debt_payments") as any)
    .select("id")
    .eq("linked_transaction_id", tx.id)
    .eq("user_id", userId)
    .maybeSingle();
  return data ? "debt" : null;
}

function managedTxErrorMessage(
  kind: ManagedTxKind,
  lang: "id" | "en",
  action: "update" | "delete",
): string {
  const verbEn = action === "update" ? "Manage it" : "Delete it";
  const verbId = action === "update" ? "Ubah" : "Hapus";
  if (kind === "goal") {
    return lang === "en"
      ? `This transaction is managed from Goals. ${verbEn} from the Goals page.`
      : `Transaksi ini dikelola dari modul Goals. ${verbId} melalui halaman Goals.`;
  }
  if (kind === "debt") {
    return lang === "en"
      ? `This transaction is managed from Debts. ${verbEn} from the Debts page.`
      : `Transaksi ini dikelola dari modul Debts. ${verbId} melalui halaman Debts.`;
  }
  if (kind === "investment") {
    return lang === "en"
      ? `This transaction is managed from Investments. ${verbEn} from the Investments page.`
      : `Transaksi ini dikelola dari modul Investment. ${verbId} melalui halaman Investment.`;
  }
  return lang === "en"
    ? `This transaction was generated by a recurring schedule. Manage it from the Recurring page.`
    : `Transaksi ini dihasilkan oleh jadwal berulang. Kelola melalui halaman Recurring.`;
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
    description?: string | null;
    recurring_id?: string | null;
  };

  const managedKind = await getManagedTxKind(supabase, user.id, { id, ...oldTx });
  if (managedKind) {
    const lang = await getServerLanguage();
    return { error: managedTxErrorMessage(managedKind, lang, "update") };
  }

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

  // Validasi kepemilikan kategori dari client sebelum UPDATE.
  const { data: cat, error: catError } = await supabase
    .from("categories")
    .select("id")
    .eq("id", input.categoryId)
    .eq("user_id", user.id)
    .single();

  if (catError || !cat) {
    return { error: "Kategori tidak ditemukan" };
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
      .eq("user_id", user.id)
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
      transaction_date: await normalizeTransactionDateInput(input.transactionDate),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("user_id", user.id);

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
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  // 1. Fetch transaction and account before delete
  const { data: txRaw, error: txErr } = await supabase
    .from("transactions")
    .select("*, account:accounts(*)")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();

  if (txErr || !txRaw) {
    return { error: "Transaksi tidak ditemukan" };
  }
  const tx = txRaw as unknown as {
    amount: number | string;
    type: TransactionType;
    description?: string | null;
    recurring_id?: string | null;
    account: { current_balance: number | string; name?: string; currency?: string } | null;
  };

  const managedKind = await getManagedTxKind(supabase, user.id, { id, ...tx });
  if (managedKind) {
    const lang = await getServerLanguage();
    return { error: managedTxErrorMessage(managedKind, lang, "delete") };
  }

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

  const { error } = await supabase.from("transactions").delete().eq("id", id).eq("user_id", user.id);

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

// React cache(): memoized for ONE server request. The (main) layout and
// page-level reads (e.g. /tags, /transactions) previously each ran their
// own full scan of every transaction the user had ever made within the
// same request render. Money data stays fresh across requests because
// the cache is discarded when the request ends.
const getAllUserTagsCached = cache(async (): Promise<string[]> => {
  const { supabase, user } = await getAuthClient();
  if (!user) return [];

  // Preferred path (migration 038): distinct candidates aggregated in the
  // database. The RPC returns raw candidates; normalizeTag() below applies
  // the exact same rules as the old in-memory path, so results are identical.
  // NOTE: supabase.rpc must be invoked as a method on the client (inline
  // cast call, same pattern as getMostUsedCategoriesByAccount below) —
  // extracting it into a variable loses the `this` binding and throws
  // "Cannot read properties of undefined (reading 'rest')".
  try {
    const { data: distinctRows, error: rpcError } = await (
      supabase.rpc as unknown as (
        fn: string,
      ) => Promise<{ data: Array<{ tag?: unknown }> | null; error: unknown }>
    )("get_distinct_user_tags");

    if (!rpcError && Array.isArray(distinctRows)) {
      const tagSet = new Set<string>();
      for (const row of distinctRows) {
        const tag = normalizeTag(row?.tag);
        if (tag) tagSet.add(tag);
      }
      return Array.from(tagSet).sort();
    }
  } catch {
    // Fall through to the scan fallback below (e.g. RPC unreachable).
  }

  // Fallback (migration 038 not applied yet): previous full scan.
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
});

export async function getAllUserTags(): Promise<string[]> {
  return getAllUserTagsCached();
}

/** Slim transaction projection used only by GlobalSearch in the layout. */
export interface SearchTransaction {
  id: string;
  amount: number;
  currency: string;
  type: TransactionType;
  description: string | null;
  tags: string[] | null;
  category: { name: string; icon: string | null } | null;
}

/**
 * Recent transactions for the layout's GlobalSearch ONLY. GlobalSearch
 * renders id/amount/currency/type/description/tags + category name/icon;
 * the previous layout call reused getTransactions(), which joined the
 * full `account:accounts(*)` and `category:categories(*)` rows for 50
 * transactions on every cold load. This projection returns exactly the
 * fields the search UI reads, in the same date order.
 */
export async function getRecentTransactionsForSearch(
  limit = 50,
): Promise<SearchTransaction[]> {
  const { supabase, user } = await getAuthClient();
  if (!user) return [];

  const safeLimit = Number.isFinite(limit) ? Math.min(Math.max(Math.trunc(limit), 1), 100) : 50;
  const { data, error } = await supabase
    .from("transactions")
    .select("id, amount, currency, type, description, tags, category:categories(name, icon)")
    .eq("user_id", user.id)
    .order("transaction_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(safeLimit);

  if (error) {
    console.error("Error fetching recent transactions for search:", error);
    return [];
  }

  return (data ?? []) as unknown as SearchTransaction[];
}

/** Slim transaction projection for recurring-detection suggestions. */
export interface RecurringSuggestionTx {
  amount: number;
  currency: string;
  type: string;
  description: string | null;
  transaction_date: string;
  account_id: string;
  category_id: string | null;
  account: { currency: string } | null;
  category: { name: string } | null;
}

/**
 * Recent transactions feeding the recurring-manager's suggestion
 * detection (grouping by cleaned description + account + currency and
 * cadence analysis). Previously the page transferred 500 fully-enriched
 * transactions (account/category `*` joins) for fields the detector
 * never reads beyond the slim set below.
 */
export async function getRecentTransactionsForSuggestions(
  limit = 500,
): Promise<RecurringSuggestionTx[]> {
  const { supabase, user } = await getAuthClient();
  if (!user) return [];

  const safeLimit = Number.isFinite(limit) ? Math.min(Math.max(Math.trunc(limit), 1), 500) : 500;
  const { data, error } = await supabase
    .from("transactions")
    .select(
      "amount, currency, type, description, transaction_date, account_id, category_id, account:accounts(currency), category:categories(name)",
    )
    .eq("user_id", user.id)
    .order("transaction_date", { ascending: false })
    .limit(safeLimit);

  if (error) {
    console.error("Error fetching suggestion transactions:", error);
    return [];
  }

  return (data ?? []) as unknown as RecurringSuggestionTx[];
}

/** Slim transaction projection consumed by the utilities analyses. */
export interface UtilityExpenseTransaction {
  id: string;
  type: string;
  amount: number;
  currency: string;
  transaction_date: string;
  description: string | null;
  items: unknown;
  category: { name: string } | null;
}

const UTILITY_TX_SELECT =
  "id, type, amount, currency, transaction_date, description, items, category:categories(name)";

const UTILITY_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface UtilityExpenseParams {
  /** Single keyword (description ilike, or `#tag` -> tags contains). */
  search?: string;
  /** Multiple keywords, OR-unioned with the other criteria. */
  searches?: string[];
  categories?: string[];
  ids?: string[];
  startDate?: string;
  endDate?: string;
  sort?: "date_desc" | "date_asc";
  limit?: number;
}

/**
 * Expense transactions for the utilities analyses (need-analysis pocket
 * totals + purchase-interval cycles) with ONLY the fields those views
 * read. Previously each analysis fetched fully-enriched rows (`*` +
 * account/category `*` joins): purchase-interval up to 1000 rows, and
 * need-analysis up to 2000 rows **per keyword** (plus per-category and
 * manual-id fetches), deduped client-side.
 *
 * Criteria here are OR-unioned in ONE query (category set ∪ keyword
 * matches ∪ manual ids), which replaces the per-keyword fan-out.
 * Search semantics mirror `applyTransactionFilters`: `#tag` matches via
 * `tags contains`, anything else is a description ilike. Local-date
 * range bounds use the same user-timezone conversion.
 */
export async function getUtilityExpenseTransactions(
  params: UtilityExpenseParams = {},
): Promise<UtilityExpenseTransaction[]> {
  const { supabase, user } = await getAuthClient();
  if (!user) return [];

  const safeLimit = Math.min(
    Math.max(Number.isFinite(params.limit) ? Math.trunc(params.limit as number) : 1000, 1),
    5000,
  );
  const ascending = params.sort === "date_asc";

  // Each criterion knows both query-builder form (single-criterion path
  // and fallback) and its PostgREST `or()` fragment (union path).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  interface Criterion { orPart: string; apply: (query: any) => any }
  const criteria: Criterion[] = [];

  const validCategories = (params.categories ?? []).filter((id) => UTILITY_UUID_RE.test(id));
  if (validCategories.length > 0) {
    criteria.push({
      orPart: `category_id.in.(${validCategories.join(",")})`,
      apply: (q) => q.in("category_id", validCategories),
    });
  }

  const keywords = Array.from(
    new Set(
      [params.search, ...(params.searches ?? [])]
        .map((kw) => (typeof kw === "string" ? kw.trim() : ""))
        .filter((kw) => kw.length > 0),
    ),
  );
  for (const kw of keywords) {
    const tag = kw.startsWith("#") ? normalizeTag(kw) : null;
    if (tag) {
      criteria.push({
        orPart: `tags.cs.{${tag}}`,
        apply: (q) => q.contains("tags", [tag]),
      });
    } else {
      const pattern = `%${kw}%`;
      const quoted = pattern.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      criteria.push({
        orPart: `description.ilike."${quoted}"`,
        apply: (q) => q.ilike("description", pattern),
      });
    }
  }

  const validIds = (params.ids ?? []).filter((id) => UTILITY_UUID_RE.test(id));
  if (validIds.length > 0) {
    criteria.push({
      orPart: `id.in.(${validIds.join(",")})`,
      apply: (q) => q.in("id", validIds),
    });
  }

  if (criteria.length === 0) return [];

  const timeZone =
    params.startDate || params.endDate
      ? await resolveUserTimeZone({ supabase: supabase as never, userId: user.id })
      : undefined;

  // Fresh base query per execution. Deliberately synchronous (Supabase
  // builders are thenable — an async helper would execute the query).
  const buildQuery = () => {
    let query = supabase
      .from("transactions")
      .select(UTILITY_TX_SELECT)
      .eq("user_id", user.id)
      .eq("type", "expense");
    if (params.startDate && params.endDate) {
      const { startUtc, endUtcExclusive } = getLocalDateRangeBoundsUTC(
        params.startDate,
        params.endDate,
        timeZone,
      );
      query = query.gte("transaction_date", startUtc).lt("transaction_date", endUtcExclusive);
    } else if (params.startDate) {
      const { startUtc } = getLocalDateRangeBoundsUTC(params.startDate, params.startDate, timeZone);
      query = query.gte("transaction_date", startUtc);
    } else if (params.endDate) {
      const { endUtcExclusive } = getLocalDateRangeBoundsUTC(params.endDate, params.endDate, timeZone);
      query = query.lt("transaction_date", endUtcExclusive);
    }
    return query;
  };

  const runQuery = async (query: ReturnType<typeof buildQuery>) => {
    const { data, error } = await query
      .order("transaction_date", { ascending })
      .limit(safeLimit);
    return { data: (data ?? []) as unknown as UtilityExpenseTransaction[], error };
  };

  // Single criterion: exact legacy filter path. Multiple: one OR query.
  const primaryQuery =
    criteria.length === 1
      ? criteria[0].apply(buildQuery())
      : buildQuery().or(criteria.map((c) => c.orPart).join(","));
  const primary = await runQuery(primaryQuery);
  if (!primary.error) return primary.data;

  console.error("Error fetching utility expense transactions:", primary.error);
  // Throw (never surface the raw message) so callers show a sanitized
  // load-failed state instead of mistaking a DB failure for empty results.
  if (criteria.length === 1) {
    throw new Error("Failed to load utility expense transactions.");
  }

  // Fallback: the OR string was rejected (exotic keyword characters) —
  // run each criterion separately and dedupe, mirroring the old fan-out.
  const groups = await Promise.all(criteria.map((c) => runQuery(c.apply(buildQuery()))));
  const failedGroup = groups.find((g) => g.error);
  if (failedGroup) {
    console.error(
      "Error fetching utility expense transactions (fallback):",
      failedGroup.error,
    );
    throw new Error("Failed to load utility expense transactions.");
  }
  const byId = new Map<string, UtilityExpenseTransaction>();
  for (const group of groups) {
    for (const tx of group.data) {
      if (!byId.has(tx.id)) byId.set(tx.id, tx);
    }
  }
  const merged = Array.from(byId.values());
  merged.sort((a, b) =>
    ascending
      ? a.transaction_date.localeCompare(b.transaction_date)
      : b.transaction_date.localeCompare(a.transaction_date),
  );
  return merged.slice(0, safeLimit);
}

export async function getMostUsedCategoriesByAccount(): Promise<
  Record<string, string>
> {
  const { supabase, user } = await getAuthClient();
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
