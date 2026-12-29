'use server'

import { cache } from 'react'
import { revalidatePath } from 'next/cache'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import {
  Debt,
  DebtInstallment,
  DebtPayment,
  DebtPaymentAllocation,
  DebtType,
  DebtStatus,
} from '@/types/database'
import {
  debtSchema,
  debtPaymentSchema,
  debtWriteOffSchema,
  debtRescheduleSchema,
} from '@/lib/validations/debt'
import { formatCurrency, roundMoney } from '@/lib/utils/currency'
import { getZonedDateString, instantToDateStringInTimeZone, zonedDateToUtc } from '@/lib/utils/date'
import { getUserTimeZone } from '@/lib/utils/timezone-server'
import { DEFAULT_CURRENCY, normalizeCurrencyCodeStrict } from '@/lib/constants/currencies'
import {
  allocatePayment,
  buildSchedule,
  dateOnly,
  installmentRemaining,
  intervalFromLegacyFrequency,
  isValidScheduleInterval,
  scheduleIntervalToLegacyFrequency,
  summarizeDebt,
  toNum,
  type DebtSummary,
  type ScheduleInterval,
  type ScheduleRowInput,
} from '@/lib/debts/debt-schedule'
import { getCachedAuthClient } from '@/lib/supabase/auth-cache'

function isCurrencyFkError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  return error.code === '23503' && /currency/i.test(error.message || '')
}

function friendlyDbError(error: { code?: string; message?: string } | null | undefined, fallback = 'Database error'): string {
  if (isCurrencyFkError(error)) {
    return 'Unsupported or unavailable currency code. Please select a valid ISO currency.'
  }
  return error?.message || fallback
}

export interface EnrichedDebtPayment extends DebtPayment {
  transaction?: {
    id: string
    account_id: string
  } | null
  allocations?: DebtPaymentAllocation[]
}

export interface EnrichedDebtWithPayments extends Debt {
  payments: EnrichedDebtPayment[]
  installments: DebtInstallment[]
}

type ServerSupabase = Awaited<ReturnType<typeof createServerSupabaseClient>>

function revalidateDebtPaths(debtId?: string, scope: 'ledger' | 'schedule' = 'ledger') {
  revalidatePath('/debts')
  if (debtId) revalidatePath(`/debts/${debtId}`)
  if (scope === 'schedule') {
    // Due-date-only changes (reschedule): no money moved, so balances,
    // net worth, and reports are unaffected — only schedules/due views.
    revalidatePath('/due-center')
    return
  }
  revalidatePath('/accounts')
  revalidatePath('/net-worth')
  revalidatePath('/dashboard')
  revalidatePath('/transactions')
  revalidatePath('/reports')
  revalidatePath('/due-center')
  revalidatePath('/')
}

async function findLoanCategoryId(
  supabase: ServerSupabase,
  userId: string,
  txType: 'income' | 'expense',
): Promise<string | null> {
  const lookup = async (name: string): Promise<string | null> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await (supabase.from('categories') as any)
      .select('id')
      .eq('user_id', userId)
      .eq('name', name)
      .eq('type', txType)
      .limit(1)
      .maybeSingle()
    return data?.id ?? null
  }
  const system = await lookup('Loan & Debt')
  if (system) return system
  const fallbackName = txType === 'expense' ? 'Other Expense' : 'Other Income'
  const fallback = await lookup(fallbackName)
  if (fallback) return fallback
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: anyCat } = await (supabase.from('categories') as any)
    .select('id')
    .eq('user_id', userId)
    .eq('type', txType)
    .limit(1)
    .maybeSingle()
  return anyCat?.id ?? null
}

interface ScheduleFetch {
  rows: DebtInstallment[]
  available: boolean
}

async function fetchInstallmentsForDebts(
  supabase: ServerSupabase,
  debtIds: string[],
): Promise<ScheduleFetch> {
  if (debtIds.length === 0) return { rows: [], available: true }
  const { data, error } = await supabase
    .from('debt_installments')
    .select('*')
    .in('debt_id', debtIds)
    .order('sequence', { ascending: true })
  if (error) return { rows: [], available: false }
  return { rows: (data ?? []) as DebtInstallment[], available: true }
}

async function fetchAllocationsForPayments(
  supabase: ServerSupabase,
  paymentIds: string[],
): Promise<DebtPaymentAllocation[]> {
  if (paymentIds.length === 0) return []
  const { data, error } = await supabase
    .from('debt_payment_allocations')
    .select('*')
    .in('payment_id', paymentIds)
  if (error) return []
  return (data ?? []) as DebtPaymentAllocation[]
}

function attachSchedules(
  debts: Array<Debt & { payments: EnrichedDebtPayment[] }>,
  installments: DebtInstallment[],
  allocations: DebtPaymentAllocation[],
): EnrichedDebtWithPayments[] {
  const allocByPayment = new Map<string, DebtPaymentAllocation[]>()
  for (const a of allocations) {
    const list = allocByPayment.get(a.payment_id) ?? []
    list.push(a)
    allocByPayment.set(a.payment_id, list)
  }
  const instByDebt = new Map<string, DebtInstallment[]>()
  for (const inst of installments) {
    const list = instByDebt.get(inst.debt_id) ?? []
    list.push(inst)
    instByDebt.set(inst.debt_id, list)
  }
  return debts.map((d) => ({
    ...d,
    installments: instByDebt.get(d.id) ?? [],
    payments: (d.payments ?? []).map((p) => ({
      ...p,
      allocations: allocByPayment.get(p.id) ?? [],
    })),
  }))
}

/** Recompute paid_* columns on installments from allocation rows. */
async function recomputeInstallmentPaid(
  supabase: ServerSupabase,
  installmentIds: string[],
): Promise<void> {
  if (installmentIds.length === 0) return
  const { data: allocs, error } = await supabase
    .from('debt_payment_allocations')
    .select('installment_id, principal_amount, interest_amount, fee_amount')
    .in('installment_id', installmentIds)
  if (error) return
  const { data: insts } = await supabase
    .from('debt_installments')
    .select('id, currency')
    .in('id', installmentIds)
  const currencyById = new Map<string, string>()
  for (const r of insts ?? []) currencyById.set(r.id, r.currency || DEFAULT_CURRENCY)
  const sums = new Map<string, { p: number; i: number; f: number }>()
  for (const a of allocs ?? []) {
    const cur = sums.get(a.installment_id) ?? { p: 0, i: 0, f: 0 }
    cur.p += toNum(a.principal_amount)
    cur.i += toNum(a.interest_amount)
    cur.f += toNum(a.fee_amount)
    sums.set(a.installment_id, cur)
  }
  // One batched upsert for all affected installments (previously one
  // UPDATE round-trip per installment). Falls back to per-row updates
  // if the upsert fails, preserving the previous best-effort behavior.
  const nowIso = new Date().toISOString()
  const rowsToUpsert = installmentIds.map((id) => {
    const currency = currencyById.get(id) ?? DEFAULT_CURRENCY
    const s = sums.get(id) ?? { p: 0, i: 0, f: 0 }
    return {
      id,
      paid_principal_amount: roundMoney(s.p, currency),
      paid_interest_amount: roundMoney(s.i, currency),
      paid_fee_amount: roundMoney(s.f, currency),
      updated_at: nowIso,
    }
  })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: upsertError } = await (supabase.from('debt_installments') as any)
    .upsert(rowsToUpsert, { onConflict: 'id' })
  if (upsertError) {
    for (const row of rowsToUpsert) {
      const { id, ...patch } = row
      await supabase.from('debt_installments').update(patch).eq('id', id)
    }
  }
}

/**
 * Recompute debts.remaining_amount (principal), status and next due date
 * from allocations + installment write-offs. Falls back to the legacy
 * payments-sum when the schedule tables are unavailable (pre-migration).
 */
