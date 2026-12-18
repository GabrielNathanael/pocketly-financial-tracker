"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { EnrichedTransfer, AccountType, CurrencyCode } from "@/types/database";
import { canGoNegative } from "@/lib/utils/balance-guard";
import { normalizeCurrencyCodeStrict } from "@/lib/constants/currencies";
import { transferSchema, updateTransferSchema } from "@/lib/validations/transfer";
import { formatCurrency, roundMoney, convertAmountSafe, type ForexRatesMap } from "@/lib/utils/currency";
import { getLatestForexRatesMeta } from "@/actions/exchange-rate";
import { getLocalDateRangeBoundsUTC, zonedDateToUtc } from "@/lib/utils/date";
import { getUserTimeZone } from "@/lib/utils/timezone-server";
import { getCachedAuthClient } from "@/lib/supabase/auth-cache";

/** Plain YYYY-MM-DD inputs anchor at noon in the effective timezone. */
async function normalizeTransferDate(value?: string | null): Promise<string> {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return new Date().toISOString();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return zonedDateToUtc(trimmed, await getUserTimeZone(), 12, 0, 0);
  }
  return trimmed;
}

type TransferInput = {
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  receivedAmount?: number;
  transferFee?: number;
  feeCurrency?: string;
  feeMode?: "added_to_source";
  exchangeRateUsed?: number;
  exchangeRateAsOf?: string | null;
  exchangeRateSource?: string | null;
  description?: string | null;
  transferDate: string;
  transferDateLocal: string;
};

type TransferAccount = {
  id: string;
  name: string;
  currency: string;
  current_balance: number | string;
  /** Credit cards are liabilities and may go negative as a source. */
  type: AccountType;
};

function normalizeCurrency(code: string | null | undefined): CurrencyCode {
  const normalized = normalizeCurrencyCodeStrict(typeof code === "string" ? code : code == null ? null : String(code));
  if (!normalized) {
    throw new Error("Invalid or missing currency code on account/transfer data.");
  }
  return normalized as CurrencyCode;
}

function toPositiveRate(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function revalidateTransferViews() {
  revalidatePath("/accounts");
  revalidatePath("/dashboard");
  revalidatePath("/transactions");
  revalidatePath("/reports");
  revalidatePath("/net-worth");
  revalidatePath("/");
}

async function resolveTransferRateContext(input: {
  fromCurrency: CurrencyCode;
  toCurrency: CurrencyCode;
  exchangeRateAsOf?: string | null;
  exchangeRateSource?: string | null;
}) {
  if (input.fromCurrency === input.toCurrency) {
    return {
      asOf: null as string | null,
      source: null as string | null,
      rates: null as ForexRatesMap | null,
    };
  }

  try {
    const meta = await getLatestForexRatesMeta();
    return {
      asOf: input.exchangeRateAsOf ?? meta.asOf ?? meta.fetchedAt ?? null,
      source: input.exchangeRateSource ?? meta.source ?? "open.er-api",
      rates: (meta.rates ?? null) as ForexRatesMap | null,
    };
  } catch (error) {
    console.error("Failed to resolve forex rate metadata:", error);
    return {
      asOf: input.exchangeRateAsOf ?? null,
      source: input.exchangeRateSource ?? null,
      rates: null as ForexRatesMap | null,
    };
  }
}

async function getOwnedAccount(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId: string,
  accountId: string,
) {
  const { data, error } = await supabase
    .from("accounts")
    .select("id, name, currency, current_balance, type")
    .eq("id", accountId)
    .eq("user_id", userId)
    .single();

  if (error || !data) return null;
  return data as TransferAccount;
}

async function findTransferFeeCategoryId(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId: string,
) {
  const { data: exact } = await supabase
    .from("categories")
    .select("id")
    .eq("user_id", userId)
    .eq("name", "Transfer Fee")
    .eq("type", "expense")
    .limit(1)
    .maybeSingle();
  if (exact?.id) return exact.id as string;

  const { data: fallback } = await supabase
    .from("categories")
    .select("id")
    .eq("user_id", userId)
    .in("name", ["Transfer", "Other Expense"])
    .eq("type", "expense")
    .limit(1)
    .maybeSingle();
  return (fallback?.id as string | undefined) ?? null;
}

async function findLinkedFeeTransactions(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId: string,
  transferId: string,
) {
  const { data } = await supabase
    .from("transactions")
    .select("id, amount, currency, account_id, category_id, description, transaction_date")
    .eq("user_id", userId)
    .eq("transfer_id", transferId)
    .eq("type", "expense");
  return (data ?? []) as Array<{
    id: string;
    amount: number | string;
    currency: string;
    account_id: string;
    category_id: string | null;
    description: string | null;
    transaction_date: string;
  }>;
}

function computeTransferAmounts(input: {
  amount: number;
  receivedAmount?: number;
  fromCurrency: CurrencyCode;
  toCurrency: CurrencyCode;
  exchangeRateUsed?: number;
  rates?: ForexRatesMap | null;
}) {
  const amount = roundMoney(input.amount, input.fromCurrency);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { error: "Jumlah transfer harus lebih dari 0." as const };
  }

  if (input.fromCurrency === input.toCurrency) {
    return {
      amount,
      netAmount: amount,
      effectiveRate: 1,
    };
  }

  let received: number;
  if (input.receivedAmount !== undefined) {
    received = roundMoney(input.receivedAmount, input.toCurrency);
  } else {
    const converted = input.rates
      ? convertAmountSafe(amount, input.fromCurrency, input.toCurrency, input.rates)
      : null;
    if (converted === null) {
      return {
        error:
          "Kurs transfer tidak tersedia untuk pasangan mata uang ini. Coba muat ulang kurs atau masukkan nominal diterima secara manual." as const,
      };
    }
    received = roundMoney(converted, input.toCurrency);
  }

  if (!Number.isFinite(received) || received <= 0) {
    return { error: "Nominal diterima harus lebih dari 0." as const };
  }

  const effectiveRate = received / amount;
  if (!Number.isFinite(effectiveRate) || effectiveRate <= 0) {
    return { error: "Kurs transfer harus lebih dari 0." as const };
  }

  return {
    amount,
    netAmount: received,
    effectiveRate,
  };
}

