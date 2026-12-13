"use client";

import { DynamicIcon } from "@/components/ui/dynamic-icon";
import { MoneyValue } from "@/components/ui/money-display";
import { useLanguage } from "@/lib/i18n/language-context";
import type {
  Account,
  EnrichedTransactionSplit,
  TransactionType,
} from "@/types/database";

interface ReadOnlyPaymentSplitsProps {
  payments?: EnrichedTransactionSplit[];
  accounts?: Account[];
  totalAmount: number;
  currency: string;
  type: TransactionType;
}

function accountForLeg(
  leg: EnrichedTransactionSplit,
  accounts?: Account[],
): Account | undefined {
  return leg.account ?? accounts?.find((a) => a.id === leg.account_id);
}

/**
 * Read-only payment-leg breakdown for the transaction detail page: every leg
 * with its share of the total, plus a total footer. Transaction cards only
 * carry a compact "Split payment" badge — per-account amounts live here.
 * Returns null for single-leg transactions, whose callers render the legacy
 * single-account UI unchanged.
 */
export function ReadOnlyPaymentSplits({
  payments,
  accounts,
  totalAmount,
  currency,
  type,
}: ReadOnlyPaymentSplitsProps) {
  const { t } = useLanguage();
  if (!payments || payments.length <= 1) return null;

  const signed = (amount: number) =>
    type === "expense" ? -Math.abs(amount) : Math.abs(amount);

  return (
    <div className="flex flex-col">
      <div className="flex flex-col divide-y divide-border">
        {payments.map((leg) => {
          const acc = accountForLeg(leg, accounts);
          const pct =
            totalAmount > 0
              ? Math.round((Math.abs(Number(leg.amount)) / totalAmount) * 100)
              : 0;
          return (
            <div
              key={leg.id || leg.account_id}
              className="flex items-center gap-3 py-2.5"
            >
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded glass-soft text-foreground">
                <DynamicIcon name={acc?.icon || "Wallet"} className="h-4 w-4" />
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-xs font-bold text-foreground">
                  {acc?.name} ({leg.currency || currency})
                </span>
                <span className="w-fit rounded-md glass px-1.5 py-0.5 text-[9px] font-bold text-foreground-secondary">
                  {t.quickAdd.splitPaymentShareOfTotal.replace(
                    "{pct}",
                    String(pct),
                  )}
                </span>
              </div>
              <MoneyValue
                amount={signed(Number(leg.amount))}
                currency={leg.currency || currency}
                showSign
                className="w-20 shrink-0 text-right text-xs font-bold sm:w-24"
              />
            </div>
          );
        })}
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-border pt-2.5">
        <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
          {t.quickAdd.splitPaymentTotalLabel}
        </span>
        <MoneyValue
          amount={signed(totalAmount)}
          currency={currency}
          showSign
          className="w-20 shrink-0 text-right text-xs font-bold sm:w-24"
        />
      </div>
    </div>
  );
}
