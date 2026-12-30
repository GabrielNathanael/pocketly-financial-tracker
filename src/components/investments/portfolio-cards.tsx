"use client";

import type {
  EnrichedCryptoHolding,
  EnrichedEtfHolding,
  EnrichedStockHolding,
} from "@/types/database";
import { MoneyWithConversion } from "@/components/ui/money-display";
import { useLanguage } from "@/lib/i18n/language-context";
import { usePreferredCurrency } from "@/lib/storage/preferred-currency";
import { convertAmountSafe, type ForexRatesMap } from "@/lib/utils/currency";
import { cn } from "@/lib/utils/cn";
import { formatInstantInTimeZone } from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { AssetCardShell } from "./cards/asset-card-shell";
import { AssetActions, AssetLogo, formatCryptoQuantity } from "./portfolio-widgets";

type Quote = { price: number; currency: string; fetchedAt: string };

function useShared() {
  const { t, language } = useLanguage();
  const isEn = language === "en";
  const displayCurrency = usePreferredCurrency();
  const timeZone = useTimeZone();
  const rateUnavailable = isEn ? "Rate unavailable" : "Kurs tidak tersedia";
  const marketPriceLabel = isEn ? "Market price" : "Harga pasar";
  return { t, language, isEn, displayCurrency, timeZone, rateUnavailable, marketPriceLabel };
}

function Money({
  amount,
  currency,
  rates,
  displayCurrency,
  className,
  approxClassName = "text-[10px]",
  showSign,
}: {
  amount: number;
  currency: string;
  rates?: ForexRatesMap;
  displayCurrency: string;
  className?: string;
  approxClassName?: string;
  showSign?: boolean;
}) {
  return (
    <MoneyWithConversion
      amount={amount}
      currency={currency}
      displayCurrency={displayCurrency}
      rates={rates}
      showSign={showSign}
      className="items-end text-right"
      amountClassName={cn("text-xs font-bold", className)}
      approxClassName={approxClassName}
    />
  );
}

function formatMarketDate(quote: Quote | undefined, timeZone: string, isEn: boolean) {
  if (!quote?.fetchedAt) return "";
  return formatInstantInTimeZone(
    quote.fetchedAt,
    timeZone,
    { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: isEn },
    isEn ? "en-US" : "id-ID",
  );
}

