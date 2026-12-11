"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { normalizeISODate } from "@/lib/utils/date";
import { roundMoney } from "@/lib/utils/currency";
import { getUserTimeZone } from "@/lib/utils/timezone-server";
import {
  EnrichedCryptoHolding,
  EnrichedCryptoTrade,
  CurrencyCode,
} from "@/types/database";

const cleanSymbol = (value: string) => value.trim().toUpperCase();

const BALANCE_CONFLICT_ERROR =
  "Saldo akun berubah bersamaan (kemungkinan ada transaksi lain yang sedang diproses). Muat ulang lalu coba lagi.";

/** Compare-and-swap balance write; false when a concurrent mutation landed first. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function casUpdateAccountBalance(supabase: any, accountId: string, userId: string, expectedBalance: number, newBalance: number, currency: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("accounts")
    .update({ current_balance: roundMoney(newBalance, currency) })
    .eq("id", accountId)
    .eq("user_id", userId)
    .eq("current_balance", roundMoney(expectedBalance, currency))
    .select("id");
  if (error) throw new Error(error.message);
  return !!data?.length;
}

type CryptoLedgerEntry = {
  id: string;
  type: string;
  quantity: number | string;
  trade_date: string;
  created_at: string;
};

/** Chronological replay: a sell may never exceed the position held on its date. */
function validateCryptoLedger(trades: CryptoLedgerEntry[]): string | null {
  const ordered = [...trades].sort(
    (a, b) =>
      String(a.trade_date).localeCompare(String(b.trade_date)) ||
      String(a.created_at).localeCompare(String(b.created_at)) ||
      String(a.id).localeCompare(String(b.id)),
  );
  let quantity = 0;
  for (const trade of ordered) {
    const qty = Number(trade.quantity) || 0;
    if (trade.type === "sell") {
      if (qty > quantity + 1e-9) {
        return "Perubahan ini membuat jumlah jual melebihi kepemilikan pada tanggal transaksi.";
      }
      quantity = Math.max(0, quantity - qty);
    } else {
      quantity += qty;
    }
  }
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchCryptoLedgerTrades(supabase: any, userId: string, accountId: string, symbol: string): Promise<CryptoLedgerEntry[]> {
  const { data, error } = await supabase
    .from("crypto_trades")
    .select("id, type, quantity, trade_date, created_at")
    .eq("user_id", userId)
    .eq("account_id", accountId)
    .ilike("symbol", cleanSymbol(symbol));
  if (error) throw new Error(error.message);
  return (data || []) as CryptoLedgerEntry[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getCryptoFeeCategory(supabase: any, userId: string) {
  const { data } = await supabase
    .from("categories")
    .select("id")
    .eq("user_id", userId)
    .eq("type", "expense")
    .in("name", ["Crypto Trading Fee", "Biaya Trading Kripto", "Investment"])
    .limit(1)
    .maybeSingle();
  if (data) return data;
  const { data: created, error } = await supabase
    .from("categories")
    .insert({
      user_id: userId,
      name: "Crypto Trading Fee",
      type: "expense",
      icon: "Coins",
      is_default: false,
    })
    .select("id")
    .single();
  if (error)
    throw new Error(`Gagal membuat kategori biaya kripto: ${error.message}`);
  return created;
}

async function syncCryptoHolding(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  userId: string,
  accountId: string,
  symbol: string,
) {
  // Settlement/cost currency follows the investment account.
  const { data: account } = await supabase
    .from("accounts")
    .select("currency")
    .eq("id", accountId)
    .eq("user_id", userId)
    .maybeSingle();
  const currency = account?.currency || "IDR";

  const { data: trades, error } = await supabase
    .from("crypto_trades")
    .select("*")
    .eq("user_id", userId)
    .eq("account_id", accountId)
    .ilike("symbol", symbol)
    .order("trade_date", { ascending: true })
    .order("created_at", { ascending: true });

  if (error) throw new Error(error.message);

  let quantity = 0;
  let costBasis = 0;
  for (const trade of trades || []) {
    const qty = Number(trade.quantity);
    if (trade.type === "buy") {
      quantity += qty;
      costBasis += Number(trade.cost_basis) || 0;
    } else {
      const currentCost = quantity > 0 ? (qty / quantity) * costBasis : 0;
      // Recompute realized P&L from the replayed cost so buy edits cascade
      // to later sells (mirrors the stock sync).
      const replayRealized =
        (Number(trade.gross_amount) || 0) - (Number(trade.fee_amount) || 0) - currentCost;
      if (
        Math.abs((Number(trade.cost_basis) || 0) - currentCost) > 0.005 ||
        Math.abs((Number(trade.realized_pnl) || 0) - replayRealized) > 0.005
      ) {
        const { error: tradeUpdateError } = await supabase
          .from("crypto_trades")
          .update({ cost_basis: currentCost, realized_pnl: replayRealized })
          .eq("id", trade.id)
          .eq("user_id", userId);
        if (tradeUpdateError) throw new Error(tradeUpdateError.message);
      }
      quantity = Math.max(0, quantity - qty);
      costBasis = Math.max(0, costBasis - currentCost);
    }
  }

  const { data: current } = await supabase
    .from("crypto_holdings")
    .select("id, name, notes")
    .eq("user_id", userId)
    .eq("account_id", accountId)
    .ilike("symbol", symbol)
    .maybeSingle();

  if (quantity <= 0.000000000001) {
    if (current) {
      const { error: deleteError } = await supabase
        .from("crypto_holdings")
        .delete()
        .eq("id", current.id)
        .eq("user_id", userId);
      if (deleteError) throw new Error(deleteError.message);
    }
    return;
  }

  const payload = {
    user_id: userId,
    account_id: accountId,
    symbol,
    name: current?.name || symbol,
    quantity,
    cost_basis: costBasis,
    average_buy_price: costBasis / quantity,
    price_currency: currency,
    notes: current?.notes || null,
    updated_at: new Date().toISOString(),
  };
  const query = current
    ? supabase.from("crypto_holdings").update(payload).eq("id", current.id).eq("user_id", userId)
    : supabase.from("crypto_holdings").insert(payload);
  const { error: saveError } = await query;
  if (saveError) throw new Error(saveError.message);
}

export async function getCryptoHoldings(): Promise<EnrichedCryptoHolding[]> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];
  const { data, error } = await supabase
    .from("crypto_holdings")
    .select("*, account:accounts(*)")
    .eq("user_id", user.id)
    .order("symbol", { ascending: true });
  if (error) {
    console.error("Error fetching crypto holdings:", error);
    return [];
  }
  return (data || []) as unknown as EnrichedCryptoHolding[];
}

export async function getCryptoTrades(): Promise<EnrichedCryptoTrade[]> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];
  const { data, error } = await supabase
    .from("crypto_trades")
    .select("*, account:accounts(*)")
    .eq("user_id", user.id)
    .order("trade_date", { ascending: false });
  if (error) {
    console.error("Error fetching crypto trades:", error);
    return [];
  }
  return (data || []) as unknown as EnrichedCryptoTrade[];
}

