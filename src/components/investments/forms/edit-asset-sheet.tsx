"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useLanguage } from "@/lib/i18n/language-context";
import { useUnsavedChanges, useUnsavedChangesContext } from "@/lib/context/unsaved-changes-context";
import { updateInvestmentAssetMeta } from "@/actions/investment-assets";
import type { EnrichedInvestmentAsset } from "@/types/investments";
import type { GeneralizedAssetClass } from "@/lib/investments/asset-math";

const PAYOUTS = ["monthly", "quarterly", "semiannual", "annual", "at_maturity"] as const;

export function EditAssetSheet({
  open,
  onClose,
  asset,
}: {
  open: boolean;
  onClose: () => void;
  asset: EnrichedInvestmentAsset | null;
}) {
  const { t, language } = useLanguage();
  const g = t.investments.generalized;
  const isEn = language === "en";
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [institution, setInstitution] = useState("");
  const [subType, setSubType] = useState("");
  const [interestRate, setInterestRate] = useState("");
  const [taxRate, setTaxRate] = useState("");
  const [maturityDate, setMaturityDate] = useState("");
  const [payoutFrequency, setPayoutFrequency] = useState("");
  const [isAro, setIsAro] = useState(false);
  const [notes, setNotes] = useState("");
  const [showNotes, setShowNotes] = useState(false);

  const [prevId, setPrevId] = useState<string | null>(null);
  if (open && asset && asset.id !== prevId) {
    setPrevId(asset.id);
    setName(asset.name || "");
    setCode(asset.code || "");
    setInstitution(asset.institution || "");
    setSubType(asset.sub_type || "");
    setInterestRate(asset.interest_rate !== null && asset.interest_rate !== undefined ? String(asset.interest_rate) : "");
    setTaxRate(asset.tax_rate !== null && asset.tax_rate !== undefined ? String(asset.tax_rate) : "");
    setMaturityDate(asset.maturity_date || "");
    setPayoutFrequency(asset.payout_frequency || "");
    setIsAro(!!asset.is_aro);
    setNotes(asset.notes || "");
    setShowNotes(!!asset.notes);
  } else if (!open && prevId !== null) {
    setPrevId(null);
  }

  const initial = asset
    ? {
        name: asset.name || "",
        code: asset.code || "",
        institution: asset.institution || "",
        subType: asset.sub_type || "",
        interestRate: asset.interest_rate !== null && asset.interest_rate !== undefined ? String(asset.interest_rate) : "",
        taxRate: asset.tax_rate !== null && asset.tax_rate !== undefined ? String(asset.tax_rate) : "",
        maturityDate: asset.maturity_date || "",
        payoutFrequency: asset.payout_frequency || "",
        isAro: !!asset.is_aro,
        notes: asset.notes || "",
      }
    : null;

  const dirty =
    open &&
    !!initial &&
    (name !== initial.name ||
      code !== initial.code ||
      institution !== initial.institution ||
      subType !== initial.subType ||
      interestRate !== initial.interestRate ||
      taxRate !== initial.taxRate ||
      maturityDate !== initial.maturityDate ||
      payoutFrequency !== initial.payoutFrequency ||
      isAro !== initial.isAro ||
      notes !== initial.notes);

  useUnsavedChanges({ dirty });
  const { isBlockedNow, requestNavigation } = useUnsavedChangesContext();

  if (!asset) return null;
  const cls = asset.asset_class as GeneralizedAssetClass;
  const showRate = cls === "deposit" || cls === "bond";
  const showMaturity = cls === "deposit" || cls === "bond";
  const showAro = cls === "deposit";
  const showPayout = cls === "deposit" || cls === "bond";

  const subTypeOptions: string[] =
    cls === "mutual_fund"
      ? ["money_market", "fixed_income", "mixed", "equity", "index_fund"]
      : cls === "bond"
        ? ["sbn_ori", "sbn_sr", "sbn_sbr", "sbn_st", "bond_fr", "bond_corporate"]
        : cls === "gold"
          ? ["gold_physical", "gold_digital"]
          : cls === "other"
            ? ["property", "p2p", "collectible", "custom"]
            : [];

  const submit = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      toast.error(isEn ? "Name is required" : "Nama wajib diisi");
      return;
    }
    setBusy(true);
    try {
      const res = await updateInvestmentAssetMeta({
        id: asset.id,
        name: trimmedName,
        subType: subType.trim() ? subType.trim() : null,
        code: code.trim() ? code.trim() : null,
        institution: institution.trim() ? institution.trim() : null,
        interestRate: showRate && interestRate !== "" ? Number(interestRate) : showRate ? null : undefined,
        taxRate: showRate && taxRate !== "" ? Number(taxRate) : showRate ? null : undefined,
        maturityDate: showMaturity ? (maturityDate || null) : undefined,
        payoutFrequency: showPayout ? ((payoutFrequency as (typeof PAYOUTS)[number]) || null) : undefined,
        isAro: showAro ? isAro : undefined,
        notes: notes.trim() ? notes.trim() : null,
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(isEn ? "Asset updated" : "Aset diperbarui");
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
      title={isEn ? "Edit Asset" : "Edit Aset"}
    >
      <div className="flex flex-col gap-3.5">
        <div className="glass-soft rounded-xl px-3 py-2.5">
          <p className="text-xs font-black text-foreground">{asset.name}</p>
          <p className="mt-0.5 text-[11px] text-foreground-secondary">
            {(g.classes as Record<string, string>)[cls] || cls} · {asset.currency}
          </p>
        </div>

        <Input label={g.name} value={name} onChange={(e) => setName(e.target.value)} />
        <Input label={g.code} value={code} onChange={(e) => setCode(e.target.value)} placeholder={isEn ? "Optional" : "Opsional"} />
        <Input label={g.institution} value={institution} onChange={(e) => setInstitution(e.target.value)} placeholder={isEn ? "Optional" : "Opsional"} />

        {subTypeOptions.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-bold text-foreground-secondary">{g.subType}</span>
            <Select value={subType || "__none__"} onValueChange={(v) => setSubType(v === "__none__" ? "" : v)}>
              <SelectTrigger className="h-10 text-xs font-bold">
                <SelectValue placeholder={isEn ? "Select type" : "Pilih jenis"} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">{isEn ? "None" : "Tidak ada"}</SelectItem>
                {subTypeOptions.map((opt) => (
                  <SelectItem key={opt} value={opt}>
                    {(g.subTypes as Record<string, string>)[opt] || opt}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {showRate && (
          <div className="grid grid-cols-2 gap-3">
            <Input
              type="number"
              step="any"
              numberMode="decimal"
              numberThousandsShortcuts={false}
              min="0"
              label={g.interestRate}
              value={interestRate}
              onChange={(e) => setInterestRate(e.target.value)}
            />
            <Input
              type="number"
              step="any"
              numberMode="decimal"
              numberThousandsShortcuts={false}
              min="0"
              label={g.taxRate}
              value={taxRate}
              onChange={(e) => setTaxRate(e.target.value)}
            />
          </div>
        )}

        {showMaturity && (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-bold text-foreground-secondary">{g.maturityDate}</span>
            <DatePicker value={maturityDate} onChange={setMaturityDate} />
          </div>
        )}

        {showPayout && (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-bold text-foreground-secondary">{g.payoutFrequency}</span>
            <Select value={payoutFrequency || "__none__"} onValueChange={(v) => setPayoutFrequency(v === "__none__" ? "" : v)}>
              <SelectTrigger className="h-10 text-xs font-bold">
                <SelectValue placeholder={isEn ? "Select frequency" : "Pilih frekuensi"} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">{isEn ? "None" : "Tidak ada"}</SelectItem>
                {PAYOUTS.map((p) => (
                  <SelectItem key={p} value={p}>
                    {(g.payout as Record<string, string>)[p] || p}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {showAro && (
          <label className="flex items-center gap-2 rounded-xl border border-border px-3 py-2.5 text-xs font-semibold text-foreground">
            <input type="checkbox" checked={isAro} onChange={(e) => setIsAro(e.target.checked)} />
            {g.isAro}
          </label>
        )}

        <button
          type="button"
          onClick={() => {
            if (showNotes) {
              setShowNotes(false);
              setNotes("");
            } else setShowNotes(true);
          }}
          className="self-start text-[11px] font-bold text-foreground-secondary underline-offset-2 hover:text-foreground hover:underline"
        >
          {showNotes ? (isEn ? "- Notes" : "- Catatan") : isEn ? "+ Notes" : "+ Catatan"}
        </button>
        {showNotes && <Input label={g.notes} value={notes} onChange={(e) => setNotes(e.target.value)} />}

        <p className="text-[11px] text-foreground-secondary">
          {isEn
            ? "Currency, class, quantity, and cost basis are not edited here because they come from transaction history."
            : "Mata uang, kelas, jumlah, dan modal tidak diedit di sini karena berasal dari riwayat transaksi."}
        </p>

        <Button className="min-h-11 w-full" disabled={busy} onClick={() => void submit()}>
          {busy ? (isEn ? "Saving..." : "Menyimpan...") : isEn ? "Save Changes" : "Simpan Perubahan"}
        </Button>
      </div>
    </BottomSheet>
  );
}
