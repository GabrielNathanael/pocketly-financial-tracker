"use client";

import { Coins, LineChart, TrendingUp } from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";
import { cn } from "@/lib/utils/cn";
import type { GeneralizedAssetClass } from "@/lib/investments/asset-math";
import { GeneralizedAssetIcon } from "../cards/asset-card-shell";

export type PickerClass =
  | "stock"
  | "crypto"
  | "etf"
  | GeneralizedAssetClass;

const LEGACY_ICON_BG: Record<string, string> = {
  stock: "asset-icon-stock",
  crypto: "asset-icon-crypto",
  etf: "asset-icon-etf",
};

export function AssetClassPicker({
  onPick,
  lastUsed,
}: {
  onPick: (assetClass: PickerClass) => void;
  lastUsed?: string | null;
}) {
  const { t } = useLanguage();
  const g = t.investments.generalized;
  const i18n = t.investments;

  const items: Array<{
    value: PickerClass;
    label: string;
    icon: React.ReactNode;
  }> = [
    {
      value: "stock",
      label: i18n.stock,
      icon: (
        <span className={cn("flex h-9 w-9 items-center justify-center rounded-full border", LEGACY_ICON_BG.stock)}>
          <TrendingUp className="h-4 w-4" />
        </span>
      ),
    },
    {
      value: "crypto",
      label: i18n.cryptoAsset,
      icon: (
        <span className={cn("flex h-9 w-9 items-center justify-center rounded-full border", LEGACY_ICON_BG.crypto)}>
          <Coins className="h-4 w-4" />
        </span>
      ),
    },
    {
      value: "etf",
      label: i18n.etf.title,
      icon: (
        <span className={cn("flex h-9 w-9 items-center justify-center rounded-full border", LEGACY_ICON_BG.etf)}>
          <LineChart className="h-4 w-4" />
        </span>
      ),
    },
    {
      value: "mutual_fund",
      label: g.classes.mutual_fund,
      icon: <GeneralizedAssetIcon assetClass="mutual_fund" />,
    },
    {
      value: "bond",
      label: g.classes.bond,
      icon: <GeneralizedAssetIcon assetClass="bond" />,
    },
    {
      value: "deposit",
      label: g.classes.deposit,
      icon: <GeneralizedAssetIcon assetClass="deposit" />,
    },
    {
      value: "gold",
      label: g.classes.gold,
      icon: <GeneralizedAssetIcon assetClass="gold" />,
    },
    {
      value: "other",
      label: g.classes.other,
      icon: <GeneralizedAssetIcon assetClass="other" />,
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div>
        <p className="text-sm font-black text-foreground">{g.pickClassTitle}</p>
        <p className="mt-0.5 text-[11px] text-foreground-secondary">
          {g.pickClassSubtitle}
        </p>
      </div>
      {lastUsed ? (
        <p className="text-[11px] font-bold text-foreground-secondary">
          {g.lastUsed}:{" "}
          <span className="text-foreground">
            {items.find((item) => item.value === lastUsed)?.label ?? lastUsed}
          </span>
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        {items.map((item) => (
          <button
            key={item.value}
            type="button"
            onClick={() => onPick(item.value)}
            className={cn(
              "glass flex min-h-16 flex-col items-start gap-2 rounded-2xl px-3 py-3 text-left transition-colors hover:bg-surface-muted",
              lastUsed === item.value && "ring-1 ring-border-strong",
            )}
          >
            {item.icon}
            <span className="text-xs font-black text-foreground">{item.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