export async function recordCryptoBuy(input: {
  accountId: string;
  symbol: string;
  name?: string;
  quantity: number;
  grossAmount: number;
  requestedAmount?: number;
  feeAmount?: number;
  pricePerUnit: number;
  notes?: string | null;
  tradeDate?: string;
}) {
  return recordCryptoTrade({ ...input, type: "buy" });
}

export async function recordCryptoSell(input: {
  holdingId: string;
  quantity: number;
  grossAmount: number;
  requestedAmount?: number;
  feeAmount?: number;
  pricePerUnit: number;
  notes?: string | null;
  tradeDate?: string;
}) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };
  const { data: holding, error } = await supabase
    .from("crypto_holdings")
    .select("*")
    .eq("id", input.holdingId)
    .eq("user_id", user.id)
    .single();
  if (error || !holding) return { error: "Aset kripto tidak ditemukan" };
  if (input.quantity <= 0 || input.quantity > Number(holding.quantity)) {
    return { error: "Jumlah kripto yang dijual melebihi kepemilikan" };
  }
  return recordCryptoTrade({
    accountId: holding.account_id,
    symbol: holding.symbol,
    name: holding.name,
    quantity: input.quantity,
    grossAmount: input.grossAmount,
    requestedAmount: input.requestedAmount,
    feeAmount: input.feeAmount,
    pricePerUnit: input.pricePerUnit,
    notes: input.notes,
    tradeDate: input.tradeDate,
    type: "sell",
    holdingId: holding.id,
  });
}

