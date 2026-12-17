"use client";

import React from "react";
import { AlertCircle, Check, ChevronDown, ChevronUp } from "lucide-react";
import { MoneyValue } from "@/components/ui/money-display";
import { useLanguage } from "@/lib/i18n/language-context";
import { cn } from "@/lib/utils/cn";
import { getCurrencyMinorUnit } from "@/lib/utils/currency";
import type { TransactionItem } from "@/lib/utils/transaction-items";
import {
  computeTransactionCharges,
  computeTransactionItemsTotals,
  type TransactionChargeRow,
} from "@/lib/utils/transaction-charges";

interface ItemsTotalsSummaryProps {
  items: TransactionItem[];
  charges: TransactionChargeRow[];
  currency: string;
  /** Transaction amount, when the view has one (quick add / edit). */
  amount?: number;
  /**
   * preview = read-only item preview, edit = summary bar under the editor,
   * detail = transaction detail (shows the outside-breakdown difference).
   */
  variant?: "preview" | "edit" | "detail";
  /** Force the Split Bill "my portion" layout (auto-detected from items). */
  isPortion?: boolean;
  /** Renders the "set as transaction total" shortcut when provided. */
  onSyncTotal?: () => void;
  className?: string;
}

/**
 * Shared item/charges summary used by Quick Add, the transaction form and the
 * transaction detail. All numbers come from computeTransactionItemsTotals so
 * the three views can never disagree about what the breakdown expects.
 */
