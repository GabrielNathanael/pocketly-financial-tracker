'use server'

import { revalidatePath } from 'next/cache'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { EnrichedRecurringTransaction } from '@/types/database'
import { recurringTransactionSchema, RecurringTransactionInput } from '@/lib/validations/recurring'
import { processOneRecurringPeriod } from '@/lib/recurring/process-due-recurring'
import { getTodayDateStringInTimeZone } from '@/lib/utils/date'
import { resolveUserTimeZone } from '@/lib/utils/timezone-server'
import { fetchActiveTagRules } from '@/lib/tags/tag-rules'
import { roundMoney } from '@/lib/utils/currency'
import { DEFAULT_CURRENCY, normalizeCurrencyCodeStrict } from '@/lib/constants/currencies'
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

/**
 * Fetch all recurring transactions for the current user with joined account and category data
 */
export async function getRecurringTransactions(): Promise<EnrichedRecurringTransaction[]> {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return []

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from('recurring_transactions') as any)
    .select(`
      *,
      account:accounts(*),
      category:categories(*)
    `)
    .eq('user_id', user.id)
    .order('next_due_date', { ascending: true })

  if (error) {
    console.error('Error fetching recurring transactions:', error)
    return []
  }

  return (data as EnrichedRecurringTransaction[]) || []
}

/** Slim recurring projection used by the dashboard (due banner + safe-to-spend). */
export interface DashboardRecurringTransaction {
  id: string
  amount: number
  currency: string
  type: 'income' | 'expense'
  is_active: boolean
  next_due_date: string
  start_date?: string | null
  end_date?: string | null
  frequency: 'daily' | 'weekly' | 'monthly' | 'yearly'
  interval_count?: number | null
  anchor_day?: number | null
  account: { currency: string } | null
}

/**
 * Recurring rows for the dashboard banner/currency discovery and the
 * safe-to-spend widget. Keeps a narrow select (no joins beyond account
 * currency) but includes scheduling fields so the widget can project
 * obligations to month-end without an extra query.
 */
export async function getRecurringTransactionsForDashboard(): Promise<DashboardRecurringTransaction[]> {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return []

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from('recurring_transactions') as any)
    .select(`
      id, amount, currency, type, is_active, next_due_date, start_date, end_date,
      frequency, interval_count, anchor_day,
      account:accounts(currency)
    `)
    .eq('user_id', user.id)
    .order('next_due_date', { ascending: true })

  if (error) {
    console.error('Error fetching dashboard recurring transactions:', error)
    return []
  }

  return (data as DashboardRecurringTransaction[]) || []
}

/** Slim recurring projection used only by Due Center. */
export interface DueCenterRecurringItem {
  id: string
  name: string
  amount: number
  currency: string
  type: string
  is_active: boolean
  next_due_date: string
  end_date: string | null
  frequency: string
  interval_count: number
  anchor_day?: number | null
  start_date: string
  account_id: string | null
  account: { name: string; currency: string } | null
  category: { name: string; icon: string | null } | null
}

/**
 * Active recurring rows for Due Center ONLY. The view reads
 * name/amount/currency/type/next_due_date/end_date/frequency/interval
 * (30-day occurrence stepping) + account/category labels. The full
 * getRecurringTransactions() join (`*` + full rows, all statuses) ran
 * on every due-center load for those fields.
 */
export async function getRecurringForDueCenter(): Promise<DueCenterRecurringItem[]> {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return []

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from('recurring_transactions') as any)
    .select(`
      id, name, amount, currency, type, is_active, next_due_date, end_date,
      frequency, interval_count, anchor_day, start_date, account_id,
      account:accounts(name, currency),
      category:categories(name, icon)
    `)
    .eq('user_id', user.id)
    .eq('is_active', true)
    .order('next_due_date', { ascending: true })

  if (error) {
    console.error('Error fetching due-center recurring transactions:', error)
    return []
  }

  return (data as DueCenterRecurringItem[]) || []
}

