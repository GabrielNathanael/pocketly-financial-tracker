"use client";

import React, { useState } from "react";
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
import { EnrichedDebtPayment, updateDebtPayment } from "@/actions/debts";
import { formatCurrency } from "@/lib/utils/currency";
import { MoneyValue } from "@/components/ui/money-display";
import { useLanguage } from "@/lib/i18n/language-context";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";

import { Wallet, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { useTodayDateStringInTimeZone } from "@/lib/timezone/timezone-context";

interface DebtPaymentEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  payment: EnrichedDebtPayment | null;
  debt: Debt | null;
  accounts: Account[];
  onSuccess?: () => void;
}

export function DebtPaymentEditModal({
  isOpen,
  onClose,
  payment,
  debt,
  accounts,
  onSuccess,
}: DebtPaymentEditModalProps) {
  const { t } = useLanguage();

  if (!isOpen || !payment || !debt) {
    return null;
  }

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title={t.debts.editPaymentModalTitle || "Ubah Cicilan"}
      className="max-w-sm"
    >
      <DebtPaymentEditForm
        key={payment.id}
        payment={payment}
        debt={debt}
        accounts={accounts}
        onClose={onClose}
        onSuccess={onSuccess}
      />
    </BottomSheet>
  );
}

interface DebtPaymentEditFormProps {
  payment: EnrichedDebtPayment;
  debt: Debt;
  accounts: Account[];
  onClose: () => void;
  onSuccess?: () => void;
}

function DebtPaymentEditForm({
  payment,
  debt,
  accounts,
  onClose,
  onSuccess,
}: DebtPaymentEditFormProps) {
  const { t } = useLanguage();
  const todayStr = useTodayDateStringInTimeZone();
  const isPrivate = usePrivacyMode();

  // Strict currency filter
  const matchingAccounts = accounts.filter((a) => a.currency === debt.currency);

  const initialAccountId =
    payment.transaction?.account_id ||
    matchingAccounts.find((a) => a.is_default)?.id ||
    matchingAccounts[0]?.id ||
    "";

  const [amount, setAmount] = useState<string>(String(payment.amount));
  const [paymentDate, setPaymentDate] = useState<string>(
    payment.payment_date ? payment.payment_date.slice(0, 10) : todayStr,
  );
  const [selectedAccountId, setSelectedAccountId] =
    useState<string>(initialAccountId);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedAccount = matchingAccounts.find(
    (a) => a.id === selectedAccountId,
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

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

    // Client-side Strict Balance Guard
    if (debt.type === "debt") {
      const oldAmount = Number(payment.amount) || 0;
      const currentBal = Number(selectedAccount.current_balance) || 0;
      const delta = numericAmount - oldAmount;
      if (currentBal - delta < 0) {
        const err = t.debts.insufficientBalanceIncrease
          .replace("{account}", selectedAccount.name)
          .replace(
            "{available}",
            maskCurrency(formatCurrency(currentBal, selectedAccount.currency), isPrivate),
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
      const res = await updateDebtPayment({
        paymentId: payment.id,
        debtId: debt.id,
        amount: numericAmount,
        paymentDate,
        accountId: selectedAccountId,
      });

      if (res.error) {
        setError(res.error);
        toast.error(t.debts.updatePaymentFailed, { description: res.error });
      } else {
        toast.success(t.debts.updatePaymentSuccess);
        window.dispatchEvent(new CustomEvent("pocky:react", { detail: { mood: "happy" } }));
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
    <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
      <Input
        label={t.debts.paymentAmount}
        type="number"
        step="any"
        placeholder="0"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
        currency={debt.currency}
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
              ? t.debts.mustMatchCurrency.replace("{currency}", debt.currency)
              : `Wajib ${debt.currency}`}
          </span>
        </div>

        {matchingAccounts.length === 0 ? (
          <div className="p-3 rounded-xl celestial-warning-chip border text-xs flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              {t.debts.noMatchingAccountShort
                ? t.debts.noMatchingAccountShort.replace(
                    "{currency}",
                    debt.currency,
                  )
                : `Belum ada akun dengan mata uang ${debt.currency}. Silakan buat akun baru di menu Akun.`}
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
  );
}
