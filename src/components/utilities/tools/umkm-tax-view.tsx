"use client";

import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Mascot } from "@/components/ui/mascot";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import {
  FieldLabel,
  MetricTile,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { usePersistentState } from "../use-persistent-state";
import { useLanguage } from "@/lib/i18n/language-context";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { formatPercent, parseNumberInput } from "@/lib/utilities/tool-math";
import { roundMoney } from "@/lib/utils/currency";
import { zonedTodayLocalNoon } from "@/lib/utils/date";

type TaxpayerType = "personal" | "badan";

// PPh final UMKM: 0.5% of gross turnover. For individual taxpayers the
// first IDR 500,000,000 of cumulative turnover per tax year is exempt
// (badan/entities have no such exemption). Verify the prevailing rules
// with DJP before relying on this estimate — tax rules and time limits
// for the facility change over time.
const UMKM_FINAL_RATE = 0.005;
const PERSONAL_EXEMPTION_IDR = 500_000_000;
const SET_ASIDE_BASE_IDR = 10_000;
const PERIOD_MONTH_OPTIONS = [1, 3, 6, 12];

function clampNonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

export function UmkmTaxView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const timeZone = useTimeZone();
  const currentYear = zonedTodayLocalNoon(timeZone).getFullYear();
  const [profile, setProfile] = usePersistentState<{
    taxYear: number;
    taxpayerType: string;
    priorOmzet: string;
  }>("umkm-tax-profile", {
    taxYear: currentYear,
    taxpayerType: "personal",
    priorOmzet: "",
  });
  const [omzetInput, setOmzetInput] = useState("1200000000");
  const [periodMonthsInput, setPeriodMonthsInput] = useState("12");

  const taxpayerType: TaxpayerType =
    profile?.taxpayerType === "badan" ? "badan" : "personal";
  const priorOmzetInput =
    profile?.taxYear === currentYear && typeof profile.priorOmzet === "string"
      ? profile.priorOmzet
      : "";

  const handleTaxpayerTypeChange = (next: TaxpayerType) =>
    setProfile((prev) => ({ ...prev, taxpayerType: next }));
  const handlePriorOmzetChange = (next: string) =>
    setProfile({ taxYear: currentYear, taxpayerType, priorOmzet: next });

  const typeOptions: Array<{ value: TaxpayerType; label: string }> = [
    { value: "personal", label: t.utilities.umkmTaxTypePersonal },
    { value: "badan", label: t.utilities.umkmTaxTypeBadan },
  ];

  const result = useMemo(() => {
    const omzet = roundMoney(clampNonNegative(parseNumberInput(omzetInput)), "IDR");
    const priorOmzet = roundMoney(
      clampNonNegative(parseNumberInput(priorOmzetInput)),
      "IDR",
    );
    const periodMonths = Math.floor(clampNonNegative(parseNumberInput(periodMonthsInput)));

    const exempt = taxpayerType === "personal" ? PERSONAL_EXEMPTION_IDR : 0;
    const taxableBefore = Math.max(0, priorOmzet - exempt);
    const taxableAfter = Math.max(0, priorOmzet + omzet - exempt);
    const rawTaxable = taxpayerType === "personal" ? taxableAfter - taxableBefore : omzet;
    const taxable = roundMoney(Math.min(omzet, Math.max(0, rawTaxable)), "IDR");
    const taxDue = roundMoney(taxable * UMKM_FINAL_RATE, "IDR");
    const priorTaxDue = roundMoney(taxableBefore * UMKM_FINAL_RATE, "IDR");

    const effectivePercent = omzet > 0 ? (taxDue / omzet) * 100 : 0;
    const setAsidePer10k = omzet > 0 ? (taxDue / omzet) * SET_ASIDE_BASE_IDR : 0;
    const monthlyTaxAverage = periodMonths > 0 ? taxDue / periodMonths : null;

    return {
      omzet,
      priorOmzet,
      cumulativeOmzet: priorOmzet + omzet,
      taxable,
      taxDue,
      priorTaxDue,
      effectivePercent,
      setAsidePer10k,
      monthlyTaxAverage,
    };
  }, [taxpayerType, omzetInput, priorOmzetInput, periodMonthsInput]);

  const moneyIdr = (value: number) =>
    formatMoney(roundMoney(Number.isFinite(value) ? value : 0, "IDR"), "IDR");

  const taxpayerNote =
    taxpayerType === "personal"
      ? t.utilities.umkmPersonalExemptionNote.replace(
          "{amount}",
          moneyIdr(PERSONAL_EXEMPTION_IDR),
        )
      : t.utilities.umkmCorporateNote;

  const isStillFree =
    taxpayerType === "personal" &&
    result.cumulativeOmzet < PERSONAL_EXEMPTION_IDR;

  const statusText =
    taxpayerType === "personal"
      ? isStillFree
        ? t.utilities.umkmStillFree
            .replace(
              "{remaining}",
              moneyIdr(PERSONAL_EXEMPTION_IDR - result.cumulativeOmzet),
            )
            .replace("{tax}", moneyIdr(result.taxDue))
        : result.priorOmzet < PERSONAL_EXEMPTION_IDR
          ? t.utilities.umkmCrossingThreshold.replace(
              "{taxable}",
              moneyIdr(result.taxable),
            )
          : t.utilities.umkmFullTaxable
      : null;

  const priorPercent = Math.min(
    (result.priorOmzet / PERSONAL_EXEMPTION_IDR) * 100,
    100,
  );
  const cumulativePercent = Math.min(
    (result.cumulativeOmzet / PERSONAL_EXEMPTION_IDR) * 100,
    100,
  );
  const currentPercent = Math.max(0, cumulativePercent - priorPercent);

  return (
    <ToolShell
      title={t.utilities.umkmTaxTitle}
      description={t.utilities.umkmTaxDesc}
      badge={t.utilities.indonesiaOnlyBadge}
    >
      <ToolSection>
        <div className="flex flex-col gap-1">
          <p className="text-[11px] text-foreground-secondary">
            {t.utilities.umkmTaxYearCaption.replace("{year}", String(currentYear))}
          </p>
          <p className="text-[11px] text-foreground-secondary">
            {t.utilities.savedOnThisDevice}
          </p>
        </div>
        <h3 className="text-sm font-bold text-foreground">
          {t.utilities.umkmInputHeading}
        </h3>

        <div className="flex flex-col gap-1.5 min-w-0">
          <ToolSelect
            label={t.utilities.umkmTaxType}
            info={t.utilities.umkmTaxTypeInfo}
            value={taxpayerType}
            onChange={(value) => handleTaxpayerTypeChange(value as TaxpayerType)}
            options={typeOptions}
          />
          <p className="text-[11px] text-foreground-secondary break-words">{taxpayerNote}</p>
        </div>

        <div className="flex flex-col gap-1.5 min-w-0">
          <FieldLabel info={t.utilities.umkmPriorHelper}>
            {t.utilities.umkmTaxPriorOmzet}
          </FieldLabel>
          <Input
            type="number"
            currency="IDR"
            step="any"
            placeholder="0"
            value={priorOmzetInput}
            onChange={(e) => handlePriorOmzetChange(e.target.value)}
            aria-label={t.utilities.umkmTaxPriorOmzet}
            className="font-mono tnum"
          />
        </div>

        <div className="flex flex-col gap-1.5 min-w-0">
          <FieldLabel info={t.utilities.umkmTaxOmzetInfo}>
            {t.utilities.umkmTaxOmzet}
          </FieldLabel>
          <Input
            type="number"
            currency="IDR"
            step="any"
            placeholder="0"
            value={omzetInput}
            onChange={(e) => setOmzetInput(e.target.value)}
            aria-label={t.utilities.umkmTaxOmzet}
            className="font-mono tnum"
          />
        </div>

        <div className="flex flex-col gap-1.5 min-w-0">
          <FieldLabel info={t.utilities.umkmTaxPeriodMonthsInfo}>
            {t.utilities.umkmTaxPeriodMonths}
          </FieldLabel>
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedSwitch
              ariaLabel={t.utilities.umkmTaxPeriodMonths}
              layout="grid"
              containerClassName="glass-soft rounded-xl grow basis-40 min-w-0"
              buttonClassName="px-3 py-2"
              value={periodMonthsInput}
              onChange={(value) => setPeriodMonthsInput(value)}
              options={PERIOD_MONTH_OPTIONS.map((count) => ({
                value: String(count),
                label: String(count),
              }))}
            />
            <div className="min-w-16 basis-20 sm:basis-24">
              <Input
                type="number"
                numberMode="decimal"
                step="any"
                placeholder="12"
                value={periodMonthsInput}
                onChange={(e) => setPeriodMonthsInput(e.target.value)}
                aria-label={t.utilities.umkmTaxPeriodMonths}
                className="font-mono tnum"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-4 border-t border-border pt-4 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.toolResultLabel}
          </h3>
          <MetricTile
            label={t.utilities.umkmTaxDue}
            value={moneyIdr(result.taxDue)}
            info={t.utilities.umkmTaxDueInfo}
            sublabel={`${t.utilities.umkmTaxTaxable}: ${moneyIdr(result.taxable)}`}
            size="hero"
            className="border border-border-strong"
          />
          {statusText ? (
            <div className="flex items-center gap-2 min-w-0">
              {isStillFree ? (
                <Mascot
                  mood="shrug"
                  interactive={false}
                  showTip={false}
                  className="w-8 h-8 sm:w-9 sm:h-9 shrink-0"
                />
              ) : null}
              <p className="flex-1 min-w-0 text-[11px] text-foreground-secondary break-words">
                {statusText}
              </p>
            </div>
          ) : null}
          {taxpayerType === "personal" ? (
            <div className="flex flex-col gap-1 min-w-0">
              <FieldLabel info={t.utilities.umkmProgressInfo}>
                {t.utilities.umkmProgressLabel}
              </FieldLabel>
              <div
                aria-hidden="true"
                className="h-2 rounded-full bg-secondary overflow-hidden flex"
              >
                <div
                  className="h-full bg-foreground/30 transition-all"
                  style={{ width: `${priorPercent}%` }}
                />
                <div
                  className="h-full bg-foreground transition-all"
                  style={{ width: `${currentPercent}%` }}
                />
              </div>
              <p className="text-right text-[11px] text-foreground-secondary break-words">
                {moneyIdr(PERSONAL_EXEMPTION_IDR)}
              </p>
            </div>
          ) : null}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <MetricTile
              label={t.utilities.umkmTaxEffectiveRate}
              value={formatPercent(result.effectivePercent, 2)}
              info={t.utilities.umkmTaxEffectiveRateInfo}
            />
            <MetricTile
              label={t.utilities.umkmTaxSetAsidePer10k}
              value={moneyIdr(result.setAsidePer10k)}
              info={t.utilities.umkmTaxSetAsideInfo}
            />
            <MetricTile
              label={t.utilities.umkmTaxPriorTax}
              value={moneyIdr(result.priorTaxDue)}
            />
            <MetricTile
              label={t.utilities.umkmTaxMonthlyAverage}
              value={
                result.monthlyTaxAverage != null ? moneyIdr(result.monthlyTaxAverage) : "—"
              }
            />
          </div>
          <p className="text-[11px] text-foreground-secondary">
            {t.utilities.umkmTaxDisclaimer}
          </p>
        </div>
      </ToolSection>
    </ToolShell>
  );
}