/**
 * Recurring row with slim account/category joins for list/detail/form
 * consumers. Replaces getRecurringTransactions() (`*` + full joined
 * rows for every schedule) on those pages.
 */
export type RecurringListItem = Omit<EnrichedRecurringTransaction, 'account' | 'category'> & {
  account: { name: string; currency: string } | null
  category: { name: string; icon: string | null } | null
}

const RECURRING_LIST_SELECT = `
  id, user_id, name, type, amount, currency, frequency, interval_count,
  start_date, next_due_date, end_date, is_active, auto_process,
  account_id, category_id, notes, last_processed_date, created_at, updated_at,
  account:accounts(name, currency),
  category:categories(name, icon)
`

export async function getRecurringForList(): Promise<RecurringListItem[]> {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return []

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from('recurring_transactions') as any)
    .select(RECURRING_LIST_SELECT)
    .eq('user_id', user.id)
    .order('next_due_date', { ascending: true })

  if (error) {
    console.error('Error fetching recurring transactions for list:', error)
    return []
  }

  return (data as RecurringListItem[]) || []
}

export async function getRecurringById(id: string): Promise<RecurringListItem | null> {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return null

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from('recurring_transactions') as any)
    .select(RECURRING_LIST_SELECT)
    .eq('id', id)
    .eq('user_id', user.id)
    .single()

  if (error || !data) return null
  return data as RecurringListItem
}

/** Slim transaction row for recurring payment-history rendering. */
export interface RecurringHistoryTx {
  id: string
  amount: number
  currency: string
  type: string
  description: string | null
  transaction_date: string
  account: { name: string } | null
  /** Split-payment legs; populated when the history select embeds them. */
  payments?: {
    account_id: string
    amount: number
    currency: string
    sort_order: number
    account: { name: string } | null
  }[]
}

const RECURRING_HISTORY_SELECT =
  'id, amount, currency, type, description, transaction_date, account:accounts(name), payments:transaction_splits(account_id,amount,currency,sort_order,account:accounts(name))'

/**
 * Apply the legacy history-matching semantics to a transactions query:
 * name present -> description ILIKE %name%; otherwise category+account
 * equality. (Shared by the page action and latest-amount lookup.)
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
function applyRecurringHistoryFilter(
  query: any,
  recurring: { id?: string | null; name: string; category_id: string | null; account_id: string },
): any {
/* eslint-enable @typescript-eslint/no-explicit-any */
  if (recurring.id) {
    // FK first (migration 047): rows generated by this template. Legacy
    // pre-047 rows have a null FK and are matched by description as a
    // fallback. Name characters that would break PostgREST or() syntax
    // or act as ILIKE wildcards are stripped for the fallback branch.
    const safeName = recurring.name.trim().replace(/[%_,()\\]/g, ' ').trim()
    return safeName
      ? query.or(`recurring_id.eq.${recurring.id},and(recurring_id.is.null,description.ilike.%${safeName}%)`)
      : query.eq('recurring_id', recurring.id)
  }
  if (recurring.name?.trim()) {
    return query.ilike('description', `%${recurring.name.trim()}%`)
  }
  let filtered = query
  if (recurring.category_id) filtered = filtered.eq('category_id', recurring.category_id)
  if (recurring.account_id) filtered = filtered.eq('account_id', recurring.account_id)
  return filtered
}

/** One page of a recurring schedule's payment history + exact total. */
export async function getRecurringPaymentHistoryPage(
  recurringId: string,
  offset: number,
  limit: number,
): Promise<{ transactions: RecurringHistoryTx[]; total: number }> {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return { transactions: [], total: 0 }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: recurring } = await (supabase.from('recurring_transactions') as any)
    .select('id, name, category_id, account_id')
    .eq('id', recurringId)
    .eq('user_id', user.id)
    .maybeSingle()
  if (!recurring) return { transactions: [], total: 0 }

  const safeOffset = Math.max(0, Math.trunc(offset) || 0)
  const safeLimit = Math.min(Math.max(Math.trunc(limit) || 25, 1), 100)

  const buildQuery = () =>
    applyRecurringHistoryFilter(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase.from('transactions') as any)
        .select(RECURRING_HISTORY_SELECT)
        .eq('user_id', user.id)
        .order('transaction_date', { ascending: false }),
      recurring,
    )

  const [pageResult, countResult] = await Promise.all([
    buildQuery().range(safeOffset, safeOffset + safeLimit - 1),
    applyRecurringHistoryFilter(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase.from('transactions') as any)
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id),
      recurring,
    ),
  ])

  if (pageResult.error) return { transactions: [], total: countResult.count ?? 0 }
  return {
    transactions: (pageResult.data ?? []) as RecurringHistoryTx[],
    total: countResult.count ?? 0,
  }
}

