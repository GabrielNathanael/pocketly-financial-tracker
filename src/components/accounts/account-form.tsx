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
import { AVAILABLE_ICONS } from "@/lib/constants/default-categories";
import { getCurrencyOptions } from "@/lib/constants/currencies";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { DynamicIcon } from "@/components/ui/dynamic-icon";
import {
  getDefaultAccountId,
  setDefaultAccountId,
} from "@/lib/storage/default-account";
import { useLanguage } from "@/lib/i18n/language-context";
import { toast } from "sonner";
import { Trash2, AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { setDefaultAccount } from "@/actions/accounts";
import { clearFormDraft, useDraftState } from "@/lib/storage/form-draft";

interface AccountFormProps {
  initialData?: Account | null;
  /** Saved account row on create; null on delete/edit (caller patches or refreshes). */
  onSuccess?: (saved?: Account | null) => void;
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

  const [isLoading, setIsLoading] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError(t.accounts.nameLabel + " is required");
      return;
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
        });
        if (res.error) {
          setError(res.error);
          return;
        }
        // Only touch the server default flag when it actually changed —
        // previously every edit reset+set it (2 updates), even for a
        // simple rename. The local mirror is synced either way.
        if (isDefault !== !!initialData.is_default) {
          await setDefaultAccount(isDefault ? initialData.id : null);
        }
        setDefaultAccountId(isDefault ? initialData.id : null);
      } else {
        const res = await createAccount({
          name,
          type,
          currency,
          initialBalance: numericInit,
          icon,
        });
        if (res.error) {
          setError(res.error);
          return;
        }
        savedAccount = (res.data as Account | null | undefined) ?? null;
        const createdId = savedAccount?.id;
        if (isDefault && createdId) {
          await setDefaultAccount(createdId);
          setDefaultAccountId(createdId); // sync cache lokal
          if (savedAccount) savedAccount = { ...savedAccount, is_default: true };
        }
      }

      clearFormDraft(formKey);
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
      <Input
        label={t.accounts.nameLabel}
        type="text"
        placeholder={t.accounts.namePlaceholder}
        value={name}
        onChange={(e) => setName(e.target.value)}
        required
      />

      <div className="grid grid-cols-2 gap-2.5">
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

      {/* Icon Picker */}
      <div className="flex flex-col gap-1.5">
        <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
          {t.accounts.iconLabel}
        </label>
        <div className="grid grid-cols-6 sm:grid-cols-8 gap-2 max-h-36 overflow-y-auto p-0.5 no-scrollbar">
          {AVAILABLE_ICONS.map((ic) => (
            <button
              key={ic}
              type="button"
              onClick={() => setIcon(ic)}
              className={cn(
                "p-2 rounded-lg border flex items-center justify-center transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-ring",
                icon === ic
                  ? "gloss-strong border-primary/40"
                  : "glass-soft text-foreground hover:text-primary",
              )}
            >
              <DynamicIcon name={ic} className="w-4 h-4" />
            </button>
          ))}
        </div>
      </div>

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
