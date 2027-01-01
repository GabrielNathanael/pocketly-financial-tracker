"use client";

import React, { useRef } from "react";
import { ViewTransition } from "react";
import { useRouter } from "next/navigation";
import { IntentPrefetchLink } from "@/components/ui/intent-prefetch-link";
import { EnrichedTransaction } from "@/types/database";
import { DynamicIcon } from "@/components/ui/dynamic-icon";
import { MoneyValue } from "@/components/ui/money-display";
import { type ForexRatesMap } from "@/lib/utils/currency";
import {
  formatDate,
  formatInstantInTimeZone,
  instantToDateStringInTimeZone,
} from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { getCleanDescription } from "@/lib/utils/description";
import { formatCategoryName } from "@/lib/utils/category-i18n";
import { useLanguage } from "@/lib/i18n/language-context";
import { cn } from "@/lib/utils/cn";
import { buildTransactionTags } from "@/lib/tags/tag-utils";
import { Pencil, Trash2 } from "lucide-react";

/** Date-only inputs are anchored to 12:00 in the effective tz (storage convention). */
export function isNoonAnchor(iso: string, timeZone: string): boolean {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const hour = parts.find((p) => p.type === "hour")?.value;
  const minute = parts.find((p) => p.type === "minute")?.value;
  return hour === "12" && minute === "00";
}

