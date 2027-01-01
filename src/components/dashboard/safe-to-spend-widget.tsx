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
  const comparedAmount = Math.max(0, safePool) + Math.max(0, obligations);
  const safePoolShare =
    comparedAmount > 0 ? (Math.max(0, safePool) / comparedAmount) * 100 : 0;
  const obligationShare = comparedAmount > 0 ? 100 - safePoolShare : 0;

  return (
    <div className="glass flex flex-col rounded-2xl p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold text-foreground">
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
        <>
          <div className="mt-3 grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:gap-4">
            <div className="min-w-0">
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                <MoneyValue
                  amount={perDay}
                  currency={displayCurrency}
                  className="break-words text-2xl font-semibold tracking-tight text-foreground [overflow-wrap:anywhere] sm:text-3xl"
                />
                <span className="text-sm text-foreground-secondary">
                  / {t.dashboard.safeToSpendPerDay}
                </span>
              </div>
            </div>
            <Image
              src="/icons/spend-safe.svg"
              alt=""
              aria-hidden="true"
              width={96}
              height={96}
              unoptimized
              className="h-20 w-20 object-contain sm:h-24 sm:w-24"
            />
          </div>

          <div
            role="img"
            aria-label={`${t.dashboard.safeToSpendPool} ${safePoolShare.toFixed(0)}%, ${t.dashboard.safeToSpendObligations} ${obligationShare.toFixed(0)}%`}
            className="celestial-bar-track mt-3 flex h-2.5 overflow-hidden rounded-full"
          >
            <div
              className="celestial-bar-success h-full"
              style={{ width: `${safePoolShare}%` }}
            />
            <div
              className="celestial-bar-warning h-full"
              style={{ width: `${obligationShare}%` }}
            />
          </div>

          <div className="mt-2 grid grid-cols-2 gap-4">
            <div className="min-w-0">
              <p className="text-xs text-foreground-secondary">
                {t.dashboard.safeToSpendPool}
              </p>
              <MoneyValue
                amount={safePool}
                currency={displayCurrency}
                className="mt-1 block break-words text-sm font-semibold text-foreground [overflow-wrap:anywhere]"
              />
            </div>
            <div className="min-w-0 border-l border-border/60 pl-4">
              <p className="text-xs text-foreground-secondary">
                {t.dashboard.safeToSpendObligations}
              </p>
              <MoneyValue
                amount={obligations}
                currency={displayCurrency}
                className="mt-1 block break-words text-sm font-semibold text-foreground [overflow-wrap:anywhere]"
              />
            </div>
          </div>
        </>
      ) : (
        <p className="mt-4 text-sm text-foreground-secondary">
          {t.dashboard.safeToSpendEmpty}
        </p>
      )}
    </div>
  );
}
