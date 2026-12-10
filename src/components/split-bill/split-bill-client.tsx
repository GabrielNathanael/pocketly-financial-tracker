"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Trash2, ArrowLeft, Receipt, Check, X } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { MoneyValue } from "@/components/ui/money-display";
import { useLanguage } from "@/lib/i18n/language-context";
import {
  deleteSplitBill,
  deleteSplitBills,
  getSplitBillsPage,
  type SplitBillListItem,
  type SplitBillStatusFilter,
} from "@/actions/split-bills";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Mascot } from "@/components/ui/mascot";

const PAGE_SIZE = 50;

export function SplitBillClient({
  initialBills,
  initialTotal,
  initialCounts,
}: {
  initialBills: SplitBillListItem[];
  initialTotal: number;
  initialCounts: { all: number; draft: number; balanced: number };
}) {
  const { t, language } = useLanguage();
  // Server-paginated list: first page + status counts arrive as props;
  // filter changes and load-more fetch further pages on demand.
  const [bills, setBills] = useState(initialBills);
  const [total, setTotal] = useState(initialTotal);
  const [counts, setCounts] = useState(initialCounts);
  const [prevInitialBills, setPrevInitialBills] = useState(initialBills);
  if (initialBills !== prevInitialBills) {
    setPrevInitialBills(initialBills);
    setBills(initialBills);
    setTotal(initialTotal);
    setCounts(initialCounts);
  }
  const [pendingDelete, setPendingDelete] = useState<SplitBillListItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [filter, setFilter] = useState<SplitBillStatusFilter>("all");
  const [isLoadingPage, setIsLoadingPage] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showBulkDelete, setShowBulkDelete] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);

  const filters: Array<{ id: "all" | "draft" | "balanced"; label: string }> = [
    { id: "all", label: t.common.all },
    { id: "balanced", label: t.splitBill.balanced },
    { id: "draft", label: t.splitBill.draft },
  ];

  // `bills` is already the server-filtered, loaded window for `filter`.
  const filtered = bills;

  const decrementCounts = (deleted: SplitBillListItem[]) => {
    if (deleted.length === 0) return;
    const deletedDraft = deleted.filter((b) => b.status === "draft").length;
    const deletedBalanced = deleted.length - deletedDraft;
    setCounts((prev) => ({
      all: Math.max(0, prev.all - deleted.length),
      draft: Math.max(0, prev.draft - deletedDraft),
      balanced: Math.max(0, prev.balanced - deletedBalanced),
    }));
    setTotal((prev) => Math.max(0, prev - deleted.length));
  };

  const handleFilterChange = async (next: SplitBillStatusFilter) => {
    if (next === filter || isLoadingPage) return;
    setFilter(next);
    // Selection belongs to the previously loaded window; reset it so
    // bulk actions never reference rows outside the loaded pages.
    setSelectMode(false);
    setSelectedIds(new Set());
    setIsLoadingPage(true);
    try {
      const page = await getSplitBillsPage(next, 0, PAGE_SIZE);
      setBills(page.bills);
      setTotal(page.total);
    } catch {
      // Keep the previously displayed list on fetch failure.
    } finally {
      setIsLoadingPage(false);
    }
  };

  const handleLoadMore = async (showAll = false) => {
    if (isLoadingMore || bills.length >= total) return;
    setIsLoadingMore(true);
    try {
      let offset = bills.length;
      for (;;) {
        const page = await getSplitBillsPage(filter, offset, PAGE_SIZE);
        if (page.bills.length === 0) break;
        setBills((prev) => {
          const seen = new Set(prev.map((b) => b.id));
          return [...prev, ...page.bills.filter((b) => !seen.has(b.id))];
        });
        setTotal(page.total);
        offset += page.bills.length;
        if (!showAll || offset >= page.total || page.bills.length < PAGE_SIZE) break;
      }
    } catch {
      // Leave the button available for a retry.
    } finally {
      setIsLoadingMore(false);
    }
  };

  const handleDelete = async () => {
    if (!pendingDelete) return;
    const deleted = pendingDelete;
    setIsDeleting(true);
    try {
      const res = await deleteSplitBill(deleted.id);
      if (res?.error) { toast.error(res.error); return; }
      setBills((prev) => prev.filter((b) => b.id !== deleted.id));
      decrementCounts([deleted]);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(deleted.id);
        return next;
      });
      toast.success(t.splitBill.deleted);
      setPendingDelete(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllFiltered = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const allSelected = filtered.length > 0 && filtered.every((b) => next.has(b.id));
      if (allSelected) {
        filtered.forEach((b) => next.delete(b.id));
      } else {
        filtered.forEach((b) => next.add(b.id));
      }
      return next;
    });
  };

  const clearSelection = () => {
    setSelectMode(false);
    setSelectedIds(new Set());
  };

  const handleBulkDelete = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setIsBulkDeleting(true);
    try {
      const res = await deleteSplitBills(ids);
      if (res?.error) {
        toast.error(res.error);
        return;
      }
      const deletedLoaded = bills.filter((b) => selectedIds.has(b.id));
      setBills((prev) => prev.filter((b) => !selectedIds.has(b.id)));
      decrementCounts(deletedLoaded);
      toast.success(t.splitBill.deleted);
      setShowBulkDelete(false);
      clearSelection();
    } finally {
      setIsBulkDeleting(false);
    }
  };

  const allFilteredSelected = filtered.length > 0 && filtered.every((b) => selectedIds.has(b.id));

  return (
    <div className="max-w-3xl mx-auto flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <Link
            href="/split-bill"
            className="glass-soft w-10 h-10 shrink-0 rounded-full flex items-center justify-center hover:text-primary transition-colors"
            aria-label={t.common.back}
            title={t.common.back}
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-foreground truncate">{t.splitBill.history}</h1>
            <p className="text-xs text-foreground-secondary truncate">{counts.all} {t.splitBill.title.toLowerCase()}</p>
          </div>
        </div>
        {bills.length > 0 && (
          <div className="flex items-center gap-2 shrink-0">
            {selectMode ? (
              <>
                <button
                  type="button"
                  onClick={selectAllFiltered}
                  className="glass-soft h-9 px-3 rounded-full text-xs font-semibold text-foreground hover:text-primary transition-colors"
                >
                  {allFilteredSelected ? (language === "id" ? "Batal pilih semua" : "Deselect all") : (language === "id" ? "Pilih semua" : "Select all")}
                </button>
                <button
                  type="button"
                  onClick={clearSelection}
                  className="glass-soft w-9 h-9 rounded-full flex items-center justify-center text-foreground-secondary hover:text-primary transition-colors"
                  aria-label={t.common.cancel}
                  title={t.common.cancel}
                >
                  <X className="w-4 h-4" />
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setSelectMode(true)}
                className="glass-soft h-9 px-3 rounded-full text-xs font-semibold text-foreground hover:text-primary transition-colors"
              >
                {language === "id" ? "Pilih" : "Select"}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Filter status */}
      {counts.all > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto scrollbar-none [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
          {filters.map((f) => {
            const count = counts[f.id];
            if (count === 0 && f.id !== "all") return null;
            const active = filter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                disabled={isLoadingPage}
                onClick={() => void handleFilterChange(f.id)}
                className={cn(
                  "shrink-0 inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
                  active
                    ? "gloss-strong border-transparent"
                    : "glass-soft text-foreground-secondary hover:text-foreground",
                )}
              >
                {f.label}
                <span className={cn("font-mono text-[10px]", active ? "opacity-70" : "opacity-60")}>{count}</span>
              </button>
            );
          })}
        </div>
      )}

      {counts.all === 0 ? (
        <div className="glass rounded-xl p-8 text-center">
          <Mascot mood="happy" interactive={false} showTip={false} className="w-16 h-16 mx-auto mb-2" />
          <p className="text-sm font-semibold text-foreground">{t.splitBill.noBills}</p>
          <p className="text-xs text-foreground-secondary mt-1">{t.splitBill.noBillsDesc}</p>
        </div>
      ) : bills.length === 0 ? (
        <div className="glass rounded-xl p-8 text-center">
          <p className="text-sm font-semibold text-foreground">
            {language === "id" ? "Tidak ada patungan di filter ini" : "No split bills in this filter"}
          </p>
        </div>
      ) : (
        <>
        <div className={cn("flex flex-col gap-2", isLoadingPage && "opacity-60 pointer-events-none")}>
          {filtered.map((b) => {
            const selected = selectedIds.has(b.id);
            return (
              <div
                key={b.id}
                className={cn(
                  "group flex items-center gap-3 p-3.5 rounded-2xl transition-colors",
                  selected
                    ? "glass-strong outline-1 outline-border-strong"
                    : "glass hover:outline-1 hover:outline-border-strong/40",
                )}
              >
                {selectMode ? (
                  <button
                    type="button"
                    onClick={() => toggleSelect(b.id)}
                    className="w-10 h-10 shrink-0 flex items-center justify-center transition-colors"
                    aria-label={selected ? (language === "id" ? "Batal pilih" : "Deselect") : (language === "id" ? "Pilih" : "Select")}
                  >
                    <span
                      className={cn(
                        "w-5 h-5 rounded-[5px] border flex items-center justify-center transition-colors",
                        selected
                          ? "gloss-strong border-transparent"
                          : "border-foreground-muted bg-transparent",
                      )}
                    >
                      {selected && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
                    </span>
                  </button>
                ) : (
                  <span className="glass-soft w-10 h-10 shrink-0 rounded-xl flex items-center justify-center text-foreground-secondary">
                    <Receipt className="w-4 h-4" />
                  </span>
                )}
                <Link
                  href={selectMode ? "#" : `/split-bill/${b.id}`}
                  onClick={(e) => {
                    if (selectMode) {
                      e.preventDefault();
                      toggleSelect(b.id);
                    }
                  }}
                  className="flex-1 min-w-0"
                >
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <p className="text-sm font-bold text-foreground truncate">
                      {b.title || "Split Bill"}
                    </p>
                    <span className={cn("text-[10px] px-2 py-0.5 rounded-full font-semibold border",
                      b.status === "balanced" ? "bg-success-muted text-success border-success/20" : "glass-soft text-foreground-secondary border-transparent")}>
                      {b.status === "balanced" ? t.splitBill.balanced : t.splitBill.draft}
                    </span>
                    {b.split_mode === "equal" && (
                      <span className="glass-soft text-[10px] px-2 py-0.5 rounded-full font-bold text-foreground-secondary">
                        {t.splitBill.equalSplit}
                      </span>
                    )}
                    {b.my_recorded_transaction_id && (
                      <span className="glass-soft text-[10px] px-2 py-0.5 rounded-full font-semibold text-foreground">{t.splitBill.recorded}</span>
                    )}
                  </div>
                  <p className="text-[11px] text-foreground-secondary mt-1 truncate">
                    {b.bill_date
                      ? new Date(b.bill_date + "T00:00:00").toLocaleDateString(language === "id" ? "id-ID" : "en-US", { day: "numeric", month: "short", year: "numeric" })
                      : "-"}
                  </p>
                  <MoneyValue
                    amount={Number(b.grand_total_amount) || 0}
                    currency={b.currency}
                    className="text-xs sm:text-sm font-semibold text-foreground mt-0.5 whitespace-nowrap overflow-hidden text-ellipsis block"
                  />
                </Link>
                {!selectMode && (
                  <button onClick={() => setPendingDelete(b)} className="p-2 rounded-lg text-foreground-secondary hover:bg-destructive-muted hover:text-destructive transition-colors cursor-pointer shrink-0" title={t.splitBill.delete} aria-label={t.splitBill.delete}><Trash2 className="w-4 h-4" /></button>
                )}
              </div>
            );
          })}
        </div>

        {bills.length < total && (
          <div className="glass-soft flex flex-col sm:flex-row items-center justify-between gap-2 p-2.5 rounded-xl text-xs">
            <span className="text-foreground-secondary font-medium text-center sm:text-left text-[11px]">
              {t.common.showing}{" "}
              <span className="font-bold text-foreground">{bills.length}</span> / {total}
            </span>
            <div className="flex items-center gap-1.5 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => void handleLoadMore(false)}
                disabled={isLoadingMore}
                className="flex-1 sm:flex-initial text-xs font-bold cursor-pointer h-7 px-2.5 rounded-lg glass-soft hover:text-foreground transition-colors disabled:opacity-60"
              >
                {isLoadingMore ? t.common.loading : `${t.common.loadMore} (+${Math.min(PAGE_SIZE, total - bills.length)})`}
              </button>
              <button
                type="button"
                onClick={() => void handleLoadMore(true)}
                disabled={isLoadingMore}
                className="flex-1 sm:flex-initial text-xs text-foreground-secondary hover:text-foreground cursor-pointer h-7 px-2"
              >
                {t.common.showAll}
              </button>
            </div>
          </div>
        )}
        </>
      )}

      {selectMode && selectedIds.size > 0 && (
        <div className="glass sticky bottom-3 mt-2 flex items-center justify-between gap-3 rounded-2xl p-3">
          <p className="text-sm font-semibold text-foreground">
            {selectedIds.size} {language === "id" ? "dipilih" : "selected"}
          </p>
          <button
            type="button"
            onClick={() => setShowBulkDelete(true)}
            className="h-9 px-4 rounded-full bg-destructive text-destructive-foreground text-xs font-bold hover:bg-destructive-hover transition-colors"
          >
            {language === "id" ? "Hapus terpilih" : "Delete selected"}
          </button>
        </div>
      )}

      <ConfirmDialog
        isOpen={!!pendingDelete}
        onClose={() => !isDeleting && setPendingDelete(null)}
        onConfirm={() => void handleDelete()}
        title={t.splitBill.deleteBillTitle}
        message={t.splitBill.deleteBillConfirm}
        confirmText={t.splitBill.delete}
        cancelText={t.common.cancel}
        variant="danger"
        isLoading={isDeleting}
      />

      <ConfirmDialog
        isOpen={showBulkDelete}
        onClose={() => !isBulkDeleting && setShowBulkDelete(false)}
        onConfirm={() => void handleBulkDelete()}
        title={t.splitBill.deleteBillTitle}
        message={
          language === "id"
            ? `Hapus ${selectedIds.size} split bill yang dipilih? Tindakan ini tidak bisa dibatalkan.`
            : `Delete ${selectedIds.size} selected split bills? This action cannot be undone.`
        }
        confirmText={t.splitBill.delete}
        cancelText={t.common.cancel}
        variant="danger"
        isLoading={isBulkDeleting}
      />
    </div>
  );
}
