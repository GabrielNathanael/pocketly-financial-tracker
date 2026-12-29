"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Account, Debt, DebtInstallment, DebtType } from "@/types/database";
import { createDebt, updateDebt, deleteDebt } from "@/actions/debts";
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
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DEFAULT_CURRENCY, getCurrencyOptions } from "@/lib/constants/currencies";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { AutocompleteInput } from "@/components/ui/autocomplete-input";
import { MoneyValue } from "@/components/ui/money-display";
import { useLanguage } from "@/lib/i18n/language-context";
import { cn } from "@/lib/utils/cn";
import { toast } from "sonner";
import { AlertCircle, Check, ChevronDown, AlignLeft } from "lucide-react";
import { FieldInfo } from "@/components/investments/field-info";
import {
  useDraftState,
  clearFormDraft,
} from "@/lib/storage/form-draft";
import {
  buildSchedule,
  intervalFromLegacyFrequency,
  isValidScheduleInterval,
  scheduleIntervalToLegacyFrequency,
  type DebtScheduleIntervalUnit,
  type ScheduleInterval,
} from "@/lib/debts/debt-schedule";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import { formatDate } from "@/lib/utils/date";

type FrequencyPreset = "monthly" | "weekly" | "biweekly" | "custom";

interface DebtFormProps {
  // Enriched detail payloads carry the schedule rows; the edit form needs
  // the row count to know whether the header due date is editable here.
  initialData?: (Debt & { installments?: DebtInstallment[] }) | null;
  accounts?: Account[];
  onSuccess?: () => void;
  counterpartySuggestions?: string[];
}

