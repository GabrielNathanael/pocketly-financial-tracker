"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { Account } from "@/types/database";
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
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { getTodayDateStringInTimeZone } from "@/lib/utils/date";
import { formatCurrency } from "@/lib/utils/currency";
import { maskCurrency, usePrivacyMode } from "@/lib/storage/privacy-mode";
import { roundMoney } from "@/lib/utils/currency";
import type { GeneralizedAssetClass } from "@/lib/investments/asset-math";
import {
  addInvestmentAssetEvent,
  createInvestmentAssetAndBuy,
} from "@/actions/investment-assets";
import type { EnrichedCryptoHolding, EnrichedEtfHolding, EnrichedStockHolding } from "@/types/database";
import type { EnrichedInvestmentAsset } from "@/types/investments";
import { LegacyTradeForm, type LegacyEditInitial } from "./legacy-trade-form";
import { AssetClassPicker, type PickerClass } from "./asset-class-picker";
import { FundingAccountSelect } from "./funding-account-select";
import {
  GeneralizedFields,
  emptyGeneralizedFields,
  type GeneralizedFormFields,
} from "./generalized-fields";
import { TradeIntentToggle, type TradeIntent } from "./trade-intent-toggle";
import { TradeReviewStep } from "./trade-review-step";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import { PercentageSlider } from "../portfolio-widgets";
import { FieldInfo } from "../field-info";
import { useUnsavedChanges, useUnsavedChangesContext } from "@/lib/context/unsaved-changes-context";
import { cn } from "@/lib/utils/cn";
import { getGeneralizedEventLabel } from "@/components/investments/generalized-utils";

export type AssetTradeMode = "create" | "topup" | "sell" | "buy" | "legacy-sell" | "legacy-edit";

