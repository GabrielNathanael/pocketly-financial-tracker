"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { EnrichedStockHolding, EnrichedStockTrade } from "@/types/database";
import { formatCurrency, roundMoney } from "@/lib/utils/currency";
import {
  normalizeISODate,
  getLocalDateRangeBoundsUTC,
  getTodayDateStringInTimeZone,
  getZonedDateString,
} from "@/lib/utils/date";
import { getUserTimeZone } from "@/lib/utils/timezone-server";
import { shouldApplyStockStampDuty, STOCK_STAMP_DUTY_IDR } from "@/lib/investments/stamp-duty";

const STOCK_EPS = 0.0001;

interface StockPosition {
  lots: number;
  shares: number;
  cost: number;
}

interface StockLedgerEntry {
  id: string;
  type: string;
  lots: number | null;
  shares: number | null;
  net_amount: number | null;
  price_per_share: number | null;
  trade_date: string;
  created_at: string;
}

function getStockTradeUnits(trade: {
  lots?: number | null;
  shares?: number | null;
  net_amount?: number | null;
  price_per_share?: number | null;
}) {
  let lots = Number(trade.lots) || Number(trade.shares) / 100 || 0;
  let shares = Number(trade.shares) || Math.round(lots * 100);
  const amount = Number(trade.net_amount) || 0;

  if (lots <= 0 && shares <= 0 && amount > 0) {
    if (Number(trade.price_per_share) > 0) {
      shares = Math.round(amount / Number(trade.price_per_share));
      lots = shares / 100;
    } else {
      lots = Math.max(1, Math.round(amount / 1_000_000));
      shares = lots * 100;
    }
  }

  return { lots, shares };
}

function applyStockTrade(position: StockPosition, trade: {
  type: string;
  lots?: number | null;
  shares?: number | null;
  net_amount?: number | null;
  price_per_share?: number | null;
}) {
  const { lots, shares } = getStockTradeUnits(trade);
  if (trade.type === "buy") {
    position.lots += lots;
    position.shares += shares;
    position.cost += Number(trade.net_amount) || 0;
    return 0;
  }

  if (trade.type === "sell") {
    const buyCost =
      position.lots > 0
        ? Math.min(position.cost, (lots / position.lots) * position.cost)
        : 0;
    position.lots = Math.max(0, position.lots - lots);
    position.shares = Math.max(0, position.shares - shares);
    position.cost = Math.max(0, position.cost - buyCost);
    return buyCost;
  }

  return 0;
}

function sortStockLedger(trades: StockLedgerEntry[]) {
  return [...trades].sort((a, b) =>
    a.trade_date.localeCompare(b.trade_date) ||
    a.created_at.localeCompare(b.created_at) ||
    a.id.localeCompare(b.id),
  );
}

function validateStockLedger(trades: StockLedgerEntry[]) {
  const position: StockPosition = { lots: 0, shares: 0, cost: 0 };
  for (const trade of sortStockLedger(trades)) {
    if (trade.type === "sell") {
      const { lots } = getStockTradeUnits(trade);
      if (lots > position.lots + STOCK_EPS) {
        return "Perubahan ini membuat jumlah jual melebihi kepemilikan pada tanggal transaksi.";
      }
    }
    applyStockTrade(position, trade);
  }
  return null;
}

// #16: compute proportional buy cost from chronological position at the candidate sell.
function stockSellCostBasisAtDate(trades: StockLedgerEntry[], candidateId: string): number | null {
  const position: StockPosition = { lots: 0, shares: 0, cost: 0 };
  for (const trade of sortStockLedger(trades)) {
    if (trade.id === candidateId) {
      if (trade.type !== "sell") return 0;
      const { lots } = getStockTradeUnits(trade);
      if (lots <= 0 || position.lots <= STOCK_EPS) return 0;
      return (lots / position.lots) * position.cost;
    }
    applyStockTrade(position, trade);
  }
  return null;
}

const BALANCE_CONFLICT_ERROR =
  "Saldo akun berubah bersamaan (kemungkinan ada transaksi lain yang sedang diproses). Muat ulang lalu coba lagi.";

/**
 * Compare-and-swap balance write: only applies when the stored balance
 * still equals the snapshot this mutation based its math on, so two
 * concurrent mutations cannot silently overwrite each other.
 */
async function casUpdateAccountBalance(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  accountId: string,
  userId: string,
  expectedBalance: number,
  newBalance: number,
  currency: string,
): Promise<boolean> {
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

async function fetchStockLedgerTrades(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId: string,
  accountId: string | null,
  ticker: string,
): Promise<StockLedgerEntry[]> {
  let q = supabase
    .from("stock_trades")
    .select("id, type, lots, shares, net_amount, price_per_share, trade_date, created_at")
    .eq("user_id", userId)
    .eq("ticker", ticker.trim().toUpperCase());
  q = accountId ? q.eq("account_id", accountId) : q.is("account_id", null);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data || []) as StockLedgerEntry[];
}

/**
 * Resolve the generalized trading-fee system category.
 * Legacy databases may still have `Stamp Duty` / `Bea Materai`, so accept
 * those aliases and create `Trading Fees` on demand when none exists.
 */
async function getOrCreateIncomeCategory(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId: string,
) {
  const { data: existing } = await supabase
    .from("categories")
    .select("id")
    .eq("user_id", userId)
    .eq("type", "income")
    .in("name", ["Investment Income", "Pendapatan Investasi", "Dividends", "Dividen"])
    .limit(1)
    .maybeSingle();
  if (existing) return existing;
  const { data: created } = await supabase
    .from("categories")
    .insert({ user_id: userId, name: "Investment Income", type: "income", icon: "TrendingUp", is_default: false })
    .select("id")
    .single();
  return created;
}

async function getTradingFeeCategory(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId: string,
) {
  const { data: existing } = await supabase
    .from("categories")
    .select("id")
    .eq("user_id", userId)
    .eq("type", "expense")
    .in("name", ["Trading Fees", "Biaya Trading", "Stamp Duty", "Bea Materai"])
    .limit(1)
    .maybeSingle();

  if (existing) return existing;

  const { data: created, error } = await supabase
    .from("categories")
    .insert({
      user_id: userId,
      name: "Trading Fees",
      type: "expense",
      icon: "Receipt",
      is_default: true,
    })
    .select("id")
    .single();

  if (error) {
    console.error("Gagal membuat kategori biaya trading:", error);
    return null;
  }
  return created;
}

