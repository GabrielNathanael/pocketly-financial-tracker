"use server";

import { cache } from "react";
import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { Account, AccountType } from "@/types/database";
import { accountSchema } from "@/lib/validations/account";
import {
  getCleanDescription,
  getCleanTransferDescription,
} from "@/lib/utils/description";
import { getLocalDateRangeBoundsUTC } from "@/lib/utils/date";
import { getUserTimeZone } from "@/lib/utils/timezone-server";
import { getCachedAuthClient } from "@/lib/supabase/auth-cache";

// React cache(): memoized for the duration of ONE server request only.
// The (main) layout and the dashboard page both call getAccounts() during
// the same cold-start render; without this each call repeats the auth
// check + accounts query. A fresh request (soft nav, mutation refresh,
// another tab) always re-runs it, so balances are never served stale
// across visits.
const getAccountsCached = cache(async (): Promise<Account[]> => {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return [];
  const { data, error } = await supabase
    .from("accounts")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: true });

  if (error) {
    console.error("Error fetching accounts:", error);
    return [];
  }

  return (data as Account[]) || [];
});

export async function getAccounts(): Promise<Account[]> {
  return getAccountsCached();
}

export async function getAccountById(id: string): Promise<Account | null> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data, error } = await supabase
    .from("accounts")
    .select("*")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();

  if (error) return null;
  return data as Account;
}

function mapAccountCurrencyError(message: string) {
  if (/currencies|currency/i.test(message) && /foreign key|violat/i.test(message)) {
    return "Currency is not supported. Please choose a valid currency.";
  }
  return message;
}

export async function createAccount(input: {
  name: string;
  type: AccountType;
  currency: string;
  initialBalance: number;
  icon?: string | null;
  color?: string | null;
  /** Credit-card settings (migration 065); only persisted when type is credit_card. */
  creditLimit?: number | null;
  statementDay?: number | null;
  dueDay?: number | null;
  interestRateMonthly?: number;
  minPaymentPct?: number;
  lateFeePct?: number;
  lateFeeCap?: number;
}) {
  const validation = accountSchema.safeParse(input);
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

  const parsed = validation.data;
  // Credit-card settings only exist on credit_card accounts. For a new card,
  // missing billing days fall back to 1/15; rates, percentages and the cap
  // keep their DB defaults when the caller omits them.
  const creditCardColumns =
    parsed.type === "credit_card"
      ? {
          credit_limit: parsed.creditLimit ?? null,
          statement_day: parsed.statementDay ?? 1,
          due_day: parsed.dueDay ?? 15,
          ...(parsed.interestRateMonthly !== undefined
            ? { interest_rate_monthly: parsed.interestRateMonthly }
            : {}),
          ...(parsed.minPaymentPct !== undefined
            ? { min_payment_pct: parsed.minPaymentPct }
            : {}),
          ...(parsed.lateFeePct !== undefined
            ? { late_fee_pct: parsed.lateFeePct }
            : {}),
          ...(parsed.lateFeeCap !== undefined
            ? { late_fee_cap: parsed.lateFeeCap }
            : {}),
        }
      : {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from("accounts") as any)
    .insert({
      user_id: user.id,
      name: parsed.name,
      type: parsed.type,
      currency: parsed.currency,
      initial_balance: parsed.initialBalance,
      current_balance: parsed.initialBalance,
      icon: parsed.icon || "Wallet",
      color: parsed.color || "#3B82F6",
      is_active: true,
      ...creditCardColumns,
    })
    .select()
    .single();

  if (error) {
    return { error: mapAccountCurrencyError(error.message) };
  }

  revalidatePath("/accounts");
  revalidatePath("/");
  return { data };
}

