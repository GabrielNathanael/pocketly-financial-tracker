"use client";

import type { ReactNode } from "react";
import { Coins, Landmark, LineChart, Package, PiggyBank } from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";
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
}

const CLASS_ICON: Record<GeneralizedAssetClass, typeof Coins> = {
  mutual_fund: LineChart,
  bond: Landmark,
  deposit: PiggyBank,
  gold: Coins,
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

export function ValuationBadge({
  source,
  stale,
  maturityDaysLeft,
}: {
  source: "spot_auto" | "manual" | "par" | "cost_fallback";
  stale: boolean;
  maturityDaysLeft: number | null;
}) {
  const { t, language } = useLanguage();
  const g = t.investments.generalized;
  const isEn = language === "en";
  void isEn;
  if (maturityDaysLeft !== null && maturityDaysLeft <= 30) {
    return (
      <span className="inline-flex items-center rounded-full bg-warning-muted px-2 py-0.5 text-[10px] font-bold text-warning">
        {g.badgeMaturity}
      </span>
    );
  }
  if (source === "spot_auto") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-success-muted px-2 py-0.5 text-[10px] font-bold text-success">
        <span className="h-1.5 w-1.5 rounded-full bg-success" />
        {g.badgeLive}
      </span>
    );
  }
  if (stale) {
    return (
      <span className="inline-flex items-center rounded-full bg-warning-muted px-2 py-0.5 text-[10px] font-bold text-warning">
        {g.badgeStale}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-info-muted px-2 py-0.5 text-[10px] font-bold text-info">
      {g.badgeManual}
    </span>
  );
}

export function AssetCardShell({
  assetClass,
  icon,
  title,
  subtitle,
  badge,
  headerValue,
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
          {badge}
          <div className="text-xs font-black text-foreground">{headerValue}</div>
          {pnlLabel && pnlValue ? (
            <div className="text-[10px] font-bold text-foreground-secondary">{pnlValue}</div>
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
              className="glass-soft inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-xs font-bold text-foreground transition-all hover:text-primary"
            >
              {action.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
