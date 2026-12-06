"use client";

import React, { useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { ReceiptScanOverlay } from "@/components/ui/receipt-scan-overlay";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { NumberInput } from "@/components/ui/number-input";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Account, Category, TransactionType } from "@/types/database";
import { formatCurrency, getCurrencyMinorUnit, type ForexRatesMap } from "@/lib/utils/currency";
import { MoneyValue } from "@/components/ui/money-display";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { getLatestForexRatesMeta } from "@/actions/exchange-rate";
import { MoneyWithConversion } from "@/components/ui/money-display";
import { normalizeCurrencyCodeStrict } from "@/lib/constants/currencies";
import {
  getItemBaseTotal as getSharedItemBaseTotal,
  getItemMyTotal,
  getItemTotal as getSharedItemTotal,
  hasItemDiscount as hasSharedItemDiscount,
  formatItemsSummary,
} from "@/lib/utils/transaction-items";
import { formatCategoryName } from "@/lib/utils/category-i18n";
import { ensureVisibleAboveKeyboard } from "@/lib/utils/ensure-visible";
import { createTransaction, getAllUserTags } from "@/actions/transactions";
import { TagInput } from "@/components/tags/tag-input";
import { CameraLiveView } from "@/components/ui/camera-live-view";
import { useLanguage } from "@/lib/i18n/language-context";
import {
  getPinnedTemplates,
  savePinnedTemplate,
  PinnedTemplate,
} from "@/lib/storage/pinned-templates";
import {
  useDraftState,
  clearFormDraft,
  hasFormDraft,
} from "@/lib/storage/form-draft";

import {
  Check,
  Delete,
  ArrowDownRight,
  ArrowUpRight,
  Pin,
  Star,
  Plus,
  Percent,
  Trash2,
  ListPlus,
  AlignLeft,
  Hash,
  AlertCircle,
  Camera,
  Loader2,
  Calculator,
  ScanLine,
  Eye,
  Pencil,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { toast } from "sonner";
import { scanReceiptGemini } from "@/lib/ocr/receipt-gemini-client";
import { friendlyScanError } from "@/lib/ocr/scan-error";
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
}

interface ItemRow {
  name: string;
  quantity: string;
  price: string;
  /**
   * Printed line total from OCR (already rounded by POS).
   * If present, it wins over quantity * price so weighed items
   * (e.g. 0.414 x 24.900 = 10.308,6 on paper 10.309) match the receipt.
   * Cleared whenever user edits quantity / price.
   */
  subtotal?: string;
  /** Number of people sharing this line item (patungan). */
  shareCount?: string;
  /** User's own portion (manual/rounded override). */
  mySubtotal?: string;
}

interface QuickAddSheetContentProps {
  accounts: Account[];
  categories: Category[];
  onClose: () => void;
  onSuccess?: () => void;
  mostUsedCategoryByAccount?: Record<string, string>;
}