async function recordCryptoTrade(input: {
  accountId: string;
  symbol: string;
  name?: string;
  quantity: number;
  grossAmount: number;
  requestedAmount?: number;
  feeAmount?: number;
  pricePerUnit: number;
  notes?: string | null;
  tradeDate?: string;
  type: "buy" | "sell";
  holdingId?: string;
}) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };
  const symbol = cleanSymbol(input.symbol);
  const quantity = Number(input.quantity);
  const grossAmount = Number(input.grossAmount);
  const requestedAmount = Number(input.requestedAmount ?? grossAmount);
  const feeAmount = Number(input.feeAmount || 0);
  const pricePerUnit = Number(input.pricePerUnit);
  if (
    !symbol ||
    !Number.isFinite(quantity) ||
    !Number.isFinite(grossAmount) ||
    !Number.isFinite(requestedAmount) ||
    !Number.isFinite(pricePerUnit) ||
    !Number.isFinite(feeAmount) ||
    quantity <= 0 ||
    grossAmount <= 0 ||
    requestedAmount <= 0 ||
    pricePerUnit <= 0 ||
    feeAmount < 0
  ) {
    return { error: "Jumlah, nominal, harga, dan biaya harus valid" };
  }

  const { data: account, error: accountError } = await supabase
    .from("accounts")
    .select("id, name, currency, current_balance, type, is_active")
    .eq("id", input.accountId)
    .eq("user_id", user.id)
    .single();
  if (accountError || !account)
    return { error: "Akun investasi tidak ditemukan" };
  if (account.type !== "investment") {
    return { error: "Trade kripto hanya boleh dari akun investment." };
  }
  if (input.type === "buy" && account.is_active === false) {
    return { error: "Akun investment tidak aktif." };
  }

  const balance = Number(account.current_balance);
  const cashEffect = grossAmount;
  if (input.type === "buy" && balance < grossAmount + feeAmount) {
    return {
      error: `Saldo ${account.name} tidak mencukupi untuk nominal dan biaya`,
    };
  }
  if (input.type === "sell" && feeAmount > grossAmount) {
    return { error: "Biaya penjualan tidak boleh melebihi hasil penjualan" };
  }

  // Chronological ledger validation for sells (backdates included): the
  // position on the sell date — not today's snapshot — must cover it.
  const earlyTradeDate = normalizeISODate(input.tradeDate, await getUserTimeZone());
  if (input.type === "sell") {
    try {
      const ledgerTrades = await fetchCryptoLedgerTrades(supabase, user.id, account.id, symbol);
      const candidate: CryptoLedgerEntry = {
        id: "__new_sell__",
        type: "sell",
        quantity,
        trade_date: earlyTradeDate,
        created_at: new Date().toISOString(),
      };
      const ledgerError = validateCryptoLedger([...ledgerTrades, candidate]);
      if (ledgerError) return { error: ledgerError };
    } catch (error) {
      return { error: error instanceof Error ? error.message : "Gagal memvalidasi riwayat kripto." };
    }
  }

  const { data: existing } = await supabase
    .from("crypto_holdings")
    .select("cost_basis, quantity")
    .eq("id", input.holdingId || "")
    .eq("user_id", user.id)
    .maybeSingle();
  const costBasis =
    input.type === "sell" && existing
      ? (quantity / Number(existing.quantity)) * Number(existing.cost_basis)
      : input.type === "buy"
        ? grossAmount + feeAmount
        : 0;
  const realizedPnl =
    input.type === "sell" ? grossAmount - feeAmount - costBasis : 0;

  let createBalOk: boolean;
  try {
    createBalOk = await casUpdateAccountBalance(
      supabase,
      account.id,
      user.id,
      balance,
      input.type === "buy" ? balance - cashEffect : balance + cashEffect,
      account.currency || "IDR",
    );
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Gagal memperbarui saldo." };
  }
  if (!createBalOk) return { error: BALANCE_CONFLICT_ERROR };

  const tradeDate = earlyTradeDate;
  const { data: trade, error: tradeError } = await supabase
    .from("crypto_trades")
    .insert({
      user_id: user.id,
      account_id: account.id,
      holding_id: input.holdingId || null,
      symbol,
      type: input.type,
      quantity,
      requested_amount: requestedAmount,
      gross_amount: grossAmount,
      fee_amount: feeAmount,
      fee_currency: account.currency as CurrencyCode,
      currency: account.currency as CurrencyCode,
      price_per_unit: pricePerUnit,
      cost_basis: costBasis,
      realized_pnl: realizedPnl,
      notes: input.notes?.trim() || null,
      trade_date: tradeDate,
    })
    .select("id")
    .single();
  if (tradeError) {
    await supabase
      .from("accounts")
      .update({ current_balance: balance })
      .eq("id", account.id)
      .eq("user_id", user.id);
    return { error: tradeError.message };
  }

  if (feeAmount > 0 && trade) {
    let category: Awaited<ReturnType<typeof getCryptoFeeCategory>> | null = null;
    try {
      category = await getCryptoFeeCategory(supabase, user.id);
    } catch (categoryError) {
      console.error("Failed to prepare crypto fee category:", categoryError);
    }
    if (!category) {
      await supabase
        .from("crypto_trades")
        .delete()
        .eq("id", trade.id)
        .eq("user_id", user.id);
      await supabase
        .from("accounts")
        .update({ current_balance: balance })
        .eq("id", account.id)
        .eq("user_id", user.id);
      return { error: "Gagal menyiapkan kategori biaya kripto; transaksi dibatalkan." };
    }
    if (category) {
      const { error: feeError } = await supabase.from("transactions").insert({
        user_id: user.id,
        account_id: account.id,
        category_id: category.id,
        crypto_trade_id: trade.id,
        type: "expense",
        amount: feeAmount,
        currency: account.currency,
        description: `Biaya trading kripto ${symbol} (${account.name})`,
        transaction_date: tradeDate,
      });
      if (feeError) {
        console.error("Failed to record crypto fee:", feeError);
        await supabase
          .from("crypto_trades")
          .delete()
          .eq("id", trade.id)
          .eq("user_id", user.id);
        await supabase
          .from("accounts")
          .update({ current_balance: balance })
          .eq("id", account.id)
          .eq("user_id", user.id);
        return {
          error: "Gagal mencatat biaya trading kripto; transaksi dibatalkan.",
        };
      }
    }
  }

  try {
    await syncCryptoHolding(supabase, user.id, account.id, symbol);
  } catch (syncError) {
    console.error("Failed to sync crypto holding:", syncError);
    return {
      error:
        syncError instanceof Error
          ? syncError.message
          : "Gagal menyinkronkan aset kripto",
    };
  }
  revalidatePath("/investments");
  revalidatePath("/accounts");
  revalidatePath("/dashboard");
  revalidatePath("/net-worth");
  revalidatePath("/transactions");
  return { success: true, realizedPnl };
}

