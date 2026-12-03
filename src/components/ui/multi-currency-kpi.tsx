"use client";

import { useMemo } from "react";
import { formatCurrency } from "@/lib/utils/currency";
import { usePreferredCurrency } from "@/lib/storage/preferred-currency";
import { maskCurrency } from "@/lib/storage/privacy-mode";
import { cn } from "@/lib/utils/cn";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export function MultiCurrencyKpi({
  byCurrency,
  isPrivate,
  compact = false,
  showSign = false,
  prefix = "",
  suffix = "",
  align = "start",
  className,
  valueClassName,
  maxVisible = 2,
  moreLabel,
}: {
  byCurrency: Record<string, number>;
  isPrivate: boolean;
  compact?: boolean;
  showSign?: boolean;
  prefix?: string;
  suffix?: string;
  align?: "start" | "end";
  className?: string;
  valueClassName?: string;
  /** Max currencies shown before collapsing into popover. All remain visible in popover. */
  maxVisible?: number;
  moreLabel?: (count: number) => string;
}) {
  const preferredCurrency = usePreferredCurrency();
  const entries = useMemo(
    () =>
      Object.entries(byCurrency)
        .filter(([, v]) => Math.abs(v) > 0.000001)
        .sort((a, b) => {
          if (a[0] === preferredCurrency) return -1;
          if (b[0] === preferredCurrency) return 1;
          return Math.abs(b[1]) - Math.abs(a[1]) || a[0].localeCompare(b[0]);
        }),
    [byCurrency, preferredCurrency],
  );

  if (entries.length === 0) {
    return <span className={className}>-</span>;
  }

  const shouldCollapse = entries.length > maxVisible;
  const visible = shouldCollapse ? entries.slice(0, maxVisible) : entries;
  const hiddenCount = entries.length - maxVisible;
  const moreText = moreLabel ? moreLabel(hiddenCount) : `+${hiddenCount}`;

  const renderValue = (cur: string, val: number, valueCompact = compact) => {
    const sign = showSign && val > 0 ? "+" : "";
    return `${prefix}${sign}${maskCurrency(formatCurrency(val, cur, { compact: valueCompact }), isPrivate)}${suffix}`;
  };

  return (
    <span
      className={cn(
        "flex flex-col gap-0.5 min-w-0",
        align === "end" ? "items-end" : "items-start",
        className,
      )}
    >
      {visible.map(([cur, val]) => (
        <span
          key={cur}
          className={cn("block max-w-full truncate leading-tight tnum", valueClassName)}
          title={renderValue(cur, val, false)}
        >
          {renderValue(cur, val)}
        </span>
      ))}
      {shouldCollapse && (
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              onClick={(e) => e.stopPropagation()}
              className={cn(
                "pointer-events-auto inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold text-foreground-secondary hover:text-foreground glass-soft border border-border/60 cursor-pointer leading-tight tnum",
                align === "end" ? "self-end" : "self-start",
              )}
            >
              {moreText}
            </button>
          </PopoverTrigger>
          <PopoverContent align={align === "end" ? "end" : "start"} className="w-auto min-w-[180px] max-w-[min(320px,calc(100vw-2rem))] p-2">
            <div className="flex flex-col gap-1">
              {entries.map(([cur, val]) => (
                <div key={cur} className="flex items-center justify-between gap-4 rounded-md px-2 py-1.5 text-xs">
                  <span className="font-semibold text-foreground-secondary">{cur}</span>
                  <span className="font-bold font-mono text-foreground tnum whitespace-nowrap">
                    {renderValue(cur, val, false)}
                  </span>
                </div>
              ))}
            </div>
          </PopoverContent>
        </Popover>
      )}
    </span>
  );
}

export function CompactCurrencyList({
  byCurrency,
  isPrivate,
  className,
  valueClassName,
  maxVisible = 2,
  moreLabel,
}: {
  byCurrency: Record<string, number>;
  isPrivate: boolean;
  className?: string;
  valueClassName?: string;
  moreLabel?: (count: number) => string;
  maxVisible?: number;
}) {
  const preferredCurrency = usePreferredCurrency();
  const entries = useMemo(
    () =>
      Object.entries(byCurrency)
        .filter(([, v]) => Math.abs(v) > 0.000001)
        .sort((a, b) => {
          if (a[0] === preferredCurrency) return -1;
          if (b[0] === preferredCurrency) return 1;
          return Math.abs(b[1]) - Math.abs(a[1]) || a[0].localeCompare(b[0]);
        }),
    [byCurrency, preferredCurrency],
  );

  if (entries.length === 0) {
    return <span className={className}>-</span>;
  }

  const shouldCollapse = entries.length > maxVisible;
  const visible = shouldCollapse ? entries.slice(0, maxVisible) : entries;
  const hiddenCount = entries.length - maxVisible;
  const moreText = moreLabel ? moreLabel(hiddenCount) : `+${hiddenCount}`;

  return (
    <span className={cn("flex flex-col items-end gap-0.5 min-w-0", className)}>
      {visible.map(([cur, val]) => (
        <span
          key={cur}
          className={cn(
            "text-xs font-bold font-mono text-foreground tnum whitespace-nowrap leading-tight max-w-full truncate",
            valueClassName,
          )}
          title={maskCurrency(formatCurrency(val, cur, { compact: false }), isPrivate)}
        >
          {maskCurrency(formatCurrency(val, cur), isPrivate)}
        </span>
      ))}
      {shouldCollapse && (
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              onClick={(e) => e.stopPropagation()}
              className="pointer-events-auto inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold text-foreground-secondary hover:text-foreground glass-soft border border-border/60 cursor-pointer leading-tight tnum"
            >
              {moreText}
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-auto min-w-[180px] max-w-[min(320px,calc(100vw-2rem))] p-2">
            <div className="flex flex-col gap-1">
              {entries.map(([cur, val]) => (
                <div key={cur} className="flex items-center justify-between gap-4 rounded-md px-2 py-1.5 text-xs">
                  <span className="font-semibold text-foreground-secondary">{cur}</span>
                  <span className="font-bold font-mono text-foreground tnum whitespace-nowrap">
                    {maskCurrency(formatCurrency(val, cur, { compact: false }), isPrivate)}
                  </span>
                </div>
              ))}
            </div>
          </PopoverContent>
        </Popover>
      )}
    </span>
  );
}
