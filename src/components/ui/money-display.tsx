"use client";

import type { CSSProperties } from "react";
import { normalizeCurrencyCode } from "@/lib/constants/currencies";
import {
  formatCurrency,
  convertAmountSafe,
  type ForexRatesMap,
} from "@/lib/utils/currency";
import { usePreferredCurrency } from "@/lib/storage/preferred-currency";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { useLanguage } from "@/lib/i18n/language-context";
import { cn } from "@/lib/utils/cn";
import { formatDateTime } from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";

interface MoneyValueProps {
  amount: number | null | undefined;
  currency: string;
  className?: string;
  compact?: boolean;
  /** When true, show sign + for positive. */
  showSign?: boolean;
  /** Hide the currency symbol/code (e.g. when it is displayed next to the amount). */
  hideSymbol?: boolean;
  /** Full value for tooltip/title when displayed text may be truncated. Pass null to suppress. */
  title?: string | null;
  /** Truncate long formatted values with ellipsis. */
  truncate?: boolean;
  /** Optional max width when truncate is enabled. */
  maxWidth?: string | number;
  style?: CSSProperties;
  /** Optional explicit rate-unavailable override (accepted for API consistency; MoneyValue has no conversion). */
  rateMissing?: boolean;
  /** Optional source label (accepted for API consistency). */
  sourceLabel?: string;
  /** Optional FX as-of timestamp (accepted for API consistency). */
  fxAsOf?: string | null;
}

/** P1: Native amount only. Shared primitive for displaying a single currency amount. */
export function MoneyValue({
  amount,
  currency,
  className,
  compact,
  showSign,
  hideSymbol,
  title,
  truncate,
  maxWidth,
  style: styleProp,
  rateMissing: _rateMissing,
  sourceLabel: _sourceLabel,
  fxAsOf: _fxAsOf,
}: MoneyValueProps) {
  const isPrivate = usePrivacyMode();
  const code = normalizeCurrencyCode(currency);
  const n = Number(amount) || 0;
  const sign = showSign && n > 0 ? "+" : "";
  const formatted = formatCurrency(n, code, { compact, hideSymbol });
  const masked = maskCurrency(formatted, isPrivate);
  const maxWidthStyle: CSSProperties | undefined =
    truncate && maxWidth !== undefined
      ? { maxWidth: typeof maxWidth === "number" ? `${maxWidth}px` : maxWidth }
      : undefined;
  const style = maxWidthStyle || styleProp ? { ...maxWidthStyle, ...styleProp } : undefined;
  const resolvedTitle = title === null ? undefined : (title ?? (isPrivate ? undefined : formatted));

  return (
    <span
      className={cn(
        "font-mono tnum",
        truncate && "inline-block max-w-full overflow-hidden text-ellipsis whitespace-nowrap align-bottom",
        className,
      )}
      style={style}
      title={resolvedTitle}
    >
      {sign}
      {masked}
    </span>
  );
}

interface MoneyWithConversionProps {
  amount: number | null | undefined;
  currency: string;
  /** Preferred/display currency. If omitted, uses user preferred currency. */
  displayCurrency?: string;
  rates?: ForexRatesMap | number | null;
  className?: string;
  amountClassName?: string;
  approxClassName?: string;
  compact?: boolean;
  showSign?: boolean;
  /** 'secondary' shows approx below; 'inline' shows beside; 'responsive' is secondary on mobile and inline on sm+. */
  approxMode?: "secondary" | "inline" | "responsive";
  /** Full value for tooltip/title when displayed text may be truncated. */
  title?: string;
  /** Truncate long formatted values with ellipsis. */
  truncate?: boolean;
  /** Optional max width when truncate is enabled. */
  maxWidth?: string | number;
  /** Force rate-unavailable state (e.g. aggregate conversion incomplete) even when a converted value is computed. */
  rateMissing?: boolean;
  /** Optional source label for context (kept simple; included in title when provided). */
  sourceLabel?: string;
  /** Optional FX as-of timestamp (accepted for API consistency; not rendered by default). */
  fxAsOf?: string | null;
}

