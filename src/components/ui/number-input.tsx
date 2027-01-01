"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Calculator } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { formatCurrency, getCurrencyMinorUnit } from "@/lib/utils/currency";
import { getCurrencyConfig, normalizeCurrencyCode } from "@/lib/constants/currencies";
import { NumberKeypad } from "@/components/ui/number-keypad";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { useLanguage } from "@/lib/i18n/language-context";

export const NUMBER_INPUT_OPEN_EVENT = "pocketly:number-input-open";

export interface NumberInputOpenEventDetail {
  instanceId: symbol;
  isOpen: boolean;
}

function stripCurrencyPrefix(formatted: string, currencyCode: string): string {
  const isNegative = formatted.startsWith("-");
  const abs = isNegative ? formatted.slice(1) : formatted;
  const config = getCurrencyConfig(currencyCode);
  const candidates = [config.symbol, config.code, currencyCode]
    .filter((candidate, index, arr): candidate is string => Boolean(candidate) && arr.indexOf(candidate) === index)
    .sort((a, b) => b.length - a.length);

  for (const candidate of candidates) {
    const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = abs.match(new RegExp(`^${escaped}[\\s\\u00A0]*`));
    if (match) {
      const stripped = abs.slice(match[0].length);
      return isNegative ? `-${stripped}` : stripped;
    }
  }

  const fallback = abs.replace(/^[^\d]+/, "");
  return fallback ? (isNegative ? `-${fallback}` : fallback) : formatted;
}

interface NumberInputProps {
  id?: string;
  label?: string;
  labelExtra?: ReactNode;
  value: string;
  onValueChange: (value: string) => void;
  currency?: string;
  suffix?: ReactNode;
  leftIcon?: ReactNode;
  error?: string;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  allowDecimal?: boolean;
  decimalScale?: number;
  maxDigits?: number;
  mode?: "currency" | "decimal";
  showThousandsShortcuts?: boolean;
  doneLabel?: string;
  max?: number | string;
  autoFocus?: boolean;
  className?: string;
  compact?: boolean;
  showCurrency?: boolean;
  /** Borderless plain-text look (no box/outline), still opens the keypad on tap. */
  bare?: boolean;
  variant?: "input" | "card";
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Accessible name for the trigger button when no visible label exists. */
  ariaLabel?: string;
  errorId?: string;
  ariaInvalid?: boolean;
}