/** Timestamp matching what TransactionCard displays for a transaction. */
export function getTransactionEffectiveTimeMs(
  tx: Pick<EnrichedTransaction, "transaction_date" | "created_at">,
  timeZone: string,
): number {
  const iso = isNoonAnchor(tx.transaction_date, timeZone)
    ? tx.created_at
    : tx.transaction_date;
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

interface TransactionCardProps {
  transaction: EnrichedTransaction;
  bulkMode?: boolean;
  selected?: boolean;
  onToggleSelect?: (id: string) => void;
  swipeActionsOpen?: boolean;
  onSwipeActionsChange?: (open: boolean) => void;
  onRequestDelete?: (transaction: EnrichedTransaction) => void;
  /** @deprecated Historical transactions show native currency only; kept for backward compat. */
  rates?: ForexRatesMap | null;
  /** @deprecated Historical transactions show native currency only; kept for backward compat. */
  displayCurrency?: string;
}

export function TransactionCard({
  transaction,
  bulkMode = false,
  selected = false,
  onToggleSelect,
  swipeActionsOpen = false,
  onSwipeActionsChange,
  onRequestDelete,
  rates: _rates,
  displayCurrency: _displayCurrency,
}: TransactionCardProps) {
  const router = useRouter();
  const { language, t } = useLanguage();
  const timeZone = useTimeZone();
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const didSwipeRef = useRef(false);
  const isIncome = transaction.type === "income";
  const cat = transaction.category;
  const acc = transaction.account;
  const cleanDesc = getCleanDescription(transaction.description);

  const allTags = buildTransactionTags(transaction.description, transaction.tags ?? []);
  const swipeActionsEnabled = Boolean(onSwipeActionsChange && onRequestDelete);

  const handleTouchStart = (event: React.TouchEvent<HTMLAnchorElement>) => {
    didSwipeRef.current = false;
    if (bulkMode || !swipeActionsEnabled) return;
    const touch = event.touches[0];
    if (touch) {
      touchStartRef.current = { x: touch.clientX, y: touch.clientY };
    }
  };

  const handleTouchEnd = (event: React.TouchEvent<HTMLAnchorElement>) => {
    const start = touchStartRef.current;
    const touch = event.changedTouches[0];
    touchStartRef.current = null;
    if (!start || !touch || bulkMode || !swipeActionsEnabled) return;

    const deltaX = touch.clientX - start.x;
    const deltaY = touch.clientY - start.y;
    if (Math.abs(deltaX) < 48 || Math.abs(deltaX) <= Math.abs(deltaY) * 1.2) {
      return;
    }

    didSwipeRef.current = true;
    onSwipeActionsChange?.(deltaX < 0);
  };

  return (
    <div className="relative overflow-hidden rounded-xl md:overflow-visible">
      {swipeActionsEnabled && (
        <div
          aria-hidden={!swipeActionsOpen || bulkMode}
          className={cn(
            "absolute inset-y-0 right-0 z-0 grid w-28 grid-cols-2 transition-opacity duration-200 md:hidden",
            swipeActionsOpen && !bulkMode
              ? "opacity-100"
              : "pointer-events-none opacity-0",
          )}
        >
          <button
            type="button"
            aria-label={t.common.edit}
            title={t.common.edit}
            tabIndex={swipeActionsOpen && !bulkMode ? 0 : -1}
            onTouchStart={() => {
              didSwipeRef.current = false;
            }}
            onClick={(event) => {
              if (didSwipeRef.current) {
                event.preventDefault();
                event.stopPropagation();
                didSwipeRef.current = false;
                return;
              }
              onSwipeActionsChange?.(false);
              router.push(`/transactions/${transaction.id}?edit=1`);
            }}
            className="flex h-full flex-col items-center justify-center gap-1 celestial-primary-chip"
          >
            <Pencil className="h-4 w-4" />
            <span className="text-[9px] font-semibold">{t.common.edit}</span>
          </button>
          <button
            type="button"
            aria-label={t.common.delete}
            title={t.common.delete}
            tabIndex={swipeActionsOpen && !bulkMode ? 0 : -1}
            onTouchStart={() => {
              didSwipeRef.current = false;
            }}
            onClick={(event) => {
              if (didSwipeRef.current) {
                event.preventDefault();
                event.stopPropagation();
                didSwipeRef.current = false;
                return;
              }
              onSwipeActionsChange?.(false);
              onRequestDelete?.(transaction);
            }}
            className="flex h-full flex-col items-center justify-center gap-1 bg-destructive text-destructive-foreground"
          >
            <Trash2 className="h-4 w-4" />
            <span className="text-[9px] font-semibold">{t.common.delete}</span>
          </button>
        </div>
      )}

      <ViewTransition
        name={`transaction-${transaction.id}`}
        share="shared-morph"
        default="none"
      >
      <IntentPrefetchLink
        href={`/transactions/${transaction.id}`}
        transitionTypes={["nav-forward"]}
        prefetchOnTouch={false}
        aria-disabled={bulkMode}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={() => {
          touchStartRef.current = null;
        }}
        onClick={(event) => {
          if (didSwipeRef.current) {
            event.preventDefault();
            event.stopPropagation();
            didSwipeRef.current = false;
            return;
          }
          if (swipeActionsOpen && !bulkMode && swipeActionsEnabled) {
            event.preventDefault();
            onSwipeActionsChange?.(false);
            return;
          }
          if (!bulkMode) return;
          // Mode bulk: kartu tidak boleh membuka detail, klik = pilih transaksi.
          event.preventDefault();
          onToggleSelect?.(transaction.id);
        }}
        className={cn(
          "relative z-10 glass flex items-center justify-between rounded-xl p-3 transition-[transform,outline-color] duration-200 ease-out touch-pan-y cursor-pointer group sm:p-3.5",
          swipeActionsOpen && !bulkMode && swipeActionsEnabled
            ? "-translate-x-28 md:translate-x-0"
            : "translate-x-0",
          bulkMode
            ? selected
              ? "outline-1 outline-primary"
              : "hover:outline-1 hover:outline-primary/40"
            : "hover:outline-1 hover:outline-border-strong",
        )}
      >
        <div className="flex min-w-0 items-center gap-3">
          {bulkMode && (
            <span
              role="checkbox"
              aria-checked={selected}
              tabIndex={0}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onToggleSelect?.(transaction.id);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  event.stopPropagation();
                  onToggleSelect?.(transaction.id);
                }
              }}
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                selected ? "glass-soft border border-primary/20" : "border-border glass-soft"
              }`}
            >
              {selected && <span className="text-[11px] font-bold">✓</span>}
            </span>
          )}
          <div className="w-8 h-8 rounded-lg glass-soft text-foreground flex items-center justify-center shrink-0">
            <DynamicIcon name={cat?.icon || "Tag"} className="w-4 h-4" />
          </div>

          <div className="flex min-w-0 flex-col">
            <span className="truncate text-xs font-bold text-foreground sm:text-sm">
              {formatCategoryName(cat?.name || t.common.uncategorized, language)}
            </span>
            <div className="mt-0.5 flex min-w-0 flex-col gap-0.5 text-[11px] text-foreground-secondary">
              {cleanDesc && <span className="truncate">{cleanDesc}</span>}
              {transaction.payments && transaction.payments.length > 1 ? (
                <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                  {transaction.payments.slice(0, 3).map((leg) => {
                    const legAcc =
                      leg.account ??
                      (leg.account_id === transaction.account_id
                        ? acc
                        : undefined);
                    return (
                      <span
                        key={leg.id || leg.account_id}
                        className="glass-soft flex min-w-0 max-w-full items-center gap-1.5 self-start rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary"
                      >
                        <DynamicIcon
                          name={legAcc?.icon || "Wallet"}
                          className="h-3 w-3 shrink-0"
                        />
                        <span className="truncate">
                          {legAcc?.name || t.common.account}
                        </span>
                      </span>
                    );
                  })}
                  {transaction.payments.length > 3 && (
                    <span className="inline-flex shrink-0 items-center rounded-full bg-foreground/10 px-2 py-0.5 text-[10px] font-bold text-foreground-secondary">
                      +{transaction.payments.length - 3}
                    </span>
                  )}
                </span>
              ) : (
                <span className="glass-soft flex max-w-full items-center gap-1.5 self-start rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary">
                  <DynamicIcon
                    name={acc?.icon || "Wallet"}
                    className="h-3 w-3 shrink-0"
                  />
                  <span className="truncate">{acc?.name || t.common.account}</span>
                </span>
              )}
            </div>

            {allTags.length > 0 && (
              <div className="flex items-center gap-1 mt-1 overflow-hidden">
                {allTags.slice(0, 3).map((tag) => (
                  <span
                    key={tag}
                    {...(bulkMode
                      ? {}
                      : {
                          role: "button",
                          tabIndex: 0,
                          onClick: (event: React.MouseEvent) => {
                            event.preventDefault();
                            event.stopPropagation();
                            if (didSwipeRef.current) {
                              didSwipeRef.current = false;
                              return;
                            }
                            router.push(`/tags?tag=${encodeURIComponent(tag)}`);
                          },
                          onKeyDown: (event: React.KeyboardEvent) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              event.stopPropagation();
                              router.push(`/tags?tag=${encodeURIComponent(tag)}`);
                            }
                          },
                        })}
                    className={cn(
                      "glass-soft text-[9px] font-bold px-1.5 py-0.5 rounded-md",
                      bulkMode
                        ? "text-foreground-secondary"
                        : "cursor-pointer text-primary hover:text-primary-hover",
                    )}
                  >
                    #{tag}
                  </span>
                ))}
                {allTags.length > 3 && (
                  <span className="text-[9px] text-foreground-secondary">
                    +{allTags.length - 3}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="ml-3 flex shrink-0 flex-col items-end">
          <MoneyValue
            amount={isIncome ? Number(transaction.amount) : -Number(transaction.amount)}
            currency={transaction.currency}
            showSign
            className={cn(
              "whitespace-nowrap text-right text-xs font-mono font-bold tracking-tight sm:text-sm",
              isIncome ? "text-success" : "text-foreground",
            )}
          />
          <span className="text-right font-mono leading-tight text-foreground-secondary">
            <span className="block text-[10px]">
              {formatDate(
                instantToDateStringInTimeZone(transaction.transaction_date, timeZone),
                "dd MMM",
              )}
            </span>
            <span className="block text-[9px]">
              {formatInstantInTimeZone(
                isNoonAnchor(transaction.transaction_date, timeZone)
                  ? transaction.created_at
                  : transaction.transaction_date,
                timeZone,
                {
                  hour: "2-digit",
                  minute: "2-digit",
                  hour12: language === "en",
                },
                language === "en" ? "en-US" : "id-ID",
              )}
            </span>
          </span>
        </div>
      </IntentPrefetchLink>
      </ViewTransition>
    </div>
  );
}
