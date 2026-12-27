"use client";

import React from "react";
import { cn } from "@/lib/utils/cn";

export interface SegmentedSwitchOption {
  value: string;
  label: React.ReactNode;
  ariaLabel?: string;
  title?: string;
  /** Extra classes on the button (always applied). */
  buttonClassName?: string;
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
  /**
   * Tailwind grid-cols-* classes for layout="grid" (e.g. "grid-cols-2
   * sm:grid-cols-4" for a 2-row mobile / 1-row desktop switcher). When set,
   * the default repeat(count, minmax(0, 1fr)) template is not applied.
   */
  gridColumnsClassName?: string;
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

// Layout effect on the client (measures before paint so the indicator never
// flashes in the wrong place), plain effect during SSR.
const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? React.useLayoutEffect : React.useEffect;

interface IndicatorRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Shared segmented switch (portfolio-page pattern): one glass indicator pill
 * slides behind the active segment while buttons only swap text color —
 * switching never repaints a gradient/blur surface, so it cannot flicker.
 * The indicator is positioned from the active button's measured rect
 * relative to the container, so it stays correct for unequal segment
 * widths and multi-row grids (e.g. grid-cols-2 on mobile).
 */
export function SegmentedSwitch({
  options,
  value,
  onChange,
  ariaLabel,
  layout = "inline",
  gridColumnsClassName,
  paddingPx = 4,
  gapPx = 4,
  containerClassName,
  buttonClassName,
  indicatorClassName = "glass",
  renderOption,
}: SegmentedSwitchProps) {
  const count = options.length;
  const hasActive = options.some((option) => option.value === value);
  const activeIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const activeOption = options.find((option) => option.value === value);

  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const buttonRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const [indicatorRect, setIndicatorRect] =
    React.useState<IndicatorRect | null>(null);

  const measureIndicator = React.useCallback(() => {
    const container = containerRef.current;
    const activeButton = buttonRefs.current[activeIndex];
    if (!container || !activeButton || !hasActive) return;
    // Rect-based (not offsetLeft/Top): renderOption may wrap the button in
    // a positioned element (see ThemeToggle's tooltip wrapper), which would
    // become the button's offsetParent and skew offset-based math.
    const containerRect = container.getBoundingClientRect();
    const buttonRect = activeButton.getBoundingClientRect();
    const next: IndicatorRect = {
      x: buttonRect.left - containerRect.left - container.clientLeft,
      y: buttonRect.top - containerRect.top - container.clientTop,
      width: buttonRect.width,
      height: buttonRect.height,
    };
    setIndicatorRect((prev) =>
      prev &&
      prev.x === next.x &&
      prev.y === next.y &&
      prev.width === next.width &&
      prev.height === next.height
        ? prev
        : next,
    );
  }, [activeIndex, hasActive]);

  useIsomorphicLayoutEffect(() => {
    measureIndicator();
  }, [measureIndicator]);

  // Re-measure when the container or any segment resizes (viewport
  // rotation, breakpoint change, label language switch causing wraps).
  React.useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measureIndicator());
    observer.observe(container);
    buttonRefs.current.forEach((button) => {
      if (button) observer.observe(button);
    });
    return () => observer.disconnect();
  }, [measureIndicator, count]);

  if (count === 0) return null;

  return (
    <div
      ref={containerRef}
      role="group"
      aria-label={ariaLabel}
      className={cn(
        "relative",
        layout === "grid" ? "grid" : "inline-flex",
        gridColumnsClassName,
        containerClassName,
      )}
      style={{
        padding: paddingPx,
        gap: gapPx,
        gridTemplateColumns:
          layout === "grid" && !gridColumnsClassName
            ? `repeat(${count}, minmax(0, 1fr))`
            : undefined,
      }}
    >
      {hasActive && indicatorRect && (
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute left-0 top-0 rounded-lg transition-[transform,width,height] duration-200 ease-out",
            activeOption?.indicatorStyle ? "" : indicatorClassName,
            activeOption?.indicatorClassName,
          )}
          style={{
            width: indicatorRect.width,
            height: indicatorRect.height,
            transform: `translate(${indicatorRect.x}px, ${indicatorRect.y}px)`,
            ...activeOption?.indicatorStyle,
          }}
        />
      )}
      {options.map((option, index) => {
        const isActive = option.value === value;
        const button = (
          <button
            ref={(el) => {
              buttonRefs.current[index] = el;
            }}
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
              option.buttonClassName,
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
