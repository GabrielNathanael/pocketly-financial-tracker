"use client";

import { useEffect, useId, useRef, useState } from "react";
import lottie, { type AnimationItem } from "lottie-web";
import { ArrowUpRight, Plus } from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";
import { formatCurrency } from "@/lib/utils/currency";
import { maskCurrency, usePrivacyMode } from "@/lib/storage/privacy-mode";
import type { Account } from "@/types/database";
import successCheckAnimation from "@/lib/pocky/success-check.json";

export const QUICK_ADD_SUCCESS_ANIMATION =
  "/mascot/pocky-transaction-saved.json";

export interface QuickAddSuccessReceipt {
  transactionId: string;
  amount: number;
  currency: Account["currency"];
  title: string;
}

interface QuickAddSuccessViewProps {
  receipt: QuickAddSuccessReceipt;
  onAddAnother: () => void;
  onViewTransactions: () => void;
}

export function QuickAddSuccessView({
  receipt,
  onAddAnother,
  onViewTransactions,
}: QuickAddSuccessViewProps) {
  const pockyAnimationHostRef = useRef<HTMLDivElement>(null);
  const checkAnimationHostRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const { t } = useLanguage();
  const isPrivate = usePrivacyMode();
  const [isPockyAnimationReady, setIsPockyAnimationReady] = useState(false);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    const container = pockyAnimationHostRef.current;
    if (!container) return;

    const animation: AnimationItem = lottie.loadAnimation({
      container,
      path: QUICK_ADD_SUCCESS_ANIMATION,
      renderer: "svg",
      loop: false,
      autoplay: false,
    });
    const startPocky = () => {
      setIsPockyAnimationReady(true);
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        animation.goToAndStop(animation.totalFrames - 1, true);
      } else {
        animation.play();
      }
    };
    animation.addEventListener("DOMLoaded", startPocky);

    return () => {
      animation.removeEventListener("DOMLoaded", startPocky);
      animation.destroy();
    };
  }, []);

  useEffect(() => {
    const container = checkAnimationHostRef.current;
    if (!isPockyAnimationReady || !container) return;

    const animation: AnimationItem = lottie.loadAnimation({
      container,
      animationData: successCheckAnimation,
      renderer: "svg",
      loop: false,
      autoplay: false,
    });
    const startCheck = () => {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        animation.goToAndStop(animation.totalFrames - 1, true);
      } else {
        animation.play();
      }
    };
    animation.addEventListener("DOMLoaded", startCheck);

    return () => {
      animation.removeEventListener("DOMLoaded", startCheck);
      animation.destroy();
    };
  }, [isPockyAnimationReady]);

  return (
    <section
      aria-labelledby={headingId}
      className="flex min-h-0 flex-1 flex-col items-center px-5 text-center"
    >
      <div className="flex flex-1 flex-col items-center justify-center gap-5 py-4">
        <div className="relative h-60 w-60 shrink-0 sm:h-64 sm:w-64">
          <div
            ref={pockyAnimationHostRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
          />
          <div
            ref={checkAnimationHostRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
          />
        </div>

        <div className="flex w-full max-w-xs flex-col items-center gap-2">
          <h2
            ref={headingRef}
            id={headingId}
            role="status"
            aria-live="polite"
            aria-atomic="true"
            tabIndex={-1}
            className="text-xl font-semibold text-foreground"
          >
            {t.quickAdd.recordSuccess}
          </h2>
          <p className="max-w-full text-sm text-foreground-secondary">
            {receipt.title}
          </p>
          <div className="mt-3 w-full border-y border-dashed border-border/70 py-4">
            <p className="text-4xl font-semibold tabular-nums text-foreground sm:text-5xl">
              {maskCurrency(
                formatCurrency(receipt.amount, receipt.currency),
                isPrivate,
              )}
            </p>
          </div>
        </div>
      </div>

      <div className="mx-auto mt-auto flex w-full max-w-sm flex-col gap-2 pb-2">
        <button
          type="button"
          onClick={onAddAnother}
          className="inline-flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-foreground px-4 py-3 text-sm font-semibold text-canvas transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
        >
          <Plus className="h-4 w-4 shrink-0" />
          {t.quickAdd.successReceiptAddAnother}
        </button>
        <button
          type="button"
          onClick={onViewTransactions}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium text-foreground-secondary transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground cursor-pointer"
        >
          <ArrowUpRight className="h-4 w-4 shrink-0" />
          {t.quickAdd.successReceiptViewTransactions}
        </button>
      </div>
    </section>
  );
}
