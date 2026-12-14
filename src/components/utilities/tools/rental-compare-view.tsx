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
import { Mascot } from "@/components/ui/mascot";
import { ScenarioBar } from "../scenario-bar";
import { useLanguage } from "@/lib/i18n/language-context";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { getCurrencyPickerOptions } from "@/lib/constants/currencies";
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

  const currencyOptions = useMemo(() => {
    const codes = getCurrencyPickerOptions().map((option) => option.code);
    return codes.includes(currency) ? codes : [currency, ...codes];
  }, [currency]);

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
        const monthlyEquivalent =
          months > 0 ? roundMoney(leaseTotal / months, currency) : leaseTotal;
        return { option, monthly, upfront, months, leaseTotal, monthlyEquivalent };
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

  const monthsDiffer =
    computed.length === 2 && computed[0].months !== computed[1].months;
  const compareValue = (entry: (typeof computed)[number]) =>
    monthsDiffer ? entry.monthlyEquivalent : entry.leaseTotal;
  const cheaper =
    computed.length === 2 && compareValue(computed[0]) !== compareValue(computed[1])
      ? compareValue(computed[0]) < compareValue(computed[1])
        ? computed[0]
        : computed[1]
      : null;
  const difference = cheaper
    ? roundMoney(
        Math.abs(compareValue(computed[0]) - compareValue(computed[1])),
        currency,
      )
    : 0;

  const incomplete = computed.some(
    (entry) => positive(entry.option.rent) <= 0 || entry.months < 1,
  );

  const payload = useMemo<Record<string, unknown>>(
    () => ({
      currency,
      options: options.map((option) => ({
        label: option.label,
        rent: positive(option.rent),
        electricity: positive(option.electricity),
        water: positive(option.water),
        internet: positive(option.internet),
        transport: positive(option.transport),
        upfront: positive(option.upfront),
        leaseMonths: Math.max(
          0,
          Math.floor(parseNumberInput(option.leaseMonths)),
        ),
      })),
    }),
    [options, currency],
  );

  const autoName = t.utilities.rentalCompareAutoName
    .replace(
      "{a}",
      computed[0] ? displayName(computed[0]) : t.utilities.rentalCompareOptionA,
    )
    .replace(
      "{b}",
      computed[1] ? displayName(computed[1]) : t.utilities.rentalCompareOptionB,
    );

  const handleApplyScenario = (scenarioPayload: Record<string, unknown>) => {
    if (
      typeof scenarioPayload.currency === "string" &&
      scenarioPayload.currency
    ) {
      setCurrency(scenarioPayload.currency);
    }
    const rawOptions = Array.isArray(scenarioPayload.options)
      ? scenarioPayload.options
      : [];
    const num = (value: unknown) => String(Number(value) || 0);
    setOptions((prev) =>
      prev.map((option, index) => {
        const raw = (rawOptions[index] ?? {}) as Record<string, unknown>;
        return {
          ...option,
          label: typeof raw.label === "string" ? raw.label : "",
          rent: num(raw.rent),
          electricity: num(raw.electricity),
          water: num(raw.water),
          internet: num(raw.internet),
          transport: num(raw.transport),
          upfront: num(raw.upfront),
          leaseMonths: num(raw.leaseMonths),
        };
      }),
    );
  };

  const moneyFields: Array<{
    key: "rent" | "electricity" | "water" | "internet" | "transport" | "upfront";
    label: string;
    info?: string;
  }> = [
    {
      key: "rent" as const,
      label: t.utilities.rentalCompareRentPerMonth,
      info: t.utilities.rentalInfoRent,
    },
    {
      key: "electricity" as const,
      label: t.utilities.rentalCompareElectricityPerMonth,
      info: t.utilities.rentalInfoElectricity,
    },
    {
      key: "water" as const,
      label: t.utilities.rentalCompareWaterPerMonth,
      info: t.utilities.rentalInfoWater,
    },
    {
      key: "internet" as const,
      label: t.utilities.rentalCompareInternetPerMonth,
      info: t.utilities.rentalInfoInternet,
    },
    {
      key: "transport" as const,
      label: t.utilities.rentalCompareTransportPerMonth,
      info: t.utilities.rentalInfoTransport,
    },
    {
      key: "upfront" as const,
      label: t.utilities.rentalCompareUpfrontOneTime,
      info: t.utilities.rentalInfoUpfront,
    },
  ];

  const monthlyFields = moneyFields.filter((field) => field.key !== "upfront");
  const upfrontField = moneyFields.find((field) => field.key === "upfront");

  const verdictSublabel = !cheaper
    ? undefined
    : monthsDiffer
      ? t.utilities.rentalCheaperPerMonth
          .replace("{winner}", displayName(cheaper))
          .replace("{amount}", money(difference))
      : t.utilities.rentalCheaperTotal
          .replace("{winner}", displayName(cheaper))
          .replace("{amount}", money(difference))
          .replace("{months}", String(computed[0].months));

  const deltaRows: Array<{
    label: string;
    a: number;
    b: number;
    highlightByLeaseTotal?: boolean;
  }> =
    computed.length === 2
      ? [
          ...monthlyFields.map((field) => ({
            label: field.label,
            a: positive(computed[0].option[field.key]),
            b: positive(computed[1].option[field.key]),
          })),
          {
            label: t.utilities.rentalCompareMonthlyTotal,
            a: computed[0].monthly,
            b: computed[1].monthly,
          },
          {
            label: t.utilities.rentalCompareUpfront,
            a: computed[0].upfront,
            b: computed[1].upfront,
          },
          {
            label: t.utilities.rentalCompareLeaseTotal,
            a: computed[0].leaseTotal,
            b: computed[1].leaseTotal,
            highlightByLeaseTotal: true,
          },
        ]
      : [];

  return (
    <ToolShell
      title={t.utilities.rentalCompareTitle}
      description={t.utilities.rentalCompareDesc}
    >
      <ToolSection>
        <CurrencySelect
          label={t.utilities.toolCurrencyLabel}
          info={t.utilities.rentalInfoCurrency}
          value={currency}
          onChange={setCurrency}
          options={currencyOptions}
          className="max-w-[180px]"
        />

        <ScenarioBar
          slug="rental-compare"
          payload={payload}
          autoName={autoName}
          onApply={handleApplyScenario}
        />

        <div className="flex flex-col gap-5">
          {computed.map((entry, index) => (
            <div
              key={entry.option.id}
              className={`flex flex-col gap-3 min-w-0 ${
                index > 0 ? "border-t border-border pt-4" : ""
              }`}
            >
              <input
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
                aria-label={t.utilities.rentalCompareLabel}
                className="w-full min-w-0 bg-transparent text-base font-bold text-foreground outline-none placeholder:text-foreground-secondary"
              />

              <div className="flex flex-col gap-2 min-w-0">
                <FieldLabel info={t.utilities.rentalInfoMonthlyGroup}>
                  {t.utilities.rentalMonthlyGroup}
                </FieldLabel>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {monthlyFields.map((field) => (
                    <div
                      key={field.key}
                      className="flex flex-col gap-1.5 min-w-0"
                    >
                      <FieldLabel info={field.info}>{field.label}</FieldLabel>
                      <Input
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
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-2 min-w-0">
                <FieldLabel info={t.utilities.rentalInfoOneTimeGroup}>
                  {t.utilities.rentalOneTimeGroup}
                </FieldLabel>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {upfrontField ? (
                    <div className="flex flex-col gap-1.5 min-w-0">
                      <FieldLabel info={upfrontField.info}>
                        {upfrontField.label}
                      </FieldLabel>
                      <Input
                        type="number"
                        numberMode="decimal"
                        step="any"
                        placeholder="0"
                        value={entry.option[upfrontField.key]}
                        onChange={(e) =>
                          updateOption(entry.option.id, {
                            [upfrontField.key]: e.target.value,
                          } as Partial<RentalOption>)
                        }
                        currency={currency}
                        aria-label={upfrontField.label}
                        className="font-mono tnum"
                      />
                    </div>
                  ) : null}
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <FieldLabel info={t.utilities.rentalInfoLeaseMonths}>
                      {t.utilities.rentalCompareLeaseMonths}
                    </FieldLabel>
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
              </div>

              <p className="border-t border-border pt-2.5 text-xs font-bold text-foreground break-words">
                {t.utilities.rentalMonthlySubtotal.replace(
                  "{amount}",
                  money(entry.monthly),
                )}
              </p>
            </div>
          ))}
        </div>

        {incomplete ? (
          <div className="flex items-center gap-3 min-w-0 rounded-xl bg-surface-subtle border border-border p-4 text-sm font-semibold text-foreground">
            <Mascot
              mood="shrug"
              interactive={false}
              showTip={false}
              className="w-10 shrink-0"
            />
            <p className="min-w-0 flex-1 break-words">
              {t.utilities.rentalIncomplete}
            </p>
          </div>
        ) : null}

        {!incomplete && computed.length === 2 ? (
          <div className="border-t border-border pt-4 flex flex-col gap-4 min-w-0">
            <h3 className="text-sm font-bold text-foreground">
              {t.utilities.toolResultLabel}
            </h3>
            <MetricTile
              size="hero"
              className="min-w-0 max-w-full"
              label={t.utilities.rentalCompareCheaper}
              value={
                cheaper ? displayName(cheaper) : t.utilities.rentalCompareEqual
              }
              sublabel={verdictSublabel}
              info={t.utilities.rentalInfoVerdict}
            />
            <div className="overflow-x-auto max-w-full min-w-0 -mx-1 px-1">
            <table className="w-full min-w-[420px] text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="px-2 py-2 text-left text-[11px] font-bold uppercase tracking-wider text-foreground-secondary" />
                  <th className="px-2 py-2 text-right text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                    <span className="block break-words">
                      {displayName(computed[0])}
                    </span>
                  </th>
                  <th className="px-2 py-2 text-right text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                    <span className="block break-words">
                      {displayName(computed[1])}
                    </span>
                  </th>
                  <th className="px-2 py-2 text-right text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                    {t.utilities.rentalDifference}
                  </th>
                </tr>
              </thead>
              <tbody>
                {deltaRows.map((row) => {
                  const aCheaper = row.a < row.b;
                  const bCheaper = row.b < row.a;
                  const cellClass = (won: boolean) =>
                    `px-2 py-2 text-right font-mono tnum whitespace-nowrap ${won ? "font-bold text-success" : "text-foreground"}`;
                  return (
                    <tr
                      key={row.label}
                      className="border-b border-border/60 last:border-b-0"
                    >
                      <td className="px-2 py-2 text-foreground-secondary break-words">
                        {row.label}
                      </td>
                      <td className={cellClass(aCheaper)}>{money(row.a)}</td>
                      <td className={cellClass(bCheaper)}>{money(row.b)}</td>
                      <td className="px-2 py-2 text-right font-mono tnum whitespace-nowrap text-foreground">
                        {money(roundMoney(Math.abs(row.a - row.b), currency))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          </div>
        ) : null}
      </ToolSection>
    </ToolShell>
  );
}
