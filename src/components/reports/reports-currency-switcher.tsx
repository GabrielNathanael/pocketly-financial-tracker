"use client";

import React from "react";
import { cn } from "@/lib/utils/cn";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface ReportsCurrencySwitcherProps {
  currencies: string[];
  selected: string;
  onChange: (currency: string) => void;
  className?: string;
  /**
   * "segmented" (default): always the sliding segmented control.
   * "dropdownAbove3": segmented for up to 3 currencies, dropdown beyond that.
   */
  variant?: "segmented" | "dropdownAbove3";
}

/**
 * Currency switcher for report charts, built on the shared SegmentedSwitch
 * (portfolio sliding-indicator pattern). Renders nothing for a single
 * currency. Amounts stay native per currency — this only picks the lens.
 */
export function ReportsCurrencySwitcher({
  currencies,
  selected,
  onChange,
  className,
  variant = "segmented",
}: ReportsCurrencySwitcherProps) {
  if (currencies.length <= 1) return null;

  if (variant === "dropdownAbove3" && currencies.length > 3) {
    return (
      <div className={cn("w-[140px]", className)}>
        <Select value={selected} onValueChange={onChange}>
          <SelectTrigger className="h-8 text-[10px] font-mono font-bold">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {currencies.map((cur) => (
              <SelectItem
                key={cur}
                value={cur}
                className="text-[10px] font-mono font-bold"
              >
                {cur}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    );
  }

  return (
    <SegmentedSwitch
      ariaLabel="Currency"
      paddingPx={4}
      gapPx={4}
      containerClassName={cn("glass-soft rounded-xl", className)}
      buttonClassName="px-2.5 py-1.5 min-w-11"
      options={currencies.map((cur) => ({
        value: cur,
        label: cur,
        ariaLabel: cur,
        title: cur,
      }))}
      value={selected}
      onChange={onChange}
    />
  );
}
