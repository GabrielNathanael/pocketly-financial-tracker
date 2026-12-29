"use client";

import { AlertTriangle } from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";
import { formatDate } from "@/lib/utils/date";
import {
  getMaturityDaysLeft,
  isManualPriceStale,
  MATURITY_WARNING_DAYS,
} from "@/lib/investments/asset-math";
import type { EnrichedInvestmentAsset } from "@/types/investments";

export interface AllocationSlice {
  key: string;
  label: string;
  valueIdr: number;
  color: string;
}

export interface AttentionItem {
  asset: EnrichedInvestmentAsset;
  kind: "maturity" | "overdue" | "stale";
  days: number | null;
}

export function buildAttentionItems(
  assets: EnrichedInvestmentAsset[],
  todayDate: string,
): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const asset of assets) {
    if (asset.status !== "active") continue;
    const days = getMaturityDaysLeft(asset.maturity_date, todayDate);
    if (days !== null && days < 0) {
      items.push({ asset, kind: "overdue", days: Math.abs(days) });
      continue;
    }
    if (days !== null && days <= MATURITY_WARNING_DAYS) {
      items.push({ asset, kind: "maturity", days });
      continue;
    }
    const manualValuation =
      asset.asset_class === "mutual_fund" ||
      asset.asset_class === "other" ||
      (asset.asset_class === "gold" && asset.valuation_mode === "manual_unit") ||
      (asset.asset_class === "bond" && asset.valuation_mode === "manual_unit");
    if (manualValuation && isManualPriceStale(asset.price_updated_at, todayDate)) {
      items.push({ asset, kind: "stale", days: null });
    }
  }
  return items;
}

export function StackedAllocationBar({
  slices,
  totalIdr,
}: {
  slices: AllocationSlice[];
  totalIdr: number;
}) {
  const { t } = useLanguage();
  const visible = slices.filter((s) => s.valueIdr > 0);
  if (totalIdr <= 0 || visible.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <div
        className="flex h-2.5 w-full overflow-hidden rounded-full celestial-bar-track"
        role="img"
        aria-label={t.investments.portfolioAllocation}
      >
        {visible.map((slice) => (
          <div
            key={slice.key}
            style={{
              width: `${Math.max(0, Math.min(100, (slice.valueIdr / totalIdr) * 100))}%`,
              background: slice.color,
            }}
          />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {visible.map((slice) => (
          <span
            key={slice.key}
            className="inline-flex items-center gap-1.5 text-[10px] font-bold text-foreground-secondary"
          >
            <span
              className="h-2 w-2 rounded-full"
              style={{ background: slice.color }}
            />
            <span>{slice.label}</span>
            <span className="font-mono tabular-nums">
              {Math.round((slice.valueIdr / totalIdr) * 100)}%
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}

export function AttentionStrip({
  items,
  todayDate,
  onManage,
  onUpdate,
}: {
  items: AttentionItem[];
  todayDate: string;
  onManage: (asset: EnrichedInvestmentAsset) => void;
  onUpdate: (asset: EnrichedInvestmentAsset) => void;
}) {
  const { t, language } = useLanguage();
  const g = t.investments.generalized;
  const isEn = language === "en";
  if (items.length === 0) return null;
  void todayDate;
  return (
    <div className="glass flex flex-col gap-2 rounded-2xl border-warning/30 p-3.5 sm:p-4">
      <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-warning">
        <AlertTriangle className="h-3.5 w-3.5" />
        {g.attentionTitle}
      </p>
      <div className="flex flex-col gap-1.5">
        {items.map((item) => {
          const message =
            item.kind === "stale"
              ? g.attentionStale
              : item.kind === "overdue"
                ? g.attentionOverdue.replace("{days}", String(item.days ?? 0))
                : g.attentionMaturity.replace("{days}", String(item.days ?? 0));
          return (
            <div
              key={`${item.asset.id}-${item.kind}`}
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <span className="min-w-0 text-xs text-foreground">
                <span className="font-bold">{item.asset.name}</span>{" "}
                <span className="text-foreground-secondary">{message}</span>
                {item.asset.maturity_date ? (
                  <span className="text-foreground-secondary">
                    {" "}
                    {formatDate(
                      item.asset.maturity_date,
                      isEn ? "MMM d, yyyy" : "d MMM yyyy",
                      language,
                    )}
                  </span>
                ) : null}
              </span>
              <button
                type="button"
                onClick={() =>
                  item.kind === "stale"
                    ? onUpdate(item.asset)
                    : onManage(item.asset)
                }
                className="glass-soft min-h-8 shrink-0 rounded-full px-3 py-1 text-[11px] font-bold text-foreground hover:text-primary"
              >
                {item.kind === "stale" ? g.updateNow : g.manage}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
