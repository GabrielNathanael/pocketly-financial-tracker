'use server'

import { revalidatePath } from 'next/cache'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { EnrichedSavingsGoal, EnrichedSavingsGoalDeposit, GoalStatus, SavingsGoal } from '@/types/database'
import { savingsGoalSchema, goalDepositSchema, SavingsGoalInput, GoalDepositInput } from '@/lib/validations/goal'
import { zonedDateToUtc } from '@/lib/utils/date'
import { getUserTimeZone } from '@/lib/utils/timezone-server'
import { DEFAULT_CURRENCY, normalizeCurrencyCodeStrict } from '@/lib/constants/currencies'
import { formatCurrency, roundMoney } from '@/lib/utils/currency'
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
 * Fetch all savings goals with category and deposit history
 */
export async function getSavingsGoals(): Promise<EnrichedSavingsGoal[]> {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return []

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from('savings_goals') as any)
    .select(`
      *,
      category:categories(*),
      deposits:savings_goal_deposits(
        *,
        account:accounts(*)
      )
    `)
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Error fetching savings goals:', error)
    return []
  }

  // Sort deposits descending by date inside each goal
  const goals = (data as EnrichedSavingsGoal[]) || []
  goals.forEach((g) => {
    if (g.deposits) {
      g.deposits.sort((a, b) => (b.deposit_date > a.deposit_date ? 1 : -1))
    }
  })

  return goals
}

/** Slim goal projection used only by the dashboard due banner. */
export interface DashboardGoal {
  id: string
  status: GoalStatus
  target_date: string | null
  currency: string
}

/**
 * Goals for the dashboard banner + currency discovery ONLY. The banner
 * reads status/target_date; the dashboard page reads currency. The full
 * getSavingsGoals() join (every deposit of every goal with its account)
 * previously ran on every dashboard cold load for those two fields.
 */
export async function getGoalsForDashboard(): Promise<DashboardGoal[]> {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return []

  const { data, error } = await supabase
    .from('savings_goals')
    .select('id, status, target_date, currency')
    .eq('user_id', user.id)

  if (error) {
    console.error('Error fetching dashboard goals:', error)
    return []
  }

  return (data ?? []) as DashboardGoal[]
}

/** Slim goal projection used only by Due Center. */
export interface DueCenterGoal {
  id: string
  name: string
  status: GoalStatus
  target_date: string | null
  target_amount: number
  current_amount: number
  currency: string
  icon: string | null
  category: { name: string } | null
}

/**
 * In-progress goals for Due Center ONLY (deadline + remaining amount +
 * display name/icon/category). Replaces the full getSavingsGoals()
 * join — every deposit of every goal — on every due-center load.
 */
export async function getGoalsForDueCenter(): Promise<DueCenterGoal[]> {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return []

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from('savings_goals') as any)
    .select(`
      id, name, status, target_date, target_amount, current_amount, currency, icon,
      category:categories(name)
    `)
    .eq('user_id', user.id)
    .eq('status', 'in_progress')

  if (error) {
    console.error('Error fetching due-center goals:', error)
    return []
  }

  return (data as DueCenterGoal[]) || []
}

/**
 * Goal row + slim category for list/detail/form consumers. Replaces
 * getSavingsGoals() on those pages: that join also dragged every
 * deposit (with its account) of every goal into the payload although
 * list/detail never read deposits.
 */
export interface GoalListItem extends SavingsGoal {
  category: { name: string; icon: string | null } | null
}

const GOAL_LIST_SELECT = `
  *,
  category:categories(name, icon)
`

export async function getGoalsForList(): Promise<GoalListItem[]> {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return []

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from('savings_goals') as any)
    .select(GOAL_LIST_SELECT)
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Error fetching savings goals for list:', error)
    return []
  }

  return (data as GoalListItem[]) || []
}

export async function getGoalById(id: string): Promise<GoalListItem | null> {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return null

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from('savings_goals') as any)
    .select(GOAL_LIST_SELECT)
    .eq('id', id)
    .eq('user_id', user.id)
    .single()

  if (error || !data) return null
  return data as GoalListItem
}

