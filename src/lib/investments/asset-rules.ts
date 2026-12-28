/**
 * Shared class × event × field matrix for generalized investment assets.
 *
 * Pure module (no Supabase/Next imports) so it can be imported by validation,
 * actions, Pocky tools, and node:test.
 *
 * Phase 0 decisions baked in:
 * - deposit payout frequency: at_maturity only (bond keeps all frequencies)
 * - buy fee is capitalized into cost basis (math); fee input allowed on buy/sell only
 * - deposit valuation = par/principal (accrued shown in UI, not stored as revalue)
 * - bond default valuation = last tx price (market/manual_unit), par_value only explicit
 * - mutual income = distribution, other = other income, gold no income
 * - deposit has no generic topup/sell; settlement is a full-close sell action
 */

import type { GeneralizedAssetClass, GeneralizedEventType } from "./asset-math";

export type { GeneralizedAssetClass, GeneralizedEventType };

export const GENERALIZED_ASSET_CLASSES = [
  "mutual_fund",
  "bond",
  "deposit",
  "gold",
  "other",
] as const satisfies readonly GeneralizedAssetClass[];

export const GENERALIZED_EVENT_TYPES = [
  "buy",
  "sell",
  "income",
  "revalue",
  "rollover",
] as const satisfies readonly GeneralizedEventType[];

export const GENERALIZED_VALUATION_MODES = [
  "spot_auto",
  "manual_unit",
  "manual_value",
  "par_value",
] as const;

export const GENERALIZED_PAYOUT_FREQUENCIES = [
  "monthly",
  "quarterly",
  "semiannual",
  "annual",
  "at_maturity",
] as const;

export type GeneralizedValuationMode = (typeof GENERALIZED_VALUATION_MODES)[number];
export type GeneralizedPayoutFrequency = (typeof GENERALIZED_PAYOUT_FREQUENCIES)[number];

/** Event types allowed to be recorded per class (including initial buy). */
export const ALLOWED_EVENT_TYPES_BY_CLASS: Record<
  GeneralizedAssetClass,
  readonly GeneralizedEventType[]
> = {
  mutual_fund: ["buy", "sell", "income", "revalue"],
  bond: ["buy", "sell", "income", "revalue"],
  deposit: ["buy", "sell", "income", "rollover"],
  gold: ["buy", "sell", "revalue"],
  other: ["buy", "sell", "income", "revalue"],
};

export function isEventTypeAllowed(
  assetClass: GeneralizedAssetClass,
  eventType: GeneralizedEventType,
): boolean {
  return (ALLOWED_EVENT_TYPES_BY_CLASS[assetClass] as readonly string[]).includes(eventType);
}

/** Human-ish reason key for UI/server messages (kept plain for server). */
export function eventTypeDisallowedReason(
  assetClass: GeneralizedAssetClass,
  eventType: GeneralizedEventType,
): string | null {
  if (isEventTypeAllowed(assetClass, eventType)) return null;
  if (eventType === "income" && assetClass === "gold") {
    return "Aset emas tidak memiliki transaksi pendapatan (income).";
  }
  if (eventType === "revalue" && assetClass === "deposit") {
    return "Deposito tidak memakai revaluasi harga. Nilainya mengikuti pokok/bunga.";
  }
  if (eventType === "rollover" && assetClass !== "deposit") {
    return "Rollover hanya berlaku untuk deposito.";
  }
  if (eventType === "sell" && assetClass === "deposit") {
    return "Deposito tidak dijual sebagian. Gunakan aksi Cairkan/Settle deposito.";
  }
  return `Jenis transaksi ${eventType} tidak berlaku untuk kelas aset ${assetClass}.`;
}

/** Payout frequency allowed per class. */
export function isPayoutFrequencyAllowed(
  assetClass: GeneralizedAssetClass,
  frequency: string | null | undefined,
): boolean {
  if (frequency == null || frequency === "") return true;
  if (assetClass === "bond") {
    return (GENERALIZED_PAYOUT_FREQUENCIES as readonly string[]).includes(frequency);
  }
  if (assetClass === "deposit") {
    // Phase 0: deposit payout at-maturity only.
    return frequency === "at_maturity";
  }
  return false;
}

export function allowedPayoutFrequenciesForClass(
  assetClass: GeneralizedAssetClass,
): readonly GeneralizedPayoutFrequency[] {
  if (assetClass === "bond") return GENERALIZED_PAYOUT_FREQUENCIES;
  if (assetClass === "deposit") return ["at_maturity"] as const;
  return [] as const;
}

export function isValuationModeAllowed(
  assetClass: GeneralizedAssetClass,
  mode: string | null | undefined,
): boolean {
  if (mode == null || mode === "") return true;
  switch (assetClass) {
    case "gold":
      return mode === "spot_auto" || mode === "manual_unit";
    case "mutual_fund":
      return mode === "manual_unit";
    case "bond":
      return mode === "par_value" || mode === "manual_unit";
    case "deposit":
      return mode === "par_value";
    case "other":
      return mode === "manual_value";
  }
}