export function QuickAddSheet({
  isOpen,
  onClose,
  accounts,
  categories,
  onSuccess,
  mostUsedCategoryByAccount,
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
}: QuickAddSheetContentProps) {
  const router = useRouter();
  const { language, t } = useLanguage();
  const isPrivate = usePrivacyMode();
  const [rates, setRates] = useState<ForexRatesMap | null>(null);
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
  const [tagSuggestions, setTagSuggestions] = useState<string[]>([]);
  React.useEffect(() => {
    let cancelled = false;
    getAllUserTags().then((tags) => {
      if (!cancelled) setTagSuggestions(tags);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    getLatestForexRatesMeta()
      .then((meta) => {
        if (!cancelled) setRates(meta.rates);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // OCR Scan State
  const [isScanning, setIsScanning] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<number>(0);
  const [scanPhase, setScanPhase] = useState<
    "preview" | "scanning" | "success" | "error" | null
  >(null);
  const [scanErrorMsg, setScanErrorMsg] = useState<string>("");
  const [isScanFullOpen, setIsScanFullOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [scanPreviewUrl, setScanPreviewUrl] = useState<string | null>(null);
  const [highlightScan, setHighlightScan] = useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const scanPreviewUrlRef = React.useRef<string | null>(null);
  const lastScanFileRef = React.useRef<File | null>(null);
  const scanHideTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const clearScanPreview = React.useCallback(() => {
    if (scanHideTimerRef.current) {
      clearTimeout(scanHideTimerRef.current);
      scanHideTimerRef.current = null;
    }
    if (scanPreviewUrlRef.current) {
      URL.revokeObjectURL(scanPreviewUrlRef.current);
      scanPreviewUrlRef.current = null;
    }
    setScanPreviewUrl(null);
    setScanPhase(null);
    setScanErrorMsg("");
  }, []);

  React.useEffect(() => {
    return () => {
      if (scanHideTimerRef.current) clearTimeout(scanHideTimerRef.current);
      if (scanPreviewUrlRef.current) {
        URL.revokeObjectURL(scanPreviewUrlRef.current);
      }
    };
  }, []);

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pinnedTemplates] = useState<PinnedTemplate[]>(getPinnedTemplates);

  // Receipt OCR File Handler
  // Step 1: keep the photo & show a preview first, so the user can retake
  // before we spend a scan request.
  const prepareScanPreview = (file: File) => {
    if (!file) return;

    lastScanFileRef.current = file;
    if (scanHideTimerRef.current) {
      clearTimeout(scanHideTimerRef.current);
      scanHideTimerRef.current = null;
    }
    if (scanPreviewUrlRef.current) {
      URL.revokeObjectURL(scanPreviewUrlRef.current);
      scanPreviewUrlRef.current = null;
    }
    const previewUrl = URL.createObjectURL(file);
    scanPreviewUrlRef.current = previewUrl;
    setScanPreviewUrl(previewUrl);
    setScanErrorMsg("");
    setOcrProgress(0);
    setScanPhase("preview");
  };

  // Step 2: scan the confirmed photo.
  const runReceiptScan = async () => {
    const file = lastScanFileRef.current;
    if (!file) return;

    setScanPhase("scanning");
    setIsScanning(true);
    setOcrProgress(6);

    // Progress naik cepat di awal (biar terasa responsif), lalu mendekati 90%
    // secara asymptotic sambil menunggu AI sungguhan. Hasil baru masuk => 100%.
    const progressTimer = setInterval(() => {
      setOcrProgress((prev) => Math.min(90, prev + (90 - prev) * 0.14));
    }, 260);

    try {
      const parsed = await scanReceiptGemini(file, currentCurrency);
      clearInterval(progressTimer);
      setOcrProgress(100);

      const detectedCurrency = normalizeCurrencyCodeStrict(parsed.currency);
      const scanAccount =
        accounts.find((a) => a.id === selectedAccountId) || accounts[0];
      const scanAccountCurrency = normalizeCurrencyCodeStrict(
        scanAccount?.currency,
      );
      if (
        detectedCurrency &&
        scanAccountCurrency &&
        detectedCurrency !== scanAccountCurrency
      ) {
        const compatibleAccounts = accounts.filter(
          (a) => normalizeCurrencyCodeStrict(a.currency) === detectedCurrency,
        );
        if (compatibleAccounts.length > 0) {
          const targetAccount =
            compatibleAccounts.find((a) => a.is_default) ||
            compatibleAccounts[0];
          setSelectedAccountId(targetAccount.id);
          const defaultCategoryId = resolveDefaultCategory(
            targetAccount.id,
            type,
          );
          if (defaultCategoryId) {
            setSelectedCategoryId(defaultCategoryId);
          }
        } else {
          toast.warning(
            language === "id"
              ? `Mata uang struk terdeteksi ${detectedCurrency}, tetapi tidak ada akun dengan mata uang tersebut.`
              : `Receipt currency detected as ${detectedCurrency}, but no account with that currency was found.`,
          );
        }
      }

      const filledSomething =
        parsed.amount > 0 ||
        !!parsed.description ||
        !!parsed.date ||
        (parsed.items && parsed.items.length > 0);

      if (parsed.amount > 0) {
        setAmountStr(String(parsed.amount));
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

      if (filledSomething) {
        setHighlightScan(true);
        setTimeout(() => setHighlightScan(false), 2200);
      }

      setScanPhase("success");
      toast.success(t.quickAdd.scanSuccess);
      // Auto-close scan view and return to form (no separate success screen)
      setIsScanFullOpen(false);
      clearScanPreview();
    } catch (err: unknown) {
      clearInterval(progressTimer);
      console.error(
        "[quick-add] OCR Error:",
        String((err as Error)?.message || "").slice(0, 300),
      );
      // Pesan teknis (Gemini/Postgres) diterjemahkan jadi kalimat ramah user.
      setScanPhase("error");
      setScanErrorMsg(friendlyScanError(err, language));
      setOcrProgress(0);
    } finally {
      clearInterval(progressTimer);
      setIsScanning(false);
    }
  };

  const handleReceiptUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (e.target) e.target.value = "";
    if (file) prepareScanPreview(file);
  };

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

  const filteredCategories = categories.filter((c) => c.type === type);

  // Line total for one row: prefer the printed subtotal copied from the
  // receipt (already rounded by POS), otherwise fall back to qty * price
  // rounded to the currency's decimals.
  const getItemTotal = (item: ItemRow): number =>
    getSharedItemTotal(item, currentCurrency);

  const getCurrencyFactor = () => 10 ** getCurrencyMinorUnit(currentCurrency);

  const roundToCurrency = (value: number) => {
    const factor = getCurrencyFactor();
    return Math.round(value * factor) / factor;
  };

  // Basis diskon selalu harga asli (qty × price), bukan `subtotal` OCR,
  // karena subtotal adalah hasil akhir yang sudah dipotong / dibulatkan.
  // Shared rounded-base helper (lib/utils/transaction-items) — same rule as
  // the edit form and detail view.
  const getItemBaseTotal = (item: ItemRow): number =>
    getSharedItemBaseTotal(item, currentCurrency);

  const hasItemDiscount = (item: ItemRow): boolean =>
    hasSharedItemDiscount(item, currentCurrency);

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
  const previewItemsTotal = previewItems.reduce(
    (sum, item) => sum + getItemTotal(item),
    0,
  );
  const previewMyPortionTotal = previewItems.reduce(
    (sum, item) => sum + getItemMyTotal(item, currentCurrency),
    0,
  );
  const previewRemainingAmount = numericAmount - previewMyPortionTotal;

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
    const usesMinorUnits =
      currentCurrency === "USD" || currentCurrency === "SGD";
    if (usesMinorUnits && /^\d+$/.test(val)) {
      const digits =
        `${amountStr.replace(/\D/g, "")}${val}`.replace(/^0+/, "") || "0";
      const nextAmount =
        digits.length <= 2
          ? `0.${digits.padStart(2, "0")}`
          : `${digits.slice(0, -2)}.${digits.slice(-2)}`;
      triggerHaptic();
      setAmountStr(nextAmount);
      return;
    }

    if (amountStr === "0") {
      if (val === "000") return;
      triggerHaptic();
      setAmountStr(val);
    } else {
      if (amountStr.length >= 12) {
        triggerAmountLimitFeedback();
        return;
      }
      triggerHaptic();
      setAmountStr((prev) => prev + val);
    }
  };

  const handleKeypadBackspace = () => {
    setError(null);
    triggerHaptic();
    if (currentCurrency === "USD" || currentCurrency === "SGD") {
      const digits = amountStr.replace(/\D/g, "").slice(0, -1) || "0";
      setAmountStr(
        digits.length <= 2
          ? `0.${digits.padStart(2, "0")}`
          : `${digits.slice(0, -2)}.${digits.slice(-2)}`,
      );
      return;
    }
    if (amountStr.length <= 1) {
      setAmountStr("0");
    } else {
      setAmountStr((prev) => prev.slice(0, -1));
    }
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
          const factor = 10 ** getCurrencyMinorUnit(currentCurrency);
          current.mySubtotal = String(Math.ceil((full / shares) * factor) / factor);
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
      {pinnedTemplates.length > 0 && !isNumpadOpen && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 pt-0.5 no-scrollbar scroll-smooth">
          <Star className="w-3.5 h-3.5 text-foreground-secondary shrink-0" />
          {pinnedTemplates.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => handleApplyTemplate(tpl)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold glass hover:glass-strong text-foreground shrink-0 cursor-pointer active:scale-95 transition-all"
            >
              <span className="whitespace-nowrap font-medium">{tpl.name}</span>
              <MoneyWithConversion
                amount={tpl.amount}
                currency={tpl.currency}
                rates={rates}
                approxMode="inline"
                amountClassName="font-mono font-bold text-[11px] tnum opacity-90"
                approxClassName="text-[10px] opacity-80"
              />
            </button>
          ))}
        </div>
      )}

      {/* 1. Header: Segmented Type Switcher (compacts while numpad is open) */}
      <div
        className={cn(
          "grid grid-cols-2 p-0.5 glass rounded-lg transition-all",
          isNumpadOpen && "scale-[0.97] opacity-90",
        )}
      >
        <button
          type="button"
          onClick={() => handleTypeChange("expense")}
          className={cn(
            "flex items-center justify-center gap-1.5 text-xs font-bold rounded-md transition-all cursor-pointer",
            isNumpadOpen ? "py-1" : "py-1.5",
            type === "expense"
              ? "bg-destructive text-destructive-foreground shadow-2xs"
              : "text-foreground-secondary hover:text-foreground",
          )}
        >
          <ArrowDownRight className="w-3.5 h-3.5" />
          <span>{t.quickAdd.expense}</span>
        </button>

        <button
          type="button"
          onClick={() => handleTypeChange("income")}
          className={cn(
            "flex items-center justify-center gap-1.5 text-xs font-bold rounded-md transition-all cursor-pointer",
            isNumpadOpen ? "py-1" : "py-1.5",
            type === "income"
              ? "bg-success text-success-foreground shadow-2xs"
              : "text-foreground-secondary hover:text-foreground",
          )}
        >
          <ArrowUpRight className="w-3.5 h-3.5" />
          <span>{t.quickAdd.income}</span>
        </button>
      </div>

      {/* 2. Interactive Amount Card (Click to Open Numpad) */}
      <div className="relative">
        <div
          className={cn(
            "relative rounded-xl glass overflow-hidden transition-all group hover:glass-strong",
            isAmountShaking
              ? "!border-destructive/30 ring-2 ring-destructive/20 animate-[shake_0.3s_ease-in-out]"
              : highlightScan
                ? "!border-info/30 ring-2 ring-info/30"
                : isNumpadOpen
                  ? "!border-border-strong ring-2 ring-ring/10"
                  : "",
          )}
        >
          <div
            onClick={() => setIsNumpadOpen(!isNumpadOpen)}
            className={cn(
              "w-full flex flex-col text-left cursor-pointer transition-all",
              isNumpadOpen ? "p-4 gap-1.5" : "p-3 gap-1",
            )}
          >
            <div className="flex items-center justify-between pr-8">
              <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                {t.quickAdd.nominal}
              </span>

              <Calculator
                className={cn(
                  "w-4 h-4 transition-colors",
                  isNumpadOpen
                    ? "text-foreground"
                    : "text-foreground-secondary group-hover:text-info",
                )}
              />
            </div>

            {isNumpadOpen && (
              <div
                className="overflow-x-auto whitespace-nowrap text-right text-xs font-mono font-semibold tracking-wide text-foreground-secondary no-scrollbar"
                aria-label={`Input nominal: ${amountStr}`}
              >
                {amountStr}
              </div>
            )}

            <div
              className={cn(
                "flex items-baseline gap-2",
                isNumpadOpen ? "pt-1" : "pt-0.5",
              )}
            >
              <span
                className={cn(
                  "font-bold text-foreground",
                  isNumpadOpen ? "text-2xl" : "text-xl",
                )}
              >
                {currentCurrency}
              </span>
              <span
                className={cn(
                  "flex-1 min-w-0 font-mono font-bold tracking-tight truncate",
                  isNumpadOpen
                    ? "text-4xl sm:text-5xl"
                    : "text-2xl sm:text-3xl",
                  numericAmount > 0
                    ? "text-foreground"
                    : "text-foreground-secondary",
                )}
              >
                <MoneyValue amount={numericAmount} currency={currentCurrency} className="text-inherit" />
              </span>
            </div>
          </div>

          {/* Pin Toggle Button */}
          <div className="absolute right-2 top-2 z-10">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsPinned(!isPinned);
              }}
              title={isPinned ? t.common.pinActive : t.common.pinInactive}
              className={cn(
                "p-1.5 rounded-lg transition-colors cursor-pointer",
                isPinned
                  ? "bg-primary/10 text-primary"
                  : "text-foreground-secondary hover:text-foreground",
              )}
            >
              <Pin className={cn("w-3.5 h-3.5", isPinned && "fill-current")} />
            </button>
          </div>
        </div>
        {/* Scan receipt — beside Calculator, OUTSIDE the overflow-hidden card
          so the button isn't clipped at the card edge (like edit form).
          Opens the full-screen camera view directly. */}
        <div className="absolute right-18 top-2 z-20">
          <button
            type="button"
            disabled={isScanning}
            onClick={(e) => {
              e.stopPropagation();
              setCameraError(null);
              clearScanPreview();
              setIsScanFullOpen(true);
            }}
            title={t.quickAdd.scanReceiptBtn}
            aria-label={t.quickAdd.scanReceiptBtn}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-foreground-secondary transition-colors hover:glass-soft hover:text-foreground disabled:opacity-60"
          >
            {isScanning ? (
              <Loader2 className="h-4 w-4 animate-spin text-info" />
            ) : (
              <Camera className="h-4 w-4 text-info" />
            )}
          </button>
        </div>
      </div>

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
        <div
          className={cn(
            "col-start-1 row-start-1 flex flex-col gap-2 transition-opacity duration-150",
            isNumpadOpen ? "opacity-100" : "opacity-0 pointer-events-none",
          )}
          aria-hidden={!isNumpadOpen}
        >
          <div className="grid grid-cols-4 gap-2">
            {["1", "2", "3"].map((n) => (
              <button
                key={n}
                type="button"
                tabIndex={isNumpadOpen ? 0 : -1}
                onClick={() => handleKeypadPress(n)}
                className="h-full min-h-16 sm:min-h-19 rounded-xl glass-soft font-mono font-bold text-2xl sm:text-3xl text-foreground hover:glass active:scale-95 transition-all cursor-pointer select-none flex items-center justify-center"
              >
                {n}
              </button>
            ))}
            <button
              type="button"
              tabIndex={isNumpadOpen ? 0 : -1}
              onClick={handleKeypadBackspace}
              className="h-full min-h-16 sm:min-h-19 rounded-xl glass-soft flex items-center justify-center text-foreground-secondary hover:text-foreground hover:glass active:scale-95 transition-all cursor-pointer select-none"
            >
              <Delete className="w-6 h-6" />
            </button>

            {["4", "5", "6"].map((n) => (
              <button
                key={n}
                type="button"
                tabIndex={isNumpadOpen ? 0 : -1}
                onClick={() => handleKeypadPress(n)}
                className="h-full min-h-16 sm:min-h-19 rounded-xl glass-soft font-mono font-bold text-2xl sm:text-3xl text-foreground hover:glass active:scale-95 transition-all cursor-pointer select-none flex items-center justify-center"
              >
                {n}
              </button>
            ))}
            <button
              type="button"
              tabIndex={isNumpadOpen ? 0 : -1}
              onClick={() => handleKeypadPress("000")}
              className="h-full min-h-16 sm:min-h-19 rounded-xl glass-soft font-mono font-bold text-base sm:text-lg text-foreground hover:glass active:scale-95 transition-all cursor-pointer select-none flex items-center justify-center"
            >
              .000
            </button>

            {["7", "8", "9"].map((n) => (
              <button
                key={n}
                type="button"
                tabIndex={isNumpadOpen ? 0 : -1}
                onClick={() => handleKeypadPress(n)}
                className="h-full min-h-16 sm:min-h-19 rounded-xl glass-soft font-mono font-bold text-2xl sm:text-3xl text-foreground hover:glass active:scale-95 transition-all cursor-pointer select-none flex items-center justify-center"
              >
                {n}
              </button>
            ))}
            <button
              type="button"
              tabIndex={isNumpadOpen ? 0 : -1}
              onClick={() => {
                triggerHaptic();
                setAmountStr("0");
              }}
              className="h-full min-h-16 sm:min-h-19 rounded-xl bg-destructive-muted text-destructive font-mono font-bold text-lg sm:text-xl hover:opacity-90 border border-destructive/20 active:scale-95 transition-all cursor-pointer select-none flex items-center justify-center"
            >
              C
            </button>

            <button
              type="button"
              tabIndex={isNumpadOpen ? 0 : -1}
              onClick={() => handleKeypadPress("00")}
              className="h-full min-h-16 sm:min-h-19 rounded-xl glass-soft font-mono font-bold text-lg sm:text-xl text-foreground hover:glass active:scale-95 transition-all cursor-pointer select-none flex items-center justify-center"
            >
              00
            </button>
            <button
              type="button"
              tabIndex={isNumpadOpen ? 0 : -1}
              onClick={() => handleKeypadPress("0")}
              className="h-full min-h-16 sm:min-h-19 rounded-xl glass-soft font-mono font-bold text-2xl sm:text-3xl text-foreground hover:glass active:scale-95 transition-all cursor-pointer select-none flex items-center justify-center"
            >
              0
            </button>
          </div>

          {/* Confirm button: its own full-width row (not squeezed into the grid) */}
          <button
            type="button"
            tabIndex={isNumpadOpen ? 0 : -1}
            onClick={() => {
              triggerHaptic();
              setIsNumpadOpen(false);
            }}
            className="w-full min-h-14 rounded-xl gloss-strong font-bold text-sm sm:text-base flex items-center justify-center gap-1.5 hover:brightness-105 active:scale-95 shadow-md transition-all cursor-pointer select-none"
          >
            <Check className="w-5 h-5 stroke-3" />
            <span>{t.quickAdd.done}</span>
          </button>
        </div>

        {/* Form View (visible when numpad is closed) */}
        <div
          className={cn(
            "col-start-1 row-start-1 flex flex-col gap-3 transition-opacity duration-150",
            isNumpadOpen ? "hidden" : "opacity-100",
          )}
          aria-hidden={isNumpadOpen}
        >
          {/* 3. Date Picker (Placed above Account & Category) */}
          <DatePicker value={txDate} onChange={setTxDate} />

          {/* 4. Account Selector */}
          <div className="flex flex-col gap-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.quickAdd.account}
            </label>
            <SearchableSelect
              value={selectedAccountId}
              onValueChange={(val) => {
                setSelectedAccountId(val);
                const defaultCategoryId = resolveDefaultCategory(val, type);
                if (defaultCategoryId) {
                  setSelectedCategoryId(defaultCategoryId);
                }
              }}
              options={accounts.map((a) => ({
                value: a.id,
                label: a.name,
                icon: a.icon || "Wallet",
                badge: `(${a.currency})`,
              }))}
              placeholder={t.quickAdd.selectAccount}
              searchPlaceholder={t.quickAdd.searchAccount}
              emptyText={t.quickAdd.noAccountFound}
              triggerClassName="py-2.5 rounded-xl"
            />
          </div>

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
              searchPlaceholder={t.quickAdd.searchCategory}
              emptyText={t.quickAdd.noCategoryFound}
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
              className={cn(
                "w-full px-3 py-2 rounded-xl glass text-xs font-medium text-foreground placeholder:text-foreground-secondary focus:outline-none focus:!border-border-strong transition-all",
                highlightScan
                  ? "!border-info/30 ring-2 ring-info/30"
                  : "",
              )}
            />

            {/* Hidden File Input for Receipt Photo */}
            <input
              type="file"
              ref={fileInputRef}
              accept="image/*"
              className="hidden"
              onChange={handleReceiptUpload}
            />

            {/* Action Toolbar Grid (3 Columns: Items, Memo, Tags) */}
            <div className="grid grid-cols-3 gap-1.5">
              {/* Breakdown Items Button */}
              <button
                type="button"
                onClick={() => setShowItemsBreakdown(!showItemsBreakdown)}
                className={cn(
                  "py-1.5 px-1 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer select-none",
                  showItemsBreakdown
                    ? "gloss-strong shadow-xs"
                    : "glass text-foreground-secondary hover:text-foreground hover:glass-strong",
                )}
              >
                <ListPlus className="w-3 h-3 shrink-0" />
                <span className="truncate">{t.quickAdd.items}</span>
                {items.length > 0 && (
                  <span className="px-1 py-0.2 rounded-full bg-primary-foreground/20 text-[9px] font-bold">
                    {items.length}
                  </span>
                )}
              </button>

              {/* Free Text Memo Button */}
              <button
                type="button"
                onClick={() => setShowFreeMemo(!showFreeMemo)}
                className={cn(
                  "py-1.5 px-1 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer select-none",
                  showFreeMemo
                    ? "gloss-strong shadow-xs"
                    : "glass text-foreground-secondary hover:text-foreground hover:glass-strong",
                )}
              >
                <AlignLeft className="w-3 h-3 shrink-0" />
                <span className="truncate">{t.quickAdd.memo}</span>
              </button>

              {/* Tags (#tags) Button */}
              <button
                type="button"
                onClick={() => setShowTags(!showTags)}
                className={cn(
                  "py-1.5 px-1 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer select-none",
                  showTags
                    ? "gloss-strong shadow-xs"
                    : "glass text-foreground-secondary hover:text-foreground hover:glass-strong",
                )}
              >
                <Hash className="w-3 h-3 shrink-0" />
                <span className="truncate">Tags</span>
                {tags.length > 0 && (
                  <span className="px-1 py-0.2 rounded-full bg-primary-foreground/20 text-[9px] font-bold">
                    {tags.length}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* 7. Expandable Sub-items Breakdown Drawer */}
          {showItemsBreakdown && (
            <div className="p-3 rounded-xl glass flex flex-col gap-2">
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
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg glass text-[11px] font-bold text-foreground hover:glass-strong active:scale-95 transition-all cursor-pointer shrink-0"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{t.quickAdd.editItems}</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleAddItem}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg glass text-[11px] font-bold text-foreground hover:glass-strong active:scale-95 transition-all cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">{t.quickAdd.addItem}</span>
                    </button>
                    {/* Cek Rincian: ikon saja di header, tidak makan tempat.
                        Hanya ganti tampilan ke preview — bukan menyimpan;
                        penyimpanan tetap lewat footer. */}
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
                        className="inline-flex items-center justify-center px-2 py-1 rounded-lg glass text-foreground hover:glass-strong active:scale-95 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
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
                      const subtotal = getItemTotal(item);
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
                          className="glass-soft flex w-full items-center justify-between gap-2 rounded p-2 text-left text-xs transition-all active:scale-[0.99] cursor-pointer"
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
                              <span className="mt-0.5 w-fit rounded-md glass px-1.5 py-0.5 text-[10px] font-medium text-foreground-secondary">
                                {t.quickAdd.discount} −
                                <MoneyValue
                                  amount={discount}
                                  currency={currentCurrency}
                                />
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
                                <MoneyValue
                                  amount={baseTotal}
                                  currency={currentCurrency}
                                />
                              </span>
                            )}
                            <span className="font-mono font-semibold text-foreground">
                              <MoneyValue amount={subtotal} currency={currentCurrency} />
                            </span>
                            {isShared && (
                              <span className="font-mono text-[10px] text-success">
                                <MoneyValue
                                  amount={mySubtotal}
                                  currency={currentCurrency}
                                />
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex flex-col gap-1 border-t border-border pt-2 text-[11px] font-mono">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-foreground-secondary">
                        {t.quickAdd.receiptTotalLabel}
                      </span>
                      <MoneyValue
                        amount={previewItemsTotal}
                        currency={currentCurrency}
                        className="font-bold text-foreground"
                      />
                    </div>
                    {previewItems.some((i) => {
                      const shares = parseFloat(i.shareCount ?? "");
                      return (!isNaN(shares) && shares >= 2) || i.mySubtotal != null;
                    }) && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-foreground-secondary">
                          {t.quickAdd.myPortionTotalLabel}
                        </span>
                        <MoneyValue
                          amount={previewMyPortionTotal}
                          currency={currentCurrency}
                          className="font-bold text-success"
                        />
                      </div>
                    )}
                    {previewMyPortionTotal === numericAmount && numericAmount > 0 ? (
                      <span className="flex items-center gap-1 text-[10px] font-bold text-success">
                        <Check className="w-3 h-3" />
                        <span>{t.transactions.matchedFull}</span>
                      </span>
                    ) : previewRemainingAmount > 0 && numericAmount > 0 ? (
                      <span className="text-[10px] font-bold text-info">
                        {t.quickAdd.unitemizedRemaining}: +
                        <MoneyValue
                          amount={previewRemainingAmount}
                          currency={currentCurrency}
                          className="text-inherit"
                        />
                      </span>
                    ) : previewMyPortionTotal > numericAmount && numericAmount > 0 ? (
                      <span className="flex items-center gap-1 text-[10px] font-bold text-destructive">
                        <AlertCircle className="w-3 h-3" />
                        <span>
                          +
                          <MoneyValue
                            amount={previewMyPortionTotal - numericAmount}
                            currency={currentCurrency}
                            className="text-inherit"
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
                            value={item.subtotal ?? String(getItemTotal(item))}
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
                      <div className="flex items-center gap-2">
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

                      {/* Panel diskon — hasilnya ditulis ke `subtotal` */}
                      {openDiscountIndex === idx && (
                        <div className="flex flex-col gap-1.5 rounded-lg glass px-2 py-1.5">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <div className="flex shrink-0 rounded-md border border-border p-0.5">
                              <button
                                type="button"
                                onClick={() => handleDiscountModeChange("%")}
                                className={cn(
                                  "px-2 py-1 rounded text-[11px] font-bold transition-all cursor-pointer",
                                  discountMode === "%"
                                    ? "gloss-strong"
                                    : "text-foreground-secondary",
                                )}
                              >
                                %
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDiscountModeChange("amount")}
                                className={cn(
                                  "px-2 py-1 rounded text-[11px] font-bold transition-all cursor-pointer",
                                  discountMode === "amount"
                                    ? "gloss-strong"
                                    : "text-foreground-secondary",
                                )}
                              >
                                {t.quickAdd.discountNominal}
                              </button>
                            </div>

                            <span className="ml-auto flex shrink-0 items-baseline justify-end gap-1 text-[10px] text-foreground-secondary text-right whitespace-nowrap">
                              <span>{t.quickAdd.discountPreview}</span>
                              <MoneyValue
                                amount={getDiscountedTotal(item, discountMode, discountValue)}
                                currency={currentCurrency}
                                className="text-[11px] font-bold text-foreground"
                              />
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
                      <div className="grid grid-cols-[auto_1fr_auto] items-center gap-1.5 pt-1">
                        <div className="flex min-w-0 items-center gap-1.5">
                        <span className="text-[10px] text-foreground-secondary shrink-0">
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
                        <span className="text-[10px] text-foreground-secondary shrink-0">
                          {language === "id" ? "orang" : "people"}
                        </span>
                        </div>

                        {/* Pemisah di tengah: kolom 1fr mengisi sisa ruang */}
                        <div className="flex min-w-0 items-center justify-center">
                          <span
                            className="h-4 w-px shrink-0 bg-border-strong"
                            aria-hidden="true"
                          />
                        </div>

                        <div className="flex min-w-0 items-center justify-end gap-1.5">
                          <span className="text-[10px] text-foreground-secondary shrink-0">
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

              {/* Smart Allocation Summary Bar — mode edit saja;
                  mode preview punya ringkasan sendiri di atas. */}
              {items.length > 0 && !isItemsPreview && (
                <div className="pt-2 border-t border-border flex flex-col gap-2">
                  <div className="flex flex-col gap-1 text-[11px] font-mono">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-foreground-secondary">
                        {t.quickAdd.receiptTotalLabel}
                      </span>
                      <MoneyValue amount={itemsTotal} currency={currentCurrency} className="font-bold text-foreground" />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-foreground-secondary">
                        {t.quickAdd.myPortionTotalLabel}
                      </span>
                      <MoneyValue amount={myPortionTotal} currency={currentCurrency} className="font-bold text-success" />
                    </div>

                    {isItemsMatching ? (
                      <span className="text-[10px] font-bold text-success flex items-center gap-1">
                        <Check className="w-3 h-3" />
                        <span>{t.transactions.matchedFull}</span>
                      </span>
                    ) : hasRemainingUnitemized ? (
                      <span className="text-[10px] font-bold text-info">
                        {t.quickAdd.unitemizedRemaining}: +
                        <MoneyValue amount={remainingAmount} currency={currentCurrency} className="text-inherit" />
                      </span>
                    ) : isItemsExceeding ? (
                      <span className="text-[10px] font-bold text-destructive flex items-center gap-1">
                        <AlertCircle className="w-3 h-3" />
                        <span>
                          +
                          <MoneyValue amount={myPortionTotal - numericAmount} currency={currentCurrency} className="text-inherit" />{" "}
                          ({t.transactions.exceedsLabel})
                        </span>
                      </span>
                    ) : null}
                  </div>

                  {/* Sync Button when total does not match */}
                  {myPortionTotal > 0 && myPortionTotal !== numericAmount && (
                    <button
                      type="button"
                      onClick={() => {
                        setAmountStr(String(Number(myPortionTotal.toFixed(getCurrencyMinorUnit(currentCurrency)))));
                        setError(null);
                      }}
                      className="w-full py-1.5 px-2 rounded-lg glass border-dashed border-border-strong hover:glass-strong text-[11px] font-medium text-foreground-secondary flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Check className="w-3 h-3 text-success" />
                      <span>
                        {t.quickAdd.syncTotalWithItems}:{" "}
                        <MoneyValue amount={myPortionTotal} currency={currentCurrency} className="font-bold text-inherit" />
                      </span>
                    </button>
                  )}
                </div>
              )}

            </div>
          )}

          {/* 8. Expandable Free Text Memo Drawer */}
          {showFreeMemo && (
            <div className="p-3 rounded-xl glass">
              <textarea
                rows={2}
                value={freeTextMemo}
                onChange={(e) => setFreeTextMemo(e.target.value)}
                placeholder={t.quickAdd.memoPlaceholder}
                className="w-full p-2 rounded-lg glass text-xs text-foreground placeholder:text-foreground-secondary focus:outline-none"
              />
            </div>
          )}

          {/* 6.5 Expandable Tags (#tags) Drawer */}
          {showTags && (
            <div className="p-3 rounded-xl glass flex flex-col gap-2 animate-in fade-in duration-150">
              <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                {t.transactions.tagLabel}
              </span>
              <TagInput
                value={tags}
                onChange={setTags}
                suggestions={tagSuggestions}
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

          {/* Action Footer Bar */}
          <div className="mt-auto flex items-center justify-between gap-2 pt-2 border-t border-border">
            <button
              type="button"
              onClick={onClose}
              disabled={isLoading}
              className="px-4 py-2 rounded-xl text-xs font-bold text-foreground-secondary hover:text-foreground glass hover:glass-strong active:scale-95 transition-all cursor-pointer"
            >
              {t.common.cancel}
            </button>

            <Button
              type="button"
              onClick={handleSave}
              disabled={numericAmount <= 0 || isLoading}
              className="flex-1 py-2.5 h-auto font-bold text-xs rounded-xl active:scale-95 shadow-sm"
            >
              {isLoading ? (
                <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5 mr-1 stroke-3" />
              )}
              <span>{t.quickAdd.recordBtn}</span>
            </Button>
          </div>
        </div>
      </div>

      {/* Full-screen receipt scan (camera + scanning/error).
          Portaled to <body> so it escapes the BottomSheet container
          (the sheet has transform/will-change-transform, which would
          otherwise make `fixed inset-0` resolve against the sheet box
          and render the scan as a small modal card). */}
      {isScanFullOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <>
            {scanPhase === null ? (
              <CameraLiveView
                isOpen={isScanFullOpen}
                onClose={() => {
                  setIsScanFullOpen(false);
                  clearScanPreview();
                }}
                onCapture={prepareScanPreview}
                onPickImage={() => fileInputRef.current?.click()}
                error={cameraError}
                onError={setCameraError}
                onRetry={() => setCameraError(null)}
              />
            ) : scanPhase === "preview" ? (
              /* Preview dulu: user bisa ganti foto sebelum struk dipindai */
              <>
                <ReceiptScanOverlay
                  imageUrl={scanPreviewUrl}
                  showStatus={false}
                  onClose={() => {
                    setIsScanFullOpen(false);
                    clearScanPreview();
                  }}
                  closeLabel={t.common.close}
                />
                <div className="absolute inset-x-0 bottom-0 z-90 px-4 pt-6 pb-[max(1rem,env(safe-area-inset-bottom))] bg-linear-to-t from-camera-scrim/85 via-camera-scrim/50 to-transparent">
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
                      onClick={() => void runReceiptScan()}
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
                onClose={() => {
                  setIsScanFullOpen(false);
                  clearScanPreview();
                }}
                onRetry={
                  scanPhase === "error"
                    ? () => {
                        // Back to the preview so the photo can be re-checked/confirmed
                        setScanPhase("preview");
                        setScanErrorMsg("");
                      }
                    : undefined
                }
                retryLabel={language === "id" ? "Coba lagi" : "Retry scan"}
                closeLabel={language === "id" ? "Tutup" : "Close"}
              />
            )}
          </>,
          document.body,
        )}
    </div>
  );
}