async function recomputeDebt(
  supabase: ServerSupabase,
  userId: string,
  debtId: string,
  preloadedInstallments?: DebtInstallment[],
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: debt } = await (supabase.from('debts') as any)
    .select('id, initial_amount, written_off_amount, currency, status, due_date')
    .eq('id', debtId)
    .eq('user_id', userId)
    .maybeSingle()
  if (!debt) return
  const currency = normalizeCurrencyCodeStrict(debt.currency || DEFAULT_CURRENCY) ?? DEFAULT_CURRENCY
  const initial = toNum(debt.initial_amount)

  // Callers that just fetched (and possibly patched) the installments in
  // this same request pass them in to skip the refetch; the amounts and
  // written-off columns recomputeDebt reads are unaffected by allocation
  // inserts (paid_* is recomputed from the allocations table below).
  const { rows: installments, available } = preloadedInstallments
    ? { rows: preloadedInstallments, available: preloadedInstallments.length > 0 }
    : await fetchInstallmentsForDebts(supabase, [debtId])

  let remainingPrincipal: number
  let nextDue: string | null = null
  let nextDueFound = false
  let isFullySettled = false

  if (available && installments.length > 0) {
    let writtenPrincipal = 0
    let interestRemaining = 0
    let feeRemaining = 0
    const allocByInst = new Map<string, { p: number; i: number; f: number }>()
    const { data: allocRows } = await supabase
      .from('debt_payment_allocations')
      .select('installment_id, principal_amount, interest_amount, fee_amount')
      .eq('debt_id', debtId)
    for (const a of allocRows ?? []) {
      const cur = allocByInst.get(a.installment_id) ?? { p: 0, i: 0, f: 0 }
      cur.p += toNum(a.principal_amount)
      cur.i += toNum(a.interest_amount)
      cur.f += toNum(a.fee_amount)
      allocByInst.set(a.installment_id, cur)
    }
    const sorted = [...installments].sort((x, y) => x.sequence - y.sequence)
    let nextDueKey = '9999-12-31'
    for (const inst of sorted) {
      writtenPrincipal += toNum(inst.written_off_principal_amount)
      const paid = allocByInst.get(inst.id) ?? { p: 0, i: 0, f: 0 }
      const remInterest = Math.max(0, toNum(inst.interest_amount) - paid.i - toNum(inst.written_off_interest_amount))
      const remFee = Math.max(0, toNum(inst.fee_amount) - paid.f - toNum(inst.written_off_fee_amount))
      const remPrincipal = Math.max(0, toNum(inst.principal_amount) - paid.p - toNum(inst.written_off_principal_amount))
      interestRemaining += remInterest
      feeRemaining += remFee
      // Earliest due date among unpaid rows wins (undated rows sort
      // last), matching summarizeDebt and FIFO allocation order. Ties
      // keep the lower sequence because rows arrive sequence-sorted.
      if (remPrincipal + remInterest + remFee > 0) {
        const key = dateOnly(inst.due_date) ?? '9999-12-31'
        if (!nextDueFound || key < nextDueKey) {
          nextDue = dateOnly(inst.due_date)
          nextDueKey = key
          nextDueFound = true
        }
      }
    }
    const allocPrincipal = [...allocByInst.values()].reduce((s, v) => s + v.p, 0)
    remainingPrincipal = Math.max(0, initial - allocPrincipal - writtenPrincipal)
    isFullySettled = remainingPrincipal <= 0 && interestRemaining <= 0 && feeRemaining <= 0

    const writtenTotal = installments.reduce(
      (s, i) => s + toNum(i.written_off_principal_amount) + toNum(i.written_off_interest_amount) + toNum(i.written_off_fee_amount),
      0,
    )
    const status: DebtStatus =
      debt.status === 'cancelled'
        ? 'cancelled'
        : isFullySettled
          ? writtenTotal > 0
            ? 'written_off'
            : 'paid'
          : 'active'
    await supabase
      .from('debts')
      .update({
        remaining_amount: roundMoney(remainingPrincipal, currency),
        written_off_amount: roundMoney(writtenPrincipal, currency),
        status,
        // Undated first-unpaid rows (nextDueFound && !nextDue) must clear
        // the header date instead of resurrecting the previous one.
        due_date: nextDueFound ? nextDue : debt.due_date,
      })
      .eq('id', debtId)
      .eq('user_id', userId)
    return
  }

  // Legacy fallback (schedule tables unavailable): sum payments directly.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: payments } = await (supabase.from('debt_payments') as any)
    .select('amount')
    .eq('debt_id', debtId)
  const totalPaid = (payments ?? []).reduce(
    (sum: number, p: { amount: number }) => sum + toNum(p.amount),
    0,
  )
  remainingPrincipal = Math.max(0, initial - totalPaid - toNum(debt.written_off_amount))
  const status: DebtStatus =
    debt.status === 'cancelled' ? 'cancelled' : remainingPrincipal <= 0 ? 'paid' : 'active'
  await supabase
    .from('debts')
    .update({
      remaining_amount: roundMoney(remainingPrincipal, currency),
      status,
    })
    .eq('id', debtId)
    .eq('user_id', userId)
}

/** Allocate a payment amount FIFO and persist allocations + recomputes. */
async function persistAllocation(
  supabase: ServerSupabase,
  userId: string,
  debt: { id: string; currency: string },
  paymentId: string,
  amount: number,
  currency: string,
): Promise<boolean> {
  const { rows: installments, available } = await fetchInstallmentsForDebts(supabase, [debt.id])
  if (!available || installments.length === 0) return false
  const { allocations } = allocatePayment(amount, installments, currency)
  const usable = allocations.filter((a) => a.installment.id)
  if (usable.length === 0) {
    await recomputeDebt(supabase, userId, debt.id, installments)
    return true
  }
  const { error } = await supabase.from('debt_payment_allocations').insert(
    usable.map((a) => ({
      payment_id: paymentId,
      installment_id: a.installment.id as string,
      debt_id: debt.id,
      user_id: userId,
      principal_amount: a.principal_amount,
      interest_amount: a.interest_amount,
      fee_amount: a.fee_amount,
    })),
  )
  if (error) return false
  await recomputeInstallmentPaid(supabase, usable.map((a) => a.installment.id as string))
  await recomputeDebt(supabase, userId, debt.id, installments)
  return true
}

async function clearPaymentAllocations(
  supabase: ServerSupabase,
  paymentId: string,
): Promise<string[]> {
  const { data: allocs } = await supabase
    .from('debt_payment_allocations')
    .select('installment_id')
    .eq('payment_id', paymentId)
  const ids = [...new Set((allocs ?? []).map((a) => a.installment_id))]
  if (ids.length > 0) {
    await supabase.from('debt_payment_allocations').delete().eq('payment_id', paymentId)
    await recomputeInstallmentPaid(supabase, ids)
  }
  return ids
}

const SCHEDULE_ERROR_MESSAGES: Record<string, string> = {
  COUNT_OR_PLANNED_REQUIRED: 'Isi jumlah cicilan atau nominal per cicilan.',
  PAYMENT_NOT_COVER_INTEREST: 'Nominal per cicilan lebih kecil dari bunga bulanannya.',
  INVALID_PRINCIPAL: 'Nominal pokok tidak valid.',
  INVALID_COUNT: 'Jumlah cicilan tidak valid (1–600).',
  INVALID_PLANNED_PAYMENT: 'Nominal per cicilan tidak valid.',
  INVALID_FIRST_DUE: 'Tanggal cicilan pertama tidak valid.',
  COUNT_TOO_LARGE: 'Jumlah cicilan terlalu besar.',
}

// React cache(): memoized for ONE server request only. Filters are
// normalized (undefined -> 'all') before hitting the cache because the
// (main) layout calls getDebts('all', 'all') while the dashboard calls
// getDebts() — same query, previously executed twice (auth check +
// debts/payments/installments/allocations) per cold-start render.
const getDebtsCached = cache(async (typeFilter: DebtType | 'all', statusFilter: DebtStatus | 'all'): Promise<EnrichedDebtWithPayments[]> => {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return []
  let query = supabase
    .from('debts')
    .select(`
      *,
      payments:debt_payments(
        *,
        transaction:transactions(id, account_id)
      )
    `)
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })

  if (typeFilter && typeFilter !== 'all') {
    query = query.eq('type', typeFilter)
  }

  if (statusFilter && statusFilter !== 'all') {
    query = query.eq('status', statusFilter)
  }

  const { data, error } = await query

  if (error) {
    console.error('Error fetching debts:', error)
    return []
  }

  const debts = (data as unknown as Array<Debt & { payments: EnrichedDebtPayment[] }>) || []
  const debtIds = debts.map((d) => d.id)
  const paymentIds = debts.flatMap((d) => (d.payments ?? []).map((p) => p.id))
  const [{ rows: installments }, allocations] = await Promise.all([
    fetchInstallmentsForDebts(supabase, debtIds),
    fetchAllocationsForPayments(supabase, paymentIds),
  ])
  return attachSchedules(debts, installments, allocations)
})

