import { roundMoney } from "@/lib/utils/currency";

/**
 * Pure helpers for debt/receivable obligations: schedule generation,
 * FIFO payment allocation, derived installment status, aging buckets,
 * per-counterparty grouping and payoff simulation.
 *
 * Money semantics (kept consistent with the ledger):
 * - `debts.remaining_amount` = remaining PRINCIPAL only.
 * - Interest/fee live on the schedule rows; the total still owed is
 *   principal remaining + unpaid interest + unpaid fee.
 * - Payments allocate FIFO (oldest installment first), and within an
 *   installment interest -> fee -> principal.
 */

export type DebtScheduleFrequency = "monthly" | "weekly" | "biweekly";

/** Unit of a (possibly custom) schedule interval: every N days/weeks/months. */
export type DebtScheduleIntervalUnit = "day" | "week" | "month";

export interface ScheduleInterval {
  count: number;
  unit: DebtScheduleIntervalUnit;
}

/** Max interval count per unit (mirrors the action/Zod validation ranges). */
export const SCHEDULE_INTERVAL_MAX: Record<DebtScheduleIntervalUnit, number> = {
  day: 90,
  week: 26,
  month: 12,
};

export function isValidScheduleInterval(
  interval: ScheduleInterval,
): boolean {
  return (
    Number.isInteger(interval.count) &&
    interval.count >= 1 &&
    interval.count <= SCHEDULE_INTERVAL_MAX[interval.unit]
  );
}

/** Legacy preset name -> interval (monthly=1mo, weekly=1wk, biweekly=2wk). */
export function intervalFromLegacyFrequency(
  frequency: string | null | undefined,
): ScheduleInterval {
  switch (frequency) {
    case "weekly":
      return { count: 1, unit: "week" };
    case "biweekly":
      return { count: 2, unit: "week" };
    default:
      return { count: 1, unit: "month" };
  }
}

export interface ScheduleIntervalSource {
  schedule_interval_count?: number | string | null;
  schedule_interval_unit?: string | null;
  schedule_frequency?: string | null;
}

/**
 * Resolve the effective schedule interval for a debt row. Prefers the
 * migration-042 interval columns; falls back to the legacy preset column
 * for rows written before it (or fetched from a pre-migration database).
 */
export function resolveScheduleInterval(
  source: ScheduleIntervalSource | null | undefined,
): ScheduleInterval {
  const unit = source?.schedule_interval_unit;
  const rawCount = Number(source?.schedule_interval_count);
  if (
    (unit === "day" || unit === "week" || unit === "month") &&
    Number.isFinite(rawCount) &&
    rawCount >= 1
  ) {
    const count = Math.min(
      SCHEDULE_INTERVAL_MAX[unit],
      Math.max(1, Math.floor(rawCount)),
    );
    return { count, unit };
  }
  return intervalFromLegacyFrequency(source?.schedule_frequency);
}

/** Interval -> legacy preset name, or "custom" when it is not a preset. */
export function scheduleIntervalToLegacyFrequency(
  interval: ScheduleInterval,
): DebtScheduleFrequency | "custom" {
  if (interval.unit === "month" && interval.count === 1) return "monthly";
  if (interval.unit === "week" && interval.count === 1) return "weekly";
  if (interval.unit === "week" && interval.count === 2) return "biweekly";
  return "custom";
}

function normalizeInterval(
  input: ScheduleInterval | DebtScheduleFrequency | string | null | undefined,
): ScheduleInterval {
  if (input && typeof input === "object") {
    const unit = input.unit;
    if (unit === "day" || unit === "week" || unit === "month") {
      const count = Math.min(
        SCHEDULE_INTERVAL_MAX[unit],
        Math.max(1, Math.floor(Number(input.count) || 1)),
      );
      return { count, unit };
    }
    return { count: 1, unit: "month" };
  }
  return intervalFromLegacyFrequency(input ?? undefined);
}

export interface InstallmentLike {
  id?: string;
  sequence: number;
  due_date: string | null;
  principal_amount: number | string;
  interest_amount?: number | string | null;
  fee_amount?: number | string | null;
  paid_principal_amount?: number | string | null;
  paid_interest_amount?: number | string | null;
  paid_fee_amount?: number | string | null;
  written_off_principal_amount?: number | string | null;
  written_off_interest_amount?: number | string | null;
  written_off_fee_amount?: number | string | null;
}