function parseAmt(value: string): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function AssetTradeSheet({
  open,
  onClose,
  mode,
  initialClass,
  lockedAsset,
  assets,
  accounts,
  stocks = [],
  cryptos = [],
  etfs = [],
  legacyHoldingId,
  legacyEdit,
}: {
  open: boolean;
  onClose: () => void;
  mode: AssetTradeMode;
  initialClass?: PickerClass | null;
  lockedAsset?: EnrichedInvestmentAsset | null;
  assets: EnrichedInvestmentAsset[];
  accounts: Account[];
  stocks?: EnrichedStockHolding[];
  cryptos?: EnrichedCryptoHolding[];
  etfs?: EnrichedEtfHolding[];
  legacyHoldingId?: string;
  legacyEdit?: LegacyEditInitial | null;
}) {
  const { t, language } = useLanguage();
  const router = useRouter();
  const isPrivate = usePrivacyMode();
  const fmtMoney = (n:number,c:string)=>maskCurrency(formatCurrency(n,c), isPrivate);
  const timeZone = useTimeZone();
  const g = t.investments.generalized;
  const i18n = t.investments;
  const isEn = language === "en";

  const [step, setStep] = useState<"picker" | "form" | "review">("picker");
  const [assetClass, setAssetClass] = useState<PickerClass | null>(null);
  const [intent, setIntent] = useState<TradeIntent>("new");
  const [selectedPositionId, setSelectedPositionId] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [institution, setInstitution] = useState("");
  const [currency, setCurrency] = useState("IDR");
  const [accountId, setAccountId] = useState("");
  const [skipCash, setSkipCash] = useState(false);
  const [fields, setFields] = useState<GeneralizedFormFields>(emptyGeneralizedFields);
  const [eventDate, setEventDate] = useState("");
  const [notes, setNotes] = useState("");
  const [showNotes, setShowNotes] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lastUsedClass, setLastUsedClass] = useState<string | null>(null);
  const [legacyDirty, setLegacyDirty] = useState(false);

  const isLegacyClass = assetClass === "stock" || assetClass === "crypto" || assetClass === "etf";
  const dirty = open && step === "form" && (
    isLegacyClass ? legacyDirty : (
      !!name.trim() || !!code.trim() || !!institution.trim() || !!notes.trim() ||
      !!fields.quantity || !!fields.unitPrice || !!fields.grossAmount || !!fields.feeAmount || !!fields.currentValue
    )
  );
  useUnsavedChanges({ dirty });
  const { isBlockedNow, requestNavigation } = useUnsavedChangesContext();

  // Reset form state on the closed -> open transition (render-adjust pattern).
  const [prevOpen, setPrevOpen] = useState(false);
  if (open && !prevOpen) {
    setPrevOpen(true);
    try {
      setLastUsedClass(localStorage.getItem("pocketly:last-asset-class"));
    } catch {
      setLastUsedClass(null);
    }
    setFields(emptyGeneralizedFields);
    const defaultAccount =
      lockedAsset?.account_id
        ? accounts.find((a) => a.id === lockedAsset.account_id)
        : accounts.find((a) => a.is_active && a.type === "investment");
    setName(lockedAsset?.name ?? "");
    setCode(lockedAsset?.code ?? "");
    setInstitution(lockedAsset?.institution ?? "");
    setCurrency(lockedAsset?.currency ?? defaultAccount?.currency ?? "IDR");
    setAccountId(lockedAsset?.account_id ?? "");
    setSkipCash(false);
    setNotes("");
    setShowNotes(false);
    setLegacyDirty(false);
    const today = getTodayDateStringInTimeZone(timeZone);
    setEventDate(today);
    setFields((prev) => ({ ...prev, startDate: prev.startDate || today }));
    if (lockedAsset) {
      setAssetClass(lockedAsset.asset_class as GeneralizedAssetClass);
      setSelectedPositionId(lockedAsset.id);
      setIntent(mode === "sell" ? "new" : "topup");
      setStep("form");
    } else if (initialClass) {
      setAssetClass(initialClass);
      setIntent(mode === "topup" ? "topup" : "new");
      setSelectedPositionId(
        assets.find((a) => a.asset_class === initialClass && a.status === "active")?.id ?? "",
      );
      setStep("form");
    } else {
      setAssetClass(null);
      setIntent("new");
      setSelectedPositionId("");
      setStep("picker");
    }
  } else if (!open && prevOpen) {
    setPrevOpen(false);
  }

  const activeAssets = useMemo(
    () => assets.filter((a) => a.status === "active"),
    [assets],
  );
  const positionsOfClass = useMemo(
    () =>
      assetClass
        ? activeAssets.filter((a) => a.asset_class === assetClass)
        : [],
    [activeAssets, assetClass],
  );
  const topupAsset = useMemo(
    () => activeAssets.find((a) => a.id === selectedPositionId) ?? null,
    [activeAssets, selectedPositionId],
  );
  const effectiveIntent: TradeIntent =
    lockedAsset && mode !== "sell"
      ? "topup"
      : assetClass === "deposit"
        ? "new"
        : intent;
  const isSell = mode === "sell";
  const sellAsset = lockedAsset ?? topupAsset;
  const assetForCurrency = isSell ? sellAsset : effectiveIntent === "topup" ? topupAsset : null;
  const effectiveCurrency = assetForCurrency?.currency ?? currency;
  // Skip-cash is only meaningful for opening/tracking a holding (new asset).
  // Normal buy/sell/top-up should affect account balance.
  const showSkipCashToggle = !isSell && effectiveIntent === "new";
  const effectiveSkipCash = showSkipCashToggle ? skipCash : false;

  const eligibleAccounts = useMemo(
    () =>
      accounts.filter(
        (a) =>
          a.is_active &&
          ["cash", "bank", "ewallet", "investment"].includes(String(a.type || "")) &&
          a.type !== "credit_card" &&
          (!assetForCurrency || a.currency === effectiveCurrency),
      ),
    [accounts, assetForCurrency, effectiveCurrency],
  );
  const selectedAccount = eligibleAccounts.find((a) => a.id === accountId) ?? null;

  const patchFields = (patch: Partial<GeneralizedFormFields>) =>
    setFields((prev) => ({ ...prev, ...patch }));

  const handlePick = (picked: PickerClass) => {
    try { localStorage.setItem("pocketly:last-asset-class", picked); } catch { /* ignore */ }
    setAssetClass(picked);
    setStep("form");
    if (picked === "stock" || picked === "crypto" || picked === "etf") return;
    setSelectedPositionId(
      activeAssets.find((a) => a.asset_class === picked)?.id ?? "",
    );
    setIntent("new");
  };

  /** Derived buy numbers (gross / quantity / unit price) for the current class. */
  const buyDerived = useMemo(() => {
    switch (assetClass) {
      case "mutual_fund": {
        const unit = parseAmt(fields.unitPrice);
        if (fields.buyMode === "nominal") {
          const gross = parseAmt(fields.grossAmount);
          return { gross, quantity: unit > 0 ? gross / unit : 0, unitPrice: unit };
        }
        const qty = parseAmt(fields.quantity);
        return { gross: qty * unit, quantity: qty, unitPrice: unit };
      }
      case "gold": {
        const qty = parseAmt(fields.quantity);
        const unit = parseAmt(fields.unitPrice);
        return { gross: qty * unit, quantity: qty, unitPrice: unit };
      }
      case "bond": {
        const par = parseAmt(fields.principalAmount);
        const unit = parseAmt(fields.unitPrice) || 100;
        return { gross: (par * unit) / 100, quantity: par, unitPrice: unit };
      }
      case "deposit":
        return {
          gross: parseAmt(fields.principalAmount),
          quantity: 1,
          unitPrice: parseAmt(fields.principalAmount),
        };
      case "other":
        return {
          gross: parseAmt(fields.grossAmount),
          quantity: 1,
          unitPrice: parseAmt(fields.grossAmount),
        };
      default:
        return { gross: 0, quantity: 0, unitPrice: 0 };
    }
  }, [assetClass, fields]);

  const fee = parseAmt(fields.feeAmount);

  // ---- Sell state -------------------------------------------------------
  const [sellPercent, setSellPercent] = useState(100);
  const [sellQuantity, setSellQuantity] = useState("");
  const [sellUnitPrice, setSellUnitPrice] = useState("");
  const [sellGross, setSellGross] = useState("");
  const [prevSellAssetId, setPrevSellAssetId] = useState<string | null>(null);
  if (open && isSell && sellAsset && sellAsset.id !== prevSellAssetId) {
    setPrevSellAssetId(sellAsset.id);
    setSellPercent(100);
    const qty = Number(sellAsset.quantity) || 0;
    setSellQuantity(String(qty));
    const defaultUnit =
      sellAsset.asset_class === "bond"
        ? (sellAsset.current_unit_price != null ? String(Number(sellAsset.current_unit_price)) : "100")
        : sellAsset.current_unit_price != null
          ? String(Number(sellAsset.current_unit_price))
          : "";
    setSellUnitPrice(defaultUnit);
    const unitNum = Number(defaultUnit);
    if (unitNum > 0 && qty > 0 && sellAsset.asset_class !== "other" && sellAsset.asset_class !== "deposit") {
      const gross = sellAsset.asset_class === "bond" ? (qty * unitNum) / 100 : qty * unitNum;
      setSellGross(String(roundMoney(gross, sellAsset.currency || "IDR")));
    } else {
      setSellGross("");
    }
  } else if (!isSell && prevSellAssetId !== null) {
    setPrevSellAssetId(null);
  }

  const sellFraction =
    sellAsset && Number(sellAsset.quantity) > 0 && parseAmt(sellQuantity) > 0
      ? Math.min(1, parseAmt(sellQuantity) / (Number(sellAsset.quantity) || 1))
      : sellPercent / 100;
  const sellQtyDerived = useMemo(() => {
    if (!sellAsset) return 0;
    if (assetClass === "deposit") return 1;
    if (assetClass === "other") return sellFraction;
    const typed = parseAmt(sellQuantity);
    return typed > 0 ? typed : (Number(sellAsset.quantity) || 0) * sellFraction;
  }, [sellAsset, assetClass, sellQuantity, sellFraction]);
  const sellGrossAmount = parseAmt(sellGross);
  const sellProportionalCost = sellAsset
    ? (Number(sellAsset.cost_basis) || 0) *
      (assetClass === "other" || assetClass === "deposit"
        ? sellFraction
        : Number(sellAsset.quantity) > 0
          ? sellQtyDerived / (Number(sellAsset.quantity) || 1)
          : 0)
    : 0;
  const sellEstPnl = sellGrossAmount - fee - sellProportionalCost;

  const canSubmitForm = isSell
    ? sellGrossAmount > 0 && fee <= sellGrossAmount
    : buyDerived.gross > 0 && fee >= 0;

  const submit = async () => {
    if (!assetClass) return;
    if (assetClass === "bond") {
      const pct = isSell ? parseAmt(sellUnitPrice) : parseAmt(fields.unitPrice);
      if (pct > 500) {
        toast.error(isEn ? "Enter price as % of face value (example: 100 = par), not the nominal amount" : "Isi harga dalam % nilai nominal (contoh: 100 = par), bukan nominal rupiah");
        return;
      }
    }
    setBusy(true);
    try {
      if (isSell) {
        if (!sellAsset) {
          toast.error(isEn ? "Asset not found" : "Aset tidak ditemukan");
          return;
        }
        const unitPrice =
          assetClass === "bond"
            ? sellQtyDerived > 0
              ? (sellGrossAmount / sellQtyDerived) * 100
              : 100
            : sellQtyDerived > 0
              ? sellGrossAmount / sellQtyDerived
              : 0;
        const res = await addInvestmentAssetEvent({
          assetId: sellAsset.id,
          eventType: "sell",
          accountId: effectiveSkipCash ? null : accountId || null,
          skipCashImpact: effectiveSkipCash,
          quantityDelta: sellQtyDerived,
          unitPrice,
          grossAmount: sellGrossAmount,
          feeAmount: fee,
          taxAmount: 0,
          sellFraction: assetClass === "other" ? sellFraction : undefined,
          eventDate: eventDate || undefined,
          notes: notes || null,
        });
        if (res.error) {
          toast.error(res.error);
          return;
        }
        toast.success(g.eventSaved);
      } else if (effectiveIntent === "topup" && topupAsset) {
        const res = await addInvestmentAssetEvent({
          assetId: topupAsset.id,
          eventType: "buy",
          accountId: effectiveSkipCash ? null : accountId || null,
          skipCashImpact: effectiveSkipCash,
          quantityDelta: buyDerived.quantity,
          unitPrice: buyDerived.unitPrice,
          grossAmount: buyDerived.gross,
          feeAmount: fee,
          taxAmount: 0,
          eventDate: eventDate || undefined,
          notes: notes || null,
        });
        if (res.error) {
          toast.error(res.error);
          return;
        }
        toast.success(g.eventSaved);
      } else {
        const res = await createInvestmentAssetAndBuy({
          assetClass,
          subType: fields.subType || null,
          name: name.trim(),
          code: code.trim() || null,
          institution: institution.trim() || null,
          currency: effectiveCurrency,
          accountId: effectiveSkipCash ? null : accountId || null,
          skipCashImpact: effectiveSkipCash,
          valuationMode: fields.valuationMode || undefined,
          quantity:
            assetClass === "mutual_fund" || assetClass === "gold"
              ? buyDerived.quantity
              : undefined,
          unitPrice: buyDerived.unitPrice,
          grossAmount: buyDerived.gross,
          feeAmount: fee,
          currentUnitPrice:
            fields.currentUnitPrice !== ""
              ? parseAmt(fields.currentUnitPrice)
              : assetClass === "bond"
                ? buyDerived.unitPrice
                : buyDerived.unitPrice || null,
          currentValue:
            assetClass === "other" && fields.currentValue !== ""
              ? parseAmt(fields.currentValue)
              : undefined,
          principalAmount:
            assetClass === "bond" || assetClass === "deposit"
              ? parseAmt(fields.principalAmount)
              : null,
          interestRate:
            fields.interestRate !== "" ? parseAmt(fields.interestRate) : null,
          taxRate:
            fields.taxRate !== "" ? parseAmt(fields.taxRate) : null,
          startDate: (assetClass === "bond" || assetClass === "deposit") ? (eventDate || fields.startDate || null) : (fields.startDate || null),
          maturityDate: fields.maturityDate || null,
          payoutFrequency: assetClass === "deposit" ? "at_maturity" : (fields.payoutFrequency || null),
          isAro: assetClass === "deposit" ? fields.isAro : false,
          eventDate: eventDate || undefined,
          notes: notes || null,
        });
        if (res.error) {
          toast.error(res.error);
          return;
        }
        toast.success(g.assetSaved);
      }
      onClose();
      router.refresh();
    } catch {
      toast.error(isEn ? "Something went wrong" : "Terjadi kesalahan");
    } finally {
      setBusy(false);
    }
  };

  const classLabel = assetClass
    ? assetClass === "mutual_fund"
      ? g.classes.mutual_fund
      : assetClass === "bond"
        ? g.classes.bond
        : assetClass === "deposit"
          ? g.classes.deposit
          : assetClass === "gold"
            ? g.classes.gold
            : g.classes.other
    : g.addAsset;

  const balanceAfterPreview = selectedAccount
    ? Number(selectedAccount.current_balance) +
      (isSell
        ? effectiveSkipCash
          ? 0
          : sellGrossAmount - fee
        : effectiveSkipCash
          ? 0
          : -(buyDerived.gross + fee))
    : null;

  const insufficientBalance =
    !effectiveSkipCash &&
    selectedAccount &&
    !isSell &&
    Number(selectedAccount.current_balance) < buyDerived.gross + fee;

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
      surfaceClassName="glass-soft-solid-x"
      title={
        step === "review"
          ? (() => {
              const legacyHolding = (assetClass === "stock" ? stocks.find((s) => s.id === legacyHoldingId)
                : assetClass === "crypto" ? cryptos.find((c) => c.id === legacyHoldingId)
                : assetClass === "etf" ? etfs.find((e) => e.id === legacyHoldingId)
                : null) as { symbol?: string; ticker?: string; name?: string } | null | undefined;
              const specificName = lockedAsset?.name
                || (sellAsset && !isLegacyClass ? sellAsset.name : null)
                || legacyHolding?.symbol
                || legacyHolding?.ticker
                || legacyHolding?.name
                || legacyEdit?.symbolOrTicker
                || (effectiveIntent === "topup" && topupAsset ? topupAsset.name : null)
                || (name.trim() || null);
              const action = isSell ? (isEn ? "Sale" : "Jual") : (isEn ? "Purchase" : "Beli");
              return specificName ? (isEn ? `Review ${action} - ${specificName}` : `Tinjau ${action} - ${specificName}`) : (isEn ? `Review ${action}` : `Tinjau ${action}`);
            })()
          : step === "picker"
            ? g.addAsset
            : (() => {
                const legacyLabel = assetClass === "stock" ? (isEn ? "Stock" : "Saham") : assetClass === "crypto" ? (isEn ? "Crypto" : "Kripto") : assetClass === "etf" ? "ETF" : classLabel;
                const legacyHolding = (assetClass === "stock" ? stocks.find((s) => s.id === legacyHoldingId)
                  : assetClass === "crypto" ? cryptos.find((c) => c.id === legacyHoldingId)
                  : assetClass === "etf" ? etfs.find((e) => e.id === legacyHoldingId)
                  : null) as { symbol?: string; ticker?: string; name?: string } | null | undefined;
                const specificName = lockedAsset?.name
                  || (sellAsset && !isLegacyClass ? sellAsset.name : null)
                  || legacyHolding?.symbol
                  || legacyHolding?.ticker
                  || legacyHolding?.name
                  || legacyEdit?.symbolOrTicker
                  || (effectiveIntent === "topup" && topupAsset ? topupAsset.name : null);
                if (mode === "legacy-edit") {
                  const tType = legacyEdit?.type === "sell" ? (isEn ? "Sale" : "Jual") : (isEn ? "Buy" : "Beli");
                  const target = specificName || legacyLabel;
                  return isEn ? `Edit ${target} ${tType}` : `Edit Transaksi ${target} (${tType})`;
                }
                const sellMode = mode === "legacy-sell" || mode === "sell";
                if (assetClass && !isLegacyClass) {
                  const eventType = sellMode ? "sell" : "buy";
                  const actionLabel = getGeneralizedEventLabel(assetClass, eventType, isEn);
                  const target = specificName || classLabel;
                  if (effectiveIntent === "topup" && !sellMode) {
                    return isEn ? `Top up ${target}` : `Tambah posisi ${target}`;
                  }
                  return `${actionLabel} ${target}`;
                }
                const target = specificName || legacyLabel;
                if (sellMode) return isEn ? `Sell ${target}` : `Jual ${target}`;
                if (effectiveIntent === "topup") return isEn ? `Top Up ${target}` : `Tambah ${target}`;
                return isEn ? `Buy ${target}` : `Beli ${target}`;
              })()
      }
    >
      {step === "picker" && (
        <AssetClassPicker onPick={handlePick} lastUsed={lastUsedClass} />
      )}

      {step === "form" && assetClass && (assetClass === "stock" || assetClass === "crypto" || assetClass === "etf") && (
        <div className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-foreground-secondary">{g.assetClassLabel}</span>
              <FieldInfo text={g.fieldHints.assetClass} />
            </div>
            <Select
              value={assetClass}
              disabled={!!legacyHoldingId || mode === "legacy-edit" || !!legacyEdit}
              onValueChange={(value) => {
                const next = value as PickerClass;
                setAssetClass(next);
                if (next !== "stock" && next !== "crypto" && next !== "etf") {
                  setFields(emptyGeneralizedFields);
                  setSelectedPositionId(assets.find((a) => a.asset_class === next && a.status === "active")?.id ?? "");
                  setIntent("new");
                }
              }}
            >
              <SelectTrigger aria-label={g.assetClassLabel}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="stock">{i18n.stock}</SelectItem>
                <SelectItem value="crypto">{i18n.cryptoAsset}</SelectItem>
                <SelectItem value="etf">{i18n.etf.title}</SelectItem>
                <SelectItem value="mutual_fund">{g.classes.mutual_fund}</SelectItem>
                <SelectItem value="bond">{g.classes.bond}</SelectItem>
                <SelectItem value="deposit">{g.classes.deposit}</SelectItem>
                <SelectItem value="gold">{g.classes.gold}</SelectItem>
                <SelectItem value="other">{g.classes.other}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <LegacyTradeForm
            key={`${assetClass}-${legacyEdit?.id ?? legacyHoldingId ?? "new"}`}
            kind={assetClass}
            mode={legacyEdit ? legacyEdit.type : (mode === "legacy-sell" || mode === "sell" ? "sell" : "buy")}
            holding={(assetClass === "stock" ? stocks.find(s => s.id === legacyHoldingId) : assetClass === "crypto" ? cryptos.find(c => c.id === legacyHoldingId) : etfs.find(e => e.id === legacyHoldingId)) ?? null}
            accounts={accounts}
            onDone={() => { onClose(); router.refresh(); }}
            onDirtyChange={setLegacyDirty}
            edit={legacyEdit}
          />
        </div>
      )}

      {step === "form" && assetClass && !(assetClass === "stock" || assetClass === "crypto" || assetClass === "etf") && (
        <form
          className="flex flex-col gap-3.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canSubmitForm) {
              toast.error(isEn ? "Check the amounts entered" : "Periksa nominal yang diisi");
              return;
            }
            if (!isSell && effectiveIntent === "new" && !name.trim()) {
              toast.error(isEn ? "Asset name is required" : "Nama aset wajib diisi");
              return;
            }
            if (!isSell && effectiveIntent === "new" && assetClass === "deposit" && fields.interestRate === "") {
              toast.error(isEn ? "Deposit interest rate is required" : "Bunga deposito wajib diisi");
              return;
            }
            if (!isSell && effectiveIntent === "new" && (assetClass === "deposit" || assetClass === "bond") && !fields.maturityDate) {
              toast.error(isEn ? "Maturity date is required" : "Tanggal jatuh tempo wajib diisi");
              return;
            }
            if (!effectiveSkipCash && !accountId) {
              toast.error(isEn ? "Select a funding account" : "Pilih akun pendanaan");
              return;
            }
            setStep("review");
          }}
        >
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-foreground-secondary">
                {g.assetClassLabel}
              </span>
              <FieldInfo text={g.fieldHints.assetClass} />
            </div>
            <Select
              value={assetClass}
              disabled={!!lockedAsset || mode === "sell" || mode === "topup"}
              onValueChange={(value) => {
                const next = value as PickerClass;
                if (next === assetClass) return;
                setAssetClass(next);
                if (next === "stock" || next === "crypto" || next === "etf") {
                  return;
                }
                setFields(emptyGeneralizedFields);
                setSelectedPositionId(
                  assets.find((a) => a.asset_class === next && a.status === "active")?.id ?? "",
                );
                setIntent("new");
              }}
            >
              <SelectTrigger aria-label={g.assetClassLabel}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="stock">{i18n.stock}</SelectItem>
                <SelectItem value="crypto">{i18n.cryptoAsset}</SelectItem>
                <SelectItem value="etf">{i18n.etf.title}</SelectItem>
                <SelectItem value="mutual_fund">{g.classes.mutual_fund}</SelectItem>
                <SelectItem value="bond">{g.classes.bond}</SelectItem>
                <SelectItem value="deposit">{g.classes.deposit}</SelectItem>
                <SelectItem value="gold">{g.classes.gold}</SelectItem>
                <SelectItem value="other">{g.classes.other}</SelectItem>
              </SelectContent>
            </Select>
          </div>


          {effectiveIntent === "new" && !isSell && (
            <>
              <Input
                label={g.name}
                labelExtra={<FieldInfo text={g.fieldHints.name} />}
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
              {assetClass === "mutual_fund" && (
                <Input
                  label={g.code}
                  labelExtra={<FieldInfo text={g.fieldHints.code} />}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder={isEn ? "e.g. RDPU-XXX" : "mis. RDPU-XXX"}
                />
              )}
              {assetClass === "bond" && (
                <>
                  <Input
                    label={isEn ? "Series / code" : "Seri / kode"}
                    labelExtra={<FieldInfo text={g.fieldHints.code} />}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder={isEn ? "e.g. ORI025 / FR0100" : "mis. ORI025 / FR0100"}
                  />
                  <Input
                    label={isEn ? "Distribution partner / platform" : "Mitra distribusi / platform"}
                    labelExtra={<FieldInfo text={isEn ? "Where you bought/hold this SBN/bond (e.g. Bibit, Bareksa, BCA, Mandiri Sekuritas). Optional." : "Tempat beli/simpan SBN/obligasi ini (mis. Bibit, Bareksa, BCA, Mandiri Sekuritas). Opsional."} />}
                    value={institution}
                    onChange={(e) => setInstitution(e.target.value)}
                    placeholder={isEn ? "e.g. Bibit, Bareksa" : "mis. Bibit, Bareksa"}
                  />
                </>
              )}
              {assetClass === "deposit" && (
                <Input
                  label={isEn ? "Issuing bank" : "Bank penerbit"}
                  labelExtra={<FieldInfo text={isEn ? "The bank that issued this time deposit." : "Bank yang menerbitkan deposito ini."} />}
                  value={institution}
                  onChange={(e) => setInstitution(e.target.value)}
                  placeholder={isEn ? "e.g. BCA, BRI, Seabank" : "mis. BCA, BRI, Seabank"}
                />
              )}
            </>
          )}

          {effectiveIntent === "topup" && topupAsset && (
            <div className="glass-soft rounded-xl px-3 py-2.5 text-xs font-bold text-foreground">
              {topupAsset.name}
            </div>
          )}

          {isSell && sellAsset ? (
            <div className="flex flex-col gap-3.5">
              {assetClass !== "deposit" && (
                <>
                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-bold text-foreground-secondary">
                      {g.sellPercent}
                    </span>
                    <PercentageSlider
                      value={sellPercent}
                      onChange={(pct) => {
                        setSellPercent(pct);
                        if (assetClass === "other") return;
                        const total = Number(sellAsset.quantity) || 0;
                        const nextQty = (total * pct) / 100;
                        setSellQuantity(String(nextQty));
                        const unit = parseAmt(sellUnitPrice);
                        if (unit > 0) {
                          const gross = assetClass === "bond" ? (nextQty * unit) / 100 : nextQty * unit;
                          setSellGross(String(roundMoney(gross, effectiveCurrency)));
                        }
                      }}
                    />
                  </div>
                  {assetClass !== "other" && (
                    <Input
                      label={
                        assetClass === "gold" ? (isEn ? "Grams sold" : "Gram dijual")
                          : assetClass === "bond" ? (isEn ? "Par sold (face value)" : "Nominal dijual (par)")
                          : assetClass === "mutual_fund" ? (isEn ? "Units sold (UP)" : "Unit dijual (UP)")
                          : g.sellQuantity
                      }
                      type="number"
                      step="any"
                      numberMode={assetClass === "bond" ? "currency" : "decimal"}
                      currency={assetClass === "bond" ? effectiveCurrency : undefined}
                      numberThousandsShortcuts={false}
                      min="0"
                      value={sellQuantity}
                      onChange={(e) => {
                        setSellQuantity(e.target.value);
                        const total = Number(sellAsset.quantity) || 0;
                        const typed = parseAmt(e.target.value);
                        if (total > 0 && typed >= 0) {
                          setSellPercent(Math.min(100, (typed / total) * 100));
                        }
                        const unit = parseAmt(sellUnitPrice);
                        if (unit > 0 && typed > 0) {
                          const gross = assetClass === "bond" ? (typed * unit) / 100 : typed * unit;
                          setSellGross(String(roundMoney(gross, effectiveCurrency)));
                        }
                      }}
                    />
                  )}
                </>
              )}

              {assetClass !== "other" && assetClass !== "deposit" && (
                <Input
                  label={
                    assetClass === "mutual_fund" ? (isEn ? "Redeem NAV" : "NAV redeem")
                      : assetClass === "gold" ? (isEn ? "Price per gram" : "Harga per gram")
                      : assetClass === "bond" ? (isEn ? "Price (% of par/face value)" : "Harga (% dari nilai nominal)")
                      : g.unitPrice
                  }
                  type="number"
                  step="any"
                  numberMode={assetClass === "bond" ? "decimal" : "currency"}
                  currency={assetClass === "bond" ? undefined : effectiveCurrency}
                  numberThousandsShortcuts={false}
                  min="0"
                  value={sellUnitPrice}
                  onChange={(e) => {
                    setSellUnitPrice(e.target.value);
                    const unit = parseAmt(e.target.value);
                    const qty = parseAmt(sellQuantity);
                    if (unit > 0 && qty > 0) {
                      const gross = assetClass === "bond" ? (qty * unit) / 100 : qty * unit;
                      setSellGross(String(roundMoney(gross, effectiveCurrency)));
                    }
                  }}
                />
              )}

              <Input
                label={g.sellGross}
                type="number"
                step="any"
                numberMode="currency"
                currency={effectiveCurrency}
                numberThousandsShortcuts={false}
                min="0"
                value={sellGross}
                onChange={(e) => {
                  setSellGross(e.target.value);
                  // keep manual gross, but don't back-derive unit price to avoid loops
                }}
                disabled={assetClass !== "other" && assetClass !== "deposit"}
              />
              <Input
                label={g.fee}
                type="number"
                step="any"
                numberMode="currency"
                currency={effectiveCurrency}
                numberThousandsShortcuts={false}
                min="0"
                value={fields.feeAmount}
                onChange={(e) => patchFields({ feeAmount: e.target.value })}
              />
              <div className="glass-soft flex flex-col gap-1 rounded-xl px-3 py-2.5 text-[11px] font-bold text-foreground">
                <span>
                  {g.proportionalCost}:{" "}
                  {fmtMoney(roundMoney(sellProportionalCost, effectiveCurrency), effectiveCurrency)}
                </span>
                <span>
                  {g.estPnl}:{" "}
                  {fmtMoney(roundMoney(sellEstPnl, effectiveCurrency), effectiveCurrency)}
                </span>
                <span>
                  {g.remaining}: {fmtRemaining(sellAsset, assetClass, sellQtyDerived, sellFraction)}
                </span>
              </div>
            </div>
          ) : effectiveIntent === "topup" ? (
            <div className="flex flex-col gap-3.5">
              {assetClass === "mutual_fund" && (
                <>
                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-bold text-foreground-secondary">{g.buyMode}</span>
                    <SegmentedSwitch
                      ariaLabel={g.buyMode}
                      layout="grid"
                      gridColumnsClassName="grid-cols-2"
                      containerClassName="glass-soft rounded-xl"
                      buttonClassName="min-h-9 px-2 py-2 text-xs"
                      value={fields.buyMode}
                      onChange={(value) => patchFields({ buyMode: value as GeneralizedFormFields["buyMode"] })}
                      options={[
                        { value: "nominal", label: g.buyModeNominal, ariaLabel: g.buyModeNominal },
                        { value: "quantity", label: g.buyModeQuantity, ariaLabel: g.buyModeQuantity },
                      ]}
                    />
                  </div>
                  <Input label={g.nav} labelExtra={<FieldInfo text={g.fieldHints.nav} />} type="number" step="any" numberMode="currency" currency={effectiveCurrency} numberThousandsShortcuts={false} min="0" value={fields.unitPrice} onChange={(e) => patchFields({ unitPrice: e.target.value })} />
                  {fields.buyMode === "nominal" ? (
                    <Input label={isEn ? `Amount (${effectiveCurrency})` : `Nominal (${effectiveCurrency})`} labelExtra={<FieldInfo text={g.fieldHints.amount} />} type="number" step="any" numberMode="currency" currency={effectiveCurrency} numberThousandsShortcuts={false} min="0" value={fields.grossAmount} onChange={(e) => patchFields({ grossAmount: e.target.value })} />
                  ) : (
                    <Input label={g.quantity} labelExtra={<FieldInfo text={isEn ? "Number of units to buy." : "Jumlah unit yang dibeli."} />} type="number" step="any" numberMode="decimal" numberThousandsShortcuts={false} min="0" value={fields.quantity} onChange={(e) => patchFields({ quantity: e.target.value })} />
                  )}
                </>
              )}
              {assetClass === "gold" && (
                <>
                  <Input label={g.grams} labelExtra={<FieldInfo text={isEn ? "Weight in grams." : "Berat dalam gram."} />} type="number" step="any" numberMode="decimal" numberThousandsShortcuts={false} min="0" value={fields.quantity} onChange={(e) => patchFields({ quantity: e.target.value })} />
                  <Input label={isEn ? "Price per gram" : "Harga per gram"} labelExtra={<FieldInfo text={g.fieldHints.gramPrice} />} type="number" step="any" numberMode="currency" currency={effectiveCurrency} numberThousandsShortcuts={false} min="0" value={fields.unitPrice} onChange={(e) => patchFields({ unitPrice: e.target.value })} />
                </>
              )}
              {assetClass === "bond" && (
                <>
                  <Input label={isEn ? `Face value / par (${effectiveCurrency})` : `Nilai nominal / par (${effectiveCurrency})`} labelExtra={<FieldInfo text={g.fieldHints.principal} />} type="number" step="any" numberMode="currency" currency={effectiveCurrency} numberThousandsShortcuts={false} min="0" value={fields.principalAmount} onChange={(e) => patchFields({ principalAmount: e.target.value })} />
                  <Input label={isEn ? "Price (% of par/face value)" : "Harga (% dari nilai nominal)"} labelExtra={<FieldInfo text={isEn ? "100 = at par (face value). 102 means 102% of face value." : "100 = at par (nilai nominal). 102 artinya 102% dari nilai nominal."} />} type="number" step="any" numberMode="decimal" numberThousandsShortcuts={false} min="0" value={fields.unitPrice} onChange={(e) => patchFields({ unitPrice: e.target.value })} placeholder="100" />
                </>
              )}
              {assetClass === "other" && (
                <Input label={isEn ? `Added amount (${effectiveCurrency})` : `Tambahan modal (${effectiveCurrency})`} labelExtra={<FieldInfo text={g.fieldHints.amount} />} type="number" step="any" numberMode="currency" currency={effectiveCurrency} numberThousandsShortcuts={false} min="0" value={fields.grossAmount} onChange={(e) => patchFields({ grossAmount: e.target.value })} />
              )}
              <Input label={g.fee} labelExtra={<FieldInfo text={g.fieldHints.fee} />} type="number" step="any" numberMode="currency" currency={effectiveCurrency} numberThousandsShortcuts={false} min="0" value={fields.feeAmount} onChange={(e) => patchFields({ feeAmount: e.target.value })} />
            </div>
          ) : (
            <GeneralizedFields
              assetClass={assetClass as GeneralizedAssetClass}
              fields={fields}
              onChange={patchFields}
              currencyLabel={effectiveCurrency}
              hideStartDate={assetClass === "deposit" || assetClass === "bond"}
            />
          )}

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-bold text-foreground-secondary">
              {assetClass === "deposit" || assetClass === "bond"
                ? (isSell
                    ? (isEn ? "Transaction date" : "Tanggal transaksi")
                    : (isEn ? "Placement date" : "Tanggal penempatan"))
                : g.eventDate}
            </span>
            <DatePicker
              value={eventDate}
              onChange={(v) => {
                setEventDate(v);
                if (!isSell && (assetClass === "deposit" || assetClass === "bond")) {
                  setFields((prev) => ({ ...prev, startDate: v }));
                }
              }}
            />
          </div>
          <button type="button" onClick={() => { if (showNotes) { setShowNotes(false); setNotes(""); } else setShowNotes(true); }} className="self-start text-[11px] font-bold text-foreground-secondary underline-offset-2 hover:text-foreground hover:underline">
            {showNotes ? (isEn ? "- Notes" : "- Catatan") : (isEn ? "+ Notes" : "+ Catatan")}
          </button>
          {showNotes && (
            <Input
              label={g.notes}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={isEn ? "Optional notes" : "Catatan opsional"}
            />
          )}

          <FundingAccountSelect
            accounts={accounts}
            accountId={accountId}
            onAccountChange={(id) => {
              setAccountId(id);
              const selected = accounts.find((a) => a.id === id);
              if (selected?.currency) setCurrency(selected.currency);
            }}
            skipCash={showSkipCashToggle ? skipCash : false}
            onSkipCashChange={setSkipCash}
            showCurrency={!assetForCurrency}
            currency={currency}
            onCurrencyChange={setCurrency}
            allowedTypes={["investment", "bank", "ewallet", "cash"]}
            accountLabel={isSell ? (isEn ? "Destination account" : "Akun penerima") : (isEn ? "Funding account" : "Sumber dana")}
            showSkipCash={showSkipCashToggle}
            skipHint={isSell ? undefined : g.skipCashHintBuySell}
          />

          <Button type="submit" className="min-h-11 w-full">
            {g.review}
          </Button>
        </form>
      )}

      {step === "review" && assetClass && (
        <TradeReviewStep
          backLabel={g.back}
          confirmLabel={g.confirm}
          busy={busy}
          onBack={() => setStep("form")}
          onConfirm={() => void submit()}
          rows={[
              {
                label: isSell ? (isEn ? "Destination account" : "Akun penerima") : g.fundingAccount,
                value: effectiveSkipCash
                  ? g.noCashImpact
                  : selectedAccount
                    ? `${selectedAccount.name} (${selectedAccount.currency})`
                    : "-",
              },
              {
                label: isSell ? g.sellGross : g.grossAmount,
                value: fmtMoney(
                  roundMoney(isSell ? sellGrossAmount : buyDerived.gross, effectiveCurrency),
                  effectiveCurrency,
                ),
                emphasized: true,
              },
              {
                label: g.fee,
                value: fmtMoney(roundMoney(fee, effectiveCurrency), effectiveCurrency),
              },
              ...(effectiveSkipCash
                ? [{ label: g.previewCashImpact, value: g.noCashImpact }]
                : selectedAccount && balanceAfterPreview !== null
                  ? [
                      {
                        label: g.balanceNow,
                        value: fmtMoney(
                          roundMoney(Number(selectedAccount.current_balance), effectiveCurrency),
                          effectiveCurrency,
                        ),
                      },
                      {
                        label: g.balanceAfter,
                        value: fmtMoney(
                          roundMoney(balanceAfterPreview, effectiveCurrency),
                          effectiveCurrency,
                        ),
                        emphasized: true,
                      },
                    ]
                  : []),
          ]}
        >
          {insufficientBalance && (
            <p className="rounded-xl border border-destructive/20 bg-destructive-muted p-2.5 text-[11px] font-bold text-destructive">
              {i18n.etf.insufficient}
            </p>
          )}
        </TradeReviewStep>
      )}
    </BottomSheet>
  );
}

function fmtRemaining(
  asset: EnrichedInvestmentAsset,
  assetClass: GeneralizedAssetClass,
  sellQty: number,
  sellFraction: number,
): string {
  if (assetClass === "deposit") return "0";
  if (assetClass === "other") {
    const remainPct = Math.max(0, (1 - sellFraction) * 100);
    return `${remainPct.toFixed(2)}%`;
  }
  const remain = Math.max(0, (Number(asset.quantity) || 0) - sellQty);
  return remain.toLocaleString("id-ID", { maximumFractionDigits: 4 });
}



