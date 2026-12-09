"use client";

import { useMemo, useState } from "react";
import { useLanguage } from "@/lib/i18n/language-context";
import { roundMoney } from "@/lib/utils/currency";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { Input } from "@/components/ui/input";
import {
  CurrencySelect,
  FieldLabel,
  MetricTile,
  ToolSection,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { cn } from "@/lib/utils/cn";

type LoanMode = "flat" | "reducing";

interface ScheduleRow {
  month: number;
  payment: number;
  interest: number;
  principal: number;
  balance: number;
}

/** Tenor is floored and capped so the amortization table stays renderable. */
const MAX_TENOR_MONTHS = 360;

export function LoanSimulatorView() {
  const { t } = useLanguage();
  const [currency, setCurrency] = useState("IDR");
  const [principal, setPrincipal] = useState("10000000");
  const [annualRate, setAnnualRate] = useState("12");
  const [tenorMonths, setTenorMonths] = useState("12");
  const [upfrontFee, setUpfrontFee] = useState("0");
  const [mode, setMode] = useState<LoanMode>("reducing");

  const result = useMemo(() => {
    const principalAmount = roundMoney(
      Math.max(0, parseNumberInput(principal)),
      currency,
    );
    const fee = roundMoney(Math.max(0, parseNumberInput(upfrontFee)), currency);
    const monthlyRate = Math.max(0, parseNumberInput(annualRate)) / 100 / 12;
    const months = Math.min(
      MAX_TENOR_MONTHS,
      Math.max(0, Math.floor(parseNumberInput(tenorMonths))),
    );

    const schedule: ScheduleRow[] = [];
    let totalInterest = 0;

    if (months >= 1 && principalAmount > 0) {
      if (mode === "flat") {
        const principalPart = roundMoney(principalAmount / months, currency);
        const interestPart = roundMoney(principalAmount * monthlyRate, currency);
        let balance = principalAmount;
        for (let month = 1; month <= months; month += 1) {
          const isLast = month === months;
          const principalPaid = isLast
            ? balance
            : Math.min(principalPart, balance);
          const payment = roundMoney(principalPaid + interestPart, currency);
          balance = isLast ? 0 : roundMoney(balance - principalPaid, currency);
          totalInterest = roundMoney(totalInterest + interestPart, currency);
          schedule.push({
            month,
            payment,
            interest: interestPart,
            principal: principalPaid,
            balance,
          });
        }
      } else {
        // Reducing balance: fixed annuity payment, interest on remaining
        // balance; the final row absorbs any rounding residual to exactly 0.
        let annuity: number;
        if (monthlyRate > 0) {
          const denominator = 1 - Math.pow(1 + monthlyRate, -months);
          annuity =
            Number.isFinite(denominator) && denominator > 0
              ? (principalAmount * monthlyRate) / denominator
              : principalAmount / months;
        } else {
          annuity = principalAmount / months;
        }
        const pmt = roundMoney(
          Number.isFinite(annuity) ? annuity : principalAmount / months,
          currency,
        );

        let balance = principalAmount;
        for (let month = 1; month <= months; month += 1) {
          const isLast = month === months;
          const interestPart = roundMoney(balance * monthlyRate, currency);
          let principalPaid: number;
          if (isLast) {
            principalPaid = balance;
          } else {
            principalPaid = roundMoney(pmt - interestPart, currency);
            if (principalPaid < 0) principalPaid = 0;
            if (principalPaid > balance) principalPaid = balance;
          }
          const payment = roundMoney(principalPaid + interestPart, currency);
          balance = isLast ? 0 : roundMoney(balance - principalPaid, currency);
          totalInterest = roundMoney(totalInterest + interestPart, currency);
          schedule.push({
            month,
            payment,
            interest: interestPart,
            principal: principalPaid,
            balance,
          });
        }
      }
    }

    const totalInterestRounded = roundMoney(totalInterest, currency);
    return {
      schedule,
      totalInterest: totalInterestRounded,
      totalPayable:
        schedule.length > 0
          ? roundMoney(principalAmount + totalInterestRounded + fee, currency)
          : 0,
      upfrontFee: fee,
      monthlyInstallment: schedule[0]?.payment ?? null,
    };
  }, [principal, annualRate, tenorMonths, upfrontFee, mode, currency]);

  const formatMoney = useUtilityMoney();
  const fmt = (value: number) => formatMoney(value, currency);

  const modeOptions: Array<{ value: LoanMode; label: string }> = [
    { value: "flat", label: t.utilities.loanSimulatorModeFlat },
    { value: "reducing", label: t.utilities.loanSimulatorModeReducing },
  ];

  return (
    <ToolShell
      title={t.utilities.loanSimulatorTitle}
      description={t.utilities.loanSimulatorDesc}
    >
      <ToolSection>
        <div className="grid sm:grid-cols-2 gap-3">
          <Input
            label={t.utilities.loanSimulatorPrincipal}
            type="number"
            currency={currency}
            step="any"
            placeholder="0"
            value={principal}
            onChange={(e) => setPrincipal(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.loanSimulatorAnnualRate}
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="0"
            value={annualRate}
            onChange={(e) => setAnnualRate(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.toolTenorMonthsLabel}
            type="number"
            numberMode="decimal"
            placeholder="0"
            value={tenorMonths}
            onChange={(e) => setTenorMonths(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.loanSimulatorUpfrontFee}
            type="number"
            currency={currency}
            step="any"
            placeholder="0"
            value={upfrontFee}
            onChange={(e) => setUpfrontFee(e.target.value)}
            className="font-mono tnum"
          />
          <CurrencySelect
            label={t.utilities.toolCurrencyLabel}
            value={currency}
            onChange={setCurrency}
          />
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel>{t.utilities.loanSimulatorMode}</FieldLabel>
            <div
              role="group"
              aria-label={t.utilities.loanSimulatorMode}
              className="glass-soft rounded-xl p-1 grid grid-cols-2 gap-1 min-w-0"
            >
              {modeOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={mode === option.value}
                  onClick={() => setMode(option.value)}
                  className={cn(
                    "px-3 py-2 rounded-lg text-xs font-bold cursor-pointer truncate transition-colors",
                    mode === option.value
                      ? "bg-foreground text-foreground-inverse"
                      : "text-foreground-secondary hover:text-foreground",
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </ToolSection>

      <ToolSection title={t.utilities.toolResultLabel}>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          <MetricTile
            label={t.utilities.loanSimulatorMonthly}
            value={
              result.monthlyInstallment != null
                ? fmt(result.monthlyInstallment)
                : "—"
            }
            sublabel={
              mode === "reducing" ? t.utilities.loanSimulatorFirstMonth : undefined
            }
          />
          <MetricTile
            label={t.utilities.loanSimulatorTotalInterest}
            value={fmt(result.totalInterest)}
          />
          <MetricTile
            label={t.utilities.loanSimulatorUpfrontFee}
            value={fmt(result.upfrontFee)}
          />
          <MetricTile
            label={t.utilities.loanSimulatorTotalPayable}
            value={fmt(result.totalPayable)}
          />
        </div>
        <p className="text-[11px] text-foreground-secondary">
          {t.utilities.toolDisclaimerEstimate}
        </p>
      </ToolSection>

      <ToolSection title={t.utilities.loanSimulatorSchedule}>
        {result.schedule.length > 0 ? (
          <div className="overflow-auto max-h-80 rounded-xl glass-soft">
            <table className="w-full min-w-[540px] text-left text-xs">
              <caption className="sr-only">
                {t.utilities.loanSimulatorSchedule}
              </caption>
              <thead>
                <tr className="text-foreground-secondary">
                  <th
                    scope="col"
                    className="sticky top-0 bg-surface px-3 py-2 text-[10px] font-bold uppercase tracking-wider"
                  >
                    {t.tags.analyticsMonth}
                  </th>
                  <th
                    scope="col"
                    className="sticky top-0 bg-surface px-3 py-2 text-right text-[10px] font-bold uppercase tracking-wider"
                  >
                    {t.auditLog.modules.debtPayments}
                  </th>
                  <th
                    scope="col"
                    className="sticky top-0 bg-surface px-3 py-2 text-right text-[10px] font-bold uppercase tracking-wider"
                  >
                    {t.utilities.loanSimulatorInterest}
                  </th>
                  <th
                    scope="col"
                    className="sticky top-0 bg-surface px-3 py-2 text-right text-[10px] font-bold uppercase tracking-wider"
                  >
                    {t.common.principal}
                  </th>
                  <th
                    scope="col"
                    className="sticky top-0 bg-surface px-3 py-2 text-right text-[10px] font-bold uppercase tracking-wider"
                  >
                    {t.utilities.loanSimulatorBalance}
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.schedule.map((row) => (
                  <tr key={row.month} className="border-t border-border">
                    <td className="px-3 py-2 font-mono tnum text-foreground-secondary">
                      {row.month}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tnum font-bold text-foreground">
                      {fmt(row.payment)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tnum text-foreground">
                      {fmt(row.interest)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tnum text-foreground">
                      {fmt(row.principal)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tnum text-foreground-secondary">
                      {fmt(row.balance)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-[11px] text-foreground-secondary">—</p>
        )}
      </ToolSection>
    </ToolShell>
  );
}
