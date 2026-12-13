"use client";

import React, { useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  Account,
  Category,
  EnrichedTransaction,
  TransactionType,
} from "@/types/database";
import {
  createTransaction,
  getAllUserTags,
  updateTransaction,
} from "@/actions/transactions";
import { TagInput } from "@/components/tags/tag-input";
import { PaymentSplitsEditor } from "@/components/transactions/payment-splits-editor";
import {
  findSplitBalanceViolation,
  getPaymentSplitValidationError,
  summarizePaymentSplits,
  type PaymentSplitDraft,
  type PaymentSplitInput,
  type PaymentSplitValidationError,
} from "@/lib/payments/transaction-splits";
import { createTagRule } from "@/actions/tag-rules";
import { DatePicker } from "@/components/ui/date-picker";
import { NumberInput } from "@/components/ui/number-input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import { useLanguage } from "@/lib/i18n/language-context";
import { formatCurrency, getCurrencyMinorUnit } from "@/lib/utils/currency";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { MoneyValue } from "@/components/ui/money-display";
import { normalizeCurrencyCodeStrict } from "@/lib/constants/currencies";
import {
  formatItemsSummary,
  getItemBaseTotal as getSharedItemBaseTotal,
  getItemMyTotal,
  getItemTotal,
  getShareAmount,
  hasItemDiscount as hasSharedItemDiscount,
  normalizeStoredItems,
  rescaleMySubtotalForNewTotal,
} from "@/lib/utils/transaction-items";
import {
  computeTransactionCharges,
  formatChargesBracket,
  getExpectedItemsTotal,
  type TransactionChargeKind,
  type TransactionChargeRow,
} from "@/lib/utils/transaction-charges";
import { TransactionChargesSection } from "@/components/transactions/transaction-charges-section";
import {
  parseTransactionDescription,
  type ItemRow,
} from "@/components/transactions/transaction-form-helpers";
import { formatCategoryName } from "@/lib/utils/category-i18n";
import { ensureVisibleAboveKeyboard } from "@/lib/utils/ensure-visible";
import {
  ArrowDownRight,
  ArrowUpRight,
  ListPlus,
  AlignLeft,
  Plus,
  Percent,
  Trash2,
  Pin,
  X,
  Hash,
  Check,
  AlertCircle,
  Camera,
  Crop,
  Loader2,
  Eye,
  Pencil,
  ScanLine,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { toast } from "sonner";
import { savePinnedTemplate } from "@/lib/storage/pinned-templates";
import { CameraLiveView } from "@/components/ui/camera-live-view";
import { scanReceiptGemini } from "@/lib/ocr/receipt-gemini-client";
import { friendlyScanError } from "@/lib/ocr/scan-error";
import {
  ReceiptCropSheet,
  type CropBox,
} from "@/components/ui/receipt-crop-sheet";
import { ReceiptScanOverlay } from "@/components/ui/receipt-scan-overlay";
import {
  useDraftState,
  clearFormDraft,
} from "@/lib/storage/form-draft";
import { deepEqual } from "@/lib/utils/deep-equal";
import { useUnsavedChanges } from "@/lib/context/unsaved-changes-context";

import { instantToDateStringInTimeZone } from "@/lib/utils/date";
import {
  useTimeZone,
  useTodayDateStringInTimeZone,
} from "@/lib/timezone/timezone-context";

interface TransactionFormProps {
  initialData?: EnrichedTransaction | null;
  accounts: Account[];
  categories: Category[];
  onSuccess?: () => void;
  /**
   * Map "{accountId}_{type}" -> categoryId paling sering dipakai.
   * HANYA dipakai untuk auto-suggest di mode CREATE (initialData kosong).
   * Mode edit tidak pernah auto-suggest kategori, walau akun diganti,
   * supaya kategori transaksi lama yang sedang diedit tidak berubah
   * tanpa disadari user.
   */
  mostUsedCategoryByAccount?: Record<string, string>;
  /**
   * Tag suggestions fetched by the parent page (server-side, deduped with
   * the layout's per-request cache). When provided, the form does not
   * fetch them again on mount.
   */
  initialTagSuggestions?: string[];
}

export function TransactionForm({
  initialData,
  accounts,
  categories,
  onSuccess,
  mostUsedCategoryByAccount = {},
  initialTagSuggestions,
}: TransactionFormProps) {
  const router = useRouter();
  const { language, t } = useLanguage();
  const timeZone = useTimeZone();
  const todayStr = useTodayDateStringInTimeZone();
  const isPrivate = usePrivacyMode();
  const isEditing = !!initialData;

  // Drafts are scoped per transaction so edits of one record never leak into
  // another (create mode shares the "new" key across reloads/mobile discards).
  const formKey = `transaction-edit:${initialData?.id ?? "new"}`;

  const parsed = parseTransactionDescription(
    initialData?.description,
    initialData?.tags,
  );

  // Rincian item: pakai kolom JSONB `transactions.items` kalau ada (lebih baru),
  // fallback ke parsing "[Items: ...]" dari description (transaksi lama).
  const storedItems = normalizeStoredItems(initialData?.items);
  const initialItems: ItemRow[] =
    storedItems.length > 0
      ? storedItems.map((it) => ({
          name: it.name,
          quantity: it.quantity ?? "1",
          price: it.price ?? "",
          ...(it.subtotal != null ? { subtotal: it.subtotal } : {}),
          ...(it.shareCount != null ? { shareCount: it.shareCount } : {}),
          ...(it.mySubtotal != null ? { mySubtotal: it.mySubtotal } : {}),
        }))
      : parsed.items;

  const [type, setType] = useDraftState<TransactionType>(
    formKey,
    "type",
    initialData?.type || "expense",
  );
  const [amountStr, setAmountStr] = useDraftState<string>(
    formKey,
    "amount",
    initialData?.amount ? String(Number(initialData.amount)) : "0",
  );
  // Transient only — never persisted as a draft.
  const [isNumpadOpen, setIsNumpadOpen] = useState(false);

  const initialAccountId =
    initialData?.account_id ||
    accounts.find((a) => a.is_default)?.id ||
    accounts[0]?.id ||
    "";

  const [selectedAccountId, setSelectedAccountId] = useDraftState<string>(
    formKey,
    "accountId",
    initialAccountId,
  );

  // Split-payment legs (migration 056). Initial legs come from the edited
  // transaction's stored payments (or its single primary account).
  const initialPaymentLegs: PaymentSplitInput[] =
    initialData?.payments && initialData.payments.length > 0
      ? initialData.payments.map((leg) => ({
          accountId: leg.account_id,
          amount: Number(leg.amount),
        }))
      : [
          {
            accountId: initialAccountId,
            amount: initialData?.amount ? Number(initialData.amount) : 0,
          },
        ];
  const [paymentLegs, setPaymentLegs] = useDraftState<PaymentSplitDraft[]>(
    formKey,
    "paymentLegs",
    initialPaymentLegs.map((leg) => ({
      accountId: leg.accountId,
      amountStr: leg.amount > 0 ? String(leg.amount) : "",
    })),
  );

  const initialCategoryId = (() => {
    // Edit mode: always keep the transaction's own category, never auto-suggest.
    if (initialData?.category_id) return initialData.category_id;

    // Create mode: prefer the most-used category for this account+type,
    // fall back to the first category matching the type.
    const txType = initialData?.type || "expense";
    const matchingCats = categories.filter((c) => c.type === txType);
    const suggestedId =
      mostUsedCategoryByAccount[`${initialAccountId}_${txType}`];
    const suggestedStillValid =
      suggestedId && matchingCats.some((c) => c.id === suggestedId);

    return suggestedStillValid ? suggestedId : (matchingCats[0]?.id ?? "");
  })();

  // `categoryRestored` guards the auto-suggest handlers below: until the draft
  // restore effect has settled, no dynamic default may overwrite the draft.
  const [selectedCategoryId, setSelectedCategoryId, categoryRestored] =
    useDraftState<string>(formKey, "categoryId", initialCategoryId);
  const [description, setDescription] = useDraftState<string>(
    formKey,
    "description",
    parsed.baseDescription,
  );
  const [txDate, setTxDate] = useDraftState<string>(
    formKey,
    "txDate",
    initialData?.transaction_date
      ? instantToDateStringInTimeZone(initialData.transaction_date, timeZone)
      : todayStr,
  );
  const [isPinned, setIsPinned] = useDraftState<boolean>(
    formKey,
    "isPinned",
    false,
  );

  // Sub-items breakdown
  const [items, setItems] = useDraftState<ItemRow[]>(
    formKey,
    "items",
    initialItems,
  );
  // Bill-level charges dari [Charges: ...] di description tersimpan / scan.
  const [charges, setCharges] = useDraftState<TransactionChargeRow[]>(
    formKey,
    "charges",
    parsed.charges,
  );
  const [showItemsBreakdown, setShowItemsBreakdown] = useDraftState<boolean>(
    formKey,
    "showItemsBreakdown",
    initialItems.length > 0 || parsed.charges.length > 0,
  );
  // "edit" = kontrol isian rincian. "preview" = rincian bersih read-only
  // yang hanya muncul setelah user menekan "Cek Rincian" — bukan status
  // simpan; transaksi tetap disimpan sekali lewat tombol footer form.
  const [itemsViewMode, setItemsViewMode] = useDraftState<"edit" | "preview">(
    formKey,
    "itemsViewMode",
    "edit",
  );

  // Auto-focus / auto-scroll baris item baru (sama seperti quick-add).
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
    formKey,
    "freeTextMemo",
    parsed.memo,
  );
  const [showFreeMemo, setShowFreeMemo] = useDraftState<boolean>(
    formKey,
    "showFreeMemo",
    !!parsed.memo,
  );

  // Tags (#tags)
  const [tags, setTags] = useDraftState<string[]>(formKey, "tags", parsed.tags);
  const [showTags, setShowTags] = useDraftState<boolean>(
    formKey,
    "showTags",
    parsed.tags.length > 0,
  );
  // Transient tag input — not part of the persisted draft.
  const [tagInput, setTagInput] = useState<string>("");
  const [tagSuggestions, setTagSuggestions] = useState<string[]>(initialTagSuggestions ?? []);

  // --- Unsaved-changes guard ----------------------------------------------
  // Baseline is captured on the first render, i.e. from the saved
  // transaction values (draft restore happens later in an effect), so a
  // restored or edited draft is dirty while a reverted edit is not.
  const draftSnapshot = React.useMemo(
    () => ({
      type,
      amount: Number(amountStr) || 0,
      selectedAccountId,
      paymentLegs: paymentLegs.length > 1 ? paymentLegs : [],
      selectedCategoryId,
      description: description.trim(),
      txDate,
      isPinned,
      items,
      charges,
      freeTextMemo,
      tags,
    }),
    [
      type,
      amountStr,
      selectedAccountId,
      paymentLegs,
      selectedCategoryId,
      description,
      txDate,
      isPinned,
      items,
      charges,
      freeTextMemo,
      tags,
    ],
  );
  const draftBaseline = React.useState(draftSnapshot)[0]
  const isDirty = !deepEqual(draftSnapshot, draftBaseline)
  // Fallback only when the parent did not provide suggestions (undefined).
  React.useEffect(() => {
    if (initialTagSuggestions !== undefined) return;
    let cancelled = false;
    getAllUserTags().then((tags) => {
      if (!cancelled) setTagSuggestions(tags);
    });
    return () => {
      cancelled = true;
    };
  }, [initialTagSuggestions]);
  // Tags already on this form belong in its own suggestions.
  const mergedTagSuggestions = React.useMemo(
    () => Array.from(new Set([...tagSuggestions, ...tags])).sort(),
    [tagSuggestions, tags],
  );

  // OCR Scan State — mirrors Quick Add: full-screen camera -> preview ->
  // scanning (fake progress) -> error back to preview.
  const [isScanning, setIsScanning] = useState(false);
  const [isScanFullOpen, setIsScanFullOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [ocrProgress, setOcrProgress] = useState<number>(0);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  // Pending receipt photo: shown in a preview first (same as Quick Add)
  // so the user can retake / optionally crop before we spend a scan.
  const [scanPreviewFile, setScanPreviewFile] = useState<File | null>(null);
  const [scanPreviewUrl, setScanPreviewUrl] = useState<string | null>(null);
  const scanPreviewUrlRef = React.useRef<string | null>(null);
  const [scanPhase, setScanPhase] = useState<
    "preview" | "scanning" | "error" | null
  >(null);
  const [scanErrorMsg, setScanErrorMsg] = useState("");
  // Optional crop editor: always opens on the original photo and restores
  // the previous selection, so re-cropping stays adjustable until confirm.
  const [cropSource, setCropSource] = useState<{
    file: File;
    url: string;
    box: CropBox | null;
  } | null>(null);
  const cropSourceUrlRef = React.useRef<string | null>(null);
  const originalScanFileRef = React.useRef<File | null>(null);
  const lastCropBoxRef = React.useRef<CropBox | null>(null);

  React.useEffect(() => {
    return () => {
      if (scanPreviewUrlRef.current) {
        URL.revokeObjectURL(scanPreviewUrlRef.current);
      }
      if (cropSourceUrlRef.current) {
        URL.revokeObjectURL(cropSourceUrlRef.current);
      }
    };
  }, []);

  const closeScanCrop = () => {
    if (cropSourceUrlRef.current) {
      URL.revokeObjectURL(cropSourceUrlRef.current);
      cropSourceUrlRef.current = null;
    }
    setCropSource(null);
  };

  const clearScanPreview = () => {
    if (scanPreviewUrlRef.current) {
      URL.revokeObjectURL(scanPreviewUrlRef.current);
      scanPreviewUrlRef.current = null;
    }
    setScanPreviewFile(null);
    setScanPreviewUrl(null);
    setScanPhase(null);
    setScanErrorMsg("");
    setOcrProgress(0);
    originalScanFileRef.current = null;
    lastCropBoxRef.current = null;
    closeScanCrop();
  };

  const closeScan = () => {
    setIsScanFullOpen(false);
    clearScanPreview();
  };

  const openScanCamera = () => {
    clearScanPreview();
    setCameraError(null);
    setIsScanFullOpen(true);
  };

  // Show `file` in the preview and make it the photo that will be scanned.
  const showScanPreview = (file: File) => {
    if (scanPreviewUrlRef.current) {
      URL.revokeObjectURL(scanPreviewUrlRef.current);
    }
    const previewUrl = URL.createObjectURL(file);
    scanPreviewUrlRef.current = previewUrl;
    setScanPreviewFile(file);
    setScanPreviewUrl(previewUrl);
    setScanErrorMsg("");
    setOcrProgress(0);
    setScanPhase("preview");
  };

  const prepareScanPreview = (file: File) => {
    if (!file) return;
    originalScanFileRef.current = file;
    lastCropBoxRef.current = null;
    showScanPreview(file);
  };

  // Optional crop step between preview and scan: each crop is applied to
  // the original photo, never to a previous crop result.
  const openScanCrop = () => {
    const original = originalScanFileRef.current;
    if (!original) return;
    if (cropSourceUrlRef.current) {
      URL.revokeObjectURL(cropSourceUrlRef.current);
    }
    const url = URL.createObjectURL(original);
    cropSourceUrlRef.current = url;
    setCropSource({ file: original, url, box: lastCropBoxRef.current });
  };

  const applyScanCrop = (cropped: File, box: CropBox) => {
    lastCropBoxRef.current = box;
    closeScanCrop();
    showScanPreview(cropped);
  };

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Receipt OCR entry point (camera capture / file pick): show the
  // preview first instead of scanning immediately.
  const handleReceiptFile = (file: File) => {
    prepareScanPreview(file);
  };

  // Scan the confirmed photo and fill the form. Returns false on failure
  // so the caller can keep the preview open for retry/crop/retake.
  const runReceiptScan = async (file: File): Promise<boolean> => {
    if (!file) return false;

    setIsScanning(true);
    setOcrProgress(6);

    // Naik cepat di awal, lalu mendekati 90% sambil menunggu AI (sama
    // seperti Quick Add). Hasil masuk => 100%.
    const progressTimer = setInterval(() => {
      setOcrProgress((prev) => Math.min(90, prev + (90 - prev) * 0.14));
    }, 260);

    try {
      const parsed = await scanReceiptGemini(file, currentCurrency);

      let scanAccountId = selectedAccountId;
      const detectedCurrency = normalizeCurrencyCodeStrict(parsed.currency);
      const normalizedCurrentCurrency =
        normalizeCurrencyCodeStrict(currentCurrency);
      if (detectedCurrency && detectedCurrency !== normalizedCurrentCurrency) {
        const compatibleAccounts = accounts.filter(
          (a) => normalizeCurrencyCodeStrict(a.currency) === detectedCurrency,
        );
        if (compatibleAccounts.length > 0) {
          const defaultCompatible = compatibleAccounts.find(
            (a) => a.is_default,
          );
          const targetAccount = defaultCompatible || compatibleAccounts[0];
          if (targetAccount && targetAccount.id !== selectedAccountId) {
            scanAccountId = targetAccount.id;
            setSelectedAccountId(targetAccount.id);
            if (!isEditing && categoryRestored) {
              const matchingCats = categories.filter((c) => c.type === type);
              const suggestedId =
                mostUsedCategoryByAccount[`${targetAccount.id}_${type}`];
              const suggestedStillValid =
                suggestedId && matchingCats.some((c) => c.id === suggestedId);
              const defaultCategoryId = suggestedStillValid
                ? suggestedId
                : matchingCats[0]?.id;
              if (defaultCategoryId) {
                setSelectedCategoryId(defaultCategoryId);
              }
            }
          }
        } else {
          toast.warning(
            language === "id"
              ? `Mata uang ${detectedCurrency} terdeteksi, tetapi tidak ada akun dengan mata uang tersebut. Akun tidak diubah.`
              : `Detected currency ${detectedCurrency}, but no account matches that currency. Account was not changed.`,
          );
        }
      }

      if (parsed.amount > 0) {
        setAmountStr(String(Number(parsed.amount)));
        // Scan lands as a single-account entry; split can be enabled after.
        setPaymentLegs([
          {
            accountId: scanAccountId,
            amountStr: String(Number(parsed.amount)),
          },
        ]);
      }
      if (parsed.description) {
        setDescription(parsed.description);
      }
      if (parsed.date) {
        setTxDate(parsed.date);
      }
      if (parsed.items && parsed.items.length > 0) {
        setItems(parsed.items);
        setShowItemsBreakdown(true);
        setItemsViewMode("edit");
      }
      // Struk baru menggantikan charges lama: kosongkan bila struk ini
      // tidak membawa charges, jangan biarkan sisa scan sebelumnya.
      if (
        (parsed.charges && parsed.charges.length > 0) ||
        (parsed.items && parsed.items.length > 0)
      ) {
        setCharges(parsed.charges ?? []);
        setShowItemsBreakdown(true);
      }

      clearInterval(progressTimer);
      setOcrProgress(100);
      toast.success(t.quickAdd.scanSuccess);
      return true;
    } catch (err: unknown) {
      clearInterval(progressTimer);
      console.error("OCR Error:", err);
      setScanErrorMsg(friendlyScanError(err, language));
      setScanPhase("error");
      setOcrProgress(0);
      return false;
    } finally {
      clearInterval(progressTimer);
      setIsScanning(false);
    }
  };

  const confirmScanPreview = async () => {
    const file = scanPreviewFile;
    if (!file || isScanning) return;
    setScanErrorMsg("");
    setScanPhase("scanning");
    const ok = await runReceiptScan(file);
    if (ok) closeScan();
  };

  const handleReceiptUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (e.target) e.target.value = "";
    if (file) handleReceiptFile(file);
  };

  const activeAccount =
    accounts.find((a) => a.id === selectedAccountId) || accounts[0];
  const activeCategory =
    categories.find((c) => c.id === selectedCategoryId) || categories[0];
  const currentCurrency = activeAccount?.currency || "IDR";

  const filteredCategories = categories.filter((c) => c.type === type);

  // Diskon per item — sama seperti quick-add: hasilnya ditulis ke `subtotal`.
  const [openDiscountIndex, setOpenDiscountIndex] = useState<number | null>(null);
  const [discountMode, setDiscountMode] = useState<"%" | "amount">("%");
  const [discountValue, setDiscountValue] = useState("");

  const getCurrencyFactor = () => 10 ** getCurrencyMinorUnit(currentCurrency);

  const roundToCurrency = (value: number) => {
    const factor = getCurrencyFactor();
    return Math.round(value * factor) / factor;
  };

  // Shared rounded-base helper (lib/utils/transaction-items) — same rule as
  // quick-add, detail view, and the subtotal override the user can type.
  const getItemBaseTotal = (item: ItemRow): number =>
    getSharedItemBaseTotal(item, currentCurrency);

  const getDiscountedTotal = (
    item: ItemRow,
    mode: "%" | "amount",
    raw: string,
  ): number => {
    const base = getItemBaseTotal(item);
    const value = parseFloat(raw) || 0;
    if (base <= 0 || value <= 0) return base;
    const result = mode === "%" ? base * (1 - value / 100) : base - value;
    return roundToCurrency(Math.max(0, result));
  };

  const hasItemDiscount = (item: ItemRow): boolean =>
    hasSharedItemDiscount(item, currentCurrency);

  // Sub-items calculation: printed subtotal wins, else qty * unit price
  // rounded to currency decimals (legacy rows without stored subtotal).
  const itemsTotal = items.reduce(
    (sum, item) => sum + getItemTotal(item, currentCurrency),
    0,
  );
  // Personal portion total (handles patungan/share + manual override/rounding)
  const myPortionTotal = items.reduce(
    (sum, item) => sum + getItemMyTotal(item, currentCurrency),
    0,
  );

  // Numeric amount is strictly driven by the main amountStr input/keypad
  const numericAmount = parseFloat(amountStr) || 0;

  // External primary-account changes (e.g. scan currency switch) move the
  // first leg with them, preserving typed leg amounts.
  React.useEffect(() => {
    if (!selectedAccountId) return;
    setPaymentLegs((prev) => {
      const first = prev[0] ?? { accountId: "", amountStr: "" };
      if (first.accountId === selectedAccountId) return prev;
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
    if (next.length > 1) setIsPinned(false);
    const primaryId = next[0]?.accountId;
    if (primaryId && primaryId !== selectedAccountId) {
      setSelectedAccountId(primaryId);
    }
  };

  const handlePrimaryAccountChange = (accountId: string) => {
    setSelectedAccountId(accountId);
    // Edit mode: never auto-suggest category on account change. Wait for
    // draft restoration before applying any dynamic default in create mode.
    if (!isEditing && categoryRestored) {
      const matchingCats = categories.filter((c) => c.type === type);
      const suggestedId = mostUsedCategoryByAccount[`${accountId}_${type}`];
      const suggestedStillValid =
        suggestedId && matchingCats.some((c) => c.id === suggestedId);
      const defaultCategoryId = suggestedStillValid
        ? suggestedId
        : matchingCats[0]?.id;
      if (defaultCategoryId) {
        setSelectedCategoryId(defaultCategoryId);
      }
    }
  };
  // Charges dari total item penuh; bila item dibagi, amount adalah porsi
  // saya sehingga kecocokan tetap lawan porsi (charges tidak dialokasikan).
  const chargesCalc = computeTransactionCharges(itemsTotal, charges);
  const hasSharedItems = items.some((i) => {
    const shares = parseFloat(i.shareCount ?? "");
    return (!isNaN(shares) && shares >= 2) || i.mySubtotal != null;
  });
  // Dibulatkan ke unit mata uang: charges persen menghasilkan desimal
  // pecahan, dan perbandingan guard/tombol tidak boleh gagal hanya
  // karena selisih sub-unit dari pembulatan POS.
  const expectedTotal = roundToCurrency(
    getExpectedItemsTotal(
      itemsTotal,
      myPortionTotal,
      hasSharedItems,
      chargesCalc.net,
    ),
  );
  const remainingAmount = numericAmount - expectedTotal;
  const isItemsExceeding =
    showItemsBreakdown &&
    items.length > 0 &&
    expectedTotal > numericAmount &&
    numericAmount > 0;
  const isItemsMatching =
    showItemsBreakdown &&
    items.length > 0 &&
    expectedTotal === numericAmount &&
    numericAmount > 0;
  const hasRemainingUnitemized =
    showItemsBreakdown &&
    items.length > 0 &&
    remainingAmount > 0 &&
    numericAmount > 0;

  // Preview bersih menampilkan item valid yang masuk ringkasan [Items:]
  // saat disimpan (nama terisi & harga > 0) — sama seperti quick-add,
  // supaya total di preview tidak menjanjikan baris draft yang dibuang.
  const previewItems = items.filter(
    (i) => i.name.trim() && parseFloat(i.price) > 0,
  );
  const isItemsPreview = itemsViewMode === "preview" && previewItems.length > 0;
  const previewItemsTotal = previewItems.reduce(
    (sum, item) => sum + getItemTotal(item, currentCurrency),
    0,
  );
  const previewMyPortionTotal = previewItems.reduce(
    (sum, item) => sum + getItemMyTotal(item, currentCurrency),
    0,
  );
  const previewHasSharedItems = previewItems.some((i) => {
    const shares = parseFloat(i.shareCount ?? "");
    return (!isNaN(shares) && shares >= 2) || i.mySubtotal != null;
  });
  const previewChargesCalc = computeTransactionCharges(previewItemsTotal, charges);
  const previewExpectedTotal = roundToCurrency(
    getExpectedItemsTotal(
      previewItemsTotal,
      previewMyPortionTotal,
      previewHasSharedItems,
      previewChargesCalc.net,
    ),
  );
  const previewRemainingAmount = numericAmount - previewExpectedTotal;

  // Type change
  const handleTypeChange = (newType: TransactionType) => {
    setType(newType);

    // Edit mode: don't touch the category when the type changes. Also wait for
    // draft restoration so a dynamic default cannot overwrite a restored value.
    if (isEditing || !categoryRestored) return;

    const matchingCats = categories.filter((c) => c.type === newType);
    const suggestedId =
      mostUsedCategoryByAccount[`${selectedAccountId}_${newType}`];
    const suggestedStillValid =
      suggestedId && matchingCats.some((c) => c.id === suggestedId);

    const defaultCategoryId = suggestedStillValid
      ? suggestedId
      : matchingCats[0]?.id;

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
      // Baris terakhir masih kosong — cukup fokus, jangan tumpuk baris kosong.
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

      // Keep original receipt subtotal when share/portion changes; recompute
      // mySubtotal suggestion from the new share count if not manually set yet.
      if (field === "shareCount") {
        const shares = parseFloat(value);
        const full = getItemTotal(current, currentCurrency);
        if (!isNaN(shares) && shares >= 2 && full > 0) {
          current.mySubtotal = String(getShareAmount(full, shares, currentCurrency));
        } else if (value.trim() === "" || isNaN(shares) || shares < 2) {
          current.mySubtotal = undefined;
        }
      }
      // Editing mySubtotal manually is allowed; clearing resets portion override.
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
          getItemTotal(prospective, currentCurrency),
          currentCurrency,
        );
        if (scaled !== undefined) current.mySubtotal = scaled;
      }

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

  const chargeLabelFor = (kind: TransactionChargeKind, name: string) =>
    kind === "tax"
      ? t.quickAdd.chargeTax
      : kind === "service"
        ? t.quickAdd.chargeService
        : kind === "discount"
          ? t.quickAdd.discount
          : name.trim() || t.quickAdd.chargeOther;

  // Save / Update Transaction
  const handleSave = async (e?: React.FormEvent): Promise<boolean> => {
    if (e) e.preventDefault();

    if (numericAmount <= 0) {
      setError(t.quickAdd.nominal + " > 0");
      return false;
    }

    if (!selectedAccountId || !activeAccount) {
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

    // Client-side Strict Non-Negative Balance Guard. Create checks each
    // payment leg against its account; edit projects the balance after
    // refunding the old legs and applying the new ones. The server
    // re-checks authoritatively either way.
    {
      const legsToCheck = isSplitPayment
        ? paymentSummary.payments
        : [{ accountId: selectedAccountId, amount: numericAmount }];
      const violation = findSplitBalanceViolation({
        type,
        legs: legsToCheck,
        accounts,
        oldLegs: isEditing ? initialPaymentLegs : undefined,
        oldType: initialData?.type,
      });
      if (violation) {
        if (isEditing) {
          const err = `Perubahan gagal: Saldo ${violation.account.name} akan menjadi minus (${maskCurrency(formatCurrency(violation.projectedBalance, violation.account.currency), isPrivate)}).`;
          setError(err);
          toast.error(t.transactions.insufficientBalance, {
            description: err,
          });
        } else {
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
        }
        return false;
      }
    }

    setIsLoading(true);
    setError(null);

    // Build compound description if items or memo exist
    const defaultTypeLabel =
      type === "expense"
        ? t.transactions.expenseCategoryFilter
        : t.transactions.incomeCategoryFilter;
    let finalDesc =
      description.trim() || activeCategory?.name || defaultTypeLabel;

    if (showItemsBreakdown && items.length > 0) {
      const itemsSummary = formatItemsSummary(items, currentCurrency);
      if (itemsSummary) {
        finalDesc += ` [Items: ${itemsSummary}]`;
      }
    }

    if (showItemsBreakdown && charges.length > 0) {
      finalDesc += formatChargesBracket(
        charges,
        previewItemsTotal,
        currentCurrency,
        chargeLabelFor,
      );
    }

    if (showFreeMemo && freeTextMemo.trim()) {
      finalDesc += ` [Memo: ${freeTextMemo.trim()}]`;
    }

    try {
      const finalTags = [...tags];
      if (tagInput.trim()) {
        const clean = tagInput.replace(/^#/, "").toLowerCase().trim();
        if (clean && !finalTags.includes(clean)) {
          finalTags.push(clean);
        }
      }

      const payload = {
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
          showItemsBreakdown && items.length > 0
            ? items.map((it) => ({
                name: it.name,
                quantity: it.quantity || "1",
                price: it.price || "",
                ...(it.subtotal ? { subtotal: it.subtotal } : {}),
                ...(it.shareCount ? { shareCount: it.shareCount } : {}),
                ...(it.mySubtotal ? { mySubtotal: it.mySubtotal } : {}),
              }))
            : undefined,
        // Tanggal kalender polos; server menempelkannya di siang hari
        // zona waktu efektif.
        transactionDate: txDate,
      };

      if (isPinned && !isSplitPayment) {
        await savePinnedTemplate({
          name:
            description.trim() ||
            activeCategory?.name ||
            (type === "expense" ? "Pengeluaran" : "Pemasukan"),
          accountId: selectedAccountId,
          accountName: activeAccount?.name,
          categoryId: selectedCategoryId,
          categoryName: activeCategory?.name,
          categoryIcon: activeCategory?.icon,
          type,
          amount: numericAmount,
          currency: currentCurrency,
          description: finalDesc,
        });
      }

      if (isEditing && initialData) {
        const res = await updateTransaction(initialData.id, payload);
        if (res.error) {
          setError(res.error);
          toast.error(t.transactions.updateFailed, {
            description: res.error,
          });
          return false;
        }
        toast.success(t.transactions.updateSuccess);
        window.dispatchEvent(new CustomEvent("pocky:react", { detail: { mood: "happy" } }));
      } else {
        const res = await createTransaction(payload);
        if (res.error) {
          setError(res.error);
          toast.error(t.transactions.createFailed, {
            description: res.error,
          });
          return false;
        }
        toast.success(t.transactions.createSuccess);
        window.dispatchEvent(new CustomEvent("pocky:react", { detail: { mood: "celebrate" } }));
      }

      // Quick Rule: tawarkan aturan sekali klik setelah transaksi diberi tag.
      const quickRuleValue = finalDesc
        .trim()
        .split(/[\s•]+/)[0]
        ?.replace(/^#/, "");
      if (
        finalTags.length > 0 &&
        quickRuleValue &&
        quickRuleValue.length >= 3 &&
        !/^\d/.test(quickRuleValue)
      ) {
        toast(t.tags.quickRulePrompt.replace("{tag}", finalTags[0]), {
          action: {
            label: t.tags.quickRuleAction,
            onClick: async () => {
              const ruleResult = await createTagRule({
                field: "description",
                operator: "contains",
                value: quickRuleValue,
                tags: finalTags,
                isActive: true,
                priority: 0,
              });
              if ("error" in ruleResult && ruleResult.error) {
                toast.error(ruleResult.error);
              } else {
                toast.success(t.tags.rulesCreated);
              }
            },
          },
        });
      }

      // Saved successfully — drop the draft so it cannot reappear on a later
      // edit (or a new create form) in this browser session.
      clearFormDraft(formKey);

      if (onSuccess) {
        onSuccess();
      } else {
        router.push("/transactions");
      }
      return true;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to save transaction");
      return false;
    } finally {
      setIsLoading(false);
    }
  };

  useUnsavedChanges({ dirty: isDirty, onSave: handleSave });

  return (
    <form onSubmit={handleSave} className="flex flex-col gap-4">
      {error && (
        <div className="p-3 rounded-lg bg-destructive-muted border border-destructive/20 text-xs text-destructive flex items-center justify-between">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-destructive hover:opacity-80"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 1. Transaction Type Toggle */}
      <SegmentedSwitch
        ariaLabel="Transaction type"
        layout="grid"
        paddingPx={4}
        gapPx={8}
        containerClassName="glass-soft rounded-xl"
        buttonClassName="py-2 text-xs"
        options={[
          {
            value: "expense",
            label: (
              <>
                <ArrowDownRight className="w-4 h-4" />
                <span>{t.quickAdd.expense}</span>
              </>
            ),
            ariaLabel: t.quickAdd.expense,
            title: t.quickAdd.expense,
            indicatorStyle: { backgroundColor: "var(--token-destructive)" },
            indicatorClassName: "rounded-lg shadow-xs",
            activeClassName: "text-destructive-foreground",
          },
          {
            value: "income",
            label: (
              <>
                <ArrowUpRight className="w-4 h-4" />
                <span>{t.quickAdd.income}</span>
              </>
            ),
            ariaLabel: t.quickAdd.income,
            title: t.quickAdd.income,
            indicatorStyle: { backgroundColor: "var(--token-success)" },
            indicatorClassName: "rounded-lg shadow-xs",
            activeClassName: "text-success-foreground",
          },
        ]}
        value={type}
        onChange={(value) => handleTypeChange(value as typeof type)}
      />

      {/* 2. Amount Input & Pin Shortcut (Click to Open Numpad) */}
      <div className="relative">
        <NumberInput
          variant="card"
          label={t.quickAdd.nominal}
          value={amountStr}
          onValueChange={(value) => {
            setError(null);
            setAmountStr(value);
          }}
          currency={currentCurrency}
          allowDecimal={getCurrencyMinorUnit(currentCurrency) > 0}
          maxDigits={12}
          open={isNumpadOpen}
          onOpenChange={setIsNumpadOpen}
        />
        <button
          type="button"
          onClick={() => setIsPinned(!isPinned)}
          disabled={isSplitPayment}
          title={
            isSplitPayment
              ? t.quickAdd.splitPaymentUnsupportedPin
              : isPinned
                ? t.common.pinActive
                : t.common.pinInactive
          }
          className={cn(
            "absolute right-2 top-2 z-10 rounded-lg p-1.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed",
            isPinned
              ? "bg-primary/10 text-primary"
              : "text-foreground-secondary hover:text-foreground",
          )}
        >
          <Pin className={cn("h-3.5 w-3.5", isPinned && "fill-current")} />
        </button>
        {/* Scan receipt — beside Calculator in the amount card, like quick-add:
            opens the same full-screen live camera (gallery pick inside it) */}
        <div className="absolute right-[72px] top-2 z-20">
          <button
            type="button"
            disabled={isScanning}
            onClick={openScanCamera}
            title={t.quickAdd.scanReceiptBtn}
            aria-label={t.quickAdd.scanReceiptBtn}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-foreground-secondary transition-colors hover:glass-soft hover:text-foreground disabled:opacity-60"
          >
            {isScanning ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Camera className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>
      {/* The amount is edited through NumberInput's calculator bottom sheet
          above; the rest of the form stays visible while it is open. */}
      {/* 3. Date Picker (Placed above Account & Category) */}
      <DatePicker value={txDate} onChange={setTxDate} />

      {/* 4. Account Selector / split-payment editor */}
      <PaymentSplitsEditor
        accounts={accounts}
        legs={paymentLegs}
        onLegsChange={handlePaymentLegsChange}
        totalAmount={numericAmount}
        currency={currentCurrency}
        type={type}
        onPrimaryAccountChange={handlePrimaryAccountChange}
      />

      {/* 5. Category Selector */}
      <div className="flex flex-col gap-1">
        <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
          {t.quickAdd.category}
        </label>
        <SearchableSelect
          value={selectedCategoryId}
          onValueChange={setSelectedCategoryId}
          options={filteredCategories.map((c) => ({
            value: c.id,
            label: formatCategoryName(c.name, language),
            icon: c.icon || "Tag",
            iconColor:
              type === "expense" ? "text-destructive" : "text-success",
          }))}
          placeholder={t.quickAdd.selectCategory}
          searchPlaceholder={t.transactions.searchCategoryPlaceholder}
          emptyText={t.transactions.noCategoryFound}
          triggerClassName="py-2.5 rounded-xl"
        />
      </div>

      {/* 6. Base Description Input (Full Width) */}
      <div className="flex flex-col gap-2">
        <input
          type="text"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={t.quickAdd.notePlaceholder}
          className="glass-soft w-full px-3.5 py-2.5 rounded-xl text-xs font-medium text-foreground placeholder:text-foreground-secondary focus:outline-none focus:border-primary"
        />

        {/* Hidden File Input for Receipt Photo */}
        <input
          type="file"
          ref={fileInputRef}
          accept="image/*"
          className="hidden"
          onChange={handleReceiptUpload}
        />
        {/* OCR Scanning Status Banner */}
        {isScanning && (
          <div className="p-2.5 rounded-xl bg-info-muted text-info border border-info/20 flex items-center gap-2 animate-pulse">
            <Loader2 className="w-4 h-4 text-info animate-spin shrink-0" />
            <span className="text-xs font-medium text-foreground truncate">
              {t.quickAdd.scanningReceipt}
            </span>
          </div>
        )}

        {/* Action Toolbar Grid (3 Columns: Items, Memo, Tags) — scan lives in amount card */}
        <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
          {/* Breakdown Items Button */}
          <button
            type="button"
            onClick={() => setShowItemsBreakdown(!showItemsBreakdown)}
            className={cn(
              "py-2 px-1.5 rounded-xl border text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer select-none",
              showItemsBreakdown
                ? "gloss-strong border border-primary/20 shadow-xs"
                : "glass-soft text-foreground-secondary hover:text-foreground",
            )}
          >
            <ListPlus className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{t.transactions.itemsLabel}</span>
            {items.length > 0 && (
              <span className="px-1 py-0.2 rounded-full glass-soft text-[9px] font-bold">
                {items.length}
              </span>
            )}
          </button>

          {/* Free Text Memo Button */}
          <button
            type="button"
            onClick={() => setShowFreeMemo(!showFreeMemo)}
            className={cn(
              "py-2 px-1.5 rounded-xl border text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer select-none",
              showFreeMemo
                ? "gloss-strong border border-primary/20 shadow-xs"
                : "glass-soft text-foreground-secondary hover:text-foreground",
            )}
          >
            <AlignLeft className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{t.transactions.memoLabel}</span>
          </button>

          {/* Tags (#tags) Button */}
          <button
            type="button"
            onClick={() => setShowTags(!showTags)}
            className={cn(
              "py-2 px-1.5 rounded-xl border text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer select-none",
              showTags
                ? "gloss-strong border border-primary/20 shadow-xs"
                : "glass-soft text-foreground-secondary hover:text-foreground",
            )}
          >
            <Hash className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Tags</span>
            {tags.length > 0 && (
              <span className="px-1 py-0.2 rounded-full glass-soft text-[9px] font-bold">
                {tags.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* 7. Expandable Sub-items Breakdown Drawer */}
      {showItemsBreakdown && (
        <div className="p-3 rounded-xl glass-soft flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              <span className="truncate">
                {t.quickAdd.itemizedBreakdownTitle}
              </span>
              {isItemsPreview && (
                <Check className="w-3.5 h-3.5 shrink-0 text-success" />
              )}
            </span>
            {isItemsPreview ? (
              <button
                type="button"
                onClick={() => setItemsViewMode("edit")}
                className="glass-soft inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold text-foreground hover:text-primary active:scale-95 transition-all cursor-pointer shrink-0"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t.quickAdd.editItems}</span>
              </button>
            ) : (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleAddItem}
                  className="glass-soft inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold text-foreground hover:text-primary active:scale-95 transition-all cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{t.quickAdd.addItem}</span>
                </button>
                {/* Cek Rincian: ikon saja di header, tidak makan tempat.
                    Hanya ganti tampilan ke preview — bukan menyimpan;
                    penyimpanan tetap lewat footer form. */}
                {items.length > 0 && (
                  <button
                    type="button"
                    disabled={previewItems.length === 0}
                    title={t.quickAdd.checkItems}
                    aria-label={t.quickAdd.checkItems}
                    onClick={() => {
                      setOpenDiscountIndex(null);
                      setItemsViewMode("preview");
                    }}
                    className="glass-soft inline-flex items-center justify-center px-2 py-1 rounded-lg text-foreground hover:text-primary active:scale-95 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
                  >
                    <Eye className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>

          {items.length === 0 ? (
            <div className="text-center py-3 text-xs text-foreground-secondary">
              {t.quickAdd.emptyItems}
            </div>
          ) : isItemsPreview ? (
            <div className="flex flex-col gap-2">
              <div className="flex flex-col gap-1.5 max-h-44 overflow-y-auto pr-0.5">
                {previewItems.map((item, idx) => {
                  const qRaw = parseFloat(item.quantity);
                  const qty = Number.isFinite(qRaw) && qRaw > 0 ? qRaw : 1;
                  const unit = parseFloat(item.price) || 0;
                  const subtotal = getItemTotal(item, currentCurrency);
                  const baseTotal = getItemBaseTotal(item);
                  const discount = baseTotal - subtotal;
                  const hasDiscount = hasItemDiscount(item);
                  const mySubtotal = getItemMyTotal(item, currentCurrency);
                  const shares = parseFloat(item.shareCount ?? "");
                  const isShared =
                    (!isNaN(shares) && shares >= 2) ||
                    (item.mySubtotal != null && mySubtotal !== subtotal);
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setItemsViewMode("edit")}
                      className="glass flex w-full items-center justify-between gap-2 rounded p-2 text-left text-xs transition-all active:scale-[0.99] cursor-pointer"
                    >
                      <div className="flex flex-col min-w-0">
                        <span className="truncate font-medium text-foreground">
                          {item.name}
                        </span>
                        <span className="font-mono text-[11px] text-foreground-secondary">
                          {qty} ×{" "}
                          <MoneyValue amount={unit} currency={currentCurrency} />
                        </span>
                        {hasDiscount && (
                          <span className="mt-0.5 w-fit rounded-md glass-soft px-1.5 py-0.5 text-[10px] font-medium text-foreground-secondary">
                            {t.quickAdd.discount} −
                            <MoneyValue amount={discount} currency={currentCurrency} />
                          </span>
                        )}
                        {isShared && (
                          <span className="text-[10px] text-success">
                            {!isNaN(shares) && shares >= 2 ? (
                              language === "id"
                                ? `Dibagi ${shares} orang`
                                : `Shared by ${shares} people`
                            ) : (
                              <>
                                {t.quickAdd.myPortionTotalLabel}:{" "}
                                <MoneyValue
                                  amount={mySubtotal}
                                  currency={currentCurrency}
                                />
                              </>
                            )}
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-col items-end">
                        {hasDiscount && (
                          <span className="font-mono text-[10px] text-foreground-secondary line-through">
                            <MoneyValue amount={baseTotal} currency={currentCurrency} />
                          </span>
                        )}
                        <span className="font-mono font-semibold text-foreground">
                          <MoneyValue amount={subtotal} currency={currentCurrency} />
                        </span>
                        {isShared && (
                          <span className="font-mono text-[10px] text-success">
                            <MoneyValue amount={mySubtotal} currency={currentCurrency} />
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
              {charges.length > 0 && (
                <TransactionChargesSection
                  charges={charges}
                  itemsNetSubtotal={previewItemsTotal}
                  currency={currentCurrency}
                />
              )}
              <div className="flex flex-col gap-1 border-t border-border pt-2 text-[11px] font-mono">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-foreground-secondary">
                    {t.quickAdd.receiptTotalLabel}
                  </span>
                  <strong className="text-foreground tnum">
                    <MoneyValue amount={previewItemsTotal} currency={currentCurrency} />
                  </strong>
                </div>
                {previewItems.some((i) => {
                  const shares = parseFloat(i.shareCount ?? "");
                  return (!isNaN(shares) && shares >= 2) || i.mySubtotal != null;
                }) && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-foreground-secondary">
                      {t.quickAdd.myPortionTotalLabel}
                    </span>
                    <strong className="text-success tnum">
                      <MoneyValue
                        amount={previewMyPortionTotal}
                        currency={currentCurrency}
                      />
                    </strong>
                  </div>
                )}
                {charges.length > 0 && !previewHasSharedItems && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-foreground-secondary">
                      {t.quickAdd.chargeComputedTotal}
                    </span>
                    <strong className="text-foreground tnum">
                      <MoneyValue amount={previewItemsTotal + previewChargesCalc.net} currency={currentCurrency} />
                    </strong>
                  </div>
                )}
                {previewExpectedTotal === numericAmount && numericAmount > 0 ? (
                  <span className="flex items-center gap-1 text-[10px] font-bold text-success">
                    <Check className="w-3 h-3" />
                    <span>{t.transactions.matchedFull}</span>
                  </span>
                ) : previewRemainingAmount > 0 && numericAmount > 0 ? (
                  <span className="text-[10px] font-bold text-info">
                    {t.quickAdd.unitemizedRemaining}:{" "}
                    <MoneyValue
                      amount={previewRemainingAmount}
                      currency={currentCurrency}
                      showSign
                    />
                  </span>
                ) : previewExpectedTotal > numericAmount && numericAmount > 0 ? (
                  <span className="flex items-center gap-1 text-[10px] font-bold text-destructive">
                    <AlertCircle className="w-3 h-3" />
                    <span>
                      <MoneyValue
                        amount={previewExpectedTotal - numericAmount}
                        currency={currentCurrency}
                        showSign
                      />{" "}
                      ({t.transactions.exceedsLabel})
                    </span>
                  </span>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="flex flex-col max-h-36 overflow-y-auto pr-0.5">
              {items.map((item, idx) => (
                <div
                  key={idx}
                  className="flex flex-col gap-1 py-2 border-b border-border last:border-b-0"
                >
                  {/* Row 1: Name + Total */}
                  <div className="flex items-center justify-between gap-2">
                    <input
                      ref={(el) => {
                        itemNameRefs.current[idx] = el;
                      }}
                      type="text"
                      placeholder={`Item ${idx + 1}`}
                      value={item.name}
                      onChange={(e) =>
                        handleUpdateItem(idx, "name", e.target.value)
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleAddItem();
                        }
                      }}
                      enterKeyHint="next"
                      className="flex-1 min-w-0 bg-transparent text-sm font-medium text-foreground placeholder:text-foreground-secondary focus:outline-none"
                    />
                    <div className="w-28 shrink-0">
                      <NumberInput
                        value={
                          item.subtotal ??
                          String(getItemTotal(item, currentCurrency))
                        }
                        onValueChange={(value) =>
                          handleUpdateItem(idx, "subtotal", value)
                        }
                        allowDecimal={false}
                        maxDigits={12}
                        placeholder="0"
                        currency={currentCurrency}
                        compact
                        showCurrency={false}
                        bare
                        className="w-full"
                      />
                    </div>
                  </div>

                  {/* Row 2: Qty controls + price + trash */}
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                    {/* Minus */}
                    <button
                      type="button"
                      onClick={() => {
                        const base = parseFloat(item.quantity);
                        const cur = Number.isFinite(base) && base > 0 ? base : 1;
                        const next = cur > 1 ? cur - 1 : cur;
                        handleUpdateItem(idx, "quantity", String(Number(next.toFixed(6))));
                      }}
                      className="flex h-6 w-6 items-center justify-center rounded-md border border-border text-foreground-secondary text-sm"
                    >
                      −
                    </button>

                    <input
                      type="number"
                      inputMode="decimal"
                      min={0.001}
                      step="any"
                      value={item.quantity}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v === "") {
                          handleUpdateItem(idx, "quantity", "");
                          return;
                        }
                        const n = parseFloat(v);
                        if (Number.isFinite(n) && n <= 0) return;
                        handleUpdateItem(idx, "quantity", v);
                      }}
                      onBlur={(e) => {
                        const n = parseFloat(e.target.value);
                        if (!Number.isFinite(n) || n <= 0) {
                          handleUpdateItem(idx, "quantity", "1");
                        }
                      }}
                      className="w-10 bg-transparent text-xs text-center text-foreground focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    />

                    {/* Plus */}
                    <button
                      type="button"
                      onClick={() => {
                        const base = parseFloat(item.quantity);
                        const cur = Number.isFinite(base) && base > 0 ? base : 1;
                        handleUpdateItem(idx, "quantity", String(Number((cur + 1).toFixed(6))));
                      }}
                      className="flex h-6 w-6 items-center justify-center rounded-md border border-border text-foreground-secondary text-sm"
                    >
                      +
                    </button>

                    {/* Multiply + unit price */}
                    <span className="text-xs text-foreground-secondary">×</span>
                    <div className="flex-1 min-w-0">
                      <NumberInput
                        value={item.price}
                        onValueChange={(value) =>
                          handleUpdateItem(idx, "price", value)
                        }
                        allowDecimal={false}
                        maxDigits={12}
                        placeholder="0"
                        currency={currentCurrency}
                        compact
                        showCurrency={false}
                        className="w-full bg-transparent text-xs text-foreground-secondary focus:outline-none"
                      />
                    </div>

                    {/* Diskon per item */}
                    <button
                      type="button"
                      onClick={() => handleToggleDiscount(idx)}
                      title={t.quickAdd.discountTitle}
                      aria-label={t.quickAdd.discountTitle}
                      className={cn(
                        "flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-all cursor-pointer active:scale-95",
                        hasItemDiscount(item)
                          ? "gloss-strong"
                          : "glass text-foreground-secondary hover:text-foreground hover:glass-strong",
                      )}
                    >
                      <Percent className="w-3.5 h-3.5" />
                    </button>

                    {/* Trash */}
                    <button
                      type="button"
                      onClick={() => handleRemoveItem(idx)}
                      className="p-1 text-foreground-secondary hover:text-destructive active:scale-90 transition-all cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Panel diskon — compact layout untuk ruang edit yang sempit */}
                  {openDiscountIndex === idx && (
                    <div className="flex flex-col gap-1.5 rounded-lg glass px-2 py-1.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <SegmentedSwitch
                          ariaLabel={t.quickAdd.discountTitle}
                          layout="inline"
                          paddingPx={2}
                          gapPx={0}
                          containerClassName="shrink-0 rounded-md border border-border"
                          indicatorClassName="gloss-strong"
                          buttonClassName="rounded px-2 py-1"
                          options={[
                            { value: "%", label: "%", title: "%" },
                            {
                              value: "amount",
                              label: t.quickAdd.discountNominal,
                              title: t.quickAdd.discountNominal,
                            },
                          ]}
                          value={discountMode}
                          onChange={(value) =>
                            handleDiscountModeChange(value as typeof discountMode)
                          }
                        />

                        <span className="ml-auto flex shrink-0 items-baseline justify-end gap-1 text-[10px] text-foreground-secondary text-right whitespace-nowrap">
                          <span>{t.quickAdd.discountPreview}</span>
                          <span className="font-mono text-[11px] font-bold text-foreground">
                            <MoneyValue
                              amount={getDiscountedTotal(item, discountMode, discountValue)}
                              currency={currentCurrency}
                            />
                          </span>
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          step="any"
                          value={discountValue}
                          onChange={(e) => {
                            const next = e.target.value;
                            setDiscountValue(next);
                            applyDiscountValue(idx, discountMode, next);
                          }}
                          placeholder="0"
                          aria-label={t.quickAdd.discount}
                          className="w-full min-w-0 flex-1 rounded-md border border-border bg-transparent px-2 py-1.5 text-xs text-foreground focus:outline-none focus:border-border-strong [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        />

                        <button
                          type="button"
                          onClick={() => handleClearDiscount(idx)}
                          className="shrink-0 px-2 py-0.5 rounded-md text-[10px] glass text-foreground-secondary hover:text-foreground hover:glass-strong cursor-pointer whitespace-nowrap"
                        >
                          {t.quickAdd.discountClear}
                        </button>
                      </div>

                    </div>
                  )}

                  {/* Row 3: Split/patungan controls (optional) */}
                  <div className="flex flex-col gap-1.5 pt-1 sm:grid sm:grid-cols-[auto_1fr_auto] sm:items-center">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="shrink-0 text-[10px] text-foreground-secondary">
                        {language === "id" ? "Dibagi ke" : "Split with"}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const cur = parseInt(item.shareCount ?? "1", 10) || 1;
                          handleUpdateItem(idx, "shareCount", String(Math.max(1, cur - 1)));
                        }}
                        className="flex h-5 w-5 items-center justify-center rounded border border-border text-foreground-secondary text-xs"
                      >
                        −
                      </button>
                      <span className="w-5 text-center text-xs font-medium text-foreground">
                        {Math.max(1, parseInt(item.shareCount ?? "1", 10) || 1)}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const cur = parseInt(item.shareCount ?? "1", 10) || 1;
                          handleUpdateItem(idx, "shareCount", String(cur + 1));
                        }}
                        className="flex h-5 w-5 items-center justify-center rounded border border-border text-foreground-secondary text-xs"
                      >
                        +
                      </button>
                      <span className="shrink-0 text-[10px] text-foreground-secondary">
                        {language === "id" ? "orang" : "people"}
                      </span>
                    </div>

                    {/* Pemisah di tengah: kolom 1fr mengisi sisa ruang */}
                    <div className="hidden min-w-0 items-center justify-center sm:flex">
                      <span
                        className="h-4 w-px shrink-0 bg-border-strong"
                        aria-hidden="true"
                      />
                    </div>

                    <div className="flex min-w-0 items-center justify-between gap-1.5 sm:justify-end">
                      <span className="shrink-0 text-[10px] text-foreground-secondary">
                        {t.quickAdd.myPortionTotalLabel}:
                      </span>
                      <div className="w-24">
                        <NumberInput
                          value={
                            item.mySubtotal ??
                            String(getItemMyTotal(item, currentCurrency))
                          }
                          onValueChange={(value) =>
                            handleUpdateItem(idx, "mySubtotal", value)
                          }
                          allowDecimal={false}
                          maxDigits={12}
                          placeholder="0"
                          currency={currentCurrency}
                          compact
                          showCurrency={false}
                          bare
                          className="w-full text-right"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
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
          {items.length > 0 && !isItemsPreview && (
            <div className="pt-2 border-t border-border flex flex-col gap-2">
              <div className="flex flex-col gap-1 text-[11px] font-mono">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-foreground-secondary">
                    {t.quickAdd.receiptTotalLabel}
                  </span>
                  <strong className="text-foreground tnum">
                    <MoneyValue amount={itemsTotal} currency={currentCurrency} />
                  </strong>
                </div>
                {chargesCalc.net !== 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-foreground-secondary">
                      {t.quickAdd.chargesTitle}
                    </span>
                    {chargesCalc.net < 0 ? (
                      <strong className="text-destructive tnum">
                        −
                        <MoneyValue amount={Math.abs(chargesCalc.net)} currency={currentCurrency} />
                      </strong>
                    ) : (
                      <strong className="text-foreground tnum">
                        <MoneyValue amount={chargesCalc.net} currency={currentCurrency} showSign />
                      </strong>
                    )}
                  </div>
                )}
                {chargesCalc.net !== 0 && !hasSharedItems && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-foreground-secondary">
                      {t.quickAdd.chargeComputedTotal}
                    </span>
                    <strong className="text-foreground tnum">
                      <MoneyValue amount={itemsTotal + chargesCalc.net} currency={currentCurrency} />
                    </strong>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-foreground-secondary">
                    {t.quickAdd.myPortionTotalLabel}
                  </span>
                  <strong className="text-success tnum">
                    <MoneyValue amount={myPortionTotal} currency={currentCurrency} />
                  </strong>
                </div>

                {isItemsMatching ? (
                  <span className="text-[10px] font-bold text-success flex items-center gap-1">
                    <Check className="w-3 h-3" />
                    <span>{t.transactions.matchedFull}</span>
                  </span>
                ) : hasRemainingUnitemized ? (
                  <span className="text-[10px] font-bold text-info">
                    {t.quickAdd.unitemizedRemaining}:{" "}
                    <MoneyValue amount={remainingAmount} currency={currentCurrency} showSign />
                  </span>
                ) : isItemsExceeding ? (
                  <span className="text-[10px] font-bold text-destructive flex items-center gap-1">
                    <AlertCircle className="w-3 h-3" />
                    <span>
                      <MoneyValue
                        amount={expectedTotal - numericAmount}
                        currency={currentCurrency}
                        showSign
                      />{" "}
                      ({t.transactions.exceedsLabel})
                    </span>
                  </span>
                ) : null}
              </div>

              {/* Sync Button when total does not match */}
              {expectedTotal > 0 && expectedTotal !== numericAmount && (
                <button
                  type="button"
                  onClick={() => {
                    setAmountStr(String(Number(expectedTotal.toFixed(getCurrencyMinorUnit(currentCurrency)))));
                    setError(null);
                  }}
                  className="w-full py-1.5 px-2 rounded-lg glass-soft border border-dashed border-border-strong hover:border-foreground text-[11px] font-medium text-foreground-secondary flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Check className="w-3 h-3 text-success" />
                  <span>
                    {t.quickAdd.syncTotalWithItems}:{" "}
                    <strong>
                      <MoneyValue amount={expectedTotal} currency={currentCurrency} />
                    </strong>
                  </span>
                </button>
              )}
            </div>
          )}

        </div>
      )}

      {/* 8. Expandable Free Text Memo Drawer */}
      {showFreeMemo && (
        <div className="p-3 rounded-xl glass-soft">
          <textarea
            rows={2}
            value={freeTextMemo}
            onChange={(e) => setFreeTextMemo(e.target.value)}
            placeholder={t.quickAdd.memoPlaceholder}
            className="glass-soft w-full p-2 rounded-lg text-xs text-foreground placeholder:text-foreground-secondary focus:outline-none"
          />
        </div>
      )}

      {/* 6.5 Expandable Tags (#tags) Drawer */}
      {showTags && (
        <div className="p-3 rounded-xl glass-soft flex flex-col gap-2 animate-in fade-in duration-150">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.transactions.tagLabel}
          </span>
          <TagInput
            value={tags}
            onChange={setTags}
            suggestions={mergedTagSuggestions}
            inputValue={tagInput}
            onInputChange={setTagInput}
            placeholder={
              tags.length === 0
                ? t.transactions.tagPlaceholder
                : t.common.moreTagsPlaceholder
            }
            suggestionsLabel={t.tags.manageSearch}
            removeLabel={(tag) => t.tags.removeTagAria.replace("{tag}", tag)}
          />
        </div>
      )}

      {error && (
        <p className="text-xs font-semibold text-destructive text-center pt-1">
          {error}
        </p>
      )}

      {/* 9. Action Footer Bar: Save only — Cancel lives in the page
          header above, and Delete lives outside this form entirely. */}
      <div className="mt-auto flex items-center gap-2 pt-2 border-t border-border">
        <button
          type="submit"
          disabled={
            isLoading ||
            numericAmount <= 0 ||
            !selectedAccountId ||
            !activeAccount ||
            !!paymentValidationError ||
            !selectedCategoryId ||
            (showItemsBreakdown &&
              items.length > 0 &&
              expectedTotal > numericAmount &&
              numericAmount > 0)
          }
          className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs font-bold gloss-strong hover:opacity-90 active:scale-95 transition-all shadow-sm cursor-pointer disabled:opacity-40 disabled:pointer-events-none"
        >
          {isLoading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Check className="w-3.5 h-3.5 stroke-3" />
          )}
          <span>{t.common.save}</span>
        </button>
      </div>
      {/* Full-screen receipt scan, same flow as Quick Add:
          live camera -> preview (retake / optional crop / use) -> scanning/error */}
      {isScanFullOpen &&
        createPortal(
          <>
            {scanPhase === null ? (
              <CameraLiveView
                isOpen={isScanFullOpen}
                onClose={closeScan}
                onCapture={handleReceiptFile}
                onPickImage={() => fileInputRef.current?.click()}
                error={cameraError}
                onError={setCameraError}
                onRetry={() => setCameraError(null)}
              />
            ) : scanPhase === "preview" ? (
              <>
                <ReceiptScanOverlay
                  imageUrl={scanPreviewUrl}
                  showStatus={false}
                  onClose={closeScan}
                  closeLabel={t.common.close}
                />
                <button
                  type="button"
                  onClick={openScanCrop}
                  aria-label={t.quickAdd.cropPhoto}
                  title={t.quickAdd.cropPhoto}
                  className="fixed right-4 top-[max(1rem,env(safe-area-inset-top))] z-[90] w-10 h-10 rounded-full bg-camera-scrim/35 backdrop-blur-md border border-camera-ink/40 text-camera-ink flex items-center justify-center active:scale-[0.98] transition-transform"
                >
                  <Crop className="w-5 h-5" />
                </button>
                <div className="fixed inset-x-0 bottom-0 z-[90] px-4 pt-6 pb-[max(1rem,env(safe-area-inset-bottom))] bg-linear-to-t from-camera-scrim/85 via-camera-scrim/50 to-transparent">
                  <p className="text-sm font-semibold text-camera-ink text-center">
                    {t.quickAdd.scanPreviewTitle}
                  </p>
                  <p className="text-[11px] text-camera-ink text-center mt-0.5 mb-3">
                    {t.quickAdd.scanPreviewHint}
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        clearScanPreview();
                        setCameraError(null);
                      }}
                      className="h-12 flex-1 rounded-xl border border-camera-ink/50 text-camera-ink text-xs font-semibold bg-camera-scrim/25 active:scale-[0.98] transition-transform"
                    >
                      {t.quickAdd.retakePhoto}
                    </button>
                    <button
                      type="button"
                      onClick={() => void confirmScanPreview()}
                      className="h-12 flex-2 rounded-xl bg-camera-ink text-camera-void text-sm font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-transform"
                    >
                      <ScanLine className="w-4 h-4" />
                      {t.quickAdd.useThisPhoto}
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <ReceiptScanOverlay
                imageUrl={scanPreviewUrl}
                scanning={scanPhase === "scanning"}
                progress={scanPhase === "scanning" ? ocrProgress : undefined}
                status={
                  scanPhase === "error"
                    ? language === "id"
                      ? "Gagal membaca struk"
                      : "Failed to read receipt"
                    : ocrProgress < 30
                      ? t.quickAdd.scanPreparing
                      : ocrProgress < 72
                        ? t.quickAdd.scanReading
                        : t.quickAdd.scanBuilding
                }
                error={scanPhase === "error" ? scanErrorMsg : null}
                onClose={closeScan}
                onRetry={
                  scanPhase === "error"
                    ? () => {
                        setScanPhase("preview");
                        setScanErrorMsg("");
                        setOcrProgress(0);
                      }
                    : undefined
                }
                retryLabel={language === "id" ? "Coba lagi" : "Retry scan"}
                closeLabel={language === "id" ? "Tutup" : "Close"}
              />
            )}

            {/* Optional crop step on top of the preview (client-side only) */}
            {cropSource && (
              <ReceiptCropSheet
                file={cropSource.file}
                imageUrl={cropSource.url}
                initialBox={cropSource.box}
                onCancel={closeScanCrop}
                onConfirm={applyScanCrop}
              />
            )}
          </>,
          document.body,
        )}
    </form>
  );
}
