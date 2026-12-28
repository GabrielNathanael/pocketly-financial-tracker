/**
 * Pure financial math, valuation, and chronological ledger replay for
 * generalized investment assets (mutual_fund, bond, deposit, gold, other).
 *
 * Kept free of Supabase/Next imports and `@/` aliases so `node --test`
 * can import it directly with `--experimental-strip-types`.
 */

export type GeneralizedAssetClass =
  | "mutual_fund"
  | "bond"
  | "deposit"
  | "gold"
  | "other";

export type GeneralizedValuationMode =
  | "spot_auto"
  | "manual_unit"
  | "manual_value"
  | "par_value";

export type GeneralizedPayoutFrequency =
  | "monthly"
  | "quarterly"
  | "semiannual"
  | "annual"
  | "at_maturity";

export type GeneralizedAssetStatus = "active" | "matured" | "closed";

export type GeneralizedEventType =
  | "buy"
  | "sell"
  | "income"
  | "revalue"
  | "rollover";

export const TROY_OUNCE_IN_GRAMS = 31.1034768;
export const ASSET_EPS = 1e-8;
export const STALE_PRICE_DAYS = 30;
export const MATURITY_WARNING_DAYS = 30;

export interface ReplayAssetEventInput {
  id: string;
  event_type: GeneralizedEventType;
  skip_cash_impact?: boolean;
  quantity_delta: number;
  unit_price: number;
  gross_amount: number;
  fee_amount: number;
  tax_amount: number;
  net_amount: number;
  event_date: string;
  created_at?: string;
  metadata?: Record<string, unknown> | null;
}

export interface ReplayComputedEventState {
  id: string;
  cost_basis_delta: number;
  realized_pnl: number;
}

export interface ReplayAssetResult {
  error: string | null;
  quantity: number;
  cost_basis: number;
  avg_unit_cost: number;
  principal_amount: number | null;
  current_unit_price: number | null;
  current_value: number;
  price_updated_at: string | null;
  valuation_mode: GeneralizedValuationMode;
  status: GeneralizedAssetStatus;
  total_passive_income: number;
  total_realized_pnl: number;
  total_fees: number;
  eventUpdates: ReplayComputedEventState[];
  latestRollover?: {
    start_date?: string;
    maturity_date?: string;
    interest_rate?: number;
    tax_rate?: number;
  };
}

export interface AssetValuationContext {
  spotGoldUsdPerOz?: number | null;
  spotGoldFetchedAt?: string | null;
  /** Converts an amount from `fromCurrency` to `toCurrency`. Returns null if FX unavailable. */
  convertCurrency?: (
    amount: number,
    fromCurrency: string,
    toCurrency: string,
  ) => number | null;
}

export interface AssetValuationResult {
  marketValueNative: number;
  costBasisNative: number;
  unrealizedPnlNative: number;
  unrealizedPnlPct: number | null;
  effectiveUnitPrice: number | null;
  valuationSource: "spot_auto" | "manual" | "par" | "cost_fallback";
  priceUpdatedAt: string | null;
}

/** Round to at most 8 decimal places to eliminate binary float noise. */
export function roundAssetQty(value: number, decimals = 8): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/** Calendar day difference (b - a) in days, DST-proof. */
export function diffIsoDateDays(a: string, b: string): number {
  const pa = a.slice(0, 10).split("-").map(Number);
  const pb = b.slice(0, 10).split("-").map(Number);
  if (
    pa.length !== 3 ||
    pb.length !== 3 ||
    pa.some(Number.isNaN) ||
    pb.some(Number.isNaN)
  ) {
    return 0;
  }
  return Math.round(
    (Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) /
      86_400_000,
  );
}

