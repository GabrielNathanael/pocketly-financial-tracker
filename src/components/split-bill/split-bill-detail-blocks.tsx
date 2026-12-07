"use client";

import { X } from "lucide-react";
import type { SplitBillImage } from "@/types/split-bill";
import type { LocalParticipant } from "@/components/split-bill/split-bill-detail-helpers";

/** Strip foto struk + tombol hapus (dipakai di Step 1, Step 4 & di tampilan hasil). */
export function ReceiptPhotos({
  language,
  images,
  billId,
  onDelete,
}: {
  language: "id" | "en";
  images: SplitBillImage[];
  billId: string | null;
  onDelete: (img: SplitBillImage) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-semibold text-foreground-secondary">
        {language === "id" ? "Foto struk" : "Receipt photos"} ({images.length}
        /3)
      </span>
      <div className="flex items-center gap-2 overflow-x-auto scrollbar-none [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden pb-1">
        {images.map((img) => (
          <div
            key={img.id}
            className="glass-soft relative w-16 h-16 rounded-lg overflow-hidden shrink-0 group"
          >
            {img.signed_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={img.signed_url}
                alt=""
                className="w-full h-full object-cover cursor-pointer"
                onClick={() => window.open(img.signed_url, "_blank")}
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-[10px] text-foreground-secondary">
                ...
              </div>
            )}
            {/* Hapus foto (patungan tetap ada, hanya gambarnya yang dibuang) */}
            {billId && (
              <button
                type="button"
                onClick={() => onDelete(img)}
                className="absolute top-0 right-0 w-5 h-5 rounded-bl-lg bg-camera-scrim/65 text-camera-ink flex items-center justify-center hover:bg-destructive-muted hover:text-destructive transition-colors"
                title={language === "id" ? "Hapus foto" : "Delete photo"}
                aria-label={language === "id" ? "Hapus foto" : "Delete photo"}
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// Record / sync porsi saya (dipakai di tampilan hasil & Step 4)
export function MyPortionBlock({
  language,
  meParticipant,
}: {
  language: "id" | "en";
  meParticipant: LocalParticipant | undefined;
}) {
  // Belum ada peserta "Saya" -> kasih petunjuk cara menandainya.
  if (!meParticipant) {
    return (
      <p className="text-[10px] text-foreground-secondary">
        {language === "id"
          ? "Tandai salah satu peserta sebagai 'Saya' (tahan avatar / klik 2×) untuk mencatat porsi kamu ke transaksi."
          : "Mark a participant as 'You' (long-press the avatar / double-click) to record your portion as a transaction."}
      </p>
    );
  }

  return null;
}