/**
 * Latest actual transaction amount for the recurring template's currency
 * (detail-page drift flag). Replaces fetching up to 30 fully-enriched
 * transactions to read the first currency match.
 */
export async function getLatestRecurringActualAmount(
  recurringId: string,
): Promise<number | null> {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return null

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: recurring } = await (supabase.from('recurring_transactions') as any)
    .select('id, name, category_id, account_id, currency, account:accounts(currency)')
    .eq('id', recurringId)
    .eq('user_id', user.id)
    .maybeSingle()
  if (!recurring) return null

  const recurringCurrency = normalizeCurrencyCodeStrict(
    recurring.currency || recurring.account?.currency || '',
  )

  const query = applyRecurringHistoryFilter(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase.from('transactions') as any)
      .select('amount, currency, account:accounts(currency)')
      .eq('user_id', user.id)
      .order('transaction_date', { ascending: false })
      .limit(30),
    recurring,
  )
  const { data, error } = await query
  if (error || !data) return null

  const match = (data as Array<{ amount: number | string; currency: string; account: { currency: string } | null }>).find(
    (tx) => normalizeCurrencyCodeStrict(tx.currency || tx.account?.currency || '') === recurringCurrency,
  )
  return match ? Number(match.amount) || 0 : null
}

export interface RecurringLifetimeStats {
  totalAmount: number
  count: number
  firstDate: string | null
}

/**
 * Lightweight lifetime stats (sum, count, earliest payment date) for the
 * recurring detail page. Uses the same history filter + currency match as
 * getLatestRecurringActualAmount without transferring full transaction rows.
 */
export async function getRecurringLifetimeStats(
  recurringId: string,
): Promise<RecurringLifetimeStats | null> {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return null

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: recurring } = await (supabase.from('recurring_transactions') as any)
    .select('id, name, category_id, account_id, currency, account:accounts(currency)')
    .eq('id', recurringId)
    .eq('user_id', user.id)
    .maybeSingle()
  if (!recurring) return null

  const recurringCurrency = normalizeCurrencyCodeStrict(
    recurring.currency || recurring.account?.currency || '',
  )

  const query = applyRecurringHistoryFilter(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase.from('transactions') as any)
      .select('amount, currency, transaction_date, account:accounts(currency)')
      .eq('user_id', user.id)
      .order('transaction_date', { ascending: true }),
    recurring,
  )
  const { data, error } = await query
  if (error || !data) return null

  let totalAmount = 0
  let count = 0
  let firstDate: string | null = null

  for (const tx of data as Array<{
    amount: number | string
    currency: string
    transaction_date: string | null
    account: { currency: string } | null
  }>) {
    if (normalizeCurrencyCodeStrict(tx.currency || tx.account?.currency || '') !== recurringCurrency) {
      continue
    }
    totalAmount += Number(tx.amount) || 0
    count += 1
    if (!firstDate && tx.transaction_date) {
      firstDate = tx.transaction_date
    }
  }

  return { totalAmount, count, firstDate }
}

/**
 * Create a new recurring transaction schedule
 */
