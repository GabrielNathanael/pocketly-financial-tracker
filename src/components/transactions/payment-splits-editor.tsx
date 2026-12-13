"use client";

import {
  Check,
  CircleAlert,
  CornerDownLeft,
  Plus,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { NumberInput } from "@/components/ui/number-input";
import { SwitchToggle } from "@/components/ui/switch-toggle";
import { useLanguage } from "@/lib/i18n/language-context";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { formatCurrency } from "@/lib/utils/currency";
import {
  MAX_PAYMENT_SPLIT_LEGS,
  computeRemainingForLeg,
  getPaymentSplitValidationError,
  getSplitCurrencyMinorUnit,
  summarizePaymentSplits,
  type PaymentSplitDraft,
} from "@/lib/payments/transaction-splits";
import type { TextParseFieldMark } from "@/lib/text-transaction/types";
import type { Account, TransactionType } from "@/types/database";
import { cn } from "@/lib/utils/cn";

interface PaymentSplitsEditorProps {
  accounts: Account[];
  /** Legs state owned by the parent form (at least one leg). */
  legs: PaymentSplitDraft[];
  onLegsChange: (legs: PaymentSplitDraft[]) => void;
  totalAmount: number;
  currency: string;
  type: TransactionType;
  /** Fired when the first (primary) leg account changes. */
  onPrimaryAccountChange?: (accountId: string) => void;
  accountMark?: TextParseFieldMark | null;
  onAccountMarkPress?: () => void;
  disabled?: boolean;
}

/**
 * Shared split-payment editor for Quick Add and the transaction form.
 *
 * Compact mobile layout (progressive disclosure: split is an explicit
 * opt-in next to the single-account select):
 * - Off: one account select + a "Split payment" switch (celestial
 *   `gloss-strong` track when on, matching the bulk-mode chip).
 * - On: each leg is one compact card (label + delete in its header) with
 *   fields stacked vertically full-width inside (account select, then
 *   shared `NumberInput` amount) — never side by side on narrow screens.
 *   No summary card: allocation status is a single text line under the cards.
 * Split mode is derived from `legs.length > 1`. Works for expense and
 * income; legs are restricted to the transaction currency.
 */
export function PaymentSplitsEditor({
  accounts,
  legs,
  onLegsChange,
  totalAmount,
  currency,
  onPrimaryAccountChange,
  accountMark,
  onAccountMarkPress,
  disabled = false,
}: PaymentSplitsEditorProps) {
  const { t } = useLanguage();
  const isPrivate = usePrivacyMode();
  const qa = t.quickAdd;

  const splitOn = legs.length > 1;
  const sameCurrency = (a: Account) =>
    a.currency.toUpperCase() === currency.toUpperCase();
  const filteredAccounts = splitOn ? accounts.filter(sameCurrency) : accounts;

  const summary = summarizePaymentSplits(legs, totalAmount, currency);
  const validationError = splitOn
    ? getPaymentSplitValidationError(legs, totalAmount, currency)
    : null;

  const money = (value: number) =>
    maskCurrency(formatCurrency(value, currency), isPrivate);

  const updateLeg = (index: number, patch: Partial<PaymentSplitDraft>) => {
    // Changing the primary account to a different currency while split is
    // on collapses back to a single leg: the other legs are denominated in
    // the old currency and cannot follow the transaction currency switch.
    if (splitOn && index === 0 && patch.accountId) {
      const nextPrimary = accounts.find((a) => a.id === patch.accountId);
      if (
        nextPrimary &&
        nextPrimary.currency.toUpperCase() !== currency.toUpperCase()
      ) {
        onLegsChange([
          {
            accountId: patch.accountId,
            amountStr: totalAmount > 0 ? String(totalAmount) : "",
          },
        ]);
        onPrimaryAccountChange?.(patch.accountId);
        return;
      }
    }
    const next = legs.map((leg, i) =>
      i === index ? { ...leg, ...patch } : leg,
    );
    onLegsChange(next);
    if (index === 0 && patch.accountId) {
      onPrimaryAccountChange?.(patch.accountId);
    }
  };

  const handleToggle = () => {
    if (disabled) return;
    if (!splitOn) {
      const primary = legs[0]?.accountId ?? "";
      onLegsChange([
        {
          accountId: primary,
          amountStr: totalAmount > 0 ? String(totalAmount) : "",
        },
        { accountId: "", amountStr: "" },
      ]);
    } else {
      onLegsChange([
        {
          accountId: legs[0]?.accountId ?? "",
          amountStr: totalAmount > 0 ? String(totalAmount) : "",
        },
      ]);
    }
  };

  const handleRemoveLeg = (index: number) => {
    const next = legs.filter((_, i) => i !== index);
    if (next.length <= 1) {
      onLegsChange([
        {
          accountId: next[0]?.accountId ?? legs[0]?.accountId ?? "",
          amountStr: totalAmount > 0 ? String(totalAmount) : "",
        },
      ]);
      return;
    }
    onLegsChange(next);
  };

  const handleAddLeg = () => {
    if (legs.length >= MAX_PAYMENT_SPLIT_LEGS) return;
    onLegsChange([...legs, { accountId: "", amountStr: "" }]);
  };

  const handleFillRemaining = (index: number) => {
    const remaining = computeRemainingForLeg(legs, index, totalAmount, currency);
    updateLeg(index, { amountStr: remaining > 0 ? String(remaining) : "" });
  };

  const markIcon =
    accountMark && onAccountMarkPress ? (
      <button
        type="button"
        onClick={onAccountMarkPress}
        title={qa.textParseAttention}
        aria-label={qa.textParseAttention}
        className="flex h-9 w-9 cursor-pointer items-center justify-center shrink-0"
      >
        {accountMark.kind === "warning" ? (
          <TriangleAlert className="h-4 w-4 text-warning" />
        ) : (
          <CircleAlert className="h-4 w-4 text-info" />
        )}
      </button>
    ) : null;

  const splitToggle = (
    <SwitchToggle
      checked={splitOn}
      onToggle={handleToggle}
      label={qa.splitPaymentToggle}
      disabled={disabled}
    />
  );

  const accountSelectClassName = (isPrimary: boolean) =>
    cn(
      "min-h-10 py-2 rounded-xl text-xs",
      isPrimary &&
        accountMark?.kind === "warning" &&
        "!border-warning/60 ring-2 ring-warning/25",
      isPrimary &&
        accountMark?.kind === "guess" &&
        "!border-info/40 ring-2 ring-info/20",
    );

  if (!splitOn) {
    return (
      <div className="flex flex-col gap-1">
        <div className="flex min-h-9 items-center justify-between">
          <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {qa.account}
          </label>
          <span className="inline-flex items-center">
            {markIcon}
            {splitToggle}
          </span>
        </div>
        <SearchableSelect
          value={legs[0]?.accountId ?? ""}
          onValueChange={(value) => updateLeg(0, { accountId: value })}
          options={filteredAccounts.map((a) => ({
            value: a.id,
            label: a.name,
            icon: a.icon || "Wallet",
            badge: `(${a.currency})`,
          }))}
          placeholder={qa.selectAccount}
          searchPlaceholder={qa.searchAccount}
          emptyText={qa.noAccountFound}
          disabled={disabled}
          triggerClassName={cn(accountSelectClassName(true), "min-h-11 py-2.5")}
        />
      </div>
    );
  }

  const statusText = validationError
    ? validationError === "needsAccount"
      ? qa.splitPaymentNeedsAccount
      : validationError === "duplicateAccount"
        ? qa.splitPaymentDuplicateAccount
        : validationError === "invalidAmount"
          ? qa.splitPaymentInvalidAmount
          : summary.remaining > 0
            ? qa.splitPaymentShort.replace("{amount}", money(summary.remaining))
            : qa.splitPaymentOver.replace("{amount}", money(-summary.remaining))
    : qa.splitPaymentMatch;
  const statusTone = validationError
    ? summary.remaining < 0
      ? "text-destructive"
      : "text-warning"
    : "text-success";

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {qa.splitPaymentLabel}
          </span>
          <span className="gloss-strong rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none">
            {legs.length}
          </span>
          {markIcon}
        </span>
        {splitToggle}
      </div>

      <div className="flex flex-col gap-1.5">
        {legs.map((leg, index) => {
          const takenByOthers = new Set(
            legs.filter((_, i) => i !== index).map((l) => l.accountId),
          );
          // Primary leg may switch currency (collapsing split, see
          // updateLeg); secondary legs stay in the transaction currency.
          const options = (index === 0 ? accounts : filteredAccounts)
            .filter((a) => a.id === leg.accountId || !takenByOthers.has(a.id))
            .map((a) => ({
              value: a.id,
              label: a.name,
              icon: a.icon || "Wallet",
              badge: `(${a.currency})`,
              disabled: takenByOthers.has(a.id),
            }));
          const remaining = computeRemainingForLeg(
            legs,
            index,
            totalAmount,
            currency,
          );
          const isLast = index === legs.length - 1;
          return (
            <div
              key={index}
              className="flex flex-col gap-2 rounded-xl glass-soft p-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {qa.splitPaymentLegLabel.replace("{n}", String(index + 1))}
                </span>
                {index > 0 && (
                  <button
                    type="button"
                    onClick={() => handleRemoveLeg(index)}
                    disabled={disabled}
                    aria-label={qa.splitPaymentRemoveAccount}
                    className="-my-1 -mr-1 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-destructive transition-opacity hover:opacity-75 disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
              <SearchableSelect
                value={leg.accountId}
                onValueChange={(value) =>
                  updateLeg(index, { accountId: value })
                }
                options={options}
                placeholder={qa.selectAccount}
                searchPlaceholder={qa.searchAccount}
                emptyText={qa.noAccountFound}
                disabled={disabled}
                triggerClassName={accountSelectClassName(index === 0)}
              />
              <NumberInput
                compact
                ariaLabel={`${qa.nominal} ${index + 1}`}
                value={leg.amountStr}
                onValueChange={(value) =>
                  updateLeg(index, { amountStr: value })
                }
                currency={currency}
                allowDecimal={getSplitCurrencyMinorUnit(currency) > 0}
                maxDigits={12}
                disabled={disabled}
              />
              {isLast && remaining > 0 && (
                <button
                  type="button"
                  onClick={() => handleFillRemaining(index)}
                  disabled={disabled}
                  className="gloss-strong inline-flex min-h-8 cursor-pointer items-center gap-1 self-start rounded-full border border-primary/20 px-2.5 text-[10px] font-bold shadow-2xs transition-opacity hover:opacity-75 disabled:opacity-50"
                >
                  <CornerDownLeft className="h-3 w-3 shrink-0" />
                  <span>
                    {qa.splitPaymentUseRemaining.replace(
                      "{amount}",
                      money(remaining),
                    )}
                  </span>
                </button>
              )}
            </div>
          );
        })}
      </div>

      {legs.length < MAX_PAYMENT_SPLIT_LEGS && (
        <button
          type="button"
          onClick={handleAddLeg}
          disabled={disabled}
          className="flex min-h-9 w-full cursor-pointer items-center justify-center gap-1 rounded-xl border border-dashed border-border text-[11px] font-bold text-foreground-secondary transition-colors hover:border-foreground/30 hover:text-foreground disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5 shrink-0" />
          <span>{qa.splitPaymentAddAccount}</span>
        </button>
      )}

      <div
        aria-live="polite"
        className={cn(
          "flex items-center gap-1 text-[11px] font-bold",
          statusTone,
        )}
      >
          {validationError ? (
            summary.remaining < 0 ? (
              <CircleAlert className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <TriangleAlert className="h-3.5 w-3.5 shrink-0" />
            )
          ) : (
            <Check className="h-3.5 w-3.5 shrink-0" />
          )}
          <span>{statusText}</span>
      </div>
    </div>
  );
}
