"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  useDraftState,
  clearFormDraft,
  hasFormDraft,
} from "@/lib/storage/form-draft";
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
import { Account, EnrichedTransfer } from "@/types/database";
import {
  createTransfer,
  getTransferById,
  updateTransfer,
} from "@/actions/transfers";
import {
  getLatestForexRates,
  getLatestForexRatesMeta,
  fetchAndSaveForexRates,
} from "@/actions/exchange-rate";
import { DEFAULT_CURRENCY } from "@/lib/constants/currencies";
import {
  getNaturalPairInfo,
  type ForexRatesMap,
} from "@/lib/utils/currency";
import { MoneyValue } from "@/components/ui/money-display";
import { useLanguage } from "@/lib/i18n/language-context";

import { ArrowRightLeft, ArrowUpDown, RefreshCw, RotateCcw, Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  useTimeZone,
  useTodayDateStringInTimeZone,
} from "@/lib/timezone/timezone-context";
import { instantToDateStringInTimeZone } from "@/lib/utils/date";
import { canGoNegative } from "@/lib/utils/balance-guard";
interface TransferModalProps {
  isOpen: boolean;
  onClose: () => void;
  accounts: Account[];
  defaultFromAccountId?: string;
  /** Preselect this account as the destination (e.g. paying a credit card bill). */
  defaultToAccountId?: string;
  /** Prefill the amount field, in the source account's currency. */
  defaultAmount?: number;
  /** Currency `defaultAmount` is expressed in (e.g. the card's currency for
   * bill payments). Converted to the source currency at open; blanked when
   * no usable rate exists instead of showing a wrong-currency number. */
  defaultAmountCurrency?: string;
  /** Rates already fetched by the parent page — avoids a refetch on every open. */
  initialRates?: ForexRatesMap | null;
  initialRatesAsOf?: string | null;
  onSuccess?: () => void;
  /** When set, the sheet edits that transfer instead of creating a new one. */
  editTransferId?: string | null;
  /** Already-loaded transfer to edit (skips the fetch/loading state). */
  editTransfer?: EnrichedTransfer | null;
}

export function TransferModal({
  isOpen,
  onClose,
  accounts,
  defaultFromAccountId,
  defaultToAccountId,
  defaultAmount,
  defaultAmountCurrency,
  initialRates,
  initialRatesAsOf,
  onSuccess,
  editTransferId,
  editTransfer,
}: TransferModalProps) {
  const { t } = useLanguage();
  const isEdit = Boolean(editTransferId || editTransfer);
  // Paying a card is still a transfer, but the sheet reads better as a bill
  // payment when the destination prefill is a credit card.
  const destinationAccount = defaultToAccountId
    ? accounts.find((a) => a.id === defaultToAccountId)
    : undefined;
  const title = isEdit
    ? t.transfer.editTitle
    : destinationAccount?.type === "credit_card"
      ? t.accounts.creditCard.paymentTitle
      : t.transfer.modalTitle;

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      className="max-w-md"
    >
      {editTransfer ? (
        <TransferForm
          key={editTransfer.id}
          accounts={accounts}
          initialRates={initialRates}
          initialRatesAsOf={initialRatesAsOf}
          onClose={onClose}
          onSuccess={onSuccess}
          editTransfer={editTransfer}
        />
      ) : isEdit ? (
        <EditTransferLoader
          id={editTransferId as string}
          accounts={accounts}
          initialRates={initialRates}
          initialRatesAsOf={initialRatesAsOf}
          onClose={onClose}
          onSuccess={onSuccess}
        />
      ) : (
        <TransferForm
          key={defaultToAccountId ?? "new-transfer"}
          accounts={accounts}
          defaultFromAccountId={defaultFromAccountId}
          defaultToAccountId={defaultToAccountId}
          defaultAmount={defaultAmount}
          defaultAmountCurrency={defaultAmountCurrency}
          initialRates={initialRates}
          initialRatesAsOf={initialRatesAsOf}
          onClose={onClose}
          onSuccess={onSuccess}
        />
      )}
    </BottomSheet>
  );
}