export function NumberInput({
  id,
  label,
  labelExtra,
  value,
  onValueChange,
  currency,
  suffix,
  leftIcon,
  error,
  placeholder = "0",
  required,
  disabled,
  allowDecimal,
  decimalScale,
  maxDigits,
  mode = "currency",
  showThousandsShortcuts = mode === "currency",
  doneLabel,
  max,
  autoFocus,
  className,
  compact = false,
  showCurrency = true,
  bare = false,
  variant = "input",
  open: controlledOpen,
  onOpenChange,
  ariaLabel,
  errorId,
  ariaInvalid,
}: NumberInputProps) {
  const { t } = useLanguage();
  const instanceId = useRef(Symbol("number-input"));
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isOpen = controlledOpen ?? uncontrolledOpen;
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
    window.dispatchEvent(
      new CustomEvent<NumberInputOpenEventDetail>(NUMBER_INPUT_OPEN_EVENT, {
        detail: { instanceId: instanceId.current, isOpen: next },
      }),
    );
  };
  useEffect(() => {
    if (controlledOpen !== undefined) return;
    const closeOtherInputs = (event: Event) => {
      const customEvent =
        event as CustomEvent<NumberInputOpenEventDetail>;
      if (
        customEvent.detail.isOpen &&
        customEvent.detail.instanceId !== instanceId.current
      ) {
        setUncontrolledOpen(false);
      }
    };
    window.addEventListener(NUMBER_INPUT_OPEN_EVENT, closeOtherInputs);
    return () =>
      window.removeEventListener(NUMBER_INPUT_OPEN_EVENT, closeOtherInputs);
  }, [controlledOpen]);

  // UI fallback only; normalizeCurrencyCode defaults unknown/missing to app default.
  const resolvedCurrencyCode = normalizeCurrencyCode(currency);
  const resolvedCurrencyConfig = getCurrencyConfig(resolvedCurrencyCode);
  const minorUnit = getCurrencyMinorUnit(resolvedCurrencyCode);
  // Preserve legacy IDR behavior (minorUnit 0 but decimals were previously allowed).
  // Other 0-minor-unit ISO currencies (JPY, KRW, VND, etc.) stay integer-only by default.
  const resolvedAllowDecimal =
    allowDecimal ?? (minorUnit > 0 || resolvedCurrencyCode === "IDR");
  const resolvedDecimalScale =
    decimalScale ?? (minorUnit > 0 ? minorUnit : resolvedCurrencyCode === "IDR" ? undefined : 0);
  // NumberKeypad's minor-unit mode assumes 2 fractional digits; only enable for 2-decimal currencies.
  const resolvedMinorUnitMode = minorUnit === 2;

  const formattedValue = value
    ? value.endsWith(".")
      ? value
      : mode === "decimal" && !currency
        ? value
        : stripCurrencyPrefix(
            formatCurrency(Number(value) || 0, resolvedCurrencyConfig.code),
            resolvedCurrencyCode,
          )
    : placeholder;
  const mainDisplayValue =
    variant === "card" && !value ? "0" : formattedValue;
  const handleValueChange = (nextValue: string) => {
    if (
      max !== undefined &&
      nextValue !== "" &&
      Number(nextValue) > Number(max)
    ) {
      return;
    }
    onValueChange(nextValue);
  };

  const keypad = (
    <NumberKeypad
      value={value || "0"}
      onChange={handleValueChange}
      onDone={() => setOpen(false)}
      allowDecimal={resolvedAllowDecimal}
      decimalScale={resolvedDecimalScale}
      minorUnitMode={resolvedMinorUnitMode}
      maxDigits={maxDigits}
      showThousandsShortcuts={showThousandsShortcuts}
      doneLabel={doneLabel ?? t.transactions.doneLabel}
      compact={false}
    />
  );
  const display = (
    <>
      {currency && showCurrency && (
        <span className="shrink-0 font-bold text-foreground">
          {currency}
        </span>
      )}
      <span className={cn("min-w-0 flex-1 whitespace-normal break-words [overflow-wrap:anywhere] font-mono font-bold tracking-tight text-right")}>
        {mainDisplayValue}
      </span>
      {suffix && <span className="ml-2 shrink-0">{suffix}</span>}
    </>
  );

  // The keypad lives in a BottomSheet shared by both variants.
  const keypadSheet = (
    <BottomSheet
      isOpen={isOpen}
      onClose={() => setOpen(false)}
      title={label}
      className="max-w-lg"
    >
      <div className="flex flex-col gap-3">
        <div className="glass rounded-xl p-4">
          <div className="overflow-x-auto whitespace-nowrap text-right text-xs font-mono font-semibold tracking-wide text-foreground-secondary no-scrollbar">
            {formattedValue}
          </div>
          <div className="flex items-baseline gap-2 pt-1 text-4xl sm:text-5xl">
            {display}
          </div>
        </div>
        {keypad}
      </div>
    </BottomSheet>
  );

  if (variant === "card") {
    return (
      <>
        <div
          className={cn(
            "relative overflow-hidden rounded-xl glass transition-all hover:glass-strong",
            isOpen ? "!border-border-strong" : "",
            className,
          )}
        >
          <button
            id={id}
            type="button"
            disabled={disabled}
            data-required={required || undefined}
            aria-label={ariaLabel ?? label}
            aria-invalid={ariaInvalid || (error ? true : undefined)}
            aria-describedby={errorId}
            onClick={() => setOpen(!isOpen)}
            className="group w-full cursor-pointer p-4 text-left transition-all focus:outline-none"
          >
            <div className="flex items-center justify-between pr-8">
              <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                {label}
              </span>
              <Calculator className="h-4 w-4 text-foreground-secondary group-hover:text-info" />
            </div>
            <div className="mt-1 overflow-x-auto whitespace-nowrap text-right text-xs font-mono font-semibold tracking-wide text-foreground-secondary no-scrollbar">
              {formattedValue}
            </div>
            <div className="flex items-baseline gap-2 pt-1 text-4xl">{display}</div>
          </button>
        </div>
        {keypadSheet}
      </>
    );
  }

  return (
    <div className="flex w-full flex-col gap-1.5">
      {label && (
        <div className="flex items-center gap-1.5">
          <label className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
            {label}
          </label>
          {labelExtra}
        </div>
      )}
      <button
        id={id}
        type="button"
        disabled={disabled}
        data-required={required || undefined}
        aria-label={ariaLabel ?? label}
        aria-invalid={ariaInvalid || (error ? true : undefined)}
        aria-describedby={errorId}
        autoFocus={autoFocus}
        onClick={() => setOpen(!isOpen)}
        className={cn(
          "flex w-full items-center justify-between rounded-lg text-left text-sm text-foreground transition-colors focus:outline-none",
          !bare && "glass",
          compact ? "min-h-8 px-2 py-1.5" : "min-h-10 px-3.5 py-2.5",
          isOpen ? "border-border-strong" : "",
          error && "border-destructive",
          bare &&
            "justify-end border-0 bg-transparent p-0 min-h-0 ring-0 hover:bg-transparent dark:bg-transparent dark:border-0",
        )}
      >
        <span className={cn("flex min-w-0 flex-1 items-baseline gap-2 text-base", bare && "justify-end")}>
          {leftIcon}
          <span className={cn("flex min-w-0 flex-1 items-baseline gap-2 whitespace-normal break-words", !value && "text-foreground-secondary", compact ? "text-sm" : "text-base", bare && "justify-end text-right")}>
            {display}
          </span>
        </span>
      </button>
      {error && <p id={errorId} role="alert" className="mt-0.5 text-xs font-semibold text-destructive">{error}</p>}
      {keypadSheet}
    </div>
  );
}
