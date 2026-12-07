"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Account, Debt, DebtType, DebtStatus } from "@/types/database";
import { EnrichedDebtWithPayments } from "@/actions/debts";
import { DebtCard } from "@/components/debts/debt-card";
import { DebtForm } from "@/components/debts/debt-form";
import { clearDraftOnClose } from "@/lib/storage/form-draft";
import { DebtPaymentModal } from "@/components/debts/debt-payment-modal";
import { Modal } from "@/components/ui/modal";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { DEFAULT_CURRENCY } from "@/lib/constants/currencies";
import { convertAmountSafe, type ForexRatesMap } from "@/lib/utils/currency";
import { useLanguage } from "@/lib/i18n/language-context";
import { usePreferredCurrency } from "@/lib/storage/preferred-currency";
import { FxAsOfNote, MoneyValue } from "@/components/ui/money-display";
import { Plus, ArrowDownRight, ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils/cn";

interface DebtsManagerProps {
  debts: EnrichedDebtWithPayments[];
  accounts: Account[];
  rates?: ForexRatesMap;
  ratesAsOf?: string | null;
}

export function DebtsManager({ debts, accounts, rates, ratesAsOf }: DebtsManagerProps) {
  const router = useRouter();
  const { t, language } = useLanguage();
  const displayCurrency = usePreferredCurrency();
  const [typeFilter, setTypeFilter] = useState<DebtType | "all">("all");
  const [statusFilter, setStatusFilter] = useState<DebtStatus | "all">("all");
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [paymentDebt, setPaymentDebt] = useState<Debt | null>(null);

  const filtered = debts.filter((d) => {
    if (typeFilter !== "all" && d.type !== typeFilter) return false;
    if (statusFilter !== "all" && d.status !== statusFilter) return false;
    return true;
  });

  const sumActive = (type: DebtType) => {
    let total = 0;
    let hasMissingRate = false;
    for (const d of debts) {
      if (d.type !== type || d.status !== "active") continue;
      const rawAmount = Number(d.remaining_amount);
      if (!Number.isFinite(rawAmount)) {
        hasMissingRate = true;
        continue;
      }
      const amount = rawAmount;
      const currency = d.currency || DEFAULT_CURRENCY;
      if (currency === displayCurrency) {
        total += amount;
        continue;
      }
      const converted = convertAmountSafe(amount, currency, displayCurrency, rates);
      if (converted === null) {
        hasMissingRate = true;
        continue;
      }
      total += converted;
    }
    return { total, hasMissingRate };
  };

  const { total: totalActiveDebts, hasMissingRate: hasMissingDebtRate } = sumActive("debt");
  const { total: totalActiveReceivables, hasMissingRate: hasMissingReceivableRate } = sumActive("receivable");
  const rateUnavailableLabel = language === "en" ? "Some rates unavailable" : "Sebagian kurs tidak tersedia";

  return (
    <div className="flex flex-col gap-5">
      {/* Dynamic Bilingual Header */}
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

      {/* Overview stats */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div className="p-4 sm:p-5 rounded-xl glass-strong flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-lg glass-soft text-destructive flex items-center justify-center shrink-0">
            <ArrowDownRight className="w-5 h-5 stroke-[2.5]" />
          </div>
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary block truncate">
              {t.debts.totalDebts} ({displayCurrency})
            </span>
            <MoneyValue
              amount={totalActiveDebts}
              currency={displayCurrency}
              className="text-lg sm:text-xl font-bold text-destructive tracking-tight block truncate"
            />
            {hasMissingDebtRate && (
              <span className="text-[10px] text-foreground-secondary block">{rateUnavailableLabel}</span>
            )}
          </div>
        </div>

        <div className="p-4 sm:p-5 rounded-xl glass-strong flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-lg glass-soft text-success flex items-center justify-center shrink-0">
            <ArrowUpRight className="w-5 h-5 stroke-[2.5]" />
          </div>
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary block truncate">
              {t.debts.totalReceivables} ({displayCurrency})
            </span>
            <MoneyValue
              amount={totalActiveReceivables}
              currency={displayCurrency}
              className="text-lg sm:text-xl font-bold text-success tracking-tight block truncate"
            />
            {hasMissingReceivableRate && (
              <span className="text-[10px] text-foreground-secondary block">{rateUnavailableLabel}</span>
            )}
          </div>
        </div>
      </div>

      {/* Filter and Action bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar text-xs">
          {[
            { label: t.debts.allTypes, value: "all" },
            { label: t.debts.debtType, value: "debt" },
            { label: t.debts.receivableType, value: "receivable" },
          ].map((tItem) => (
            <button
              key={tItem.value}
              onClick={() => setTypeFilter(tItem.value as DebtType | "all")}
              className={cn(
                "px-3 py-1.5 rounded-md text-[11px] font-semibold transition-colors shrink-0 whitespace-nowrap cursor-pointer border",
                typeFilter === tItem.value
                  ? "gloss-strong border border-primary/20"
                  : "glass-soft text-foreground-secondary",
              )}
            >
              {tItem.label}
            </button>
          ))}

          {/* Radix UI Select Component */}
          <Select
            value={statusFilter}
            onValueChange={(val) => setStatusFilter(val as DebtStatus | "all")}
          >
            <SelectTrigger className="h-8 text-[11px] w-30 shrink-0">
              <SelectValue placeholder={t.debts.allStatus} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t.debts.allStatus}</SelectItem>
              <SelectItem value="active">{t.debts.activeStatus}</SelectItem>
              <SelectItem value="paid">{t.debts.paidStatus}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <Button
          size="sm"
          onClick={() => setIsAddModalOpen(true)}
          className="gap-1.5 shrink-0 whitespace-nowrap self-start sm:self-auto"
        >
          <Plus className="w-3.5 h-3.5" />
          {t.debts.addBtn}
        </Button>
      </div>

      {/* List */}
      {filtered.length === 0 ? (
        <EmptyState
          icon="Scale"
          title={t.debts.emptyTitle}
          description={t.debts.emptyDesc}
          actionLabel={"+ " + t.debts.addBtn}
          onAction={() => setIsAddModalOpen(true)}
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {filtered.map((d) => (
            <DebtCard
              key={d.id}
              debt={d}
              rates={rates}
              displayCurrency={displayCurrency}
              onRecordPaymentClick={() => setPaymentDebt(d)}
            />
          ))}
        </div>
      )}

      {/* Add Debt Modal */}
      <Modal
        isOpen={isAddModalOpen}
        onClose={clearDraftOnClose('debt:new', () => setIsAddModalOpen(false))}
        title={t.debts.modalTitle}
        maxWidth="md"
      >
        <DebtForm
          accounts={accounts}
          onSuccess={() => {
            setIsAddModalOpen(false);
            router.refresh();
          }}
        />
      </Modal>

      {/* Payment Modal */}
      <DebtPaymentModal
        isOpen={!!paymentDebt}
        onClose={() => setPaymentDebt(null)}
        debt={paymentDebt}
        accounts={accounts}
        onSuccess={() => router.refresh()}
      />
    </div>
  );
}
