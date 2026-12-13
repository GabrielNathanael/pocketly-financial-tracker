"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent, Dispatch, SetStateAction } from "react";
import { toast } from "sonner";
import { normalizeCurrencyCodeStrict } from "@/lib/constants/currencies";
import type { Language, translations } from "@/lib/i18n/translations";
import { scanReceiptGemini } from "@/lib/ocr/receipt-gemini-client";
import { friendlyScanError } from "@/lib/ocr/scan-error";
import type { Account, TransactionType } from "@/types/database";
import type { TransactionChargeRow } from "@/lib/utils/transaction-charges";
import type { CropBox } from "@/components/ui/receipt-crop-sheet";
import type { ItemRow } from "./quick-add-items-breakdown";
import type { QuickAddScanPhase } from "./quick-add-scan-overlay";

interface UseQuickAddScanParams {
  accounts: Account[];
  selectedAccountId: string;
  currentCurrency: string;
  type: TransactionType;
  language: Language;
  t: (typeof translations)["id"];
  resolveDefaultCategory: (
    accountId: string,
    txType: TransactionType,
  ) => string | undefined;
  setAmountStr: Dispatch<SetStateAction<string>>;
  setDescription: Dispatch<SetStateAction<string>>;
  setTxDate: Dispatch<SetStateAction<string>>;
  setItems: Dispatch<SetStateAction<ItemRow[]>>;
  setCharges: Dispatch<SetStateAction<TransactionChargeRow[]>>;
  setShowItemsBreakdown: Dispatch<SetStateAction<boolean>>;
  setItemsViewMode: Dispatch<SetStateAction<"edit" | "preview">>;
  setSelectedAccountId: Dispatch<SetStateAction<string>>;
  setSelectedCategoryId: Dispatch<SetStateAction<string>>;
}

export function useQuickAddScan({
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
}: UseQuickAddScanParams) {
  // OCR Scan State
  const [isScanning, setIsScanning] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<number>(0);
  const [scanPhase, setScanPhase] = useState<QuickAddScanPhase>(null);
  const [scanErrorMsg, setScanErrorMsg] = useState<string>("");
  const [isScanFullOpen, setIsScanFullOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [scanPreviewUrl, setScanPreviewUrl] = useState<string | null>(null);
  // Optional crop editor. It always opens on the ORIGINAL photo (never on
  // an earlier crop) and restores the last selection, so the user can keep
  // adjusting until they press "use this photo", like a gallery cropper.
  const [cropSource, setCropSource] = useState<{
    file: File;
    url: string;
    box: CropBox | null;
  } | null>(null);
  const [highlightScan, setHighlightScan] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scanPreviewUrlRef = useRef<string | null>(null);
  const lastScanFileRef = useRef<File | null>(null);
  const originalScanFileRef = useRef<File | null>(null);
  const lastCropBoxRef = useRef<CropBox | null>(null);
  const cropSourceUrlRef = useRef<string | null>(null);
  const scanHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const closeScanCrop = useCallback(() => {
    if (cropSourceUrlRef.current) {
      URL.revokeObjectURL(cropSourceUrlRef.current);
      cropSourceUrlRef.current = null;
    }
    setCropSource(null);
  }, []);

  const clearScanPreview = useCallback(() => {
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
    originalScanFileRef.current = null;
    lastCropBoxRef.current = null;
    closeScanCrop();
  }, [closeScanCrop]);

  useEffect(() => {
    return () => {
      if (scanHideTimerRef.current) clearTimeout(scanHideTimerRef.current);
      if (scanPreviewUrlRef.current) {
        URL.revokeObjectURL(scanPreviewUrlRef.current);
      }
      if (cropSourceUrlRef.current) {
        URL.revokeObjectURL(cropSourceUrlRef.current);
      }
    };
  }, []);

  // Show `file` in the preview and make it the photo that will be scanned.
  const showScanPreview = (file: File) => {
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

  // Receipt OCR File Handler
  // Step 1: keep the photo & show a preview first, so the user can retake
  // before we spend a scan request. A new photo also resets the crop.
  const prepareScanPreview = (file: File) => {
    if (!file) return;
    originalScanFileRef.current = file;
    lastCropBoxRef.current = null;
    showScanPreview(file);
  };

  // Optional crop step between preview and scan: cropping is applied to the
  // original photo each time, so re-cropping never compounds quality loss.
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

  const cancelScanCrop = closeScanCrop;

  const applyScanCrop = (cropped: File, box: CropBox) => {
    lastCropBoxRef.current = box;
    closeScanCrop();
    showScanPreview(cropped);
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
        (parsed.items && parsed.items.length > 0) ||
        (parsed.charges && parsed.charges.length > 0);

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
      // Struk baru menggantikan charges lama: kosongkan bila struk ini
      // tidak membawa charges, jangan biarkan sisa scan sebelumnya.
      if (
        (parsed.charges && parsed.charges.length > 0) ||
        (parsed.items && parsed.items.length > 0)
      ) {
        setCharges(parsed.charges ?? []);
        setShowItemsBreakdown(true);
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
    e: ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (e.target) e.target.value = "";
    if (file) prepareScanPreview(file);
  };

  return {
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
  };
}
