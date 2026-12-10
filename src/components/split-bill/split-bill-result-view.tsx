"use client";

import type { TouchEvent as ReactTouchEvent } from "react";
import { toast } from "sonner";
import { ArrowUp, Copy, Share2, Users } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { Button } from "@/components/ui/button";
import { DiceAvatar } from "@/components/ui/dice-avatar";
import { Mascot } from "@/components/ui/mascot";
import { formatQty } from "@/components/split-bill/split-bill-detail-helpers";
import type {
  LocalCharge,
  LocalParticipant,
} from "@/components/split-bill/split-bill-detail-helpers";
import type { translations } from "@/lib/i18n/translations";
import type { SplitBillCalculation } from "@/types/split-bill";

export type SplitBillChargeSummaryRow = {
  key: string;
  kind: LocalCharge["kind"];
  label: string;
  rate: number | null;
  amount: number;
};

export function SplitBillResultView({
  showShare,
  enableRecordSwipe,
  bare,
  title,
  billDate,
  currency,
  splitMode,
  t,
  language,
  fmtMoney,
  formatBillDate,
  personLabel,
  calc,
  chargeSummaryRows,
  chargeLabelsByKind,
  participants,
  targetGrand,
  computedVsTargetDiff,
  hasTargetMismatch,
  canMarkBalanced,
  myRecordedTxId,
  openRecord,
  shareSummary,
  copySummary,
  handleResultTouchStart,
  handleResultTouchEnd,
}: {
  showShare?: boolean;
  enableRecordSwipe?: boolean;
  bare?: boolean;
  title: string;
  billDate: string;
  currency: string;
  splitMode: "proportional" | "equal";
  t: typeof translations.id;
  language: "id" | "en";
  fmtMoney: (amount: number, curr: string) => string;
  formatBillDate: (d: string) => string;
  personLabel: (p: { name: string; is_me: boolean }) => string;
  calc: SplitBillCalculation;
  chargeSummaryRows: SplitBillChargeSummaryRow[];
  chargeLabelsByKind: Record<LocalCharge["kind"], string>;
  participants: LocalParticipant[];
  targetGrand: number;
  computedVsTargetDiff: number;
  hasTargetMismatch: boolean;
  canMarkBalanced: boolean;
  myRecordedTxId: string | null;
  openRecord: () => void;
  shareSummary: () => Promise<void>;
  copySummary: () => Promise<void>;
  handleResultTouchStart: (e: ReactTouchEvent | TouchEvent) => void;
  handleResultTouchEnd: (e: ReactTouchEvent | TouchEvent) => void;
}) {
  return (
    <div
      className="flex flex-col gap-4"
      onTouchStart={
        enableRecordSwipe ? handleResultTouchStart : undefined
      }
      onTouchEnd={enableRecordSwipe ? handleResultTouchEnd : undefined}
    >
      <div
        className={cn(
          "flex flex-col gap-4",
          !bare && "glass rounded-2xl border border-border p-4 sm:p-5",
        )}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-lg font-bold text-foreground">
              {title || t.splitBill.title}
            </p>
            <div className="flex items-center gap-2 mt-0.5 flex-wrap">
              <p className="text-xs text-foreground-secondary">
                {formatBillDate(billDate)}
              </p>
              <span className="inline-flex items-center rounded-md border border-border/70 bg-surface-subtle/60 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-foreground-secondary">
                {currency}
              </span>
            </div>
          </div>
          {splitMode === "equal" && (
            <span className="shrink-0 inline-flex items-center gap-1 rounded-full border border-primary/20 bg-primary/10 px-2.5 py-1 text-[10px] font-bold text-primary">
              {t.splitBill.equalSplit}
            </span>
          )}
        </div>
        {/* Angka struk */}
        <div className="flex flex-col gap-1.5">
          <div className="grid grid-cols-[1fr_auto] gap-3 text-sm items-start">
            <span className="text-foreground-secondary min-w-0">
              {t.splitBill.subtotal}
            </span>
            <span className="font-mono font-semibold text-right min-w-0 break-words [overflow-wrap:anywhere]">
              {fmtMoney(calc.items_subtotal, currency)}
            </span>
          </div>
          {chargeSummaryRows.map((c) => (
            <div
              key={c.key}
              className="grid grid-cols-[1fr_auto] gap-3 text-sm items-start"
            >
              <span className="flex items-center gap-2 flex-wrap min-w-0 text-foreground-secondary">
                <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                  {c.label}
                </span>
                {c.rate !== null && (
                  <span className="shrink-0 inline-flex items-center rounded-full border border-primary/20 bg-primary/10 px-2 py-0.5 text-[10px] font-semibold leading-none text-primary">
                    {c.rate}%
                  </span>
                )}
              </span>
              <span
                className={cn(
                  "font-mono font-semibold text-right min-w-0 break-words [overflow-wrap:anywhere]",
                  c.kind === "discount" && "text-destructive",
                )}
              >
                {fmtMoney(c.amount, currency)}
              </span>
            </div>
          ))}
          {hasTargetMismatch && (
            <div className="grid grid-cols-[1fr_auto] gap-3 text-sm items-start">
              <span className="text-foreground-secondary min-w-0">
                {t.splitBill.computedTotal}
              </span>
              <span className="font-mono font-semibold text-warning text-right min-w-0 break-words [overflow-wrap:anywhere]">
                {fmtMoney(calc.computed_grand_total, currency)}
              </span>
            </div>
          )}
        </div>

        {/* Total akhir */}
        <div className="py-3 flex flex-col gap-1">
          <div className="grid grid-cols-[1fr_auto] gap-3 items-end">
            <span className="text-sm font-semibold text-primary min-w-0">
              {t.splitBill.billTotalLabel}
            </span>
            <span className="text-xl font-bold font-mono text-primary text-right min-w-0 break-words [overflow-wrap:anywhere]">
              {fmtMoney(targetGrand, currency)}
            </span>
          </div>
        </div>

        {hasTargetMismatch && (
          <div className="text-[11px] text-warning bg-warning-muted border border-warning/30 rounded-lg px-2 py-1.5 -mt-2">
            {t.splitBill.targetMismatch.replace(
              "{diff}",
              fmtMoney(computedVsTargetDiff, currency),
            )}
          </div>
        )}

        {!canMarkBalanced && (
          <div className="text-xs font-semibold text-warning -mt-2">
            {calc.unassigned_item_ids.length > 0 && (
              <p>{`${t.splitBill.unassigned}: ${calc.unassigned_item_ids.length} item.`}</p>
            )}
            {Math.abs(
              targetGrand - calc.per_person.reduce((s, p) => s + p.total, 0),
            ) >= 0.01 && (
              <p>{`${t.splitBill.notBalanced} (${t.splitBill.difference} ${fmtMoney(targetGrand - calc.per_person.reduce((s, p) => s + p.total, 0), currency)})`}</p>
            )}
          </div>
        )}

        {canMarkBalanced && (
          <div className="-mt-2 flex items-center">
            <Mascot mood="celebrate" interactive={false} showTip={false} className="w-12 h-12 shrink-0" />
          </div>
        )}

        {/* Rincian per orang */}
        <div className="flex flex-col gap-3">
          <p className="text-[10px] font-bold uppercase tracking-wide text-foreground-secondary">
            {language === "id" ? "Per Orang" : "Per Person"}
          </p>
          {calc.per_person.length === 0 ? (
            <p className="text-xs text-foreground-secondary">
              {language === "id" ? "Belum ada pembagian." : "No split yet."}
            </p>
          ) : (
            calc.per_person.map((p) => (
              <div
                key={p.participant_id}
                className="glass-soft rounded-lg border border-border/70 p-2.5 flex flex-col gap-1.5"
              >
                <div className="grid grid-cols-[1fr_auto] gap-3 items-start">
                  <span className="flex items-center gap-2 min-w-0">
                    <DiceAvatar
                      name={p.name}
                      style={
                        participants.find((x) => x.key === p.participant_id)
                          ?.avatar_style
                      }
                      seed={
                        participants.find((x) => x.key === p.participant_id)
                          ?.avatar_seed
                      }
                      size="xs"
                    />
                    <span className="text-sm font-bold truncate">
                      {personLabel({ name: p.name, is_me: p.is_me })}
                    </span>
                  </span>
                  <span className="flex items-center justify-end gap-2 min-w-0">
                    <span className="text-sm font-bold font-mono text-primary text-right break-words [overflow-wrap:anywhere]">
                      {fmtMoney(p.total, currency)}
                    </span>
                    {/* Aksi catat porsi: tombol kecil (desktop saja) & gesture swipe up (mobile) */}
                    {p.is_me && !myRecordedTxId && (
                      <button
                        type="button"
                        onClick={() =>
                          canMarkBalanced
                            ? openRecord()
                            : toast.error(t.splitBill.mustBalance)
                        }
                        className="glass-soft hidden sm:flex w-5 h-5 rounded-full text-foreground-secondary items-center justify-center hover:text-primary transition-colors shrink-0"
                        title={t.splitBill.recordMyPortion}
                        aria-label={t.splitBill.recordMyPortion}
                      >
                        <ArrowUp className="w-2.5 h-2.5" />
                      </button>
                    )}
                  </span>
                </div>
                <div className="pl-1 flex flex-col gap-1">
                  {p.item_lines.map((l, idx) => {
                    const isShared =
                      splitMode !== "equal" &&
                      l.distribution_mode === "share";
                    const sharedNames = isShared
                      ? (l.share_participant_ids || [])
                          .filter((id) => id !== p.participant_id)
                          .map((id) =>
                            participants.find((x) => x.key === id),
                          )
                          .filter(
                            (x): x is LocalParticipant => !!x,
                          )
                          .map((x) => personLabel(x))
                      : [];
                    return (
                    <div
                      key={`${l.item_id}-${idx}`}
                      className={cn(
                        "grid grid-cols-[1fr_auto] gap-3 text-xs text-foreground-secondary items-start",
                        isShared &&
                          "-mx-1 rounded-md border border-primary/15 bg-primary/5 px-1.5 py-1",
                      )}
                    >
                      <span className="flex min-w-0 flex-col">
                        <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                          {isShared && (
                            <Users className="h-3 w-3 shrink-0 text-primary" />
                          )}
                          <span className="truncate">
                            {l.name}
                            {splitMode !== "equal" &&
                              !isShared &&
                              ` × ${formatQty(l.share_quantity)}`}
                          </span>
                        </span>
                        {isShared && (
                          <span className="text-[10px] leading-snug text-primary break-words [overflow-wrap:anywhere]">
                            {sharedNames.length > 0
                              ? `${language === "id" ? "Berbagi dengan" : "Shared with"} ${sharedNames.join(", ")}`
                              : t.splitBill.sharedByCount.replace(
                                  "{count}",
                                  String(l.share_count || 0),
                                )}
                          </span>
                        )}
                      </span>
                      <span className="font-mono min-w-0 flex items-center justify-end gap-1.5 flex-wrap text-right break-words [overflow-wrap:anywhere]">
                        {Math.abs(l.discount_amount || 0) > 0.004 && (
                          <>
                            <span className="line-through opacity-60">
                              {fmtMoney(l.gross_amount, currency)}
                            </span>
                            <span className="font-semibold text-success">
                              {fmtMoney(l.amount, currency)}
                            </span>
                          </>
                        )}
                        {Math.abs(l.discount_amount || 0) <= 0.004 &&
                          fmtMoney(l.amount, currency)}
                      </span>
                    </div>
                    );
                  })}
                  {/* Ringkasan orang ini: subtotal item -> charges -> total */}
                  <div className="mt-1 flex flex-col gap-1 border-t border-border/60 pt-1.5">
                    <div className="grid grid-cols-[1fr_auto] gap-3 text-xs text-foreground-secondary items-start">
                      <span className="truncate min-w-0">
                        {t.splitBill.subtotal}
                      </span>
                      <span className="font-mono text-right min-w-0 break-words [overflow-wrap:anywhere]">
                        {fmtMoney(p.items_subtotal, currency)}
                      </span>
                    </div>
                  {p.charges_breakdown.tax !== 0 && (
                    <div className="grid grid-cols-[1fr_auto] gap-3 text-xs text-foreground-secondary items-start">
                      <span className="truncate min-w-0">
                        {chargeLabelsByKind.tax}
                      </span>
                      <span className="font-mono text-right min-w-0 break-words [overflow-wrap:anywhere]">
                        {fmtMoney(p.charges_breakdown.tax, currency)}
                      </span>
                    </div>
                  )}
                  {p.charges_breakdown.service !== 0 && (
                    <div className="grid grid-cols-[1fr_auto] gap-3 text-xs text-foreground-secondary items-start">
                      <span className="truncate min-w-0">
                        {chargeLabelsByKind.service}
                      </span>
                      <span className="font-mono text-right min-w-0 break-words [overflow-wrap:anywhere]">
                        {fmtMoney(p.charges_breakdown.service, currency)}
                      </span>
                    </div>
                  )}
                  {p.charges_breakdown.other !== 0 && (
                    <div className="grid grid-cols-[1fr_auto] gap-3 text-xs text-foreground-secondary items-start">
                      <span className="truncate min-w-0">
                        {chargeLabelsByKind.other}
                      </span>
                      <span className="font-mono text-right min-w-0 break-words [overflow-wrap:anywhere]">
                        {fmtMoney(p.charges_breakdown.other, currency)}
                      </span>
                    </div>
                  )}
                  {p.charges_breakdown.discount !== 0 && (
                    <div className="grid grid-cols-[1fr_auto] gap-3 text-xs text-destructive items-start">
                      <span className="truncate min-w-0">
                        {chargeLabelsByKind.discount}
                      </span>
                      <span className="font-mono text-right min-w-0 break-words [overflow-wrap:anywhere]">
                        {fmtMoney(p.charges_breakdown.discount, currency)}
                      </span>
                    </div>
                  )}
                    <div className="mt-0.5 grid grid-cols-[1fr_auto] gap-3 border-t border-border/40 pt-1.5 text-xs font-bold text-foreground items-start">
                      <span className="min-w-0">Total</span>
                      <span className="font-mono text-primary text-right min-w-0 break-words [overflow-wrap:anywhere]">
                        {fmtMoney(p.total, currency)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="pt-1 flex items-center justify-center gap-1.5 text-[10px] text-foreground-secondary">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/favicon/favicon-32x32.png?v=2"
            alt=""
            className="w-3.5 h-3.5 rounded object-contain"
          />
          <span>
            {language === "id"
              ? "Dihitung dengan Pocketly"
              : "Calculated with Pocketly"}
          </span>
        </div>
      </div>

      {showShare !== false && (
        <div className="flex gap-2">
          <Button onClick={shareSummary} className="flex-1 h-11">
            <Share2 className="w-4 h-4 mr-2" />
            {t.splitBill.share}
          </Button>
          <Button
            variant="secondary"
            onClick={copySummary}
            className="flex-1 h-11"
          >
            <Copy className="w-4 h-4 mr-2" />
            {t.splitBill.copy}
          </Button>
        </div>
      )}
    </div>
  );
}