export function defaultValuationModeForClass(
  assetClass: GeneralizedAssetClass,
): GeneralizedValuationMode {
  switch (assetClass) {
    case "gold":
      return "spot_auto";
    case "mutual_fund":
      return "manual_unit";
    case "bond":
      // Phase 0: default market/last tx price for bond.
      return "manual_unit";
    case "deposit":
      return "par_value";
    case "other":
      return "manual_value";
  }
}

/** Fields that are meaningful on the asset header per class. */
export const ASSET_HEADER_FIELDS_BY_CLASS = {
  mutual_fund: {
    subType: true, code: true, institution: true,
    principalAmount: false, interestRate: false, taxRate: false,
    startDate: false, maturityDate: false, payoutFrequency: false, isAro: false,
  },
  bond: {
    subType: true, code: true, institution: true,
    principalAmount: true, interestRate: true, taxRate: true,
    startDate: true, maturityDate: true, payoutFrequency: true, isAro: false,
  },
  deposit: {
    subType: false, code: false, institution: true,
    principalAmount: true, interestRate: true, taxRate: true,
    startDate: true, maturityDate: true, payoutFrequency: true, isAro: true,
  },
  gold: {
    subType: true, code: false, institution: false,
    principalAmount: false, interestRate: false, taxRate: false,
    startDate: false, maturityDate: false, payoutFrequency: false, isAro: false,
  },
  other: {
    subType: true, code: false, institution: false,
    principalAmount: false, interestRate: false, taxRate: false,
    startDate: false, maturityDate: false, payoutFrequency: false, isAro: false,
  },
} as const satisfies Record<GeneralizedAssetClass, Record<string, boolean>>;

export function classUsesPrincipal(assetClass: GeneralizedAssetClass): boolean {
  return assetClass === "bond" || assetClass === "deposit";
}
export function classUsesInterestRate(assetClass: GeneralizedAssetClass): boolean {
  return assetClass === "bond" || assetClass === "deposit";
}
export function classUsesMaturityDate(assetClass: GeneralizedAssetClass): boolean {
  return assetClass === "bond" || assetClass === "deposit";
}
export function classUsesAro(assetClass: GeneralizedAssetClass): boolean {
  return assetClass === "deposit";
}
export function classUsesQuantityUnits(assetClass: GeneralizedAssetClass): boolean {
  return assetClass === "mutual_fund" || assetClass === "gold" || assetClass === "bond";
}

/** Whether an event type may carry a fee. */
export function eventAllowsFee(eventType: GeneralizedEventType): boolean {
  return eventType === "buy" || eventType === "sell";
}
/** Whether an event type may carry tax amount. */
export function eventAllowsTax(eventType: GeneralizedEventType): boolean {
  return eventType === "income" || eventType === "rollover";
}

/**
 * Deposit sell is only valid as a full settlement (close). Generic partial/arbitrary
 * sells are rejected; the dedicated settle action uses the sell event type.
 */
export function isDepositSettlementSell(args: {
  quantityDelta: number;
  grossAmount: number;
  remainingPrincipal: number;
  remainingCostBasis: number;
}): boolean {
  const closesPosition = Math.abs(args.quantityDelta + 1) <= 1e-8 || Math.abs(args.quantityDelta) <= 1e-8;
  const basis = Math.max(0, args.remainingCostBasis, args.remainingPrincipal);
  // Gross may be less than principal (early settlement penalty) but must not exceed
  // principal/cost basis (which would smuggle interest into realized P&L).
  const grossOk = args.grossAmount >= 0 && args.grossAmount <= basis + 0.5;
  return closesPosition && grossOk;
}

/** Normalize nullable header field: return null when the class doesn't use it. */
export function normalizeHeaderForClass<T extends {
  assetClass: GeneralizedAssetClass;
  subType?: string | null;
  code?: string | null;
  institution?: string | null;
  principalAmount?: number | null;
  interestRate?: number | null;
  taxRate?: number | null;
  startDate?: string | null;
  maturityDate?: string | null;
  payoutFrequency?: string | null;
  isAro?: boolean;
}>(input: T) {
  const c = input.assetClass;
  const f = ASSET_HEADER_FIELDS_BY_CLASS[c];
  return {
    subType: f.subType ? (input.subType ?? null) : null,
    code: f.code ? (input.code?.trim() || null) : null,
    institution: f.institution ? (input.institution?.trim() || null) : null,
    principalAmount: f.principalAmount ? (input.principalAmount ?? null) : null,
    interestRate: f.interestRate ? (input.interestRate ?? null) : null,
    taxRate: f.taxRate ? (input.taxRate ?? null) : null,
    startDate: f.startDate ? (input.startDate ?? null) : null,
    maturityDate: f.maturityDate ? (input.maturityDate ?? null) : null,
    payoutFrequency: f.payoutFrequency ? (input.payoutFrequency ?? null) : null,
    isAro: f.isAro ? Boolean(input.isAro) : false,
  };
}

/** Default tax rate per class when not provided (bond/deposit have statutory defaults). */
export function defaultTaxRateForClass(assetClass: GeneralizedAssetClass): number {
  if (assetClass === "deposit") return 20;
  if (assetClass === "bond") return 10;
  return 0;
}
