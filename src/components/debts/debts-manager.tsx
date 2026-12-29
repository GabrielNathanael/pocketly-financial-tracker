"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Account, DebtType, DebtStatus } from "@/types/database";
import type { DebtListItem, DebtListSummary } from "@/actions/debts";
import { DebtCard } from "@/components/debts/debt-card";
import { DebtForm } from "@/components/debts/debt-form";

import { DebtPaymentModal } from "@/components/debts/debt-payment-modal";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { EmptyState } from "@/components/ui/empty-state";
import { Mascot } from "@/components/ui/mascot";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { DEFAULT_CURRENCY } from "@/lib/constants/currencies";
import { convertAmountSafe, formatCurrency, type ForexRatesMap } from "@/lib/utils/currency";
import { diffDateStrings, formatDate, zonedTodayLocalNoon } from "@/lib/utils/date";
import { useTimeZone, useTodayDateStringInTimeZone } from "@/lib/timezone/timezone-context";
import { useLanguage } from "@/lib/i18n/language-context";
import { usePreferredCurrency } from "@/lib/storage/preferred-currency";
import { FxAsOfNote, MoneyValue } from "@/components/ui/money-display";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import {
  installmentRemaining,
  agingBucket,
  groupDebtsByCounterparty,
  normalizeCounterpartyName,
  type AgingBucket,
} from "@/lib/debts/debt-schedule";
import { getCardFont } from "@/lib/utils/text-scale";
import { cn } from "@/lib/utils/cn";
import {
  Plus,
  ArrowDownRight,
  ArrowUpRight,
  CalendarDays,
  Users,
  LayoutGrid,
  ChevronDown,
  AlertCircle,
  Scale,
} from "lucide-react";

interface DebtsManagerProps {
  debts: DebtListItem[];
  accounts: Account[];
  rates?: ForexRatesMap;
  ratesAsOf?: string | null;
}

type ViewMode = "contracts" | "people" | "month";