export async function updateAccount(
  id: string,
  input: {
    name: string;
    type: AccountType;
    currency: string;
    initialBalance: number;
    icon?: string | null;
    color?: string | null;
    isActive?: boolean;
    /** Credit-card settings (migration 065); only persisted when type is credit_card. */
    creditLimit?: number | null;
    statementDay?: number | null;
    dueDay?: number | null;
    interestRateMonthly?: number;
    minPaymentPct?: number;
    lateFeePct?: number;
    lateFeeCap?: number;
  },
) {
  const validation = accountSchema.safeParse(input);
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
  const parsed = validation.data;

  // Changing currency (or leaving the investment type) while investment
  // holdings exist would silently re-denominate their stored nominal
  // amounts in the new currency — block it until positions are gone.
  const { data: existingAccount } = await supabase
    .from("accounts")
    .select("currency, type")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!existingAccount) return { error: "Akun tidak ditemukan" };
  const currencyChanged = parsed.currency !== existingAccount.currency;
  const typeChangedAway = parsed.type !== existingAccount.type && parsed.type !== "investment";
  if (currencyChanged || typeChangedAway) {
    let holdingCount = 0;
    for (const table of ["stock_holdings", "crypto_holdings", "etf_holdings"] as const) {
      const { count } = await supabase
        .from(table)
        .select("*", { count: "exact", head: true })
        .eq("account_id", id)
        .eq("user_id", user.id);
      holdingCount += count ?? 0;
    }
    const { count: assetCount } = await supabase
      .from("investment_assets")
      .select("*", { count: "exact", head: true })
      .eq("account_id", id)
      .eq("user_id", user.id)
      .eq("status", "active");
    holdingCount += assetCount ?? 0;
    if (holdingCount > 0) {
      return {
        error: currencyChanged
          ? "Mata uang akun tidak dapat diubah karena akun masih memiliki kepemilikan investasi."
          : "Tipe akun tidak dapat diubah dari investment karena akun masih memiliki kepemilikan investasi.",
      };
    }
  }

  // Credit-card settings follow the account only while it stays a credit
  // card: switching the type away leaves the stored values untouched, and
  // fields the caller did not send are never overwritten.
  const creditCardColumns =
    parsed.type === "credit_card"
      ? {
          ...(parsed.creditLimit !== undefined
            ? { credit_limit: parsed.creditLimit }
            : {}),
          ...(parsed.statementDay !== undefined
            ? { statement_day: parsed.statementDay }
            : {}),
          ...(parsed.dueDay !== undefined ? { due_day: parsed.dueDay } : {}),
          ...(parsed.interestRateMonthly !== undefined
            ? { interest_rate_monthly: parsed.interestRateMonthly }
            : {}),
          ...(parsed.minPaymentPct !== undefined
            ? { min_payment_pct: parsed.minPaymentPct }
            : {}),
          ...(parsed.lateFeePct !== undefined
            ? { late_fee_pct: parsed.lateFeePct }
            : {}),
          ...(parsed.lateFeeCap !== undefined
            ? { late_fee_cap: parsed.lateFeeCap }
            : {}),
        }
      : {};

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase.from("accounts") as any)
    .update({
      name: parsed.name,
      type: parsed.type,
      currency: parsed.currency,
      icon: parsed.icon,
      color: parsed.color,
      is_active: input.isActive ?? true,
      ...creditCardColumns,
    })
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) {
    return { error: mapAccountCurrencyError(error.message) };
  }

  revalidatePath("/accounts");
  revalidatePath(`/accounts/${id}`);
  revalidatePath("/");
  return { success: true };
}

export async function setDefaultAccount(accountId: string | null) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  // Reset semua dulu
  await supabase
    .from("accounts")
    .update({ is_default: false })
    .eq("user_id", user.id);

  // Set yang baru kalau ada
  if (accountId) {
    const { error } = await supabase
      .from("accounts")
      .update({ is_default: true })
      .eq("id", accountId)
      .eq("user_id", user.id);

    if (error) return { error: error.message };
  }

  revalidatePath("/accounts");
  revalidatePath("/");
  return { success: true };
}

