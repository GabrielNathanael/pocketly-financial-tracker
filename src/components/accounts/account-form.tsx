"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Account, AccountType } from "@/types/database";
import {
  createAccount,
  updateAccount,
  deleteAccount,
} from "@/actions/accounts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { IconPicker } from "@/components/ui/icon-picker";
import { getCurrencyOptions } from "@/lib/constants/currencies";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  getDefaultAccountId,
  setDefaultAccountId,
} from "@/lib/storage/default-account";
import { useLanguage } from "@/lib/i18n/language-context";
import { toast } from "sonner";
import { Trash2, AlertCircle } from "lucide-react";
import { setDefaultAccount } from "@/actions/accounts";
import { clearFormDraft, useDraftState } from "@/lib/storage/form-draft";

interface AccountFormProps {
  initialData?: Account | null;
  /** Saved account row on create; null on delete/edit (caller patches or refreshes). */
  onSuccess?: (saved?: Account | null) => void;
}

/** Parse an optional numeric form string: undefined when empty, NaN when invalid. */
function parseOptionalNumber(value: string): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : NaN;
}

export function AccountForm({ initialData, onSuccess }: AccountFormProps) {
  const router = useRouter();
  const { t } = useLanguage();
  const isEditing = !!initialData;

  // Drafts are scoped per item so a create draft never overwrites an edit
  // (mirrors TransactionForm's transaction-edit:<id> key).
  const formKey = `account:${initialData?.id ?? "new"}`;

  const [name, setName] = useDraftState<string>(
    formKey,
    "name",
    initialData?.name || "",
  );
  const [type, setType] = useDraftState<AccountType>(
    formKey,
    "type",
    initialData?.type || "bank",
  );
  const [currency, setCurrency] = useDraftState<string>(
    formKey,
    "currency",
    initialData?.currency || "IDR",
  );
  const [initialBalance, setInitialBalance] = useDraftState<string>(
    formKey,
    "initialBalance",
    initialData?.initial_balance !== undefined
      ? String(initialData.initial_balance)
      : "0",
  );
  const currencyOptions = getCurrencyOptions([currency, initialData?.currency]);
  const [icon, setIcon] = useDraftState<string>(
    formKey,
    "icon",
    initialData?.icon || "Wallet",
  );
  const [isDefault, setIsDefault] = useDraftState<boolean>(
    formKey,
    "isDefault",
    initialData && typeof window !== "undefined"
      ? getDefaultAccountId() === initialData.id
      : false,
  );

  // Credit-card settings (migration 065), kept as raw input strings so a
  // partially typed value survives; parsed and validated on submit.
  const [creditLimit, setCreditLimit] = useDraftState<string>(
    formKey,
    "creditLimit",
    initialData?.credit_limit != null ? String(initialData.credit_limit) : "",
  );
  const [statementDay, setStatementDay] = useDraftState<string>(
    formKey,
    "statementDay",
    initialData?.statement_day != null ? String(initialData.statement_day) : "",
  );
  const [dueDay, setDueDay] = useDraftState<string>(
    formKey,
    "dueDay",
    initialData?.due_day != null ? String(initialData.due_day) : "",
  );
  const [interestRateMonthly, setInterestRateMonthly] = useDraftState<string>(
    formKey,
    "interestRateMonthly",
    initialData ? String(initialData.interest_rate_monthly) : "",
  );
  const [minPaymentPct, setMinPaymentPct] = useDraftState<string>(
    formKey,
    "minPaymentPct",
    initialData ? String(initialData.min_payment_pct) : "",
  );
  const [lateFeePct, setLateFeePct] = useDraftState<string>(
    formKey,
    "lateFeePct",
    initialData ? String(initialData.late_fee_pct) : "",
  );
  const [lateFeeCap, setLateFeeCap] = useDraftState<string>(
    formKey,
    "lateFeeCap",
    initialData ? String(initialData.late_fee_cap) : "",
  );

  const [isLoading, setIsLoading] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError(t.accounts.nameLabel + " is required");
      return;
    }

    // Credit-card fields are optional, but anything typed must be numeric
    // and billing days must be whole numbers within 1-31.
    const creditCardValues: {
      creditLimit?: number;
      statementDay?: number;
      dueDay?: number;
      interestRateMonthly?: number;
      minPaymentPct?: number;
      lateFeePct?: number;
      lateFeeCap?: number;
    } = {};
    if (type === "credit_card") {
      const errors: Record<string, string> = {};
      const parsedLimit = parseOptionalNumber(creditLimit);
      const parsedStatementDay = parseOptionalNumber(statementDay);
      const parsedDueDay = parseOptionalNumber(dueDay);
      const parsedInterest = parseOptionalNumber(interestRateMonthly);
      const parsedMinPayment = parseOptionalNumber(minPaymentPct);
      const parsedLateFee = parseOptionalNumber(lateFeePct);
      const parsedLateFeeCap = parseOptionalNumber(lateFeeCap);

      if (
        parsedLimit !== undefined &&
        (Number.isNaN(parsedLimit) || parsedLimit < 0)
      ) {
        errors.creditLimit = t.accounts.invalidAmountError;
      }
      if (
        parsedStatementDay !== undefined &&
        (!Number.isInteger(parsedStatementDay) ||
          parsedStatementDay < 1 ||
          parsedStatementDay > 31)
      ) {
        errors.statementDay = t.accounts.invalidDayError;
      }
      if (
        parsedDueDay !== undefined &&
        (!Number.isInteger(parsedDueDay) ||
          parsedDueDay < 1 ||
          parsedDueDay > 31)
      ) {
        errors.dueDay = t.accounts.invalidDayError;
      }
      if (
        parsedInterest !== undefined &&
        (Number.isNaN(parsedInterest) || parsedInterest < 0)
      ) {
        errors.interestRateMonthly = t.accounts.invalidAmountError;
      }
      if (
        parsedMinPayment !== undefined &&
        (Number.isNaN(parsedMinPayment) || parsedMinPayment < 0)
      ) {
        errors.minPaymentPct = t.accounts.invalidAmountError;
      }
      if (
        parsedLateFee !== undefined &&
        (Number.isNaN(parsedLateFee) || parsedLateFee < 0)
      ) {
        errors.lateFeePct = t.accounts.invalidAmountError;
      }
      if (
        parsedLateFeeCap !== undefined &&
        (Number.isNaN(parsedLateFeeCap) || parsedLateFeeCap < 0)
      ) {
        errors.lateFeeCap = t.accounts.invalidAmountError;
      }

      setFieldErrors(errors);
      if (Object.keys(errors).length > 0) return;

      creditCardValues.creditLimit = parsedLimit;
      creditCardValues.statementDay = parsedStatementDay;
      creditCardValues.dueDay = parsedDueDay;
      creditCardValues.interestRateMonthly = parsedInterest;
      creditCardValues.minPaymentPct = parsedMinPayment;
      creditCardValues.lateFeePct = parsedLateFee;
      creditCardValues.lateFeeCap = parsedLateFeeCap;
    } else {
      setFieldErrors({});
    }

    const numericInit = parseFloat(initialBalance) || 0;

    setIsLoading(true);
    setError(null);

    try {
      let savedAccount: Account | null = null;
      if (isEditing && initialData) {
        const res = await updateAccount(initialData.id, {
          name,
          type,
          currency,
          initialBalance: numericInit,
          icon,
          ...creditCardValues,
        });
        if (res.error) {
          setError(res.error);
          return;
        }
        // Only touch the server default flag when it actually changed —
        // previously every edit reset+set it (2 updates), even for a
        // simple rename. The local mirror is synced either way.
        if (isDefault !== !!initialData.is_default) {
          const defRes = await setDefaultAccount(isDefault ? initialData.id : null);
          if (defRes.error) toast.error(defRes.error);
        }
        setDefaultAccountId(isDefault ? initialData.id : null);
      } else {
        const res = await createAccount({
          name,
          type,
          currency,
          initialBalance: numericInit,
          icon,
          ...creditCardValues,
        });
        if (res.error) {
          setError(res.error);
          return;
        }
        savedAccount = (res.data as Account | null | undefined) ?? null;
        const createdId = savedAccount?.id;
        if (isDefault && createdId) {
          const defRes = await setDefaultAccount(createdId);
          if (defRes.error) {
            toast.error(defRes.error);
          } else {
            setDefaultAccountId(createdId); // sync cache lokal
            if (savedAccount) savedAccount = { ...savedAccount, is_default: true };
          }
        }
      }

      clearFormDraft(formKey);
      toast.success(t.accounts.savedSuccess);
      if (onSuccess) {
        onSuccess(savedAccount);
      } else {
        router.push("/accounts");
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setIsLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!initialData) return;
    setIsDeleting(true);
    setShowDeleteConfirm(false);
    setError(null);

    try {
      const res = await deleteAccount(initialData.id);
      if (res.error) {
        setError(res.error);
      } else {
        if (getDefaultAccountId() === initialData.id) {
          setDefaultAccountId(null);
        }
        clearFormDraft(formKey);
        toast.success(t.accounts.deletedSuccess);
        if (onSuccess) {
          onSuccess(null);
        } else {
          router.push("/accounts");
        }
      }
    } catch (err) {
      const msg = (err as Error).message;
      setError(msg);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      {error && (
        <div className="p-3 rounded-lg bg-destructive-muted border border-destructive/20 text-destructive text-xs font-medium flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span className="leading-relaxed">{error}</span>
        </div>
      )}
      {/* Account Name Input with Icon Picker (like the goal form) */}
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor="account-name"
          className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary"
        >
          {t.accounts.nameLabel} <span className="text-destructive">*</span>
        </label>
        <div className="flex items-center gap-2">
          <IconPicker
            value={icon}
            onChange={setIcon}
            label={t.accounts.iconLabel}
          />
          <Input
            id="account-name"
            type="text"
            placeholder={t.accounts.namePlaceholder}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            className="text-xs flex-1"
          />
        </div>
      </div>

      <div className="flex flex-col gap-2.5">
        {/* Type */}
        <div className="flex flex-col gap-1.5">
          <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.accounts.typeLabel}
          </label>
          <Select
            value={type}
            onValueChange={(val) => setType(val as AccountType)}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="bank">{t.accounts.types.bank}</SelectItem>
              <SelectItem value="cash">{t.accounts.types.cash}</SelectItem>
              <SelectItem value="ewallet">
                {t.accounts.types.ewallet}
              </SelectItem>
              <SelectItem value="credit_card">
                {t.accounts.types.credit_card}
              </SelectItem>
              <SelectItem value="investment">
                {t.accounts.types.investment}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Currency */}
        <div className="flex flex-col gap-1.5">
          <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.accounts.currencyLabel}
          </label>
          <SearchableSelect
            value={currency}
            onValueChange={setCurrency}
            options={currencyOptions.map((c) => ({ value: c.code, label: c.label }))}
            placeholder={t.accounts.currencyLabel}
            searchPlaceholder={t.accounts.currencyLabel}
          />
        </div>
      </div>

      {!isEditing && (
        <Input
          label={t.accounts.initialBalanceLabel}
          type="number"
          step="any"
          placeholder="0"
          value={initialBalance}
          onChange={(e) => setInitialBalance(e.target.value)}
          currency={currency}
          className="font-mono font-bold text-sm tnum"
        />
      )}

      {type === "credit_card" && (
        <div className="flex flex-col gap-3 border-t border-border pt-3.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.accounts.creditCard.sectionTitle}
          </span>

          <Input
            label={t.accounts.creditCard.limitLabel}
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="0"
            value={creditLimit}
            onChange={(e) => setCreditLimit(e.target.value)}
            currency={currency}
            error={fieldErrors.creditLimit}
            className="font-mono font-bold text-sm tnum"
          />

          <div className="flex flex-col gap-2.5">
            <Input
              label={t.accounts.creditCard.statementDayLabel}
              type="number"
              numberMode="decimal"
              placeholder="1"
              value={statementDay}
              onChange={(e) => setStatementDay(e.target.value)}
              error={fieldErrors.statementDay}
              className="font-mono tnum"
            />
            <Input
              label={t.accounts.creditCard.dueDayLabel}
              type="number"
              numberMode="decimal"
              placeholder="15"
              value={dueDay}
              onChange={(e) => setDueDay(e.target.value)}
              error={fieldErrors.dueDay}
              className="font-mono tnum"
            />
            <p className="text-[10px] leading-relaxed text-foreground-secondary">
              {t.accounts.creditCard.dayClampHint}
            </p>
          </div>

          <div className="flex flex-col gap-2.5">
            <Input
              label={t.accounts.creditCard.interestLabel}
              type="number"
              numberMode="decimal"
              step="any"
              placeholder="1.75"
              value={interestRateMonthly}
              onChange={(e) => setInterestRateMonthly(e.target.value)}
              error={fieldErrors.interestRateMonthly}
              className="font-mono tnum"
            />
            <Input
              label={t.accounts.creditCard.minPaymentLabel}
              type="number"
              numberMode="decimal"
              step="any"
              placeholder="5"
              value={minPaymentPct}
              onChange={(e) => setMinPaymentPct(e.target.value)}
              error={fieldErrors.minPaymentPct}
              className="font-mono tnum"
            />
          </div>

          <div className="flex flex-col gap-2.5">
            <Input
              label={t.accounts.creditCard.lateFeeLabel}
              type="number"
              numberMode="decimal"
              step="any"
              placeholder="1"
              value={lateFeePct}
              onChange={(e) => setLateFeePct(e.target.value)}
              error={fieldErrors.lateFeePct}
              className="font-mono tnum"
            />
            <Input
              label={t.accounts.creditCard.lateFeeCapLabel}
              type="number"
              numberMode="decimal"
              step="any"
              placeholder="100000"
              value={lateFeeCap}
              onChange={(e) => setLateFeeCap(e.target.value)}
              currency={currency}
              error={fieldErrors.lateFeeCap}
              className="font-mono tnum"
            />
          </div>
        </div>
      )}

      {/* Default Account Checkbox Toggle */}
      <label className="glass-soft flex items-center gap-2.5 p-3 rounded-lg cursor-pointer">
        <input
          type="checkbox"
          checked={isDefault}
          onChange={(e) => setIsDefault(e.target.checked)}
          className="w-4 h-4 rounded border-border-strong text-primary focus:ring-0 cursor-pointer"
        />
        <span className="text-xs font-bold text-foreground">
          {t.accounts.defaultAccountCheck}
        </span>
      </label>

      {error && <p className="text-xs font-semibold text-destructive">{error}</p>}

      <div className="flex items-center gap-2 pt-2">
        {isEditing && (
          <Button
            type="button"
            variant="danger"
            onClick={() => setShowDeleteConfirm(true)}
            className="px-3"
          >
            <Trash2 className="w-4 h-4" />
          </Button>
        )}
        <Button type="submit" isLoading={isLoading} className="flex-1">
          {isEditing ? t.accounts.saveAccount : t.accounts.createAccount}
        </Button>
      </div>

      {isEditing && (
        <ConfirmDialog
          isOpen={showDeleteConfirm}
          onClose={() => setShowDeleteConfirm(false)}
          onConfirm={handleDelete}
          isLoading={isDeleting}
          title={t.accounts.deleteConfirmTitle}
          message={t.accounts.deleteConfirmMsg}
        />
      )}
    </form>
  );
}
