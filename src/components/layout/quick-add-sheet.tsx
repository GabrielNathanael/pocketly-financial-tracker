"use client";

import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, type Variants } from "motion/react";
import { useRouter } from "next/navigation";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import {
  NUMBER_INPUT_OPEN_EVENT,
  type NumberInputOpenEventDetail,
} from "@/components/ui/number-input";
import { SwitchToggle } from "@/components/ui/switch-toggle";
import { Account, Category, TransactionType } from "@/types/database";
import { formatCurrency, getCurrencyMinorUnit, type ForexRatesMap } from "@/lib/utils/currency";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { getCleanDescription } from "@/lib/utils/description";
import { getLatestForexRatesMeta } from "@/actions/exchange-rate";
import {
  getShareAmount,
  formatItemsSummary,
  isEmptyItemRow,
  rescaleMySubtotalForNewTotal,
} from "@/lib/utils/transaction-items";
import {
  computeTransactionItemsTotals,
  formatChargesBracket,
  type TransactionChargeKind,
  type TransactionChargeRow,
} from "@/lib/utils/transaction-charges";
import { TransactionChargesSection } from "@/components/transactions/transaction-charges-section";
import { ItemsTotalsSummary } from "@/components/transactions/items-totals-summary";
import { ensureVisibleAboveKeyboard } from "@/lib/utils/ensure-visible";
import { createTransaction, getAllUserTags } from "@/actions/transactions";
import {
  findSplitBalanceViolation,
  getPaymentSplitValidationError,
  summarizePaymentSplits,
  type PaymentSplitDraft,
  type PaymentSplitValidationError,
} from "@/lib/payments/transaction-splits";
import { bulkCreateTransactions } from "@/actions/bulk-transactions";
import { useLanguage } from "@/lib/i18n/language-context";
import {
  usePinnedTemplates,
  savePinnedTemplate,
  PinnedTemplate,
} from "@/lib/storage/pinned-templates";
import {
  useDraftState,
  clearFormDraft,
  hasFormDraft,
} from "@/lib/storage/form-draft";
import { deepEqual } from "@/lib/utils/deep-equal";
import {
  useUnsavedChanges,
  useUnsavedChangesContext,
} from "@/lib/context/unsaved-changes-context";

import {
  QuickAddAmountCard,
  QuickAddNumpadView,
  QuickAddPinnedTemplates,
  QuickAddTypeSwitcher,
} from "./quick-add-amount-numpad";
import {
  QuickAddAccountCategoryFields,
  QuickAddDescriptionToolbar,
  QuickAddFooterBar,
  QuickAddMemoTagsDrawers,
} from "./quick-add-form-fields";
import {
  QuickAddItemsDrawerHeader,
  QuickAddItemsEditList,
  QuickAddItemsPreview,
  type ItemRow,
} from "./quick-add-items-breakdown";
import { QuickAddScanPortal } from "./quick-add-scan-overlay";
import {
  applyKeypadBackspace,
  applyKeypadPress,
  getCurrencyFactor as calcGetCurrencyFactor,
  getDiscountedTotal as calcGetDiscountedTotal,
  getItemBaseTotal as calcGetItemBaseTotal,
  getItemTotal as calcGetItemTotal,
  roundToCurrency as calcRoundToCurrency,
} from "./quick-add-calc";
import { useQuickAddScan } from "./quick-add-scan-hook";
import {
  useQuickAddTextParse,
  type TextParseField,
} from "./quick-add-text-parse-hook";
import { QuickAddTextParseSheet } from "./quick-add-text-parse-sheet";
import {
  QuickAddBulkReviewView,
  type BulkSaveSummary,
} from "./quick-add-bulk-review-view";
import {
  QUICK_ADD_SUCCESS_ANIMATION,
  QuickAddSuccessView,
  type QuickAddSuccessReceipt,
} from "./quick-add-success-view";
import type {
  BulkDraftData,
  BulkDraftItem,
} from "@/lib/text-transaction/types";
import { AccountForm } from "@/components/accounts/account-form";
import { cn } from "@/lib/utils/cn";
import { toast } from "sonner";
import { useTodayDateStringInTimeZone } from "@/lib/timezone/timezone-context";
import { ArrowLeft, Layers, Plus, Trash2, X } from "lucide-react";
type BulkView = "form" | "list";