/** One page of a goal's deposits (newest first) + exact total. */
export async function getGoalDepositsPage(
  goalId: string,
  offset: number,
  limit: number,
): Promise<{ deposits: EnrichedSavingsGoalDeposit[]; total: number }> {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return { deposits: [], total: 0 }

  const safeOffset = Math.max(0, Math.trunc(offset) || 0)
  const safeLimit = Math.min(Math.max(Math.trunc(limit) || 25, 1), 100)

  const [pageResult, countResult] = await Promise.all([
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase.from('savings_goal_deposits') as any)
      .select('*, account:accounts(name, currency)')
      .eq('goal_id', goalId)
      .eq('user_id', user.id)
      .order('deposit_date', { ascending: false })
      .order('created_at', { ascending: false })
      .range(safeOffset, safeOffset + safeLimit - 1),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase.from('savings_goal_deposits') as any)
      .select('id', { count: 'exact', head: true })
      .eq('goal_id', goalId)
      .eq('user_id', user.id),
  ])

  if (pageResult.error) return { deposits: [], total: countResult.count ?? 0 }
  return {
    deposits: (pageResult.data ?? []) as EnrichedSavingsGoalDeposit[],
    total: countResult.count ?? 0,
  }
}

/**
 * Create a new savings goal
 */
export async function createSavingsGoal(input: SavingsGoalInput) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  const validated = savingsGoalSchema.safeParse(input)
  if (!validated.success) {
    return { error: validated.error.issues[0]?.message || 'Invalid input' }
  }

  let currency: string = DEFAULT_CURRENCY
  if (validated.data.currency) {
    const normalizedCurrency = normalizeCurrencyCodeStrict(validated.data.currency)
    if (!normalizedCurrency) {
      return { error: 'Unsupported or invalid currency code.' }
    }
    currency = normalizedCurrency
  }
  const targetAmount = roundMoney(validated.data.targetAmount, currency)
  const initialCurrent = Math.max(0, roundMoney(validated.data.initialSaved || 0, currency))
  if (!Number.isFinite(targetAmount) || targetAmount <= 0) {
    return { error: 'Target amount must be greater than 0' }
  }

  // Validasi kepemilikan kategori dari client sebelum INSERT.
  if (validated.data.categoryId) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: ownedCategory } = await (supabase.from('categories') as any)
      .select('id')
      .eq('id', validated.data.categoryId)
      .eq('user_id', user.id)
      .maybeSingle()
    if (!ownedCategory) {
      return { error: 'Kategori tidak ditemukan' }
    }
  }
  const isCompleted = initialCurrent >= targetAmount

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from('savings_goals') as any)
    .insert({
      user_id: user.id,
      name: validated.data.name,
      target_amount: targetAmount,
      current_amount: initialCurrent,
      currency,
      target_date: validated.data.targetDate,
      category_id: validated.data.categoryId || null,
      icon: validated.data.icon || 'Target',
      status: isCompleted ? 'completed' : validated.data.status || 'in_progress',
      notes: validated.data.notes || null,
    })
    .select()
    .single()

  if (error) {
    console.error('Error creating savings goal:', error)
    return { error: friendlyDbError(error, error.message) }
  }

  // If initial saved > 0, log an initial deposit history record
  if (initialCurrent > 0 && data?.id) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: depErr } = await (supabase.from('savings_goal_deposits') as any).insert({
      user_id: user.id,
      goal_id: data.id,
      type: 'deposit',
      amount: initialCurrent,
      currency,
      notes: 'Initial balance',
    })
    if (depErr) {
      console.error('Error creating initial goal deposit:', depErr)
      return { error: friendlyDbError(depErr, depErr.message) }
    }
  }

  revalidatePath('/goals')
  revalidatePath('/dashboard')
  return { success: true, data }
}

/**
 * Update an existing savings goal
 */
