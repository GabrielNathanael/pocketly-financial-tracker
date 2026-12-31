"use client";

import { useState, type ReactNode } from "react";
import { ArrowUpRight, Bitcoin, HandCoins, LineChart, Plus, TrendingUp } from "lucide-react";

import { useLanguage } from "@/lib/i18n/language-context";
import { cn } from "@/lib/utils/cn";

/**
 * Clean Horizontal Slider powered by Radix UI with 25% Interval Dots and Thumb-locked Floating Tooltip
 */
export function PercentageSlider({
  value,
  onChange,
  disabled = false,
  hint,
}: {
  value: number;
  onChange: (val: number) => void;
  disabled?: boolean;
  hint?: string;
}) {
  const dots = [0, 25, 50, 75, 100];
  const safeValue = Math.min(100, Math.max(0, value));

  return (
    <div
      className={cn(
        "w-full pt-6 pb-1",
        disabled && "opacity-40 pointer-events-none",
      )}
    >
      <div className="relative w-full">
        {/* Floating tooltip above thumb */}
        <div
          className="pointer-events-none absolute -top-7 whitespace-nowrap rounded-md bg-surface-inverse px-1.5 py-0.5 font-mono text-[10px] font-black text-foreground-inverse shadow-xs"
          style={{
            left: `${safeValue}%`,
            transform: `translateX(${safeValue === 0 ? "0%" : safeValue === 100 ? "-100%" : "-50%"})`,
          }}
        >
          {safeValue}%
        </div>

        {/* Track background */}
        <div className="relative h-1.5 w-full rounded-full celestial-bar-track">
          {/* Filled range */}
          <div
            className="absolute h-full rounded-full celestial-bar-success"
            style={{ width: `${safeValue}%` }}
          />
        </div>

        {/* Dot markers (decorative, clickable) */}
        {dots.map((dot) => (
          <button
            key={dot}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onChange(dot);
            }}
            className={cn(
              "absolute top-0 -translate-y-1/4 h-2.5 w-2.5 rounded-full border-2 transition-all cursor-pointer z-10",
              safeValue >= dot
                ? "border-success bg-surface"
                : "glass-soft",
            )}
            style={{
              left: `calc(${dot}% - ${dot === 0 ? "0px" : dot === 100 ? "10px" : "5px"})`,
            }}
            title={`${dot}%`}
          />
        ))}

        {/* Native range input — sits on top, invisible, handles drag */}
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={safeValue}
          onChange={(e) => onChange(Number(e.target.value))}
          className="absolute inset-0 w-full opacity-0 cursor-grab active:cursor-grabbing z-20 h-full"
          style={{ margin: 0 }}
        />

        <div
          className="absolute top-0 -translate-y-1/4 z-10 h-4 w-4 rounded-full border-2 border-surface celestial-bar-success shadow-md pointer-events-none"
          style={{
            left: `calc(${safeValue}% - ${safeValue === 0 ? "0px" : safeValue === 100 ? "16px" : "8px"})`,
          }}
        />
      </div>

      {/* Label row */}
      <div className="relative mt-2 h-4 text-[9px] font-bold text-foreground-secondary">
        {disabled && hint ? (
          <span className="italic">{hint}</span>
        ) : (
          dots.map((dot) => (
            <button
              key={dot}
              type="button"
              onClick={() => onChange(dot)}
              className="absolute cursor-pointer transition-colors hover:text-foreground"
              style={{
                left: `${dot}%`,
                transform: `translateX(${dot === 0 ? "0%" : dot === 100 ? "-100%" : "-50%"})`,
              }}
            >
              {dot}%
            </button>
          ))
        )}
      </div>
    </div>
  );
}

export function formatCryptoQuantity(value: number | string): string {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return "—";
  return numericValue.toFixed(8).replace(/\.?0+$/, "");
}

export function Summary({
  label,
  value,
  tone = "neutral",
  className,
}: {
  label: string;
  value: ReactNode;
  tone?: "neutral" | "positive" | "negative";
  className?: string;
}) {
  return (
    <div className={cn("glass min-w-0 overflow-hidden rounded-2xl p-3 sm:p-4", className)}>
      <p className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
        {label}
      </p>
      <div
        className={cn(
          "mt-1 min-w-0 break-words font-mono text-sm font-black leading-tight tabular-nums sm:text-base",
          tone === "positive"
            ? "text-success"
            : tone === "negative"
              ? "text-destructive"
              : "text-foreground",
        )}
      >
        {value}
      </div>
    </div>
  );
}

export function AssetLogo({
  kind,
  symbol,
}: {
  kind: "stock" | "crypto" | "etf";
  symbol: string;
}) {
  const [hasError, setHasError] = useState(false);
  const normalizedSymbol = symbol.trim().toLowerCase();
  const publishableKey = process.env.NEXT_PUBLIC_LOGO_DEV_PUBLISHABLE_KEY;
  const identifier =
    kind === "stock" ? `${normalizedSymbol}.jk` : normalizedSymbol;
  const logoUrl = publishableKey
    ? `https://img.logo.dev/${kind === "crypto" ? "crypto" : "ticker"}/${encodeURIComponent(identifier)}?token=${encodeURIComponent(publishableKey)}`
    : null;

  return (
    <div
      className={cn(
        "flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full shadow-2xs border sm:h-9 sm:w-9",
        kind === "stock"
          ? "asset-icon-stock"
          : kind === "crypto"
            ? "asset-icon-crypto"
            : "asset-icon-etf",
      )}
    >
      {!hasError && logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={logoUrl}
          alt=""
          className="h-full w-full object-cover"
          onError={() => setHasError(true)}
        />
      ) : kind === "crypto" ? (
        <Bitcoin className="h-4 w-4 sm:h-5 sm:w-5" />
      ) : kind === "etf" ? (
        <LineChart className="h-4 w-4 sm:h-5 sm:w-5" />
      ) : (
        <TrendingUp className="h-4 w-4 sm:h-5 sm:w-5" />
      )}
    </div>
  );
}

export function AssetActions({
  onBuy,
  onSell,
  onIncome,
  incomeLabel,
}: {
  onBuy: () => void;
  onSell: () => void;
  onIncome?: () => void;
  incomeLabel?: string;
}) {
  const { t, language } = useLanguage();
  const isEn = language === "en";
  return (
    <div className="flex gap-2">
      <button
        type="button"
        onClick={onBuy}
        className="glass-soft inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold text-foreground transition-all hover:text-primary sm:min-h-11"
      >
        <Plus className="h-3.5 w-3.5" />
        {t.investments.buy}
      </button>
      <button
        type="button"
        onClick={onSell}
        className="glass-soft inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold text-foreground transition-all hover:text-primary sm:min-h-11"
      >
        <ArrowUpRight className="h-3.5 w-3.5" />
        {t.investments.sell}
      </button>
      {onIncome && (
        <button
          type="button"
          onClick={onIncome}
          className="glass-soft inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold text-foreground transition-all hover:text-primary sm:min-h-11"
        >
          <HandCoins className="h-3.5 w-3.5" />
          {incomeLabel ?? (isEn ? "Income" : "Income")}
        </button>
      )}
    </div>
  );
}