async function syncTransferFeeTransaction(params: {
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>;
  userId: string;
  transferId: string;
  fromAccountId: string;
  fromAccountName: string;
  toAccountName: string;
  fee: number;
  feeCurrency: CurrencyCode;
  description: string | null;
  transactionDate: string;
}) {
  const {
    supabase,
    userId,
    transferId,
    fromAccountId,
    toAccountName,
    fee,
    feeCurrency,
    description,
    transactionDate,
  } = params;

  const existing = await findLinkedFeeTransactions(supabase, userId, transferId);

  if (fee <= 0) {
    if (existing.length > 0) {
      const { error } = await supabase
        .from("transactions")
        .delete()
        .eq("user_id", userId)
        .in(
          "id",
          existing.map((tx) => tx.id),
        );
      if (error) return { error: error.message };
    }
    return { success: true as const };
  }

  const categoryId = await findTransferFeeCategoryId(supabase, userId);
  if (!categoryId) {
    return {
      error:
        "Biaya transfer tidak dapat dicatat: kategori 'Transfer Fee' / 'Transfer' / 'Other Expense' tidak ditemukan.",
    };
  }

  const feeDescription = `Biaya Admin Transfer ke ${toAccountName}${description ? ` (${description})` : ""}`;
  const payload = {
    user_id: userId,
    account_id: fromAccountId,
    category_id: categoryId,
    transfer_id: transferId,
    type: "expense" as const,
    amount: fee,
    currency: feeCurrency,
    description: feeDescription,
    transaction_date: transactionDate,
  };

  if (existing.length > 0) {
    const [primary, ...duplicates] = existing;
    const { error: updateError } = await supabase
      .from("transactions")
      .update(payload)
      .eq("id", primary.id)
      .eq("user_id", userId);
    if (updateError) return { error: updateError.message };

    if (duplicates.length > 0) {
      const { error: dupDeleteError } = await supabase
        .from("transactions")
        .delete()
        .eq("user_id", userId)
        .in(
          "id",
          duplicates.map((tx) => tx.id),
        );
      if (dupDeleteError) return { error: dupDeleteError.message };
    }

    return { success: true as const };
  }

  const { error: insertError } = await supabase.from("transactions").insert(payload);
  if (insertError) return { error: insertError.message };
  return { success: true as const };
}

