"use client";

import React, { useState, useEffect, useMemo } from "react";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DatePicker } from "@/components/ui/date-picker";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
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
import { formatCurrency, roundMoney } from "@/lib/utils/currency";
import { MoneyValue } from "@/components/ui/money-display";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { cn } from "@/lib/utils/cn";
import { instantToDateStringInTimeZone, zonedTodayLocalNoon } from "@/lib/utils/date";
import { useTimeZone, useTodayDateStringInTimeZone } from "@/lib/timezone/timezone-context";
import { toast } from "sonner";
import {
  AlertCircle,
  AlertTriangle,
  Wallet,
  ArrowDownRight,
  ArrowUpRight,
  Repeat,
} from "lucide-react";
import {
  challengeCurrentIndex,
  challengeExpectedThrough,
  challengeNextDue,
  challengePeriodAmount,
  isValidChallengeConfig,
} from "@/lib/goals/challenge";

interface GoalDepositModalProps {
  isOpen: boolean;
  onClose: () => void;
  goal: GoalListItem | null;
  accounts: Account[];
  /** Prefilled deposit amount (e.g. savings-challenge catch-up). Stays editable. */
  initialAmount?: string;
  onSuccess?: (result?: { newAmount: number; status: GoalStatus }) => void;
}

export function GoalDepositModal({
  isOpen,
  onClose,
  goal,
  accounts,
  initialAmount,
  onSuccess,
}: GoalDepositModalProps) {
  const { t } = useLanguage();
  const timeZone = useTimeZone();
  const todayStr = useTodayDateStringInTimeZone();
  const isPrivate = usePrivacyMode();

  const [type, setType] = useState<GoalDepositType>("deposit");
  const [amount, setAmount] = useState("");
  const [accountId, setAccountId] = useState("");
  const [depositDate, setDepositDate] = useState(todayStr);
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
      setAmount(initialAmount ?? "");
      const defaultMatch =
        matchingAccounts.find((a) => a.is_default) || matchingAccounts[0];
      setAccountId(defaultMatch?.id || "");
      setDepositDate(todayStr);
      setNotes("");
      setErrorMsg(null);
    });
  }, [isOpen, goal?.id, matchingAccounts, initialAmount, todayStr]);

  if (!goal) return null;

  const targetAmt = Number(goal.target_amount);
  const currentAmt = Number(goal.current_amount);
  const remainingAmt = Math.max(0, targetAmt - currentAmt);

  // Challenge context: explain the prefilled amount against the schedule.
  const challengeConfig = goal.challenge_config ?? null;
  const challengeAnchorIso =
    goal.challenge_start_date ?? instantToDateStringInTimeZone(goal.created_at, timeZone);
  const challengeEffectiveNow =
    goal.status === "paused" && goal.paused_at
      ? (() => {
          const [py, pm, pd] = instantToDateStringInTimeZone(goal.paused_at, timeZone).split("-").map(Number);
          return new Date(py, pm - 1, pd, 12, 0, 0, 0);
        })()
      : zonedTodayLocalNoon(timeZone);
  const challengeContext =
    isValidChallengeConfig(challengeConfig) && challengeConfig
      ? (() => {
          const index = Math.min(
            Math.max(
              Math.trunc(challengeCurrentIndex(challengeConfig, challengeAnchorIso, challengeEffectiveNow)),
              0,
            ),
            Math.trunc(challengeConfig.periods) - 1,
          );
          const expectedCumulative = challengeExpectedThrough(challengeConfig, index);
          return {
            index,
            totalPeriods: Math.trunc(challengeConfig.periods),
            dueAmount: challengePeriodAmount(challengeConfig, index),
            expectedCumulative,
            diff: currentAmt - expectedCumulative,
          };
        })()
      : null;

  // Challenge check-in flow (per reference apps): the amount is fixed by the
  // schedule — full shortfall when behind, otherwise what the next uncovered
  // period needs — and there is no withdraw mode. Only a completed challenge
  // goal falls back to the generic editable form for corrections.
  const challengeNext =
    challengeContext && challengeConfig
      ? challengeNextDue(challengeConfig, challengeAnchorIso, currentAmt, challengeEffectiveNow)
      : null;
  const challengeAmount =
    challengeContext && challengeNext
      ? roundMoney(
          challengeContext.diff < 0 ? -challengeContext.diff : challengeNext.remaining,
          goal.currency,
        )
      : null;
  const isChallengeLocked =
    !!challengeContext &&
    challengeAmount !== null &&
    challengeAmount > 0 &&
    goal.status !== "completed";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const numAmount = isChallengeLocked && challengeAmount !== null
      ? challengeAmount
      : parseFloat(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      setErrorMsg(t.goals.errorAmountInvalid);
      return;
    }

    if (!accountId) {
      setErrorMsg(t.goals.errorSelectAccount);
      return;
    }

    if (
      type === "deposit" &&
      !isChallengeLocked &&
      numAmount > Math.max(0, Number(goal.target_amount) - currentAmt)
    ) {
      setErrorMsg(
        t.goals.errorDepositExceed.replace(
          "{amount}",
          maskCurrency(
            formatCurrency(Math.max(0, Number(goal.target_amount) - currentAmt), goal.currency),
            isPrivate,
          ),
        ),
      );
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
        type: isChallengeLocked ? "deposit" : type,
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
      const reactionMood =
        type === "deposit" && "status" in res && res.status === "completed"
          ? "trophy"
          : type === "deposit" && currentAmt === 0
            ? "celebrate"
            : type === "deposit"
              ? "happy"
              : null;
      if (reactionMood) {
        window.dispatchEvent(
          new CustomEvent("pocky:react", { detail: { mood: reactionMood } }),
        );
      }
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
      className="max-w-md"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
        {/* Error Alert Banner */}
        {errorMsg && (
          <div className="p-3 rounded-lg celestial-destructive-chip border flex items-center gap-2 text-xs">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Current Savings Summary Bar */}
        <div className="p-3 rounded-xl glass-soft flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between text-xs font-mono">
          <div className="min-w-0">
            <span className="font-sans text-foreground-secondary block text-[11px] uppercase font-bold tracking-wider">
              {t.goals.totalSaved}
            </span>
            <MoneyValue
              amount={currentAmt}
              currency={goal.currency}
              className="font-bold text-success text-sm break-words [overflow-wrap:anywhere]"
            />
          </div>
          <div className="min-w-0 sm:text-right">
            <span className="font-sans text-foreground-secondary block text-[11px] uppercase font-bold tracking-wider">
              {t.goals.remainingTargetLabel}
            </span>
            <MoneyValue
              amount={remainingAmt}
              currency={goal.currency}
              className="font-bold text-foreground text-sm break-words [overflow-wrap:anywhere]"
            />
          </div>
        </div>

        {/* Challenge schedule context (challenge goals only) */}
        {challengeContext && (
          <div className="p-3 rounded-xl glass-soft ring-1 ring-primary/30 flex flex-col gap-1.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-bold text-foreground">
                <Repeat className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
              </span>
              <span className="font-semibold text-foreground-secondary">
                {t.goals.challengePeriod
                  .replace("{current}", String(challengeContext.index + 1))
                  .replace("{total}", String(challengeContext.totalPeriods))}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-foreground-secondary">{t.goals.challengeDueThisPeriod}</span>
              <span className="font-mono font-bold text-foreground">
                {formatCurrency(challengeContext.dueAmount, goal.currency)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-foreground-secondary">{t.goals.challengeExpectedCumulative}</span>
              <span className="font-mono font-bold text-foreground">
                {formatCurrency(challengeContext.expectedCumulative, goal.currency)}
              </span>
            </div>
            <p
              className={cn(
                "font-bold break-words [overflow-wrap:anywhere]",
                challengeContext.diff < 0 ? "text-destructive" : "text-success",
              )}
            >
              {challengeContext.diff < 0
                ? t.goals.challengeBehind.replace(
                    "{amount}",
                    formatCurrency(-challengeContext.diff, goal.currency),
                  )
                : challengeContext.diff > 0
                  ? t.goals.challengeAhead.replace(
                      "{amount}",
                      formatCurrency(challengeContext.diff, goal.currency),
                    )
                  : `${t.goals.challengeDueThisPeriod} ${formatCurrency(challengeContext.dueAmount, goal.currency)}`}
            </p>
          </div>
        )}

        {/* Deposit vs Withdraw Type Switcher (regular goals only; challenge check-in has no withdraw mode) */}
        {!isChallengeLocked && (
        <SegmentedSwitch
          ariaLabel={t.goals.depositWithdrawBtn}
          layout="grid"
          paddingPx={2}
          gapPx={0}
          containerClassName="glass rounded-lg w-full"
          buttonClassName="rounded-md text-xs py-1.5"
          options={[
            {
              value: "deposit",
              label: (
                <>
                  <ArrowDownRight className="w-3.5 h-3.5" />
                  <span>{t.goals.depositBtn}</span>
                </>
              ),
              ariaLabel: t.goals.depositBtn,
              title: t.goals.depositBtn,
              indicatorStyle: {
                backgroundColor: "var(--token-celestial-success-fill)",
                backgroundImage: "var(--token-celestial-success-iridescence)",
                border: "1px solid var(--token-celestial-success-stroke)",
              },
              indicatorClassName: "rounded-md shadow-2xs",
              activeClassName: "text-[var(--token-celestial-success-foreground)] font-bold",
            },
            {
              value: "withdraw",
              label: (
                <>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                  <span>{t.goals.withdrawBtn}</span>
                </>
              ),
              ariaLabel: t.goals.withdrawBtn,
              title: t.goals.withdrawBtn,
              indicatorStyle: {
                backgroundColor: "var(--token-celestial-destructive-fill)",
                backgroundImage: "var(--token-celestial-destructive-iridescence)",
                border: "1px solid var(--token-celestial-destructive-stroke)",
              },
              indicatorClassName: "rounded-md shadow-2xs",
              activeClassName: "text-[var(--token-celestial-destructive-foreground)] font-bold",
            },
          ]}
          value={type}
          onChange={(value) => {
            const nextType = value as GoalDepositType;
            // A schedule prefill must not silently become a withdraw amount.
            if (nextType !== type && initialAmount && amount === initialAmount) {
              setAmount("");
            }
            setType(nextType);
          }}
        />
        )}

        {/* Amount: fixed by the schedule for challenge check-ins, editable otherwise */}
        {isChallengeLocked && challengeAmount !== null ? (
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.common.amount}
            </label>
            <div className="p-3 rounded-xl glass-soft">
              <MoneyValue
                amount={challengeAmount}
                currency={goal.currency}
                className="font-mono font-bold text-lg text-foreground"
              />
            </div>
          </div>
        ) : (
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
        )}

        {/* Date Picker (regular goals only; challenge check-in is dated today) */}
        {!isChallengeLocked && (
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.common.date}
            </label>
            <DatePicker value={depositDate} onChange={setDepositDate} />
          </div>
        )}

        {/* Account Selector (strict currency match with goal) */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
              {type === "deposit"
                ? t.goals.sourceAccountShortLabel
                : t.goals.depositDestinationAccountLabel}{" "}
              <span className="text-destructive">*</span>
            </label>
            <span className="text-[10px] font-mono font-bold text-foreground-secondary">
              {goal.currency}
            </span>
          </div>
          {matchingAccounts.length === 0 ? (
            <div className="p-3 rounded-xl celestial-warning-chip border text-xs flex items-start gap-2">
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

        {/* Notes Input (regular goals only) */}
        {!isChallengeLocked && (
          <Input
            label={t.recurring.notesLabel}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={t.goals.depositNotesPlaceholder}
            className="text-xs"
          />
        )}

        {/* Footer Actions */}
        <div className="mt-auto pt-3 border-t border-border">
          <Button
            type="submit"
            disabled={loading || matchingAccounts.length === 0}
            isLoading={loading}
            className="w-full py-2.5 h-auto font-bold text-xs rounded-xl active:scale-95 shadow-sm"
          >
            {type === "deposit" ? (
              <span className="inline-flex items-center gap-1.5">
                <ArrowDownRight className="h-3.5 w-3.5" />
                {t.goals.depositBtn}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <ArrowUpRight className="h-3.5 w-3.5" />
                {t.goals.withdrawBtn}
              </span>
            )}
          </Button>
        </div>
      </form>
    </BottomSheet>
  );
}
