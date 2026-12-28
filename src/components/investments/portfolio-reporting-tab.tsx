"use client";

import { useMemo } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useLanguage } from "@/lib/i18n/language-context";

import { convertAmountSafe, formatCurrency, type ForexRatesMap } from "@/lib/utils/currency";
import { formatDate, instantToDateStringInTimeZone } from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import type {
  EnrichedInvestmentAsset,
  EnrichedInvestmentAssetEvent,
} from "@/types/investments";
import { Summary } from "./portfolio-widgets";
import {
  valuationForAsset,
  type SpotGoldQuote,
} from "./generalized-utils";

export function GeneralizedReportingSection({
  assets,
  events,
  spotGold,
  rates,
  startDate,
  endDate,
  reportCurrency,
}: {
  assets: EnrichedInvestmentAsset[];
  events: EnrichedInvestmentAssetEvent[];
  spotGold: SpotGoldQuote | null;
  rates?: ForexRatesMap;
  startDate?: Date | null;
  endDate?: Date | null;
  reportCurrency?: string;
}) {
  const isPrivate = usePrivacyMode();
  const displayCurrency = reportCurrency || "IDR";
  const fmt = (amount: number) => maskCurrency(formatCurrency(amount, displayCurrency), isPrivate);
  const { t, language } = useLanguage();
  const g = t.investments.generalized;
  const timeZone = useTimeZone();
  const isEn = language === "en";

  const filteredEvents = useMemo(() => {
    return events.filter((event) => {
      const asset = assets.find((a) => a.id === event.asset_id) ?? event.asset;
      if (reportCurrency && (asset?.currency || "IDR") !== reportCurrency) return false;
      if (!startDate && !endDate) return true;
      const d = new Date(event.event_date);
      if (startDate && d < startDate) return false;
      if (endDate && d > endDate) return false;
      return true;
    });
  }, [events, assets, reportCurrency, startDate, endDate]);

  const stats = useMemo(() => {
    const assetsById = new Map(assets.map((a) => [a.id, a]));
    const scopedAssets = reportCurrency ? assets.filter((a) => a.currency === reportCurrency) : assets;
    const targetCurrency = reportCurrency || "IDR";
    const fx = { hasMissing: false };
    const toTarget = (amount: number, currency: string): number | null => {
      const converted = convertAmountSafe(amount, currency, targetCurrency, rates);
      if (converted === null) { fx.hasMissing = true; return null; }
      return converted;
    };
    let unrealized = 0;
    let cost = 0;
    const classValues = new Map<string, number>();
    for (const asset of scopedAssets) {
      const valuation = valuationForAsset(asset, spotGold, rates);
      const valueNative = valuation.marketValueNative;
      const costBasisNative = Number(asset.cost_basis) || 0;
      const value = toTarget(valueNative, asset.currency || targetCurrency);
      const costBasis = toTarget(costBasisNative, asset.currency || targetCurrency);
      if (value === null || costBasis === null) continue;
      unrealized += value - costBasis;
      cost += costBasis;
      classValues.set(
        asset.asset_class,
        (classValues.get(asset.asset_class) ?? 0) + value,
      );
    }
    let passive = 0;
    let realizedTrading = 0;
    let depositSettlement = 0;
    const monthly = new Map<string, number>();
    for (const event of filteredEvents) {
      const asset = assetsById.get(event.asset_id) ?? event.asset;
      const currency = asset?.currency || targetCurrency;
      const netNative = Number(event.net_amount) || 0;
      const realizedPnlNative = Number(event.realized_pnl) || 0;
      if (event.event_type === "income") {
        const net = toTarget(netNative, currency);
        if (net === null) continue;
        passive += net;
        const month = instantToDateStringInTimeZone(event.event_date, timeZone).slice(0, 7);
        monthly.set(month, (monthly.get(month) ?? 0) + net);
      }
      if (event.event_type === "sell") {
        // 2A: deposit settlements are not trading realized P&L.
        const realizedPnl = toTarget(realizedPnlNative, currency);
        if (realizedPnl === null) continue;
        if ((asset?.asset_class) === "deposit") depositSettlement += realizedPnl;
        else realizedTrading += realizedPnl;
      }
    }
    const sortedMonths = [...monthly.entries()].sort(([a], [b]) => a.localeCompare(b));
    const cumulativeData = sortedMonths.map(([month], index) => {
      const sum = sortedMonths
        .slice(0, index + 1)
        .reduce((total, [, value]) => total + value, 0);
      return { month, cumulative: Math.round(sum) };
    });
    const totalReturn = unrealized + realizedTrading + depositSettlement + passive;
    const totalReturnPct = cost > 0 ? (totalReturn / cost) * 100 : 0;
    return {
      unrealized,
      cost,
      passive,
      realizedTrading,
      depositSettlement,
      totalReturn,
      totalReturnPct,
      classValues,
      cumulativeData,
      hasMissingFx: fx.hasMissing,
    };
  }, [assets, filteredEvents, spotGold, rates, timeZone, reportCurrency]);

  const scopedAssetsCount = (reportCurrency ? assets.filter((a)=>a.currency===reportCurrency) : assets).length;
  if (scopedAssetsCount === 0 && filteredEvents.length === 0) return null;



  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <p className="text-xs font-black uppercase tracking-wider text-foreground-secondary">
          {isEn ? "Passive Income & Asset Value" : "Pendapatan Pasif & Nilai Aset"}
        </p>
        <p className="text-[11px] text-foreground-secondary">
          {isEn
            ? `Deposits, mutual funds, bonds, gold, and other assets in ${displayCurrency}${reportCurrency ? " (selected report currency)." : " (converted to base currency)."}`
            : `Deposito, reksadana, SBN, emas, dan aset lain dalam ${displayCurrency}${reportCurrency ? " (sesuai mata uang laporan)." : " (dikonversi ke mata uang dasar)."} `}
          {stats.hasMissingFx ? (isEn ? " Some FX rates are missing; affected values are excluded." : " Sebagian kurs FX tidak tersedia; nilai terkait tidak dihitung.") : ""}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        <Summary
          label={g.unrealizedPnl}
          value={fmt(stats.unrealized)}
          tone={stats.unrealized >= 0 ? "positive" : "negative"}
        />
        <Summary
          label={g.passiveIncome}
          value={fmt(stats.passive)}
          tone="positive"
        />
        <Summary
          label={isEn ? "Realized P&L (trading)" : "P&L Realisasi (trading)"}
          value={fmt(stats.realizedTrading)}
          tone={stats.realizedTrading >= 0 ? "positive" : "negative"}
        />
        <Summary
          label={isEn ? "Deposit settlement" : "Settlement deposito"}
          value={fmt(stats.depositSettlement)}
          tone={stats.depositSettlement >= 0 ? "positive" : "negative"}
        />
        <Summary
          label={g.totalReturn}
          value={`${fmt(stats.totalReturn)} (${stats.totalReturnPct >= 0 ? "+" : ""}${stats.totalReturnPct.toFixed(2)}%)`}
        />
      </div>

      {stats.cumulativeData.length > 0 && (
        <div className="glass flex flex-col gap-3 rounded-2xl p-4">
          <h3 className="text-xs font-black uppercase tracking-wider text-foreground">
            {isEn ? "Cumulative Passive Income" : "Kumulatif Pendapatan Pasif"}
          </h3>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={stats.cumulativeData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--token-border)" />
                <XAxis
                  dataKey="month"
                  tick={{ fontSize: 10, fill: "var(--token-foreground-muted)" }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(value) =>
                    formatDate(`${String(value)}-01`, isEn ? "MMM yy" : "MMM yy", language)
                  }
                />
                <YAxis
                  tick={{ fontSize: 10, fill: "var(--token-foreground-muted)" }}
                  width={72}
                  axisLine={false}
                  tickLine={false}
                  tickMargin={4}
                />
                <Tooltip
                  content={({ active, payload, label }) => {
                    if (!active || !payload?.length) return null;
                    const val = Number(payload[0]?.value ?? 0);
                    const monthLabel = formatDate(`${String(label ?? "")}-01`, isEn ? "MMMM yyyy" : "MMMM yyyy", language);
                    return (
                      <div style={{ fontSize: 11, borderRadius: 12, border: "1px solid var(--token-border)", backgroundColor: "var(--token-surface)", color: "var(--token-foreground)" }} className="px-2.5 py-1.5 shadow-lg">
                        <div className="font-bold text-foreground">{monthLabel}</div>
                        <div className="mt-0.5 font-mono font-bold text-success">{fmt(val)}</div>
                      </div>
                    );
                  }}
                />
                <Line type="monotone" dataKey="cumulative" stroke="var(--token-chart-2)" strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}


    </section>
  );
}
