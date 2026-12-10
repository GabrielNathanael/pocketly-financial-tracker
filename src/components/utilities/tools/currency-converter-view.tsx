"use client";

import { useMemo, useState } from "react";
import { parseISO } from "date-fns";
import { ArrowLeftRight, Check, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { fetchAndSaveForexRates } from "@/actions/exchange-rate";
import { Button } from "@/components/ui/button";
import {
  CurrencySelect,
  FieldLabel,
  MetricTile,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n/language-context";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { formatNaturalForexRate, roundMoney } from "@/lib/utils/currency";
import { formatDateTime } from "@/lib/utils/date";

const CURRENCY_OPTIONS = ["IDR", "USD", "SGD"];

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
  const [from, setFrom] = useState("USD");
  const [to, setTo] = useState("IDR");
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

  const rateText =
    crossRate !== null && Number.isFinite(crossRate)
      ? formatNaturalForexRate(from, to, crossRate).formattedText
      : "-";

  const asOfLabel = useMemo(() => {
    if (!asOf) return null;
    const parsed = parseISO(asOf);
    if (Number.isNaN(parsed.getTime())) return null;
    // formatDateTime: EN uses 12h AM/PM (`h:mm a`), ID uses 24h (`HH:mm`).
    const formatted = formatDateTime(parsed, language);
    return t.utilities.currencyConverterAsOf.replace("{date}", formatted).trim();
  }, [asOf, language, t]);

  const swap = () => {
    setFrom(to);
    setTo(from);
  };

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
        <div className="flex flex-col gap-1.5 min-w-0">
          <FieldLabel>{t.utilities.toolAmountLabel}</FieldLabel>
          <Input
            type="number"
            step="any"
            placeholder="0"
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            currency={from}
            aria-label={t.utilities.toolAmountLabel}
            className="font-mono font-bold tnum"
          />
        </div>

        <div className="flex items-end gap-2">
          <CurrencySelect
            label={t.utilities.currencyConverterFrom}
            value={from}
            onChange={setFrom}
            options={CURRENCY_OPTIONS}
            className="flex-1"
          />
          <button
            type="button"
            onClick={swap}
            aria-label={t.utilities.currencyConverterSwap}
            title={t.utilities.currencyConverterSwap}
            className="w-10 h-10 shrink-0 rounded-full glass text-foreground inline-flex items-center justify-center cursor-pointer hover:glass-strong transition-colors"
          >
            <ArrowLeftRight className="w-4 h-4" />
          </button>
          <CurrencySelect
            label={t.utilities.currencyConverterTo}
            value={to}
            onChange={setTo}
            options={CURRENCY_OPTIONS}
            className="flex-1"
          />
        </div>
      </ToolSection>

      <ToolSection title={t.utilities.toolResultLabel}>
        {missing ? (
          <p className="text-xs font-semibold text-foreground-secondary">
            {t.utilities.currencyConverterMissing}
          </p>
        ) : null}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <MetricTile
            label={t.utilities.toolResultLabel}
            value={hasAmount && rounded !== null ? formatMoney(rounded, to) : "-"}
          />
          <MetricTile
            label={t.utilities.currencyConverterRateUsed}
            value={rateText}
            sublabel={asOfLabel ?? undefined}
          />
        </div>
      </ToolSection>
    </ToolShell>
  );
}
