"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Account, Category, TransactionType } from "@/types/database";
import { formatCurrency, getCurrencyMinorUnit, type ForexRatesMap } from "@/lib/utils/currency";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { getLatestForexRatesMeta } from "@/actions/exchange-rate";
import {
  getItemMyTotal,
  getShareAmount,
  formatItemsSummary,
} from "@/lib/utils/transaction-items";
import { ensureVisibleAboveKeyboard } from "@/lib/utils/ensure-visible";
import { createTransaction, getAllUserTags } from "@/actions/transactions";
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
  QuickAddItemsSummaryBar,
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
import { cn } from "@/lib/utils/cn";
import { toast } from "sonner";
import { localDateToISO, getLocalDateString } from "@/lib/utils/date";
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

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title={t.quickAdd.title}
      className="!glass-strong"
    >
      {isOpen ? (
        <QuickAddSheetContent
          accounts={accounts}
          categories={categories}
          onClose={onClose}
          onSuccess={onSuccess}
          mostUsedCategoryByAccount={mostUsedCategoryByAccount}
          initialAllTags={initialAllTags}
          initialRates={initialRates}
          initialRatesAsOf={initialRatesAsOf}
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
}: QuickAddSheetContentProps) {
  const router = useRouter();
  const { language, t } = useLanguage();
  const isPrivate = usePrivacyMode();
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
  const [isAmountShaking, setIsAmountShaking] = useState(false);
  const [selectedAccountId, setSelectedAccountId, accountRestored] =
    useDraftState<string>("quick-add", "selectedAccountId", "");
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
    getLocalDateString(),
  );
  const [isPinned, setIsPinned] = useDraftState<boolean>(
    "quick-add",
    "isPinned",
    false,
  );

  // Sub-items breakdown
  const [items, setItems] = useDraftState<ItemRow[]>("quick-add", "items", []);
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
    cropSourceFile,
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
    setShowItemsBreakdown,
    setItemsViewMode,
    setSelectedAccountId,
    setSelectedCategoryId,
  });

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
  // Personal portion total (handles patungan/share + manual override/rounding)
  const myPortionTotal = items.reduce(
    (sum, item) => sum + getItemMyTotal(item, currentCurrency),
    0,
  );

  // Numeric amount is strictly driven by the main amountStr input/keypad
  const numericAmount = parseFloat(amountStr) || 0;
  const remainingAmount = numericAmount - myPortionTotal;
  const isItemsExceeding =
    showItemsBreakdown &&
    items.length > 0 &&
    myPortionTotal > numericAmount &&
    numericAmount > 0;
  const isItemsMatching =
    showItemsBreakdown &&
    items.length > 0 &&
    myPortionTotal === numericAmount &&
    numericAmount > 0;
  const hasRemainingUnitemized =
    showItemsBreakdown &&
    items.length > 0 &&
    remainingAmount > 0 &&
    numericAmount > 0;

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
  };

  const handleKeypadBackspace = () => {
    setError(null);
    triggerHaptic();
    const { nextAmountStr } = applyKeypadBackspace(
      amountStr,
      currentCurrency,
    );
    if (nextAmountStr !== null) setAmountStr(nextAmountStr);
  };

  // Type change
  const handleTypeChange = (newType: TransactionType) => {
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
      const updated = [...prev];
      updated[index] = { ...current, subtotal: nextSubtotal };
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
    const base = getItemBaseTotal(item);
    const sub = parseFloat(item.subtotal ?? "");
    if (!isNaN(sub) && base > 0 && sub > 0 && sub < base) {
      // Isi ulang nilainya, tapi MODE tetap mengikuti pilihan terakhir user.
      // Jangan dipaksa ke % hanya karena persennya kebetulan bulat —
      // diskon nominal Rp5.000 dari Rp25.000 juga persis 20%.
      const implied = base - sub;
      const pct = (implied / base) * 100;
      setDiscountValue(
        discountMode === "%"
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

  const handleApplyTemplate = (tpl: PinnedTemplate) => {
    setType(tpl.type);
    setSelectedAccountId(tpl.accountId);
    setSelectedCategoryId(tpl.categoryId);
    setAmountStr(String(tpl.amount));
    setDescription(tpl.description || tpl.name);
    setTxDate(getLocalDateString());
    setIsPinned(true);
  };

  // Save Transaction
  const handleSave = async () => {
    if (numericAmount <= 0) {
      setError(t.quickAdd.nominal + " > 0");
      return;
    }

    if (!selectedAccountId) {
      setError(t.quickAdd.selectAccount);
      return;
    }

    if (!selectedCategoryId) {
      setError(t.quickAdd.selectCategory);
      return;
    }

    if (
      showItemsBreakdown &&
      items.length > 0 &&
      myPortionTotal > numericAmount &&
      numericAmount > 0
    ) {
      setError(
        `${t.quickAdd.itemsExceedWarning} ${maskCurrency(formatCurrency(myPortionTotal - numericAmount, currentCurrency), isPrivate)}`,
      );
      return;
    }

    // Strict Non-Negative Balance Guard for Expense
    if (type === "expense" && activeAccount) {
      const currentBal = Number(activeAccount.current_balance) || 0;
      if (currentBal - numericAmount < 0) {
        const err = t.transactions.insufficientBalanceDesc
          .replace("{account}", activeAccount.name)
          .replace(
            "{available}",
            maskCurrency(formatCurrency(currentBal, activeAccount.currency), isPrivate),
          )
          .replace(
            "{needed}",
            maskCurrency(formatCurrency(numericAmount, activeAccount.currency), isPrivate),
          );
        setError(err);
        toast.error(t.transactions.insufficientBalance, {
          description: err,
        });
        return;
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
    let itemsPart = "";
    if (showItemsBreakdown && items.length > 0) {
      const maxDescLen = 2000;
      const overhead = baseDesc.length + memoPart.length + " [Items: ]".length;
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

    let finalDesc = `${baseDesc}${itemsPart}${memoPart}`;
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
                ...(it.shareCount ? { shareCount: it.shareCount } : {}),
                ...(it.mySubtotal ? { mySubtotal: it.mySubtotal } : {}),
              }))
            : undefined,
        transactionDate: localDateToISO(txDate),
      });

      if (res.error) {
        setError(res.error);
        toast.error(t.transactions.createFailed, {
          description: res.error,
        });
      } else {
        // The entry is saved — discard the in-progress draft (including the
        // sheet's open flag) before closing.
        clearFormDraft("quick-add");
        toast.success(t.quickAdd.recordSuccess);
        // Save as pinned template if toggle is active
        if (isPinned) {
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
        onClose();
      }
    } catch (err) {
      const msg = (err as Error).message;
      setError(msg);
      toast.error(t.transactions.createFailed, { description: msg });
    } finally {
      setIsLoading(false);
    }
  };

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

      {/* 2. Interactive Amount Card (Click to Open Numpad) */}
      <QuickAddAmountCard
        isNumpadOpen={isNumpadOpen}
        isAmountShaking={isAmountShaking}
        highlightScan={highlightScan}
        amountStr={amountStr}
        numericAmount={numericAmount}
        currentCurrency={currentCurrency}
        isPinned={isPinned}
        isScanning={isScanning}
        onToggleNumpad={() => setIsNumpadOpen(!isNumpadOpen)}
        onTogglePinned={() => setIsPinned(!isPinned)}
        onOpenScan={() => {
          setCameraError(null);
          clearScanPreview();
          setIsScanFullOpen(true);
        }}
      />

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
          }}
          onConfirm={() => {
            triggerHaptic();
            setIsNumpadOpen(false);
          }}
        />

        {/* Form View (visible when numpad is closed) */}
        <div
          className={cn(
            "col-start-1 row-start-1 flex flex-col gap-3 transition-opacity duration-150",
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
              setSelectedAccountId(val);
              const defaultCategoryId = resolveDefaultCategory(val, type);
              if (defaultCategoryId) {
                setSelectedCategoryId(defaultCategoryId);
              }
            }}
            filteredCategories={filteredCategories}
            selectedCategoryId={selectedCategoryId}
            onCategoryChange={setSelectedCategoryId}
            type={type}
          />

          <QuickAddDescriptionToolbar
            description={description}
            onDescriptionChange={setDescription}
            highlightScan={highlightScan}
            fileInputRef={fileInputRef}
            onReceiptUpload={handleReceiptUpload}
            showItemsBreakdown={showItemsBreakdown}
            onToggleItemsBreakdown={() => setShowItemsBreakdown(!showItemsBreakdown)}
            itemsCount={items.length}
            showFreeMemo={showFreeMemo}
            onToggleFreeMemo={() => setShowFreeMemo(!showFreeMemo)}
            showTags={showTags}
            onToggleTags={() => setShowTags(!showTags)}
            tagsCount={tags.length}
          />

          {/* 7. Expandable Sub-items Breakdown Drawer */}
          {showItemsBreakdown && (
            <div className="p-3 rounded-xl glass flex flex-col gap-2">
              <QuickAddItemsDrawerHeader
                isItemsPreview={isItemsPreview}
                itemsCount={items.length}
                canPreview={previewItems.length > 0}
                onEditItems={() => setItemsViewMode("edit")}
                onAddItem={handleAddItem}
                onPreviewItems={() => {
                  setOpenDiscountIndex(null);
                  setItemsViewMode("preview");
                }}
              />

              {items.length === 0 ? (
                <div className="text-center py-3 text-xs text-foreground-secondary">
                  {t.quickAdd.emptyItems}
                </div>
              ) : isItemsPreview ? (
                <QuickAddItemsPreview
                  items={previewItems}
                  currentCurrency={currentCurrency}
                  numericAmount={numericAmount}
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

              {/* Smart Allocation Summary Bar — mode edit saja;
                  mode preview punya ringkasan sendiri di atas. */}
              {items.length > 0 && !isItemsPreview && (
                <QuickAddItemsSummaryBar
                  currentCurrency={currentCurrency}
                  itemsTotal={itemsTotal}
                  myPortionTotal={myPortionTotal}
                  numericAmount={numericAmount}
                  remainingAmount={remainingAmount}
                  isItemsMatching={isItemsMatching}
                  hasRemainingUnitemized={hasRemainingUnitemized}
                  isItemsExceeding={isItemsExceeding}
                  onSyncTotal={() => {
                    setAmountStr(String(Number(myPortionTotal.toFixed(getCurrencyMinorUnit(currentCurrency)))));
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

          <QuickAddFooterBar
            error={error}
            isLoading={isLoading}
            saveDisabled={numericAmount <= 0 || isLoading}
            onClose={onClose}
            onSave={handleSave}
          />
        </div>
      </div>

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
        cropSourceFile={cropSourceFile}
        onCropPhoto={openScanCrop}
        onCropCancel={cancelScanCrop}
        onCropConfirm={applyScanCrop}
      />
    </div>
  );
}
