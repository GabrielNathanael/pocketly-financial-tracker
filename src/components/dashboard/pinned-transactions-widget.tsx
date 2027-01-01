"use client";

import React, { useState, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  usePinnedTemplates,
  removePinnedTemplate,
  PinnedTemplate,
} from "@/lib/storage/pinned-templates";
import { MoneyValue } from "@/components/ui/money-display";
import { Mascot } from "@/components/ui/mascot";
import { useLanguage } from "@/lib/i18n/language-context";
import { createTransaction } from "@/actions/transactions";
import { toast } from "sonner";
import { Pin, Zap, X, Check, ChevronLeft, ChevronRight } from "lucide-react";
import { DynamicIcon } from "@/components/ui/dynamic-icon";

export function PinnedTransactionsWidget() {
  const router = useRouter();
  const { t } = useLanguage();
  const templates = usePinnedTemplates();
  const [loggingId, setLoggingId] = useState<string | null>(null);
  const [successId, setSuccessId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
  }, []);

  if (templates.length === 0) {
    return null;
  }

  const scrollLeft = () => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollBy({ left: -220, behavior: "smooth" });
    }
  };

  const scrollRight = () => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollBy({ left: 220, behavior: "smooth" });
    }
  };

  const handleInstantLog = async (tpl: PinnedTemplate) => {
    setLoggingId(tpl.id);
    try {
      const result = await createTransaction({
        accountId: tpl.accountId,
        categoryId: tpl.categoryId,
        type: tpl.type,
        amount: tpl.amount,
        currency: tpl.currency,
        description: tpl.description || null,
        transactionDate: new Date().toISOString(), // Always logs for today's current timestamp!
      });
      if ("error" in result && result.error) {
        toast.error("Gagal mencatat transaksi", { description: result.error });
        return;
      }
      setSuccessId(tpl.id);
      window.dispatchEvent(
        new CustomEvent("pocky:react", { detail: { mood: "celebrate" } })
      );
      // Coalesce refreshes: rapid successive taps previously re-ran the
      // full dashboard render (layout + page queries) once per tap.
      // One refresh 1.5s after the last successful tap is enough for the
      // recent list / balances to catch up.
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = setTimeout(() => {
        refreshTimerRef.current = null;
        router.refresh();
      }, 1500);
      setTimeout(() => setSuccessId(null), 2000);
    } finally {
      setLoggingId(null);
    }
  };

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between px-0.5">
        <h2 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
          <Pin className="w-3.5 h-3.5 text-foreground" />
          <span>{t.dashboard.pinnedTitle}</span>
        </h2>

        <div className="flex items-center gap-2">
          {/* Scroll Navigation Arrows: Hidden on mobile (swipe), visible on desktop */}
          <div className="hidden sm:flex items-center gap-1">
            <button
              type="button"
              onClick={scrollLeft}
              className="p-1 rounded-md glass-soft hover:glass text-foreground-secondary hover:text-foreground transition-all cursor-pointer"
              title={t.dashboard.scrollLeft || "Scroll Left"}
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={scrollRight}
              className="p-1 rounded-md glass-soft hover:glass text-foreground-secondary hover:text-foreground transition-all cursor-pointer"
              title={t.dashboard.scrollRight || "Scroll Right"}
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      <div
        ref={scrollContainerRef}
        className="flex items-center gap-2.5 overflow-x-auto pb-2 pt-0.5 no-scrollbar scroll-smooth"
      >
        {templates.map((tpl) => {
          const isLogging = loggingId === tpl.id;
          const isSuccess = successId === tpl.id;

          return (
            <div
              key={tpl.id}
              className="relative min-w-40 sm:min-w-47.5 shrink-0 p-3.5 rounded-xl glass hover:glass-strong transition-all flex flex-col justify-between group"
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setRemovingId(tpl.id);
                  removePinnedTemplate(tpl.id)
                    .catch((error) => {
                      toast.error("Gagal menghapus pin", {
                        description:
                          error instanceof Error ? error.message : "Coba lagi.",
                      });
                    })
                    .finally(() => setRemovingId(null));
                }}
                className="absolute right-1.5 top-1.5 p-2 rounded-full text-foreground-secondary hover:text-destructive active:text-destructive opacity-90 sm:opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer z-20 touch-manipulation"
                title={t.dashboard.deletePinnedTitle || "Remove pin"}
                disabled={removingId === tpl.id}
              >
                <X className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => handleInstantLog(tpl)}
                disabled={isLogging}
                className="flex flex-col text-left w-full cursor-pointer select-none"
              >
                <span className="text-xs font-bold text-foreground truncate pr-4">
                  {tpl.name}
                </span>
                <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
                  <span className="text-[11px] text-foreground-secondary truncate">
                    {tpl.categoryName || t.common.category}
                  </span>
                  <span className="glass-soft flex min-w-0 max-w-full items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold text-foreground-secondary shrink-0">
                    <DynamicIcon name="Wallet" className="h-3 w-3 shrink-0" />
                    <span className="truncate max-w-[7rem]">{tpl.accountName || t.common.account}</span>
                  </span>
                </div>

                <div className="flex items-center justify-between mt-3 pt-2.5 border-t border-border">
                  <div className="flex flex-col min-w-0">
                    <MoneyValue
                      amount={tpl.amount}
                      currency={tpl.currency}
                      truncate
                      className={`text-xs font-bold ${
                        tpl.type === "income"
                          ? "text-success"
                          : "text-destructive"
                      }`}
                    />
                  </div>

                  <div className="w-5 h-5 rounded glass-soft flex items-center justify-center text-foreground shrink-0 ml-1">
                    {isSuccess ? (
                      <Check className="w-3 h-3 text-success" />
                    ) : isLogging ? (
                      <span className="w-2.5 h-2.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <Zap className="w-3 h-3" />
                    )}
                  </div>
                </div>
              </button>

              {isSuccess && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-1.5 right-1.5 z-10"
                >
                  <Mascot mood="celebrate" interactive={false} showTip={false} className="w-10 h-10" />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
