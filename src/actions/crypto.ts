"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { normalizeISODate } from "@/lib/utils/date";
import { roundMoney } from "@/lib/utils/currency";
import { getUserTimeZone } from "@/lib/utils/timezone-server";
import {
  EnrichedCryptoHolding,
  EnrichedCryptoTrade,
  CryptoSwap,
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
  gross_amount?: number | string;
  fee_amount?: number | string;
  cost_basis?: number | string;
  trade_date: string;
  created_at: string;
};

function sortCryptoLedger(trades: CryptoLedgerEntry[]) {
  return [...trades].sort(
    (a, b) =>
      String(a.trade_date).localeCompare(String(b.trade_date)) ||
      String(a.created_at).localeCompare(String(b.created_at)) ||
      String(a.id).localeCompare(String(b.id)),
  );
}

/** Chronological replay: a sell may never exceed the position held on its date. */
function validateCryptoLedger(trades: CryptoLedgerEntry[]): string | null {
  let quantity = 0;
  for (const trade of sortCryptoLedger(trades)) {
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

// #16: proportional cost basis from chronological position at candidate sell.
function cryptoSellCostBasisAtDate(trades: CryptoLedgerEntry[], candidateId: string): number | null {
  let quantity = 0;
  let totalCost = 0;
  for (const trade of sortCryptoLedger(trades)) {
    const qty = Number(trade.quantity) || 0;
    if (trade.id === candidateId) {
      if (trade.type !== "sell") return 0;
      if (qty <= 0 || quantity <= 1e-9) return 0;
      return (qty / quantity) * totalCost;
    }
    if (trade.type === "sell") {
      const costOut = quantity > 1e-9 ? (qty / quantity) * totalCost : 0;
      quantity = Math.max(0, quantity - qty);
      totalCost = Math.max(0, totalCost - costOut);
    } else {
      const buyCost = Number(trade.gross_amount || 0) + Number(trade.fee_amount || 0);
      quantity += qty;
      totalCost += buyCost;
    }
  }
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchCryptoLedgerTrades(supabase: any, userId: string, accountId: string | null, symbol: string): Promise<CryptoLedgerEntry[]> {
  let q = supabase
    .from("crypto_trades")
    .select("id, type, quantity, gross_amount, fee_amount, cost_basis, trade_date, created_at")
    .eq("user_id", userId)
    .ilike("symbol", cleanSymbol(symbol));
  q = accountId ? q.eq("account_id", accountId) : q.is("account_id", null);
  const { data, error } = await q;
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
  skipCashImpact?: boolean;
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
  skipCashImpact?: boolean;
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
    skipCashImpact: input.skipCashImpact,
  });
}

async function recordCryptoTrade(input: {
  accountId?: string | null;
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
  skipCashImpact?: boolean;
  currency?: string;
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

  let account: any = null;
  if (input.accountId) {
    const { data: accRow, error: accountError } = await supabase
      .from("accounts")
      .select("id, name, currency, current_balance, type, is_active")
      .eq("id", input.accountId)
      .eq("user_id", user.id)
      .single();
    if (accountError || !accRow)
      return { error: "Akun investasi tidak ditemukan" };
    if (accRow.type !== "investment") {
      return { error: "Trade kripto hanya boleh dari akun investment." };
    }
    if (accRow.is_active === false) {
      return { error: "Akun investment tidak aktif." };
    }
    account = accRow;
  } else if (!input.skipCashImpact) {
    return { error: "Pilih akun terlebih dahulu" };
  }

  const balance = Number(account?.current_balance ?? 0);
  const cashEffect = grossAmount;
  const skipCashImpact = !!input.skipCashImpact;
  if (!skipCashImpact && account && input.type === "buy" && balance < grossAmount + feeAmount) {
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
  let historicalSellCostBasis: number | null = null;
  if (input.type === "sell") {
    try {
      const ledgerTrades = await fetchCryptoLedgerTrades(supabase, user.id, (account?.id ?? input.accountId ?? null) as any, symbol);
      const candidate: CryptoLedgerEntry = {
        id: "__new_sell__",
        type: "sell",
        quantity,
        gross_amount: grossAmount,
        fee_amount: feeAmount,
        trade_date: earlyTradeDate,
        created_at: new Date().toISOString(),
      };
      const ledgerWithCandidate = [...ledgerTrades, candidate];
      const ledgerError = validateCryptoLedger(ledgerWithCandidate);
      if (ledgerError) return { error: ledgerError };
      historicalSellCostBasis = cryptoSellCostBasisAtDate(ledgerWithCandidate, "__new_sell__");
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
  const snapshotCostBasis =
    input.type === "sell" && existing
      ? (quantity / Number(existing.quantity)) * Number(existing.cost_basis)
      : 0;
  const costBasis =
    input.type === "sell"
      ? (historicalSellCostBasis ?? snapshotCostBasis)
      : input.type === "buy"
        ? grossAmount + feeAmount
        : 0;
  const realizedPnl =
    input.type === "sell" ? grossAmount - feeAmount - costBasis : 0;

  let feeCategoryId: string | null = null;
  let feeDescription: string | null = null;
  if (!skipCashImpact && feeAmount > 0) {
    const category = await getCryptoFeeCategory(supabase, user.id);
    if (!category) return { error: "Gagal menyiapkan kategori biaya kripto; transaksi dibatalkan." };
    feeCategoryId = category.id;
    feeDescription = `Biaya trading kripto ${symbol} (${account?.name || "Tanpa akun"})`;
  }

  const tradeDate = earlyTradeDate;
  const tradeCurrency = (account?.currency || input.currency || "IDR") as CurrencyCode;
  const { error: tradeError } = await (supabase.rpc as unknown as {
    (name: string, args: Record<string, unknown>): Promise<{ data: string | null; error: { message?: string } | null }>;
  })("atomic_create_crypto_trade", {
    p_user_id: user.id,
    p_account_id: account?.id ?? null,
    p_symbol: symbol,
    p_currency: tradeCurrency,
    p_fee_currency: tradeCurrency,
    p_type: input.type,
    p_quantity: quantity,
    p_requested_amount: requestedAmount,
    p_gross_amount: grossAmount,
    p_fee_amount: skipCashImpact ? 0 : feeAmount,
    p_price_per_unit: pricePerUnit,
    p_cost_basis: costBasis,
    p_realized_pnl: realizedPnl,
    p_notes: input.notes?.trim() || null,
    p_trade_date: tradeDate,
    p_fee_category_id: feeCategoryId,
    p_fee_description: feeDescription,
    p_skip_cash_impact: skipCashImpact,
  });
  if (tradeError) {
    const msg = tradeError.message || "";
    if (msg.toLowerCase().includes("insufficient balance")) return { error: "Saldo akun tidak mencukupi" };
    return { error: msg || "Gagal mencatat transaksi kripto" };
  }

  try {
    await syncCryptoHolding(supabase, user.id, (account?.id ?? input.accountId ?? null) as any, symbol);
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
  if (trade.swap_id) {
    return { error: "Gunakan hapus swap pada baris swap agar kedua sisi tetap sinkron." };
  }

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

  const { data: deleted, error: rpcErr } = await (supabase.rpc as unknown as {
    (name: string, args: Record<string, unknown>): Promise<{ data: { account_id: string; symbol: string }[] | null; error: { message?: string } | null }>;
  })("atomic_delete_crypto_trade", { p_user_id: user.id, p_trade_id: id });
  if (rpcErr) {
    const msg = rpcErr.message || "";
    if (msg.toLowerCase().includes("insufficient balance")) {
      return { error: "Saldo akun tidak cukup untuk membatalkan transaksi ini" };
    }
    return { error: msg || "Gagal menghapus transaksi kripto" };
  }
  const row = Array.isArray(deleted) ? deleted[0] : null;
  const syncAccountId = row?.account_id || trade.account_id;
  const syncSymbol = row?.symbol || cleanSymbol(trade.symbol);

  await syncCryptoHolding(supabase, user.id, syncAccountId, syncSymbol);
  revalidatePath("/investments");
  revalidatePath("/accounts");
  revalidatePath("/net-worth");
  revalidatePath("/dashboard");
  revalidatePath("/transactions");
  return { success: true };
}

export async function updateCryptoTrade(input: {
  id: string;
  accountId?: string;
  quantity: number;
  grossAmount: number;
  requestedAmount: number;
  feeAmount?: number;
  pricePerUnit: number;
  notes?: string | null;
  tradeDate?: string;
  skipCashImpact?: boolean;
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
  if ((trade as any).swap_id) {
    return { error: "Gunakan edit swap pada baris swap agar kedua sisi tetap sinkron." };
  }
  if (trade.type === "sell" && feeAmount > grossAmount) {
    return { error: "Biaya penjualan tidak boleh melebihi hasil penjualan" };
  }

  const account = trade.account as unknown as {
    id: string;
    current_balance: number;
    currency?: string;
  } | null;
  const existingSkip = !!(trade as { skip_cash_impact?: boolean }).skip_cash_impact;
  if (!account && !existingSkip) return { error: "Akun investasi tidak ditemukan" };
  const skipCashImpact = !!input.skipCashImpact;
  if (skipCashImpact !== existingSkip) {
    return { error: "Perubahan mode 'tanpa dampak saldo' belum didukung saat edit. Hapus lalu catat ulang transaksi ini." };
  }
  const oldCashEffect = Number(trade.gross_amount);
  const newCashEffect = grossAmount;
  const tradeDate = normalizeISODate(input.tradeDate || trade.trade_date, await getUserTimeZone());
  const targetAccountId = (input.accountId || trade.account_id || null) as string | null;
  const movingAccount = (targetAccountId || null) !== (trade.account_id || null);
  let targetAccount = account;
  if (movingAccount && targetAccountId) {
    const { data: nextAcc, error: nextAccErr } = await supabase
      .from("accounts")
      .select("id, name, currency, current_balance")
      .eq("id", targetAccountId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (nextAccErr) return { error: nextAccErr.message };
    if (!nextAcc) return { error: "Akun tujuan tidak ditemukan" };
    if (String((nextAcc as any).currency || "IDR") !== String((account as any)?.currency || trade.currency || "IDR")) {
      return { error: "Mata uang akun tujuan harus sama dengan akun transaksi." };
    }
    targetAccount = nextAcc as any;
  } else if (movingAccount && !targetAccountId) {
    if (!existingSkip) return { error: "Akun tujuan wajib untuk transaksi dengan dampak saldo." };
    targetAccount = null;
  }

  // Chronological ledger validation on the candidate history BEFORE any
  // money moves (covers oversell edits and buy edits that later sells depend on).
  let historicalSellCostBasis: number | null = null;
  const symbol = cleanSymbol(trade.symbol);
  try {
    const sourceTrades = await fetchCryptoLedgerTrades(supabase, user.id, trade.account_id, symbol);
    const sourceCandidate = movingAccount
      ? sourceTrades.filter((entry) => entry.id !== input.id)
      : sourceTrades.map((entry) => (entry.id === input.id ? { ...entry, quantity, gross_amount: grossAmount, fee_amount: feeAmount, trade_date: tradeDate } : entry));
    const sourceErr = validateCryptoLedger(sourceCandidate);
    if (sourceErr) return { error: sourceErr };
    if (!movingAccount && trade.type === "sell") {
      historicalSellCostBasis = cryptoSellCostBasisAtDate(sourceCandidate as CryptoLedgerEntry[], input.id);
    }

    if (movingAccount) {
      const targetTrades = await fetchCryptoLedgerTrades(supabase, user.id, targetAccountId, symbol);
      const targetCandidate = [...targetTrades.filter((entry) => entry.id !== input.id), { id: input.id, type: trade.type as "buy" | "sell", quantity, gross_amount: grossAmount, fee_amount: feeAmount, trade_date: tradeDate, created_at: String((trade as any).created_at || new Date().toISOString()) } as any]
        .sort((a: any,b: any) => String(a.trade_date).localeCompare(String(b.trade_date)) || String(a.created_at || "").localeCompare(String(b.created_at || "")) || String(a.id).localeCompare(String(b.id)));
      const targetErr = validateCryptoLedger(targetCandidate as any);
      if (targetErr) return { error: targetErr };
      if (trade.type === "sell") {
        historicalSellCostBasis = cryptoSellCostBasisAtDate(targetCandidate as CryptoLedgerEntry[], input.id);
      }
    }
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

  // #16: cost basis / realized pnl from chronological ledger for sells.
  let newCostBasis = trade.type === "buy" ? grossAmount + feeAmount : (Number(trade.cost_basis) || 0) * (quantity / (Number(trade.quantity) || 1));
  if (trade.type === "sell") {
    if (historicalSellCostBasis !== null) {
      newCostBasis = historicalSellCostBasis;
    } else {
      const holdingAccountId = movingAccount ? targetAccountId : trade.account_id;
      const { data: basisHolding } = await supabase
        .from("crypto_holdings")
        .select("*")
        .eq("user_id", user.id)
        .eq("account_id", holdingAccountId)
        .eq("symbol", symbol)
        .maybeSingle();
      const heldQty = Number((basisHolding as any)?.quantity || 0) + (movingAccount ? 0 : (Number(trade.quantity) || 0));
      const heldCost = Number((basisHolding as any)?.cost_basis || 0) + (movingAccount ? 0 : (Number(trade.cost_basis) || 0));
      if (movingAccount) {
        const tQty = Number((basisHolding as any)?.quantity || 0);
        const tCost = Number((basisHolding as any)?.cost_basis || 0);
        if (!(tQty + 1e-9 >= quantity)) {
          return { error: `Jumlah jual melebihi kepemilikan di akun tujuan. Tersedia: ${tQty}, Dijual: ${quantity}` };
        }
        newCostBasis = tQty > 0 ? (quantity / tQty) * tCost : 0;
      } else {
        if (!(heldQty + 1e-9 >= quantity)) {
          return { error: `Jumlah jual melebihi kepemilikan. Tersedia: ${heldQty - (Number(trade.quantity) || 0)}, Dijual: ${quantity}` };
        }
        newCostBasis = heldQty > 0 ? (quantity / heldQty) * heldCost : 0;
      }
    }
  }
  const realizedPnl = trade.type === "sell" ? grossAmount - feeAmount - newCostBasis : 0;

  const oldGrossEffect = trade.type === "buy" ? -Number(trade.gross_amount) : Number(trade.gross_amount);
  const newGrossEffect = trade.type === "buy" ? -grossAmount : grossAmount;

  let resolvedFeeCategoryId: string | null = null;
  if (!skipCashImpact && feeAmount > 0) {
    const feeCategory = await getCryptoFeeCategory(supabase, user.id);
    if (!feeCategory) return { error: "Kategori fee kripto tidak ditemukan" };
    resolvedFeeCategoryId = (feeCategory as any).id;
  }

  const { error: rpcError } = await (supabase as any).rpc("atomic_update_crypto_trade", {
    p_user_id: user.id,
    p_trade_id: trade.id,
    p_old_account_id: trade.account_id,
    p_new_account_id: targetAccountId,
    p_old_gross_effect: oldGrossEffect,
    p_new_gross_effect: newGrossEffect,
    p_currency: (targetAccount as any)?.currency || trade.currency || "IDR",
    p_fee_currency: trade.fee_currency || (targetAccount as any)?.currency || trade.currency || "IDR",
    p_quantity: quantity,
    p_requested_amount: requestedAmount,
    p_gross_amount: grossAmount,
    p_fee_amount: skipCashImpact ? 0 : feeAmount,
    p_price_per_unit: pricePerUnit,
    p_cost_basis: newCostBasis,
    p_realized_pnl: realizedPnl,
    p_notes: input.notes?.trim() || null,
    p_trade_date: tradeDate,
    p_has_old_fee_tx: !!oldFeeTx,
    p_new_fee_category_id: resolvedFeeCategoryId,
    p_new_fee_description: `${trade.type === "buy" ? "Biaya beli" : "Biaya jual"} ${symbol}`,
    p_skip_cash_impact: skipCashImpact,
  });
  if (rpcError) {
    const msg = String(rpcError.message || "Gagal memperbarui trade crypto");
    if (msg.includes("Insufficient balance")) return { error: `Saldo akun tidak cukup untuk perubahan ini.` };
    return { error: msg };
  }

  revalidatePath("/investments");
  revalidatePath("/accounts");
  revalidatePath("/net-worth");
  revalidatePath("/dashboard");
  revalidatePath("/transactions");
  return { success: true };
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
  if ((from as any).type !== "investment") return { error: "Akun asal harus akun investasi." };
  if ((from as any).is_active === false || (to as any).is_active === false) return { error: "Akun asal/tujuan tidak aktif." };
  if (from.currency !== to.currency)
    return {
      error:
        "Transfer saldo akun investasi saat ini harus menggunakan mata uang yang sama",
    };
  const netAmount = grossAmount;
  const transferDate = input.transferDate || new Date().toISOString();

  // Atomic check+insert (locks rows) to prevent stale-balance race; trigger moves balances.
  const { data: transferId, error: transferError } = await (supabase.rpc as unknown as {
    (name: string, args: Record<string, unknown>): Promise<{ data: string | null; error: { message?: string } | null }>;
  })("atomic_create_investment_cash_transfer", {
    p_user_id: user.id,
    p_from_account_id: from.id,
    p_to_account_id: to.id,
    p_amount: grossAmount,
    p_fee_amount: feeAmount,
    p_currency: from.currency,
    p_description: input.description?.trim() || "Penarikan saldo akun investasi",
    p_transfer_date: transferDate,
  });
  if (transferError || !transferId) {
    const msg = transferError?.message || "";
    if (msg.toLowerCase().includes("insufficient balance")) {
      return { error: "Saldo akun investasi tidak mencukupi untuk nominal dan biaya" };
    }
    return { error: msg || "Gagal membuat transfer" };
  }
  const transfer = { id: transferId as string };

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
  revalidatePath("/investments");
  return { success: true, netAmount, feeAmount };
}

export type CryptoSwapFeeKind = "none" | "source" | "destination" | "crypto" | "cash";

export async function getCryptoSwaps(): Promise<CryptoSwap[]> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];
  const { data, error } = await (supabase as any)
    .from("crypto_swaps")
    .select("*, account:accounts(*)")
    .eq("user_id", user.id)
    .order("trade_date", { ascending: false })
    .order("created_at", { ascending: false });
  if (error) {
    console.error("Error fetching crypto swaps:", error);
    return [];
  }
  return (data || []) as CryptoSwap[];
}

export async function recordCryptoSwap(input: {
  accountId: string;
  sourceSymbol: string;
  destinationSymbol: string;
  sourceQuantity: number;
  destinationQuantity: number;
  executionRate: number;
  quoteAmount: number;
  quoteCurrency: CurrencyCode;
  feeAssetKind: CryptoSwapFeeKind;
  feeAssetSymbol?: string | null;
  feeQuantity?: number;
  feeQuoteAmount?: number;
  feeCashAmount?: number;
  feeCurrency?: CurrencyCode;
  platform?: string | null;
  reference?: string | null;
  txHash?: string | null;
  notes?: string | null;
  tradeDate?: string;
}) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const tradeDate = normalizeISODate(input.tradeDate, await getUserTimeZone());
  const feeKind = input.feeAssetKind || "none";
  const feeQuantity = Number(input.feeQuantity || 0);
  const feeQuoteAmount = Number(input.feeQuoteAmount || 0);
  const feeCashAmount = Number(input.feeCashAmount || 0);

  const { error } = await (supabase as any).rpc("atomic_create_crypto_swap", {
    p_user_id: user.id,
    p_account_id: input.accountId,
    p_source_symbol: cleanSymbol(input.sourceSymbol),
    p_destination_symbol: cleanSymbol(input.destinationSymbol),
    p_source_quantity: Number(input.sourceQuantity),
    p_destination_quantity: Number(input.destinationQuantity),
    p_execution_rate: Number(input.executionRate),
    p_quote_amount: Number(input.quoteAmount),
    p_quote_currency: input.quoteCurrency,
    p_fee_asset_kind: feeKind,
    p_fee_asset_symbol: input.feeAssetSymbol ? cleanSymbol(input.feeAssetSymbol) : null,
    p_fee_quantity: feeQuantity,
    p_fee_quote_amount: feeQuoteAmount,
    p_fee_cash_amount: feeCashAmount,
    p_fee_currency: input.feeCurrency || input.quoteCurrency,
    p_platform: input.platform?.trim() || null,
    p_reference: input.reference?.trim() || null,
    p_tx_hash: input.txHash?.trim() || null,
    p_notes: input.notes?.trim() || null,
    p_trade_date: tradeDate,
  });
  if (error) return { error: error.message || "Gagal mencatat swap kripto" };

  revalidatePath("/investments");
  revalidatePath("/accounts");
  revalidatePath("/dashboard");
  revalidatePath("/net-worth");
  revalidatePath("/transactions");
  return { success: true };
}

export async function updateCryptoSwap(input: {
  id: string;
  accountId: string;
  sourceSymbol: string;
  destinationSymbol: string;
  sourceQuantity: number;
  destinationQuantity: number;
  executionRate: number;
  quoteAmount: number;
  quoteCurrency: CurrencyCode;
  feeAssetKind: CryptoSwapFeeKind;
  feeAssetSymbol?: string | null;
  feeQuantity?: number;
  feeQuoteAmount?: number;
  feeCashAmount?: number;
  feeCurrency?: CurrencyCode;
  platform?: string | null;
  reference?: string | null;
  txHash?: string | null;
  notes?: string | null;
  tradeDate?: string;
}) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const tradeDate = normalizeISODate(input.tradeDate, await getUserTimeZone());
  const { error } = await (supabase as any).rpc("atomic_update_crypto_swap", {
    p_user_id: user.id,
    p_swap_id: input.id,
    p_account_id: input.accountId,
    p_source_symbol: cleanSymbol(input.sourceSymbol),
    p_destination_symbol: cleanSymbol(input.destinationSymbol),
    p_source_quantity: Number(input.sourceQuantity),
    p_destination_quantity: Number(input.destinationQuantity),
    p_execution_rate: Number(input.executionRate),
    p_quote_amount: Number(input.quoteAmount),
    p_quote_currency: input.quoteCurrency,
    p_fee_asset_kind: input.feeAssetKind || "none",
    p_fee_asset_symbol: input.feeAssetSymbol ? cleanSymbol(input.feeAssetSymbol) : null,
    p_fee_quantity: Number(input.feeQuantity || 0),
    p_fee_quote_amount: Number(input.feeQuoteAmount || 0),
    p_fee_cash_amount: Number(input.feeCashAmount || 0),
    p_fee_currency: input.feeCurrency || input.quoteCurrency,
    p_platform: input.platform?.trim() || null,
    p_reference: input.reference?.trim() || null,
    p_tx_hash: input.txHash?.trim() || null,
    p_notes: input.notes?.trim() || null,
    p_trade_date: tradeDate,
  });
  if (error) return { error: error.message || "Gagal memperbarui swap kripto" };

  revalidatePath("/investments");
  revalidatePath("/accounts");
  revalidatePath("/dashboard");
  revalidatePath("/net-worth");
  revalidatePath("/transactions");
  return { success: true };
}

export async function deleteCryptoSwap(id: string) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };
  const { error } = await (supabase as any).rpc("atomic_delete_crypto_swap", {
    p_user_id: user.id,
    p_swap_id: id,
  });
  if (error) return { error: error.message || "Gagal menghapus swap kripto" };

  revalidatePath("/investments");
  revalidatePath("/accounts");
  revalidatePath("/dashboard");
  revalidatePath("/net-worth");
  revalidatePath("/transactions");
  return { success: true };
}