/**
 * Automatically recalculate and synchronize a stock holding's lots, total_shares,
 * total_cost, and avg_buy_price directly from the user's trade history for that ticker.
 */
async function syncStockHolding(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId: string,
  accountId: string | null,
  ticker: string,
) {
  const cleanTicker = ticker.trim().toUpperCase();

  // Settlement currency follows the investment account (or trade currency when no account).
  let currency = "IDR";
  if (accountId) {
    const { data: account, error: accountError } = await supabase
      .from("accounts")
      .select("currency")
      .eq("id", accountId)
      .eq("user_id", userId)
      .maybeSingle();
    if (accountError) throw new Error(accountError.message);
    if (!account) throw new Error("Akun saham tidak ditemukan saat menyinkronkan kepemilikan.");
    currency = (account?.currency as string) || "IDR";
  }

  // 1. Fetch all trades for this user, account, and ticker ordered chronologically
  let tradesQuery = supabase
    .from("stock_trades")
    .select("*")
    .eq("user_id", userId)
    .eq("ticker", cleanTicker);
  tradesQuery = accountId ? tradesQuery.eq("account_id", accountId) : tradesQuery.is("account_id", null);
  const { data: trades, error } = await tradesQuery
    .order("trade_date", { ascending: true })
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });

  if (error) throw new Error(error.message);

  if (!trades || trades.length === 0) {
    // If no trades exist, delete any orphaned holding for this ticker
    let delQ = supabase
      .from("stock_holdings")
      .delete()
      .eq("user_id", userId)
      .eq("ticker", cleanTicker);
    delQ = accountId ? delQ.eq("account_id", accountId) : delQ.is("account_id", null);
    const { error: deleteError } = await delQ;
    if (deleteError) throw new Error(deleteError.message);
    return;
  }
  if (!accountId) {
    currency = ((trades[trades.length - 1] as { currency?: string }).currency as string) || currency;
  }

  const position: StockPosition = { lots: 0, shares: 0, cost: 0 };

  for (const tr of trades) {
    const buyCost = applyStockTrade(position, tr);
    if (tr.type === "sell") {
      // 1A: realized P&L is net-of-fee (stamp duty deducted).
      const realizedPnl = (Number(tr.net_amount) || 0) - buyCost - (Number(tr.stamp_duty) || 0);
      if (
        Math.abs((Number(tr.buy_cost) || 0) - buyCost) > 0.005 ||
        Math.abs((Number(tr.realized_pnl) || 0) - realizedPnl) > 0.005
      ) {
        const { error: tradeUpdateError } = await supabase
          .from("stock_trades")
          .update({ buy_cost: buyCost, realized_pnl: realizedPnl })
          .eq("id", tr.id)
          .eq("user_id", userId);
        if (tradeUpdateError) throw new Error(tradeUpdateError.message);
      }
    }
  }

  const avgBuyPrice = position.shares > 0 ? position.cost / position.shares : 0;

  // 2. Check if holding exists in database
  let holdingQuery = supabase
    .from("stock_holdings")
    .select("id")
    .eq("user_id", userId)
    .eq("ticker", cleanTicker);
  holdingQuery = accountId ? holdingQuery.eq("account_id", accountId) : holdingQuery.is("account_id", null);
  const { data: holding, error: holdingError } = await holdingQuery.maybeSingle();
  if (holdingError) throw new Error(holdingError.message);

  if (position.lots <= 0 || position.cost <= 0) {
    if (holding) {
      const { error: deleteError } = await supabase
        .from("stock_holdings")
        .delete()
        .eq("id", holding.id)
        .eq("user_id", userId);
      if (deleteError) throw new Error(deleteError.message);
    }
  } else {
    if (holding) {
      const { error: updateError } = await supabase
        .from("stock_holdings")
        .update({
          currency,
          lots: position.lots,
          total_shares: position.shares,
          total_cost: position.cost,
          avg_buy_price: avgBuyPrice,
          updated_at: new Date().toISOString(),
        })
        .eq("id", holding.id)
        .eq("user_id", userId);
      if (updateError) throw new Error(updateError.message);
    } else {
      const { error: insertError } = await supabase.from("stock_holdings").insert({
        user_id: userId,
        account_id: accountId as any,
        ticker: cleanTicker,
        currency,
        lots: position.lots,
        total_shares: position.shares,
        total_cost: position.cost,
        avg_buy_price: avgBuyPrice,
      } as any);
      if (insertError) throw new Error(insertError.message);
    }
  }
}

/**
 * Fetch all active stock holdings for the current user
 */
export async function getInvestmentHoldings(): Promise<EnrichedStockHolding[]> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const { data, error } = await supabase.from("stock_holdings")
    .select(
      `
      *,
      account:accounts(*)
    `,
    )
    .eq("user_id", user.id)
    .gt("total_cost", 0)
    .order("ticker", { ascending: true });

  if (error) {
    console.error("Error fetching stock holdings:", error);
    return [];
  }

  const holdings = (data as unknown as EnrichedStockHolding[]) || [];

  // Auto-sync if any holding in the database has 0 or null lots from older migrations
  let hasSyncedAny = false;
  for (const h of holdings) {
    if (
      !h.lots ||
      Number(h.lots) === 0 ||
      !h.avg_buy_price ||
      Number(h.avg_buy_price) === 0
    ) {
      try {
        await syncStockHolding(supabase, user.id, h.account_id, h.ticker);
        hasSyncedAny = true;
      } catch (error) {
        console.error("Error syncing stock holding:", error);
      }
    }
  }

  if (hasSyncedAny) {
    const { data: refreshed } = await supabase.from("stock_holdings")
      .select(`*, account:accounts(*)`)
      .eq("user_id", user.id)
      .gt("total_cost", 0)
      .order("ticker", { ascending: true });
    return (refreshed as unknown as EnrichedStockHolding[]) || [];
  }

  return holdings;
}

/**
 * Fetch stock trade execution history for the current user
 */
export async function getInvestmentTradesHistory(): Promise<
  EnrichedStockTrade[]
> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const { data, error } = await supabase.from("stock_trades")
    .select(
      `
      *,
      account:accounts(*)
    `,
    )
    .eq("user_id", user.id)
    .order("trade_date", { ascending: false });

  if (error) {
    console.error("Error fetching stock trades:", error);
    return [];
  }

  return (data as unknown as EnrichedStockTrade[]) || [];
}

/**
 * Calculate total trading volume for a specific account on a given date (YYYY-MM-DD)
 * and check if stamp duty (Bea Materai Rp 10.000) has already been applied or needs to be applied.
 */
export async function getDailyTradingVolume(
  accountId: string,
  dateStr: string,
) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    return { dailyVolume: 0, stampDutyCharged: 0, isThresholdReached: false };

  const timeZone = await getUserTimeZone();
  const { startUtc: startOfDay, endUtcExclusive: endNextDay } =
    getLocalDateRangeBoundsUTC(dateStr, dateStr, timeZone);

  const { data: trades, error } = await supabase.from("stock_trades")
    .select("net_amount, stamp_duty")
    .eq("user_id", user.id)
    .eq("account_id", accountId)
    .gte("trade_date", startOfDay)
    .lt("trade_date", endNextDay);

  if (error) throw new Error(error.message);
  if (!trades) return { dailyVolume: 0, stampDutyCharged: 0, isThresholdReached: false };

  let dailyVolume = 0;
  let stampDutyCharged = 0;

  for (const t of trades) {
    dailyVolume += Number(t.net_amount) || 0;
    stampDutyCharged += Number(t.stamp_duty) || 0;
  }

  return {
    dailyVolume,
    stampDutyCharged,
    isThresholdReached: dailyVolume > 10_000_000,
    startUtc: startOfDay,
    endUtcExclusive: endNextDay,
  };
}

/**
 * Record a stock purchase (Supports DCA Averaging & Lots):
 * 1. Checks that RDN source account has enough balance (including potential Rp 10.000 stamp duty).
 * 2. Deducts net buy amount (+ stamp duty if triggered) from RDN cash balance.
 * 3. Records the trade log.
 * 4. Syncs the holding state accurately from all trades.
 */
export async function recordStockBuy(input: {
  accountId?: string | null;
  ticker: string;
  lots: number;
  netAmount: number;
  notes?: string | null;
  tradeDate?: string;
  language?: string;
  skipCashImpact?: boolean;
  currency?: string;
}) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const cleanTicker = input.ticker.trim().toUpperCase();
  const lots = Number(input.lots);
  const netAmount = Number(input.netAmount);
  const skipCashImpact = !!input.skipCashImpact;

  if (!cleanTicker) {
    return { error: "Kode saham wajib diisi" };
  }
  if (!Number.isFinite(lots) || lots <= 0) {
    return { error: "Jumlah lot harus lebih besar dari 0" };
  }
  if (!Number.isFinite(netAmount) || netAmount <= 0) {
    return { error: "Total nominal pembelian harus lebih besar dari 0" };
  }
  const buyShares = Math.round(lots * 100);
  if (buyShares < 1 || Math.abs(lots * 100 - buyShares) > 1e-6) {
    return { error: "Jumlah lot harus menghasilkan lembar saham yang utuh" };
  }

  // 1. Fetch RDN Account (optional when skip-cash/no-account)
  let acc: any = null;
  if (input.accountId) {
    const { data: accRow, error: accErr } = await supabase.from("accounts")
      .select("*")
      .eq("id", input.accountId)
      .eq("user_id", user.id)
      .single();

    if (accErr || !accRow) {
      return { error: "Akun RDN tidak ditemukan" };
    }
    if (accRow.type !== "investment" || accRow.is_active === false) {
      return { error: "Transaksi saham hanya boleh dari akun investment yang aktif." };
    }
    acc = accRow as NonNullable<typeof acc>;
  } else if (!skipCashImpact) {
    return { error: "Pilih akun terlebih dahulu" };
  }

  // 2. Check Daily Trading Volume & Stamp Duty (Bea Materai Rp 10.000, IDR only)
  const dateOnly = input.tradeDate || getTodayDateStringInTimeZone(await getUserTimeZone());
  const { dailyVolume, stampDutyCharged, startUtc, endUtcExclusive } = acc
    ? await getDailyTradingVolume(acc.id, dateOnly)
    : { dailyVolume: 0, stampDutyCharged: false, startUtc: null as string | null, endUtcExclusive: null as string | null };

  let stampDutyToApply = 0;
  if (
    !skipCashImpact && acc &&
    shouldApplyStockStampDuty({
      accountCurrency: acc.currency,
      dailyVolume: Number(dailyVolume) || 0,
      tradeNetAmount: netAmount,
      stampDutyAlreadyCharged: stampDutyCharged as any,
    })
  ) {
    stampDutyToApply = STOCK_STAMP_DUTY_IDR;
  }

  let stampCatId: string | null = null;
  let stampDesc: string | null = null;
  if (stampDutyToApply > 0 && acc) {
    const stampCatPrecheck = await getTradingFeeCategory(supabase, user.id);
    if (!stampCatPrecheck) {
      return { error: "Gagal menyiapkan kategori biaya materai; transaksi dibatalkan." };
    }
    stampCatId = stampCatPrecheck.id;
    const isEn = input.language === "en";
    stampDesc = isEn
      ? `Stock Trading Stamp Duty (${acc.name})`
      : `Bea Materai Transaksi Saham (${acc.name})`;
  }

  const totalDeduction = netAmount + stampDutyToApply;
  const currentBal = Number(acc?.current_balance) || 0;

  if (!skipCashImpact && acc && currentBal < totalDeduction) {
    return {
      error: `Saldo kas RDN (${acc.name}) tidak mencukupi. Dibutuhkan: ${formatCurrency(totalDeduction, acc!.currency)}, Tersedia: ${formatCurrency(currentBal, acc!.currency)}`,
    };
  }

  // 3. Record Trade Log atomically (balance + trade + fee tx in one DB tx)
  const sharesToAdd = Math.round(lots * 100);
  const pricePerShare = netAmount / sharesToAdd;
  const txDate = normalizeISODate(input.tradeDate, await getUserTimeZone());

  const { data: tradeId, error: tradeErr } = await (supabase.rpc as unknown as {
    (name: string, args: Record<string, unknown>): Promise<{ data: string | null; error: { message?: string } | null }>;
  })("atomic_create_stock_trade", {
    p_user_id: user.id,
    p_account_id: acc?.id ?? null,
    p_ticker: cleanTicker,
    p_currency: (acc?.currency || input.currency || "IDR") as string,
    p_type: "buy",
    p_lots: lots,
    p_shares: sharesToAdd,
    p_price_per_share: pricePerShare,
    p_net_amount: netAmount,
    p_buy_cost: netAmount,
    p_realized_pnl: 0,
    p_stamp_duty: stampDutyToApply,
    p_notes: input.notes?.trim() || null,
    p_trade_date: txDate,
    p_fee_category_id: stampCatId,
    p_fee_description: stampDesc,
    p_day_start_utc: startUtc,
    p_day_end_utc: endUtcExclusive,
    p_skip_cash_impact: skipCashImpact,
  });

  if (tradeErr || !tradeId) {
    const msg = tradeErr?.message || "";
    if (msg.toLowerCase().includes("insufficient balance")) {
      return { error: `Saldo kas RDN (${acc.name}) tidak mencukupi. Dibutuhkan: ${formatCurrency(totalDeduction, acc.currency)}, Tersedia: ${formatCurrency(currentBal, acc.currency)}` };
    }
    return { error: msg || "Gagal mencatat transaksi saham" };
  }

  // 5. Sync Holding from Trades
  try {
    await syncStockHolding(supabase, user.id, acc?.id ?? null, cleanTicker);
  } catch (error) {
    return {
      error: `Transaksi tercatat, tetapi kepemilikan gagal disinkronkan: ${
        error instanceof Error ? error.message : "kesalahan tidak diketahui"
      }`,
    };
  }

  revalidatePath("/investments");
  revalidatePath("/accounts");
  revalidatePath("/net-worth");
  revalidatePath("/dashboard");
  revalidatePath("/transactions");
  return {
    success: true,
    stampDutyApplied: stampDutyToApply > 0,
  };
}

