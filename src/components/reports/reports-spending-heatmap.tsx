"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  addDays,
  eachMonthOfInterval,
  format,
  getDaysInMonth,
  parseISO,
  startOfMonth,
} from "date-fns";
import type { Locale } from "date-fns";
import { CalendarDays } from "lucide-react";
import type { EnrichedTransaction } from "@/types/database";
import { formatCurrency } from "@/lib/utils/currency";
import { usePreferredCurrency } from "@/lib/storage/preferred-currency";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { useLanguage } from "@/lib/i18n/language-context";
import { getCleanDescription } from "@/lib/utils/description";
import { DynamicIcon } from "@/components/ui/dynamic-icon";
import { cn } from "@/lib/utils/cn";
import { ReportsCurrencySwitcher } from "@/components/reports/reports-currency-switcher";
import { getTodayDateStringInTimeZone } from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";

interface ReportsSpendingHeatmapProps {
  totalsByCurrency: Record<string, Record<string, number>>;
  maxByCurrency: Record<string, number>;
  txByCurrencyDate: Map<string, EnrichedTransaction[]>;
  intervalStart: Date;
  intervalEnd: Date;
  dateFnsLocale: Locale;
  timeZone?: string;
  selectedCurrency?: string;
  onCurrencyChange?: (currency: string) => void;
}

