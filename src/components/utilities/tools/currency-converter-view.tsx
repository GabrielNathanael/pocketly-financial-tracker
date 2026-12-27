"use client";

import { useMemo, useState, useSyncExternalStore } from "react";

function subscribeMinute(callback: () => void) {
  const id = window.setInterval(callback, 60_000);
  return () => window.clearInterval(id);
}
function getMinuteSnapshot() {
  return Math.floor(Date.now() / 60_000);
}
function getServerMinuteSnapshot() {
  return 0;
}
import { parseISO } from "date-fns";
import { ArrowLeftRight, Check, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { fetchAndSaveForexRates } from "@/actions/exchange-rate";
import { Button } from "@/components/ui/button";
import { Mascot } from "@/components/ui/mascot";
import {
  CurrencySelect,
  FieldLabel,
  InfoPopover,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { Input } from "@/components/ui/input";
import { usePersistentState } from "../use-persistent-state";
import { getCurrencyPickerOptions, isValidCurrencyCodeFormat } from "@/lib/constants/currencies";
import { useLanguage } from "@/lib/i18n/language-context";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { formatNaturalForexRate, roundMoney } from "@/lib/utils/currency";
import { formatDateTime } from "@/lib/utils/date";

/** USD-base rate for a currency code, or null when missing/invalid. USD defaults to 1. */
function resolveRate(rates: Record<string, number>, code: string): number | null {
  const raw = code === "USD" ? (rates.USD ?? 1) : rates[code];
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : null;
}

export function CurrencyConverterView({
  rates: initialRates,
  asOf: initialAsOf,
}: {
  rates: Record<string, number>;
  asOf: string | null;
}) {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const [rates, setRates] = useState(initialRates);
  const [asOf, setAsOf] = useState(initialAsOf);
  const [amountInput, setAmountInput] = useState("");
  const [pair, setPair] = usePersistentState<{ from: string; to: string }>(
    "currency-converter-pair",
    { from: "USD", to: "IDR" },
  );
  const allowed = new Set(getCurrencyPickerOptions().map((c) => c.code));
  const from =
    typeof pair?.from === "string" && isValidCurrencyCodeFormat(pair.from) && (allowed.has(pair.from) || pair.from.length === 3)
      ? pair.from
      : "USD";
  const to =
    typeof pair?.to === "string" && isValidCurrencyCodeFormat(pair.to) && (allowed.has(pair.to) || pair.to.length === 3)
      ? pair.to
      : "IDR";
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncSuccess, setSyncSuccess] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState<number | null>(null);

  // Same refresh flow as Settings: fetchAndSaveForexRates (60s server
  // throttle) with a 30s client-side guard and success/error toasts.
  const handleSyncRate = async () => {
    if (lastSyncTime && Date.now() - lastSyncTime < 30000) {
      toast.success(t.settings.ratesUpToDate);
      return;
    }

    setIsSyncing(true);
    setSyncSuccess(false);
    try {
      const meta = await fetchAndSaveForexRates();
      setRates(meta.rates);
      setAsOf(meta.asOf ?? meta.fetchedAt);
      setLastSyncTime(Date.now());
      setSyncSuccess(true);
      toast.success(t.settings.ratesUpdated);
      setTimeout(() => setSyncSuccess(false), 3000);
    } catch {
      toast.error(t.settings.ratesFailed);
    } finally {
      setIsSyncing(false);
    }
  };

  const amount = parseNumberInput(amountInput);
  const hasAmount = amountInput.trim() !== "";

  const { converted, crossRate, missing } = useMemo(() => {
    if (from === to) {
      return { converted: amount, crossRate: 1 as number | null, missing: false };
    }
    const fromRate = resolveRate(rates, from);
    const toRate = resolveRate(rates, to);
    if (fromRate === null || toRate === null) {
      return { converted: null as number | null, crossRate: null as number | null, missing: true };
    }
    return {
      converted: (amount / fromRate) * toRate,
      crossRate: toRate / fromRate,
      missing: false,
    };
  }, [amount, from, to, rates]);

  const rounded =
    converted !== null && Number.isFinite(converted) ? roundMoney(converted, to) : null;

  const inverseRate =
    crossRate !== null && crossRate > 0 ? 1 / crossRate : null;

  const formatRateNumber = (value: number) =>
    new Intl.NumberFormat(language === "id" ? "id-ID" : "en-US", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 8,
    }).format(value);

  // formatNaturalForexRate flips to "1 stronger = N weaker" when the direct
  // rate is < 1; reuse its text for whichever line is natural and format the
  // sub-unit direction explicitly so both lines stay direction-consistent
  // with the From/To form without duplicating the same line.
  const naturalRate =
    crossRate !== null && Number.isFinite(crossRate)
      ? formatNaturalForexRate(from, to, crossRate)
      : null;
  const isNaturalDirect =
    naturalRate !== null && naturalRate.baseCurrency === from;
  const rateText =
    !naturalRate || crossRate === null
      ? "-"
      : isNaturalDirect
        ? naturalRate.formattedText
        : `1 ${from} = ${formatRateNumber(crossRate)} ${to}`;
  const inverseText =
    !naturalRate || inverseRate === null
      ? "-"
      : !isNaturalDirect
        ? naturalRate.formattedText
        : `1 ${to} = ${formatRateNumber(inverseRate)} ${from}`;

  const asOfDate = useMemo(() => {
    if (!asOf) return null as Date | null;
    const parsed = parseISO(asOf);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }, [asOf]);
  const minuteNow = useSyncExternalStore(
    subscribeMinute,
    getMinuteSnapshot,
    getServerMinuteSnapshot,
  );
  const isStale = asOfDate
    ? minuteNow * 60_000 - asOfDate.getTime() > 24 * 60 * 60 * 1000
    : false;

  // formatDateTime: EN uses 12h AM/PM (`h:mm a`), ID uses 24h (`HH:mm`).
  const freshnessText = asOfDate
    ? t.utilities.rateUpdatedAt.replace(
        "{date}",
        formatDateTime(asOfDate, language),
      )
    : t.utilities.rateDateUnavailable;

  const handleFromChange = (next: string) => setPair({ from: next, to });
  const handleToChange = (next: string) => setPair({ from, to: next });

  const swap = () => setPair({ from: to, to: from });

  return (
    <ToolShell
      title={t.utilities.currencyConverterTitle}
      description={t.utilities.currencyConverterDesc}
      headerAction={
        <Button
          size="sm"
          variant="outline"
          onClick={handleSyncRate}
          disabled={isSyncing}
          aria-label={t.settings.syncLiveRate}
          title={syncSuccess ? t.settings.syncedSuccess : t.settings.syncLiveRate}
          className="h-9 w-9 p-0 shrink-0 flex items-center justify-center"
        >
          {isSyncing ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : syncSuccess ? (
            <Check className="w-4 h-4 text-success" />
          ) : (
            <RefreshCw className="w-4 h-4" />
          )}
        </Button>
      }
    >
      <ToolSection>
        <div className="flex flex-col min-[420px]:flex-row min-[420px]:items-end gap-2">
          <CurrencySelect
            label={t.utilities.currencyConverterFrom}
            info={t.utilities.currencyConverterFromInfo}
            value={from}
            onChange={handleFromChange}
            className="flex-1 min-w-0"
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={swap}
            aria-label={t.utilities.currencyConverterSwap}
            title={t.utilities.currencyConverterSwap}
            className="h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 self-center min-[420px]:self-auto rounded-full"
          >
            <ArrowLeftRight className="w-4 h-4 max-[419px]:rotate-90" />
          </Button>
          <CurrencySelect
            label={t.utilities.currencyConverterTo}
            info={t.utilities.currencyConverterToInfo}
            value={to}
            onChange={handleToChange}
            className="flex-1 min-w-0"
          />
        </div>

        <div className="flex flex-col gap-1.5 min-w-0">
          <FieldLabel info={t.utilities.currencyConverterAmountInfo}>
            {t.utilities.toolAmountLabel}
          </FieldLabel>
          <Input
            type="number"
            step="any"
            autoFocus
            placeholder="0"
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            currency={from}
            aria-label={t.utilities.toolAmountLabel}
            className="font-mono font-bold tnum"
          />
        </div>

        <div aria-hidden="true" className="border-t border-border" />

        <div className="w-full min-w-0">
          <p className="text-2xl sm:text-3xl font-extrabold break-words tracking-tight text-foreground">
            {missing
              ? "—"
              : hasAmount && rounded !== null
                ? formatMoney(rounded, to)
                : "-"}
          </p>
          {missing ? (
            <div className="mt-1 flex items-center gap-2 min-w-0">
              <Mascot mood="shrug" interactive={false} showTip={false} className="w-9 shrink-0" />
              <p className="min-w-0 flex-1 text-xs font-semibold text-foreground-secondary break-words">
                {t.utilities.currencyConverterMissing}
              </p>
            </div>
          ) : (
            <>
              <div className="mt-2">
                <FieldLabel info={t.utilities.currencyConverterRateInfo}>
                  {t.utilities.currencyConverterRateUsed}
                </FieldLabel>
              </div>
              <p className="mt-1 text-sm font-semibold text-foreground-secondary break-words">
                {rateText}
              </p>
              <p className="text-sm font-semibold text-foreground-secondary break-words">
                {inverseText}
              </p>
            </>
          )}
          <div className="mt-3 flex flex-col gap-2 min-[420px]:flex-row min-[420px]:items-center min-[420px]:justify-between min-[420px]:gap-3">
            <p
              className={
                isStale
                  ? "min-w-0 flex-1 text-[11px] font-semibold text-warning break-words"
                  : "min-w-0 flex-1 text-[11px] text-foreground-secondary break-words"
              }
            >
              {freshnessText}
              {isStale ? ` ${t.utilities.rateStale}` : ""}{" "}
              <InfoPopover
                text={t.utilities.currencyConverterFreshnessInfo}
              />
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={handleSyncRate}
              disabled={isSyncing}
              className="shrink-0"
            >
              {isSyncing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <RefreshCw className="w-4 h-4" />
              )}
              {t.utilities.refreshRates}
            </Button>
          </div>
        </div>
      </ToolSection>
    </ToolShell>
  );
}