export async function createRecurringTransaction(input: RecurringTransactionInput) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  const validated = recurringTransactionSchema.safeParse(input)
  if (!validated.success) {
    return { error: validated.error.issues[0]?.message || 'Invalid input' }
  }

  const { data: account, error: accountErr } = await supabase
    .from('accounts')
    .select('id, currency')
    .eq('id', validated.data.accountId)
    .eq('user_id', user.id)
    .single()
  if (accountErr || !account) {
    return { error: 'Akun tidak ditemukan' }
  }

  let accountCurrency: string = DEFAULT_CURRENCY
  if (account.currency) {
    const normalizedAccountCurrency = normalizeCurrencyCodeStrict(account.currency)
    if (!normalizedAccountCurrency) {
      return { error: 'Akun memiliki currency yang tidak valid/tidak didukung.' }
    }
    accountCurrency = normalizedAccountCurrency
  }
  let ruleCurrency: string = accountCurrency
  if (validated.data.currency) {
    const normalizedRuleCurrency = normalizeCurrencyCodeStrict(validated.data.currency)
    if (!normalizedRuleCurrency) {
      return { error: 'Unsupported or invalid currency code.' }
    }
    ruleCurrency = normalizedRuleCurrency
  }
  if (ruleCurrency !== accountCurrency) {
    return { error: `Currency recurring harus sama dengan currency akun (${accountCurrency}).` }
  }
  const amount = roundMoney(validated.data.amount, accountCurrency)
  if (!Number.isFinite(amount) || amount <= 0) {
    return { error: 'Amount must be greater than 0' }
  }

  // Validasi kepemilikan + tipe kategori sebelum INSERT.
  if (validated.data.categoryId) {
    const { data: ownedCategory } = await supabase
      .from('categories')
      .select('id, type')
      .eq('id', validated.data.categoryId)
      .eq('user_id', user.id)
      .maybeSingle()
    if (!ownedCategory) {
      return { error: 'Kategori tidak ditemukan' }
    }
    if (ownedCategory.type !== validated.data.type) {
      return { error: 'Kategori tidak cocok dengan tipe jadwal (pemasukan/pengeluaran).' }
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from('recurring_transactions') as any)
    .insert({
      user_id: user.id,
      name: validated.data.name,
      type: validated.data.type,
      amount,
      currency: accountCurrency,
      account_id: validated.data.accountId,
      category_id: validated.data.categoryId || null,
      frequency: validated.data.frequency,
      interval_count: validated.data.intervalCount || 1,
      start_date: validated.data.startDate,
      next_due_date: validated.data.nextDueDate,
      end_date: validated.data.endDate || null,
      is_active: validated.data.isActive,
      auto_process: validated.data.autoProcess,
      notes: validated.data.notes || null,
    })
    .select()
    .single()

  if (error) {
    console.error('Error creating recurring transaction:', error)
    return { error: friendlyDbError(error, error.message) }
  }

  // Best-effort anchor day (migration 049 column): pre-migration
  // databases reject it and the processor falls back to start_date's day.
  if (data?.id) {
    const anchorDay = Number.parseInt(String(validated.data.nextDueDate).slice(8, 10), 10)
    if (anchorDay >= 1 && anchorDay <= 31) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase.from('recurring_transactions') as any)
        .update({ anchor_day: anchorDay })
        .eq('id', data.id)
        .eq('user_id', user.id)
    }
  }

  revalidatePath('/recurring')
  revalidatePath('/dashboard')
  return { success: true, data }
}

/**
 * Update an existing recurring transaction schedule
 */
