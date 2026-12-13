"use client";

import { createPortal } from "react-dom";
import { Crop, ScanLine } from "lucide-react";
import { ReceiptScanOverlay } from "@/components/ui/receipt-scan-overlay";
import {
  ReceiptCropSheet,
  type CropBox,
} from "@/components/ui/receipt-crop-sheet";
import { CameraLiveView } from "@/components/ui/camera-live-view";
import { useLanguage } from "@/lib/i18n/language-context";

export type QuickAddScanPhase =
  | "preview"
  | "scanning"
  | "success"
  | "error"
  | null;

interface QuickAddScanPortalProps {
  isScanFullOpen: boolean;
  scanPhase: QuickAddScanPhase;
  scanPreviewUrl: string | null;
  ocrProgress: number;
  scanErrorMsg: string;
  cameraError: string | null;
  onCloseScan: () => void;
  onCapture: (file: File) => void;
  onPickImage: () => void;
  onCameraError: (error: string | null) => void;
  onRetryCamera: () => void;
  onRetakePhoto: () => void;
  onConfirmScan: () => void;
  onRetryScan: () => void;
  cropSource: {
    file: File;
    url: string;
    box: CropBox | null;
  } | null;
  onCropPhoto: () => void;
  onCropCancel: () => void;
  onCropConfirm: (file: File, box: CropBox) => void;
}

export function QuickAddScanPortal({
  isScanFullOpen,
  scanPhase,
  scanPreviewUrl,
  ocrProgress,
  scanErrorMsg,
  cameraError,
  onCloseScan,
  onCapture,
  onPickImage,
  onCameraError,
  onRetryCamera,
  onRetakePhoto,
  onConfirmScan,
  onRetryScan,
  cropSource,
  onCropPhoto,
  onCropCancel,
  onCropConfirm,
}: QuickAddScanPortalProps) {
  const { language, t } = useLanguage();

  if (!isScanFullOpen || typeof document === "undefined") {
    return null;
  }

  // Full-screen receipt scan (camera + scanning/error).
  // Portaled to <body> so it escapes the BottomSheet container
  // (the sheet has transform/will-change-transform, which would
  // otherwise make `fixed inset-0` resolve against the sheet box
  // and render the scan as a small modal card).
  return createPortal(
    <>
      {scanPhase === null ? (
        <CameraLiveView
          isOpen={isScanFullOpen}
          onClose={onCloseScan}
          onCapture={onCapture}
          onPickImage={onPickImage}
          error={cameraError}
          onError={onCameraError}
          onRetry={onRetryCamera}
        />
      ) : scanPhase === "preview" ? (
        /* Preview dulu: user bisa ganti foto sebelum struk dipindai */
        <>
          <ReceiptScanOverlay
            imageUrl={scanPreviewUrl}
            showStatus={false}
            onClose={onCloseScan}
            closeLabel={t.common.close}
          />
          <button
            type="button"
            onClick={onCropPhoto}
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
                onClick={onRetakePhoto}
                className="h-12 flex-1 rounded-xl border border-camera-ink/50 text-camera-ink text-xs font-semibold bg-camera-scrim/25 active:scale-[0.98] transition-transform"
              >
                {t.quickAdd.retakePhoto}
              </button>
              <button
                type="button"
                onClick={onConfirmScan}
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
          onClose={onCloseScan}
          onRetry={
            scanPhase === "error"
              ? onRetryScan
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
          onCancel={onCropCancel}
          onConfirm={onCropConfirm}
        />
      )}
    </>,
    document.body,
  );
}
