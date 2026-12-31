"use client";

import {
  ArrowDownRight,
  ArrowUpRight,
  Calculator,
  Camera,
  Check,
  CircleAlert,
  Delete,
  Loader2,
  MessageSquareText,
  Pin,
  Star,
  TriangleAlert,
} from "lucide-react";
import { MoneyValue, MoneyWithConversion } from "@/components/ui/money-display";
import type { ForexRatesMap } from "@/lib/utils/currency";
import type { PinnedTemplate } from "@/lib/storage/pinned-templates";
import type { TransactionType } from "@/types/database";
import { useLanguage } from "@/lib/i18n/language-context";
import { cn } from "@/lib/utils/cn";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import type { TextParseFieldMark } from "@/lib/text-transaction/types";

interface QuickAddPinnedTemplatesProps {
  templates: PinnedTemplate[];
  isNumpadOpen: boolean;
  rates: ForexRatesMap | null;
  onApplyTemplate: (tpl: PinnedTemplate) => void;
}

export function QuickAddPinnedTemplates({
  templates,
  isNumpadOpen,
  rates,
  onApplyTemplate,
}: QuickAddPinnedTemplatesProps) {
  // Always render the wrapper and collapse it with the grid-rows trick so the
  // row grows/shrinks smoothly instead of popping in: templates arrive async
  // from the DB, and the row also hides while the numpad is open. The row owns
  // its bottom spacing (pb-4) because the sheet groups it with the type
  // switcher in a gapless column - a collapsed row must leave no gap behind.
  const isVisible = templates.length > 0 && !isNumpadOpen;
  return (
    <div
      className={cn(
        "grid transition-[grid-template-rows,opacity] duration-200 ease-out",
        isVisible ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
      )}
      inert={!isVisible}
      aria-hidden={!isVisible}
    >
      <div className="min-h-0 overflow-hidden">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-4 pt-0.5 no-scrollbar scroll-smooth">
          <Star className="w-3.5 h-3.5 text-foreground-secondary shrink-0" />
          {templates.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => onApplyTemplate(tpl)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold glass hover:glass-strong text-foreground shrink-0 cursor-pointer active:scale-95 transition-all"
            >
              <span className="whitespace-nowrap font-medium">{tpl.name}</span>
              <MoneyWithConversion
                amount={tpl.amount}
                currency={tpl.currency}
                rates={rates}
                approxMode="inline"
                amountClassName="font-mono font-bold text-[11px] tnum opacity-90"
                approxClassName="text-[10px] opacity-80"
              />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

interface QuickAddTypeSwitcherProps {
  type: TransactionType;
  isNumpadOpen: boolean;
  onTypeChange: (newType: TransactionType) => void;
}

export function QuickAddTypeSwitcher({
  type,
  isNumpadOpen,
  onTypeChange,
}: QuickAddTypeSwitcherProps) {
  const { t } = useLanguage();

  return (
    <SegmentedSwitch
      ariaLabel="Transaction type"
      layout="grid"
      paddingPx={2}
      gapPx={0}
      containerClassName={cn(
        "glass rounded-lg w-full transition-[transform,opacity]",
        isNumpadOpen && "scale-[0.97] opacity-90",
      )}
      buttonClassName={cn("rounded-md text-xs", isNumpadOpen ? "py-1" : "py-1.5")}
      options={[
        {
          value: "expense",
          label: (
            <>
              <ArrowDownRight className="w-3.5 h-3.5" />
              <span>{t.quickAdd.expense}</span>
            </>
          ),
          ariaLabel: t.quickAdd.expense,
          title: t.quickAdd.expense,
          indicatorStyle: {
            backgroundColor: "var(--token-celestial-destructive-fill)",
            backgroundImage: "var(--token-celestial-destructive-iridescence)",
            border: "1px solid var(--token-celestial-destructive-stroke)",
          },
          indicatorClassName: "rounded-md shadow-2xs",
          activeClassName: "text-[var(--token-celestial-destructive-foreground)] font-bold",
        },
        {
          value: "income",
          label: (
            <>
              <ArrowUpRight className="w-3.5 h-3.5" />
              <span>{t.quickAdd.income}</span>
            </>
          ),
          ariaLabel: t.quickAdd.income,
          title: t.quickAdd.income,
          indicatorStyle: {
            backgroundColor: "var(--token-celestial-success-fill)",
            backgroundImage: "var(--token-celestial-success-iridescence)",
            border: "1px solid var(--token-celestial-success-stroke)",
          },
          indicatorClassName: "rounded-md shadow-2xs",
          activeClassName: "text-[var(--token-celestial-success-foreground)] font-bold",
        },
      ]}
      value={type}
      onChange={(value) => onTypeChange(value as TransactionType)}
    />
  );
}

interface QuickAddAmountCardProps {
  isNumpadOpen: boolean;
  isAmountShaking: boolean;
  highlightScan: boolean;
  amountStr: string;
  numericAmount: number;
  currentCurrency: string;
  isPinned: boolean;
  isScanning: boolean;
  onToggleNumpad: () => void;
  onTogglePinned: () => void;
  onOpenScan: () => void;
  /** Parse-to-draft: tombol icon-only (MessageSquareText, tanpa label terlihat). */
  onOpenTextParse?: () => void;
  isTextParseOpen?: boolean;
  isTextParsing?: boolean;
  amountMark?: TextParseFieldMark | null;
  onAmountMarkPress?: () => void;
}

export function QuickAddAmountCard({
  isNumpadOpen,
  isAmountShaking,
  highlightScan,
  amountStr,
  numericAmount,
  currentCurrency,
  isPinned,
  isScanning,
  onToggleNumpad,
  onTogglePinned,
  onOpenScan,
  onOpenTextParse,
  isTextParseOpen,
  isTextParsing,
  amountMark,
  onAmountMarkPress,
}: QuickAddAmountCardProps) {
  const { t } = useLanguage();

  return (
    <div className="relative">
      <div
        className={cn(
          "relative rounded-xl glass overflow-hidden transition-all group hover:glass-strong",
          isAmountShaking
            ? "!border-destructive/30 ring-2 ring-destructive/20 animate-[shake_0.3s_ease-in-out]"
            : amountMark?.kind === "warning"
              ? "!border-warning/60 ring-2 ring-warning/30"
              : highlightScan
                ? "!border-info/30 ring-2 ring-info/30"
                : isNumpadOpen
                  ? "!border-border-strong ring-2 ring-ring/10"
                  : "",
        )}
      >
        <div
          className={cn(
            "w-full flex flex-col text-left transition-all",
            isNumpadOpen ? "p-4 gap-1.5" : "p-3 gap-1",
          )}
        >
          {/* Header: label (+penanda) di kiri; empat icon sejajar di kanan —
              kalkulator, parse teks, kamera scan, pin — semua in-flow
              dalam satu cluster agar tidak saling menimpa. */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                {t.quickAdd.nominal}
              </span>
              {amountMark && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onAmountMarkPress?.();
                  }}
                  title={t.quickAdd.textParseAttention}
                  aria-label={t.quickAdd.textParseAttention}
                  className={cn(
                    "p-0.5 cursor-pointer transition-opacity hover:opacity-75 shrink-0",
                    amountMark.kind === "warning" ? "text-warning" : "text-info",
                  )}
                >
                  {amountMark.kind === "warning" ? (
                    <TriangleAlert className="w-4 h-4" />
                  ) : (
                    <CircleAlert className="w-4 h-4" />
                  )}
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <span
                aria-hidden="true"
                className={cn(
                  "flex h-7 w-7 items-center justify-center transition-colors",
                  isNumpadOpen
                    ? "text-foreground"
                    : "text-foreground-secondary group-hover:text-info",
                )}
              >
                <Calculator className="w-4 h-4" />
              </span>

              {onOpenTextParse && (
                <button
                  type="button"
                  disabled={isTextParsing}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenTextParse();
                  }}
                  title={t.quickAdd.textParseBtn}
                  aria-label={t.quickAdd.textParseBtn}
                  aria-expanded={isTextParseOpen}
                  className={cn(
                    "flex h-7 w-7 items-center justify-center rounded-lg transition-colors disabled:opacity-60 cursor-pointer",
                    isTextParseOpen
                      ? "bg-foreground/10 text-foreground"
                      : "text-foreground-secondary group-hover:text-info hover:glass-soft",
                  )}
                >
                  {isTextParsing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <MessageSquareText className="h-4 w-4" />
                  )}
                </button>
              )}

              <button
                type="button"
                disabled={isScanning}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenScan();
                }}
                title={t.quickAdd.scanReceiptBtn}
                aria-label={t.quickAdd.scanReceiptBtn}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-foreground-secondary group-hover:text-info transition-colors hover:glass-soft disabled:opacity-60 cursor-pointer"
              >
                {isScanning ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Camera className="h-4 w-4" />
                )}
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onTogglePinned();
                }}
                title={isPinned ? t.common.pinActive : t.common.pinInactive}
                aria-label={isPinned ? t.common.pinActive : t.common.pinInactive}
                className={cn(
                  "flex h-7 w-7 items-center justify-center rounded-lg transition-colors cursor-pointer",
                  isPinned
                    ? "celestial-primary-chip"
                    : "text-foreground-secondary hover:text-foreground",
                )}
              >
                <Pin className={cn("w-3.5 h-3.5", isPinned && "fill-current")} />
              </button>
            </div>
          </div>

          {isNumpadOpen && (
            <div
              className="overflow-x-auto whitespace-nowrap text-right text-xs font-mono font-semibold tracking-wide text-foreground-secondary no-scrollbar"
              aria-label={`Input nominal: ${amountStr}`}
            >
              {amountStr}
            </div>
          )}

          {/* The amount itself is a real button: keyboard-focusable on
              desktop and announced as an expandable control, while the
              header icon buttons above stay separate siblings. */}
          <button
            type="button"
            onClick={onToggleNumpad}
            aria-expanded={isNumpadOpen}
            aria-haspopup="dialog"
            aria-label={`${t.quickAdd.amountTitle}: ${amountStr}`}
            className={cn(
              "flex items-baseline gap-2 text-left cursor-pointer rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
              isNumpadOpen ? "pt-1" : "pt-0.5",
            )}
          >
            <span
              className={cn(
                "font-bold text-foreground",
                isNumpadOpen ? "text-2xl" : "text-xl",
              )}
            >
              {currentCurrency}
            </span>
            <span
              className={cn(
                "flex-1 min-w-0 font-mono font-bold tracking-tight truncate",
                isNumpadOpen
                  ? "text-4xl sm:text-5xl"
                  : "text-2xl sm:text-3xl",
                numericAmount > 0
                  ? "text-foreground"
                  : "text-foreground-secondary",
              )}
            >
              <MoneyValue amount={numericAmount} currency={currentCurrency} className="text-inherit" hideSymbol />
            </span>
          </button>
        </div>

      </div>
    </div>
  );
}