export async function deleteAccount(id: string, language: "id" | "en" = "id") {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };
  const en = language === "en";

  const { count: txCount } = await supabase
    .from("transactions")
    .select("*", { count: "exact", head: true })
    .eq("account_id", id)
    .eq("user_id", user.id);

  if (txCount && txCount > 0) {
    return {
      error: en
        ? `This account can't be deleted because it still has ${txCount} transaction record(s). Delete or move those transactions first.`
        : `Akun ini tidak dapat dihapus karena masih memiliki ${txCount} riwayat transaksi. Hapus atau pindahkan riwayat transaksi terlebih dahulu.`,
    };
  }

  // Split-payment legs (migration 056): an account can appear in a
  // transaction only as a secondary leg; deleting it would cascade-delete
  // that leg and leave the parent total unmatched, so block here too.
  const { count: splitCount } = await supabase
    .from("transaction_splits")
    .select("*", { count: "exact", head: true })
    .eq("account_id", id)
    .eq("user_id", user.id);

  if (splitCount && splitCount > 0) {
    return {
      error: en
        ? `This account can't be deleted because it's still used in ${splitCount} split-payment transaction(s). Delete those transactions first.`
        : `Akun ini tidak dapat dihapus karena masih dipakai dalam ${splitCount} transaksi split payment. Hapus transaksi terkait terlebih dahulu.`,
    };
  }

  // A pinned template can reference this account even with zero
  // transactions; deleting would cascade-delete the pin silently (FK).
  const { count: pinCount } = await supabase
    .from("pinned_templates")
    .select("*", { count: "exact", head: true })
    .eq("account_id", id)
    .eq("user_id", user.id);

  if (pinCount && pinCount > 0) {
    return {
      error: en
        ? `This account can't be deleted because it's still used by ${pinCount} quick-add pin(s). Remove those pins first.`
        : `Akun ini tidak dapat dihapus karena masih digunakan oleh ${pinCount} sematan transaksi cepat. Hapus sematan terkait terlebih dahulu.`,
    };
  }

  // Investment history must not cascade-delete silently (holdings and
  // trades both FK to this account with ON DELETE CASCADE).
  for (const table of [
    "stock_holdings",
    "crypto_holdings",
    "etf_holdings",
    "stock_trades",
    "crypto_trades",
    "etf_trades",
    "legacy_investment_incomes",
    "investment_assets",
    "investment_asset_events",
  ] as const) {
    const { count } = await supabase
      .from(table)
      .select("*", { count: "exact", head: true })
      .eq("account_id", id)
      .eq("user_id", user.id);
    if (count && count > 0) {
      return {
        error: en
          ? `This account can't be deleted because it still has ${count} investment record(s). Close or move those investment positions first.`
          : `Akun ini tidak dapat dihapus karena masih memiliki ${count} catatan investasi. Selesaikan atau pindahkan posisi investasinya dahulu.`,
      };
    }
  }

  // Credit card statements must not cascade-delete silently (the FK is
  // ON DELETE CASCADE): a card with billing history cannot just vanish.
  const { count: statementCount } = await supabase
    .from("credit_card_statements")
    .select("*", { count: "exact", head: true })
    .eq("account_id", id)
    .eq("user_id", user.id);

  if (statementCount && statementCount > 0) {
    return {
      error: en
        ? `This account can't be deleted because it still has ${statementCount} credit card statement record(s).`
        : `Akun ini tidak dapat dihapus karena masih memiliki ${statementCount} riwayat tagihan kartu kredit.`,
    };
  }

  const { error } = await supabase.from("accounts").delete().eq("id", id).eq("user_id", user.id);

  if (error) {
    return { error: error.message };
  }

  revalidatePath("/accounts");
  revalidatePath("/");
  return { success: true };
}

