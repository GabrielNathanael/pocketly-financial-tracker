"use client";

export type CropPixelRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type LoadedImage = {
  source: CanvasImageSource;
  width: number;
  height: number;
  close?: () => void;
};

/**
 * Load an image honoring EXIF orientation when the browser supports it,
 * so phone photos are not exported sideways.
 */
async function loadImage(source: Blob): Promise<LoadedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(source, {
        imageOrientation: "from-image",
      } as ImageBitmapOptions);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        close: () => bitmap.close(),
      };
    } catch {
      // Fall through to the <img> path.
    }
  }

  const url = URL.createObjectURL(source);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Gagal membaca file gambar"));
      el.src = url;
    });
    return { source: img, width: img.naturalWidth, height: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Cut `pixelCrop` (pixels of the EXIF-oriented image) out of `source`
 * and return it as a new JPEG File. Runs fully client-side on canvas;
 * the longest edge is capped so stored photos stay a sane size.
 */
export async function cropImageToFile(
  source: Blob,
  pixelCrop: CropPixelRect,
  options?: { maxDim?: number; quality?: number },
): Promise<File> {
  const maxDim = options?.maxDim ?? 2400;
  const quality = options?.quality ?? 0.9;

  if (!pixelCrop || pixelCrop.width <= 0 || pixelCrop.height <= 0) {
    throw new Error("Area potongan tidak valid");
  }

  const image = await loadImage(source);
  try {
    const { width: imgW, height: imgH } = image;
    if (!imgW || !imgH) throw new Error("Gagal membaca file gambar");

    const cropX = Math.max(0, Math.min(pixelCrop.x, imgW - 1));
    const cropY = Math.max(0, Math.min(pixelCrop.y, imgH - 1));
    const cropW = Math.min(pixelCrop.width, imgW - cropX);
    const cropH = Math.min(pixelCrop.height, imgH - cropY);
    if (cropW <= 0 || cropH <= 0) {
      throw new Error("Area potongan tidak valid");
    }

    const scale = Math.min(1, maxDim / Math.max(cropW, cropH));
    const outW = Math.max(1, Math.round(cropW * scale));
    const outH = Math.max(1, Math.round(cropH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas tidak tersedia");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(image.source, cropX, cropY, cropW, cropH, 0, 0, outW, outH);

    return await new Promise<File>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            reject(new Error("Gagal memproses gambar"));
            return;
          }
          resolve(
            new File([blob], "receipt-crop.jpg", { type: "image/jpeg" }),
          );
        },
        "image/jpeg",
        quality,
      );
    });
  } finally {
    image.close?.();
  }
}
