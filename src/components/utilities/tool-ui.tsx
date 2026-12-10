"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";
import { KNOWN_CURRENCY_CODES } from "@/lib/constants/currencies";
import { formatCurrency } from "@/lib/utils/currency";
import { maskCurrency, usePrivacyMode } from "@/lib/storage/privacy-mode";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils/cn";

/**
 * Shared chrome for the newer utilities tools. Mirrors the existing
 * utilities subpage header pattern (back button + title card) so every new
 * tool keeps the same navigation affordance. Data fetching stays inside
 * each tool's own view — this shell never queries anything.
 */
export function ToolShell({
  title,
  description,
  headerAction,
  children,
}: {
  title: string;
  description?: string;
  headerAction?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useLanguage();
  return (
    <div className="w-full max-w-5xl mx-auto flex flex-col gap-5">
      <div className="rounded-2xl bg-surface border border-border flex items-center gap-3 px-4 py-4 min-w-0">
        <Link
          href="/utilities"
          prefetch={false}
          aria-label={t.utilities.backToUtilities}
          title={t.utilities.backToUtilities}
          className="w-9 h-9 rounded-full bg-surface-subtle text-foreground-secondary hover:text-foreground cursor-pointer shrink-0 inline-flex items-center justify-center"
        >
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <div className="flex-1 min-w-0">
          <h1 className="text-base font-bold tracking-tight text-foreground truncate">
            {title}
          </h1>
          {description ? (
            <p className="text-[11px] text-foreground-secondary line-clamp-2">
              {description}
            </p>
          ) : null}
        </div>
        {headerAction}
      </div>
      {children}
    </div>
  );
}

export function ToolSection({
  title,
  description,
  children,
  className,
}: {
  title?: string;
  description?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "p-5 bg-surface border border-border rounded-2xl flex flex-col gap-4 min-w-0",
        className,
      )}
    >
      {title ? (
        <div className="flex flex-col gap-1">
          <h2 className="text-sm font-bold text-foreground">{title}</h2>
          {description ? (
            <p className="text-[11px] text-foreground-secondary">{description}</p>
          ) : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function MetricTile({
  label,
  value,
  sublabel,
  className,
}: {
  label: string;
  value: ReactNode;
  sublabel?: string;
  className?: string;
}) {
  return (
    <div className={cn("glass-soft rounded-xl p-3.5 min-w-0", className)}>
      <div className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary truncate">
        {label}
      </div>
      <div className="mt-1 text-base font-extrabold tracking-tight text-foreground truncate">
        {value}
      </div>
      {sublabel ? (
        <div className="mt-0.5 text-[11px] text-foreground-secondary truncate">
          {sublabel}
        </div>
      ) : null}
    </div>
  );
}

/** Formatter honoring Privacy Mode, for ledger-derived money values. */
export function useUtilityMoney() {
  const isPrivate = usePrivacyMode();
  return (value: number, currency: string) =>
    maskCurrency(formatCurrency(value, currency), isPrivate);
}

export function FieldLabel({ children }: { children: ReactNode }) {
  return (
    <span className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
      {children}
    </span>
  );
}

const SEARCHABLE_THRESHOLD = 8;
const EMPTY_SELECT_VALUE = "__empty__";

function PlainSelect({
  value,
  onChange,
  options,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  placeholder?: string;
}) {
  return (
    <Select
      value={value === "" ? EMPTY_SELECT_VALUE : value}
      onValueChange={(next) =>
        onChange(next === EMPTY_SELECT_VALUE ? "" : next)
      }
    >
      <SelectTrigger className="w-full px-3 py-2.5 text-sm font-semibold">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((opt) => {
          const itemValue = opt.value === "" ? EMPTY_SELECT_VALUE : opt.value;
          return (
            <SelectItem key={itemValue} value={itemValue}>
              {opt.label}
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}

export function CurrencySelect({
  label,
  value,
  onChange,
  options = KNOWN_CURRENCY_CODES,
  className,
}: {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  options?: string[];
  className?: string;
}) {
  const selectOptions = options.map((code) => ({ value: code, label: code }));
  return (
    <div className={cn("flex flex-col gap-1.5 min-w-0", className)}>
      {label ? <FieldLabel>{label}</FieldLabel> : null}
      {selectOptions.length > SEARCHABLE_THRESHOLD ? (
        <SearchableSelect
          value={value}
          onValueChange={onChange}
          options={selectOptions}
          placeholder={label}
          searchPlaceholder={label}
          triggerClassName="w-full px-3 py-2.5 text-sm font-semibold"
        />
      ) : (
        <PlainSelect
          value={value}
          onChange={onChange}
          options={selectOptions}
          placeholder={label}
        />
      )}
    </div>
  );
}

export function ToolSelect({
  label,
  value,
  onChange,
  options,
  className,
}: {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-1.5 min-w-0", className)}>
      {label ? <FieldLabel>{label}</FieldLabel> : null}
      {options.length > SEARCHABLE_THRESHOLD ? (
        <SearchableSelect
          value={value}
          onValueChange={onChange}
          options={options}
          placeholder={label}
          searchPlaceholder={label}
          triggerClassName="w-full px-3 py-2.5 text-sm font-semibold"
        />
      ) : (
        <PlainSelect
          value={value}
          onChange={onChange}
          options={options}
          placeholder={label}
        />
      )}
    </div>
  );
}