/** P2: Native primary + approx converted secondary when currency differs. */
export function MoneyWithConversion({
  amount,
  currency,
  displayCurrency: displayCurrencyProp,
  rates,
  className,
  amountClassName,
  approxClassName,
  compact,
  showSign,
  approxMode = "secondary",
  title,
  truncate,
  maxWidth,
  rateMissing,
  sourceLabel,
  fxAsOf: _fxAsOf,
}: MoneyWithConversionProps) {
  const preferred = usePreferredCurrency();
  const isPrivate = usePrivacyMode();
  const { language } = useLanguage();
  const displayCurrency = displayCurrencyProp || preferred;
  const fromCurrency = normalizeCurrencyCode(currency);
  const toCurrency = normalizeCurrencyCode(displayCurrency);
  const n = Number(amount) || 0;
  const sign = showSign && n > 0 ? "+" : "";
  const nativeFormatted = formatCurrency(n, fromCurrency, { compact });
  const native = `${sign}${maskCurrency(nativeFormatted, isPrivate)}`;

  const conversionAttempted = !!rates && fromCurrency !== toCurrency;
  const converted = conversionAttempted
    ? convertAmountSafe(n, fromCurrency, toCurrency, rates)
    : null;
  // convertAmountSafe returns null when rate is missing; 0 is a legitimate converted value.
  const forcedRateMissing = rateMissing === true;
  const approxFormatted =
    !forcedRateMissing && converted !== null ? formatCurrency(converted, toCurrency, { compact }) : null;
  const approx = approxFormatted ? maskCurrency(approxFormatted, isPrivate) : null;
  const rateUnavailable = forcedRateMissing || (conversionAttempted && converted === null);
  const rateUnavailableLabel = language === "en" ? "Rate unavailable" : "Kurs tidak tersedia";
  const sourceSuffix = sourceLabel ? ` · ${sourceLabel}` : "";
  const fullTitle =
    title ??
    (isPrivate
      ? undefined
      : approxFormatted
        ? `${nativeFormatted} ≈ ${approxFormatted}${sourceSuffix}`
        : rateUnavailable
          ? `${nativeFormatted} (${rateUnavailableLabel})${sourceSuffix}`
          : `${nativeFormatted}${sourceSuffix}`);

  const style: CSSProperties | undefined =
    truncate && maxWidth !== undefined
      ? { maxWidth: typeof maxWidth === "number" ? `${maxWidth}px` : maxWidth }
      : undefined;
  const truncateClass = truncate
    ? "max-w-full overflow-hidden text-ellipsis whitespace-nowrap"
    : undefined;

  if (approxMode === "inline") {
    return (
      <span
        className={cn("font-mono tnum inline-flex min-w-0 flex-wrap items-baseline gap-x-1", truncate && "max-w-full", className)}
        style={style}
        title={fullTitle}
      >
        <span className={cn(truncateClass, amountClassName)}>{native}</span>
        {approx && (
          <span className={cn("text-foreground-secondary font-normal", truncateClass, approxClassName)}>≈ {approx}</span>
        )}
        {!approx && rateUnavailable && (
          <span className={cn("text-[10px] text-foreground-secondary font-normal", approxClassName)}>({rateUnavailableLabel})</span>
        )}
      </span>
    );
  }

  if (approxMode === "responsive") {
    return (
      <span
        className={cn(
          approx || rateUnavailable ? "flex flex-col sm:inline-flex sm:flex-row sm:items-baseline sm:gap-x-1" : "inline-flex",
          "min-w-0",
          truncate && "max-w-full",
          className,
        )}
        style={style}
        title={fullTitle}
      >
        <span className={cn("font-mono tnum", truncateClass, amountClassName)}>{native}</span>
        {approx && (
          <span className={cn("text-[10px] sm:text-inherit font-mono sm:font-normal tnum text-foreground-secondary", truncateClass, approxClassName)}>
            <span className="sm:hidden">≈ </span>
            <span className="hidden sm:inline"> ≈ </span>
            {approx}
          </span>
        )}
        {!approx && rateUnavailable && (
          <span className={cn("text-[10px] text-foreground-secondary font-normal", approxClassName)}>
            {rateUnavailableLabel}
          </span>
        )}
      </span>
    );
  }

  return (
    <span
      className={cn(approx || rateUnavailable ? "flex flex-col min-w-0" : "inline-flex min-w-0", truncate && "max-w-full", className)}
      style={style}
      title={fullTitle}
    >
      <span className={cn("font-mono tnum", truncateClass, amountClassName)}>{native}</span>
      {approx && (
        <span className={cn("text-[10px] font-mono tnum text-foreground-secondary", truncateClass, approxClassName)}>≈ {approx}</span>
      )}
      {!approx && rateUnavailable && (
        <span className={cn("text-[10px] text-foreground-secondary", approxClassName)}>{rateUnavailableLabel}</span>
      )}
    </span>
  );
}

interface FxAsOfNoteProps {
  asOf?: string | null;
  className?: string;
  /** Optional IANA time zone (e.g. "Asia/Jakarta"). Only applied when provided and valid. */
  timeZone?: string;
}

interface DataAsOfNoteProps extends FxAsOfNoteProps {
  label: string;
}

/**
 * Format `d` in `timeZone` using `Intl.DateTimeFormat`, mirroring the shared
 * `formatDateTime(..., { style: "short" })` shape (day month year + 24h `HH:mm`
 * for id / 12h `h:mm a` for en). Returns null when `timeZone` is not a valid
 * IANA zone so callers can fall back to shared formatting.
 */
function formatInTimeZone(d: Date, lang: "id" | "en", timeZone: string): string | null {
  try {
    return new Intl.DateTimeFormat(lang === "en" ? "en-US" : "id-ID", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: lang === "en",
      timeZone,
    }).format(d);
  } catch {
    return null;
  }
}

export function DataAsOfNote({ label, asOf, className, timeZone }: DataAsOfNoteProps) {
  const { language } = useLanguage();
  const contextTimeZone = useTimeZone();
  if (!asOf) return null;
  const d = new Date(asOf);
  if (Number.isNaN(d.getTime())) return null;
  const lang = language === "en" ? "en" : "id";
  const shared = formatDateTime(d, lang, { style: "short" });
  // `formatDateTime` has no timezone support (no date-fns-tz dependency). An
  // explicit `timeZone` prop overrides; otherwise default to the effective
  // zone from context. Format in that zone via `Intl.DateTimeFormat`;
  // invalid zones fall back to shared `formatDateTime` output.
  const effectiveTimeZone = timeZone && timeZone.trim() !== "" ? timeZone : contextTimeZone;
  const formattedDate =
    effectiveTimeZone && effectiveTimeZone.trim() !== ""
      ? (formatInTimeZone(d, lang, effectiveTimeZone) ?? shared)
      : shared;
  return (
    <span className={cn("inline-flex min-w-0 items-baseline gap-1 text-xs text-foreground-secondary", className)}>
      <span className="font-medium">{label}</span>
      {"\u00a0"}
      <time dateTime={d.toISOString()} className="font-mono tabular-nums">
        {formattedDate}
      </time>
    </span>
  );
}

export function FxAsOfNote({ asOf, className, timeZone }: FxAsOfNoteProps) {
  const { t } = useLanguage();
  return (
    <DataAsOfNote
      asOf={asOf}
      className={className}
      timeZone={timeZone}
      label={t.common.exchangeRatesUpdated}
    />
  );
}
