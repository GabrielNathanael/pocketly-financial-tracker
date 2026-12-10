"use client";

import React, { useState, useEffect, useMemo } from "react";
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
import {
  Account,
  GoalDepositType,
  GoalStatus,
} from "@/types/database";
import { recordGoalDeposit, type GoalListItem } from "@/actions/goals";
import { useLanguage } from "@/lib/i18n/language-context";
import { formatCurrency } from "@/lib/utils/currency";
import { MoneyValue } from "@/components/ui/money-display";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { cn } from "@/lib/utils/cn";
import { format } from "date-fns";
import { toast } from "sonner";
import {
  AlertCircle,
  AlertTriangle,
  Wallet,
  ArrowDownRight,
  ArrowUpRight,
} from "lucide-react";

interface GoalDepositModalProps {
  isOpen: boolean;
  onClose: () => void;
  goal: GoalListItem | null;
  accounts: Account[];
  onSuccess?: (result?: { newAmount: number; status: GoalStatus }) => void;
}

export function GoalDepositModal({
  isOpen,
  onClose,
  goal,
  accounts,
  onSuccess,
}: GoalDepositModalProps) {
  const { t } = useLanguage();
  const isPrivate = usePrivacyMode();

  const [type, setType] = useState<GoalDepositType>("deposit");
  const [amount, setAmount] = useState("");
  const [accountId, setAccountId] = useState("");
  const [depositDate, setDepositDate] = useState(
    format(new Date(), "yyyy-MM-dd"),
  );
  const [notes, setNotes] = useState("");

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const matchingAccounts = useMemo(
    () => (goal ? accounts.filter((a) => a.currency === goal.currency) : []),
    [accounts, goal?.currency, goal?.id]
  );

  useEffect(() => {
    if (!isOpen || !goal) return;
    queueMicrotask(() => {
      setType("deposit");
      setAmount("");
      const defaultMatch =
        matchingAccounts.find((a) => a.is_default) || matchingAccounts[0];
      setAccountId(defaultMatch?.id || "");
      setDepositDate(format(new Date(), "yyyy-MM-dd"));
      setNotes("");
      setErrorMsg(null);
    });
  }, [isOpen, goal?.id, matchingAccounts]);

  if (!goal) return null;

  const targetAmt = Number(goal.target_amount);
  const currentAmt = Number(goal.current_amount);
  const remainingAmt = Math.max(0, targetAmt - currentAmt);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const numAmount = parseFloat(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      setErrorMsg(t.goals.errorAmountInvalid);
      return;
    }

    if (!accountId) {
      setErrorMsg(t.goals.errorSelectAccount);
      return;
    }

    if (type === "withdraw" && numAmount > currentAmt) {
      setErrorMsg(
        t.goals.errorWithdrawExceed.replace(
          "{amount}",
          maskCurrency(formatCurrency(currentAmt, goal.currency), isPrivate),
        ),
      );
      return;
    }

    setLoading(true);
    try {
      const res = await recordGoalDeposit({
        goalId: goal.id,
        accountId,
        type,
        amount: numAmount,
        currency: goal.currency,
        depositDate,
        notes: notes.trim() || null,
      });

      if (res.error) {
        setErrorMsg(res.error);
        return;
      }

      toast.success(
        type === "deposit" ? t.goals.depositSuccess : t.goals.withdrawSuccess,
      );
      window.dispatchEvent(
        new CustomEvent("pocky:react", {
          detail: {
            mood:
              type === "deposit" &&
              "status" in res &&
              res.status === "completed"
                ? "trophy"
                : "happy",
          },
        }),
      );
      onSuccess?.(
        "newAmount" in res && typeof res.newAmount === "number" && res.status
          ? { newAmount: res.newAmount, status: res.status }
          : undefined,
      );
      onClose();
    } catch {
      setErrorMsg(t.goals.errorUnexpected);
    } finally {
      setLoading(false);
    }
  };

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title={`${t.goals.depositModalTitle}: ${goal.name}`}
      className="max-w-sm"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
        {/* Error Alert Banner */}
        {errorMsg && (
          <div className="p-3 rounded-lg bg-destructive-muted border border-destructive/20 flex items-center gap-2 text-xs text-destructive">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Current Savings Summary Bar */}
        <div className="p-3 rounded-xl glass-strong flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between text-xs font-mono">
          <div className="min-w-0">
            <span className="font-sans text-foreground-secondary block text-[10px] uppercase font-bold tracking-wider">
              {t.goals.totalSaved}
            </span>
            <MoneyValue
              amount={currentAmt}
              currency={goal.currency}
              className="font-bold text-success text-sm break-words [overflow-wrap:anywhere]"
            />
          </div>
          <div className="min-w-0 sm:text-right">
            <span className="font-sans text-foreground-secondary block text-[10px] uppercase font-bold tracking-wider">
              {t.goals.remainingTargetLabel}
            </span>
            <MoneyValue
              amount={remainingAmt}
              currency={goal.currency}
              className="font-bold text-foreground text-sm break-words [overflow-wrap:anywhere]"
            />
          </div>
        </div>

        {/* Deposit vs Withdraw Type Switcher */}
        <div className="grid grid-cols-2 p-1 glass-soft rounded-xl">
          <button
            type="button"
            onClick={() => setType("deposit")}
            className={cn(
              "py-1.5 text-xs font-bold rounded-lg transition-all text-center cursor-pointer flex items-center justify-center gap-1.5",
              type === "deposit"
                ? "glass text-success"
                : "text-foreground-secondary hover:text-foreground",
            )}
          >
            <ArrowDownRight className="w-3.5 h-3.5" />
            <span>{t.goals.depositBtn}</span>
          </button>
          <button
            type="button"
            onClick={() => setType("withdraw")}
            className={cn(
              "py-1.5 text-xs font-bold rounded-lg transition-all text-center cursor-pointer flex items-center justify-center gap-1.5",
              type === "withdraw"
                ? "glass text-destructive"
                : "text-foreground-secondary hover:text-foreground",
            )}
          >
            <ArrowUpRight className="w-3.5 h-3.5" />
            <span>{t.goals.withdrawBtn}</span>
          </button>
        </div>

        {/* Amount Input */}
        <Input
          label={t.common.amount}
          type="number"
          step="any"
          placeholder="0"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          currency={goal.currency}
          required
          autoFocus
          className="font-mono font-bold text-sm tnum"
        />

        {/* Date Picker */}
        <div className="flex flex-col gap-1.5">
          <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.common.date}
          </label>
          <DatePicker value={depositDate} onChange={setDepositDate} />
        </div>

        {/* Account Selector (strict currency match with goal) */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-foreground">
              {type === "deposit"
                ? t.goals.sourceAccountShortLabel
                : t.goals.depositDestinationAccountLabel}{" "}
              <span className="text-destructive">*</span>
            </label>
            <span className="text-[10px] font-mono font-bold text-warning">
              {goal.currency}
            </span>
          </div>
          {matchingAccounts.length === 0 ? (
            <div className="p-3 rounded-xl bg-warning-muted border border-warning/20 text-xs text-warning flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {t.debts.noMatchingAccount
                  ? t.debts.noMatchingAccount.replace("{currency}", goal.currency)
                  : `Belum ada akun dengan mata uang ${goal.currency}.`}
              </span>
            </div>
          ) : (
            <Select value={accountId} onValueChange={setAccountId}>
              <SelectTrigger className="w-full min-w-0 text-xs">
                <SelectValue placeholder={t.common.account}>
                  {(() => {
                    const acc = matchingAccounts.find((a) => a.id === accountId);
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
                      t.common.account
                    );
                  })()}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {matchingAccounts.map((a) => (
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
          )}
        </div>

        {/* Notes Input */}
        <Input
          label={t.recurring.notesLabel}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={t.goals.depositNotesPlaceholder}
          className="text-xs"
        />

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
            disabled={loading || matchingAccounts.length === 0}
            className={cn(
              "text-xs font-bold cursor-pointer",
              type === "deposit"
                ? "bg-success text-success-foreground hover:opacity-90"
                : "bg-destructive text-destructive-foreground hover:bg-destructive-hover",
            )}
          >
            {loading
              ? t.common.loading
              : type === "deposit"
                ? t.goals.depositBtn
                : t.goals.withdrawBtn}
          </Button>
        </div>
      </form>
    </BottomSheet>
  );
}
