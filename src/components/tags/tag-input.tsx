"use client";

import { useId, useMemo, useState } from "react";
import { Hash, X } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { normalizeTag } from "@/lib/tags/tag-utils";

interface TagInputProps {
  value: string[];
  onChange: (tags: string[]) => void;
  suggestions?: string[];
  placeholder?: string;
  disabled?: boolean;
  max?: number;
  className?: string;
  suggestionsLabel?: string;
  removeLabel?: (tag: string) => string;
  /** Teks input opsional dari draft (quick-add / form edit). */
  inputValue?: string;
  onInputChange?: (value: string) => void;
}

/** Input tag dengan chip + saran tag yang pernah dipakai (autocomplete ringan). */
export function TagInput({
  value,
  onChange,
  suggestions = [],
  placeholder = "#tag...",
  disabled = false,
  max = 10,
  className,
  suggestionsLabel = "Suggested tags",
  removeLabel = (tag) => `Remove ${tag}`,
  inputValue,
  onInputChange,
}: TagInputProps) {
  const inputId = useId();
  const [localInput, setLocalInput] = useState("");
  const input = inputValue ?? localInput;
  const setInput = (next: string) => {
    if (onInputChange) onInputChange(next);
    else setLocalInput(next);
  };
  const [focused, setFocused] = useState(false);

  const recommended = useMemo(() => {
    const query = normalizeTag(input) ?? "";
    return suggestions
      .filter((tag) => !value.includes(tag))
      .filter((tag) => !query || tag.includes(query))
      .slice(0, 6);
  }, [input, suggestions, value]);

  const addTag = (raw: string) => {
    const tag = normalizeTag(raw);
    if (!tag || value.includes(tag) || value.length >= max) {
      setInput("");
      return;
    }
    onChange([...value, tag]);
    setInput("");
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      addTag(input);
    } else if (event.key === "Backspace" && !input && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  };

  return (
    <div className={cn("relative", className)}>
      <div
        className={cn(
          "glass-soft flex min-h-10 max-h-28 flex-wrap items-center gap-1.5 overflow-y-auto rounded-xl px-2.5 py-1.5",
          focused && "ring-2 ring-primary/30",
        )}
        onClick={() => document.getElementById(inputId)?.focus()}
      >
        {value.map((tag) => (
          <span
            key={tag}
            className="glass-soft inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-bold text-foreground"
          >
            <Hash className="h-3 w-3" />
            {tag}
            {!disabled && (
              <button
                type="button"
                aria-label={removeLabel(tag)}
                onClick={(event) => {
                  event.stopPropagation();
                  onChange(value.filter((item) => item !== tag));
                }}
                className="rounded-sm text-foreground-secondary hover:bg-destructive-muted hover:text-destructive transition-colors"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </span>
        ))}
        <input
          id={inputId}
          value={input}
          disabled={disabled || value.length >= max}
          placeholder={value.length >= max ? "" : placeholder}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            if (input.trim()) addTag(input);
            window.setTimeout(() => setFocused(false), 120);
          }}
          className="min-w-24 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-foreground-secondary disabled:cursor-not-allowed"
        />
      </div>
      {focused && recommended.length > 0 && (
        <div className="glass mt-1 w-full rounded-xl p-1.5">
          <div className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wide text-foreground-secondary">
            {suggestionsLabel}
          </div>
          <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
            {recommended.map((tag) => (
              <button
                key={tag}
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => addTag(tag)}
                className="glass-soft rounded-md px-2 py-1 text-xs font-semibold text-foreground hover:text-primary"
              >
                #{tag}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
