"use client";

import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import {
  CurrencySelect,
  MetricTile,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/i18n/language-context";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { roundMoney } from "@/lib/utils/currency";

const MAX_HORIZON_YEARS = 30;
const MAX_TENOR_MONTHS = 360;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function RentVsBuyView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const [currency, setCurrency] = useState("IDR");
  const [propertyPrice, setPropertyPrice] = useState("500000000");
  const [downPaymentPercent, setDownPaymentPercent] = useState("20");
  const [mortgageRate, setMortgageRate] = useState("8");
  const [tenorYears, setTenorYears] = useState("20");
  const [monthlyRent, setMonthlyRent] = useState("3000000");
  const [rentIncrease, setRentIncrease] = useState("3");
  const [appreciation, setAppreciation] = useState("5");
  const [maintenancePercent, setMaintenancePercent] = useState("1");
  const [horizonYears, setHorizonYears] = useState("10");
  const [screen, setScreen] = useState<"form" | "result">("form");

  const result = useMemo(() => {
    const price = Math.max(0, parseNumberInput(propertyPrice));
    const downPct = clamp(parseNumberInput(downPaymentPercent), 0, 100);
    const downPayment = roundMoney((price * downPct) / 100, currency);
    const principal = Math.max(0, roundMoney(price - downPayment, currency));
    const annualRatePercent = clamp(parseNumberInput(mortgageRate), 0, 100);
    const monthlyRate = annualRatePercent / 100 / 12;
    const tenorMonths = Math.min(
      MAX_TENOR_MONTHS,
      Math.max(0, Math.floor(parseNumberInput(tenorYears)) * 12),
    );
    const rentBase = Math.max(0, parseNumberInput(monthlyRent));
    const rentIncreasePercent = clamp(parseNumberInput(rentIncrease), 0, 100);
    const appreciationPercent = clamp(parseNumberInput(appreciation), 0, 100);
    const maintenancePct = clamp(parseNumberInput(maintenancePercent), 0, 100);
    const horizon = Math.min(
      MAX_HORIZON_YEARS,
      Math.max(0, Math.floor(parseNumberInput(horizonYears))),
    );

    // Monthly mortgage annuity (same reducing-balance formula as the loan simulator).
    let monthlyMortgage = 0;
    if (principal > 0 && tenorMonths >= 1) {
      let annuity: number;
      if (monthlyRate > 0) {
        const denominator = 1 - Math.pow(1 + monthlyRate, -tenorMonths);
        annuity =
          Number.isFinite(denominator) && denominator > 0
            ? (principal * monthlyRate) / denominator
            : principal / tenorMonths;
      } else {
        annuity = principal / tenorMonths;
      }
      monthlyMortgage = roundMoney(
        Number.isFinite(annuity) ? annuity : principal / tenorMonths,
        currency,
      );
    }

    const annualMaintenance = (price * maintenancePct) / 100;

    let balance = principal;
    let totalMortgagePaid = 0;
    let rentCumulative = 0;
    let maintenanceCumulative = 0;
    let breakEvenYear: number | null = null;
    let buyNetCostAtHorizon = 0;
    let rentCostAtHorizon = 0;
    let monthIndex = 0;

    for (let year = 1; year <= MAX_HORIZON_YEARS; year += 1) {
      const rentThisYear =
        rentBase * Math.pow(1 + rentIncreasePercent / 100, year - 1) * 12;
      rentCumulative = roundMoney(rentCumulative + rentThisYear, currency);
      maintenanceCumulative = roundMoney(
        maintenanceCumulative + annualMaintenance,
        currency,
      );

      for (let month = 0; month < 12; month += 1) {
        if (monthIndex < tenorMonths && balance > 0 && monthlyMortgage > 0) {
          const isLast = monthIndex === tenorMonths - 1;
          const interestPart = roundMoney(balance * monthlyRate, currency);
          let principalPaid: number;
          if (isLast) {
            principalPaid = balance;
          } else {
            principalPaid = roundMoney(monthlyMortgage - interestPart, currency);
            if (principalPaid < 0) principalPaid = 0;
            if (principalPaid > balance) principalPaid = balance;
          }
          const payment = roundMoney(principalPaid + interestPart, currency);
          balance = isLast ? 0 : roundMoney(balance - principalPaid, currency);
          totalMortgagePaid = roundMoney(totalMortgagePaid + payment, currency);
        }
        monthIndex += 1;
      }

      const futureHomeValue =
        price * Math.pow(1 + appreciationPercent / 100, year);
      const buyNetCost =
        downPayment +
        totalMortgagePaid +
        maintenanceCumulative -
        (futureHomeValue - balance);

      if (breakEvenYear === null && buyNetCost < rentCumulative) {
        breakEvenYear = year;
      }
      if (year === horizon) {
        buyNetCostAtHorizon = roundMoney(buyNetCost, currency);
        rentCostAtHorizon = rentCumulative;
      }
    }

    return {
      monthlyMortgage,
      buyNetCost: horizon >= 1 ? buyNetCostAtHorizon : 0,
      rentCost: horizon >= 1 ? rentCostAtHorizon : 0,
      breakEvenYear,
      horizonYears: horizon,
    };
  }, [
    propertyPrice,
    downPaymentPercent,
    mortgageRate,
    tenorYears,
    monthlyRent,
    rentIncrease,
    appreciation,
    maintenancePercent,
    horizonYears,
    currency,
  ]);

  const fmt = (value: number) => formatMoney(value, currency);
  const difference = roundMoney(result.buyNetCost - result.rentCost, currency);
  const breakEvenValue =
    result.breakEvenYear !== null
      ? String(result.breakEvenYear)
      : t.utilities.rentVsBuyBreakEvenAfterHorizon.replace(
          "{years}",
          String(result.horizonYears),
        );

  if (screen === "result") {
    return (
      <ToolShell
        title={t.utilities.rentVsBuyTitle}
        description={t.utilities.rentVsBuyDesc}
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
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="glass-soft rounded-xl p-4 flex flex-col gap-1.5 min-w-0">
              <p className="text-sm font-bold text-foreground truncate">
                {t.utilities.rentVsBuyBuyNetCost}
              </p>
              <p className="text-xl font-extrabold font-mono tnum text-foreground truncate">
                {fmt(result.buyNetCost)}
              </p>
              <p className="text-[11px] text-foreground-secondary truncate">
                {t.utilities.rentVsBuyMortgageMonthly}:{" "}
                <span className="font-mono font-bold tnum text-foreground">
                  {fmt(result.monthlyMortgage)}
                </span>
              </p>
            </div>
            <div className="glass-soft rounded-xl p-4 flex flex-col gap-1.5 min-w-0">
              <p className="text-sm font-bold text-foreground truncate">
                {t.utilities.rentVsBuyRentCost}
              </p>
              <p className="text-xl font-extrabold font-mono tnum text-foreground truncate">
                {fmt(result.rentCost)}
              </p>
              <p className="text-[11px] text-foreground-secondary truncate">
                {t.utilities.rentVsBuyMonthlyRent}:{" "}
                <span className="font-mono font-bold tnum text-foreground">
                  {fmt(Math.max(0, parseNumberInput(monthlyRent)))}
                </span>
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 mt-3">
            <MetricTile
              label={t.utilities.rentVsBuyDifference}
              value={fmt(difference)}
            />
            <MetricTile
              label={t.utilities.rentVsBuyBreakEvenYear}
              value={breakEvenValue}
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

  return (
    <ToolShell
      title={t.utilities.rentVsBuyTitle}
      description={t.utilities.rentVsBuyDesc}
    >
      <ToolSection>
        <div className="grid sm:grid-cols-2 gap-3">
          <Input
            label={t.utilities.rentVsBuyPropertyPrice}
            type="number"
            currency={currency}
            step="any"
            placeholder="0"
            value={propertyPrice}
            onChange={(e) => setPropertyPrice(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.rentVsBuyDownPaymentPercent}
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="0"
            value={downPaymentPercent}
            onChange={(e) => setDownPaymentPercent(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.rentVsBuyMortgageRate}
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="0"
            value={mortgageRate}
            onChange={(e) => setMortgageRate(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.rentVsBuyTenorYears}
            type="number"
            numberMode="decimal"
            numberDecimalScale={0}
            placeholder="0"
            value={tenorYears}
            onChange={(e) => setTenorYears(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.rentVsBuyMonthlyRent}
            type="number"
            currency={currency}
            step="any"
            placeholder="0"
            value={monthlyRent}
            onChange={(e) => setMonthlyRent(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.rentVsBuyRentIncrease}
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="0"
            value={rentIncrease}
            onChange={(e) => setRentIncrease(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.rentVsBuyAppreciation}
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="0"
            value={appreciation}
            onChange={(e) => setAppreciation(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.rentVsBuyMaintenance}
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="0"
            value={maintenancePercent}
            onChange={(e) => setMaintenancePercent(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.rentVsBuyHorizonYears}
            type="number"
            numberMode="decimal"
            numberDecimalScale={0}
            max={MAX_HORIZON_YEARS}
            placeholder="0"
            value={horizonYears}
            onChange={(e) => setHorizonYears(e.target.value)}
            className="font-mono tnum"
          />
          <CurrencySelect
            label={t.utilities.toolCurrencyLabel}
            value={currency}
            onChange={setCurrency}
          />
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
