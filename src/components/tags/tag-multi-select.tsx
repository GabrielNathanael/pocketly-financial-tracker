"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Hash } from "lucide-react";
import { cn } from "@/lib/utils/cn";

interface Props {
  tags: string[];
  mode: "any" | "all";
  options: Array<{ value: string; label: string }>;
  onChange: (tags: string[], mode: "any" | "all") => void;
  label: string;
  anyLabel: string;
  allLabel: string;
  searchPlaceholder: string;
  showMode?: boolean;
  /** Terkontrol: cuma satu dropdown boleh terbuka di halaman. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Awalan tampilan untuk tiap label (mis. "#" untuk tag). Default kosong. */
  prefix?: string;
}

export function TagMultiSelect({
  tags,
  mode,
  options,
  onChange,
  label,
  anyLabel,
  allLabel,
  searchPlaceholder,
  showMode = true,
  open: controlledOpen,
  onOpenChange,
  prefix = "",
}: Props) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next);
    onOpenChange?.(next);
  };

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, controlledOpen]);

  const filtered = useMemo(
    () =>
      options.filter((option) =>
        option.label.toLowerCase().includes(query.trim().toLowerCase()),
      ),
    [options, query],
  );

  // Tampilkan label opsi, bukan value (UUID kategori), dan awalan # cukup sekali.
  const selectedLabels = useMemo(
    () =>
      tags.map((value) => {
        const match = options.find((option) => option.value === value);
        return `${prefix}${match?.label ?? value}`;
      }),
    [tags, options, prefix],
  );

  const toggle = (value: string) => {
    onChange(
      tags.includes(value) ? tags.filter((item) => item !== value) : [...tags, value],
      mode,
    );
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className={cn(
          "flex w-full items-center justify-between gap-2 rounded-lg border bg-surface px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-canvas sm:py-2",
          tags.length > 0 ? "border-primary" : "border-border",
        )}
      >
        <span className="flex items-center gap-1.5 truncate">
          {prefix === "#" && <Hash className="h-3.5 w-3.5 shrink-0" />}
          <span className="truncate">
            {selectedLabels.length > 0
              ? selectedLabels.join(mode === "all" ? " + " : " / ")
              : label}
          </span>
        </span>
        <ChevronDown className={cn("h-3.5 w-3.5 shrink-0 transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div className="absolute z-30 mt-1.5 w-full rounded-xl border border-border bg-surface p-2 shadow-lg">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={searchPlaceholder}
            className="mb-2 w-full rounded-lg border border-border bg-canvas px-2.5 py-1.5 text-xs outline-none"
          />
          {showMode && <div className="mb-2 flex gap-1 rounded-lg bg-secondary p-0.5">
            <button
              type="button"
              onClick={() => onChange(tags, "any")}
              className={cn(
                "flex-1 rounded-md px-2 py-1 text-[11px] font-bold",
                mode === "any" ? "bg-surface text-foreground" : "text-foreground-muted",
              )}
            >
              {anyLabel}
            </button>
            <button
              type="button"
              onClick={() => onChange(tags, "all")}
              className={cn(
                "flex-1 rounded-md px-2 py-1 text-[11px] font-bold",
                mode === "all" ? "bg-surface text-foreground" : "text-foreground-muted",
              )}
            >
              {allLabel}
            </button>
          </div>}
          <div className="max-h-56 overflow-y-auto">
            {filtered.map((option) => {
              const checked = tags.includes(option.value);
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => toggle(option.value)}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-secondary"
                >
                  <span
                    className={cn(
                      "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                      checked ? "border-primary bg-primary text-primary-foreground" : "border-border",
                    )}
                  >
                    {checked && <Check className="h-3 w-3" />}
                  </span>
                  <span className="truncate font-semibold">{prefix}{option.label}</span>
                </button>
              );
            })}
            {filtered.length === 0 && (
              <p className="px-2 py-3 text-center text-xs text-foreground-muted">
                {searchPlaceholder}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