export function DebtForm({
  initialData,
  accounts = [],
  onSuccess,
  counterpartySuggestions = [],
}: DebtFormProps) {
  const router = useRouter();
  const { t } = useLanguage();
  const isEditing = !!initialData;
  // Multi-row schedules keep their per-installment dates (rescheduled from
  // the detail view), so the header due-date picker is hidden when editing
  // them — updateDebt would silently ignore the value otherwise.
  const isMultiInstallmentEdit = isEditing && (initialData?.installments?.length ?? 0) > 1;

  const initCurrency = initialData?.currency || DEFAULT_CURRENCY;

  // Drafts are scoped per item so a create draft never overwrites an edit
  // (mirrors TransactionForm's transaction-edit:<id> key).
  const formKey = `debt:${initialData?.id ?? "new"}`;

  const getBestAccountId = (accs: Account[], curr: string) => {
    const defaultMatch = accs.find((a) => a.is_default && a.currency === curr);
    if (defaultMatch) return defaultMatch.id;
    const firstMatch = accs.find((a) => a.currency === curr);
    return firstMatch?.id || "";
  };

  const [type, setType] = useDraftState<DebtType>(
    formKey,
    "type",
    initialData?.type || "debt",
  );
  const [counterpartyName, setCounterpartyName] = useDraftState<string>(
    formKey,
    "counterpartyName",
    initialData?.counterparty_name || "",
  );
  const [initialAmount, setInitialAmount] = useDraftState<string>(
    formKey,
    "initialAmount",
    initialData?.initial_amount ? String(initialData.initial_amount) : "",
  );
  const [currency, setCurrency] = useDraftState<string>(
    formKey,
    "currency",
    initCurrency,
  );
  const [dueDate, setDueDate] = useDraftState<string>(
    formKey,
    "dueDate",
    initialData?.due_date ? initialData.due_date.slice(0, 10) : "",
  );
  const [notes, setNotes] = useDraftState<string>(
    formKey,
    "notes",
    initialData?.notes || "",
  );
  const [showMemo, setShowMemo] = useDraftState<boolean>(
    formKey,
    "showMemo",
    !!initialData?.notes,
  );
  const [accountId, setAccountId] = useDraftState<string>(
    formKey,
    "accountId",
    getBestAccountId(accounts, initCurrency),
  );
  const [recordTransaction, setRecordTransaction] = useDraftState<boolean>(
    formKey,
    "recordTransaction",
    true,
  );
  const [scheduleMode, setScheduleMode] = useDraftState<"once" | "installments">(
    formKey,
    "scheduleMode",
    "once",
  );
  const [installmentCount, setInstallmentCount] = useDraftState<string>(
    formKey,
    "installmentCount",
    "",
  );
  const [frequencyPreset, setFrequencyPreset] = useDraftState<FrequencyPreset>(
    formKey,
    "frequencyPreset",
    "monthly",
  );
  const [customIntervalCount, setCustomIntervalCount] = useDraftState<string>(
    formKey,
    "customIntervalCount",
    "",
  );
  const [customIntervalUnit, setCustomIntervalUnit] =
    useDraftState<DebtScheduleIntervalUnit>(formKey, "customIntervalUnit", "week");
  const [annualRate, setAnnualRate] = useDraftState<string>(formKey, "annualRate", "");
  const [upfrontFee, setUpfrontFee] = useDraftState<string>(formKey, "upfrontFee", "");
  const [plannedPayment, setPlannedPayment] = useDraftState<string>(
    formKey,
    "plannedPayment",
    "",
  );
  const [firstDueDate, setFirstDueDate] = useDraftState<string>(
    formKey,
    "firstDueDate",
    "",
  );
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteTransactions, setDeleteTransactions] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scheduleInterval = useMemo<ScheduleInterval>(() => {
    if (frequencyPreset === "custom") {
      const n = parseInt(customIntervalCount, 10);
      return { count: Number.isFinite(n) ? n : 0, unit: customIntervalUnit };
    }
    return intervalFromLegacyFrequency(frequencyPreset);
  }, [frequencyPreset, customIntervalCount, customIntervalUnit]);
  const intervalValid = isValidScheduleInterval(scheduleInterval);

  const schedulePreview = useMemo(() => {
    if (isEditing || scheduleMode !== "installments") return null;
    const principal = parseFloat(initialAmount);
    if (isNaN(principal) || principal <= 0) return null;
    // No anchor date yet: scheduled installments require the first due
    // date, so there is nothing honest to preview (previously the preview
    // silently started today).
    if (!firstDueDate) return null;
    if (frequencyPreset === "custom" && !intervalValid) {
      return { built: null, errorCode: "INVALID_INTERVAL" as string | null };
    }
    const countRaw = parseInt(installmentCount, 10);
    const plannedRaw = parseFloat(plannedPayment);
    try {
      const built = buildSchedule({
        principal,
        currency,
        annualRatePercent: annualRate ? parseFloat(annualRate) || 0 : 0,
        upfrontFee: upfrontFee ? parseFloat(upfrontFee) || 0 : 0,
        count: Number.isFinite(countRaw) && countRaw > 0 ? countRaw : null,
        plannedPayment: Number.isFinite(plannedRaw) && plannedRaw > 0 ? plannedRaw : null,
        firstDueDate,
        interval: scheduleInterval,
      });
      return { built, errorCode: null as string | null };
    } catch (err) {
      return { built: null, errorCode: err instanceof Error ? err.message : "INVALID_SCHEDULE" };
    }
  }, [
    isEditing,
    scheduleMode,
    initialAmount,
    currency,
    annualRate,
    upfrontFee,
    installmentCount,
    plannedPayment,
    firstDueDate,
    frequencyPreset,
    intervalValid,
    scheduleInterval,
  ]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!counterpartyName.trim()) {
      setError(t.debts.counterpartyLabel + " is required");
      return;
    }

    const numericAmount = parseFloat(initialAmount);
    if (!isEditing && (isNaN(numericAmount) || numericAmount <= 0)) {
      setError(t.debts.principalLabel + " must be > 0");
      return;
    }

    if (!isEditing && scheduleMode === "installments") {
      if (!firstDueDate) {
        setError(t.debts.firstDueRequired);
        return;
      }
      if (!intervalValid) {
        setError(t.debts.intervalInvalid);
        return;
      }
    }

    const shouldRecordTransaction = !isEditing && recordTransaction && accounts.length > 0;
    if (shouldRecordTransaction) {
      const selectedAccount = accounts.find((a) => a.id === accountId);
      if (!selectedAccount || selectedAccount.currency !== currency) {
        const err = t.debts.selectMatchingCurrencyAccount
          ? t.debts.selectMatchingCurrencyAccount.replace("{currency}", currency)
          : `Select transaction account in ${currency}`;
        setError(err);
        return;
      }
    }

    setIsLoading(true);
    setError(null);

    try {
      if (isEditing && initialData) {
        const res = await updateDebt(initialData.id, {
          counterpartyName,
          dueDate: isMultiInstallmentEdit ? undefined : dueDate || null,
          notes: showMemo && notes.trim() ? notes.trim() : null,
        });
        if (res.error) {
          setError(res.error);
          return;
        }
      } else {
        const effectiveFirstDue =
          scheduleMode === "installments" ? firstDueDate : dueDate || null;
        const countRaw = parseInt(installmentCount, 10);
        const plannedRaw = parseFloat(plannedPayment);
        const rateRaw = parseFloat(annualRate);
        const feeRaw = parseFloat(upfrontFee);
        const res = await createDebt({
          type,
          counterpartyName,
          initialAmount: numericAmount,
          currency,
          dueDate: effectiveFirstDue,
          notes: showMemo && notes.trim() ? notes.trim() : null,
          accountId: shouldRecordTransaction ? accountId : null,
          recordTransaction: shouldRecordTransaction,
          schedule: {
            mode: scheduleMode,
            installmentCount:
              scheduleMode === "installments" && Number.isFinite(countRaw) && countRaw > 0
                ? countRaw
                : null,
            frequency:
              scheduleIntervalToLegacyFrequency(scheduleInterval) === "custom"
                ? undefined
                : (scheduleIntervalToLegacyFrequency(scheduleInterval) as
                    | "monthly"
                    | "weekly"
                    | "biweekly"),
            intervalCount: scheduleInterval.count,
            intervalUnit: scheduleInterval.unit,
            annualRatePercent: Number.isFinite(rateRaw) && rateRaw > 0 ? rateRaw : null,
            upfrontFeeAmount: Number.isFinite(feeRaw) && feeRaw > 0 ? feeRaw : null,
            plannedPaymentAmount:
              Number.isFinite(plannedRaw) && plannedRaw > 0 ? plannedRaw : null,
            firstDueDate: effectiveFirstDue,
          },
        });
        if (res.error) {
          setError(res.error);
          return;
        }
      }

      clearFormDraft(formKey);
      toast.success(t.debts.saveSuccess);

      if (onSuccess) {
        onSuccess();
      } else {
        router.push("/debts");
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
      const res = await deleteDebt(initialData.id, { deleteTransactions });
      if (res.error) {
        setError(res.error);
      } else {
        toast.success(t.debts.deleteSuccess);
        if (onSuccess) {
          onSuccess();
        } else {
          router.push("/debts");
        }
      }
    } catch (err) {
      const msg = (err as Error).message;
      setError(msg);
    } finally {
      setIsDeleting(false);
    }
  };

  const matchingAccounts = accounts.filter((a) => a.currency === currency);

  const currencyOptions = getCurrencyOptions([
    currency,
    initialData?.currency,
    ...accounts.map((a) => a.currency),
  ]);

  const handleCurrencyChange = (newCurrency: string) => {
    setCurrency(newCurrency);
    setAccountId(getBestAccountId(accounts, newCurrency));
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      {error && (
        <div className="p-3 rounded-lg celestial-destructive-chip border text-xs font-medium flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span className="leading-relaxed">{error}</span>
        </div>
      )}
      {/* Type toggle (shared SegmentedSwitch) */}
      {!isEditing && (
        <SegmentedSwitch
          ariaLabel={t.debts.typeLabel}
          layout="grid"
          gridColumnsClassName="grid-cols-2"
          paddingPx={2}
          gapPx={0}
          containerClassName="glass rounded-lg w-full"
          buttonClassName="rounded-md text-xs py-1.5 min-w-0"
          value={type}
          onChange={(value) => setType(value as DebtType)}
          options={[
            {
              value: "debt",
              label: <span className="truncate">{t.debts.debtType}</span>,
              ariaLabel: t.debts.debtType,
              indicatorStyle: {
                backgroundColor: "var(--token-celestial-destructive-fill)",
                backgroundImage: "var(--token-celestial-destructive-iridescence)",
                border: "1px solid var(--token-celestial-destructive-stroke)",
              },
              indicatorClassName: "rounded-md shadow-2xs",
              activeClassName: "text-[var(--token-celestial-destructive-foreground)] font-bold",
            },
            {
              value: "receivable",
              label: <span className="truncate">{t.debts.receivableType}</span>,
              ariaLabel: t.debts.receivableType,
              indicatorStyle: {
                backgroundColor: "var(--token-celestial-success-fill)",
                backgroundImage: "var(--token-celestial-success-iridescence)",
                border: "1px solid var(--token-celestial-success-stroke)",
              },
              indicatorClassName: "rounded-md shadow-2xs",
              activeClassName: "text-[var(--token-celestial-success-foreground)] font-bold",
            },
          ]}
        />
      )}

      <div className="flex flex-col gap-1.5">
        <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
          {t.debts.counterpartyLabel}
        </label>
        <div className="flex items-center gap-2">
          <AutocompleteInput
            value={counterpartyName}
            onValueChange={setCounterpartyName}
            suggestions={counterpartySuggestions}
            placeholder={t.debts.counterpartyPlaceholder}
            suggestionsLabel={t.debts.counterpartySuggestionsLabel}
            aria-label={t.debts.counterpartyLabel}
            className="flex-1 min-w-0"
          />
          <button
            type="button"
            onClick={() => setShowMemo(!showMemo)}
            title={t.quickAdd.memoTitle}
            aria-label={t.quickAdd.memoTitle}
            aria-expanded={showMemo}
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

      {/* Expandable Memo Drawer */}
      {showMemo && (
        <div className="p-3 rounded-xl glass animate-in fade-in duration-150">
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={t.debts.notesPlaceholder}
            className="w-full p-2 rounded-lg glass text-xs text-foreground placeholder:text-foreground-secondary focus:outline-none resize-y"
          />
        </div>
      )}

      {!isEditing && (
        <div className="flex flex-col gap-3">
          {/* Currency Selector */}
          <div className="flex flex-col gap-1.5">
            <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.common.currency}
            </label>
            <SearchableSelect
              value={currency}
              onValueChange={handleCurrencyChange}
              options={currencyOptions.map((c) => ({ value: c.code, label: c.label }))}
              placeholder={t.common.currency}
              searchPlaceholder={t.common.currency}
            />
          </div>

          {/* Principal Amount */}
          <Input
            label={`${t.debts.principalLabel} (${currency})`}
            type="number"
            step="any"
            placeholder="0"
            value={initialAmount}
            onChange={(e) => setInitialAmount(e.target.value)}
            currency={currency}
            required
            className="font-mono font-bold text-base tnum"
          />
        </div>
      )}

      {/* Schedule */}
      {!isEditing && (
        <div className="flex flex-col gap-3 p-3.5 rounded-xl glass-soft">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.debts.scheduleTitle}
          </span>
          <SegmentedSwitch
            ariaLabel={t.debts.scheduleTitle}
            layout="grid"
            gridColumnsClassName="grid-cols-2"
            paddingPx={4}
            gapPx={4}
            containerClassName="glass-soft rounded-xl w-full"
            buttonClassName="px-2 sm:px-3 py-1.5 text-xs min-w-0 leading-tight"
            value={scheduleMode}
            onChange={(value) => setScheduleMode(value as "once" | "installments")}
            options={[
              { value: "once", label: <span className="truncate">{t.debts.scheduleOnce}</span>, ariaLabel: t.debts.scheduleOnce },
              { value: "installments", label: <span className="truncate">{t.debts.scheduleInstallments}</span>, ariaLabel: t.debts.scheduleInstallments },
            ]}
          />

          <Input
            label={t.debts.upfrontFeeLabel}
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="0"
            value={upfrontFee}
            onChange={(e) => setUpfrontFee(e.target.value)}
            currency={currency}
            className="font-mono tnum"
          />

          {scheduleMode === "installments" && (
            <>
              <Input
                label={t.debts.installmentCountLabel}
                type="number"
                numberMode="decimal"
                placeholder="6"
                value={installmentCount}
                onChange={(e) => setInstallmentCount(e.target.value)}
                className="font-mono tnum"
              />

              <div className="flex flex-col gap-1.5">
                <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.debts.frequencyLabel}
                </label>
                <Select
                  value={frequencyPreset}
                  onValueChange={(v) => setFrequencyPreset(v as FrequencyPreset)}
                >
                  <SelectTrigger className="w-full min-w-0 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="monthly">{t.debts.freqMonthly}</SelectItem>
                    <SelectItem value="weekly">{t.debts.freqWeekly}</SelectItem>
                    <SelectItem value="biweekly">{t.debts.freqBiweekly}</SelectItem>
                    <SelectItem value="custom">{t.debts.freqCustom}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {frequencyPreset === "custom" && (
                <>
                  <div className="flex items-end gap-2">
                    <span className="text-xs font-bold text-foreground-secondary shrink-0 pb-2.5">
                      {t.debts.freqEvery}
                    </span>
                    <div className="w-20 shrink-0 pt-1.5">
                      <Input
                        type="number"
                        numberMode="decimal"
                        placeholder="3"
                        aria-label={t.debts.freqEvery}
                        value={customIntervalCount}
                        onChange={(e) => setCustomIntervalCount(e.target.value)}
                        className="font-mono tnum"
                      />
                    </div>
                    <Select
                      value={customIntervalUnit}
                      onValueChange={(v) =>
                        setCustomIntervalUnit(v as DebtScheduleIntervalUnit)
                      }
                    >
                      <SelectTrigger
                        className="flex-1 min-w-0 text-xs"
                        aria-label={t.debts.frequencyLabel}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="day">{t.debts.intervalUnitDay}</SelectItem>
                        <SelectItem value="week">{t.debts.intervalUnitWeek}</SelectItem>
                        <SelectItem value="month">{t.debts.intervalUnitMonth}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {!intervalValid && customIntervalCount && (
                    <p className="text-[11px] font-semibold text-destructive">
                      {t.debts.intervalInvalid}
                    </p>
                  )}
                </>
              )}

              <div className="flex flex-col gap-1.5">
                <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.debts.firstDueLabel} *
                </label>
                <DatePicker value={firstDueDate} onChange={setFirstDueDate} />
                {!firstDueDate && (
                  <p className="text-[10px] text-foreground-secondary">
                    {t.debts.firstDueRequired}
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-2.5 pt-2.5 border-t border-border">
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  aria-expanded={showAdvanced}
                  className="flex items-center justify-between gap-2 text-left cursor-pointer"
                >
                  <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                    {t.debts.advancedOptionsLabel}
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 shrink-0 text-foreground-secondary transition-transform ${showAdvanced ? "rotate-180" : ""}`}
                  />
                </button>
                {showAdvanced && (
                  <>
                    <Input
                      label={t.debts.annualRateLabel}
                      type="number"
                      numberMode="decimal"
                      step="any"
                      placeholder="0"
                      value={annualRate}
                      onChange={(e) => setAnnualRate(e.target.value)}
                      className="font-mono tnum"
                    />
                    <p className="text-[10px] text-foreground-secondary -mt-1">
                      {t.debts.annualRateHint}
                    </p>
                    <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                      <span className="h-px flex-1 bg-border" />
                      {t.debts.orDividerLabel}
                      <span className="h-px flex-1 bg-border" />
                    </div>
                    <Input
                      label={t.debts.plannedPaymentLabel}
                      type="number"
                      numberMode="decimal"
                      step="any"
                      placeholder="0"
                      value={plannedPayment}
                      onChange={(e) => setPlannedPayment(e.target.value)}
                      currency={currency}
                      className="font-mono tnum"
                    />
                    <p className="text-[10px] text-foreground-secondary -mt-1">
                      {t.debts.plannedPaymentHint}
                    </p>
                  </>
                )}
              </div>

              {schedulePreview?.errorCode && (
                <p className="text-[11px] font-semibold text-destructive">
                  {schedulePreview.errorCode === "COUNT_OR_PLANNED_REQUIRED"
                    ? t.debts.countOrPlannedRequired
                    : schedulePreview.errorCode === "PAYMENT_NOT_COVER_INTEREST"
                      ? t.debts.paymentNotCoverInterest
                      : schedulePreview.errorCode === "INVALID_INTERVAL"
                        ? t.debts.intervalInvalid
                        : t.debts.invalidSchedule}
                </p>
              )}
              {schedulePreview?.built && (
                <div className="rounded-lg glass p-3 flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-foreground">{t.debts.schedulePreview}</span>
                    <span className="flex flex-wrap items-center gap-1.5 font-mono text-foreground-secondary">
                      <span className="inline-flex items-center gap-1 rounded-md glass-soft px-1.5 py-0.5">
                        <MoneyValue amount={schedulePreview.built.paymentPerPeriod} currency={currency} className="font-bold text-foreground" />
                        <span className="font-sans">{t.debts.perPeriod}</span>
                      </span>
                      <span className="inline-flex items-center rounded-md glass-soft px-1.5 py-0.5">
                        {schedulePreview.built.periods} {t.debts.periodsLabel}
                      </span>
                    </span>
                  </div>
                  {schedulePreview.built.totalInterest > 0 && (
                    <span className="text-[10px] font-mono text-foreground-secondary">
                      {t.debts.totalInterestLabel}:{" "}
                      <MoneyValue amount={schedulePreview.built.totalInterest} currency={currency} />
                    </span>
                  )}
                  <ul className="flex flex-col gap-1 text-[11px] font-mono">
                    {schedulePreview.built.rows.slice(0, 3).map((r) => (
                      <li key={r.sequence} className="flex items-center justify-between gap-2 min-w-0">
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span className="font-sans font-bold text-foreground-secondary shrink-0">#{r.sequence}</span>
                          <span className="text-foreground-secondary font-mono truncate">{formatDate(r.due_date!, "dd MMM yyyy")}</span>
                        </span>
                        <MoneyValue amount={r.total_amount} currency={currency} className="font-bold shrink-0" />
                      </li>
                    ))}
                    {schedulePreview.built.rows.length > 4 && (
                      <li className="flex justify-center py-0.5" aria-hidden="true"><span className="h-1 w-8 rounded-full bg-secondary" /></li>
                    )}
                    {schedulePreview.built.rows.length > 3 && (
                        <li className="flex items-center justify-between gap-2 min-w-0">
                          <span className="flex items-center gap-1.5 min-w-0">
                            <span className="font-sans font-bold text-foreground-secondary shrink-0">
                              #{schedulePreview.built.rows[schedulePreview.built.rows.length - 1].sequence}
                            </span>
                            <span className="text-foreground-secondary font-mono truncate">
                              {formatDate(schedulePreview.built.rows[schedulePreview.built.rows.length - 1].due_date!, "dd MMM yyyy")}
                            </span>
                          </span>
                          <MoneyValue amount={schedulePreview.built.rows[schedulePreview.built.rows.length - 1].total_amount} currency={currency} className="font-bold shrink-0" />
                        </li>
                      )}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Linked Account Selection & Sync Option */}
      {!isEditing && accounts && accounts.length > 0 && (
        <div className="flex flex-col gap-2.5 p-3.5 rounded-xl glass-soft">
          <label className="flex items-start gap-2.5 cursor-pointer">
            <span className="relative mt-0.5 inline-flex h-4 w-4 shrink-0">
              <input
                type="checkbox"
                checked={recordTransaction}
                onChange={(e) => setRecordTransaction(e.target.checked)}
                className="peer sr-only"
              />
              <span
                aria-hidden="true"
                className={cn(
                  "flex h-4 w-4 items-center justify-center rounded-[5px] border transition-colors",
                  "border-border-strong bg-surface text-transparent",
                  "peer-focus-visible:outline-none peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-1",
                  "peer-checked:celestial-primary-chip"
                )}
              >
                <Check className="h-3 w-3" strokeWidth={3} />
              </span>
            </span>
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-xs font-bold text-foreground">
                {t.debts.recordDisbursementCheck}
              </span>
              <span onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}>
                <FieldInfo
                  text={
                    recordTransaction
                      ? type === "receivable"
                        ? t.debts.disbursementDeductDesc
                        : t.debts.disbursementCreditDesc
                      : t.debts.skipDisbursementDesc
                  }
                />
              </span>
            </div>
          </label>

          {recordTransaction && (
            <div className="flex flex-col gap-1.5 pt-2 border-t border-border">
              <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                {type === "receivable"
                  ? t.debts.disbursementAccountSourceLabel
                  : t.debts.disbursementAccountReceivingLabel}{" "}
                ({currency})
              </label>
              {matchingAccounts.length > 0 ? (
                <Select value={accountId} onValueChange={setAccountId}>
                  <SelectTrigger className="w-full min-w-0 text-xs">
                    <SelectValue placeholder={t.quickAdd.selectAccount}>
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
                          t.quickAdd.selectAccount
                        );
                      })()}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {matchingAccounts.map((acc) => (
                      <SelectItem
                        key={acc.id}
                        value={acc.id}
                        className="text-xs"
                      >
                        <div className="flex items-center justify-between gap-3 w-full">
                          <span className="truncate">{acc.name}</span>
                          <MoneyValue
                            amount={acc.current_balance}
                            currency={acc.currency}
                            className="text-[10px] font-bold text-foreground-secondary shrink-0"
                          />
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <div className="p-2.5 rounded-lg celestial-warning-chip border text-[11px]">
                  {t.debts.noMatchingAccountShort}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Due Date Picker (single-due & edit modes; installments use firstDue above) */}
      {!(!isEditing && scheduleMode === "installments") && (
        isMultiInstallmentEdit ? (
          <p className="rounded-xl glass-soft px-3.5 py-2.5 text-[11px] text-foreground-secondary">
            {t.debts.editDueDateInstallmentsHint}
          </p>
        ) : (
          <div className="flex flex-col gap-1.5">
            <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.debts.dueDateLabel}
            </label>
            <DatePicker
              value={dueDate}
              onChange={setDueDate}
              placeholder={t.debts.dueDatePlaceholder}
            />
          </div>
        )
      )}


      <div className="flex items-center gap-2 pt-2">
        {isEditing && (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={isDeleting || isLoading}
              onClick={() => {
                setDeleteTransactions(false);
                setShowDeleteConfirm(true);
              }}
              className="px-3 whitespace-nowrap"
              title={t.debts.deleteKeepConfirmMsg}
            >
              {t.debts.deleteKeepTransactions}
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={isDeleting || isLoading}
              onClick={() => {
                setDeleteTransactions(true);
                setShowDeleteConfirm(true);
              }}
              className="px-3 whitespace-nowrap"
              title={t.debts.deleteRollbackConfirmMsg}
            >
              {t.debts.deleteAndRollback}
            </Button>
          </>
        )}
        <Button type="submit" isLoading={isLoading} className="flex-1">
          {isEditing ? t.debts.saveRecord : t.debts.createRecord}
        </Button>
      </div>

      {isEditing && (
        <ConfirmDialog
          isOpen={showDeleteConfirm}
          onClose={() => setShowDeleteConfirm(false)}
          onConfirm={handleDelete}
          isLoading={isDeleting}
          title={t.debts.deleteConfirmTitle}
          message={
            deleteTransactions
              ? t.debts.deleteRollbackConfirmMsg
              : t.debts.deleteKeepConfirmMsg
          }
        />
      )}
    </form>
  );
}
