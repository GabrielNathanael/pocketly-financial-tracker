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

import { AssetActions, AssetLogo, formatCryptoQuantity } from "./portfolio-widgets";

export function EtfCard({
  holding,
  quote,
  marketValue: marketVal,
  costIdr,
  rates,
  isRefreshing,
  onBuy,
  onSell,
}: {
  holding: EnrichedEtfHolding;
  quote?: { price: number; currency: string; fetchedAt: string };
  marketValue?: number | null;
  costIdr: number | null;
  rates?: ForexRatesMap;
  isRefreshing?: boolean;
  onBuy: () => void;
  onSell: () => void;
}) {
  const { t, language } = useLanguage();
  const i18n = t.investments;
  const isEn = language === "en";
  const displayCurrency = usePreferredCurrency();
  const timeZone = useTimeZone();
  const settlementCurrency = holding.currency || holding.account?.currency || "IDR";
  const cost = Number(holding.total_cost) || 0;
  const pnlIdr = marketVal != null && costIdr !== null ? marketVal - costIdr : null;
  const pnlPct = costIdr !== null && costIdr > 0 && pnlIdr !== null ? (pnlIdr / costIdr) * 100 : null;
  // Replace legacy convertAmount->0 with convertAmountSafe.
  // null = FX rate missing -> render rateUnavailable instead of silent-0.
  const marketNative = marketVal != null ? convertAmountSafe(marketVal, "IDR", settlementCurrency, rates) : null;
  const pnlNative = pnlIdr !== null ? convertAmountSafe(pnlIdr, "IDR", settlementCurrency, rates) : null;
  const rateUnavailableLabel = isEn ? "Rate unavailable" : "Kurs tidak tersedia";
  const marketDate = quote?.fetchedAt
    ? formatInstantInTimeZone(
        quote.fetchedAt,
        timeZone,
        {
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
          hour12: isEn,
        },
        isEn ? "en-US" : "id-ID",
      )
    : "";
  return (
    <div className="overflow-hidden glass rounded-2xl">
      <div className="flex items-center justify-between gap-3 px-4 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <AssetLogo kind="etf" symbol={holding.ticker} />
          <div className="min-w-0">
            <p className="font-black text-sm text-foreground">{holding.ticker}</p>
            <p className="truncate text-[10px] text-foreground-secondary">{isEn ? "US ETF" : "ETF AS"}</p>
          </div>
        </div>
        <div className="flex min-w-0 max-w-[58%] flex-col items-end gap-0.5 text-right">
          <span className="glass-soft max-w-full truncate rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary">{holding.account?.name || "Broker"} ({settlementCurrency})</span>
          {marketNative != null ? (
            <>
              <MoneyWithConversion
                amount={marketNative}
                currency={settlementCurrency}
                displayCurrency={displayCurrency}
                rates={rates}
                className="items-end text-right"
                amountClassName="text-sm font-black text-foreground"
                approxClassName="text-[10px]"
              />
              {pnlPct !== null ? (
                <span className={cn("font-mono text-[10px] font-bold", pnlIdr !== null && pnlIdr >= 0 ? "text-success" : "text-destructive")}>
                  {pnlPct >= 0 ? "+" : ""}{pnlPct.toFixed(2)}%
                </span>
              ) : (
                <span className="text-[10px] text-foreground-secondary">{rateUnavailableLabel}</span>
              )}
            </>
          ) : marketVal !== undefined ? (
            <span className="text-[10px] text-foreground-secondary font-normal">{rateUnavailableLabel}</span>
          ) : null}
        </div>
      </div>
      <div className="flex flex-col divide-y divide-secondary px-4 py-1">
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-xs text-foreground-secondary">{i18n.quantityLabel}</span>
          <span className="font-mono text-xs font-bold tnum">{holding.quantity} shares</span>
        </div>
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-xs text-foreground-secondary">{i18n.capitalLabel}</span>
          <MoneyWithConversion
            amount={cost}
            currency={settlementCurrency}
            displayCurrency={displayCurrency}
            rates={rates}
            className="items-end text-right"
            amountClassName="text-xs font-bold"
            approxClassName="text-[10px]"
          />
        </div>
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-xs text-foreground-secondary">{isEn ? "Avg Price / Share" : "Harga Rata-rata / Unit"}</span>
          {Number(holding.avg_buy_price) > 0 ? (
            <MoneyWithConversion
              amount={Number(holding.avg_buy_price)}
              currency={settlementCurrency}
              displayCurrency={displayCurrency}
              rates={rates}
              className="items-end text-right"
              amountClassName="text-xs font-bold"
              approxClassName="text-[10px]"
            />
          ) : (
            <span className="font-mono text-xs font-bold tnum">—</span>
          )}
        </div>
        {pnlNative != null && (
          <div className="flex items-center justify-between gap-3 py-2">
            <span className="text-xs text-foreground-secondary">{isEn ? "Unrealized P&L" : "P&L Belum Realisasi"}</span>
            <MoneyWithConversion
              amount={pnlNative}
              currency={settlementCurrency}
              displayCurrency={displayCurrency}
              rates={rates}
              showSign
              className="items-end text-right"
              amountClassName={cn("text-xs font-bold", pnlIdr !== null && pnlIdr >= 0 ? "text-success" : "text-destructive")}
              approxClassName="text-[10px]"
            />
          </div>
        )}
        {(isRefreshing || quote) && (
          <div className="flex items-center justify-between gap-3 py-2">
            <span className="text-xs text-foreground-secondary">
              {isEn ? "Market price" : "Harga pasar"}
              {!isRefreshing && marketDate ? ` · ${marketDate}` : ""}
            </span>
            {isRefreshing ? (
              <span className="inline-block h-3.5 w-20 animate-pulse rounded bg-surface-muted" />
            ) : (
              quote && (
                <MoneyWithConversion
                  amount={quote.price}
                  currency={quote.currency}
                  displayCurrency={displayCurrency}
                  rates={rates}
                  className="items-end text-right"
                  amountClassName="text-xs font-bold"
                  approxClassName="text-[10px]"
                />
              )
            )}
          </div>
        )}
      </div>
      <div className="px-4 pb-4">
        <AssetActions onBuy={onBuy} onSell={onSell} />
      </div>
    </div>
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
}: {
  holding: EnrichedStockHolding;
  quote?: { price: number; currency: string; fetchedAt: string };
  marketValue?: number | null;
  costIdr: number | null;
  rates?: ForexRatesMap;
  isRefreshing?: boolean;
  onBuy: () => void;
  onSell: () => void;
}) {
  const { t, language } = useLanguage();
  const i18n = t.investments;
  const isEn = language === "en";
  const displayCurrency = usePreferredCurrency();
  const timeZone = useTimeZone();
  const settlementCurrency = holding.currency || holding.account?.currency || "IDR";
  const lots = Number(holding.lots) || Number(holding.total_shares) / 100;
  const cost = Number(holding.total_cost) || 0;
  const pnlIdr = marketVal != null && costIdr !== null ? marketVal - costIdr : null;
  const pnlPct = costIdr !== null && costIdr > 0 && pnlIdr !== null ? (pnlIdr / costIdr) * 100 : null;
  const marketNative = marketVal != null ? convertAmountSafe(marketVal, "IDR", settlementCurrency, rates) : null;
  const pnlNative = pnlIdr !== null ? convertAmountSafe(pnlIdr, "IDR", settlementCurrency, rates) : null;
  const rateUnavailableLabel = isEn ? "Rate unavailable" : "Kurs tidak tersedia";
  const marketDate = quote?.fetchedAt
    ? formatInstantInTimeZone(
        quote.fetchedAt,
        timeZone,
        {
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
          hour12: isEn,
        },
        isEn ? "en-US" : "id-ID",
      )
    : "";

  return (
    <div className="overflow-hidden glass rounded-2xl">
      <div className="flex items-center justify-between gap-3 px-4 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <AssetLogo kind="stock" symbol={holding.ticker} />
          <div className="min-w-0">
            <p className="font-black text-sm text-foreground">{holding.ticker}</p>
            <p className="truncate text-[10px] text-foreground-secondary">{isEn ? "IDX Stocks" : "Saham IDX"}</p>
          </div>
        </div>
        <div className="flex min-w-0 max-w-[58%] flex-col items-end gap-0.5 text-right">
          <span className="glass-soft max-w-full truncate rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary">{holding.account?.name || "RDN"} ({settlementCurrency})</span>
          {isRefreshing ? (
            <div className="flex flex-col items-end gap-1">
              <span className="inline-block h-4 w-24 animate-pulse rounded bg-surface-muted" />
              <span className="inline-block h-3 w-14 animate-pulse rounded bg-surface-subtle" />
            </div>
          ) : (
            marketNative != null && (
              <>
                <MoneyWithConversion
                  amount={marketNative}
                  currency={settlementCurrency}
                  displayCurrency={displayCurrency}
                  rates={rates}
                  className="items-end text-right"
                  amountClassName="text-sm font-black text-foreground"
                  approxClassName="text-[10px]"
                />
                {pnlPct !== null ? (
                  <span className={cn("font-mono text-[10px] font-bold", pnlIdr !== null && pnlIdr >= 0 ? "text-success" : "text-destructive")}>
                    {pnlPct >= 0 ? "+" : ""}{pnlPct.toFixed(2)}%
                  </span>
                ) : (
                  <span className="text-[10px] text-foreground-secondary">{rateUnavailableLabel}</span>
                )}
              </>
            )
          )}
        </div>
      </div>
      <div className="flex flex-col divide-y divide-secondary px-4 py-1">
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-xs text-foreground-secondary">{i18n.quantityLabel}</span>
          <span className="font-mono text-xs font-bold tnum">{lots} lot</span>
        </div>
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-xs text-foreground-secondary">{i18n.capitalLabel}</span>
          <MoneyWithConversion
            amount={cost}
            currency={settlementCurrency}
            displayCurrency={displayCurrency}
            rates={rates}
            className="items-end text-right"
            amountClassName="text-xs font-bold"
            approxClassName="text-[10px]"
          />
        </div>
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-xs text-foreground-secondary">{isEn ? "Avg Price / Share" : "Harga Rata-rata / Lembar"}</span>
          {Number(holding.avg_buy_price) > 0 ? (
            <MoneyWithConversion
              amount={Number(holding.avg_buy_price)}
              currency={settlementCurrency}
              displayCurrency={displayCurrency}
              rates={rates}
              className="items-end text-right"
              amountClassName="text-xs font-bold"
              approxClassName="text-[10px]"
            />
          ) : (
            <span className="font-mono text-xs font-bold tnum">—</span>
          )}
        </div>
        {pnlNative != null && (
          <div className="flex items-center justify-between gap-3 py-2">
            <span className="text-xs text-foreground-secondary">{isEn ? "Unrealized P&L" : "P&L Belum Realisasi"}</span>
            <MoneyWithConversion
              amount={pnlNative}
              currency={settlementCurrency}
              displayCurrency={displayCurrency}
              rates={rates}
              showSign
              className="items-end text-right"
              amountClassName={cn("text-xs font-bold", pnlIdr !== null && pnlIdr >= 0 ? "text-success" : "text-destructive")}
              approxClassName="text-[10px]"
            />
          </div>
        )}
        {(isRefreshing || quote) && (
          <div className="flex items-center justify-between gap-3 py-2">
            <span className="text-xs text-foreground-secondary">
              {isEn ? "Market price" : "Harga pasar"}
              {!isRefreshing && marketDate ? ` · ${marketDate}` : ""}
            </span>
            {isRefreshing ? (
              <span className="inline-block h-3.5 w-20 animate-pulse rounded bg-surface-muted" />
            ) : (
              quote && (
                <MoneyWithConversion
                  amount={quote.price}
                  currency={quote.currency}
                  displayCurrency={displayCurrency}
                  rates={rates}
                  className="items-end text-right"
                  amountClassName="text-xs font-bold"
                  approxClassName="text-[10px]"
                />
              )
            )}
          </div>
        )}
      </div>
      <div className="px-4 pb-4">
        <AssetActions onBuy={onBuy} onSell={onSell} />
      </div>
    </div>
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
}: {
  holding: EnrichedCryptoHolding;
  quote?: { price: number; currency: string; fetchedAt: string };
  marketValue?: number | null;
  costIdr: number | null;
  rates?: ForexRatesMap;
  isRefreshing?: boolean;
  onBuy: () => void;
  onSell: () => void;
}) {
  const { t, language } = useLanguage();
  const i18n = t.investments;
  const isEn = language === "en";
  const displayCurrency = usePreferredCurrency();
  const timeZone = useTimeZone();
  const settlementCurrency = holding.price_currency || "IDR";
  const cost = Number(holding.cost_basis) || 0;
  const pnlIdr = marketVal != null && costIdr !== null ? marketVal - costIdr : null;
  const pnlPct = costIdr !== null && costIdr > 0 && pnlIdr !== null ? (pnlIdr / costIdr) * 100 : null;
  const marketNative = marketVal != null ? convertAmountSafe(marketVal, "IDR", settlementCurrency, rates) : null;
  const pnlNative = pnlIdr !== null ? convertAmountSafe(pnlIdr, "IDR", settlementCurrency, rates) : null;
  const rateUnavailableLabel = isEn ? "Rate unavailable" : "Kurs tidak tersedia";
  const marketDate = quote?.fetchedAt
    ? formatInstantInTimeZone(
        quote.fetchedAt,
        timeZone,
        {
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
          hour12: isEn,
        },
        isEn ? "en-US" : "id-ID",
      )
    : "";

  return (
    <div className="overflow-hidden glass rounded-2xl">
      <div className="flex items-center justify-between gap-3 px-4 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <AssetLogo kind="crypto" symbol={holding.symbol} />
          <div className="min-w-0">
            <p className="font-black text-sm text-foreground">{holding.symbol}</p>
            <p className="truncate text-[10px] text-foreground-secondary">{i18n.cryptoAsset}</p>
          </div>
        </div>
        <div className="flex min-w-0 max-w-[58%] flex-col items-end gap-0.5 text-right">
          <span className="glass-soft max-w-full truncate rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary">{holding.account?.name || i18n.accountFallback} ({settlementCurrency})</span>
          {isRefreshing ? (
            <div className="flex flex-col items-end gap-1">
              <span className="inline-block h-4 w-24 animate-pulse rounded bg-surface-muted" />
              <span className="inline-block h-3 w-14 animate-pulse rounded bg-surface-subtle" />
            </div>
          ) : (
            marketNative != null && (
              <>
                <MoneyWithConversion
                  amount={marketNative}
                  currency={settlementCurrency}
                  displayCurrency={displayCurrency}
                  rates={rates}
                  className="items-end text-right"
                  amountClassName="text-sm font-black text-foreground"
                  approxClassName="text-[10px]"
                />
                {pnlPct !== null ? (
                  <span className={cn("font-mono text-[10px] font-bold", pnlIdr !== null && pnlIdr >= 0 ? "text-success" : "text-destructive")}>
                    {pnlPct >= 0 ? "+" : ""}{pnlPct.toFixed(2)}%
                  </span>
                ) : (
                  <span className="text-[10px] text-foreground-secondary">{rateUnavailableLabel}</span>
                )}
              </>
            )
          )}
        </div>
      </div>
      <div className="flex flex-col divide-y divide-secondary px-4 py-1">
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-xs text-foreground-secondary">{i18n.quantityLabel}</span>
          <span className="font-mono text-xs font-bold tnum break-all">{formatCryptoQuantity(holding.quantity)} {holding.symbol}</span>
        </div>
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-xs text-foreground-secondary">{i18n.capitalLabel}</span>
          <MoneyWithConversion
            amount={cost}
            currency={settlementCurrency}
            displayCurrency={displayCurrency}
            rates={rates}
            className="items-end text-right"
            amountClassName="text-xs font-bold"
            approxClassName="text-[10px]"
          />
        </div>
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-xs text-foreground-secondary">{isEn ? `Avg Buy Price / ${holding.symbol}` : `Harga Rata-rata / ${holding.symbol}`}</span>
          {Number(holding.average_buy_price) > 0 ? (
            <MoneyWithConversion
              amount={Number(holding.average_buy_price)}
              currency={settlementCurrency}
              displayCurrency={displayCurrency}
              rates={rates}
              className="items-end text-right"
              amountClassName="text-xs font-bold"
              approxClassName="text-[10px]"
            />
          ) : (
            <span className="font-mono text-xs font-bold tnum">—</span>
          )}
        </div>
        {pnlNative != null && (
          <div className="flex items-center justify-between gap-3 py-2">
            <span className="text-xs text-foreground-secondary">{isEn ? "Unrealized P&L" : "P&L Belum Realisasi"}</span>
            <MoneyWithConversion
              amount={pnlNative}
              currency={settlementCurrency}
              displayCurrency={displayCurrency}
              rates={rates}
              showSign
              className="items-end text-right"
              amountClassName={cn("text-xs font-bold", pnlIdr !== null && pnlIdr >= 0 ? "text-success" : "text-destructive")}
              approxClassName="text-[10px]"
            />
          </div>
        )}
        {(isRefreshing || quote) && (
          <div className="flex items-center justify-between gap-3 py-2">
            <span className="text-xs text-foreground-secondary">
              {isEn ? "Market price" : "Harga pasar"}
              {!isRefreshing && marketDate ? ` · ${marketDate}` : ""}
            </span>
            {isRefreshing ? (
              <span className="inline-block h-3.5 w-20 animate-pulse rounded bg-surface-muted" />
            ) : (
              quote && (
                <MoneyWithConversion
                  amount={quote.price}
                  currency={quote.currency}
                  displayCurrency={displayCurrency}
                  rates={rates}
                  className="items-end text-right"
                  amountClassName="text-xs font-bold"
                  approxClassName="text-[10px]"
                />
              )
            )}
          </div>
        )}
      </div>
      <div className="px-4 pb-4">
        <AssetActions onBuy={onBuy} onSell={onSell} />
      </div>
    </div>
  );
}
