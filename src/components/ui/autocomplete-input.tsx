"use client";

import * as React from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { cn } from "@/lib/utils/cn";

export interface AutocompleteInputProps {
  value: string;
  onValueChange: (value: string) => void;
  /** Existing values offered as recommendations while typing. */
  suggestions: string[];
  placeholder?: string;
  suggestionsLabel?: string;
  disabled?: boolean;
  id?: string;
  name?: string;
  className?: string;
  inputClassName?: string;
  maxSuggestions?: number;
  "aria-label"?: string;
}

/**
 * Editable combobox (WAI-ARIA APG "Editable Combobox With List Autocomplete"):
 * a free-text input that recommends previously used values. Typed text is
 * always kept as the value unless a suggestion is explicitly chosen.
 */
export function AutocompleteInput({
  value,
  onValueChange,
  suggestions,
  placeholder,
  suggestionsLabel,
  disabled = false,
  id,
  name,
  className,
  inputClassName,
  maxSuggestions = 8,
  "aria-label": ariaLabel,
}: AutocompleteInputProps) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const anchorRef = React.useRef<HTMLDivElement>(null);
  const listboxId = React.useId();
  const [open, setOpen] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState(-1);

  const filtered = React.useMemo(() => {
    const query = value.trim().toLowerCase();
    const unique = Array.from(
      new Map(
        suggestions
          .map((s) => s.trim())
          .filter(Boolean)
          .map((s) => [s.toLowerCase(), s]),
      ).values(),
    );
    return unique
      .filter((s) => s.toLowerCase() !== query)
      .filter((s) => !query || s.toLowerCase().includes(query))
      .sort((a, b) => {
        const aPrefix = query && a.toLowerCase().startsWith(query) ? 0 : 1;
        const bPrefix = query && b.toLowerCase().startsWith(query) ? 0 : 1;
        return aPrefix - bPrefix;
      })
      .slice(0, maxSuggestions);
  }, [suggestions, value, maxSuggestions]);

  const showList = open && filtered.length > 0;
  const optionId = (index: number) => `${listboxId}-option-${index}`;

  React.useEffect(() => {
    if (!showList || activeIndex < 0) return;
    document
      .getElementById(`${listboxId}-option-${activeIndex}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, showList, listboxId]);

  const closeList = () => {
    setOpen(false);
    setActiveIndex(-1);
  };

  const selectSuggestion = (suggestion: string) => {
    onValueChange(suggestion);
    closeList();
    inputRef.current?.focus();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (filtered.length === 0) return;
        if (!showList) {
          setOpen(true);
          setActiveIndex(0);
        } else {
          setActiveIndex((index) => Math.min(filtered.length - 1, index + 1));
        }
        break;
      case "ArrowUp":
        event.preventDefault();
        if (filtered.length === 0) return;
        if (!showList) {
          setOpen(true);
          setActiveIndex(filtered.length - 1);
        } else {
          setActiveIndex((index) => Math.max(0, index - 1));
        }
        break;
      case "Enter":
        if (showList && activeIndex >= 0 && activeIndex < filtered.length) {
          event.preventDefault();
          selectSuggestion(filtered[activeIndex]);
        } else {
          closeList();
        }
        break;
      case "Escape":
        if (showList) {
          event.preventDefault();
          closeList();
        }
        break;
      case "Tab":
        closeList();
        break;
    }
  };

  const query = value.trim();

  return (
    <PopoverPrimitive.Root
      open={showList}
      onOpenChange={(next) => {
        if (!next) closeList();
      }}
    >
      <PopoverPrimitive.Anchor asChild>
        <div ref={anchorRef} className={cn("relative w-full", className)}>
          <input
            ref={inputRef}
            id={id}
            name={name}
            type="text"
            role="combobox"
            aria-label={ariaLabel}
            aria-expanded={showList}
            aria-controls={showList ? listboxId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={
              showList && activeIndex >= 0 ? optionId(activeIndex) : undefined
            }
            autoComplete="off"
            disabled={disabled}
            value={value}
            placeholder={placeholder}
            onChange={(event) => {
              onValueChange(event.target.value);
              setActiveIndex(-1);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => {
              // Defer close so mobile click/tap on a suggestion can register first.
              window.setTimeout(closeList, 0);
            }}
            onKeyDown={handleKeyDown}
            className={cn(
              "w-full glass text-foreground rounded-lg px-3.5 py-2.5 text-sm transition-colors focus:border-border-strong placeholder:text-foreground-secondary disabled:opacity-50 disabled:cursor-not-allowed",
              inputClassName,
            )}
          />
        </div>
      </PopoverPrimitive.Anchor>

      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          id={listboxId}
          role="listbox"
          aria-label={suggestionsLabel}
          align="start"
          sideOffset={4}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => {
            if (anchorRef.current?.contains(event.target as Node)) {
              event.preventDefault();
            }
          }}
          className="glass-strong z-50 w-[var(--radix-popover-trigger-width)] min-w-52 rounded-xl p-1 text-foreground outline-none animate-in fade-in-0 zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2"
        >
          {suggestionsLabel && (
            <div className="px-2 pt-1 pb-1.5 text-[10px] font-bold uppercase tracking-wide text-foreground-secondary">
              {suggestionsLabel}
            </div>
          )}
          <div className="max-h-60 overflow-y-auto overscroll-contain flex flex-col gap-0.5">
            {filtered.map((suggestion, index) => (
              <div
                key={suggestion}
                id={optionId(index)}
                role="option"
                aria-selected={index === activeIndex}
                onPointerDown={(event) => event.preventDefault()}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => selectSuggestion(suggestion)}
                className={cn(
                  "flex w-full cursor-pointer select-none items-center rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                  index === activeIndex
                    ? "glass-soft font-semibold"
                    : "text-foreground hover:glass-soft",
                )}
              >
                <HighlightedLabel text={suggestion} query={query} />
              </div>
            ))}
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

function HighlightedLabel({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const index = text.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, index)}
      <span className="font-bold text-primary">
        {text.slice(index, index + query.length)}
      </span>
      {text.slice(index + query.length)}
    </>
  );
}