export async function updateRecurringTransaction(id: string, input: Partial<RecurringTransactionInput>) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: existing, error: existingErr } = await (supabase.from('recurring_transactions') as any)
    .select('id, account_id, currency, amount, type, next_due_date, end_date')
    .eq('id', id)
    .eq('user_id', user.id)
    .single()
  if (existingErr || !existing) {
    return { error: 'Recurring schedule not found' }
  }

  const targetAccountId = input.accountId ?? (existing.account_id as string)
  const { data: account, error: accountErr } = await supabase
    .from('accounts')
    .select('id, currency')
    .eq('id', targetAccountId)
    .eq('user_id', user.id)
    .single()
  if (accountErr || !account) {
    return { error: 'Akun tidak ditemukan' }
  }

  let accountCurrency: string = DEFAULT_CURRENCY
  if (account.currency) {
    const normalizedAccountCurrency = normalizeCurrencyCodeStrict(account.currency)
    if (!normalizedAccountCurrency) {
      return { error: 'Akun memiliki currency yang tidak valid/tidak didukung.' }
    }
    accountCurrency = normalizedAccountCurrency
  }
  const requestedCurrency = input.currency ?? existing.currency ?? accountCurrency
  let ruleCurrency: string = accountCurrency
  if (requestedCurrency) {
    const normalizedRuleCurrency = normalizeCurrencyCodeStrict(requestedCurrency)
    if (!normalizedRuleCurrency) {
      return { error: 'Unsupported or invalid currency code.' }
    }
    ruleCurrency = normalizedRuleCurrency
  }
  if (ruleCurrency !== accountCurrency) {
    return { error: `Currency recurring harus sama dengan currency akun (${accountCurrency}).` }
  }

  // Validasi kepemilikan + tipe kategori sebelum UPDATE.
  if (input.categoryId !== undefined && input.categoryId) {
    const { data: ownedCategory } = await supabase
      .from('categories')
      .select('id, type')
      .eq('id', input.categoryId)
      .eq('user_id', user.id)
      .maybeSingle()
    if (!ownedCategory) {
      return { error: 'Kategori tidak ditemukan' }
    }
    const effectiveType = input.type ?? (existing.type as string)
    if (ownedCategory.type !== effectiveType) {
      return { error: 'Kategori tidak cocok dengan tipe jadwal (pemasukan/pengeluaran).' }
    }
  }

  // Cross-field guard on the merged values (partial updates included).
  const mergedNextDue = input.nextDueDate ?? (existing.next_due_date as string)
  const mergedEndDate = input.endDate !== undefined ? input.endDate : (existing.end_date as string | null)
  if (
    mergedEndDate &&
    mergedNextDue &&
    String(mergedEndDate).slice(0, 10) < String(mergedNextDue).slice(0, 10)
  ) {
    return { error: 'Tanggal akhir tidak boleh sebelum tanggal jatuh tempo berikutnya.' }
  }

  const updateData: Record<string, unknown> = {}
  if (input.name !== undefined) updateData.name = input.name
  if (input.type !== undefined) updateData.type = input.type
  if (input.amount !== undefined) {
    const amount = roundMoney(input.amount, accountCurrency)
    if (!Number.isFinite(amount) || amount <= 0) return { error: 'Amount must be greater than 0' }
    updateData.amount = amount
  }
  if (input.currency !== undefined || input.accountId !== undefined) updateData.currency = accountCurrency
  if (input.accountId !== undefined) updateData.account_id = input.accountId
  if (input.categoryId !== undefined) updateData.category_id = input.categoryId || null
  if (input.frequency !== undefined) updateData.frequency = input.frequency
  if (input.intervalCount !== undefined) updateData.interval_count = input.intervalCount
  if (input.startDate !== undefined) updateData.start_date = input.startDate
  if (input.nextDueDate !== undefined) updateData.next_due_date = input.nextDueDate
  if (input.endDate !== undefined) updateData.end_date = input.endDate || null
  if (input.isActive !== undefined) updateData.is_active = input.isActive
  if (input.autoProcess !== undefined) updateData.auto_process = input.autoProcess
  if (input.notes !== undefined) updateData.notes = input.notes || null
  updateData.updated_at = new Date().toISOString()

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from('recurring_transactions') as any)
    .update(updateData)
    .eq('id', id)
    .eq('user_id', user.id)
    .select()
    .single()

  if (error) {
    console.error('Error updating recurring transaction:', error)
    return { error: friendlyDbError(error, error.message) }
  }

  // Best-effort anchor refresh when the schedule anchor inputs changed
  // (see create path — ignored on pre-migration databases).
  const anchorSource = input.nextDueDate ?? input.startDate
  if (anchorSource) {
    const anchorDay = Number.parseInt(String(anchorSource).slice(8, 10), 10)
    if (anchorDay >= 1 && anchorDay <= 31) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase.from('recurring_transactions') as any)
        .update({ anchor_day: anchorDay })
        .eq('id', id)
        .eq('user_id', user.id)
    }
  }

  revalidatePath('/recurring')
  revalidatePath('/dashboard')
  return { success: true, data }
}

