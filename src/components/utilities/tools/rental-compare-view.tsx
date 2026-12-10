"use client";

import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import {
  CurrencySelect,
  FieldLabel,
  MetricTile,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { useLanguage } from "@/lib/i18n/language-context";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { roundMoney } from "@/lib/utils/currency";

type OptionId = "a" | "b";

interface RentalOption {
  id: OptionId;
  label: string;
  rent: string;
  electricity: string;
  water: string;
  internet: string;
  transport: string;
  upfront: string;
  leaseMonths: string;
}

function positive(value: string): number {
  return Math.max(0, parseNumberInput(value));
}

export function RentalCompareView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const [currency, setCurrency] = useState("IDR");
  const [options, setOptions] = useState<RentalOption[]>([
    {
      id: "a",
      label: "",
      rent: "",
      electricity: "",
      water: "",
      internet: "",
      transport: "",
      upfront: "",
      leaseMonths: "12",
    },
    {
      id: "b",
      label: "",
      rent: "",
      electricity: "",
      water: "",
      internet: "",
      transport: "",
      upfront: "",
      leaseMonths: "12",
    },
  ]);

  const [screen, setScreen] = useState<"form" | "result">("form");

  const updateOption = (id: OptionId, patch: Partial<RentalOption>) => {
    setOptions((prev) =>
      prev.map((option) => (option.id === id ? { ...option, ...patch } : option)),
    );
  };

  const computed = useMemo(
    () =>
      options.map((option) => {
        const monthly = roundMoney(
          positive(option.rent) +
            positive(option.electricity) +
            positive(option.water) +
            positive(option.internet) +
            positive(option.transport),
          currency,
        );
        const upfront = roundMoney(positive(option.upfront), currency);
        const months = Math.max(
          0,
          Math.floor(parseNumberInput(option.leaseMonths)),
        );
        const leaseTotal = roundMoney(monthly * months + upfront, currency);
        return { option, monthly, upfront, months, leaseTotal };
      }),
    [options, currency],
  );

  const displayName = (entry: (typeof computed)[number]) =>
    entry.option.label.trim() ||
    (entry.option.id === "a"
      ? t.utilities.rentalCompareOptionA
      : t.utilities.rentalCompareOptionB);

  const money = (value: number) =>
    Number.isFinite(value) ? formatMoney(value, currency) : "-";

  const cheaper =
    computed.length === 2 && computed[0].leaseTotal !== computed[1].leaseTotal
      ? computed[0].leaseTotal < computed[1].leaseTotal
        ? computed[0]
        : computed[1]
      : null;
  const difference = cheaper
    ? roundMoney(
        Math.abs(computed[0].leaseTotal - computed[1].leaseTotal),
        currency,
      )
    : 0;

  const moneyFields = [
    {
      key: "rent" as const,
      label: t.utilities.rentalCompareRentPerMonth,
    },
    {
      key: "electricity" as const,
      label: t.utilities.rentalCompareElectricityPerMonth,
    },
    {
      key: "water" as const,
      label: t.utilities.rentalCompareWaterPerMonth,
    },
    {
      key: "internet" as const,
      label: t.utilities.rentalCompareInternetPerMonth,
    },
    {
      key: "transport" as const,
      label: t.utilities.rentalCompareTransportPerMonth,
    },
    {
      key: "upfront" as const,
      label: t.utilities.rentalCompareUpfrontOneTime,
    },
  ];

  if (screen === "result") {
    return (
      <ToolShell
        title={t.utilities.rentalCompareTitle}
        description={t.utilities.rentalCompareDesc}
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
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {computed.map((entry) => (
              <div
                key={entry.option.id}
                className="glass-soft rounded-xl p-4 flex flex-col gap-1.5 min-w-0"
              >
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <span className="truncate text-sm font-bold text-foreground">
                    {displayName(entry)}
                  </span>
                  {cheaper?.option.id === entry.option.id ? (
                    <span className="px-2 py-1 rounded-full bg-foreground text-foreground-inverse text-[10px] font-bold uppercase tracking-wider shrink-0">
                      {t.utilities.rentalCompareCheaper}
                    </span>
                  ) : null}
                </div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary truncate">
                  {t.utilities.rentalCompareLeaseTotal}
                </p>
                <p className="text-xl font-extrabold font-mono tnum text-foreground truncate">
                  {money(entry.leaseTotal)}
                </p>
                <div className="flex flex-col gap-1 mt-1">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-foreground-secondary truncate">
                      {t.utilities.rentalCompareMonthlyTotal}
                    </span>
                    <span className="font-mono font-bold tnum text-foreground shrink-0">
                      {money(entry.monthly)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-foreground-secondary truncate">
                      {t.utilities.rentalCompareUpfront}
                    </span>
                    <span className="font-mono font-bold tnum text-foreground shrink-0">
                      {money(entry.upfront)}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <MetricTile
            label={t.utilities.rentalCompareCheaper}
            value={cheaper ? displayName(cheaper) : t.utilities.rentalCompareEqual}
            sublabel={
              cheaper
                ? `${t.utilities.rentalCompareDifference}: ${money(difference)}`
                : "-"
            }
            className="max-w-xl"
          />
        </ToolSection>
      </ToolShell>
    );
  }

  return (
    <ToolShell
      title={t.utilities.rentalCompareTitle}
      description={t.utilities.rentalCompareDesc}
    >
      <ToolSection>
        <CurrencySelect
          label={t.utilities.toolCurrencyLabel}
          value={currency}
          onChange={setCurrency}
          className="max-w-[180px]"
        />

        <div className="flex flex-col gap-3">
          {computed.map((entry) => (
            <div
              key={entry.option.id}
              className="glass-soft rounded-xl p-3.5 flex flex-col gap-3 min-w-0"
            >
              <div className="flex items-center justify-between gap-2 min-w-0">
                <span className="truncate text-sm font-bold text-foreground">
                  {displayName(entry)}
                </span>
              </div>

              <Input
                label={t.utilities.rentalCompareLabel}
                id={`rental-label-${entry.option.id}`}
                type="text"
                value={entry.option.label}
                onChange={(e) =>
                  updateOption(entry.option.id, { label: e.target.value })
                }
                placeholder={
                  entry.option.id === "a"
                    ? t.utilities.rentalCompareOptionA
                    : t.utilities.rentalCompareOptionB
                }
                className="font-semibold"
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {moneyFields.map((field) => (
                  <Input
                    key={field.key}
                    label={field.label}
                    type="number"
                    numberMode="decimal"
                    step="any"
                    placeholder="0"
                    value={entry.option[field.key]}
                    onChange={(e) =>
                      updateOption(entry.option.id, {
                        [field.key]: e.target.value,
                      } as Partial<RentalOption>)
                    }
                    currency={currency}
                    aria-label={field.label}
                    className="font-mono tnum"
                  />
                ))}
              </div>

              <div className="flex flex-col gap-1.5 min-w-0 sm:max-w-60">
                <FieldLabel>{t.utilities.rentalCompareLeaseMonths}</FieldLabel>
                <Input
                  type="number"
                  numberMode="decimal"
                  step="any"
                  placeholder="12"
                  value={entry.option.leaseMonths}
                  onChange={(e) =>
                    updateOption(entry.option.id, {
                      leaseMonths: e.target.value,
                    })
                  }
                  aria-label={t.utilities.rentalCompareLeaseMonths}
                  className="font-mono tnum"
                />
              </div>

            </div>
          ))}
        </div>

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