export async function getDebts(typeFilter?: DebtType | 'all', statusFilter?: DebtStatus | 'all'): Promise<EnrichedDebtWithPayments[]> {
  return getDebtsCached(typeFilter ?? 'all', statusFilter ?? 'all')
}

/** Slim debt projection used only by GlobalSearch in the layout. */
export interface DebtSearchItem {
  id: string
  counterparty_name: string
  remaining_amount: number
  currency: string
}

// React cache(): memoized for ONE server request. The layout previously
// fed GlobalSearch from getDebts('all', 'all') — the full enriched read
// (debts + every payment + installments + allocations) on every cold
// load — while the search UI only reads id/counterparty_name/
// remaining_amount/currency. This is a single 4-column query instead.
const getDebtsForSearchCached = cache(async (): Promise<DebtSearchItem[]> => {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return []

  const { data, error } = await supabase
    .from('debts')
    .select('id, counterparty_name, remaining_amount, currency')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Error fetching debts for search:', error)
    return []
  }

  return (data ?? []) as DebtSearchItem[]
})

export async function getDebtsForSearch(): Promise<DebtSearchItem[]> {
  return getDebtsForSearchCached()
}

/** Slim installment projection for the debts list (segments + due-by-month math). */
export interface DebtListInstallment {
  sequence: number
  due_date: string | null
  principal_amount: number | string
  interest_amount: number | string
  fee_amount: number | string
  paid_principal_amount: number | string
  paid_interest_amount: number | string
  paid_fee_amount: number | string
  written_off_principal_amount: number | string
  written_off_interest_amount: number | string
  written_off_fee_amount: number | string
}

export type DebtListSummary = Omit<DebtSummary, 'installments'>

/**
 * List-page debt DTO: the debt row, slim installments, and the summary
 * precomputed server-side with the same summarizeDebt() the client used
 * to run over the full enriched payload (every payment + allocation of
 * every debt). Payments are only fetched for legacy debts with no
 * schedule rows, whose synthetic summary needs the payments sum;
 * allocations are never needed for the summary (installment paid_*
 * columns are maintained from them by recomputeInstallmentPaid).
 */
export interface DebtListItem extends Debt {
  installments: DebtListInstallment[]
  summary: DebtListSummary
}

async function getDebtsListInternal(
  statusFilter?: 'active',
  installmentHorizonDate?: string,
): Promise<DebtListItem[]> {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return []

  // Server-computed summaries (overdue amounts) must use the same
  // calendar "today" as the client, i.e. the user's profile timezone —
  // not the server's local date, which flips a day early/late.
  const summaryTimeZone = await getUserTimeZone()
  const [summaryYear, summaryMonth, summaryDay] = getZonedDateString(new Date(), summaryTimeZone)
    .split("-")
    .map(Number)
  // Local noon: diffCalendarDays reads local Y/M/D parts, so this stays
  // correct whatever timezone the server process itself runs in.
  const summaryToday = new Date(summaryYear, summaryMonth - 1, summaryDay, 12, 0, 0, 0)

  let debtsQuery = supabase
    .from('debts')
    .select('*')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
  if (statusFilter) debtsQuery = debtsQuery.eq('status', statusFilter)
  const { data: debtsData, error } = await debtsQuery

  if (error || !debtsData) return []
  const debts = debtsData as Debt[]
  if (debts.length === 0) return []

  const debtIds = debts.map((d) => d.id)
  const { data: instRows } = await supabase
    .from('debt_installments')
    .select(
      'debt_id, sequence, due_date, principal_amount, interest_amount, fee_amount, paid_principal_amount, paid_interest_amount, paid_fee_amount, written_off_principal_amount, written_off_interest_amount, written_off_fee_amount',
    )
    .in('debt_id', debtIds)
    .order('sequence', { ascending: true })

  const instByDebt = new Map<string, DebtListInstallment[]>()
  for (const row of (instRows ?? []) as Array<DebtListInstallment & { debt_id: string }>) {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { debt_id: _omitDebtId, ...slim } = row
    const list = instByDebt.get(row.debt_id) ?? []
    list.push(slim)
    instByDebt.set(row.debt_id, list)
  }

  const legacyDebtIds = debts.filter((d) => !(instByDebt.get(d.id)?.length)).map((d) => d.id)
  const paymentsByDebt = new Map<string, Array<{ amount: number | string }>>()
  if (legacyDebtIds.length > 0) {
    const { data: legacyPayments } = await supabase
      .from('debt_payments')
      .select('debt_id, amount')
      .in('debt_id', legacyDebtIds)
    for (const p of (legacyPayments ?? []) as Array<{ debt_id: string; amount: number | string }>) {
      const list = paymentsByDebt.get(p.debt_id) ?? []
      list.push({ amount: p.amount })
      paymentsByDebt.set(p.debt_id, list)
    }
  }

  return debts.map((d) => {
    const installments = instByDebt.get(d.id) ?? []
    const fullSummary = summarizeDebt(
      {
        initial_amount: d.initial_amount,
        remaining_amount: d.remaining_amount,
        due_date: d.due_date,
        installments,
        payments: paymentsByDebt.get(d.id) ?? [],
      },
      summaryToday,
    )
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { installments: _summaryInstallments, ...summary } = fullSummary

    // Due-center DTO: truncate installments to the calendar horizon
    // (summary scalars above are computed from the FULL schedule).
    // Legacy debts have no installment rows — keep the synthetic row
    // summarizeDebt produced so calendar rendering keeps working.
    let dtoInstallments = installments
    if (installmentHorizonDate) {
      dtoInstallments =
        installments.length > 0
          ? installments.filter(
              (inst) => !inst.due_date || inst.due_date.slice(0, 10) <= installmentHorizonDate,
            )
          : fullSummary.installments.map((inst) => ({
              sequence: inst.sequence,
              due_date: inst.due_date,
              principal_amount: inst.principal_amount,
              interest_amount: inst.interest_amount ?? 0,
              fee_amount: inst.fee_amount ?? 0,
              paid_principal_amount: inst.paid_principal_amount ?? 0,
              paid_interest_amount: inst.paid_interest_amount ?? 0,
              paid_fee_amount: inst.paid_fee_amount ?? 0,
              written_off_principal_amount: inst.written_off_principal_amount ?? 0,
              written_off_interest_amount: inst.written_off_interest_amount ?? 0,
              written_off_fee_amount: inst.written_off_fee_amount ?? 0,
            }))
    }

    return { ...d, installments: dtoInstallments, summary }
  })
}

export async function getDebtsForList(): Promise<DebtListItem[]> {
  return getDebtsListInternal()
}

/**
 * Active debts for Due Center: same slim DTO as the list, but only
 * active contracts and only installments due within the calendar
 * horizon (overdue included). Summary scalars still cover the full
 * schedule, so next-due amounts/counts are unchanged.
 */
export async function getDebtsForDueCenter(
  horizonDate: string,
): Promise<DebtListItem[]> {
  return getDebtsListInternal('active', horizonDate)
}

async function getDebtByIdUncached(
  id: string,
  paymentsLimit?: number,
): Promise<EnrichedDebtWithPayments | null> {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return null

  const { data: debtData, error } = await supabase
    .from('debts')
    .select('*')
    .eq('id', id)
    .eq('user_id', user.id)
    .single()

  if (error || !debtData) return null
  const debt = debtData as Debt

  // Payments are fetched separately so callers that only render recent
  // payments (detail page: latest 5) don't transfer the whole history.
  // Ownership was verified by the debt row fetch above (debt_payments
  // has no user_id column; access is scoped by debt_id + RLS).
  let paymentsQuery = supabase
    .from('debt_payments')
    .select('*, transaction:transactions(id, account_id)')
    .eq('debt_id', id)
    .order('payment_date', { ascending: false })
    .order('created_at', { ascending: false })
  if (paymentsLimit) paymentsQuery = paymentsQuery.limit(paymentsLimit)

  const [{ rows: installments }, paymentsResult] = await Promise.all([
    fetchInstallmentsForDebts(supabase, [id]),
    paymentsQuery,
  ])
  const payments = (paymentsResult.data ?? []) as unknown as EnrichedDebtPayment[]
  const allocations = await fetchAllocationsForPayments(
    supabase,
    payments.map((p) => p.id),
  )
  const [enriched] = attachSchedules([{ ...debt, payments }], installments, allocations)
  return enriched ?? null
}