export async function deleteCryptoTrade(id: string) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const { data: tradeRaw, error: fetchError } = await supabase
    .from("crypto_trades")
    .select("*, account:accounts(*)")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();
  const trade = tradeRaw as any;
  if (fetchError || !trade)
    return { error: "Transaksi kripto tidak ditemukan" };

  const account = trade.account as unknown as {
    id: string;
    current_balance: number;
    currency?: string;
  } | null;
  const cashEffect = Number(trade.gross_amount) || 0;
  const feeAmount = Number(trade.fee_amount) || 0;

  // Deleting a buy that later sells depend on must be rejected BEFORE any
  // balance moves (deleting a sell is always ledger-safe).
  if (trade.type === "buy") {
    try {
      const ledgerTrades = await fetchCryptoLedgerTrades(
        supabase,
        user.id,
        trade.account_id,
        cleanSymbol(trade.symbol),
      );
      const ledgerError = validateCryptoLedger(
        ledgerTrades.filter((entry) => entry.id !== id),
      );
      if (ledgerError) return { error: `Tidak dapat menghapus: ${ledgerError}` };
    } catch (error) {
      return { error: error instanceof Error ? error.message : "Gagal memvalidasi riwayat kripto." };
    }
  }

  // Snapshot the linked fee tx so a later failure can restore it.
  const { data: linkedFeeTx } = await supabase
    .from("transactions")
    .select("*")
    .eq("crypto_trade_id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (account) {
    const balance = Number(account.current_balance) || 0;
    // Manual reversal handles gross only. Linked fee expense tx deletion below
    // triggers fee balance reversal; including fee here would double-count it.
    const projected =
      trade.type === "buy"
        ? balance + cashEffect + feeAmount
        : balance - cashEffect + feeAmount;
    if (projected < 0)
      return {
        error: "Saldo akun tidak cukup untuk membatalkan transaksi ini",
      };
    const nextBalance =
      trade.type === "buy" ? balance + cashEffect : balance - cashEffect;
    let deleteBalOk: boolean;
    try {
      deleteBalOk = await casUpdateAccountBalance(
        supabase,
        account.id,
        user.id,
        balance,
        nextBalance,
        account.currency || "IDR",
      );
    } catch (error) {
      return { error: error instanceof Error ? error.message : "Gagal memperbarui saldo." };
    }
    if (!deleteBalOk) return { error: BALANCE_CONFLICT_ERROR };
  }

  // Delete linked fee expense tx (trigger reverses fee balance).
  const { error: feeDeleteError } = await supabase
    .from("transactions")
    .delete()
    .eq("crypto_trade_id", id)
    .eq("user_id", user.id);
  if (feeDeleteError) {
    if (account) {
      await supabase
        .from("accounts")
        .update({ current_balance: Number(account.current_balance) || 0 })
        .eq("id", account.id)
        .eq("user_id", user.id);
    }
    return { error: `Gagal menghapus biaya trading: ${feeDeleteError.message}` };
  }

  const { error: deleteError } = await supabase
    .from("crypto_trades")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);
  if (deleteError) {
    // Restore the fee tx (its trigger re-debits the fee) and the balance.
    if (linkedFeeTx) {
      const { id: _feeId, ...feeRestore } = linkedFeeTx as Record<string, unknown>;
      await supabase.from("transactions").insert(feeRestore as never);
    }
    if (account) {
      await supabase
        .from("accounts")
        .update({ current_balance: Number(account.current_balance) || 0 })
        .eq("id", account.id)
        .eq("user_id", user.id);
    }
    return { error: deleteError.message };
  }

  await syncCryptoHolding(
    supabase,
    user.id,
    trade.account_id,
    cleanSymbol(trade.symbol),
  );
  revalidatePath("/investments");
  revalidatePath("/accounts");
  revalidatePath("/net-worth");
  revalidatePath("/dashboard");
  revalidatePath("/transactions");
  return { success: true };
}

