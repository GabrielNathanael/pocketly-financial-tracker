"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Mascot } from "@/components/ui/mascot";
import {
  FieldLabel,
  InfoPopover,
  MetricTile,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { useLanguage } from "@/lib/i18n/language-context";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { roundMoney } from "@/lib/utils/currency";
import { usePersistentState } from "../use-persistent-state";

// PTKP amounts and progressive PPh 21 brackets per Indonesian income-tax
// rules (UU HPP). Verify against the prevailing regulation before relying
// on these figures — this calculator is an estimate only.
const PTKP_ANNUAL: Record<string, number> = {
  TK0: 54_000_000,
  TK1: 58_500_000,
  TK2: 63_000_000,
  TK3: 67_500_000,
  K0: 58_500_000,
  K1: 63_000_000,
  K2: 67_500_000,
  K3: 72_000_000,
};

const POSITION_ALLOWANCE_RATE = 0.05;
const POSITION_ALLOWANCE_ANNUAL_CAP = 6_000_000;

const TAX_BRACKETS: Array<{ upTo: number; rate: number }> = [
  { upTo: 60_000_000, rate: 0.05 },
  { upTo: 250_000_000, rate: 0.15 },
  { upTo: 500_000_000, rate: 0.25 },
  { upTo: 5_000_000_000, rate: 0.3 },
  { upTo: Number.POSITIVE_INFINITY, rate: 0.35 },
];

function clampNonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function annualTax(taxableIncome: number): number {
  let tax = 0;
  let lowerBound = 0;
  for (const bracket of TAX_BRACKETS) {
    if (taxableIncome <= lowerBound) break;
    const taxableInBracket =
      Math.min(taxableIncome, bracket.upTo) - lowerBound;
    tax += Math.max(0, taxableInBracket) * bracket.rate;
    lowerBound = bracket.upTo;
  }
  return clampNonNegative(tax);
}

export function SalaryCalculatorView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const moneyIdr = (value: number): string => {
    const safe = Number.isFinite(value) ? value : 0;
    return formatMoney(roundMoney(safe, "IDR"), "IDR");
  };
  const [grossInput, setGrossInput, resetGrossInput] =
    usePersistentState<string>("salary-grossMonthly", "");
  const [otherDeductionsInput, setOtherDeductionsInput, resetOtherDeductions] =
    usePersistentState<string>("salary-otherDeductions", "");
  const [ptkpStatus, setPtkpStatus, resetPtkpStatus] = usePersistentState<string>(
    "salary-ptkp",
    "TK0",
  );

  // PTKP options show only the code + nominal annual amount (e.g.
  // "TK/0 (Rp54.000.000)"); the full TK/K golongan explanation lives in
  // the info popover attached to the select label.

  const grossMonthly = clampNonNegative(parseNumberInput(grossInput));
  const otherDeductionsMonthly = clampNonNegative(
    parseNumberInput(otherDeductionsInput),
  );
  const ptkpAnnual = PTKP_ANNUAL[ptkpStatus] ?? PTKP_ANNUAL.TK0;

  const annualGross = grossMonthly * 12;
  const positionAllowanceAnnual = Math.min(
    POSITION_ALLOWANCE_RATE * annualGross,
    POSITION_ALLOWANCE_ANNUAL_CAP,
  );
  const taxableIncomeAnnual = Math.max(
    0,
    annualGross - positionAllowanceAnnual - ptkpAnnual,
  );
  const taxAnnual = annualTax(taxableIncomeAnnual);
  const taxMonthly = taxAnnual / 12;
  // Receipt arithmetic: net = gross - tax - other deductions. Kept
  // unclamped so the summary line always reconciles with the breakdown;
  // a negative net is a real result the user should see.
  const netMonthly = grossMonthly - taxMonthly - otherDeductionsMonthly;

  const effectiveRateText =
    grossMonthly > 0
      ? ((taxMonthly / grossMonthly) * 100)
          .toFixed(1)
          .replace(".", language === "id" ? "," : ".")
      : "0";

  const resetAll = () => {
    resetGrossInput();
    resetOtherDeductions();
    resetPtkpStatus();
  };

  return (
    <ToolShell
      title={t.utilities.salaryCalculatorTitle}
      description={t.utilities.salaryCalculatorDesc}
      badge={t.utilities.indonesiaOnlyBadge}
    >
      <ToolSection>
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.salaryInputSectionTitle}
          </h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <ToolSelect
            label={t.utilities.salaryCalculatorMaritalStatus}
            info={t.utilities.salaryPtkpInfo}
            value={ptkpStatus}
            onChange={(value) => setPtkpStatus(value)}
            className="sm:col-span-2 [&_button]:overflow-visible [&_button>span]:overflow-visible [&_button>span]:whitespace-normal [&_button>span]:break-words"
            options={Object.keys(PTKP_ANNUAL).map((code) => ({
              value: code,
              label: `${code.replace(/^(TK|K)(\d)$/, "$1/$2")} (${moneyIdr(PTKP_ANNUAL[code] ?? 0)})`,
            }))}
          />
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.salaryGrossInfo}>
              {t.utilities.salaryCalculatorGross}
            </FieldLabel>
            <Input
              type="number"
              currency="IDR"
              placeholder={moneyIdr(8_000_000)}
              value={grossInput}
              onChange={(e) => setGrossInput(e.target.value)}
              aria-label={t.utilities.salaryCalculatorGross}
            />
          </div>
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.salaryOtherDeductionsInfo}>
              {t.utilities.salaryCalculatorOtherDeductions}
            </FieldLabel>
            <Input
              type="number"
              currency="IDR"
              placeholder={moneyIdr(500_000)}
              value={otherDeductionsInput}
              onChange={(e) => setOtherDeductionsInput(e.target.value)}
              aria-label={t.utilities.salaryCalculatorOtherDeductions}
            />
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.salaryDeductionsHelper}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-[11px] text-foreground-secondary">
            {t.utilities.savedOnThisDevice}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={resetAll}
            className="min-h-8 px-2 py-1 underline underline-offset-2"
          >
            {t.utilities.resetToDefaults}
          </Button>
        </div>

        <div className="flex flex-col gap-4 border-t border-border pt-4 min-w-0">
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-bold text-foreground">
              {t.utilities.salaryResultSectionTitle}
            </h3>
          </div>
        {grossMonthly <= 0 ? (
          <div className="rounded-xl border border-dashed border-border p-4 flex items-center gap-2 min-w-0">
            <Mascot mood="shrug" interactive={false} showTip={false} className="w-9 shrink-0" />
            <p className="min-w-0 flex-1 text-sm text-foreground-secondary break-words">
              {t.utilities.salaryEnterGrossHint}
            </p>
          </div>
        ) : (
          <>
            <MetricTile
              label={t.utilities.salaryCalculatorNetMonthly}
              value={moneyIdr(netMonthly)}
              info={t.utilities.salaryNetInfo}
              size="hero"
              className="border border-border-strong"
            />

            <div className="flex flex-col gap-1.5 min-w-0">
              <div className="flex flex-col gap-0.5 min-w-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                <span className="min-w-0 whitespace-normal break-words text-xs text-foreground-secondary">
                  {t.utilities.salaryCalculatorGross}
                </span>
                <span className="min-w-0 max-w-full whitespace-normal break-words [overflow-wrap:anywhere] text-sm font-semibold text-foreground">
                  +{moneyIdr(grossMonthly)}
                </span>
              </div>
              <div className="flex flex-col gap-0.5 min-w-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                <span className="min-w-0 whitespace-normal break-words text-xs text-foreground-secondary">
                  {t.utilities.salaryCalculatorTaxMonthly}
                </span>
                <span className="min-w-0 max-w-full whitespace-normal break-words [overflow-wrap:anywhere] text-sm font-semibold text-foreground">
                  −{moneyIdr(taxMonthly)}
                </span>
              </div>
              <div className="flex flex-col gap-0.5 min-w-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                <span className="min-w-0 whitespace-normal break-words text-xs text-foreground-secondary">
                  {t.utilities.salaryCalculatorOtherDeductions}
                </span>
                <span className="min-w-0 max-w-full whitespace-normal break-words [overflow-wrap:anywhere] text-sm font-semibold text-foreground">
                  −{moneyIdr(otherDeductionsMonthly)}
                </span>
              </div>
              <div className="flex flex-col gap-0.5 min-w-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3 border-t border-border pt-1.5">
                <span className="min-w-0 whitespace-normal break-words text-xs font-bold text-foreground">
                  {t.utilities.salaryCalculatorNetMonthly}
                </span>
                <span className="min-w-0 max-w-full whitespace-normal break-words [overflow-wrap:anywhere] text-sm font-bold text-foreground">
                  {moneyIdr(netMonthly)}
                </span>
              </div>
            </div>

            {grossMonthly > 0 ? (
              <p className="text-[11px] text-foreground-secondary">
                {t.utilities.salaryEffectiveRate.replace(
                  "{pct}",
                  effectiveRateText,
                )}
              </p>
            ) : null}

            <div className="flex flex-col gap-1 border-t border-border pt-3 min-w-0">
              <div className="flex flex-col gap-0.5 min-w-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                <span className="min-w-0 whitespace-normal break-words text-[11px] text-foreground-secondary">
                  {t.utilities.salaryGrossAnnual}
                </span>
                <span className="min-w-0 max-w-full whitespace-normal break-words [overflow-wrap:anywhere] text-[11px] text-foreground-secondary">
                  {moneyIdr(annualGross)}
                </span>
              </div>
              <div className="flex flex-col gap-0.5 min-w-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                <span className="flex min-w-0 flex-wrap items-center gap-1 whitespace-normal break-words text-[11px] text-foreground-secondary">
                  {t.utilities.salaryPositionAllowanceAnnual}
                  <InfoPopover
                    text={t.utilities.toolInfoSalaryPositionAllowance}
                  />
                </span>
                <span className="min-w-0 max-w-full whitespace-normal break-words [overflow-wrap:anywhere] text-[11px] text-foreground-secondary">
                  {moneyIdr(positionAllowanceAnnual)}
                </span>
              </div>
              <div className="flex flex-col gap-0.5 min-w-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                <span className="min-w-0 whitespace-normal break-words text-[11px] text-foreground-secondary">
                  {t.utilities.salaryPtkpAnnual}
                </span>
                <span className="min-w-0 max-w-full whitespace-normal break-words [overflow-wrap:anywhere] text-[11px] text-foreground-secondary">
                  {moneyIdr(ptkpAnnual)}
                </span>
              </div>
              <div className="flex flex-col gap-0.5 min-w-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                <span className="flex min-w-0 flex-wrap items-center gap-1 whitespace-normal break-words text-[11px] text-foreground-secondary">
                  {t.utilities.salaryCalculatorTaxableIncomeYear}
                  <InfoPopover
                    text={t.utilities.salaryTaxableIncomeInfo}
                  />
                </span>
                <span className="min-w-0 max-w-full whitespace-normal break-words [overflow-wrap:anywhere] text-[11px] text-foreground-secondary">
                  {moneyIdr(taxableIncomeAnnual)}
                </span>
              </div>
            </div>
          </>
        )}
        <p className="text-[11px] text-foreground-secondary">
          {t.utilities.salaryCalculatorDisclaimer}
        </p>
        </div>
      </ToolSection>
    </ToolShell>
  );
}
