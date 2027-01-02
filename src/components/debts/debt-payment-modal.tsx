"use client";

import React, { useState, useEffect, useMemo } from "react";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { DatePicker } from "@/components/ui/date-picker";
import { Debt, Account } from "@/types/database";
import { installmentRemaining, summarizeDebt, type InstallmentLike } from "@/lib/debts/debt-schedule";
import type { DebtListSummary } from "@/actions/debts";
import { addDebtPayment } from "@/actions/debts";
import { DEFAULT_CURRENCY } from "@/lib/constants/currencies";
import { formatCurrency } from "@/lib/utils/currency";
import { MoneyValue } from "@/components/ui/money-display";
import { useLanguage } from "@/lib/i18n/language-context";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";

import { Wallet, AlertTriangle, CalendarClock, CheckCircle2, Target } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { toast } from "sonner";
import { formatDate, zonedTodayLocalNoon } from "@/lib/utils/date";
import { useTimeZone, useTodayDateStringInTimeZone } from "@/lib/timezone/timezone-context";

interface DebtPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  debt: (Debt & {
    installments?: InstallmentLike[];
    payments?: Array<{ amount: number }>;
    summary?: DebtListSummary;
  }) | null;
  accounts: Account[];
  onSuccess?: () => void;
  presetAmount?: number;
  /** The specific installment the user clicked (e.g. from Due Center). */
  contextInstallment?: { sequence: number; dueDate: string; amount: number } | null;
}