/**
 * Delete a recurring transaction schedule
 */
export async function deleteRecurringTransaction(id: string) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase.from('recurring_transactions') as any)
    .delete()
    .eq('id', id)
    .eq('user_id', user.id)

  if (error) {
    console.error('Error deleting recurring transaction:', error)
    return { error: error.message }
  }

  revalidatePath('/recurring')
  revalidatePath('/dashboard')
  return { success: true }
}

/**
 * Pause / Resume a recurring transaction schedule
 */
export async function toggleRecurringActive(id: string, isActive: boolean) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  // When pausing a schedule, also turn off auto_process so cron cannot fire it.
  const patch: Record<string, unknown> = {
    is_active: isActive,
    updated_at: new Date().toISOString(),
  }
  if (!isActive) patch.auto_process = false

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase.from('recurring_transactions') as any)
    .update(patch)
    .eq('id', id)
    .eq('user_id', user.id)

  if (error) {
    console.error('Error toggling recurring transaction status:', error)
    return { error: error.message }
  }

  revalidatePath('/recurring')
  revalidatePath('/dashboard')
  return { success: true }
}

/**
 * Execute/Pay a recurring transaction manually ("Pay Now").
 * Balance is maintained by the DB trigger on transaction INSERT —
 * do NOT update it here (that double-counted before).
 * Expense respects the non-negative balance guard, like createTransaction.
 */
export async function processRecurringPayment(id: string, executionDate?: string) {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return { error: 'Unauthorized' }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: rule, error: ruleErr } = await (supabase.from('recurring_transactions') as any)
    .select('*')
    .eq('id', id)
    .eq('user_id', user.id)
    .single()

  if (ruleErr || !rule) {
    return { error: 'Recurring schedule not found' }
  }
  if (!rule.is_active) {
    return { error: 'Jadwal ini sedang nonaktif. Aktifkan dulu sebelum membayar.' }
  }
  if (
    rule.end_date &&
    String(rule.next_due_date).slice(0, 10) > String(rule.end_date).slice(0, 10)
  ) {
    return { error: 'Jadwal ini sudah berakhir (tanggal berikutnya melewati tanggal akhir).' }
  }

  // Reuse this request's client+identity for the timezone lookup instead
  // of minting a second client and repeating auth validation mid-action.
  const userTz = await resolveUserTimeZone({ supabase: supabase as never, userId: user.id })
  const overrideDate = executionDate || getTodayDateStringInTimeZone(userTz)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tagRules = await fetchActiveTagRules(supabase as any, user.id)

  const result = await processOneRecurringPeriod(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    supabase as any,
    rule,
    userTz,
    overrideDate,
    tagRules,
  )

  if (!result.ok) {
    if (result.reason === 'conflict') {
      return { error: 'Periode ini baru saja diproses. Muat ulang halaman untuk melihat jadwal terbaru.' }
    }
    if (result.reason === 'no_category') {
      return { error: 'Kategori belum diatur untuk jadwal ini. Atur kategori dulu sebelum membayar.' }
    }
    if (result.reason === 'no_account') {
      return { error: 'Linked source account not found' }
    }
    if (result.reason === 'currency_mismatch') {
      return { error: result.error || 'Currency recurring tidak cocok dengan currency akun.' }
    }
    if (result.reason === 'insufficient_balance') {
      return { error: 'Saldo tidak mencukupi untuk membayar jadwal ini.' }
    }
    console.error('Error processing recurring payment:', result.error)
    return { error: result.error || 'Gagal memproses pembayaran recurring' }
  }

  revalidatePath('/recurring')
  revalidatePath('/transactions')
  revalidatePath('/accounts')
  revalidatePath('/dashboard')
  revalidatePath('/reports')
  revalidatePath('/net-worth')

  return {
    success: true,
    transaction: { id: result.transactionId },
    nextDueDate: result.nextDueDate,
    shouldDeactivate: result.shouldDeactivate,
  }
}

