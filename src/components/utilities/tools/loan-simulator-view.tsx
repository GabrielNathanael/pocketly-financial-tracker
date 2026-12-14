"use client";

import { useMemo, useState } from "react";
import { ChevronDown, X } from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";
import { roundMoney } from "@/lib/utils/currency";
import { clampPercent, parseNumberInput } from "@/lib/utilities/tool-math";
import { cn } from "@/lib/utils/cn";
import { getDebtsForList, type DebtListItem } from "@/actions/debts";
import { installmentRemaining } from "@/lib/debts/debt-schedule";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { BottomSheet } from "@/components/ui/bottom-sheet";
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
import { SegmentedSwitch } from "@/components/ui/segmented-switch";

type LoanMode = "flat" | "reducing";

interface ScheduleRow {
  month: number;
  payment: number;
  interest: number;
  principal: number;
  balance: number;
}

interface LoanComputation {
  schedule: ScheduleRow[];
  totalInterest: number;
  totalPayable: number;
  upfrontFee: number;
  monthlyInstallment: number | null;
  lastPayment: number | null;
}

interface ScheduleYearGroup {
  year: number;
  rows: ScheduleRow[];
  totalPayments: number;
  endBalance: number;
}

interface LoadedDebtProvenance {
  name: string;
  principal: string;
  annualRate: string;
  tenorMonths: string;
  upfrontFee: string;
}

/** Tenor is floored and capped so the amortization table stays renderable. */
const MAX_TENOR_MONTHS = 360;
const TENOR_PRESETS = [6, 12, 24, 36, 60];

function formatTrimmedNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return String(Number(value.toFixed(2)));
}

function toInputString(value: unknown): string {
  const num = Number(value);
  return Number.isFinite(num) ? String(num) : "0";
}

function computeLoan(params: {
  mode: LoanMode;
  principalAmount: number;
  fee: number;
  monthlyRate: number;
  months: number;
  currency: string;
}): LoanComputation {
  const { mode, principalAmount, fee, monthlyRate, months, currency } = params;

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
    lastPayment: schedule[schedule.length - 1]?.payment ?? null,
  };
}

