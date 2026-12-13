"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { normalizeISODate } from "@/lib/utils/date";
import { getUserTimeZone } from "@/lib/utils/timezone-server";
import { EnrichedEtfHolding, EnrichedEtfTrade, type CurrencyCode } from "@/types/database";
import { roundEtfQuantity } from "@/lib/utils/etf";
import { roundMoney } from "@/lib/utils/currency";

const cleanTicker = (v: string) => v.trim().toUpperCase();
const EPS = 1e-9;

type EtfLedgerEntry = {
  id: string;
  type: string;
  quantity: number | string;
  trade_date: string;
  created_at: string;
};

/** Chronological replay: a sell may never exceed the position held on its date. */
function validateEtfLedger(trades: EtfLedgerEntry[]): string | null {
  const ordered = [...trades].sort(
    (a, b) =>
      String(a.trade_date).localeCompare(String(b.trade_date)) ||
      String(a.created_at).localeCompare(String(b.created_at)) ||
      String(a.id).localeCompare(String(b.id)),
  );
  let quantity = 0;
  for (const trade of ordered) {
    const q = Number(trade.quantity) || 0;
    if (trade.type === "sell") {
      if (q > quantity + EPS) {
        return "Perubahan ini membuat jumlah jual melebihi kepemilikan pada tanggal transaksi.";
      }
      quantity = Math.max(0, quantity - q);
    } else {
      quantity += q;
    }
  }
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchEtfLedgerTrades(supabase: any, userId: string, accountId: string, ticker: string): Promise<EtfLedgerEntry[]> {
  const { data, error } = await supabase
    .from("etf_trades")
    .select("id, type, quantity, trade_date, created_at")
    .eq("user_id", userId)
    .eq("account_id", accountId)
    .ilike("ticker", cleanTicker(ticker));
  if (error) throw new Error(error.message);
  return (data || []) as EtfLedgerEntry[];
}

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

function revalidateEtfPaths() {
  revalidatePath("/investments");
  revalidatePath("/accounts");
  revalidatePath("/dashboard");
  revalidatePath("/net-worth");
  revalidatePath("/transactions");
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getEtfFeeCategory(supabase: any, userId: string) {
  const { data } = await supabase
    .from("categories")
    .select("id")
    .eq("user_id", userId)
    .eq("type", "expense")
    .in("name", ["ETF Trading Fee", "Biaya Trading ETF", "Investment"])
    .limit(1)
    .maybeSingle();
  if (data) return data;
  const { data: created, error } = await supabase
    .from("categories")
    .insert({
      user_id: userId,
      name: "ETF Trading Fee",
      type: "expense",
      icon: "TrendingUp",
      is_default: false,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return created;
}

/**
 * Insert the broker-fee expense with its source trade link.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function insertEtfFee(supabase: any, args: {
  userId: string;
  accountId: string;
  categoryId: string;
  fee: number;
  currency: string;
  tradeId: string;
  description: string;
  tradeDate: string;
}) {
  const base = {
    user_id: args.userId,
    account_id: args.accountId,
    category_id: args.categoryId,
    type: "expense",
    amount: args.fee,
    currency: args.currency,
    description: args.description,
    transaction_date: args.tradeDate,
  };
  const { error } = await supabase
    .from("transactions")
    .insert({ ...base, etf_trade_id: args.tradeId });
  return { error: error ?? null };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function deleteEtfFee(supabase: any, tradeId: string, userId: string) {
  const { error } = await supabase
    .from("transactions")
    .delete()
    .eq("etf_trade_id", tradeId)
    .eq("user_id", userId);
  return { error: error ?? null };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function syncEtfHolding(supabase: any, userId: string, accountId: string, ticker: string) {
  const clean = cleanTicker(ticker);

  // Settlement currency follows the investment account.
  const { data: account } = await supabase
    .from("accounts")
    .select("currency")
    .eq("id", accountId)
    .eq("user_id", userId)
    .maybeSingle();
  const currency = account?.currency || "IDR";

  const { data: trades, error } = await supabase
    .from("etf_trades")
    .select("*")
    .eq("user_id", userId)
    .eq("account_id", accountId)
    .ilike("ticker", clean)
    .order("trade_date", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  let quantity = 0;
  let costBasis = 0;
  for (const t of trades || []) {
    const q = Number(t.quantity);
    if (t.type === "buy") {
      quantity += q;
      costBasis += Number(t.buy_cost) || 0;
    } else {
      const cur = quantity > 0 ? (q / quantity) * costBasis : 0;
      // Recompute realized P&L from the replayed cost so buy edits cascade
      // to later sells (mirrors the stock sync).
      const replayRealized = (Number(t.gross_amount) || 0) - (Number(t.fee_amount) || 0) - cur;
      if (
        Math.abs((Number(t.buy_cost) || 0) - cur) > 0.005 ||
        Math.abs((Number(t.realized_pnl) || 0) - replayRealized) > 0.005
      ) {
        const { error: tradeUpdateError } = await supabase
          .from("etf_trades")
          .update({ buy_cost: cur, realized_pnl: replayRealized })
          .eq("id", t.id)
          .eq("user_id", userId);
        if (tradeUpdateError) throw new Error(tradeUpdateError.message);
      }
      quantity = Math.max(0, quantity - q);
      costBasis = Math.max(0, costBasis - cur);
    }
  }
  const { data: current } = await supabase
    .from("etf_holdings")
    .select("id, broker_name, notes")
    .eq("user_id", userId)
    .eq("account_id", accountId)
    .ilike("ticker", clean)
    .maybeSingle();
  if (quantity <= EPS) {
    if (current) await supabase.from("etf_holdings").delete().eq("id", current.id).eq("user_id", userId);
    return;
  }
  const payload = {
    user_id: userId,
    account_id: accountId,
    ticker: clean,
    currency,
    quantity,
    total_cost: costBasis,
    avg_buy_price: costBasis / quantity,
    broker_name: current?.broker_name || null,
    notes: current?.notes || null,
    updated_at: new Date().toISOString(),
  };
  const q = current
    ? supabase.from("etf_holdings").update(payload).eq("id", current.id).eq("user_id", userId)
    : supabase.from("etf_holdings").insert(payload);
  const { error: se } = await q;
  if (se) throw new Error(se.message);
}

export async function getEtfHoldings(): Promise<EnrichedEtfHolding[]> {
  const supabase = await createServerSupabaseClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any;
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];
  const { data, error } = await sb
    .from("etf_holdings")
    .select("*, account:accounts(*)")
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false });
  if (error) {
    console.error(error);
    return [];
  }
  return (data as EnrichedEtfHolding[]) || [];
}

export async function getEtfTrades(): Promise<EnrichedEtfTrade[]> {
  const supabase = await createServerSupabaseClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any;
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];
  const { data, error } = await sb
    .from("etf_trades")
    .select("*, account:accounts(*)")
    .eq("user_id", user.id)
    .order("trade_date", { ascending: false })
    .order("created_at", { ascending: false });
  if (error) {
    console.error(error);
    return [];
  }
  return (data as EnrichedEtfTrade[]) || [];
}

export interface RecordEtfTradeInput {
  accountId: string;
  ticker: string;
  type: "buy" | "sell";
  quantity: number;
  pricePerUnit: number;
  feeAmount?: number;
  brokerName?: string;
  tradeDate?: string;
  notes?: string | null;
}

export async function recordEtfTrade(input: RecordEtfTradeInput) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const ticker = cleanTicker(input.ticker);
  const qty = roundEtfQuantity(Number(input.quantity));
  const price = Number(input.pricePerUnit);
  const fee = Number(input.feeAmount || 0);

  if (!ticker) return { error: "Ticker ETF wajib diisi (misal: VOO, QQQ, SCHD)" };
  if (!Number.isFinite(qty) || !(qty > 0)) return { error: "Jumlah unit ETF harus lebih dari 0" };
  if (!Number.isFinite(price) || !(price > 0)) return { error: "Harga per unit ETF harus lebih dari 0" };
  if (!Number.isFinite(fee) || !(fee >= 0)) return { error: "Biaya broker tidak boleh negatif" };

  const gross = qty * price;
  if (!(gross > 0)) return { error: "Nominal transaksi ETF tidak valid" };
  if (input.type === "sell" && fee > gross + EPS) {
    return { error: "Biaya jual tidak boleh melebihi hasil penjualan bruto" };
  }

  const { data: account } = await supabase
    .from("accounts")
    .select("*")
    .eq("id", input.accountId)
    .eq("user_id", user.id)
    .single();
  if (!account) return { error: "Akun broker tidak ditemukan" };
  if (account.type !== "investment") {
    return { error: "Trade ETF hanya boleh dari akun investment." };
  }
  if (input.type === "buy" && account.is_active === false) {
    return { error: "Akun broker tidak aktif." };
  }

  const balance = Number(account.current_balance) || 0;
  let buyCost = 0;
  let realizedPnl = 0;

  const currency = (account.currency as string) || "IDR";
  if (input.type === "buy") {
    if (balance < gross + fee - EPS) {
      return {
        error: `Saldo ${account.name} tidak cukup. Dibutuhkan: ${gross + fee} ${currency}, Tersedia: ${balance} ${currency}`,
      };
    }
    buyCost = gross + fee;
  } else {
    const { data: holding } = await supabase
      .from("etf_holdings")
      .select("*")
      .eq("user_id", user.id)
      .eq("account_id", account.id)
      .ilike("ticker", ticker)
      .maybeSingle();
    const held = Number(holding?.quantity || 0);
    if (!holding || !(held + EPS >= qty)) {
      return {
        error: `Jumlah jual melebihi kepemilikan. Tersedia: ${held} unit, Dijual: ${qty} unit`,
      };
    }
    buyCost = held > 0 ? (qty / held) * Number(holding.total_cost || 0) : 0;
    realizedPnl = gross - fee - buyCost;
  }

  const tradeDateEarly = normalizeISODate(input.tradeDate, await getUserTimeZone());
  if (input.type === "sell") {
    try {
      const ledgerTrades = await fetchEtfLedgerTrades(supabase, user.id, account.id, ticker);
      const candidate: EtfLedgerEntry = {
        id: "__new_sell__",
        type: "sell",
        quantity: qty,
        trade_date: tradeDateEarly,
        created_at: new Date().toISOString(),
      };
      const ledgerError = validateEtfLedger([...ledgerTrades, candidate]);
      if (ledgerError) return { error: ledgerError };
    } catch (error) {
      return { error: error instanceof Error ? error.message : "Gagal memvalidasi riwayat ETF." };
    }
  }

  // Manual account balance adjustment handles gross cash movement only.
  // Broker fee is recorded as an expense transaction below; the DB trigger
  // on transactions handles its balance effect. Including fee here too would
  // double-count it.
  const nextBalance = input.type === "buy" ? balance - gross : balance + gross;
  let createBalOk: boolean;
  try {
    createBalOk = await casUpdateAccountBalance(supabase, account.id, user.id, balance, nextBalance, account.currency || "IDR");
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Gagal memperbarui saldo." };
  }
  if (!createBalOk) return { error: BALANCE_CONFLICT_ERROR };

  const tradeDate = tradeDateEarly;
  const { data: trade, error: te } = await supabase
    .from("etf_trades")
    .insert({
      user_id: user.id,
      account_id: account.id,
      ticker,
      currency: (account.currency as CurrencyCode) || "IDR",
      type: input.type,
      quantity: qty,
      price_per_unit: price,
      gross_amount: gross,
      fee_amount: fee,
      buy_cost: buyCost,
      realized_pnl: realizedPnl,
      notes: input.notes?.trim() || null,
      trade_date: tradeDate,
    })
    .select("id")
    .single();
  if (te || !trade) {
    await supabase
      .from("accounts")
      .update({ current_balance: balance })
      .eq("id", account.id)
      .eq("user_id", user.id);
    return { error: te?.message || "Gagal mencatat transaksi ETF" };
  }

  if (fee > EPS) {
    const cat = await getEtfFeeCategory(supabase, user.id);
    const { error: fe } = await insertEtfFee(supabase, {
      userId: user.id,
      accountId: account.id,
      categoryId: cat.id,
      fee,
      currency: account.currency || "IDR",
      tradeId: trade.id,
      description: `Biaya trading ETF ${ticker} (${account.name})`,
      tradeDate,
    });
    if (fe) {
      await supabase.from("etf_trades").delete().eq("id", trade.id).eq("user_id", user.id);
      await supabase
        .from("accounts")
        .update({ current_balance: balance })
        .eq("id", account.id)
        .eq("user_id", user.id);
      return { error: "Gagal mencatat biaya broker ETF; transaksi dibatalkan" };
    }
  }

  // Keep broker name on the holding if provided.
  if (input.brokerName?.trim()) {
    await supabase
      .from("etf_holdings")
      .update({ broker_name: input.brokerName.trim() })
      .eq("user_id", user.id)
      .eq("account_id", account.id)
      .ilike("ticker", ticker);
  }

  try {
    await syncEtfHolding(supabase, user.id, account.id, ticker);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Gagal menyinkronkan kepemilikan ETF" };
  }
  revalidateEtfPaths();
  return { success: true, realizedPnl, quantity: qty, grossAmount: gross };
}

/**
 * Beli ETF berdasarkan NOMINAL (cicilan / DCA).
 * User cukup isi "uang yang mau dipakai" + harga per unit,
 * jumlah unit dihitung otomatis (fraksional, 6 desimal).
 * Transaksi berikutnya bisa diulang — setiap cicilan menambah posisi
 * dan harga rata-rata dihitung ulang lewat syncEtfHolding.
 */
export async function recordEtfBuyByNominal(input: {
  accountId: string;
  ticker: string;
  nominalAmount: number; // bruto (qty x price), fee dihitung terpisah
  pricePerUnit: number;
  feeAmount?: number;
  brokerName?: string;
  tradeDate?: string;
  notes?: string | null;
}) {
  const nominal = Number(input.nominalAmount);
  const price = Number(input.pricePerUnit);
  if (!(nominal > 0)) return { error: "Nominal cicilan harus lebih dari 0" };
  if (!(price > 0)) return { error: "Harga per unit ETF harus lebih dari 0" };
  const quantity = roundEtfQuantity(nominal / price);
  if (!(quantity > 0)) {
    return {
      error:
        "Nominal terlalu kecil untuk 1 unit minimum (0,000001). Naikkan nominal atau turunkan harga.",
    };
  }
  // Snap gross to the rounded quantity so preview == ledger exactly.
  const snappedGross = quantity * price;
  const result = await recordEtfTrade({
    accountId: input.accountId,
    ticker: input.ticker,
    type: "buy",
    quantity,
    pricePerUnit: price,
    feeAmount: input.feeAmount,
    brokerName: input.brokerName,
    tradeDate: input.tradeDate,
    notes: input.notes,
  });
  if (result.error) return result;
  return { ...result, quantity, grossAmount: snappedGross };
}

/**
 * Jual ETF sebagian berdasarkan persentase kepemilikan
 * (25% / 50% / 75% / 100%). Sisa posisi tetap disimpan.
 */
export async function recordEtfSellByPercent(input: {
  holdingId: string;
  percent: number; // 0-100
  pricePerUnit: number;
  feeAmount?: number;
  tradeDate?: string;
  notes?: string | null;
}) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };
  const pct = Number(input.percent);
  if (!(pct > 0 && pct <= 100)) return { error: "Persentase jual harus 1–100%" };
  const price = Number(input.pricePerUnit);
  if (!(price > 0)) return { error: "Harga jual per unit harus lebih dari 0" };

  const { data: holding } = await supabase
    .from("etf_holdings")
    .select("*")
    .eq("id", input.holdingId)
    .eq("user_id", user.id)
    .single();
  if (!holding) return { error: "Kepemilikan ETF tidak ditemukan" };

  const held = Number(holding.quantity) || 0;
  if (!(held > 0)) return { error: "Tidak ada unit ETF yang dimiliki" };

  // 100% -> sell everything (avoid dust); otherwise fractional partial.
  const qty =
    pct >= 100
      ? held
      : roundEtfQuantity((held * pct) / 100);
  if (!(qty > 0)) return { error: "Jumlah jual terlalu kecil" };

  return recordEtfTrade({
    accountId: holding.account_id,
    ticker: holding.ticker,
    type: "sell",
    quantity: qty,
    pricePerUnit: price,
    feeAmount: input.feeAmount,
    tradeDate: input.tradeDate,
    notes: input.notes,
  });
}

export async function updateEtfTrade(input: {
  id: string;
  quantity: number;
  pricePerUnit: number;
  feeAmount?: number;
  notes?: string | null;
  tradeDate?: string;
}) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const qty = roundEtfQuantity(Number(input.quantity));
  const price = Number(input.pricePerUnit);
  const fee = Number(input.feeAmount || 0);
  if (!(qty > 0)) return { error: "Jumlah unit ETF harus lebih dari 0" };
  if (!(price > 0)) return { error: "Harga per unit ETF harus lebih dari 0" };
  if (!(fee >= 0)) return { error: "Biaya broker tidak boleh negatif" };

  const gross = qty * price;
  if (!(gross > 0)) return { error: "Nominal transaksi ETF tidak valid" };

  const { data: trade, error: tradeFetchError } = await supabase
    .from("etf_trades")
    .select("*")
    .eq("id", input.id)
    .eq("user_id", user.id)
    .single();
  if (tradeFetchError) return { error: tradeFetchError.message };
  if (!trade) return { error: "Transaksi ETF tidak ditemukan" };

  const { data: account, error: accountError } = await supabase
    .from("accounts")
    .select("id, name, currency, current_balance")
    .eq("id", trade.account_id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (accountError) return { error: accountError.message };
  if (!account) return { error: "Akun broker tidak ditemukan" };

  const tradeDateEarly = input.tradeDate
    ? normalizeISODate(input.tradeDate, await getUserTimeZone())
    : trade.trade_date;
  try {
    const ledgerTrades = await fetchEtfLedgerTrades(supabase, user.id, account.id, trade.ticker);
    const candidate = ledgerTrades.map((entry) =>
      entry.id === input.id ? { ...entry, quantity: qty, trade_date: tradeDateEarly } : entry,
    );
    const ledgerError = validateEtfLedger(candidate);
    if (ledgerError) return { error: ledgerError };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Gagal memvalidasi riwayat ETF." };
  }

  const { data: linkedFee, error: linkedFeeError } = await supabase
    .from("transactions")
    .select("id, amount")
    .eq("etf_trade_id", input.id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (linkedFeeError) return { error: linkedFeeError.message };

  const oldGross = Number(trade.gross_amount) || 0;
  const oldFee = Number(linkedFee?.amount) || 0;
  const oldQty = Number(trade.quantity) || 0;
  const oldBuyCost = Number(trade.buy_cost) || 0;

  if (trade.type === "sell" && fee > gross + EPS) {
    return { error: "Biaya jual tidak boleh melebihi hasil penjualan bruto" };
  }

  // Proportional buy cost for sells (partial-sell aware).
  let newBuyCost = gross + fee;
  let realizedPnl = 0;
  if (trade.type === "sell") {
    const { data: holding } = await supabase
      .from("etf_holdings")
      .select("*")
      .eq("user_id", user.id)
      .eq("account_id", account.id)
      .ilike("ticker", trade.ticker)
      .maybeSingle();
    // Current holding already excludes this sell. Add it back to get the
    // total units available before the sale, and add its cost back.
    const heldNow = Number(holding?.quantity || 0);
    const costNow = Number(holding?.total_cost || 0);
    const maxQty = heldNow + oldQty;
    if (!(maxQty + EPS >= qty)) {
      return {
        error: `Jumlah jual melebihi kepemilikan. Tersedia: ${maxQty} unit, Dijual: ${qty} unit`,
      };
    }
    const totalCostBefore = costNow + oldBuyCost;
    newBuyCost = maxQty > 0 ? (qty / maxQty) * totalCostBefore : 0;
    realizedPnl = gross - fee - newBuyCost;
  }

  // Manual balance adjustment handles gross cash movement only. The linked
  // fee transaction's trigger applies any fee difference to the balance.
  const grossDelta = gross - oldGross;
  const balance = Number(account.current_balance) || 0;
  const projectedBalance =
    trade.type === "buy"
      ? balance - grossDelta + oldFee - fee
      : balance + grossDelta + oldFee - fee;
  if (projectedBalance < -EPS) {
    return {
      error:
        trade.type === "buy"
          ? `Saldo ${account.name} tidak cukup untuk perubahan ini.`
          : `Saldo ${account.name} tidak cukup untuk membatalkan/mengubah penjualan ini.`,
    };
  }

  const nextBalance = trade.type === "buy" ? balance - grossDelta : balance + grossDelta;
  let updateBalOk: boolean;
  try {
    updateBalOk = await casUpdateAccountBalance(supabase, account.id, user.id, balance, nextBalance, account.currency || "IDR");
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Gagal memperbarui saldo." };
  }
  if (!updateBalOk) return { error: BALANCE_CONFLICT_ERROR };

  const tradeDate = tradeDateEarly;

  const { error: updErr } = await supabase
    .from("etf_trades")
    .update({
      currency: account.currency || trade.currency || "IDR",
      quantity: qty,
      price_per_unit: price,
      gross_amount: gross,
      fee_amount: fee,
      buy_cost: newBuyCost,
      realized_pnl: realizedPnl,
      notes: input.notes?.trim() || null,
      trade_date: tradeDate,
    })
    .eq("id", input.id)
    .eq("user_id", user.id);
  if (updErr) {
    const { error: rollbackError } = await supabase
      .from("accounts")
      .update({ current_balance: balance })
      .eq("id", account.id)
      .eq("user_id", user.id);
    return {
      error: rollbackError
        ? `${updErr.message}; saldo akun juga gagal dipulihkan: ${rollbackError.message}`
        : updErr.message,
    };
  }

  let feeError: string | null = null;
  if (linkedFee && fee > EPS) {
    // Split-payment defense-in-depth (migration 056): a direct parent
    // update on a multi-leg fee row desyncs legs from the parent total.
    // Collapse to a single leg via the atomic RPC instead; other parent
    // fields are preserved from the fetched row.
    const { data: feeLegs } = await supabase
      .from("transaction_splits")
      .select("id")
      .eq("transaction_id", linkedFee.id)
      .eq("user_id", user.id);
    if (Array.isArray(feeLegs) && feeLegs.length > 1) {
      const { data: feeTxRow, error: feeTxErr } = await supabase
        .from("transactions")
        .select(
          "account_id, category_id, type, currency, description, tags, items, transaction_date",
        )
        .eq("id", linkedFee.id)
        .eq("user_id", user.id)
        .maybeSingle();
      if (feeTxErr || !feeTxRow) {
        feeError = feeTxErr?.message || "Transaksi biaya ETF tidak ditemukan";
      } else {
        const { error: rpcError } = await supabase.rpc(
          "update_transaction_with_splits",
          {
            p_transaction_id: linkedFee.id,
            p_user_id: user.id,
            p_account_id: feeTxRow.account_id ?? account.id,
            p_category_id: feeTxRow.category_id,
            p_type: feeTxRow.type,
            p_amount: fee,
            p_currency: account.currency || "IDR",
            p_description: feeTxRow.description ?? null,
            p_tags: feeTxRow.tags ?? [],
            p_items: feeTxRow.items ?? null,
            p_transaction_date: tradeDate,
            p_payments: [
              { accountId: feeTxRow.account_id ?? account.id, amount: fee },
            ],
          },
        );
        feeError = rpcError?.message || null;
      }
    } else {
      const { error } = await supabase
        .from("transactions")
        .update({
          amount: fee,
          currency: account.currency || "IDR",
          transaction_date: tradeDate,
        })
        .eq("id", linkedFee.id)
        .eq("user_id", user.id);
      feeError = error?.message || null;
    }
  } else if (linkedFee) {
    const { error } = await supabase
      .from("transactions")
      .delete()
      .eq("id", linkedFee.id)
      .eq("user_id", user.id);
    feeError = error?.message || null;
  } else if (fee > EPS) {
    try {
      const cat = await getEtfFeeCategory(supabase, user.id);
      const { error } = await insertEtfFee(supabase, {
        userId: user.id,
        accountId: account.id,
        categoryId: cat.id,
        fee,
        currency: account.currency || "IDR",
        tradeId: input.id,
        description: `Biaya trading ETF ${trade.ticker} (${account.name})`,
        tradeDate,
      });
      feeError = error ? String((error as { message?: string }).message ?? error) : null;
    } catch (error) {
      feeError = error instanceof Error ? error.message : "Gagal menyiapkan biaya ETF";
    }
  }

  if (feeError) {
    const { error: tradeRollbackError } = await supabase
      .from("etf_trades")
      .update({
        currency: trade.currency,
        quantity: trade.quantity,
        price_per_unit: trade.price_per_unit,
        gross_amount: trade.gross_amount,
        fee_amount: trade.fee_amount,
        buy_cost: trade.buy_cost,
        realized_pnl: trade.realized_pnl,
        notes: trade.notes,
        trade_date: trade.trade_date,
      })
      .eq("id", input.id)
      .eq("user_id", user.id);
    const { error: balanceRollbackError } = await supabase
      .from("accounts")
      .update({ current_balance: balance })
      .eq("id", account.id)
      .eq("user_id", user.id);
    const rollbackError =
      tradeRollbackError?.message || balanceRollbackError?.message;
    return {
      error: rollbackError
        ? `Gagal memperbarui biaya ETF (${feeError}); rollback juga gagal (${rollbackError}).`
        : `Gagal memperbarui biaya ETF: ${feeError}`,
    };
  }

  try {
    await syncEtfHolding(supabase, user.id, account.id, cleanTicker(trade.ticker));
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Gagal menyinkronkan kepemilikan ETF" };
  }
  revalidateEtfPaths();
  return { success: true, realizedPnl };
}

export async function deleteEtfTrade(id: string) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const { data: trade, error: tradeFetchError } = await supabase
    .from("etf_trades")
    .select("*")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();
  if (tradeFetchError) return { error: tradeFetchError.message };
  if (!trade) return { error: "Transaksi ETF tidak ditemukan" };

  const { data: account, error: accountError } = await supabase
    .from("accounts")
    .select("id, current_balance, currency")
    .eq("id", trade.account_id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (accountError) return { error: accountError.message };

  const { data: linkedFee, error: linkedFeeError } = await supabase
    .from("transactions")
    .select("*")
    .eq("etf_trade_id", id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (linkedFeeError) return { error: linkedFeeError.message };

  const gross = Number(trade.gross_amount) || 0;
  const fee = Number(linkedFee?.amount) || 0;

  // Deleting a buy that later sells depend on must be rejected BEFORE any
  // balance moves (deleting a sell is always ledger-safe).
  if (trade.type === "buy") {
    try {
      const ledgerTrades = await fetchEtfLedgerTrades(supabase, user.id, trade.account_id, trade.ticker);
      const ledgerError = validateEtfLedger(ledgerTrades.filter((entry) => entry.id !== id));
      if (ledgerError) return { error: `Tidak dapat menghapus: ${ledgerError}` };
    } catch (error) {
      return { error: error instanceof Error ? error.message : "Gagal memvalidasi riwayat ETF." };
    }
  }

  if (account) {
    const bal = Number(account.current_balance) || 0;
    // Manual reversal handles gross only. Fee expense tx is deleted below and
    // its DB trigger reverses the fee balance effect. Including fee here too
    // would double-count it.
    const projected =
      trade.type === "buy" ? bal + gross + fee : bal - gross + fee;
    if (projected < -EPS)
      return { error: "Saldo tidak cukup untuk membatalkan transaksi ini" };
    const next = trade.type === "buy" ? bal + gross : bal - gross;
    let deleteBalOk: boolean;
    try {
      deleteBalOk = await casUpdateAccountBalance(supabase, account.id, user.id, bal, next, account.currency || "IDR");
    } catch (error) {
      return { error: error instanceof Error ? error.message : "Gagal memperbarui saldo." };
    }
    if (!deleteBalOk) return { error: BALANCE_CONFLICT_ERROR };
  }

  if (!account) return { error: "Akun broker tidak ditemukan" };

  // Delete the expense explicitly so its balance trigger reverses the fee.
  // Deleting the fee expense tx also triggers balance reversal for the fee.
  const { error: feeDeleteError } = await deleteEtfFee(supabase, id, user.id);
  if (feeDeleteError) {
    let restoreBalanceError: string | null = null;
    if (account) {
      const { error } = await supabase
        .from("accounts")
        .update({ current_balance: Number(account.current_balance) || 0 })
        .eq("id", account.id)
        .eq("user_id", user.id);
      restoreBalanceError = error?.message || null;
    }
    return {
      error: restoreBalanceError
        ? `${feeDeleteError.message}; saldo akun gagal dipulihkan: ${restoreBalanceError}`
        : feeDeleteError.message,
    };
  }

  const { error: de } = await supabase
    .from("etf_trades")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);
  if (de) {
    let restoreFeeError: string | null = null;
    if (linkedFee) {
      const { error } = await supabase.from("transactions").insert({
        user_id: linkedFee.user_id,
        account_id: linkedFee.account_id,
        category_id: linkedFee.category_id,
        type: linkedFee.type,
        amount: linkedFee.amount,
        currency: linkedFee.currency,
        description: linkedFee.description,
        transaction_date: linkedFee.transaction_date,
        etf_trade_id: id,
      });
      restoreFeeError = error?.message || null;
    }
    let restoreBalanceError: string | null = null;
    if (account) {
      const { error } = await supabase
        .from("accounts")
        .update({ current_balance: Number(account.current_balance) || 0 })
        .eq("id", account.id)
        .eq("user_id", user.id);
      restoreBalanceError = error?.message || null;
    }
    const rollbackError = restoreFeeError || restoreBalanceError;
    return {
      error: rollbackError
        ? `${de.message}; rollback juga gagal (${rollbackError}).`
        : de.message,
    };
  }

  try {
    await syncEtfHolding(supabase, user.id, trade.account_id, cleanTicker(trade.ticker));
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Gagal menyinkronkan kepemilikan ETF" };
  }
  revalidateEtfPaths();
  return { success: true };
}