export interface ScheduleRowInput {
  sequence: number;
  /** Null only for single-row "no schedule" obligations without a deadline. */
  due_date: string | null;
  principal_amount: number;
  interest_amount: number;
  fee_amount: number;
  total_amount: number;
}

export interface AllocationLike {
  installment_id: string;
  principal_amount: number | string;
  interest_amount?: number | string | null;
  fee_amount?: number | string | null;
}

export function toNum(value: number | string | null | undefined): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export function dateOnly(value: string | null | undefined): string | null {
  if (!value) return null;
  const slice = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(slice) ? slice : null;
}

function parseDateOnlyParts(dateStr: string): { y: number; m: number; d: number } {
  const [y, m, d] = dateStr.split("-").map(Number);
  return { y, m, d };
}

export function daysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

/** Add `periods` schedule periods to a YYYY-MM-DD date (month-end clamped). */
export function addSchedulePeriods(
  dateStr: string,
  frequency: DebtScheduleFrequency | ScheduleInterval,
  periods: number,
): string {
  const interval = normalizeInterval(frequency);
  const clean = dateOnly(dateStr) ?? dateStr.slice(0, 10);
  const { y, m, d } = parseDateOnlyParts(clean);
  if (interval.unit === "month") {
    const idx = y * 12 + (m - 1) + periods * interval.count;
    const ny = Math.floor(idx / 12);
    const nm = (idx % 12) + 1;
    const nd = Math.min(d, daysInMonth(ny, nm));
    return `${ny}-${String(nm).padStart(2, "0")}-${String(nd).padStart(2, "0")}`;
  }
  const stepDays = (interval.unit === "week" ? 7 : 1) * interval.count;
  const base = new Date(Date.UTC(y, m - 1, d + periods * stepDays));
  const yy = base.getUTCFullYear();
  const mm = String(base.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(base.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function periodsPerYear(interval: ScheduleInterval): number {
  if (interval.unit === "day") return 365 / interval.count;
  if (interval.unit === "week") return 52 / interval.count;
  return 12 / interval.count;
}

/** Calendar-day difference between two YYYY-MM-DD dates (b - a). */
export function diffCalendarDays(bStr: string, aDate: Date = new Date()): number {
  const b = dateOnly(bStr);
  if (!b) return 0;
  const bp = parseDateOnlyParts(b);
  const aUtc = Date.UTC(aDate.getFullYear(), aDate.getMonth(), aDate.getDate());
  const bUtc = Date.UTC(bp.y, bp.m - 1, bp.d);
  return Math.round((bUtc - aUtc) / 86_400_000);
}

export interface BuildScheduleParams {
  principal: number;
  currency: string;
  annualRatePercent?: number | null;
  upfrontFee?: number | null;
  /** Number of installments. Required unless plannedPayment is given. */
  count?: number | null;
  /** Fixed payment per period. When given with count, the last row adjusts. */
  plannedPayment?: number | null;
  firstDueDate: string;
  /** Legacy preset frequency; ignored when `interval` is given. */
  frequency?: DebtScheduleFrequency;
  /** Custom/effective interval (every N days/weeks/months). Wins over `frequency`. */
  interval?: ScheduleInterval;
}

export interface BuiltSchedule {
  rows: ScheduleRowInput[];
  paymentPerPeriod: number;
  totalInterest: number;
  totalFee: number;
  periods: number;
}

/**
 * Generate an amortization schedule with reducing-balance interest.
 * Throws (with a user-facing English message) on impossible inputs so
 * callers can surface it; UI preview catches and shows the message key.
 */
export function buildSchedule(params: BuildScheduleParams): BuiltSchedule {
  const currency = params.currency;
  const principal = roundMoney(params.principal, currency);
  const fee = roundMoney(Math.max(0, params.upfrontFee ?? 0), currency);
  const annualRate = Math.max(0, params.annualRatePercent ?? 0);
  const interval = normalizeInterval(params.interval ?? params.frequency);
  const r = (annualRate / 100) / periodsPerYear(interval);
  const planned = params.plannedPayment ? roundMoney(params.plannedPayment, currency) : null;

  if (!(principal > 0)) throw new Error("INVALID_PRINCIPAL");
  const firstDue = dateOnly(params.firstDueDate);
  if (!firstDue) throw new Error("INVALID_FIRST_DUE");

  let count = params.count ?? null;
  if (count !== null && (!Number.isInteger(count) || count < 1 || count > 600)) {
    throw new Error("INVALID_COUNT");
  }
  if (planned !== null && !(planned > 0)) throw new Error("INVALID_PLANNED_PAYMENT");

  if (count === null) {
    if (!planned) throw new Error("COUNT_OR_PLANNED_REQUIRED");
    if (r > 0) {
      if (planned <= principal * r) throw new Error("PAYMENT_NOT_COVER_INTEREST");
      count = Math.ceil(-Math.log(1 - (principal * r) / planned) / Math.log(1 + r));
    } else {
      count = Math.ceil(principal / planned);
    }
    if (count > 600) throw new Error("COUNT_TOO_LARGE");
  }

  let paymentPerPeriod: number;
  if (planned) {
    paymentPerPeriod = planned;
  } else if (r > 0) {
    paymentPerPeriod = roundMoney((principal * r) / (1 - Math.pow(1 + r, -count)), currency);
  } else {
    paymentPerPeriod = roundMoney(principal / count, currency);
  }
  if (!(paymentPerPeriod > 0)) throw new Error("INVALID_PAYMENT");

  const rows: ScheduleRowInput[] = [];
  let balance = principal;
  let totalInterest = 0;
  for (let seq = 1; seq <= count; seq++) {
    const interest = roundMoney(balance * r, currency);
    let principalPart: number;
    if (seq === count) {
      principalPart = balance;
    } else {
      principalPart = roundMoney(paymentPerPeriod - interest, currency);
      if (principalPart <= 0) throw new Error("PAYMENT_NOT_COVER_INTEREST");
      if (principalPart > balance) principalPart = balance;
    }
    const rowFee = seq === 1 ? fee : 0;
    rows.push({
      sequence: seq,
      due_date: addSchedulePeriods(firstDue, interval, seq - 1),
      principal_amount: roundMoney(principalPart, currency),
      interest_amount: interest,
      fee_amount: rowFee,
      total_amount: roundMoney(principalPart + interest + rowFee, currency),
    });
    totalInterest = roundMoney(totalInterest + interest, currency);
    balance = roundMoney(balance - principalPart, currency);
    if (balance <= 0 && seq < count) {
      // Planned payment larger than needed: drop trailing empty rows.
      count = seq;
      break;
    }
  }

  return {
    rows,
    paymentPerPeriod,
    totalInterest,
    totalFee: fee,
    periods: rows.length,
  };
}

export interface InstallmentRemaining {
  principal: number;
  interest: number;
  fee: number;
  total: number;
  paidPrincipal: number;
  paidInterest: number;
  paidFee: number;
  paidTotal: number;
  writtenOffTotal: number;
  totalDue: number;
}

export function installmentRemaining(inst: InstallmentLike): InstallmentRemaining {
  const principalAmt = toNum(inst.principal_amount);
  const interestAmt = toNum(inst.interest_amount);
  const feeAmt = toNum(inst.fee_amount);
  const paidPrincipal = toNum(inst.paid_principal_amount);
  const paidInterest = toNum(inst.paid_interest_amount);
  const paidFee = toNum(inst.paid_fee_amount);
  const woPrincipal = toNum(inst.written_off_principal_amount);
  const woInterest = toNum(inst.written_off_interest_amount);
  const woFee = toNum(inst.written_off_fee_amount);
  const principal = Math.max(0, principalAmt - paidPrincipal - woPrincipal);
  const interest = Math.max(0, interestAmt - paidInterest - woInterest);
  const fee = Math.max(0, feeAmt - paidFee - woFee);
  return {
    principal,
    interest,
    fee,
    total: principal + interest + fee,
    paidPrincipal,
    paidInterest,
    paidFee,
    paidTotal: paidPrincipal + paidInterest + paidFee,
    writtenOffTotal: woPrincipal + woInterest + woFee,
    totalDue: principalAmt + interestAmt + feeAmt,
  };
}

export type InstallmentState = "settled" | "partial" | "overdue" | "due_today" | "upcoming";

export interface InstallmentStatus {
  state: InstallmentState;
  daysDiff: number | null;
  remaining: InstallmentRemaining;
}

export function installmentStatus(inst: InstallmentLike, today: Date = new Date()): InstallmentStatus {
  const remaining = installmentRemaining(inst);
  const due = dateOnly(inst.due_date);
  const daysDiff = due ? diffCalendarDays(due, today) : null;
  if (remaining.total <= 0) return { state: "settled", daysDiff, remaining };
  if (daysDiff !== null && daysDiff < 0) return { state: "overdue", daysDiff, remaining };
  if (daysDiff === 0) return { state: "due_today", daysDiff, remaining };
  if (remaining.paidTotal > 0) return { state: "partial", daysDiff, remaining };
  return { state: "upcoming", daysDiff, remaining };
}

export interface AllocationResultRow {
  installment: InstallmentLike;
  principal_amount: number;
  interest_amount: number;
  fee_amount: number;
  total_amount: number;
}

/**
 * Allocate a payment FIFO across installments (oldest due first;
 * interest -> fee -> principal inside each installment).
 * `currency` is used for money rounding.
 */
export function allocatePayment(
  amount: number,
  installments: InstallmentLike[],
  currency: string,
): { allocations: AllocationResultRow[]; unallocated: number } {
  let left = roundMoney(Math.max(0, amount), currency);
  const allocations: AllocationResultRow[] = [];
  const sorted = [...installments].sort((a, b) => {
    const da = dateOnly(a.due_date) ?? "9999-12-31";
    const db = dateOnly(b.due_date) ?? "9999-12-31";
    if (da !== db) return da.localeCompare(db);
    return a.sequence - b.sequence;
  });
  for (const inst of sorted) {
    if (left <= 0) break;
    const rem = installmentRemaining(inst);
    if (rem.total <= 0) continue;
    const interestPart = Math.min(left, rem.interest);
    left = roundMoney(left - interestPart, currency);
    const feePart = Math.min(left, rem.fee);
    left = roundMoney(left - feePart, currency);
    const principalPart = Math.min(left, rem.principal);
    left = roundMoney(left - principalPart, currency);
    const total = roundMoney(interestPart + feePart + principalPart, currency);
    if (total > 0) {
      allocations.push({
        installment: inst,
        principal_amount: roundMoney(principalPart, currency),
        interest_amount: roundMoney(interestPart, currency),
        fee_amount: roundMoney(feePart, currency),
        total_amount: total,
      });
    }
  }
  return { allocations, unallocated: left };
}

export interface DebtScheduleSource {
  initial_amount: number | string;
  remaining_amount: number | string;
  due_date?: string | null;
  installments?: InstallmentLike[] | null;
  payments?: Array<{ amount: number | string }> | null;
}

/** Real installments when present, otherwise one synthetic legacy row. */
export function getInstallmentsForDebt(debt: DebtScheduleSource): InstallmentLike[] {
  if (debt.installments && debt.installments.length > 0) {
    return [...debt.installments].sort((a, b) => a.sequence - b.sequence);
  }
  const initial = toNum(debt.initial_amount);
  const remaining = Math.max(0, toNum(debt.remaining_amount));
  const paidFromPayments = (debt.payments ?? []).reduce((s, p) => s + toNum(p.amount), 0);
  const paidPrincipal = Math.min(initial, Math.max(0, initial - remaining, paidFromPayments > 0 ? Math.min(initial, paidFromPayments) : 0));
  return [
    {
      sequence: 1,
      due_date: debt.due_date ?? null,
      principal_amount: initial,
      interest_amount: 0,
      fee_amount: 0,
      paid_principal_amount: paidPrincipal,
      paid_interest_amount: 0,
      paid_fee_amount: 0,
    },
  ];
}

export interface DebtSummary {
  installments: InstallmentLike[];
  principalTotal: number;
  principalRemaining: number;
  principalPaid: number;
  interestTotal: number;
  interestRemaining: number;
  feeTotal: number;
  feeRemaining: number;
  totalDue: number;
  totalRemaining: number;
  totalPaid: number;
  writtenOffTotal: number;
  /** (paid + written off) / total due, 0..100, for the thermometer. */
  settledPercent: number;
  nextInstallment: InstallmentLike | null;
  nextDueDate: string | null;
  nextDueAmount: number;
  nextSequence: number | null;
  installmentCount: number;
  settledCount: number;
  overdueAmount: number;
  isSettled: boolean;
}

export function summarizeDebt(debt: DebtScheduleSource, today: Date = new Date()): DebtSummary {
  const installments = getInstallmentsForDebt(debt);
  let principalTotal = 0;
  let principalRemaining = 0;
  let principalPaid = 0;
  let interestTotal = 0;
  let interestRemaining = 0;
  let feeTotal = 0;
  let feeRemaining = 0;
  let paidTotal = 0;
  let writtenOffTotal = 0;
  let overdueAmount = 0;
  let settledCount = 0;
  let nextInstallment: InstallmentLike | null = null;
  let nextInstallmentKey = "9999-12-31";

  for (const inst of installments) {
    const rem = installmentRemaining(inst);
    principalTotal += toNum(inst.principal_amount);
    interestTotal += toNum(inst.interest_amount);
    feeTotal += toNum(inst.fee_amount);
    principalRemaining += rem.principal;
    interestRemaining += rem.interest;
    feeRemaining += rem.fee;
    principalPaid += rem.paidPrincipal;
    paidTotal += rem.paidTotal;
    writtenOffTotal += rem.writtenOffTotal;
    if (rem.total <= 0) {
      settledCount++;
    } else {
      // Next = earliest due date among unpaid rows (undated rows sort
      // last), matching FIFO allocation order. Ties keep the lower
      // sequence because rows arrive sequence-sorted.
      const key = dateOnly(inst.due_date) ?? "9999-12-31";
      if (!nextInstallment || key < nextInstallmentKey) {
        nextInstallment = inst;
        nextInstallmentKey = key;
      }
      const st = installmentStatus(inst, today);
      if (st.state === "overdue") overdueAmount += rem.total;
    }
  }

  const totalDue = principalTotal + interestTotal + feeTotal;
  const totalRemaining = principalRemaining + interestRemaining + feeRemaining;
  const settledPart = paidTotal + writtenOffTotal;
  const settledPercent = totalDue > 0 ? Math.min(100, Math.max(0, (settledPart / totalDue) * 100)) : 100;
  const nextRemaining = nextInstallment ? installmentRemaining(nextInstallment) : null;

  return {
    installments,
    principalTotal,
    principalRemaining,
    principalPaid,
    interestTotal,
    interestRemaining,
    feeTotal,
    feeRemaining,
    totalDue,
    totalRemaining,
    totalPaid: paidTotal,
    writtenOffTotal,
    settledPercent,
    nextInstallment,
    nextDueDate: nextInstallment ? dateOnly(nextInstallment.due_date) : null,
    nextDueAmount: nextRemaining ? nextRemaining.total : 0,
    nextSequence: nextInstallment ? nextInstallment.sequence : null,
    installmentCount: installments.length,
    settledCount,
    overdueAmount,
    isSettled: totalRemaining <= 0,
  };
}

/**
 * Base (per-period) payment used by both payoff simulators, in priority
 * order: planned payment amount -> next installment's remaining total ->
 * remaining principal spread over the remaining installment count.
 * Planned-first matters when the first unpaid installment is only partly
 * settled: its leftover stump understates every following period.
 */
export function deriveBasePayment(
  debt: DebtScheduleSource & { planned_payment_amount?: number | string | null },
  summary?: Pick<
    DebtSummary,
    "nextDueAmount" | "principalRemaining" | "installmentCount" | "settledCount"
  >,
): number {
  const planned = toNum(debt.planned_payment_amount);
  if (planned > 0) return planned;
  const s = summary ?? summarizeDebt(debt);
  if (s.nextDueAmount > 0) return s.nextDueAmount;
  const remainingCount = Math.max(1, s.installmentCount - s.settledCount);
  return s.principalRemaining > 0 ? s.principalRemaining / remainingCount : 0;
}

export type AgingBucket = "overdue90" | "overdue31_90" | "overdue1_30" | "due_soon" | "current" | "no_date";

/** Aging bucket from days until due (negative = overdue). */
export function agingBucket(daysDiff: number | null): AgingBucket {
  if (daysDiff === null) return "no_date";
  if (daysDiff < -90) return "overdue90";
  if (daysDiff < -30) return "overdue31_90";
  if (daysDiff < 0) return "overdue1_30";
  if (daysDiff <= 7) return "due_soon";
  return "current";
}

export interface PayoffSimulation {
  periodsOriginal: number;
  periodsSimulated: number;
  interestOriginal: number;
  interestSimulated: number;
  interestSaved: number;
  periodsSaved: number;
  payoffDateOriginal: string | null;
  payoffDateSimulated: string | null;
}

function simulatePeriods(
  principal: number,
  periodRate: number,
  payment: number,
  currency: string,
): { periods: number; interest: number } | null {
  if (!(principal > 0) || !(payment > 0)) return null;
  if (periodRate > 0 && payment <= principal * periodRate) return null;
  let balance = principal;
  let interestTotal = 0;
  let periods = 0;
  while (balance > 0 && periods < 1200) {
    const interest = roundMoney(balance * periodRate, currency);
    interestTotal = roundMoney(interestTotal + interest, currency);
    const principalPart = Math.min(balance, roundMoney(payment - interest, currency));
    if (principalPart <= 0) return null;
    balance = roundMoney(balance - principalPart, currency);
    periods++;
  }
  if (balance > 0) return null;
  return { periods, interest: interestTotal };
}

/** What-if simulation: base payment vs base + extra, reducing balance. */
export function simulatePayoff(params: {
  principalRemaining: number;
  currency: string;
  annualRatePercent?: number | null;
  basePayment: number;
  extraPerPeriod: number;
  /** Legacy preset frequency; ignored when `interval` is given. */
  frequency?: DebtScheduleFrequency;
  /** Custom/effective interval (every N days/weeks/months). Wins over `frequency`. */
  interval?: ScheduleInterval;
  firstDueDate: string | null;
}): PayoffSimulation | null {
  const principal = roundMoney(params.principalRemaining, params.currency);
  const basePayment = roundMoney(params.basePayment, params.currency);
  const extra = roundMoney(Math.max(0, params.extraPerPeriod), params.currency);
  if (!(principal > 0) || !(basePayment > 0)) return null;
  const interval = normalizeInterval(params.interval ?? params.frequency);
  const r = ((Math.max(0, params.annualRatePercent ?? 0) / 100) / periodsPerYear(interval));
  const original = simulatePeriods(principal, r, basePayment, params.currency);
  if (!original) return null;
  const simulated = extra > 0
    ? simulatePeriods(principal, r, roundMoney(basePayment + extra, params.currency), params.currency)
    : original;
  if (!simulated) return null;
  const firstDue = dateOnly(params.firstDueDate);
  return {
    periodsOriginal: original.periods,
    periodsSimulated: simulated.periods,
    interestOriginal: original.interest,
    interestSimulated: simulated.interest,
    interestSaved: roundMoney(original.interest - simulated.interest, params.currency),
    periodsSaved: original.periods - simulated.periods,
    payoffDateOriginal: firstDue ? addSchedulePeriods(firstDue, interval, original.periods - 1) : null,
    payoffDateSimulated: firstDue ? addSchedulePeriods(firstDue, interval, simulated.periods - 1) : null,
  };
}

export interface PartyGroup<TDebt = DebtScheduleSource & { id: string; type: string; currency: string; status: string; counterparty_name: string; due_date?: string | null }> {
  key: string;
  name: string;
  debts: TDebt[];
  count: number;
  hasOverdue: boolean;
  nextDueDate: string | null;
}

/** Group debts by normalized counterparty name (for the per-person book). */
export function groupDebtsByCounterparty<T extends DebtScheduleSource & { id: string; type: string; currency: string; status: string; counterparty_name: string }>(
  debts: T[],
  today: Date = new Date(),
): PartyGroup<T>[] {
  const map = new Map<string, PartyGroup<T>>();
  for (const debt of debts) {
    const name = (debt.counterparty_name || "").trim();
    const key = name.toLowerCase();
    const summary = summarizeDebt(debt, today);
    let group: PartyGroup<T> | undefined = map.get(key);
    if (!group) {
      group = {
        key,
        name: name || "—",
        debts: [] as T[],
        count: 0,
        hasOverdue: false,
        nextDueDate: null,
      };
      map.set(key, group);
    }
    group.debts.push(debt);
    group.count = group.debts.length;
    if (summary.overdueAmount > 0) group.hasOverdue = true;
    const candidate = summary.nextDueDate;
    if (candidate && (!group.nextDueDate || candidate < group.nextDueDate)) group.nextDueDate = candidate;
    map.set(key, group);
  }
  return [...map.values()].sort((a, b) => {
    if (a.hasOverdue !== b.hasOverdue) return a.hasOverdue ? -1 : 1;
    const da = a.nextDueDate ?? "9999-12-31";
    const db = b.nextDueDate ?? "9999-12-31";
    if (da !== db) return da.localeCompare(db);
    return b.count - a.count;
  });
}

export function normalizeCounterpartyName(name: string): string {
  return name.trim().toLowerCase();
}
