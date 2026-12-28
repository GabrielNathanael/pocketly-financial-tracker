"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { Account } from "@/types/database";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import { useLanguage } from "@/lib/i18n/language-context";
import { formatCurrency, roundMoney } from "@/lib/utils/currency";
import { maskCurrency, usePrivacyMode } from "@/lib/storage/privacy-mode";
import { getTodayDateStringInTimeZone } from "@/lib/utils/date";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import {
  addMonthsToIsoDate,
  estimateDepositInterest,
} from "@/lib/investments/asset-math";
import { addInvestmentAssetEvent, settleDepositAsset } from "@/actions/investment-assets";
import type { EnrichedInvestmentAsset } from "@/types/investments";
import { FundingAccountSelect } from "./funding-account-select";
import { cn } from "@/lib/utils/cn";
import { useUnsavedChanges, useUnsavedChangesContext } from "@/lib/context/unsaved-changes-context";

function parseAmt(value: string): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

const TENOR_MONTHS = [1, 3, 6, 12];

export function DepositActionSheet({
  open,
  onClose,
  asset,
  accounts,
}: {
  open: boolean;
  onClose: () => void;
  asset: EnrichedInvestmentAsset | null;
  accounts: Account[];
}) {
  const { t, language } = useLanguage();
  const router = useRouter();
  const isPrivate = usePrivacyMode();
  const fmt = (n:number,c:string)=>maskCurrency(formatCurrency(n,c), isPrivate);
  const timeZone = useTimeZone();
  const g = t.investments.generalized;
  const isEn = language === "en";
  const [mode, setMode] = useState<"settle" | "rollover">("settle");
  const [settleAccountId, setSettleAccountId] = useState("");
  const [settleSkip, setSettleSkip] = useState(false);
  const [penalty, setPenalty] = useState("");
  const [showPenalty, setShowPenalty] = useState(false);
  const [withInterest, setWithInterest] = useState(false);
  const [interestGross, setInterestGross] = useState("");
  const [interestTax, setInterestTax] = useState("");
  const [interestAccountId, setInterestAccountId] = useState("");
  const [interestSkip, setInterestSkip] = useState(false);
  const [newStartDate, setNewStartDate] = useState("");
  const [newMaturityDate, setNewMaturityDate] = useState("");
  const [newInterestRate, setNewInterestRate] = useState("");
  const [capitalize, setCapitalize] = useState(false);
  const [eventDate, setEventDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(false);

  const dirty = open && (!!penalty || !!interestGross || !!interestTax || !!newInterestRate || (withInterest && (!!interestGross || !!interestTax)));
  useUnsavedChanges({ dirty });
  const { isBlockedNow, requestNavigation } = useUnsavedChangesContext();

  const [prevOpenAssetId, setPrevOpenAssetId] = useState<string | null>(null);
  if (open && asset && asset.id !== prevOpenAssetId) {
    setPrevOpenAssetId(asset.id);
    setMode("settle");
    setSettleSkip(false);
    setWithInterest(false);
    setCapitalize(false);
    setPenalty("");
    setShowPenalty(false);
    setReview(false);
    setEventDate(getTodayDateStringInTimeZone(timeZone));
    const allowedTypes = new Set(["cash", "bank", "ewallet", "investment"]);
    setSettleAccountId(
      accounts.find(
        (a) => a.is_active && allowedTypes.has(String(a.type || "")) && a.currency === asset.currency,
      )?.id ?? "",
    );
    setInterestAccountId(
      accounts.find(
        (a) => a.is_active && allowedTypes.has(String(a.type || "")) && a.currency === asset.currency,
      )?.id ?? "",
    );
    setInterestSkip(false);
    const start = asset.maturity_date || getTodayDateStringInTimeZone(timeZone);
    setNewStartDate(start);
    setNewMaturityDate(addMonthsToIsoDate(start, 6));
    setNewInterestRate(asset.interest_rate !== null ? String(asset.interest_rate) : "");
    if (asset.start_date && asset.maturity_date) {
      const today = getTodayDateStringInTimeZone(timeZone);
      const est = estimateDepositInterest({
        principal: Number(asset.principal_amount ?? asset.cost_basis) || 0,
        annualRatePct: Number(asset.interest_rate) || 0,
        taxRatePct: asset.tax_rate !== null ? Number(asset.tax_rate) : 20,
        startDate: asset.start_date,
        maturityDate: asset.maturity_date,
        asOfDate: today,
      });
      const ratio = est.totalDays > 0 ? est.elapsedDays / est.totalDays : 0;
      const grossAccrued = est.grossTotal * ratio;
      const taxAccrued = est.taxTotal * ratio;
      setInterestGross(grossAccrued > 0 ? String(Math.round(grossAccrued)) : "");
      setInterestTax(taxAccrued > 0 ? String(Math.round(taxAccrued)) : "");
    } else {
      setInterestGross("");
      setInterestTax("");
    }
  } else if (!open && prevOpenAssetId !== null) {
    setPrevOpenAssetId(null);
  }

  if (!asset) return null;

  const principal = Number(asset.principal_amount ?? asset.cost_basis) || 0;
  const currency = asset.currency || "IDR";
  const numProps = {
    type: "number" as const,
    step: "any" as const,
    numberMode: "decimal" as const,
    numberThousandsShortcuts: false as const,
    min: "0",
  };

  const submit = async () => {
    setBusy(true);
    try {
      if (mode === "settle") {
        if (!settleSkip && !settleAccountId) {
          toast.error(isEn ? "Select a recipient account" : "Pilih akun penerima");
          return;
        }
        const incomePayload = withInterest
          ? {
              assetId: asset.id,
              eventType: "income" as const,
              accountId: interestSkip ? null : interestAccountId || null,
              skipCashImpact: interestSkip,
              quantityDelta: 0,
              unitPrice: 0,
              grossAmount: parseAmt(interestGross),
              feeAmount: 0,
              taxAmount: parseAmt(interestTax),
              eventDate: eventDate || getTodayDateStringInTimeZone(timeZone),
            }
          : undefined;
        if (withInterest) {
          if (parseAmt(interestGross) - parseAmt(interestTax) <= 0) {
            toast.error(isEn ? "Interest net must be > 0" : "Bunga bersih harus lebih dari 0");
            return;
          }
          if (!interestSkip && !interestAccountId) {
            toast.error(isEn ? "Select an interest account" : "Pilih akun penerima bunga");
            return;
          }
        }
        const settlementPayload = {
          assetId: asset.id,
          eventType: "sell" as const,
          accountId: settleSkip ? null : settleAccountId || null,
          skipCashImpact: settleSkip,
          quantityDelta: -1,
          unitPrice: principal,
          grossAmount: principal,
          feeAmount: parseAmt(penalty),
          taxAmount: 0,
          eventDate: eventDate || getTodayDateStringInTimeZone(timeZone),
        };
        const res = await settleDepositAsset({ income: incomePayload, settlement: settlementPayload });
        if (res.error) {
          toast.error(res.error);
          return;
        }
      } else {
        if (!newStartDate || !newMaturityDate) {
          toast.error(isEn ? "Start and maturity dates are required" : "Tanggal mulai dan jatuh tempo wajib diisi");
          return;
        }
        const res = await addInvestmentAssetEvent({
          assetId: asset.id,
          eventType: "rollover",
          skipCashImpact: true,
          quantityDelta: 0,
          unitPrice: 0,
          grossAmount: capitalize ? parseAmt(interestGross) : 0,
          feeAmount: 0,
          taxAmount: capitalize ? parseAmt(interestTax) : 0,
          capitalizeInterest: capitalize,
          newStartDate,
          newMaturityDate,
          newInterestRate:
            newInterestRate !== "" ? parseAmt(newInterestRate) : null,
          eventDate: eventDate || getTodayDateStringInTimeZone(timeZone),
        });
        if (res.error) {
          toast.error(res.error);
          return;
        }
      }
      toast.success(g.eventSaved);
      onClose();
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      isOpen={open}
      onClose={onClose}
      onRequestClose={() => {
        if (!isBlockedNow()) return true;
        requestNavigation(onClose);
        return false;
      }}
      className="max-w-md"
      title={`${g.depositSettleTitle} - ${asset.name}`}
    >
      <div className="flex flex-col gap-3.5">
        <SegmentedSwitch
          ariaLabel={g.depositSettleTitle}
          layout="grid"
          gridColumnsClassName="grid-cols-2"
              containerClassName="glass-soft rounded-xl"
              buttonClassName="min-h-9 px-2 py-2 text-xs"
          value={mode}
          onChange={(value) => setMode(value as "settle" | "rollover")}
          options={[
            { value: "settle", label: g.modeSettle, ariaLabel: g.modeSettle },
            { value: "rollover", label: g.modeRollover, ariaLabel: g.modeRollover },
          ]}
        />

        {mode === "settle" ? (
          <>
            <div className="glass-soft rounded-xl px-3 py-2.5 text-[11px] font-bold text-foreground">
              {g.principal}: {fmt(roundMoney(principal, currency), currency)}
            </div>
            <button type="button" onClick={() => { if (showPenalty) { setShowPenalty(false); setPenalty(""); } else setShowPenalty(true); }} className="self-start text-[11px] font-bold text-foreground-secondary underline-offset-2 hover:text-foreground hover:underline">
              {showPenalty ? `- ${g.earlyPenalty}` : `+ ${g.earlyPenalty}`}
            </button>
            {showPenalty && (
              <Input
                {...numProps}
                numberMode="currency"
                currency={currency}
                label={g.earlyPenalty}
                value={penalty}
                onChange={(e) => setPenalty(e.target.value)}
              />
            )}
            <FundingAccountSelect
              accounts={accounts}
              accountId={settleAccountId}
              onAccountChange={setSettleAccountId}
              skipCash={settleSkip}
              onSkipCashChange={setSettleSkip}
              allowedTypes={["cash", "bank", "ewallet", "investment"]}
              accountLabel={g.settleAccount}
              skipLabel={g.skipCashImpactBuySell}
              skipHint={isEn ? "Record settlement without moving account balance." : "Catat pencairan tanpa mengubah saldo akun."}
            />
            <button type="button" onClick={() => setWithInterest((v) => !v)} className="self-start text-[11px] font-bold text-foreground-secondary underline-offset-2 hover:text-foreground hover:underline">
              {withInterest ? `- ${g.settleWithInterest}` : `+ ${g.settleWithInterest}`}
            </button>
            {withInterest && (
              <>
                <Input
                  {...numProps}
                  numberMode="currency"
                  currency={currency}
                  label={g.incomeGross}
                  value={interestGross}
                  onChange={(e) => setInterestGross(e.target.value)}
                />
                <Input
                  {...numProps}
                  numberMode="currency"
                  currency={currency}
                  label={g.incomeTax}
                  value={interestTax}
                  onChange={(e) => setInterestTax(e.target.value)}
                />
                <FundingAccountSelect
                  accounts={accounts}
                  accountId={interestAccountId}
                  onAccountChange={setInterestAccountId}
                  skipCash={interestSkip}
                  onSkipCashChange={setInterestSkip}
                  allowedTypes={["bank", "ewallet", "cash", "investment"]}
                  accountLabel={g.interestAccount}
                  skipLabel={g.skipCashImpactBuySell}
                  skipHint={g.incomeSkip}
                />
              </>
            )}
          </>
        ) : (
          <>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-bold text-foreground-secondary">
                {g.newStartDate}
              </span>
              <DatePicker value={newStartDate} onChange={setNewStartDate} />
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-bold text-foreground-secondary">
                {g.tenorQuick}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {TENOR_MONTHS.map((months) => (
                  <button
                    key={months}
                    type="button"
                    disabled={!newStartDate}
                    onClick={() =>
                      setNewMaturityDate(addMonthsToIsoDate(newStartDate, months))
                    }
                    className={cn(
                      "glass-soft min-h-9 rounded-xl px-3 py-1.5 text-[11px] font-bold text-foreground disabled:opacity-40",
                      newStartDate &&
                        newMaturityDate === addMonthsToIsoDate(newStartDate, months) &&
                        "border border-foreground/20 bg-surface-muted",
                    )}
                  >
                    {months} {isEn ? "mo" : "Bln"}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-bold text-foreground-secondary">
                {g.newMaturityDate}
              </span>
              <DatePicker value={newMaturityDate} onChange={setNewMaturityDate} />
            </div>
            <Input
              {...numProps}
              label={g.newInterestRate}
              value={newInterestRate}
              onChange={(e) => setNewInterestRate(e.target.value)}
            />
            <button type="button" onClick={() => setCapitalize((v) => !v)} className="self-start text-[11px] font-bold text-foreground-secondary underline-offset-2 hover:text-foreground hover:underline">
              {capitalize ? `− ${g.capitalizeInterest}` : `+ ${g.capitalizeInterest}`}
            </button>
            {capitalize && (
              <>
                <Input
                  {...numProps}
                  numberMode="currency"
                  currency={currency}
                  label={g.incomeGross}
                  value={interestGross}
                  onChange={(e) => setInterestGross(e.target.value)}
                />
                <Input
                  {...numProps}
                  numberMode="currency"
                  currency={currency}
                  label={g.incomeTax}
                  value={interestTax}
                  onChange={(e) => setInterestTax(e.target.value)}
                />
              </>
            )}
          </>
        )}

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-bold text-foreground-secondary">{g.eventDate}</span>
          <DatePicker value={eventDate} onChange={setEventDate} />
        </div>

        {!review ? (
          <Button className="min-h-11 w-full" onClick={() => {
            if (mode === "settle") {
              if (parseAmt(penalty) > principal) { toast.error(isEn ? "Penalty cannot exceed principal" : "Penalti tidak boleh melebihi pokok deposito"); return; }
              if (!settleSkip && !settleAccountId) { toast.error(isEn ? "Select a recipient account" : "Pilih akun penerima"); return; }
              if (withInterest) {
                if (parseAmt(interestGross) - parseAmt(interestTax) <= 0) { toast.error(isEn ? "Interest net must be > 0" : "Bunga bersih harus lebih dari 0"); return; }
                if (!interestSkip && !interestAccountId) { toast.error(isEn ? "Select an interest account" : "Pilih akun penerima bunga"); return; }
              }
            } else {
              if (!newStartDate || !newMaturityDate) { toast.error(isEn ? "Start and maturity dates are required" : "Tanggal mulai dan jatuh tempo wajib diisi"); return; }
            }
            setReview(true);
          }}>{isEn ? "Review" : "Tinjau"}</Button>
        ) : (
          <div className="glass overflow-hidden rounded-2xl">
            <dl className="flex flex-col divide-y divide-secondary px-4 py-1 text-xs">
              <div className="flex items-center justify-between gap-3 py-2"><dt className="text-foreground-secondary">{isEn ? "Action" : "Aksi"}</dt><dd className="font-bold text-foreground">{mode === "settle" ? g.modeSettle : g.modeRollover}</dd></div>
              <div className="flex items-center justify-between gap-3 py-2"><dt className="text-foreground-secondary">{g.principal}</dt><dd className="font-mono font-bold text-foreground">{fmt(roundMoney(principal, currency), currency)}</dd></div>
              {mode === "settle" && parseAmt(penalty) > 0 && <div className="flex items-center justify-between gap-3 py-2"><dt className="text-foreground-secondary">{g.earlyPenalty}</dt><dd className="font-mono font-bold text-foreground">{fmt(parseAmt(penalty), currency)}</dd></div>}
              {mode === "settle" && <div className="flex items-center justify-between gap-3 py-2"><dt className="text-foreground-secondary">{isEn ? "Cash impact" : "Dampak saldo"}</dt><dd className="font-mono font-black text-foreground">{settleSkip ? (isEn ? "No cash impact" : "Tanpa ubah saldo") : `+${fmt(roundMoney(Math.max(0, principal - parseAmt(penalty)), currency), currency)}`}</dd></div>}
              {mode === "settle" && withInterest && <div className="flex items-center justify-between gap-3 py-2"><dt className="text-foreground-secondary">{g.incomeNet}</dt><dd className="font-mono font-bold text-foreground">{fmt(roundMoney(Math.max(0, parseAmt(interestGross) - parseAmt(interestTax)), currency), currency)}</dd></div>}
              {mode === "rollover" && <div className="flex items-center justify-between gap-3 py-2"><dt className="text-foreground-secondary">{g.newMaturityDate}</dt><dd className="font-bold text-foreground">{newMaturityDate || "-"}</dd></div>}
            </dl>
            <div className="flex gap-2 px-4 pb-4">
              <Button type="button" variant="outline" className="min-h-11 flex-1" onClick={() => setReview(false)} disabled={busy}>{isEn ? "Back" : "Kembali"}</Button>
              <Button type="button" className="min-h-11 flex-1" disabled={busy} onClick={() => void submit()}>{busy ? (isEn ? "Saving..." : "Menyimpan...") : g.confirm}</Button>
            </div>
          </div>
        )}
      </div>
    </BottomSheet>
  );
}
