"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

export interface ReviewRow {
  label: string;
  value: ReactNode;
  emphasized?: boolean;
}

export function TradeReviewStep({
  rows,
  backLabel,
  confirmLabel,
  busy,
  onBack,
  onConfirm,
  children,
}: {
  rows: ReviewRow[];
  backLabel: string;
  confirmLabel: string;
  busy?: boolean;
  onBack: () => void;
  onConfirm: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="glass animate-in fade-in duration-150 overflow-hidden rounded-2xl">
        <dl className="flex flex-col divide-y divide-secondary px-4 py-1 text-xs">
          {rows.map((row) => (
            <div key={row.label} className="flex items-center justify-between gap-3 py-2">
              <dt className="text-foreground-secondary">{row.label}</dt>
              <dd
                className={
                  row.emphasized
                    ? "text-right font-mono font-black text-foreground"
                    : "text-right font-bold text-foreground"
                }
              >
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      {children}
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          className="min-h-11 flex-1"
          onClick={onBack}
          disabled={busy}
        >
          {backLabel}
        </Button>
        <Button
          type="button"
          className="min-h-11 flex-1"
          onClick={onConfirm}
          disabled={busy}
        >
          {busy ? "..." : confirmLabel}
        </Button>
      </div>
    </div>
  );
}