export interface AccountMutation {
  id: string;
  date: string;
  /** Real creation instant; `date` is the ledger date (noon-anchored). */
  createdAt?: string;
  type: "income" | "expense" | "transfer_in" | "transfer_out";
  amount: number;
  currency: string;
  title: string;
  description?: string | null;
  counterpartyOrCategory?: string;
  color?: string | null;
  icon?: string | null;
  isCross?: boolean;
  exchangeRateUsed?: number;
  counterpartyCurrency?: string;
  receivedAmount?: number;
  /** Transfer fee charged to the source account (migration 107 RPC). */
  feeAmount?: number;
  feeCurrency?: string;
}

export async function adjustAccountBalance(input: {
  accountId: string;
  newRealBalance: number;
  notes?: string | null;
  language?: string;
}) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  // 1. Fetch current account
  const { data: account, error: accErr } = await supabase
    .from("accounts")
    .select("id, name, currency, current_balance")
    .eq("id", input.accountId)
    .eq("user_id", user.id)
    .single();

  if (accErr || !account) {
    return { error: "Account not found" };
  }

  const currentBal = Number(account.current_balance) || 0;
  const targetBal = Number(input.newRealBalance);
  const diff = targetBal - currentBal;

  if (Math.abs(diff) < 0.0001) {
    return {
      error: "Saldo riil sama dengan saldo tercatat (tidak ada selisih).",
    };
  }

  // 2. Find or create Discrepancy category matching the transaction type
  const txType = diff > 0 ? "income" : "expense";
  const absAmount = Math.abs(diff);

  let { data: cat } = await supabase
    .from("categories")
    .select("id")
    .eq("user_id", user.id)
    .eq("name", "Discrepancy")
    .eq("type", txType)
    .limit(1)
    .maybeSingle();

  if (!cat) {
    // Fallback: look for generic Discrepancy regardless of type
    const { data: genericCat } = await supabase
      .from("categories")
      .select("id")
      .eq("user_id", user.id)
      .eq("name", "Discrepancy")
      .limit(1)
      .maybeSingle();

    cat = genericCat;
  }

  if (!cat) {
    // Fallback: look for Other Income / Other Expense
    const fallbackName = txType === "income" ? "Other Income" : "Other Expense";
    const { data: fallbackCat } = await supabase
      .from("categories")
      .select("id")
      .eq("user_id", user.id)
      .eq("name", fallbackName)
      .limit(1)
      .maybeSingle();

    cat = fallbackCat;
  }

  if (!cat) {
    const { data: anyCat } = await supabase
      .from("categories")
      .select("id")
      .eq("user_id", user.id)
      .eq("type", txType)
      .limit(1)
      .maybeSingle();
    cat = anyCat;
  }

  if (!cat?.id) {
    return { error: "Kategori transaksi tidak ditemukan." };
  }

  // 3. Create adjustment transaction
  const noteSuffix = input.notes?.trim() ? ` - ${input.notes.trim()}` : "";
  const isEn = input.language === "en";
  const desc = isEn
    ? `Balance Correction (${account.name})${noteSuffix}`
    : `Koreksi Saldo Fisik (${account.name})${noteSuffix}`;

  const { error: txErr } = await supabase.from("transactions").insert({
    user_id: user.id,
    account_id: account.id,
    category_id: cat.id,
    type: txType,
    amount: absAmount,
    currency: account.currency,
    description: desc,
    transaction_date: new Date().toISOString(),
  });

  if (txErr) {
    return { error: txErr.message };
  }

  revalidatePath("/accounts");
  revalidatePath(`/accounts/${input.accountId}`);
  revalidatePath("/dashboard");
  revalidatePath("/transactions");
  revalidatePath("/reports");
  revalidatePath("/net-worth");
  revalidatePath("/");

  return { success: true, diff };
}

