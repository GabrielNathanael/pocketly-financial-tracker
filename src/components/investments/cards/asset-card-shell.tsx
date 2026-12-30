"use client";

import type { ReactNode } from "react";
import { Landmark, LineChart, Package, PiggyBank, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import type { GeneralizedAssetClass } from "@/lib/investments/asset-math";

export interface AssetCardMetric {
  label: string;
  value: ReactNode;
  tone?: "positive" | "negative" | "neutral";
}

export interface AssetCardAction {
  label: string;
  onClick: () => void;
  primary?: boolean;
  icon?: ReactNode;
  /** Compact icon-style action (does not flex-grow). */
  compact?: boolean;
}

const CLASS_ICON: Record<GeneralizedAssetClass, typeof Sparkles> = {
  mutual_fund: LineChart,
  bond: Landmark,
  deposit: PiggyBank,
  gold: Sparkles,
  other: Package,
};

const CLASS_ICON_CLASS: Record<GeneralizedAssetClass, string> = {
  mutual_fund: "asset-icon-mutual-fund",
  bond: "asset-icon-bond",
  deposit: "asset-icon-deposit",
  gold: "asset-icon-gold",
  other: "asset-icon-other",
};

export function GeneralizedAssetIcon({ assetClass }: { assetClass: GeneralizedAssetClass }) {
  const Icon = CLASS_ICON[assetClass];
  return (
    <div
      className={cn(
        "flex h-8 w-8 shrink-0 items-center justify-center rounded-full border shadow-2xs sm:h-9 sm:w-9",
        CLASS_ICON_CLASS[assetClass],
      )}
    >
      <Icon className="h-4 w-4" />
    </div>
  );
}

// ValuationBadge removed: cards render their own context-specific badges.

export function AssetCardShell({
  assetClass,
  icon,
  title,
  subtitle,
  badge,
  headerValue,
  headerAction,
  pnlLabel,
  pnlValue,
  metrics,
  actions,
  footer,
}: {
  assetClass?: GeneralizedAssetClass;
  icon?: ReactNode;
  title: string;
  subtitle: ReactNode;
  badge?: ReactNode;
  headerValue: ReactNode;
  /** Small icon action shown in the header (e.g. manual value/price update). */
  headerAction?: ReactNode;
  pnlLabel?: string;
  pnlValue?: ReactNode;
  metrics: AssetCardMetric[];
  actions?: AssetCardAction[];
  /** Custom action row (e.g. legacy buy/sell/income buttons). */
  footer?: ReactNode;
}) {
  return (
    <div className="flex h-full flex-col overflow-hidden glass rounded-2xl">
      <div className="flex items-center justify-between gap-3 px-4 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          {icon ?? (assetClass ? <GeneralizedAssetIcon assetClass={assetClass} /> : null)}
          <div className="min-w-0">
            <p className="truncate text-sm font-black text-foreground">{title}</p>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-foreground-secondary">
              {subtitle}
            </div>
          </div>
        </div>
        <div className="flex min-w-0 max-w-[58%] flex-col items-end gap-1 text-right">
          <div className="flex items-center gap-1.5">
            {headerAction}
            {badge}
          </div>
          <div className="text-xs font-black text-foreground">{headerValue}</div>
          {pnlLabel || pnlValue ? (
            <div className="flex items-center gap-1 text-[10px] font-bold">
              {pnlLabel ? <span className="text-foreground-secondary">{pnlLabel}</span> : null}
              {pnlValue}
            </div>
          ) : null}
        </div>
      </div>

      <dl className="flex flex-1 flex-col divide-y divide-secondary px-4 py-1 text-xs">
        {metrics.map((metric) => (
          <div key={metric.label} className="flex items-center justify-between gap-3 py-2">
            <dt className="text-foreground-secondary">{metric.label}</dt>
            <dd
              className={cn(
                "min-w-0 text-right font-bold text-foreground",
                metric.tone === "positive" && "text-success",
                metric.tone === "negative" && "text-destructive",
              )}
            >
              {metric.value}
            </dd>
          </div>
        ))}
      </dl>

      {footer ? (
        <div className="mt-3 border-t border-border px-4 pb-4 pt-3 dark:border-border sm:mt-4">{footer}</div>
      ) : actions && actions.length > 0 ? (
        <div className="mt-3 flex gap-2 border-t border-border px-4 pb-4 pt-3 dark:border-border sm:mt-4">
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              onClick={action.onClick}
              title={action.label}
              aria-label={action.label}
              className={cn(
                "glass-soft inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl text-xs font-bold text-foreground transition-all hover:text-primary",
                action.compact ? "w-10 shrink-0 px-0 py-2.5" : "flex-1 px-2 py-2.5"
              )}
            >
              {action.icon}
              {!action.compact && action.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
