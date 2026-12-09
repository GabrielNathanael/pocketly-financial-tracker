"use client";

import { useMemo, useState } from "react";
import { format, parseISO } from "date-fns";
import { id as idLocale, enUS } from "date-fns/locale";
import { getDebtsForList, type DebtListItem } from "@/actions/debts";
import {
  dateOnly,
  installmentRemaining,
  simulatePayoff,
  toNum,
  type DebtScheduleFrequency,
} from "@/lib/debts/debt-schedule";
import { useLanguage } from "@/lib/i18n/language-context";
import { roundMoney } from "@/lib/utils/currency";
import { parseNumberInput } from "@/lib/utilities/tool-math";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/empty-state";
import {
  MetricTile,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";

function finiteOrZero(value: number | string | null | undefined): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

const VALID_FREQUENCIES = new Set<string>(["monthly", "weekly", "biweekly"]);

/**
 * Base payment derivation (in priority order):
 * 1. `installmentRemaining(inst).total` for the first unpaid installment
 *    in `debt.installments` (sequence order).
 * 2. `debt.summary.nextDueAmount` — the server-computed same value
 *    (also covers legacy debts whose synthetic installment carries it).
 * 3. `debt.planned_payment_amount` when set on the debt row.
 * Returns 0 when none is available, which makes simulatePayoff return null.
 */
function deriveBasePayment(debt: DebtListItem): number {
  const sorted = [...(debt.installments ?? [])].sort(
    (a, b) => a.sequence - b.sequence,
  );
  const firstUnpaid = sorted.find(
    (inst) => installmentRemaining(inst).total > 0,
  );
  if (firstUnpaid) {
    const total = installmentRemaining(firstUnpaid).total;
    if (Number.isFinite(total) && total > 0) return total;
  }
  const summaryNext = finiteOrZero(debt.summary?.nextDueAmount);
  if (summaryNext > 0) return summaryNext;
  const planned = finiteOrZero(debt.planned_payment_amount);
  if (planned > 0) return planned;
  return 0;
}

function debtSummaryNextDueDate(debt: DebtListItem): string | null {
  return dateOnly(debt.summary?.nextDueDate ?? null);
}

function deriveFirstUnpaidInstallment(debt: DebtListItem) {
  const sorted = [...(debt.installments ?? [])].sort(
    (a, b) => a.sequence - b.sequence,
  );
  return (
    sorted.find((inst) => installmentRemaining(inst).total > 0) ?? null
  );
}

export function DebtPayoffSimulatorView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const [loading, setLoading] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [debts, setDebts] = useState<DebtListItem[]>([]);
  const [selectedDebtId, setSelectedDebtId] = useState("");
  const [extra, setExtra] = useState("0");

  const dateLocale = language === "id" ? idLocale : enUS;

  const handleAnalyze = async () => {
    if (loading) return;
    setLoading(true);
    try {
      const all = await getDebtsForList();
      const eligible = (all ?? []).filter(
        (debt) =>
          debt.status === "active" &&
          debt.type === "debt" &&
          finiteOrZero(debt.remaining_amount) > 0,
      );
      setDebts(eligible);
      setSelectedDebtId((prev) =>
        eligible.some((debt) => debt.id === prev)
          ? prev
          : (eligible[0]?.id ?? ""),
      );
    } catch {
      setDebts([]);
      setSelectedDebtId("");
    } finally {
      setAnalyzed(true);
      setLoading(false);
    }
  };

  const selectedDebt = useMemo(
    () =>
      debts.find((debt) => debt.id === selectedDebtId) ?? debts[0] ?? null,
    [debts, selectedDebtId],
  );

  // Pure local simulation: recomputes from already-loaded debts when the
  // selected debt or the extra amount changes. Never refetches / mutates.
  const simulation = useMemo(() => {
    if (!selectedDebt) {
      return { sim: null, basePayment: 0, currency: "IDR" as string };
    }
    const currency = selectedDebt.currency || "IDR";
    const principalRemaining = toNum(selectedDebt.remaining_amount);
    const annualRatePercent = toNum(selectedDebt.interest_rate_percent);
    const frequency: DebtScheduleFrequency = VALID_FREQUENCIES.has(
      selectedDebt.schedule_frequency,
    )
      ? (selectedDebt.schedule_frequency as DebtScheduleFrequency)
      : "monthly";
    const firstUnpaid = deriveFirstUnpaidInstallment(selectedDebt);
    const basePayment = deriveBasePayment(selectedDebt);
    const firstDueDate =
      dateOnly(firstUnpaid?.due_date) ??
      debtSummaryNextDueDate(selectedDebt) ??
      dateOnly(selectedDebt.due_date);
    const extraPerPeriod = roundMoney(
      Math.max(0, parseNumberInput(extra)),
      currency,
    );
    const sim = simulatePayoff({
      principalRemaining,
      currency,
      annualRatePercent,
      basePayment,
      extraPerPeriod,
      frequency,
      firstDueDate,
    });
    return { sim, basePayment, currency };
  }, [selectedDebt, extra]);

  const formatDate = (value: string | null | undefined): string => {
    if (!value) return "-";
    const parsed = parseISO(value);
    if (Number.isNaN(parsed.getTime())) return "-";
    return format(parsed, "d MMM yyyy", { locale: dateLocale });
  };

  const { sim, basePayment, currency } = simulation;
  const interestSaved =
    sim && Number.isFinite(sim.interestSaved) ? sim.interestSaved : null;
  const periodsSaved =
    sim && Number.isFinite(sim.periodsSaved) ? sim.periodsSaved : null;

  const debtOptions = debts.map((debt) => {
    const remaining = finiteOrZero(debt.remaining_amount);
    const debtCurrency = debt.currency || "IDR";
    return {
      value: debt.id,
      label: `${debt.counterparty_name || "—"} • ${debtCurrency} • ${formatMoney(remaining, debtCurrency)}`,
    };
  });

  return (
    <ToolShell
      title={t.utilities.debtPayoffSimulatorTitle}
      description={t.utilities.debtPayoffSimulatorDesc}
    >
      <ToolSection>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <Button
            type="button"
            onClick={handleAnalyze}
            isLoading={loading}
            disabled={loading}
            aria-label={t.utilities.analyzeNow}
            className="w-full sm:w-auto"
          >
            {loading ? t.utilities.analyzing : t.utilities.analyzeNow}
          </Button>
        </div>

        {analyzed && debts.length > 0 && selectedDebt ? (
          <div className="flex flex-col gap-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <ToolSelect
                label={t.utilities.debtPayoffSimulatorDebt}
                value={selectedDebt.id}
                onChange={(value) => {
                  setSelectedDebtId(value);
                  // Extra amounts are currency-denominated — never carry one
                  // debt's amount into another debt's simulation.
                  setExtra("0");
                }}
                options={debtOptions}
              />
              <Input
                label={t.utilities.debtPayoffSimulatorExtra}
                aria-label={t.utilities.debtPayoffSimulatorExtra}
                type="number"
                currency={selectedDebt.currency}
                step="any"
                placeholder="0"
                value={extra}
                onChange={(e) => setExtra(e.target.value)}
                className="font-mono tnum"
              />
            </div>
            {basePayment > 0 ? (
              <p className="text-[11px] text-foreground-secondary">
                {`${t.utilities.debtPayoffSimulatorBasePayment}: ${formatMoney(basePayment, currency)}`}
              </p>
            ) : null}
          </div>
        ) : null}
      </ToolSection>

      <ToolSection title={t.utilities.toolResultLabel}>
        {!analyzed ? (
          <EmptyState
            title={t.utilities.toolResultLabel}
            description={t.utilities.toolNoCandidateYet}
          />
        ) : debts.length === 0 || !selectedDebt ? (
          <EmptyState
            title={t.utilities.debtPayoffSimulatorNoDebts}
            description={t.utilities.debtPayoffSimulatorNoDebtsDesc}
          />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2">
              <MetricTile
                label={t.utilities.debtPayoffSimulatorOriginalPeriods}
                value={
                  sim && Number.isFinite(sim.periodsOriginal)
                    ? String(sim.periodsOriginal)
                    : "-"
                }
              />
              <MetricTile
                label={t.utilities.debtPayoffSimulatorSimulatedPeriods}
                value={
                  sim && Number.isFinite(sim.periodsSimulated)
                    ? String(sim.periodsSimulated)
                    : "-"
                }
              />
              <MetricTile
                label={t.utilities.debtPayoffSimulatorInterestSaved}
                value={
                  interestSaved != null
                    ? formatMoney(interestSaved, currency)
                    : "-"
                }
              />
              <MetricTile
                label={t.utilities.debtPayoffSimulatorPeriodsSaved}
                value={
                  periodsSaved != null
                    ? t.utilities.debtPayoffSimulatorMonthsSaved.replace(
                        "{count}",
                        String(periodsSaved),
                      )
                    : "-"
                }
              />
              <MetricTile
                label={t.utilities.debtPayoffSimulatorOriginalPayoffDate}
                value={sim ? formatDate(sim.payoffDateOriginal) : "-"}
              />
              <MetricTile
                label={t.utilities.debtPayoffSimulatorSimulatedPayoffDate}
                value={sim ? formatDate(sim.payoffDateSimulated) : "-"}
              />
            </div>
            {!sim ? (
              <p className="text-[11px] font-semibold text-foreground-secondary">
                {t.utilities.debtPayoffSimulatorNoSimHint}
              </p>
            ) : null}
            <p className="text-[11px] text-foreground-secondary">
              {t.utilities.toolDisclaimerEstimate}
            </p>
          </>
        )}
      </ToolSection>
    </ToolShell>
  );
}