export async function getTransfers(accountIds?: string[]): Promise<EnrichedTransfer[]> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  let query = supabase
    .from("transfers")
    .select(
      `
      *,
      from_account:accounts!transfers_from_account_id_fkey(*),
      to_account:accounts!transfers_to_account_id_fkey(*)
    `,
    )
    .eq("user_id", user.id)
    .order("transfer_date", { ascending: false });

  // Optional server-side scope (e.g. only transfers touching investment
  // accounts) instead of transferring every transfer then filtering in
  // the client. IDs are validated UUIDs before interpolation.
  if (accountIds !== undefined) {
    const ids = accountIds.filter((id) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id),
    );
    if (ids.length === 0) return [];
    query = query.or(
      `from_account_id.in.(${ids.join(",")}),to_account_id.in.(${ids.join(",")})`,
    );
  }

  const { data, error } = await query;

  if (error) {
    console.error("Error fetching transfers:", error);
    return [];
  }

  return (data as unknown as EnrichedTransfer[]) || [];
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * One page of the global transfer history, filtered in the database.
 * Kept separate from getTransfers() (which other modules use to load a
 * complete, already-scoped list).
 */
export async function getTransferHistoryPage(
  options: {
    accountId?: string | null;
    start?: string | null;
    end?: string | null;
    page?: number;
    pageSize?: number;
  } = {},
): Promise<{ transfers: EnrichedTransfer[]; total: number }> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { transfers: [], total: 0 };

  const pageSize = Math.min(Math.max(Math.trunc(options.pageSize ?? 20), 1), 50);
  const page = Math.max(Math.trunc(options.page ?? 1), 1);
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = supabase
    .from("transfers")
    .select(
      `
      *,
      from_account:accounts!transfers_from_account_id_fkey(*),
      to_account:accounts!transfers_to_account_id_fkey(*)
    `,
      { count: "exact" },
    )
    .eq("user_id", user.id)
    .order("transfer_date", { ascending: false })
    .order("created_at", { ascending: false })
    .range(from, to);

  const accountId = options.accountId?.trim();
  if (accountId && UUID_RE.test(accountId)) {
    query = query.or(
      `from_account_id.eq.${accountId},to_account_id.eq.${accountId}`,
    );
  }

  const isDate = (value?: string | null): value is string =>
    Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));
  const start = options.start?.trim();
  const end = options.end?.trim();
  if (isDate(start) || isDate(end)) {
    const timeZone = await getUserTimeZone();
    const bounds = getLocalDateRangeBoundsUTC(
      start || end || "",
      end || start || "",
      timeZone,
    );
    if (isDate(start)) query = query.gte("transfer_date", bounds.startUtc);
    if (isDate(end)) query = query.lt("transfer_date", bounds.endUtcExclusive);
  }

  const { data, error, count } = await query;
  if (error) {
    console.error("Error fetching transfer history:", error);
    return { transfers: [], total: 0 };
  }

  return {
    transfers: (data as unknown as EnrichedTransfer[]) || [],
    total: count ?? 0,
  };
}

export async function getTransferById(id: string): Promise<EnrichedTransfer | null> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data, error } = await supabase
    .from("transfers")
    .select(
      `
      *,
      from_account:accounts!transfers_from_account_id_fkey(*),
      to_account:accounts!transfers_to_account_id_fkey(*)
    `,
    )
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (error || !data) return null;
  return data as unknown as EnrichedTransfer;
}