export function ItemsTotalsSummary({
  items,
  charges,
  currency,
  amount,
  variant = "preview",
  isPortion,
  onSyncTotal,
  className,
}: ItemsTotalsSummaryProps) {
  const { t } = useLanguage();
  const qa = t.quickAdd;
  const [expanded, setExpanded] = React.useState(variant === "detail");

  const totals = computeTransactionItemsTotals(items, charges, {
    currency,
    isPortion,
  });
  const { amounts } = computeTransactionCharges(totals.itemsTotal, charges);
  const hasCharges = charges.length > 0;
  const hasAmount = amount !== undefined && amount > 0;
  const factor = 10 ** getCurrencyMinorUnit(currency);
  const remaining = hasAmount
    ? Math.round((amount - totals.expectedTotal) * factor) / factor
    : 0;
  const outsideDiff =
    variant === "detail" && amount !== undefined
      ? Math.round((amount - totals.expectedTotal) * factor) / factor
      : 0;

  if (items.length === 0 && charges.length === 0) return null;

  const kindLabel = (kind: TransactionChargeRow["kind"], name: string) =>
    kind === "tax"
      ? qa.chargeTax
      : kind === "service"
        ? qa.chargeService
        : kind === "discount"
          ? qa.discount
          : name.trim() || qa.chargeOther;

  const canExpand = charges.length > 1;
  const chargeLabel =
    charges.length === 1
      ? kindLabel(charges[0].kind, charges[0].name)
      : totals.isPortion
        ? qa.portionChargesLabel
        : qa.chargesTitle;

  const chargeRow = hasCharges ? (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1 text-foreground-secondary">
          <span className="truncate">{chargeLabel}</span>
          {canExpand && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              aria-expanded={expanded}
              aria-label={qa.chargesTitle}
              className="shrink-0 cursor-pointer rounded p-0.5 text-foreground-secondary transition-colors hover:text-foreground"
            >
              {expanded ? (
                <ChevronUp className="h-3 w-3" />
              ) : (
                <ChevronDown className="h-3 w-3" />
              )}
            </button>
          )}
        </span>
        {totals.chargesNet < 0 ? (
          <span className="flex shrink-0 items-center font-bold text-destructive">
            −
            <MoneyValue
              amount={Math.abs(totals.chargesNet)}
              currency={currency}
              className="text-inherit"
            />
          </span>
        ) : (
          <MoneyValue
            amount={totals.chargesNet}
            currency={currency}
            showSign={totals.chargesNet > 0}
            className="shrink-0 font-bold text-foreground"
          />
        )}
      </div>
      {expanded && canExpand && (
        <div className="flex flex-col gap-0.5 border-l border-border/60 pl-2">
          {charges.map((charge, idx) => (
            <div
              key={idx}
              className="flex items-center justify-between gap-2 text-[10px]"
            >
              <span className="min-w-0 truncate text-foreground-secondary">
                {kindLabel(charge.kind, charge.name)}
                {charge.amount_mode === "percent" && charge.amount_value > 0
                  ? ` ${charge.amount_value}%`
                  : ""}
              </span>
              <span className="flex shrink-0 items-center font-mono">
                <span
                  className={
                    charge.kind === "discount"
                      ? "text-destructive"
                      : "text-foreground-secondary"
                  }
                >
                  {charge.kind === "discount" ? "−" : "+"}
                </span>
                <MoneyValue
                  amount={Math.abs(amounts[idx] || 0)}
                  currency={currency}
                  className={
                    charge.kind === "discount"
                      ? "text-destructive"
                      : "text-foreground-secondary"
                  }
                />
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  ) : null;

  return (
    <div
      className={cn(
        "flex flex-col gap-1 border-t border-border text-[11px] font-mono",
        variant === "detail" ? "pt-1" : "pt-2",
        className,
      )}
    >
      {totals.isPortion ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <span className="text-foreground-secondary">
              {qa.portionItemLabel}
            </span>
            <MoneyValue
              amount={totals.myPortionTotal}
              currency={currency}
              className="font-bold text-foreground"
            />
          </div>
          {chargeRow}
          {hasCharges && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-foreground-secondary">
                {qa.portionTotalLabel}
              </span>
              <MoneyValue
                amount={totals.myPortionTotal + totals.chargesNet}
                currency={currency}
                className="font-bold text-foreground"
              />
            </div>
          )}
        </>
      ) : (
        <>
          {items.length > 0 && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-foreground-secondary">
                {qa.receiptTotalLabel}
              </span>
              <MoneyValue
                amount={totals.itemsTotal}
                currency={currency}
                className="font-bold text-foreground"
              />
            </div>
          )}
          {chargeRow}
          {hasCharges && !totals.hasSharedItems && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-foreground-secondary">
                {qa.chargeComputedTotal}
              </span>
              <MoneyValue
                amount={totals.itemsTotal + totals.chargesNet}
                currency={currency}
                className="font-bold text-foreground"
              />
            </div>
          )}
          {totals.hasSharedItems && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-foreground-secondary">
                {qa.myPortionTotalLabel}
              </span>
              <MoneyValue
                amount={totals.myPortionTotal}
                currency={currency}
                className="font-bold text-success"
              />
            </div>
          )}
        </>
      )}

      {variant !== "detail" && hasAmount ? (
        totals.expectedTotal === amount ? (
          <span className="flex items-center gap-1 text-[10px] font-bold text-success">
            <Check className="h-3 w-3" />
            <span>{t.transactions.matchedFull}</span>
          </span>
        ) : remaining > 0 ? (
          <span className="text-[10px] font-bold text-info">
            {qa.unitemizedRemaining}: +
            <MoneyValue
              amount={remaining}
              currency={currency}
              className="text-inherit"
            />
          </span>
        ) : remaining < 0 ? (
          <span className="flex items-center gap-1 text-[10px] font-bold text-destructive">
            <AlertCircle className="h-3 w-3" />
            <span>
              <MoneyValue
                amount={Math.abs(remaining)}
                currency={currency}
                className="text-inherit"
              />{" "}
              ({t.transactions.exceedsLabel})
            </span>
          </span>
        ) : null
      ) : null}

      {variant === "detail" && outsideDiff !== 0 && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-foreground-secondary">
            {qa.outsideItemsLabel}
          </span>
          {outsideDiff < 0 ? (
            <span className="flex items-center font-semibold text-destructive">
              −
              <MoneyValue
                amount={Math.abs(outsideDiff)}
                currency={currency}
                className="text-inherit"
              />
            </span>
          ) : (
            <MoneyValue
              amount={outsideDiff}
              currency={currency}
              showSign
              className="font-semibold text-info"
            />
          )}
        </div>
      )}

      {variant === "edit" &&
        onSyncTotal &&
        amount !== undefined &&
        totals.expectedTotal > 0 &&
        totals.expectedTotal !== amount && (
          <button
            type="button"
            onClick={onSyncTotal}
            className="mt-1 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border-dashed border-border-strong px-2 py-1.5 text-[11px] font-medium text-foreground-secondary glass transition-colors hover:glass-strong"
          >
            <Check className="h-3 w-3 text-success" />
            <span>
              {qa.syncTotalWithItems}:{" "}
              <MoneyValue
                amount={totals.expectedTotal}
                currency={currency}
                className="font-bold text-inherit"
              />
            </span>
          </button>
        )}
    </div>
  );
}