async function getAccountMutationsLegacy(
  accountId: string,
  options: {
    limit?: number;
    offset?: number;
    start?: string;
    end?: string;
  } = {},
): Promise<{ mutations: AccountMutation[]; total: number }> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { mutations: [], total: 0 };
  const limit = options.limit ?? 50;
  const offset = options.offset ?? 0;
  // Over-fetch per source table: the merged top (offset+limit) items
  // are guaranteed within the top (offset+limit) of each sublist.
  const fetchLimit = offset + limit;

  // Optional date filter (YYYY-MM-DD in user's timezone)
  let startUtc: string | null = null;
  let endUtcExclusive: string | null = null;
  if (options.start || options.end) {
    const timeZone = await getUserTimeZone();
    const bounds = getLocalDateRangeBoundsUTC(
      options.start || options.end || "",
      options.end || options.start || "",
      timeZone,
    );
    if (options.start) startUtc = bounds.startUtc;
    if (options.end) endUtcExclusive = bounds.endUtcExclusive;
  }

  // Transaction legs first (migration 056): an account's mutation amount is
  // its leg amount, including when it is only a secondary split leg. Falls
  // back to the legacy primary-account query pre-migration.
  type LegacyTxRow = {
    id: string;
    amount: number;
    currency: string;
    type: string;
    description: string | null;
    transaction_date: string;
    created_at: string;
    categories: { name?: string; icon?: string } | null;
  };
  let txs: LegacyTxRow[] | null = null;
  let txCount: number | null = null;
  {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let splitQuery: any = supabase
      .from("transaction_splits")
      .select(
        "amount, currency, transactions!inner(id, type, description, transaction_date, created_at, categories(name, icon))",
        { count: "exact" },
      )
      .eq("account_id", accountId)
      .eq("user_id", user.id)
      .order("transaction_date", { foreignTable: "transactions", ascending: false })
      .limit(fetchLimit);
    if (startUtc) splitQuery = splitQuery.gte("transactions.transaction_date", startUtc);
    if (endUtcExclusive)
      splitQuery = splitQuery.lt("transactions.transaction_date", endUtcExclusive);
    const splitResult = await splitQuery;
    if (!splitResult.error && splitResult.data) {
      txCount = splitResult.count;
      txs = (splitResult.data as unknown as Array<{
        amount: number;
        currency: string;
        transactions: Omit<LegacyTxRow, "amount" | "currency">;
      }>).map((row) => ({
        id: row.transactions.id,
        amount: Number(row.amount),
        currency: row.currency,
        type: row.transactions.type,
        description: row.transactions.description,
        transaction_date: row.transactions.transaction_date,
        created_at: row.transactions.created_at,
        categories: row.transactions.categories,
      }));
    }
  }
  if (!txs) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let txQuery: any = (supabase.from("transactions") as any)
      .select(
        "id, amount, currency, type, description, transaction_date, created_at, categories(name, icon)",
        { count: "exact" },
      )
      .eq("account_id", accountId)
      .eq("user_id", user.id)
      .order("transaction_date", { ascending: false })
      .limit(fetchLimit);
    if (startUtc) txQuery = txQuery.gte("transaction_date", startUtc);
    if (endUtcExclusive) txQuery = txQuery.lt("transaction_date", endUtcExclusive);
    const legacyResult = await txQuery;
    txs = (legacyResult.data ?? []) as LegacyTxRow[];
    txCount = legacyResult.count;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let outQuery: any = (supabase.from("transfers") as any)
    .select(
      "id, amount, fee_amount, fee_currency, from_currency, to_currency, exchange_rate_used, description, transfer_date, created_at, to_account:accounts!transfers_to_account_id_fkey(name)",
      { count: "exact" },
    )
    .eq("from_account_id", accountId)
    .eq("user_id", user.id)
    .order("transfer_date", { ascending: false })
    .limit(fetchLimit);
  if (startUtc) outQuery = outQuery.gte("transfer_date", startUtc);
  if (endUtcExclusive) outQuery = outQuery.lt("transfer_date", endUtcExclusive);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let inQuery: any = (supabase.from("transfers") as any)
    .select(
      "id, amount, fee_amount, fee_currency, from_currency, to_currency, exchange_rate_used, description, transfer_date, created_at, from_account:accounts!transfers_from_account_id_fkey(name)",
      { count: "exact" },
    )
    .eq("to_account_id", accountId)
    .eq("user_id", user.id)
    .order("transfer_date", { ascending: false })
    .limit(fetchLimit);
  if (startUtc) inQuery = inQuery.gte("transfer_date", startUtc);
  if (endUtcExclusive) inQuery = inQuery.lt("transfer_date", endUtcExclusive);

  const [
    { data: transfersOut, count: outCount },
    { data: transfersIn, count: inCount },
  ] = await Promise.all([outQuery, inQuery]);

  const total = (txCount ?? 0) + (outCount ?? 0) + (inCount ?? 0);

  const mutations: AccountMutation[] = [];

  if (txs) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const t of txs as any[]) {
      const cat = t.categories;
      mutations.push({
        id: t.id,
        date: t.transaction_date,
        createdAt: t.created_at,
        type: t.type as "income" | "expense",
        amount: Number(t.amount),
        currency: t.currency,
        title: cat?.name || (t.type === "income" ? "Income" : "Expense"),
        description: getCleanDescription(t.description),
        counterpartyOrCategory: cat?.name,
        icon: cat?.icon,
      });
    }
  }

  if (transfersOut) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const t of transfersOut as any[]) {
      const toAcc = t.to_account;
      const isCross = t.from_currency !== t.to_currency;
      const rate = Number(t.exchange_rate_used) || 1;
      const receivedAmt = Number(t.amount) * rate;
      mutations.push({
        id: t.id,
        date: t.transfer_date,
        createdAt: t.created_at,
        type: "transfer_out",
        amount: Number(t.amount),
        currency: t.from_currency,
        title: isCross
          ? `Tukar Valas ke ${toAcc?.name || "Akun"}`
          : `Transfer ke ${toAcc?.name || "Akun"}`,
        description: getCleanTransferDescription(t.description),
        counterpartyOrCategory: toAcc?.name || "Akun",
        color: "#6366F1",
        icon: "ArrowUpRight",
        isCross,
        exchangeRateUsed: rate,
        counterpartyCurrency: t.to_currency,
        receivedAmount: receivedAmt,
        feeAmount: Number(t.fee_amount) || 0,
        feeCurrency: t.fee_currency ?? undefined,
      });
    }
  }

  if (transfersIn) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const t of transfersIn as any[]) {
      const fromAcc = t.from_account;
      const isCross = t.from_currency !== t.to_currency;
      const rate = Number(t.exchange_rate_used) || 1;
      const inAmount = Number(t.amount) * rate;
      mutations.push({
        id: t.id,
        date: t.transfer_date,
        createdAt: t.created_at,
        type: "transfer_in",
        amount: inAmount,
        currency: t.to_currency,
        title: isCross
          ? `Tukar Valas dari ${fromAcc?.name || "Akun"}`
          : `Transfer dari ${fromAcc?.name || "Akun"}`,
        description: getCleanTransferDescription(t.description),
        counterpartyOrCategory: fromAcc?.name || "Akun",
        color: "#10B981",
        icon: "ArrowDownLeft",
        isCross,
        exchangeRateUsed: rate,
        counterpartyCurrency: t.from_currency,
        receivedAmount: inAmount,
        feeAmount: Number(t.fee_amount) || 0,
        feeCurrency: t.fee_currency ?? undefined,
      });
    }
  }

  mutations.sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
  );

  return { mutations: mutations.slice(offset, offset + limit), total };
}