const quickAddViewVariants: Variants = {
  initial: (direction: number) => ({
    opacity: 0,
    x: direction * 18,
  }),
  animate: {
    opacity: 1,
    x: 0,
    transition: { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
  },
  exit: (direction: number) => ({
    opacity: 0,
    x: direction * -12,
    transition: { duration: 0.14, ease: "easeIn" },
  }),
};

interface BulkHeaderApi {
  onBackEdit: () => void;
}

interface QuickAddSheetProps {
  isOpen: boolean;
  onClose: () => void;
  accounts: Account[];
  categories: Category[];
  onSuccess?: () => void;
  /**
   * Map "{accountId}_{type}" -> categoryId yang paling sering dipakai
   * di kombinasi akun+tipe tersebut. Di-fetch sekali di parent/page,
   * dipakai untuk auto-suggest default kategori di form ini.
   */
  mostUsedCategoryByAccount?: Record<string, string>;
  /**
   * Tag suggestions + kurs awal dari layout (sudah di-fetch server sekali
   * untuk BottomNav). Bila diberikan, sheet tidak fetch ulang tiap dibuka;
   * kurs hanya di-refresh bila timestamp-nya basi (>24 jam).
   */
  initialAllTags?: string[];
  initialRates?: ForexRatesMap | null;
  initialRatesAsOf?: string | null;
}

interface QuickAddSheetContentProps {
  accounts: Account[];
  categories: Category[];
  onClose: () => void;
  onSuccess?: () => void;
  mostUsedCategoryByAccount?: Record<string, string>;
  initialAllTags?: string[];
  initialRates?: ForexRatesMap | null;
  initialRatesAsOf?: string | null;
  bulkMode: boolean;
  setBulkMode: React.Dispatch<React.SetStateAction<boolean>>;
  bulkDrafts: BulkDraftItem[];
  setBulkDrafts: React.Dispatch<React.SetStateAction<BulkDraftItem[]>>;
  editingDraftId: string | null;
  setEditingDraftId: React.Dispatch<React.SetStateAction<string | null>>;
  bulkView: BulkView;
  setBulkView: React.Dispatch<React.SetStateAction<BulkView>>;
  isSavingBulk: boolean;
  setIsSavingBulk: React.Dispatch<React.SetStateAction<boolean>>;
  headerApiRef: React.RefObject<BulkHeaderApi | null>;
  onSaveSuccessViewChange: (visible: boolean) => void;
}

export function QuickAddSheet({
  isOpen,
  onClose,
  accounts,
  categories,
  onSuccess,
  mostUsedCategoryByAccount,
  initialAllTags,
  initialRates,
  initialRatesAsOf,
}: QuickAddSheetProps) {
  const { t } = useLanguage();
  const { isBlockedNow, requestNavigation } = useUnsavedChangesContext();
  // Bulk state diangkat ke sini supaya header sheet bisa menampilkan chip
  // antrean dan judul sesuai tampilan aktif (form / daftar / edit draf).
  const [bulkMode, setBulkMode] = useDraftState<boolean>(
    "quick-add-bulk",
    "mode",
    false,
  );
  const [bulkDrafts, setBulkDrafts] = useDraftState<BulkDraftItem[]>(
    "quick-add-bulk",
    "drafts",
    [],
  );
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [bulkView, setBulkView] = useState<BulkView>("form");
  const [isSavingBulk, setIsSavingBulk] = useState(false);
  const [showSaveSuccess, setShowSaveSuccess] = useState(false);
  const headerApiRef = useRef<BulkHeaderApi | null>(null);
  const successAnimationPreloadRef = useRef<HTMLLinkElement | null>(null);
  const handleClose = () => {
    setShowSaveSuccess(false);
    onClose();
  };

  const editingIndex = editingDraftId
    ? bulkDrafts.findIndex((d) => d.id === editingDraftId)
    : -1;
  const headerTitle =
    bulkView === "list"
      ? t.quickAdd.bulkQueueTitle
      : editingDraftId
        ? t.quickAdd.bulkEditTitle
            .replace("{i}", String(editingIndex + 1))
            .replace("{n}", String(bulkDrafts.length))
        : t.quickAdd.title;
  const showBack = bulkView === "list" || !!editingDraftId;

  useEffect(() => {
    if (!isOpen || successAnimationPreloadRef.current) return;
    const link = document.createElement("link");
    link.rel = "preload";
    link.as = "fetch";
    link.href = QUICK_ADD_SUCCESS_ANIMATION;
    link.crossOrigin = "anonymous";
    document.head.appendChild(link);
    successAnimationPreloadRef.current = link;
  }, [isOpen]);

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={handleClose}
      onRequestClose={() => {
        if (!isBlockedNow()) return true;
        requestNavigation(handleClose);
        return false;
      }}
      surfaceClassName={showSaveSuccess ? "glass-soft-solid" : "glass-strong"}
      className={cn(
        showSaveSuccess &&
          "h-dvh max-h-dvh max-w-none rounded-none pt-[env(safe-area-inset-top)] md:h-auto md:max-h-[88dvh] md:max-w-lg md:rounded-xl md:pt-0",
      )}
      bodyClassName={cn(
        "pb-0 md:pb-0",
        showSaveSuccess &&
          "pb-[calc(env(safe-area-inset-bottom)+1rem)] md:pb-5",
      )}
      dragHandleClassName={showSaveSuccess ? "hidden" : undefined}
      renderHeader={(closeSheet) =>
        showSaveSuccess ? (
          <div className="flex justify-end px-4 py-3">
            <button
              type="button"
              onClick={closeSheet}
              aria-label={t.common.close}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full text-foreground-secondary transition-colors hover:text-foreground hover:glass-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2 px-5 py-3 border-b border-border">
            {showBack && (
              <button
                type="button"
                aria-label={t.common.back}
                onClick={() => {
                  if (editingDraftId) headerApiRef.current?.onBackEdit();
                  else setBulkView("form");
                }}
                className="p-1.5 -ml-1.5 rounded-lg text-foreground-secondary hover:text-foreground hover:glass-soft transition-colors cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <h3 className="flex-1 min-w-0 truncate font-bold text-sm sm:text-base text-foreground">
              {headerTitle}
            </h3>

            {bulkView === "list" ? (
              <button
                type="button"
                onClick={() => {
                  setBulkMode(true);
                  setBulkView("form");
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-2.5 py-1 text-[11px] font-bold text-foreground-secondary hover:text-foreground hover:glass-soft transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {t.quickAdd.bulkAddMore}
              </button>
            ) : editingDraftId ? null : bulkDrafts.length > 0 ? (
              <button
                type="button"
                onClick={() => setBulkView("list")}
                aria-label={`${t.quickAdd.bulkQueueTitle} (${bulkDrafts.length})`}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full glass-soft border border-primary/20 px-2.5 py-1 text-[11px] font-bold shadow-2xs transition-all hover:brightness-105 cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5" />
                {t.quickAdd.bulkChipQueue}
                <span className="rounded-full bg-foreground px-1.5 py-px text-[10px] font-bold leading-none text-canvas tabular-nums">
                  {bulkDrafts.length}
                </span>
              </button>
            ) : !showSaveSuccess ? (
              <SwitchToggle
                checked={bulkMode}
                onToggle={() => setBulkMode((v) => !v)}
                label={t.quickAdd.bulkChipMany}
                title={t.quickAdd.bulkModeTip}
                ariaLabel={
                  bulkMode
                    ? `${t.quickAdd.bulkChipMany} (${t.quickAdd.bulkExitMode})`
                    : t.quickAdd.bulkChipMany
                }
                className="-mr-1 shrink-0"
              />
            ) : null}

            {bulkView === "form" && !editingDraftId && (
              <button
                type="button"
                onClick={closeSheet}
                aria-label={t.common.close}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-foreground-secondary transition-colors hover:text-foreground hover:glass-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        )
      }
    >
      {isOpen ? (
        <QuickAddSheetContent
          accounts={accounts}
          categories={categories}
          onClose={handleClose}
          onSuccess={onSuccess}
          mostUsedCategoryByAccount={mostUsedCategoryByAccount}
          initialAllTags={initialAllTags}
          initialRates={initialRates}
          initialRatesAsOf={initialRatesAsOf}
          bulkMode={bulkMode}
          setBulkMode={setBulkMode}
          bulkDrafts={bulkDrafts}
          setBulkDrafts={setBulkDrafts}
          editingDraftId={editingDraftId}
          setEditingDraftId={setEditingDraftId}
          bulkView={bulkView}
          setBulkView={setBulkView}
          isSavingBulk={isSavingBulk}
          setIsSavingBulk={setIsSavingBulk}
          headerApiRef={headerApiRef}
          onSaveSuccessViewChange={setShowSaveSuccess}
        />
      ) : null}
    </BottomSheet>
  );
}

function QuickAddSheetContent({
  onClose,
  accounts,
  categories,
  onSuccess,
  mostUsedCategoryByAccount = {},
  initialAllTags,
  initialRates,
  initialRatesAsOf,
  bulkMode,
  setBulkMode,
  bulkDrafts,
  setBulkDrafts,
  editingDraftId,
  setEditingDraftId,
  bulkView,
  setBulkView,
  isSavingBulk,
  setIsSavingBulk,
  headerApiRef,
  onSaveSuccessViewChange,
}: QuickAddSheetContentProps) {
  const router = useRouter();
  const { language, t } = useLanguage();
  const todayStr = useTodayDateStringInTimeZone();
  const isPrivate = usePrivacyMode();
  const [successReceipt, setSuccessReceipt] =
    useState<QuickAddSuccessReceipt | null>(null);
  const [rates, setRates] = useState<ForexRatesMap | null>(initialRates ?? null);
  const [type, setType] = useDraftState<TransactionType>(
    "quick-add",
    "type",
    "expense",
  );
  const [amountStr, setAmountStr] = useDraftState<string>(
    "quick-add",
    "amountStr",
    "0",
  );
  const [isNumpadOpen, setIsNumpadOpen] = useState(false);
  const [isNumberInputOpen, setIsNumberInputOpen] = useState(false);
  const [isAmountShaking, setIsAmountShaking] = useState(false);
  const [selectedAccountId, setSelectedAccountId, accountRestored] =
    useDraftState<string>("quick-add", "selectedAccountId", "");
  // Split-payment legs (migration 056). More than one leg means split mode;
  // the first leg mirrors selectedAccountId (primary account).
  const [paymentLegs, setPaymentLegs] = useDraftState<PaymentSplitDraft[]>(
    "quick-add",
    "paymentLegs",
    [{ accountId: "", amountStr: "" }],
  );
  const [selectedCategoryId, setSelectedCategoryId, categoryRestored] =
    useDraftState<string>("quick-add", "selectedCategoryId", "");
  const [description, setDescription] = useDraftState<string>(
    "quick-add",
    "description",
    "",
  );
  const [txDate, setTxDate] = useDraftState<string>(
    "quick-add",
    "txDate",
    todayStr,
  );
  const [isPinned, setIsPinned] = useDraftState<boolean>(
    "quick-add",
    "isPinned",
    false,
  );

  // Sub-items breakdown
  const [items, setItems] = useDraftState<ItemRow[]>("quick-add", "items", []);
  // Bill-level charges dari scan struk (pajak/service/diskon global/lainnya).
  // Disimpan sebagai bracket [Charges: ...] di description saat simpan.
  const [charges, setCharges] = useDraftState<TransactionChargeRow[]>(
    "quick-add",
    "charges",
    [],
  );
  const [showItemsBreakdown, setShowItemsBreakdown] = useDraftState<boolean>(
    "quick-add",
    "showItemsBreakdown",
    false,
  );
  // "edit" = kontrol isian rincian. "preview" = rincian bersih read-only
  // yang hanya muncul setelah user menekan "Cek Rincian" — bukan status
  // simpan; transaksi tetap disimpan sekali lewat tombol footer.
  const [itemsViewMode, setItemsViewMode] = useDraftState<"edit" | "preview">(
    "quick-add",
    "itemsViewMode",
    "edit",
  );

  // Diskon per item. Hasilnya ditulis ke `subtotal` — field yang sudah
  // dipakai util bersama untuk menyimpan total setelah potongan/rounding,
  // jadi tidak perlu kolom baru di DB / TransactionItem.
  const [openDiscountIndex, setOpenDiscountIndex] = React.useState<number | null>(
    null,
  );
  const [discountMode, setDiscountMode] = React.useState<"%" | "amount">("%");
  const [discountValue, setDiscountValue] = React.useState("");

  // Refs untuk baris item: dipakai supaya baris baru langsung difokus &
  // ter-scroll ke viewport (list-nya dibatasi max-h-36 / overflow-y-auto).
  // Indeks dipakai sebagai kunci karena item dirender dengan key={idx}.
  const itemNameRefs = React.useRef<Array<HTMLInputElement | null>>([]);
  const pendingItemFocus = React.useRef<number | null>(null);

  React.useEffect(() => {
    const index = pendingItemFocus.current;
    if (index === null) return;
    pendingItemFocus.current = null;
    const input = itemNameRefs.current[index];
    if (!input) return;
    input.focus({ preventScroll: true });
    ensureVisibleAboveKeyboard(input);
  }, [items]);

  // Saat keyboard virtual muncul di PWA/mobile, pastikan input aktif tetap terlihat.
  React.useEffect(() => {
    const vv = window.visualViewport;

    const scrollActiveIntoView = (delay = 150) => {
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        (active.tagName === "INPUT" || active.tagName === "TEXTAREA")
      ) {
        ensureVisibleAboveKeyboard(active, delay);
      }
    };

    const onViewportChange = () => scrollActiveIntoView(150);
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA")
      ) {
        ensureVisibleAboveKeyboard(target, 300);
      }
    };

    vv?.addEventListener("resize", onViewportChange);
    vv?.addEventListener("scroll", onViewportChange);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      vv?.removeEventListener("resize", onViewportChange);
      vv?.removeEventListener("scroll", onViewportChange);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, []);

  // Free text memo
  const [freeTextMemo, setFreeTextMemo] = useDraftState<string>(
    "quick-add",
    "freeTextMemo",
    "",
  );
  const [showFreeMemo, setShowFreeMemo] = useDraftState<boolean>(
    "quick-add",
    "showFreeMemo",
    false,
  );

  // Tags (#tags)
  const [tags, setTags] = useDraftState<string[]>("quick-add", "tags", []);
  const [showTags, setShowTags] = useDraftState<boolean>(
    "quick-add",
    "showTags",
    false,
  );
  const [tagInput, setTagInput] = useDraftState<string>(
    "quick-add",
    "tagInput",
    "",
  );
  const [tagSuggestions, setTagSuggestions] = useState<string[]>(initialAllTags ?? []);
  // Fallback only for usages without layout-provided tags (undefined);
  // BottomNav always passes its array (possibly empty), so opening this
  // sheet (which remounts per open) no longer re-scans every transaction.
  React.useEffect(() => {
    if (initialAllTags !== undefined) return;
    let cancelled = false;
    getAllUserTags().then((tags) => {
      if (!cancelled) setTagSuggestions(tags);
    });
    return () => {
      cancelled = true;
    };
  }, [initialAllTags]);

  // Tags typed/used in this session join the suggestions immediately, so
  // a tag created by the previous submit is suggested on the next open
  // even before the layout props refresh.
  const mergedTagSuggestions = React.useMemo(
    () => Array.from(new Set([...tagSuggestions, ...tags])).sort(),
    [tagSuggestions, tags],
  );

  // Rates come from the layout fetch; refresh on open only when absent or
  // stale (>24h — the rate source updates roughly daily, and conversion
  // here is display-only). This replaces a fetch on every open.
  React.useEffect(() => {
    const asOfMs = initialRatesAsOf ? Date.parse(initialRatesAsOf) : NaN;
    const isFresh =
      Boolean(initialRates) &&
      Number.isFinite(asOfMs) &&
      Date.now() - asOfMs < 24 * 60 * 60 * 1000;
    if (isFresh) return;
    let cancelled = false;
    getLatestForexRatesMeta()
      .then((meta) => {
        if (!cancelled) setRates(meta.rates);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // Mount-only by design: this content remounts on every sheet open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- Unsaved-changes guard ----------------------------------------------
  // Compare real content only. Account/category/type/date are excluded because
  // the form auto-fills them on open (not a user edit), while amount,
  // description, items, charges, memo, tags and the bulk queue are the data
  // that would actually be lost when the sheet closes.
  const contentSnapshot = React.useMemo(
    () => ({
      amountStr: parseFloat(amountStr) > 0 ? amountStr : "0",
      description: description.trim(),
      items,
      charges,
      freeTextMemo,
      tags,
      tagInput: tagInput.trim(),
      isPinned,
      paymentLegs:
        paymentLegs.length > 1
          ? paymentLegs.map((leg) => ({
              accountId: leg.accountId,
              amountStr: leg.amountStr,
            }))
          : [],
      bulkDraftsCount: bulkDrafts.length,
    }),
    [
      amountStr,
      description,
      items,
      charges,
      freeTextMemo,
      tags,
      tagInput,
      isPinned,
      paymentLegs,
      bulkDrafts.length,
    ],
  );

  const isDirty = React.useMemo(
    () =>
      !deepEqual(contentSnapshot, {
        amountStr: "0",
        description: "",
        items: [],
        charges: [],
        freeTextMemo: "",
        tags: [],
        tagInput: "",
        isPinned: false,
        paymentLegs: [],
        bulkDraftsCount: 0,
      }),
    [contentSnapshot],
  );

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pinnedTemplates = usePinnedTemplates();

  // Resolve default category for a given account + type: prefer the
  // most-used category for that combo (if it still exists in `categories`),
  // otherwise fall back to the first category matching the type.
  const resolveDefaultCategory = React.useCallback(
    (accountId: string, txType: TransactionType): string | undefined => {
      const matchingCats = categories.filter((c) => c.type === txType);
      const suggestedId = mostUsedCategoryByAccount[`${accountId}_${txType}`];
      const suggestedStillValid =
        suggestedId && matchingCats.some((c) => c.id === suggestedId);

      if (suggestedStillValid) return suggestedId;
      return matchingCats[0]?.id;
    },
    [categories, mostUsedCategoryByAccount],
  );

  // Initialize defaults, but never overwrite values restored from a draft.
  React.useEffect(() => {
    if (
      !accountRestored ||
      !categoryRestored ||
      hasFormDraft("quick-add", "selectedAccountId") ||
      hasFormDraft("quick-add", "selectedCategoryId")
    ) {
      return;
    }

    const primary = accounts.find((a) => a.is_default) || accounts[0];
    if (!primary) return;

    const defaultCategoryId = resolveDefaultCategory(primary.id, "expense");
    // Deferred so the state updates don't cascade synchronously inside the
    // effect body.
    queueMicrotask(() => {
      setSelectedAccountId(primary.id);
      if (defaultCategoryId) setSelectedCategoryId(defaultCategoryId);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accounts, categories, accountRestored, categoryRestored]);

  const activeAccount =
    accounts.find((a) => a.id === selectedAccountId) || accounts[0];
  const activeCategory =
    categories.find((c) => c.id === selectedCategoryId) || categories[0];
  const currentCurrency = activeAccount?.currency || "IDR";

  useEffect(() => {
    const handleNumberInputOpenChange = (event: Event) => {
      const detail =
        (event as CustomEvent<NumberInputOpenEventDetail>).detail;
      setIsNumberInputOpen(detail.isOpen);
    };

    window.addEventListener(
      NUMBER_INPUT_OPEN_EVENT,
      handleNumberInputOpenChange,
    );
    return () =>
      window.removeEventListener(
        NUMBER_INPUT_OPEN_EVENT,
        handleNumberInputOpenChange,
      );
  }, []);

  // Receipt OCR scan: state, refs, and handlers live in useQuickAddScan.
  const {
    isScanning,
    ocrProgress,
    scanPhase,
    setScanPhase,
    scanErrorMsg,
    setScanErrorMsg,
    isScanFullOpen,
    setIsScanFullOpen,
    cameraError,
    setCameraError,
    scanPreviewUrl,
    cropSource,
    highlightScan,
    fileInputRef,
    clearScanPreview,
    prepareScanPreview,
    openScanCrop,
    cancelScanCrop,
    applyScanCrop,
    runReceiptScan,
    handleReceiptUpload,
  } = useQuickAddScan({
    accounts,
    selectedAccountId,
    currentCurrency,
    type,
    language,
    t,
    resolveDefaultCategory,
    setAmountStr,
    setDescription,
    setTxDate,
    setItems,
    setCharges,
    setShowItemsBreakdown,
    setItemsViewMode,
    setSelectedAccountId,
    setSelectedCategoryId,
  });

  // Bulk add: state antrean diangkat ke QuickAddSheet (header sheet
  // menampilkan chip antrean); di sini hanya state tampilan lokalnya.
  const [highlightedDraftId, setHighlightedDraftId] = useState<string | null>(
    null,
  );
  const [bulkSaveSummary, setBulkSaveSummary] =
    useState<BulkSaveSummary | null>(null);

  // Text parse-to-draft: kalimat bebas -> state form yang sama dengan scan.
  const {
    isTextParseOpen,
    textInput: textParseInput,
    setTextInput: setTextParseInput,
    isParsing: isParsingText,
    parseErrorMsg: textParseErrorMsg,
    parseHighlight,
    marks: textParseMarks,
    setParseMarks: setTextParseMarks,
    clearFieldMark: clearTextParseMark,
    clearAllMarks: clearAllTextParseMarks,
    toggleTextParseOpen,
    handleMarkPress: handleTextMarkPress,
    runTextParse,
  } = useQuickAddTextParse({
    selectedAccountId,
    type,
    language,
    t,
    resolveDefaultCategory,
    setType,
    setAmountStr,
    setDescription,
    setTxDate,
    setItems,
    setCharges,
    setShowItemsBreakdown,
    setItemsViewMode,
    setSelectedAccountId,
    setSelectedCategoryId,
    setTags,
    setShowTags,
    setFreeTextMemo,
    setShowFreeMemo,
    setBulkDrafts,
    onBulkDraftsAdded: () => setEditingDraftId(null),
    onOpenBulkReview: () => {
      setBulkMode(true);
      setBulkView("list");
    },
  });

  // Scan sukses menimpa field form — tanda parse lama tidak lagi relevan.
  // Scan always lands as a single-account entry (split can be enabled after).
  React.useEffect(() => {
    if (highlightScan) {
      clearAllTextParseMarks();
      setPaymentLegs([
        {
          accountId: selectedAccountId,
          amountStr: amountStr && amountStr !== "0" ? amountStr : "",
        },
      ]);
    }
    // Reset only on the scan-success transition, not on later account edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightScan, clearAllTextParseMarks]);

  // Antrean kosong tidak punya tampilan sendiri: deck hanya masuk akal
  // bila ada draft yang difokuskan, jadi kembali ke form.
  React.useEffect(() => {
    if (bulkView === "list" && bulkDrafts.length === 0) setBulkView("form");
  }, [bulkView, bulkDrafts.length, setBulkView]);

  const filteredCategories = categories.filter((c) => c.type === type);

  // Line total for one row: prefer the printed subtotal copied from the
  // receipt (already rounded by POS), otherwise fall back to qty * price
  // rounded to the currency's decimals.
  const getItemTotal = (item: ItemRow): number =>
    calcGetItemTotal(item, currentCurrency);

  const getCurrencyFactor = () => calcGetCurrencyFactor(currentCurrency);

  const roundToCurrency = (value: number) =>
    calcRoundToCurrency(value, currentCurrency);

  // Basis diskon selalu harga asli (qty × price), bukan `subtotal` OCR,
  // karena subtotal adalah hasil akhir yang sudah dipotong / dibulatkan.
  // Shared rounded-base helper (lib/utils/transaction-items) — same rule as
  // the edit form and detail view.
  const getItemBaseTotal = (item: ItemRow): number =>
    calcGetItemBaseTotal(item, currentCurrency);

  const getDiscountedTotal = (
    item: ItemRow,
    mode: "%" | "amount",
    raw: string,
  ): number => calcGetDiscountedTotal(item, mode, raw, currentCurrency);

  // Sub-items calculation
  const itemsTotal = items.reduce((sum, item) => sum + getItemTotal(item), 0);

  // Numeric amount is strictly driven by the main amountStr input/keypad
  const numericAmount = parseFloat(amountStr) || 0;

  // External account changes (scan, text parse, template, defaults) move the
  // primary leg with them; leg amounts are preserved for the user to adjust.
  React.useEffect(() => {
    if (!selectedAccountId) return;
    setPaymentLegs((prev) => {
      const first = prev[0] ?? { accountId: "", amountStr: "" };
      if (first.accountId === selectedAccountId) return prev;
      // Primary switched to a different currency while split is on (mirror
      // payment-splits-editor): legs are denominated in the old currency,
      // so filter secondaries to the new primary's currency and collapse
      // to just the primary at the total if any secondary was dropped.
      if (prev.length > 1) {
        const newPrimaryAccount = accounts.find(
          (a) => a.id === selectedAccountId,
        );
        if (newPrimaryAccount) {
          const newCurrency = newPrimaryAccount.currency.toUpperCase();
          const keptSecondaries = prev.slice(1).filter((leg) => {
            const legAccount = leg.accountId
              ? accounts.find((a) => a.id === leg.accountId)
              : undefined;
            return (
              !legAccount ||
              legAccount.currency.toUpperCase() === newCurrency
            );
          });
          if (keptSecondaries.length !== prev.length - 1) {
            return [
              {
                accountId: selectedAccountId,
                amountStr:
                  numericAmount > 0
                    ? String(numericAmount)
                    : first.amountStr || "",
              },
            ];
          }
        }
      }
      const withoutDuplicate = prev.filter(
        (leg, i) => i === 0 || leg.accountId !== selectedAccountId,
      );
      return withoutDuplicate.map((leg, i) =>
        i === 0
          ? {
              accountId: selectedAccountId,
              amountStr:
                leg.amountStr ||
                (numericAmount > 0 ? String(numericAmount) : ""),
            }
          : leg,
      );
    });
    // numericAmount is only an initial-fill snapshot for the primary leg.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAccountId]);

  const isSplitPayment = paymentLegs.length > 1;
  const paymentSummary = summarizePaymentSplits(
    paymentLegs,
    numericAmount,
    currentCurrency,
  );
  const paymentValidationError: PaymentSplitValidationError = isSplitPayment
    ? getPaymentSplitValidationError(paymentLegs, numericAmount, currentCurrency)
    : null;
  const splitValidationMessage = (code: PaymentSplitValidationError): string => {
    switch (code) {
      case "needsAccount":
        return t.quickAdd.splitPaymentNeedsAccount;
      case "duplicateAccount":
        return t.quickAdd.splitPaymentDuplicateAccount;
      case "invalidAmount":
        return t.quickAdd.splitPaymentInvalidAmount;
      case "sumMismatch":
        return paymentSummary.remaining > 0
          ? t.quickAdd.splitPaymentShort.replace(
              "{amount}",
              maskCurrency(
                formatCurrency(paymentSummary.remaining, currentCurrency),
                isPrivate,
              ),
            )
          : t.quickAdd.splitPaymentOver.replace(
              "{amount}",
              maskCurrency(
                formatCurrency(-paymentSummary.remaining, currentCurrency),
                isPrivate,
              ),
            );
      default:
        return "";
    }
  };

  const handlePaymentLegsChange = (next: PaymentSplitDraft[]) => {
    setPaymentLegs(next);
    setError(null);
    clearTextParseMark("account");
    if (next.length > 1) setIsPinned(false);
    const primaryId = next[0]?.accountId;
    if (primaryId && primaryId !== selectedAccountId) {
      setSelectedAccountId(primaryId);
    }
  };

  const handlePrimaryAccountChange = (accountId: string) => {
    clearTextParseMark("account");
    clearTextParseMark("category");
    setSelectedAccountId(accountId);
    const defaultCategoryId = resolveDefaultCategory(accountId, type);
    if (defaultCategoryId) setSelectedCategoryId(defaultCategoryId);
  };
  // Charges dihitung dari total item penuh (net setelah diskon per item).
  // Bila ada item dibagi, amount adalah porsi saya — charges tidak
  // dialokasikan ke porsi, kecuali untuk transaksi porsi Split Bill yang
  // charges-nya memang porsi saya. Aturannya ada di helper bersama.
  const expectedTotal = computeTransactionItemsTotals(items, charges, {
    currency: currentCurrency,
    isPortion: items.some((i) => i.portion),
  }).expectedTotal;

  // Preview bersih menampilkan persis item valid yang akan disimpan
  // handleSave (nama terisi & harga > 0) — bukan semua baris draft,
  // supaya total di preview tidak menjanjikan item yang ternyata dibuang.
  const previewItems = items.filter(
    (i) => i.name.trim() && parseFloat(i.price) > 0,
  );
  const isItemsPreview = itemsViewMode === "preview" && previewItems.length > 0;

  // Lightweight haptic tap for keypad presses (Android Chrome/Firefox only;
  // iOS Safari silently ignores navigator.vibrate, so this is purely additive
  // on top of the existing active:scale-95 visual feedback)
  const triggerHaptic = (durationMs: number = 15) => {
    if (typeof navigator !== "undefined" && "vibrate" in navigator) {
      try {
        navigator.vibrate(durationMs);
      } catch {
        // Ignore - vibration is a non-critical enhancement
      }
    }
  };

  // Brief shake/flash on the amount card when the input is at its cap,
  // so hitting the limit gives visible feedback instead of doing nothing
  const triggerAmountLimitFeedback = () => {
    setIsAmountShaking(true);
    triggerHaptic(20);
    setTimeout(() => setIsAmountShaking(false), 300);
  };

  // Quick Calculator Keypad (Always enabled so user can type main amount freely)
  const handleKeypadPress = (val: string) => {
    setError(null);
    const { nextAmountStr, limitHit } = applyKeypadPress(
      amountStr,
      val,
      currentCurrency,
    );
    if (limitHit) {
      triggerAmountLimitFeedback();
      return;
    }
    if (nextAmountStr === null) return;
    triggerHaptic();
    setAmountStr(nextAmountStr);
    clearTextParseMark("amount");
  };

  const handleKeypadBackspace = () => {
    setError(null);
    triggerHaptic();
    const { nextAmountStr } = applyKeypadBackspace(
      amountStr,
      currentCurrency,
    );
    if (nextAmountStr !== null) {
      setAmountStr(nextAmountStr);
      clearTextParseMark("amount");
    }
  };

  // Type change
  const handleTypeChange = (newType: TransactionType) => {
    clearTextParseMark("category");
    setType(newType);
    const defaultCategoryId = resolveDefaultCategory(
      selectedAccountId,
      newType,
    );
    if (defaultCategoryId) {
      setSelectedCategoryId(defaultCategoryId);
    }
  };

  // Sub-items CRUD
  // Setiap perubahan isi rincian membatalkan status "sudah dicek":
  // mode harus kembali ke edit sampai user menekan Cek Rincian lagi.
  const handleAddItem = () => {
    setItemsViewMode("edit");
    const lastIndex = items.length - 1;
    if (
      lastIndex >= 0 &&
      !items[lastIndex].name.trim() &&
      !items[lastIndex].price.trim() &&
      !items[lastIndex].subtotal?.trim()
    ) {
      // Baris terakhir masih kosong: jangan tumpuk baris kosong baru,
      // cukup fokus & scroll ke baris yang sudah ada.
      const input = itemNameRefs.current[lastIndex];
      if (input) {
        input.focus({ preventScroll: true });
        ensureVisibleAboveKeyboard(input);
      }
      return;
    }

    pendingItemFocus.current = items.length;
    setItems((prev) => [...prev, { name: "", quantity: "1", price: "" }]);
  };

  const handleUpdateItem = (
    index: number,
    field: keyof ItemRow,
    value: string,
  ) => {
    setItemsViewMode("edit");
    setItems((prev) => {
      const updated = [...prev];
      const current = { ...updated[index] };

      if (field === "shareCount") {
        const shares = parseFloat(value);
        const full = getItemTotal(current);
        if (!isNaN(shares) && shares >= 2 && full > 0) {
          current.mySubtotal = String(getShareAmount(full, shares, currentCurrency));
        } else if (value.trim() === "" || shares < 2) {
          current.mySubtotal = undefined;
        }
      }
      if (field === "mySubtotal" && value.trim() === "") {
        current.mySubtotal = undefined;
      }
      // Total baris berubah (qty/harga/subtotal diketik manual/di-clear):
      // sesuaikan porsi saya yang tersimpan supaya tidak basi.
      if (field === "quantity" || field === "price" || field === "subtotal") {
        const prospective = {
          ...current,
          [field]: value,
          subtotal: field === "subtotal" && value !== "" ? value : undefined,
        };
        const scaled = rescaleMySubtotalForNewTotal(
          current,
          getItemTotal(prospective),
          currentCurrency,
        );
        if (scaled !== undefined) current.mySubtotal = scaled;
      }

      // Once the user edits qty/price, the OCR-copied printed subtotal
      // is stale — drop it so the total falls back to qty * price.
      // Clearing the subtotal field itself also reverts to qty * price.
      const clearSubtotal =
        field === "quantity" ||
        field === "price" ||
        (field === "subtotal" && value === "");
      updated[index] = {
        ...current,
        [field]: value,
        ...(clearSubtotal ? { subtotal: undefined } : {}),
      };
      return updated;
    });
  };

  // Auto-apply: setiap kali nilai/mode berubah, tulis langsung ke `subtotal`.
  // Ini masih draft form — baru masuk DB saat handleSave dipanggil.
  const applyDiscountValue = (
    index: number,
    mode: "%" | "amount",
    raw: string,
  ) => {
    setItemsViewMode("edit");
    setItems((prev) => {
      const current = prev[index];
      if (!current) return prev;

      const base = getItemBaseTotal(current);
      let nextSubtotal: string | undefined;

      if (raw.trim() === "") {
        // Angka dikosongkan -> hapus diskon. Tapi jangan hapus subtotal
        // hasil OCR yang memang bukan diskon (mis. pembulatan timbangan).
        const sub = parseFloat(current.subtotal ?? "");
        const isDiscount =
          !isNaN(sub) && base > 0 && base - sub >= 1 / getCurrencyFactor();
        if (!isDiscount) return prev;
        nextSubtotal = undefined;
      } else {
        const total = getDiscountedTotal(current, mode, raw);
        if (base <= 0 || total <= 0) return prev;
        nextSubtotal = String(total);
      }

      if (current.subtotal === nextSubtotal) return prev;
      const newFull =
        nextSubtotal !== undefined ? parseFloat(nextSubtotal) || 0 : base;
      const scaled = rescaleMySubtotalForNewTotal(current, newFull, currentCurrency);
      const updated = [...prev];
      updated[index] = {
        ...current,
        subtotal: nextSubtotal,
        ...(scaled !== undefined ? { mySubtotal: scaled } : {}),
      };
      return updated;
    });
    setError(null);
  };

  const handleToggleDiscount = (index: number) => {
    if (openDiscountIndex === index) {
      setOpenDiscountIndex(null);
      return;
    }
    const item = items[index];
    // Mode mengikuti item ini: hasil scan bisa persen atau nominal per baris,
    // jadi jangan paksa ke mode terakhir yang dipakai item lain.
    const mode = item.discountMode ?? "%";
    setDiscountMode(mode);
    const base = getItemBaseTotal(item);
    const sub = parseFloat(item.subtotal ?? "");
    if (!isNaN(sub) && base > 0 && sub > 0 && sub < base) {
      // Isi ulang nilainya, tapi MODE tetap mengikuti pilihan terakhir user.
      // Jangan dipaksa ke % hanya karena persennya kebetulan bulat —
      // diskon nominal Rp5.000 dari Rp25.000 juga persis 20%.
      const implied = base - sub;
      const pct = (implied / base) * 100;
      setDiscountValue(
        mode === "%"
          ? String(Number(pct.toFixed(2)))
          : String(roundToCurrency(implied)),
      );
    } else {
      setDiscountValue("");
    }
    setOpenDiscountIndex(index);
  };

  const handleDiscountModeChange = (next: "%" | "amount") => {
    if (next === discountMode) return;
    const index = openDiscountIndex;
    setDiscountMode(next);
    if (index === null) return;
    // Simpan mode di item supaya panel berikutnya (dan draft) tetap konsisten.
    handleUpdateItem(index, "discountMode", next);

    const item = items[index];
    const base = getItemBaseTotal(item);
    const value = parseFloat(discountValue) || 0;
    let nextValue = discountValue;
    if (base > 0 && value > 0) {
      // Konversi supaya total preview tetap sama saat pindah mode,
      // mis. 20% dari 25.000 -> Nominal 5.000.
      const implied = base - getDiscountedTotal(item, discountMode, discountValue);
      nextValue =
        next === "%"
          ? String(Number(((implied / base) * 100).toFixed(2)))
          : String(roundToCurrency(implied));
    }
    setDiscountValue(nextValue);
    applyDiscountValue(index, next, nextValue);
  };

  const handleClearDiscount = (index: number) => {
    handleUpdateItem(index, "subtotal", "");
    setDiscountValue("");
    setOpenDiscountIndex(null);
  };

  const handleRemoveItem = (index: number) => {
    setItemsViewMode("edit");
    setItems((prev) => prev.filter((_, i) => i !== index));
  };

  // Buang baris rincian yang benar-benar kosong (nama, harga, subtotal,
  // diskon, porsi manual semuanya kosong; qty & jumlah orang masih default).
  // Dipanggil saat meninggalkan drawer rincian, menutupnya, atau pindah ke
  // preview - bukan saat pindah antar-field di dalam drawer.
  const purgeEmptyItems = () => {
    const next = items.filter((item) => !isEmptyItemRow(item));
    if (next.length === items.length) return;
    setItems(next);
    setOpenDiscountIndex(null);
    setDiscountValue("");
  };

  const handleItemsDrawerBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget;
    // relatedTarget null (mis. tap area non-interaktif di mobile) sengaja
    // dilewati supaya baris tidak hilang di tengah interaksi.
    if (!(next instanceof Node)) return;
    if (event.currentTarget.contains(next)) return;
    purgeEmptyItems();
  };

  const handleApplyTemplate = (tpl: PinnedTemplate) => {
    clearAllTextParseMarks();
    setType(tpl.type);
    setPaymentLegs([{ accountId: tpl.accountId, amountStr: String(tpl.amount) }]);
    setSelectedAccountId(tpl.accountId);
    setSelectedCategoryId(tpl.categoryId);
    setAmountStr(String(tpl.amount));
    setDescription(tpl.description || tpl.name);
    setTxDate(todayStr);
    setIsPinned(true);
  };

  // --- Bulk add: snapshot form ke antrean, edit draf, simpan massal. ---
  const snapshotCurrentForm = (): BulkDraftData => {
    const finalTags = [...tags];
    if (tagInput.trim()) {
      const clean = tagInput.replace(/^#/, "").toLowerCase().trim();
      if (clean && !finalTags.includes(clean)) finalTags.push(clean);
    }
    return {
      type,
      amount: numericAmount,
      accountId: selectedAccountId,
      payments: isSplitPayment ? paymentSummary.payments : undefined,
      categoryId: selectedCategoryId,
      description,
      date: txDate,
      tags: finalTags,
      memo: showFreeMemo ? freeTextMemo : "",
      items: showItemsBreakdown ? items.filter((i) => !isEmptyItemRow(i)) : [],
      charges: showItemsBreakdown ? charges : [],
    };
  };

  const resetEntryFields = () => {
    setAmountStr("0");
    setPaymentLegs([{ accountId: selectedAccountId, amountStr: "" }]);
    setDescription("");
    setItems([]);
    setCharges([]);
    setShowItemsBreakdown(false);
    setItemsViewMode("edit");
    setTags([]);
    setTagInput("");
    setFreeTextMemo("");
    setShowFreeMemo(false);
    setShowTags(false);
    setError(null);
    clearAllTextParseMarks();
  };

  const openDraftForEdit = (item: BulkDraftItem) => {
    setEditingDraftId(item.id);
    setHighlightedDraftId(null);
    setBulkView("form");
    setType(item.data.type);
    setAmountStr(String(item.data.amount || 0));
    setPaymentLegs(
      item.data.payments && item.data.payments.length > 1
        ? item.data.payments.map((leg) => ({
            accountId: leg.accountId,
            amountStr: String(leg.amount),
          }))
        : [
            {
              accountId: item.data.accountId,
              amountStr: String(item.data.amount || 0),
            },
          ],
    );
    setSelectedAccountId(item.data.accountId);
    setSelectedCategoryId(item.data.categoryId);
    setDescription(item.data.description);
    setTxDate(item.data.date);
    setTags(item.data.tags);
    setTagInput("");
    setShowTags(item.data.tags.length > 0);
    setFreeTextMemo(item.data.memo);
    setShowFreeMemo(!!item.data.memo);
    setItems(item.data.items);
    setCharges(item.data.charges ?? []);
    setShowItemsBreakdown(item.data.items.length > 0 || (item.data.charges?.length ?? 0) > 0);
    setItemsViewMode("edit");
    setTextParseMarks(item.marks);
    setError(null);
  };

  // Kembali dari edit draf: perubahan form tersimpan otomatis ke draf
  // (tanpa dialog buang), lalu tampilkan daftar dengan kartu itu tersorot.
  const handleBackFromEdit = () => {
    if (!editingDraftId) return;
    if (paymentValidationError) {
      toast.error(splitValidationMessage(paymentValidationError));
      return;
    }
    const targetId = editingDraftId;
    const data = snapshotCurrentForm();
    const currentMarks = textParseMarks;
    setBulkDrafts((prev) =>
      prev.map((d) =>
        d.id === targetId
          ? { ...d, data, marks: currentMarks, blocked: undefined, saveError: undefined, included: true }
          : d,
      ),
    );
    setEditingDraftId(null);
    setHighlightedDraftId(targetId);
    setBulkView("list");
  };

  React.useEffect(() => {
    headerApiRef.current = { onBackEdit: handleBackFromEdit };
  });

  const showDraftMarkReason = (item: BulkDraftItem, field: TextParseField) => {
    if (item.blocked) {
      toast.warning(t.quickAdd.textParseUnsupported);
      return;
    }
    const mark = item.marks[field];
    if (!mark) return;
    const qa = t.quickAdd;
    const message =
      mark.code === "amountCurrency"
        ? qa.textParseMarkAmountCurrency
        : mark.code === "amountMissing"
          ? qa.textParseMarkAmountMissing
          : mark.code === "accountUnmatched"
            ? qa.textParseMarkAccountUnmatched
            : mark.code === "accountAmbiguous"
              ? qa.textParseMarkAccountAmbiguous
              : qa.textParseMarkCategoryGuessed;
    if (mark.kind === "warning") toast.warning(message);
    else toast.info(message);
  };

  const isReadyBulkDraft = (d: BulkDraftItem) => {
    if (d.blocked || !(d.data.amount > 0) || !d.data.accountId || !d.data.categoryId) {
      return false;
    }
    if (d.data.payments && d.data.payments.length > 1) {
      const account = accounts.find((a) => a.id === d.data.accountId);
      return (
        getPaymentSplitValidationError(
          d.data.payments.map((leg) => ({
            accountId: leg.accountId,
            amountStr: String(leg.amount),
          })),
          d.data.amount,
          account?.currency ?? "IDR",
        ) === null
      );
    }
    return true;
  };

  const chargeLabelFor = (kind: TransactionChargeKind, name: string) =>
    kind === "tax"
      ? t.quickAdd.chargeTax
      : kind === "service"
        ? t.quickAdd.chargeService
        : kind === "discount"
          ? t.quickAdd.discount
          : name.trim() || t.quickAdd.chargeOther;

  const buildBulkPayload = (item: BulkDraftItem) => {
    const account = accounts.find((a) => a.id === item.data.accountId);
    const currency = account?.currency ?? "IDR";
    const category = categories.find((c) => c.id === item.data.categoryId);
    const validItems = item.data.items.filter(
      (i) => i.name.trim() && parseFloat(i.price) > 0,
    );
    const baseDesc = (
      item.data.description.trim() ||
      category?.name ||
      (item.data.type === "expense"
        ? t.quickAdd.expense
        : t.quickAdd.income)
    ).slice(0, 120);
    const itemsSummary = validItems.length
      ? formatItemsSummary(validItems, currency)
      : "";
    const chargesPart =
      item.data.charges && item.data.charges.length > 0
        ? formatChargesBracket(
            item.data.charges,
            validItems.reduce((s, it) => s + calcGetItemTotal(it, currency), 0),
            currency,
            chargeLabelFor,
          )
        : "";
    const description = `${baseDesc}${itemsSummary ? ` [Items: ${itemsSummary}]` : ""}${chargesPart}${
      item.data.memo.trim()
        ? ` [Memo: ${item.data.memo.trim().slice(0, 200)}]`
        : ""
    }`.slice(0, 2000);
    return {
      accountId: item.data.accountId,
      payments:
        item.data.payments && item.data.payments.length > 1
          ? item.data.payments
          : undefined,
      categoryId: item.data.categoryId,
      type: item.data.type,
      amount: item.data.amount,
      currency,
      description,
      tags: item.data.tags,
      items: validItems.map((it) => ({
        name: it.name,
        quantity: it.quantity || "1",
        price: it.price,
        ...(it.subtotal ? { subtotal: it.subtotal } : {}),
        ...(it.discountMode ? { discountMode: it.discountMode } : {}),
        ...(it.portion ? { portion: true } : {}),
        ...(it.shareCount ? { shareCount: it.shareCount } : {}),
        ...(it.mySubtotal ? { mySubtotal: it.mySubtotal } : {}),
      })),
      transactionDate: item.data.date,
    };
  };

  const handleBulkSaveAll = async () => {
    const saveable = bulkDrafts.filter(isReadyBulkDraft);
    if (saveable.length === 0 || isSavingBulk) return;
    setIsSavingBulk(true);
    setBulkSaveSummary(null);
    try {
      const payloads = saveable.map(buildBulkPayload);

      const res = await bulkCreateTransactions(payloads);
      if (!res.success) {
        toast.error(t.quickAdd.bulkSaveFailed);
        return;
      }
      const failedByIndex = new Map(
        res.results
          .filter((r) => r.error)
          .map((r) => [r.index, r.error as string]),
      );
      if (res.created > 0) {
        window.dispatchEvent(new CustomEvent("pocky:react", { detail: { mood: "celebrate" } }));
      }
      setBulkDrafts((prev) =>
        prev.flatMap((d) => {
          const idx = saveable.findIndex((s) => s.id === d.id);
          if (idx === -1) return [d];
          const err = failedByIndex.get(idx);
          return err ? [{ ...d, saveError: err }] : [];
        }),
      );
      if (failedByIndex.size === 0) {
        toast.success(
          t.quickAdd.bulkSaveSuccess.replace("{n}", String(res.created)),
        );
        setBulkSaveSummary(null);
        setBulkView("form");
        setBulkMode(false);
      } else {
        setBulkSaveSummary({
          created: res.created,
          failed: failedByIndex.size,
        });
        const firstFailedId =
          saveable[Math.min(...failedByIndex.keys())]?.id;
        if (firstFailedId) setHighlightedDraftId(firstFailedId);
        toast.warning(
          t.quickAdd.bulkSavePartial
            .replace("{created}", String(res.created))
            .replace("{failed}", String(failedByIndex.size)),
        );
      }
    } catch {
      toast.error(t.quickAdd.bulkSaveFailed);
    } finally {
      setIsSavingBulk(false);
    }
  };

  const handleBulkDelete = (item: BulkDraftItem) => {
    const index = bulkDrafts.findIndex((d) => d.id === item.id);
    if (index === -1) return;
    setBulkDrafts((prev) => prev.filter((d) => d.id !== item.id));
    toast.info(t.quickAdd.bulkDraftDeleted, {
      action: {
        label: t.undo.undoBtn,
        onClick: () =>
          setBulkDrafts((prev) => {
            const next = [...prev];
            next.splice(Math.min(index, next.length), 0, item);
            return next;
          }),
      },
      classNames: {
        actionButton: "!bg-info !text-info-foreground !border-info",
      },
    });
  };

  const handleBulkRetry = async (item: BulkDraftItem) => {
    if (isSavingBulk) return;
    setIsSavingBulk(true);
    try {
      const res = await bulkCreateTransactions([buildBulkPayload(item)]);
      if (!res.success) {
        toast.error(t.quickAdd.bulkSaveFailed);
        return;
      }
      const result = res.results[0];
      if (result?.error) {
        setBulkDrafts((prev) =>
          prev.map((d) =>
            d.id === item.id ? { ...d, saveError: result.error } : d,
          ),
        );
        toast.error(result.error);
        return;
      }
      setBulkDrafts((prev) => prev.filter((d) => d.id !== item.id));
      toast.success(
        t.quickAdd.bulkSaveSuccess.replace("{n}", String(res.created)),
      );
      window.dispatchEvent(new CustomEvent("pocky:react", { detail: { mood: "celebrate" } }));
      if (bulkDrafts.length <= 1) {
        setBulkSaveSummary(null);
        setBulkView("form");
        setBulkMode(false);
      }
    } catch {
      toast.error(t.quickAdd.bulkSaveFailed);
    } finally {
      setIsSavingBulk(false);
    }
  };

  const handleDeleteEditingDraft = () => {
    const item = bulkDrafts.find((d) => d.id === editingDraftId);
    if (!item) return;
    handleBulkDelete(item);
    setEditingDraftId(null);
    resetEntryFields();
    setBulkView("list");
  };

  // Save Transaction
  const handleSave = async (options?: {
    keepOpen?: boolean;
  }): Promise<boolean> => {
    if (numericAmount <= 0) {
      setError(t.quickAdd.amountMustBePositive);
      return false;
    }

    if (!selectedAccountId) {
      setError(t.quickAdd.selectAccount);
      return false;
    }

    if (!selectedCategoryId) {
      setError(t.quickAdd.selectCategory);
      return false;
    }

    if (
      showItemsBreakdown &&
      items.length > 0 &&
      expectedTotal > numericAmount &&
      numericAmount > 0
    ) {
      setError(
        `${t.quickAdd.itemsExceedWarning} ${maskCurrency(formatCurrency(expectedTotal - numericAmount, currentCurrency), isPrivate)}`,
      );
      return false;
    }

    if (paymentValidationError) {
      const message = splitValidationMessage(paymentValidationError);
      setError(message);
      toast.error(message);
      return false;
    }

    // Mode antrean bulk / edit draf: snapshot form ke antrean dulu.
    // Belum menyentuh database — penyimpanan massal terjadi dari sheet
    // tinjauan, dengan guard saldo divalidasi server per item saat itu.
    if (editingDraftId || bulkMode) {
      const data = snapshotCurrentForm();
      if (editingDraftId) {
        const targetId = editingDraftId;
        const currentMarks = textParseMarks;
        setBulkDrafts((prev) =>
          prev.map((d) =>
            d.id === targetId
              ? { ...d, data, marks: currentMarks, blocked: undefined, saveError: undefined, included: true }
              : d,
          ),
        );
        setEditingDraftId(null);
        resetEntryFields();
        setHighlightedDraftId(targetId);
        setBulkView("list");
      } else {
        setBulkDrafts((prev) => [
          ...prev,
          {
            id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            source: "manual" as const,
            included: true,
            marks: {},
            data,
          },
        ]);
        resetEntryFields();
        toast.success(t.quickAdd.bulkDraftAdded);
      }
      return true;
    }

    // Strict Non-Negative Balance Guard for Expense (per payment leg)
    if (type === "expense") {
      const legsToCheck = isSplitPayment
        ? paymentSummary.payments
        : [{ accountId: selectedAccountId, amount: numericAmount }];
      const violation = findSplitBalanceViolation({
        type,
        legs: legsToCheck,
        accounts,
      });
      if (violation) {
        const needed =
          legsToCheck.find((leg) => leg.accountId === violation.account.id)
            ?.amount ?? numericAmount;
        const err = t.transactions.insufficientBalanceDesc
          .replace("{account}", violation.account.name)
          .replace(
            "{available}",
            maskCurrency(
              formatCurrency(
                Number(violation.account.current_balance) || 0,
                violation.account.currency,
              ),
              isPrivate,
            ),
          )
          .replace(
            "{needed}",
            maskCurrency(
              formatCurrency(needed, violation.account.currency),
              isPrivate,
            ),
          );
        setError(err);
        toast.error(t.transactions.insufficientBalance, {
          description: err,
        });
        return false;
      }
    }

    setIsLoading(true);
    setError(null);

    // Build compound description if items or memo exist (capped to validation limit)
    const defaultTypeLabel =
      type === "expense" ? t.quickAdd.expense : t.quickAdd.income;
    const baseDesc = (
      description.trim() ||
      activeCategory?.name ||
      defaultTypeLabel
    ).slice(0, 120);
    const memoPart =
      showFreeMemo && freeTextMemo.trim()
        ? ` [Memo: ${freeTextMemo.trim().slice(0, 200)}]`
        : "";

    const validItems = items.filter(
      (i) => i.name.trim() && parseFloat(i.price) > 0,
    );
    const chargesPart =
      showItemsBreakdown && charges.length > 0
        ? formatChargesBracket(
            charges,
            validItems.reduce((s, i) => s + getItemTotal(i), 0),
            currentCurrency,
            chargeLabelFor,
          )
        : "";
    let itemsPart = "";
    if (showItemsBreakdown && items.length > 0) {
      const maxDescLen = 2000;
      const overhead =
        baseDesc.length + memoPart.length + chargesPart.length + " [Items: ]".length;
      const available = Math.max(0, maxDescLen - overhead);

      if (validItems.length > 0 && available > 0) {
        const parts: string[] = [];
        let used = 0;
        let included = 0;
        for (const item of validItems) {
          const part = formatItemsSummary([item], currentCurrency);
          if (!part) continue;
          const sep = parts.length ? 2 : 0; // ", "
          if (used + sep + part.length <= available) {
            parts.push(part);
            used += sep + part.length;
            included++;
          } else {
            break;
          }
        }
        if (included > 0) {
          let summary = parts.join(", ");
          const remaining = validItems.length - included;
          if (remaining > 0) {
            const suffix = `, … (+${remaining})`;
            if (summary.length + suffix.length <= available) {
              summary += suffix;
            } else {
              const keep = Math.max(0, available - suffix.length - 1);
              summary = summary.slice(0, keep).trimEnd() + suffix;
            }
          }
          itemsPart = ` [Items: ${summary}]`;
        }
      }
    }

    let finalDesc = `${baseDesc}${itemsPart}${chargesPart}${memoPart}`;
    if (finalDesc.length > 2000) {
      finalDesc = finalDesc.slice(0, 2000);
    }

    try {
      const finalTags = [...tags];
      if (tagInput.trim()) {
        const clean = tagInput.replace(/^#/, "").toLowerCase().trim();
        if (clean && !finalTags.includes(clean)) {
          finalTags.push(clean);
        }
      }

      const res = await createTransaction({
        accountId: selectedAccountId,
        payments: isSplitPayment ? paymentSummary.payments : undefined,
        categoryId: selectedCategoryId,
        type,
        amount: numericAmount,
        currency: currentCurrency,
        description: finalDesc,
        tags: finalTags.length > 0 ? finalTags : undefined,
        // Rincian item disimpan juga di kolom JSONB `transactions.items`
        items:
          showItemsBreakdown && validItems.length > 0
            ? validItems.map((it) => ({
                name: it.name,
                quantity: it.quantity || "1",
                price: it.price || "",
                ...(it.subtotal ? { subtotal: it.subtotal } : {}),
                ...(it.discountMode ? { discountMode: it.discountMode } : {}),
                ...(it.portion ? { portion: true } : {}),
                ...(it.shareCount ? { shareCount: it.shareCount } : {}),
                ...(it.mySubtotal ? { mySubtotal: it.mySubtotal } : {}),
              }))
            : undefined,
        transactionDate: txDate,
      });

      if (res.error || !res.data) {
        const errorMessage = res.error ?? t.transactions.createFailed;
        setError(errorMessage);
        toast.error(t.transactions.createFailed, {
          description: errorMessage,
        });
        return false;
      } else {
        window.dispatchEvent(new CustomEvent("pocky:react", { detail: { mood: "celebrate" } }));
        // Save as pinned template if toggle is active (single-account only)
        if (isPinned && !isSplitPayment) {
          const name =
            description.trim() || activeCategory?.name || "Quick Template";
          await savePinnedTemplate({
            name,
            accountId: selectedAccountId,
            accountName: activeAccount?.name,
            categoryId: selectedCategoryId,
            categoryName: activeCategory?.name,
            categoryIcon: activeCategory?.icon,
            type,
            amount: numericAmount,
            currency: currentCurrency,
            description: description.trim() || null,
          });
        }

        onSuccess?.();
        router.refresh();
        if (options?.keepOpen) {
          clearFormDraft("quick-add");
          toast.success(t.quickAdd.recordSuccess);
        } else {
          const successReceipt: QuickAddSuccessReceipt = {
            transactionId: res.data.id,
            amount: numericAmount,
            currency: currentCurrency,
            title:
              getCleanDescription(description) ||
              activeCategory?.name ||
              defaultTypeLabel,
          };
          resetEntryFields();
          setIsPinned(false);
          setIsNumpadOpen(false);
          clearFormDraft("quick-add");
          setSuccessReceipt(successReceipt);
          onSaveSuccessViewChange(true);
        }
        return true;
      }
    } catch (err) {
      const msg = (err as Error).message;
      setError(msg);
      toast.error(t.transactions.createFailed, { description: msg });
      return false;
    } finally {
      setIsLoading(false);
    }
  };

  useUnsavedChanges({
    dirty: isDirty && !successReceipt,
    onSave: () => handleSave({ keepOpen: true }),
  });

  // Physical keyboard support while the custom numpad is open (desktop):
  // digits, Backspace and Escape drive the same handlers as touch taps.
  // Enter/Space intentionally fall through to native button activation.
  useEffect(() => {
    if (!isNumpadOpen || isTextParseOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) {
        handleKeypadPress(e.key);
      } else if (e.key === "Backspace") {
        e.preventDefault();
        handleKeypadBackspace();
      } else if (e.key === "Escape") {
        setIsNumpadOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isNumpadOpen, isTextParseOpen, amountStr, handleKeypadPress, handleKeypadBackspace]);

  // Zero-account first run: creating an account is a prerequisite, so show
  // that step inline (reusing the accounts form) instead of a dead-end error
  // after the amount was already typed. Draft fields survive via draft state.
  if (accounts.length === 0) {
    return (
      <div className="flex flex-col gap-4 pb-2">
        <div>
          <h4 className="text-sm font-bold text-foreground">{t.quickAdd.noAccountsTitle}</h4>
          <p className="mt-1 text-xs leading-relaxed text-foreground-secondary">
            {t.quickAdd.noAccountsDesc}
          </p>
        </div>
        <AccountForm
          onSuccess={(saved) => {
            if (saved) {
              setSelectedAccountId(saved.id);
              router.refresh();
            }
          }}
        />
      </div>
    );
  }



  if (successReceipt) {
    return (
      <QuickAddSuccessView
        receipt={successReceipt}
        onAddAnother={() => {
          setSuccessReceipt(null);
          onSaveSuccessViewChange(false);
        }}
        onViewTransactions={() => {
          setSuccessReceipt(null);
          onSaveSuccessViewChange(false);
          onClose();
          router.push(`/transactions/${successReceipt.transactionId}`);
        }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-3 pb-2">
      <style jsx global>{`
        @keyframes shake {
          0%,
          100% {
            transform: translateX(0);
          }
          20%,
          60% {
            transform: translateX(-4px);
          }
          40%,
          80% {
            transform: translateX(4px);
          }
        }
      `}</style>
      {bulkView !== "list" && (
      <>
      {/*
        Pinned shortcuts and the type switcher share one gapless column: the
        pinned row collapses to zero height (animated) and carries its own
        bottom spacing, so a hidden row leaves no flex gap behind.
      */}
      <div className="flex flex-col">
        {/* Pinned Templates Shortcuts (hidden while numpad is open to free up vertical space) */}
        <QuickAddPinnedTemplates
          templates={pinnedTemplates}
          isNumpadOpen={isNumpadOpen}
          rates={rates}
          onApplyTemplate={handleApplyTemplate}
        />

        {/* 1. Header: Segmented Type Switcher (compacts while numpad is open) */}
        <QuickAddTypeSwitcher
          type={type}
          isNumpadOpen={isNumpadOpen}
          onTypeChange={handleTypeChange}
        />
      </div>

      {/* 2. Interactive Amount Card (Click to Open Numpad) */}
      <QuickAddAmountCard
        isNumpadOpen={isNumpadOpen}
        isAmountShaking={isAmountShaking}
        highlightScan={highlightScan || parseHighlight}
        amountStr={amountStr}
        numericAmount={numericAmount}
        currentCurrency={currentCurrency}
        isPinned={isPinned}
        isScanning={isScanning}
        onToggleNumpad={() => setIsNumpadOpen(!isNumpadOpen)}
        onTogglePinned={() => {
          if (!isSplitPayment) setIsPinned(!isPinned);
        }}
        onOpenScan={() => {
          setCameraError(null);
          clearScanPreview();
          setIsScanFullOpen(true);
        }}
        onOpenTextParse={() => {
          setIsNumpadOpen(false);
          toggleTextParseOpen();
        }}
        isTextParseOpen={isTextParseOpen}
        isTextParsing={isParsingText}
        amountMark={textParseMarks.amount ?? null}
        onAmountMarkPress={() => handleTextMarkPress("amount")}
      />
      </>
      )}

      <AnimatePresence
        initial={false}
        mode="wait"
        custom={bulkView === "list" ? 1 : -1}
      >
      {bulkView === "list" ? (
        <motion.div
          key="bulk-review"
          custom={1}
          variants={quickAddViewVariants}
          initial="initial"
          animate="animate"
          exit="exit"
          className="min-w-0"
        >
          <QuickAddBulkReviewView
            drafts={bulkDrafts}
            accounts={accounts}
            categories={categories}
            isSaving={isSavingBulk}
            highlightedId={highlightedDraftId}
            saveSummary={bulkSaveSummary}
            onDelete={handleBulkDelete}
            onEdit={openDraftForEdit}
            onRetry={(item) => void handleBulkRetry(item)}
            onMarkPress={showDraftMarkReason}
            onSaveAll={() => void handleBulkSaveAll()}
          />
        </motion.div>
      ) : (
      <motion.div
        key="quick-add-form"
        custom={-1}
        variants={quickAddViewVariants}
        initial="initial"
        animate="animate"
        exit="exit"
        className="flex min-w-0 flex-col gap-3"
      >
      {/*
        Numpad view and Form view are stacked in the SAME grid cell (both
        col-start-1 row-start-1) instead of being conditionally mounted.
        A CSS grid row sizes itself to the tallest cell content, so with
        both views permanently present the row height is always the max
        of the two - toggling isNumpadOpen only swaps which one is
        visible/interactive, it never changes the sheet's total height.
      */}
      <div className="grid pt-1">
        {/* Numpad View: big, thumb-friendly keypad (visible when isNumpadOpen) */}
        <QuickAddNumpadView
          isNumpadOpen={isNumpadOpen}
          onKeypadPress={handleKeypadPress}
          onKeypadBackspace={handleKeypadBackspace}
          onClearAmount={() => {
            triggerHaptic();
            setAmountStr("0");
            clearTextParseMark("amount");
          }}
          onConfirm={() => {
            triggerHaptic();
            setIsNumpadOpen(false);
          }}
        />

        {/* Form View (visible when numpad is closed) */}
        <div
          className={cn(
            "col-start-1 row-start-1 flex min-w-0 flex-col gap-3 transition-opacity duration-150",
            isNumpadOpen ? "hidden" : "opacity-100",
          )}
          aria-hidden={isNumpadOpen}
        >
          <QuickAddAccountCategoryFields
            txDate={txDate}
            onTxDateChange={setTxDate}
            accounts={accounts}
            selectedAccountId={selectedAccountId}
            onAccountChange={(val) => {
              clearTextParseMark("account");
              clearTextParseMark("category");
              setSelectedAccountId(val);
              const defaultCategoryId = resolveDefaultCategory(val, type);
              if (defaultCategoryId) {
                setSelectedCategoryId(defaultCategoryId);
              }
            }}
            filteredCategories={filteredCategories}
            selectedCategoryId={selectedCategoryId}
            onCategoryChange={(val) => {
              clearTextParseMark("category");
              setSelectedCategoryId(val);
            }}
            type={type}
            accountMark={textParseMarks.account ?? null}
            categoryMark={textParseMarks.category ?? null}
            onAccountMarkPress={() => handleTextMarkPress("account")}
            onCategoryMarkPress={() => handleTextMarkPress("category")}
            paymentLegs={paymentLegs}
            onPaymentLegsChange={handlePaymentLegsChange}
            paymentTotalAmount={numericAmount}
            paymentCurrency={currentCurrency}
            onPrimaryAccountChange={handlePrimaryAccountChange}
          />

          <QuickAddDescriptionToolbar
            description={description}
            onDescriptionChange={setDescription}
            highlightScan={highlightScan || parseHighlight}
            fileInputRef={fileInputRef}
            onReceiptUpload={handleReceiptUpload}
            showItemsBreakdown={showItemsBreakdown}
            onToggleItemsBreakdown={() => {
              const next = !showItemsBreakdown;
              setShowItemsBreakdown(next);
              if (next) {
                // Buka rincian kosong -> langsung siapkan satu baris.
                if (items.length === 0) handleAddItem();
              } else {
                purgeEmptyItems();
              }
            }}
            itemsCount={items.length}
            showFreeMemo={showFreeMemo}
            onToggleFreeMemo={() => setShowFreeMemo(!showFreeMemo)}
            showTags={showTags}
            onToggleTags={() => setShowTags(!showTags)}
            tagsCount={tags.length}
          />

          {/* 7. Expandable Sub-items Breakdown Drawer */}
          {showItemsBreakdown && (
            <div
              className="p-3 rounded-xl glass flex flex-col gap-2"
              onBlur={handleItemsDrawerBlur}
            >
              <QuickAddItemsDrawerHeader
                isItemsPreview={isItemsPreview}
                itemsCount={items.length}
                canPreview={previewItems.length > 0}
                onEditItems={() => setItemsViewMode("edit")}
                onAddItem={handleAddItem}
                onPreviewItems={() => {
                  purgeEmptyItems();
                  setOpenDiscountIndex(null);
                  setItemsViewMode("preview");
                }}
              />

              {items.length === 0 ? (
                <button
                  type="button"
                  onClick={handleAddItem}
                  className="flex w-full items-center justify-center gap-1 rounded-lg border border-dashed border-border py-3 text-xs text-foreground-secondary transition-colors hover:text-foreground hover:glass-soft cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {t.quickAdd.emptyItems}
                </button>
              ) : isItemsPreview ? (
                <QuickAddItemsPreview
                  items={previewItems}
                  currentCurrency={currentCurrency}
                  numericAmount={numericAmount}
                  charges={charges}
                  onEditItems={() => setItemsViewMode("edit")}
                />
              ) : (
                <QuickAddItemsEditList
                  items={items}
                  currentCurrency={currentCurrency}
                  itemNameRefs={itemNameRefs}
                  openDiscountIndex={openDiscountIndex}
                  discountMode={discountMode}
                  discountValue={discountValue}
                  onUpdateItem={handleUpdateItem}
                  onAddItem={handleAddItem}
                  onRemoveItem={handleRemoveItem}
                  onToggleDiscount={handleToggleDiscount}
                  onDiscountModeChange={handleDiscountModeChange}
                  onClearDiscount={handleClearDiscount}
                  onApplyDiscount={applyDiscountValue}
                  onDiscountValueChange={setDiscountValue}
                />
              )}

              {!isItemsPreview && (
                <TransactionChargesSection
                  editable
                  charges={charges}
                  onChange={(next) => {
                    setCharges(next);
                    setItemsViewMode("edit");
                  }}
                  itemsNetSubtotal={itemsTotal}
                  currency={currentCurrency}
                />
              )}

              {/* Smart Allocation Summary Bar — mode edit saja;
                  mode preview punya ringkasan sendiri di atas. */}
              {!isItemsPreview && (items.length > 0 || charges.length > 0) && (
                <ItemsTotalsSummary
                  items={items}
                  charges={charges}
                  currency={currentCurrency}
                  amount={numericAmount}
                  variant="edit"
                  onSyncTotal={() => {
                    setAmountStr(String(Number(expectedTotal.toFixed(getCurrencyMinorUnit(currentCurrency)))));
                    clearTextParseMark("amount");
                    setError(null);
                  }}
                />
              )}

            </div>
          )}

          <QuickAddMemoTagsDrawers
            showFreeMemo={showFreeMemo}
            freeTextMemo={freeTextMemo}
            onFreeTextMemoChange={setFreeTextMemo}
            showTags={showTags}
            tags={tags}
            onTagsChange={setTags}
            tagSuggestions={mergedTagSuggestions}
            tagInput={tagInput}
            onTagInputChange={setTagInput}
          />

          {editingDraftId && (
            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] text-foreground-secondary">
                {bulkDrafts.find((d) => d.id === editingDraftId)?.source ===
                "ai"
                  ? t.quickAdd.bulkSourceAi
                  : t.quickAdd.bulkSourceManual}
              </span>
              <button
                type="button"
                disabled={isLoading}
                onClick={handleDeleteEditingDraft}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-destructive transition-colors hover:bg-destructive/10 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {t.quickAdd.bulkDeleteDraft}
              </button>
            </div>
          )}

          {!isNumpadOpen && !isNumberInputOpen && (
            <QuickAddFooterBar
              error={error}
              isLoading={isLoading}
              saveDisabled={
                numericAmount <= 0 ||
                isLoading ||
                !!paymentValidationError ||
                (showItemsBreakdown &&
                  items.length > 0 &&
                  expectedTotal > numericAmount &&
                  numericAmount > 0)
              }
              onSave={handleSave}
              saveLabel={
                editingDraftId
                  ? t.quickAdd.bulkEditDraft
                  : bulkMode
                    ? t.quickAdd.bulkAddToQueue
                    : undefined
              }
            />
          )}
        </div>
      </div>
      </motion.div>
      )}
      </AnimatePresence>

      {/* Parse-to-draft sebagai bottom sheet tersendiri (bukan inline di form). */}
      {isTextParseOpen && (
        <QuickAddTextParseSheet
          text={textParseInput}
          onTextChange={setTextParseInput}
          isParsing={isParsingText}
          errorMsg={textParseErrorMsg}
          onSubmit={() => void runTextParse()}
          onClose={toggleTextParseOpen}
        />
      )}

      <QuickAddScanPortal
        isScanFullOpen={isScanFullOpen}
        scanPhase={scanPhase}
        scanPreviewUrl={scanPreviewUrl}
        ocrProgress={ocrProgress}
        scanErrorMsg={scanErrorMsg}
        cameraError={cameraError}
        onCloseScan={() => {
          setIsScanFullOpen(false);
          clearScanPreview();
        }}
        onCapture={prepareScanPreview}
        onPickImage={() => fileInputRef.current?.click()}
        onCameraError={setCameraError}
        onRetryCamera={() => setCameraError(null)}
        onRetakePhoto={() => {
          clearScanPreview();
          setCameraError(null);
        }}
        onConfirmScan={() => void runReceiptScan()}
        onRetryScan={() => {
          // Back to the preview so the photo can be re-checked/confirmed
          setScanPhase("preview");
          setScanErrorMsg("");
        }}
        cropSource={cropSource}
        onCropPhoto={openScanCrop}
        onCropCancel={cancelScanCrop}
        onCropConfirm={applyScanCrop}
      />
    </div>
  );
}