/**
 * Record a stock sale (Supports Partial Sell, Proportional Cost Basis & Realized PnL):
 * 1. Fetches open holding.
 * 2. Checks lots to sell vs total lots owned.
 * 3. Calculates proportional buy cost = (lotsToSell / totalLots) * totalCost.
 * 4. Calculates realized PnL = netAmount - proportionalBuyCost.
 * 5. Checks Bea Materai Rp 10.000 for today's volume.
 * 6. Credits (netAmount - stampDuty) to RDN account.
 * 7. Records the trade log and syncs holding.
 */
export async function recordStockSell(input: {
  holdingId: string;
  lots: number;
  netAmount: number;
  notes?: string | null;
  tradeDate?: string;
  language?: string;
  skipCashImpact?: boolean;
}) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const lotsToSell = Number(input.lots);
  const netAmount = Number(input.netAmount);

  if (!Number.isFinite(lotsToSell) || lotsToSell <= 0) {
    return { error: "Jumlah lot yang dijual harus lebih besar dari 0" };
  }
  if (!Number.isFinite(netAmount) || netAmount <= 0) {
    return { error: "Nominal penjualan bersih harus lebih besar dari 0" };
  }
  const sellShares = Math.round(lotsToSell * 100);
  if (sellShares < 1 || Math.abs(lotsToSell * 100 - sellShares) > 1e-6) {
    return { error: "Jumlah lot harus menghasilkan lembar saham yang utuh" };
  }

  // 1. Fetch holding & account
  const { data: holding, error: holdErr } = await (supabase.from("stock_holdings") as unknown as any) // eslint-disable-line @typescript-eslint/no-explicit-any
    .select("*, account:accounts(*)")
    .eq("id", input.holdingId)
    .eq("user_id", user.id)
    .single();

  if (holdErr || !holding) {
    return { error: "Data kepemilikan saham tidak ditemukan" };
  }

  const rawAcc = holding.account as { id: string; name: string; currency: string; current_balance: number; type?: string } | null;
  if (!rawAcc && !input.skipCashImpact) {
    return { error: "Akun RDN tertaut tidak ditemukan" };
  }
  if (rawAcc && rawAcc.type !== "investment") {
    return { error: "Penjualan saham hanya boleh dari akun investment." };
  }
  const acc = rawAcc ?? { id: "", name: "", currency: (holding as any).currency || "IDR", current_balance: 0, type: "investment" };

  const currentLots =
    Number(holding.lots) || Number(holding.total_shares) / 100 || 1;
  const currentTotalCost = Number(holding.total_cost) || 0;

  if (lotsToSell > currentLots + 0.0001) {
    return {
      error: `Jumlah lot melebihi kepemilikan saat ini (Tersedia: ${currentLots} lot, Dijual: ${lotsToSell} lot)`,
    };
  }

  const sharesSold = Math.round(lotsToSell * 100);
  const sellPricePerShare = sharesSold > 0 ? netAmount / sharesSold : 0;

  // 2. Check Daily Stamp Duty
  const dateOnly = input.tradeDate || getTodayDateStringInTimeZone(await getUserTimeZone());
  const { dailyVolume, stampDutyCharged, startUtc, endUtcExclusive } = await getDailyTradingVolume(
    acc.id,
    dateOnly,
  );

  // Chronological ledger validation + #16: cost basis from position at sell date.
  const sellTimeZone = await getUserTimeZone();
  const sellTxDate = normalizeISODate(input.tradeDate, sellTimeZone);
  let proportionalBuyCost = (lotsToSell / currentLots) * currentTotalCost;
  try {
    const ledgerTrades = await fetchStockLedgerTrades(supabase, user.id, acc.id, holding.ticker);
    const candidate = {
      id: "__new_sell__",
      type: "sell",
      lots: lotsToSell,
      shares: sellShares,
      net_amount: netAmount,
      price_per_share: sellShares > 0 ? netAmount / sellShares : 0,
      trade_date: sellTxDate,
      created_at: new Date().toISOString(),
    } satisfies StockLedgerEntry;
    const ledgerWithCandidate = [...ledgerTrades, candidate];
    const ledgerError = validateStockLedger(ledgerWithCandidate);
    if (ledgerError) return { error: ledgerError };
    const ledgerCost = stockSellCostBasisAtDate(ledgerWithCandidate, "__new_sell__");
    if (ledgerCost !== null) proportionalBuyCost = ledgerCost;
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Gagal memvalidasi riwayat saham." };
  }

  let stampDutyToApply = 0;
  if (
    !input.skipCashImpact &&
    shouldApplyStockStampDuty({
      accountCurrency: acc.currency,
      dailyVolume,
      tradeNetAmount: netAmount,
      stampDutyAlreadyCharged: stampDutyCharged,
    })
  ) {
    stampDutyToApply = STOCK_STAMP_DUTY_IDR;
  }
  // 1A: net-of-fee realized P&L (stamp duty deducted). #16 uses chronological cost basis.
  const realizedPnl = netAmount - proportionalBuyCost - stampDutyToApply;

  let stampCatId: string | null = null;
  let stampDesc: string | null = null;
  if (stampDutyToApply > 0) {
    const stampCatPrecheck = await getTradingFeeCategory(supabase, user.id);
    if (!stampCatPrecheck) {
      return { error: "Gagal menyiapkan kategori biaya materai; transaksi dibatalkan." };
    }
    stampCatId = stampCatPrecheck.id;
    const isEn = input.language === "en";
    stampDesc = isEn
      ? `Stock Trading Stamp Duty (${acc.name})`
      : `Bea Materai Transaksi Saham (${acc.name})`;
  }

  // 3-5. Atomic: credit gross + insert trade + insert fee tx in one DB tx
  const txDate = sellTxDate;
  const { error: tradeErr } = await (supabase.rpc as unknown as {
    (name: string, args: Record<string, unknown>): Promise<{ data: string | null; error: { message?: string } | null }>;
  })("atomic_create_stock_trade", {
    p_user_id: user.id,
    p_account_id: rawAcc?.id ?? null,
    p_ticker: holding.ticker,
    p_currency: rawAcc?.currency || (holding as any).currency || "IDR",
    p_type: "sell",
    p_lots: lotsToSell,
    p_shares: sharesSold,
    p_price_per_share: sellPricePerShare,
    p_net_amount: netAmount,
    p_buy_cost: proportionalBuyCost,
    p_realized_pnl: realizedPnl,
    p_stamp_duty: input.skipCashImpact ? 0 : stampDutyToApply,
    p_notes: input.notes?.trim() || null,
    p_trade_date: txDate,
    p_fee_category_id: input.skipCashImpact ? null : stampCatId,
    p_fee_description: input.skipCashImpact ? null : stampDesc,
    p_day_start_utc: startUtc,
    p_day_end_utc: endUtcExclusive,
    p_skip_cash_impact: !!input.skipCashImpact,
  });

  if (tradeErr) {
    const msg = tradeErr.message || "";
    if (msg.toLowerCase().includes("insufficient balance")) {
      return { error: "Saldo kas RDN tidak mencukupi untuk biaya materai." };
    }
    return { error: msg || "Gagal mencatat transaksi saham" };
  }

  // 6. Sync Holding from Trades
  try {
    await syncStockHolding(supabase, user.id, rawAcc?.id ?? null, holding.ticker);
  } catch (error) {
    return {
      error: `Transaksi tercatat, tetapi kepemilikan gagal disinkronkan: ${
        error instanceof Error ? error.message : "kesalahan tidak diketahui"
      }`,
    };
  }

  revalidatePath("/investments");
  revalidatePath("/accounts");
  revalidatePath("/net-worth");
  revalidatePath("/dashboard");
  revalidatePath("/transactions");
  return {
    success: true,
    realizedPnl,
    stampDutyApplied: stampDutyToApply > 0,
  };
}

