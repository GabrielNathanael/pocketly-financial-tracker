"use client";

import type { ReactNode } from "react";
import { ArrowLeft, Info } from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";
import { GuardedLink } from "@/components/ui/guarded-link";
import { getCurrencyPickerOptions } from "@/lib/constants/currencies";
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
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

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
  badge,
  children,
}: {
  title: string;
  description?: string;
  headerAction?: ReactNode;
  /** Small chip next to the title (e.g. "Indonesia only" for geo-specific tools). */
  badge?: string;
  children: ReactNode;
}) {
  const { t } = useLanguage();
  return (
    <div className="w-full max-w-5xl mx-auto flex flex-col gap-5">
      <div className="rounded-2xl bg-surface border border-border flex items-center gap-3 px-4 py-4 min-w-0">
        <GuardedLink
          href="/utilities"
          prefetch={false}
          aria-label={t.utilities.backToUtilities}
          title={t.utilities.backToUtilities}
          className="w-9 h-9 rounded-full bg-surface-subtle text-foreground-secondary hover:text-foreground cursor-pointer shrink-0 inline-flex items-center justify-center"
        >
          <ArrowLeft className="w-4 h-4" />
        </GuardedLink>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <h1
              title={title}
              className="text-base font-bold tracking-tight text-foreground break-words"
            >
              {title}
            </h1>
            {badge ? (
              <span className="shrink-0 rounded-full border border-border bg-surface-subtle px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                {badge}
              </span>
            ) : null}
          </div>
          {description ? (
            <p
              title={description}
              className="text-[11px] text-foreground-secondary break-words"
            >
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

/** Circled-i button (tap/click) opening a compact explanation popover. */
export function InfoPopover({
  text,
  contentClassName,
}: {
  text: string;
  contentClassName?: string;
}) {
  const { t } = useLanguage();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t.utilities.infoButtonLabel}
          onClick={(e) => e.stopPropagation()}
          className="inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground-secondary hover:text-foreground"
        >
          <Info className="h-3.5 w-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className={cn(
          "w-auto max-w-[min(320px,calc(100vw-2rem))] p-2.5 text-xs leading-relaxed",
          contentClassName,
        )}
      >
        {text}
      </PopoverContent>
    </Popover>
  );
}

export function MetricTile({
  label,
  value,
  sublabel,
  info,
  className,
  size = "default",
  tone = "default",
}: {
  label: string;
  value: ReactNode;
  sublabel?: string;
  info?: string;
  className?: string;
  /** "hero" renders the value large (headline figure); label/sublabel may wrap. */
  size?: "default" | "hero";
  /** "danger" renders the value in the destructive color (e.g. below zero). */
  tone?: "default" | "danger";
}) {
  const hero = size === "hero";
  return (
    <div
      className={cn(
        "glass-soft rounded-xl min-w-0",
        hero ? "p-5" : "p-3.5",
        className,
      )}
    >
      <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
        <span className="min-w-0">{label}</span>
        {info ? <InfoPopover text={info} /> : null}
      </div>
      <div
        title={typeof value === "string" ? value : undefined}
        className={cn(
          "mt-1 font-extrabold tracking-tight break-words",
          hero
            ? "text-2xl sm:text-3xl"
            : "text-base sm:text-lg",
          tone === "danger" ? "text-destructive" : "text-foreground",
        )}
      >
        {value}
      </div>
      {sublabel ? (
        <div
          title={sublabel}
          className="mt-0.5 text-[11px] text-foreground-secondary break-words"
        >
          {sublabel}
        </div>
      ) : null}
    </div>
  );
}

/** Formatter honoring Privacy Mode, for money outputs (ledger-derived and calculator results). */
export function useUtilityMoney() {
  const isPrivate = usePrivacyMode();
  return (value: number, currency: string) =>
    maskCurrency(formatCurrency(value, currency), isPrivate);
}

export function FieldLabel({
  children,
  info,
}: {
  children: ReactNode;
  info?: string;
}) {
  return (
    <span className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
      {children}
      {info ? <InfoPopover text={info} /> : null}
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
  ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  placeholder?: string;
  ariaLabel?: string;
}) {
  return (
    <Select
      value={value === "" ? EMPTY_SELECT_VALUE : value}
      onValueChange={(next) =>
        onChange(next === EMPTY_SELECT_VALUE ? "" : next)
      }
    >
      <SelectTrigger
        aria-label={ariaLabel}
        className="w-full px-3 py-2.5 text-sm font-semibold"
      >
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
  info,
  value,
  onChange,
  options = getCurrencyPickerOptions().map((c) => c.code),
  className,
}: {
  label?: string;
  info?: string;
  value: string;
  onChange: (value: string) => void;
  options?: string[];
  className?: string;
}) {
  const selectOptions = options.map((code) => ({ value: code, label: code }));
  return (
    <div className={cn("flex flex-col gap-1.5 min-w-0", className)}>
      {label ? <FieldLabel info={info}>{label}</FieldLabel> : null}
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
          ariaLabel={label}
        />
      )}
    </div>
  );
}

export function ToolSelect({
  label,
  info,
  value,
  onChange,
  options,
  className,
}: {
  label?: string;
  info?: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-1.5 min-w-0", className)}>
      {label ? <FieldLabel info={info}>{label}</FieldLabel> : null}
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
          ariaLabel={label}
        />
      )}
    </div>
  );
}