// Spending calendar: one month grid per month in the interval, cell intensity
// scaled to the busiest day of the selected currency. Amounts stay native per
// currency (switcher above); days with no spending stay plain.
export function ReportsSpendingHeatmap({
  totalsByCurrency,
  maxByCurrency,
  txByCurrencyDate,
  intervalStart,
  intervalEnd,
  dateFnsLocale,
  timeZone: timeZoneProp,
  selectedCurrency: controlledCurrency,
  onCurrencyChange,
}: ReportsSpendingHeatmapProps) {
  const { t } = useLanguage();
  const isPrivate = usePrivacyMode();
  const preferredCurrency = usePreferredCurrency();
  const contextTimeZone = useTimeZone();
  const timeZone = timeZoneProp ?? contextTimeZone;
  const todayKey = getTodayDateStringInTimeZone(timeZone);
  const [currencyChoice, setCurrencyChoice] = useState<string>("");
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const currencies = useMemo(
    () =>
      Object.keys(totalsByCurrency).sort((a, b) => {
        if (a === preferredCurrency) return -1;
        if (b === preferredCurrency) return 1;
        return a.localeCompare(b);
      }),
    [totalsByCurrency, preferredCurrency],
  );

  const activeCurrencyChoice = controlledCurrency ?? currencyChoice;
  const selectedCurrency =
    activeCurrencyChoice && currencies.includes(activeCurrencyChoice)
      ? activeCurrencyChoice
      : currencies[0];
  const setSelectedCurrency = onCurrencyChange ?? setCurrencyChoice;

  const months = useMemo(() => {
    const todayMonthKey = todayKey.slice(0, 7);
    return eachMonthOfInterval({ start: intervalStart, end: intervalEnd }).filter(
      (monthStart) => format(monthStart, "yyyy-MM") <= todayMonthKey,
    );
  }, [intervalStart, intervalEnd, todayKey]);

  const isSingleMonth = months.length === 1;

  const stripRef = useRef<HTMLDivElement>(null);
  const dragStateRef = useRef<{ startX: number; startScroll: number } | null>(
    null,
  );
  const suppressClickRef = useRef(false);

  // Desktop mice emit vertical wheel deltas, which never scroll a horizontal
  // strip. Translate them while the strip can still move in that direction;
  // at either end, let the page scroll normally instead of trapping it.
  useEffect(() => {
    if (isSingleMonth) return;
    const el = stripRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const maxScroll = el.scrollWidth - el.clientWidth;
      if (maxScroll <= 0) return;
      const primary =
        Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (!primary) return;
      const unit =
        e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
      const amount = primary * unit;
      if (
        (amount > 0 && el.scrollLeft < maxScroll) ||
        (amount < 0 && el.scrollLeft > 0)
      ) {
        e.preventDefault();
        el.scrollLeft += amount;
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [isSingleMonth]);

  const weekdayLabels = useMemo(() => {
    const baseSunday = new Date(2023, 0, 1); // 2023-01-01 was a Sunday
    return Array.from({ length: 7 }, (_, i) =>
      format(addDays(baseSunday, i), "EEE", { locale: dateFnsLocale }),
    );
  }, [dateFnsLocale]);

  if (currencies.length === 0 || !selectedCurrency) return null;

  const totals = totalsByCurrency[selectedCurrency] || {};
  const maxDay = maxByCurrency[selectedCurrency] || 0;
  const fmtAmt = (value: number) =>
    maskCurrency(formatCurrency(value, selectedCurrency), isPrivate);

  const selectedTxs = selectedDate
    ? [...(txByCurrencyDate.get(`${selectedCurrency}|${selectedDate}`) || [])].sort(
        (a, b) => b.transaction_date.localeCompare(a.transaction_date),
      )
    : [];

  return (
    <div className="p-5 glass rounded-xl flex flex-col gap-4 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <CalendarDays className="w-4 h-4 text-foreground shrink-0" />
          <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
            {t.reports.spendingCalendarTitle}
          </h2>
        </div>
        {currencies.length > 1 && (
          <ReportsCurrencySwitcher
            currencies={currencies}
            selected={selectedCurrency}
            onChange={(cur) => {
              setSelectedCurrency(cur);
              setSelectedDate(null);
            }}
          />
        )}
      </div>

      <div
        ref={stripRef}
        className={
          isSingleMonth
            ? "mx-auto w-full max-w-[640px]"
            : "flex gap-4 overflow-x-auto pb-2 snap-x snap-mandatory cursor-grab active:cursor-grabbing touch-pan-x touch-pan-y"
        }
        onPointerDown={(e) => {
          if (isSingleMonth || e.pointerType !== "mouse") return;
          const el = stripRef.current;
          if (!el) return;
          dragStateRef.current = {
            startX: e.clientX,
            startScroll: el.scrollLeft,
          };
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Pointer capture is best-effort; drag still works without it.
          }
        }}
        onPointerMove={(e) => {
          const drag = dragStateRef.current;
          const el = stripRef.current;
          if (!drag || !el) return;
          const dx = e.clientX - drag.startX;
          if (Math.abs(dx) > 6) suppressClickRef.current = true;
          el.scrollLeft = drag.startScroll - dx;
        }}
        onPointerUp={() => {
          dragStateRef.current = null;
          // Cleared after any click dispatched by this pointer-up.
          window.setTimeout(() => {
            suppressClickRef.current = false;
          }, 0);
        }}
        onPointerCancel={() => {
          dragStateRef.current = null;
          suppressClickRef.current = false;
        }}
      >
        {months.map((monthStart) => {
          const firstDay = startOfMonth(monthStart);
          const padding = firstDay.getDay();
          const dayCount = getDaysInMonth(monthStart);
          return (
            <div
              key={format(monthStart, "yyyy-MM")}
              className={
                isSingleMonth ? "min-w-0" : "w-full shrink-0 snap-start"
              }
            >
              <div className="mx-auto w-full max-w-[640px] px-1">
              <h3 className="text-xs font-bold text-foreground">
                {format(monthStart, "MMMM yyyy", { locale: dateFnsLocale })}
              </h3>
              <div className="grid grid-cols-7 gap-1 mt-2 text-center text-[9px] font-bold uppercase text-foreground-secondary">
                {weekdayLabels.map((label, i) => (
                  <span key={i}>{label}</span>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1 mt-1">
                {Array.from({ length: padding }).map((_, i) => (
                  <div
                    key={`pad-${i}`}
                    className="h-9 sm:h-10"
                  />
                ))}
                {Array.from({ length: dayCount }, (_, i) => {
                  const day = i + 1;
                  const dateKey = `${format(monthStart, "yyyy-MM")}-${String(day).padStart(2, "0")}`;
                  const total = totals[dateKey] || 0;
                  const isFuture = dateKey > todayKey;
                  const ratio = maxDay > 0 ? total / maxDay : 0;
                  const isSelected = selectedDate === dateKey;
                  return (
                    <button
                      key={dateKey}
                      type="button"
                      disabled={isFuture}
                      onClick={() => {
                        if (suppressClickRef.current) {
                          suppressClickRef.current = false;
                          return;
                        }
                        setSelectedDate(dateKey);
                      }}
                      title={`${format(parseISO(dateKey), "d MMM yyyy", { locale: dateFnsLocale })}: ${fmtAmt(total)}`}
                      className={cn(
                        "rounded-md p-1 flex items-start justify-start text-[10px] font-bold tnum leading-none transition-colors",
                        "h-9 sm:h-10",
                        total <= 0 && "bg-secondary/40 text-foreground-secondary",
                        total > 0 && "text-foreground cursor-pointer",
                        isFuture && "opacity-30 cursor-default",
                        isSelected && "ring-2 ring-inset ring-foreground/60",
                        dateKey === todayKey && !isSelected && "ring-1 ring-inset ring-foreground/40",
                      )}
                      style={
                        total > 0
                          ? {
                              backgroundColor: `color-mix(in srgb, var(--token-chart-2) ${Math.round(14 + ratio * 72)}%, transparent)`,
                            }
                          : undefined
                      }
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
              </div>
            </div>
          );
        })}
      </div>

      {selectedDate ? (
        <div className="border-t border-border pt-3 flex flex-col gap-1 min-w-0">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-bold text-foreground truncate">
              {format(parseISO(selectedDate), "EEEE, d MMMM yyyy", {
                locale: dateFnsLocale,
              })}
            </span>
            <span className="font-mono font-bold text-destructive tnum shrink-0">
              -{fmtAmt(totals[selectedDate] || 0)}
            </span>
          </div>
          {selectedTxs.length === 0 ? (
            <p className="text-[11px] text-foreground-secondary py-2">
              {t.reports.noTransactions}
            </p>
          ) : (
            <div className="divide-y divide-border">
              {selectedTxs.map((tx) => {
                const legs =
                  tx.payments && tx.payments.length > 1 ? tx.payments : null;
                return (
                <Link
                  key={tx.id}
                  href={`/transactions/${tx.id}`}
                  className="w-full py-2.5 flex items-center justify-between gap-3 text-xs cursor-pointer hover:glass-soft transition-colors rounded-md"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span className="glass-soft w-8 h-8 rounded-lg flex items-center justify-center shrink-0">
                      <DynamicIcon
                        name={tx.category?.icon || "Tag"}
                        className="w-4 h-4"
                      />
                    </span>
                    <span className="flex flex-col min-w-0">
                      <span className="font-bold text-foreground truncate">
                        {getCleanDescription(tx.description) ||
                          tx.category?.name ||
                          t.common.custom}
                      </span>
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] font-mono text-foreground-secondary">
                        <span className="truncate">
                          {tx.category?.name || t.reports.uncategorized}
                        </span>
                        {legs ? (
                          <span className="flex min-w-0 flex-wrap items-center gap-1.5 font-sans">
                            {legs.slice(0, 3).map((leg) => {
                              const legAcc =
                                leg.account ??
                                (leg.account_id === tx.account_id
                                  ? tx.account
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
                            {legs.length > 3 && (
                              <span className="inline-flex shrink-0 items-center rounded-full bg-foreground/10 px-2 py-0.5 text-[10px] font-bold text-foreground-secondary">
                                +{legs.length - 3}
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="truncate">{tx.account?.name}</span>
                        )}
                      </span>
                    </span>
                  </span>
                  <span className="font-mono font-bold text-destructive tnum shrink-0">
                    -{fmtAmt(Number(tx.amount) || 0)}
                  </span>
                </Link>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <p className="text-[10px] text-foreground-secondary text-center">
          {t.reports.heatmapHint}
        </p>
      )}
    </div>
  );
}