// React cache(): memoized per server request, keyed by id + payments limit.
const getDebtByIdCached = cache(async (key: string): Promise<EnrichedDebtWithPayments | null> => {
  const sep = key.lastIndexOf(':')
  const id = key.slice(0, sep)
  const limitStr = key.slice(sep + 1)
  return getDebtByIdUncached(id, limitStr ? Number(limitStr) : undefined)
})

export async function getDebtById(
  id: string,
  paymentsLimit?: number,
): Promise<EnrichedDebtWithPayments | null> {
  return getDebtByIdCached(`${id}:${paymentsLimit ?? ''}`)
}

/** Single debt row only (no payments/installments) — e.g. history page header. */
export async function getDebtRow(id: string): Promise<Debt | null> {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return null
  const { data, error } = await supabase
    .from('debts')
    .select('*')
    .eq('id', id)
    .eq('user_id', user.id)
    .single()
  if (error || !data) return null
  return data as Debt
}

export interface DebtWriteOffEvent {
  id: string
  debt_id: string
  amount: number
  principal_amount: number
  interest_amount: number
  fee_amount: number
  currency: string
  note: string | null
  created_at: string
}

/** Write-off history for a debt (per-event), newest first. */
export async function getDebtWriteOffs(debtId: string): Promise<DebtWriteOffEvent[]> {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return []

  const { data: ownedDebt } = await supabase
    .from('debts')
    .select('id')
    .eq('id', debtId)
    .eq('user_id', user.id)
    .maybeSingle()
  if (!ownedDebt) return []

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from('debt_write_offs') as any)
    .select('id, debt_id, amount, principal_amount, interest_amount, fee_amount, currency, note, created_at')
    .eq('debt_id', debtId)
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })

  if (error || !data) return []
  return data as DebtWriteOffEvent[]
}

/** One page of a debt's payments (with allocations), newest first, + exact total. */
export async function getDebtPaymentsPage(
  debtId: string,
  offset: number,
  limit: number,
): Promise<{ payments: EnrichedDebtPayment[]; total: number }> {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return { payments: [], total: 0 }

  // Ownership check (debt_payments has no user_id column — scoping is by
  // debt_id under RLS, verified here against the owned debt row).
  const { data: ownedDebt } = await supabase
    .from('debts')
    .select('id')
    .eq('id', debtId)
    .eq('user_id', user.id)
    .maybeSingle()
  if (!ownedDebt) return { payments: [], total: 0 }

  const safeOffset = Math.max(0, Math.trunc(offset) || 0)
  const safeLimit = Math.min(Math.max(Math.trunc(limit) || 30, 1), 100)

  const [pageResult, countResult] = await Promise.all([
    supabase
      .from('debt_payments')
      .select('*, transaction:transactions(id, account_id)')
      .eq('debt_id', debtId)
      .order('payment_date', { ascending: false })
      .order('created_at', { ascending: false })
      .range(safeOffset, safeOffset + safeLimit - 1),
    supabase
      .from('debt_payments')
      .select('id', { count: 'exact', head: true })
      .eq('debt_id', debtId),
  ])

  if (pageResult.error) return { payments: [], total: countResult.count ?? 0 }
  const payments = (pageResult.data ?? []) as unknown as EnrichedDebtPayment[]
  const allocations = await fetchAllocationsForPayments(
    supabase,
    payments.map((p) => p.id),
  )
  const allocByPayment = new Map<string, DebtPaymentAllocation[]>()
  for (const a of allocations) {
    const list = allocByPayment.get(a.payment_id) ?? []
    list.push(a)
    allocByPayment.set(a.payment_id, list)
  }
  return {
    payments: payments.map((p) => ({ ...p, allocations: allocByPayment.get(p.id) ?? [] })),
    total: countResult.count ?? 0,
  }
}

