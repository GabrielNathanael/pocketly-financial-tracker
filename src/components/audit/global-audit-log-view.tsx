"use client";

import React, { useState, useEffect, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AuditLog } from "@/types/database";
import { formatInstantInTimeZone } from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { humanizeAuditLog } from "@/lib/utils/audit-humanizer";
import { AuditItemsList } from "@/components/audit/audit-items-list";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/i18n/language-context";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import {
  Search,
  PlusCircle,
  Edit,
  Trash2,
  ArrowRight,
  ArrowLeft,
  History,
  Sparkles,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";

interface GlobalAuditLogViewProps {
  initialLogs: AuditLog[];
  total: number;
  page: number;
  totalPages: number;
  initialStart?: string;
  initialEnd?: string;
  initialModule?: string;
  initialAction?: string;
  initialSearch?: string;
}

type ModuleFilter =
  | "all"
  | "transactions"
  | "transfers"
  | "stock_trades"
  | "crypto_trades"
  | "etf_trades"
  | "investment_assets"
  | "investment_asset_events"
  | "legacy_investment_incomes"
  | "recurring_transactions"
  | "savings_goals"
  | "savings_goal_deposits"
  | "debts"
  | "debt_payments"
  | "accounts"
  | "categories"
  | "budgets"
  | "tag_rules"
  | "spending_needs"
  | "purchase_interval_dismissals"
  | "split_bills"
  | "split_bill_contacts"
  | "pocky_conversations"
  | "pocky_memories";
type ActionFilter = "all" | "INSERT" | "UPDATE" | "DELETE";

const PAGE_SIZE = 50;