export async function updateCryptoTrade(input: {
  id: string;
  quantity: number;
  grossAmount: number;
  requestedAmount: number;
  feeAmount?: number;
  pricePerUnit: number;
  notes?: string | null;
  tradeDate?: string;
}) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const quantity = Number(input.quantity);
  const grossAmount = Number(input.grossAmount);
  const requestedAmount = Number(input.requestedAmount);
  const feeAmount = Number(input.feeAmount || 0);
  const pricePerUnit = Number(input.pricePerUnit);
  if (
    !Number.isFinite(quantity) ||
    !Number.isFinite(grossAmount) ||
    !Number.isFinite(requestedAmount) ||
    !Number.isFinite(feeAmount) ||
    !Number.isFinite(pricePerUnit) ||
    quantity <= 0 ||
    grossAmount <= 0 ||
    requestedAmount <= 0 ||
    feeAmount < 0 ||
    pricePerUnit <= 0
  ) {
    return { error: "Jumlah, nominal, harga, dan biaya harus valid" };
  }

  const { data: trade, error: fetchError } = (await supabase
    .from("crypto_trades")
    .select("*, account:accounts(*)")
    .eq("id", input.id)
    .eq("user_id", user.id)
    .single()) as { data: any; error: any };
  if (fetchError || !trade)
    return { error: "Transaksi kripto tidak ditemukan" };
  if (trade.type === "sell" && feeAmount > grossAmount) {
    return { error: "Biaya penjualan tidak boleh melebihi hasil penjualan" };
  }

  const account = trade.account as unknown as {
    id: string;
    current_balance: number;
    currency?: string;
  } | null;
  const oldCashEffect = Number(trade.gross_amount);
  const newCashEffect = grossAmount;
  const tradeDate = normalizeISODate(input.tradeDate || trade.trade_date, await getUserTimeZone());

  // Chronological ledger validation on the candidate history BEFORE any
  // money moves (covers oversell edits and buy edits that later sells
  // depend on).
  try {
    const ledgerTrades = await fetchCryptoLedgerTrades(
      supabase,
      user.id,
      trade.account_id,
      cleanSymbol(trade.symbol),
    );
    const candidate = ledgerTrades.map((entry) =>
      entry.id === input.id ? { ...entry, quantity, trade_date: tradeDate } : entry,
    );
    const ledgerError = validateCryptoLedger(candidate);
    if (ledgerError) return { error: ledgerError };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Gagal memvalidasi riwayat kripto." };
  }

  // Snapshot the linked fee tx so failures below can restore it.
  const { data: oldFeeTx } = await supabase
    .from("transactions")
    .select("*")
    .eq("crypto_trade_id", input.id)
    .eq("user_id", user.id)
    .maybeSingle();
  const existingFeeAmount = Number(oldFeeTx?.amount) || 0;

  let balanceBefore: number | null = null;
  if (account) {
    const balance = Number(account.current_balance) || 0;
    balanceBefore = balance;
    const nextBalance =
      trade.type === "buy"
        ? balance + oldCashEffect - newCashEffect
        : balance - oldCashEffect + newCashEffect;
    // Fee swap net effect via triggers: old fee credited back, new fee debited.
    if (nextBalance + existingFeeAmount - feeAmount < 0)
      return { error: "Saldo akun tidak mencukupi untuk perubahan ini" };
    let updateBalOk: boolean;
    try {
      updateBalOk = await casUpdateAccountBalance(
        supabase,
        account.id,
        user.id,
        balance,
        nextBalance,
        account.currency || "IDR",
      );
    } catch (error) {
      return { error: error instanceof Error ? error.message : "Gagal memperbarui saldo." };
    }
    if (!updateBalOk) return { error: BALANCE_CONFLICT_ERROR };
  }

  const restoreBalanceAndFee = async (insertedNewFee: boolean, restoreFee = true) => {
    if (insertedNewFee) {
      await supabase.from("transactions").delete().eq("crypto_trade_id", input.id).eq("user_id", user.id);
    }
    if (restoreFee && oldFeeTx) {
      const { id: _oldFeeId, ...feeRestore } = oldFeeTx as Record<string, unknown>;
      await supabase.from("transactions").insert(feeRestore as never);
    }
    if (account && balanceBefore !== null) {
      await supabase
        .from("accounts")
        .update({ current_balance: balanceBefore })
        .eq("id", account.id)
        .eq("user_id", user.id);
    }
  };

  // Fee swap first (with error handling), trade row last — a trade-update
  // failure can then be compensated cleanly.
  const { error: feeDeleteError } = await supabase
    .from("transactions")
    .delete()
    .eq("crypto_trade_id", input.id)
    .eq("user_id", user.id);
  if (feeDeleteError) {
    await restoreBalanceAndFee(false, false);
    return { error: `Gagal menghapus biaya trading lama: ${feeDeleteError.message}` };
  }

  let insertedNewFee = false;
  if (feeAmount > 0) {
    let category: Awaited<ReturnType<typeof getCryptoFeeCategory>> | null = null;
    try {
      category = await getCryptoFeeCategory(supabase, user.id);
    } catch {
      category = null;
    }
    if (!category) {
      await restoreBalanceAndFee(false);
      return { error: "Gagal menyiapkan kategori biaya kripto; perubahan dibatalkan." };
    }
    const { error: feeInsertError } = await supabase.from("transactions").insert({
      user_id: user.id,
      account_id: trade.account_id,
      category_id: category.id,
      crypto_trade_id: input.id,
      type: "expense",
      amount: feeAmount,
      currency: trade.fee_currency,
      description: `Biaya trading kripto ${trade.symbol}`,
      transaction_date: tradeDate,
    });
    if (feeInsertError) {
      await restoreBalanceAndFee(false);
      return { error: `Gagal mencatat biaya trading baru: ${feeInsertError.message}` };
    }
    insertedNewFee = true;
  }

  const newCostBasis =
    trade.type === "buy"
      ? grossAmount + feeAmount
      : Number(trade.cost_basis || 0) * (quantity / Number(trade.quantity));
  const realizedPnl =
    trade.type === "sell" ? grossAmount - feeAmount - newCostBasis : 0;

  const { error: updateError } = await supabase
    .from("crypto_trades")
    .update({
      quantity,
      requested_amount: requestedAmount,
      gross_amount: grossAmount,
      fee_amount: feeAmount,
      price_per_unit: pricePerUnit,
      cost_basis: newCostBasis,
      realized_pnl: realizedPnl,
      notes: input.notes?.trim() || null,
      trade_date: tradeDate,
    })
    .eq("id", input.id)
    .eq("user_id", user.id);
  if (updateError) {
    await restoreBalanceAndFee(insertedNewFee);
    return { error: updateError.message };
  }

  await syncCryptoHolding(
    supabase,
    user.id,
    trade.account_id,
    cleanSymbol(trade.symbol),
  );
  revalidatePath("/investments");
  revalidatePath("/accounts");
  revalidatePath("/net-worth");
  revalidatePath("/dashboard");
  revalidatePath("/transactions");
  return { success: true, realizedPnl };
}