export async function createDebt(input: {
  type: DebtType
  counterpartyName: string
  initialAmount: number
  currency?: string
  dueDate?: string | null
  notes?: string | null
  accountId?: string | null
  recordTransaction?: boolean
  startDate?: string | null
  schedule?: {
    mode?: 'once' | 'installments'
    installmentCount?: number | null
    frequency?: 'monthly' | 'weekly' | 'biweekly'
    intervalCount?: number | null
    intervalUnit?: 'day' | 'week' | 'month' | null
    annualRatePercent?: number | null
    upfrontFeeAmount?: number | null
    plannedPaymentAmount?: number | null
    firstDueDate?: string | null
  } | null
}) {
  const validation = debtSchema.safeParse(input)
  if (!validation.success) {
    const firstIssue = validation.error.issues[0]
    return { error: firstIssue?.message || 'Invalid input' }
  }

  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Unauthorized' }
  }

  let currency: string = DEFAULT_CURRENCY
  if (validation.data.currency) {
    const normalizedCurrency = normalizeCurrencyCodeStrict(validation.data.currency)
    if (!normalizedCurrency) {
      return { error: 'Unsupported or invalid currency code.' }
    }
    currency = normalizedCurrency
  }
  const initialAmount = roundMoney(validation.data.initialAmount, currency)
  if (!Number.isFinite(initialAmount) || initialAmount <= 0) {
    return { error: 'Amount must be greater than 0' }
  }

  // --- Build the schedule -------------------------------------------------
  const sched = validation.data.schedule
  const mode = sched?.mode ?? 'once'
  const interval: ScheduleInterval =
    sched?.intervalCount != null && sched?.intervalUnit
      ? { count: sched.intervalCount, unit: sched.intervalUnit }
      : intervalFromLegacyFrequency(sched?.frequency)
  if (!isValidScheduleInterval(interval)) {
    return { error: 'Interval jadwal tidak valid untuk satuan ini.' }
  }
  const legacyFrequency = scheduleIntervalToLegacyFrequency(interval)
  const annualRate = Math.round((sched?.annualRatePercent ?? 0) * 100) / 100 // percent, 2dp
  const upfrontFee = roundMoney(sched?.upfrontFeeAmount ?? 0, currency)
  const plannedPayment = sched?.plannedPaymentAmount ?? null
  const todayStr = getZonedDateString(new Date(), await getUserTimeZone())
  // Scheduled installments need an anchor date (decision: required, the UI
  // blocks empty submissions too). "No schedule" debts may stay undated:
  // firstDue is then null and the single schedule row carries no deadline
  // instead of silently defaulting to today.
  const firstDue =
    dateOnly(sched?.firstDueDate) ?? dateOnly(validation.data.dueDate)
  if (mode === 'installments' && !firstDue) {
    return { error: 'Tanggal cicilan pertama wajib diisi untuk cicilan terjadwal.' }
  }

  let scheduleRows: ScheduleRowInput[]
  let plannedStored: number | null = null
  try {
    if (mode === 'installments') {
      const built = buildSchedule({
        principal: initialAmount,
        currency,
        annualRatePercent: annualRate,
        upfrontFee,
        count: sched?.installmentCount ?? null,
        plannedPayment,
        firstDueDate: firstDue as string,
        interval,
      })
      scheduleRows = built.rows
      plannedStored = roundMoney(built.paymentPerPeriod, currency)
    } else {
      scheduleRows = [
        {
          sequence: 1,
          due_date: firstDue,
          principal_amount: initialAmount,
          interest_amount: 0,
          fee_amount: upfrontFee,
          total_amount: roundMoney(initialAmount + upfrontFee, currency),
        },
      ]
      // "Once" debts have no repeating period, so a planned per-period
      // amount is meaningless there — never persist one for them.
      plannedStored = null
    }
  } catch (err) {
    const code = err instanceof Error ? err.message : 'INVALID_SCHEDULE'
    return { error: SCHEDULE_ERROR_MESSAGES[code] || 'Jadwal cicilan tidak valid.' }
  }

  // If linking an account transaction on initial debt/receivable creation
  if (input.accountId && input.recordTransaction !== false) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: acc, error: accErr } = await (supabase.from('accounts') as any)
      .select('id, name, currency, current_balance')
      .eq('id', input.accountId)
      .eq('user_id', user.id)
      .single()

    if (accErr || !acc) {
      return { error: 'Akun terpilih tidak ditemukan' }
    }

    const accountCurrency = acc.currency ? normalizeCurrencyCodeStrict(acc.currency) : null
    if (!accountCurrency || accountCurrency !== currency) {
      return {
        error: `Mata uang akun (${acc.currency || '?'}) tidak sesuai dengan mata uang utang (${currency}).`,
      }
    }

    if (input.type === 'receivable') {
      const currentBal = Number(acc.current_balance) || 0
      if (currentBal - initialAmount < 0) {
        return {
          error: `Saldo akun (${acc.name}) tidak mencukupi untuk meminjamkan dana sebesar ${formatCurrency(initialAmount, acc.currency)}.`,
        }
      }
    }
  }

  const baseInsert = {
    user_id: user.id,
    type: validation.data.type,
    counterparty_name: validation.data.counterpartyName.trim(),
    initial_amount: initialAmount,
    remaining_amount: initialAmount,
    currency,
    status: 'active',
    due_date: scheduleRows[0]?.due_date ?? validation.data.dueDate ?? null,
    notes: validation.data.notes?.trim() || null,
  }
  const fullInsert = {
    ...baseInsert,
    start_date: dateOnly(validation.data.startDate) ?? todayStr,
    interest_rate_percent: annualRate,
    upfront_fee_amount: upfrontFee,
    written_off_amount: 0,
    schedule_frequency: legacyFrequency,
    schedule_interval_count: interval.count,
    schedule_interval_unit: interval.unit,
    planned_payment_amount: plannedStored,
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let { data: debt, error } = await (supabase.from('debts') as any)
    .insert(fullInsert)
    .select()
    .single()
  let scheduleAvailable = true
  const NEW_COLUMN_PATTERN =
    /start_date|interest_rate_percent|upfront_fee_amount|written_off_amount|schedule_frequency|schedule_interval|planned_payment_amount/
  if (error && NEW_COLUMN_PATTERN.test(error.message || '')) {
    // Migration 037 not applied yet: fall back to the legacy column set so
    // creating a record still works (schedule simply is not persisted).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const retry = await (supabase.from('debts') as any)
      .insert(baseInsert)
      .select()
      .single()
    if (retry.error) {
      return { error: friendlyDbError(retry.error, retry.error.message) }
    }
    debt = retry.data
    error = null
    scheduleAvailable = false
  }
  if (error) {
    return { error: friendlyDbError(error, error.message) }
  }

  if (scheduleAvailable) {
    const { error: scheduleError } = await supabase.from('debt_installments').insert(
      scheduleRows.map((r) => ({
        debt_id: debt.id,
        user_id: user.id,
        sequence: r.sequence,
        due_date: r.due_date,
        principal_amount: r.principal_amount,
        interest_amount: r.interest_amount,
        fee_amount: r.fee_amount,
        currency,
      })),
    )
    if (scheduleError) {
      await supabase.from('debts').delete().eq('id', debt.id).eq('user_id', user.id)
      return { error: friendlyDbError(scheduleError, scheduleError.message) }
    }
  }

  // Create linked initial disbursement/receipt transaction (principal only)
  if (input.accountId && input.recordTransaction !== false) {
    const txType = validation.data.type === 'receivable' ? 'expense' : 'income'
    const categoryId = await findLoanCategoryId(supabase, user.id, txType)
    const counterpartyName = validation.data.counterpartyName.trim()
    const notes = validation.data.notes?.trim()
    const txDesc =
      validation.data.type === 'receivable'
        ? `Pemberian Pinjaman ke ${counterpartyName}${notes ? ` (${notes})` : ''} [Ref:debt-${debt.id}]`
        : `Pencairan Utang dari ${counterpartyName}${notes ? ` (${notes})` : ''} [Ref:debt-${debt.id}]`

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: txError } = await (supabase.from('transactions') as any).insert({
      user_id: user.id,
      account_id: input.accountId,
      category_id: categoryId,
      type: txType,
      amount: initialAmount,
      currency,
      description: txDesc,
      transaction_date: new Date().toISOString(),
    })
    if (txError) {
      await supabase.from('debts').delete().eq('id', debt.id).eq('user_id', user.id)
      return { error: friendlyDbError(txError, txError.message) }
    }
  }

  revalidateDebtPaths(debt.id)
  return { data: debt }
}

export async function updateDebt(
  id: string,
  input: {
    counterpartyName: string
    dueDate?: string | null
    notes?: string | null
    status?: DebtStatus
  }
) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }
  const patch: Record<string, unknown> = {
    counterparty_name: input.counterpartyName.trim(),
    notes: input.notes?.trim() || null,
  }
  // Only touch the header due date when the caller actually edited it:
  // the edit form omits it for multi-row schedules, whose per-installment
  // dates are rescheduled from the detail view instead.
  if (input.dueDate !== undefined) patch.due_date = dateOnly(input.dueDate)
  if (input.status) patch.status = input.status
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase.from('debts') as any)
    .update(patch)
    .eq('id', id)
    .eq('user_id', user.id)

  if (error) {
    return { error: error.message }
  }

  // Single-row ("no schedule") debts: the header due_date is the only
  // schedule row's date — keep them in sync, otherwise recomputeDebt
  // resurrects the row's old date over an edited/cleared header. Multi-row
  // schedules keep their per-installment dates (rescheduling lives in the
  // detail view). Best-effort: pre-migration databases reject NULL here.
  if (input.dueDate !== undefined) {
    const { rows } = await fetchInstallmentsForDebts(supabase, [id])
    if (rows.length === 1 && rows[0].id) {
      await supabase
        .from('debt_installments')
        .update({
          due_date: dateOnly(input.dueDate),
          updated_at: new Date().toISOString(),
        })
        .eq('id', rows[0].id)
        .eq('user_id', user.id)
    }
  }

  revalidateDebtPaths(id)
  return { success: true }
}

export async function deleteDebt(
  id: string,
  options: { deleteTransactions?: boolean } = {},
) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  const { data: ownedDebt } = await supabase
    .from('debts')
    .select('id')
    .eq('id', id)
    .eq('user_id', user.id)
    .maybeSingle()
  if (!ownedDebt) return { error: 'Data utang/piutang tidak ditemukan' }

  if (options.deleteTransactions) {
    const { data: payments, error: paymentsError } = await supabase
      .from('debt_payments')
      .select('linked_transaction_id')
      .eq('debt_id', id)
    if (paymentsError) return { error: paymentsError.message }

    const linkedTransactionIds = (payments || [])
      .map((payment) => payment.linked_transaction_id)
      .filter((transactionId): transactionId is string => Boolean(transactionId))

    if (linkedTransactionIds.length > 0) {
      const { error: paymentTransactionsError } = await supabase
        .from('transactions')
        .delete()
        .in('id', linkedTransactionIds)
        .eq('user_id', user.id)
      if (paymentTransactionsError) return { error: paymentTransactionsError.message }
    }

    const { error: initialTransactionError } = await supabase
      .from('transactions')
      .delete()
      .eq('user_id', user.id)
      .ilike('description', `%[Ref:debt-${id}]%`)
    if (initialTransactionError) return { error: initialTransactionError.message }
  } else {
    const { error: detachError } = await supabase
      .from('debt_payments')
      .update({ linked_transaction_id: null })
      .eq('debt_id', id)
    if (detachError) return { error: detachError.message }
  }

  // Installments & allocations cascade from the debt/payment rows.
  const { error } = await supabase.from('debts').delete().eq('id', id).eq('user_id', user.id)

  if (error) {
    return { error: error.message }
  }

  revalidateDebtPaths(id)
  return { success: true }
}

async function fetchOwnedDebtForPayment(
  supabase: ServerSupabase,
  userId: string,
  debtId: string,
) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: debt } = await (supabase.from('debts') as any)
    .select('*')
    .eq('id', debtId)
    .eq('user_id', userId)
    .single()
  return debt
}

