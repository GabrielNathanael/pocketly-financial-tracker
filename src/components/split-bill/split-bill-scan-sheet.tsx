"use client";

import type { Dispatch, RefObject, SetStateAction } from "react";
import { Camera, Crop, ImagePlus, ScanLine, X } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { CameraLiveView } from "@/components/ui/camera-live-view";
import { ReceiptScanOverlay } from "@/components/ui/receipt-scan-overlay";
import type { CropBox } from "@/components/ui/receipt-crop-sheet";
import type { scanSplitBillReceipt } from "@/lib/ocr/split-bill-scan-client";

/** Satu foto dalam sesi scan (state tetap di SplitBillDetailClient). */
export type SplitBillScanImageEntry = {
  id: string;
  file: File;
  previewUrl: string;
  status: "ready" | "scanning" | "done" | "error";
  result?: Awaited<ReturnType<typeof scanSplitBillReceipt>>;
  error?: string;
  /** Foto asli sebelum dipotong; crop ulang selalu mulai dari sini. */
  originalFile?: File;
  /** Area potong terakhir, dipulihkan saat cropper dibuka lagi. */
  cropBox?: CropBox | null;
};

export function SplitBillScanSheet({
  scanSheetOpen,
  scanImages,
  scanSelectedId,
  setScanSelectedId,
  cameraActive,
  setCameraActive,
  cameraError,
  setCameraError,
  isScanning,
  scanProgress,
  scanStatusText,
  language,
  previewScrollRef,
  previewScrollSyncRef,
  scanInputRef,
  closeScanSheet,
  handleCameraCapture,
  startCamera,
  addScanFiles,
  removeScanImageEntry,
  requestScanAndMergeImages,
  onCropSelectedImage,
  cropPhotoLabel,
}: {
  scanSheetOpen: boolean;
  scanImages: SplitBillScanImageEntry[];
  scanSelectedId: string | null;
  setScanSelectedId: Dispatch<SetStateAction<string | null>>;
  cameraActive: boolean;
  setCameraActive: Dispatch<SetStateAction<boolean>>;
  cameraError: string | null;
  setCameraError: Dispatch<SetStateAction<string | null>>;
  isScanning: boolean;
  scanProgress: number;
  scanStatusText: string;
  language: "id" | "en";
  previewScrollRef: RefObject<HTMLDivElement | null>;
  previewScrollSyncRef: RefObject<boolean>;
  scanInputRef: RefObject<HTMLInputElement | null>;
  closeScanSheet: () => void;
  handleCameraCapture: (file: File) => void;
  startCamera: () => void;
  addScanFiles: (files: FileList | File[]) => string | null;
  removeScanImageEntry: (id: string) => void;
  requestScanAndMergeImages: () => void;
  onCropSelectedImage: () => void;
  cropPhotoLabel: string;
}) {
  if (!scanSheetOpen) return null;
  const canAddMore = scanImages.length < 3;
  const capturedCount = scanImages.length;
  const totalSlots = 3;

  const onPreviewScroll = () => {
    const el = previewScrollRef.current;
    if (!el || !el.clientWidth) return;
    const idx = Math.round(el.scrollLeft / el.clientWidth);
    const img = scanImages[idx];
    if (img && img.id !== scanSelectedId) {
      previewScrollSyncRef.current = true;
      setScanSelectedId(img.id);
    }
  };

  // Live camera (full screen, iOS-camera style floating controls)
  if (cameraActive) {
    return (
      <CameraLiveView
        isOpen
        onClose={() => {
          if (capturedCount > 0) {
            setCameraActive(false);
            setScanSelectedId((cur) => cur || scanImages[0]?.id || null);
          } else {
            closeScanSheet();
          }
        }}
        onCapture={handleCameraCapture}
        onPickImage={() => scanInputRef.current?.click()}
        error={cameraError}
        onError={setCameraError}
        onRetry={() => startCamera()}
      >
        {/* Captured thumbnails (top-left, under the close button) */}
        {capturedCount > 0 && (
          <div className="absolute left-4 top-[calc(max(1rem,env(safe-area-inset-top))+3.75rem)] flex flex-col gap-1.5">
            {scanImages.map((img) => (
              <button
                key={img.id}
                type="button"
                onClick={() => {
                  setScanSelectedId(img.id);
                  setCameraActive(false);
                }}
                className="relative w-11 h-11 rounded-full overflow-hidden border-2 border-camera-ink/70 bg-camera-scrim/40"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={img.previewUrl}
                  alt=""
                  className="w-full h-full object-cover"
                />
              </button>
            ))}
          </div>
        )}

        {/* Primary action (above the shutter) */}
        {capturedCount > 0 && (
          <div className="absolute left-1/2 -translate-x-1/2 bottom-[calc(max(1.5rem,env(safe-area-inset-bottom))+6.5rem)] w-[min(92%,24rem)]">
            <button
              type="button"
              onClick={requestScanAndMergeImages}
              disabled={isScanning}
              className="w-full h-12 rounded-full bg-camera-ink text-camera-void text-sm font-bold flex items-center justify-center gap-2 shadow-lg active:scale-95 transition-transform disabled:opacity-60"
            >
              <ScanLine className="w-4 h-4" />
              {language === "id"
                ? `Pindai ${capturedCount} foto`
                : `Scan ${capturedCount} photo${capturedCount > 1 ? "s" : ""}`}
            </button>
          </div>
        )}

        {/* hidden input for uploading multiple photos */}
        <input
          ref={scanInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files || []);
            if (e.target) e.target.value = "";
            if (files.length) {
              addScanFiles(files);
              setCameraActive(false);
            }
          }}
        />
      </CameraLiveView>
    );
  }

  // Preview / fallback (camera not running yet)
  return (
    <div className="fixed inset-0 z-70 flex flex-col bg-camera-scrim border-camera-void">
      {/* Top bar */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 pt-[max(0.75rem,env(safe-area-inset-top))] border-b border-camera-ink/10">
        <button
          type="button"
          onClick={closeScanSheet}
          className="w-10 h-10 rounded-full border border-camera-ink/20 flex items-center justify-center text-camera-ink hover:bg-camera-ink/10 hover:text-camera-ink transition-colors"
          aria-label={language === "id" ? "Tutup" : "Close"}
        >
          <X className="w-5 h-5" />
        </button>
        <div className="text-center min-w-0">
          <p className="text-sm font-bold text-camera-ink">
            {language === "id" ? "Foto Struk" : "Receipt Photos"}
          </p>
          <p className="text-[11px] text-camera-ink">
            {capturedCount}/{totalSlots}
          </p>
        </div>
        <div className="w-10" />
      </div>

      {/* Preview (swipeable) */}
      <div className="relative flex-1 min-h-0 bg-camera-scrim">
        {!isScanning && capturedCount > 0 && (
          <button
            type="button"
            onClick={onCropSelectedImage}
            aria-label={cropPhotoLabel}
            title={cropPhotoLabel}
            className="absolute right-3 top-3 z-10 w-10 h-10 rounded-full bg-camera-scrim/35 backdrop-blur-md border border-camera-ink/40 text-camera-ink flex items-center justify-center hover:bg-camera-ink/15 active:scale-[0.98] transition-transform"
          >
            <Crop className="w-5 h-5" />
          </button>
        )}
        {capturedCount > 0 ? (
          isScanning ? (
            /* Scan happens in place: same preview layout, only the scan effect is added */
            <div className="relative w-full h-full">
              <ReceiptScanOverlay
                contained
                backdrop={false}
                padding="p-4"
                imageClassName="rounded-xl"
                showStatus={false}
                imageUrl={
                  (
                    scanImages.find((i) => i.status === "scanning") ||
                    scanImages.find((i) => i.id === scanSelectedId) ||
                    scanImages[0]
                  )?.previewUrl
                }
                scanning
              />
            </div>
          ) : (
            <div
              ref={previewScrollRef}
              onScroll={onPreviewScroll}
              className="flex h-full w-full overflow-x-auto snap-x snap-mandatory scrollbar-none [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
            >
              {scanImages.map((img) => (
                <div
                  key={img.id}
                  className="relative w-full h-full shrink-0 snap-center flex items-center justify-center p-4"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={img.previewUrl}
                    alt=""
                    className="max-h-full max-w-full object-contain rounded-xl"
                  />
                  {img.status === "error" && (
                    <div className="absolute top-6 right-6 bg-destructive text-destructive-foreground text-[10px] font-bold px-2 py-1 rounded-full">
                      !
                    </div>
                  )}
                </div>
              ))}
            </div>
          )
        ) : (
          <div className="h-full flex items-center justify-center p-4">
            <div className="w-full h-full max-h-[70vh] rounded-2xl border border-dashed border-camera-ink/20 bg-camera-ink/5 flex flex-col items-center justify-center gap-3 px-6 text-center">
              <div className="w-16 h-16 rounded-full border-2 border-camera-ink/15 flex items-center justify-center">
                <Camera className="w-7 h-7 text-camera-ink" />
              </div>
              <p className="text-sm font-semibold text-camera-ink">
                {language === "id"
                  ? "Ambil atau upload foto struk"
                  : "Take or upload receipt photos"}
              </p>
              <p className="text-xs text-camera-ink">
                {cameraError ||
                  (language === "id"
                    ? "Bisa foto berkali-kali & upload beberapa gambar (maks 3), lalu pindai."
                    : "Take multiple photos or upload images (max 3), then scan.")}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Thumbnails */}
      {capturedCount > 0 && (
        <div className="px-3 pb-2">
          <div className="flex items-center gap-2 overflow-x-auto scrollbar-none [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
            {scanImages.map((img) => (
              <div
                key={img.id}
                className={cn(
                  "relative w-14 h-14 rounded-lg overflow-hidden border-2 shrink-0",
                  scanSelectedId === img.id
                    ? "border-camera-ink"
                    : "border-camera-ink/20",
                )}
              >
                <button
                  type="button"
                  onClick={() => {
                    setScanSelectedId(img.id);
                    const i = scanImages.findIndex((x) => x.id === img.id);
                    const el = previewScrollRef.current;
                    if (i >= 0 && el) {
                      previewScrollSyncRef.current = true;
                      el.scrollTo({
                        left: i * el.clientWidth,
                        behavior: "smooth",
                      });
                    }
                  }}
                  className="w-full h-full"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={img.previewUrl}
                    alt=""
                    className="w-full h-full object-cover"
                  />
                </button>
                {img.status === "scanning" && (
                  <div className="absolute inset-0 bg-camera-scrim/40 flex items-center justify-center">
                    <span className="w-4 h-4 border-2 border-camera-ink/80 border-t-transparent rounded-full animate-spin" />
                  </div>
                )}
                {!isScanning && (
                  <button
                    type="button"
                    onClick={() => removeScanImageEntry(img.id)}
                    className="absolute top-0 right-0 bg-camera-scrim/70 text-camera-ink rounded-bl-md p-0.5 hover:bg-destructive-muted hover:text-destructive transition-colors"
                    aria-label={
                      language === "id" ? "Hapus foto" : "Remove photo"
                    }
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Bottom controls */}
      <div className="px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-camera-ink/10 flex flex-col gap-2">
        {isScanning && (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2 text-xs text-camera-ink">
              <span className="truncate">
                {scanStatusText ||
                  (language === "id" ? "Memindai..." : "Scanning...")}
              </span>
              <span className="font-mono shrink-0">
                {Math.round(scanProgress)}%
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-camera-ink/15 overflow-hidden">
              <div
                className="h-full bg-camera-ink transition-all duration-300"
                style={{ width: `${Math.max(5, Math.round(scanProgress))}%` }}
              />
            </div>
          </div>
        )}
        {!isScanning && scanImages.some((x) => x.status === "error") && (
          <p className="text-[11px] text-warning">
            {language === "id"
              ? "Ada foto gagal dipindai. Hapus lalu pindai ulang."
              : "Some photos failed. Remove and scan again."}
          </p>
        )}

        <div className="flex items-center gap-2">
          {!isScanning && (
            <>
              <button
                type="button"
                onClick={() => startCamera()}
                className="h-11 w-11 shrink-0 rounded-xl border border-camera-ink/20 bg-camera-ink/10 text-camera-ink flex items-center justify-center hover:bg-camera-ink/15 transition-colors"
                aria-label={language === "id" ? "Buka kamera" : "Open camera"}
                title={language === "id" ? "Buka kamera" : "Open camera"}
              >
                <Camera className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => scanInputRef.current?.click()}
                disabled={!canAddMore}
                className="relative h-11 w-11 shrink-0 rounded-xl border border-camera-ink/20 bg-camera-ink/10 text-camera-ink flex items-center justify-center hover:bg-camera-ink/15 transition-colors disabled:opacity-40"
                aria-label={
                  language === "id" ? "Upload foto" : "Upload photos"
                }
                title={language === "id" ? "Upload foto" : "Upload photos"}
              >
                <ImagePlus className="w-5 h-5" />
                {capturedCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-4.5 h-4.5 px-1 rounded-full bg-camera-ink text-camera-void text-[10px] font-bold flex items-center justify-center">
                    {capturedCount}
                  </span>
                )}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={requestScanAndMergeImages}
            disabled={isScanning || capturedCount === 0}
            className="h-11 flex-1 rounded-xl bg-camera-ink text-camera-void text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-40 transition-opacity"
          >
            <ScanLine className="w-4 h-4" />
            {capturedCount > 0
              ? language === "id"
                ? `Pindai ${capturedCount} foto`
                : `Scan ${capturedCount} photo${capturedCount > 1 ? "s" : ""}`
              : language === "id"
                ? "Pindai foto"
                : "Scan photos"}
          </button>
        </div>

        {/* hidden input for uploading multiple photos */}
        <input
          ref={scanInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files || []);
            if (e.target) e.target.value = "";
            if (files.length) {
              addScanFiles(files);
              setCameraActive(false);
            }
          }}
        />
      </div>
    </div>
  );
}
