"use client";

import React, { useState } from "react";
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
import { createTagRule } from "@/actions/tag-rules";
import { HASHTAG_REGEX, normalizeTag } from "@/lib/tags/tag-utils";
import { DatePicker } from "@/components/ui/date-picker";
import { NumberInput } from "@/components/ui/number-input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { useLanguage } from "@/lib/i18n/language-context";
import { formatCurrency, getCurrencyMinorUnit } from "@/lib/utils/currency";
import { usePrivacyMode, maskCurrency } from "@/lib/storage/privacy-mode";
import { MoneyValue } from "@/components/ui/money-display";
import { findBracketTag } from "@/lib/utils/bracket-tags";
import { normalizeCurrencyCodeStrict } from "@/lib/constants/currencies";
import {
  formatItemsSummary,
  getItemBaseTotal as getSharedItemBaseTotal,
  getItemMyTotal,
  getItemTotal,
  hasItemDiscount as hasSharedItemDiscount,
  parseItemsSummary,
  normalizeStoredItems,
} from "@/lib/utils/transaction-items";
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
  Loader2,
  Eye,
  Pencil,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { toast } from "sonner";
import { savePinnedTemplate } from "@/lib/storage/pinned-templates";
import { CameraCaptureModal } from "@/components/ui/camera-capture-modal";
import { isMobileDevice } from "@/lib/utils/device";
import { scanReceiptGemini } from "@/lib/ocr/receipt-gemini-client";
import { friendlyScanError } from "@/lib/ocr/scan-error";
import {
  useDraftState,
  clearFormDraft,
} from "@/lib/storage/form-draft";

import { localDateToISO, getLocalDateString } from "@/lib/utils/date";

interface ItemRow {
  name: string;
  quantity: string;
  price: string;
  subtotal?: string;
  shareCount?: string;
  mySubtotal?: string;
}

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
}

function parseTransactionDescription(
  rawDesc?: string | null,
  rawTags?: string[],
) {
  if (!rawDesc && (!rawTags || rawTags.length === 0)) {
    return { baseDescription: "", items: [], memo: "", tags: [] };
  }

  let text = rawDesc || "";
  const items: ItemRow[] = [];
  let memo = "";
  const tagsSet = new Set<string>();
  (rawTags || []).forEach((tag) => {
    const clean = normalizeTag(tag);
    if (clean) tagsSet.add(clean);
  });

  // Extract [Items: ...] — balanced parser handles nested split metadata
  // like `[÷3, mine Rp 8.334]`, plus qty suffix and legacy item formats.
  const itemsTag = findBracketTag(text, "Items");
  if (itemsTag) {
    items.push(...parseItemsSummary(itemsTag.inner));
    text = (text.slice(0, itemsTag.start) + text.slice(itemsTag.end)).trim();
  }

  // Extract [Memo: ...] (balanced, like the items tag)
  const memoTag = findBracketTag(text, "Memo");
  if (memoTag) {
    memo = memoTag.inner.trim();
    text = (text.slice(0, memoTag.start) + text.slice(memoTag.end)).trim();
  }

  // Extract inline hashtags #tag (sama dengan regex di server & audit)
  const hashtagPattern = new RegExp(HASHTAG_REGEX.source, "g");
  const inlineTags = text.match(hashtagPattern);
  if (inlineTags) {
    inlineTags.forEach((t) => {
      const clean = normalizeTag(t);
      if (clean) tagsSet.add(clean);
    });
    text = text.replace(hashtagPattern, "").trim();
  }

  return {
    baseDescription: text.replace(/\s+/g, " ").trim(),
    items,
    memo,
    tags: Array.from(tagsSet),
  };
}