interface QuickAddNumpadViewProps {
  isNumpadOpen: boolean;
  onKeypadPress: (val: string) => void;
  onKeypadBackspace: () => void;
  onClearAmount: () => void;
  onConfirm: () => void;
  confirmLabel?: string;
}

export function QuickAddNumpadView({
  isNumpadOpen,
  onKeypadPress,
  onKeypadBackspace,
  onClearAmount,
  onConfirm,
  confirmLabel,
}: QuickAddNumpadViewProps) {
  const { t } = useLanguage();

  return (
    <div
      className={cn(
        "col-start-1 row-start-1 flex min-w-0 flex-col gap-2 transition-opacity duration-150",
        isNumpadOpen ? "opacity-100" : "opacity-0 pointer-events-none",
      )}
      aria-hidden={!isNumpadOpen}
    >
      <div className="grid grid-cols-4 gap-2">
        {["1", "2", "3"].map((n) => (
          <button
            key={n}
            type="button"
            tabIndex={isNumpadOpen ? 0 : -1}
            onClick={() => onKeypadPress(n)}
            className="h-full min-h-16 sm:min-h-19 rounded-xl glass-soft font-mono font-bold text-2xl sm:text-3xl text-foreground hover:glass active:scale-95 transition-all cursor-pointer select-none flex items-center justify-center"
          >
            {n}
          </button>
        ))}
        <button
          type="button"
          tabIndex={isNumpadOpen ? 0 : -1}
          onClick={onKeypadBackspace}
          className="h-full min-h-16 sm:min-h-19 rounded-xl glass-soft flex items-center justify-center text-foreground-secondary hover:text-foreground hover:glass active:scale-95 transition-all cursor-pointer select-none"
        >
          <Delete className="w-6 h-6" />
        </button>

        {["4", "5", "6"].map((n) => (
          <button
            key={n}
            type="button"
            tabIndex={isNumpadOpen ? 0 : -1}
            onClick={() => onKeypadPress(n)}
            className="h-full min-h-16 sm:min-h-19 rounded-xl glass-soft font-mono font-bold text-2xl sm:text-3xl text-foreground hover:glass active:scale-95 transition-all cursor-pointer select-none flex items-center justify-center"
          >
            {n}
          </button>
        ))}
        <button
          type="button"
          tabIndex={isNumpadOpen ? 0 : -1}
          onClick={() => onKeypadPress("000")}
          className="h-full min-h-16 sm:min-h-19 rounded-xl glass-soft font-mono font-bold text-base sm:text-lg text-foreground hover:glass active:scale-95 transition-all cursor-pointer select-none flex items-center justify-center"
        >
          .000
        </button>

        {["7", "8", "9"].map((n) => (
          <button
            key={n}
            type="button"
            tabIndex={isNumpadOpen ? 0 : -1}
            onClick={() => onKeypadPress(n)}
            className="h-full min-h-16 sm:min-h-19 rounded-xl glass-soft font-mono font-bold text-2xl sm:text-3xl text-foreground hover:glass active:scale-95 transition-all cursor-pointer select-none flex items-center justify-center"
          >
            {n}
          </button>
        ))}
        <button
          type="button"
          tabIndex={isNumpadOpen ? 0 : -1}
          onClick={onClearAmount}
          className="h-full min-h-16 sm:min-h-19 rounded-xl celestial-destructive-chip font-mono font-bold text-lg sm:text-xl hover:opacity-90 border active:scale-95 transition-all cursor-pointer select-none flex items-center justify-center"
        >
          C
        </button>

        <button
          type="button"
          tabIndex={isNumpadOpen ? 0 : -1}
          onClick={() => onKeypadPress("00")}
          className="h-full min-h-16 sm:min-h-19 rounded-xl glass-soft font-mono font-bold text-lg sm:text-xl text-foreground hover:glass active:scale-95 transition-all cursor-pointer select-none flex items-center justify-center"
        >
          00
        </button>
        <button
          type="button"
          tabIndex={isNumpadOpen ? 0 : -1}
          onClick={() => onKeypadPress("0")}
          className="h-full min-h-16 sm:min-h-19 rounded-xl glass-soft font-mono font-bold text-2xl sm:text-3xl text-foreground hover:glass active:scale-95 transition-all cursor-pointer select-none flex items-center justify-center"
        >
          0
        </button>
      </div>

      {/* Confirm button: its own full-width row (not squeezed into the grid) */}
      <button
        type="button"
        tabIndex={isNumpadOpen ? 0 : -1}
        onClick={onConfirm}
        className="w-full min-h-14 rounded-xl glass-soft font-bold text-sm sm:text-base flex items-center justify-center gap-1.5 hover:brightness-105 active:scale-95 shadow-md transition-all cursor-pointer select-none"
      >
        <Check className="w-5 h-5 stroke-3" />
        <span>{confirmLabel ?? t.quickAdd.done}</span>
      </button>
    </div>
  );
}
