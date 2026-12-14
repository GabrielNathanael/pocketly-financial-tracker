"use client";

import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import { Mascot } from "@/components/ui/mascot";
import {
  CurrencySelect,
  FieldLabel,
  InfoPopover,
  MetricTile,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { useLanguage } from "@/lib/i18n/language-context";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { roundMoney } from "@/lib/utils/currency";
import { cn } from "@/lib/utils/cn";
import { usePersistentState } from "../use-persistent-state";

export function VehicleCostView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const [currency, setCurrency, resetCurrency] = usePersistentState(
    "vehicle-currency",
    "IDR",
  );
  const [monthlyKm, setMonthlyKm, resetMonthlyKm] = usePersistentState(
    "vehicle-monthlyKm",
    "1000",
  );
  const [consumption, setConsumption, resetConsumption] = usePersistentState(
    "vehicle-consumption",
    "12",
  );
  const [fuelPrice, setFuelPrice, resetFuelPrice] = usePersistentState(
    "vehicle-fuelPrice",
    "10000",
  );
  const [serviceYearly, setServiceYearly, resetServiceYearly] =
    usePersistentState("vehicle-serviceYearly", "2000000");
  const [taxYearly, setTaxYearly, resetTaxYearly] = usePersistentState(
    "vehicle-taxYearly",
    "2500000",
  );
  const [insuranceYearly, setInsuranceYearly, resetInsuranceYearly] =
    usePersistentState("vehicle-insuranceYearly", "3000000");
  const [partsYearly, setPartsYearly, resetPartsYearly] = usePersistentState(
    "vehicle-partsYearly",
    "1000000",
  );
  const [parkingTollMonthly, setParkingTollMonthly, resetParkingTollMonthly] =
    usePersistentState("vehicle-parkingTollMonthly", "300000");
  const [
    includeDepreciation,
    setIncludeDepreciation,
    resetIncludeDepreciation,
  ] = usePersistentState("vehicle-includeDepreciation", false);
  const [buyPrice, setBuyPrice, resetBuyPrice] = usePersistentState(
    "vehicle-buyPrice",
    "150000000",
  );
  const [currentValue, setCurrentValue, resetCurrentValue] =
    usePersistentState("vehicle-currentValue", "120000000");
  const [monthsOwned, setMonthsOwned, resetMonthsOwned] = usePersistentState(
    "vehicle-monthsOwned",
    "24",
  );
  const [unitSystem, setUnitSystem, resetUnitSystem] =
    usePersistentState<"metric" | "imperial">(
      "vehicle-unit-system",
      "metric",
    );
  const isImperial = unitSystem === "imperial";

  // Display-unit conversion at the input boundary only: stored field values
  // are rewritten in the newly selected unit, while the computation below
  // always converts back to metric (km, km/L, price/L) canonical values.
  const KM_PER_MILE = 1.609344;
  const LITERS_PER_GALLON = 3.785411784;
  const MPG_PER_KM_PER_LITER = 2.352145833;
  const convertNumStr = (raw: string, factor: number, digits: number) => {
    const n = parseNumberInput(raw);
    if (!Number.isFinite(n) || n <= 0) return raw;
    const fixed = (n * factor).toFixed(digits);
    return fixed.replace(/\.?0+$/, "") || fixed;
  };
  const handleUnitChange = (next: "metric" | "imperial") => {
    if (next === unitSystem) return;
    const toImperial = next === "imperial";
    setMonthlyKm(
      convertNumStr(monthlyKm, toImperial ? 1 / KM_PER_MILE : KM_PER_MILE, 1),
    );
    setConsumption(
      convertNumStr(
        consumption,
        toImperial ? MPG_PER_KM_PER_LITER : 1 / MPG_PER_KM_PER_LITER,
        1,
      ),
    );
    setFuelPrice(
      convertNumStr(
        fuelPrice,
        toImperial ? LITERS_PER_GALLON : 1 / LITERS_PER_GALLON,
        2,
      ),
    );
    setUnitSystem(next);
  };

  const result = useMemo(() => {
    const km =
      Math.max(0, parseNumberInput(monthlyKm)) *
      (isImperial ? KM_PER_MILE : 1);
    const kmPerLiter =
      Math.max(0, parseNumberInput(consumption)) *
      (isImperial ? 1 / MPG_PER_KM_PER_LITER : 1);
    const pricePerLiter =
      Math.max(0, parseNumberInput(fuelPrice)) *
      (isImperial ? 1 / LITERS_PER_GALLON : 1);
    const fuelMonthly =
      kmPerLiter > 0 ? (km / kmPerLiter) * pricePerLiter : 0;
    const serviceMonthly = Math.max(0, parseNumberInput(serviceYearly)) / 12;
    const taxMonthly = Math.max(0, parseNumberInput(taxYearly)) / 12;
    const insuranceMonthly =
      Math.max(0, parseNumberInput(insuranceYearly)) / 12;
    const partsMonthly = Math.max(0, parseNumberInput(partsYearly)) / 12;
    const parkingMonthly = Math.max(0, parseNumberInput(parkingTollMonthly));
    const fixedMonthly =
      serviceMonthly + taxMonthly + insuranceMonthly + partsMonthly;

    const purchasePrice = Math.max(0, parseNumberInput(buyPrice));
    const presentValue = Math.max(0, parseNumberInput(currentValue));
    const ownedMonths = Math.max(
      0,
      Math.floor(parseNumberInput(monthsOwned)),
    );
    const depreciationValid =
      includeDepreciation &&
      ownedMonths > 0 &&
      purchasePrice > 0 &&
      presentValue >= 0;
    const depreciationMonthly = depreciationValid
      ? Math.max(0, purchasePrice - presentValue) / ownedMonths
      : null;

    const totalMonthly =
      fuelMonthly +
      serviceMonthly +
      taxMonthly +
      insuranceMonthly +
      partsMonthly +
      parkingMonthly +
      (depreciationMonthly ?? 0);
    const costPerKm = km > 0 ? totalMonthly / km : null;

    return {
      fuelMonthly: roundMoney(fuelMonthly, currency),
      fixedMonthly: roundMoney(fixedMonthly, currency),
      parkingMonthly: roundMoney(parkingMonthly, currency),
      depreciationMonthly:
        depreciationMonthly !== null
          ? roundMoney(depreciationMonthly, currency)
          : null,
      totalMonthly: roundMoney(totalMonthly, currency),
      costPerKm:
        costPerKm !== null ? roundMoney(costPerKm, currency) : null,
    };
  }, [
    monthlyKm,
    consumption,
    fuelPrice,
    isImperial,
    serviceYearly,
    taxYearly,
    insuranceYearly,
    partsYearly,
    parkingTollMonthly,
    includeDepreciation,
    buyPrice,
    currentValue,
    monthsOwned,
    currency,
  ]);

  const fmt = (value: number) => formatMoney(value, currency);

  const monthlyKmValue = Math.max(0, parseNumberInput(monthlyKm));

  const annualLabel = (monthlyAmount: number) =>
    t.utilities.vehicleAnnualAmount.replace("{amount}", fmt(monthlyAmount * 12));

  const barGroups = [
    {
      key: "fuel",
      label: t.utilities.vehicleCostFuelMonthly,
      amount: result.fuelMonthly,
      segmentClassName: "bg-chart-1",
      dotClassName: "bg-chart-1",
    },
    {
      key: "fixed",
      label: t.utilities.vehicleFixedCostsTitle,
      amount: result.fixedMonthly,
      segmentClassName: "bg-chart-2",
      dotClassName: "bg-chart-2",
    },
    {
      key: "parking",
      label: t.utilities.vehicleCostParkingMonthly,
      amount: result.parkingMonthly,
      segmentClassName: "bg-chart-3",
      dotClassName: "bg-chart-3",
    },
    {
      key: "depreciation",
      label: t.utilities.vehicleCostDepreciationMonthly,
      amount: result.depreciationMonthly ?? 0,
      segmentClassName: "bg-chart-4",
      dotClassName: "bg-chart-4",
    },
  ];

  const pctOf = (amount: number) =>
    result.totalMonthly > 0
      ? Math.min(100, Math.max(0, (amount / result.totalMonthly) * 100))
      : 0;
  const formatPct = (value: number) => `${value.toFixed(1)}%`;

  const breakdownRows: Array<{
    key: string;
    label: string;
    value: string;
    sublabel: string;
    info?: string;
  }> = [
    {
      key: "fuel",
      label: t.utilities.vehicleCostFuelMonthly,
      value: fmt(result.fuelMonthly),
      sublabel: annualLabel(result.fuelMonthly),
    },
    {
      key: "fixed",
      label: t.utilities.vehicleFixedCostsTitle,
      value: fmt(result.fixedMonthly),
      sublabel: annualLabel(result.fixedMonthly),
    },
    {
      key: "parking",
      label: t.utilities.vehicleCostParkingMonthly,
      value: fmt(result.parkingMonthly),
      sublabel: annualLabel(result.parkingMonthly),
    },
    {
      key: "depreciation",
      label: t.utilities.vehicleCostDepreciationMonthly,
      value:
        result.depreciationMonthly !== null
          ? fmt(result.depreciationMonthly)
          : "—",
      sublabel:
        result.depreciationMonthly !== null
          ? annualLabel(result.depreciationMonthly)
          : t.utilities.vehicleDepreciationExcluded,
      info: t.utilities.toolInfoVehicleDepreciation,
    },
  ];

  const resetAll = () => {
    resetCurrency();
    resetMonthlyKm();
    resetConsumption();
    resetFuelPrice();
    resetServiceYearly();
    resetTaxYearly();
    resetInsuranceYearly();
    resetPartsYearly();
    resetParkingTollMonthly();
    resetIncludeDepreciation();
    resetBuyPrice();
    resetCurrentValue();
    resetMonthsOwned();
    resetUnitSystem();
  };

  return (
    <ToolShell
      title={t.utilities.vehicleCostTitle}
      description={t.utilities.vehicleCostDesc}
    >
      <ToolSection>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-bold text-foreground">
              {t.utilities.vehicleUsageFuelTitle}
            </h3>
          </div>
          <div className="flex flex-col gap-1.5 min-w-0 sm:max-w-xs">
            <FieldLabel info={t.utilities.vehicleUnitSystemInfo}>
              {t.utilities.vehicleUnitSystem}
            </FieldLabel>
            <SegmentedSwitch
              ariaLabel={t.utilities.vehicleUnitSystem}
              layout="grid"
              gridColumnsClassName="grid-cols-2"
              containerClassName="glass-soft rounded-xl w-full"
              buttonClassName="px-2 py-2 min-h-11 min-w-0 whitespace-normal break-words text-center text-[11px] leading-tight"
              value={unitSystem}
              onChange={(value) =>
                handleUnitChange(value as "metric" | "imperial")
              }
              options={[
                { label: t.utilities.vehicleUnitMetric, value: "metric" },
                { label: t.utilities.vehicleUnitImperial, value: "imperial" },
              ]}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <CurrencySelect
              label={t.utilities.toolCurrencyLabel}
              info={t.utilities.toolInfoVehicleCurrency}
              value={currency}
              onChange={setCurrency}
            />
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoVehicleMonthlyKm}>
                {isImperial
                  ? t.utilities.vehicleCostMonthlyMiles
                  : t.utilities.vehicleCostMonthlyKm}
              </FieldLabel>
              <Input
                type="number"
                numberMode="decimal"
                step="any"
                placeholder="0"
                value={monthlyKm}
                onChange={(e) => setMonthlyKm(e.target.value)}
                aria-label={
                  isImperial
                    ? t.utilities.vehicleCostMonthlyMiles
                    : t.utilities.vehicleCostMonthlyKm
                }
                className="font-mono tnum"
              />
            </div>
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel
                info={
                  isImperial
                    ? t.utilities.toolInfoVehicleConsumptionImperial
                    : t.utilities.toolInfoVehicleConsumption
                }
              >
                {isImperial
                  ? t.utilities.vehicleCostConsumptionImperial
                  : t.utilities.vehicleCostConsumption}
              </FieldLabel>
              <Input
                type="number"
                numberMode="decimal"
                step="any"
                placeholder="0"
                value={consumption}
                onChange={(e) => setConsumption(e.target.value)}
                aria-label={
                  isImperial
                    ? t.utilities.vehicleCostConsumptionImperial
                    : t.utilities.vehicleCostConsumption
                }
                className="font-mono tnum"
              />
            </div>
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel
                info={
                  isImperial
                    ? t.utilities.toolInfoVehicleFuelPriceImperial
                    : t.utilities.toolInfoVehicleFuelPrice
                }
              >
                {isImperial
                  ? t.utilities.vehicleCostFuelPriceImperial
                  : t.utilities.vehicleCostFuelPrice}
              </FieldLabel>
              <Input
                type="number"
                currency={currency}
                step="any"
                placeholder="0"
                value={fuelPrice}
                onChange={(e) => setFuelPrice(e.target.value)}
                aria-label={
                  isImperial
                    ? t.utilities.vehicleCostFuelPriceImperial
                    : t.utilities.vehicleCostFuelPrice
                }
                className="font-mono tnum"
              />
            </div>
          </div>
        </div>

        <div className="border-t border-border pt-4 flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-bold text-foreground">
              {t.utilities.vehicleFixedCostsTitle}
            </h3>
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.vehicleFixedPerYearDesc}
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoVehicleServiceYearly}>
                {t.utilities.vehicleCostServiceYearly}
              </FieldLabel>
              <Input
                type="number"
                currency={currency}
                step="any"
                placeholder="0"
                value={serviceYearly}
                onChange={(e) => setServiceYearly(e.target.value)}
                aria-label={t.utilities.vehicleCostServiceYearly}
                className="font-mono tnum"
              />
            </div>
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoVehicleTaxYearly}>
                {t.utilities.vehicleCostTaxYearly}
              </FieldLabel>
              <Input
                type="number"
                currency={currency}
                step="any"
                placeholder="0"
                value={taxYearly}
                onChange={(e) => setTaxYearly(e.target.value)}
                aria-label={t.utilities.vehicleCostTaxYearly}
                className="font-mono tnum"
              />
            </div>
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoVehicleInsuranceYearly}>
                {t.utilities.vehicleCostInsuranceYearly}
              </FieldLabel>
              <Input
                type="number"
                currency={currency}
                step="any"
                placeholder="0"
                value={insuranceYearly}
                onChange={(e) => setInsuranceYearly(e.target.value)}
                aria-label={t.utilities.vehicleCostInsuranceYearly}
                className="font-mono tnum"
              />
            </div>
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoVehiclePartsYearly}>
                {t.utilities.vehicleCostPartsYearly}
              </FieldLabel>
              <Input
                type="number"
                currency={currency}
                step="any"
                placeholder="0"
                value={partsYearly}
                onChange={(e) => setPartsYearly(e.target.value)}
                aria-label={t.utilities.vehicleCostPartsYearly}
                className="font-mono tnum"
              />
            </div>
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoVehicleParkingTollMonthly}>
                {t.utilities.vehicleCostParkingTollMonthly}
              </FieldLabel>
              <Input
                type="number"
                currency={currency}
                step="any"
                placeholder="0"
                value={parkingTollMonthly}
                onChange={(e) => setParkingTollMonthly(e.target.value)}
                aria-label={t.utilities.vehicleCostParkingTollMonthly}
                className="font-mono tnum"
              />
            </div>
          </div>
        </div>

        <div className="border-t border-border pt-4 flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-bold text-foreground">
              {t.utilities.vehicleDepreciationSectionTitle}
            </h3>
          </div>
        <div className="flex items-center justify-between gap-3 min-w-0">
          <FieldLabel info={t.utilities.toolInfoVehicleIncludeDepreciation}>
            {t.utilities.vehicleCostIncludeDepreciation}
          </FieldLabel>
          <button
            type="button"
            role="switch"
            aria-checked={includeDepreciation}
            aria-label={t.utilities.vehicleCostIncludeDepreciation}
            onClick={() => setIncludeDepreciation((value) => !value)}
            className="relative flex h-8 w-11 shrink-0 cursor-pointer items-center"
          >
            <span
              className={cn(
                "relative block h-6 w-full rounded-full transition-colors border border-border",
                includeDepreciation ? "bg-foreground" : "bg-surface-subtle",
              )}
            >
              <span
                className={cn(
                  "absolute top-1/2 -translate-y-1/2 h-5 w-5 rounded-full bg-surface shadow transition-all",
                  includeDepreciation ? "left-[22px]" : "left-0.5",
                )}
              />
            </span>
          </button>
        </div>
        {includeDepreciation ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoVehicleBuyPrice}>
                {t.utilities.vehicleCostBuyPrice}
              </FieldLabel>
              <Input
                type="number"
                currency={currency}
                step="any"
                placeholder="0"
                value={buyPrice}
                onChange={(e) => setBuyPrice(e.target.value)}
                aria-label={t.utilities.vehicleCostBuyPrice}
                className="font-mono tnum"
              />
            </div>
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoVehicleCurrentValue}>
                {t.utilities.vehicleCostCurrentValue}
              </FieldLabel>
              <Input
                type="number"
                currency={currency}
                step="any"
                placeholder="0"
                value={currentValue}
                onChange={(e) => setCurrentValue(e.target.value)}
                aria-label={t.utilities.vehicleCostCurrentValue}
                className="font-mono tnum"
              />
            </div>
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoVehicleMonthsOwned}>
                {t.utilities.vehicleCostMonthsOwned}
              </FieldLabel>
              <Input
                type="number"
                numberMode="decimal"
                numberDecimalScale={0}
                placeholder="0"
                value={monthsOwned}
                onChange={(e) => setMonthsOwned(e.target.value)}
                aria-label={t.utilities.vehicleCostMonthsOwned}
                className="font-mono tnum"
              />
            </div>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-[11px] text-foreground-secondary">
            {t.utilities.savedOnThisDevice}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={resetAll}
            className="h-auto px-1 py-0.5 underline underline-offset-2"
          >
            {t.utilities.resetToDefaults}
          </Button>
        </div>
        </div>

        <div className="border-t border-border pt-4 flex flex-col gap-3">
          <div className="flex items-center gap-1">
            <h3 className="text-sm font-bold text-foreground">
              {t.utilities.toolResultLabel}
            </h3>
            <InfoPopover text={t.utilities.toolInfoVehicleBreakdown} />
          </div>
        {monthlyKmValue > 0 && result.costPerKm !== null ? (
          <MetricTile
            label={
              isImperial
                ? t.utilities.vehicleCostPerMile
                : t.utilities.vehicleCostPerKm
            }
            value={fmt(
              isImperial
                ? result.costPerKm * KM_PER_MILE
                : result.costPerKm,
            )}
            info={
              isImperial
                ? t.utilities.toolInfoVehicleCostPerKmImperial
                : t.utilities.toolInfoVehicleCostPerKm
            }
            size="hero"
            className="border border-border-strong"
          />
        ) : (
          <div className="rounded-xl border border-dashed border-border p-4">
            <div className="flex items-center gap-3 min-w-0">
              <Mascot mood="shrug" interactive={false} showTip={false} className="w-8 sm:w-9 shrink-0" />
              <p className="min-w-0 flex-1 text-sm text-foreground-secondary break-words">
                {t.utilities.vehicleEnterKmHint}
              </p>
            </div>
          </div>
        )}
        <MetricTile
          label={t.utilities.vehicleCostTotalMonthly}
          value={fmt(result.totalMonthly)}
          sublabel={
            includeDepreciation
              ? t.utilities.vehicleCostTotalWithDepreciation
              : t.utilities.vehicleCostTotalWithoutDepreciation
          }
          className="border border-border-strong"
        />
        <div className="flex flex-col gap-2 min-w-0">
          <div
            aria-hidden="true"
            className="flex h-3 w-full overflow-hidden rounded-full bg-surface-subtle border border-border"
          >
            {barGroups.map((group) => (
              <div
                key={group.key}
                className={cn("h-full transition-all", group.segmentClassName)}
                style={{ width: `${pctOf(group.amount)}%` }}
              />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-foreground-secondary">
            {barGroups.map((group) => {
              const isDepreciationMuted =
                group.key === "depreciation" && !includeDepreciation;
              return (
                <span
                  key={group.key}
                  className={cn(
                    "flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 min-w-0 max-w-full",
                    isDepreciationMuted ? "opacity-60" : undefined,
                  )}
                >
                  <span
                    className={cn(
                      "w-2 h-2 rounded-full shrink-0",
                      group.dotClassName,
                    )}
                  />
                  <span className="break-words">{group.label}</span>
                  <span
                    className={cn(
                      "font-mono font-bold tnum break-words",
                      isDepreciationMuted
                        ? "text-foreground-secondary"
                        : "text-foreground",
                    )}
                  >
                    {isDepreciationMuted
                      ? t.utilities.vehicleDepreciationExcluded
                      : fmt(group.amount)}
                  </span>
                  <span className="break-words">
                    {formatPct(pctOf(group.amount))}
                  </span>
                </span>
              );
            })}
          </div>
        </div>
        <ul className="flex flex-col gap-2.5">
          {breakdownRows.map((row) => (
            <li
              key={row.key}
              className="glass-soft rounded-xl px-3.5 py-3 flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-3 min-w-0"
            >
              <div className="flex flex-col gap-1 min-w-0">
                <p className="text-sm font-bold text-foreground flex flex-wrap items-center gap-1 min-w-0">
                  <span className="min-w-0 break-words">{row.label}</span>
                  {row.info ? <InfoPopover text={row.info} /> : null}
                </p>
                <span className="text-[11px] text-foreground-secondary break-words">
                  {row.sublabel}
                </span>
              </div>
              <p className="text-sm font-extrabold font-mono tnum text-foreground break-words min-w-0 sm:text-right">
                {row.value}
              </p>
            </li>
          ))}
        </ul>
        <p className="text-[11px] text-foreground-secondary">
          {t.utilities.toolDisclaimerEstimate}
        </p>
        </div>
      </ToolSection>
    </ToolShell>
  );
}
