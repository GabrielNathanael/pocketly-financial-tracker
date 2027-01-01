"use client";

import { useEffect, useId, useRef } from "react";
import lottie, { type AnimationItem } from "lottie-web";
import { ArrowUpRight, Plus, Tag, Wallet } from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";
import { formatCurrency } from "@/lib/utils/currency";
import { maskCurrency, usePrivacyMode } from "@/lib/storage/privacy-mode";
import type { Account, TransactionType } from "@/types/database";

export interface QuickAddSuccessReceipt {
  amount: number;
  currency: Account["currency"];
  type: TransactionType;
  title: string;
  accountName: string;
  categoryName: string;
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
  const animationHostRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const { t } = useLanguage();
  const isPrivate = usePrivacyMode();

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    const container = animationHostRef.current;
    if (!container) return;

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const animation: AnimationItem = lottie.loadAnimation({
      container,
      path: "/mascot/pocky-transaction-saved.json",
      renderer: "svg",
      loop: false,
      autoplay: !prefersReducedMotion,
    });
    const showFinalFrame = () => {
      animation.goToAndStop(animation.totalFrames - 1, true);
    };

    if (prefersReducedMotion) {
      animation.addEventListener("DOMLoaded", showFinalFrame);
    }

    return () => {
      animation.removeEventListener("DOMLoaded", showFinalFrame);
      animation.destroy();
    };
  }, []);

  const amountColor =
    receipt.type === "expense" ? "text-destructive" : "text-success";

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col items-center gap-4 pb-2 text-center"
    >
      <div
        ref={animationHostRef}
        aria-hidden="true"
        className="h-36 w-36 shrink-0"
      />

      <div className="space-y-1">
        <h2
          ref={headingRef}
          id={headingId}
          role="status"
          aria-live="polite"
          aria-atomic="true"
          tabIndex={-1}
          className="text-lg font-extrabold text-foreground"
        >
          {t.quickAdd.recordSuccess}
        </h2>
        <p className="text-sm text-foreground-secondary">
          {t.quickAdd.successReceiptHint}
        </p>
      </div>

      <div className="w-full rounded-2xl border border-border glass-soft p-4 text-left">
        <p className="truncate text-sm font-bold text-foreground">
          {receipt.title}
        </p>
        <p className={`mt-1 text-2xl font-extrabold tabular-nums ${amountColor}`}>
          {maskCurrency(
            formatCurrency(receipt.amount, receipt.currency),
            isPrivate,
          )}
        </p>

        <div className="mt-3 flex flex-col gap-2 border-t border-border pt-3 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <Tag className="h-3.5 w-3.5 shrink-0 text-foreground-muted" />
            <span className="shrink-0 text-foreground-secondary">
              {t.quickAdd.category}
            </span>
            <span className="truncate font-medium text-foreground">
              {receipt.categoryName}
            </span>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <Wallet className="h-3.5 w-3.5 shrink-0 text-foreground-muted" />
            <span className="shrink-0 text-foreground-secondary">
              {t.quickAdd.account}
            </span>
            <span className="truncate font-medium text-foreground">
              {receipt.accountName}
            </span>
          </div>
        </div>
      </div>

      <div className="grid w-full grid-cols-2 gap-2">
        <button
          type="button"
          onClick={onAddAnother}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-primary px-3 py-2.5 text-xs font-bold text-primary-foreground transition-colors hover:brightness-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary cursor-pointer sm:text-sm"
        >
          <Plus className="h-4 w-4 shrink-0" />
          {t.quickAdd.successReceiptAddAnother}
        </button>
        <button
          type="button"
          onClick={onViewTransactions}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border glass-soft px-3 py-2.5 text-xs font-bold text-foreground transition-colors hover:brightness-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary cursor-pointer sm:text-sm"
        >
          <ArrowUpRight className="h-4 w-4 shrink-0" />
          {t.quickAdd.successReceiptViewTransactions}
        </button>
      </div>
    </section>
  );
}
