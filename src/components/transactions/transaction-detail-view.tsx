"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Account, Category, EnrichedTransaction } from "@/types/database";
import { TransactionForm } from "@/components/transactions/transaction-form";
import { ReadOnlyPaymentSplits } from "@/components/transactions/payment-splits-summary";
import { deleteTransaction } from "@/actions/transactions";
import { DynamicIcon } from "@/components/ui/dynamic-icon";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { MoneyValue } from "@/components/ui/money-display";
import { findBracketTag, stripSystemTags } from "@/lib/utils/bracket-tags";
import { buildTransactionTags } from "@/lib/tags/tag-utils";
import {
  getItemBaseTotal,
  getItemMyTotal,
  getItemTotal,
  hasItemDiscount,
  parseItemsFromDescription,
  normalizeStoredItems,
} from "@/lib/utils/transaction-items";
import { savePinnedTemplate } from "@/lib/storage/pinned-templates";
import {
  parseChargesFromDescription,
  computeTransactionCharges,
  getExpectedItemsTotal,
} from "@/lib/utils/transaction-charges";
import { TransactionChargesSection } from "@/components/transactions/transaction-charges-section";
import { getCurrencyMinorUnit } from "@/lib/utils/currency";
import { clearFormDraft } from "@/lib/storage/form-draft";
import { useUnsavedChangesContext } from "@/lib/context/unsaved-changes-context";
import { useLanguage } from "@/lib/i18n/language-context";
import { formatCategoryName } from "@/lib/utils/category-i18n";
import { useUndo } from "@/lib/context/undo-context";
import { toast } from "sonner";
import {
  ArrowLeft,
  History,
  Edit2,
  Trash2,
  Pin,
  Check,
  Calendar,
  FileText,
  ListPlus,
  Hash,
  Target,
  Scale,
  Repeat,
  TrendingUp,
  Layers,
  Receipt,
} from "lucide-react";
import { formatInstantInTimeZone } from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";

interface TransactionDetailViewProps {
  transaction: EnrichedTransaction;
  accounts: Account[];
  categories: Category[];
  availableTags?: string[];
  initialEditing?: boolean;
  /** Owning debt when this row is a debt payment (resolved server-side). */
  debtId?: string | null;
  /** Owning split bill when this row is a recorded portion (resolved server-side). */
  splitBillId?: string | null;
}