export async function createTransfer(input: TransferInput) {
  const validation = transferSchema.safeParse(input);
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

  const fromAcc = await getOwnedAccount(supabase, user.id, input.fromAccountId);
  const toAcc = await getOwnedAccount(supabase, user.id, input.toAccountId);
  if (!fromAcc || !toAcc) {
    return { error: "Akun pengirim atau penerima tidak ditemukan" };
  }

  const fromCurrency = normalizeCurrency(fromAcc.currency);
  const toCurrency = normalizeCurrency(toAcc.currency);
  const fee = roundMoney(Number(input.transferFee) || 0, fromCurrency);
  if (fee < 0) return { error: "Biaya transfer tidak boleh negatif." };

  const rateContext = await resolveTransferRateContext({
    fromCurrency,
    toCurrency,
    exchangeRateAsOf: input.exchangeRateAsOf,
    exchangeRateSource: input.exchangeRateSource,
  });

  const amounts = computeTransferAmounts({
    amount: input.amount,
    receivedAmount: input.receivedAmount,
    fromCurrency,
    toCurrency,
    exchangeRateUsed: input.exchangeRateUsed,
    rates: rateContext.rates,
  });
  if ("error" in amounts) return { error: amounts.error };

  const fromBal = roundMoney(Number(fromAcc.current_balance) || 0, fromCurrency);
  const totalDeducted = roundMoney(amounts.amount + fee, fromCurrency);
  // Credit cards are liabilities: the source balance may go negative.
  if (!canGoNegative(fromAcc.type) && fromBal - totalDeducted < 0) {
    return {
      error: `Saldo akun asal (${fromAcc.name}) tidak mencukupi untuk transfer & biaya admin. (Tersedia: ${formatCurrency(fromBal, fromCurrency)}, Diperlukan: ${formatCurrency(totalDeducted, fromCurrency)})`,
    };
  }

  const transferDate = await normalizeTransferDate(input.transferDate);
  const description = input.description?.trim() || null;
  const feeCurrency = fromCurrency; // fee is charged from source account

  const { data, error } = await supabase
    .from("transfers")
    .insert({
      user_id: user.id,
      from_account_id: input.fromAccountId,
      to_account_id: input.toAccountId,
      amount: amounts.amount,
      from_currency: fromCurrency,
      to_currency: toCurrency,
      exchange_rate_used: amounts.effectiveRate,
      exchange_rate_as_of: rateContext.asOf,
      exchange_rate_source: rateContext.source,
      fee_amount: fee,
      fee_currency: feeCurrency,
      fee_mode: "added_to_source",
      net_amount: amounts.netAmount,
      description,
      transfer_date: transferDate,
    })
    .select(
      `*, from_account:accounts!transfers_from_account_id_fkey(*), to_account:accounts!transfers_to_account_id_fkey(*)`,
    )
    .single();

  if (error || !data) {
    return { error: error?.message || "Gagal membuat transfer." };
  }

  const transferId = (data as { id: string }).id;
  if (fee > 0) {
    const feeSync = await syncTransferFeeTransaction({
      supabase,
      userId: user.id,
      transferId,
      fromAccountId: input.fromAccountId,
      fromAccountName: fromAcc.name,
      toAccountName: toAcc.name,
      fee,
      feeCurrency,
      description,
      transactionDate: (data as { transfer_date?: string }).transfer_date || transferDate,
    });

    if ("error" in feeSync) {
      // Compensating rollback: remove transfer if fee tx cannot be recorded.
      await supabase.from("transfers").delete().eq("id", transferId).eq("user_id", user.id);
      return { error: feeSync.error };
    }
  }

  revalidateTransferViews();
  return { data };
}

