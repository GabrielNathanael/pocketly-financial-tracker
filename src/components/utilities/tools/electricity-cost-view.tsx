"use client";

import { useMemo, useRef, useState } from "react";
import { ArrowLeft, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  FieldLabel,
  MetricTile,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { useLanguage } from "@/lib/i18n/language-context";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { roundMoney } from "@/lib/utils/currency";
import { cn } from "@/lib/utils/cn";

interface ApplianceRow {
  id: number;
  name: string;
  watts: string;
  hours: string;
  days: string;
}

const CURRENCY = "IDR";

function formatKwh(value: number): string {
  return `${value.toFixed(2)} kWh`;
}

export function ElectricityCostView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const nextIdRef = useRef(2);
  const [tariffInput, setTariffInput] = useState("1500");
  const [appliances, setAppliances] = useState<ApplianceRow[]>([
    { id: 1, name: "", watts: "", hours: "", days: "30" },
  ]);
  const [screen, setScreen] = useState<"form" | "result">("form");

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

  const updateAppliance = (id: number, patch: Partial<ApplianceRow>) => {
    setAppliances((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  const addAppliance = (preset?: (typeof presets)[number]) => {
    const id = nextIdRef.current;
    nextIdRef.current += 1;
    setAppliances((prev) => [
      ...prev,
      preset
        ? { id, name: preset.label, watts: preset.watts, hours: preset.hours, days: preset.days }
        : { id, name: "", watts: "", hours: "", days: "30" },
    ]);
  };

  const removeAppliance = (id: number) => {
    setAppliances((prev) => (prev.length <= 1 ? prev : prev.filter((row) => row.id !== id)));
  };

  const computed = useMemo(() => {
    const tariff = Math.max(0, parseNumberInput(tariffInput));
    const rows = appliances.map((row, index) => {
      const watts = Math.max(0, parseNumberInput(row.watts));
      const hours = Math.max(0, parseNumberInput(row.hours));
      const days = Math.max(0, parseNumberInput(row.days));
      const kwh = (watts / 1000) * hours * days;
      const cost = roundMoney(kwh * tariff, CURRENCY);
      return { row, index, kwh, cost };
    });
    const totalKwh = rows.reduce((sum, r) => sum + r.kwh, 0);
    const totalCost = roundMoney(
      rows.reduce((sum, r) => sum + r.cost, 0),
      CURRENCY,
    );
    const sorted = [...rows].sort((a, b) => b.cost - a.cost);
    const biggest = sorted[0] ?? null;
    const biggestShare =
      biggest && totalCost > 0 ? (biggest.cost / totalCost) * 100 : null;
    return { rows: sorted, totalKwh, totalCost, biggest, biggestShare };
  }, [appliances, tariffInput]);

  const money = (value: number) =>
    Number.isFinite(value) ? formatMoney(value, CURRENCY) : "-";

  const displayName = (name: string, index: number) =>
    name.trim() || `${t.utilities.itemNameLabel} ${index + 1}`;

  const ranked = computed.rows.filter((entry) => entry.cost > 0);
  const maxRankedCost = ranked[0]?.cost ?? 0;

  if (screen === "result") {
    return (
      <ToolShell
        title={t.utilities.electricityCostTitle}
        description={t.utilities.electricityCostDesc}
      >
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setScreen("form");
            window.scrollTo({ top: 0 });
          }}
          className="self-start gap-1.5"
        >
          <ArrowLeft className="w-4 h-4" />
          {t.utilities.backToForm}
        </Button>
        <ToolSection title={t.utilities.toolResultLabel}>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <MetricTile
              label={t.utilities.electricityCostTotalKwh}
              value={formatKwh(computed.totalKwh)}
            />
            <MetricTile
              label={t.utilities.electricityCostTotalCost}
              value={money(computed.totalCost)}
            />
            <MetricTile
              label={t.utilities.electricityCostBiggestShare}
              value={
                computed.biggestShare != null
                  ? `${computed.biggestShare.toFixed(1)}%`
                  : "-"
              }
              sublabel={
                computed.biggest
                  ? displayName(computed.biggest.row.name, computed.biggest.index)
                  : "-"
              }
            />
          </div>

          {ranked.length > 0 ? (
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
                    <div className="flex items-start justify-between gap-3 min-w-0">
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <span
                          className="truncate text-sm font-bold text-foreground"
                          title={name}
                        >
                          {name}
                        </span>
                        <span className="text-[11px] text-foreground-secondary">
                          {t.utilities.electricityCostMonthlyKwh}:{" "}
                          {formatKwh(kwh)}
                        </span>
                      </div>
                      <div className="flex flex-col items-end gap-0.5 shrink-0">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                          {t.utilities.electricityCostMonthlyCost}
                        </span>
                        <span className="text-sm font-extrabold font-mono tnum text-foreground">
                          {money(cost)}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="h-2 flex-1 rounded-full bg-muted overflow-hidden">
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
          ) : null}
        </ToolSection>
      </ToolShell>
    );
  }

  return (
    <ToolShell
      title={t.utilities.electricityCostTitle}
      description={t.utilities.electricityCostDesc}
    >
      <ToolSection>
        <div className="flex flex-col gap-1.5 min-w-0 sm:max-w-60">
          <FieldLabel>{t.utilities.electricityCostTariff}</FieldLabel>
          <Input
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="1500"
            value={tariffInput}
            onChange={(e) => setTariffInput(e.target.value)}
            currency={CURRENCY}
            aria-label={t.utilities.electricityCostTariff}
            className="font-mono font-bold tnum"
          />
        </div>

        <div className="flex flex-col gap-2">
          <FieldLabel>{t.utilities.electricityCostAddPreset}</FieldLabel>
          <div className="flex flex-wrap gap-2">
            {presets.map((preset) => (
              <Button
                key={preset.label}
                type="button"
                variant="flat"
                size="sm"
                onClick={() => addAppliance(preset)}
              >
                <Plus className="w-3.5 h-3.5" />
                {preset.label}
              </Button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-3">
          {computed.rows.map(({ row, index }) => (
            <div
              key={row.id}
              className="glass-soft rounded-xl p-3.5 flex flex-col gap-3 min-w-0"
            >
              <div className="flex items-center justify-between gap-2 min-w-0">
                <span className="truncate text-sm font-bold text-foreground">
                  {displayName(row.name, index)}
                </span>
                <button
                  type="button"
                  onClick={() => removeAppliance(row.id)}
                  disabled={appliances.length <= 1}
                  aria-label={t.utilities.electricityCostRemoveAppliance}
                  title={t.utilities.electricityCostRemoveAppliance}
                  className={cn(
                    "w-8 h-8 rounded-full glass text-foreground-secondary hover:text-foreground inline-flex items-center justify-center shrink-0",
                    appliances.length <= 1
                      ? "opacity-40 cursor-not-allowed"
                      : "cursor-pointer",
                  )}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <Input
                label={t.utilities.electricityCostApplianceName}
                id={`electricity-name-${row.id}`}
                type="text"
                value={row.name}
                onChange={(e) => updateAppliance(row.id, { name: e.target.value })}
                className="font-semibold"
              />

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <Input
                  label={t.utilities.electricityCostWatts}
                  type="number"
                  numberMode="decimal"
                  step="any"
                  placeholder="0"
                  value={row.watts}
                  onChange={(e) => updateAppliance(row.id, { watts: e.target.value })}
                  aria-label={t.utilities.electricityCostWatts}
                  className="font-mono tnum"
                />
                <Input
                  label={t.utilities.electricityCostHoursPerDay}
                  type="number"
                  numberMode="decimal"
                  step="any"
                  placeholder="0"
                  value={row.hours}
                  onChange={(e) => updateAppliance(row.id, { hours: e.target.value })}
                  aria-label={t.utilities.electricityCostHoursPerDay}
                  className="font-mono tnum"
                />
                <Input
                  label={t.utilities.electricityCostDaysPerMonth}
                  type="number"
                  numberMode="decimal"
                  step="any"
                  placeholder="30"
                  value={row.days}
                  onChange={(e) => updateAppliance(row.id, { days: e.target.value })}
                  aria-label={t.utilities.electricityCostDaysPerMonth}
                  className="font-mono tnum"
                />
              </div>

            </div>
          ))}
        </div>

        <Button
          type="button"
          variant="outline"
          onClick={() => addAppliance()}
          className="w-full"
        >
          <Plus className="w-3.5 h-3.5" />
          {t.utilities.electricityCostAddAppliance}
        </Button>

        <Button
          type="button"
          onClick={() => {
            setScreen("result");
            window.scrollTo({ top: 0 });
          }}
          className="w-full"
        >
          {t.utilities.calculateAction}
        </Button>
      </ToolSection>
    </ToolShell>
  );
}
