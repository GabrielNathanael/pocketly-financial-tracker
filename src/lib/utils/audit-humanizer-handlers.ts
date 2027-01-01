import type { AuditLog } from "@/types/database";
import {
  formatCurrency,
  normalizeCurrencyCodeOrNull,
} from "@/lib/utils/currency";
import { formatDate, instantToDateStringInTimeZone } from "@/lib/utils/date";
import { getGeneralizedEventLabel } from "@/components/investments/generalized-utils";
import {
  getCleanDescription,
  getCleanTransferDescription,
} from "@/lib/utils/description";
import { findBracketTag, stripSystemTags } from "@/lib/utils/bracket-tags";
import {
  diffStringList,
  diffTransactionItems,
  diffTransactionSplits,
  type TransactionSplitSnapshot,
} from "@/lib/utils/audit-diff";
import { buildTransactionTags } from "@/lib/tags/tag-utils";
import {
  formatItemsSummary,
  normalizeStoredItems,
  parseItemsSummary,
  type TransactionItem,
} from "@/lib/utils/transaction-items";

/**
 * Internal dispatch context handed to every entity handler below.
 * Mirrors the shared closure state of the original `humanizeAuditLog`:
 * parsed log values plus the pure `getTxItems`/`sameItems` helpers.
 */
export interface AuditHumanizerContext {
  log: AuditLog;
  lang: "id" | "en";
  isId: boolean;
  table: string;
  /** Effective user timezone for rendering instant fields as calendar dates. */
  timeZone: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  oldVal: Record<string, any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  newVal: Record<string, any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getTxItems: (v: Record<string, any>) => TransactionItem[];
  sameItems: (a: TransactionItem[], b: TransactionItem[]) => boolean;
}

/**
 * One entity branch of `humanizeAuditLog`. Returning `null` means
 * "not handled here — fall through to the next handler", preserving
 * the original sequential fallthrough semantics.
 */
export type AuditHumanizerHandler = (
  ctx: AuditHumanizerContext,
) => HumanizedAuditLog | null;

export interface HumanizedAuditLog {
  title: string;
  summary: string;
  changes: Array<{
    field: string;
    from?: string;
    to?: string;
    /** Structured items for Rincian Item / Items Breakdown changes. */
    items?: import("@/lib/utils/transaction-items").TransactionItem[];
    itemsFrom?: import("@/lib/utils/transaction-items").TransactionItem[];
    currency?: string;
    /** Currency of `itemsFrom` when it differs from `currency` (e.g. currency edited together with items). */
    currencyFrom?: string;
    /** True for UPDATE item diffs: lists hold only changed rows, so a receipt-style Total footer would be wrong. */
    itemsDiff?: boolean;
  }>;
  badgeType: "create" | "update" | "delete";
  badgeLabel: string;
  moduleName: string;
}

const asStr = (v: unknown, fallback = ""): string => {
  if (typeof v === "string") return v;
  if (v == null) return fallback;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return fallback;
};

const asNum = (v: unknown, fallback = 0): number => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
};

function resolveAuditCurrency(...candidates: unknown[]): string | undefined {
  for (const c of candidates) {
    if (typeof c !== "string") continue;
    const normalized = normalizeCurrencyCodeOrNull(c);
    if (normalized) return normalized;
  }
  return undefined;
}

/** Render a timestamptz instant as its calendar date in the effective timezone. */
function formatInstantDate(
  ctx: AuditHumanizerContext,
  value: unknown,
  pattern = "d MMM yyyy",
): string {
  const s = asStr(value);
  if (!s) return "";
  return formatDate(instantToDateStringInTimeZone(s, ctx.timeZone), pattern, ctx.lang);
}