export function EtfCard({
  holding,
  quote,
  marketValue: marketVal,
  costIdr,
  rates,
  isRefreshing,
  onBuy,
  onSell,
  onIncome,
}: {
  holding: EnrichedEtfHolding;
  quote?: Quote;
  marketValue?: number | null;
  costIdr: number | null;
  rates?: ForexRatesMap;
  isRefreshing?: boolean;
  onBuy: () => void;
  onSell: () => void;
  onIncome?: () => void;
}) {
  const { t, isEn, displayCurrency, timeZone, rateUnavailable, marketPriceLabel } = useShared();
  const i18n = t.investments;
  const settlementCurrency = holding.currency || holding.account?.currency || "IDR";
  const cost = Number(holding.total_cost) || 0;
  const pnlIdr = marketVal != null && costIdr !== null ? marketVal - costIdr : null;
  const pnlPct = costIdr !== null && costIdr > 0 && pnlIdr !== null ? (pnlIdr / costIdr) * 100 : null;
  const marketNative = marketVal != null ? convertAmountSafe(marketVal, "IDR", settlementCurrency, rates) : null;
  const pnlNative = pnlIdr !== null ? convertAmountSafe(pnlIdr, "IDR", settlementCurrency, rates) : null;
  const marketDate = formatMarketDate(quote, timeZone, isEn);

  return (
    <AssetCardShell
      icon={<AssetLogo kind="etf" symbol={holding.ticker} />}
      title={holding.ticker}
      subtitle={<span>{isEn ? "US ETF" : "ETF AS"}</span>}
      badge={<span className="glass-soft max-w-full truncate rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary">{holding.account?.name ? `${holding.account.name} (${settlementCurrency})` : "Broker"}</span>}
      headerValue={marketNative != null ? <Money amount={marketNative} currency={settlementCurrency} rates={rates} displayCurrency={displayCurrency} className="text-sm font-black text-foreground" /> : (marketVal !== undefined ? <span className="text-[10px] font-normal text-foreground-secondary">{rateUnavailable}</span> : <span className="text-sm font-black text-foreground">—</span>)}
      pnlLabel={!isRefreshing && pnlPct !== null ? "P&L" : undefined}
      pnlValue={!isRefreshing && pnlPct !== null ? <span className={cn("font-mono text-[10px] font-bold", pnlIdr !== null && pnlIdr >= 0 ? "text-success" : "text-destructive")}>{pnlPct >= 0 ? "+" : ""}{pnlPct.toFixed(2)}%</span> : (!isRefreshing && marketVal === null && quote ? <span className="text-[10px] text-foreground-secondary">{rateUnavailable}</span> : (!isRefreshing && marketNative != null ? <span className="text-[10px] text-foreground-secondary">{rateUnavailable}</span> : undefined))}
      metrics={[
        { label: i18n.quantityLabel, value: <span className="font-mono text-xs font-bold tnum">{holding.quantity} shares</span> },
        { label: i18n.capitalLabel, value: <Money amount={cost} currency={settlementCurrency} rates={rates} displayCurrency={displayCurrency} /> },
        { label: isEn ? "Avg Price / Share" : "Harga Rata-rata / Unit", value: Number(holding.avg_buy_price) > 0 ? <Money amount={Number(holding.avg_buy_price)} currency={settlementCurrency} rates={rates} displayCurrency={displayCurrency} /> : <span className="font-mono text-xs font-bold tnum">—</span> },
        ...(pnlNative != null ? [{ label: isEn ? "Unrealized P&L" : "P&L Belum Realisasi", value: <Money amount={pnlNative} currency={settlementCurrency} rates={rates} displayCurrency={displayCurrency} showSign className={cn(pnlIdr !== null && pnlIdr >= 0 ? "text-success" : "text-destructive")} />, tone: (pnlIdr !== null && pnlIdr >= 0 ? "positive" : "negative") as "positive" | "negative" }] : []),
        ...((isRefreshing || quote) ? [{ label: `${marketPriceLabel}${!isRefreshing && marketDate ? ` · ${marketDate}` : ""}`, value: isRefreshing ? <span className="inline-block h-3.5 w-20 animate-pulse rounded bg-secondary" /> : (quote ? <Money amount={quote.price} currency={quote.currency} rates={rates} displayCurrency={displayCurrency} /> : "—") }] : []),
      ]}
      footer={<AssetActions onBuy={onBuy} onSell={onSell} onIncome={onIncome} incomeLabel={isEn ? "Dividend" : "Dividen"} />}
    />
  );
}

