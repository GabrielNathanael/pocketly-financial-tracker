"use client";

import React from "react";
import { ViewTransition } from "react";
import { Account } from "@/types/database";
import { IntentPrefetchLink } from "@/components/ui/intent-prefetch-link";
import { DynamicIcon } from "@/components/ui/dynamic-icon";
import { type ForexRatesMap } from "@/lib/utils/currency";
import { usePreferredCurrency } from "@/lib/storage/preferred-currency";
import { useLanguage } from "@/lib/i18n/language-context";
import { MoneyWithConversion } from "@/components/ui/money-display";
import { outstandingAmount } from "@/lib/credit-cards/summary";
import { ChevronRight, BadgeCheck } from "lucide-react";
import { cn } from "@/lib/utils/cn";

interface AccountCardProps {
  account: Account;
  rates?: ForexRatesMap | number;
}

export function AccountCard({ account, rates }: AccountCardProps) {
  const { t } = useLanguage();
  const displayCurrency = usePreferredCurrency();
  const isDefault = account.is_default;
  const balance = Number(account.current_balance) || 0;
  // Credit cards carry debt as a negative balance; show it as a positive
  // outstanding amount with its own label instead of a bare minus number.
  const outstanding =
    account.type === "credit_card" ? outstandingAmount(balance) : 0;
  const showOutstanding = outstanding > 0;

  return (
    <IntentPrefetchLink
      href={`/accounts/${account.id}`}
      transitionTypes={["nav-forward"]}
      className="block"
    >
      <ViewTransition
        name={`account-${account.id}`}
        share="shared-morph"
        default="none"
      >
        <div className="glass flex items-center justify-between p-4 rounded-xl transition-colors cursor-pointer group hover:outline-1 hover:outline-border-strong">
          <div className="flex items-center gap-3 min-w-0">
            <div className="glass-soft w-9 h-9 rounded-lg text-foreground flex items-center justify-center shrink-0">
              <DynamicIcon name={account.icon || "Wallet"} className="w-4 h-4" />
            </div>

            <div className="flex flex-col min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-xs sm:text-sm font-bold text-foreground truncate min-w-0">
                  {account.name}
                </span>
                {isDefault && (
                  <span
                    className="inline-flex items-center justify-center p-1 rounded text-[9px] font-bold glass-soft text-foreground-secondary border border-border shrink-0"
                    title={t.common.defaultBadge}
                    aria-label={t.common.defaultBadge}
                  >
                    <BadgeCheck className="w-3 h-3" />
                  </span>
                )}
              </div>
              <span className="flex items-center gap-2 text-[11px] text-foreground-secondary truncate">
                <span>{t.accounts.types[account.type] || account.type}</span>
                <span>{account.currency}</span>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 min-w-0 ml-3">
            <div className="flex flex-col items-end min-w-0">
              {showOutstanding && (
                <span className="max-w-full truncate text-[9px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.accounts.creditCard.outstandingLabel}
                </span>
              )}
              <MoneyWithConversion
                amount={showOutstanding ? outstanding : balance}
                currency={account.currency}
                displayCurrency={displayCurrency}
                rates={rates}
                truncate
                amountClassName={cn(
                  "text-xs sm:text-sm font-mono font-bold tracking-tight tnum",
                  balance < 0 ? "text-destructive" : "text-foreground",
                )}
                approxClassName="text-[10px] font-mono text-foreground-secondary tnum"
                className="items-end"
              />
            </div>
            <ChevronRight className="w-4 h-4 text-foreground-secondary group-hover:text-foreground transition-colors shrink-0" />
          </div>
        </div>
      </ViewTransition>
    </IntentPrefetchLink>
  );
}
