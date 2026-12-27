"use client";

import { Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils/cn";

export function FieldInfo({ text, className }: { text: string; className?: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={text}
          className={cn(
            "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-foreground-secondary transition-colors hover:text-foreground",
            className,
          )}
        >
          <Info className="h-3.5 w-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" className="max-w-[260px] p-3">
        <p className="text-[11px] leading-relaxed text-foreground-secondary">{text}</p>
      </PopoverContent>
    </Popover>
  );
}

export function FieldLabel({
  label,
  hint,
  htmlFor,
  className,
}: {
  label: string;
  hint?: string;
  htmlFor?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-1.5", className)}>
      <label htmlFor={htmlFor} className="text-xs font-bold text-foreground-secondary">
        {label}
      </label>
      {hint ? <FieldInfo text={hint} /> : null}
    </div>
  );
}