export async function updateTransfer(id: string, input: TransferInput) {
  const validation = updateTransferSchema.safeParse(input);
  if (!validation.success) {
    const firstIssue = validation.error.issues[0];
    return { error: firstIssue?.message || "Invalid input" };
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const { data: existingRaw, error: existingErr } = await supabase
    .from("transfers")
    .select(
      `*, from_account:accounts!transfers_from_account_id_fkey(*), to_account:accounts!transfers_to_account_id_fkey(*)`,
    )
    .eq("id", id)
    .eq("user_id", user.id)
    .single();

  if (existingErr || !existingRaw) {
    return { error: "Data transfer tidak ditemukan" };
  }

  const existing = existingRaw as Record<string, unknown>;
  const oldFromAcc = await getOwnedAccount(
    supabase,
    user.id,
    String(existing.from_account_id),
  );
  const oldToAcc = await getOwnedAccount(
    supabase,
    user.id,
    String(existing.to_account_id),
  );
  const newFromAcc = await getOwnedAccount(supabase, user.id, input.fromAccountId);
  const newToAcc = await getOwnedAccount(supabase, user.id, input.toAccountId);
  if (!oldFromAcc || !oldToAcc || !newFromAcc || !newToAcc) {
    return { error: "Akun pengirim atau penerima tidak ditemukan" };
  }

  const newFromCurrency = normalizeCurrency(newFromAcc.currency);
  const newToCurrency = normalizeCurrency(newToAcc.currency);
  const oldFromCurrency = normalizeCurrency(oldFromAcc.currency);
  const oldToCurrency = normalizeCurrency(oldToAcc.currency);

  const oldAmount = roundMoney(Number(existing.amount) || 0, oldFromCurrency);
  const storedOldNet = Number(existing.net_amount);
  let oldNet: number;
  if (Number.isFinite(storedOldNet) && storedOldNet > 0) {
    oldNet = roundMoney(storedOldNet, oldToCurrency);
  } else if (oldFromCurrency === oldToCurrency) {
    oldNet = roundMoney(oldAmount, oldToCurrency);
  } else {
    const oldRate = toPositiveRate(existing.exchange_rate_used);
    if (!oldRate) {
      return {
        error:
          "Data transfer lama tidak valid: kurs lintas mata uang tidak ditemukan. Periksa nominal diterima (net amount) transfer ini.",
      };
    }
    oldNet = roundMoney(oldAmount * oldRate, oldToCurrency);
  }
  const oldFee = roundMoney(Number(existing.fee_amount) || 0, oldFromCurrency);

  const newFee = roundMoney(Number(input.transferFee) || 0, newFromCurrency);
  if (newFee < 0) return { error: "Biaya transfer tidak boleh negatif." };

  const rateContext = await resolveTransferRateContext({
    fromCurrency: newFromCurrency,
    toCurrency: newToCurrency,
    exchangeRateAsOf: input.exchangeRateAsOf,
    exchangeRateSource: input.exchangeRateSource,
  });

  const amounts = computeTransferAmounts({
    amount: input.amount,
    receivedAmount: input.receivedAmount,
    fromCurrency: newFromCurrency,
    toCurrency: newToCurrency,
    exchangeRateUsed: input.exchangeRateUsed,
    rates: rateContext.rates,
  });
  if ("error" in amounts) return { error: amounts.error };

  // Balance guard: simulate old reversal + new application, including linked fee tx effect.
  const projected = new Map<string, number>();
  const mark = (acc: TransferAccount) => {
    const c = normalizeCurrency(acc.currency);
    if (!projected.has(acc.id))
      projected.set(acc.id, roundMoney(Number(acc.current_balance) || 0, c));
  };
  mark(oldFromAcc);
  mark(oldToAcc);
  mark(newFromAcc);
  mark(newToAcc);

  const bump = (acc: TransferAccount, delta: number) => {
    const c = normalizeCurrency(acc.currency);
    projected.set(acc.id, roundMoney((projected.get(acc.id) ?? 0) + delta, c));
  };

  // Reverse old transfer (trigger semantics): source +amount, dest -net. Fee tx reversal: source +fee.
  bump(oldFromAcc, oldAmount + oldFee);
  bump(oldToAcc, -oldNet);
  // Apply new: source -(amount+fee), dest +net.
  bump(newFromAcc, -(amounts.amount + newFee));
  bump(newToAcc, amounts.netAmount);

  for (const [accId, bal] of projected.entries()) {
    if (bal < 0) {
      const acc = [oldFromAcc, oldToAcc, newFromAcc, newToAcc].find((a) => a.id === accId);
      // Credit cards are liabilities: their projected balance may go negative.
      if (acc && canGoNegative(acc.type)) continue;
      const c = normalizeCurrency(acc?.currency);
      return {
        error: `Perubahan transfer gagal: saldo ${acc?.name ?? "akun"} akan menjadi minus (${formatCurrency(bal, c)}).`,
      };
    }
  }

  const transferDate = await normalizeTransferDate(input.transferDate);
  const description = input.description?.trim() || null;
  const feeCurrency = newFromCurrency;

  const oldTransferSnapshot = {
    from_account_id: existing.from_account_id,
    to_account_id: existing.to_account_id,
    amount: existing.amount,
    from_currency: existing.from_currency,
    to_currency: existing.to_currency,
    exchange_rate_used: existing.exchange_rate_used,
    exchange_rate_as_of: existing.exchange_rate_as_of ?? null,
    exchange_rate_source: existing.exchange_rate_source ?? null,
    fee_amount: existing.fee_amount ?? 0,
    fee_currency: existing.fee_currency ?? oldFromCurrency,
    fee_mode: existing.fee_mode ?? "added_to_source",
    net_amount: existing.net_amount,
    description: existing.description ?? null,
    transfer_date: existing.transfer_date,
  };

  const { data: updated, error: updateError } = await supabase
    .from("transfers")
    .update({
      from_account_id: input.fromAccountId,
      to_account_id: input.toAccountId,
      amount: amounts.amount,
      from_currency: newFromCurrency,
      to_currency: newToCurrency,
      exchange_rate_used: amounts.effectiveRate,
      exchange_rate_as_of: rateContext.asOf,
      exchange_rate_source: rateContext.source,
      fee_amount: newFee,
      fee_currency: feeCurrency,
      fee_mode: "added_to_source",
      net_amount: amounts.netAmount,
      description,
      transfer_date: transferDate,
    })
    .eq("id", id)
    .eq("user_id", user.id)
    .select(
      `*, from_account:accounts!transfers_from_account_id_fkey(*), to_account:accounts!transfers_to_account_id_fkey(*)`,
    )
    .single();

  if (updateError || !updated) {
    return { error: updateError?.message || "Gagal memperbarui transfer." };
  }

  const feeSync = await syncTransferFeeTransaction({
    supabase,
    userId: user.id,
    transferId: id,
    fromAccountId: input.fromAccountId,
    fromAccountName: newFromAcc.name,
    toAccountName: newToAcc.name,
    fee: newFee,
    feeCurrency,
    description,
    transactionDate: (updated as { transfer_date?: string }).transfer_date || transferDate,
  });

  if ("error" in feeSync) {
    // Compensating rollback: restore old transfer row. Fee tx may be partially synced;
    // attempt to re-sync old fee state as well.
    await supabase
      .from("transfers")
      .update(oldTransferSnapshot as never)
      .eq("id", id)
      .eq("user_id", user.id);

    await syncTransferFeeTransaction({
      supabase,
      userId: user.id,
      transferId: id,
      fromAccountId: String(oldTransferSnapshot.from_account_id),
      fromAccountName: oldFromAcc.name,
      toAccountName: oldToAcc.name,
      fee: oldFee,
      feeCurrency: normalizeCurrency(String(oldTransferSnapshot.fee_currency)),
      description: (oldTransferSnapshot.description as string | null) ?? null,
      transactionDate: String(oldTransferSnapshot.transfer_date),
    });

    return { error: feeSync.error };
  }

  revalidateTransferViews();
  return { data: updated };
}

export async function deleteTransfer(id: string) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const { data: transferRaw, error: tErr } = await supabase
    .from("transfers")
    .select(
      "*, to_account:accounts!transfers_to_account_id_fkey(id, name, currency, current_balance, type)",
    )
    .eq("id", id)
    .eq("user_id", user.id)
    .single();

  if (tErr || !transferRaw) {
    return { error: "Data transfer tidak ditemukan" };
  }

  const transfer = transferRaw as Record<string, unknown>;
  const toAccount = transfer.to_account as
    | { id: string; name: string; currency: string; current_balance: number | string; type?: AccountType }
    | null
    | undefined;

  if (toAccount) {
    const toCurrency = normalizeCurrency(toAccount.currency);
    const toBal = roundMoney(Number(toAccount.current_balance) || 0, toCurrency);
    const amount = roundMoney(Number(transfer.amount) || 0, normalizeCurrency(String(transfer.from_currency ?? toCurrency)));
    const storedNet = Number(transfer.net_amount);
    let netAmount: number;
    if (Number.isFinite(storedNet) && storedNet > 0) {
      netAmount = roundMoney(storedNet, toCurrency);
    } else {
      const fromCurrency = normalizeCurrency(String(transfer.from_currency ?? toCurrency));
      if (fromCurrency === toCurrency) {
        netAmount = roundMoney(amount, toCurrency);
      } else {
        const rate = toPositiveRate(transfer.exchange_rate_used);
        if (!rate) {
          return {
            error:
              "Gagal membatalkan transfer: data kurs transfer lintas mata uang tidak valid. Periksa nominal diterima (net amount) transfer ini.",
          };
        }
        netAmount = roundMoney(amount * rate, toCurrency);
      }
    }
    // Credit cards are liabilities: reversing a payment into the card only
    // restores the debt, so the destination may go negative. Unknown types
    // keep the guard (fail-safe).
    if (!canGoNegative(toAccount.type ?? "bank") && toBal - netAmount < 0) {
      return {
        error: `Gagal membatalkan transfer: Saldo akun penerima (${toAccount.name}) saat ini tidak mencukupi untuk menarik kembali dana sebesar ${formatCurrency(netAmount, toCurrency)}.`,
      };
    }
  }

  const { error } = await supabase
    .from("transfers")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) {
    return { error: error.message };
  }

  revalidateTransferViews();
  return { success: true };
}
