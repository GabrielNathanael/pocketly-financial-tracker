"use client";

import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import {
  MetricTile,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { useLanguage } from "@/lib/i18n/language-context";
import { formatPercent, parseNumberInput } from "@/lib/utilities/tool-math";
import { roundMoney } from "@/lib/utils/currency";

type TaxpayerType = "personal" | "badan";

// PPh final UMKM: 0.5% of gross turnover. For individual taxpayers the
// first IDR 500,000,000 of cumulative turnover per tax year is exempt
// (badan/entities have no such exemption). Verify the prevailing rules
// with DJP before relying on this estimate — tax rules and time limits
// for the facility change over time.
const UMKM_FINAL_RATE = 0.005;
const PERSONAL_EXEMPTION_IDR = 500_000_000;
const SET_ASIDE_BASE_IDR = 10_000;

function clampNonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

export function UmkmTaxView() {
  const { t } = useLanguage();
  const formatMoney = useUtilityMoney();
  const [taxpayerType, setTaxpayerType] = useState<TaxpayerType>("personal");
  const [omzetInput, setOmzetInput] = useState("1200000000");
  const [priorOmzetInput, setPriorOmzetInput] = useState("0");
  const [periodMonthsInput, setPeriodMonthsInput] = useState("12");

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

  return (
    <ToolShell title={t.utilities.umkmTaxTitle} description={t.utilities.umkmTaxDesc}>
      <ToolSection>
        <div className="grid sm:grid-cols-2 gap-3">
          <ToolSelect
            label={t.utilities.umkmTaxType}
            value={taxpayerType}
            onChange={(value) => setTaxpayerType(value as TaxpayerType)}
            options={typeOptions}
          />
          <Input
            label={t.utilities.umkmTaxPeriodMonths}
            type="number"
            numberMode="decimal"
            step="any"
            placeholder="12"
            value={periodMonthsInput}
            onChange={(e) => setPeriodMonthsInput(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.umkmTaxOmzet}
            type="number"
            currency="IDR"
            step="any"
            placeholder="0"
            value={omzetInput}
            onChange={(e) => setOmzetInput(e.target.value)}
            className="font-mono tnum"
          />
          <Input
            label={t.utilities.umkmTaxPriorOmzet}
            type="number"
            currency="IDR"
            step="any"
            placeholder="0"
            value={priorOmzetInput}
            onChange={(e) => setPriorOmzetInput(e.target.value)}
            className="font-mono tnum"
          />
        </div>
      </ToolSection>

      <ToolSection title={t.utilities.toolResultLabel}>
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
          <MetricTile label={t.utilities.umkmTaxTaxable} value={moneyIdr(result.taxable)} />
          <MetricTile
            label={t.utilities.umkmTaxDue}
            value={moneyIdr(result.taxDue)}
            className="border border-border-strong"
          />
          <MetricTile
            label={t.utilities.umkmTaxEffectiveRate}
            value={formatPercent(result.effectivePercent, 2)}
          />
          <MetricTile
            label={t.utilities.umkmTaxSetAsidePer10k}
            value={moneyIdr(result.setAsidePer10k)}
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
      </ToolSection>
    </ToolShell>
  );
}
