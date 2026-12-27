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
import { refreshAssetPricesAction } from "@/actions/asset-prices";
import { lookupMutualFundNavAction } from "@/actions/mutual-fund-lookup";
import { useUnsavedChanges, useUnsavedChangesContext } from "@/lib/context/unsaved-changes-context";
import type { EnrichedInvestmentAsset } from "@/types/investments";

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
  const [refreshingSpot, setRefreshingSpot] = useState(false);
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

  const valueLabel =
    asset.asset_class === "mutual_fund"
      ? g.nav
      : asset.asset_class === "gold"
        ? g.currentUnitPrice
        : asset.asset_class === "bond"
          ? (isEn ? "Market Price (% of par)" : "Harga Pasar (% dari par)")
          : g.currentValue;
  const helpText =
    asset.asset_class === "mutual_fund"
      ? g.assetHelp.mutual_fund
      : asset.asset_class === "gold"
        ? g.assetHelp.gold
        : asset.asset_class === "bond"
          ? g.assetHelp.bond
          : asset.asset_class === "deposit"
            ? g.assetHelp.deposit
            : g.assetHelp.other;

  const handleFetchNav = async () => {
    const key = (asset.code || asset.name || "").trim();
    const res = await lookupMutualFundNavAction(key);
    if (res.available && res.nav) {
      setValue(String(res.nav));
      toast.success(`${g.nav}: ${res.nav.toLocaleString("id-ID")}`);
    } else {
      toast.info(g.navUnavailable);
    }
  };

  const handleRefreshSpot = async () => {
    if (!asset) return;
    setRefreshingSpot(true);
    try {
      // Switch back to spot_auto so the global spot price applies.
      await updateInvestmentAssetMeta({ id: asset.id, valuationMode: "spot_auto" });
      const res = await refreshAssetPricesAction();
      if (res?.error) {
        toast.error(res.error);
        return;
      }
      toast.success(isEn ? "Spot price refreshed" : "Harga spot diperbarui");
      router.refresh();
      onClose();
    } finally {
      setRefreshingSpot(false);
    }
  };

  const submit = async () => {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error(isEn ? "Enter a valid value" : "Isi nilai yang valid");
      return;
    }
    setBusy(true);
    try {
      const res = await addInvestmentAssetEvent({
        assetId: asset.id,
        eventType: "revalue",
        skipCashImpact: true,
        quantityDelta: 0,
        unitPrice: asset.asset_class === "other" ? 0 : amount,
        grossAmount: asset.asset_class === "other" ? amount : 0,
        feeAmount: 0,
        taxAmount: 0,
        eventDate: date || undefined,
        notes: notes || null,
      });
      if (res.error) {
        toast.error(res.error);
        return;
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
      title={g.revalueTitle}
    >
      <div className="flex flex-col gap-3.5">
        <div className="glass-soft rounded-xl px-3 py-2.5">
          <p className="text-xs font-black text-foreground">{asset.name}</p>
          <p className="mt-1 text-[11px] text-foreground-secondary">{helpText}</p>
          {g.revalueSubtitle ? (
            <p className="mt-1 text-[11px] text-foreground-secondary">{g.revalueSubtitle}</p>
          ) : null}
        </div>
        <Input
          label={valueLabel}
          type="number"
          step="any"
          numberMode="decimal"
          numberThousandsShortcuts={false}
          min="0"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        {asset.asset_class === "mutual_fund" && (
          <button
            type="button"
            onClick={() => void handleFetchNav()}
            className="glass-soft min-h-10 self-start rounded-xl px-3 py-2 text-xs font-bold text-foreground hover:text-primary"
          >
            {g.fetchNav}
          </button>
        )}
        {asset.asset_class === "gold" && (
          <button
            type="button"
            onClick={() => void handleRefreshSpot()}
            disabled={refreshingSpot}
            className="glass-soft min-h-10 self-start rounded-xl px-3 py-2 text-xs font-bold text-foreground hover:text-primary disabled:opacity-60"
          >
            {refreshingSpot ? (isEn ? "Refreshing..." : "Memperbarui...") : (isEn ? "Refresh spot price" : "Ambil harga spot terbaru")}
          </button>
        )}
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-bold text-foreground-secondary">{g.eventDate}</span>
          <DatePicker value={date} onChange={setDate} />
        </div>
        <button type="button" onClick={() => { if (showNotes) { setShowNotes(false); setNotes(""); } else setShowNotes(true); }} className="self-start text-[11px] font-bold text-foreground-secondary underline-offset-2 hover:text-foreground hover:underline">
          {showNotes ? `− ${g.notes}` : `+ ${g.notes}`}
        </button>
        {showNotes && <Input label={g.notes} value={notes} onChange={(e) => setNotes(e.target.value)} />}
        <Button className="min-h-11 w-full" disabled={busy} onClick={() => void submit()}>
          {busy ? (isEn ? "Saving..." : "Menyimpan...") : g.confirm}
        </Button>
      </div>
    </BottomSheet>
  );
}
