"use client";

import React from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";
import { MoneyValue } from "@/components/ui/money-display";

interface SafeToSpendWidgetProps {
  displayCurrency: string;
  perDay: number;
  safePool: number;
  obligations: number;
  daysLeft: number;
  hasData: boolean;
}

export function SafeToSpendWidget({
  displayCurrency,
  perDay,
  safePool,
  obligations,
  daysLeft,
  hasData,
}: SafeToSpendWidgetProps) {
  const { t } = useLanguage();
  const deficit = safePool < 0;
  const shortfall = deficit ? Math.abs(safePool) : 0;
  const safePoolPositive = Math.max(0, safePool);
  const comparedAmount = safePoolPositive + Math.max(0, obligations);
  const safePoolShare =
    comparedAmount > 0 ? (safePoolPositive / comparedAmount) * 100 : 0;
  const safePercentLabel = t.dashboard.safeToSpendSafePercent.replace(
    "{pct}",
    `${Math.round(safePoolShare)}`
  );

  return (
    <div className="glass relative isolate flex flex-col overflow-hidden rounded-2xl p-4 sm:p-5">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 rounded-t-[50%_24px] transition-[height] duration-500 motion-reduce:transition-none"
        style={{
          height: `${safePoolShare}%`,
          backgroundColor: "var(--token-glass-fill)",
          backgroundImage: "var(--token-glass-iridescence)",
        }}
      />

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">
            {t.dashboard.safeToSpendTitle}
          </h2>
          <p className="mt-1 text-xs text-foreground-secondary">
            {t.dashboard.safeToSpendDaysLeft.replace("{n}", String(daysLeft))}
          </p>
        </div>
        <Link
          href="/utilities/safe-to-spend"
          className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-foreground-secondary transition-colors hover:text-foreground"
        >
          {t.dashboard.safeToSpendDetails}
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {hasData ? (
        <div className="mt-2 flex flex-col gap-4 sm:mt-3">
          <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
            <div className="order-2 flex min-w-0 flex-col items-center text-center sm:order-1 sm:items-start sm:text-left">
              <div className="flex min-w-0 flex-wrap items-baseline justify-center gap-x-2 gap-y-1 sm:justify-start">
                <MoneyValue
                  amount={deficit ? 0 : perDay}
                  currency={displayCurrency}
                  className={`break-words text-3xl font-bold tracking-tight [overflow-wrap:anywhere] sm:text-4xl ${deficit ? "text-destructive" : "text-foreground"}`}
                />
                <span className="text-sm text-foreground-secondary">
                  / {t.dashboard.safeToSpendPerDay}
                </span>
              </div>
              <p className={`mt-1 text-sm ${deficit ? "font-semibold text-destructive" : "text-foreground-secondary"}`}>
                {deficit ? t.dashboard.safeToSpendShortfall : safePercentLabel}
              </p>
            </div>

            <Image
              src="/icons/spend-safe.svg"
              alt=""
              aria-hidden="true"
              width={112}
              height={112}
              unoptimized
              className="order-1 h-24 w-24 shrink-0 object-contain sm:order-2 sm:h-28 sm:w-28"
            />
          </div>

          <dl className="grid grid-cols-1 gap-2 border-t border-border/50 pt-4 sm:grid-cols-2 sm:gap-x-8 sm:gap-y-2">
            <div className="flex items-center justify-between gap-3 min-w-0">
              <dt className="text-sm text-foreground-secondary truncate">
                {deficit ? t.dashboard.safeToSpendShortfall : t.dashboard.safeToSpendPool}
              </dt>
              <dd className="shrink-0">
                <MoneyValue
                  amount={deficit ? shortfall : safePool}
                  currency={displayCurrency}
                  className={`block text-sm font-bold sm:text-base ${deficit ? "text-destructive" : "text-foreground"}`}
                />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 min-w-0">
              <dt className="text-sm text-foreground-secondary truncate">
                {t.dashboard.safeToSpendObligations}
              </dt>
              <dd className="shrink-0">
                <MoneyValue
                  amount={obligations}
                  currency={displayCurrency}
                  className="block text-sm font-bold text-foreground sm:text-base"
                />
              </dd>
            </div>
          </dl>
        </div>
      ) : (
        <p className="mt-4 text-sm text-foreground-secondary">
          {t.dashboard.safeToSpendEmpty}
        </p>
      )}
    </div>
  );
}