/**
 * Payment dates are calendar dates (DATE column since migration 050).
 * Accepts either YYYY-MM-DD or a full ISO instant from older clients —
 * the latter is read in the effective timezone. Also returns the linked
 * ledger transaction's instant anchored at noon in that timezone.
 */
async function normalizePaymentDate(value: string): Promise<{ dateStr: string; txDateIso: string }> {
  const timeZone = await getUserTimeZone();
  const trimmed = (value ?? "").trim();
  const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? trimmed
    : instantToDateStringInTimeZone(trimmed, timeZone);
  // Keep same-day entries on a real timestamp so they sort naturally with
  // other "now" transactions (e.g. disbursement). Backdated date-only
  // inputs stay anchored to noon in the effective timezone.
  const todayStr = instantToDateStringInTimeZone(new Date().toISOString(), timeZone);
  if (dateStr === todayStr) {
    return { dateStr, txDateIso: new Date().toISOString() };
  }
  return { dateStr, txDateIso: zonedDateToUtc(dateStr, timeZone, 12, 0, 0) };
}

function resolveDebtCurrency(debt: { currency?: string | null }): string | null {
  if (!debt.currency) return DEFAULT_CURRENCY
  return normalizeCurrencyCodeStrict(debt.currency)
}

/**
 * Server-side guard for payment/write-off mutations: the debt must accept
 * the mutation in its current status, and the amount must not exceed what
 * is still owed (plus any capacity freed by reversing the payment being
 * edited). Returns an error message, or null when the mutation may proceed.
 * The UI hiding settled debts is not a substitute for this check.
 */
async function guardDebtMutation(
  supabase: ServerSupabase,
  userId: string,
  debt: {
    id: string
    currency: string
    status?: string | null
    initial_amount?: number | string | null
    remaining_amount?: number | string | null
    due_date?: string | null
  },
  amount: number,
  currency: string,
  options?: { allowSettled?: boolean; extraCapacity?: number },
): Promise<string | null> {
  if (debt.status === 'cancelled') {
    return 'Catatan utang/piutang ini sudah dibatalkan dan tidak dapat diubah.'
  }
  if (!options?.allowSettled && debt.status && debt.status !== 'active') {
    return 'Catatan utang/piutang ini sudah selesai dan tidak dapat menerima pembayaran atau perubahan baru.'
  }
  const { rows: installments, available } = await fetchInstallmentsForDebts(supabase, [debt.id])
  const totalRemaining =
    available && installments.length > 0
      ? summarizeDebt({
          initial_amount: debt.initial_amount ?? 0,
          remaining_amount: debt.remaining_amount ?? 0,
          due_date: debt.due_date ?? null,
          installments,
        }).totalRemaining
      : Math.max(0, toNum(debt.remaining_amount))
  const capacity = roundMoney(totalRemaining + (options?.extraCapacity ?? 0), currency)
  if (amount > capacity) {
    return `Nominal melebihi sisa kewajiban (${formatCurrency(capacity, currency)}).`
  }
  return null
}

export async function addDebtPayment(input: {
  debtId: string
  amount: number
  paymentDate: string
  accountId?: string | null
}) {
  const validation = debtPaymentSchema.safeParse(input)
  if (!validation.success) {
    const firstIssue = validation.error.issues[0]
    return { error: firstIssue?.message || 'Invalid input' }
  }

  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Unauthorized' }
  }

  const debt = await fetchOwnedDebtForPayment(supabase, user.id, input.debtId)
  if (!debt) return { error: 'Data utang/piutang tidak ditemukan' }

  const debtCurrency = resolveDebtCurrency(debt)
  if (!debtCurrency) {
    return { error: 'Unsupported or invalid currency on this debt record.' }
  }
  const amount = roundMoney(validation.data.amount, debtCurrency)
  if (!Number.isFinite(amount) || amount <= 0) {
    return { error: 'Amount must be greater than 0' }
  }
  const guardError = await guardDebtMutation(supabase, user.id, debt, amount, debtCurrency)
  if (guardError) return { error: guardError }
  const normalizedPayment = await normalizePaymentDate(validation.data.paymentDate)

  let linkedTxId: string | null = null

  if (input.accountId) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: acc, error: accErr } = await (supabase.from('accounts') as any)
      .select('id, name, currency, current_balance')
      .eq('id', input.accountId)
      .eq('user_id', user.id)
      .single()

    if (accErr || !acc) {
      return { error: 'Akun mutasi tidak ditemukan' }
    }

    const accountCurrency = acc.currency ? normalizeCurrencyCodeStrict(acc.currency) : null
    if (!accountCurrency) {
      return { error: 'Akun memiliki currency yang tidak valid/tidak didukung.' }
    }
    if (accountCurrency !== debtCurrency) {
      return {
        error: `Mata uang akun (${accountCurrency}) tidak sesuai dengan mata uang utang (${debtCurrency}). Silakan pilih akun bermata uang ${debtCurrency} atau lakukan konversi di menu Transfer.`,
      }
    }

    if (debt.type === 'debt') {
      const currentBal = Number(acc.current_balance) || 0
      if (currentBal - amount < 0) {
        return {
          error: `Saldo akun ${acc.name} tidak mencukupi untuk membayar cicilan. (Tersedia: ${formatCurrency(currentBal, accountCurrency)}, Dibutuhkan: ${formatCurrency(amount, accountCurrency)})`,
        }
      }
    }

    const txType = debt.type === 'debt' ? 'expense' : 'income'
    const categoryId = await findLoanCategoryId(supabase, user.id, txType)

    if (categoryId) {
      const desc = debt.type === 'debt'
        ? `Pembayaran Cicilan Utang ke ${debt.counterparty_name}`
        : `Penerimaan Pembayaran Piutang dari ${debt.counterparty_name}`

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: tx, error: txError } = await (supabase.from('transactions') as any)
        .insert({
          user_id: user.id,
          account_id: input.accountId,
          category_id: categoryId,
          type: txType,
          amount,
          currency: debtCurrency,
          description: desc,
          transaction_date: normalizedPayment.txDateIso,
        })
        .select('id')
        .single()

      if (txError) {
        return { error: friendlyDbError(txError, txError.message) }
      }

      if (tx) {
        linkedTxId = tx.id
      }
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from('debt_payments') as any)
    .insert({
      debt_id: input.debtId,
      amount,
      currency: debtCurrency,
      payment_date: normalizedPayment.dateStr,
      linked_transaction_id: linkedTxId,
    })
    .select()
    .single()

  if (error) {
    return { error: friendlyDbError(error, error.message) }
  }

  const allocated = await persistAllocation(supabase, user.id, debt, data.id, amount, debtCurrency)
  if (!allocated) {
    // Schedule tables unavailable (pre-migration): legacy recompute.
    await recomputeDebt(supabase, user.id, input.debtId)
  }

  revalidateDebtPaths(input.debtId)
  return { data }
}

