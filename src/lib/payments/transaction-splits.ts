/**
 * Pure split-payment helpers shared by Quick Add, the transaction edit form,
 * and the server actions. Amounts follow the same minor-unit rounding rule as
 * `roundMoney` in `lib/utils/currency-minor-unit` (half away from zero).
 * Minor-unit digits come from Intl so this module stays dependency-free and
 * importable from plain node tests.
 */

export interface PaymentSplitInput {
  accountId: string;
  amount: number;
}

/** Form-side leg: account may be unpicked and amount still being typed. */
export interface PaymentSplitDraft {
  accountId: string;
  amountStr: string;
}

/** UI cap on legs per transaction (the DB accepts up to 20 via API). */
export const MAX_PAYMENT_SPLIT_LEGS = 5;

const minorFactorCache = new Map<string, number>();

function minorFactor(currency?: string | null): number {
  const code = (currency || "IDR").toUpperCase();
  const cached = minorFactorCache.get(code);
  if (cached !== undefined) return cached;
  let digits = 2;
  try {
    digits =
      new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: code,
      }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    digits = 2;
  }
  const factor = 10 ** (Number.isInteger(digits) && digits >= 0 ? digits : 2);
  minorFactorCache.set(code, factor);
  return factor;
}

export function roundSplitMoney(
  amount: number | null | undefined,
  currency?: string | null,
): number {
  const value = Number(amount);
  if (!Number.isFinite(value)) return 0;
  const factor = minorFactor(currency);
  const scaled = Math.round(Math.abs(value) * factor + Number.EPSILON);
  return (value < 0 ? -scaled : scaled) / factor;
}

export function getSplitCurrencyMinorUnit(currency?: string | null): number {
  return Math.round(Math.log10(minorFactor(currency)));
}

export function parseLegAmount(amountStr: string): number {
  const value = parseFloat(amountStr);
  return Number.isFinite(value) ? value : 0;
}

export interface PaymentSplitSummary {
  allocated: number;
  remaining: number;
  isMatching: boolean;
  hasEmptyAccount: boolean;
  hasInvalidAmount: boolean;
  hasDuplicateAccount: boolean;
  /** Parsed, rounded legs in entry order (only meaningful when valid). */
  payments: PaymentSplitInput[];
}

export function summarizePaymentSplits(
  drafts: PaymentSplitDraft[],
  totalAmount: number,
  currency?: string | null,
): PaymentSplitSummary {
  const total = roundSplitMoney(totalAmount, currency);
  const payments: PaymentSplitInput[] = drafts.map((leg) => ({
    accountId: leg.accountId,
    amount: roundSplitMoney(parseLegAmount(leg.amountStr), currency),
  }));
  const allocated = roundSplitMoney(
    payments.reduce((sum, leg) => sum + leg.amount, 0),
    currency,
  );
  const seen = new Set<string>();
  let hasDuplicateAccount = false;
  for (const leg of drafts) {
    if (!leg.accountId) continue;
    if (seen.has(leg.accountId)) hasDuplicateAccount = true;
    seen.add(leg.accountId);
  }
  return {
    allocated,
    remaining: roundSplitMoney(total - allocated, currency),
    isMatching: allocated === total,
    hasEmptyAccount: drafts.some((leg) => !leg.accountId),
    hasInvalidAmount: payments.some((leg) => !(leg.amount > 0)),
    hasDuplicateAccount,
    payments,
  };
}

/** Remaining amount for a leg ("Sisa" button): total minus all other legs. */
export function computeRemainingForLeg(
  drafts: PaymentSplitDraft[],
  legIndex: number,
  totalAmount: number,
  currency?: string | null,
): number {
  const others = drafts.reduce((sum, leg, i) => {
    if (i === legIndex) return sum;
    return sum + roundSplitMoney(parseLegAmount(leg.amountStr), currency);
  }, 0);
  return Math.max(0, roundSplitMoney(totalAmount - others, currency));
}

export type PaymentSplitValidationError =
  | "needsAccount"
  | "duplicateAccount"
  | "invalidAmount"
  | "sumMismatch"
  | null;

export function getPaymentSplitValidationError(
  drafts: PaymentSplitDraft[],
  totalAmount: number,
  currency?: string | null,
): PaymentSplitValidationError {
  const summary = summarizePaymentSplits(drafts, totalAmount, currency);
  if (summary.hasEmptyAccount) return "needsAccount";
  if (summary.hasDuplicateAccount) return "duplicateAccount";
  if (summary.hasInvalidAmount) return "invalidAmount";
  if (!summary.isMatching) return "sumMismatch";
  return null;
}

export interface SplitBalanceAccountRef {
  id: string;
  name: string;
  currency: string;
  current_balance: number | string;
}

export interface SplitBalanceViolation {
  account: SplitBalanceAccountRef;
  /** Projected balance after applying new legs and reversing old legs. */
  projectedBalance: number;
}

/**
 * First account whose projected balance would go negative after replacing
 * `oldLegs` (already reflected in `current_balance`) with `legs`, or null.
 * Used for the client-side expense guard; the server re-checks authoritatively.
 */
export function findSplitBalanceViolation(params: {
  type: "income" | "expense";
  legs: PaymentSplitInput[];
  accounts: SplitBalanceAccountRef[];
  oldLegs?: PaymentSplitInput[];
  oldType?: "income" | "expense";
}): SplitBalanceViolation | null {
  const accountById = new Map(params.accounts.map((a) => [a.id, a]));
  const deltaByAccount = new Map<string, number>();
  const apply = (
    legs: PaymentSplitInput[],
    legType: "income" | "expense",
    sign: 1 | -1,
  ) => {
    for (const leg of legs) {
      const signed = (legType === "income" ? leg.amount : -leg.amount) * sign;
      deltaByAccount.set(
        leg.accountId,
        (deltaByAccount.get(leg.accountId) ?? 0) + signed,
      );
    }
  };
  // Reverse the old legs first, then apply the new ones.
  if (params.oldLegs?.length) {
    apply(params.oldLegs, params.oldType ?? params.type, -1);
  }
  apply(params.legs, params.type, 1);

  for (const [accountId, delta] of deltaByAccount) {
    const account = accountById.get(accountId);
    if (!account) continue;
    const current = Number(account.current_balance) || 0;
    const projected = roundSplitMoney(current + delta, account.currency);
    if (projected < 0) {
      return { account, projectedBalance: projected };
    }
  }
  return null;
}

export function paymentSplitsEqual(
  a: PaymentSplitInput[],
  b: PaymentSplitInput[],
  currency?: string | null,
): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (leg, i) =>
      leg.accountId === b[i].accountId &&
      roundSplitMoney(leg.amount, currency) ===
        roundSplitMoney(b[i].amount, currency),
  );
}