export function StockCard({
  holding,
  quote,
  marketValue: marketVal,
  costIdr,
  rates,
  isRefreshing,
  onBuy,
  onSell,
  onIncome,
}: {
  holding: EnrichedStockHolding;
  quote?: Quote;
  marketValue?: number | null;
  costIdr: number | null;
  rates?: ForexRatesMap;
  isRefreshing?: boolean;
  onBuy: () => void;
  onSell: () => void;
  onIncome?: () => void;
}) {
  const { t, isEn, displayCurrency, timeZone, rateUnavailable, marketPriceLabel } = useShared();
  const i18n = t.investments;
  const settlementCurrency = holding.currency || holding.account?.currency || "IDR";
  const lots = Number(holding.lots) || Number(holding.total_shares) / 100;
  const cost = Number(holding.total_cost) || 0;
  const pnlIdr = marketVal != null && costIdr !== null ? marketVal - costIdr : null;
  const pnlPct = costIdr !== null && costIdr > 0 && pnlIdr !== null ? (pnlIdr / costIdr) * 100 : null;
  const marketNative = marketVal != null ? convertAmountSafe(marketVal, "IDR", settlementCurrency, rates) : null;
  const pnlNative = pnlIdr !== null ? convertAmountSafe(pnlIdr, "IDR", settlementCurrency, rates) : null;
  const marketDate = formatMarketDate(quote, timeZone, isEn);

  return (
    <AssetCardShell
      icon={<AssetLogo kind="stock" symbol={holding.ticker} />}
      title={holding.ticker}
      subtitle={<span>{isEn ? "Stocks" : "Saham"}</span>}
      badge={<span className="glass-soft max-w-full truncate rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary">{holding.account?.name ? `${holding.account.name} (${settlementCurrency})` : "RDN"}</span>}
      headerValue={isRefreshing ? <div className="flex flex-col items-end gap-1"><span className="inline-block h-4 w-24 animate-pulse rounded bg-secondary" /><span className="inline-block h-3 w-14 animate-pulse rounded bg-surface-subtle" /></div> : marketNative != null ? <Money amount={marketNative} currency={settlementCurrency} rates={rates} displayCurrency={displayCurrency} className="text-sm font-black text-foreground" /> : <span className="text-[11px] font-bold text-foreground-secondary">{quote ? rateUnavailable : "—"}</span>}
      pnlLabel={!isRefreshing && pnlPct !== null ? "P&L" : undefined}
      pnlValue={!isRefreshing && pnlPct !== null ? <span className={cn("font-mono text-[10px] font-bold", pnlIdr !== null && pnlIdr >= 0 ? "text-success" : "text-destructive")}>{pnlPct >= 0 ? "+" : ""}{pnlPct.toFixed(2)}%</span> : (!isRefreshing && marketVal === null && quote ? <span className="text-[10px] text-foreground-secondary">{rateUnavailable}</span> : (!isRefreshing && marketNative != null ? <span className="text-[10px] text-foreground-secondary">{rateUnavailable}</span> : undefined))}
      metrics={[
        { label: i18n.quantityLabel, value: <span className="font-mono text-xs font-bold tnum">{lots} lot</span> },
        { label: i18n.capitalLabel, value: <Money amount={cost} currency={settlementCurrency} rates={rates} displayCurrency={displayCurrency} /> },
        { label: isEn ? "Avg Price / Share" : "Harga Rata-rata / Lembar", value: Number(holding.avg_buy_price) > 0 ? <Money amount={Number(holding.avg_buy_price)} currency={settlementCurrency} rates={rates} displayCurrency={displayCurrency} /> : <span className="font-mono text-xs font-bold tnum">—</span> },
        ...(pnlNative != null ? [{ label: isEn ? "Unrealized P&L" : "P&L Belum Realisasi", value: <Money amount={pnlNative} currency={settlementCurrency} rates={rates} displayCurrency={displayCurrency} showSign className={cn(pnlIdr !== null && pnlIdr >= 0 ? "text-success" : "text-destructive")} />, tone: (pnlIdr !== null && pnlIdr >= 0 ? "positive" : "negative") as "positive" | "negative" }] : []),
        ...((isRefreshing || quote) ? [{ label: `${marketPriceLabel}${!isRefreshing && marketDate ? ` · ${marketDate}` : ""}`, value: isRefreshing ? <span className="inline-block h-3.5 w-20 animate-pulse rounded bg-secondary" /> : (quote ? <Money amount={quote.price} currency={quote.currency} rates={rates} displayCurrency={displayCurrency} /> : "—") }] : []),
      ]}
      footer={<AssetActions onBuy={onBuy} onSell={onSell} onIncome={onIncome} incomeLabel={isEn ? "Dividend" : "Dividen"} />}
    />
  );
}