export function LoanSimulatorView() {
  const { t } = useLanguage();
  const [currency, setCurrency] = useState("IDR");
  const [principal, setPrincipal] = useState("10000000");
  const [annualRate, setAnnualRate] = useState("12");
  const [tenorMonths, setTenorMonths] = useState("12");
  const [upfrontFee, setUpfrontFee] = useState("0");
  const [mode, setMode] = useState<LoanMode>("reducing");

  const [debtsSheetOpen, setDebtsSheetOpen] = useState(false);
  const [debts, setDebts] = useState<DebtListItem[] | null>(null);
  const [debtsLoading, setDebtsLoading] = useState(false);
  const [provenance, setProvenance] = useState<LoadedDebtProvenance | null>(
    null,
  );
  const [expandedYears, setExpandedYears] = useState<Set<number>>(new Set());

  const computed = useMemo(() => {
    const principalAmount = roundMoney(
      Math.max(0, parseNumberInput(principal)),
      currency,
    );
    const fee = roundMoney(Math.max(0, parseNumberInput(upfrontFee)), currency);
    const monthlyRate = clampPercent(parseNumberInput(annualRate)) / 100 / 12;
    const months = Math.min(
      MAX_TENOR_MONTHS,
      Math.max(0, Math.floor(parseNumberInput(tenorMonths))),
    );
    const isValid = principalAmount > 0 && months >= 1;

    if (!isValid) {
      return { isValid, principalAmount, fee, months, flat: null, reducing: null };
    }
    return {
      isValid,
      principalAmount,
      fee,
      months,
      flat: computeLoan({
        mode: "flat",
        principalAmount,
        fee,
        monthlyRate,
        months,
        currency,
      }),
      reducing: computeLoan({
        mode: "reducing",
        principalAmount,
        fee,
        monthlyRate,
        months,
        currency,
      }),
    };
  }, [principal, annualRate, tenorMonths, upfrontFee, currency]);

  const flatResult = computed.flat;
  const reducingResult = computed.reducing;
  const activeResult = mode === "flat" ? flatResult : reducingResult;

  const formatMoney = useUtilityMoney();
  const fmt = (value: number) => formatMoney(value, currency);

  const modeOptions: Array<{ value: LoanMode; label: string }> = [
    { value: "flat", label: t.utilities.loanSimulatorModeFlat },
    { value: "reducing", label: t.utilities.loanSimulatorModeReducing },
  ];

  const activeDebts = useMemo(
    () =>
      (debts ?? []).filter(
        (debt) => debt.status === "active" && debt.type === "debt",
      ),
    [debts],
  );

  const provenanceEdited =
    provenance !== null &&
    (principal !== provenance.principal ||
      annualRate !== provenance.annualRate ||
      tenorMonths !== provenance.tenorMonths ||
      upfrontFee !== provenance.upfrontFee);

  const handleOpenDebtsSheet = async () => {
    setDebtsSheetOpen(true);
    if (debts !== null || debtsLoading) return;
    setDebtsLoading(true);
    try {
      setDebts(await getDebtsForList());
    } catch {
      setDebts([]);
    } finally {
      setDebtsLoading(false);
    }
  };

  const applyDebt = (debt: DebtListItem) => {
    const nextRate = toInputString(debt.interest_rate_percent);
    const nextFee = toInputString(debt.upfront_fee_amount);
    // The picker lists the outstanding balance, so load the same: remaining
    // principal over the installments that are still unpaid. Debts without a
    // schedule keep the current tenor.
    const installmentCount = debt.installments?.length ?? 0;
    const remainingInstallments =
      debt.installments?.filter((inst) => installmentRemaining(inst).total > 0)
        .length ?? 0;
    const remainingPrincipal = Number(debt.remaining_amount);
    const useRemaining =
      Number.isFinite(remainingPrincipal) && remainingPrincipal > 0;
    const nextPrincipal = toInputString(
      useRemaining ? remainingPrincipal : debt.initial_amount,
    );
    const nextTenor =
      remainingInstallments > 0
        ? String(remainingInstallments)
        : installmentCount > 0
          ? String(installmentCount)
          : tenorMonths;

    setCurrency(debt.currency);
    setPrincipal(nextPrincipal);
    setAnnualRate(nextRate);
    setUpfrontFee(nextFee);
    setTenorMonths(nextTenor);
    setMode("reducing");
    setProvenance({
      name: debt.counterparty_name,
      principal: nextPrincipal,
      annualRate: nextRate,
      tenorMonths: nextTenor,
      upfrontFee: nextFee,
    });
    setExpandedYears(new Set());
    setDebtsSheetOpen(false);
  };

  // Same cap the schedule uses, so the years hint matches the computed table.
  const tenorMonthsValue = Math.min(
    MAX_TENOR_MONTHS,
    Math.max(0, Math.floor(parseNumberInput(tenorMonths))),
  );
  const tenorYearsText =
    tenorMonthsValue >= 1
      ? t.utilities.loanSimulatorTenorYears.replace(
          "{years}",
          formatTrimmedNumber(tenorMonthsValue / 12),
        )
      : null;

  const interestOfPrincipalText =
    activeResult && computed.principalAmount > 0
      ? t.utilities.loanSimulatorInterestOfPrincipal.replace(
          "{percent}",
          `${formatTrimmedNumber(
            (activeResult.totalInterest / computed.principalAmount) * 100,
          )}%`,
        )
      : null;

  const lastMonthSublabel =
    mode === "reducing" &&
    activeResult &&
    activeResult.lastPayment != null &&
    activeResult.monthlyInstallment != null &&
    activeResult.lastPayment !== activeResult.monthlyInstallment
      ? t.utilities.loanSimulatorLastMonth.replace(
          "{amount}",
          fmt(activeResult.lastPayment),
        )
      : undefined;

  const scheduleYears = useMemo<ScheduleYearGroup[]>(() => {
    if (!activeResult || activeResult.schedule.length === 0) return [];
    const groups: ScheduleYearGroup[] = [];
    for (const row of activeResult.schedule) {
      const year = Math.floor((row.month - 1) / 12) + 1;
      const last = groups[groups.length - 1];
      if (last && last.year === year) {
        last.rows.push(row);
        last.totalPayments = roundMoney(last.totalPayments + row.payment, currency);
        last.endBalance = row.balance;
      } else {
        groups.push({
          year,
          rows: [row],
          totalPayments: row.payment,
          endBalance: row.balance,
        });
      }
    }
    return groups;
  }, [activeResult, currency]);

  const toggleYear = (year: number) => {
    setExpandedYears((prev) => {
      const next = new Set(prev);
      if (next.has(year)) {
        next.delete(year);
      } else {
        next.add(year);
      }
      return next;
    });
  };

  const showResults = computed.isValid && activeResult !== null;

  return (
    <ToolShell
      title={t.utilities.loanSimulatorTitle}
      description={t.utilities.loanSimulatorDesc}
    >
      <ToolSection>
        <div className="flex flex-col gap-3 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.loanSimulatorFromMyDebt}
          </h3>
          <div className="flex flex-col gap-2 min-w-0">
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => void handleOpenDebtsSheet()}
            >
              {t.utilities.loanSimulatorFromMyDebt}
            </Button>
            {provenance ? (
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <span className="inline-flex max-w-full min-w-0 items-start gap-1.5 rounded-2xl glass-soft px-2.5 py-1 text-[11px] font-semibold text-foreground">
                  <span className="min-w-0 whitespace-normal break-words leading-snug">
                    {provenance.name}
                    {provenanceEdited
                      ? ` ${t.utilities.loanSimulatorEditedSuffix}`
                      : ""}
                  </span>
                  <button
                    type="button"
                    onClick={() => setProvenance(null)}
                    aria-label={t.common.close}
                    className="inline-flex h-8 w-8 -my-2 -mr-2 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground-secondary hover:text-foreground"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-border pt-4 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.loanSimulatorDetailSection}
          </h3>
          <div className="grid sm:grid-cols-2 gap-3">
            <CurrencySelect
              label={t.utilities.toolCurrencyLabel}
              info={t.utilities.toolInfoLoanCurrency}
              value={currency}
              onChange={setCurrency}
            />
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoLoanPrincipal}>
                {t.utilities.loanSimulatorPrincipal}
              </FieldLabel>
              <Input
                type="number"
                currency={currency}
                step="any"
                placeholder="0"
                value={principal}
                onChange={(e) => setPrincipal(e.target.value)}
                aria-label={t.utilities.loanSimulatorPrincipal}
                className="font-mono tnum"
              />
            </div>
          <div className="sm:col-span-2 flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.toolInfoLoanMode}>
              {t.utilities.loanSimulatorMode}
            </FieldLabel>
            <SegmentedSwitch
              ariaLabel={t.utilities.loanSimulatorMode}
              layout="grid"
              gridColumnsClassName="grid-cols-2"
              containerClassName="glass-soft rounded-xl w-full min-w-0"
              buttonClassName="min-w-0 whitespace-normal break-words px-2 py-2 text-center leading-tight sm:px-3"
              value={mode}
              onChange={(value) => setMode(value as LoanMode)}
              options={modeOptions}
            />
            <p className="text-[11px] leading-relaxed text-foreground-secondary">
              {mode === "flat"
                ? t.utilities.loanSimulatorFlatExplanation
                : t.utilities.loanSimulatorReducingExplanation}
            </p>
          </div>
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.toolInfoLoanRateBasis}>
              {t.utilities.loanSimulatorAnnualRate}
            </FieldLabel>
            <Input
              type="number"
              numberMode="decimal"
              step="any"
              placeholder="0"
              value={annualRate}
              onChange={(e) => setAnnualRate(e.target.value)}
              aria-label={t.utilities.loanSimulatorAnnualRate}
              className="font-mono tnum"
            />
          </div>
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.toolInfoLoanTenor}>
              {t.utilities.toolTenorMonthsLabel}
            </FieldLabel>
            <Input
              type="number"
              numberMode="decimal"
              placeholder="0"
              value={tenorMonths}
              onChange={(e) => setTenorMonths(e.target.value)}
              aria-label={t.utilities.toolTenorMonthsLabel}
              className="font-mono tnum"
            />
            {tenorYearsText ? (
              <p className="text-[11px] text-foreground-secondary">
                {tenorYearsText}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-1.5">
              {TENOR_PRESETS.map((preset) => {
                const isActive = tenorMonthsValue === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setTenorMonths(String(preset))}
                    className={cn(
                      "inline-flex min-h-8 cursor-pointer items-center rounded-full border px-3 py-1.5 text-[11px] font-bold transition-colors",
                      isActive
                        ? "border-border-strong bg-surface text-foreground"
                        : "glass-soft border-transparent text-foreground-secondary hover:text-foreground",
                    )}
                  >
                    {preset}
                  </button>
                );
              })}
            </div>
          </div>
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoLoanUpfrontFee}>
                {t.utilities.loanSimulatorUpfrontFee}
              </FieldLabel>
              <Input
                type="number"
                currency={currency}
                step="any"
                placeholder="0"
                value={upfrontFee}
                onChange={(e) => setUpfrontFee(e.target.value)}
                aria-label={t.utilities.loanSimulatorUpfrontFee}
                className="font-mono tnum"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-4 border-t border-border pt-4 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.toolResultLabel}
          </h3>
        {showResults && activeResult ? (
          <>
            <MetricTile
              size="hero"
              label={t.utilities.loanSimulatorMonthly}
              value={fmt(activeResult.monthlyInstallment ?? 0)}
              sublabel={lastMonthSublabel}
              info={t.utilities.toolInfoLoanMonthly}
            />
            <div className="glass-soft rounded-xl p-4 flex flex-col gap-2.5 min-w-0">
              <div className="flex flex-col gap-0.5 min-w-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                <span className="min-w-0 whitespace-normal break-words text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.utilities.loanSimulatorPrincipal}
                </span>
                <span className="min-w-0 break-words font-mono tnum text-sm font-bold text-foreground sm:text-right">
                  {fmt(computed.principalAmount)}
                </span>
              </div>
              <div className="flex flex-col gap-0.5 min-w-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                <span className="flex flex-col min-w-0">
                  <span className="whitespace-normal break-words text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                    {t.utilities.loanSimulatorTotalInterest}
                  </span>
                  {interestOfPrincipalText ? (
                    <span className="whitespace-normal break-words text-[11px] text-foreground-secondary">
                      {interestOfPrincipalText}
                    </span>
                  ) : null}
                </span>
                <span className="min-w-0 break-words font-mono tnum text-sm font-bold text-foreground sm:text-right">
                  {fmt(activeResult.totalInterest)}
                </span>
              </div>
              <div className="flex flex-col gap-0.5 min-w-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                <span className="min-w-0 whitespace-normal break-words text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.utilities.loanSimulatorUpfrontFee}
                </span>
                <span className="min-w-0 break-words font-mono tnum text-sm font-bold text-foreground sm:text-right">
                  {fmt(activeResult.upfrontFee)}
                </span>
              </div>
              <div className="flex flex-col gap-0.5 min-w-0 border-t border-border pt-2.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                <span className="flex min-w-0 flex-wrap items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                  <span className="whitespace-normal break-words">{t.utilities.loanSimulatorTotalPayable}</span>
                  <InfoPopover text={t.utilities.toolInfoLoanFee} />
                </span>
                <span className="min-w-0 break-words font-mono tnum text-base font-extrabold text-foreground sm:text-right">
                  {fmt(activeResult.totalPayable)}
                </span>
              </div>
            </div>
            <div className="flex flex-col gap-2">
              {(["flat", "reducing"] as LoanMode[]).map((modeValue) => {
                const modeResult =
                  modeValue === "flat" ? flatResult : reducingResult;
                if (!modeResult) return null;
                const isActive = modeValue === mode;
                return (
                  <button
                    key={modeValue}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setMode(modeValue)}
                    className={cn(
                      "w-full cursor-pointer rounded-xl border px-3.5 py-2.5 text-left transition-colors glass-soft",
                      isActive
                        ? "border-border-strong bg-surface text-foreground"
                        : "border-transparent text-foreground-secondary hover:text-foreground",
                    )}
                  >
                    <span className="flex flex-col gap-0.5 min-w-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                      <span className="min-w-0 whitespace-normal break-words text-xs font-bold">
                        {modeValue === "flat"
                          ? t.utilities.loanSimulatorModeFlat
                          : t.utilities.loanSimulatorModeReducing}
                      </span>
                      <span className="min-w-0 break-words font-mono tnum text-sm font-bold text-foreground sm:text-right">
                        {fmt(modeResult.monthlyInstallment ?? 0)}
                      </span>
                    </span>
                    <span className="mt-0.5 flex flex-col gap-0.5 min-w-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                      <span className="min-w-0 whitespace-normal break-words text-[11px] text-foreground-secondary">
                        {t.utilities.loanSimulatorTotalInterest}
                      </span>
                      <span className="min-w-0 break-words font-mono tnum text-[11px] text-foreground-secondary sm:text-right">
                        {fmt(modeResult.totalInterest)}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.toolDisclaimerEstimate}
            </p>
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-3 min-w-0 glass-soft rounded-xl p-4">
            <Mascot mood="shrug" interactive={false} showTip={false} className="w-12 h-12 shrink-0" />
            <p className="min-w-0 flex-[1_1_10rem] break-words text-sm leading-relaxed text-foreground-secondary">
              {t.utilities.loanSimulatorInvalidHint}
            </p>
          </div>
        )}
        </div>

        {showResults && activeResult && scheduleYears.length > 0 ? (
          <div className="flex flex-col gap-3 border-t border-border pt-4 min-w-0">
            <div className="flex items-center gap-1">
              <h3 className="text-sm font-bold text-foreground">
                {t.utilities.loanSimulatorSchedule}
              </h3>
              <InfoPopover text={t.utilities.toolInfoLoanSchedule} />
            </div>
            <div className="flex flex-col gap-2">
            {scheduleYears.map((group) => {
              const isOpen = expandedYears.has(group.year);
              return (
                <div
                  key={group.year}
                  className="glass-soft rounded-xl px-3.5 py-3 min-w-0"
                >
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => toggleYear(group.year)}
                    className="flex w-full flex-wrap cursor-pointer items-center justify-between gap-3 text-left"
                  >
                    <span className="flex min-w-0 flex-[1_1_7rem] flex-col">
                      <span className="whitespace-normal break-words text-sm font-bold text-foreground">
                        {t.utilities.loanSimulatorYearLabel.replace(
                          "{year}",
                          String(group.year),
                        )}
                      </span>
                      <span className="whitespace-normal break-words text-[11px] text-foreground-secondary">
                        {t.utilities.loanSimulatorBalance}{" "}
                        {fmt(group.endBalance)}
                      </span>
                    </span>
                    <span className="ml-auto flex min-w-0 items-center gap-2">
                      <span className="min-w-0 break-words text-right font-mono tnum text-sm font-bold text-foreground">
                        {fmt(group.totalPayments)}
                      </span>
                      <ChevronDown
                        className={cn(
                          "h-4 w-4 shrink-0 text-foreground-secondary transition-transform",
                          isOpen && "rotate-180",
                        )}
                      />
                    </span>
                  </button>
                  {isOpen ? (
                    <div className="mt-2 flex flex-col min-w-0">
                      {group.rows.map((row) => (
                        <div
                          key={row.month}
                          className="border-t border-border py-2 min-w-0"
                        >
                          <div className="flex flex-col gap-0.5 min-w-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                            <span className="min-w-0 whitespace-normal break-words text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                              {t.tags.analyticsMonth} {row.month}
                            </span>
                            <span className="min-w-0 break-words font-mono tnum text-sm font-bold text-foreground sm:text-right">
                              {fmt(row.payment)}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 min-w-0">
                            <span className="min-w-0 break-words whitespace-normal font-mono tnum text-[11px] text-foreground-secondary">
                              {t.utilities.loanSimulatorInterest}{" "}
                              {fmt(row.interest)}
                            </span>
                            <span className="min-w-0 break-words whitespace-normal font-mono tnum text-[11px] text-foreground-secondary">
                              {t.common.principal} {fmt(row.principal)}
                            </span>
                            <span className="min-w-0 break-words whitespace-normal font-mono tnum text-[11px] text-foreground-secondary">
                              {t.utilities.loanSimulatorBalance}{" "}
                              {fmt(row.balance)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
            </div>
          </div>
        ) : null}
      </ToolSection>

      <BottomSheet
        isOpen={debtsSheetOpen}
        onClose={() => setDebtsSheetOpen(false)}
        title={t.utilities.loanSimulatorFromMyDebt}
      >
        {debtsLoading ? (
          <p className="text-sm text-foreground-secondary">
            {t.common.loading}
          </p>
        ) : activeDebts.length > 0 ? (
          <div className="flex flex-col gap-2">
            {activeDebts.map((debt) => {
              const remaining = Number(debt.remaining_amount);
              const initial = Number(debt.initial_amount);
              const displayAmount =
                Number.isFinite(remaining) && remaining > 0
                  ? remaining
                  : initial;
              return (
                <button
                  key={debt.id}
                  type="button"
                  onClick={() => applyDebt(debt)}
                  className="w-full cursor-pointer rounded-xl glass-soft px-3.5 py-3 text-left transition-colors hover:glass"
                >
                  <span className="block whitespace-normal break-words text-sm font-bold text-foreground">
                    {debt.counterparty_name}
                  </span>
                  <span className="mt-1 flex min-w-0 flex-col gap-0.5">
                    <span className="min-w-0 break-words font-mono tnum text-[11px] text-foreground-secondary">
                      {debt.currency}
                    </span>
                    <span className="min-w-0 break-words font-mono tnum text-sm font-bold text-foreground">
                      {formatMoney(
                        Number.isFinite(displayAmount) ? displayAmount : 0,
                        debt.currency,
                      )}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="flex min-w-0 flex-col items-center px-2 py-4 text-center">
            <Mascot mood="search" interactive={false} showTip={false} className="w-16 h-16 shrink-0 mx-auto mb-2" />
            <p className="min-w-0 max-w-xs break-words text-sm text-foreground-secondary">
              {t.utilities.loanSimulatorNoDebts}
            </p>
          </div>
        )}
      </BottomSheet>
    </ToolShell>
  );
}