export function TransactionDetailView({
  transaction,
  accounts,
  categories,
  availableTags,
  initialEditing = false,
  debtId: debtIdProp = null,
  splitBillId: splitBillIdProp = null,
}: TransactionDetailViewProps) {
  const router = useRouter();
  const { language, t } = useLanguage();
  const timeZone = useTimeZone();
  const { queueDelete } = useUndo();
  // Module-managed ledger rows (Goals/Debts/Recurring) get a dedicated
  // banner + link to the owning record instead of edit/delete actions.
  const refTag = findBracketTag(transaction.description || "", "Ref");
  const goalId = refTag?.inner.startsWith("goal-") ? refTag.inner.slice(5) : null;
  const debtRefId = refTag?.inner.startsWith("debt-") ? refTag.inner.slice(5) : null;
  const debtId = debtRefId ?? debtIdProp;
  const recurringId = transaction.recurring_id ?? null;
  const isInvestmentTx = !!(
    transaction.stock_trade_id ||
    transaction.crypto_trade_id ||
    transaction.etf_trade_id
  );
  const isGoalTx = !!goalId;
  const isTransferTx = !!transaction.transfer_id;
  const splitBillId = splitBillIdProp ?? null;
  const isManagedTx =
    isGoalTx || !!debtId || !!recurringId || isInvestmentTx || isTransferTx || !!splitBillId;
  const [isEditing, setIsEditing] = useState(initialEditing && !isManagedTx);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [isPinned, setIsPinned] = useState(false);
  const { requestNavigation } = useUnsavedChangesContext();

  useEffect(() => {
    if (initialEditing) {
      // Clean ?edit=1 from the address bar without a router navigation:
      // router.replace re-ran the whole server page for a URL-only change.
      window.history.replaceState(null, "", `/transactions/${transaction.id}`);
    }
  }, [initialEditing, transaction.id]);

  const account =
    accounts.find((a) => a.id === transaction.account_id) ||
    transaction.account;
  const category =
    categories.find((c) => c.id === transaction.category_id) ||
    transaction.category;
  const isSplitPayment = (transaction.payments?.length ?? 0) > 1;

  // Parse items and memo from description
  const rawDesc = transaction.description || "";
  let memoText = "";

  const memoTag = findBracketTag(rawDesc, "Memo");
  if (memoTag) {
    memoText = memoTag.inner.trim();
  }

  // Structured parse: handles "KOL BEIJING x0.414 (Rp 24.900) = Rp 10.309",
  // legacy "Beras (Rp 75.000)", and currencies with ,/. inside parens.
  // Prioritas: kolom JSONB `transactions.items` (data baru), fallback parsing description.
  const storedItems = normalizeStoredItems(transaction.items);
  const itemsList =
    storedItems.length > 0 ? storedItems : parseItemsFromDescription(rawDesc);

  // Bill-level charges tersimpan sebagai bracket [Charges: ...] (tanpa
  // migrasi). Dihitung berjenjang dari subtotal item neto.
  const chargesList = parseChargesFromDescription(rawDesc);
  const itemsTotalSum = itemsList.reduce(
    (s, i) => s + getItemTotal(i, transaction.currency),
    0,
  );
  const detailHasSharedItems = itemsList.some((i) => {
    const shares = parseFloat(i.shareCount ?? "");
    return (!isNaN(shares) && shares >= 2) || i.mySubtotal != null;
  });
  const myPortionSum = itemsList.reduce(
    (s, i) => s + getItemMyTotal(i, transaction.currency),
    0,
  );
  const detailChargesCalc = computeTransactionCharges(itemsTotalSum, chargesList);
  // Total yang diharapkan mengikuti aturan yang sama dengan form saat
  // menyimpan: charges hanya ikut bila item tidak dibagi. Untuk item
  // patungan, nominal transaksi adalah porsi saya sehingga charges penuh
  // (mis. diskon struk) tidak boleh dikurangkan lagi dari porsi itu.
  const detailExpectedTotal = getExpectedItemsTotal(
    itemsTotalSum,
    myPortionSum,
    detailHasSharedItems,
    detailChargesCalc.net,
  );
  const detailMinorFactor = 10 ** getCurrencyMinorUnit(transaction.currency);
  const outsideItemsDiff =
    Math.round(((Number(transaction.amount) || 0) - detailExpectedTotal) * detailMinorFactor) /
    detailMinorFactor;

  const cleanDescription = stripSystemTags(rawDesc)
    .replace(/#[a-zA-Z0-9_\-]+/g, "")
    .trim();

  const allTags = buildTransactionTags(transaction.description, transaction.tags ?? []);
  const createdAt = new Date(transaction.created_at).getTime();
  const updatedAt = new Date(transaction.updated_at).getTime();
  const wasUpdated = Number.isFinite(createdAt) && Number.isFinite(updatedAt) && updatedAt - createdAt > 60_000;

  const handleBack = () => {
    requestNavigation(() => {
      if (window.history.length > 1) {
        router.back();
      } else {
        router.push("/transactions");
      }
    });
  };

  const handlePin = async () => {
    const name = cleanDescription || memoText || category?.name || t.common.templateFallback;
    try {
      await savePinnedTemplate({
        name,
        accountId: transaction.account_id,
        accountName: account?.name,
        categoryId: transaction.category_id,
        categoryName: category?.name,
        categoryIcon: category?.icon,
        type: transaction.type,
        amount: Number(transaction.amount),
        currency: transaction.currency,
        description: transaction.description,
      });
      setIsPinned(true);
      setTimeout(() => setIsPinned(false), 3000);
    } catch (error) {
      toast.error("Gagal menyimpan pin", {
        description: error instanceof Error ? error.message : "Coba lagi.",
      });
    }
  };

  const handleDelete = () => {
    setShowDeleteConfirm(false);
    router.push("/transactions");

    queueDelete({
      id: transaction.id,
      title:
        transaction.description ||
        category?.name ||
        t.transactions.fallbackTransactionTitle,
      onExecuteDelete: async () => {
        const res = await deleteTransaction(transaction.id);
        if (res?.error) {
          toast.error(t.transactions.deleteFailed, { description: res.error });
        } else {
          router.refresh();
        }
      },
      onUndo: () => {
        // Delete never executed server-side; the list re-shows the row
        // when the pending flag clears. No refresh needed.
        toast.success(t.undo.transactionRestored);
      },
    });
  };

  if (isEditing) {
    return (
      <div className="flex flex-col gap-5 max-w-lg mx-auto">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              requestNavigation(() => {
                clearFormDraft(`transaction-edit:${transaction.id}`);
                setIsEditing(false);
              });
            }}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground-secondary hover:text-foreground cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t.common.cancel}</span>
          </button>
        </div>

        <div className="glass p-5 sm:p-6 rounded-xl flex flex-col gap-4">
          <div>
            <h1 className="text-base font-bold text-foreground">
              {t.transactions.editTitle}
            </h1>
            <span className="text-[10px] font-mono text-foreground-secondary">
              ID: {transaction.id}
            </span>
          </div>

          <TransactionForm
            initialData={{ ...transaction, tags: allTags }}
            accounts={accounts}
            categories={categories}
            initialTagSuggestions={availableTags}
            onSuccess={() => {
              setIsEditing(false);
              router.refresh();
            }}
          />
        </div>
      </div>
    );
  }

  const managedBanner = isGoalTx && goalId
    ? {
        icon: <Target className="w-4 h-4" />,
        iconSmall: <Target className="w-3.5 h-3.5" />,
        title: t.transactions.goalManagedTitle,
        desc: t.transactions.goalManagedDesc,
        href: `/goals/${goalId}`,
        cta: t.transactions.goalManagedCta,
      }
    : debtId
      ? {
          icon: <Scale className="w-4 h-4" />,
          iconSmall: <Scale className="w-3.5 h-3.5" />,
          title: t.transactions.debtManagedTitle,
          desc: t.transactions.debtManagedDesc,
          href: `/debts/${debtId}`,
          cta: t.transactions.debtManagedCta,
        }
      : recurringId
        ? {
            icon: <Repeat className="w-4 h-4" />,
            iconSmall: <Repeat className="w-3.5 h-3.5" />,
            title: t.transactions.recurringManagedTitle,
            desc: t.transactions.recurringManagedDesc,
            href: `/recurring/${recurringId}`,
            cta: t.transactions.recurringManagedCta,
          }
        : isInvestmentTx
          ? {
              icon: <TrendingUp className="w-4 h-4" />,
              iconSmall: <TrendingUp className="w-3.5 h-3.5" />,
              title: t.transactions.investmentManagedTitle,
              desc: t.transactions.investmentManagedDesc,
              href: `/investments`,
              cta: t.transactions.investmentManagedCta,
            }
          : splitBillId
            ? {
                icon: <Receipt className="w-4 h-4" />,
                iconSmall: <Receipt className="w-3.5 h-3.5" />,
                title:
                  language === "en" ? "Split Bill Transaction" : "Transaksi Split Bill",
                desc:
                  language === "en"
                    ? "This transaction was recorded from Split Bill and can't be changed here. Manage the portion from the split bill page."
                    : "Transaksi ini dicatat dari Split Bill dan tidak bisa diubah dari sini. Kelola porsinya dari halaman split bill.",
                href: `/split-bill/${splitBillId}`,
                cta: language === "en" ? "Open Split Bill" : "Buka Split Bill",
              }
            : null;

  const isExpense = transaction.type === "expense";

  return (
    <div className="flex flex-col gap-5 max-w-lg mx-auto">
      {/* Top Bar Navigation */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground-secondary hover:text-foreground cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t.transactions.backToLedger}</span>
        </button>

        <Link
          href={`/transactions/${transaction.id}/history`}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground hover:underline"
        >
          <History className="w-3.5 h-3.5" />
          <span>{t.transactions.auditTrail}</span>
        </Link>
      </div>

      {/* Module-managed banner (goal/debt/recurring-generated transactions) */}
      {managedBanner && (
        <div className="p-4 rounded-xl glass ring-1 ring-primary/30 flex flex-col gap-3">
          <div className="flex items-start gap-2.5">
            <span className="w-9 h-9 rounded-lg gloss-strong border border-primary/20 text-primary flex items-center justify-center shrink-0">
              {managedBanner.icon}
            </span>
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-sm font-bold text-foreground">
                {managedBanner.title}
              </span>
              <span className="text-[11px] leading-relaxed text-foreground-secondary">
                {managedBanner.desc}
              </span>
            </div>
          </div>
          <Button
            type="button"
            onClick={() => router.push(managedBanner.href)}
            className="h-9 gap-1.5 text-xs font-bold cursor-pointer"
          >
            {managedBanner.iconSmall}
            {managedBanner.cta}
          </Button>
        </div>
      )}

      {/* Hero Detail Card */}
      <div className="glass p-5 sm:p-6 rounded-xl flex flex-col gap-4">
        {/* Amount & Type Header */}
        <div className="min-w-0">
          <div className="flex items-start justify-between gap-3">
            <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              {isExpense ? t.quickAdd.expense : t.quickAdd.income}
            </span>
            <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-0.5 text-right text-[10px] leading-tight text-foreground-secondary/80">
              <div>
                {t.transactions.createdAt}{" "}
                {formatInstantInTimeZone(
                  transaction.created_at,
                  timeZone,
                  {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: language === "en",
                  },
                  language === "en" ? "en-US" : "id-ID",
                )}
              </div>
              {wasUpdated && (
                <>
                  <div
                    className="hidden h-3 w-px shrink-0 bg-border sm:block"
                    aria-hidden="true"
                  />
                  <div>
                    {t.transactions.updatedAt}{" "}
                    {formatInstantInTimeZone(
                      transaction.updated_at,
                      timeZone,
                      {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                        hour12: language === "en",
                      },
                      language === "en" ? "en-US" : "id-ID",
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
          <h1
            className={`mt-0.5 break-words text-3xl font-mono font-bold tracking-tight tnum [overflow-wrap:anywhere] sm:text-4xl ${
              isExpense ? "text-destructive" : "text-success"
            }`}
          >
            <MoneyValue
              amount={isExpense ? -Number(transaction.amount) : Number(transaction.amount)}
              currency={transaction.currency}
              showSign
            />
          </h1>
        </div>

        {/* Info Items Stack (Account, Category, Date) */}
        <div className="flex flex-col gap-2.5 pt-2 border-t border-border">
          {/* Account / split payments */}
          {isSplitPayment ? (
            <div className="p-3 rounded-lg glass-soft flex flex-col">
              <div className="flex items-center gap-2 pb-1">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded glass-soft text-foreground">
                  <Layers className="h-3.5 w-3.5" />
                </span>
                <span className="min-w-0 flex-1 truncate text-xs font-bold text-foreground">
                  {t.quickAdd.splitPaymentLabel}
                </span>
                <span className="gloss-strong rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none">
                  {transaction.payments?.length ?? 0}
                </span>
              </div>
              <ReadOnlyPaymentSplits
                payments={transaction.payments}
                accounts={accounts}
                totalAmount={Number(transaction.amount)}
                currency={transaction.currency}
                type={transaction.type}
              />
            </div>
          ) : (
            <div className="p-3 rounded-lg glass-soft flex items-center gap-3">
              <div className="w-8 h-8 rounded glass-soft text-foreground flex items-center justify-center shrink-0">
                <DynamicIcon
                  name={account?.icon || "Wallet"}
                  className="w-4 h-4"
                />
              </div>
              <div className="flex flex-col min-w-0">
                <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.common.account}
                </span>
                <span className="text-xs font-bold text-foreground truncate">
                  {account?.name || t.common.account} ({transaction.currency})
                </span>
              </div>
            </div>
          )}

          {/* Category */}
          <div className="p-3 rounded-lg glass-soft flex items-center gap-3">
            <div className="w-8 h-8 rounded glass-soft text-foreground flex items-center justify-center shrink-0">
              <DynamicIcon name={category?.icon || "Tag"} className="w-4 h-4" />
            </div>
            <div className="flex flex-col min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                {t.common.category}
              </span>
              <span className="text-xs font-bold text-foreground truncate">
                {formatCategoryName(category?.name || t.common.category, language)}
              </span>
            </div>
          </div>
        </div>

        {/* Date */}
        <div className="flex items-center gap-2 p-3 rounded-lg glass-soft text-xs">
          <Calendar className="w-4 h-4 text-foreground-secondary shrink-0" />
          <span className="font-medium text-foreground">
            {formatInstantInTimeZone(
              transaction.transaction_date,
              timeZone,
              {
                weekday: "long",
                day: "2-digit",
                month: "long",
                year: "numeric",
              },
              language === "en" ? "en-US" : "id-ID",
            )}
          </span>
        </div>

        {/* Notes / Description */}
        {cleanDescription && (
          <div className="flex flex-col gap-1 p-3 rounded-lg glass-soft">
            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              <FileText className="w-3 h-3" />
              <span>{t.common.note}</span>
            </div>
            <p className="text-xs text-foreground whitespace-pre-wrap">
              {cleanDescription}
            </p>
          </div>
        )}

        {/* Free Text Memo */}
        {memoText && (
          <div className="flex flex-col gap-1 p-3 rounded-lg glass-soft">
            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              <FileText className="w-3 h-3" />
              <span>{t.transactions.memoTitle}</span>
            </div>
            <p className="text-xs text-foreground whitespace-pre-wrap">
              {memoText}
            </p>
          </div>
        )}

        {/* Tags (#tags) */}
        {allTags.length > 0 && (
          <div className="flex flex-col gap-1.5 p-3 rounded-lg glass-soft">
            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              <Hash className="w-3 h-3" />
              <span>{t.transactions.tagLabel}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {allTags.map((tag) => (
                <button
                  type="button"
                  key={tag}
                  onClick={() => router.push(`/tags?tag=${encodeURIComponent(tag)}`)}
                  className="px-2.5 py-1 rounded-lg bg-primary/10 border border-primary/20 text-xs font-bold text-primary shadow-2xs hover:bg-primary/20"
                >
                  #{tag}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Sub-items List Breakdown */}
        {(itemsList.length > 0 || chargesList.length > 0) && (
          <div className="flex flex-col gap-2 p-3.5 rounded-lg glass-soft">
            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              <ListPlus className="w-3.5 h-3.5" />
              <span>
                {itemsList.length > 0
                  ? t.transactions.itemBreakdownWithCount.replace(
                      "{count}",
                      String(itemsList.length),
                    )
                  : t.quickAdd.chargesTitle}
              </span>
            </div>
            <div className="flex flex-col gap-1.5 max-h-36 overflow-y-auto pr-0.5">
              {itemsList.map((item, idx) => {
                const qRaw = parseFloat(item.quantity);
                const qty = Number.isFinite(qRaw) && qRaw > 0 ? qRaw : 1;
                const unit = parseFloat(item.price) || 0;
                const subtotal = getItemTotal(item, transaction.currency);
                // Compare against the rounded base (same rule as quick-add /
                // edit) so sub-unit POS rounding residue on weighed items
                // isn't mislabelled as a discount. Subtotal itself is
                // untouched — the printed/override value always wins.
                const baseTotal = getItemBaseTotal(item, transaction.currency);
                const discount = baseTotal - subtotal;
                const hasDiscount = hasItemDiscount(item, transaction.currency);
                const mySubtotal = getItemMyTotal(item, transaction.currency);
                const shares = parseFloat(item.shareCount ?? "");
                const isShared = (!isNaN(shares) && shares >= 2) || (item.mySubtotal != null && mySubtotal !== subtotal);
                return (
                  <div
                    key={idx}
                    className="glass-soft flex items-center justify-between gap-2 p-2 rounded text-xs"
                  >
                    <div className="flex flex-col min-w-0">
                      <span className="text-foreground font-medium truncate">
                        {item.name}
                      </span>
                      <span className="text-[11px] text-foreground-secondary font-mono">
                        {qty} × <MoneyValue amount={unit} currency={transaction.currency} />
                      </span>
                      {hasDiscount && (
                        <span className="mt-0.5 w-fit rounded-md glass px-1.5 py-0.5 text-[10px] font-medium text-foreground-secondary">
                          {t.quickAdd.discount} −
                          <MoneyValue amount={discount} currency={transaction.currency} />
                        </span>
                      )}
                      {isShared && (
                        <span className="text-[10px] text-success">
                          {(!isNaN(shares) && shares >= 2)
                            ? (language === "id" ? `Dibagi ${shares} orang` : `Shared by ${shares} people`)
                            : <>{t.quickAdd.myPortionTotalLabel}: <MoneyValue amount={mySubtotal} currency={transaction.currency} /></>}
                        </span>
                      )}
                    </div>
                    <div className="shrink-0 flex flex-col items-end">
                      {hasDiscount && (
                        <span className="text-[10px] font-mono text-foreground-secondary line-through">
                          <MoneyValue amount={baseTotal} currency={transaction.currency} />
                        </span>
                      )}
                      <span className="font-mono font-semibold text-foreground">
                        <MoneyValue amount={subtotal} currency={transaction.currency} />
                      </span>
                      {isShared && (
                        <span className="text-[10px] font-mono text-success">
                          <MoneyValue amount={mySubtotal} currency={transaction.currency} />
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {chargesList.length > 0 && (
              <TransactionChargesSection
                charges={chargesList}
                itemsNetSubtotal={itemsTotalSum}
                currency={transaction.currency}
              />
            )}
            <div className="flex flex-col gap-1 pt-1 border-t border-border text-[11px] font-mono">
              <div className="flex items-center justify-between">
                <span className="text-foreground-secondary">
                  {t.quickAdd.receiptTotalLabel}
                </span>
                <span className="font-semibold text-foreground">
                  <MoneyValue
                    amount={itemsList.reduce(
                      (s, i) => s + getItemTotal(i, transaction.currency),
                      0,
                    )}
                    currency={transaction.currency}
                  />
                </span>
              </div>
              {chargesList.length > 0 && !detailHasSharedItems && (
                <div className="flex items-center justify-between">
                  <span className="text-foreground-secondary">
                    {t.quickAdd.chargeComputedTotal}
                  </span>
                  <span className="font-semibold text-foreground">
                    <MoneyValue
                      amount={itemsTotalSum + detailChargesCalc.net}
                      currency={transaction.currency}
                    />
                  </span>
                </div>
              )}
              {outsideItemsDiff !== 0 && (
                <div className="flex items-center justify-between">
                  <span className="text-foreground-secondary">
                    {t.quickAdd.outsideItemsLabel}
                  </span>
                  {outsideItemsDiff < 0 ? (
                    <span className="font-semibold text-destructive">
                      −
                      <MoneyValue
                        amount={Math.abs(outsideItemsDiff)}
                        currency={transaction.currency}
                      />
                    </span>
                  ) : (
                    <span className="font-semibold text-info">
                      <MoneyValue
                        amount={outsideItemsDiff}
                        currency={transaction.currency}
                        showSign
                      />
                    </span>
                  )}
                </div>
              )}
              {itemsList.some((i) => {
                const shares = parseFloat(i.shareCount ?? "");
                return (!isNaN(shares) && shares >= 2) || i.mySubtotal != null;
              }) && (
                <div className="flex items-center justify-between">
                  <span className="text-foreground-secondary">
                    {t.quickAdd.myPortionTotalLabel}
                  </span>
                  <span className="font-bold text-success">
                    <MoneyValue
                      amount={itemsList.reduce(
                        (s, i) => s + getItemMyTotal(i, transaction.currency),
                        0,
                      )}
                      currency={transaction.currency}
                    />
                  </span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Action Buttons: Pin, Edit, Delete (hidden for goal-managed rows) */}
        {!isManagedTx && (
        <div className="flex items-center gap-2 pt-3 border-t border-border">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handlePin}
            disabled={isSplitPayment}
            title={
              isSplitPayment ? t.quickAdd.splitPaymentUnsupportedPin : undefined
            }
            className="gap-1.5 flex-1"
          >
            {isPinned ? (
              <>
                <Check className="w-3.5 h-3.5 text-success" />
                <span>{t.transactions.pinnedLabel}</span>
              </>
            ) : (
              <>
                <Pin className="w-3.5 h-3.5" />
                <span>{t.transactions.pinLabel}</span>
              </>
            )}
          </Button>

          <Button
            type="button"
            size="sm"
            onClick={() => setIsEditing(true)}
            className="gap-1.5 flex-1"
          >
            <Edit2 className="w-3.5 h-3.5" />
            <span>{t.common.edit}</span>
          </Button>

          <Button
            type="button"
            variant="danger"
            size="sm"
            onClick={() => setShowDeleteConfirm(true)}
            className="gap-1.5 px-3 shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </Button>
        </div>
        )}
      </div>

      <ConfirmDialog
        isOpen={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={handleDelete}
        title={t.transactions.deleteConfirmTitle}
        message={t.transactions.deleteConfirmMsg}
      />
    </div>
  );
}
