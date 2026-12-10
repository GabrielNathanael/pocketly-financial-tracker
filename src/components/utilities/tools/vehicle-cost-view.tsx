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
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { roundMoney } from "@/lib/utils/currency";
import { cn } from "@/lib/utils/cn";

export function VehicleCostView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const [currency, setCurrency] = useState("IDR");
  const [monthlyKm, setMonthlyKm] = useState("1000");
  const [consumption, setConsumption] = useState("12");
  const [fuelPrice, setFuelPrice] = useState("10000");
  const [serviceYearly, setServiceYearly] = useState("2000000");
  const [taxYearly, setTaxYearly] = useState("2500000");
  const [insuranceYearly, setInsuranceYearly] = useState("3000000");
  const [partsYearly, setPartsYearly] = useState("1000000");
  const [parkingTollMonthly, setParkingTollMonthly] = useState("300000");
  const [includeDepreciation, setIncludeDepreciation] = useState(false);
  const [buyPrice, setBuyPrice] = useState("150000000");
  const [currentValue, setCurrentValue] = useState("120000000");
  const [monthsOwned, setMonthsOwned] = useState("24");

  const result = useMemo(() => {
    const km = Math.max(0, parseNumberInput(monthlyKm));
    const kmPerLiter = Math.max(0, parseNumberInput(consumption));
    const pricePerLiter = Math.max(0, parseNumberInput(fuelPrice));
    const fuelMonthly =
      kmPerLiter > 0 ? (km / kmPerLiter) * pricePerLiter : 0;
    const serviceMonthly = Math.max(0, parseNumberInput(serviceYearly)) / 12;
    const taxMonthly = Math.max(0, parseNumberInput(taxYearly)) / 12;
    const insuranceMonthly =
      Math.max(0, parseNumberInput(insuranceYearly)) / 12;
    const partsMonthly = Math.max(0, parseNumberInput(partsYearly)) / 12;
    const parkingMonthly = Math.max(0, parseNumberInput(parkingTollMonthly));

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
      serviceMonthly: roundMoney(serviceMonthly, currency),
      taxMonthly: roundMoney(taxMonthly, currency),
      insuranceMonthly: roundMoney(insuranceMonthly, currency),
      partsMonthly: roundMoney(partsMonthly, currency),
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

  return (
    <ToolShell
      title={t.utilities.vehicleCostTitle}
      description={t.utilities.vehicleCostDesc}
    >
      <ToolSection>
        <div className="grid sm:grid-cols-2 gap-3">
          <Input
            label={t.utilities.vehicleCostMonthlyKm}
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="0"
            value={monthlyKm}
            onChange={(e) => setMonthlyKm(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.vehicleCostConsumption}
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="0"
            value={consumption}
            onChange={(e) => setConsumption(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.vehicleCostFuelPrice}
            type="number"
            currency={currency}
            step="any"
            placeholder="0"
            value={fuelPrice}
            onChange={(e) => setFuelPrice(e.target.value)}
            className="font-mono tnum"
          />
          <CurrencySelect
            label={t.utilities.toolCurrencyLabel}
            value={currency}
            onChange={setCurrency}
          />
          <Input
            label={t.utilities.vehicleCostServiceYearly}
            type="number"
            currency={currency}
            step="any"
            placeholder="0"
            value={serviceYearly}
            onChange={(e) => setServiceYearly(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.vehicleCostTaxYearly}
            type="number"
            currency={currency}
            step="any"
            placeholder="0"
            value={taxYearly}
            onChange={(e) => setTaxYearly(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.vehicleCostInsuranceYearly}
            type="number"
            currency={currency}
            step="any"
            placeholder="0"
            value={insuranceYearly}
            onChange={(e) => setInsuranceYearly(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.vehicleCostPartsYearly}
            type="number"
            currency={currency}
            step="any"
            placeholder="0"
            value={partsYearly}
            onChange={(e) => setPartsYearly(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.vehicleCostParkingTollMonthly}
            type="number"
            currency={currency}
            step="any"
            placeholder="0"
            value={parkingTollMonthly}
            onChange={(e) => setParkingTollMonthly(e.target.value)}
            className="font-mono tnum"
          />
          <div className="flex items-center justify-between gap-3 min-w-0">
            <FieldLabel>{t.utilities.vehicleCostIncludeDepreciation}</FieldLabel>
            <button
              type="button"
              role="switch"
              aria-checked={includeDepreciation}
              aria-label={t.utilities.vehicleCostIncludeDepreciation}
              onClick={() => setIncludeDepreciation((value) => !value)}
              className={cn(
                "relative w-11 h-6 rounded-full shrink-0 cursor-pointer transition-colors border border-border",
                includeDepreciation ? "bg-foreground" : "bg-surface-subtle",
              )}
            >
              <span
                className={cn(
                  "absolute top-1/2 -translate-y-1/2 h-5 w-5 rounded-full bg-surface shadow transition-all",
                  includeDepreciation ? "left-[22px]" : "left-0.5",
                )}
              />
            </button>
          </div>
          {includeDepreciation ? (
            <>
              <Input
                label={t.utilities.vehicleCostBuyPrice}
                type="number"
                currency={currency}
                step="any"
                placeholder="0"
                value={buyPrice}
                onChange={(e) => setBuyPrice(e.target.value)}
                className="font-mono tnum"
              />
              <Input
                label={t.utilities.vehicleCostCurrentValue}
                type="number"
                currency={currency}
                step="any"
                placeholder="0"
                value={currentValue}
                onChange={(e) => setCurrentValue(e.target.value)}
                className="font-mono tnum"
              />
              <Input
                label={t.utilities.vehicleCostMonthsOwned}
                type="number"
                numberMode="decimal"
                numberDecimalScale={0}
                placeholder="0"
                value={monthsOwned}
                onChange={(e) => setMonthsOwned(e.target.value)}
                className="font-mono tnum"
              />
            </>
          ) : null}
        </div>
      </ToolSection>

      <ToolSection title={t.utilities.toolResultLabel}>
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-2">
          <MetricTile
            label={t.utilities.vehicleCostFuelMonthly}
            value={fmt(result.fuelMonthly)}
          />
          <MetricTile
            label={t.utilities.vehicleCostServiceMonthly}
            value={fmt(result.serviceMonthly)}
          />
          <MetricTile
            label={t.utilities.vehicleCostTaxMonthly}
            value={fmt(result.taxMonthly)}
          />
          <MetricTile
            label={t.utilities.vehicleCostInsuranceMonthly}
            value={fmt(result.insuranceMonthly)}
          />
          <MetricTile
            label={t.utilities.vehicleCostPartsMonthly}
            value={fmt(result.partsMonthly)}
          />
          <MetricTile
            label={t.utilities.vehicleCostParkingMonthly}
            value={fmt(result.parkingMonthly)}
          />
          <MetricTile
            label={t.utilities.vehicleCostDepreciationMonthly}
            value={
              result.depreciationMonthly !== null
                ? fmt(result.depreciationMonthly)
                : "—"
            }
          />
          <MetricTile
            label={t.utilities.vehicleCostTotalMonthly}
            value={fmt(result.totalMonthly)}
            className="border border-border-strong"
          />
          <MetricTile
            label={t.utilities.vehicleCostPerKm}
            value={
              result.costPerKm !== null ? fmt(result.costPerKm) : "—"
            }
            className="border border-border-strong"
          />
        </div>
        <p className="text-[11px] text-foreground-secondary">
          {t.utilities.toolDisclaimerEstimate}
        </p>
      </ToolSection>
    </ToolShell>
  );
}
