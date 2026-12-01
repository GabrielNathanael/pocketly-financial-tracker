"use client";

import React from "react";
import Link from "next/link";
import { Account } from "@/types/database";
import { DynamicIcon } from "@/components/ui/dynamic-icon";
import { formatCurrency } from "@/lib/utils/currency";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { useLanguage } from "@/lib/i18n/language-context";
import { ChevronRight, BadgeCheck } from "lucide-react";
import { cn } from "@/lib/utils/cn";

interface AccountCardProps {
  account: Account;
}

export function AccountCard({ account }: AccountCardProps) {
  const { t } = useLanguage();
  const isPrivate = usePrivacyMode();
  const isDefault = account.is_default;

  return (
    <Link
      href={`/accounts/${account.id}`}
      className="glass flex items-center justify-between p-4 rounded-xl transition-colors cursor-pointer group hover:outline-1 hover:outline-border-strong"
    >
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
          <span className="text-[11px] text-foreground-secondary truncate">
            {t.accounts.types[account.type] || account.type} •{" "}
            {account.currency}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0 ml-3">
        <span
          className={cn(
            "text-xs sm:text-sm font-mono font-bold tracking-tight tnum",
            Number(account.current_balance) < 0
              ? "text-destructive"
              : "text-foreground",
          )}
        >
          {maskCurrency(
            formatCurrency(account.current_balance, account.currency),
            isPrivate,
          )}
        </span>
        <ChevronRight className="w-4 h-4 text-foreground-secondary group-hover:text-foreground transition-colors" />
      </div>
    </Link>
  );
}