function mapProcessPeriodError(result: { reason?: string; error?: string }): string {
  switch (result.reason) {
    case 'conflict':
      return 'Periode ini baru saja diproses. Muat ulang halaman untuk melihat jadwal terbaru.'
    case 'no_category':
      return 'Kategori belum diatur untuk jadwal ini. Atur kategori dulu sebelum membayar.'
    case 'no_account':
      return 'Linked source account not found'
    case 'currency_mismatch':
      return result.error || 'Currency recurring tidak cocok dengan currency akun.'
    case 'insufficient_balance':
      return 'Saldo tidak mencukupi untuk membayar jadwal ini.'
    default:
      return result.error || 'Gagal memproses pembayaran recurring'
  }
}

/**
 * Catch-up: process EVERY overdue period up to today, one by one, each
 * booked on its ORIGINAL due date (no today-override). Stops at the first
 * failure (e.g. balance runs out mid-catch-up) and reports how many periods
 * were actually booked so the UI never claims more than was paid.
 */
export async function processRecurringCatchUp(id: string) {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return { error: 'Unauthorized', processed: 0 }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: ruleRow, error: ruleErr } = await (supabase.from('recurring_transactions') as any)
    .select('*')
    .eq('id', id)
    .eq('user_id', user.id)
    .single()

  if (ruleErr || !ruleRow) {
    return { error: 'Recurring schedule not found', processed: 0 }
  }
  if (!ruleRow.is_active) {
    return { error: 'Jadwal ini sedang nonaktif. Aktifkan dulu sebelum membayar.', processed: 0 }
  }

  const userTz = await resolveUserTimeZone({ supabase: supabase as never, userId: user.id })
  const todayStr = getTodayDateStringInTimeZone(userTz)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tagRules = await fetchActiveTagRules(supabase as any, user.id)

  const rule = { ...ruleRow }
  let processed = 0
  const MAX_CATCH_UP = 36

  while (processed < MAX_CATCH_UP) {
    const dueStr = String(rule.next_due_date).slice(0, 10)
    if (dueStr > todayStr) break
    if (rule.end_date && dueStr > String(rule.end_date).slice(0, 10)) break

    const result = await processOneRecurringPeriod(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      supabase as any,
      rule,
      userTz,
      undefined,
      tagRules,
    )
    if (!result.ok) {
      const message = mapProcessPeriodError(result)
      if (processed > 0) {
        return {
          error: message,
          processed,
          nextDueDate: String(rule.next_due_date).slice(0, 10),
          shouldDeactivate: false,
        }
      }
      return { error: message, processed: 0 }
    }

    processed += 1
    rule.next_due_date = result.nextDueDate
    rule.last_processed_date = result.processedDate
    if (result.shouldDeactivate) {
      rule.is_active = false
      break
    }
  }

  revalidatePath('/recurring')
  revalidatePath('/transactions')
  revalidatePath('/accounts')
  revalidatePath('/dashboard')
  revalidatePath('/reports')
  revalidatePath('/net-worth')

  return {
    success: true,
    processed,
    nextDueDate: String(rule.next_due_date).slice(0, 10),
    shouldDeactivate: !rule.is_active,
  }
}

/**
 * Fetch payment / transaction history linked to a recurring subscription or bill
 */
export async function getRecurringPaymentHistory(recurringName: string, categoryId?: string, accountId?: string) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return []

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query = (supabase.from('transactions') as any)
    .select(`
      *,
      account:accounts(id, name, currency, icon),
      category:categories(id, name, icon)
    `)
    .eq('user_id', user.id)
    .order('transaction_date', { ascending: false })
    .limit(30)

  if (recurringName) {
    query = query.ilike('description', `%${recurringName.trim()}%`)
  } else if (categoryId && accountId) {
    query = query.eq('category_id', categoryId).eq('account_id', accountId)
  }

  const { data, error } = await query
  if (error) {
    console.error('Error fetching recurring payment history:', error)
    return []
  }
  return data || []
}