/**
 * Delete a trade entry, revert account cash balance, and resync holding atomically (RPC).
 * Manual gross reversal + linked stamp-duty expense tx deletion happen in one DB transaction.
 */
export async function deleteStockTrade(id: string) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  // 1. Fetch trade first (for ledger pre-validation + sync context)
  const { data: trade, error: fetchErr } = await (supabase.from("stock_trades") as unknown as any) // eslint-disable-line @typescript-eslint/no-explicit-any
    .select("*, account:accounts(*)")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();

  if (fetchErr || !trade) {
    return { error: "Transaksi tidak ditemukan" };
  }

  const acc = trade.account;

  // Deleting must not break the ledger chronology (e.g. a buy that later
  // sells depend on): validate the remaining history BEFORE moving money.
  if (acc) {
    try {
      const ledgerTrades = await fetchStockLedgerTrades(supabase, user.id, acc.id, trade.ticker);
      const remainingLedger = ledgerTrades.filter((entry) => entry.id !== id);
      const ledgerError = validateStockLedger(remainingLedger);
      if (ledgerError) {
        return { error: `Tidak dapat menghapus: ${ledgerError}` };
      }
    } catch (error) {
      return { error: error instanceof Error ? error.message : "Gagal memvalidasi riwayat saham." };
    }
  }

  // 2. Atomic delete (gross reversal + fee tx delete + trade delete) in DB.
  const { data: deleted, error: rpcErr } = await (supabase.rpc as unknown as {
    (name: string, args: Record<string, unknown>): Promise<{ data: { account_id: string; ticker: string }[] | null; error: { message?: string } | null }>;
  })("atomic_delete_stock_trade", { p_user_id: user.id, p_trade_id: id });
  if (rpcErr) {
    const msg = rpcErr.message || "";
    if (msg.toLowerCase().includes("insufficient balance")) {
      return { error: "Saldo tidak cukup untuk membatalkan transaksi ini" };
    }
    return { error: msg || "Gagal menghapus transaksi saham" };
  }
  const row = Array.isArray(deleted) ? deleted[0] : null;
  const syncAccountId = row?.account_id || acc?.id;
  const syncTicker = row?.ticker || trade.ticker;

  // 3. Resync the holding
  if (syncTicker) {
    try {
      await syncStockHolding(supabase, user.id, (syncAccountId ?? null) as string | null, syncTicker);
    } catch (error) {
      return {
        error: `Transaksi dihapus, tetapi kepemilikan gagal disinkronkan: ${
          error instanceof Error ? error.message : "kesalahan tidak diketahui"
        }`,
      };
    }
  }

  revalidatePath("/investments");
  revalidatePath("/accounts");
  revalidatePath("/net-worth");
  revalidatePath("/dashboard");
  revalidatePath("/transactions");
  return { success: true };
}