export async function updateSavingsGoal(
  id: string,
  input: Partial<SavingsGoalInput> & { confirmCurrencyChange?: boolean }
) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  const updateData: Record<string, unknown> = {}
  const normalizedCurrency = input.currency !== undefined
    ? (normalizeCurrencyCodeStrict(input.currency) ?? undefined)
    : undefined
  if (input.currency !== undefined && !normalizedCurrency) {
    return { error: 'Unsupported or invalid currency code.' }
  }

  // Currency changes are unsafe without explicit confirmation because amounts are not rescaled.
  if (normalizedCurrency !== undefined || input.targetAmount !== undefined) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: existingGoal } = await (supabase.from('savings_goals') as any)
      .select('currency, current_amount, target_amount')
      .eq('id', id)
      .eq('user_id', user.id)
      .single()

    if (!existingGoal) {
      return { error: 'Savings goal not found' }
    }

    const normalizedExisting = normalizeCurrencyCodeStrict(existingGoal.currency || DEFAULT_CURRENCY)
    if (!normalizedExisting) {
      return { error: 'Unsupported or invalid currency on existing goal record.' }
    }

    const isCurrencyChange =
      normalizedCurrency !== undefined && normalizedCurrency !== normalizedExisting

    if (isCurrencyChange) {
      if (input.confirmCurrencyChange !== true) {
        return {
          error:
            'Currency change requires explicit confirmation. Changing currency will NOT convert amounts; the numeric value stays the same.',
        }
      }
      // Explicitly confirmed: update currency code only. Do NOT rescale numeric amounts.
      updateData.currency = normalizedCurrency
    }

    if (input.targetAmount !== undefined) {
      const amountCurrency = isCurrencyChange ? normalizedCurrency! : normalizedExisting
      updateData.target_amount = roundMoney(input.targetAmount, amountCurrency)
    }
  }

  // Validasi kepemilikan kategori dari client sebelum UPDATE.
  if (input.categoryId !== undefined && input.categoryId) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: ownedCategory } = await (supabase.from('categories') as any)
      .select('id')
      .eq('id', input.categoryId)
      .eq('user_id', user.id)
      .maybeSingle()
    if (!ownedCategory) {
      return { error: 'Kategori tidak ditemukan' }
    }
  }

  if (input.name !== undefined) updateData.name = input.name
  if (input.targetDate !== undefined) updateData.target_date = input.targetDate
  if (input.categoryId !== undefined) updateData.category_id = input.categoryId || null
  if (input.icon !== undefined) updateData.icon = input.icon
  if (input.status !== undefined) updateData.status = input.status
  if (input.notes !== undefined) updateData.notes = input.notes || null
  updateData.updated_at = new Date().toISOString()

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from('savings_goals') as any)
    .update(updateData)
    .eq('id', id)
    .eq('user_id', user.id)
    .select()
    .single()

  if (error) {
    console.error('Error updating savings goal:', error)
    return { error: friendlyDbError(error, error.message) }
  }

  revalidatePath('/goals')
  revalidatePath('/dashboard')
  return { success: true, data }
}

/**
 * Delete a savings goal
 */
export async function deleteSavingsGoal(id: string) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  // 1. Fetch goal before delete
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: goal } = await (supabase.from('savings_goals') as any)
    .select('*')
    .eq('id', id)
    .eq('user_id', user.id)
    .single()

  // 2. Delete linked transactions by Ref tag. Collect matching IDs
  // first (id-only selects, in parallel), then ONE delete by PK —
  // previously two full DELETE scans with the same leading-wildcard
  // patterns.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const refSelect = (supabase.from('transactions') as any)
    .select('id')
    .eq('user_id', user.id)
    .ilike('description', `%[Ref:goal-${id}]%`)
  const nameSelect = goal
    ? // Fallback: search by goal name pattern (legacy rows without Ref)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase.from('transactions') as any)
        .select('id')
        .eq('user_id', user.id)
        .or(`description.ilike.%Alokasi Tabungan: ${goal.name}%,description.ilike.%Penarikan Tabungan: ${goal.name}%`)
    : null
  const [refResult, nameResult] = await Promise.all([
    refSelect,
    nameSelect ?? Promise.resolve({ data: null }),
  ])
  const linkedTxIds = new Set<string>()
  for (const result of [refResult, nameResult]) {
    for (const t of (result.data ?? []) as Array<{ id: string }>) linkedTxIds.add(t.id)
  }
  if (linkedTxIds.size > 0) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase.from('transactions') as any)
      .delete()
      .in('id', [...linkedTxIds])
      .eq('user_id', user.id)
  }

  // 3. Delete the savings goal (savings_goal_deposits cascade-deleted)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase.from('savings_goals') as any)
    .delete()
    .eq('id', id)
    .eq('user_id', user.id)

  if (error) {
    console.error('Error deleting savings goal:', error)
    return { error: error.message }
  }

  revalidatePath('/goals')
  revalidatePath('/dashboard')
  revalidatePath('/transactions')
  revalidatePath('/accounts')
  revalidatePath('/net-worth')
  revalidatePath('/reports')
  return { success: true }
}

