"use client";

import * as React from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { Check, ChevronDown, Plus, Search, X } from "lucide-react";
import { DynamicIcon } from "@/components/ui/dynamic-icon";
import { cn } from "@/lib/utils/cn";

export interface SearchableSelectOption {
  value: string;
  label: string;
  icon?: string;
  iconColor?: string;
  badge?: string;
  description?: string;
  disabled?: boolean;
}

export interface SearchableSelectProps {
  value?: string;
  onValueChange: (value: string) => void;
  options: SearchableSelectOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  className?: string;
  triggerClassName?: string;
  contentClassName?: string;
  align?: "start" | "center" | "end";
  sideOffset?: number;
  showSearch?: boolean;
  minSearchItems?: number;
  /** Opsional: kontrol eksternal supaya cuma satu dropdown terbuka di halaman. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /**
   * Izinkan teks ketikan di search box dipakai sebagai value walau tidak ada
   * di options (perilaku seperti datalist: bebas, dengan saran dari list).
   * Mengaktifkan ini selalu menampilkan search box agar teks bisa diketik.
   */
  allowCustomValue?: boolean;
  /** Label baris custom; `{value}` diganti teks ketikan. Default: Gunakan "{value}". */
  customValueLabel?: string;
}

export function SearchableSelect({
  value,
  onValueChange,
  options,
  placeholder = "Pilih...",
  searchPlaceholder = "Cari...",
  emptyText = "Tidak ditemukan",
  disabled = false,
  className,
  triggerClassName,
  contentClassName,
  align = "start",
  sideOffset = 4,
  showSearch = true,
  minSearchItems = 5,
  open: controlledOpen,
  onOpenChange,
  allowCustomValue = false,
  customValueLabel,
}: SearchableSelectProps) {
  const [internalOpen, setInternalOpen] = React.useState(false);
  const open = controlledOpen ?? internalOpen;
  const [search, setSearch] = React.useState("");

  const handleOpenChange = (nextOpen: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(nextOpen);
    onOpenChange?.(nextOpen);
    if (!nextOpen) {
      setSearch("");
    }
  };

  const selectedOption = options.find((opt) => opt.value === value);

  const trimmedSearch = search.trim();
  const hasExactMatch =
    trimmedSearch !== "" &&
    options.some(
      (opt) =>
        opt.value.toLowerCase() === trimmedSearch.toLowerCase() ||
        opt.label.toLowerCase() === trimmedSearch.toLowerCase(),
    );
  const showCustomOption =
    allowCustomValue && trimmedSearch !== "" && !hasExactMatch;
  const customLabel = customValueLabel
    ? customValueLabel.replace("{value}", trimmedSearch)
    : `Gunakan "${trimmedSearch}"`;

  // Filter options based on search query
  const filteredOptions = React.useMemo(() => {
    if (!search.trim()) return options;
    const q = search.toLowerCase().trim();
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.badge && opt.badge.toLowerCase().includes(q)) ||
        (opt.description && opt.description.toLowerCase().includes(q)),
    );
  }, [options, search]);

  const shouldRenderSearch =
    showSearch && (allowCustomValue || options.length >= minSearchItems);

  return (
    <div className={cn("relative w-full", className)}>
      <PopoverPrimitive.Root open={open} onOpenChange={handleOpenChange}>
        <PopoverPrimitive.Trigger asChild disabled={disabled}>
          <button
            type="button"
            className={cn(
              "flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs font-semibold glass text-foreground hover:glass-soft focus:outline-none focus:border-border-strong transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 w-full min-w-0 overflow-hidden text-left",
              triggerClassName,
            )}
          >
            <div className="flex items-center gap-2 min-w-0 flex-1 whitespace-normal">
              {selectedOption?.icon && (
                <DynamicIcon
                  name={selectedOption.icon}
                  className={cn(
                    "w-3.5 h-3.5 shrink-0",
                    selectedOption.iconColor || "text-foreground",
                  )}
                />
              )}
              <span className="min-w-0 whitespace-normal break-words leading-snug">
                {selectedOption
                  ? selectedOption.label
                  : allowCustomValue && value
                    ? value
                    : placeholder}
              </span>
              {selectedOption?.badge && (
                <span className="text-[10px] font-mono text-foreground-secondary shrink-0">
                  {selectedOption.badge}
                </span>
              )}
            </div>

            <ChevronDown className="w-3.5 h-3.5 text-foreground-secondary shrink-0" />
          </button>
        </PopoverPrimitive.Trigger>

        <PopoverPrimitive.Portal>
          <PopoverPrimitive.Content
            align={align}
            sideOffset={sideOffset}
            // CRITICAL: onOpenAutoFocus prevents autofocusing search bar so keyboard doesn't pop up immediately
            onOpenAutoFocus={(e) => e.preventDefault()}
            className={cn(
              "glass-strong z-50 w-[var(--radix-popover-trigger-width)] min-w-52 max-w-sm rounded-xl text-foreground p-1 overflow-hidden animate-in fade-in-0 zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2",
              contentClassName,
            )}
          >
            {/* Optional Non-autofocused Search Input */}
            {shouldRenderSearch && (
              <div className="p-1 pb-1.5 mb-1 border-b border-border">
                <div className="relative flex items-center">
                  <Search className="z-10 w-3.5 h-3.5 absolute left-2.5 text-foreground-secondary pointer-events-none" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={searchPlaceholder}
                    className="w-full pl-8 pr-7 py-1 rounded-md text-xs glass focus:border-border-strong text-foreground placeholder:text-foreground-secondary focus:outline-none transition-all"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch("")}
                      className="absolute right-2 p-0.5 text-foreground-secondary hover:text-foreground rounded cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Options List */}
            <div className="max-h-60 overflow-y-auto flex flex-col gap-0.5 p-0.5">
              {showCustomOption && (
                <button
                  type="button"
                  onClick={() => {
                    onValueChange(trimmedSearch);
                    handleOpenChange(false);
                  }}
                  className="relative flex w-full cursor-pointer select-none items-center gap-2 rounded-md py-1.5 pl-2.5 pr-2.5 text-left text-xs font-semibold outline-none transition-colors text-foreground hover:glass-soft"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0 text-foreground-secondary" />
                  <span className="whitespace-normal break-words">{customLabel}</span>
                </button>
              )}
              {filteredOptions.length === 0 && !showCustomOption ? (
                <div className="py-4 text-center text-xs text-foreground-secondary">
                  {emptyText}
                </div>
              ) : (
                filteredOptions.map((opt) => {
                  const isSelected = opt.value === value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={opt.disabled}
                      onClick={() => {
                        onValueChange(opt.value);
                        handleOpenChange(false);
                      }}
                      className={cn(
                        "relative flex w-full cursor-pointer select-none items-center rounded-md py-1.5 pl-7 pr-2.5 text-xs outline-none transition-colors text-left disabled:pointer-events-none disabled:opacity-50",
                        isSelected
                          ? "gloss-strong font-semibold"
                          : "text-foreground hover:glass-soft",
                      )}
                    >
                      {/* Checkmark Indicator */}
                      <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
                        {isSelected && (
                          <Check className="h-3.5 w-3.5" />
                        )}
                      </span>

                      {/* Icon */}
                      {opt.icon && (
                        <DynamicIcon
                          name={opt.icon}
                          className={cn(
                            "w-3.5 h-3.5 mr-2 shrink-0",
                            isSelected
                              ? ""
                              : opt.iconColor || "text-foreground-secondary",
                          )}
                        />
                      )}

                      {/* Label and Badge */}
                      <div className="flex items-center justify-between gap-2 min-w-0 flex-1">
                        <span className="whitespace-normal break-words">{opt.label}</span>
                        {opt.badge && (
                          <span
                            className={cn(
                              "text-[10px] font-mono shrink-0",
                              isSelected
                                ? ""
                                : "text-foreground-secondary",
                            )}
                          >
                            {opt.badge}
                          </span>
                        )}
                      </div>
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