export function GlobalAuditLogView({
  initialLogs,
  total,
  page,
  totalPages,
  initialStart,
  initialEnd,
  initialModule,
  initialAction,
  initialSearch,
}: GlobalAuditLogViewProps) {
  const { language, t } = useLanguage();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const isPrivate = usePrivacyMode();
  const timeZone = useTimeZone();

  const maskMoneyInText = (value?: string) => {
    if (!isPrivate || !value) return value;
    // Mask currency-like amounts while preserving surrounding text (best effort).
    // ISO-aware: common symbols and any 3-letter currency code before an amount.
    return value.replace(
      /([-+]?\s*(?:Rp\b\s*|S\$|US\$|[€£¥₹₩₫฿₱₦$])\s*[\d.,]+(?:\s?(?:jt|rb|M|B|K|k))?)/g,
      (m) => maskCurrency(m.trim(), true),
    ).replace(
      /([-+]?\s*[A-Z]{3}\s+[\d.,]+(?:\s?(?:jt|rb|M|B|K|k))?)/g,
      (m) => maskCurrency(m.trim(), true),
    );
  };

  const [moduleFilter, setModuleFilter] = useState<ModuleFilter>(
    (initialModule as ModuleFilter) || "all",
  );
  const [actionFilter, setActionFilter] = useState<ActionFilter>(
    (initialAction as ActionFilter) || "all",
  );
  const [startDate, setStartDateLocal] = useState(initialStart || "");
  const [endDate, setEndDateLocal] = useState(initialEnd || "");
  const [search, setSearch] = useState(initialSearch || "");

  const pushParams = (overrides: Record<string, string>) => {
    const params = new URLSearchParams();
    const next = {
      start: startDate,
      end: endDate,
      module: moduleFilter,
      action: actionFilter,
      search,
      page: String(page),
      ...overrides,
    };
    if (next.start) params.set("start", next.start);
    if (next.end) params.set("end", next.end);
    if (next.module && next.module !== "all") params.set("module", next.module);
    if (next.action && next.action !== "all") params.set("action", next.action);
    if (next.search) params.set("search", next.search);
    if (next.page && next.page !== "1") params.set("page", next.page);
    startTransition(() => {
      router.push(`?${params.toString()}`);
    });
  };

  // Debounced server search
  useEffect(() => {
    if (search === (initialSearch || "")) return;
    const timer = setTimeout(() => {
      pushParams({ search, page: "1" });
    }, 450);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const moduleOptions: Array<{ label: string; value: ModuleFilter }> = [
    { label: t.auditLog.modules.all, value: "all" },
    { label: t.auditLog.modules.transactions, value: "transactions" },
    { label: t.auditLog.modules.transfers, value: "transfers" },
    { label: t.auditLog.modules.stockTrades, value: "stock_trades" },
    { label: t.auditLog.modules.cryptoTrades, value: "crypto_trades" },
    { label: t.auditLog.modules.etfTrades, value: "etf_trades" },
    { label: t.auditLog.modules.investmentAssets, value: "investment_assets" },
    { label: t.auditLog.modules.investmentAssetEvents, value: "investment_asset_events" },
    { label: t.auditLog.modules.legacyInvestmentIncomes, value: "legacy_investment_incomes" },
    {
      label: t.auditLog.modules.recurringTransactions,
      value: "recurring_transactions",
    },
    { label: t.auditLog.modules.savingsGoals, value: "savings_goals" },
    { label: t.auditLog.modules.goalDeposits, value: "savings_goal_deposits" },
    { label: t.auditLog.modules.debts, value: "debts" },
    { label: t.auditLog.modules.debtPayments, value: "debt_payments" },
    { label: t.auditLog.modules.accounts, value: "accounts" },
    { label: t.auditLog.modules.categories, value: "categories" },
    { label: t.auditLog.modules.budgets, value: "budgets" },
    { label: t.auditLog.modules.tagRules, value: "tag_rules" },
    { label: t.auditLog.modules.spendingNeeds, value: "spending_needs" },
    { label: t.auditLog.modules.purchaseDismissals, value: "purchase_interval_dismissals" },
    { label: t.auditLog.modules.splitBills, value: "split_bills" },
    { label: t.auditLog.modules.splitBillContacts, value: "split_bill_contacts" },
    {
      label: t.auditLog.modules.pockyConversations,
      value: "pocky_conversations",
    },
    { label: t.auditLog.modules.pockyMemories, value: "pocky_memories" },
  ];

  const actionOptions: Array<{ label: string; value: ActionFilter }> = [
    { label: t.auditLog.actions.all, value: "all" },
    { label: t.auditLog.actions.created, value: "INSERT" },
    { label: t.auditLog.actions.updated, value: "UPDATE" },
    { label: t.auditLog.actions.deleted, value: "DELETE" },
  ];

  const hasActiveFilters =
    moduleFilter !== "all" ||
    actionFilter !== "all" ||
    startDate !== "" ||
    endDate !== "" ||
    search !== "";

  const handleResetFilters = () => {
    setModuleFilter("all");
    setActionFilter("all");
    setStartDateLocal("");
    setEndDateLocal("");
    setSearch("");
    startTransition(() => {
      router.push("?");
    });
  };

  return (
    <div className="flex flex-col gap-5 max-w-4xl mx-auto">
      {/* Header Bar */}
      <div className="flex items-center justify-between">
        <Link
          href="/settings"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground-secondary hover:text-foreground transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t.auditLog.backToSettings}</span>
        </Link>
        <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded glass-soft text-foreground-secondary">
          {t.auditLog.title}
        </span>
      </div>

      {/* Page Title */}
      <div className="p-4 sm:p-5 rounded-xl glass flex items-center gap-3.5">
        <div className="w-10 h-10 rounded-lg gloss-strong flex items-center justify-center shrink-0">
          <History className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <h1 className="text-base sm:text-lg font-bold tracking-tight text-foreground">
            {t.nav.auditTrail}
          </h1>
          <p className="text-xs text-foreground-secondary mt-0.5 leading-relaxed">
            {t.auditLog.subtitle}
          </p>
        </div>
      </div>

      {/* Advanced Filter Panel */}
      <div
        className={cn(
          "p-4 rounded-xl glass flex flex-col gap-3 transition-opacity",
          isPending && "opacity-60 pointer-events-none",
        )}
      >
        {/* Row 1: Search & Date Range */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="relative sm:col-span-2">
            <Search className="z-10 w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-foreground-secondary pointer-events-none" />
            <input
              type="text"
              placeholder={
                t.auditLog.searchPlaceholder ||
                "Cari riwayat, akun, kategori, nominal..."
              }
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-8.5 pr-3 py-2 text-xs glass-soft rounded-lg text-foreground placeholder:text-foreground-secondary focus:outline-none focus:border-border-strong transition-colors"
            />
          </div>

          <div>
            <DateRangePicker
              startDate={startDate}
              endDate={endDate}
              onChange={(s, e) => {
                // Single push with both dates — calling setStartDate +
                // setEndDate separately pushed twice and the second push
                // used stale state, dropping the start date.
                setStartDateLocal(s);
                setEndDateLocal(e);
                pushParams({ start: s, end: e, page: "1" });
              }}
              placeholder={t.auditLog.dateRange}
            />
          </div>
        </div>

        {/* Row 2: Module Chips */}
        <div className="flex flex-col gap-1 pt-1 border-t border-border">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.auditLog.moduleLabel}
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="text-xs text-destructive hover:underline flex items-center gap-1 cursor-pointer font-semibold"
              >
                <X className="w-3.5 h-3.5" />
                <span>{t.auditLog.resetFilters}</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 py-0.5">
            <SearchableSelect
              value={moduleFilter}
              onValueChange={(v) => {
                setModuleFilter(v as ModuleFilter);
                pushParams({ module: v, page: "1" });
              }}
              options={moduleOptions}
              placeholder={t.auditLog.moduleLabel}
              searchPlaceholder={language === "en" ? "Search module..." : "Cari modul..."}
            />
            <SearchableSelect
              value={actionFilter}
              onValueChange={(v) => {
                setActionFilter(v as ActionFilter);
                pushParams({ action: v, page: "1" });
              }}
              options={actionOptions}
              placeholder={t.auditLog.actions.all}
              searchPlaceholder={language === "en" ? "Search action..." : "Cari aksi..."}
            />
          </div>
        </div>
      </div>

      {/* Loading indicator */}
      {isPending && (
        <div className="text-center text-xs text-foreground-secondary py-2 animate-pulse">
          {t.auditLog.loadingData}
        </div>
      )}

      {/* Logs Timeline List */}
      {initialLogs.length === 0 ? (
        <div className="p-8 text-center glass rounded-xl text-xs text-foreground-secondary">
          {t.auditLog.emptySearch ||
            "Tidak ada catatan audit yang cocok dengan kriteria filter."}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {initialLogs.map((log) => {
            const h = humanizeAuditLog(log, language, timeZone);

            return (
              <div
                key={log.id}
                className="p-4 sm:p-5 rounded-xl glass flex flex-col gap-3 transition-colors hover:border-border-strong"
              >
                {/* Header row */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap min-w-0">
                    <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded glass-soft text-foreground-secondary shrink-0">
                      {h.moduleName}
                    </span>
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md border shrink-0",
                        h.badgeType === "create"
                          ? "bg-success-muted text-success border-success/20"
                          : h.badgeType === "update"
                            ? "bg-info-muted text-info border-info/20"
                            : "bg-destructive-muted text-destructive border-destructive/20",
                      )}
                    >
                      {h.badgeType === "create" && (
                        <PlusCircle className="w-3 h-3" />
                      )}
                      {h.badgeType === "update" && <Edit className="w-3 h-3" />}
                      {h.badgeType === "delete" && (
                        <Trash2 className="w-3 h-3" />
                      )}
                      {h.badgeLabel}
                    </span>
                    {(log.source === "pocky" || log.pocky_action_id) && (
                      <span
                        title={t.auditLog.pockyBadgeHint}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-primary/20 bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary"
                      >
                        <Sparkles className="w-3 h-3" />
                        {t.auditLog.pockyBadge}
                      </span>
                    )}
                    <h3 className="text-xs sm:text-sm font-bold text-foreground truncate">
                      {maskMoneyInText(h.title)}
                    </h3>
                  </div>

                  <span className="text-[11px] font-mono text-foreground-secondary shrink-0">
                    {`${formatInstantInTimeZone(
                      log.changed_at,
                      timeZone,
                      {
                        weekday: "long",
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      },
                      language === "en" ? "en-US" : "id-ID",
                    )} - ${formatInstantInTimeZone(
                      log.changed_at,
                      timeZone,
                      {
                        hour: "2-digit",
                        minute: "2-digit",
                        hour12: language === "en",
                      },
                      language === "en" ? "en-US" : "id-ID",
                    )}`}
                  </span>
                </div>

                {/* Friendly Summary Text */}
                <p className="text-xs text-foreground-secondary leading-relaxed">
                  {maskMoneyInText(h.summary)}
                </p>

                {/* Humanized Change Diff List */}
                {h.changes.length > 0 && (
                  <div className="flex flex-col gap-1.5 p-3 rounded-lg glass text-xs">
                    {h.changes.map((c, cIdx) =>
                      c.items ? (
                        <div key={cIdx} className="flex flex-col gap-1.5 text-[11px]">
                          <span className="font-semibold text-foreground-secondary">
                            {c.field}:
                          </span>
                          {c.itemsFrom && c.itemsFrom.length > 0 && (
                            <>
                              <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                                {t.transactions.fromLabel}
                              </span>
                              <AuditItemsList
                                items={c.itemsFrom}
                                currency={c.currencyFrom || c.currency || "IDR"}
                                muted
                              />
                              <span className="mt-2 border-t border-border pt-2 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                                {t.transactions.toLabel}
                              </span>
                            </>
                          )}
                          {c.items.length > 0 ? (
                            <AuditItemsList
                              items={c.items}
                              currency={c.currency || "IDR"}
                              hideTotal={c.itemsDiff}
                            />
                          ) : (
                            <span className="font-mono text-foreground-secondary">
                              {maskMoneyInText(c.to)}
                            </span>
                          )}
                        </div>
                      ) : (
                        <div
                          key={cIdx}
                          className="flex items-start justify-between gap-2 flex-wrap text-[11px]"
                        >
                          <span className="font-semibold text-foreground-secondary shrink-0">
                            {c.field}:
                          </span>
                          <div className="flex items-center gap-2 font-mono flex-wrap justify-end">
                            {c.from && (
                              <span className="px-1.5 py-0.5 rounded border border-destructive/20 bg-destructive-muted text-destructive line-through">
                                {maskMoneyInText(c.from)}
                              </span>
                            )}
                            {c.from && c.to && (
                              <ArrowRight className="w-3 h-3 text-foreground-secondary shrink-0" />
                            )}
                            {c.to && (
                              <span className="px-1.5 py-0.5 rounded border border-success/20 bg-success-muted font-bold text-success">
                                {maskMoneyInText(c.to)}
                              </span>
                            )}
                          </div>
                        </div>
                      ),
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {/* Pagination Controls (server-side) */}
          {totalPages > 1 && (
            <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 p-3.5 rounded-xl glass text-xs">
              <span className="text-foreground-secondary font-medium text-center sm:text-left">
                {t.common.showing}{" "}
                <span className="font-bold text-foreground">
                  {initialLogs.length === 0
                    ? 0
                    : (page - 1) * PAGE_SIZE + 1}
                </span>{" "}
                - {(page - 1) * PAGE_SIZE + initialLogs.length} / {total}
              </span>
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => pushParams({ page: String(page - 1) })}
                  className="flex-1 sm:flex-initial text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {t.auditLog.previousPage}
                </Button>
                <span className="font-mono text-foreground-secondary shrink-0">
                  {page} / {totalPages}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => pushParams({ page: String(page + 1) })}
                  className="flex-1 sm:flex-initial text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {t.auditLog.nextPage}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