export async function updateDebtPayment(input: {
  paymentId: string
  debtId: string
  amount: number
  paymentDate: string
  accountId?: string | null
}) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: payment, error: pErr } = await (supabase.from('debt_payments') as any)
    .select('*, debt:debts(*)')
    .eq('id', input.paymentId)
    .single()

  if (pErr || !payment) {
    return { error: 'Data cicilan tidak ditemukan' }
  }

  const debt = payment.debt
  if (!debt || debt.user_id !== user.id || debt.id !== input.debtId) {
    return { error: 'Data cicilan tidak ditemukan' }
  }
  const debtCurrency = resolveDebtCurrency(debt)
  if (!debtCurrency) {
    return { error: 'Unsupported or invalid currency on this debt record.' }
  }
  const newAmount = roundMoney(Number(input.amount) || 0, debtCurrency)
  if (!Number.isFinite(newAmount) || newAmount <= 0) {
    return { error: 'Amount must be greater than 0' }
  }
  // Editing a payment on a debt it settled is legitimate: capacity is the
  // current remaining plus what this payment itself frees when reversed.
  const editGuardError = await guardDebtMutation(supabase, user.id, debt, newAmount, debtCurrency, {
    allowSettled: true,
    extraCapacity: roundMoney(Number(payment.amount) || 0, debtCurrency),
  })
  if (editGuardError) return { error: editGuardError }
  const normalizedPayment = await normalizePaymentDate(input.paymentDate)
  let linkedTxId: string | null = payment.linked_transaction_id

  if (input.accountId) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: targetAcc, error: targetAccErr } = await (supabase.from('accounts') as any)
      .select('id, name, currency, current_balance')
      .eq('id', input.accountId)
      .eq('user_id', user.id)
      .single()

    if (targetAccErr || !targetAcc) {
      return { error: 'Akun mutasi tidak ditemukan' }
    }

    const targetAccCurrency = targetAcc.currency ? normalizeCurrencyCodeStrict(targetAcc.currency) : null
    if (!targetAccCurrency) {
      return { error: 'Akun memiliki currency yang tidak valid/tidak didukung.' }
    }
    if (targetAccCurrency !== debtCurrency) {
      return {
        error: `Mata uang akun (${targetAccCurrency}) tidak sesuai dengan mata uang utang (${debtCurrency}).`,
      }
    }

    const oldAmount = roundMoney(Number(payment.amount) || 0, debtCurrency)

    // Where did the existing linked transaction actually move money? The
    // balance guard differs per direction and per account switch: staying
    // on the same account only needs the delta covered, while switching
    // accounts must cover the full new amount on the target (payable) and
    // the full old amount clawed back from the source (receivable).
    let oldTxAccountId: string | null = null
    if (linkedTxId) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: oldTx } = await (supabase.from('transactions') as any)
        .select('account_id')
        .eq('id', linkedTxId)
        .eq('user_id', user.id)
        .maybeSingle()
      oldTxAccountId = oldTx?.account_id ?? null
    }
    const sameAccount = !!oldTxAccountId && oldTxAccountId === input.accountId

    if (debt.type === 'debt') {
      const currentBal = Number(targetAcc.current_balance) || 0
      const needed = sameAccount ? newAmount - oldAmount : newAmount
      if (currentBal - needed < 0) {
        return {
          error: `Perubahan gagal: Saldo akun ${targetAcc.name} tidak mencukupi untuk pembayaran ini. (Tersedia: ${formatCurrency(currentBal, targetAccCurrency)})`,
        }
      }
    } else if (linkedTxId) {
      // Receivable clawback comes out of the OLD account: same-account
      // edits only lose the delta, a switch loses the whole old amount.
      if (sameAccount) {
        const currentBal = Number(targetAcc.current_balance) || 0
        const delta = oldAmount - newAmount
        if (delta > 0 && currentBal - delta < 0) {
          return {
            error: `Perubahan gagal: Saldo akun ${targetAcc.name} tidak mencukupi untuk menarik kembali kelebihan dana (${formatCurrency(delta, targetAccCurrency)}).`,
          }
        }
      } else if (oldTxAccountId) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data: oldAcc } = await (supabase.from('accounts') as any)
          .select('name, current_balance')
          .eq('id', oldTxAccountId)
          .eq('user_id', user.id)
          .maybeSingle()
        const oldBal = Number(oldAcc?.current_balance) || 0
        if (oldBal - oldAmount < 0) {
          return {
            error: `Perubahan gagal: Saldo akun ${oldAcc?.name ?? 'lama'} tidak mencukupi untuk menarik kembali dana pembayaran (${formatCurrency(oldAmount, targetAccCurrency)}).`,
          }
        }
      }
    }

    if (linkedTxId) {
      // Split-payment defense-in-depth (migration 056): a direct parent
      // update on a multi-leg row desyncs legs from the parent total (the
      // parent sync trigger only maintains single-leg rows). Collapse to a
      // single leg via the atomic RPC instead; other parent fields are
      // preserved from the fetched row.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: legs } = await (supabase.from('transaction_splits') as any)
        .select('id')
        .eq('transaction_id', linkedTxId)
        .eq('user_id', user.id)
      if (Array.isArray(legs) && legs.length > 1) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data: txRow } = await (supabase.from('transactions') as any)
          .select('account_id, category_id, type, currency, description, tags, items, transaction_date')
          .eq('id', linkedTxId)
          .eq('user_id', user.id)
          .maybeSingle()
        if (!txRow) return { error: 'Transaksi terkait tidak ditemukan' }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { error: rpcErr } = await (supabase as any).rpc('update_transaction_with_splits', {
          p_transaction_id: linkedTxId,
          p_user_id: user.id,
          p_account_id: input.accountId,
          p_category_id: txRow.category_id,
          p_type: txRow.type,
          p_amount: newAmount,
          p_currency: txRow.currency ?? debtCurrency,
          p_description: txRow.description ?? null,
          p_tags: txRow.tags ?? [],
          p_items: txRow.items ?? null,
          p_transaction_date: normalizedPayment.txDateIso,
          p_payments: [{ accountId: input.accountId, amount: newAmount }],
        })
        if (rpcErr) return { error: friendlyDbError(rpcErr, rpcErr.message) }
      } else {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { error: txUpdErr } = await (supabase.from('transactions') as any)
          .update({
            account_id: input.accountId,
            amount: newAmount,
            transaction_date: normalizedPayment.txDateIso,
          })
          .eq('id', linkedTxId)
          .eq('user_id', user.id)
        if (txUpdErr) return { error: friendlyDbError(txUpdErr, txUpdErr.message) }
      }
    } else {
      const txType = debt?.type === 'debt' ? 'expense' : 'income'
      const categoryId = await findLoanCategoryId(supabase, user.id, txType)

      if (categoryId) {
        const desc = debt?.type === 'debt'
          ? `Pembayaran Cicilan Utang ke ${debt?.counterparty_name || 'Pihak'}`
          : `Penerimaan Pelunasan Piutang dari ${debt?.counterparty_name || 'Pihak'}`

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data: newTx, error: newTxErr } = await (supabase.from('transactions') as any)
          .insert({
            user_id: user.id,
            account_id: input.accountId,
            category_id: categoryId,
            type: txType,
            amount: newAmount,
            currency: debtCurrency,
            description: desc,
            transaction_date: normalizedPayment.txDateIso,
          })
          .select('id')
          .single()

        if (newTxErr) return { error: friendlyDbError(newTxErr, newTxErr.message) }
        if (newTx) {
          linkedTxId = newTx.id
        }
      }
    }
  } else if (!input.accountId && linkedTxId) {
    await supabase.from('transactions').delete().eq('id', linkedTxId).eq('user_id', user.id)
    linkedTxId = null
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase.from('debt_payments') as any)
    .update({
      amount: newAmount,
      currency: debtCurrency,
      payment_date: normalizedPayment.dateStr,
      linked_transaction_id: linkedTxId,
    })
    .eq('id', input.paymentId)

  if (error) {
    return { error: friendlyDbError(error, error.message) }
  }

  // Re-allocate from scratch so installment paid_* columns stay exact.
  await clearPaymentAllocations(supabase, input.paymentId)
  const allocated = await persistAllocation(
    supabase,
    user.id,
    debt,
    input.paymentId,
    newAmount,
    debtCurrency,
  )
  if (!allocated) {
    await recomputeDebt(supabase, user.id, input.debtId)
  }

  revalidateDebtPaths(input.debtId)
  return { success: true }
}