/** Add `months` calendar months to a YYYY-MM-DD date string, clamping end-of-month. */
export function addMonthsToIsoDate(dateStr: string, months: number): string {
  const parts = dateStr.slice(0, 10).split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr;
  const [y, m, d] = parts;
  const totalMonths = y * 12 + (m - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthZero = ((totalMonths % 12) + 12) % 12;
  const daysInTargetMonth = new Date(
    Date.UTC(targetYear, targetMonthZero + 1, 0),
  ).getUTCDate();
  const clampedDay = Math.min(d, daysInTargetMonth);
  return `${targetYear}-${String(targetMonthZero + 1).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}`;
}

/** Convert USD per troy ounce to target currency per gram. */
export function computeGoldPricePerGram(
  spotUsdPerOz: number,
  targetCurrency: string,
  convertCurrency?: (
    amount: number,
    fromCurrency: string,
    toCurrency: string,
  ) => number | null,
): number | null {
  if (!Number.isFinite(spotUsdPerOz) || spotUsdPerOz <= 0) return null;
  const usdPerGram = spotUsdPerOz / TROY_OUNCE_IN_GRAMS;
  const upper = targetCurrency.toUpperCase();
  if (upper === "USD") return usdPerGram;
  if (!convertCurrency) return null;
  const converted = convertCurrency(usdPerGram, "USD", upper);
  if (converted === null || !Number.isFinite(converted) || converted <= 0) {
    return null;
  }
  return converted;
}

/** Estimate gross, tax, and net interest for a deposit over [startDate, maturityDate]. */
export function estimateDepositInterest(params: {
  principal: number;
  annualRatePct: number;
  taxRatePct?: number;
  startDate: string;
  maturityDate: string;
  asOfDate?: string;
}): {
  totalDays: number;
  elapsedDays: number;
  grossTotal: number;
  taxTotal: number;
  netTotal: number;
  netAccruedToDate: number;
  maturityPayoutTotal: number;
} {
  const principal = Math.max(0, Number(params.principal) || 0);
  const rate = Math.max(0, Number(params.annualRatePct) || 0);
  const taxPct = Math.min(100, Math.max(0, Number(params.taxRatePct ?? 20) || 0));
  const totalDays = Math.max(0, diffIsoDateDays(params.startDate, params.maturityDate));
  const rawElapsed = params.asOfDate
    ? diffIsoDateDays(params.startDate, params.asOfDate)
    : totalDays;
  const elapsedDays = Math.min(totalDays, Math.max(0, rawElapsed));

  const grossTotal = principal * (rate / 100) * (totalDays / 365);
  const taxTotal = grossTotal * (taxPct / 100);
  const netTotal = Math.max(0, grossTotal - taxTotal);

  const grossAccrued = principal * (rate / 100) * (elapsedDays / 365);
  const netAccruedToDate = Math.max(0, grossAccrued * (1 - taxPct / 100));

  return {
    totalDays,
    elapsedDays,
    grossTotal,
    taxTotal,
    netTotal,
    netAccruedToDate,
    maturityPayoutTotal: principal + netTotal,
  };
}

/** Estimate periodic gross, tax, and net coupon for SBN / bonds. */
export function estimateBondCoupon(params: {
  faceValue: number;
  couponRatePct: number;
  taxRatePct?: number;
  payoutFrequency?: GeneralizedPayoutFrequency | null;
  /** Required for at_maturity so total coupon uses full tenor, not 1 year. */
  startDate?: string | null;
  maturityDate?: string | null;
}): {
  periodsPerYear: number;
  grossPerPeriod: number;
  taxPerPeriod: number;
  netPerPeriod: number;
  annualNetCoupon: number;
  /** Total gross coupon over the full tenor (equals annualGross for 1y periodic). */
  totalGrossCoupon: number;
  /** Total net coupon over the full tenor. */
  totalNetCoupon: number;
  tenorDays: number | null;
} {
  const faceValue = Math.max(0, Number(params.faceValue) || 0);
  const couponRate = Math.max(0, Number(params.couponRatePct) || 0);
  const taxPct = Math.min(100, Math.max(0, Number(params.taxRatePct ?? 10) || 0));

  const freq = params.payoutFrequency ?? "monthly";
  const periodsPerYear =
    freq === "monthly"
      ? 12
      : freq === "quarterly"
        ? 4
        : freq === "semiannual"
          ? 2
          : 1;

  const annualGross = faceValue * (couponRate / 100);
  const tenorDays =
    params.startDate && params.maturityDate
      ? Math.max(0, diffIsoDateDays(params.startDate, params.maturityDate))
      : null;

  if (freq === "at_maturity") {
    // At-maturity pays once for the full tenor (not 1-year worth).
    const years = tenorDays !== null ? tenorDays / 365 : 1;
    const grossTotal = faceValue * (couponRate / 100) * years;
    const taxTotal = grossTotal * (taxPct / 100);
    const netTotal = Math.max(0, grossTotal - taxTotal);
    return {
      periodsPerYear: 1,
      grossPerPeriod: grossTotal,
      taxPerPeriod: taxTotal,
      netPerPeriod: netTotal,
      annualNetCoupon: Math.max(0, annualGross * (1 - taxPct / 100)),
      totalGrossCoupon: grossTotal,
      totalNetCoupon: netTotal,
      tenorDays,
    };
  }

  const grossPerPeriod = annualGross / periodsPerYear;
  const taxPerPeriod = grossPerPeriod * (taxPct / 100);
  const netPerPeriod = Math.max(0, grossPerPeriod - taxPerPeriod);
  const annualNetCoupon = Math.max(0, annualGross * (1 - taxPct / 100));
  const totalGrossCoupon =
    tenorDays !== null ? annualGross * (tenorDays / 365) : annualGross;
  const totalNetCoupon =
    tenorDays !== null
      ? Math.max(0, totalGrossCoupon * (1 - taxPct / 100))
      : annualNetCoupon;

  return {
    periodsPerYear,
    grossPerPeriod,
    taxPerPeriod,
    netPerPeriod,
    annualNetCoupon,
    totalGrossCoupon,
    totalNetCoupon,
    tenorDays,
  };
}

/**
 * Chronological ledger replay for generalized investment assets.
 * Re-derives quantity, remaining cost_basis, avg_unit_cost, principal_amount,
 * latest valuation snapshot, status, and per-event cost_basis_delta / realized_pnl.
 */
export function replayAssetEvents(
  assetClass: GeneralizedAssetClass,
  events: ReplayAssetEventInput[],
  initialContext?: {
    valuationMode?: GeneralizedValuationMode;
    currentUnitPrice?: number | null;
    currentValue?: number;
    priceUpdatedAt?: string | null;
    maturityDate?: string | null;
    todayDate?: string | null;
  },
): ReplayAssetResult {
  const ordered = [...events].sort(
    (a, b) =>
      String(a.event_date).localeCompare(String(b.event_date)) ||
      String(a.created_at || "").localeCompare(String(b.created_at || "")) ||
      String(a.id).localeCompare(String(b.id)),
  );

  let quantity = 0;
  let costBasis = 0;
  let principalAmount: number | null =
    assetClass === "deposit" || assetClass === "bond" ? 0 : null;
  let currentUnitPrice: number | null = initialContext?.currentUnitPrice ?? null;
  let currentValue = Number(initialContext?.currentValue ?? 0) || 0;
  let priceUpdatedAt: string | null = initialContext?.priceUpdatedAt ?? null;
  let hasExplicitValuation = false;
  let totalPassiveIncome = 0;
  let totalRealizedPnl = 0;
  let totalFees = 0;
  let latestRollover: ReplayAssetResult["latestRollover"];
  const eventUpdates: ReplayComputedEventState[] = [];

  for (const ev of ordered) {
    const qtyDelta = Number(ev.quantity_delta) || 0;
    const unitPrice = Number(ev.unit_price) || 0;
    const gross = Number(ev.gross_amount) || 0;
    const fee = Number(ev.fee_amount) || 0;
    const net = Number(ev.net_amount) || 0;
    totalFees += fee;

    if (ev.event_type === "buy") {
      if (assetClass === "deposit") {
        const addedPrincipal = gross;
        const buyCost = gross + fee; // fee capitalized into cost basis
        quantity = 1;
        costBasis += buyCost;
        // Principal tracks the deposited face amount (not fees).
        principalAmount = (principalAmount ?? 0) + addedPrincipal;
        currentValue = costBasis;
        eventUpdates.push({
          id: ev.id,
          cost_basis_delta: buyCost,
          realized_pnl: 0,
        });
      } else if (assetClass === "bond") {
        const parAdded = qtyDelta > 0 ? qtyDelta : gross;
        const buyCost = gross + fee; // fee capitalized into cost basis (Fase 1)
        quantity += parAdded;
        costBasis += buyCost;
        principalAmount = (principalAmount ?? 0) + parAdded;
        if (!hasExplicitValuation) {
          // Default bond valuation follows the last transaction price (market),
          // unless the asset is explicitly set to par_value (hold-to-maturity).
          currentUnitPrice = unitPrice > 0 ? unitPrice : 100;
          const explicitPar = initialContext?.valuationMode === "par_value";
          currentValue = explicitPar
            ? quantity
            : quantity * ((currentUnitPrice || 100) / 100);
        }
        eventUpdates.push({
          id: ev.id,
          cost_basis_delta: buyCost,
          realized_pnl: 0,
        });
      } else if (assetClass === "other") {
        const buyCost = gross + fee; // fee capitalized into cost basis
        quantity = 1;
        costBasis += buyCost;
        if (!hasExplicitValuation) {
          currentValue += buyCost;
        }
        eventUpdates.push({
          id: ev.id,
          cost_basis_delta: buyCost,
          realized_pnl: 0,
        });
      } else {
        // mutual_fund & gold (unit-based)
        const unitsAdded =
          qtyDelta > 0
            ? qtyDelta
            : unitPrice > 0
              ? gross / unitPrice
              : gross;
        const buyCost = gross + fee; // fee capitalized into cost basis
        quantity += unitsAdded;
        costBasis += buyCost;
        if (!hasExplicitValuation && unitPrice > 0) {
          currentUnitPrice = unitPrice;
          priceUpdatedAt = ev.event_date;
        }
        eventUpdates.push({
          id: ev.id,
          cost_basis_delta: buyCost,
          realized_pnl: 0,
        });
      }
      continue;
    }

    if (ev.event_type === "sell") {
      if (assetClass === "deposit") {
        if (costBasis <= ASSET_EPS && (principalAmount ?? 0) <= ASSET_EPS) {
          return {
            error: "Deposito sudah dicairkan atau belum memiliki pokok aktif.",
            quantity,
            cost_basis: costBasis,
            avg_unit_cost: 0,
            principal_amount: principalAmount,
            current_unit_price: currentUnitPrice,
            current_value: currentValue,
            price_updated_at: priceUpdatedAt,
            valuation_mode: (initialContext?.valuationMode ?? "par_value") as GeneralizedValuationMode,
            status: "closed",
            total_passive_income: totalPassiveIncome,
            total_realized_pnl: totalRealizedPnl,
            total_fees: totalFees,
            eventUpdates,
            latestRollover,
          };
        }
        const closedCost = costBasis;
        // Deposit settlement returns principal; interest must be recorded as an
        // income event. Never turn bundled interest into trading realized gain.
        const realized = Math.min(0, gross - fee - closedCost);
        costBasis = 0;
        principalAmount = 0;
        quantity = 0;
        currentValue = 0;
        totalRealizedPnl += realized;
        eventUpdates.push({
          id: ev.id,
          cost_basis_delta: -closedCost,
          realized_pnl: realized,
        });
      } else if (assetClass === "other") {
        if (costBasis <= ASSET_EPS && currentValue <= ASSET_EPS) {
          return {
            error: "Posisi aset sudah ditutup pada tanggal transaksi.",
            quantity,
            cost_basis: costBasis,
            avg_unit_cost: 0,
            principal_amount: principalAmount,
            current_unit_price: currentUnitPrice,
            current_value: currentValue,
            price_updated_at: priceUpdatedAt,
            valuation_mode: (initialContext?.valuationMode ?? "par_value") as GeneralizedValuationMode,
            status: "closed",
            total_passive_income: totalPassiveIncome,
            total_realized_pnl: totalRealizedPnl,
            total_fees: totalFees,
            eventUpdates,
            latestRollover,
          };
        }
        // Prefer quantity_delta (the value the edit action persists) over
        // metadata.sellFraction which may be stale after an edit.
        const absQty = Math.abs(qtyDelta);
        const metaFraction =
          ev.metadata && typeof ev.metadata.sellFraction === "number"
            ? Math.min(1, Math.max(0, ev.metadata.sellFraction))
            : null;
        const sellFraction =
          absQty > ASSET_EPS && absQty <= 1 + ASSET_EPS
            ? Math.min(1, absQty)
            : metaFraction ?? 1;
        const proportionalCost = costBasis * sellFraction;
        const realized = gross - fee - proportionalCost;
        costBasis = Math.max(0, costBasis - proportionalCost);
        currentValue = Math.max(0, currentValue * (1 - sellFraction));
        if (sellFraction >= 1 - ASSET_EPS || costBasis <= ASSET_EPS) {
          costBasis = 0;
          currentValue = 0;
          quantity = 0;
        }
        totalRealizedPnl += realized;
        eventUpdates.push({
          id: ev.id,
          cost_basis_delta: -proportionalCost,
          realized_pnl: realized,
        });
      } else {
        // mutual_fund, gold, bond (unit / par proportional)
        const soldUnits = Math.abs(qtyDelta);
        if (soldUnits <= 0) {
          return {
            error: "Jumlah unit/nominal jual harus lebih besar dari 0.",
            quantity,
            cost_basis: costBasis,
            avg_unit_cost: quantity > 0 ? costBasis / quantity : 0,
            principal_amount: principalAmount,
            current_unit_price: currentUnitPrice,
            current_value: currentValue,
            price_updated_at: priceUpdatedAt,
            valuation_mode: (initialContext?.valuationMode ?? "par_value") as GeneralizedValuationMode,
            status: quantity > ASSET_EPS ? "active" : "closed",
            total_passive_income: totalPassiveIncome,
            total_realized_pnl: totalRealizedPnl,
            total_fees: totalFees,
            eventUpdates,
            latestRollover,
          };
        }
        if (soldUnits > quantity + ASSET_EPS) {
          return {
            error:
              "Perubahan ini membuat jumlah jual melebihi kepemilikan pada tanggal transaksi.",
            quantity,
            cost_basis: costBasis,
            avg_unit_cost: quantity > 0 ? costBasis / quantity : 0,
            principal_amount: principalAmount,
            current_unit_price: currentUnitPrice,
            current_value: currentValue,
            price_updated_at: priceUpdatedAt,
            valuation_mode: (initialContext?.valuationMode ?? "par_value") as GeneralizedValuationMode,
            status: quantity > ASSET_EPS ? "active" : "closed",
            total_passive_income: totalPassiveIncome,
            total_realized_pnl: totalRealizedPnl,
            total_fees: totalFees,
            eventUpdates,
            latestRollover,
          };
        }
        const ratio = quantity > 0 ? Math.min(1, soldUnits / quantity) : 0;
        const proportionalCost = costBasis * ratio;
        const realized = gross - fee - proportionalCost;
        quantity = Math.max(0, quantity - soldUnits);
        costBasis = Math.max(0, costBasis - proportionalCost);
        if (quantity <= ASSET_EPS) {
          quantity = 0;
          costBasis = 0;
        }
        if (assetClass === "bond") {
          principalAmount = quantity;
        }
        totalRealizedPnl += realized;
        eventUpdates.push({
          id: ev.id,
          cost_basis_delta: -proportionalCost,
          realized_pnl: realized,
        });
      }
      continue;
    }

    if (ev.event_type === "income") {
      if ((assetClass as GeneralizedAssetClass) === "gold") {
        return {
          error: "Income tidak didukung untuk aset emas.",
          quantity,
          cost_basis: costBasis,
          avg_unit_cost: assetClass === "bond" ? ((principalAmount ?? 0) > 0 ? (costBasis / (principalAmount ?? 1)) * 100 : 0) : quantity > ASSET_EPS ? costBasis / quantity : 0,
          principal_amount: principalAmount,
          current_unit_price: currentUnitPrice,
          current_value: currentValue,
          price_updated_at: priceUpdatedAt,
          valuation_mode: (initialContext?.valuationMode ?? "par_value") as GeneralizedValuationMode,
          status: quantity > ASSET_EPS ? "active" : "closed",
          total_passive_income: totalPassiveIncome,
          total_realized_pnl: totalRealizedPnl,
          total_fees: totalFees,
          eventUpdates,
          latestRollover,
        };
      }
      const incomeNet = net > 0 ? net : Math.max(0, gross - fee - (Number(ev.tax_amount) || 0));
      totalPassiveIncome += incomeNet;
      eventUpdates.push({
        id: ev.id,
        cost_basis_delta: 0,
        realized_pnl: incomeNet,
      });
      continue;
    }

    if (ev.event_type === "revalue") {
      if ((assetClass as GeneralizedAssetClass) === "deposit") {
        return {
          error: "Revaluasi tidak didukung untuk deposito.",
          quantity,
          cost_basis: costBasis,
          avg_unit_cost: assetClass === "bond" ? ((principalAmount ?? 0) > 0 ? (costBasis / (principalAmount ?? 1)) * 100 : 0) : quantity > ASSET_EPS ? costBasis / quantity : 0,
          principal_amount: principalAmount,
          current_unit_price: currentUnitPrice,
          current_value: currentValue,
          price_updated_at: priceUpdatedAt,
          valuation_mode: (initialContext?.valuationMode ?? "par_value") as GeneralizedValuationMode,
          status: quantity > ASSET_EPS ? "active" : "closed",
          total_passive_income: totalPassiveIncome,
          total_realized_pnl: totalRealizedPnl,
          total_fees: totalFees,
          eventUpdates,
          latestRollover,
        };
      }
      hasExplicitValuation = true;
      priceUpdatedAt = ev.event_date;
      if (assetClass === "other") {
        currentValue = gross;
      } else {
        const nextPrice = unitPrice > 0 ? unitPrice : gross;
        currentUnitPrice = nextPrice;
        if (assetClass === "bond") {
          currentValue = quantity * (nextPrice / 100);
        } else {
          currentValue = quantity * nextPrice;
        }
      }
      eventUpdates.push({
        id: ev.id,
        cost_basis_delta: 0,
        realized_pnl: 0,
      });
      continue;
    }

    if (ev.event_type === "rollover") {
      if (assetClass !== "deposit") {
        return {
          error: "Rollover hanya didukung untuk deposito.",
          quantity,
          cost_basis: costBasis,
          avg_unit_cost: assetClass === "bond" ? ((principalAmount ?? 0) > 0 ? (costBasis / (principalAmount ?? 1)) * 100 : 0) : quantity > ASSET_EPS ? costBasis / quantity : 0,
          principal_amount: principalAmount,
          current_unit_price: currentUnitPrice,
          current_value: currentValue,
          price_updated_at: priceUpdatedAt,
          valuation_mode: (initialContext?.valuationMode ?? "par_value") as GeneralizedValuationMode,
          status: quantity > ASSET_EPS ? "active" : "closed",
          total_passive_income: totalPassiveIncome,
          total_realized_pnl: totalRealizedPnl,
          total_fees: totalFees,
          eventUpdates,
          latestRollover,
        };
      }
      const capitalized = net > 0 ? net : 0;
      if (capitalized > 0) {
        costBasis += capitalized;
        if (principalAmount !== null) {
          principalAmount += capitalized;
        }
        currentValue = costBasis;
        totalPassiveIncome += capitalized;
      }
      if (ev.metadata) {
        latestRollover = {
          start_date:
            typeof ev.metadata.newStartDate === "string"
              ? ev.metadata.newStartDate
              : undefined,
          maturity_date:
            typeof ev.metadata.newMaturityDate === "string"
              ? ev.metadata.newMaturityDate
              : undefined,
          interest_rate:
            typeof ev.metadata.newInterestRate === "number"
              ? ev.metadata.newInterestRate
              : undefined,
          tax_rate:
            typeof ev.metadata.newTaxRate === "number"
              ? ev.metadata.newTaxRate
              : undefined,
        };
      }
      eventUpdates.push({
        id: ev.id,
        cost_basis_delta: capitalized,
        realized_pnl: capitalized,
      });
    }
  }

  const avgUnitCost =
    assetClass === "bond"
      ? (principalAmount ?? 0) > 0
        ? (costBasis / (principalAmount ?? 1)) * 100
        : 0
      : quantity > ASSET_EPS
        ? costBasis / quantity
        : 0;

  let status: GeneralizedAssetStatus = "active";
  if (
    ordered.length > 0 &&
    costBasis <= ASSET_EPS &&
    quantity <= ASSET_EPS &&
    (principalAmount === null || principalAmount <= ASSET_EPS)
  ) {
    status = "closed";
  } else if (
    (assetClass === "deposit" || assetClass === "bond") &&
    initialContext?.maturityDate &&
    initialContext?.todayDate
  ) {
    const effectiveMaturity =
      latestRollover?.maturity_date ?? initialContext.maturityDate;
    if (diffIsoDateDays(initialContext.todayDate, effectiveMaturity) < 0) {
      status = "matured";
    }
  }

  // Derive valuation mode from class + manual revalue events (no user-facing mode toggle).
  let valuationMode: GeneralizedValuationMode =
    initialContext?.valuationMode ?? (assetClass === "deposit" ? "par_value" : assetClass === "gold" ? "spot_auto" : assetClass === "bond" ? "manual_unit" : assetClass === "mutual_fund" ? "manual_unit" : "manual_value");
  if (assetClass === "deposit") {
    valuationMode = "par_value";
  } else if (assetClass === "bond") {
    // Par value is only used when explicitly selected (hold-to-maturity).
    // Default: market price from the last transaction/revalue.
    const explicitPar = initialContext?.valuationMode === "par_value" && !hasExplicitValuation;
    if (explicitPar) {
      valuationMode = "par_value";
    } else if (currentUnitPrice && currentUnitPrice > 0) {
      valuationMode = "manual_unit";
    } else {
      valuationMode = "par_value";
    }
  } else if (assetClass === "mutual_fund") {
    valuationMode = "manual_unit";
  } else if (assetClass === "gold") {
    // Respect explicit manual mode; "Refresh spot" resets mode to spot_auto.
    valuationMode = initialContext?.valuationMode === "manual_unit" ? "manual_unit" : "spot_auto";
  } else {
    valuationMode = "manual_value";
  }

  if (assetClass === "mutual_fund" || assetClass === "gold") {
    if (currentUnitPrice && currentUnitPrice > 0) {
      currentValue = quantity * currentUnitPrice;
    } else {
      currentValue = costBasis;
    }
  } else if (assetClass === "bond") {
    if (valuationMode === "manual_unit" && currentUnitPrice && currentUnitPrice > 0) {
      currentValue = (principalAmount ?? quantity) * (currentUnitPrice / 100);
    } else {
      currentValue = principalAmount ?? costBasis;
    }
  } else if (assetClass === "deposit") {
    currentValue = principalAmount ?? costBasis;
  }

  return {
    error: null,
    quantity: roundAssetQty(quantity),
    cost_basis: costBasis,
    avg_unit_cost: avgUnitCost,
    principal_amount: principalAmount,
    current_unit_price: currentUnitPrice,
    current_value: currentValue,
    price_updated_at: priceUpdatedAt,
    valuation_mode: valuationMode,
    status,
    total_passive_income: totalPassiveIncome,
    total_realized_pnl: totalRealizedPnl,
    total_fees: totalFees,
    eventUpdates,
    latestRollover,
  };
}

/**
 * Compute live/current valuation for a persisted `investment_assets` row.
 */
export function computeAssetValuation(
  asset: {
    asset_class: GeneralizedAssetClass;
    currency: string;
    quantity: number;
    cost_basis: number;
    valuation_mode: GeneralizedValuationMode;
    current_unit_price: number | null;
    current_value: number;
    price_updated_at: string | null;
    principal_amount: number | null;
  },
  ctx?: AssetValuationContext,
): AssetValuationResult {
  const cost = Number(asset.cost_basis) || 0;
  const qty = Number(asset.quantity) || 0;
  const unitPrice =
    asset.current_unit_price !== null && asset.current_unit_price !== undefined
      ? Number(asset.current_unit_price)
      : null;

  let marketValueNative = cost;
  let effectiveUnitPrice: number | null = unitPrice;
  let valuationSource: AssetValuationResult["valuationSource"] = "cost_fallback";
  let priceUpdatedAt = asset.price_updated_at;

  if (asset.asset_class === "gold") {
    if (
      asset.valuation_mode === "spot_auto" &&
      ctx?.spotGoldUsdPerOz &&
      ctx.spotGoldUsdPerOz > 0
    ) {
      const spotPerGram = computeGoldPricePerGram(
        ctx.spotGoldUsdPerOz,
        asset.currency || "IDR",
        ctx.convertCurrency,
      );
      if (spotPerGram !== null && qty > 0) {
        marketValueNative = qty * spotPerGram;
        effectiveUnitPrice = spotPerGram;
        valuationSource = "spot_auto";
        priceUpdatedAt = ctx.spotGoldFetchedAt ?? priceUpdatedAt;
      }
    }
    if (valuationSource === "cost_fallback" && unitPrice && unitPrice > 0 && qty > 0) {
      marketValueNative = qty * unitPrice;
      effectiveUnitPrice = unitPrice;
      valuationSource = "manual";
    }
  } else if (asset.asset_class === "mutual_fund") {
    if (unitPrice && unitPrice > 0 && qty > 0) {
      marketValueNative = qty * unitPrice;
      effectiveUnitPrice = unitPrice;
      valuationSource = "manual";
    }
  } else if (asset.asset_class === "deposit") {
    marketValueNative = Number(asset.principal_amount ?? cost) || 0;
    valuationSource = "par";
  } else if (asset.asset_class === "bond") {
    const par = Number(asset.principal_amount ?? qty ?? cost) || 0;
    if (asset.valuation_mode === "manual_unit" && unitPrice && unitPrice > 0) {
      marketValueNative = par * (unitPrice / 100);
      effectiveUnitPrice = unitPrice;
      valuationSource = "manual";
    } else {
      marketValueNative = par;
      valuationSource = "par";
    }
  } else {
    // other
    const snap = Number(asset.current_value);
    if (Number.isFinite(snap) && snap >= 0 && (asset.price_updated_at || snap > 0)) {
      marketValueNative = snap;
      valuationSource = "manual";
    }
  }

  const unrealizedPnlNative = marketValueNative - cost;
  const unrealizedPnlPct = cost > 0 ? (unrealizedPnlNative / cost) * 100 : null;

  return {
    marketValueNative,
    costBasisNative: cost,
    unrealizedPnlNative,
    unrealizedPnlPct,
    effectiveUnitPrice,
    valuationSource,
    priceUpdatedAt,
  };
}

/** True when a manual valuation/price hasn't been updated for > `maxAgeDays`. */
export function isManualPriceStale(
  priceUpdatedAt: string | null | undefined,
  todayDate: string,
  maxAgeDays = STALE_PRICE_DAYS,
): boolean {
  if (!priceUpdatedAt) return true;
  const ageDays = diffIsoDateDays(priceUpdatedAt.slice(0, 10), todayDate);
  return ageDays > maxAgeDays;
}

/** Days until maturity (negative = overdue). Null when no maturityDate. */
export function getMaturityDaysLeft(
  maturityDate: string | null | undefined,
  todayDate: string,
): number | null {
  if (!maturityDate) return null;
  return diffIsoDateDays(todayDate, maturityDate.slice(0, 10));
}