export function DebtsManager({ debts, accounts, rates, ratesAsOf }: DebtsManagerProps) {
  const router = useRouter();
  const timeZone = useTimeZone();
  const todayStr = useTodayDateStringInTimeZone();
  const todayNoon = useMemo(() => zonedTodayLocalNoon(timeZone), [timeZone]);
  const { t, language } = useLanguage();
  const displayCurrency = usePreferredCurrency();
  const [typeFilter, setTypeFilter] = useState<DebtType | "all">("all");
  const [statusFilter, setStatusFilter] = useState<DebtStatus | "all">("all");
  const [view, setView] = useState<ViewMode>("contracts");
  const [agingFilter, setAgingFilter] = useState<AgingBucket | "all">("all");
  const [expandedParty, setExpandedParty] = useState<string | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [paymentDebt, setPaymentDebt] = useState<DebtListItem | null>(null);
  const [presetAmount, setPresetAmount] = useState<number | undefined>(undefined);

  // Summaries are precomputed server-side (same summarizeDebt logic);
  // the list payload no longer carries every payment/allocation.
  const summaries = useMemo(() => {
    const map = new Map<string, DebtListSummary>();
    for (const d of debts) map.set(d.id, d.summary);
    return map;
  }, [debts]);

  const convertSum = (items: Array<{ amount: number; currency: string }>) => {
    let total = 0;
    let missing = false;
    for (const { amount, currency } of items) {
      if (!Number.isFinite(amount) || amount === 0) continue;
      if (currency === displayCurrency) {
        total += amount;
        continue;
      }
      const converted = convertAmountSafe(amount, currency, displayCurrency, rates);
      if (converted === null) {
        missing = true;
        continue;
      }
      total += converted;
    }
    return { total, missing };
  };

  const activeDebts = useMemo(() => debts.filter((d) => d.status === "active"), [debts]);

  const payablePrincipal = convertSum(
    activeDebts
      .filter((d) => d.type === "debt")
      .map((d) => ({ amount: summaries.get(d.id)?.principalRemaining ?? 0, currency: d.currency || DEFAULT_CURRENCY })),
  );
  const receivablePrincipal = convertSum(
    activeDebts
      .filter((d) => d.type === "receivable")
      .map((d) => ({ amount: summaries.get(d.id)?.principalRemaining ?? 0, currency: d.currency || DEFAULT_CURRENCY })),
  );
  const payableActiveCount = activeDebts.filter((d) => d.type === "debt").length;
  const receivableActiveCount = activeDebts.filter((d) => d.type === "receivable").length;

  const monthBoundary = useMemo(() => {
    const [y, m] = todayStr.split("-").map(Number);
    const endDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return `${y}-${String(m).padStart(2, "0")}-${String(endDay).padStart(2, "0")}`;
  }, [todayStr]);

  const dueByMonthEnd = useMemo(() => {
    const payable: Array<{ amount: number; currency: string }> = [];
    const receivable: Array<{ amount: number; currency: string }> = [];
    for (const d of activeDebts) {
      const s = summaries.get(d.id);
      if (!s) continue;
      for (const inst of d.installments) {
        const due = inst.due_date ? inst.due_date.slice(0, 10) : null;
        if (!due || due > monthBoundary) continue;
        const rem = installmentRemaining(inst);
        if (rem.total <= 0) continue;
        const bucket = d.type === "debt" ? payable : receivable;
        bucket.push({ amount: rem.total, currency: d.currency || DEFAULT_CURRENCY });
      }
    }
    return { payable: convertSum(payable), receivable: convertSum(receivable) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDebts, summaries, monthBoundary, displayCurrency, rates]);

  const overdueTotals = useMemo(() => {
    const payable: Array<{ amount: number; currency: string }> = [];
    const receivable: Array<{ amount: number; currency: string }> = [];
    for (const d of activeDebts) {
      const s = summaries.get(d.id);
      if (!s || s.overdueAmount <= 0) continue;
      (d.type === "debt" ? payable : receivable).push({
        amount: s.overdueAmount,
        currency: d.currency || DEFAULT_CURRENCY,
      });
    }
    return { payable: convertSum(payable), receivable: convertSum(receivable) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDebts, summaries, displayCurrency, rates]);

  const netPosition = receivablePrincipal.total - payablePrincipal.total;

  // KPI amounts auto-scale by formatted length so the 4-column desktop grid
  // never wraps a number mid-digit (same pattern as the reports KPI cards).
  const kpiAmountClass = (amount: number, tone?: string) =>
    cn(
      getCardFont(formatCurrency(amount, displayCurrency).length),
      "font-extrabold tracking-tight leading-tight break-words [overflow-wrap:anywhere]",
      tone,
    );

  const agingCounts = useMemo(() => {
    const counts = new Map<AgingBucket, number>();
    for (const d of activeDebts) {
      const s = summaries.get(d.id);
      const bucket = agingBucket(s?.nextDueDate ? diffDateStrings(todayStr, s.nextDueDate) : null);
      counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
    }
    return counts;
  }, [activeDebts, summaries, todayStr]);

  const filtered = useMemo(() => {
    const list = debts.filter((d) => {
      if (typeFilter !== "all" && d.type !== typeFilter) return false;
      if (statusFilter !== "all" && d.status !== statusFilter) return false;
      if (agingFilter !== "all") {
        if (d.status !== "active") return false;
        const s = summaries.get(d.id);
        const bucket = agingBucket(s?.nextDueDate ? diffDateStrings(todayStr, s.nextDueDate) : null);
        if (bucket !== agingFilter) return false;
      }
      return true;
    });
    return [...list].sort((a, b) => {
      const sa = summaries.get(a.id);
      const sb = summaries.get(b.id);
      const aSettled = sa?.isSettled ? 1 : 0;
      const bSettled = sb?.isSettled ? 1 : 0;
      if (aSettled !== bSettled) return aSettled - bSettled;
      const da = sa?.nextDueDate ? diffDateStrings(todayStr, sa.nextDueDate) : Number.MAX_SAFE_INTEGER;
      const db = sb?.nextDueDate ? diffDateStrings(todayStr, sb.nextDueDate) : Number.MAX_SAFE_INTEGER;
      return da - db;
    });
  }, [debts, typeFilter, statusFilter, agingFilter, summaries, todayStr]);

  const partyGroups = useMemo(
    () =>
      groupDebtsByCounterparty(
        filtered.filter((d) => d.status === "active"),
        todayNoon,
      ),
    [filtered, todayNoon],
  );

  const monthItems = useMemo(() => {
    type Row = {
      debt: DebtListItem;
      sequence: number;
      count: number;
      dueDate: string;
      remaining: number;
      paidPortion: number;
      daysDiff: number;
    };
    const payable: Row[] = [];
    const receivable: Row[] = [];
    for (const d of activeDebts) {
      const s = summaries.get(d.id);
      if (!s) continue;
      for (const inst of d.installments) {
        const due = inst.due_date ? inst.due_date.slice(0, 10) : null;
        if (!due || due > monthBoundary) continue;
        const rem = installmentRemaining(inst);
        if (rem.total <= 0) continue;
        const row: Row = {
          debt: d,
          sequence: inst.sequence,
          count: s.installmentCount,
          dueDate: due,
          remaining: rem.total,
          paidPortion: rem.totalDue > 0 ? Math.min(100, Math.max(0, (rem.paidTotal / rem.totalDue) * 100)) : 0,
          daysDiff: diffDateStrings(todayStr, due),
        };
        (d.type === "debt" ? payable : receivable).push(row);
      }
    }
    const byDue = (a: Row, b: Row) => a.daysDiff - b.daysDiff;
    payable.sort(byDue);
    receivable.sort(byDue);
    return { payable, receivable };
  }, [activeDebts, summaries, monthBoundary, todayStr]);

  // Same normalization as the per-person grouping: case/space variants of one
  // party must not show up as separate suggestions while Per Orang merges them.
  const counterpartySuggestions = useMemo(() => {
    const byKey = new Map<string, string>();
    for (const d of debts) {
      const name = (d.counterparty_name || "").trim();
      if (!name) continue;
      const key = normalizeCounterpartyName(name);
      if (!byKey.has(key)) byKey.set(key, name);
    }
    return [...byKey.values()];
  }, [debts]);

  const openPayment = (debt: DebtListItem, preset?: number) => {
    setPaymentDebt(debt);
    setPresetAmount(preset);
  };

  const closePayment = () => {
    setPaymentDebt(null);
    setPresetAmount(undefined);
  };

  const rateUnavailableLabel = language === "en" ? "Some rates unavailable" : "Sebagian kurs tidak tersedia";
  const hasAnyMissing = payablePrincipal.missing || receivablePrincipal.missing;

  const agingChips: Array<{ bucket: AgingBucket; label: string }> = [
    { bucket: "overdue90", label: t.debts.agingOverdue90 },
    { bucket: "overdue31_90", label: t.debts.agingOverdue31_90 },
    { bucket: "overdue1_30", label: t.debts.agingOverdue1_30 },
    { bucket: "due_soon", label: t.debts.agingDueSoon },
    { bucket: "current", label: t.debts.agingCurrent },
    { bucket: "no_date", label: t.debts.agingNoDate },
  ];

  const viewTabs: Array<{ value: ViewMode; label: string; icon: React.ReactNode }> = [
    { value: "contracts", label: t.debts.viewContracts, icon: <LayoutGrid className="w-3.5 h-3.5" /> },
    { value: "people", label: t.debts.viewPerPerson, icon: <Users className="w-3.5 h-3.5" /> },
    { value: "month", label: t.debts.viewThisMonth, icon: <CalendarDays className="w-3.5 h-3.5" /> },
  ];

  const renderMonthRows = (rows: typeof monthItems.payable, isDebt: boolean) => (
    <div className="flex flex-col gap-2">
      {rows.length === 0 ? (
        <p className="text-xs text-foreground-secondary glass-soft rounded-xl p-3.5 text-center">
          {t.debts.thisMonthEmpty}
        </p>
      ) : (
        rows.map((row) => (
          <div key={`${row.debt.id}-${row.sequence}`} className="p-3 rounded-xl glass flex items-start gap-3 min-w-0">
            <div className={cn(
              "w-8 h-8 rounded-lg glass-soft flex items-center justify-center shrink-0",
              isDebt ? "text-destructive" : "text-success",
            )}>
              {isDebt ? <ArrowDownRight className="w-4 h-4" /> : <ArrowUpRight className="w-4 h-4" />}
            </div>
            <div className="flex-1 min-w-0 flex flex-col gap-1">
              <span className="text-xs font-bold text-foreground break-words line-clamp-2">{row.debt.counterparty_name}</span>
              <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px]">
                <span className="text-foreground-secondary font-semibold">
                  {t.debts.installmentOf.replace("{n}", String(row.sequence)).replace("{m}", String(row.count))}
                </span>
                <span className="text-foreground-secondary font-mono">{formatDate(row.dueDate, "dd MMM", language)}</span>
                <span className={cn(
                  "font-semibold",
                  row.daysDiff < 0 ? "text-destructive" : row.daysDiff === 0 ? "text-warning" : "text-foreground-secondary",
                )}>
                  {row.daysDiff < 0
                    ? t.debts.overdueDays.replace("{days}", String(Math.abs(row.daysDiff)))
                    : row.daysDiff === 0
                      ? t.debts.dueToday
                      : t.debts.dueInDays.replace("{days}", String(row.daysDiff))}
                </span>
              </span>
              <div className="w-full celestial-bar-track h-1.5 rounded-full overflow-hidden" aria-hidden="true">
                <div
                  className={cn("h-full", isDebt ? "celestial-bar-destructive opacity-70" : "celestial-bar-success opacity-70")}
                  style={{ width: `${row.paidPortion}%` }}
                />
              </div>
            </div>
            <div className="shrink-0 flex flex-col items-end gap-1">
              <MoneyValue amount={row.remaining} currency={row.debt.currency} className="text-xs font-bold font-mono tnum" />
              <button
                type="button"
                onClick={() => openPayment(row.debt, row.remaining)}
                className="inline-flex items-center gap-1 rounded-md celestial-primary-chip text-[10px] font-bold px-2 py-1.5 whitespace-nowrap cursor-pointer hover:brightness-95 dark:hover:brightness-110"
              >
                <Plus className="w-3 h-3" />
                {t.debts.recordPayment}
              </button>
            </div>
          </div>
        ))
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-5">
      {/* Header: title block + Add button */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
            {t.debts.title}
          </h1>
          <p className="text-sm text-foreground-secondary mt-1">
            {t.debts.subtitle}
          </p>
          {ratesAsOf && (
            <FxAsOfNote asOf={ratesAsOf} className="mt-1 block" />
          )}
        </div>
        <Button
          size="sm"
          onClick={() => setIsAddModalOpen(true)}
          className="gap-1.5 shrink-0 whitespace-nowrap h-9 px-3 mt-0.5"
          aria-label={t.debts.addBtn}
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">{t.debts.addBtn}</span>
        </Button>
      </div>

      {/* Monarch-style summary cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="p-3.5 sm:p-4 rounded-xl glass-soft min-w-0 flex flex-col gap-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="w-6 h-6 sm:w-7 sm:h-7 rounded-md glass-soft text-destructive flex items-center justify-center shrink-0">
              <ArrowDownRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </span>
            <span className="text-[9px] sm:text-[10px] font-bold uppercase leading-tight tracking-wide text-foreground-secondary">
              {t.debts.totalDebts} ({displayCurrency})
            </span>
          </div>
          <MoneyValue
            amount={payablePrincipal.total}
            currency={displayCurrency}
            className={kpiAmountClass(payablePrincipal.total, "text-destructive")}
          />
          <span className="text-[10px] leading-snug text-foreground-secondary">
            {t.debts.activeContractsLabel.replace("{count}", String(payableActiveCount))}
          </span>
        </div>

        <div className="p-3.5 sm:p-4 rounded-xl glass-soft min-w-0 flex flex-col gap-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="w-6 h-6 sm:w-7 sm:h-7 rounded-md glass-soft text-success flex items-center justify-center shrink-0">
              <ArrowUpRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </span>
            <span className="text-[9px] sm:text-[10px] font-bold uppercase leading-tight tracking-wide text-foreground-secondary">
              {t.debts.totalReceivables} ({displayCurrency})
            </span>
          </div>
          <MoneyValue
            amount={receivablePrincipal.total}
            currency={displayCurrency}
            className={kpiAmountClass(receivablePrincipal.total, "text-success")}
          />
          <span className="text-[10px] leading-snug text-foreground-secondary">
            {t.debts.activeContractsLabel.replace("{count}", String(receivableActiveCount))}
          </span>
        </div>

        <div className="p-3.5 sm:p-4 rounded-xl glass-soft min-w-0 flex flex-col gap-1">
          <div className="flex items-center gap-1.5 min-w-0">
            {overdueTotals.payable.total + overdueTotals.receivable.total > 0 ? (
              <Mascot mood="worried" interactive={false} showTip={false} className="w-10 h-10 shrink-0" />
            ) : (
              <span className="w-6 h-6 sm:w-7 sm:h-7 rounded-md glass-soft text-warning flex items-center justify-center shrink-0">
                <AlertCircle className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </span>
            )}
            <span className="text-[9px] sm:text-[10px] font-bold uppercase leading-tight tracking-wide text-foreground-secondary">
              {t.debts.agingOverdue1_30}+
            </span>
          </div>
          <MoneyValue
            amount={overdueTotals.payable.total + overdueTotals.receivable.total}
            currency={displayCurrency}
            className={kpiAmountClass(overdueTotals.payable.total + overdueTotals.receivable.total, "text-warning")}
          />
          <span className="text-[10px] leading-snug text-foreground-secondary break-words [overflow-wrap:anywhere]">
            <span className="block">
              ↓ <MoneyValue amount={overdueTotals.payable.total} currency={displayCurrency} className="font-semibold" />
            </span>
            <span className="block">
              ↑ <MoneyValue amount={overdueTotals.receivable.total} currency={displayCurrency} className="font-semibold" />
            </span>
          </span>
        </div>

        <div className="p-3.5 sm:p-4 rounded-xl glass-soft min-w-0 flex flex-col gap-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="w-6 h-6 sm:w-7 sm:h-7 rounded-md glass-soft text-primary flex items-center justify-center shrink-0">
              <Scale className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </span>
            <span className="text-[9px] sm:text-[10px] font-bold uppercase leading-tight tracking-wide text-foreground-secondary">
              {language === "en" ? "Net Position" : "Posisi Bersih"} ({displayCurrency})
            </span>
          </div>
          <MoneyValue
            amount={netPosition}
            currency={displayCurrency}
            className={kpiAmountClass(
              netPosition,
              netPosition >= 0 ? "text-success" : "text-destructive",
            )}
          />
          <span className="text-[10px] leading-snug text-foreground-secondary break-words [overflow-wrap:anywhere]">
            {netPosition > 0
              ? language === "en" ? "Receivables exceed payables" : "Piutang melebihi utang"
              : netPosition < 0
                ? language === "en" ? "Payables exceed receivables" : "Utang melebihi piutang"
                : language === "en" ? "Even" : "Seimbang"}
          </span>
        </div>
      </div>
      {hasAnyMissing && (
        <p className="text-[10px] text-foreground-secondary -mt-3">{rateUnavailableLabel}</p>
      )}

      {/* View switcher (shared SegmentedSwitch) */}
      <SegmentedSwitch
        ariaLabel={t.debts.title}
        layout="grid"
        gridColumnsClassName="grid-cols-3"
        paddingPx={4}
        gapPx={4}
        containerClassName="glass-soft rounded-xl w-full"
        buttonClassName="px-2 sm:px-3 py-1.5 text-xs min-w-0 leading-tight"
        value={view}
        onChange={(value) => setView(value as ViewMode)}
        options={viewTabs.map((tab) => ({
          value: tab.value,
          label: (
            <>
              {tab.icon}
              <span className="truncate">{tab.label}</span>
            </>
          ),
          ariaLabel: tab.label,
          title: tab.label,
        }))}
      />

      {/* Filter bar: shared SegmentedSwitch + selects */}
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
          <SegmentedSwitch
            ariaLabel={t.debts.typeLabel}
            layout="grid"
            gridColumnsClassName="grid-cols-3"
            paddingPx={4}
            gapPx={4}
            containerClassName="glass-soft rounded-xl w-full lg:flex-1"
            buttonClassName="px-2 sm:px-3 py-1.5 text-xs min-w-0 leading-tight whitespace-nowrap"
            value={typeFilter}
            onChange={(value) => setTypeFilter(value as DebtType | "all")}
            options={[
              { value: "all", label: <span>{t.debts.allTypes}</span>, ariaLabel: t.debts.allTypes },
              {
                value: "debt",
                label: <span>{t.debts.debtType}</span>,
                ariaLabel: t.debts.debtType,
                indicatorStyle: {
                  backgroundColor: "var(--token-celestial-destructive-fill)",
                  backgroundImage: "var(--token-celestial-destructive-iridescence)",
                  border: "1px solid var(--token-celestial-destructive-stroke)",
                },
                indicatorClassName: "rounded-lg shadow-2xs",
                activeClassName: "text-[var(--token-celestial-destructive-foreground)] font-bold",
              },
              {
                value: "receivable",
                label: <span>{t.debts.receivableType}</span>,
                ariaLabel: t.debts.receivableType,
                indicatorStyle: {
                  backgroundColor: "var(--token-celestial-success-fill)",
                  backgroundImage: "var(--token-celestial-success-iridescence)",
                  border: "1px solid var(--token-celestial-success-stroke)",
                },
                indicatorClassName: "rounded-lg shadow-2xs",
                activeClassName: "text-[var(--token-celestial-success-foreground)] font-bold",
              },
            ]}
          />

        <div className="grid grid-cols-2 gap-2 lg:flex lg:flex-1">
          <Select
            value={statusFilter}
            onValueChange={(val) => setStatusFilter(val as DebtStatus | "all")}
          >
            <SelectTrigger className="h-9 sm:h-8 text-[11px] w-full lg:flex-1">
              <SelectValue placeholder={t.debts.allStatus} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t.debts.allStatus}</SelectItem>
              <SelectItem value="active">{t.debts.activeStatus}</SelectItem>
              <SelectItem value="paid">{t.debts.paidStatus}</SelectItem>
              <SelectItem value="written_off">{t.debts.writtenOffStatus}</SelectItem>
            </SelectContent>
          </Select>

          {view === "contracts" && (
            <Select
              value={agingFilter}
              onValueChange={(val) => setAgingFilter(val as AgingBucket | "all")}
            >
              <SelectTrigger className="h-9 sm:h-8 text-[11px] w-full lg:flex-1" aria-label={t.debts.agingFilterLabel}>
                <SelectValue placeholder={t.debts.agingFilterLabel} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t.debts.agingAll}</SelectItem>
                {agingChips.map(({ bucket, label }) => (
                  <SelectItem key={bucket} value={bucket}>
                    {label} ({agingCounts.get(bucket) ?? 0})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      </div>

      {/* Views */}
      {view === "contracts" && (
        filtered.length === 0 ? (
          <EmptyState
            icon="Scale"
            title={t.debts.emptyTitle}
            description={t.debts.emptyDesc}
            actionLabel={"+ " + t.debts.addBtn}
            onAction={() => setIsAddModalOpen(true)}
            mascot="idle"
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-1 lg:grid-cols-2 gap-2.5">
            {filtered.map((d) => (
              <DebtCard
                key={d.id}
                debt={d}
                rates={rates}
                displayCurrency={displayCurrency}
                onRecordPaymentClick={openPayment}
              />
            ))}
          </div>
        )
      )}

      {view === "people" && (
        partyGroups.length === 0 ? (
          <EmptyState
            icon="Scale"
            title={t.debts.perPersonEmpty}
            description={t.debts.emptyDesc}
            actionLabel={"+ " + t.debts.addBtn}
            onAction={() => setIsAddModalOpen(true)}
            mascot="search"
          />
        ) : (
          <div className="flex flex-col gap-2.5">
            {partyGroups.map((group) => {
              const expanded = expandedParty === group.key;
              const groupDebts = group.debts as unknown as DebtListItem[];
              const byCurrency = new Map<string, number>();
              for (const d of groupDebts) {
                const s = summaries.get(d.id);
                const cur = d.currency || DEFAULT_CURRENCY;
                byCurrency.set(cur, (byCurrency.get(cur) ?? 0) + (s?.principalRemaining ?? 0));
              }
              const currencies = [...byCurrency.entries()].sort((a, b) => b[1] - a[1]);
              const convertedTotal = convertSum(
                currencies.map(([currency, amount]) => ({ amount, currency })),
              );
              return (
                <div key={group.key} className="rounded-xl glass flex flex-col min-w-0">
                  <button
                    type="button"
                    onClick={() => setExpandedParty(expanded ? null : group.key)}
                    aria-expanded={expanded}
                    className="p-3.5 sm:p-4 flex items-center gap-3 text-left cursor-pointer min-w-0"
                  >
                    <div className="w-9 h-9 rounded-full glass-soft flex items-center justify-center shrink-0 font-bold text-xs text-foreground">
                      {group.name.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                      <span className="text-sm font-bold text-foreground break-words line-clamp-2">{group.name}</span>
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-foreground-secondary">
                        <span>{group.count} {t.debts.viewContracts}</span>
                        {group.nextDueDate && (
                          <span className="font-mono">{formatDate(group.nextDueDate, "dd MMM yyyy", language)}</span>
                        )}
                      </span>
                      {currencies.length > 0 && (
                        <span className="text-[11px] font-mono tnum text-foreground-secondary truncate">
                          {currencies.slice(0, 2).map(([cur, amt]) => (
                            <span key={cur} className="mr-2">
                              <MoneyValue amount={amt} currency={cur} className="font-semibold text-foreground" />
                            </span>
                          ))}
                          {currencies.length > 2 && <span>+{currencies.length - 2}</span>}
                          {currencies.length > 1 && (
                            <span className="text-foreground-secondary">
                              ≈ <MoneyValue amount={convertedTotal.total} currency={displayCurrency} />
                            </span>
                          )}
                        </span>
                      )}
                    </div>
                    <div className="shrink-0 flex items-center gap-1.5">
                      {group.hasOverdue && (
                        <Badge variant="danger">{t.debts.agingOverdue1_30.split(" ")[0]}</Badge>
                      )}
                      <ChevronDown className={cn("w-4 h-4 text-foreground-secondary transition-transform", expanded && "rotate-180")} />
                    </div>
                  </button>
                  {expanded && (
                    <div className="px-3.5 pb-3.5 sm:px-4 sm:pb-4 flex flex-col gap-2.5" key={group.key}>
                      {groupDebts.map((d) => (
                        <DebtCard
                          key={d.id}
                          debt={d}
                          rates={rates}
                          displayCurrency={displayCurrency}
                          onRecordPaymentClick={openPayment}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      )}

      {view === "month" && (
        <div className="flex flex-col gap-5">
          <section className="flex flex-col gap-2.5">
            <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
              <ArrowDownRight className="w-4 h-4 text-destructive" />
              {t.debts.toPay}
              <MoneyValue amount={dueByMonthEnd.payable.total} currency={displayCurrency} className="font-mono text-xs text-destructive" />
            </h2>
            {renderMonthRows(monthItems.payable, true)}
          </section>
          <section className="flex flex-col gap-2.5">
            <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
              <ArrowUpRight className="w-4 h-4 text-success" />
              {t.debts.toCollect}
              <MoneyValue amount={dueByMonthEnd.receivable.total} currency={displayCurrency} className="font-mono text-xs text-success" />
            </h2>
            {renderMonthRows(monthItems.receivable, false)}
          </section>
        </div>
      )}

      {/* Add Debt Sheet */}
      <BottomSheet
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        title={t.debts.modalTitle}
        className="max-w-md"
      >
        <DebtForm
          accounts={accounts}
          counterpartySuggestions={counterpartySuggestions}
          onSuccess={() => {
            setIsAddModalOpen(false);
            router.refresh();
          }}
        />
      </BottomSheet>

      {/* Payment Modal */}
      <DebtPaymentModal
        isOpen={!!paymentDebt}
        onClose={closePayment}
        debt={paymentDebt}
        accounts={accounts}
        presetAmount={presetAmount}
        onSuccess={() => router.refresh()}
      />
    </div>
  );
}