export function TransactionForm({
  initialData,
  accounts,
  categories,
  onSuccess,
  mostUsedCategoryByAccount = {},
}: TransactionFormProps) {
  const router = useRouter();
  const { language, t } = useLanguage();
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
      ? getLocalDateString(initialData.transaction_date)
      : getLocalDateString(),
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
  const [showItemsBreakdown, setShowItemsBreakdown] = useDraftState<boolean>(
    formKey,
    "showItemsBreakdown",
    initialItems.length > 0,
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

  // OCR Scan State
  const [isScanning, setIsScanning] = useState(false);
  const [showScanMenu, setShowScanMenu] = useState(false);
  const [showCameraModal, setShowCameraModal] = useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const cameraInputRef = React.useRef<HTMLInputElement>(null);

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Receipt OCR File Handler
  const handleReceiptFile = async (file: File) => {
    if (!file) return;

    setIsScanning(true);

    try {
      const parsed = await scanReceiptGemini(file, currentCurrency);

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

      toast.success(t.quickAdd.scanSuccess);
    } catch (err: unknown) {
      console.error("OCR Error:", err);
      toast.error(friendlyScanError(err, language));
    } finally {
      setIsScanning(false);
    }
  };

  const handleReceiptUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (e.target) e.target.value = "";
    if (file) await handleReceiptFile(file);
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
  const previewRemainingAmount = numericAmount - previewMyPortionTotal;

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
          const factor = 10 ** getCurrencyMinorUnit(currentCurrency);
          current.mySubtotal = String(Math.ceil((full / shares) * factor) / factor);
        } else if (value.trim() === "" || isNaN(shares) || shares < 2) {
          current.mySubtotal = undefined;
        }
      }
      // Editing mySubtotal manually is allowed; clearing resets portion override.
      if (field === "mySubtotal" && value.trim() === "") {
        current.mySubtotal = undefined;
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
      const updated = [...prev];
      updated[index] = { ...current, subtotal: nextSubtotal };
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

  // Save / Update Transaction
  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();

    if (numericAmount <= 0) {
      setError(t.quickAdd.nominal + " > 0");
      return;
    }

    if (!selectedAccountId || !activeAccount) {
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

    // Client-side Strict Non-Negative Balance Guard for Expense
    if (!isEditing && type === "expense" && activeAccount) {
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
        // Saat edit, pertahankan jam asli transaksi. Kalau tidak, jam di-reset
        // ke "sekarang" setiap kali user menyimpan perubahan (lihat txDate yang
        // hanya menyimpan tanggal, tanpa jam).
        transactionDate: localDateToISO(
          txDate,
          isEditing ? initialData?.transaction_date : undefined,
        ),
      };

      if (isPinned) {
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
          return;
        }
        toast.success(t.transactions.updateSuccess);
      } else {
        const res = await createTransaction(payload);
        if (res.error) {
          setError(res.error);
          toast.error(t.transactions.createFailed, {
            description: res.error,
          });
          return;
        }
        toast.success(t.transactions.createSuccess);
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
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to save transaction");
    } finally {
      setIsLoading(false);
    }
  };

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
      <div className="glass-soft grid grid-cols-2 gap-2 p-1 rounded-xl">
        <button
          type="button"
          onClick={() => handleTypeChange("expense")}
          className={cn(
            "flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer",
            type === "expense"
              ? "bg-destructive text-destructive-foreground shadow-xs"
              : "text-foreground-secondary hover:text-foreground",
          )}
        >
          <ArrowDownRight className="w-4 h-4" />
          <span>{t.quickAdd.expense}</span>
        </button>

        <button
          type="button"
          onClick={() => handleTypeChange("income")}
          className={cn(
            "flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer",
            type === "income"
              ? "bg-success text-success-foreground shadow-xs"
              : "text-foreground-secondary hover:text-foreground",
          )}
        >
          <ArrowUpRight className="w-4 h-4" />
          <span>{t.quickAdd.income}</span>
        </button>
      </div>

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
          title={isPinned ? t.common.pinActive : t.common.pinInactive}
          className={cn(
            "absolute right-2 top-2 z-10 rounded-lg p-1.5 transition-colors",
            isPinned
              ? "bg-primary/10 text-primary"
              : "text-foreground-secondary hover:text-foreground",
          )}
        >
          <Pin className={cn("h-3.5 w-3.5", isPinned && "fill-current")} />
        </button>
        {/* Scan receipt — beside Calculator in the amount card, like quick-add */}
        <div className="absolute right-[72px] top-2 z-20">
          <button
            type="button"
            disabled={isScanning}
            onClick={() => setShowScanMenu((v) => !v)}
            title={t.quickAdd.scanReceiptBtn}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-foreground-secondary transition-colors hover:glass-soft hover:text-foreground disabled:opacity-60"
          >
            {isScanning ? (
              <Loader2 className="h-4 w-4 animate-spin text-info" />
            ) : (
              <Camera className="h-4 w-4 text-info" />
            )}
          </button>
          {showScanMenu && !isScanning && (
            <>
              <div
                className="fixed inset-0 z-10"
                onClick={() => setShowScanMenu(false)}
              />
              <div className="glass absolute right-0 top-full z-20 mt-1 w-44 overflow-hidden rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setShowScanMenu(false);
                    // Mobile: native camera (no permission prompt).
                    // Desktop: webcam modal (capture is ignored there).
                    if (isMobileDevice()) {
                      cameraInputRef.current?.click();
                    } else {
                      setShowCameraModal(true);
                    }
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-semibold text-foreground hover:glass-soft"
                >
                  <Camera className="h-3.5 w-3.5" />
                  {t.transactions.takePhoto}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowScanMenu(false);
                    fileInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-semibold text-foreground hover:glass-soft"
                >
                  <AlignLeft className="h-3.5 w-3.5" />
                  {t.transactions.uploadFromDevice}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
      {/* The amount is edited through NumberInput's calculator bottom sheet
          above; the rest of the form stays visible while it is open. */}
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

            // Edit mode: never auto-suggest category on account change.
            // Wait for draft restoration before applying any dynamic default.
            if (!isEditing && categoryRestored) {
              const matchingCats = categories.filter(
                (c) => c.type === type,
              );
              const suggestedId =
                mostUsedCategoryByAccount[`${val}_${type}`];
              const suggestedStillValid =
                suggestedId &&
                matchingCats.some((c) => c.id === suggestedId);
              const defaultCategoryId = suggestedStillValid
                ? suggestedId
                : matchingCats[0]?.id;

              if (defaultCategoryId) {
                setSelectedCategoryId(defaultCategoryId);
              }
            }
          }}
          options={accounts.map((acc) => ({
            value: acc.id,
            label: acc.name,
            icon: acc.icon || "Wallet",
            badge: `(${acc.currency})`,
          }))}
          placeholder={t.quickAdd.selectAccount}
          searchPlaceholder={t.transactions.searchAccountPlaceholder}
          emptyText={t.transactions.noAccountFound}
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
        <input
          type="file"
          ref={cameraInputRef}
          accept="image/*"
          capture="environment"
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
              "py-2 px-1.5 rounded-xl border text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer select-none",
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
              "py-2 px-1.5 rounded-xl border text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer select-none",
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
              "py-2 px-1.5 rounded-xl border text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer select-none",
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
                {previewMyPortionTotal === numericAmount && numericAmount > 0 ? (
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
                ) : previewMyPortionTotal > numericAmount && numericAmount > 0 ? (
                  <span className="flex items-center gap-1 text-[10px] font-bold text-destructive">
                    <AlertCircle className="w-3 h-3" />
                    <span>
                      <MoneyValue
                        amount={previewMyPortionTotal - numericAmount}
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
                        amount={myPortionTotal - numericAmount}
                        currency={currentCurrency}
                        showSign
                      />{" "}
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
                  className="w-full py-1.5 px-2 rounded-lg glass-soft border border-dashed border-border-strong hover:border-foreground text-[11px] font-medium text-foreground-secondary flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Check className="w-3 h-3 text-success" />
                  <span>
                    {t.quickAdd.syncTotalWithItems}:{" "}
                    <strong>
                      <MoneyValue amount={myPortionTotal} currency={currentCurrency} />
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
            !selectedCategoryId ||
            (showItemsBreakdown &&
              items.length > 0 &&
              myPortionTotal > numericAmount &&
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
      <CameraCaptureModal
        isOpen={showCameraModal}
        onClose={() => setShowCameraModal(false)}
        onCapture={handleReceiptFile}
      />
    </form>
  );
}