export function CryptoCard({
  holding,
  quote,
  marketValue: marketVal,
  costIdr,
  rates,
  isRefreshing,
  onBuy,
  onSell,
  onIncome,
}: {
  holding: EnrichedCryptoHolding;
  quote?: Quote;
  marketValue?: number | null;
  costIdr: number | null;
  rates?: ForexRatesMap;
  isRefreshing?: boolean;
  onBuy: () => void;
  onSell: () => void;
  onIncome?: () => void;
}) {
  const { t, isEn, displayCurrency, timeZone, rateUnavailable, marketPriceLabel } = useShared();
  const i18n = t.investments;
  const settlementCurrency = holding.price_currency || "IDR";
  const cost = Number(holding.cost_basis) || 0;
  const pnlIdr = marketVal != null && costIdr !== null ? marketVal - costIdr : null;
  const pnlPct = costIdr !== null && costIdr > 0 && pnlIdr !== null ? (pnlIdr / costIdr) * 100 : null;
  const marketNative = marketVal != null ? convertAmountSafe(marketVal, "IDR", settlementCurrency, rates) : null;
  const pnlNative = pnlIdr !== null ? convertAmountSafe(pnlIdr, "IDR", settlementCurrency, rates) : null;
  const marketDate = formatMarketDate(quote, timeZone, isEn);

  return (
    <AssetCardShell
      icon={<AssetLogo kind="crypto" symbol={holding.symbol} />}
      title={holding.symbol}
      subtitle={<span>{i18n.cryptoAsset}</span>}
      badge={<span className="glass-soft max-w-full truncate rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary">{holding.account?.name ? `${holding.account.name} (${settlementCurrency})` : i18n.accountFallback}</span>}
      headerValue={isRefreshing ? <div className="flex flex-col items-end gap-1"><span className="inline-block h-4 w-24 animate-pulse rounded bg-secondary" /><span className="inline-block h-3 w-14 animate-pulse rounded bg-surface-subtle" /></div> : marketNative != null ? <Money amount={marketNative} currency={settlementCurrency} rates={rates} displayCurrency={displayCurrency} className="text-sm font-black text-foreground" /> : <span className="text-[11px] font-bold text-foreground-secondary">{quote ? rateUnavailable : "—"}</span>}
      pnlLabel={!isRefreshing && pnlPct !== null ? "P&L" : undefined}
      pnlValue={!isRefreshing && pnlPct !== null ? <span className={cn("font-mono text-[10px] font-bold", pnlIdr !== null && pnlIdr >= 0 ? "text-success" : "text-destructive")}>{pnlPct >= 0 ? "+" : ""}{pnlPct.toFixed(2)}%</span> : (!isRefreshing && marketVal === null && quote ? <span className="text-[10px] text-foreground-secondary">{rateUnavailable}</span> : (!isRefreshing && marketNative != null ? <span className="text-[10px] text-foreground-secondary">{rateUnavailable}</span> : undefined))}
      metrics={[
        { label: i18n.quantityLabel, value: <span className="font-mono text-xs font-bold tnum break-all">{formatCryptoQuantity(holding.quantity)} {holding.symbol}</span> },
        { label: i18n.capitalLabel, value: <Money amount={cost} currency={settlementCurrency} rates={rates} displayCurrency={displayCurrency} /> },
        { label: isEn ? `Avg Buy Price / ${holding.symbol}` : `Harga Rata-rata / ${holding.symbol}`, value: Number(holding.average_buy_price) > 0 ? <Money amount={Number(holding.average_buy_price)} currency={settlementCurrency} rates={rates} displayCurrency={displayCurrency} /> : <span className="font-mono text-xs font-bold tnum">—</span> },
        ...(pnlNative != null ? [{ label: isEn ? "Unrealized P&L" : "P&L Belum Realisasi", value: <Money amount={pnlNative} currency={settlementCurrency} rates={rates} displayCurrency={displayCurrency} showSign className={cn(pnlIdr !== null && pnlIdr >= 0 ? "text-success" : "text-destructive")} />, tone: (pnlIdr !== null && pnlIdr >= 0 ? "positive" : "negative") as "positive" | "negative" }] : []),
        ...((isRefreshing || quote) ? [{ label: `${marketPriceLabel}${!isRefreshing && marketDate ? ` · ${marketDate}` : ""}`, value: isRefreshing ? <span className="inline-block h-3.5 w-20 animate-pulse rounded bg-secondary" /> : (quote ? <Money amount={quote.price} currency={quote.currency} rates={rates} displayCurrency={displayCurrency} /> : "—") }] : []),
      ]}
      footer={<AssetActions onBuy={onBuy} onSell={onSell} onIncome={onIncome} incomeLabel={isEn ? "Reward" : "Reward"} />}
    />
  );
}
