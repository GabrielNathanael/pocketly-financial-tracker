"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Loader2, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Mascot } from "@/components/ui/mascot";
import {
  CurrencySelect,
  FieldLabel,
  InfoPopover,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import {
  getElectricityState,
  saveElectricityState,
} from "@/actions/utilities-electricity";
import { useLanguage } from "@/lib/i18n/language-context";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { roundMoney } from "@/lib/utils/currency";
import { getCurrencyPickerOptions } from "@/lib/constants/currencies";

interface ApplianceRow {
  id: string;
  name: string;
  watts: string;
  hours: string;
  days: string;
}

const DEFAULT_TARIFF = 1500;
const DEFAULT_CURRENCY = "IDR";

/**
 * Payload sent to saveElectricityState. Values are clamped to the server
 * schema limits (watts/hours/days/name length) so an out-of-range input
 * still autosaves instead of failing validation silently; the on-screen
 * math applies the same hours/days clamps so the shown cost matches the
 * saved values after reload.
 */
function buildSavePayload(
  tariffInput: string,
  currency: string,
  rows: ApplianceRow[],
) {
  return {
    tariffPerKwh: Math.min(
      1e9,
      Math.max(0, parseNumberInput(tariffInput)),
    ),
    currency:
      currency && currency.length === 3 ? currency : DEFAULT_CURRENCY,
    items: rows.map((row) => ({
      name: row.name.slice(0, 80),
      watts: Math.min(100000, Math.max(0, parseNumberInput(row.watts))),
      hoursPerDay: Math.min(24, Math.max(0, parseNumberInput(row.hours))),
      daysPerMonth: Math.min(31, Math.max(0, parseNumberInput(row.days))),
    })),
  };
}

function formatKwh(value: number): string {
  return `${value.toFixed(2)} kWh`;
}

export function ElectricityCostView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const nextIdRef = useRef(1);
  const loadedRef = useRef(false);
  const lastSavedJsonRef = useRef<string | null>(null);
  const saveSeqRef = useRef(0);
  const pendingScrollIdRef = useRef<string | null>(null);

  const [tariffInput, setTariffInput] = useState(String(DEFAULT_TARIFF));
  const [currency, setCurrency] = useState(DEFAULT_CURRENCY);
  const [appliances, setAppliances] = useState<ApplianceRow[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved">(
    "idle",
  );
  // Bumped when a save finishes after being superseded mid-flight, forcing
  // the autosave effect to re-evaluate (and persist) the latest state.
  const [saveNonce, setSaveNonce] = useState(0);

  // Formatting-only currency picker: allow the full ISO catalog, keeping a
  // stored value that is not in it.
  const currencyOptions = useMemo(() => {
    const codes = getCurrencyPickerOptions().map((option) => option.code);
    return codes.includes(currency) ? codes : [currency, ...codes];
  }, [currency]);

  // Load the persisted profile once. Any failure (e.g. migration 054 not
  // applied yet) degrades to defaults + empty list, and the defaults are
  // recorded as the last-saved snapshot so nothing autosaves (and nothing
  // can be overwritten) until the user actually edits something.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const state = await getElectricityState();
        if (cancelled) return;
        const nextCurrency =
          state.currency && state.currency.length === 3
            ? state.currency
            : DEFAULT_CURRENCY;
        const nextTariff = String(state.tariffPerKwh ?? DEFAULT_TARIFF);
        const rows: ApplianceRow[] = (state.items ?? []).map((item) => ({
          id: item.id,
          name: item.name ?? "",
          watts: String(item.watts ?? 0),
          hours: String(item.hoursPerDay ?? 0),
          days: String(item.daysPerMonth ?? 0),
        }));
        lastSavedJsonRef.current = JSON.stringify(
          buildSavePayload(nextTariff, nextCurrency, rows),
        );
        setCurrency(nextCurrency);
        setTariffInput(nextTariff);
        setAppliances(rows);
      } catch {
        if (cancelled) return;
        lastSavedJsonRef.current = JSON.stringify(
          buildSavePayload(String(DEFAULT_TARIFF), DEFAULT_CURRENCY, []),
        );
      } finally {
        if (!cancelled) {
          loadedRef.current = true;
          setIsLoaded(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Debounced autosave. Success stays silent (the inline indicator shows it);
  // a failure toasts once (deduped) and keeps the in-memory state, so the next
  // edit retries with the full payload.
  useEffect(() => {
    if (!loadedRef.current) return;
    const payload = buildSavePayload(tariffInput, currency, appliances);
    const json = JSON.stringify(payload);
    if (json === lastSavedJsonRef.current) {
      // Restored (e.g. via undo) to the last saved state while a save was
      // still pending — invalidate that flight and clear the stale
      // "saving" indicator. Its completion will bump saveNonce so the
      // latest state is persisted again if the DB now differs.
      saveSeqRef.current += 1;
      setSaveStatus((prev) => (prev === "saving" ? "saved" : prev));
      return;
    }
    const seq = ++saveSeqRef.current;
    setSaveStatus("saving");
    const timer = setTimeout(() => {
      void (async () => {
        let ok = false;
        try {
          const saved = await saveElectricityState(payload);
          ok = saved != null;
          if (ok) lastSavedJsonRef.current = json;
        } catch {
          ok = false;
        }
        if (seq !== saveSeqRef.current) {
          // Superseded while in flight (edited/undone since): re-run the
          // effect so the latest payload is compared and saved as needed.
          setSaveNonce((n) => n + 1);
          return;
        }
        if (!ok) {
          toast.error(t.utilities.electricityCostSaveFailed, {
            id: "electricity-autosave",
          });
        }
        setSaveStatus(ok ? "saved" : "idle");
      })();
    }, 800);
    return () => clearTimeout(timer);
  }, [
    tariffInput,
    currency,
    appliances,
    saveNonce,
    t.utilities.electricityCostSaveFailed,
  ]);

  // Scroll a freshly appended row into view once it has rendered.
  useEffect(() => {
    const targetId = pendingScrollIdRef.current;
    if (!targetId) return;
    pendingScrollIdRef.current = null;
    document
      .getElementById(`electricity-appliance-${targetId}`)
      ?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [appliances]);

  const presets = [
    {
      label: t.utilities.electricityCostPresetAc,
      watts: "1000",
      hours: "8",
      days: "30",
    },
    {
      label: t.utilities.electricityCostPresetFridge,
      watts: "150",
      hours: "24",
      days: "30",
    },
    {
      label: t.utilities.electricityCostPresetTv,
      watts: "100",
      hours: "3",
      days: "30",
    },
    {
      label: t.utilities.electricityCostPresetWasher,
      watts: "500",
      hours: "1",
      days: "20",
    },
    {
      label: t.utilities.electricityCostPresetRiceCooker,
      watts: "400",
      hours: "2",
      days: "30",
    },
    {
      label: t.utilities.electricityCostPresetLedLamp,
      watts: "10",
      hours: "8",
      days: "30",
    },
    {
      label: t.utilities.electricityCostPresetWaterPump,
      watts: "750",
      hours: "1",
      days: "20",
    },
  ];

  const updateAppliance = (id: string, patch: Partial<ApplianceRow>) => {
    setAppliances((prev) =>
      prev.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    );
  };

  const createRowId = () => {
    const id = `local-${nextIdRef.current}`;
    nextIdRef.current += 1;
    return id;
  };

  const addAppliance = (preset?: (typeof presets)[number]) => {
    const id = createRowId();
    pendingScrollIdRef.current = id;
    setAppliances((prev) => [
      ...prev,
      preset
        ? {
            id,
            name: preset.label,
            watts: preset.watts,
            hours: preset.hours,
            days: preset.days,
          }
        : { id, name: "", watts: "", hours: "", days: "30" },
    ]);
  };

  const removeAppliance = (id: string) => {
    const index = appliances.findIndex((row) => row.id === id);
    if (index < 0) return;
    const removed = appliances[index];
    setAppliances((prev) => prev.filter((row) => row.id !== id));
    toast(t.utilities.electricityCostRemoved, {
      duration: 5000,
      action: {
        label: t.utilities.electricityCostUndo,
        onClick: () => {
          setAppliances((prev) => {
            if (prev.some((row) => row.id === removed.id)) return prev;
            const next = [...prev];
            next.splice(Math.min(index, next.length), 0, removed);
            return next;
          });
        },
      },
    });
  };

  // rowsInOrder stays aligned with the `appliances` input order (index =
  // input position); rankedRows is a cost-sorted copy used ONLY for the
  // ranking display, never for rendering the form.
  const computed = useMemo(() => {
    const tariff = Math.max(0, parseNumberInput(tariffInput));
    const rowsInOrder = appliances.map((row, index) => {
      const watts = Math.max(0, parseNumberInput(row.watts));
      // Same clamps as buildSavePayload: the persisted row caps hours at 24
      // and days at 31, so the displayed cost must use the capped values.
      const hours = Math.min(24, Math.max(0, parseNumberInput(row.hours)));
      const days = Math.min(31, Math.max(0, parseNumberInput(row.days)));
      const kwh = (watts / 1000) * hours * days;
      const cost = roundMoney(kwh * tariff, currency);
      return { row, index, kwh, cost };
    });
    const totalKwh = rowsInOrder.reduce((sum, r) => sum + r.kwh, 0);
    const totalCost = roundMoney(
      rowsInOrder.reduce((sum, r) => sum + r.cost, 0),
      currency,
    );
    const rankedRows = [...rowsInOrder].sort((a, b) => b.cost - a.cost);
    const biggest = rankedRows[0] ?? null;
    const biggestShare =
      biggest && totalCost > 0 ? (biggest.cost / totalCost) * 100 : null;
    return { rowsInOrder, rankedRows, totalKwh, totalCost, biggest, biggestShare };
  }, [appliances, tariffInput, currency]);

  const money = (value: number) =>
    Number.isFinite(value) ? formatMoney(value, currency) : "-";

  const displayName = (name: string, index: number) =>
    name.trim() || `${t.utilities.electricityCostApplianceName} ${index + 1}`;

  const ranked = computed.rankedRows.filter((entry) => entry.cost > 0);
  const maxRankedCost = ranked[0]?.cost ?? 0;
  const isZeroTotal = computed.totalCost <= 0;

  return (
    <ToolShell
      title={t.utilities.electricityCostTitle}
      description={t.utilities.electricityCostDesc}
      headerAction={
        saveStatus === "idle" ? undefined : (
          <span
            aria-live="polite"
            className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-foreground-secondary shrink-0"
          >
            {saveStatus === "saving" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Check className="h-3.5 w-3.5" />
            )}
            {saveStatus === "saving"
              ? t.utilities.saving
              : t.utilities.saved}
          </span>
        )
      }
    >
      <ToolSection>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.toolInfoElectricityTariffPerKwh}>
              {t.utilities.electricityTariffLabel}
            </FieldLabel>
            <Input
              type="number"
              numberMode="decimal"
              step="any"
              placeholder="1500"
              value={tariffInput}
              onChange={(e) => setTariffInput(e.target.value)}
              currency={currency}
              aria-label={t.utilities.electricityTariffLabel}
              className="font-mono font-bold tnum min-w-0"
            />
          </div>
          <CurrencySelect
            className="min-w-0"
            label={t.utilities.toolCurrencyLabel}
            info={t.utilities.toolInfoElectricityCurrency}
            value={currency}
            onChange={setCurrency}
            options={currencyOptions}
          />
        </div>

        <div className="flex flex-col gap-3 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.electricityAppliancesSection}
          </h3>
        <div className="flex flex-col gap-2">
          <FieldLabel>{t.utilities.electricityCostAddPreset}</FieldLabel>
          <div className="flex flex-wrap gap-2">
            {presets.map((preset) => (
              <Button
                key={preset.label}
                type="button"
                variant="flat"
                size="sm"
                className="max-w-full"
                onClick={() => addAppliance(preset)}
              >
                <Plus className="w-3.5 h-3.5" />
                {preset.label}
              </Button>
            ))}
          </div>
        </div>

        {appliances.length > 0 ? (
          <div className="flex flex-col gap-3">
            {appliances.map((row, index) => {
              const entry = computed.rowsInOrder[index];
              const isComputable =
                row.watts.trim() !== "" &&
                row.hours.trim() !== "" &&
                row.days.trim() !== "";
              return (
                <div
                  key={row.id}
                  id={`electricity-appliance-${row.id}`}
                  className="glass-soft rounded-xl p-3.5 flex flex-col gap-3 min-w-0"
                >
                  <div className="flex items-end gap-2 min-w-0">
                    <div className="flex flex-1 flex-col gap-1.5 min-w-0">
                      <FieldLabel
                        info={t.utilities.toolInfoElectricityApplianceName}
                      >
                        {t.utilities.electricityCostApplianceName}
                      </FieldLabel>
                      <Input
                        id={`electricity-name-${row.id}`}
                        type="text"
                        placeholder={t.utilities.electricityCostApplianceName}
                        value={row.name}
                        onChange={(e) =>
                          updateAppliance(row.id, { name: e.target.value })
                        }
                        aria-label={t.utilities.electricityCostApplianceName}
                        className="font-semibold min-w-0"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => removeAppliance(row.id)}
                      aria-label={t.utilities.electricityCostRemoveAppliance}
                      title={t.utilities.electricityCostRemoveAppliance}
                      className="h-11 w-11 rounded-full glass text-foreground-secondary hover:text-foreground inline-flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div className="flex flex-col gap-1.5 min-w-0">
                      <div className="min-w-0 max-sm:[&>span]:text-[10px] max-sm:[&>span]:tracking-normal">
                        <FieldLabel info={t.utilities.toolInfoElectricityWatts}>
                          {t.utilities.electricityCostWatts}
                        </FieldLabel>
                      </div>
                      <Input
                        type="number"
                        numberMode="decimal"
                        step="any"
                        placeholder="0"
                        value={row.watts}
                        onChange={(e) =>
                          updateAppliance(row.id, { watts: e.target.value })
                        }
                        aria-label={t.utilities.electricityCostWatts}
                        className="font-mono tnum min-w-0"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5 min-w-0">
                      <div className="min-w-0 max-sm:[&>span]:text-[10px] max-sm:[&>span]:tracking-normal">
                        <FieldLabel
                          info={t.utilities.toolInfoElectricityHours}
                        >
                          {t.utilities.electricityCostHoursPerDay}
                        </FieldLabel>
                      </div>
                      <Input
                        type="number"
                        numberMode="decimal"
                        step="any"
                        placeholder="0"
                        value={row.hours}
                        onChange={(e) =>
                          updateAppliance(row.id, { hours: e.target.value })
                        }
                        aria-label={t.utilities.electricityCostHoursPerDay}
                        className="font-mono tnum min-w-0"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5 min-w-0">
                      <div className="min-w-0 max-sm:[&>span]:text-[10px] max-sm:[&>span]:tracking-normal">
                        <FieldLabel info={t.utilities.toolInfoElectricityDays}>
                          {t.utilities.electricityCostDaysPerMonth}
                        </FieldLabel>
                      </div>
                      <Input
                        type="number"
                        numberMode="decimal"
                        step="any"
                        placeholder="30"
                        value={row.days}
                        onChange={(e) =>
                          updateAppliance(row.id, { days: e.target.value })
                        }
                        aria-label={t.utilities.electricityCostDaysPerMonth}
                        className="font-mono tnum min-w-0"
                      />
                    </div>
                  </div>

                  {isComputable && entry ? (
                    <p className="text-right text-[11px] leading-snug text-foreground-secondary break-words">
                      {t.utilities.electricityCostMonthlyCost}:{" "}
                      <span className="font-semibold font-mono tnum text-foreground [overflow-wrap:anywhere]">
                        {money(entry.cost)}
                      </span>
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : isLoaded ? (
          <div className="rounded-xl border border-dashed border-border px-4 py-8 flex flex-col items-center gap-2 text-center">
            <Mascot
              mood="shrug"
              interactive={false}
              showTip={false}
              className="w-12 shrink-0"
            />
            <p className="max-w-xs min-w-0 text-xs leading-relaxed text-foreground-secondary break-words">
              {t.utilities.electricityCostEmpty}
            </p>
          </div>
        ) : null}

        <Button
          type="button"
          variant="outline"
          onClick={() => addAppliance()}
          className="w-full"
        >
          <Plus className="w-3.5 h-3.5" />
          {t.utilities.electricityCostAddAppliance}
        </Button>
        </div>

      {ranked.length > 0 ? (
        <div className="flex flex-col gap-3 border-t border-border pt-4 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.electricityTopContributorsSection}
          </h3>
          {computed.biggest && computed.biggestShare != null ? (
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                {t.utilities.electricityCostBiggestShare}
              </span>
              <span
                className="text-sm font-bold leading-snug text-foreground break-words [overflow-wrap:anywhere]"
                title={displayName(
                  computed.biggest.row.name,
                  computed.biggest.index,
                )}
              >
                {displayName(computed.biggest.row.name, computed.biggest.index)}{" "}
                <span className="font-mono tnum min-w-0">
                  {computed.biggestShare.toFixed(1)}%
                </span>
              </span>
            </div>
          ) : null}

          <ul className="flex flex-col gap-2">
            {ranked.map(({ row, index, kwh, cost }) => {
              const barWidth =
                maxRankedCost > 0 ? (cost / maxRankedCost) * 100 : 0;
              const share =
                computed.totalCost > 0 ? (cost / computed.totalCost) * 100 : 0;
              const name = displayName(row.name, index);
              return (
                <li
                  key={row.id}
                  className="glass-soft rounded-xl p-3.5 flex flex-col gap-2 min-w-0"
                >
                  <div className="flex flex-col gap-1.5 min-w-0 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span
                        className="text-sm font-bold leading-snug text-foreground break-words [overflow-wrap:anywhere]"
                        title={name}
                      >
                        {name}
                      </span>
                      <span className="text-[11px] text-foreground-secondary break-words">
                        {t.utilities.electricityCostMonthlyKwh}:{" "}
                        {formatKwh(kwh)}
                      </span>
                    </div>
                    <div className="flex flex-col gap-0.5 min-w-0 sm:items-end sm:shrink-0">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary break-words">
                        {t.utilities.electricityCostMonthlyCost}
                      </span>
                      <span className="text-sm font-extrabold font-mono tnum text-foreground break-words [overflow-wrap:anywhere]">
                        {money(cost)}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="h-2 flex-1 rounded-full bg-secondary overflow-hidden">
                      <div
                        className="h-full rounded-full bg-foreground"
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                    <span className="w-12 shrink-0 text-right text-[11px] font-bold font-mono tnum text-foreground-secondary">
                      {share.toFixed(1)}%
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      </ToolSection>

      <div className="sticky bottom-0 z-10 pb-[env(safe-area-inset-bottom)]">
        <div className="rounded-2xl bg-surface border border-border px-4 py-3 flex flex-col gap-1 min-w-0">
          <div className="flex flex-col gap-2 min-w-0 sm:flex-row sm:items-end sm:justify-between sm:gap-3">
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="flex flex-wrap items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                {t.utilities.electricityCostTotalCost}
                <InfoPopover text={t.utilities.toolInfoElectricityTotal} />
              </span>
              <span className="text-xl font-extrabold tracking-tight font-mono tnum text-foreground break-words [overflow-wrap:anywhere] sm:text-2xl">
                {money(computed.totalCost)}
              </span>
            </div>
            <div className="flex flex-col gap-0.5 min-w-0 sm:items-end sm:shrink-0">
              <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary break-words">
                {t.utilities.electricityCostTotalKwh}
              </span>
              <span className="text-base font-extrabold font-mono tnum text-foreground break-words [overflow-wrap:anywhere]">
                {formatKwh(computed.totalKwh)}
              </span>
            </div>
          </div>
          {isZeroTotal ? (
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.electricityCostZeroHint}
            </p>
          ) : null}
        </div>
      </div>
    </ToolShell>
  );
}