export function DebtPaymentModal({
  isOpen,
  onClose,
  debt,
  accounts,
  onSuccess,
  presetAmount,
  contextInstallment,
}: DebtPaymentModalProps) {
  const { t } = useLanguage();
  const timeZone = useTimeZone();
  const todayStr = useTodayDateStringInTimeZone();
  const isPrivate = usePrivacyMode();

  const [amount, setAmount] = useState<string>("");
  const [paymentDate, setPaymentDate] = useState<string>(todayStr);
  const [selectedAccountId, setSelectedAccountId] = useState<string>("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Filter accounts strictly by matching debt currency
  const matchingAccounts = useMemo(
    () => (debt ? accounts.filter((a) => a.currency === debt.currency) : []),
    [accounts, debt?.currency, debt?.id]
  );

  // Auto-select default or first matching account whenever modal opens
  useEffect(() => {
    if (!isOpen || !debt) return;
    queueMicrotask(() => {
      const defaultMatch = matchingAccounts.find((a) => a.is_default);
      if (defaultMatch) {
        setSelectedAccountId(defaultMatch.id);
      } else if (matchingAccounts.length > 0) {
        setSelectedAccountId(matchingAccounts[0].id);
      } else {
        setSelectedAccountId("");
      }
      setAmount(presetAmount && presetAmount > 0 ? String(presetAmount) : "");
      setPaymentDate(todayStr);
      setError(null);
    });
  }, [isOpen, debt?.id, matchingAccounts, presetAmount, todayStr]);

  const selectedAccount = matchingAccounts.find(
    (a) => a.id === selectedAccountId,
  );

  const summary = debt ? (debt.summary ?? summarizeDebt(debt, zonedTodayLocalNoon(timeZone))) : null;
  const nextInstallmentRemaining = summary?.nextInstallment
    ? installmentRemaining(summary.nextInstallment)
    : null;
  const allocationMismatch =
    !!contextInstallment &&
    summary?.nextSequence != null &&
    contextInstallment.sequence !== summary.nextSequence;
  const presetOptions = ((): Array<{ label: string; value: number; icon: typeof CalendarClock; order: number }> => {
    if (!summary) return [];
    const candidates: Array<{ label: string; value: number; icon: typeof CalendarClock; order: number }> = [];
    if (summary.nextDueAmount > 0) {
      candidates.push({ label: t.debts.presetNextInstallment, value: summary.nextDueAmount, icon: CalendarClock, order: 0 });
    }
    const planned = debt?.planned_payment_amount ? Number(debt.planned_payment_amount) : 0;
    if (planned > 0) {
      candidates.push({ label: t.debts.presetPlanned, value: planned, icon: Target, order: 1 });
    }
    if (summary.totalRemaining > 0) {
      candidates.push({ label: t.debts.presetFull, value: summary.totalRemaining, icon: CheckCircle2, order: 2 });
    }
    // Dedupe equal amounts, preferring the later (more specific) label —
    // e.g. when the next installment already settles everything, keep
    // only "Pay in Full" instead of two identical chips.
    const byValue = new Map<string, (typeof candidates)[number]>();
    for (const c of candidates) {
      const key = c.value.toFixed(2);
      const existing = byValue.get(key);
      if (!existing || c.order > existing.order) byValue.set(key, c);
    }
    return [...byValue.values()].sort((a, b) => a.order - b.order);
  })();
  const parsedPresetAmount = parseFloat(amount);
  const selectedPresetValue =
    Number.isFinite(parsedPresetAmount) && parsedPresetAmount > 0 ? parsedPresetAmount : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!debt) return;

    const numericAmount = parseFloat(amount);
    if (isNaN(numericAmount) || numericAmount <= 0) {
      setError(t.debts.paymentAmount + " > 0");
      return;
    }

    if (!selectedAccountId || !selectedAccount) {
      const err = t.debts.selectMatchingCurrencyAccount
        ? t.debts.selectMatchingCurrencyAccount.replace(
            "{currency}",
            debt.currency,
          )
        : `Pilih rekening transaksi bermata uang ${debt.currency}`;
      setError(err);
      toast.error(err);
      return;
    }

    // Client-side Strict Non-Negative Balance Guard
    if (debt.type === "debt") {
      const currentBal = Number(selectedAccount.current_balance) || 0;
      if (currentBal - numericAmount < 0) {
        const err = t.transactions.insufficientBalanceDesc
          .replace("{account}", selectedAccount.name)
          .replace(
            "{available}",
            maskCurrency(formatCurrency(currentBal, selectedAccount.currency), isPrivate),
          )
          .replace(
            "{needed}",
            maskCurrency(formatCurrency(numericAmount, selectedAccount.currency), isPrivate),
          );
        setError(err);
        toast.error(t.transactions.insufficientBalance, {
          description: err,
        });
        return;
      }
    }

    setIsLoading(true);
    setError(null);

    try {
      const res = await addDebtPayment({
        debtId: debt.id,
        amount: numericAmount,
        paymentDate,
        accountId: selectedAccountId,
      });

      if (res.error) {
        setError(res.error);
        toast.error(t.debts.createPaymentFailed, { description: res.error });
      } else {
        toast.success(t.debts.createPaymentSuccess);
        window.dispatchEvent(new CustomEvent("pocky:react", { detail: { mood: "celebrate" } }));
        setAmount("");
        onSuccess?.();
        onClose();
      }
    } catch (err) {
      const msg = (err as Error).message;
      setError(msg);
      toast.error(t.common.error, { description: msg });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title={`${t.debts.paymentModalTitle}: ${debt?.counterparty_name || ""}`}
      className="max-w-sm"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
        <div className="p-3 rounded-lg glass-soft flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between text-xs font-mono">
          <span className="font-sans text-foreground-secondary">
            {t.debts.remainingTagihan}:
          </span>
          <MoneyValue
            amount={summary?.totalRemaining ?? debt?.remaining_amount}
            currency={debt?.currency || "IDR"}
            className="font-bold text-foreground break-words [overflow-wrap:anywhere]"
          />
        </div>

        {contextInstallment && (
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <span className="font-bold text-foreground">
                {t.debts.installmentOf
                  .replace("{n}", String(contextInstallment.sequence))
                  .replace("{m}", String(summary?.installmentCount ?? contextInstallment.sequence))}
              </span>
              <span className="text-foreground-secondary font-mono">
                {t.debts.dueOn} {formatDate(contextInstallment.dueDate, "d MMM yyyy")}
              </span>
              <MoneyValue
                amount={contextInstallment.amount}
                currency={debt?.currency || "IDR"}
                className="font-mono font-bold"
              />
            </div>
            {allocationMismatch && summary?.nextSequence != null && (
              <p className="flex items-start gap-1.5 rounded-lg celestial-warning-chip border px-2.5 py-2 text-[11px] font-semibold">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
                <span>
                  {t.debts.paymentAllocationWarning.replace("{seq}", String(summary.nextSequence))}
                </span>
              </p>
            )}
          </div>
        )}

        {nextInstallmentRemaining && nextInstallmentRemaining.total > 0 && (
          <div className="rounded-lg glass-soft px-3 py-2 flex flex-col gap-1 text-[11px]">
            <span className="font-bold uppercase tracking-wider text-foreground-secondary text-[10px]">
              {t.debts.nextInstallmentDetail}
              {summary?.nextSequence != null ? ` #${summary.nextSequence}` : ""}
            </span>
            <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono">
              {nextInstallmentRemaining.interest > 0 && (
                <span>
                  {t.debts.interestRemaining}:{" "}
                  <MoneyValue amount={nextInstallmentRemaining.interest} currency={debt?.currency || "IDR"} className="font-bold" />
                </span>
              )}
              {nextInstallmentRemaining.fee > 0 && (
                <span>
                  {t.debts.feeRemaining}:{" "}
                  <MoneyValue amount={nextInstallmentRemaining.fee} currency={debt?.currency || "IDR"} className="font-bold" />
                </span>
              )}
              <span>
                {t.debts.principalLabel}:{" "}
                <MoneyValue amount={nextInstallmentRemaining.principal} currency={debt?.currency || "IDR"} className="font-bold" />
              </span>
            </div>
          </div>
        )}

        {presetOptions.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.debts.presetSectionLabel}
            </span>
            <div className={cn("grid gap-2", presetOptions.length === 1 ? "grid-cols-1" : "grid-cols-2")}>
              {presetOptions.map((opt) => {
                const Icon = opt.icon;
                const isSelected =
                  selectedPresetValue !== null && Math.abs(selectedPresetValue - opt.value) < 0.005;
                return (
                  <button
                    key={`${opt.label}-${opt.value}`}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setAmount(String(opt.value))}
                    className={cn(
                      "rounded-xl border px-3 py-2.5 flex flex-col items-start gap-1 min-w-0 text-left cursor-pointer transition-all",
                      isSelected
                        ? "celestial-primary-chip border font-bold"
                        : "glass-soft border-border text-foreground-secondary hover:text-foreground",
                    )}
                  >
                    <span className="inline-flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-wide min-w-0">
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{opt.label}</span>
                    </span>
                    <MoneyValue
                      amount={opt.value}
                      currency={debt?.currency || "IDR"}
                      className={cn(
                        "font-mono text-xs font-bold break-words [overflow-wrap:anywhere]",
                        isSelected ? "text-primary" : "text-foreground",
                      )}
                    />
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <Input
          label={t.debts.paymentAmount}
          type="number"
          step="any"
          placeholder="0"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          currency={debt?.currency || DEFAULT_CURRENCY}
          required
          autoFocus
          className="font-mono font-bold text-sm tnum"
        />

        {/* Payment Date */}
        <div className="flex flex-col gap-1.5">
          <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.debts.paymentDate}
          </label>
          <DatePicker value={paymentDate} onChange={setPaymentDate} />
        </div>

        {/* Rekening Transaksi (Strict Currency Matched) */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.debts.selectLinkedAccount}
            </label>
            <span className="text-[10px] font-mono font-bold text-[var(--token-celestial-info-foreground)]">
              {t.debts.mustMatchCurrency
                ? t.debts.mustMatchCurrency.replace(
                    "{currency}",
                    debt?.currency || "",
                  )
                : `Wajib ${debt?.currency}`}
            </span>
          </div>

          {matchingAccounts.length === 0 ? (
            <div className="p-3 rounded-xl celestial-warning-chip border text-xs flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {t.debts.noMatchingAccount
                  ? t.debts.noMatchingAccount.replace(
                      "{currency}",
                      debt?.currency || "",
                    )
                  : `Belum ada akun dengan mata uang ${debt?.currency}. Silakan buat akun baru di menu Akun.`}
              </span>
            </div>
          ) : (
            <Select
              value={selectedAccountId}
              onValueChange={setSelectedAccountId}
            >
              <SelectTrigger className="w-full min-w-0">
                <SelectValue placeholder={t.debts.selectLinkedAccount}>
                  {(() => {
                    const acc = matchingAccounts.find(
                      (a) => a.id === selectedAccountId,
                    );
                    return acc ? (
                      <span className="flex min-w-0 flex-col items-start leading-tight py-0.5">
                        <span className="truncate max-w-full">{acc.name}</span>
                        <MoneyValue
                          amount={acc.current_balance}
                          currency={acc.currency}
                          className="text-[10px] text-foreground-secondary break-words [overflow-wrap:anywhere]"
                        />
                      </span>
                    ) : (
                      t.debts.selectLinkedAccount
                    );
                  })()}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {matchingAccounts.map((a) => {
                  const isDef = a.is_default;
                  return (
                    <SelectItem key={a.id} value={a.id}>
                      <div className="flex items-center justify-between gap-3 w-full">
                        <div className="flex items-center gap-2">
                          <Wallet className="w-3.5 h-3.5 text-foreground-secondary" />
                          <span>{a.name}</span>
                          {isDef && (
                            <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded glass-soft">
                              Default
                            </span>
                          )}
                        </div>
                        <MoneyValue
                          amount={a.current_balance}
                          currency={a.currency}
                          className="text-[10px] font-bold text-foreground-secondary"
                        />
                      </div>
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          )}

          <p className="text-[10px] text-foreground-secondary">
            {debt?.type === "debt"
              ? t.debts.accountDeductNote ||
                "Saldo rekening terpilih akan otomatis terpotong (Pengeluaran)."
              : t.debts.accountCreditNote ||
                "Saldo rekening terpilih akan otomatis bertambah (Pemasukan)."}
          </p>
        </div>

        {error && (
          <p className="text-xs font-semibold text-destructive text-center">
            {error}
          </p>
        )}

        <div className="flex items-center gap-2 mt-2 pt-2 border-t border-border">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={isLoading}
            className="flex-1 h-10 rounded-xl"
          >
            {t.common.cancel}
          </Button>
          <Button
            type="submit"
            isLoading={isLoading}
            disabled={matchingAccounts.length === 0}
            className="flex-1 h-10 rounded-xl"
          >
            {t.common.save}
          </Button>
        </div>
      </form>
    </BottomSheet>
  );
}