/**
 * Deposit or Withdraw funds from a savings goal
 */
export async function recordGoalDeposit(input: GoalDepositInput) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  const validated = goalDepositSchema.safeParse(input)
  if (!validated.success) {
    return { error: validated.error.issues[0]?.message || 'Invalid input' }
  }

  const { goalId, accountId, type, amount: rawAmount, currency: rawCurrency, depositDate, notes } = validated.data

  // 1+2. Fetch goal, account, savings category, and timezone in parallel
  // (all independent reads; validation order below is unchanged).
  const txTypeForCategory = type === 'deposit' ? 'expense' : 'income'
  const [goalResult, accountResult, savingsCatResult, timeZone] = await Promise.all([
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase.from('savings_goals') as any)
      .select('*')
      .eq('id', goalId)
      .eq('user_id', user.id)
      .single(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase.from('accounts') as any)
      .select('*')
      .eq('id', accountId)
      .eq('user_id', user.id)
      .single(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase.from('categories') as any)
      .select('id')
      .eq('user_id', user.id)
      .eq('name', 'Savings')
      .eq('type', txTypeForCategory)
      .limit(1)
      .maybeSingle(),
    getUserTimeZone(),
  ])
  const { data: goal, error: goalErr } = goalResult
  const { data: account, error: accErr } = accountResult

  if (goalErr || !goal) {
    return { error: 'Target tabungan tidak ditemukan' }
  }

  if (accErr || !account) {
    return { error: 'Akun sumber/tujuan tidak ditemukan' }
  }

  let goalCurrency: string = DEFAULT_CURRENCY
  if (goal.currency) {
    const normalizedGoalCurrency = normalizeCurrencyCodeStrict(goal.currency)
    if (!normalizedGoalCurrency) {
      return { error: 'Unsupported or invalid currency on goal record.' }
    }
    goalCurrency = normalizedGoalCurrency
  }
  let currency: string = goalCurrency
  if (rawCurrency) {
    const normalizedInputCurrency = normalizeCurrencyCodeStrict(rawCurrency)
    if (!normalizedInputCurrency) {
      return { error: 'Unsupported or invalid currency code.' }
    }
    currency = normalizedInputCurrency
  }
  let accountCurrency: string = DEFAULT_CURRENCY
  if (account.currency) {
    const normalizedAccountCurrency = normalizeCurrencyCodeStrict(account.currency)
    if (!normalizedAccountCurrency) {
      return { error: 'Akun memiliki currency yang tidak valid/tidak didukung.' }
    }
    accountCurrency = normalizedAccountCurrency
  }
  const amount = roundMoney(rawAmount, goalCurrency)
  if (!Number.isFinite(amount) || amount <= 0) {
    return { error: 'Amount must be greater than 0' }
  }

  // Currency matching check: goal, input, and source/destination account must align
  if (currency !== goalCurrency) {
    return {
      error: `Mata uang setoran (${currency}) tidak sesuai dengan mata uang target (${goalCurrency})`,
    }
  }
  if (accountCurrency !== goalCurrency) {
    return {
      error: `Mata uang akun (${accountCurrency}) tidak sesuai dengan mata uang target (${goalCurrency})`,
    }
  }

  // If deposit, check account balance sufficiency
  if (type === 'deposit') {
    const currentBalance = Number(account.current_balance)
    if (currentBalance < amount) {
      return {
        error: `Saldo akun ${account.name} tidak mencukupi (${formatCurrency(currentBalance, accountCurrency)})`,
      }
    }
  }

  // If withdraw, check goal current amount sufficiency
  const currentGoalAmount = Number(goal.current_amount)
  if (type === 'withdraw') {
    if (currentGoalAmount < amount) {
      return {
        error: `Saldo tabungan saat ini (${formatCurrency(currentGoalAmount, goalCurrency)}) tidak mencukupi untuk penarikan sebesar ${formatCurrency(amount, currency)}`,
      }
    }
  }

  const newGoalAmount =
    type === 'deposit' ? currentGoalAmount + amount : currentGoalAmount - amount
  const targetAmount = Number(goal.target_amount)

  let newStatus: GoalStatus = goal.status
  if (type === 'deposit' && newGoalAmount >= targetAmount) {
    newStatus = 'completed'
  } else if (type === 'withdraw' && newGoalAmount < targetAmount && goal.status === 'completed') {
    newStatus = 'in_progress'
  }

  // 3. Insert record into savings_goal_deposits
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: depositErr } = await (supabase.from('savings_goal_deposits') as any).insert({
    user_id: user.id,
    goal_id: goalId,
    account_id: accountId,
    type,
    amount,
    currency,
    deposit_date: depositDate,
    notes: notes || null,
  })

  if (depositErr) {
    console.error('Error inserting savings goal deposit:', depositErr)
    return { error: friendlyDbError(depositErr, depositErr.message) }
  }

  // 4. Update savings_goals current_amount and status
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: goalUpdErr } = await (supabase.from('savings_goals') as any)
    .update({
      current_amount: newGoalAmount,
      status: newStatus,
      updated_at: new Date().toISOString(),
    })
    .eq('id', goalId)
    .eq('user_id', user.id)
  if (goalUpdErr) {
    console.error('Error updating savings goal after deposit:', goalUpdErr)
    return { error: friendlyDbError(goalUpdErr, goalUpdErr.message) }
  }

  // 5. Always record transaction mutation linked to Savings system category
  const isDeposit = type === 'deposit'
  const txType = isDeposit ? 'expense' : 'income'
  const desc = isDeposit
    ? `Alokasi Tabungan: ${goal.name}`
    : `Penarikan Tabungan: ${goal.name}`

  // Dedicated Savings system category matching txType (main lookup was
  // prefetched in parallel above; fallback below only if it missed).
  let savingsCat = savingsCatResult.data

  if (!savingsCat) {
    // Fallback: look for Tabungan
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: fallbackCat } = await (supabase.from('categories') as any)
      .select('id')
      .eq('user_id', user.id)
      .in('name', ['Savings', 'Tabungan', 'Alokasi Tabungan'])
      .eq('type', txType)
      .limit(1)
      .maybeSingle()
    savingsCat = fallbackCat
  }

  const fullDesc = `${notes ? `${desc} • ${notes}` : desc} [Ref:goal-${goal.id}]`

  // Insert transaction (database trigger automatically handles balance update)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: txErr } = await (supabase.from('transactions') as any).insert({
    user_id: user.id,
    account_id: accountId,
    category_id: savingsCat?.id || null,
    type: txType,
    amount,
    currency,
    description: fullDesc,
    transaction_date: zonedDateToUtc(depositDate, timeZone, 12, 0, 0),
  })
  if (txErr) {
    console.error('Error inserting goal transaction:', txErr)
    return { error: friendlyDbError(txErr, txErr.message) }
  }

  // Account balance is updated by the transaction balance trigger.

  revalidatePath('/goals')
  revalidatePath('/dashboard')
  revalidatePath('/accounts')
  revalidatePath('/transactions')
  revalidatePath('/reports')
  revalidatePath('/net-worth')

  return { success: true, newAmount: newGoalAmount, status: newStatus }
}
