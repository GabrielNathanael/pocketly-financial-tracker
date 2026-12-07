"use client";

import React from "react";
import { cn } from "@/lib/utils/cn";

export interface SegmentedSwitchOption {
  value: string;
  label: React.ReactNode;
  ariaLabel?: string;
  title?: string;
  /** Extra classes on the button while this option is active. */
  activeClassName?: string;
  /** Inline style merged onto the sliding indicator while active. */
  indicatorStyle?: React.CSSProperties;
  /** Extra classes on the sliding indicator while this option is active. */
  indicatorClassName?: string;
}

interface SegmentedSwitchProps {
  options: SegmentedSwitchOption[];
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  /** "inline" sizes to content (equal-length labels); "grid" splits equally. */
  layout?: "inline" | "grid";
  /** Container padding in px; also drives indicator math. Default 4 (p-1). */
  paddingPx?: number;
  /** Gap between segments in px. Default 4 (gap-1). */
  gapPx?: number;
  containerClassName?: string;
  buttonClassName?: string;
  /**
   * Surface class for the sliding indicator. Default "glass".
   * Pass "gloss-strong" for the celestial toggle look. Skipped entirely
   * when the active option provides indicatorStyle (solid semantic fills
   * render flat, without a glass sheen over them).
   */
  indicatorClassName?: string;
  renderOption?: (
    option: SegmentedSwitchOption,
    button: React.ReactNode,
  ) => React.ReactNode;
}

/**
 * Shared segmented switch (portfolio-page pattern): one glass indicator pill
 * slides via transform behind the active segment while buttons only swap
 * text color — switching never repaints a gradient/blur surface, so it
 * cannot flicker. Segments are assumed equal-width (true for short codes,
 * icons, and grid layout).
 */
export function SegmentedSwitch({
  options,
  value,
  onChange,
  ariaLabel,
  layout = "inline",
  paddingPx = 4,
  gapPx = 4,
  containerClassName,
  buttonClassName,
  indicatorClassName = "glass",
  renderOption,
}: SegmentedSwitchProps) {
  if (options.length === 0) return null;

  const activeIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const activeOption = options.find((option) => option.value === value);
  const count = options.length;

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        "relative",
        layout === "grid" ? "grid" : "inline-flex",
        containerClassName,
      )}
      style={{
        padding: paddingPx,
        gap: gapPx,
        gridTemplateColumns:
          layout === "grid"
            ? `repeat(${count}, minmax(0, 1fr))`
            : undefined,
      }}
    >
      {options.some((option) => option.value === value) && (
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute rounded-lg transition-transform duration-200 ease-out",
            activeOption?.indicatorStyle ? "" : indicatorClassName,
            activeOption?.indicatorClassName,
          )}
        style={{
          top: paddingPx,
          bottom: paddingPx,
          left: paddingPx,
          width: `calc((100% - ${paddingPx * 2 + (count - 1) * gapPx}px) / ${count})`,
          transform: `translateX(calc(${activeIndex * 100}% + ${activeIndex * gapPx}px))`,
          ...activeOption?.indicatorStyle,
        }}
        />
      )}
      {options.map((option) => {
        const isActive = option.value === value;
        const button = (
          <button
            type="button"
            onClick={() => onChange(option.value)}
            aria-label={option.ariaLabel}
            aria-pressed={isActive}
            title={option.title ?? option.ariaLabel}
            className={cn(
              "relative z-10 flex items-center justify-center gap-1.5 rounded-lg text-[11px] font-bold leading-4 transition-colors cursor-pointer",
              isActive
                ? "text-foreground"
                : "text-foreground-secondary hover:text-foreground",
              isActive && option.activeClassName,
              buttonClassName,
            )}
          >
            {option.label}
          </button>
        );
        return (
          <React.Fragment key={option.value}>
            {renderOption ? renderOption(option, button) : button}
          </React.Fragment>
        );
      })}
    </div>
  );
}
