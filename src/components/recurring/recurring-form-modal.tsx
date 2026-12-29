"use client";

import React, { useState, useEffect, useRef } from "react";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DatePicker } from "@/components/ui/date-picker";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { DynamicIcon } from "@/components/ui/dynamic-icon";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import type {
  Account,
  Category,
  RecurringFrequency,
  RecurringTransaction,
} from "@/types/database";
import {
  createRecurringTransaction,
  updateRecurringTransaction,
  type RecurringListItem,
} from "@/actions/recurring";
import { useLanguage } from "@/lib/i18n/language-context";
import { DEFAULT_CURRENCY } from "@/lib/constants/currencies";
import { formatCurrency } from "@/lib/utils/currency";
import { MoneyValue } from "@/components/ui/money-display";
import { cn } from "@/lib/utils/cn";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { format } from "date-fns";
import { AlertCircle, Wallet, AlignLeft, ArrowDownRight, ArrowUpRight } from "lucide-react";
import {
  useDraftState,
  clearFormDraft,
  hasFormDraft,
} from "@/lib/storage/form-draft";

interface RecurringFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  accounts: Account[];
  categories: Category[];
  editItem?: RecurringListItem | null;
  /** Prefill for a brand-new schedule (e.g. from a detected suggestion). */
  initialData?: Partial<RecurringListItem> | null;
  /** Saved recurring row so callers can patch local state. */
  onSuccess?: (saved?: RecurringTransaction | null) => void;
}