export async function createInvestmentCashTransfer(input: {
  fromAccountId: string;
  toAccountId: string;
  grossAmount: number;
  feeAmount?: number;
  description?: string | null;
  transferDate?: string;
}) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };
  const grossAmount = Number(input.grossAmount);
  const feeAmount = Number(input.feeAmount || 0);
  if (input.fromAccountId === input.toAccountId)
    return { error: "Akun sumber dan tujuan harus berbeda" };
  if (
    !Number.isFinite(grossAmount) ||
    !Number.isFinite(feeAmount) ||
    grossAmount <= 0 ||
    feeAmount < 0 ||
    feeAmount >= grossAmount
  ) {
    return { error: "Nominal bruto dan biaya withdrawal tidak valid" };
  }

  const [{ data: from }, { data: to }] = await Promise.all([
    supabase
      .from("accounts")
      .select("*")
      .eq("id", input.fromAccountId)
      .eq("user_id", user.id)
      .single(),
    supabase
      .from("accounts")
      .select("*")
      .eq("id", input.toAccountId)
      .eq("user_id", user.id)
      .single(),
  ]);
  if (!from || !to)
    return { error: "Akun investasi atau akun tujuan tidak ditemukan" };
  if (from.currency !== to.currency)
    return {
      error:
        "Transfer saldo akun investasi saat ini harus menggunakan mata uang yang sama",
    };
  if (Number(from.current_balance) < grossAmount + feeAmount)
    return {
      error: "Saldo akun investasi tidak mencukupi untuk nominal dan biaya",
    };

  const netAmount = grossAmount;
  const transferDate = input.transferDate || new Date().toISOString();
  const { data: transfer, error: transferError } = await supabase
    .from("transfers")
    .insert({
      user_id: user.id,
      from_account_id: from.id,
      to_account_id: to.id,
      amount: grossAmount,
      from_currency: from.currency,
      to_currency: to.currency,
      exchange_rate_used: 1,
      fee_amount: feeAmount,
      fee_mode: "added_to_source",
      net_amount: netAmount,
      description:
        input.description?.trim() || "Penarikan saldo akun investasi",
      transfer_date: transferDate,
    })
    .select("id")
    .single();
  if (transferError) return { error: transferError.message };

  if (feeAmount > 0) {
    let category: Awaited<ReturnType<typeof getCryptoFeeCategory>> | null = null;
    try {
      category = await getCryptoFeeCategory(supabase, user.id);
    } catch {
      category = null;
    }
    const feeInsertError = category
      ? (
          await supabase.from("transactions").insert({
            user_id: user.id,
            account_id: from.id,
            category_id: category.id,
            transfer_id: transfer.id,
            type: "expense",
            amount: feeAmount,
            currency: from.currency,
            description: `Biaya withdrawal akun investasi ke ${to.name}`,
            transaction_date: transferDate,
          })
        ).error
      : null;
    if (!category || feeInsertError) {
      // The fee is debited only by this expense tx (the transfer trigger
      // ignores fee_amount), so a missing fee row means cash was never
      // fully debited — roll the transfer back instead of claiming success.
      console.error(
        "Failed to record investment cash transfer fee:",
        feeInsertError?.message || "fee category unavailable",
      );
      await supabase.from("transfers").delete().eq("id", transfer.id).eq("user_id", user.id);
      return { error: "Gagal mencatat biaya withdrawal; transfer dibatalkan." };
    }
  }
  revalidatePath("/accounts");
  revalidatePath("/dashboard");
  revalidatePath("/net-worth");
  revalidatePath("/transactions");
  return { success: true, netAmount, feeAmount };
}
