"use client";

import { cn } from "@/lib/utils/cn";

interface SwitchToggleProps {
  checked: boolean;
  onToggle: () => void;
  label: string;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
  className?: string;
}

/**
 * Label + switch used for binary form opt-ins (split payment, bulk entry).
 * The track uses the celestial `gloss-strong` surface when on — the same
 * treatment as the active bulk-mode chip — and a neutral track when off.
 */
export function SwitchToggle({
  checked,
  onToggle,
  label,
  disabled = false,
  title,
  ariaLabel,
  className,
}: SwitchToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel ?? label}
      title={title}
      onClick={onToggle}
      disabled={disabled}
      className={cn(
        "flex min-h-9 cursor-pointer items-center gap-2 pl-2 disabled:opacity-50",
        className,
      )}
    >
      <span className="text-[11px] font-bold text-foreground">{label}</span>
      <span
        aria-hidden="true"
        className={cn(
          "relative h-6 w-11 shrink-0 rounded-full transition-colors",
          checked ? "gloss-strong" : "bg-foreground/15",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 h-5 w-5 rounded-full bg-white shadow ring-1 ring-foreground/20 transition-all",
            checked ? "left-[22px]" : "left-0.5",
          )}
        />
      </span>
    </button>
  );
}
