"use client";

import { Loader2 } from "lucide-react";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { useLanguage } from "@/lib/i18n/language-context";
import { cn } from "@/lib/utils/cn";

interface QuickAddTextParseSheetProps {
  text: string;
  onTextChange: (value: string) => void;
  isParsing: boolean;
  errorMsg: string;
  onSubmit: () => void;
  onClose: () => void;
}

/**
 * Form parse-to-draft dalam BottomSheet tersendiri (bawah di mobile,
 * dialog di desktop) — bukan inline di form Quick Add dan bukan overlay
 * fullscreen. Isinya textarea multi-baris yang cukup tinggi agar nyaman
 * menulis kalimat transaksi yang agak panjang.
 */
export function QuickAddTextParseSheet({
  text,
  onTextChange,
  isParsing,
  errorMsg,
  onSubmit,
  onClose,
}: QuickAddTextParseSheetProps) {
  const { t } = useLanguage();
  const qa = t.quickAdd;
  const canSubmit = text.trim().length >= 3 && !isParsing;

  return (
    <BottomSheet
      isOpen
      onClose={onClose}
      title={qa.textParseBtn}
      className="!glass-strong"
      wrapperClassName="z-[70]"
    >
      <form
        className="p-4 flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSubmit) onSubmit();
        }}
      >
        <textarea
          autoFocus
          value={text}
          onChange={(e) => onTextChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              if (canSubmit) onSubmit();
            }
          }}
          placeholder={qa.textParsePlaceholder}
          rows={8}
          maxLength={500}
          disabled={isParsing}
          className="w-full min-h-44 px-3 py-2.5 rounded-xl glass text-sm font-medium text-foreground placeholder:text-foreground-secondary focus:outline-none focus:!border-border-strong transition-all resize-none disabled:opacity-60"
        />

        <div className="flex items-center gap-2">
          <p
            className={cn(
              "flex-1 min-w-0 text-[11px] leading-tight",
              errorMsg ? "text-destructive" : "text-foreground-secondary",
            )}
            role={errorMsg ? "alert" : undefined}
          >
            {errorMsg || qa.textParseHint}
          </p>
          <button
            type="submit"
            disabled={!canSubmit}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold celestial-primary-chip transition-all hover:brightness-95 dark:hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shrink-0 flex items-center gap-1.5"
          >
            {isParsing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {qa.textParseSubmit}
          </button>
        </div>
      </form>
    </BottomSheet>
  );
}