/**
 * Unified account ledger with DB-side pagination (migration 040):
 * UNION of transactions + transfers in/out, ordered and paginated in
 * Postgres — one page of rows plus the exact total, instead of fetching
 * the top (offset+limit) rows from each of three tables and merging in
 * memory. Title/description mapping below mirrors the legacy path
 * exactly; any RPC failure falls back to it.
 */
export async function getAccountMutations(
  accountId: string,
  options: {
    limit?: number;
    offset?: number;
    start?: string;
    end?: string;
  } = {},
): Promise<{ mutations: AccountMutation[]; total: number }> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { mutations: [], total: 0 };

  const limit = options.limit ?? 50;
  const offset = options.offset ?? 0;

  let startUtc: string | null = null;
  let endUtcExclusive: string | null = null;
  if (options.start || options.end) {
    const timeZone = await getUserTimeZone();
    const bounds = getLocalDateRangeBoundsUTC(
      options.start || options.end || "",
      options.end || options.start || "",
      timeZone,
    );
    if (options.start) startUtc = bounds.startUtc;
    if (options.end) endUtcExclusive = bounds.endUtcExclusive;
  }

  try {
    const { data, error } = await (
      supabase.rpc as unknown as (
        fn: string,
        args: Record<string, unknown>,
      ) => Promise<{
        data: Array<{
          id: string | null;
          mutation_date: string;
          mutation_created_at: string;
          type: string;
          amount: number | string;
          currency: string;
          description: string | null;
          category_name: string | null;
          category_icon: string | null;
          counterparty_name: string | null;
          exchange_rate_used: number | string | null;
          counterparty_currency: string | null;
          fee_amount?: number | string | null;
          fee_currency?: string | null;
          total_count: number | string;
        }> | null;
        error: unknown;
      }>
    )("get_account_mutations", {
      p_account_id: accountId,
      p_start: startUtc,
      p_end: endUtcExclusive,
      p_offset: offset,
      p_limit: limit,
    });

    if (!error && data) {
      const total = data.length > 0 ? Number(data[0].total_count) || 0 : 0;
      const mutations: AccountMutation[] = [];
      for (const row of data) {
        if (!row.id) continue;
        if (row.type === "transfer_out" || row.type === "transfer_in") {
          const isCross = row.currency !== row.counterparty_currency;
          const rate = Number(row.exchange_rate_used) || 1;
          const receivedAmt =
            row.type === "transfer_out" ? Number(row.amount) * rate : Number(row.amount);
          mutations.push({
            id: row.id,
            date: row.mutation_date,
            createdAt: row.mutation_created_at,
            type: row.type,
            amount: Number(row.amount),
            currency: row.currency,
            title:
              row.type === "transfer_out"
                ? isCross
                  ? `Tukar Valas ke ${row.counterparty_name || "Akun"}`
                  : `Transfer ke ${row.counterparty_name || "Akun"}`
                : isCross
                  ? `Tukar Valas dari ${row.counterparty_name || "Akun"}`
                  : `Transfer dari ${row.counterparty_name || "Akun"}`,
            description: getCleanTransferDescription(row.description),
            counterpartyOrCategory: row.counterparty_name || "Akun",
            color: row.type === "transfer_out" ? "#6366F1" : "#10B981",
            icon: row.type === "transfer_out" ? "ArrowUpRight" : "ArrowDownLeft",
            isCross,
            exchangeRateUsed: rate,
            counterpartyCurrency: row.counterparty_currency ?? undefined,
            receivedAmount: receivedAmt,
            feeAmount: row.fee_amount != null ? Number(row.fee_amount) : undefined,
            feeCurrency: row.fee_currency ?? undefined,
          });
        } else {
          mutations.push({
            id: row.id,
            date: row.mutation_date,
            createdAt: row.mutation_created_at,
            type: row.type as "income" | "expense",
            amount: Number(row.amount),
            currency: row.currency,
            title: row.category_name || (row.type === "income" ? "Income" : "Expense"),
            description: getCleanDescription(row.description),
            counterpartyOrCategory: row.category_name ?? undefined,
            icon: row.category_icon,
          });
        }
      }
      return { mutations, total };
    }
  } catch {
    // Fall through to the legacy implementation below.
  }

  return getAccountMutationsLegacy(accountId, options);
}