export async function deleteDebtPayment(paymentId: string, debtId: string) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: payment } = await (supabase.from('debt_payments') as any)
    .select('*, debt:debts(*), transaction:transactions(*, account:accounts(*))')
    .eq('id', paymentId)
    .single()

  if (!payment || !payment.debt || payment.debt.user_id !== user.id || payment.debt.id !== debtId) {
    return { error: 'Data cicilan tidak ditemukan' }
  }

  if (payment?.transaction) {
    const tx = payment.transaction
    if (tx.type === 'income' && tx.account) {
      const currentBal = Number(tx.account.current_balance) || 0
      const paymentAmount = Number(payment.amount) || 0
      if (currentBal - paymentAmount < 0) {
        return {
          error: `Gagal membatalkan pelunasan piutang: Saldo akun ${tx.account.name} saat ini (${formatCurrency(currentBal, tx.account.currency)}) tidak mencukupi untuk menarik kembali dana sebesar ${formatCurrency(paymentAmount, tx.account.currency)}.`,
        }
      }
    }

    await supabase.from('transactions').delete().eq('id', tx.id).eq('user_id', user.id)
  }

  // Capture affected installments BEFORE deleting the payment cascades
  // its allocations away — previously every installment of the debt was
  // recomputed even though only the allocated ones can change.
  const { data: affectedAllocs } = await supabase
    .from('debt_payment_allocations')
    .select('installment_id')
    .eq('payment_id', paymentId)
  const affectedInstallmentIds = [
    ...new Set((affectedAllocs ?? []).map((a) => a.installment_id)),
  ]

  const { error } = await supabase.from('debt_payments').delete().eq('id', paymentId)

  if (error) {
    return { error: error.message }
  }

  // Allocations cascaded away with the payment; reset paid_* for the
  // affected installments and remaining on the debt.
  if (affectedInstallmentIds.length > 0) {
    await recomputeInstallmentPaid(supabase, affectedInstallmentIds)
  }
  await recomputeDebt(supabase, user.id, debtId)

  revalidateDebtPaths(debtId)
  return { success: true }
}

/** Write off / forgive part of the remaining obligation (no account movement). */
export async function writeOffDebt(input: { debtId: string; amount: number }) {
  const validation = debtWriteOffSchema.safeParse(input)
  if (!validation.success) {
    return { error: validation.error.issues[0]?.message || 'Invalid input' }
  }
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  const debt = await fetchOwnedDebtForPayment(supabase, user.id, input.debtId)
  if (!debt) return { error: 'Data utang/piutang tidak ditemukan' }
  const debtCurrency = resolveDebtCurrency(debt)
  if (!debtCurrency) return { error: 'Currency tidak valid pada catatan ini.' }

  const amount = roundMoney(validation.data.amount, debtCurrency)
  if (!(amount > 0)) return { error: 'Nominal harus lebih dari 0.' }
  const writeOffGuardError = await guardDebtMutation(supabase, user.id, debt, amount, debtCurrency)
  if (writeOffGuardError) return { error: writeOffGuardError }

  const { rows: installments, available } = await fetchInstallmentsForDebts(supabase, [debt.id])
  if (!available || installments.length === 0) {
    return { error: 'Jadwal cicilan tidak tersedia. Jalankan migrasi 037 terlebih dahulu.' }
  }

  // Apply the write-off FIFO (interest -> fee -> principal per installment,
  // oldest first) into the written_off_* columns.
  const sorted = [...installments].sort((a, b) => a.sequence - b.sequence)
  const { allocations } = allocatePayment(amount, sorted, debtCurrency)
  const appliedTotal = allocations.reduce((s, a) => s + a.total_amount, 0)
  if (!(appliedTotal > 0)) {
    return { error: 'Tidak ada sisa kewajiban untuk dihapus.' }
  }

  // Group allocations per installment and apply as ONE upsert (previously
  // one UPDATE per touched installment). Merging by id first also keeps
  // the upsert safe if an installment ever appears twice.
  const allocationByInstallment = new Map<string, { p: number; i: number; f: number }>()
  for (const a of allocations) {
    if (!a.installment.id) continue
    const cur = allocationByInstallment.get(a.installment.id) ?? { p: 0, i: 0, f: 0 }
    cur.p += a.principal_amount
    cur.i += a.interest_amount
    cur.f += a.fee_amount
    allocationByInstallment.set(a.installment.id, cur)
  }
  const instById = new Map(installments.map((inst) => [inst.id, inst]))
  const nowIso = new Date().toISOString()
  const rowsToUpsert = [...allocationByInstallment.entries()].map(([id, amt]) => {
    const inst = instById.get(id)!
    return {
      id,
      written_off_principal_amount: roundMoney(toNum(inst.written_off_principal_amount) + amt.p, debtCurrency),
      written_off_interest_amount: roundMoney(toNum(inst.written_off_interest_amount) + amt.i, debtCurrency),
      written_off_fee_amount: roundMoney(toNum(inst.written_off_fee_amount) + amt.f, debtCurrency),
      updated_at: nowIso,
    }
  })
  const patchedById = new Map(rowsToUpsert.map((r) => [r.id, r]))
  const patchedInstallments = installments.map((inst) => {
    const patch = patchedById.get(inst.id)
    return patch ? { ...inst, ...patch } : inst
  })

  let writeOffPersisted = false
  if (rowsToUpsert.length > 0) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: upsertError } = await (supabase.from('debt_installments') as any)
      .upsert(rowsToUpsert, { onConflict: 'id' })
    writeOffPersisted = !upsertError
  }
  if (!writeOffPersisted && rowsToUpsert.length > 0) {
    // Fallback: previous per-row updates.
    for (const row of rowsToUpsert) {
      const { id, ...patch } = row
      await supabase
        .from('debt_installments')
        .update(patch)
        .eq('id', id)
        .eq('user_id', user.id)
    }
    writeOffPersisted = true
  }

  await recomputeDebt(
    supabase,
    user.id,
    debt.id,
    writeOffPersisted ? patchedInstallments : undefined,
  )

  // Store per-event write-off history (best-effort; main write-off already applied).
  const appliedPrincipal = roundMoney(allocations.reduce((s, a) => s + a.principal_amount, 0), debtCurrency)
  const appliedInterest = roundMoney(allocations.reduce((s, a) => s + a.interest_amount, 0), debtCurrency)
  const appliedFee = roundMoney(allocations.reduce((s, a) => s + a.fee_amount, 0), debtCurrency)
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase.from('debt_write_offs') as any).insert({
      user_id: user.id,
      debt_id: debt.id,
      amount: roundMoney(appliedTotal, debtCurrency),
      principal_amount: appliedPrincipal,
      interest_amount: appliedInterest,
      fee_amount: appliedFee,
      currency: debtCurrency,
    })
  } catch {
    // Non-blocking: write-off was applied; history row can be missing if migration not applied.
  }

  revalidateDebtPaths(debt.id)
  return { success: true, appliedAmount: roundMoney(appliedTotal, debtCurrency) }
}

/** Move one installment's due date (restructure a single period). */
export async function rescheduleInstallment(input: { installmentId: string; newDueDate: string }) {
  const validation = debtRescheduleSchema.safeParse(input)
  if (!validation.success) {
    return { error: validation.error.issues[0]?.message || 'Invalid input' }
  }
  const newDue = dateOnly(validation.data.newDueDate)
  if (!newDue) return { error: 'Tanggal jatuh tempo tidak valid.' }

  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: inst, error: fetchErr } = await (supabase.from('debt_installments') as any)
    .select(
      'id, debt_id, principal_amount, interest_amount, fee_amount, paid_principal_amount, paid_interest_amount, paid_fee_amount, written_off_principal_amount, written_off_interest_amount, written_off_fee_amount, debt:debts(user_id, status)',
    )
    .eq('id', input.installmentId)
    .single()
  if (fetchErr || !inst || inst.debt?.user_id !== user.id) {
    return { error: 'Cicilan tidak ditemukan' }
  }
  if (inst.debt?.status !== 'active') {
    return { error: 'Catatan utang/piutang ini sudah selesai dan tidak dapat diubah jadwalnya.' }
  }
  if (installmentRemaining(inst).total <= 0) {
    return { error: 'Cicilan ini sudah lunas dan tidak dapat di-reschedule.' }
  }

  const { error } = await supabase
    .from('debt_installments')
    .update({ due_date: newDue, updated_at: new Date().toISOString() })
    .eq('id', input.installmentId)
    .eq('user_id', user.id)
  if (error) return { error: error.message }

  // Pass the just-fetched installments (with the new due date applied in
  // memory) so recomputeDebt skips its own installments refetch; it still
  // re-derives next-due/remaining from the allocations table as usual.
  const { rows: allInstallments, available } = await fetchInstallmentsForDebts(supabase, [inst.debt_id])
  const patchedInstallments = available
    ? allInstallments.map((i) => (i.id === input.installmentId ? { ...i, due_date: newDue } : i))
    : undefined
  await recomputeDebt(supabase, user.id, inst.debt_id, patchedInstallments)
  revalidateDebtPaths(inst.debt_id, 'schedule')
  return { success: true }
}
