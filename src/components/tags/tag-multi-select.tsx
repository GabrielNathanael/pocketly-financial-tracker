"use client";

import { useMemo, useState } from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { Check, ChevronDown, Hash, Search, X } from "lucide-react";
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

  const handleOpenChange = (next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next);
    onOpenChange?.(next);
    if (!next) setQuery("");
  };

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
    <div className="relative w-full">
      <PopoverPrimitive.Root open={open} onOpenChange={handleOpenChange}>
        <PopoverPrimitive.Trigger asChild>
          <button
            type="button"
            className="flex w-full min-w-0 items-center justify-between gap-2 overflow-hidden rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold text-foreground glass transition-colors hover:glass-soft focus:border-border-strong focus:outline-none"
          >
            <span className="flex min-w-0 flex-1 items-center gap-2 truncate">
              {prefix === "#" && (
                <Hash className="h-3.5 w-3.5 shrink-0 text-foreground-secondary" />
              )}
              <span className="truncate">
                {selectedLabels.length > 0
                  ? selectedLabels.join(mode === "all" ? " + " : " / ")
                  : label}
              </span>
            </span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-foreground-secondary" />
          </button>
        </PopoverPrimitive.Trigger>

        <PopoverPrimitive.Portal>
          <PopoverPrimitive.Content
            align="start"
            sideOffset={4}
            onOpenAutoFocus={(event) => event.preventDefault()}
            className="glass-strong z-50 w-[var(--radix-popover-trigger-width)] min-w-52 max-w-sm overflow-hidden rounded-xl p-1 text-foreground animate-in fade-in-0 zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2"
          >
            <div className="mb-1 border-b border-border p-1 pb-1.5">
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2.5 z-10 h-3.5 w-3.5 text-foreground-secondary" />
                <input
                  type="text"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={searchPlaceholder}
                  className="w-full rounded-md py-1 pl-8 pr-7 text-xs text-foreground glass placeholder:text-foreground-secondary transition-all focus:border-border-strong focus:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    className="absolute right-2 rounded p-0.5 text-foreground-secondary hover:text-foreground"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>

            {showMode && (
              <div className="mb-1 flex gap-1 rounded-lg p-0.5 glass-soft">
                <button
                  type="button"
                  onClick={() => onChange(tags, "any")}
                  className={cn(
                    "flex-1 rounded-md px-2 py-1 text-[11px] font-bold",
                    mode === "any"
                      ? "text-foreground glass"
                      : "text-foreground-secondary",
                  )}
                >
                  {anyLabel}
                </button>
                <button
                  type="button"
                  onClick={() => onChange(tags, "all")}
                  className={cn(
                    "flex-1 rounded-md px-2 py-1 text-[11px] font-bold",
                    mode === "all"
                      ? "text-foreground glass"
                      : "text-foreground-secondary",
                  )}
                >
                  {allLabel}
                </button>
              </div>
            )}

            <div className="flex max-h-60 flex-col gap-0.5 overflow-y-auto p-0.5">
              {filtered.length === 0 ? (
                <div className="py-4 text-center text-xs text-foreground-secondary">
                  {searchPlaceholder}
                </div>
              ) : (
                filtered.map((option) => {
                  const checked = tags.includes(option.value);
                  return (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => toggle(option.value)}
                      className={cn(
                        "relative flex w-full cursor-pointer select-none items-center gap-2 rounded-md py-1.5 pl-2.5 pr-2.5 text-left text-xs outline-none transition-colors",
                        checked
                          ? "font-semibold gloss-strong"
                          : "text-foreground hover:glass-soft",
                      )}
                    >
                      <span
                        className={cn(
                          "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                          checked
                            ? "border-primary/20 gloss-strong"
                            : "border-border",
                        )}
                      >
                        {checked && <Check className="h-3 w-3" />}
                      </span>
                      <span className="truncate font-semibold">
                        {prefix}
                        {option.label}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
      </PopoverPrimitive.Root>
    </div>
  );
}
