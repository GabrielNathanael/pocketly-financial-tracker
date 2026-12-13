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

function validateStockLedger(trades: StockLedgerEntry[]) {
  const position: StockPosition = { lots: 0, shares: 0, cost: 0 };
  const orderedTrades = [...trades].sort((a, b) =>
    a.trade_date.localeCompare(b.trade_date) ||
    a.created_at.localeCompare(b.created_at) ||
    a.id.localeCompare(b.id),
  );

  for (const trade of orderedTrades) {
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
  accountId: string,
  ticker: string,
): Promise<StockLedgerEntry[]> {
  const { data, error } = await supabase
    .from("stock_trades")
    .select("id, type, lots, shares, net_amount, price_per_share, trade_date, created_at")
    .eq("user_id", userId)
    .eq("account_id", accountId)
    .eq("ticker", ticker.trim().toUpperCase());
  if (error) throw new Error(error.message);
  return (data || []) as StockLedgerEntry[];
}

/**
 * Resolve the generalized trading-fee system category.
 * Legacy databases may still have `Stamp Duty` / `Bea Materai`, so accept
 * those aliases and create `Trading Fees` on demand when none exists.
 */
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
  accountId: string,
  ticker: string,
) {
  const cleanTicker = ticker.trim().toUpperCase();

  // Settlement currency follows the investment account.
  const { data: account, error: accountError } = await supabase
    .from("accounts")
    .select("currency")
    .eq("id", accountId)
    .eq("user_id", userId)
    .maybeSingle();
  if (accountError) throw new Error(accountError.message);
  if (!account) throw new Error("Akun saham tidak ditemukan saat menyinkronkan kepemilikan.");
  const currency = account?.currency || "IDR";

  // 1. Fetch all trades for this user, account, and ticker ordered chronologically
  const { data: trades, error } = await supabase
    .from("stock_trades")
    .select("*")
    .eq("user_id", userId)
    .eq("account_id", accountId)
    .eq("ticker", cleanTicker)
    .order("trade_date", { ascending: true })
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });

  if (error) throw new Error(error.message);

  if (!trades || trades.length === 0) {
    // If no trades exist, delete any orphaned holding for this ticker
    const { error: deleteError } = await supabase
      .from("stock_holdings")
      .delete()
      .eq("user_id", userId)
      .eq("account_id", accountId)
      .eq("ticker", cleanTicker);
    if (deleteError) throw new Error(deleteError.message);
    return;
  }

  const position: StockPosition = { lots: 0, shares: 0, cost: 0 };

  for (const tr of trades) {
    const buyCost = applyStockTrade(position, tr);
    if (tr.type === "sell") {
      // Stamp duty is a separate cash expense (fee tx), never part of
      // realized P&L — subtracting it here would double-count in reports.
      const realizedPnl = (Number(tr.net_amount) || 0) - buyCost;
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
  const { data: holding, error: holdingError } = await supabase
    .from("stock_holdings")
    .select("id")
    .eq("user_id", userId)
    .eq("account_id", accountId)
    .eq("ticker", cleanTicker)
    .maybeSingle();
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
        account_id: accountId,
        ticker: cleanTicker,
        currency,
        lots: position.lots,
        total_shares: position.shares,
        total_cost: position.cost,
        avg_buy_price: avgBuyPrice,
      });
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
  accountId: string;
  ticker: string;
  lots: number;
  netAmount: number;
  notes?: string | null;
  tradeDate?: string;
  language?: string;
}) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const cleanTicker = input.ticker.trim().toUpperCase();
  const lots = Number(input.lots);
  const netAmount = Number(input.netAmount);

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

  // 1. Fetch RDN Account
  const { data: acc, error: accErr } = await supabase.from("accounts")
    .select("*")
    .eq("id", input.accountId)
    .eq("user_id", user.id)
    .single();

  if (accErr || !acc) {
    return { error: "Akun RDN tidak ditemukan" };
  }
  if (acc.type !== "investment" || acc.is_active === false) {
    return { error: "Transaksi saham hanya boleh dari akun investment yang aktif." };
  }

  // 2. Check Daily Trading Volume & Stamp Duty (Bea Materai Rp 10.000, IDR only)
  const dateOnly = input.tradeDate || getTodayDateStringInTimeZone(await getUserTimeZone());
  const { dailyVolume, stampDutyCharged } = await getDailyTradingVolume(
    acc.id,
    dateOnly,
  );

  let stampDutyToApply = 0;
  if (
    String(acc.currency || "IDR").toUpperCase() === "IDR" &&
    stampDutyCharged === 0 &&
    dailyVolume + netAmount > 10_000_000
  ) {
    stampDutyToApply = 10_000;
  }

  if (stampDutyToApply > 0) {
    const stampCatPrecheck = await getTradingFeeCategory(supabase, user.id);
    if (!stampCatPrecheck) {
      return { error: "Gagal menyiapkan kategori biaya materai; transaksi dibatalkan." };
    }
  }

  const totalDeduction = netAmount + stampDutyToApply;
  const currentBal = Number(acc.current_balance) || 0;

  if (currentBal < totalDeduction) {
    return {
      error: `Saldo kas RDN (${acc.name}) tidak mencukupi. Dibutuhkan: ${formatCurrency(totalDeduction, acc.currency)}, Tersedia: ${formatCurrency(currentBal, acc.currency)}`,
    };
  }

  // Deduct RDN Balance (CAS: fail loudly instead of clobbering a
  // concurrent mutation that landed after our snapshot).
  let buyBalOk: boolean;
  try {
    buyBalOk = await casUpdateAccountBalance(
      supabase,
      acc.id,
      user.id,
      currentBal,
      currentBal - netAmount,
      acc.currency || "IDR",
    );
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Gagal memperbarui saldo." };
  }
  if (!buyBalOk) return { error: BALANCE_CONFLICT_ERROR };

  // 3. Record Trade Log
  const sharesToAdd = Math.round(lots * 100);
  const pricePerShare = netAmount / sharesToAdd;
  const txDate = normalizeISODate(input.tradeDate, await getUserTimeZone());

  const { data: trade, error: tradeErr } = await (supabase.from("stock_trades") as unknown as any) // eslint-disable-line @typescript-eslint/no-explicit-any
    .insert({
      user_id: user.id,
      account_id: acc.id,
      holding_id: null,
      ticker: cleanTicker,
      currency: acc.currency || "IDR",
      type: "buy",
      net_amount: netAmount,
      buy_cost: netAmount,
      realized_pnl: 0,
      lots: lots,
      shares: sharesToAdd,
      price_per_share: pricePerShare,
      stamp_duty: stampDutyToApply,
      notes: input.notes?.trim() || null,
      trade_date: txDate,
    })
    .select("id")
    .single();

  if (tradeErr) {
    console.error("Error inserting stock trade:", tradeErr);
    await supabase.from("accounts")
      .update({ current_balance: currentBal })
      .eq("id", acc.id)
      .eq("user_id", user.id);
    return { error: "Gagal mencatat transaksi saham; saldo dikembalikan." };
  }

  // 4. Record stamp duty as Expense Transaction if applied
  if (stampDutyToApply > 0) {
    const stampCat = await getTradingFeeCategory(supabase, user.id);

    if (stampCat) {
      const isEn = input.language === "en";
      const stampDesc = isEn
        ? `Stock Trading Stamp Duty (${acc.name})`
        : `Bea Materai Transaksi Saham (${acc.name})`;

      const { error: stampError } = await (supabase.from("transactions") as unknown as { insert: (v: unknown) => Promise<{ error: { message?: string } | null }> }).insert({
        user_id: user.id,
        account_id: acc.id,
        category_id: stampCat.id,
        stock_trade_id: trade.id,
        type: "expense",
        amount: stampDutyToApply,
        currency: acc.currency,
        description: stampDesc,
        transaction_date: txDate,
      });
      if (stampError) {
        await supabase.from("stock_trades")
          .delete()
          .eq("id", trade.id)
          .eq("user_id", user.id);
        await supabase.from("accounts")
          .update({ current_balance: currentBal })
          .eq("id", acc.id)
          .eq("user_id", user.id);
        return { error: "Gagal mencatat biaya materai; transaksi dibatalkan." };
      }
    }
  }

  // 5. Sync Holding from Trades
  try {
    await syncStockHolding(supabase, user.id, acc.id, cleanTicker);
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

  const acc = holding.account;
  if (!acc) {
    return { error: "Akun RDN tertaut tidak ditemukan" };
  }
  if (acc.type !== "investment") {
    return { error: "Penjualan saham hanya boleh dari akun investment." };
  }

  const currentLots =
    Number(holding.lots) || Number(holding.total_shares) / 100 || 1;
  const currentTotalCost = Number(holding.total_cost) || 0;

  if (lotsToSell > currentLots + 0.0001) {
    return {
      error: `Jumlah lot melebihi kepemilikan saat ini (Tersedia: ${currentLots} lot, Dijual: ${lotsToSell} lot)`,
    };
  }

  const proportionalBuyCost = (lotsToSell / currentLots) * currentTotalCost;
  const sharesSold = Math.round(lotsToSell * 100);
  const sellPricePerShare = sharesSold > 0 ? netAmount / sharesSold : 0;

  // 2. Check Daily Stamp Duty
  const dateOnly = input.tradeDate || getTodayDateStringInTimeZone(await getUserTimeZone());
  const { dailyVolume, stampDutyCharged } = await getDailyTradingVolume(
    acc.id,
    dateOnly,
  );

  // Chronological ledger validation: the position ON the sell date (not
  // today's snapshot) must cover this sell — backdated sells included.
  const sellTimeZone = await getUserTimeZone();
  const sellTxDate = normalizeISODate(input.tradeDate, sellTimeZone);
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
    const ledgerError = validateStockLedger([...ledgerTrades, candidate]);
    if (ledgerError) return { error: ledgerError };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Gagal memvalidasi riwayat saham." };
  }

  let stampDutyToApply = 0;
  if (
    String(acc.currency || "IDR").toUpperCase() === "IDR" &&
    stampDutyCharged === 0 &&
    dailyVolume + netAmount > 10_000_000
  ) {
    stampDutyToApply = 10_000;
  }
  // Duty is a separate cash expense; it never reduces realized P&L.
  const realizedPnl = netAmount - proportionalBuyCost;

  if (stampDutyToApply > 0) {
    const stampCatPrecheck = await getTradingFeeCategory(supabase, user.id);
    if (!stampCatPrecheck) {
      return { error: "Gagal menyiapkan kategori biaya materai; transaksi dibatalkan." };
    }
  }

  // 3. Credit RDN balance with net sell proceeds (minus stamp duty if triggered)
  const currentBal = Number(acc.current_balance) || 0;
  let sellBalOk: boolean;
  try {
    sellBalOk = await casUpdateAccountBalance(
      supabase,
      acc.id,
      user.id,
      currentBal,
      currentBal + netAmount,
      acc.currency || "IDR",
    );
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Gagal memperbarui saldo." };
  }
  if (!sellBalOk) return { error: BALANCE_CONFLICT_ERROR };

  // 4. Record Trade Log
  const txDate = sellTxDate;
  const { data: trade, error: tradeErr } = await (supabase.from("stock_trades") as unknown as any) // eslint-disable-line @typescript-eslint/no-explicit-any
    .insert({
      user_id: user.id,
      account_id: acc.id,
      holding_id: null,
      ticker: holding.ticker,
      currency: acc.currency || "IDR",
      type: "sell",
      net_amount: netAmount,
      buy_cost: proportionalBuyCost,
      realized_pnl: realizedPnl,
      lots: lotsToSell,
      shares: sharesSold,
      price_per_share: sellPricePerShare,
      stamp_duty: stampDutyToApply,
      notes: input.notes?.trim() || null,
      trade_date: txDate,
    })
    .select("id")
    .single();

  if (tradeErr) {
    console.error("Error inserting stock trade:", tradeErr);
    await supabase.from("accounts")
      .update({ current_balance: currentBal })
      .eq("id", acc.id)
      .eq("user_id", user.id);
    return { error: "Gagal mencatat transaksi saham; saldo dikembalikan." };
  }

  // 5. Record stamp duty as Expense Transaction if applied
  if (stampDutyToApply > 0) {
    const stampCat = await getTradingFeeCategory(supabase, user.id);

    if (stampCat) {
      const isEn = input.language === "en";
      const stampDesc = isEn
        ? `Stock Trading Stamp Duty (${acc.name})`
        : `Bea Materai Transaksi Saham (${acc.name})`;

      const { error: stampError } = await (supabase.from("transactions") as unknown as { insert: (v: unknown) => Promise<{ error: { message?: string } | null }> }).insert({
        user_id: user.id,
        account_id: acc.id,
        category_id: stampCat.id,
        stock_trade_id: trade.id,
        type: "expense",
        amount: stampDutyToApply,
        currency: acc.currency,
        description: stampDesc,
        transaction_date: txDate,
      });
      if (stampError) {
        await supabase.from("stock_trades")
          .delete()
          .eq("id", trade.id)
          .eq("user_id", user.id);
        await supabase.from("accounts")
          .update({ current_balance: currentBal })
          .eq("id", acc.id)
          .eq("user_id", user.id);
        return { error: "Gagal mencatat biaya materai; transaksi dibatalkan." };
      }
    }
  }

  // 6. Sync Holding from Trades
  try {
    await syncStockHolding(supabase, user.id, acc.id, holding.ticker);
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
 * Delete a trade entry, revert account cash balance, and resync holding.
 * Manual balance adjustment handles gross only; linked stamp-duty expense tx
 * deletion triggers the fee balance reversal (avoid double-count).
 */
export async function deleteStockTrade(id: string) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  // 1. Fetch trade first
  const { data: trade, error: fetchErr } = await (supabase.from("stock_trades") as unknown as any) // eslint-disable-line @typescript-eslint/no-explicit-any
    .select("*, account:accounts(*)")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();

  if (fetchErr || !trade) {
    return { error: "Transaksi tidak ditemukan" };
  }

  const acc = trade.account;
  const tradeAmount = Number(trade.net_amount) || 0;
  const stampDuty = Number(trade.stamp_duty) || 0;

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

  // 2. Revert RDN account balance (gross only). Stamp-duty expense tx deletion
  // below reverses the fee via DB trigger.
  if (acc) {
    const curBal = Number(acc.current_balance) || 0;
    const projected =
      trade.type === "buy"
        ? curBal + tradeAmount + stampDuty
        : curBal - tradeAmount + stampDuty;
    if (projected < 0) {
      return { error: "Saldo tidak cukup untuk membatalkan transaksi ini" };
    }
    const nextBal =
      trade.type === "buy" ? curBal + tradeAmount : curBal - tradeAmount;
    let deleteBalOk: boolean;
    try {
      deleteBalOk = await casUpdateAccountBalance(
        supabase,
        acc.id,
        user.id,
        curBal,
        nextBal,
        acc.currency || "IDR",
      );
    } catch (error) {
      return { error: error instanceof Error ? error.message : "Gagal memperbarui saldo." };
    }
    if (!deleteBalOk) return { error: BALANCE_CONFLICT_ERROR };
  }

  // 3. Delete linked stamp-duty expense tx (trigger reverses fee balance)
  const { error: feeDeleteError } = await supabase.from("transactions")
    .delete()
    .eq("stock_trade_id", id)
    .eq("user_id", user.id);
  if (feeDeleteError) {
    if (acc) {
      await supabase.from("accounts")
        .update({ current_balance: Number(acc.current_balance) || 0 })
        .eq("id", acc.id)
        .eq("user_id", user.id);
    }
    return { error: `Gagal menghapus biaya materai: ${feeDeleteError.message}` };
  }

  // 4. Delete the trade record
  const { error } = await supabase.from("stock_trades")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) {
    return { error: error.message };
  }

  // 5. Resync the holding
  if (acc) {
    try {
      await syncStockHolding(supabase, user.id, acc.id, trade.ticker);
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
  ticker: string;
  lots?: number;
  netAmount: number;
  notes?: string | null;
  tradeDate?: string;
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

  const acc = trade.account;
  if (!acc) return { error: "Akun RDN tertaut tidak ditemukan" };

  const oldAmount = Number(trade.net_amount) || 0;
  const delta = newAmount - oldAmount;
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
    .eq("account_id", acc.id)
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
  if (oldTicker && oldTicker !== cleanTicker) {
    const { data: oldTickerTrades, error: oldTickerTradesError } = await supabase
      .from("stock_trades")
      .select("id, type, lots, shares, net_amount, price_per_share, trade_date, created_at")
      .eq("user_id", user.id)
      .eq("account_id", acc.id)
      .eq("ticker", trade.ticker);
    if (oldTickerTradesError) return { error: oldTickerTradesError.message };
    const oldLedger = ((oldTickerTrades || []) as StockLedgerEntry[]).filter(
      (entry) => entry.id !== trade.id,
    );
    const oldLedgerError = validateStockLedger(oldLedger);
    if (oldLedgerError) return { error: oldLedgerError };
  }

  const { startUtc, endUtcExclusive } = getLocalDateRangeBoundsUTC(
    tradeDateOnly,
    tradeDateOnly,
    timeZone,
  );
  const { data: sameDayTrades, error: sameDayTradesError } = await supabase
    .from("stock_trades")
    .select("id, net_amount, stamp_duty")
    .eq("user_id", user.id)
    .eq("account_id", acc.id)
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
    String(acc.currency || "IDR").toUpperCase() === "IDR" &&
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

  const feeCategory =
    newStampDuty > 0 && !feeTransaction
      ? await getTradingFeeCategory(supabase, user.id)
      : null;
  if (newStampDuty > 0 && !feeTransaction && !feeCategory) {
    return { error: "Gagal menyiapkan kategori biaya materai." };
  }

  const currentBal = Number(acc.current_balance) || 0;
  const cashDelta = trade.type === "buy" ? -delta : delta;
  const oldLinkedFee = Number(feeTransaction?.amount) || 0;
  const projectedBalance = currentBal + cashDelta + oldLinkedFee - newStampDuty;
  if (projectedBalance < -STOCK_EPS) {
    return {
      error: `Saldo RDN tidak mencukupi untuk perubahan transaksi (${acc.name})`,
    };
  }

  if (cashDelta !== 0) {
    let updateBalOk: boolean;
    try {
      updateBalOk = await casUpdateAccountBalance(
        supabase,
        acc.id,
        user.id,
        currentBal,
        currentBal + cashDelta,
        acc.currency || "IDR",
      );
    } catch (error) {
      return { error: error instanceof Error ? error.message : "Gagal memperbarui saldo." };
    }
    if (!updateBalOk) return { error: BALANCE_CONFLICT_ERROR };
  }

  // Update the trade row; holding sync replays all later sells using the new history.
  const { error: updErr } = await supabase.from("stock_trades")
    .update({
      ticker: cleanTicker,
      currency: acc.currency || trade.currency || "IDR",
      lots: newLots,
      shares: newShares,
      price_per_share: newPricePerShare,
      net_amount: newAmount,
      stamp_duty: newStampDuty,
      notes: input.notes?.trim() || null,
      trade_date: txDate,
    })
    .eq("id", input.id)
    .eq("user_id", user.id);

  if (updErr) {
    let balanceRollbackMessage: string | null = null;
    if (cashDelta !== 0) {
      const { error: balanceRollbackError } = await supabase.from("accounts")
        .update({ current_balance: currentBal })
        .eq("id", acc.id)
        .eq("user_id", user.id);
      balanceRollbackMessage = balanceRollbackError?.message || null;
    }
    return {
      error: balanceRollbackMessage
        ? `${updErr.message}; saldo akun gagal dipulihkan: ${balanceRollbackMessage}`
        : updErr.message,
    };
  }

  let feeError: string | null = null;
  if (feeTransaction) {
    if (newStampDuty > 0) {
      // Split-payment defense-in-depth (migration 056): a direct parent
      // update on a multi-leg fee row desyncs legs from the parent total.
      // Collapse to a single leg via the atomic RPC instead; other parent
      // fields are preserved from the fetched row.
      const { data: feeLegs } = await supabase
        .from("transaction_splits")
        .select("id")
        .eq("transaction_id", feeTransaction.id)
        .eq("user_id", user.id);
      if (Array.isArray(feeLegs) && feeLegs.length > 1) {
        const { data: feeTxRow, error: feeTxErr } = await supabase
          .from("transactions")
          .select(
            "account_id, category_id, type, currency, description, tags, items, transaction_date",
          )
          .eq("id", feeTransaction.id)
          .eq("user_id", user.id)
          .maybeSingle();
        if (feeTxErr || !feeTxRow) {
          feeError = feeTxErr?.message || "Transaksi biaya materai tidak ditemukan";
        } else {
          const { error: rpcError } = await supabase.rpc(
            "update_transaction_with_splits",
            {
              p_transaction_id: feeTransaction.id,
              p_user_id: user.id,
              p_account_id: feeTxRow.account_id ?? acc.id,
              p_category_id: feeTxRow.category_id,
              p_type: feeTxRow.type,
              p_amount: newStampDuty,
              p_currency: acc.currency || trade.currency || "IDR",
              p_description: feeTxRow.description ?? null,
              p_tags: feeTxRow.tags ?? [],
              p_items: feeTxRow.items ?? null,
              p_transaction_date: txDate,
              p_payments: [
                {
                  accountId: feeTxRow.account_id ?? acc.id,
                  amount: newStampDuty,
                },
              ],
            },
          );
          feeError = rpcError?.message || null;
        }
      } else {
        const { error } = await supabase
          .from("transactions")
          .update({
            amount: newStampDuty,
            currency: acc.currency || trade.currency || "IDR",
            transaction_date: txDate,
          })
          .eq("id", feeTransaction.id)
          .eq("user_id", user.id);
        feeError = error?.message || null;
      }
    } else {
      const { error } = await supabase
        .from("transactions")
        .delete()
        .eq("id", feeTransaction.id)
        .eq("user_id", user.id);
      feeError = error?.message || null;
    }
  } else if (newStampDuty > 0 && feeCategory) {
    const { error } = await (supabase.from("transactions") as unknown as {
      insert: (value: unknown) => Promise<{ error: { message?: string } | null }>;
    }).insert({
      user_id: user.id,
      account_id: acc.id,
      category_id: feeCategory.id,
      stock_trade_id: trade.id,
      type: "expense",
      amount: newStampDuty,
      currency: acc.currency || "IDR",
      description: `Bea Materai Transaksi Saham (${acc.name})`,
      transaction_date: txDate,
    });
    feeError = error?.message || null;
  }

  if (feeError) {
    const { error: tradeRollbackError } = await supabase
      .from("stock_trades")
      .update({
        ticker: trade.ticker,
        currency: trade.currency,
        lots: trade.lots,
        shares: trade.shares,
        price_per_share: trade.price_per_share,
        net_amount: trade.net_amount,
        buy_cost: trade.buy_cost,
        realized_pnl: trade.realized_pnl,
        stamp_duty: trade.stamp_duty,
        notes: trade.notes,
        trade_date: trade.trade_date,
      })
      .eq("id", trade.id)
      .eq("user_id", user.id);
    let balanceRollbackMessage: string | null = null;
    if (cashDelta !== 0) {
      const { error: balanceRollbackError } = await supabase
        .from("accounts")
        .update({ current_balance: currentBal })
        .eq("id", acc.id)
        .eq("user_id", user.id);
      balanceRollbackMessage = balanceRollbackError?.message || null;
    }
    const rollbackFailure =
      tradeRollbackError?.message || balanceRollbackMessage;
    return {
      error: rollbackFailure
        ? `Gagal memperbarui biaya materai (${feeError}); rollback juga gagal (${rollbackFailure}).`
        : `Gagal memperbarui biaya materai: ${feeError}`,
    };
  }

  const syncErrors: string[] = [];
  for (const ticker of oldTicker && oldTicker !== cleanTicker
    ? [oldTicker, cleanTicker]
    : [cleanTicker]) {
    try {
      await syncStockHolding(supabase, user.id, acc.id, ticker);
    } catch (error) {
      syncErrors.push(
        error instanceof Error ? error.message : "kesalahan tidak diketahui",
      );
    }
  }
  if (syncErrors.length > 0) {
    return {
      error: `Transaksi diperbarui, tetapi kepemilikan gagal disinkronkan: ${syncErrors.join("; ")}`,
    };
  }

  revalidatePath("/investments");
  revalidatePath("/accounts");
  revalidatePath("/net-worth");
  revalidatePath("/dashboard");
  return { success: true };
}