function formatAuditMoney(
  amount: number | null | undefined,
  ...currencyCandidates: unknown[]
): string {
  const currency = resolveAuditCurrency(...currencyCandidates);
  // No silent wrong-currency display: if currency is unknown, formatCurrency
  // will render an explicit unknown marker instead of defaulting to IDR.
  return formatCurrency(amount, currency ?? "???");
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const getTxItems = (v: Record<string, any>): TransactionItem[] => {
  const stored = normalizeStoredItems(v.items);
  if (stored.length > 0) return stored;
  const rawDesc = asStr(v.description);
  const tag = findBracketTag(rawDesc, "Items");
  return tag ? parseItemsSummary(tag.inner) : [];
};
export const sameItems = (a: TransactionItem[], b: TransactionItem[]) =>
  JSON.stringify(a) === JSON.stringify(b);

interface TxSplitLeg {
  accountId: string;
  accountName?: string;
  amount: number;
  currency?: string;
}

/**
 * Legs from an audit snapshot: the embedded `splits` array when present
 * and non-empty, otherwise a single leg synthesized from the parent
 * fields (legacy rows / direct inserts whose audit fired before the
 * default-split trigger created the leg).
 */
function getTxSplits(v: Record<string, unknown>): TxSplitLeg[] {
  const raw = v.splits;
  if (Array.isArray(raw) && raw.length > 0) {
    const legs: TxSplitLeg[] = [];
    for (const entry of raw as TransactionSplitSnapshot[]) {
      const accountId = entry?.accountId ?? entry?.account_id ?? "";
      if (!accountId || typeof entry !== "object") continue;
      legs.push({
        accountId: String(accountId),
        accountName:
          entry.accountName ?? entry.account_name ?? undefined,
        amount: asNum(entry.amount),
        currency: entry.currency,
      });
    }
    if (legs.length > 0) return legs;
  }
  const accountId = asStr(v.account_id);
  if (!accountId) return [];
  return [
    {
      accountId,
      accountName: asStr(v.account_name) || undefined,
      amount: asNum(v.amount),
      currency: asStr(v.currency) || undefined,
    },
  ];
}

function splitLegLabel(leg: TxSplitLeg): string {
  return leg.accountName ?? String(leg.accountId).slice(0, 8);
}

function formatTxSplits(legs: TxSplitLeg[]): string {
  return legs
    .map(
      (leg) =>
        `${splitLegLabel(leg)}: ${formatAuditMoney(leg.amount, leg.currency)}`,
    )
    .join(", ");
}

// ==========================================
// 0. STOCK TRADES & STOCK HOLDINGS
// ==========================================
export function handleStockTrades(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "stock_trades") return null;
  const { log, isId, oldVal, newVal } = ctx;
  const ticker = newVal.ticker || oldVal.ticker || "STOCK";
  const type = newVal.type || oldVal.type || "buy";
  const isBuy = type === "buy";
  const typeLabel = isBuy
    ? isId
      ? "Beli Saham"
      : "Buy Stock"
    : isId
      ? "Jual Saham"
      : "Sell Stock";
  const lots =
    newVal.lots ||
    oldVal.lots ||
    Number(newVal.shares || oldVal.shares) / 100 ||
    0;
  const shares = newVal.shares || oldVal.shares || lots * 100;
  const currency =
    resolveAuditCurrency(
      newVal.currency,
      oldVal.currency,
      (log as unknown as { metadata?: { currency?: string; from_currency?: string; to_currency?: string } }).metadata?.currency,
    ) ?? "IDR";
  const netAmount = Number(newVal.net_amount || oldVal.net_amount || 0);
  const formattedNet = formatCurrency(netAmount, currency);
  const pricePerShare = Number(
    newVal.price_per_share ||
      oldVal.price_per_share ||
      (shares > 0 ? netAmount / shares : 0),
  );
  const realizedPnl = Number(newVal.realized_pnl || oldVal.realized_pnl || 0);
  const stampDuty = Number(newVal.stamp_duty || oldVal.stamp_duty || 0);

  if (log.action === "INSERT") {
    return {
      moduleName: isId ? "Investasi Saham" : "Stock Trades",
      title: `${ticker} - ${typeLabel} ${lots ? `${lots} Lot` : ""} (${formattedNet})`,
      summary: isId
        ? `Mencatat transaksi ${typeLabel.toLowerCase()} ${ticker} sebanyak ${lots} lot senilai ${formattedNet}`
        : `Recorded ${typeLabel.toLowerCase()} of ${ticker} for ${lots} lots totaling ${formattedNet}`,
      changes: [
        { field: isId ? "Kode Saham" : "Ticker", to: ticker },
        {
          field: isId ? "Tipe Transaksi" : "Transaction Type",
          to: typeLabel,
        },
        ...(lots
          ? [
              {
                field: isId ? "Jumlah Lot" : "Lots",
                to: `${lots} Lot (${shares.toLocaleString()} lbr)`,
              },
            ]
          : []),
        ...(pricePerShare > 0
          ? [
              {
                field: isId ? "Harga per Lembar" : "Price / Share",
                to: formatCurrency(Math.round(pricePerShare), currency),
              },
            ]
          : []),
        { field: isId ? "Nominal Bersih" : "Net Amount", to: formattedNet },
        ...(!isBuy && realizedPnl !== 0
          ? [
              {
                field: isId ? "Realized PnL" : "Realized P&L",
                to: `${realizedPnl >= 0 ? "+" : ""}${formatCurrency(realizedPnl, currency)}`,
              },
            ]
          : []),
        ...(stampDuty > 0
          ? [
              {
                field: isId ? "Bea Materai" : "Stamp Duty",
                to: formatCurrency(stampDuty, currency),
              },
            ]
          : []),
        ...(newVal.trade_date
          ? [
              {
                field: isId ? "Tanggal Transaksi" : "Trade Date",
                to: formatInstantDate(ctx, newVal.trade_date),
              },
            ]
          : []),
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }

  if (log.action === "DELETE") {
    return {
      moduleName: isId ? "Investasi Saham" : "Stock Trades",
      title: `${ticker} - ${typeLabel} (${formattedNet})`,
      summary: isId
        ? `Menghapus catatan transaksi ${ticker} senilai ${formattedNet}`
        : `Deleted transaction record of ${ticker} worth ${formattedNet}`,
      changes: [
        { field: isId ? "Kode Saham" : "Ticker", from: ticker },
        {
          field: isId ? "Nominal Dihapus" : "Deleted Amount",
          from: formattedNet,
        },
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  if (log.action === "UPDATE") {
    const tradeChanges: Array<{ field: string; from?: string; to?: string }> =
      [];

    if (oldVal.ticker !== newVal.ticker && (oldVal.ticker || newVal.ticker)) {
      tradeChanges.push({
        field: isId ? "Kode Saham" : "Ticker",
        from: oldVal.ticker || "-",
        to: newVal.ticker || "-",
      });
    }
    if (oldVal.type !== newVal.type && (oldVal.type || newVal.type)) {
      tradeChanges.push({
        field: isId ? "Tipe Transaksi" : "Transaction Type",
        from:
          oldVal.type === "buy"
            ? isId
              ? "Beli Saham"
              : "Buy Stock"
            : isId
              ? "Jual Saham"
              : "Sell Stock",
        to:
          newVal.type === "buy"
            ? isId
              ? "Beli Saham"
              : "Buy Stock"
            : isId
              ? "Jual Saham"
              : "Sell Stock",
      });
    }
    if (
      oldVal.lots !== newVal.lots &&
      (oldVal.lots !== undefined || newVal.lots !== undefined)
    ) {
      tradeChanges.push({
        field: isId ? "Jumlah Lot" : "Lots",
        from: `${oldVal.lots || 0} Lot`,
        to: `${newVal.lots || 0} Lot`,
      });
    }
    if (
      oldVal.shares !== newVal.shares &&
      (oldVal.shares !== undefined || newVal.shares !== undefined)
    ) {
      tradeChanges.push({
        field: isId ? "Jumlah Lembar" : "Shares",
        from: `${Number(oldVal.shares || 0).toLocaleString()} lbr`,
        to: `${Number(newVal.shares || 0).toLocaleString()} lbr`,
      });
    }
    if (
      oldVal.price_per_share !== newVal.price_per_share &&
      (oldVal.price_per_share !== undefined ||
        newVal.price_per_share !== undefined)
    ) {
      tradeChanges.push({
        field: isId ? "Harga per Lembar" : "Price / Share",
        from: formatCurrency(Number(oldVal.price_per_share || 0), currency),
        to: formatCurrency(Number(newVal.price_per_share || 0), currency),
      });
    }
    if (
      oldVal.net_amount !== newVal.net_amount &&
      (oldVal.net_amount !== undefined || newVal.net_amount !== undefined)
    ) {
      tradeChanges.push({
        field: isId ? "Nominal Bersih" : "Net Amount",
        from: formatCurrency(Number(oldVal.net_amount || 0), currency),
        to: formatCurrency(Number(newVal.net_amount || 0), currency),
      });
    }
    if (
      oldVal.stamp_duty !== newVal.stamp_duty &&
      (oldVal.stamp_duty !== undefined || newVal.stamp_duty !== undefined)
    ) {
      tradeChanges.push({
        field: isId ? "Bea Materai" : "Stamp Duty",
        from: formatCurrency(Number(oldVal.stamp_duty || 0), currency),
        to: formatCurrency(Number(newVal.stamp_duty || 0), currency),
      });
    }
    if (
      oldVal.realized_pnl !== newVal.realized_pnl &&
      (oldVal.realized_pnl !== undefined || newVal.realized_pnl !== undefined)
    ) {
      tradeChanges.push({
        field: isId ? "Realized PnL" : "Realized P&L",
        from: `${Number(oldVal.realized_pnl || 0) >= 0 ? "+" : ""}${formatCurrency(Number(oldVal.realized_pnl || 0), currency)}`,
        to: `${Number(newVal.realized_pnl || 0) >= 0 ? "+" : ""}${formatCurrency(Number(newVal.realized_pnl || 0), currency)}`,
      });
    }
    const normDate = (d?: string) =>
      d ? instantToDateStringInTimeZone(d, ctx.timeZone) : "";
    if (
      normDate(oldVal.trade_date) !== normDate(newVal.trade_date) &&
      (oldVal.trade_date || newVal.trade_date)
    ) {
      tradeChanges.push({
        field: isId ? "Tanggal Transaksi" : "Trade Date",
        from: oldVal.trade_date ? formatInstantDate(ctx, oldVal.trade_date) : "-",
        to: newVal.trade_date ? formatInstantDate(ctx, newVal.trade_date) : "-",
      });
    }
    if (
      oldVal.notes !== newVal.notes &&
      (oldVal.notes !== undefined || newVal.notes !== undefined)
    ) {
      tradeChanges.push({
        field: isId ? "Catatan" : "Notes",
        from: oldVal.notes || (isId ? "(Kosong)" : "(Empty)"),
        to: newVal.notes || (isId ? "(Kosong)" : "(Empty)"),
      });
    }

    return {
      moduleName: isId ? "Investasi Saham" : "Stock Trades",
      title: `${ticker} - ${typeLabel} (${formattedNet})`,
      summary: isId
        ? `Memperbarui data transaksi saham ${ticker}`
        : `Updated stock transaction details for ${ticker}`,
      changes: tradeChanges,
      badgeType: "update",
      badgeLabel: isId ? "Diubah" : "Updated",
    };
  }
  return null;
}


export function handleStockHoldings(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "stock_holdings") return null;
  const { log, isId, oldVal, newVal } = ctx;
  const ticker = newVal.ticker || oldVal.ticker || "STOCK";
  const lots = newVal.lots || oldVal.lots || 0;
  const currency =
    resolveAuditCurrency(
      newVal.currency,
      oldVal.currency,
      (log as unknown as { metadata?: { currency?: string; from_currency?: string; to_currency?: string } }).metadata?.currency,
    ) ?? "IDR";
  const totalCost = formatCurrency(
    Number(newVal.total_cost || oldVal.total_cost || 0),
    currency,
  );
  const avgPrice = formatCurrency(
    Number(newVal.avg_buy_price || oldVal.avg_buy_price || 0),
    currency,
  );

  if (log.action === "INSERT") {
    return {
      moduleName: isId ? "Portofolio Saham" : "Stock Portfolio",
      title: `${ticker} (${lots} Lot)`,
      summary: isId
        ? `Membuka posisi kepemilikan baru saham ${ticker} (${lots} lot)`
        : `Opened new stock holding position for ${ticker} (${lots} lots)`,
      changes: [
        { field: isId ? "Kode Saham" : "Ticker", to: ticker },
        { field: isId ? "Jumlah Lot" : "Lots", to: `${lots} Lot` },
        { field: isId ? "Total Modal" : "Total Capital", to: totalCost },
        {
          field: isId ? "Harga Rata-Rata" : "Avg Buy Price",
          to: `${avgPrice} / lbr`,
        },
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }

  if (log.action === "DELETE") {
    return {
      moduleName: isId ? "Portofolio Saham" : "Stock Portfolio",
      title: `${ticker} (${isId ? "Posisi Ditutup" : "Position Closed"})`,
      summary: isId
        ? `Menutup / menghapus kepemilikan saham ${ticker}`
        : `Closed / removed stock holding for ${ticker}`,
      changes: [
        { field: isId ? "Kode Saham" : "Ticker", from: ticker },
        {
          field: isId ? "Modal Sebelumnya" : "Previous Cost",
          from: totalCost,
        },
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  if (log.action === "UPDATE") {
    // Only rows that actually changed — previously all three were shown
    // unconditionally, so a lot-only change listed unchanged modal/avg rows.
    const holdingChanges: Array<{ field: string; from?: string; to?: string }> =
      [];
    if (Number(oldVal.lots || 0) !== Number(newVal.lots || 0)) {
      holdingChanges.push({
        field: isId ? "Jumlah Lot" : "Lots",
        from: `${oldVal.lots || 0} Lot`,
        to: `${newVal.lots || 0} Lot`,
      });
    }
    if (Number(oldVal.total_cost || 0) !== Number(newVal.total_cost || 0)) {
      holdingChanges.push({
        field: isId ? "Total Modal" : "Total Capital",
        from: formatCurrency(Number(oldVal.total_cost || 0), currency),
        to: totalCost,
      });
    }
    if (
      Number(oldVal.avg_buy_price || 0) !== Number(newVal.avg_buy_price || 0)
    ) {
      holdingChanges.push({
        field: isId ? "Harga Rata-Rata" : "Avg Buy Price",
        from: `${formatCurrency(Number(oldVal.avg_buy_price || 0), currency)} / lbr`,
        to: `${avgPrice} / lbr`,
      });
    }
    return {
      moduleName: isId ? "Portofolio Saham" : "Stock Portfolio",
      title: `${ticker} (${lots} Lot)`,
      summary: isId
        ? `Memperbarui akumulasi lot dan modal saham ${ticker}`
        : `Updated accumulated lots and cost basis for ${ticker}`,
      changes: holdingChanges,
      badgeType: "update",
      badgeLabel: isId ? "Diubah" : "Updated",
    };
  }
  return null;
}


// ==========================================
// 0b. CRYPTO TRADES
// ==========================================
export function handleCryptoTrades(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "crypto_trades") return null;
  const { log, isId, oldVal, newVal } = ctx;
  const symbol = (newVal.symbol || oldVal.symbol || "CRYPTO").toUpperCase();
  const type = newVal.type || oldVal.type || "buy";
  const isBuy = type === "buy";
  const typeLabel = isBuy
    ? isId
      ? "Beli Kripto"
      : "Buy Crypto"
    : isId
      ? "Jual Kripto"
      : "Sell Crypto";
  const currency = resolveAuditCurrency(
    newVal.currency,
    oldVal.currency,
    newVal.price_currency,
    oldVal.price_currency,
    (log as unknown as { metadata?: { currency?: string; from_currency?: string; to_currency?: string } }).metadata?.currency,
  );
  const quantity = Number(newVal.quantity || oldVal.quantity || 0);
  const pricePerUnit = Number(
    newVal.price_per_unit || oldVal.price_per_unit || 0,
  );
  const totalAmount = Number(
    newVal.gross_amount ||
      oldVal.gross_amount ||
      newVal.total_amount ||
      oldVal.total_amount ||
      (quantity > 0 && pricePerUnit > 0 ? quantity * pricePerUnit : 0),
  );
  const formattedTotal = formatAuditMoney(
    totalAmount,
    currency,
  );
  const formattedPrice = formatAuditMoney(
    pricePerUnit,
    currency,
  );
  const realizedPnl = Number(newVal.realized_pnl || oldVal.realized_pnl || 0);

  const formatQty = (qty: number) => {
    if (qty === 0) return "0";
    if (qty < 0.0001) return qty.toFixed(8);
    if (qty < 1) return qty.toFixed(6);
    return qty.toLocaleString("en-US", { maximumFractionDigits: 4 });
  };

  if (log.action === "INSERT") {
    return {
      moduleName: isId ? "Transaksi Kripto" : "Crypto Trades",
      title: `${symbol} · ${typeLabel} — ${formattedTotal}`,
      summary: isId
        ? `Mencatat ${typeLabel.toLowerCase()} ${formatQty(quantity)} ${symbol} senilai ${formattedTotal}`
        : `Recorded ${typeLabel.toLowerCase()} of ${formatQty(quantity)} ${symbol} worth ${formattedTotal}`,
      changes: [
        { field: isId ? "Aset" : "Asset", to: symbol },
        { field: isId ? "Tipe" : "Type", to: typeLabel },
        {
          field: isId ? "Jumlah" : "Quantity",
          to: `${formatQty(quantity)} ${symbol}`,
        },
        ...(pricePerUnit > 0
          ? [
              {
                field: isId ? "Harga per Unit" : "Price / Unit",
                to: `${formattedPrice}`,
              },
            ]
          : []),
        { field: isId ? "Total" : "Total Amount", to: formattedTotal },
        ...(!isBuy && realizedPnl !== 0
          ? [
              {
                field: isId ? "Realized PnL" : "Realized P&L",
                to: `${realizedPnl >= 0 ? "+" : ""}${formatAuditMoney(realizedPnl, currency)}`,
              },
            ]
          : []),
        ...(newVal.trade_date
          ? [
              {
                field: isId ? "Tanggal" : "Trade Date",
                to: formatInstantDate(ctx, newVal.trade_date),
              },
            ]
          : []),
        ...(newVal.notes
          ? [{ field: isId ? "Catatan" : "Notes", to: newVal.notes }]
          : []),
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }

  if (log.action === "DELETE") {
    return {
      moduleName: isId ? "Transaksi Kripto" : "Crypto Trades",
      title: `${symbol} · ${typeLabel} — ${formattedTotal}`,
      summary: isId
        ? `Menghapus catatan transaksi ${symbol} senilai ${formattedTotal}`
        : `Deleted ${symbol} trade record worth ${formattedTotal}`,
      changes: [
        { field: isId ? "Aset" : "Asset", from: symbol },
        {
          field: isId ? "Jumlah" : "Quantity",
          from: `${formatQty(quantity)} ${symbol}`,
        },
        {
          field: isId ? "Total Dihapus" : "Deleted Amount",
          from: formattedTotal,
        },
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  if (log.action === "UPDATE") {
    const cryptoChanges: Array<{
      field: string;
      from?: string;
      to?: string;
    }> = [];

    if (oldVal.quantity !== newVal.quantity) {
      cryptoChanges.push({
        field: isId ? "Jumlah" : "Quantity",
        from: `${formatQty(Number(oldVal.quantity || 0))} ${symbol}`,
        to: `${formatQty(Number(newVal.quantity || 0))} ${symbol}`,
      });
    }
    if (oldVal.price_per_unit !== newVal.price_per_unit) {
      cryptoChanges.push({
        field: isId ? "Harga per Unit" : "Price / Unit",
        from: formatAuditMoney(Number(oldVal.price_per_unit || 0), currency),
        to: formatAuditMoney(Number(newVal.price_per_unit || 0), currency),
      });
    }
    const oldTotal = Number(oldVal.gross_amount ?? oldVal.total_amount ?? 0);
    const newTotal = Number(newVal.gross_amount ?? newVal.total_amount ?? 0);
    if (oldTotal !== newTotal) {
      cryptoChanges.push({
        field: isId ? "Total" : "Total Amount",
        from: formatAuditMoney(oldTotal, currency),
        to: formatAuditMoney(newTotal, currency),
      });
    }
    if (oldVal.notes !== newVal.notes) {
      cryptoChanges.push({
        field: isId ? "Catatan" : "Notes",
        from: oldVal.notes || (isId ? "(Kosong)" : "(Empty)"),
        to: newVal.notes || (isId ? "(Kosong)" : "(Empty)"),
      });
    }

    return {
      moduleName: isId ? "Transaksi Kripto" : "Crypto Trades",
      title: `${symbol} · ${typeLabel} — ${formattedTotal}`,
      summary: isId
        ? `Memperbarui data transaksi kripto ${symbol}`
        : `Updated crypto trade details for ${symbol}`,
      changes: cryptoChanges,
      badgeType: "update",
      badgeLabel: isId ? "Diubah" : "Updated",
    };
  }
  return null;
}


// ==========================================
// 0b2. CRYPTO HOLDINGS (mirror of stock holdings)
// ==========================================
export function handleCryptoHoldings(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "crypto_holdings") return null;
  const { log, isId, oldVal, newVal } = ctx;
  const symbol = (
    asStr(newVal.symbol) || asStr(oldVal.symbol) || "CRYPTO"
  ).toUpperCase();
  const cur = resolveAuditCurrency(
    newVal.price_currency,
    oldVal.price_currency,
  );
  const fmtQty = (q: number) =>
    q === 0
      ? "0"
      : q < 0.0001
        ? q.toFixed(8)
        : q < 1
          ? q.toFixed(6)
          : q.toLocaleString("en-US", { maximumFractionDigits: 4 });
  const qty = Number(newVal.quantity || oldVal.quantity || 0);
  const costBasis = formatAuditMoney(
    Number(newVal.cost_basis || oldVal.cost_basis || 0),
    cur,
  );
  const avgPrice = formatAuditMoney(
    Number(newVal.average_buy_price || oldVal.average_buy_price || 0),
    cur,
  );

  if (log.action === "INSERT") {
    return {
      moduleName: isId ? "Portofolio Kripto" : "Crypto Portfolio",
      title: `${symbol} (${fmtQty(qty)} ${symbol})`,
      summary: isId
        ? `Membuka posisi kepemilikan baru kripto ${symbol} (${fmtQty(qty)} ${symbol})`
        : `Opened new crypto holding position for ${symbol} (${fmtQty(qty)} ${symbol})`,
      changes: [
        { field: isId ? "Aset" : "Asset", to: symbol },
        ...(asStr(newVal.name)
          ? [{ field: isId ? "Nama" : "Name", to: asStr(newVal.name) }]
          : []),
        {
          field: isId ? "Jumlah" : "Quantity",
          to: `${fmtQty(qty)} ${symbol}`,
        },
        { field: isId ? "Modal" : "Cost Basis", to: costBasis },
        { field: isId ? "Harga Rata-Rata" : "Avg Buy Price", to: avgPrice },
        ...(asStr(newVal.notes)
          ? [{ field: isId ? "Catatan" : "Notes", to: asStr(newVal.notes) }]
          : []),
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }

  if (log.action === "DELETE") {
    return {
      moduleName: isId ? "Portofolio Kripto" : "Crypto Portfolio",
      title: `${symbol} (${isId ? "Posisi Ditutup" : "Position Closed"})`,
      summary: isId
        ? `Menutup / menghapus kepemilikan kripto ${symbol}`
        : `Closed / removed crypto holding for ${symbol}`,
      changes: [
        { field: isId ? "Aset" : "Asset", from: symbol },
        {
          field: isId ? "Jumlah" : "Quantity",
          from: `${fmtQty(Number(oldVal.quantity || 0))} ${symbol}`,
        },
        {
          field: isId ? "Modal Sebelumnya" : "Previous Cost",
          from: formatAuditMoney(Number(oldVal.cost_basis || 0), cur),
        },
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  if (log.action === "UPDATE") {
    const changes: Array<{ field: string; from?: string; to?: string }> = [];
    if (asStr(oldVal.symbol) !== asStr(newVal.symbol) && (oldVal.symbol || newVal.symbol)) {
      changes.push({
        field: isId ? "Aset" : "Asset",
        from: asStr(oldVal.symbol).toUpperCase() || "-",
        to: asStr(newVal.symbol).toUpperCase() || "-",
      });
    }
    if (asStr(oldVal.name) !== asStr(newVal.name) && (oldVal.name || newVal.name)) {
      changes.push({
        field: isId ? "Nama" : "Name",
        from: asStr(oldVal.name) || "-",
        to: asStr(newVal.name) || "-",
      });
    }
    if (Number(oldVal.quantity || 0) !== Number(newVal.quantity || 0)) {
      changes.push({
        field: isId ? "Jumlah" : "Quantity",
        from: `${fmtQty(Number(oldVal.quantity || 0))} ${symbol}`,
        to: `${fmtQty(Number(newVal.quantity || 0))} ${symbol}`,
      });
    }
    if (Number(oldVal.cost_basis || 0) !== Number(newVal.cost_basis || 0)) {
      changes.push({
        field: isId ? "Modal" : "Cost Basis",
        from: formatAuditMoney(Number(oldVal.cost_basis || 0), cur),
        to: costBasis,
      });
    }
    if (
      Number(oldVal.average_buy_price || 0) !==
      Number(newVal.average_buy_price || 0)
    ) {
      changes.push({
        field: isId ? "Harga Rata-Rata" : "Avg Buy Price",
        from: formatAuditMoney(Number(oldVal.average_buy_price || 0), cur),
        to: avgPrice,
      });
    }
    if (
      oldVal.price_currency !== newVal.price_currency &&
      (oldVal.price_currency || newVal.price_currency)
    ) {
      changes.push({
        field: isId ? "Mata Uang Harga" : "Price Currency",
        from: asStr(oldVal.price_currency) || "-",
        to: asStr(newVal.price_currency) || "-",
      });
    }
    if (asStr(oldVal.notes) !== asStr(newVal.notes) && (oldVal.notes || newVal.notes)) {
      changes.push({
        field: isId ? "Catatan" : "Notes",
        from: asStr(oldVal.notes) || (isId ? "(Kosong)" : "(Empty)"),
        to: asStr(newVal.notes) || (isId ? "(Kosong)" : "(Empty)"),
      });
    }
    return {
      moduleName: isId ? "Portofolio Kripto" : "Crypto Portfolio",
      title: `${symbol} (${fmtQty(qty)} ${symbol})`,
      summary: isId
        ? `Memperbarui akumulasi jumlah dan modal kripto ${symbol}`
        : `Updated accumulated quantity and cost basis for ${symbol}`,
      changes,
      badgeType: "update",
      badgeLabel: isId ? "Diubah" : "Updated",
    };
  }
  return null;
}


// ==========================================
// 0c. ETF TRADES (IDR settlement)
// ==========================================
export function handleEtfTrades(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "etf_trades") return null;
  const { log, isId, oldVal, newVal } = ctx;
  const ticker = (newVal.ticker || oldVal.ticker || "ETF").toUpperCase();
  const type = newVal.type || oldVal.type || "buy";
  const isBuy = type === "buy";
  const typeLabel = isBuy
    ? isId
      ? "Beli ETF"
      : "Buy ETF"
    : isId
      ? "Jual ETF"
      : "Sell ETF";
  const currency =
    resolveAuditCurrency(
      newVal.currency,
      oldVal.currency,
      (log as unknown as { metadata?: { currency?: string; from_currency?: string; to_currency?: string } }).metadata?.currency,
    ) ?? "IDR";
  const quantity = Number(newVal.quantity || oldVal.quantity || 0);
  const pricePerUnit = Number(
    newVal.price_per_unit || oldVal.price_per_unit || 0,
  );
  const grossAmount = Number(
    newVal.gross_amount || oldVal.gross_amount || 0,
  );
  const feeAmount = Number(newVal.fee_amount || oldVal.fee_amount || 0);
  const realizedPnl = Number(
    newVal.realized_pnl || oldVal.realized_pnl || 0,
  );
  const formattedGross = formatCurrency(grossAmount, currency);
  const fmtQty = (q: number) =>
    q.toLocaleString("en-US", { maximumFractionDigits: 4 });

  if (log.action === "INSERT") {
    return {
      moduleName: isId ? "Transaksi ETF" : "ETF Trades",
      title: `${ticker} · ${typeLabel} — ${formattedGross}`,
      summary: isId
        ? `Mencatat ${typeLabel.toLowerCase()} ${fmtQty(quantity)} ${ticker} senilai ${formattedGross}`
        : `Recorded ${typeLabel.toLowerCase()} of ${fmtQty(quantity)} ${ticker} worth ${formattedGross}`,
      changes: [
        { field: isId ? "Kode ETF" : "Ticker", to: ticker },
        { field: isId ? "Tipe" : "Type", to: typeLabel },
        {
          field: isId ? "Jumlah" : "Quantity",
          to: `${fmtQty(quantity)} ${ticker}`,
        },
        ...(pricePerUnit > 0
          ? [
              {
                field: isId ? "Harga per Unit" : "Price / Unit",
                to: formatCurrency(pricePerUnit, currency),
              },
            ]
          : []),
        { field: isId ? "Nominal Kotor" : "Gross Amount", to: formattedGross },
        ...(feeAmount > 0
          ? [
              {
                field: isId ? "Biaya" : "Fee",
                to: formatCurrency(feeAmount, currency),
              },
            ]
          : []),
        ...(!isBuy && realizedPnl !== 0
          ? [
              {
                field: isId ? "Realized PnL" : "Realized P&L",
                to: `${realizedPnl >= 0 ? "+" : ""}${formatCurrency(realizedPnl, currency)}`,
              },
            ]
          : []),
        ...(newVal.trade_date
          ? [
              {
                field: isId ? "Tanggal" : "Trade Date",
                to: formatInstantDate(ctx, newVal.trade_date),
              },
            ]
          : []),
        ...(newVal.notes
          ? [{ field: isId ? "Catatan" : "Notes", to: newVal.notes }]
          : []),
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }

  if (log.action === "DELETE") {
    return {
      moduleName: isId ? "Transaksi ETF" : "ETF Trades",
      title: `${ticker} · ${typeLabel} — ${formattedGross}`,
      summary: isId
        ? `Menghapus catatan ETF ${ticker} senilai ${formattedGross}`
        : `Deleted ETF trade record of ${ticker} worth ${formattedGross}`,
      changes: [
        { field: isId ? "Kode ETF" : "Ticker", from: ticker },
        {
          field: isId ? "Jumlah" : "Quantity",
          from: `${fmtQty(quantity)} ${ticker}`,
        },
        {
          field: isId ? "Total Dihapus" : "Deleted Amount",
          from: formattedGross,
        },
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  const etfChanges: Array<{ field: string; from?: string; to?: string }> = [];
  if (oldVal.ticker !== newVal.ticker && (oldVal.ticker || newVal.ticker)) {
    etfChanges.push({
      field: isId ? "Kode ETF" : "Ticker",
      from: oldVal.ticker || "-",
      to: newVal.ticker || "-",
    });
  }
  if (oldVal.type !== newVal.type && (oldVal.type || newVal.type)) {
    etfChanges.push({
      field: isId ? "Tipe" : "Type",
      from: oldVal.type === "buy" ? (isId ? "Beli" : "Buy") : isId ? "Jual" : "Sell",
      to: newVal.type === "buy" ? (isId ? "Beli" : "Buy") : isId ? "Jual" : "Sell",
    });
  }
  if (oldVal.quantity !== newVal.quantity) {
    etfChanges.push({
      field: isId ? "Jumlah" : "Quantity",
      from: `${fmtQty(Number(oldVal.quantity || 0))} ${ticker}`,
      to: `${fmtQty(Number(newVal.quantity || 0))} ${ticker}`,
    });
  }
  if (oldVal.price_per_unit !== newVal.price_per_unit) {
    etfChanges.push({
      field: isId ? "Harga per Unit" : "Price / Unit",
      from: formatCurrency(Number(oldVal.price_per_unit || 0), currency),
      to: formatCurrency(Number(newVal.price_per_unit || 0), currency),
    });
  }
  if (oldVal.gross_amount !== newVal.gross_amount) {
    etfChanges.push({
      field: isId ? "Nominal Kotor" : "Gross Amount",
      from: formatCurrency(Number(oldVal.gross_amount || 0), currency),
      to: formatCurrency(Number(newVal.gross_amount || 0), currency),
    });
  }
  if (oldVal.fee_amount !== newVal.fee_amount) {
    etfChanges.push({
      field: isId ? "Biaya" : "Fee",
      from: formatCurrency(Number(oldVal.fee_amount || 0), currency),
      to: formatCurrency(Number(newVal.fee_amount || 0), currency),
    });
  }
  if (oldVal.realized_pnl !== newVal.realized_pnl) {
    etfChanges.push({
      field: isId ? "Realized PnL" : "Realized P&L",
      from: formatCurrency(Number(oldVal.realized_pnl || 0), currency),
      to: formatCurrency(Number(newVal.realized_pnl || 0), currency),
    });
  }
  if (oldVal.notes !== newVal.notes) {
    etfChanges.push({
      field: isId ? "Catatan" : "Notes",
      from: oldVal.notes || (isId ? "(Kosong)" : "(Empty)"),
      to: newVal.notes || (isId ? "(Kosong)" : "(Empty)"),
    });
  }
  return {
    moduleName: isId ? "Transaksi ETF" : "ETF Trades",
    title: `${ticker} · ${typeLabel} — ${formattedGross}`,
    summary: isId
      ? `Memperbarui data transaksi ETF ${ticker}`
      : `Updated ETF trade details for ${ticker}`,
    changes: etfChanges,
    badgeType: "update",
    badgeLabel: isId ? "Diubah" : "Updated",
  };
}


// ==========================================
// 0c2. ETF HOLDINGS (mirror of stock holdings)
// ==========================================
export function handleEtfHoldings(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "etf_holdings") return null;
  const { log, isId, oldVal, newVal } = ctx;
  const ticker = (
    asStr(newVal.ticker) || asStr(oldVal.ticker) || "ETF"
  ).toUpperCase();
  const cur =
    resolveAuditCurrency(newVal.currency, oldVal.currency) ?? "IDR";
  const fmtQty = (q: number) =>
    q.toLocaleString("en-US", { maximumFractionDigits: 4 });
  const qty = Number(newVal.quantity || oldVal.quantity || 0);
  const totalCost = formatCurrency(
    Number(newVal.total_cost || oldVal.total_cost || 0),
    cur,
  );
  const avgPrice = formatCurrency(
    Number(newVal.avg_buy_price || oldVal.avg_buy_price || 0),
    cur,
  );

  if (log.action === "INSERT") {
    return {
      moduleName: isId ? "Portofolio ETF" : "ETF Portfolio",
      title: `${ticker} (${fmtQty(qty)} ${ticker})`,
      summary: isId
        ? `Membuka posisi kepemilikan baru ETF ${ticker} (${fmtQty(qty)} unit)`
        : `Opened new ETF holding position for ${ticker} (${fmtQty(qty)} units)`,
      changes: [
        { field: isId ? "Kode ETF" : "Ticker", to: ticker },
        {
          field: isId ? "Jumlah" : "Quantity",
          to: `${fmtQty(qty)} ${ticker}`,
        },
        { field: isId ? "Total Modal" : "Total Cost", to: totalCost },
        { field: isId ? "Harga Rata-Rata" : "Avg Buy Price", to: avgPrice },
        ...(asStr(newVal.broker_name)
          ? [
              {
                field: isId ? "Broker" : "Broker",
                to: asStr(newVal.broker_name),
              },
            ]
          : []),
        ...(asStr(newVal.notes)
          ? [{ field: isId ? "Catatan" : "Notes", to: asStr(newVal.notes) }]
          : []),
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }

  if (log.action === "DELETE") {
    return {
      moduleName: isId ? "Portofolio ETF" : "ETF Portfolio",
      title: `${ticker} (${isId ? "Posisi Ditutup" : "Position Closed"})`,
      summary: isId
        ? `Menutup / menghapus kepemilikan ETF ${ticker}`
        : `Closed / removed ETF holding for ${ticker}`,
      changes: [
        { field: isId ? "Kode ETF" : "Ticker", from: ticker },
        {
          field: isId ? "Jumlah" : "Quantity",
          from: `${fmtQty(Number(oldVal.quantity || 0))} ${ticker}`,
        },
        {
          field: isId ? "Modal Sebelumnya" : "Previous Cost",
          from: formatCurrency(Number(oldVal.total_cost || 0), cur),
        },
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  if (log.action === "UPDATE") {
    const changes: Array<{ field: string; from?: string; to?: string }> = [];
    if (asStr(oldVal.ticker) !== asStr(newVal.ticker) && (oldVal.ticker || newVal.ticker)) {
      changes.push({
        field: isId ? "Kode ETF" : "Ticker",
        from: asStr(oldVal.ticker).toUpperCase() || "-",
        to: asStr(newVal.ticker).toUpperCase() || "-",
      });
    }
    if (Number(oldVal.quantity || 0) !== Number(newVal.quantity || 0)) {
      changes.push({
        field: isId ? "Jumlah" : "Quantity",
        from: `${fmtQty(Number(oldVal.quantity || 0))} ${ticker}`,
        to: `${fmtQty(Number(newVal.quantity || 0))} ${ticker}`,
      });
    }
    if (Number(oldVal.total_cost || 0) !== Number(newVal.total_cost || 0)) {
      changes.push({
        field: isId ? "Total Modal" : "Total Cost",
        from: formatCurrency(Number(oldVal.total_cost || 0), cur),
        to: totalCost,
      });
    }
    if (Number(oldVal.avg_buy_price || 0) !== Number(newVal.avg_buy_price || 0)) {
      changes.push({
        field: isId ? "Harga Rata-Rata" : "Avg Buy Price",
        from: formatCurrency(Number(oldVal.avg_buy_price || 0), cur),
        to: avgPrice,
      });
    }
    if (oldVal.currency !== newVal.currency && (oldVal.currency || newVal.currency)) {
      changes.push({
        field: isId ? "Mata Uang" : "Currency",
        from: asStr(oldVal.currency) || "-",
        to: asStr(newVal.currency) || "-",
      });
    }
    if (asStr(oldVal.broker_name) !== asStr(newVal.broker_name) && (oldVal.broker_name || newVal.broker_name)) {
      changes.push({
        field: isId ? "Broker" : "Broker",
        from: asStr(oldVal.broker_name) || "-",
        to: asStr(newVal.broker_name) || "-",
      });
    }
    if (asStr(oldVal.notes) !== asStr(newVal.notes) && (oldVal.notes || newVal.notes)) {
      changes.push({
        field: isId ? "Catatan" : "Notes",
        from: asStr(oldVal.notes) || (isId ? "(Kosong)" : "(Empty)"),
        to: asStr(newVal.notes) || (isId ? "(Kosong)" : "(Empty)"),
      });
    }
    return {
      moduleName: isId ? "Portofolio ETF" : "ETF Portfolio",
      title: `${ticker} (${fmtQty(qty)} ${ticker})`,
      summary: isId
        ? `Memperbarui akumulasi jumlah dan modal ETF ${ticker}`
        : `Updated accumulated quantity and cost for ${ticker}`,
      changes,
      badgeType: "update",
      badgeLabel: isId ? "Diubah" : "Updated",
    };
  }
  return null;
}


// ==========================================
// 1. TRANSFERS
// ==========================================
export function handleTransfers(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "transfers") return null;
  const { log, isId, oldVal, newVal } = ctx;
  const fromCur =
    resolveAuditCurrency(
      newVal.from_currency,
      oldVal.from_currency,
      (log as unknown as { metadata?: { currency?: string; from_currency?: string; to_currency?: string } }).metadata?.from_currency,
      (log as unknown as { metadata?: { currency?: string; from_currency?: string; to_currency?: string } }).metadata?.currency,
    );
  const toCur =
    resolveAuditCurrency(
      newVal.to_currency,
      oldVal.to_currency,
      (log as unknown as { metadata?: { currency?: string; from_currency?: string; to_currency?: string } }).metadata?.to_currency,
      fromCur,
    );
  const amt = newVal.amount || oldVal.amount || 0;
  const formattedAmt = formatAuditMoney(Number(amt), fromCur);
  const rate = newVal.exchange_rate_used || oldVal.exchange_rate_used;
  const fromCurLabel = fromCur ?? "?";
  const toCurLabel = toCur ?? fromCur ?? "?";

  if (log.action === "INSERT") {
    const fromName =
      newVal.from_account_name || (isId ? "Akun Asal" : "Source Account");
    const toName =
      newVal.to_account_name ||
      (isId ? "Akun Tujuan" : "Destination Account");
    const isCross = Boolean(fromCur && toCur && fromCur !== toCur);
    const routeLabel = isCross
      ? `${fromName} → ${toName} (${fromCurLabel} → ${toCurLabel})`
      : `${fromName} → ${toName}`;

    return {
      moduleName: isId ? "Transfer" : "Transfer",
      title: `${formattedAmt} - ${fromName} → ${toName}`,
      summary: isId
        ? `Mencatat transfer ${formattedAmt} dari ${fromName} ke ${toName}`
        : `Recorded transfer of ${formattedAmt} from ${fromName} to ${toName}`,
      changes: [
        { field: isId ? "Rute Transfer" : "Transfer Route", to: routeLabel },
        {
          field: isId ? "Nominal Transfer" : "Transfer Amount",
          to: formattedAmt,
        },
        ...(rate && rate !== 1
          ? [
              {
                field: isId ? "Kurs Digunakan" : "Exchange Rate Used",
                to: `1 ${fromCurLabel} = ${rate} ${toCurLabel}`,
              },
            ]
          : []),
        ...(newVal.transfer_date
          ? [
              {
                field: isId ? "Tanggal Transfer" : "Date",
                to: formatInstantDate(ctx, newVal.transfer_date),
              },
            ]
          : []),
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }

  if (log.action === "DELETE") {
    return {
      moduleName: isId ? "Transfer" : "Transfer",
      title: `${formattedAmt}`,
      summary: isId
        ? `Menghapus catatan transfer dana sebesar ${formattedAmt}`
        : `Deleted fund transfer record of ${formattedAmt}`,
      changes: [
        {
          field: isId ? "Nominal Dibatalkan" : "Cancelled Amount",
          from: formattedAmt,
        },
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  // UPDATE transfer — previously fell through to the generic renderer,
  // which prints raw DB field names, unformatted amounts, and hides the
  // account changes entirely. Only changed fields, formatted like INSERT.
  if (log.action === "UPDATE") {
    const transferChanges: Array<{ field: string; from?: string; to?: string }> =
      [];
    if (
      oldVal.amount !== newVal.amount &&
      (oldVal.amount !== undefined || newVal.amount !== undefined)
    ) {
      transferChanges.push({
        field: isId ? "Nominal Transfer" : "Transfer Amount",
        from: formatAuditMoney(Number(oldVal.amount || 0), fromCur),
        to: formatAuditMoney(Number(newVal.amount || 0), fromCur),
      });
    }
    if (oldVal.fee_amount !== newVal.fee_amount) {
      const feeCur = resolveAuditCurrency(
        newVal.fee_currency,
        fromCur,
      );
      transferChanges.push({
        field: isId ? "Biaya" : "Fee",
        from: formatAuditMoney(Number(oldVal.fee_amount || 0), feeCur),
        to: formatAuditMoney(Number(newVal.fee_amount || 0), feeCur),
      });
    }
    if (oldVal.fee_mode !== newVal.fee_mode && (oldVal.fee_mode || newVal.fee_mode)) {
      const feeModeLabel = (v?: string) =>
        v === "deducted_from_amount"
          ? isId ? "Dipotong dari nominal" : "Deducted from amount"
          : isId ? "Ditambahkan ke sumber" : "Added to source";
      transferChanges.push({
        field: isId ? "Mode Biaya" : "Fee Mode",
        from: feeModeLabel(oldVal.fee_mode),
        to: feeModeLabel(newVal.fee_mode),
      });
    }
    if (oldVal.net_amount !== newVal.net_amount) {
      transferChanges.push({
        field: isId ? "Nominal Diterima" : "Received Amount",
        from: formatAuditMoney(Number(oldVal.net_amount || 0), toCur),
        to: formatAuditMoney(Number(newVal.net_amount || 0), toCur),
      });
    }
    if (
      (oldVal.from_currency !== newVal.from_currency ||
        oldVal.to_currency !== newVal.to_currency) &&
      (oldVal.from_currency || newVal.from_currency)
    ) {
      transferChanges.push({
        field: isId ? "Mata Uang" : "Currency",
        from: `${oldVal.from_currency || "?"} → ${oldVal.to_currency || oldVal.from_currency || "?"}`,
        to: `${newVal.from_currency || "?"} → ${newVal.to_currency || newVal.from_currency || "?"}`,
      });
    }
    if (
      oldVal.exchange_rate_used !== newVal.exchange_rate_used &&
      (oldVal.exchange_rate_used !== undefined ||
        newVal.exchange_rate_used !== undefined)
    ) {
      transferChanges.push({
        field: isId ? "Kurs Digunakan" : "Exchange Rate Used",
        from: `1 ${fromCurLabel} = ${oldVal.exchange_rate_used ?? 1} ${toCurLabel}`,
        to: `1 ${fromCurLabel} = ${newVal.exchange_rate_used ?? 1} ${toCurLabel}`,
      });
    }
    // audit-logs.ts enriches transfer snapshots with from/to account names;
    // fall back to the short id only when a name could not be resolved.
    const transferAccountLabel = (
      name: unknown,
      id: unknown,
    ): string =>
      asStr(name) ||
      (id ? String(id).slice(0, 8) : "-");
    if (
      oldVal.from_account_id !== newVal.from_account_id &&
      (oldVal.from_account_id || newVal.from_account_id)
    ) {
      transferChanges.push({
        field: isId ? "Akun Asal" : "Source Account",
        from: transferAccountLabel(oldVal.from_account_name, oldVal.from_account_id),
        to: transferAccountLabel(newVal.from_account_name, newVal.from_account_id),
      });
    }
    if (
      oldVal.to_account_id !== newVal.to_account_id &&
      (oldVal.to_account_id || newVal.to_account_id)
    ) {
      transferChanges.push({
        field: isId ? "Akun Tujuan" : "Destination Account",
        from: transferAccountLabel(oldVal.to_account_name, oldVal.to_account_id),
        to: transferAccountLabel(newVal.to_account_name, newVal.to_account_id),
      });
    }
    const normTransferDate = (d?: string) =>
      d ? instantToDateStringInTimeZone(d, ctx.timeZone) : "";
    if (
      normTransferDate(oldVal.transfer_date) !==
        normTransferDate(newVal.transfer_date) &&
      (oldVal.transfer_date || newVal.transfer_date)
    ) {
      transferChanges.push({
        field: isId ? "Tanggal Transfer" : "Date",
        from: oldVal.transfer_date ? formatInstantDate(ctx, oldVal.transfer_date) : "-",
        to: newVal.transfer_date ? formatInstantDate(ctx, newVal.transfer_date) : "-",
      });
    }
    const oldTransferDesc = getCleanTransferDescription(asStr(oldVal.description));
    const newTransferDesc = getCleanTransferDescription(asStr(newVal.description));
    if (oldTransferDesc !== newTransferDesc) {
      transferChanges.push({
        field: isId ? "Keterangan" : "Note",
        from: oldTransferDesc || (isId ? "(Kosong)" : "(Empty)"),
        to: newTransferDesc || (isId ? "(Kosong)" : "(Empty)"),
      });
    }
    return {
      moduleName: isId ? "Transfer" : "Transfer",
      title: `${formatAuditMoney(Number(newVal.amount || oldVal.amount || 0), fromCur)}`,
      summary: isId
        ? `Memperbarui catatan transfer dana`
        : `Updated fund transfer record`,
      changes: transferChanges,
      badgeType: "update",
      badgeLabel: isId ? "Diubah" : "Updated",
    };
  }
  return null;
}


// ==========================================
// 2. DEBTS (Hutang & Piutang)
// ==========================================
export function handleDebts(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "debts") return null;
  const { log, lang, isId, oldVal, newVal } = ctx;
  const cur = resolveAuditCurrency(
    newVal.currency,
    oldVal.currency,
    (log as unknown as { metadata?: { currency?: string; from_currency?: string; to_currency?: string } }).metadata?.currency,
  );
  const debtType = newVal.type || oldVal.type;
  const person =
    newVal.counterparty_name ||
    oldVal.counterparty_name ||
    (isId ? "Pihak Lain" : "Counterparty");
  const isDebt = debtType === "debt" || debtType === "payable";
  const typeText = isDebt
    ? isId
      ? "Hutang"
      : "Debt"
    : isId
      ? "Piutang"
      : "Receivable";
  const initAmt = formatAuditMoney(
    Number(newVal.initial_amount || oldVal.initial_amount || 0),
    cur,
  );

  if (log.action === "INSERT") {
    return {
      moduleName: isId ? "Hutang Piutang" : "Debts & Loans",
      title: `${person} - ${initAmt} (${typeText})`,
      summary: isId
        ? `Mencatat ${typeText.toLowerCase()} ${person} sebesar ${initAmt}`
        : `Created ${typeText.toLowerCase()} with ${person} for ${initAmt}`,
      changes: [
        { field: isId ? "Pihak Terkait" : "Person", to: person },
        { field: isId ? "Nominal Awal" : "Initial Amount", to: initAmt },
        ...(newVal.due_date
          ? [
              {
                field: isId ? "Tenggat Waktu" : "Due Date",
                to: formatDate(newVal.due_date, "d MMM yyyy", lang),
              },
            ]
          : []),
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }

  if (log.action === "DELETE") {
    return {
      moduleName: isId ? "Hutang Piutang" : "Debts & Loans",
      title: `${person} - ${initAmt} (${typeText})`,
      summary: isId
        ? `Menghapus catatan ${typeText.toLowerCase()} ${person} (${initAmt})`
        : `Deleted ${typeText.toLowerCase()} record of ${person} (${initAmt})`,
      changes: [
        { field: isId ? "Pihak Terkait" : "Person", from: person },
        { field: isId ? "Nominal" : "Amount", from: initAmt },
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  // UPDATE debt
  const debtChanges: Array<{ field: string; from?: string; to?: string }> =
    [];
  if (
    oldVal.counterparty_name !== newVal.counterparty_name &&
    (oldVal.counterparty_name || newVal.counterparty_name)
  ) {
    debtChanges.push({
      field: isId ? "Pihak Terkait" : "Person",
      from: oldVal.counterparty_name || "-",
      to: newVal.counterparty_name || "-",
    });
  }
  if (oldVal.status !== newVal.status && (oldVal.status || newVal.status)) {
    debtChanges.push({
      field: isId ? "Status Pelunasan" : "Status",
      from: oldVal.status,
      to: newVal.status,
    });
  }
  if (oldVal.remaining_amount !== newVal.remaining_amount) {
    debtChanges.push({
      field: isId ? "Sisa Tagihan" : "Remaining Balance",
      from: formatAuditMoney(Number(oldVal.remaining_amount || 0), cur),
      to: formatAuditMoney(Number(newVal.remaining_amount || 0), cur),
    });
  }
  if (
    oldVal.due_date !== newVal.due_date &&
    (oldVal.due_date || newVal.due_date)
  ) {
    debtChanges.push({
      field: isId ? "Tenggat Waktu" : "Due Date",
      from: oldVal.due_date
        ? formatDate(oldVal.due_date, "d MMM yyyy", lang)
        : isId
          ? "(Tanpa Tenggat)"
          : "(No Due Date)",
      to: newVal.due_date
        ? formatDate(newVal.due_date, "d MMM yyyy", lang)
        : isId
          ? "(Tanpa Tenggat)"
          : "(No Due Date)",
    });
  }
  if (oldVal.notes !== newVal.notes && (oldVal.notes || newVal.notes)) {
    debtChanges.push({
      field: isId ? "Catatan" : "Notes",
      from: oldVal.notes || (isId ? "(Kosong)" : "(Empty)"),
      to: newVal.notes || (isId ? "(Kosong)" : "(Empty)"),
    });
  }
  if (oldVal.type !== newVal.type && (oldVal.type || newVal.type)) {
    const typeLabelOf = (v?: string) =>
      v === "debt" || v === "payable"
        ? isId ? "Hutang" : "Debt"
        : v
          ? isId ? "Piutang" : "Receivable"
          : "-";
    debtChanges.push({
      field: isId ? "Jenis" : "Type",
      from: typeLabelOf(oldVal.type),
      to: typeLabelOf(newVal.type),
    });
  }
  if (oldVal.currency !== newVal.currency && (oldVal.currency || newVal.currency)) {
    debtChanges.push({
      field: isId ? "Mata Uang" : "Currency",
      from: oldVal.currency || "-",
      to: newVal.currency || "-",
    });
  }
  if (oldVal.initial_amount !== newVal.initial_amount && (oldVal.initial_amount || newVal.initial_amount)) {
    debtChanges.push({
      field: isId ? "Nominal Awal" : "Initial Amount",
      from: formatAuditMoney(Number(oldVal.initial_amount || 0), cur),
      to: formatAuditMoney(Number(newVal.initial_amount || 0), cur),
    });
  }
  if (oldVal.interest_rate_percent !== newVal.interest_rate_percent) {
    debtChanges.push({
      field: isId ? "Bunga per Tahun" : "Annual Interest",
      from: oldVal.interest_rate_percent != null ? `${oldVal.interest_rate_percent}%` : "-",
      to: newVal.interest_rate_percent != null ? `${newVal.interest_rate_percent}%` : "-",
    });
  }
  if (oldVal.upfront_fee_amount !== newVal.upfront_fee_amount) {
    debtChanges.push({
      field: isId ? "Biaya Awal" : "Upfront Fee",
      from: formatAuditMoney(Number(oldVal.upfront_fee_amount || 0), cur),
      to: formatAuditMoney(Number(newVal.upfront_fee_amount || 0), cur),
    });
  }
  if (oldVal.written_off_amount !== newVal.written_off_amount) {
    debtChanges.push({
      field: isId ? "Sudah Dihapuskan" : "Written Off",
      from: formatAuditMoney(Number(oldVal.written_off_amount || 0), cur),
      to: formatAuditMoney(Number(newVal.written_off_amount || 0), cur),
    });
  }
  if (oldVal.planned_payment_amount !== newVal.planned_payment_amount) {
    debtChanges.push({
      field: isId ? "Nominal per Cicilan" : "Planned per Installment",
      from: Number(oldVal.planned_payment_amount || 0) > 0
        ? formatAuditMoney(Number(oldVal.planned_payment_amount), cur)
        : "-",
      to: Number(newVal.planned_payment_amount || 0) > 0
        ? formatAuditMoney(Number(newVal.planned_payment_amount), cur)
        : "-",
    });
  }
  if (oldVal.start_date !== newVal.start_date && (oldVal.start_date || newVal.start_date)) {
    debtChanges.push({
      field: isId ? "Tanggal Mulai" : "Start Date",
      from: oldVal.start_date ? formatDate(oldVal.start_date, "d MMM yyyy", lang) : "-",
      to: newVal.start_date ? formatDate(newVal.start_date, "d MMM yyyy", lang) : "-",
    });
  }
  const scheduleLabelOf = (v: Record<string, unknown>) => {
    const parts = [asStr(v.schedule_frequency), asStr(v.schedule_interval_count), asStr(v.schedule_interval_unit)]
      .filter(Boolean);
    return parts.length > 0 ? parts.join(" ") : "-";
  };
  if (
    oldVal.schedule_frequency !== newVal.schedule_frequency ||
    oldVal.schedule_interval_count !== newVal.schedule_interval_count ||
    oldVal.schedule_interval_unit !== newVal.schedule_interval_unit
  ) {
    debtChanges.push({
      field: isId ? "Jadwal Cicilan" : "Schedule",
      from: scheduleLabelOf(oldVal),
      to: scheduleLabelOf(newVal),
    });
  }

  return {
    moduleName: isId ? "Hutang Piutang" : "Debts & Loans",
    title: `${person} - ${typeText}`,
    summary: isId
      ? `Memperbarui status / rincian ${typeText.toLowerCase()} ${person}`
      : `Updated ${typeText.toLowerCase()} details with ${person}`,
    changes: debtChanges,
    badgeType: "update",
    badgeLabel: isId ? "Diubah" : "Updated",
  };
}


// ==========================================
// 3. DEBT PAYMENTS (Pembayaran Cicilan)
// ==========================================
export function handleDebtPayments(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "debt_payments") return null;
  const { log, lang, isId, oldVal, newVal } = ctx;
  const cur = resolveAuditCurrency(
    newVal.currency,
    oldVal.currency,
    (log as unknown as { metadata?: { currency?: string; from_currency?: string; to_currency?: string } }).metadata?.currency,
  );
  const amt = formatAuditMoney(
    Number(newVal.amount || oldVal.amount || 0),
    cur,
  );

  if (log.action === "INSERT") {
    return {
      moduleName: isId ? "Cicilan" : "Payments",
      title: `${amt}`,
      summary: isId
        ? `Mencatat pembayaran cicilan sebesar ${amt}`
        : `Recorded installment payment of ${amt}`,
      changes: [
        { field: isId ? "Nominal Pembayaran" : "Payment Amount", to: amt },
        ...(newVal.payment_date
          ? [
              {
                field: isId ? "Tanggal Bayar" : "Payment Date",
                to: formatDate(newVal.payment_date, "d MMM yyyy", lang),
              },
            ]
          : []),
        ...(newVal.notes
          ? [{ field: isId ? "Catatan" : "Notes", to: newVal.notes }]
          : []),
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }

  if (log.action === "DELETE") {
    return {
      moduleName: isId ? "Cicilan" : "Payments",
      title: `${amt}`,
      summary: isId
        ? `Menghapus riwayat pembayaran cicilan sebesar ${amt}`
        : `Deleted installment payment record of ${amt}`,
      changes: [
        { field: isId ? "Nominal Dihapus" : "Deleted Amount", from: amt },
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  if (log.action === "UPDATE") {
    const paymentChanges: Array<{ field: string; from?: string; to?: string }> =
      [];
    if (oldVal.amount !== newVal.amount) {
      paymentChanges.push({
        field: isId ? "Nominal Pembayaran" : "Payment Amount",
        from: formatAuditMoney(Number(oldVal.amount || 0), cur),
        to: formatAuditMoney(Number(newVal.amount || 0), cur),
      });
    }
    if (oldVal.payment_date !== newVal.payment_date && (oldVal.payment_date || newVal.payment_date)) {
      paymentChanges.push({
        field: isId ? "Tanggal Bayar" : "Payment Date",
        from: oldVal.payment_date ? formatDate(oldVal.payment_date, "d MMM yyyy", lang) : "-",
        to: newVal.payment_date ? formatDate(newVal.payment_date, "d MMM yyyy", lang) : "-",
      });
    }
    if (oldVal.notes !== newVal.notes) {
      paymentChanges.push({
        field: isId ? "Catatan" : "Notes",
        from: oldVal.notes || (isId ? "(Kosong)" : "(Empty)"),
        to: newVal.notes || (isId ? "(Kosong)" : "(Empty)"),
      });
    }
    return {
      moduleName: isId ? "Cicilan" : "Payments",
      title: `${formatAuditMoney(Number(newVal.amount || oldVal.amount || 0), cur)}`,
      summary: isId
        ? `Memperbarui catatan pembayaran cicilan`
        : `Updated installment payment record`,
      changes: paymentChanges,
      badgeType: "update",
      badgeLabel: isId ? "Diubah" : "Updated",
    };
  }
  return null;
}


// ==========================================
// 4. ACCOUNTS (Rekening / Dompet)
// ==========================================
export function handleAccounts(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "accounts") return null;
  const { log, isId, oldVal, newVal } = ctx;
  const accName = newVal.name || oldVal.name || (isId ? "Akun" : "Account");
  const cur = resolveAuditCurrency(
    newVal.currency,
    oldVal.currency,
    (log as unknown as { metadata?: { currency?: string; from_currency?: string; to_currency?: string } }).metadata?.currency,
  );
  const curLabel = cur ?? "?";
  const accType = newVal.type || oldVal.type || "bank";

  if (log.action === "INSERT") {
    const initBal = formatAuditMoney(Number(newVal.initial_balance || 0), cur);
    return {
      moduleName: isId ? "Rekening" : "Accounts",
      title: `${accName} (${curLabel})`,
      summary: isId
        ? `Membuat akun baru "${accName}" (${curLabel}) dengan saldo awal ${initBal}`
        : `Created account "${accName}" (${curLabel}) with starting balance of ${initBal}`,
      changes: [
        { field: isId ? "Nama Akun" : "Account Name", to: accName },
        { field: isId ? "Tipe" : "Type", to: accType },
        { field: isId ? "Mata Uang" : "Currency", to: curLabel },
        { field: isId ? "Saldo Awal" : "Initial Balance", to: initBal },
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }

  if (log.action === "DELETE") {
    return {
      moduleName: isId ? "Rekening" : "Accounts",
      title: `${accName} (${curLabel})`,
      summary: isId
        ? `Menghapus akun "${accName}" (${curLabel})`
        : `Deleted account "${accName}" (${curLabel})`,
      changes: [
        {
          field: isId ? "Nama Akun Dihapus" : "Deleted Account",
          from: accName,
        },
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  // UPDATE account — only meaningful fields; balance-only updates
  // are skipped at the trigger level, so they don't reach here.
  const accChanges: Array<{ field: string; from?: string; to?: string }> = [];
  if (oldVal.name !== newVal.name && (oldVal.name || newVal.name)) {
    accChanges.push({
      field: isId ? "Nama Akun" : "Account Name",
      from: oldVal.name,
      to: newVal.name,
    });
  }
  if (oldVal.type !== newVal.type && (oldVal.type || newVal.type)) {
    accChanges.push({
      field: isId ? "Tipe Akun" : "Account Type",
      from: oldVal.type,
      to: newVal.type,
    });
  }
  if (oldVal.currency !== newVal.currency && (oldVal.currency || newVal.currency)) {
    accChanges.push({
      field: isId ? "Mata Uang" : "Currency",
      from: oldVal.currency || "-",
      to: newVal.currency || "-",
    });
  }
  if (
    Number(oldVal.initial_balance || 0) !==
      Number(newVal.initial_balance || 0) &&
    (oldVal.initial_balance !== undefined ||
      newVal.initial_balance !== undefined)
  ) {
    accChanges.push({
      field: isId ? "Saldo Awal" : "Initial Balance",
      from: formatAuditMoney(Number(oldVal.initial_balance || 0), cur),
      to: formatAuditMoney(Number(newVal.initial_balance || 0), cur),
    });
  }
  if (oldVal.icon !== newVal.icon && (oldVal.icon || newVal.icon)) {
    accChanges.push({
      field: isId ? "Ikon" : "Icon",
      from: oldVal.icon || "-",
      to: newVal.icon || "-",
    });
  }
  if (oldVal.color !== newVal.color && (oldVal.color || newVal.color)) {
    accChanges.push({
      field: isId ? "Warna" : "Color",
      from: oldVal.color || "-",
      to: newVal.color || "-",
    });
  }
  if (
    Boolean(oldVal.is_active) !== Boolean(newVal.is_active) &&
    (oldVal.is_active !== undefined || newVal.is_active !== undefined)
  ) {
    accChanges.push({
      field: isId ? "Status Aktif" : "Active Status",
      from: oldVal.is_active ? (isId ? "Aktif" : "Active") : isId ? "Nonaktif" : "Inactive",
      to: newVal.is_active ? (isId ? "Aktif" : "Active") : isId ? "Nonaktif" : "Inactive",
    });
  }
  if (
    Number(oldVal.current_balance || 0) !==
      Number(newVal.current_balance || 0) &&
    (oldVal.current_balance !== undefined ||
      newVal.current_balance !== undefined)
  ) {
    accChanges.push({
      field: isId ? "Saldo Saat Ini" : "Current Balance",
      from: formatAuditMoney(Number(oldVal.current_balance || 0), cur),
      to: formatAuditMoney(Number(newVal.current_balance || 0), cur),
    });
  }

  return {
    moduleName: isId ? "Rekening" : "Accounts",
    title: `${accName}`,
    summary: isId
      ? `Memperbarui detail informasi akun "${accName}"`
      : `Updated details for account "${accName}"`,
    changes: accChanges,
    badgeType: "update",
    badgeLabel: isId ? "Diubah" : "Updated",
  };
}


// ==========================================
// 5. BUDGETS (Batas Anggaran)
// ==========================================
export function handleBudgets(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "budgets") return null;
  const { log, lang, isId, oldVal, newVal } = ctx;
  const cur = resolveAuditCurrency(
    newVal.currency,
    oldVal.currency,
    (log as unknown as { metadata?: { currency?: string; from_currency?: string; to_currency?: string } }).metadata?.currency,
  );
  const curLabel = cur ?? "?";
  const amt = formatAuditMoney(
    Number(newVal.amount || oldVal.amount || 0),
    cur,
  );
  const period = newVal.period_start_date || oldVal.period_start_date;

  if (log.action === "INSERT") {
    return {
      moduleName: isId ? "Anggaran" : "Budgets",
      title: `${amt} (${curLabel})`,
      summary: isId
        ? `Menetapkan batas anggaran bulanan sebesar ${amt} (${curLabel})`
        : `Set monthly budget ceiling of ${amt} (${curLabel})`,
      changes: [
        { field: isId ? "Batas Anggaran" : "Budget Limit", to: amt },
        { field: isId ? "Mata Uang" : "Currency", to: curLabel },
        ...(period
          ? [
              {
                field: isId ? "Periode" : "Period",
                to: formatDate(period, "MMMM yyyy", lang),
              },
            ]
          : []),
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }

  if (log.action === "DELETE") {
    return {
      moduleName: isId ? "Anggaran" : "Budgets",
      title: `${amt}`,
      summary: isId
        ? `Menghapus batas anggaran senilai ${amt}`
        : `Removed budget limit of ${amt}`,
      changes: [
        { field: isId ? "Batas Dihapus" : "Removed Limit", from: amt },
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  // UPDATE budget — only fields that actually changed
  const budgetChanges: Array<{ field: string; from?: string; to?: string }> = [];
  if (Number(oldVal.amount || 0) !== Number(newVal.amount || 0)) {
    budgetChanges.push({
      field: isId ? "Batas Anggaran" : "Budget Limit",
      from: formatAuditMoney(
        Number(oldVal.amount || 0),
        oldVal.currency,
        newVal.currency,
        cur,
      ),
      to: formatAuditMoney(
        Number(newVal.amount || 0),
        newVal.currency,
        oldVal.currency,
        cur,
      ),
    });
  }
  if (oldVal.currency !== newVal.currency && (oldVal.currency || newVal.currency)) {
    budgetChanges.push({
      field: isId ? "Mata Uang" : "Currency",
      from: oldVal.currency || "-",
      to: newVal.currency || "-",
    });
  }
  const oldPeriod = oldVal.period_start_date
    ? String(oldVal.period_start_date).substring(0, 10)
    : "";
  const newPeriod = newVal.period_start_date
    ? String(newVal.period_start_date).substring(0, 10)
    : "";
  if (oldPeriod !== newPeriod && (oldVal.period_start_date || newVal.period_start_date)) {
    budgetChanges.push({
      field: isId ? "Periode" : "Period",
      from: oldPeriod ? formatDate(oldPeriod, "MMMM yyyy", lang) : "-",
      to: newPeriod ? formatDate(newPeriod, "MMMM yyyy", lang) : "-",
    });
  }
  if (oldVal.category_id !== newVal.category_id && (oldVal.category_id || newVal.category_id)) {
    budgetChanges.push({
      field: isId ? "Kategori" : "Category",
      from: oldVal.category_id ? String(oldVal.category_id).slice(0, 8) : "-",
      to: newVal.category_id ? String(newVal.category_id).slice(0, 8) : "-",
    });
  }
  const newAmt = formatAuditMoney(
    Number(newVal.amount || 0),
    newVal.currency,
    oldVal.currency,
    cur,
  );
  return {
    moduleName: isId ? "Anggaran" : "Budgets",
    title: `${newAmt}`,
    summary: isId
      ? `Mengubah batas anggaran menjadi ${newAmt}`
      : `Changed budget limit to ${newAmt}`,
    changes: budgetChanges,
    badgeType: "update",
    badgeLabel: isId ? "Diubah" : "Updated",
  };
}


// ==========================================
// 6. CATEGORIES (Kategori)
// ==========================================
export function handleCategories(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "categories") return null;
  const { log, isId, oldVal, newVal } = ctx;
  const catName =
    newVal.name || oldVal.name || (isId ? "Kategori" : "Category");
  const catType = newVal.type || oldVal.type;
  const typeLabel =
    catType === "income"
      ? isId
        ? "Pemasukan"
        : "Income"
      : isId
        ? "Pengeluaran"
        : "Expense";

  if (log.action === "INSERT") {
    return {
      moduleName: isId ? "Kategori" : "Categories",
      title: `${catName} (${typeLabel})`,
      summary: isId
        ? `Menambahkan kategori ${typeLabel.toLowerCase()} "${catName}"`
        : `Added ${typeLabel.toLowerCase()} category "${catName}"`,
      changes: [
        { field: isId ? "Nama Kategori" : "Category Name", to: catName },
        { field: isId ? "Tipe" : "Type", to: typeLabel },
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }

  if (log.action === "DELETE") {
    return {
      moduleName: isId ? "Kategori" : "Categories",
      title: `${catName}`,
      summary: isId
        ? `Menghapus kategori "${catName}"`
        : `Deleted category "${catName}"`,
      changes: [
        {
          field: isId ? "Kategori Dihapus" : "Deleted Category",
          from: catName,
        },
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  const catChanges: Array<{ field: string; from?: string; to?: string }> = [];
  if (oldVal.name !== newVal.name && (oldVal.name || newVal.name)) {
    catChanges.push({
      field: isId ? "Nama Kategori" : "Category Name",
      from: oldVal.name || "-",
      to: newVal.name || "-",
    });
  }
  if (oldVal.type !== newVal.type && (oldVal.type || newVal.type)) {
    catChanges.push({
      field: isId ? "Tipe" : "Type",
      from: oldVal.type || "-",
      to: newVal.type || "-",
    });
  }
  if (oldVal.icon !== newVal.icon && (oldVal.icon || newVal.icon)) {
    catChanges.push({
      field: isId ? "Ikon" : "Icon",
      from: oldVal.icon || "-",
      to: newVal.icon || "-",
    });
  }
  if (
    Boolean(oldVal.is_default) !== Boolean(newVal.is_default) &&
    (oldVal.is_default !== undefined || newVal.is_default !== undefined)
  ) {
    catChanges.push({
      field: isId ? "Kategori Default" : "Default Category",
      from: oldVal.is_default ? (isId ? "Ya" : "Yes") : isId ? "Tidak" : "No",
      to: newVal.is_default ? (isId ? "Ya" : "Yes") : isId ? "Tidak" : "No",
    });
  }
  return {
    moduleName: isId ? "Kategori" : "Categories",
    title: `${catName}`,
    summary: isId
      ? `Memperbarui kategori "${catName}"`
      : `Updated category "${catName}"`,
    changes: catChanges,
    badgeType: "update",
    badgeLabel: isId ? "Diubah" : "Updated",
  };
}


// ==========================================
// 7. RECURRING TRANSACTIONS (Transaksi Rutin)
// ==========================================
export function handleRecurringTransactions(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "recurring_transactions") return null;
  const { log, lang, isId, oldVal, newVal } = ctx;
  const name =
    newVal.name ||
    oldVal.name ||
    (isId ? "Transaksi Rutin" : "Recurring Transaction");
  const cur = resolveAuditCurrency(
    newVal.currency,
    oldVal.currency,
    (log as unknown as { metadata?: { currency?: string; from_currency?: string; to_currency?: string } }).metadata?.currency,
  );
  const amt = formatAuditMoney(
    Number(newVal.amount || oldVal.amount || 0),
    cur,
  );
  const freq = newVal.frequency || oldVal.frequency || "monthly";
  const freqLabel =
    freq === "daily"
      ? isId
        ? "Harian"
        : "Daily"
      : freq === "weekly"
        ? isId
          ? "Mingguan"
          : "Weekly"
        : freq === "yearly"
          ? isId
            ? "Tahunan"
            : "Yearly"
          : isId
            ? "Bulanan"
            : "Monthly";

  if (log.action === "INSERT") {
    return {
      moduleName: isId ? "Transaksi Rutin" : "Recurring",
      title: `${name} - ${amt} (${freqLabel})`,
      summary: isId
        ? `Mendaftarkan transaksi rutin "${name}" senilai ${amt} (${freqLabel})`
        : `Created recurring transaction "${name}" for ${amt} (${freqLabel})`,
      changes: [
        { field: isId ? "Nama Transaksi" : "Name", to: name },
        { field: isId ? "Nominal" : "Amount", to: amt },
        { field: isId ? "Frekuensi" : "Frequency", to: freqLabel },
        ...(newVal.next_due_date
          ? [
              {
                field: isId ? "Jatuh Tempo Pertama" : "First Due Date",
                to: formatDate(newVal.next_due_date, "d MMM yyyy", lang),
              },
            ]
          : []),
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }

  if (log.action === "DELETE") {
    return {
      moduleName: isId ? "Transaksi Rutin" : "Recurring",
      title: `${name} - ${amt}`,
      summary: isId
        ? `Menghapus jadwal transaksi rutin "${name}" (${amt})`
        : `Deleted recurring transaction schedule "${name}" (${amt})`,
      changes: [
        { field: isId ? "Nama Transaksi" : "Name", from: name },
        { field: isId ? "Nominal" : "Amount", from: amt },
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  // UPDATE recurring
  const recChanges: Array<{ field: string; from?: string; to?: string }> = [];
  if (oldVal.amount !== newVal.amount && (oldVal.amount || newVal.amount)) {
    recChanges.push({
      field: isId ? "Nominal" : "Amount",
      from: oldVal.amount ? formatAuditMoney(Number(oldVal.amount), cur) : "-",
      to: newVal.amount ? formatAuditMoney(Number(newVal.amount), cur) : "-",
    });
  }
  if (
    oldVal.is_active !== newVal.is_active &&
    (oldVal.is_active !== undefined || newVal.is_active !== undefined)
  ) {
    recChanges.push({
      field: isId ? "Status" : "Status",
      from: oldVal.is_active
        ? isId
          ? "Aktif"
          : "Active"
        : isId
          ? "Dijeda"
          : "Paused",
      to: newVal.is_active
        ? isId
          ? "Aktif"
          : "Active"
        : isId
          ? "Dijeda"
          : "Paused",
    });
  }
  if (
    oldVal.next_due_date !== newVal.next_due_date &&
    (oldVal.next_due_date || newVal.next_due_date)
  ) {
    recChanges.push({
      field: isId ? "Tanggal Jatuh Tempo" : "Next Due Date",
      from: oldVal.next_due_date
        ? formatDate(oldVal.next_due_date, "d MMM yyyy", lang)
        : "-",
      to: newVal.next_due_date
        ? formatDate(newVal.next_due_date, "d MMM yyyy", lang)
        : "-",
    });
  }
  if (oldVal.name !== newVal.name && (oldVal.name || newVal.name)) {
    recChanges.push({
      field: isId ? "Nama Transaksi" : "Name",
      from: oldVal.name || "-",
      to: newVal.name || "-",
    });
  }
  if (
    oldVal.frequency !== newVal.frequency ||
    oldVal.interval_count !== newVal.interval_count
  ) {
    const freqOf = (v: Record<string, unknown>) =>
      `${asStr(v.frequency) || "-"}${v.interval_count != null ? ` \u00d7${asStr(v.interval_count)}` : ""}`;
    recChanges.push({
      field: isId ? "Frekuensi" : "Frequency",
      from: freqOf(oldVal),
      to: freqOf(newVal),
    });
  }
  if (oldVal.end_date !== newVal.end_date) {
    recChanges.push({
      field: isId ? "Tanggal Berakhir" : "End Date",
      from: oldVal.end_date ? formatDate(oldVal.end_date, "d MMM yyyy", lang) : "-",
      to: newVal.end_date ? formatDate(newVal.end_date, "d MMM yyyy", lang) : "-",
    });
  }
  if (oldVal.auto_process !== newVal.auto_process) {
    const autoLabel = (v: unknown) =>
      v ? (isId ? "Otomatis" : "Automatic") : isId ? "Manual" : "Manual";
    recChanges.push({
      field: isId ? "Proses Otomatis" : "Auto Process",
      from: autoLabel(oldVal.auto_process),
      to: autoLabel(newVal.auto_process),
    });
  }
  if (oldVal.anchor_day !== newVal.anchor_day) {
    recChanges.push({
      field: isId ? "Jangkar Tanggal" : "Date Anchor",
      from: oldVal.anchor_day != null ? String(oldVal.anchor_day) : "-",
      to: newVal.anchor_day != null ? String(newVal.anchor_day) : "-",
    });
  }

  return {
    moduleName: isId ? "Transaksi Rutin" : "Recurring",
    title: `${name}`,
    summary: isId
      ? `Memperbarui konfigurasi transaksi rutin "${name}"`
      : `Updated recurring transaction details for "${name}"`,
    changes: recChanges,
    badgeType: "update",
    badgeLabel: isId ? "Diubah" : "Updated",
  };
}


// ==========================================
// 8. SAVINGS GOALS (Target Tabungan)
// ==========================================
export function handleSavingsGoals(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "savings_goals") return null;
  const { log, lang, isId, oldVal, newVal } = ctx;
  const name =
    newVal.name || oldVal.name || (isId ? "Target Tabungan" : "Savings Goal");
  const cur = resolveAuditCurrency(
    newVal.currency,
    oldVal.currency,
    (log as unknown as { metadata?: { currency?: string; from_currency?: string; to_currency?: string } }).metadata?.currency,
  );
  const targetAmt = formatAuditMoney(
    Number(newVal.target_amount || oldVal.target_amount || 0),
    cur,
  );

  if (log.action === "INSERT") {
    return {
      moduleName: isId ? "Tabungan" : "Savings Goals",
      title: `${name} - Target ${targetAmt}`,
      summary: isId
        ? `Membuat target tabungan "${name}" sebesar ${targetAmt}`
        : `Created savings goal "${name}" for ${targetAmt}`,
      changes: [
        { field: isId ? "Nama Target" : "Goal Name", to: name },
        { field: isId ? "Target Dana" : "Target Amount", to: targetAmt },
        ...(newVal.target_date
          ? [
              {
                field: isId ? "Tenggat Waktu" : "Target Date",
                to: formatDate(newVal.target_date, "d MMM yyyy", lang),
              },
            ]
          : []),
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }

  if (log.action === "DELETE") {
    return {
      moduleName: isId ? "Tabungan" : "Savings Goals",
      title: `${name} - ${targetAmt}`,
      summary: isId
        ? `Menghapus target tabungan "${name}" (${targetAmt})`
        : `Deleted savings goal "${name}" (${targetAmt})`,
      changes: [
        { field: isId ? "Nama Target" : "Goal Name", from: name },
        { field: isId ? "Target Dana" : "Target Amount", from: targetAmt },
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  // UPDATE goal
  const goalChanges: Array<{ field: string; from?: string; to?: string }> =
    [];
  if (oldVal.name !== newVal.name && (oldVal.name || newVal.name)) {
    goalChanges.push({
      field: isId ? "Nama Target" : "Goal Name",
      from: oldVal.name || "-",
      to: newVal.name || "-",
    });
  }
  if (
    oldVal.target_amount !== newVal.target_amount &&
    (oldVal.target_amount || newVal.target_amount)
  ) {
    goalChanges.push({
      field: isId ? "Target Sasaran" : "Target Amount",
      from: oldVal.target_amount
        ? formatAuditMoney(Number(oldVal.target_amount), cur)
        : "-",
      to: newVal.target_amount
        ? formatAuditMoney(Number(newVal.target_amount), cur)
        : "-",
    });
  }
  if (
    oldVal.current_amount !== newVal.current_amount &&
    (oldVal.current_amount !== undefined ||
      newVal.current_amount !== undefined)
  ) {
    goalChanges.push({
      field: isId ? "Terkumpul Saat Ini" : "Current Progress",
      from: oldVal.current_amount
        ? formatAuditMoney(Number(oldVal.current_amount), cur)
        : "-",
      to: newVal.current_amount
        ? formatAuditMoney(Number(newVal.current_amount), cur)
        : "-",
    });
  }
  if (
    oldVal.target_date !== newVal.target_date &&
    (oldVal.target_date || newVal.target_date)
  ) {
    goalChanges.push({
      field: isId ? "Tenggat Target" : "Target Date",
      from: oldVal.target_date
        ? formatDate(oldVal.target_date, "d MMM yyyy", lang)
        : isId
          ? "(Tanpa Tenggat)"
          : "(No Deadline)",
      to: newVal.target_date
        ? formatDate(newVal.target_date, "d MMM yyyy", lang)
        : isId
          ? "(Tanpa Tenggat)"
          : "(No Deadline)",
    });
  }
  if (oldVal.currency !== newVal.currency && (oldVal.currency || newVal.currency)) {
    goalChanges.push({
      field: isId ? "Mata Uang" : "Currency",
      from: oldVal.currency || "-",
      to: newVal.currency || "-",
    });
  }
  const formatChallengeSummary = (cfg: unknown): string => {
    if (!cfg || typeof cfg !== "object") return "-";
    const c = cfg as Record<string, unknown>;
    const freqLabel =
      c.frequency === "weekly"
        ? isId ? "Mingguan" : "Weekly"
        : isId ? "Harian" : "Daily";
    return `${freqLabel} \u00d7 ${asStr(c.periods)} \u00b7 ${formatAuditMoney(Number(c.startAmount || 0), cur)}`;
  };
  if (JSON.stringify(oldVal.challenge_config ?? null) !== JSON.stringify(newVal.challenge_config ?? null)) {
    goalChanges.push({
      field: isId ? "Tantangan" : "Challenge",
      from: formatChallengeSummary(oldVal.challenge_config),
      to: formatChallengeSummary(newVal.challenge_config),
    });
  }
  if (
    oldVal.challenge_start_date !== newVal.challenge_start_date &&
    (oldVal.challenge_start_date || newVal.challenge_start_date)
  ) {
    goalChanges.push({
      field: isId ? "Mulai Tantangan" : "Challenge Start",
      from: oldVal.challenge_start_date
        ? formatDate(oldVal.challenge_start_date, "d MMM yyyy", lang)
        : "-",
      to: newVal.challenge_start_date
        ? formatDate(newVal.challenge_start_date, "d MMM yyyy", lang)
        : "-",
    });
  }
  if (oldVal.status !== newVal.status && (oldVal.status || newVal.status)) {
    const getStatusLabel = (s?: string) =>
      s === "completed"
        ? isId
          ? "Tercapai (100%)"
          : "Completed"
        : s === "paused"
          ? isId
            ? "Dijeda"
            : "Paused"
          : isId
            ? "Berjalan"
            : "In Progress";
    goalChanges.push({
      field: isId ? "Status Target" : "Status",
      from: getStatusLabel(oldVal.status),
      to: getStatusLabel(newVal.status),
    });
  }

  return {
    moduleName: isId ? "Tabungan" : "Savings Goals",
    title: `${name}`,
    summary: isId
      ? `Memperbarui konfigurasi / progres tabungan "${name}"`
      : `Updated progress or configuration for "${name}"`,
    changes: goalChanges,
    badgeType: "update",
    badgeLabel: isId ? "Diubah" : "Updated",
  };
}


// ==========================================
// 9. SAVINGS GOAL DEPOSITS (Setoran Tabungan)
// ==========================================
export function handleSavingsGoalDeposits(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "savings_goal_deposits") return null;
  const { log, lang, isId, oldVal, newVal } = ctx;
  const cur = resolveAuditCurrency(
    newVal.currency,
    oldVal.currency,
    (log as unknown as { metadata?: { currency?: string; from_currency?: string; to_currency?: string } }).metadata?.currency,
  );
  const amt = formatAuditMoney(
    Number(newVal.amount || oldVal.amount || 0),
    cur,
  );
  const isWithdraw = (newVal.type || oldVal.type) === "withdraw";
  const actionLabel = isWithdraw
    ? isId
      ? "Penarikan"
      : "Withdrawal"
    : isId
      ? "Setoran"
      : "Deposit";

  if (log.action === "INSERT") {
    return {
      moduleName: isId ? "Setoran Tabungan" : "Goal Deposits",
      title: `${actionLabel} ${amt}`,
      summary: isId
        ? `Mencatat ${actionLabel.toLowerCase()} tabungan senilai ${amt}`
        : `Logged goal ${actionLabel.toLowerCase()} of ${amt}`,
      changes: [
        { field: isId ? "Jenis Mutasi" : "Type", to: actionLabel },
        { field: isId ? "Nominal" : "Amount", to: amt },
        ...(newVal.deposit_date
          ? [
              {
                field: isId ? "Tanggal" : "Date",
                to: formatDate(newVal.deposit_date, "d MMM yyyy", lang),
              },
            ]
          : []),
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }

  if (log.action === "DELETE") {
    return {
      moduleName: isId ? "Setoran Tabungan" : "Goal Deposits",
      title: `${actionLabel} ${amt}`,
      summary: isId
        ? `Menghapus catatan ${actionLabel.toLowerCase()} tabungan senilai ${amt}`
        : `Deleted ${actionLabel.toLowerCase()} entry of ${amt}`,
      changes: [{ field: isId ? "Nominal" : "Amount", from: amt }],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  if (log.action === "UPDATE") {
    const depositChanges: Array<{ field: string; from?: string; to?: string }> =
      [];
    if (oldVal.type !== newVal.type && (oldVal.type || newVal.type)) {
      const typeLabelOf = (v?: string) =>
        v === "withdraw"
          ? isId ? "Penarikan" : "Withdrawal"
          : isId ? "Setoran" : "Deposit";
      depositChanges.push({
        field: isId ? "Jenis Mutasi" : "Type",
        from: typeLabelOf(oldVal.type),
        to: typeLabelOf(newVal.type),
      });
    }
    if (oldVal.amount !== newVal.amount) {
      depositChanges.push({
        field: isId ? "Nominal" : "Amount",
        from: formatAuditMoney(Number(oldVal.amount || 0), cur),
        to: formatAuditMoney(Number(newVal.amount || 0), cur),
      });
    }
    if (oldVal.deposit_date !== newVal.deposit_date && (oldVal.deposit_date || newVal.deposit_date)) {
      depositChanges.push({
        field: isId ? "Tanggal" : "Date",
        from: oldVal.deposit_date ? formatDate(oldVal.deposit_date, "d MMM yyyy", lang) : "-",
        to: newVal.deposit_date ? formatDate(newVal.deposit_date, "d MMM yyyy", lang) : "-",
      });
    }
    return {
      moduleName: isId ? "Setoran Tabungan" : "Goal Deposits",
      title: `${actionLabel} ${amt}`,
      summary: isId
        ? `Memperbarui catatan mutasi tabungan`
        : `Updated goal deposit record`,
      changes: depositChanges,
      badgeType: "update",
      badgeLabel: isId ? "Diubah" : "Updated",
    };
  }
  return null;
}


// ==========================================
// 9b. TAG RULES / SPENDING NEEDS / PURCHASE DISMISSALS
// ==========================================
export function handleTagRules(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "tag_rules") return null;
  const { log, isId, oldVal, newVal } = ctx;
  const ruleLabel = (v: Record<string, unknown>) =>
    `${asStr(v.field)} ${asStr(v.operator)} "${asStr(v.value)}"`;
  const tagsOf = (v: Record<string, unknown>) =>
    Array.isArray(v.tags) ? v.tags.map((t) => `#${asStr(t)}`).join(", ") : "";
  const name = ruleLabel(newVal.name !== undefined || newVal.value ? newVal : oldVal);
  if (log.action === "INSERT") {
    return {
      moduleName: isId ? "Aturan Tag" : "Tag Rules",
      title: name,
      summary: isId ? `Membuat aturan tag ${name}` : `Created tag rule ${name}`,
      changes: [
        { field: isId ? "Kondisi" : "Condition", to: name },
        ...(tagsOf(newVal) ? [{ field: isId ? "Tag Diterapkan" : "Applied Tags", to: tagsOf(newVal) }] : []),
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }
  if (log.action === "DELETE") {
    return {
      moduleName: isId ? "Aturan Tag" : "Tag Rules",
      title: name,
      summary: isId ? `Menghapus aturan tag ${name}` : `Deleted tag rule ${name}`,
      changes: [
        { field: isId ? "Kondisi" : "Condition", from: name },
        ...(tagsOf(oldVal) ? [{ field: isId ? "Tag Diterapkan" : "Applied Tags", from: tagsOf(oldVal) }] : []),
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }
  const changes: HumanizedAuditLog["changes"] = [];
  if (ruleLabel(oldVal) !== ruleLabel(newVal)) {
    changes.push({ field: isId ? "Kondisi" : "Condition", from: ruleLabel(oldVal), to: ruleLabel(newVal) });
  }
  const oldRuleTags = Array.isArray(oldVal.tags)
    ? oldVal.tags.filter((t): t is string => typeof t === "string")
    : [];
  const newRuleTags = Array.isArray(newVal.tags)
    ? newVal.tags.filter((t): t is string => typeof t === "string")
    : [];
  const ruleTagDiff = diffStringList(oldRuleTags, newRuleTags);
  if (ruleTagDiff.removed.length > 0 || ruleTagDiff.added.length > 0) {
    changes.push({
      field: isId ? "Tag Diterapkan" : "Applied Tags",
      from:
        ruleTagDiff.removed.length > 0
          ? ruleTagDiff.removed.map((t) => `-#${t}`).join(", ")
          : undefined,
      to:
        ruleTagDiff.added.length > 0
          ? ruleTagDiff.added.map((t) => `+#${t}`).join(", ")
          : undefined,
    });
  }
  if (oldVal.is_active !== newVal.is_active) {
    changes.push({
      field: isId ? "Status" : "Status",
      from: oldVal.is_active ? (isId ? "Aktif" : "Active") : isId ? "Nonaktif" : "Inactive",
      to: newVal.is_active ? (isId ? "Aktif" : "Active") : isId ? "Nonaktif" : "Inactive",
    });
  }
  return {
    moduleName: isId ? "Aturan Tag" : "Tag Rules",
    title: name,
    summary: isId ? `Memperbarui aturan tag ${name}` : `Updated tag rule ${name}`,
    changes,
    badgeType: "update",
    badgeLabel: isId ? "Diubah" : "Updated",
  };
}

export function handleSpendingNeeds(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "spending_needs") return null;
  const { log, isId, oldVal, newVal } = ctx;
  const name = asStr(newVal.name) || asStr(oldVal.name) || (isId ? "Kebutuhan" : "Spending Need");
  const joinOf = (v: Record<string, unknown>, key: string) =>
    Array.isArray(v[key]) ? (v[key] as unknown[]).map((x) => asStr(x)).filter(Boolean).join(", ") : "";
  // Member lists hold UUIDs. Names are resolved server-side and injected
  // into the snapshot (category_names / transaction_names — see
  // attachSpendingNeedNames in actions/audit-logs.ts); manual transaction
  // labels also live in the snapshot's own manual_meta. Fall back to a
  // short ID prefix when a name is unavailable (e.g. since-deleted rows).
  const idsOf = (v: Record<string, unknown>, key: string): string[] =>
    Array.isArray(v[key])
      ? (v[key] as unknown[]).filter((x): x is string => typeof x === "string")
      : [];
  const mapOf = (v: Record<string, unknown>, key: string): Record<string, unknown> => {
    const m = v[key];
    return m && typeof m === "object" && !Array.isArray(m)
      ? (m as Record<string, unknown>)
      : {};
  };
  const shortId = (id: string) => `${id.slice(0, 8)}…`;
  const catLabel = (snap: Record<string, unknown>, id: string) =>
    asStr(mapOf(snap, "category_names")[id]) || shortId(id);
  const cleanTxLabel = (raw: string, id: string) => {
    const clean = getCleanDescription(raw);
    if (!clean) return shortId(id);
    return clean.length > 48 ? `${clean.slice(0, 48)}…` : clean;
  };
  const txLabel = (
    snap: Record<string, unknown>,
    id: string,
    metaKey?: string,
  ) => {
    if (metaKey) {
      const meta = mapOf(snap, metaKey)[id];
      if (meta && typeof meta === "object") {
        const desc = asStr((meta as Record<string, unknown>).description);
        if (desc) return cleanTxLabel(desc, id);
      }
    }
    const raw = asStr(mapOf(snap, "transaction_names")[id]);
    return raw ? cleanTxLabel(raw, id) : shortId(id);
  };
  const joinLabels = (
    ids: string[],
    snap: Record<string, unknown>,
    label: (snap: Record<string, unknown>, id: string) => string,
  ) =>
    ids.length > 10
      ? `${ids.slice(0, 10).map((id) => label(snap, id)).join(", ")}… (+${ids.length - 10})`
      : ids.map((id) => label(snap, id)).join(", ");
  if (log.action === "INSERT") {
    const newCategoryIds = idsOf(newVal, "category_ids");
    const newManualIds = idsOf(newVal, "manual_ids");
    const newExcludedIds = idsOf(newVal, "excluded_ids");
    return {
      moduleName: isId ? "Kebutuhan Belanja" : "Spending Needs",
      title: name,
      summary: isId ? `Membuat kelompok kebutuhan "${name}"` : `Created spending need "${name}"`,
      changes: [
        { field: isId ? "Nama" : "Name", to: name },
        ...(joinOf(newVal, "keywords") ? [{ field: isId ? "Kata Kunci" : "Keywords", to: joinOf(newVal, "keywords") }] : []),
        ...(newCategoryIds.length > 0
          ? [{ field: isId ? "Kategori Terkait" : "Linked Categories", to: joinLabels(newCategoryIds, newVal, catLabel) }]
          : []),
        ...(newManualIds.length > 0
          ? [{ field: isId ? "Transaksi Manual" : "Manual Transactions", to: joinLabels(newManualIds, newVal, (s, id) => txLabel(s, id, "manual_meta")) }]
          : []),
        ...(newExcludedIds.length > 0
          ? [{ field: isId ? "Dikecualikan" : "Excluded", to: joinLabels(newExcludedIds, newVal, (s, id) => txLabel(s, id)) }]
          : []),
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }
  if (log.action === "DELETE") {
    const oldCategoryIds = idsOf(oldVal, "category_ids");
    return {
      moduleName: isId ? "Kebutuhan Belanja" : "Spending Needs",
      title: name,
      summary: isId ? `Menghapus kelompok kebutuhan "${name}"` : `Deleted spending need "${name}"`,
      changes: [
        { field: isId ? "Nama" : "Name", from: name },
        ...(oldCategoryIds.length > 0
          ? [{ field: isId ? "Kategori Terkait" : "Linked Categories", from: joinLabels(oldCategoryIds, oldVal, catLabel) }]
          : []),
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }
  const changes: HumanizedAuditLog["changes"] = [];
  if (asStr(oldVal.name) !== asStr(newVal.name)) {
    changes.push({ field: isId ? "Nama" : "Name", from: asStr(oldVal.name) || "-", to: asStr(newVal.name) || "-" });
  }
  const oldKeywords = Array.isArray(oldVal.keywords)
    ? (oldVal.keywords as unknown[]).map((x) => asStr(x)).filter(Boolean)
    : [];
  const newKeywords = Array.isArray(newVal.keywords)
    ? (newVal.keywords as unknown[]).map((x) => asStr(x)).filter(Boolean)
    : [];
  const keywordDiff = diffStringList(oldKeywords, newKeywords);
  if (keywordDiff.removed.length > 0 || keywordDiff.added.length > 0) {
    changes.push({
      field: isId ? "Kata Kunci" : "Keywords",
      from:
        keywordDiff.removed.length > 0
          ? keywordDiff.removed.map((k) => `-${k}`).join(", ")
          : undefined,
      to:
        keywordDiff.added.length > 0
          ? keywordDiff.added.map((k) => `+${k}`).join(", ")
          : undefined,
    });
  }
  // Membership deltas by name (not just counts): swapping one category for
  // another keeps the count identical but must still appear here.
  const pushIdDelta = (
    field: string,
    key: string,
    label: (snap: Record<string, unknown>, id: string) => string,
  ) => {
    const diff = diffStringList(idsOf(oldVal, key), idsOf(newVal, key));
    if (diff.removed.length > 0 || diff.added.length > 0) {
      changes.push({
        field,
        from:
          diff.removed.length > 0
            ? diff.removed.map((id) => `-${label(oldVal, id)}`).join(", ")
            : undefined,
        to:
          diff.added.length > 0
            ? diff.added.map((id) => `+${label(newVal, id)}`).join(", ")
            : undefined,
      });
    }
  };
  pushIdDelta(isId ? "Kategori Terkait" : "Linked Categories", "category_ids", catLabel);
  pushIdDelta(isId ? "Transaksi Manual" : "Manual Transactions", "manual_ids", (s, id) => txLabel(s, id, "manual_meta"));
  pushIdDelta(isId ? "Dikecualikan" : "Excluded", "excluded_ids", (s, id) => txLabel(s, id));
  return {
    moduleName: isId ? "Kebutuhan Belanja" : "Spending Needs",
    title: name,
    summary: isId ? `Memperbarui kelompok kebutuhan "${name}"` : `Updated spending need "${name}"`,
    changes,
    badgeType: "update",
    badgeLabel: isId ? "Diubah" : "Updated",
  };
}

export function handlePurchaseDismissals(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "purchase_interval_dismissals") return null;
  const { log, isId, oldVal, newVal } = ctx;
  const keyword = asStr(newVal.keyword) || asStr(oldVal.keyword) || (isId ? "Kata kunci" : "Keyword");
  const countOf = (v: Record<string, unknown>, key: string) =>
    Array.isArray(v[key]) ? String((v[key] as unknown[]).length) : "-";
  if (log.action === "INSERT") {
    return {
      moduleName: isId ? "Analisis Interval" : "Purchase Analysis",
      title: keyword,
      summary: isId
        ? `Menyembunyikan saran interval untuk "${keyword}"`
        : `Dismissed interval suggestion for "${keyword}"`,
      changes: [
        { field: isId ? "Kata Kunci" : "Keyword", to: keyword },
        { field: isId ? "Transaksi yang Disembunyikan" : "Dismissed Transactions", to: countOf(newVal, "transaction_ids") },
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }
  if (log.action === "DELETE") {
    return {
      moduleName: isId ? "Analisis Interval" : "Purchase Analysis",
      title: keyword,
      summary: isId
        ? `Memunculkan kembali saran interval untuk "${keyword}"`
        : `Restored interval suggestion for "${keyword}"`,
      changes: [{ field: isId ? "Kata Kunci" : "Keyword", from: keyword }],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }
  const changes: HumanizedAuditLog["changes"] = [];
  if (asStr(oldVal.keyword) !== asStr(newVal.keyword)) {
    changes.push({ field: isId ? "Kata Kunci" : "Keyword", from: asStr(oldVal.keyword) || "-", to: asStr(newVal.keyword) || "-" });
  }
  if (countOf(oldVal, "transaction_ids") !== countOf(newVal, "transaction_ids")) {
    changes.push({
      field: isId ? "Transaksi yang Disembunyikan" : "Dismissed Transactions",
      from: countOf(oldVal, "transaction_ids"),
      to: countOf(newVal, "transaction_ids"),
    });
  }
  return {
    moduleName: isId ? "Analisis Interval" : "Purchase Analysis",
    title: keyword,
    summary: isId ? `Memperbarui data interval untuk "${keyword}"` : `Updated interval data for "${keyword}"`,
    changes,
    badgeType: "update",
    badgeLabel: isId ? "Diubah" : "Updated",
  };
}

/**
 * Last-resort renderer for audited tables without a dedicated handler.
 * Never mislabel them as transactions: show the real table name and a
 * plain scalar diff.
 */
export function handleUnknownAuditLog(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  const { log, isId, oldVal, newVal } = ctx;
  const moduleName = ctx.table.replace(/_/g, " ");
  const titleSource =
    asStr(newVal.name) || asStr(oldVal.name) ||
    asStr(newVal.description) || asStr(oldVal.description) ||
    asStr(newVal.keyword) || asStr(oldVal.keyword) ||
    asStr(newVal.value) || asStr(oldVal.value) ||
    asStr(log.record_id).slice(0, 8);
  const skip = new Set(["id", "user_id", "created_at", "updated_at"]);
  const renderVal = (v: unknown): string => {
    if (v == null) return "-";
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      const s = String(v);
      return s.length > 80 ? `${s.slice(0, 80)}…` : s;
    }
    if (Array.isArray(v) && v.every((x) => ["string", "number", "boolean"].includes(typeof x))) {
      return v.map(String).join(", ");
    }
    return "-";
  };
  const changes: HumanizedAuditLog["changes"] = [];
  if (log.action === "UPDATE") {
    const keys = new Set([...Object.keys(oldVal), ...Object.keys(newVal)]);
    for (const key of keys) {
      if (skip.has(key) || key.endsWith("_id")) continue;
      // Primitive arrays: show only the entries that were added/removed,
      // not the whole list re-printed on both sides.
      const oldArr = oldVal[key];
      const newArr = newVal[key];
      const isPrimitiveArray = (v: unknown) =>
        Array.isArray(v) &&
        v.every((x) => ["string", "number", "boolean"].includes(typeof x));
      if (isPrimitiveArray(oldArr) || isPrimitiveArray(newArr)) {
        const listDiff = diffStringList(
          isPrimitiveArray(oldArr) ? (oldArr as unknown[]).map(String) : [],
          isPrimitiveArray(newArr) ? (newArr as unknown[]).map(String) : [],
        );
        if (listDiff.removed.length > 0 || listDiff.added.length > 0) {
          changes.push({
            field: key,
            from:
              listDiff.removed.length > 0
                ? listDiff.removed.map((v) => `-${v}`).join(", ")
                : undefined,
            to:
              listDiff.added.length > 0
                ? listDiff.added.map((v) => `+${v}`).join(", ")
                : undefined,
          });
        }
        continue;
      }
      const from = renderVal(oldVal[key]);
      const to = renderVal(newVal[key]);
      if (from !== to && (from !== "-" || to !== "-")) {
        changes.push({ field: key, from, to });
      }
    }
  } else {
    const source = log.action === "DELETE" ? oldVal : newVal;
    for (const [key, value] of Object.entries(source)) {
      if (skip.has(key) || key.endsWith("_id")) continue;
      const to = renderVal(value);
      if (to !== "-") changes.push({ field: key, from: undefined, to });
    }
  }
  const badgeType =
    log.action === "INSERT" ? "create" : log.action === "DELETE" ? "delete" : "update";
  return {
    moduleName,
    title: titleSource || moduleName,
    summary:
      badgeType === "create"
        ? isId ? `Catatan baru dibuat pada ${moduleName}` : `New record created in ${moduleName}`
        : badgeType === "delete"
          ? isId ? `Catatan dihapus dari ${moduleName}` : `Record deleted from ${moduleName}`
          : isId ? `Catatan diperbarui pada ${moduleName}` : `Record updated in ${moduleName}`,
    changes,
    badgeType,
    badgeLabel:
      badgeType === "create"
        ? isId ? "Dibuat" : "Created"
        : badgeType === "delete"
          ? isId ? "Dihapus" : "Deleted"
          : isId ? "Diubah" : "Updated",
  };
}

// ==========================================
// 9c. SPLIT BILLS (header + contacts)
// Only these two tables carry audit triggers (migration 052): child rows
// are deleted + re-inserted on every save, so per-row child audits would
// flood the log with meaningless INSERT/DELETE pairs.
// ==========================================
export function handleSplitBills(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "split_bills") return null;
  const { log, lang, isId, oldVal, newVal } = ctx;
  const titleOf = (v: Record<string, unknown>) =>
    asStr(v.title) || (isId ? "Split Bill" : "Split Bill");
  const cur = resolveAuditCurrency(newVal.currency, oldVal.currency);
  const statusLabelOf = (v?: string) =>
    v === "balanced"
      ? isId ? "Selesai" : "Done"
      : v
        ? isId ? "Draf" : "Draft"
        : "-";
  const splitModeLabelOf = (v?: string) =>
    v === "equal"
      ? isId ? "Bagi Rata" : "Equal"
      : isId ? "Proporsional" : "Proportional";
  const grandTotal = formatAuditMoney(
    Number(newVal.grand_total_amount || oldVal.grand_total_amount || 0),
    cur,
  );
  const dateOf = (v: unknown) => {
    const s = asStr(v).slice(0, 10);
    return s ? formatDate(s, "d MMM yyyy", lang) : "";
  };

  if (log.action === "INSERT") {
    const subtotal = Number(newVal.subtotal_amount || 0);
    const grand = Number(newVal.grand_total_amount || 0);
    return {
      moduleName: isId ? "Split Bill" : "Split Bill",
      title: titleOf(newVal),
      summary: isId
        ? `Membuat split bill "${titleOf(newVal)}" sebesar ${grandTotal}`
        : `Created split bill "${titleOf(newVal)}" totaling ${grandTotal}`,
      changes: [
        ...(asStr(newVal.title)
          ? [{ field: isId ? "Judul" : "Title", to: asStr(newVal.title) }]
          : []),
        { field: isId ? "Total" : "Total", to: grandTotal },
        ...(subtotal > 0 && subtotal !== grand
          ? [
              {
                field: isId ? "Subtotal" : "Subtotal",
                to: formatAuditMoney(subtotal, cur),
              },
            ]
          : []),
        { field: isId ? "Status" : "Status", to: statusLabelOf(asStr(newVal.status)) },
        ...(asStr(newVal.split_mode) === "equal"
          ? [
              {
                field: isId ? "Mode Bagi" : "Split Mode",
                to: splitModeLabelOf(asStr(newVal.split_mode)),
              },
            ]
          : []),
        ...(dateOf(newVal.bill_date)
          ? [
              {
                field: isId ? "Tanggal" : "Date",
                to: dateOf(newVal.bill_date),
              },
            ]
          : []),
        ...(asStr(newVal.notes)
          ? [{ field: isId ? "Catatan" : "Notes", to: asStr(newVal.notes) }]
          : []),
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }

  if (log.action === "DELETE") {
    return {
      moduleName: isId ? "Split Bill" : "Split Bill",
      title: titleOf(oldVal),
      summary: isId
        ? `Menghapus split bill "${titleOf(oldVal)}" (${formatAuditMoney(Number(oldVal.grand_total_amount || 0), cur)})`
        : `Deleted split bill "${titleOf(oldVal)}" (${formatAuditMoney(Number(oldVal.grand_total_amount || 0), cur)})`,
      changes: [
        { field: isId ? "Judul" : "Title", from: titleOf(oldVal) },
        {
          field: isId ? "Total Dihapus" : "Deleted Total",
          from: formatAuditMoney(
            Number(oldVal.grand_total_amount || 0),
            cur,
          ),
        },
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  // UPDATE split bill header — only fields that actually changed.
  // Link columns (my_participant_id, my_recorded_transaction_id) and the
  // internal manual_draft_key are not shown.
  const changes: Array<{ field: string; from?: string; to?: string }> = [];
  if (asStr(oldVal.title) !== asStr(newVal.title) && (oldVal.title || newVal.title)) {
    changes.push({
      field: isId ? "Judul" : "Title",
      from: asStr(oldVal.title) || "-",
      to: asStr(newVal.title) || "-",
    });
  }
  if (asStr(oldVal.status) !== asStr(newVal.status) && (oldVal.status || newVal.status)) {
    changes.push({
      field: isId ? "Status" : "Status",
      from: statusLabelOf(asStr(oldVal.status)),
      to: statusLabelOf(asStr(newVal.status)),
    });
  }
  if (
    Number(oldVal.grand_total_amount || 0) !==
    Number(newVal.grand_total_amount || 0)
  ) {
    changes.push({
      field: isId ? "Total" : "Total",
      from: formatAuditMoney(Number(oldVal.grand_total_amount || 0), resolveAuditCurrency(oldVal.currency, newVal.currency, cur)),
      to: formatAuditMoney(Number(newVal.grand_total_amount || 0), resolveAuditCurrency(newVal.currency, oldVal.currency, cur)),
    });
  }
  if (
    Number(oldVal.subtotal_amount || 0) !== Number(newVal.subtotal_amount || 0)
  ) {
    changes.push({
      field: isId ? "Subtotal" : "Subtotal",
      from: formatAuditMoney(Number(oldVal.subtotal_amount || 0), resolveAuditCurrency(oldVal.currency, newVal.currency, cur)),
      to: formatAuditMoney(Number(newVal.subtotal_amount || 0), resolveAuditCurrency(newVal.currency, oldVal.currency, cur)),
    });
  }
  if (oldVal.currency !== newVal.currency && (oldVal.currency || newVal.currency)) {
    changes.push({
      field: isId ? "Mata Uang" : "Currency",
      from: asStr(oldVal.currency) || "-",
      to: asStr(newVal.currency) || "-",
    });
  }
  if (
    asStr(oldVal.split_mode) !== asStr(newVal.split_mode) &&
    (oldVal.split_mode || newVal.split_mode)
  ) {
    changes.push({
      field: isId ? "Mode Bagi" : "Split Mode",
      from: splitModeLabelOf(asStr(oldVal.split_mode)),
      to: splitModeLabelOf(asStr(newVal.split_mode)),
    });
  }
  if (dateOf(oldVal.bill_date) !== dateOf(newVal.bill_date) && (oldVal.bill_date || newVal.bill_date)) {
    changes.push({
      field: isId ? "Tanggal" : "Date",
      from: dateOf(oldVal.bill_date) || "-",
      to: dateOf(newVal.bill_date) || "-",
    });
  }
  if (Boolean(oldVal.my_recorded_at) !== Boolean(newVal.my_recorded_at)) {
    const recordedLabel = (v: boolean) =>
      v ? (isId ? "Sudah dicatat" : "Recorded") : isId ? "Belum dicatat" : "Not recorded";
    changes.push({
      field: isId ? "Porsi Saya Tercatat" : "My Portion Recorded",
      from: recordedLabel(Boolean(oldVal.my_recorded_at)),
      to: recordedLabel(Boolean(newVal.my_recorded_at)),
    });
  }
  if (asStr(oldVal.notes) !== asStr(newVal.notes) && (oldVal.notes || newVal.notes)) {
    changes.push({
      field: isId ? "Catatan" : "Notes",
      from: asStr(oldVal.notes) || (isId ? "(Kosong)" : "(Empty)"),
      to: asStr(newVal.notes) || (isId ? "(Kosong)" : "(Empty)"),
    });
  }
  return {
    moduleName: isId ? "Split Bill" : "Split Bill",
    title: titleOf(newVal),
    summary: isId
      ? `Memperbarui split bill "${titleOf(newVal)}"`
      : `Updated split bill "${titleOf(newVal)}"`,
    changes,
    badgeType: "update",
    badgeLabel: isId ? "Diubah" : "Updated",
  };
}

export function handleSplitBillContacts(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "split_bill_contacts") return null;
  const { log, isId, oldVal, newVal } = ctx;
  const contactName =
    asStr(newVal.name) || asStr(oldVal.name) || (isId ? "Kontak" : "Contact");

  if (log.action === "INSERT") {
    return {
      moduleName: isId ? "Kontak Split Bill" : "Split Bill Contacts",
      title: contactName,
      summary: isId
        ? `Menambahkan kontak split bill "${contactName}"`
        : `Added split bill contact "${contactName}"`,
      changes: [
        { field: isId ? "Nama Kontak" : "Contact Name", to: contactName },
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }

  if (log.action === "DELETE") {
    return {
      moduleName: isId ? "Kontak Split Bill" : "Split Bill Contacts",
      title: contactName,
      summary: isId
        ? `Menghapus kontak split bill "${contactName}"`
        : `Deleted split bill contact "${contactName}"`,
      changes: [
        { field: isId ? "Kontak Dihapus" : "Deleted Contact", from: contactName },
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  // UPDATE contact — name only; avatar style/seed changes are internal
  // generation parameters and would read as noise here.
  const changes: Array<{ field: string; from?: string; to?: string }> = [];
  if (asStr(oldVal.name) !== asStr(newVal.name) && (oldVal.name || newVal.name)) {
    changes.push({
      field: isId ? "Nama Kontak" : "Contact Name",
      from: asStr(oldVal.name) || "-",
      to: asStr(newVal.name) || "-",
    });
  }
  return {
    moduleName: isId ? "Kontak Split Bill" : "Split Bill Contacts",
    title: contactName,
    summary: isId
      ? `Memperbarui kontak split bill "${contactName}"`
      : `Updated split bill contact "${contactName}"`,
    changes,
    badgeType: "update",
    badgeLabel: isId ? "Diubah" : "Updated",
  };
}


// ==========================================
// 9d. POCKY AI (chat conversations + long-term memories)
// Audited by triggers in migration 066. Messages and usage are
// intentionally not audited (cascade rows / telemetry).
// ==========================================
export function handlePockyConversations(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "pocky_conversations") return null;
  const { log, isId, oldVal, newVal } = ctx;
  const moduleName = isId ? "Obrolan Pocky" : "Pocky Chat";
  const titleOf = (v: Record<string, unknown>) =>
    asStr(v.title) || (isId ? "(Tanpa Judul)" : "(Untitled)");
  const statusLabel = (archivedAt: unknown) =>
    archivedAt
      ? isId
        ? "Diarsipkan"
        : "Archived"
      : isId
        ? "Aktif"
        : "Active";
  const title = titleOf(log.action === "DELETE" ? oldVal : newVal);

  if (log.action === "INSERT") {
    return {
      moduleName,
      title,
      summary: isId
        ? `Memulai percakapan baru dengan Pocky: "${title}"`
        : `Started a new Pocky conversation: "${title}"`,
      changes: [
        { field: isId ? "Judul" : "Title", to: title },
        ...(newVal.archived_at
          ? [
              {
                field: isId ? "Status" : "Status",
                to: statusLabel(newVal.archived_at),
              },
            ]
          : []),
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }

  if (log.action === "DELETE") {
    return {
      moduleName,
      title,
      summary: isId
        ? `Menghapus percakapan Pocky "${title}"`
        : `Deleted Pocky conversation "${title}"`,
      changes: [
        { field: isId ? "Judul" : "Title", from: title },
        ...(oldVal.archived_at
          ? [
              {
                field: isId ? "Status" : "Status",
                from: statusLabel(oldVal.archived_at),
              },
            ]
          : []),
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  // UPDATE conversation: title renames and archive/unarchive only.
  // updated_at moves on every message and would read as noise here.
  const changes: HumanizedAuditLog["changes"] = [];
  if (asStr(oldVal.title) !== asStr(newVal.title)) {
    changes.push({
      field: isId ? "Judul" : "Title",
      from: titleOf(oldVal),
      to: titleOf(newVal),
    });
  }
  if (Boolean(oldVal.archived_at) !== Boolean(newVal.archived_at)) {
    changes.push({
      field: isId ? "Status" : "Status",
      from: statusLabel(oldVal.archived_at),
      to: statusLabel(newVal.archived_at),
    });
  }
  return {
    moduleName,
    title,
    summary: isId
      ? `Memperbarui percakapan Pocky "${title}"`
      : `Updated Pocky conversation "${title}"`,
    changes,
    badgeType: "update",
    badgeLabel: isId ? "Diubah" : "Updated",
  };
}

export function handlePockyMemories(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "pocky_memories") return null;
  const { log, isId, oldVal, newVal } = ctx;
  const moduleName = isId ? "Memori Pocky" : "Pocky Memory";
  const emptyLabel = isId ? "(Kosong)" : "(Empty)";
  const keyOf = (v: Record<string, unknown>) =>
    asStr(v.key) || (isId ? "(Tanpa Kunci)" : "(No Key)");
  const sourceLabel = (v: unknown) => {
    const source = asStr(v);
    if (!source) return "-";
    if (source === "chat") return isId ? "Obrolan" : "Chat";
    if (source === "manual") return "Manual";
    return source;
  };
  const source = log.action === "DELETE" ? oldVal : newVal;
  const key = keyOf(source);
  const value = asStr(source.value);
  const title = value ? `${key}: ${value}` : key;

  if (log.action === "INSERT") {
    return {
      moduleName,
      title,
      summary: isId
        ? `Menyimpan memori baru "${key}" untuk Pocky`
        : `Saved a new Pocky memory "${key}"`,
      changes: [
        { field: isId ? "Kunci" : "Key", to: key },
        { field: isId ? "Nilai" : "Value", to: value || emptyLabel },
        ...(asStr(newVal.source)
          ? [
              {
                field: isId ? "Sumber" : "Source",
                to: sourceLabel(newVal.source),
              },
            ]
          : []),
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }

  if (log.action === "DELETE") {
    return {
      moduleName,
      title,
      summary: isId
        ? `Menghapus memori Pocky "${key}"`
        : `Deleted Pocky memory "${key}"`,
      changes: [
        { field: isId ? "Kunci Dihapus" : "Deleted Key", from: key },
        {
          field: isId ? "Nilai Dihapus" : "Deleted Value",
          from: value || emptyLabel,
        },
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  const changes: HumanizedAuditLog["changes"] = [];
  if (asStr(oldVal.key) !== asStr(newVal.key)) {
    changes.push({
      field: isId ? "Kunci" : "Key",
      from: keyOf(oldVal),
      to: keyOf(newVal),
    });
  }
  if (asStr(oldVal.value) !== asStr(newVal.value)) {
    changes.push({
      field: isId ? "Nilai" : "Value",
      from: asStr(oldVal.value) || emptyLabel,
      to: asStr(newVal.value) || emptyLabel,
    });
  }
  if (asStr(oldVal.source) !== asStr(newVal.source)) {
    changes.push({
      field: isId ? "Sumber" : "Source",
      from: sourceLabel(oldVal.source),
      to: sourceLabel(newVal.source),
    });
  }
  return {
    moduleName,
    title,
    summary: isId
      ? `Memperbarui memori Pocky "${key}"`
      : `Updated Pocky memory "${key}"`,
    changes,
    badgeType: "update",
    badgeLabel: isId ? "Diubah" : "Updated",
  };
}


// ==========================================
// 10. TRANSACTIONS (Default / Existing)
// ==========================================
export function handleGenericTransactions(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "transactions") return null;
  const { log, isId, oldVal, newVal, getTxItems, sameItems } = ctx;
  if (log.action === "INSERT") {
    const txCurrency = resolveAuditCurrency(
      newVal.currency,
      oldVal.currency,
      (log as unknown as { metadata?: { currency?: string; from_currency?: string; to_currency?: string } }).metadata?.currency,
    );
    const amount = newVal.amount
      ? formatAuditMoney(asNum(newVal.amount), txCurrency)
      : "";
    const typeLabel =
      asStr(newVal.type) === "income"
        ? isId
          ? "Pemasukan"
          : "Income"
        : isId
          ? "Pengeluaran"
          : "Expense";
    const cleanDesc = getCleanDescription(asStr(newVal.description));
    const txItems = getTxItems(newVal);
    const rawDesc = asStr(newVal.description);
    const memoTag = findBracketTag(rawDesc, "Memo");
    const txDateFormatted = newVal.transaction_date
      ? formatInstantDate(ctx, newVal.transaction_date)
      : "";
    const newSplits = getTxSplits(newVal);

    return {
      moduleName: isId ? "Transaksi" : "Transactions",
      title: `${cleanDesc || (isId ? "Transaksi Baru" : "Transaction")} - ${amount} (${typeLabel})`,
      summary: txDateFormatted
        ? isId
          ? `Tanggal transaksi: ${txDateFormatted}`
          : `Transaction date: ${txDateFormatted}`
        : isId
          ? "Transaksi baru berhasil dicatat"
          : "New transaction recorded",
      changes: [
        ...(memoTag
          ? [{ field: isId ? "Catatan Memo" : "Memo", to: memoTag.inner.trim() }]
          : []),
        ...(txItems.length > 0
          ? [
              {
                field: isId ? "Rincian Item" : "Items Breakdown",
                to: formatItemsSummary(txItems, txCurrency ?? "???"),
                items: txItems,
                currency: txCurrency,
              },
            ]
          : []),
        ...(newSplits.length > 1
          ? [
              {
                field: isId ? "Pembayaran (Split)" : "Split Payment",
                to: formatTxSplits(newSplits),
              },
            ]
          : []),
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
    };
  }

  if (log.action === "DELETE") {
    const txCurrency = resolveAuditCurrency(
      oldVal.currency,
      newVal.currency,
      (log as unknown as { metadata?: { currency?: string; from_currency?: string; to_currency?: string } }).metadata?.currency,
    );
    const amount = oldVal.amount
      ? formatAuditMoney(asNum(oldVal.amount), txCurrency)
      : "";
    const cleanDesc = getCleanDescription(asStr(oldVal.description));
    const rawDesc = asStr(oldVal.description);
    const txItems = getTxItems(oldVal);
    const memoTag = findBracketTag(rawDesc, "Memo");
    const currency = txCurrency;
    const deletedTags: string[] = buildTransactionTags(
      rawDesc,
      Array.isArray(oldVal.tags)
        ? (oldVal.tags.filter((x): x is string => typeof x === "string") as string[])
        : [],
    );
    const oldSplits = getTxSplits(oldVal);

    return {
      moduleName: isId ? "Transaksi" : "Transactions",
      title: `${cleanDesc || (isId ? "Transaksi" : "Transaction")} - ${amount}`,
      summary: isId
        ? `Menghapus transaksi senilai ${amount}${cleanDesc ? ` (${cleanDesc})` : ""}`
        : `Deleted transaction record of ${amount}${cleanDesc ? ` (${cleanDesc})` : ""}`,
      changes: [
        ...(oldVal.amount != null
          ? [{ field: isId ? "Nominal Dihapus" : "Deleted Amount", from: amount }]
          : []),
        ...(cleanDesc ? [{ field: isId ? "Keterangan" : "Note", from: cleanDesc }] : []),
        ...(oldVal.transaction_date
          ? [
              {
                field: isId ? "Tanggal Transaksi" : "Transaction Date",
                from: formatInstantDate(ctx, oldVal.transaction_date),
              },
            ]
          : []),
        ...(memoTag ? [{ field: isId ? "Catatan Memo" : "Memo", from: memoTag.inner.trim() }] : []),
        ...(deletedTags.length > 0
          ? [{ field: isId ? "Tagar (#tags)" : "Tags", from: deletedTags.map((t) => `#${t}`).join(", ") }]
          : []),
        ...(txItems.length > 0
          ? [
              {
                field: isId ? "Rincian Item" : "Items Breakdown",
                from: formatItemsSummary(txItems, currency ?? "???"),
                items: txItems,
                currency,
              },
            ]
          : []),
        ...(oldSplits.length > 1
          ? [
              {
                field: isId ? "Pembayaran (Split)" : "Split Payment",
                from: formatTxSplits(oldSplits),
              },
            ]
          : []),
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  // UPDATE action - trace only human meaningful fields
  const changes: HumanizedAuditLog["changes"] = [];

  if (
    oldVal.amount !== newVal.amount &&
    (oldVal.amount !== undefined || newVal.amount !== undefined)
  ) {
    const oldTxCurrency = resolveAuditCurrency(
      oldVal.currency,
      newVal.currency,
      (log as unknown as { metadata?: { currency?: string; from_currency?: string; to_currency?: string } }).metadata?.currency,
    );
    const newTxCurrency = resolveAuditCurrency(
      newVal.currency,
      oldVal.currency,
      (log as unknown as { metadata?: { currency?: string; from_currency?: string; to_currency?: string } }).metadata?.currency,
    );
    changes.push({
      field: isId ? "Nominal Transaksi" : "Amount",
      from:
        oldVal.amount != null
          ? formatAuditMoney(asNum(oldVal.amount), oldTxCurrency)
          : "-",
      to:
        newVal.amount != null
          ? formatAuditMoney(asNum(newVal.amount), newTxCurrency)
          : "-",
    });
  }

  const oldCleanDesc = getCleanDescription(asStr(oldVal.description));
  const newCleanDesc = getCleanDescription(asStr(newVal.description));
  if (oldCleanDesc !== newCleanDesc) {
    changes.push({
      field: isId ? "Catatan / Keterangan" : "Description Note",
      from: oldCleanDesc || (isId ? "(Kosong)" : "(Empty)"),
      to: newCleanDesc || (isId ? "(Kosong)" : "(Empty)"),
    });
  }

  // Memo bracket changes were invisible whenever a plain description was
  // also present (getCleanDescription strips [Memo: ...] then). Only add a
  // memo row when there is real clean text — otherwise the description row
  // above already carried the memo via its fallback.
  const oldMemo =
    findBracketTag(asStr(oldVal.description), "Memo")?.inner.trim() ?? "";
  const newMemo =
    findBracketTag(asStr(newVal.description), "Memo")?.inner.trim() ?? "";
  if (
    oldMemo !== newMemo &&
    (stripSystemTags(asStr(oldVal.description)) ||
      stripSystemTags(asStr(newVal.description)))
  ) {
    changes.push({
      field: isId ? "Catatan Memo" : "Memo",
      from: oldMemo || (isId ? "(Kosong)" : "(Empty)"),
      to: newMemo || (isId ? "(Kosong)" : "(Empty)"),
    });
  }

  const oldItems = getTxItems(oldVal);
  const newItems = getTxItems(newVal);
  if (!sameItems(oldItems, newItems)) {
    // Show only the rows that changed: old versions of modified/removed
    // rows on the From side, new versions of modified/added rows on the
    // To side. Untouched rows are hidden instead of re-listing the whole
    // receipt twice when a single item was edited.
    const { from: changedFrom, to: changedTo } = diffTransactionItems(
      oldItems,
      newItems,
    );
    if (changedFrom.length > 0 || changedTo.length > 0) {
      const oldCur = resolveAuditCurrency(oldVal.currency, newVal.currency, (log as unknown as { metadata?: { currency?: string; from_currency?: string; to_currency?: string } }).metadata?.currency);
      const newCur = resolveAuditCurrency(newVal.currency, oldVal.currency, (log as unknown as { metadata?: { currency?: string; from_currency?: string; to_currency?: string } }).metadata?.currency);
      changes.push({
        field: isId ? "Rincian Item" : "Items Breakdown",
        from:
          changedFrom.length > 0
            ? formatItemsSummary(changedFrom, oldCur ?? "???")
            : oldItems.length === 0
              ? (isId ? "(Kosong)" : "(Empty)")
              : undefined,
        to:
          changedTo.length > 0
            ? formatItemsSummary(changedTo, newCur ?? "???")
            : (isId ? "(Dihapus)" : "(Removed)"),
        itemsFrom: changedFrom.length > 0 ? changedFrom : undefined,
        // Empty array (not undefined) for pure removals so the views take
        // the items branch and render the From list + "(Dihapus)" instead
        // of falling back to a plain-text diff.
        items: changedTo,
        currency: newCur,
        currencyFrom: oldCur,
        itemsDiff: true,
      });
    }
  }

  // [Charges: ...] bracket (tax/service/discount rows) — previously not
  // traced on UPDATE at all. Diff per segment so only the charge rows that
  // were added/removed/rebased are shown.
  const oldChargesInner =
    findBracketTag(asStr(oldVal.description), "Charges")?.inner.trim() ?? "";
  const newChargesInner =
    findBracketTag(asStr(newVal.description), "Charges")?.inner.trim() ?? "";
  if (oldChargesInner !== newChargesInner) {
    const splitSegments = (inner: string) =>
      inner.split(";").map((s) => s.trim()).filter(Boolean);
    const chargesDiff = diffStringList(
      splitSegments(oldChargesInner),
      splitSegments(newChargesInner),
    );
    if (chargesDiff.removed.length > 0 || chargesDiff.added.length > 0) {
      changes.push({
        field: isId ? "Biaya Struk" : "Receipt Charges",
        from:
          chargesDiff.removed.length > 0
            ? chargesDiff.removed.map((s) => `-${s}`).join("; ")
            : undefined,
        to:
          chargesDiff.added.length > 0
            ? chargesDiff.added.map((s) => `+${s}`).join("; ")
            : undefined,
      });
    }
  }

  if (oldVal.type !== newVal.type && (oldVal.type || newVal.type)) {
    changes.push({
      field: isId ? "Tipe Transaksi" : "Transaction Type",
      from:
        oldVal.type === "income"
          ? isId
            ? "Pemasukan"
            : "Income"
          : isId
            ? "Pengeluaran"
            : "Expense",
      to:
        newVal.type === "income"
          ? isId
            ? "Pemasukan"
            : "Income"
          : isId
            ? "Pengeluaran"
            : "Expense",
    });
  }

  // Split-payment legs: diff per account. Legacy snapshots carry no
  // `splits` key, so both sides synthesize one leg from the parent and
  // this renders exactly as the old primary-account line below.
  const oldSplits = getTxSplits(oldVal);
  const newSplits = getTxSplits(newVal);
  const splitsDiff = diffTransactionSplits(
    oldSplits.map((s) => ({
      accountId: s.accountId,
      amount: s.amount,
      currency: s.currency,
    })),
    newSplits.map((s) => ({
      accountId: s.accountId,
      amount: s.amount,
      currency: s.currency,
    })),
  );
  const hasSplitsKey = Array.isArray(oldVal.splits) || Array.isArray(newVal.splits);
  const isSingleLeg = oldSplits.length === 1 && newSplits.length === 1;
  const isSingleLegAccountMove =
    isSingleLeg &&
    splitsDiff.length === 2 &&
    splitsDiff.some((e) => e.kind === "removed") &&
    splitsDiff.some((e) => e.kind === "added");
  const isSingleLegSameAccountChange = isSingleLeg && splitsDiff.length > 0 && !isSingleLegAccountMove;

  if (isSingleLegAccountMove) {
    // A 1:1 leg move is a plain account change on a normal (non-split)
    // transaction — render as Account, not "Split Payment".
    const oldLeg = oldSplits[0];
    const newLeg = newSplits[0];
    changes.push({
      field: isId ? "Akun" : "Account",
      from: splitLegLabel(oldLeg),
      to: splitLegLabel(newLeg),
    });
  } else if (splitsDiff.length > 0 && !isSingleLegSameAccountChange) {
    const legById = (legs: TxSplitLeg[]) =>
      new Map(legs.map((l) => [l.accountId, l]));
    const oldLegById = legById(oldSplits);
    const newLegById = legById(newSplits);
    const fromParts: string[] = [];
    const toParts: string[] = [];
    for (const entry of splitsDiff) {
      if (entry.kind === "removed" || entry.kind === "changed") {
        const leg = oldLegById.get(entry.accountId);
        fromParts.push(
          `${leg ? splitLegLabel(leg) : String(entry.accountId).slice(0, 8)}: ${formatAuditMoney(entry.fromAmount, entry.currency ?? leg?.currency)}`,
        );
      }
      if (entry.kind === "added" || entry.kind === "changed") {
        const leg = newLegById.get(entry.accountId);
        toParts.push(
          `${leg ? splitLegLabel(leg) : String(entry.accountId).slice(0, 8)}: ${formatAuditMoney(entry.toAmount, entry.currency ?? leg?.currency)}`,
        );
      }
    }
    changes.push({
      field: isId ? "Pembayaran (Split)" : "Split Payment",
      from: fromParts.length > 0 ? fromParts.join(", ") : undefined,
      to: toParts.length > 0 ? toParts.join(", ") : undefined,
    });
  }
  // Single-leg same-account amount/currency changes are already reported by
  // the dedicated Amount/Currency diffs above, so no extra split row.

  // The generic primary-account line is redundant once legs are diffed
  // (or either snapshot carries legs at all).
  if (
    oldVal.account_id !== newVal.account_id &&
    (oldVal.account_id || newVal.account_id) &&
    splitsDiff.length === 0 &&
    !hasSplitsKey
  ) {
    changes.push({
      field: isId ? "Akun" : "Account",
      from: oldVal.account_id
        ? (asStr(oldVal.account_name) || String(oldVal.account_id).slice(0, 8))
        : (isId ? "(Kosong)" : "(Empty)"),
      to: newVal.account_id
        ? (asStr(newVal.account_name) || String(newVal.account_id).slice(0, 8))
        : (isId ? "(Kosong)" : "(Empty)"),
    });
  }

  if (
    oldVal.category_id !== newVal.category_id &&
    (oldVal.category_id || newVal.category_id)
  ) {
    changes.push({
      field: isId ? "Kategori" : "Category",
      from: oldVal.category_id
        ? (asStr(oldVal.category_name) || String(oldVal.category_id).slice(0, 8))
        : (isId ? "(Kosong)" : "(Empty)"),
      to: newVal.category_id
        ? (asStr(newVal.category_name) || String(newVal.category_id).slice(0, 8))
        : (isId ? "(Kosong)" : "(Empty)"),
    });
  }

  if (
    oldVal.currency !== newVal.currency &&
    (oldVal.currency || newVal.currency)
  ) {
    changes.push({
      field: isId ? "Mata Uang" : "Currency",
      from: oldVal.currency || "-",
      to: newVal.currency || "-",
    });
  }

  const normDate = (d?: string) =>
    d ? instantToDateStringInTimeZone(d, ctx.timeZone) : "";
  if (
    normDate(oldVal.transaction_date) !== normDate(newVal.transaction_date) &&
    (oldVal.transaction_date || newVal.transaction_date)
  ) {
    changes.push({
      field: isId ? "Tanggal Transaksi" : "Transaction Date",
      from: oldVal.transaction_date ? formatInstantDate(ctx, oldVal.transaction_date) : "-",
      to: newVal.transaction_date ? formatInstantDate(ctx, newVal.transaction_date) : "-",
    });
  }

  // Trace tags change in UPDATE — only the tags that were removed/added,
  // not the whole tag list re-printed on both sides.
  const oldTagList = Array.isArray(oldVal.tags)
    ? oldVal.tags.filter((t): t is string => typeof t === "string")
    : [];
  const newTagList = Array.isArray(newVal.tags)
    ? newVal.tags.filter((t): t is string => typeof t === "string")
    : [];
  const tagDiff = diffStringList(oldTagList, newTagList);
  if (tagDiff.removed.length > 0 || tagDiff.added.length > 0) {
    changes.push({
      field: isId ? "Tagar (#tags)" : "Tags",
      from:
        tagDiff.removed.length > 0
          ? tagDiff.removed.map((t) => `-#${t}`).join(", ")
          : undefined,
      to:
        tagDiff.added.length > 0
          ? tagDiff.added.map((t) => `+#${t}`).join(", ")
          : undefined,
    });
  }

  const changedFieldLabels = changes.map((c) => c.field).join(", ");
  const dynamicSummary = changedFieldLabels
    ? isId
      ? `Perubahan pada: ${changedFieldLabels}`
      : `Changes to: ${changedFieldLabels}`
    : isId
      ? "Data transaksi diperbarui"
      : "Transaction data updated";

  return {
    moduleName: isId ? "Transaksi" : "Transactions",
    title: `${newCleanDesc || oldCleanDesc || (isId ? "Transaksi" : "Transaction")}`,
    summary: dynamicSummary,
    changes,
    badgeType: "update",
    badgeLabel: isId ? "Diubah" : "Updated",
  };
}

function assetClassLabel(assetClass: string, isId: boolean): string {
  const labels: Record<string, { id: string; en: string }> = {
    mutual_fund: { id: "Reksa Dana", en: "Mutual Fund" },
    bond: { id: "Obligasi", en: "Bond" },
    deposit: { id: "Deposito", en: "Deposit" },
    gold: { id: "Emas", en: "Gold" },
    other: { id: "Aset Lainnya", en: "Other Asset" },
  };
  return labels[assetClass]?.[isId ? "id" : "en"] ?? assetClass;
}

function moduleNameForAsset(assetClass: string, isId: boolean): string {
  const label = assetClassLabel(assetClass, isId);
  if (!label) return isId ? "Aset Investasi" : "Investment Assets";
  return isId ? `Aset ${label}` : `${label} Assets`;
}

function formatQtyByClass(quantity: number, assetClass: string, isId: boolean): string | null {
  if (!Number.isFinite(quantity) || quantity === 0) return null;
  const q = Math.abs(quantity);
  const sign = quantity < 0 ? "-" : "";
  const loc = isId ? "id-ID" : "en-US";
  if (assetClass === "gold") return `${sign}${q.toLocaleString(loc, { maximumFractionDigits: 4 })} g`;
  if (assetClass === "mutual_fund") return `${sign}${q.toLocaleString(loc, { maximumFractionDigits: 4 })} UP`;
  if (assetClass === "bond") return `${sign}${q.toLocaleString(loc, { maximumFractionDigits: 2 })}`;
  if (assetClass === "deposit" || assetClass === "other") return null;
  return `${sign}${q.toLocaleString(loc, { maximumFractionDigits: 4 })}`;
}

function formatUnitPriceByClass(price: number, assetClass: string, currency: string | undefined, isId: boolean): string | null {
  if (!Number.isFinite(price) || price <= 0) return null;
  const loc = isId ? "id-ID" : "en-US";
  if (assetClass === "bond") return `${price.toLocaleString(loc, { maximumFractionDigits: 4 })}%`;
  if (assetClass === "gold") return `${formatAuditMoney(price, currency)}/g`;
  if (assetClass === "mutual_fund") return `${formatAuditMoney(price, currency)}/UP`;
  if (assetClass === "deposit" || assetClass === "other") return null;
  return formatAuditMoney(price, currency);
}

function formatPercent(value: number | null | undefined, isId: boolean): string | null {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return null;
  return `${Number(value).toLocaleString(isId ? "id-ID" : "en-US", { maximumFractionDigits: 4 })}%`;
}

export function handleInvestmentAssets(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "investment_assets") return null;
  const { log, isId, oldVal, newVal } = ctx;
  const row = log.action === "DELETE" ? oldVal : newVal;
  const name = asStr(row.name || oldVal.name || newVal.name) || (isId ? "Aset Investasi" : "Investment Asset");
  const assetClass = asStr(row.asset_class || oldVal.asset_class || newVal.asset_class);
  const classLabel = assetClassLabel(assetClass, isId);
  const currency = resolveAuditCurrency(newVal.currency, oldVal.currency, (log as { metadata?: { currency?: unknown } }).metadata?.currency);
  const currentValue = Number(row.current_value ?? oldVal.current_value ?? newVal.current_value ?? 0);
  const quantity = Number(row.quantity ?? oldVal.quantity ?? newVal.quantity ?? 0);
  const valueText = formatAuditMoney(currentValue, currency);
  const moduleName = moduleNameForAsset(assetClass, isId);
  const title = `${name}${classLabel ? ` (${classLabel})` : ""}`;

  const contractChanges = (v: Record<string, unknown>): HumanizedAuditLog["changes"] => {
    const out: HumanizedAuditLog["changes"] = [];
    if (assetClass === "bond" || assetClass === "deposit") {
      const principal = Number(v.principal_amount ?? 0);
      if (principal > 0) out.push({ field: isId ? "Pokok" : "Principal", to: formatAuditMoney(principal, currency) });
      const rate = Number(v.interest_rate ?? 0);
      if (rate > 0) out.push({ field: isId ? (assetClass === "bond" ? "Kupon" : "Bunga") : (assetClass === "bond" ? "Coupon" : "Interest"), to: formatPercent(rate, isId) ?? `${rate}%` });
      const tax = Number(v.tax_rate ?? 0);
      if (tax > 0) out.push({ field: isId ? "Pajak" : "Tax", to: formatPercent(tax, isId) ?? `${tax}%` });
      const maturity = asStr(v.maturity_date);
      if (maturity) out.push({ field: isId ? "Jatuh Tempo" : "Maturity", to: formatInstantDate(ctx, maturity) });
      if (assetClass === "deposit" && v.is_aro !== undefined && v.is_aro !== null) {
        out.push({ field: "ARO", to: v.is_aro ? (isId ? "Ya" : "Yes") : (isId ? "Tidak" : "No") });
      }
      const start = asStr(v.start_date);
      if (start) out.push({ field: isId ? "Tanggal Mulai" : "Start Date", to: formatInstantDate(ctx, start) });
    }
    return out;
  };

  if (log.action === "INSERT") {
    const qtyText = formatQtyByClass(quantity, assetClass, isId);
    return {
      moduleName,
      title: `${title} (${valueText})`,
      summary: isId
        ? `Mencatat aset ${name}${classLabel ? ` (${classLabel})` : ""} senilai ${valueText}`
        : `Recorded asset ${name}${classLabel ? ` (${classLabel})` : ""} worth ${valueText}`,
      changes: [
        { field: isId ? "Nama Aset" : "Asset Name", to: name },
        ...(classLabel ? [{ field: isId ? "Kelas Aset" : "Asset Class", to: classLabel }] : []),
        { field: isId ? "Nilai Saat Ini" : "Current Value", to: valueText },
        ...(qtyText ? [{ field: isId ? "Jumlah" : "Quantity", to: qtyText }] : []),
        ...contractChanges(row),
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dicatat" : "Recorded",
    };
  }

  if (log.action === "DELETE") {
    const qtyText = formatQtyByClass(quantity, assetClass, isId);
    return {
      moduleName,
      title: `${title} (${valueText})`,
      summary: isId ? `Menghapus aset ${name}` : `Deleted asset ${name}`,
      changes: [
        { field: isId ? "Nama Aset" : "Asset Name", from: name },
        ...(classLabel ? [{ field: isId ? "Kelas Aset" : "Asset Class", from: classLabel }] : []),
        { field: isId ? "Nilai Saat Ini" : "Current Value", from: valueText },
        ...(qtyText ? [{ field: isId ? "Jumlah" : "Quantity", from: qtyText }] : []),
        ...contractChanges(row).map((c) => ({ ...c, from: c.to, to: undefined })),
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  const changes: HumanizedAuditLog["changes"] = [];
  const pushDiff = (field: string, oldV: unknown, newV: unknown, fmt: (v: unknown) => string) => {
    const a = fmt(oldV);
    const b = fmt(newV);
    if (a === b) return;
    changes.push({ field, from: a || "-", to: b || "-" });
  };
  if (asStr(oldVal.name) !== asStr(newVal.name)) {
    pushDiff(isId ? "Nama Aset" : "Asset Name", oldVal.name, newVal.name, (v) => asStr(v));
  }
  if (asStr(oldVal.status) !== asStr(newVal.status)) {
    pushDiff(isId ? "Status" : "Status", oldVal.status, newVal.status, (v) => asStr(v));
  }
  if (Number(oldVal.current_value ?? 0) !== Number(newVal.current_value ?? 0)) {
    changes.push({
      field: isId ? "Nilai Saat Ini" : "Current Value",
      from: formatAuditMoney(Number(oldVal.current_value ?? 0), resolveAuditCurrency(oldVal.currency, currency)),
      to: formatAuditMoney(Number(newVal.current_value ?? 0), currency),
    });
  }
  if (Number(oldVal.quantity ?? 0) !== Number(newVal.quantity ?? 0)) {
    const fmtQ = (v: unknown) => formatQtyByClass(Number(v ?? 0), assetClass, isId) ?? String(Number(v ?? 0));
    pushDiff(isId ? "Jumlah" : "Quantity", oldVal.quantity ?? 0, newVal.quantity ?? 0, fmtQ);
  }
  const oldAvg = Number(oldVal.avg_unit_cost ?? 0);
  const newAvg = Number(newVal.avg_unit_cost ?? 0);
  if (oldAvg !== newAvg) {
    const fmtP = (v: number) => formatUnitPriceByClass(v, assetClass, currency, isId) ?? formatAuditMoney(v, currency);
    changes.push({ field: isId ? "Harga Rata-Rata" : "Avg Unit Cost", from: fmtP(oldAvg), to: fmtP(newAvg) });
  }
  const oldUnit = Number(oldVal.current_unit_price ?? 0);
  const newUnit = Number(newVal.current_unit_price ?? 0);
  if (oldUnit !== newUnit) {
    const fmtP = (v: number) => formatUnitPriceByClass(v, assetClass, currency, isId) ?? formatAuditMoney(v, currency);
    changes.push({ field: isId ? "Harga Satuan" : "Unit Price", from: fmtP(oldUnit), to: fmtP(newUnit) });
  }
  if (Number(oldVal.principal_amount ?? 0) !== Number(newVal.principal_amount ?? 0)) {
    changes.push({ field: isId ? "Pokok" : "Principal", from: formatAuditMoney(Number(oldVal.principal_amount ?? 0), currency), to: formatAuditMoney(Number(newVal.principal_amount ?? 0), currency) });
  }
  if (Number(oldVal.interest_rate ?? 0) !== Number(newVal.interest_rate ?? 0)) {
    pushDiff(isId ? (assetClass === "bond" ? "Kupon" : "Bunga") : (assetClass === "bond" ? "Coupon" : "Interest"), oldVal.interest_rate ?? 0, newVal.interest_rate ?? 0, (v) => formatPercent(Number(v), isId) ?? String(v ?? 0));
  }
  if (Number(oldVal.tax_rate ?? 0) !== Number(newVal.tax_rate ?? 0)) {
    pushDiff(isId ? "Pajak" : "Tax", oldVal.tax_rate ?? 0, newVal.tax_rate ?? 0, (v) => formatPercent(Number(v), isId) ?? String(v ?? 0));
  }
  if (asStr(oldVal.maturity_date) !== asStr(newVal.maturity_date)) {
    changes.push({ field: isId ? "Jatuh Tempo" : "Maturity", from: oldVal.maturity_date ? formatInstantDate(ctx, oldVal.maturity_date) : "-", to: newVal.maturity_date ? formatInstantDate(ctx, newVal.maturity_date) : "-" });
  }
  if (asStr(oldVal.start_date) !== asStr(newVal.start_date)) {
    changes.push({ field: isId ? "Tanggal Mulai" : "Start Date", from: oldVal.start_date ? formatInstantDate(ctx, oldVal.start_date) : "-", to: newVal.start_date ? formatInstantDate(ctx, newVal.start_date) : "-" });
  }
  if (Boolean(oldVal.is_aro) !== Boolean(newVal.is_aro) && (oldVal.is_aro !== undefined || newVal.is_aro !== undefined)) {
    pushDiff("ARO", oldVal.is_aro, newVal.is_aro, (v) => (v ? (isId ? "Ya" : "Yes") : (isId ? "Tidak" : "No")));
  }
  if (asStr(oldVal.institution) !== asStr(newVal.institution) && (oldVal.institution || newVal.institution)) {
    pushDiff(isId ? "Institusi" : "Institution", oldVal.institution, newVal.institution, (v) => asStr(v));
  }
  if (asStr(oldVal.notes) !== asStr(newVal.notes)) {
    pushDiff(isId ? "Catatan" : "Notes", oldVal.notes, newVal.notes, (v) => asStr(v));
  }

  return {
    moduleName,
    title,
    summary: changes.length > 0
      ? (isId ? `Memperbarui aset ${name}` : `Updated asset ${name}`)
      : (isId ? `Aset ${name} diperbarui` : `Asset ${name} updated`),
    changes,
    badgeType: "update",
    badgeLabel: isId ? "Diubah" : "Updated",
  };
}

export function handleLegacyInvestmentIncomes(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "legacy_investment_incomes") return null;
  const { log, isId, oldVal, newVal } = ctx;
  const symbol = asStr(newVal.symbol || oldVal.symbol || "-").toUpperCase();
  const assetKind = asStr(newVal.asset_kind || oldVal.asset_kind || "");
  const kindLabels: Record<string, { id: string; en: string }> = {
    stock: { id: "Saham", en: "Stock" },
    crypto: { id: "Kripto", en: "Crypto" },
    etf: { id: "ETF", en: "ETF" },
  };
  const kindLabel = kindLabels[assetKind]?.[isId ? "id" : "en"] ?? assetKind;
  const currency = resolveAuditCurrency(newVal.currency, oldVal.currency, (log as { metadata?: { currency?: unknown } }).metadata?.currency) ?? "IDR";
  const amount = Number(newVal.amount ?? oldVal.amount ?? 0);
  const amountText = formatCurrency(amount, currency);
  const feeAmount = Number(newVal.fee_amount ?? oldVal.fee_amount ?? 0);
  const feeText = formatCurrency(feeAmount, currency);
  const moduleName = isId ? "Pendapatan Investasi" : "Investment Income";
  const title = `${symbol}${kindLabel ? ` · ${kindLabel}` : ""} (${amountText})`;

  if (log.action === "INSERT") {
    return {
      moduleName,
      title,
      summary: isId
        ? `Mencatat pendapatan investasi ${symbol} senilai ${amountText}`
        : `Recorded investment income for ${symbol} totaling ${amountText}`,
      changes: [
        { field: isId ? "Aset" : "Asset", to: symbol },
        ...(kindLabel ? [{ field: isId ? "Jenis Aset" : "Asset Kind", to: kindLabel }] : []),
        { field: isId ? "Nominal Bersih" : "Net Amount", to: amountText },
        ...(feeAmount > 0 ? [{ field: isId ? "Biaya" : "Fee", to: feeText }] : []),
      ],
      badgeType: "create",
      badgeLabel: isId ? "Dicatat" : "Recorded",
    };
  }
  if (log.action === "DELETE") {
    return {
      moduleName,
      title,
      summary: isId
        ? `Menghapus pendapatan investasi ${symbol} senilai ${amountText}`
        : `Deleted investment income for ${symbol} totaling ${amountText}`,
      changes: [
        { field: isId ? "Aset" : "Asset", to: symbol },
        { field: isId ? "Nominal Bersih" : "Net Amount", to: amountText },
        ...(feeAmount > 0 ? [{ field: isId ? "Biaya" : "Fee", to: feeText }] : []),
      ],
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  const changes: HumanizedAuditLog["changes"] = [];
  if (Number(oldVal.amount ?? 0) !== Number(newVal.amount ?? 0)) {
    changes.push({
      field: isId ? "Nominal Bersih" : "Net Amount",
      from: formatCurrency(Number(oldVal.amount ?? 0), currency),
      to: amountText,
    });
  }
  if (Number(oldVal.fee_amount ?? 0) !== Number(newVal.fee_amount ?? 0)) {
    changes.push({
      field: isId ? "Biaya" : "Fee",
      from: formatCurrency(Number(oldVal.fee_amount ?? 0), currency),
      to: feeText,
    });
  }
  if (asStr(oldVal.notes) !== asStr(newVal.notes)) {
    changes.push({ field: isId ? "Catatan" : "Notes", from: asStr(oldVal.notes) || "-", to: asStr(newVal.notes) || "-" });
  }
  if (asStr(oldVal.income_date) !== asStr(newVal.income_date)) {
    changes.push({ field: isId ? "Tanggal" : "Date", from: formatInstantDate(ctx, oldVal.income_date), to: formatInstantDate(ctx, newVal.income_date) });
  }
  return {
    moduleName,
    title,
    summary: isId ? `Memperbarui pendapatan investasi ${symbol}` : `Updated investment income for ${symbol}`,
    changes,
    badgeType: "update",
    badgeLabel: isId ? "Diubah" : "Updated",
  };
}

export function handleInvestmentAssetEvents(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "investment_asset_events") return null;
  const { log, isId, oldVal, newVal } = ctx;
  const row = log.action === "DELETE" ? oldVal : newVal;
  const eventType = String(row.event_type || oldVal.event_type || newVal.event_type || "buy");
  const assetClass = asStr(row.asset_class || oldVal.asset_class || newVal.asset_class || row.assetClass || oldVal.assetClass || newVal.assetClass);
  const label = getGeneralizedEventLabel(assetClass || "other", eventType, !isId) || eventType;
  const currency = resolveAuditCurrency(
    newVal.currency,
    oldVal.currency,
    newVal.asset_currency,
    oldVal.asset_currency,
    (log as { metadata?: { currency?: unknown } }).metadata?.currency,
  );
  const gross = Number(row.gross_amount ?? oldVal.gross_amount ?? newVal.gross_amount ?? 0);
  const net = Number(row.net_amount ?? oldVal.net_amount ?? newVal.net_amount ?? 0);
  const unitPrice = Number(row.unit_price ?? oldVal.unit_price ?? newVal.unit_price ?? 0);
  const assetName = asStr(newVal.asset_name || oldVal.asset_name || row.asset_name || "");
  const moduleName = moduleNameForAsset(assetClass, isId);

  const isRevalue = eventType === "revalue";
  const isBuySell = eventType === "buy" || eventType === "sell";
  const showAmount = !(isRevalue && assetClass !== "other"); // non-other revalue: price is the point, not nominal
  const mainAmount = net > 0 ? net : gross;
  const amountText = showAmount ? formatAuditMoney(mainAmount, currency) : (formatUnitPriceByClass(unitPrice, assetClass, currency, isId) ?? formatAuditMoney(mainAmount, currency));

  const makeChanges = (v: Record<string, unknown>, mode: "single" | "from" | "to"): HumanizedAuditLog["changes"] => {
    const out: HumanizedAuditLog["changes"] = [];
    const put = (field: string, value: string | undefined) => {
      if (!value) return;
      if (mode === "from") out.push({ field, from: value });
      else out.push({ field, to: value });
    };
    put(isId ? "Tipe Kejadian" : "Event Type", label);
    if (assetName) put(isId ? "Aset" : "Asset", assetName);
    if (assetClass) put(isId ? "Kelas Aset" : "Asset Class", assetClassLabel(assetClass, isId));

    const g = Number(v.gross_amount ?? 0);
    const n = Number(v.net_amount ?? 0);
    const f = Number(v.fee_amount ?? 0);
    const t = Number(v.tax_amount ?? 0);
    const q = Number(v.quantity_delta ?? 0);
    const p = Number(v.unit_price ?? 0);
    const ev = String(v.event_type || eventType);
    const isRv = ev === "revalue";
    const isBS = ev === "buy" || ev === "sell";

    if (isBS) {
      if (g > 0) put(isId ? "Nilai Bruto" : "Gross Amount", formatAuditMoney(g, currency));
      if (f > 0) put(isId ? "Biaya" : "Fee", formatAuditMoney(f, currency));
      if (t > 0) put(isId ? "Pajak" : "Tax", formatAuditMoney(t, currency));
      if (n > 0) put(isId ? "Nilai Bersih" : "Net Amount", formatAuditMoney(n, currency));
      if (!(g > 0) && !(n > 0) && (f > 0 || t > 0)) {
        put(isId ? "Nominal" : "Amount", formatAuditMoney(0, currency));
      }
    } else if (isRv && assetClass !== "other") {
      const priceText = formatUnitPriceByClass(p, assetClass, currency, isId);
      if (priceText) put(isId ? "Harga Satuan" : "Unit Price", priceText);
      else if (g > 0 || n > 0) put(isId ? "Nominal" : "Amount", formatAuditMoney(n > 0 ? n : g, currency));
    } else {
      const amt = n > 0 ? n : g;
      if (amt > 0 || (!isRv && (g > 0 || n > 0))) put(isId ? "Nominal" : "Amount", formatAuditMoney(amt, currency));
      if (f > 0) put(isId ? "Biaya" : "Fee", formatAuditMoney(f, currency));
      if (t > 0) put(isId ? "Pajak" : "Tax", formatAuditMoney(t, currency));
    }

    const qtyText = formatQtyByClass(q, assetClass, isId);
    if (qtyText) put(isId ? "Perubahan Jumlah" : "Quantity Delta", qtyText);
    const priceText = formatUnitPriceByClass(p, assetClass, currency, isId);
    if (priceText && !(isRv && assetClass !== "other") && !isBS) {
      // for buy/sell we don't show unit price line redundantly unless useful; but plan says "buy/sell tampilkan gross, fee, pajak, net terpisah" and also qty per class
      put(isId ? "Harga Satuan" : "Unit Price", priceText);
    } else if (priceText && isBS) {
      put(isId ? "Harga Satuan" : "Unit Price", priceText);
    }
    const dt = asStr(v.event_date);
    if (dt) put(isId ? "Tanggal" : "Date", formatInstantDate(ctx, dt));
    const notes = asStr(v.notes || "");
    if (notes) put(isId ? "Catatan" : "Notes", notes);
    return out;
  };

  if (log.action === "INSERT") {
    return {
      moduleName,
      title: assetName ? `${assetName} (${label})` : label,
      summary: isId
        ? `${label}${assetName ? ` untuk ${assetName}` : ""} senilai ${amountText}`
        : `${label}${assetName ? ` for ${assetName}` : ""} totaling ${amountText}`,
      changes: makeChanges(row, "to"),
      badgeType: "create",
      badgeLabel: isId ? "Dicatat" : "Recorded",
    };
  }

  if (log.action === "DELETE") {
    return {
      moduleName,
      title: assetName ? `${assetName} (${label})` : label,
      summary: isId
        ? `Menghapus ${label.toLowerCase()}${assetName ? ` untuk ${assetName}` : ""}`
        : `Deleted ${label.toLowerCase()}${assetName ? ` for ${assetName}` : ""}`,
      changes: makeChanges(row, "from"),
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
    };
  }

  // UPDATE: show old -> new diffs for important fields
  const changes: HumanizedAuditLog["changes"] = [];
  changes.push({ field: isId ? "Tipe Kejadian" : "Event Type", to: label });
  if (assetName) changes.push({ field: isId ? "Aset" : "Asset", to: assetName });
  if (assetClass) changes.push({ field: isId ? "Kelas Aset" : "Asset Class", to: assetClassLabel(assetClass, isId) });

  const addMoneyDiff = (field: string, oldN: number, newN: number) => {
    if (oldN === newN) return;
    changes.push({ field, from: formatAuditMoney(oldN, currency), to: formatAuditMoney(newN, currency) });
  };
  const addNumDiff = (field: string, oldRaw: unknown, newRaw: unknown, fmt: (n: number) => string | null) => {
    const o = Number(oldRaw ?? 0);
    const n = Number(newRaw ?? 0);
    if (o === n) return;
    changes.push({ field, from: fmt(o) ?? String(o), to: fmt(n) ?? String(n) });
  };
  const oldGross = Number(oldVal.gross_amount ?? 0);
  const newGross = Number(newVal.gross_amount ?? 0);
  const oldNet = Number(oldVal.net_amount ?? 0);
  const newNet = Number(newVal.net_amount ?? 0);
  const oldFee = Number(oldVal.fee_amount ?? 0);
  const newFee = Number(newVal.fee_amount ?? 0);
  const oldTax = Number(oldVal.tax_amount ?? 0);
  const newTax = Number(newVal.tax_amount ?? 0);
  const oldQty = Number(oldVal.quantity_delta ?? 0);
  const newQty = Number(newVal.quantity_delta ?? 0);
  const oldPrice = Number(oldVal.unit_price ?? 0);
  const newPrice = Number(newVal.unit_price ?? 0);

  if (isBuySell) {
    if (oldGross !== newGross) addMoneyDiff(isId ? "Nilai Bruto" : "Gross Amount", oldGross, newGross);
    if (oldFee !== newFee) addMoneyDiff(isId ? "Biaya" : "Fee", oldFee, newFee);
    if (oldTax !== newTax) addMoneyDiff(isId ? "Pajak" : "Tax", oldTax, newTax);
    if (oldNet !== newNet) addMoneyDiff(isId ? "Nilai Bersih" : "Net Amount", oldNet, newNet);
  } else if (isRevalue && assetClass !== "other") {
    if (oldPrice !== newPrice) {
      changes.push({
        field: isId ? "Harga Satuan" : "Unit Price",
        from: formatUnitPriceByClass(oldPrice, assetClass, currency, isId) ?? formatAuditMoney(oldPrice, currency),
        to: formatUnitPriceByClass(newPrice, assetClass, currency, isId) ?? formatAuditMoney(newPrice, currency),
      });
    }
  } else {
    const oAmt = oldNet > 0 ? oldNet : oldGross;
    const nAmt = newNet > 0 ? newNet : newGross;
    if (oAmt !== nAmt) addMoneyDiff(isId ? "Nominal" : "Amount", oAmt, nAmt);
    if (oldFee !== newFee) addMoneyDiff(isId ? "Biaya" : "Fee", oldFee, newFee);
    if (oldTax !== newTax) addMoneyDiff(isId ? "Pajak" : "Tax", oldTax, newTax);
  }

  if (oldQty !== newQty) {
    addNumDiff(isId ? "Perubahan Jumlah" : "Quantity Delta", oldQty, newQty, (n) => formatQtyByClass(n, assetClass, isId));
  }
  if (oldPrice !== newPrice && !(isRevalue && assetClass !== "other")) {
    changes.push({
      field: isId ? "Harga Satuan" : "Unit Price",
      from: formatUnitPriceByClass(oldPrice, assetClass, currency, isId) ?? (oldPrice > 0 ? formatAuditMoney(oldPrice, currency) : "-"),
      to: formatUnitPriceByClass(newPrice, assetClass, currency, isId) ?? (newPrice > 0 ? formatAuditMoney(newPrice, currency) : "-"),
    });
  }
  if (asStr(oldVal.event_date) !== asStr(newVal.event_date) && (oldVal.event_date || newVal.event_date)) {
    changes.push({
      field: isId ? "Tanggal" : "Date",
      from: oldVal.event_date ? formatInstantDate(ctx, oldVal.event_date) : "-",
      to: newVal.event_date ? formatInstantDate(ctx, newVal.event_date) : "-",
    });
  }
  if (asStr(oldVal.notes) !== asStr(newVal.notes)) {
    changes.push({ field: isId ? "Catatan" : "Notes", from: asStr(oldVal.notes) || "-", to: asStr(newVal.notes) || "-" });
  }

  return {
    moduleName,
    title: assetName ? `${assetName} (${label})` : label,
    summary: isId
      ? `Memperbarui ${label.toLowerCase()}${assetName ? ` untuk ${assetName}` : ""}`
      : `Updated ${label.toLowerCase()}${assetName ? ` for ${assetName}` : ""}`,
    changes,
    badgeType: "update",
    badgeLabel: isId ? "Diubah" : "Updated",
  };
}

/** Entity handlers in the original dispatch order; generic handler last. */
// ==========================================
// 0d. CRYPTO SWAPS
// ==========================================
export function handleCryptoSwaps(
  ctx: AuditHumanizerContext,
): HumanizedAuditLog | null {
  if (ctx.table !== "crypto_swaps") return null;
  const { log, isId, oldVal, newVal } = ctx;
  const src = String(newVal.source_symbol || oldVal.source_symbol || "?").toUpperCase();
  const dst = String(newVal.destination_symbol || oldVal.destination_symbol || "?").toUpperCase();
  const currency = resolveAuditCurrency(
    newVal.quote_currency,
    oldVal.quote_currency,
    newVal.fee_currency,
    oldVal.fee_currency,
    (log as unknown as { metadata?: { currency?: string } }).metadata?.currency,
  );
  const srcQty = Number(newVal.source_quantity || oldVal.source_quantity || 0);
  const dstQty = Number(newVal.destination_quantity || oldVal.destination_quantity || 0);
  const quote = Number(newVal.quote_amount || oldVal.quote_amount || 0);
  const realized = Number(newVal.realized_pnl ?? oldVal.realized_pnl ?? 0);
  const feeKind = String(newVal.fee_asset_kind || oldVal.fee_asset_kind || "none");
  const feeQty = Number(newVal.fee_quantity || oldVal.fee_quantity || 0);
  const feeCash = Number(newVal.fee_cash_amount || oldVal.fee_cash_amount || 0);
  const feeQuote = Number(newVal.fee_quote_amount || oldVal.fee_quote_amount || 0);
  const feeAsset = String(newVal.fee_asset_symbol || oldVal.fee_asset_symbol || (feeKind === "source" ? src : feeKind === "destination" ? dst : ""));
  const pair = `${src} -> ${dst}`;
  const fmtQty = (q: number) => {
    if (q === 0) return "0";
    if (q < 0.0001) return q.toFixed(8);
    if (q < 1) return q.toFixed(6);
    return q.toLocaleString("en-US", { maximumFractionDigits: 6 });
  };
  const feeText =
    feeKind === "cash" && feeCash > 0
      ? formatAuditMoney(feeCash, currency)
      : feeKind !== "none" && feeKind !== "cash" && feeQty > 0
        ? `${fmtQty(feeQty)} ${feeAsset}${feeQuote > 0 ? ` (${formatAuditMoney(feeQuote, currency)})` : ""}`
        : null;

  const changes = [
    { field: isId ? "Pasangan" : "Pair", to: pair },
    { field: isId ? "Sumber" : "Source", to: `${fmtQty(srcQty)} ${src}` },
    { field: isId ? "Tujuan" : "Destination", to: `${fmtQty(dstQty)} ${dst}` },
    { field: isId ? "Nilai quote" : "Quote value", to: formatAuditMoney(quote, currency) },
    ...(feeText ? [{ field: isId ? "Biaya" : "Fee", to: feeText }] : []),
    ...(realized !== 0 || newVal.realized_pnl != null || oldVal.realized_pnl != null
      ? [{ field: isId ? "P/L realisasi" : "Realized P/L", to: `${realized >= 0 ? "+" : ""}${formatAuditMoney(realized, currency)}` }]
      : []),
    ...((newVal.trade_date || oldVal.trade_date)
      ? [{ field: isId ? "Tanggal" : "Date", to: formatInstantDate(ctx, newVal.trade_date || oldVal.trade_date) }]
      : []),
    ...(newVal.notes || oldVal.notes ? [{ field: isId ? "Catatan" : "Notes", to: String(newVal.notes || oldVal.notes) }] : []),
  ];

  if (log.action === "INSERT") {
    return {
      moduleName: isId ? "Swap Kripto" : "Crypto Swap",
      title: `${pair} — ${formatAuditMoney(quote, currency)}`,
      summary: isId
        ? `Mencatat swap ${fmtQty(srcQty)} ${src} menjadi ${fmtQty(dstQty)} ${dst}`
        : `Recorded swap ${fmtQty(srcQty)} ${src} to ${fmtQty(dstQty)} ${dst}`,
      badgeType: "create",
      badgeLabel: isId ? "Dibuat" : "Created",
      changes,
    };
  }
  if (log.action === "DELETE") {
    return {
      moduleName: isId ? "Swap Kripto" : "Crypto Swap",
      title: isId ? `Hapus swap ${pair}` : `Deleted swap ${pair}`,
      summary: isId
        ? `Menghapus swap ${fmtQty(srcQty)} ${src} -> ${fmtQty(dstQty)} ${dst}`
        : `Deleted swap ${fmtQty(srcQty)} ${src} -> ${fmtQty(dstQty)} ${dst}`,
      badgeType: "delete",
      badgeLabel: isId ? "Dihapus" : "Deleted",
      changes,
    };
  }
  if (log.action === "UPDATE") {
    return {
      moduleName: isId ? "Swap Kripto" : "Crypto Swap",
      title: isId ? `Ubah swap ${pair}` : `Updated swap ${pair}`,
      summary: isId ? `Memperbarui swap ${pair}` : `Updated swap ${pair}`,
      badgeType: "update",
      badgeLabel: isId ? "Diubah" : "Updated",
      changes,
    };
  }
  return null;
}

export const auditHumanizerHandlers: AuditHumanizerHandler[] = [
  handleStockTrades,
  handleStockHoldings,
  handleCryptoTrades,
  handleCryptoSwaps,
  handleCryptoHoldings,
  handleEtfTrades,
  handleEtfHoldings,
  handleInvestmentAssets,
  handleInvestmentAssetEvents,
  handleLegacyInvestmentIncomes,
  handleTransfers,
  handleDebts,
  handleDebtPayments,
  handleAccounts,
  handleBudgets,
  handleCategories,
  handleRecurringTransactions,
  handleSavingsGoals,
  handleSavingsGoalDeposits,
  handleTagRules,
  handleSpendingNeeds,
  handlePurchaseDismissals,
  handleSplitBills,
  handleSplitBillContacts,
  handlePockyConversations,
  handlePockyMemories,
  handleGenericTransactions,
  handleUnknownAuditLog,
];
