"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n/language-context";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { getTodayDateStringInTimeZone } from "@/lib/utils/date";
import { addInvestmentAssetEvent, updateInvestmentAssetMeta } from "@/actions/investment-assets";
import { useUnsavedChanges, useUnsavedChangesContext } from "@/lib/context/unsaved-changes-context";
import type { EnrichedInvestmentAsset } from "@/types/investments";
import { FieldInfo } from "../field-info";

export function QuickRevalueSheet({
  open,
  onClose,
  asset,
}: {
  open: boolean;
  onClose: () => void;
  asset: EnrichedInvestmentAsset | null;
}) {
  const { t, language } = useLanguage();
  const router = useRouter();
  const timeZone = useTimeZone();
  const g = t.investments.generalized;
  const isEn = language === "en";
  const [value, setValue] = useState("");
  const [date, setDate] = useState("");
  const [notes, setNotes] = useState("");
  const [showNotes, setShowNotes] = useState(false);
  const [busy, setBusy] = useState(false);
  const dirty = open && (!!value || !!notes);
  useUnsavedChanges({ dirty });
  const { isBlockedNow, requestNavigation } = useUnsavedChangesContext();

  const [prevOpenAssetId, setPrevOpenAssetId] = useState<string | null>(null);
  if (open && asset && asset.id !== prevOpenAssetId) {
    setPrevOpenAssetId(asset.id);
    const initial =
      asset.asset_class === "other"
        ? String(Number(asset.current_value) || 0)
        : asset.current_unit_price !== null
          ? String(Number(asset.current_unit_price))
          : "";
    setValue(initial);
    setDate(getTodayDateStringInTimeZone(timeZone));
    setNotes("");
  } else if (!open && prevOpenAssetId !== null) {
    setPrevOpenAssetId(null);
  }

  if (!asset) return null;
  const isDeposit = asset.asset_class === "deposit";
  const isGold = asset.asset_class === "gold";
  const isBond = asset.asset_class === "bond";
  const isMutual = asset.asset_class === "mutual_fund";
  const isOther = asset.asset_class === "other";

  const valueLabel =
    isMutual
      ? g.nav
      : isGold
        ? (isEn ? "Manual price per gram" : "Harga manual per gram")
        : isBond
          ? (isEn ? "Market price (% of face value)" : "Harga pasar (% dari nilai nominal)")
          : g.currentValue;
  const helpText = isOther
    ? (isEn ? "Set the current value manually. This does not move account balance." : "Isi nilai aset saat ini secara manual. Tidak mengubah saldo akun.")
    : isMutual
      ? (isEn ? "Update NAV per unit manually. This does not move account balance." : "Perbarui NAB per unit secara manual. Tidak mengubah saldo akun.")
      : isGold
        ? (isEn ? "Enter a manual price per gram. This does not move account balance." : "Isi harga manual per gram. Tidak mengubah saldo akun.")
        : isBond
          ? (isEn ? "Enter the market price (% of face value/par) manually. This does not move account balance." : "Isi harga pasar (% dari nilai nominal/par) secara manual. Tidak mengubah saldo akun.")
          : (isEn ? "Update the current value manually. This does not move account balance." : "Perbarui nilai saat ini secara manual. Tidak mengubah saldo akun.");

  const submit = async () => {
    if (isDeposit) return;
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error(isEn ? "Enter a valid value" : "Isi nilai yang valid");
      return;
    }
    if (isBond && amount > 500) {
      toast.error(isEn ? "Enter price as % of face value (example: 100 = par)" : "Isi harga dalam % nilai nominal (contoh: 100 = par), bukan nominal rupiah");
      return;
    }
    setBusy(true);
    try {
      // Card revalue is manual only. If the asset was on an auto/par mode, switch to manual/market.
      if (isGold && asset.valuation_mode === "spot_auto") {
        const metaRes = await updateInvestmentAssetMeta({ id: asset.id, valuationMode: "manual_unit" });
        if (metaRes.error) { toast.error(metaRes.error); return; }
      }
      if (isBond && asset.valuation_mode === "par_value") {
        const metaRes = await updateInvestmentAssetMeta({ id: asset.id, valuationMode: "manual_unit" });
        if (metaRes.error) { toast.error(metaRes.error); return; }
      }

      const res = await addInvestmentAssetEvent({
        assetId: asset.id,
        eventType: "revalue",
        skipCashImpact: true,
        quantityDelta: 0,
        unitPrice: isOther ? 0 : amount,
        grossAmount: isOther ? amount : 0,
        feeAmount: 0,
        taxAmount: 0,
        eventDate: date || undefined,
        notes: notes || null,
      });
      if (res.error) { toast.error(res.error); return; }
      toast.success(g.eventSaved);
      onClose();
      router.refresh();
    } finally { setBusy(false); }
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
      title={`${g.revalueTitle} - ${asset.name}`}
    >
      <div className="flex flex-col gap-3.5">
        <div className="glass-soft rounded-xl px-3 py-2.5">
          <p className="text-xs font-black text-foreground">{asset.name}</p>
          <p className="mt-1 text-[11px] text-foreground-secondary">{helpText}</p>
        </div>

        <Input
          label={valueLabel}
          labelExtra={<FieldInfo text={isBond
            ? (isEn ? "Enter market price as % of face value (100 = par). Do not enter nominal rupiah." : "Isi harga pasar dalam % nilai nominal (100 = par). Jangan isi nominal rupiah.")
            : isGold
              ? (isEn ? "Manual gold price per gram." : "Harga emas per gram (manual).")
              : isMutual
                ? g.fieldHints.nav
                : g.fieldHints.currentValue} />}
          type="number"
          step="any"
          numberMode={isBond ? "decimal" : "currency"}
          currency={isBond ? undefined : (asset.currency || "IDR")}
          numberThousandsShortcuts={false}
          min="0"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />

        {isDeposit ? (
          <p className="rounded-xl border border-warning/30 bg-warning-muted/30 p-3 text-[11px] font-bold text-warning">
            {isEn
              ? "Deposit value follows principal and accrued interest. Revaluation is not used for deposits."
              : "Nilai deposito mengikuti pokok dan bunga berjalan. Revaluasi tidak dipakai untuk deposito."}
          </p>
        ) : (
          <>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-bold text-foreground-secondary">{g.eventDate}</span>
              <DatePicker value={date} onChange={setDate} />
            </div>
            <button type="button" onClick={() => { if (showNotes) { setShowNotes(false); setNotes(""); } else setShowNotes(true); }} className="self-start text-[11px] font-bold text-foreground-secondary underline-offset-2 hover:text-foreground hover:underline">
              {showNotes ? `- ${g.notes}` : `+ ${g.notes}`}
            </button>
            {showNotes && <Input label={g.notes} value={notes} onChange={(e) => setNotes(e.target.value)} />}
            <Button className="min-h-11 w-full" disabled={busy} onClick={() => void submit()}>
              {busy ? (isEn ? "Saving..." : "Menyimpan...") : g.confirm}
            </Button>
          </>
        )}
      </div>
    </BottomSheet>
  );
}