interface UpdateStockTradeInput {
  id: string;
  accountId?: string;
  ticker: string;
  lots?: number;
  netAmount: number;
  notes?: string | null;
  tradeDate?: string;
  skipCashImpact?: boolean;
}

/**
 * Edit an existing stock trade entry (buy/sell) and automatically resync holding & RDN cash
 */
export async function updateStockTrade(input: UpdateStockTradeInput) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const newAmount = Number(input.netAmount);
  if (!Number.isFinite(newAmount) || newAmount <= 0) {
    return { error: "Nominal transaksi harus lebih besar dari 0" };
  }

  // 1. Fetch current trade record
  const { data: trade, error: tradeErr } = await (supabase.from("stock_trades") as unknown as any) // eslint-disable-line @typescript-eslint/no-explicit-any
    .select("*, account:accounts(*)")
    .eq("id", input.id)
    .eq("user_id", user.id)
    .single();

  if (tradeErr || !trade) {
    return { error: "Riwayat transaksi saham tidak ditemukan" };
  }

  const acc = trade.account as any;
  const existingSkip = !!(trade as { skip_cash_impact?: boolean }).skip_cash_impact;
  if (!acc && !existingSkip) return { error: "Akun RDN tertaut tidak ditemukan" };
  const skipCashImpact = !!input.skipCashImpact;
  if (skipCashImpact !== existingSkip) {
    return { error: "Perubahan mode 'tanpa dampak saldo' belum didukung saat edit. Hapus lalu catat ulang transaksi ini." };
  }
  const targetAccountId = (input.accountId || trade.account_id || null) as string | null;
  const movingAccount = (targetAccountId || null) !== (trade.account_id || null);
  let targetAcc = acc;
  if (movingAccount && targetAccountId) {
    const { data: nextAcc, error: nextAccErr } = await supabase
      .from("accounts")
      .select("*")
      .eq("id", targetAccountId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (nextAccErr) return { error: nextAccErr.message };
    if (!nextAcc) return { error: "Akun tujuan tidak ditemukan" };
    if ((nextAcc as any).type !== "investment") return { error: "Akun tujuan harus akun investasi." };
    if (acc && String((nextAcc as any).currency || "IDR") !== String(acc.currency || "IDR")) {
      return { error: "Mata uang akun tujuan harus sama dengan akun transaksi." };
    }
    targetAcc = nextAcc as any;
  } else if (movingAccount && !targetAccountId) {
    if (!existingSkip) return { error: "Akun tujuan wajib untuk transaksi dengan dampak saldo." };
    targetAcc = null;
  }

  const oldAmount = Number(trade.net_amount) || 0;
  const newLots =
    input.lots !== undefined ? Number(input.lots) : Number(trade.lots) || 1;
  if (!Number.isFinite(newLots) || newLots <= 0) {
    return { error: "Jumlah lot harus lebih besar dari 0" };
  }
  const newShares = Math.round(newLots * 100);
  if (newShares < 1 || Math.abs(newLots * 100 - newShares) > 1e-6) {
    return { error: "Jumlah lot harus menghasilkan lembar saham yang utuh" };
  }
  const newPricePerShare = newAmount / newShares;
  const cleanTicker = input.ticker.trim().toUpperCase();

  const timeZone = await getUserTimeZone();
  const txDate = input.tradeDate
    ? normalizeISODate(input.tradeDate, timeZone)
    : trade.trade_date;
  const tradeDateOnly = input.tradeDate
    ? input.tradeDate.slice(0, 10)
    : getZonedDateString(new Date(txDate), timeZone);
  if (!cleanTicker) return { error: "Ticker saham wajib diisi" };

  const { data: targetTrades, error: targetTradesError } = await supabase
    .from("stock_trades")
    .select("id, type, lots, shares, net_amount, price_per_share, trade_date, created_at")
    .eq("user_id", user.id)
    .eq("account_id", (movingAccount ? targetAcc.id : acc.id))
    .eq("ticker", cleanTicker);
  if (targetTradesError) return { error: targetTradesError.message };

  const candidateTrade = {
    id: trade.id,
    type: trade.type,
    lots: newLots,
    shares: newShares,
    net_amount: newAmount,
    price_per_share: newPricePerShare,
    trade_date: txDate,
    created_at: trade.created_at || "",
  } satisfies StockLedgerEntry;
  const targetLedger = [
    ...((targetTrades || []) as StockLedgerEntry[]).filter(
      (entry) => entry.id !== trade.id,
    ),
    candidateTrade,
  ];
  const targetLedgerError = validateStockLedger(targetLedger);
  if (targetLedgerError) return { error: targetLedgerError };

  const oldTicker = String(trade.ticker || "").trim().toUpperCase();
  if (movingAccount || (oldTicker && oldTicker !== cleanTicker)) {
    const { data: sourceTrades, error: sourceTradesError } = await supabase
      .from("stock_trades")
      .select("id, type, lots, shares, net_amount, price_per_share, trade_date, created_at")
      .eq("user_id", user.id)
      .eq("account_id", acc.id)
      .eq("ticker", trade.ticker);
    if (sourceTradesError) return { error: sourceTradesError.message };
    const sourceLedger = ((sourceTrades || []) as StockLedgerEntry[]).filter(
      (entry) => entry.id !== trade.id,
    );
    const sourceLedgerError = validateStockLedger(sourceLedger);
    if (sourceLedgerError) return { error: sourceLedgerError };
  }

  const { startUtc, endUtcExclusive } = getLocalDateRangeBoundsUTC(
    tradeDateOnly,
    tradeDateOnly,
    timeZone,
  );
  const stampAcc = movingAccount ? targetAcc : acc;
  const { data: sameDayTrades, error: sameDayTradesError } = await supabase
    .from("stock_trades")
    .select("id, net_amount, stamp_duty")
    .eq("user_id", user.id)
    .eq("account_id", stampAcc.id)
    .gte("trade_date", startUtc)
    .lt("trade_date", endUtcExclusive);
  if (sameDayTradesError) return { error: sameDayTradesError.message };

  const otherDayTrades = (sameDayTrades || []).filter(
    (entry) => entry.id !== trade.id,
  );
  const dailyVolume = otherDayTrades.reduce(
    (sum, entry) => sum + (Number(entry.net_amount) || 0),
    0,
  );
  const stampDutyAlreadyCharged = otherDayTrades.some(
    (entry) => (Number(entry.stamp_duty) || 0) > 0,
  );
  const newStampDuty =
    String(stampAcc.currency || "IDR").toUpperCase() === "IDR" &&
    !stampDutyAlreadyCharged &&
    dailyVolume + newAmount > 10_000_000
      ? 10_000
      : 0;

  const { data: feeTransaction, error: feeFetchError } = await supabase
    .from("transactions")
    .select("id, amount")
    .eq("stock_trade_id", trade.id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (feeFetchError) return { error: feeFetchError.message };


  let resolvedFeeCategoryId: string | null = null;
  if (newStampDuty > 0) {
    const feeCategory = await getTradingFeeCategory(supabase, user.id);
    if (!feeCategory) return { error: "Gagal menyiapkan kategori biaya materai." };
    resolvedFeeCategoryId = (feeCategory as any).id;
  }

  const oldGrossEffect = trade.type === "buy" ? -oldAmount : oldAmount;
  const newGrossEffect = trade.type === "buy" ? -newAmount : newAmount;

  // #16: recompute buy_cost/realized_pnl for sells from chronological ledger.
  let newBuyCost: number | null = null;
  let newRealizedPnl: number | null = null;
  if (trade.type === "sell") {
    const costBasis = stockSellCostBasisAtDate(targetLedger, trade.id);
    newBuyCost = costBasis ?? (Number(trade.buy_cost) || 0);
    newRealizedPnl = newAmount - (newBuyCost || 0) - newStampDuty;
  } else if (trade.type === "buy") {
    newBuyCost = newAmount;
    newRealizedPnl = 0;
  }

  const { error: rpcError } = await (supabase as any).rpc("atomic_update_stock_trade", {
    p_user_id: user.id,
    p_trade_id: trade.id,
    p_old_account_id: trade.account_id,
    p_new_account_id: targetAcc?.id ?? null,
    p_old_gross_effect: oldGrossEffect,
    p_new_gross_effect: newGrossEffect,
    p_currency: (targetAcc as any).currency || trade.currency || "IDR",
    p_ticker: cleanTicker,
    p_lots: newLots,
    p_shares: newShares,
    p_price_per_share: newPricePerShare,
    p_net_amount: newAmount,
    p_stamp_duty: input.skipCashImpact ? 0 : newStampDuty,
    p_notes: input.notes?.trim() || null,
    p_trade_date: txDate,
    p_old_fee_tx_id: feeTransaction ? (feeTransaction as any).id : null,
    p_new_fee_category_id: resolvedFeeCategoryId,
    p_new_fee_description: `Bea Materai Saham ${cleanTicker}`,
    p_old_ticker: oldTicker,
    p_day_start_utc: startUtc,
    p_day_end_utc: endUtcExclusive,
    p_buy_cost: newBuyCost,
    p_realized_pnl: newRealizedPnl,
    p_skip_cash_impact: !!input.skipCashImpact,
  });
  if (rpcError) {
    const msg = String(rpcError.message || "Gagal memperbarui transaksi saham");
    if (msg.includes("Insufficient balance")) return { error: `Saldo RDN tidak cukup untuk perubahan ini.` };
    return { error: msg };
  }

  revalidatePath("/investments");
  revalidatePath("/accounts");
  revalidatePath("/net-worth");
  revalidatePath("/dashboard");
  revalidatePath("/transactions");
  return { success: true };
}

export async function getLegacyInvestmentIncomes() {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const { data, error } = await (supabase.from("legacy_investment_incomes") as unknown as any) // eslint-disable-line @typescript-eslint/no-explicit-any
    .select("*, account:accounts!legacy_investment_incomes_account_id_fkey(id, name, type, currency)")
    .eq("user_id", user.id)
    .order("income_date", { ascending: false })
    .order("created_at", { ascending: false });
  if (error) {
    console.error("Error fetching legacy investment incomes:", error);
    return [];
  }
  return data || [];
}

export async function createLegacyInvestmentIncome(input: {
  assetKind: "stock" | "crypto" | "etf";
  holdingId?: string | null;
  symbol: string;
  amount: number;
  feeAmount?: number;
  currency: string;
  accountId?: string | null;
  skipCashImpact?: boolean;
  incomeDate?: string;
  notes?: string | null;
}) {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const symbol = String(input.symbol || "").trim().toUpperCase();
  const currencyCode = String(input.currency || "IDR").toUpperCase();
  const amount = roundMoney(Number(input.amount) || 0, currencyCode);
  const feeAmount = roundMoney(Math.max(0, Number(input.feeAmount) || 0), currencyCode);
  if (!symbol) return { error: "Symbol/ticker wajib diisi." };
  if (!(amount > 0)) return { error: "Nominal income bersih harus lebih besar dari 0." };

  const { data: account } = input.accountId
    ? await supabase.from("accounts").select("id, name, currency, current_balance, type, is_active").eq("id", input.accountId).eq("user_id", user.id).maybeSingle()
    : { data: null as { id: string; name: string; currency: string; current_balance: number; type: string; is_active: boolean } | null };

  if (input.accountId && !account) return { error: "Akun tidak ditemukan." };
  if (!input.skipCashImpact && !input.accountId) return { error: "Pilih akun untuk dampak saldo, atau aktifkan tanpa dampak saldo." };
  if (account) {
    if ((account as any).is_active === false) return { error: "Akun tidak aktif." };
    const t = String((account as any).type || "").toLowerCase();
    const allowed = ["cash", "bank", "ewallet", "investment"];
    if (!allowed.includes(t) || t === "credit_card") return { error: "Kartu kredit / tipe akun ini tidak bisa dipakai untuk income masuk." };
  }
  if (account && String(account.currency).toUpperCase() !== String(input.currency || "").toUpperCase()) {
    return { error: "Mata uang akun harus sama dengan mata uang income." };
  }

  const txDate = normalizeISODate(input.incomeDate, await getUserTimeZone());

  const { data: row, error: insertError } = await (supabase.from("legacy_investment_incomes") as unknown as any) // eslint-disable-line @typescript-eslint/no-explicit-any
    .insert({
      user_id: user.id,
      account_id: account?.id ?? null,
      asset_kind: input.assetKind,
      holding_id: input.holdingId ?? null,
      symbol,
      amount,
      fee_amount: feeAmount,
      currency: String(input.currency || account?.currency || "IDR").toUpperCase(),
      income_date: txDate,
      notes: input.notes?.trim() || null,
      transaction_id: null,
    })
    .select("id")
    .single();
  if (insertError || !row) return { error: "Gagal mencatat income: " + (insertError?.message || "") };

  if (!input.skipCashImpact && account) {
    const cat = await getOrCreateIncomeCategory(supabase, user.id);
    if (!cat) {
      await (supabase.from("legacy_investment_incomes") as unknown as any).delete().eq("id", row.id).eq("user_id", user.id); // eslint-disable-line @typescript-eslint/no-explicit-any
      return { error: "Gagal menyiapkan kategori income." };
    }
    const desc = `${input.assetKind.toUpperCase()} income ${symbol} (${account.name})`;
    const { data: tx, error: txErr } = await (supabase.from("transactions") as unknown as any).insert({ // eslint-disable-line @typescript-eslint/no-explicit-any
      user_id: user.id,
      account_id: account.id,
      category_id: cat.id,
      type: "income",
      amount,
      currency: account.currency,
      description: desc,
      transaction_date: txDate,
    }).select("id").single();
    if (txErr || !tx) {
      await (supabase.from("legacy_investment_incomes") as unknown as any).delete().eq("id", row.id).eq("user_id", user.id); // eslint-disable-line @typescript-eslint/no-explicit-any
      return { error: "Gagal mencatat transaksi income; perubahan dibatalkan." };
    }
    await (supabase.from("legacy_investment_incomes") as unknown as any).update({ transaction_id: tx.id }).eq("id", row.id).eq("user_id", user.id); // eslint-disable-line @typescript-eslint/no-explicit-any
  }

  revalidatePath("/investments");
  revalidatePath("/accounts");
  revalidatePath("/transactions");
  revalidatePath("/dashboard");
  revalidatePath("/net-worth");
  return { success: true, id: row.id };
}

export async function deleteLegacyInvestmentIncome(id: string) {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const { error } = await (supabase.rpc as unknown as {
    (name: string, args: Record<string, unknown>): Promise<{ data: null; error: { message?: string } | null }>;
  })("atomic_delete_legacy_investment_income", { p_user_id: user.id, p_income_id: id });
  if (error) {
    const msg = error.message || "";
    if (msg.toLowerCase().includes("not found")) return { error: "Income tidak ditemukan." };
    return { error: "Gagal menghapus income." };
  }

  revalidatePath("/investments");
  revalidatePath("/accounts");
  revalidatePath("/transactions");
  revalidatePath("/dashboard");
  revalidatePath("/net-worth");
  return { success: true };
}


export async function updateLegacyInvestmentIncome(input: {
  id: string;
  assetKind: "stock" | "crypto" | "etf";
  symbol: string;
  amount: number;
  feeAmount?: number;
  currency: string;
  accountId?: string | null;
  skipCashImpact?: boolean;
  incomeDate?: string;
  notes?: string | null;
}) {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const { data: existing } = await (supabase.from("legacy_investment_incomes") as unknown as any) // eslint-disable-line @typescript-eslint/no-explicit-any
    .select("id, user_id, transaction_id")
    .eq("id", input.id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!existing) return { error: "Income tidak ditemukan." };

  const symbol = String(input.symbol || "").trim().toUpperCase();
  const currencyCode = String(input.currency || "IDR").toUpperCase();
  const amount = roundMoney(Number(input.amount) || 0, currencyCode);
  const feeAmount = roundMoney(Math.max(0, Number(input.feeAmount) || 0), currencyCode);
  if (!symbol) return { error: "Symbol/ticker wajib diisi." };
  if (!(amount > 0)) return { error: "Nominal income bersih harus lebih besar dari 0." };

  const { data: account } = input.accountId
    ? await supabase.from("accounts").select("id, name, currency, current_balance, type, is_active").eq("id", input.accountId).eq("user_id", user.id).maybeSingle()
    : { data: null as { id: string; name: string; currency: string; current_balance: number; type: string; is_active: boolean } | null };

  if (input.accountId && !account) return { error: "Akun tidak ditemukan." };
  if (!input.skipCashImpact && !input.accountId) return { error: "Pilih akun untuk dampak saldo, atau aktifkan tanpa dampak saldo." };
  if (account) {
    if ((account as any).is_active === false) return { error: "Akun tidak aktif." };
    const t = String((account as any).type || "").toLowerCase();
    const allowed = ["cash", "bank", "ewallet", "investment"];
    if (!allowed.includes(t) || t === "credit_card") return { error: "Kartu kredit / tipe akun ini tidak bisa dipakai untuk income masuk." };
  }
  if (account && String(account.currency).toUpperCase() !== String(input.currency || "").toUpperCase()) {
    return { error: "Mata uang akun harus sama dengan mata uang income." };
  }

  const txDate = normalizeISODate(input.incomeDate, await getUserTimeZone());
  let categoryId: string | null = null;
  let desc: string | null = null;
  if (!input.skipCashImpact && account) {
    const cat = await getOrCreateIncomeCategory(supabase, user.id);
    if (!cat) return { error: "Gagal menyiapkan kategori income." };
    categoryId = cat.id;
    desc = `${input.assetKind.toUpperCase()} income ${symbol} (${account.name})`;
  }

  const { error: rpcErr } = await (supabase.rpc as unknown as {
    (name: string, args: Record<string, unknown>): Promise<{ data: null; error: { message?: string } | null }>;
  })("atomic_update_legacy_investment_income", {
    p_user_id: user.id,
    p_income_id: input.id,
    p_account_id: account?.id ?? null,
    p_asset_kind: input.assetKind,
    p_symbol: symbol,
    p_amount: amount,
    p_fee_amount: feeAmount,
    p_currency: String(input.currency || account?.currency || "IDR").toUpperCase(),
    p_income_date: txDate,
    p_notes: input.notes?.trim() || null,
    p_skip_cash_impact: !!input.skipCashImpact,
    p_category_id: categoryId,
    p_description: desc,
  });
  if (rpcErr) return { error: "Gagal memperbarui income: " + (rpcErr.message || "") };

  revalidatePath("/investments");
  revalidatePath("/accounts");
  revalidatePath("/transactions");
  revalidatePath("/dashboard");
  revalidatePath("/net-worth");
  return { success: true };
}