export function RecurringFormModal({
  isOpen,
  onClose,
  accounts,
  categories,
  editItem,
  initialData,
  onSuccess,
}: RecurringFormModalProps) {
  const { t } = useLanguage();
  // Drafts are scoped per item so an edit/create draft never leaks into a
  // different record (mirrors TransactionForm's transaction-edit:<id> key).
  const formKey = `recurring:${editItem?.id ?? "new"}`;
  const isPrivate = usePrivacyMode();

  const [name, setName] = useDraftState<string>(formKey, "name", "");
  const [type, setType] = useDraftState<"income" | "expense">(
    formKey,
    "type",
    "expense",
  );
  const [amount, setAmount] = useDraftState<string>(formKey, "amount", "");
  const [accountId, setAccountId] = useDraftState<string>(
    formKey,
    "accountId",
    "",
  );
  // Currency follows the selected account — a recurring schedule must use
  // its account's currency (enforced server-side), so no separate picker.
  const currency =
    accounts.find((a) => a.id === accountId)?.currency ??
    editItem?.currency ??
    DEFAULT_CURRENCY;
  const [categoryId, setCategoryId] = useDraftState<string>(
    formKey,
    "categoryId",
    "none",
  );
  const [frequency, setFrequency] = useDraftState<RecurringFrequency>(
    formKey,
    "frequency",
    "monthly",
  );
  const [intervalCount, setIntervalCount] = useDraftState<number>(
    formKey,
    "intervalCount",
    1,
  );
  const [startDate, setStartDate] = useDraftState<string>(
    formKey,
    "startDate",
    format(new Date(), "yyyy-MM-dd"),
  );
  const [nextDueDate, setNextDueDate] = useDraftState<string>(
    formKey,
    "nextDueDate",
    format(new Date(), "yyyy-MM-dd"),
  );
  const [endDate, setEndDate] = useDraftState<string>(formKey, "endDate", "");
  const [autoProcess, setAutoProcess] = useDraftState<boolean>(
    formKey,
    "autoProcess",
    false,
  );
  const [notes, setNotes] = useDraftState<string>(formKey, "notes", "");
  // Kept in draft because the submit payload only includes notes while this
  // flag is on — restoring notes must also restore memo visibility.
  const [showMemo, setShowMemo] = useDraftState<boolean>(
    formKey,
    "showMemo",
    false,
  );

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const initKeyRef = useRef<string>("");

  // Initialize or reset form values. Only apply a default when that field has
  // no restored draft, so a remount/reload never clobbers in-progress input.
  useEffect(() => {
    const initKey = `${isOpen ? "1" : "0"}:${
      editItem?.id ?? initialData?.name ?? "new"
    }`;
    const isNewInit = initKeyRef.current !== initKey;
    if (isNewInit) initKeyRef.current = initKey;
    const needsDefault = (field: string) => !hasFormDraft(formKey, field);
    queueMicrotask(() => {
      // Only seed defaults when the open/item target actually changed.
      // Re-runs from new accounts/categories/editItem object identities
      // (e.g. router.refresh()) must not reset in-progress edits to fresh.
      if (!isNewInit) return;
      if (editItem) {
        if (needsDefault("name")) setName(editItem.name);
        if (needsDefault("type")) setType(editItem.type);
        if (needsDefault("amount")) setAmount(String(editItem.amount));
        if (needsDefault("accountId")) setAccountId(editItem.account_id);
        if (needsDefault("categoryId"))
          setCategoryId(editItem.category_id || "none");
        if (needsDefault("frequency")) setFrequency(editItem.frequency);
        if (needsDefault("intervalCount"))
          setIntervalCount(editItem.interval_count || 1);
        if (needsDefault("startDate"))
          setStartDate(editItem.start_date.split("T")[0]);
        if (needsDefault("nextDueDate"))
          setNextDueDate(editItem.next_due_date.split("T")[0]);
        if (needsDefault("endDate"))
          setEndDate(editItem.end_date ? editItem.end_date.split("T")[0] : "");
        if (needsDefault("autoProcess"))
          setAutoProcess(editItem.auto_process || false);
        if (needsDefault("notes")) setNotes(editItem.notes || "");
        if (needsDefault("showMemo")) setShowMemo(!!editItem.notes);
      } else {
        if (needsDefault("name")) setName(initialData?.name || "");
        if (needsDefault("type")) setType(initialData?.type || "expense");
        if (needsDefault("amount"))
          setAmount(initialData?.amount ? String(initialData.amount) : "");
        const defaultAcc = accounts.find((a) => a.is_default) || accounts[0];
        if (needsDefault("accountId"))
          setAccountId(initialData?.account_id || defaultAcc?.id || "");
        const defaultCat = categories.find((c) => c.type === "expense");
        if (needsDefault("categoryId"))
          setCategoryId(initialData?.category_id || defaultCat?.id || "none");
        if (needsDefault("frequency"))
          setFrequency(initialData?.frequency || "monthly");
        if (needsDefault("intervalCount"))
          setIntervalCount(initialData?.interval_count || 1);
        const today = format(new Date(), "yyyy-MM-dd");
        if (needsDefault("startDate"))
          setStartDate(
            initialData?.start_date
              ? initialData.start_date.split("T")[0]
              : today,
          );
        if (needsDefault("nextDueDate"))
          setNextDueDate(
            initialData?.next_due_date
              ? initialData.next_due_date.split("T")[0]
              : today,
          );
        if (needsDefault("endDate"))
          setEndDate(
            initialData?.end_date ? initialData.end_date.split("T")[0] : "",
          );
        if (needsDefault("autoProcess"))
          setAutoProcess(initialData?.auto_process || false);
        if (needsDefault("notes")) setNotes("");
        if (needsDefault("showMemo")) setShowMemo(false);
      }
      if (isNewInit) setErrorMsg(null);
    });
  }, [
    formKey,
    editItem,
    initialData,
    isOpen,
    accounts,
    categories,
    setName,
    setType,
    setAmount,
    setAccountId,
    setCategoryId,
    setFrequency,
    setIntervalCount,
    setStartDate,
    setNextDueDate,
    setEndDate,
    setAutoProcess,
    setNotes,
    setShowMemo,
  ]);

  // Sync category options when type changes
  const filteredCategories = categories.filter((c) => c.type === type);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const numAmount = parseFloat(amount);
    if (!name.trim()) {
      setErrorMsg(t.recurring.nameRequired);
      return;
    }
    if (isNaN(numAmount) || numAmount <= 0) {
      setErrorMsg(t.recurring.amountInvalid);
      return;
    }
    if (!accountId) {
      setErrorMsg(t.recurring.accountRequired);
      return;
    }

    setLoading(true);
    try {
      const finalCatId =
        categoryId && categoryId !== "none" ? categoryId : null;
      let savedRow: RecurringTransaction | null = null;

      if (editItem) {
        const res = await updateRecurringTransaction(editItem.id, {
          name: name.trim(),
          type,
          amount: numAmount,
          currency,
          accountId,
          categoryId: finalCatId,
          frequency,
          intervalCount,
          startDate,
          nextDueDate,
          endDate: endDate || null,
          autoProcess,
          notes: showMemo && notes.trim() ? notes.trim() : null,
        });
        if (res.error) {
          setErrorMsg(res.error);
          return;
        }
        if ("data" in res && res.data) savedRow = res.data as RecurringTransaction;
      } else {
        const res = await createRecurringTransaction({
          name: name.trim(),
          type,
          amount: numAmount,
          currency,
          accountId,
          categoryId: finalCatId,
          frequency,
          intervalCount,
          startDate,
          nextDueDate,
          endDate: endDate || null,
          isActive: true,
          autoProcess,
          notes: showMemo && notes.trim() ? notes.trim() : null,
        });
        if (res.error) {
          setErrorMsg(res.error);
          return;
        }
        if ("data" in res && res.data) savedRow = res.data as RecurringTransaction;
      }

      clearFormDraft(formKey);

      onSuccess?.(savedRow);
      onClose();
    } catch {
      setErrorMsg(t.recurring.unexpectedError);
    } finally {
      setLoading(false);
    }
  };

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title={editItem ? t.recurring.modalEditTitle : t.recurring.modalAddTitle}
      className="max-w-md"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        {/* Error Alert Banner */}
        {errorMsg && (
          <div className="p-3 rounded-lg celestial-destructive-chip border flex items-center gap-2 text-xs">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Type Switcher */}
        <SegmentedSwitch
          ariaLabel="Transaction type"
          layout="grid"
          paddingPx={4}
          gapPx={8}
          containerClassName="glass-soft rounded-xl"
          buttonClassName="py-2 text-xs"
          options={[
            {
              value: "expense",
              label: (
                <>
                  <ArrowDownRight className="w-4 h-4" />
                  <span>{t.quickAdd.expense}</span>
                </>
              ),
              ariaLabel: t.quickAdd.expense,
              title: t.quickAdd.expense,
              indicatorStyle: {
                backgroundColor: "var(--token-celestial-destructive-fill)",
                backgroundImage: "var(--token-celestial-destructive-iridescence)",
                border: "1px solid var(--token-celestial-destructive-stroke)",
              },
              indicatorClassName: "rounded-lg shadow-2xs",
              activeClassName: "text-[var(--token-celestial-destructive-foreground)] font-bold",
            },
            {
              value: "income",
              label: (
                <>
                  <ArrowUpRight className="w-4 h-4" />
                  <span>{t.quickAdd.income}</span>
                </>
              ),
              ariaLabel: t.quickAdd.income,
              title: t.quickAdd.income,
              indicatorStyle: {
                backgroundColor: "var(--token-celestial-success-fill)",
                backgroundImage: "var(--token-celestial-success-iridescence)",
                border: "1px solid var(--token-celestial-success-stroke)",
              },
              indicatorClassName: "rounded-lg shadow-2xs",
              activeClassName: "text-[var(--token-celestial-success-foreground)] font-bold",
            },
          ]}
          value={type}
          onChange={(value) => {
            const nextType = value as "expense" | "income";
            setType(nextType);
            const firstCat = categories.find((c) => c.type === nextType);
            setCategoryId(firstCat?.id || "none");
          }}
        />

        {/* Name Input with Memo Trigger Button */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-foreground">
            {t.recurring.nameLabel} <span className="text-destructive">*</span>
          </label>
          <div className="flex items-center gap-2">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t.recurring.namePlaceholder}
              required
              className="text-xs flex-1"
            />
            <button
              type="button"
              onClick={() => setShowMemo(!showMemo)}
              title={t.quickAdd.memoTitle}
              className={cn(
                "h-9 w-9 rounded-lg border transition-colors cursor-pointer shrink-0 flex items-center justify-center text-xs font-medium",
                showMemo
                  ? "glass-soft border border-primary/20"
                  : "glass-soft text-foreground-secondary hover:text-foreground",
              )}
            >
              <AlignLeft className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Expandable Free Text Memo Box (Matching Transaction Form) */}
        {showMemo && (
          <div className="p-3 rounded-xl glass animate-in fade-in duration-150">
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={
                t.quickAdd.memoPlaceholder ||
                "Catatan tambahan / nomor pelanggan..."
              }
              className="w-full p-2 rounded-lg glass text-xs text-foreground placeholder:text-foreground-secondary focus:outline-none"
            />
          </div>
        )}

        {/* Amount (currency follows the selected account below) */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-foreground">
            {t.common.amount} <span className="text-destructive">*</span>
          </label>
          <Input
            type="number"
            step="any"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            currency={currency}
            placeholder="0"
            required
            className="text-xs font-mono font-bold"
          />
        </div>

        {/* Frequency Selector */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-foreground">
            {t.recurring.frequencyLabel}
          </label>
          <div className="grid grid-cols-4 gap-1 p-1 glass-soft rounded-2xl">
            {(
              ["daily", "weekly", "monthly", "yearly"] as RecurringFrequency[]
            ).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFrequency(f)}
                className={cn(
                  "py-1.5 text-xs font-bold rounded-lg transition-all text-center cursor-pointer capitalize",
                  frequency === f
                    ? "glass text-foreground"
                    : "text-foreground-secondary hover:text-foreground",
                )}
              >
                {f === "daily"
                  ? t.recurring.frequencyDaily
                  : f === "weekly"
                    ? t.recurring.frequencyWeekly
                    : f === "monthly"
                      ? t.recurring.frequencyMonthly
                      : t.recurring.frequencyYearly}
              </button>
            ))}
          </div>
        </div>

        {/* Account Selection */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-foreground">
            {t.common.account} <span className="text-destructive">*</span>
          </label>
          <Select value={accountId} onValueChange={setAccountId}>
            <SelectTrigger className="w-full min-w-0 text-xs">
              <SelectValue placeholder={t.common.account}>
                {(() => {
                  const acc = accounts.find((a) => a.id === accountId);
                  return acc
                    ? `${acc.name} (${maskCurrency(formatCurrency(acc.current_balance, acc.currency), isPrivate)})`
                    : t.common.account;
                })()}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {accounts.map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  <div className="flex items-center justify-between gap-3 w-full">
                    <div className="flex items-center gap-2">
                      <Wallet className="w-3.5 h-3.5 text-foreground-secondary" />
                      <span>{a.name}</span>
                    </div>
                    <MoneyValue
                      amount={a.current_balance}
                      currency={a.currency}
                      className="text-[10px] font-bold text-foreground-secondary"
                    />
                  </div>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Category Selector */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-foreground">
            {t.common.category}
          </label>
          <Select value={categoryId} onValueChange={setCategoryId}>
            <SelectTrigger className="w-full min-w-0 text-xs">
              <SelectValue placeholder={t.common.category}>
                {(() => {
                  const cat = filteredCategories.find(
                    (c) => c.id === categoryId,
                  );
                  return cat ? cat.name : t.common.custom;
                })()}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">
                <span className="text-foreground-secondary">{t.common.custom}</span>
              </SelectItem>
              {filteredCategories.map((cat) => (
                <SelectItem key={cat.id} value={cat.id}>
                  <div className="flex items-center gap-2">
                    <DynamicIcon
                      name={cat.icon || "Tag"}
                      className="w-3.5 h-3.5 text-foreground-secondary"
                    />
                    <span>{cat.name}</span>
                  </div>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Next Due Date Picker */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-foreground">
            {t.recurring.nextDueLabel} <span className="text-destructive">*</span>
          </label>
          <DatePicker
            value={nextDueDate}
            onChange={setNextDueDate}
            placeholder={t.recurring.nextDueLabel}
          />
        </div>

        {/* End Date Picker */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-foreground">
            {t.recurring.endDateLabel}
          </label>
          <DatePicker
            value={endDate}
            onChange={setEndDate}
            placeholder={t.recurring.endDateLabel}
          />
        </div>

        {/* Auto-process Option */}
        <div className="p-3.5 rounded-2xl glass-soft">
          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={autoProcess}
              onChange={(e) => setAutoProcess(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-border text-primary focus:ring-ring cursor-pointer"
            />
            <div className="flex flex-col gap-0.5">
              <span className="text-xs font-bold text-foreground">
                {t.recurring.autoProcessLabel}
              </span>
              <span className="text-[11px] text-foreground-secondary">
                {t.recurring.autoProcessDesc}
              </span>
            </div>
          </label>
        </div>

        {/* Footer Actions */}
        <div className="pt-3 border-t border-border flex items-center justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onClose}
            className="text-xs cursor-pointer"
          >
            {t.common.cancel}
          </Button>
          <Button
            type="submit"
            size="sm"
            disabled={loading}
            className="text-xs font-bold !glass-soft cursor-pointer"
          >
            {loading ? t.common.loading : t.common.save}
          </Button>
        </div>
      </form>
    </BottomSheet>
  );
}
