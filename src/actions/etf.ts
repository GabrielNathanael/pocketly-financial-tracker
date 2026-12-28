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
  gross_amount?: number | string;
  fee_amount?: number | string;
  trade_date: string;
  created_at: string;
};

function sortEtfLedger(trades: EtfLedgerEntry[]) {
  return [...trades].sort(
    (a, b) =>
      String(a.trade_date).localeCompare(String(b.trade_date)) ||
      String(a.created_at).localeCompare(String(b.created_at)) ||
      String(a.id).localeCompare(String(b.id)),
  );
}

/** Chronological replay: a sell may never exceed the position held on its date. */
function validateEtfLedger(trades: EtfLedgerEntry[]): string | null {
  let quantity = 0;
  for (const trade of sortEtfLedger(trades)) {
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

// #16: proportional cost basis from chronological position at candidate sell.
function etfSellCostBasisAtDate(trades: EtfLedgerEntry[], candidateId: string): number | null {
  let quantity = 0;
  let totalCost = 0;
  for (const trade of sortEtfLedger(trades)) {
    const q = Number(trade.quantity) || 0;
    if (trade.id === candidateId) {
      if (trade.type !== "sell") return 0;
      if (q <= 0 || quantity <= EPS) return 0;
      return (q / quantity) * totalCost;
    }
    if (trade.type === "sell") {
      const costOut = quantity > EPS ? (q / quantity) * totalCost : 0;
      quantity = Math.max(0, quantity - q);
      totalCost = Math.max(0, totalCost - costOut);
    } else {
      const buyCost = Number(trade.gross_amount || 0) + Number(trade.fee_amount || 0);
      quantity += q;
      totalCost += buyCost;
    }
  }
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchEtfLedgerTrades(supabase: any, userId: string, accountId: string | null, ticker: string): Promise<EtfLedgerEntry[]> {
  let q = supabase
    .from("etf_trades")
    .select("id, type, quantity, gross_amount, fee_amount, trade_date, created_at")
    .eq("user_id", userId)
    .ilike("ticker", cleanTicker(ticker));
  q = accountId ? q.eq("account_id", accountId) : q.is("account_id", null);
  const { data, error } = await q;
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
async function syncEtfHolding(supabase: any, userId: string, accountId: string | null, ticker: string) {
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
  accountId?: string | null;
  ticker: string;
  type: "buy" | "sell";
  quantity: number;
  pricePerUnit: number;
  feeAmount?: number;
  brokerName?: string;
  tradeDate?: string;
  notes?: string | null;
  skipCashImpact?: boolean;
  currency?: string;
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

  let account: any = null;
  if (input.accountId) {
    const { data: accRow } = await supabase
      .from("accounts")
      .select("*")
      .eq("id", input.accountId)
      .eq("user_id", user.id)
      .single();
    if (!accRow) return { error: "Akun broker tidak ditemukan" };
    if (accRow.type !== "investment") {
      return { error: "Trade ETF hanya boleh dari akun investment." };
    }
    if (accRow.is_active === false) {
      return { error: "Akun broker tidak aktif." };
    }
    account = accRow;
  } else if (!input.skipCashImpact) {
    return { error: "Pilih akun terlebih dahulu" };
  }

  const balance = Number(account?.current_balance) || 0;
  let buyCost = 0;
  let realizedPnl = 0;
  const skipCashImpact = !!input.skipCashImpact;

  const currency = (account?.currency as string) || (input as any).currency || "IDR";
  if (input.type === "buy") {
    if (!skipCashImpact && balance < gross + fee - EPS) {
      return {
        error: `Saldo ${account.name} tidak cukup. Dibutuhkan: ${gross + fee} ${currency}, Tersedia: ${balance} ${currency}`,
      };
    }
    buyCost = gross + fee;
  } else {
    let holdingQ = supabase
      .from("etf_holdings")
      .select("*")
      .eq("user_id", user.id)
      .ilike("ticker", ticker);
    holdingQ = account?.id ? holdingQ.eq("account_id", account.id) : holdingQ.is("account_id", null);
    const { data: holding } = await holdingQ.maybeSingle();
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
      const ledgerTrades = await fetchEtfLedgerTrades(supabase, user.id, (account?.id ?? null) as any, ticker);
      const candidate: EtfLedgerEntry = {
        id: "__new_sell__",
        type: "sell",
        quantity: qty,
        gross_amount: gross,
        fee_amount: fee,
        trade_date: tradeDateEarly,
        created_at: new Date().toISOString(),
      };
      const ledgerWithCandidate = [...ledgerTrades, candidate];
      const ledgerError = validateEtfLedger(ledgerWithCandidate);
      if (ledgerError) return { error: ledgerError };
      const historicalCost = etfSellCostBasisAtDate(ledgerWithCandidate, "__new_sell__");
      if (historicalCost !== null) {
        buyCost = historicalCost;
        realizedPnl = gross - fee - buyCost;
      }
    } catch (error) {
      return { error: error instanceof Error ? error.message : "Gagal memvalidasi riwayat ETF." };
    }
  }

  // Atomic create: gross balance + trade + fee tx in one DB tx
  let feeCategoryId: string | null = null;
  let feeDescription: string | null = null;
  if (!skipCashImpact && fee > EPS) {
    const cat = await getEtfFeeCategory(supabase, user.id);
    feeCategoryId = cat.id;
    feeDescription = `Biaya trading ETF ${ticker} (${account?.name || "Tanpa akun"})`;
  }

  const tradeDate = tradeDateEarly;
  const { error: te } = await (supabase.rpc as unknown as {
    (name: string, args: Record<string, unknown>): Promise<{ data: string | null; error: { message?: string } | null }>;
  })("atomic_create_etf_trade", {
    p_user_id: user.id,
    p_account_id: account.id,
    p_ticker: ticker,
    p_currency: (account.currency as CurrencyCode) || "IDR",
    p_type: input.type,
    p_quantity: qty,
    p_price_per_unit: price,
    p_gross_amount: gross,
    p_fee_amount: skipCashImpact ? 0 : fee,
    p_buy_cost: buyCost,
    p_realized_pnl: realizedPnl,
    p_notes: input.notes?.trim() || null,
    p_trade_date: tradeDate,
    p_fee_category_id: feeCategoryId,
    p_fee_description: feeDescription,
    p_skip_cash_impact: skipCashImpact,
  });
  if (te) {
    const msg = te.message || "";
    if (msg.toLowerCase().includes("insufficient balance")) return { error: "Saldo akun tidak mencukupi" };
    return { error: msg || "Gagal mencatat transaksi ETF" };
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
  accountId?: string;
  quantity: number;
  pricePerUnit: number;
  feeAmount?: number;
  notes?: string | null;
  tradeDate?: string;
  skipCashImpact?: boolean;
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
  const oldAccountId = (trade.account_id || null) as string | null;
  const existingSkip = !!(trade as { skip_cash_impact?: boolean }).skip_cash_impact;
  if (!oldAccountId && !existingSkip) return { error: "Transaksi lama tidak memiliki akun tertaut." };

  let account: any = null;
  if (oldAccountId) {
    const { data: accRow, error: accountError } = await supabase
      .from("accounts")
      .select("id, name, currency, current_balance")
      .eq("id", oldAccountId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (accountError) return { error: accountError.message };
    if (!accRow) return { error: "Akun broker tidak ditemukan" };
    account = accRow;
  }
  const targetAccountId = (input.accountId || oldAccountId || null) as string | null;
  const movingAccount = (targetAccountId || null) !== (oldAccountId || null);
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
    if (account && String(nextAcc.currency || "IDR") !== String(account.currency || "IDR")) {
      return { error: "Mata uang akun tujuan harus sama dengan akun transaksi." };
    }
    targetAccount = nextAcc as typeof account;
  } else if (movingAccount && !targetAccountId) {
    if (!existingSkip) return { error: "Akun tujuan wajib untuk transaksi dengan dampak saldo." };
    targetAccount = null;
  }

  const skipCashImpact = !!input.skipCashImpact;
  if (skipCashImpact !== existingSkip) {
    return { error: "Perubahan mode 'tanpa dampak saldo' belum didukung saat edit. Hapus lalu catat ulang transaksi ini." };
  }
  const tradeDateEarly = input.tradeDate
    ? normalizeISODate(input.tradeDate, await getUserTimeZone())
    : trade.trade_date;
  let historicalSellCostBasis: number | null = null;
  try {
    const sourceTrades = await fetchEtfLedgerTrades(supabase, user.id, account.id, trade.ticker);
    const sourceCandidate = movingAccount
      ? sourceTrades.filter((entry) => entry.id !== input.id)
      : sourceTrades.map((entry) => (entry.id === input.id ? { ...entry, quantity: qty, gross_amount: gross, fee_amount: fee, trade_date: tradeDateEarly } : entry));
    const sourceErr = validateEtfLedger(sourceCandidate);
    if (sourceErr) return { error: sourceErr };
    if (!movingAccount && trade.type === "sell") {
      historicalSellCostBasis = etfSellCostBasisAtDate(sourceCandidate as EtfLedgerEntry[], input.id);
    }
    if (movingAccount) {
      const targetTrades = await fetchEtfLedgerTrades(supabase, user.id, targetAccountId, trade.ticker);
      const targetCandidate = [...targetTrades.filter((entry) => entry.id !== input.id), { id: input.id, type: trade.type as "buy" | "sell", quantity: qty, gross_amount: gross, fee_amount: fee, trade_date: tradeDateEarly, created_at: String((trade as any).created_at || new Date().toISOString()) } as any]
        .sort((a: any,b: any) => String(a.trade_date).localeCompare(String(b.trade_date)) || String(a.created_at || "").localeCompare(String(b.created_at || "")) || String(a.id).localeCompare(String(b.id)));
      const targetErr = validateEtfLedger(targetCandidate as any);
      if (targetErr) return { error: targetErr };
      if (trade.type === "sell") {
        historicalSellCostBasis = etfSellCostBasisAtDate(targetCandidate as EtfLedgerEntry[], input.id);
      }
    }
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
  const oldQty = Number(trade.quantity) || 0;
  const oldBuyCost = Number(trade.buy_cost) || 0;

  if (trade.type === "sell" && fee > gross + EPS) {
    return { error: "Biaya jual tidak boleh melebihi hasil penjualan bruto" };
  }

  // #16: proportional buy cost for sells from chronological ledger (fallback to snapshot).
  let newBuyCost = gross + fee;
  let realizedPnl = 0;
  if (trade.type === "sell") {
    const { data: holding } = await supabase
      .from("etf_holdings")
      .select("*")
      .eq("user_id", user.id)
      .eq("account_id", movingAccount ? targetAccountId : account.id)
      .ilike("ticker", trade.ticker)
      .maybeSingle();
    const heldNow = Number(holding?.quantity || 0);
    const costNow = Number(holding?.total_cost || 0);
    const maxQty = heldNow + (movingAccount ? 0 : oldQty);
    if (!(maxQty + EPS >= qty)) {
      return {
        error: `Jumlah jual melebihi kepemilikan. Tersedia: ${maxQty} unit, Dijual: ${qty} unit`,
      };
    }
    const totalCostBefore = costNow + (movingAccount ? 0 : oldBuyCost);
    const snapshotCost = maxQty > 0 ? (qty / maxQty) * totalCostBefore : 0;
    newBuyCost = historicalSellCostBasis ?? snapshotCost;
    realizedPnl = gross - fee - newBuyCost;
  }

  const oldGrossEffect = trade.type === "buy" ? -oldGross : oldGross;
  const newGrossEffect = trade.type === "buy" ? -gross : gross;
  const targetCurrency = (targetAccount as any).currency || account.currency || "IDR";
  let resolvedFeeCategoryId: string | null = null;
  if (!skipCashImpact && fee > EPS) {
    const feeCat = await getEtfFeeCategory(supabase, user.id);
    if (!feeCat) return { error: "Kategori fee investasi tidak ditemukan / gagal dibuat" };
    resolvedFeeCategoryId = (feeCat as any).id;
  }

  const { error: rpcError } = await (supabase as any).rpc("atomic_update_etf_trade", {
    p_user_id: user.id,
    p_trade_id: trade.id,
    p_old_account_id: account.id,
    p_new_account_id: targetAccountId,
    p_old_gross_effect: oldGrossEffect,
    p_new_gross_effect: newGrossEffect,
    p_currency: targetCurrency,
    p_quantity: qty,
    p_price_per_unit: price,
    p_gross_amount: gross,
    p_fee_amount: skipCashImpact ? 0 : fee,
    p_buy_cost: newBuyCost,
    p_realized_pnl: realizedPnl,
    p_notes: input.notes?.trim() || null,
    p_trade_date: tradeDateEarly,
    p_old_fee_tx_id: linkedFee ? (linkedFee as any).id : null,
    p_new_fee_category_id: resolvedFeeCategoryId,
    p_new_fee_description: `Biaya broker ETF ${trade.ticker}`,
    p_skip_cash_impact: skipCashImpact,
  });
  if (rpcError) {
    const msg = String(rpcError.message || "Gagal memperbarui transaksi ETF");
    if (msg.includes("Insufficient balance")) return { error: trade.type === "buy" ? `Saldo akun tidak cukup untuk perubahan ini.` : `Saldo akun tidak cukup untuk membatalkan/mengubah penjualan ini.` };
    return { error: msg };
  }

  revalidatePath("/investments");
  revalidatePath("/accounts");
  revalidatePath("/net-worth");
  revalidatePath("/dashboard");
  revalidatePath("/transactions");
  return { success: true };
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

  // Deleting a buy that later sells depend on must be rejected BEFORE any
  // balance moves (deleting a sell is always ledger-safe).
  if (trade.type === "buy") {
    try {
      if (!trade.account_id) return { error: "Transaksi lama tidak memiliki akun tertaut." };
      const ledgerTrades = await fetchEtfLedgerTrades(supabase, user.id, trade.account_id, trade.ticker);
      const ledgerError = validateEtfLedger(ledgerTrades.filter((entry) => entry.id !== id));
      if (ledgerError) return { error: `Tidak dapat menghapus: ${ledgerError}` };
    } catch (error) {
      return { error: error instanceof Error ? error.message : "Gagal memvalidasi riwayat ETF." };
    }
  }

  const { data: deleted, error: rpcErr } = await (supabase.rpc as unknown as {
    (name: string, args: Record<string, unknown>): Promise<{ data: { account_id: string; ticker: string }[] | null; error: { message?: string } | null }>;
  })("atomic_delete_etf_trade", { p_user_id: user.id, p_trade_id: id });
  if (rpcErr) {
    const msg = rpcErr.message || "";
    if (msg.toLowerCase().includes("insufficient balance")) {
      return { error: "Saldo tidak cukup untuk membatalkan transaksi ini" };
    }
    return { error: msg || "Gagal menghapus transaksi ETF" };
  }
  const row = Array.isArray(deleted) ? deleted[0] : null;
  const syncAccountId = row?.account_id || trade.account_id;
  const syncTicker = row?.ticker || cleanTicker(trade.ticker);

  try {
    await syncEtfHolding(supabase, user.id, syncAccountId!, syncTicker);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Gagal menyinkronkan kepemilikan ETF" };
  }
  revalidateEtfPaths();
  return { success: true };
}
