"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, Wallet } from "lucide-react";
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

  return (
    <div className="glass rounded-2xl p-5 flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <div className="glass-soft w-8 h-8 rounded-lg flex items-center justify-center text-foreground shrink-0">
            <Wallet className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-foreground truncate">
              {t.dashboard.safeToSpendTitle}
            </h2>
            <p className="text-[11px] text-foreground-secondary">
              {t.dashboard.safeToSpendDaysLeft.replace("{n}", String(daysLeft))}
            </p>
          </div>
        </div>
        <Link
          href="/utilities/safe-to-spend"
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-foreground-secondary hover:text-foreground transition-colors shrink-0"
        >
          {t.dashboard.safeToSpendDetails}
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {hasData ? (
        <>
          <div className="min-w-0">
            <div className="flex items-baseline gap-2 min-w-0">
              <MoneyValue
                amount={perDay}
                currency={displayCurrency}
                className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground break-words [overflow-wrap:anywhere]"
              />
              <span className="text-xs text-foreground-secondary shrink-0">
                / {t.dashboard.safeToSpendPerDay}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-border/60">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                {t.dashboard.safeToSpendPool}
              </p>
              <MoneyValue
                amount={safePool}
                currency={displayCurrency}
                className="text-sm font-bold text-foreground break-words [overflow-wrap:anywhere]"
              />
            </div>
            <div className="min-w-0 sm:text-right">
              <p className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                {t.dashboard.safeToSpendObligations}
              </p>
              <MoneyValue
                amount={obligations}
                currency={displayCurrency}
                className="text-sm font-bold text-foreground break-words [overflow-wrap:anywhere]"
              />
            </div>
          </div>
        </>
      ) : (
        <p className="text-xs text-foreground-secondary">
          {t.dashboard.safeToSpendEmpty}
        </p>
      )}
    </div>
  );
}