interface TransferFormProps {
  accounts: Account[];
  defaultFromAccountId?: string;
  defaultToAccountId?: string;
  defaultAmount?: number;
  defaultAmountCurrency?: string;
  initialRates?: ForexRatesMap | null;
  initialRatesAsOf?: string | null;
  onClose: () => void;
  onSuccess?: () => void;
  editTransfer?: EnrichedTransfer;
}

/** Loads the transfer being edited, then mounts the form with its values. */
function EditTransferLoader({
  id,
  accounts,
  initialRates,
  initialRatesAsOf,
  onClose,
  onSuccess,
}: { id: string } & Omit<
  TransferFormProps,
  "editTransfer" | "defaultFromAccountId"
>) {
  const { t } = useLanguage();
  const [transfer, setTransfer] = useState<EnrichedTransfer | null>(null);
  const [isLoadingTransfer, setIsLoadingTransfer] = useState(true);

  useEffect(() => {
    let active = true;
    getTransferById(id)
      .then((row) => {
        if (active) setTransfer(row);
      })
      .finally(() => {
        if (active) setIsLoadingTransfer(false);
      });
    return () => {
      active = false;
    };
  }, [id]);

  if (isLoadingTransfer) {
    return (
      <div className="flex items-center justify-center py-10 text-foreground-secondary">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  }

  if (!transfer) {
    return (
      <p className="py-6 text-center text-sm text-foreground-secondary">
        {t.transfer.editNotFound}
      </p>
    );
  }

  return (
    <TransferForm
      key={transfer.id}
      accounts={accounts}
      initialRates={initialRates}
      initialRatesAsOf={initialRatesAsOf}
      onClose={onClose}
      onSuccess={onSuccess}
      editTransfer={transfer}
    />
  );
}

function TransferForm({
  accounts,
  defaultFromAccountId,
  defaultToAccountId,
  defaultAmount,
  defaultAmountCurrency,
  initialRates,
  initialRatesAsOf,
  onClose,
  onSuccess,
  editTransfer,
}: TransferFormProps) {
  const { t } = useLanguage();
  const timeZone = useTimeZone();
  const todayStr = useTodayDateStringInTimeZone();
  // A separate draft key per edited transfer so an in-progress "new transfer"
  // draft is never clobbered by opening an edit sheet (and vice versa). A
  // prefilled bill payment gets its own per-card key too, so an unrelated
  // transfer draft cannot override the prefilled destination/amount.
  const formKey = editTransfer
    ? `transfer-edit-${editTransfer.id}`
    : defaultToAccountId
      ? `transfer-pay-${defaultToAccountId}`
      : "transfer";
  const editAmount = editTransfer ? Number(editTransfer.amount) || 0 : 0;
  const editNet = editTransfer ? Number(editTransfer.net_amount) || 0 : 0;
  const editIsCross = editTransfer
    ? editTransfer.from_currency !== editTransfer.to_currency
    : false;
  const defaultToAccount = defaultToAccountId
    ? accounts.find((a) => a.id === defaultToAccountId)
    : undefined;
  // When a destination is prefilled (bill payment), suggest a source: prefer
  // the primary account with the same currency, and never the destination.
  const suggestedFrom = (() => {
    if (!defaultToAccountId) return undefined;
    // Credit cards are liabilities (pay INTO them), never a transfer source.
    const candidates = accounts.filter(
      (a) => a.id !== defaultToAccountId && a.type !== "credit_card",
    );
    const sameCurrency = defaultToAccount
      ? candidates.filter((a) => a.currency === defaultToAccount.currency)
      : [];
    return (
      sameCurrency.find((a) => a.is_default)?.id ||
      sameCurrency[0]?.id ||
      candidates.find((a) => a.is_default)?.id ||
      candidates[0]?.id
    );
  })();
  const initialFrom =
    editTransfer?.from_account_id ||
    (defaultFromAccountId &&
    accounts.find((a) => a.id === defaultFromAccountId)?.type !== "credit_card"
      ? defaultFromAccountId
      : undefined) ||
    suggestedFrom ||
    accounts.find((a) => a.is_default && a.type !== "credit_card")?.id ||
    accounts.find((a) => a.type !== "credit_card")?.id ||
    "";
  const initialTo =
    editTransfer?.to_account_id ||
    (defaultToAccountId && defaultToAccountId !== initialFrom
      ? defaultToAccountId
      : accounts.find((a) => a.id !== initialFrom)?.id) ||
    "";
  const [fromAccountId, setFromAccountId] = useDraftState<string>(
    formKey,
    "fromAccountId",
    initialFrom,
  );
  const [toAccountId, setToAccountId] = useDraftState<string>(
    formKey,
    "toAccountId",
    initialTo,
  );
  // Prefilled amounts may arrive in another currency (card outstanding).
  // Convert into the initial source currency with the rates at hand; if no
  // usable rate exists, leave the field blank rather than prefill a number
  // that would silently change meaning.
  const prefilledAmount = (() => {
    if (editTransfer) return String(editAmount);
    if (!defaultAmount || defaultAmount <= 0) return "";
    const source = accounts.find((a) => a.id === initialFrom);
    if (
      defaultAmountCurrency &&
      source &&
      defaultAmountCurrency !== source.currency
    ) {
      const info = getNaturalPairInfo(
        defaultAmountCurrency,
        source.currency,
        initialRates ?? { USD: 1 },
      );
      if (!(info.defaultRate > 0)) return "";
      const converted = info.calculateReceived(defaultAmount, info.defaultRate);
      return converted > 0 ? String(converted) : "";
    }
    return String(defaultAmount);
  })();
  const [amount, setAmount] = useDraftState<string>(formKey, "amount", prefilledAmount);
  const [transferFee, setTransferFee] = useDraftState<string>(
    formKey,
    "transferFee",
    editTransfer && Number(editTransfer.fee_amount) > 0
      ? String(Number(editTransfer.fee_amount))
      : "",
  );
  const [receivedAmount, setReceivedAmount] = useDraftState<string>(
    formKey,
    "receivedAmount",
    editTransfer ? String(editIsCross ? editNet : editAmount) : "",
  );
  const [naturalRate, setNaturalRate] = useDraftState<string>(
    formKey,
    "naturalRate",
    (() => {
      if (!editTransfer || !editIsCross || editAmount <= 0) return "1";
      // The field expects the NATURAL pair rate (1 stronger = N weaker),
      // not the stored from->to multiplier. Derive it the same way the
      // create flow does, with pair-aware precision.
      const info = getNaturalPairInfo(
        editTransfer.from_currency,
        editTransfer.to_currency,
        initialRates ?? { USD: 1 },
      );
      const nat = info.calculateNaturalRate(editAmount, editNet);
      if (!(nat > 0)) return (editNet / editAmount).toFixed(2);
      if (nat >= 100) return nat.toFixed(2);
      if (nat >= 1) return nat.toFixed(4);
      return nat.toFixed(6);
    })(),
  );
  const [description, setDescription] = useDraftState<string>(
    formKey,
    "description",
    editTransfer?.description ??
      (defaultToAccount?.type === "credit_card"
        ? t.accounts.creditCard.paymentDescription.replace(
            "{name}",
            defaultToAccount.name,
          )
        : ""),
  );
  const [transferDate, setTransferDate] = useDraftState<string>(
    formKey,
    "transferDate",
    editTransfer
      ? instantToDateStringInTimeZone(editTransfer.transfer_date, timeZone)
      : todayStr,
  );
  const [rates, setRates] = useState<ForexRatesMap>(initialRates ?? { USD: 1 });
  const [rateMeta, setRateMeta] = useState<{ asOf: string | null; source: string | null }>({
    asOf: initialRatesAsOf ?? null,
    source: null,
  });
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isFetchingRates, setIsFetchingRates] = useState<boolean>(!initialRates);
  const [error, setError] = useState<string | null>(null);

  const fromAccount =
    accounts.find((a) => a.id === fromAccountId) || accounts[0];
  const toAccount = accounts.find((a) => a.id === toAccountId);
  // Never offer the source account as a destination
  const destinationAccounts = accounts.filter((a) => a.id !== fromAccountId);
  // Credit cards are pay-into liabilities, not sources (kept visible only
  // when editing a legacy transfer whose source already was a card).
  const sourceAccounts = accounts.filter(
    (a) => a.type !== "credit_card" || a.id === fromAccountId,
  );
  const isCrossCurrency =
    fromAccount && toAccount && fromAccount.currency !== toAccount.currency;

  const pairInfo = getNaturalPairInfo(
    fromAccount?.currency || DEFAULT_CURRENCY,
    toAccount?.currency || DEFAULT_CURRENCY,
    rates,
  );

  const recalculateAmounts = useCallback(
    (
      fromId: string,
      toId: string,
      sentVal: string,
      curRates: ForexRatesMap,
      customNatRate?: string,
    ) => {
      const fromA = accounts.find((a) => a.id === fromId);
      const toA = accounts.find((a) => a.id === toId);
      if (fromA && toA && fromA.currency !== toA.currency) {
        const info = getNaturalPairInfo(fromA.currency, toA.currency, curRates);
        const rateToUse =
          customNatRate !== undefined
            ? parseFloat(customNatRate) || info.defaultRate
            : info.defaultRate;
        const numericAmount = parseFloat(sentVal);
        if (!isNaN(numericAmount) && numericAmount > 0) {
          const converted = info.calculateReceived(numericAmount, rateToUse);
          setReceivedAmount(converted.toFixed(2));
        } else {
          setReceivedAmount("");
        }
        if (customNatRate === undefined) {
          setNaturalRate(rateToUse.toFixed(2));
        }
      } else {
        setReceivedAmount(sentVal);
        setNaturalRate("1");
      }
    },
    [accounts, setNaturalRate, setReceivedAmount],
  );

  // Snapshot before the debounced draft saves create keys for untouched fields,
  // so the initial rate sync never overwrites a restored received amount / rate.
  const hasRestoredRateDraft =
    Boolean(editTransfer) ||
    hasFormDraft(formKey, "receivedAmount") ||
    hasFormDraft(formKey, "naturalRate");

  // Fetch forex rates once on mount — unless the parent already provided
  // fresh rates (fetched for the page render), in which case an open no
  // longer costs a server round-trip. Stale (>24h, matching the daily
  // rate source cadence) or absent rates still fetch here.
  useEffect(() => {
    const asOfMs = initialRatesAsOf ? Date.parse(initialRatesAsOf) : NaN;
    const hasFreshInitialRates =
      Boolean(initialRates) &&
      Number.isFinite(asOfMs) &&
      Date.now() - asOfMs < 24 * 60 * 60 * 1000;
    if (hasFreshInitialRates) {
      if (!hasRestoredRateDraft) {
        recalculateAmounts(fromAccountId, toAccountId, amount, initialRates as ForexRatesMap);
      }
      // isFetchingRates already initialized false when initialRates exist.
      return;
    }
    let isMounted = true;
    getLatestForexRatesMeta()
      .then((meta) => {
        if (!isMounted) return;
        setRates(meta.rates);
        setRateMeta({ asOf: meta.asOf ?? meta.fetchedAt ?? null, source: meta.source ?? null });
        if (!hasRestoredRateDraft) {
          recalculateAmounts(fromAccountId, toAccountId, amount, meta.rates);
        }
      })
      .catch(async () => {
        if (!isMounted) return;
        const live = await getLatestForexRates().catch(() => ({ USD: 1 } as ForexRatesMap));
        if (!isMounted) return;
        setRates(live);
        if (!hasRestoredRateDraft) {
          recalculateAmounts(fromAccountId, toAccountId, amount, live);
        }
      })
      .finally(() => {
        if (isMounted) setIsFetchingRates(false);
      });
    return () => {
      isMounted = false;
    };
    // Hanya saat mount: fetch ulang tiap ngetik nominal akan menimpa kurs manual
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleFromChange = (id: string) => {
    setFromAccountId(id);
    // If the new source was the destination, swap the destination to the
    // previous source so the two selects can never hold the same account.
    let nextTo = toAccountId;
    if (id === toAccountId || !toAccountId) {
      nextTo = accounts.find((a) => a.id !== id)?.id || "";
      setToAccountId(nextTo);
    }
    recalculateAmounts(id, nextTo, amount, rates);
  };

  const handleToChange = (id: string) => {
    if (id === fromAccountId) return;
    setToAccountId(id);
    recalculateAmounts(fromAccountId, id, amount, rates);
  };

  const handleSwap = () => {
    if (!fromAccountId || !toAccountId) return;
    // Swapping would turn a bill-payment destination (credit card) into a
    // source — cards are never transfer sources.
    if (accounts.find((a) => a.id === toAccountId)?.type === "credit_card") return;
    const oldFrom = fromAccountId;
    const oldTo = toAccountId;
    const newFrom = oldTo;
    const allowedTos = accounts.filter((a) => a.id !== newFrom);
    const newTo = allowedTos.some((a) => a.id === oldFrom) ? oldFrom : (allowedTos[0]?.id || "");
    setFromAccountId(newFrom);
    setToAccountId(newTo);
    recalculateAmounts(newFrom, newTo, amount, rates);
  };

  const handleAmountChange = (val: string) => {
    setAmount(val);
    const sent = parseFloat(val);
    const nat = parseFloat(naturalRate) || pairInfo.defaultRate;
    if (!isNaN(sent) && sent > 0) {
      const recv = pairInfo.calculateReceived(sent, nat);
      setReceivedAmount(recv.toFixed(2));
    } else {
      setReceivedAmount("");
    }
  };

  const handleReceivedAmountChange = (val: string) => {
    setReceivedAmount(val);
    const sent = parseFloat(amount);
    const recv = parseFloat(val);
    if (!isNaN(sent) && sent > 0 && !isNaN(recv) && recv > 0) {
      const nat = pairInfo.calculateNaturalRate(sent, recv);
      if (nat > 0) {
        setNaturalRate(nat.toFixed(2));
      }
    }
  };

  const handleNaturalRateChange = (val: string) => {
    setNaturalRate(val);
    const sent = parseFloat(amount);
    const nat = parseFloat(val);
    if (!isNaN(sent) && sent > 0 && !isNaN(nat) && nat > 0) {
      const recv = pairInfo.calculateReceived(sent, nat);
      setReceivedAmount(recv.toFixed(2));
    }
  };

  // Manual override (rate field or received amount edited by hand) vs the
  // stored-rate default for this pair. Reset is purely local: it re-derives
  // from the rates already loaded in state, no API fetch — Sync Rate stays
  // the only path that pulls fresh rates from the provider.
  const parsedNaturalRate = parseFloat(naturalRate);
  const isRateOverridden =
    isCrossCurrency &&
    pairInfo.defaultRate > 0 &&
    (!Number.isFinite(parsedNaturalRate) ||
      Math.abs(parsedNaturalRate - Number(pairInfo.defaultRate.toFixed(2))) > 1e-9);

  const handleResetRateToStored = () => {
    if (!(pairInfo.defaultRate > 0)) return;
    recalculateAmounts(fromAccountId, toAccountId, amount, rates);
  };

  const [lastSyncTime, setLastSyncTime] = useState<number | null>(() => {
    const asOfMs = initialRatesAsOf ? Date.parse(initialRatesAsOf) : NaN;
    return Number.isFinite(asOfMs) ? asOfMs : null;
  });

  const handleManualRateRefresh = async () => {
    if (lastSyncTime && Date.now() - lastSyncTime < 30000) {
      toast.success(t.transfer.ratesUpToDate);
      return;
    }

    setIsFetchingRates(true);
    try {
      // fetchAndSaveForexRates now returns the full meta (rates + asOf +
      // source) in one call, so no second meta read is needed here.
      const meta = await fetchAndSaveForexRates();
      setRates(meta.rates);
      setLastSyncTime(Date.now());
      setRateMeta({ asOf: meta.asOf ?? meta.fetchedAt ?? null, source: meta.source ?? "open.er-api" });
      recalculateAmounts(fromAccountId, toAccountId, amount, meta.rates);
      toast.success(t.transfer.ratesUpdated);
    } catch {
      toast.error(t.transfer.ratesFetchFailed);
    } finally {
      setIsFetchingRates(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (fromAccountId === toAccountId) {
      const err =
        t.transfer.sameAccountError ||
        "Akun sumber dan tujuan tidak boleh sama";
      setError(err);
      toast.error(err);
      return;
    }

    const numAmount = parseFloat(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      setError(t.transfer.amountLabel + " > 0");
      return;
    }

    const numFee = parseFloat(transferFee) || 0;
    const totalRequired = numAmount + numFee;

    // On edit the current balance already includes the old transfer; the
    // action's projected guard (old reversal + new application) is the
    // correct check there, so don't block on the raw current balance.
    if (
      !editTransfer &&
      fromAccount &&
      !canGoNegative(fromAccount.type) &&
      Number(fromAccount.current_balance) < totalRequired
    ) {
      const err = t.transfer.insufficientBalance.replace(
        "{account}",
        fromAccount.name,
      );
      setError(err);
      toast.error(err);
      return;
    }

    let rawMultiplier = 1;
    let netReceived: number | undefined;
    if (isCrossCurrency) {
      const recv =
        parseFloat(receivedAmount) ||
        pairInfo.calculateReceived(
          numAmount,
          parseFloat(naturalRate) || pairInfo.defaultRate,
        );
      netReceived = recv;
      rawMultiplier = numAmount > 0 ? recv / numAmount : 1;
    }

    setIsLoading(true);

    try {
      const payload = {
        fromAccountId,
        toAccountId,
        amount: numAmount,
        receivedAmount: netReceived,
        transferFee: numFee,
        feeCurrency: fromAccount?.currency,
        exchangeRateUsed: rawMultiplier,
        exchangeRateAsOf: isCrossCurrency ? rateMeta.asOf : null,
        exchangeRateSource: isCrossCurrency ? rateMeta.source : null,
        description: description.trim() || null,
        transferDate,
        transferDateLocal: transferDate,
      };
      const res = editTransfer
        ? await updateTransfer(editTransfer.id, payload)
        : await createTransfer(payload);

      if (res.error) {
        setError(res.error);
        toast.error(t.transfer.transferFailed || "Gagal Transfer", {
          description: res.error,
        });
      } else {
        toast.success(
          editTransfer
            ? t.transfer.updateSuccess
            : isCrossCurrency
              ? t.transfer.forexSuccess
              : t.transfer.transferSaved,
        );
        window.dispatchEvent(new CustomEvent("pocky:react", { detail: { mood: "happy" } }));
        clearFormDraft(formKey);
        onSuccess?.();
        onClose();
      }
    } catch {
      const err = t.transfer.saveFailed;
      setError(err);
      toast.error(t.transfer.transferFailed || "Gagal Transfer", {
        description: err,
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      {error && (
        <div className="p-3 rounded-lg celestial-destructive-chip border text-xs">
          {error}
        </div>
      )}

      {/* Source Account */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.transfer.sourceLabel}
          </label>
          <button
            type="button"
            onClick={handleSwap}
            disabled={!fromAccountId || !toAccountId || accounts.length < 2}
            title="Tukar akun sumber dan tujuan"
            className="p-0.5 rounded text-foreground-secondary hover:text-foreground transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer leading-none"
            aria-label="Tukar akun sumber dan tujuan"
          >
            <ArrowUpDown className="w-3 h-3" />
          </button>
        </div>
        <Select value={fromAccountId} onValueChange={handleFromChange}>
          <SelectTrigger className="w-full text-xs">
            <SelectValue placeholder={t.transfer.sourceLabel} />
          </SelectTrigger>
          <SelectContent>
            {sourceAccounts.map((a) => (
              <SelectItem key={a.id} value={a.id} className="text-xs">
                <div className="flex flex-col items-start gap-0.5 w-full sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                  <span className="truncate max-w-full">
                    {a.name} ({a.currency})
                  </span>
                  <span className="text-[10px] font-mono text-foreground-secondary sm:shrink-0 font-bold truncate max-w-full">
                    (<MoneyValue amount={a.current_balance} currency={a.currency} truncate className="text-[10px] font-bold text-foreground-secondary" />)
                  </span>
                </div>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Destination Account */}
      <div className="flex flex-col gap-1.5">
        <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
          {t.transfer.destLabel}
        </label>
        <Select key={`to-${fromAccountId}`} value={toAccountId} onValueChange={handleToChange}>
          <SelectTrigger className="w-full text-xs">
            <SelectValue placeholder={t.transfer.destLabel} />
          </SelectTrigger>
          <SelectContent>
            {destinationAccounts.map((a) => (
              <SelectItem key={a.id} value={a.id} className="text-xs">
                <div className="flex flex-col items-start gap-0.5 w-full sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                  <span className="truncate max-w-full">
                    {a.name} ({a.currency})
                  </span>
                  <span className="text-[10px] font-mono text-foreground-secondary sm:shrink-0 font-bold truncate max-w-full">
                    (<MoneyValue amount={a.current_balance} currency={a.currency} truncate className="text-[10px] font-bold text-foreground-secondary" />)
                  </span>
                </div>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-2.5">
        <Input
          label={`${t.transfer.amountLabel} (${fromAccount?.currency || DEFAULT_CURRENCY})`}
          type="number"
          step="any"
          placeholder="0"
          value={amount}
          onChange={(e) => handleAmountChange(e.target.value)}
          currency={fromAccount?.currency || DEFAULT_CURRENCY}
          required
          autoFocus
          className="font-mono font-bold text-sm tnum"
        />

        <div className="flex flex-col gap-1">
          <Input
            label={`${t.transfer.adminFeeLabel} (${fromAccount?.currency || DEFAULT_CURRENCY})`}
            type="number"
            step="any"
            placeholder="0"
            value={transferFee}
            onChange={(e) => setTransferFee(e.target.value)}
            currency={fromAccount?.currency || DEFAULT_CURRENCY}
            className="font-mono text-sm tnum"
          />
          <span className="text-[10px] text-foreground-secondary px-0.5">
            Fee currency: {fromAccount?.currency || DEFAULT_CURRENCY} (same as source)
          </span>
        </div>
      </div>

      {parseFloat(transferFee) > 0 && parseFloat(amount) > 0 && (
        <div className="p-2.5 rounded-xl celestial-warning-chip border text-[11px] flex items-center justify-between">
          <span className="font-medium">
            {t.transfer.totalDeductedLabel || "Total Terpotong"}:
          </span>
          <MoneyValue
            amount={(parseFloat(amount) || 0) + (parseFloat(transferFee) || 0)}
            currency={fromAccount?.currency || DEFAULT_CURRENCY}
            className="font-black"
          />
        </div>
      )}

      {isCrossCurrency && (
        <div className="glass-soft p-3 rounded-xl flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.transfer.conversionTitle}
            </span>
            <button
              type="button"
              onClick={handleManualRateRefresh}
              disabled={isFetchingRates}
              className="inline-flex items-center gap-1 text-[11px] font-mono text-foreground hover:underline disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`w-3 h-3 ${isFetchingRates ? "animate-spin" : ""}`}
              />
              <span>
                {isFetchingRates ? t.transfer.updating : t.transfer.syncRates}
              </span>
            </button>
          </div>

          <div className="flex flex-col gap-2.5 pt-1 border-t border-border">
            <Input
              label={`${t.transfer.receivedAmountLabel || "Nominal Diterima"} (${toAccount?.currency})`}
              type="number"
              step="any"
              placeholder="0"
              value={receivedAmount}
              onChange={(e) => handleReceivedAmountChange(e.target.value)}
              currency={toAccount?.currency || DEFAULT_CURRENCY}
              required
              className="text-xs font-mono font-bold text-success"
            />

            <Input
              label={`${t.transfer.exchangeRateLabel} (1 ${pairInfo.baseCurrency} = ... ${pairInfo.quoteCurrency})`}
              type="number"
              step="any"
              placeholder={pairInfo.defaultRate.toString()}
              value={naturalRate}
              onChange={(e) => handleNaturalRateChange(e.target.value)}
              className="text-xs font-mono font-bold"
              rightIcon={
                <span className="text-[11px] font-mono font-bold text-foreground-secondary">
                  {pairInfo.quoteCurrency}
                </span>
              }
            />

            {isRateOverridden && (
              <div className="flex justify-end -mt-1">
                <button
                  type="button"
                  onClick={handleResetRateToStored}
                  className="inline-flex items-center gap-1 text-[11px] font-mono text-foreground hover:underline cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{t.transfer.resetRateLabel}</span>
                </button>
              </div>
            )}
            {(rateMeta.asOf || rateMeta.source) && (
              <div className="text-[10px] text-foreground-secondary flex flex-col items-start gap-0.5 px-0.5 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                <span className="truncate max-w-full">
                  {rateMeta.source ? `Source: ${rateMeta.source}` : "Rate snapshot"}
                </span>
                {rateMeta.asOf && (
                  <span className="font-mono sm:shrink-0">
                    {new Date(rateMeta.asOf).toLocaleString()}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
          {t.transfer.dateLabel}
        </label>
        <DatePicker value={transferDate} onChange={setTransferDate} />
      </div>

      {/* Description / Free-Text Note */}
      <div className="flex flex-col gap-1.5">
        <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
          {t.transfer.noteLabel}
        </label>
        <textarea
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={t.transfer.notePlaceholder}
          className="glass-soft w-full px-3 py-2 text-xs rounded-xl text-foreground placeholder:text-foreground-secondary focus:outline-none focus:ring-1 focus:ring-ring resize-y min-h-14 max-h-40 transition-colors"
        />
      </div>

      {error && <p className="text-xs font-semibold text-destructive">{error}</p>}

      <div className="flex items-center gap-2 pt-2">
        <Button
          type="button"
          variant="outline"
          onClick={onClose}
          className="flex-1"
        >
          {t.common.cancel}
        </Button>
        <Button
          type="submit"
          disabled={!toAccountId || isLoading}
          className="flex-1 font-bold"
        >
          {isLoading ? (
            <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
          ) : (
            <ArrowRightLeft className="w-3.5 h-3.5 mr-1" />
          )}
          {t.transfer.executeBtn}
        </Button>
      </div>
    </form>
  );
}