/**
 * Edit a single recorded payment transaction belonging to a recurring schedule.
 * The DB trigger maintains the account balance; expense increases respect the
 * non-negative balance guard (unless the account can go negative).
 */
export async function updateRecurringPaymentTx(
  recurringId: string,
  txId: string,
  input: { amount: number; transactionDate?: string; description?: string | null },
) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  const amount = Number(input.amount)
  if (!Number.isFinite(amount) || amount <= 0) {
    return { error: 'Nominal harus lebih dari 0' }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: tx, error: txErr } = await (supabase.from('transactions') as any)
    .select('id, account_id, amount, type, recurring_id, account:accounts(id, type, current_balance)')
    .eq('id', txId)
    .eq('user_id', user.id)
    .eq('recurring_id', recurringId)
    .single()

  if (txErr || !tx) {
    return { error: 'Transaksi riwayat tidak ditemukan atau tidak terhubung ke jadwal ini.' }
  }

  const oldAmt = Number(tx.amount) || 0
  const acc = tx.account as { type?: string | null; current_balance?: number | string } | null
  if (tx.type === 'expense' && amount > oldAmt && acc && acc.type !== 'credit_card') {
    const projected = (Number(acc.current_balance) || 0) - (amount - oldAmt)
    if (projected < 0) {
      return { error: 'Saldo akun tidak mencukupi untuk nominal tersebut.' }
    }
  }

  const patch: Record<string, unknown> = {
    amount,
    updated_at: new Date().toISOString(),
  }
  if (input.description !== undefined) {
    patch.description = input.description
  }
  if (input.transactionDate && /^\d{4}-\d{2}-\d{2}$/.test(input.transactionDate)) {
    patch.transaction_date = `${input.transactionDate}T12:00:00.000Z`
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase.from('transactions') as any)
    .update(patch)
    .eq('id', txId)
    .eq('user_id', user.id)
    .eq('recurring_id', recurringId)

  if (error) {
    console.error('Error updating recurring payment tx:', error)
    return { error: error.message }
  }

  revalidatePath('/recurring')
  revalidatePath(`/recurring/${recurringId}`)
  revalidatePath(`/recurring/${recurringId}/history`)
  revalidatePath('/transactions')
  revalidatePath(`/transactions/${txId}`)
  revalidatePath('/dashboard')
  return { success: true }
}

/**
 * Delete a single recorded payment transaction belonging to a recurring schedule.
 * The DB trigger reverses the account balance; income deletions respect the
 * non-negative balance guard (unless the account can go negative).
 */
export async function deleteRecurringPaymentTx(recurringId: string, txId: string) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: tx, error: txErr } = await (supabase.from('transactions') as any)
    .select('id, account_id, amount, type, recurring_id, account:accounts(id, type, current_balance)')
    .eq('id', txId)
    .eq('user_id', user.id)
    .eq('recurring_id', recurringId)
    .single()

  if (txErr || !tx) {
    return { error: 'Transaksi riwayat tidak ditemukan atau tidak terhubung ke jadwal ini.' }
  }

  const amt = Number(tx.amount) || 0
  const acc = tx.account as { type?: string | null; current_balance?: number | string } | null
  if (tx.type === 'income' && acc && acc.type !== 'credit_card') {
    const projected = (Number(acc.current_balance) || 0) - amt
    if (projected < 0) {
      return { error: 'Saldo akun tidak mencukupi untuk menghapus transaksi pemasukan ini.' }
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase.from('transactions') as any)
    .delete()
    .eq('id', txId)
    .eq('user_id', user.id)
    .eq('recurring_id', recurringId)

  if (error) {
    console.error('Error deleting recurring payment tx:', error)
    return { error: error.message }
  }

  revalidatePath('/recurring')
  revalidatePath(`/recurring/${recurringId}`)
  revalidatePath(`/recurring/${recurringId}/history`)
  revalidatePath('/transactions')
  revalidatePath('/dashboard')
  return { success: true }
}
