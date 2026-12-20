'use server'

import { revalidatePath } from 'next/cache'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { EnrichedSavingsGoal, EnrichedSavingsGoalDeposit, GoalChallengeConfig, GoalStatus, SavingsGoal } from '@/types/database'
import { savingsGoalSchema, goalDepositSchema, SavingsGoalInput, GoalDepositInput } from '@/lib/validations/goal'
import { getZonedDateString, instantToDateStringInTimeZone, zonedDateToUtc } from '@/lib/utils/date'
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
  target_amount: number
  current_amount: number
  currency: string
  challenge_config: GoalChallengeConfig | null
  challenge_start_date: string | null
  created_at: string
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
    .select('id, status, target_date, currency, target_amount, current_amount, challenge_config, challenge_start_date, created_at')
    .eq('user_id', user.id)

  if (error) {
    console.error('Error fetching dashboard goals:', error)
    return []
  }

  return (data ?? []) as DashboardGoal[]
}

/** Slim goal fields needed by the Pocky signal read (halfway / recently done). */
export interface PockyGoalSignal {
  id: string
  name: string
  status: GoalStatus
  target_amount: number
  current_amount: number
  updated_at: string | null
}

/**
 * Pocky-signal projection ONLY (name, status, amounts, updated_at for the
 * halfway/recently-completed checks). Replaces the full getSavingsGoals()
 * join (every deposit with its account) in the once-per-session signal read.
 */
export async function getGoalsForPockySignals(): Promise<PockyGoalSignal[]> {
  const { supabase, user } = await getCachedAuthClient()
  if (!user) return []

  const { data, error } = await supabase
    .from('savings_goals')
    .select('id, name, status, target_amount, current_amount, updated_at, created_at')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Error fetching pocky goal signals:', error)
    return []
  }

  return (data ?? []) as PockyGoalSignal[]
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
  challenge_config: GoalChallengeConfig | null
  challenge_start_date: string | null
  paused_at: string | null
  created_at: string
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
      *,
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
  let targetAmount = roundMoney(validated.data.targetAmount, currency)
  const initialCurrent = Math.max(0, roundMoney(validated.data.initialSaved || 0, currency))
  if (!Number.isFinite(targetAmount) || targetAmount <= 0) {
    return { error: 'Target amount must be greater than 0' }
  }

  // Savings challenge (optional): round amounts by goal currency. The
  // server is authoritative for the target total: it is recomputed from
  // the ROUNDED per-period amounts so target and schedule always agree.
  let challengeConfig: SavingsGoalInput['challengeConfig'] = null
  if (validated.data.challengeConfig) {
    const cc = validated.data.challengeConfig
    const roundedStart = roundMoney(cc.startAmount, currency)
    const roundedStep = roundMoney(cc.stepAmount, currency)
    if (!Number.isFinite(roundedStart) || roundedStart <= 0 || !Number.isFinite(roundedStep)) {
      return { error: 'Challenge amounts must be valid numbers' }
    }
    if (roundedStart + (cc.periods - 1) * roundedStep <= 0) {
      return { error: 'Every challenge period amount must be greater than 0' }
    }
    challengeConfig = {
      frequency: cc.frequency,
      startAmount: roundedStart,
      stepAmount: roundedStep,
      periods: cc.periods,
    }
    targetAmount = roundMoney(
      cc.periods * roundedStart + (roundedStep * cc.periods * (cc.periods - 1)) / 2,
      currency,
    )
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
      // Only sent for challenge goals so plain goal creation keeps working
      // on databases that have not applied migration 044/045 yet.
      ...(challengeConfig
        ? {
            challenge_config: challengeConfig,
            challenge_preset: validated.data.challengePreset ?? null,
            challenge_start_date: validated.data.challengeStartDate ?? null,
          }
        : {}),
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
      // Roll back the goal row so a failed history insert never leaves a
      // phantom balance behind.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase.from('savings_goals') as any)
        .delete()
        .eq('id', data.id)
        .eq('user_id', user.id)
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

  const hasChallengeConfig = 'challengeConfig' in input

  // Currency changes are unsafe without explicit confirmation because amounts are not rescaled.
  // A non-null challenge config also fetches the goal here: its amounts must
  // be rounded by the goal's (effective) currency.
  if (
    normalizedCurrency !== undefined ||
    input.targetAmount !== undefined ||
    input.status !== undefined ||
    (hasChallengeConfig && input.challengeConfig != null)
  ) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: existingGoal } = await (supabase.from('savings_goals') as any)
      .select('*')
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

    // Status transitions + completion recompute. The edit form resends its
    // seeded status on every save, so only a *changed* status counts as an
    // explicit transition; otherwise completion is derived from amounts.
    const existingStatus = existingGoal.status as string | undefined
    // Pre-046 databases have no paused_at column (select('*') simply omits
    // it): only touch the column for challenge goals / when it exists, so
    // regular-goal pause keeps working before the migration is applied.
    const canTouchPausedAt = !!existingGoal.challenge_config || 'paused_at' in existingGoal
    const explicitStatusChange = input.status !== undefined && input.status !== existingStatus
    const effectiveTarget =
      input.targetAmount !== undefined
        ? roundMoney(input.targetAmount, isCurrencyChange ? normalizedCurrency! : normalizedExisting)
        : Number(existingGoal.target_amount)
    const amountsComplete =
      Number.isFinite(effectiveTarget) && effectiveTarget > 0 && Number(existingGoal.current_amount) >= effectiveTarget
    if (explicitStatusChange) {
      if (input.status === 'paused') {
        if (canTouchPausedAt) updateData.paused_at = new Date().toISOString()
        updateData.status = 'paused'
      } else if (existingStatus === 'paused') {
        // Resume: shift the challenge anchor + deadline forward by the whole
        // days spent paused so the schedule resumes where it froze.
        // Calendar-day difference in the user's timezone (the schedule
        // index itself is calendar-based; elapsed 24h floors drift by a
        // day depending on the time of day). Rows paused before paused_at
        // existed fall back to updated_at as the pause moment.
        const pausedAtIso = existingGoal.paused_at || existingGoal.updated_at || null
        let daysPaused = 0
        if (pausedAtIso) {
          const tz = await getUserTimeZone()
          const pausedDay = getZonedDateString(new Date(String(pausedAtIso)), tz)
          const todayDay = getZonedDateString(new Date(), tz)
          const [py, pm, pd] = pausedDay.split('-').map(Number)
          const [ty, tm, td] = todayDay.split('-').map(Number)
          daysPaused = Math.max(
            0,
            Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(py, pm - 1, pd)) / 86400000),
          )
        }
        if (daysPaused > 0) {
          const shiftDate = (value: string) => {
            const d = new Date(`${value.slice(0, 10)}T00:00:00Z`)
            d.setUTCDate(d.getUTCDate() + daysPaused)
            return d.toISOString().slice(0, 10)
          }
          const anchor =
            existingGoal.challenge_start_date ||
            (existingGoal.created_at ? String(existingGoal.created_at).slice(0, 10) : null)
          if (existingGoal.challenge_config && anchor) {
            updateData.challenge_start_date = shiftDate(String(anchor))
          }
          if (existingGoal.challenge_config && existingGoal.target_date) {
            updateData.target_date = shiftDate(String(existingGoal.target_date))
          }
        }
        if (canTouchPausedAt) updateData.paused_at = null
        updateData.status = amountsComplete ? 'completed' : 'in_progress'
      } else {
        updateData.status = input.status
        if (input.status === 'completed' && canTouchPausedAt) updateData.paused_at = null
      }
    } else if (amountsComplete && existingStatus !== 'paused') {
      if (existingStatus !== 'completed') {
        updateData.status = 'completed'
        if (canTouchPausedAt) updateData.paused_at = null
      }
    } else if (existingStatus === 'completed') {
      updateData.status = 'in_progress'
    }

    if (input.targetAmount !== undefined) {
      const amountCurrency = isCurrencyChange ? normalizedCurrency! : normalizedExisting
      updateData.target_amount = roundMoney(input.targetAmount, amountCurrency)
    }

    if (hasChallengeConfig && input.challengeConfig != null) {
      const cc = input.challengeConfig
      const challengeCurrency = isCurrencyChange ? normalizedCurrency! : normalizedExisting
      const maxPeriods = cc.frequency === 'weekly' ? 260 : 366
      if (
        (cc.frequency !== 'weekly' && cc.frequency !== 'daily') ||
        !Number.isFinite(cc.startAmount) ||
        !Number.isFinite(cc.stepAmount) ||
        !Number.isInteger(cc.periods) ||
        cc.periods < 1 ||
        cc.periods > maxPeriods
      ) {
        return { error: 'Invalid challenge config' }
      }
      const roundedStart = roundMoney(cc.startAmount, challengeCurrency)
      const roundedStep = roundMoney(cc.stepAmount, challengeCurrency)
      if (!Number.isFinite(roundedStart) || roundedStart <= 0 || !Number.isFinite(roundedStep)) {
        return { error: 'Challenge amounts must be valid numbers' }
      }
      if (roundedStart + (cc.periods - 1) * roundedStep <= 0) {
        return { error: 'Every challenge period amount must be greater than 0' }
      }
      updateData.challenge_config = {
        frequency: cc.frequency,
        startAmount: roundedStart,
        stepAmount: roundedStep,
        periods: cc.periods,
      }
      // Server-authoritative target from the rounded schedule (mirrors create).
      const challengeTarget = roundMoney(
        cc.periods * roundedStart + (roundedStep * cc.periods * (cc.periods - 1)) / 2,
        challengeCurrency,
      )
      updateData.target_amount = challengeTarget
      if (!explicitStatusChange) {
        const currentAmount = Number(existingGoal.current_amount)
        if (currentAmount >= challengeTarget) {
          updateData.status = 'completed'
          if (canTouchPausedAt) updateData.paused_at = null
        } else {
          updateData.status = existingStatus === 'paused' ? 'paused' : 'in_progress'
        }
      }
      updateData.challenge_preset = input.challengePreset ?? null
      updateData.challenge_start_date = input.challengeStartDate ?? null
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
  if (input.status !== undefined && updateData.status === undefined) updateData.status = input.status
  if (input.notes !== undefined) updateData.notes = input.notes || null
  // Challenge config present-but-null/undefined clears the schedule;
  // absent key leaves the stored config unchanged.
  if (hasChallengeConfig && input.challengeConfig == null) {
    updateData.challenge_config = null
    updateData.challenge_preset = null
    updateData.challenge_start_date = null
  }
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
  // Fallback: search by goal name pattern (legacy rows without Ref). The
  // name is sanitized for the PostgREST or() syntax (commas/parens break it,
  // %/_ act as wildcards), and matches are re-filtered by exact prefix below
  // so goal "Trip" can never match "Trip Jepang" rows of another goal.
  const safeGoalName = goal ? goal.name.replace(/[%_,()]/g, ' ').trim() : ''
  const nameSelect = goal && safeGoalName
    ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase.from('transactions') as any)
        .select('id, description')
        .eq('user_id', user.id)
        .or(`description.ilike.%Alokasi Tabungan: ${safeGoalName}%,description.ilike.%Penarikan Tabungan: ${safeGoalName}%`)
    : null
  const [refResult, nameResult] = await Promise.all([
    refSelect,
    nameSelect ?? Promise.resolve({ data: null }),
  ])
  const linkedTxIds = new Set<string>()
  for (const t of (refResult.data ?? []) as Array<{ id: string }>) linkedTxIds.add(t.id)
  if (goal) {
    for (const t of (nameResult.data ?? []) as Array<{ id: string; description?: string }>) {
      const desc = t.description ?? ''
      if (
        desc.startsWith(`Alokasi Tabungan: ${goal.name}`) ||
        desc.startsWith(`Penarikan Tabungan: ${goal.name}`)
      ) {
        linkedTxIds.add(t.id)
      }
    }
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

  // Paused goals are frozen: no deposits until resumed (the resume shift
  // keeps the challenge schedule aligned with the pause window).
  if (type === 'deposit' && (goal.status === 'paused' || goal.paused_at)) {
    return { error: 'Target ini sedang dijeda. Aktifkan kembali sebelum menyetor.' }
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

  // Cap deposits at the remaining target — overfunding used to be
  // silently absorbed into current_amount beyond target_amount.
  if (type === 'deposit') {
    const remainingTarget = roundMoney(
      Math.max(0, Number(goal.target_amount) - Number(goal.current_amount)),
      goalCurrency,
    )
    if (amount > remainingTarget) {
      return {
        error: `Nominal setoran melebihi sisa target (${formatCurrency(remainingTarget, goalCurrency)}).`,
      }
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
  const { data: depositRow, error: depositErr } = await (supabase.from('savings_goal_deposits') as any)
    .insert({
      user_id: user.id,
      goal_id: goalId,
      account_id: accountId,
      type,
      amount,
      currency,
      deposit_date: depositDate,
      notes: notes || null,
    })
    .select('id')
    .single()
  const depositRowId = (depositRow as { id?: string } | null)?.id

  if (depositErr) {
    console.error('Error inserting savings goal deposit:', depositErr)
    return { error: friendlyDbError(depositErr, depositErr.message) }
  }

  // 4. Update savings_goals current_amount and status — guarded on the
  // amount we read, so two concurrent deposits cannot both base their
  // write on the same stale current_amount and lose one increment.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: updatedGoalRows, error: goalUpdErr } = await (supabase.from('savings_goals') as any)
    .update({
      current_amount: newGoalAmount,
      status: newStatus,
      ...(newStatus === 'completed' && 'paused_at' in goal ? { paused_at: null } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq('id', goalId)
    .eq('user_id', user.id)
    .eq('current_amount', goal.current_amount)
    .select('id')
  if (!goalUpdErr && (!updatedGoalRows || updatedGoalRows.length === 0)) {
    // Lost a concurrent-update race: drop the deposit row we just made.
    if (depositRowId) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase.from('savings_goal_deposits') as any)
        .delete()
        .eq('id', depositRowId)
        .eq('user_id', user.id)
    }
    return { error: 'Saldo target berubah bersamaan. Muat ulang lalu coba lagi.' }
  }
  if (goalUpdErr) {
    console.error('Error updating savings goal after deposit:', goalUpdErr)
    // Compensating rollback: remove the just-inserted deposit row so history
    // never shows money the goal balance does not reflect.
    if (depositRowId) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase.from('savings_goal_deposits') as any)
        .delete()
        .eq('id', depositRowId)
        .eq('user_id', user.id)
    }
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
    // Compensating rollback: the goal balance already moved, so revert it
    // and drop the deposit row before surfacing the failure.
    if (depositRowId) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase.from('savings_goal_deposits') as any)
        .delete()
        .eq('id', depositRowId)
        .eq('user_id', user.id)
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase.from('savings_goals') as any)
      .update({ current_amount: currentGoalAmount, status: goal.status })
      .eq('id', goalId)
      .eq('user_id', user.id)
    return { error: friendlyDbError(txErr, txErr.message) }
  }

  // Account balance is updated by the transaction balance trigger.

  revalidatePath('/goals')
  revalidatePath('/dashboard')
  revalidatePath('/accounts')
  revalidatePath('/transactions')
  revalidatePath('/reports')
  revalidatePath('/net-worth')

  return { success: true, newAmount: newGoalAmount, status: newStatus, depositId: depositRowId }
}

/**
 * Finds the one ledger transaction a goal deposit wrote. A deposit row has no
 * transaction id, so the link is rebuilt from exactly what recordGoalDeposit
 * stored on both rows: the goal Ref tag (or the legacy description without
 * it), the transaction type (expense for a deposit, income for a withdrawal),
 * amount, currency, account and the deposit date as seen in the user's
 * timezone. Zero or several matches return null - the caller refuses instead
 * of guessing.
 */
async function findGoalDepositLedger(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId: string,
  goal: { id: string; name: string },
  deposit: {
    type: string | null
    amount: number | string | null
    currency: string | null
    account_id: string | null
    deposit_date: string | null
    notes?: string | null
  },
  timeZone: string,
) {
  const txType = deposit.type === 'deposit' ? 'expense' : deposit.type === 'withdraw' ? 'income' : null
  const amount = Number(deposit.amount)
  const currency = normalizeCurrencyCodeStrict(deposit.currency)
  const depositDate = (deposit.deposit_date ?? '').slice(0, 10)
  if (
    !txType ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    !deposit.account_id ||
    !currency ||
    !depositDate
  ) {
    return null
  }

  const columns =
    'id, account_id, category_id, type, amount, currency, description, transaction_date, tags, items'
  // Same two lookups deleteSavingsGoal uses: the Ref tag first, the legacy
  // name prefix as fallback. The exact match below is the real filter.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const refSelect = (supabase.from('transactions') as any)
    .select(columns)
    .eq('user_id', userId)
    .ilike('description', `%[Ref:goal-${goal.id}]%`)
  const safeGoalName = goal.name.replace(/[%_,()]/g, ' ').trim()
  const nameSelect = safeGoalName
    ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase.from('transactions') as any)
        .select(columns)
        .eq('user_id', userId)
        .or(
          `description.ilike.%Alokasi Tabungan: ${safeGoalName}%,description.ilike.%Penarikan Tabungan: ${safeGoalName}%`,
        )
    : null
  const [refResult, nameResult] = await Promise.all([
    refSelect,
    nameSelect ?? Promise.resolve({ data: null, error: null }),
  ])
  if (refResult.error || nameResult.error) {
    console.error(
      'Error loading goal deposit transactions:',
      refResult.error ?? nameResult.error,
    )
    return null
  }

  const byId = new Map<string, Record<string, unknown>>()
  for (const row of [...(refResult.data ?? []), ...(nameResult.data ?? [])]) {
    byId.set(row.id, row)
  }

  const title =
    txType === 'expense'
      ? `Alokasi Tabungan: ${goal.name}`
      : `Penarikan Tabungan: ${goal.name}`
  const notes = deposit.notes ?? null
  const refSuffix = ` [Ref:goal-${goal.id}]`
  const expectedDescriptions = new Set<string>([
    notes ? `${title} • ${notes}${refSuffix}` : `${title}${refSuffix}`,
    notes ? `${title} • ${notes}` : title,
  ])
  const matches = [...byId.values()].filter(
    (row) =>
      expectedDescriptions.has((row.description as string) ?? '') &&
      row.type === txType &&
      row.account_id === deposit.account_id &&
      normalizeCurrencyCodeStrict(row.currency as string) === currency &&
      Math.abs(Number(row.amount) - amount) < 0.005 &&
      instantToDateStringInTimeZone(row.transaction_date as string, timeZone) === depositDate,
  )
  return matches.length === 1 ? matches[0] : null
}

/**
 * Re-creates a ledger row removed by a failed deposit delete. The compensation
 * gets a new id and created_at (Supabase has no cross-statement transaction
 * here), but the same account, amount, type and description, so the balance
 * effect is exactly reversed.
 */
async function restoreGoalDepositLedger(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId: string,
  transaction: Record<string, unknown>,
) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase.from('transactions') as any).insert({
    user_id: userId,
    account_id: transaction.account_id,
    category_id: transaction.category_id,
    type: transaction.type,
    amount: transaction.amount,
    currency: transaction.currency,
    description: transaction.description,
    transaction_date: transaction.transaction_date,
    tags: transaction.tags,
    items: transaction.items,
  })
  if (error) {
    console.error('Error restoring goal deposit transaction after a failed delete:', error)
  }
}

/**
 * Delete one savings goal deposit (and its ledger transaction), reversing the
 * goal amount: a deposit decreases it, a withdrawal increases it (never below
 * 0). The ledger transaction goes first, then the goal amount, then the
 * deposit row - each later step is compensated if it fails, so a partial
 * failure never leaves money moved without its history row.
 */
export async function deleteGoalDeposit({ depositId }: { depositId: string }) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }
  if (!depositId) return { error: 'Invalid input' }

  const timeZone = await getUserTimeZone()

  // 1. Deposit user-scoped, then its goal (ownership re-checked, never trusted
  // from the id alone).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: deposit, error: depositLoadErr } = await (supabase.from('savings_goal_deposits') as any)
    .select('id, goal_id, account_id, type, amount, currency, deposit_date, notes')
    .eq('id', depositId)
    .eq('user_id', user.id)
    .maybeSingle()
  if (depositLoadErr) {
    return { error: friendlyDbError(depositLoadErr, depositLoadErr.message) }
  }
  if (!deposit) return { error: 'Setoran tidak ditemukan' }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: goal, error: goalErr } = await (supabase.from('savings_goals') as any)
    .select('*')
    .eq('id', deposit.goal_id)
    .eq('user_id', user.id)
    .single()
  if (goalErr || !goal) return { error: 'Target tabungan tidak ditemukan' }

  // 2. The linked ledger row, matched exactly (see findGoalDepositLedger).
  const linked = await findGoalDepositLedger(supabase, user.id, goal, deposit, timeZone)
  if (!linked) {
    return {
      error:
        'Transaksi terkait setoran ini tidak bisa dicocokkan dengan pasti, jadi setoran tidak dihapus.',
    }
  }

  // Multi-account rows are no longer the shape recordGoalDeposit wrote, and
  // their compensation would need every leg: refuse instead of guessing.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: splitRows, error: splitErr } = await (supabase.from('transaction_splits') as any)
    .select('account_id, amount')
    .eq('transaction_id', linked.id)
    .eq('user_id', user.id)
  if (splitErr) return { error: friendlyDbError(splitErr, splitErr.message) }
  const splits = (splitRows ?? []) as Array<{ account_id: string | null; amount: number | string }>
  if (splits.length > 1) {
    return {
      error: 'Transaksi terkait dibayar dari beberapa akun, jadi setoran ini belum bisa dihapus.',
    }
  }
  if (
    splits.length === 1 &&
    (splits[0].account_id !== linked.account_id ||
      Math.abs(Number(splits[0].amount) - Number(linked.amount)) > 0.005)
  ) {
    return { error: 'Transaksi terkait tidak konsisten dengan setorannya.' }
  }

  // 3. Delete the ledger transaction first: its BEFORE DELETE audit trigger
  // keeps the history row and the leg trigger reverses the account balance.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: deletedTx, error: txDeleteErr } = await (supabase.from('transactions') as any)
    .delete()
    .eq('id', linked.id)
    .eq('user_id', user.id)
    .select('id')
  if (txDeleteErr || !deletedTx || deletedTx.length === 0) {
    return {
      error: txDeleteErr
        ? friendlyDbError(txDeleteErr, txDeleteErr.message)
        : 'Transaksi terkait gagal dihapus.',
    }
  }

  // 4. Move the goal amount back and re-derive the status. Guarded on the
  // amount we read, like recordGoalDeposit.
  const currentGoalAmount = Number(goal.current_amount)
  const depositAmount = Number(deposit.amount)
  const goalCurrency = normalizeCurrencyCodeStrict(goal.currency) ?? DEFAULT_CURRENCY
  const newGoalAmount =
    deposit.type === 'deposit'
      ? Math.max(0, roundMoney(currentGoalAmount - depositAmount, goalCurrency))
      : roundMoney(currentGoalAmount + depositAmount, goalCurrency)
  const targetAmount = Number(goal.target_amount)
  let newStatus: GoalStatus = goal.status
  if (goal.status !== 'paused') {
    if (newGoalAmount >= targetAmount) newStatus = 'completed'
    else if (goal.status === 'completed') newStatus = 'in_progress'
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: updatedGoalRows, error: goalUpdateErr } = await (supabase.from('savings_goals') as any)
    .update({
      current_amount: newGoalAmount,
      status: newStatus,
      updated_at: new Date().toISOString(),
    })
    .eq('id', goal.id)
    .eq('user_id', user.id)
    .eq('current_amount', goal.current_amount)
    .select('id')
  if (goalUpdateErr || !updatedGoalRows || updatedGoalRows.length === 0) {
    // Compensating rollback: put the ledger row back so the deposit can be
    // retried instead of losing its transaction.
    await restoreGoalDepositLedger(supabase, user.id, linked)
    return {
      error: goalUpdateErr
        ? friendlyDbError(goalUpdateErr, goalUpdateErr.message)
        : 'Saldo target berubah bersamaan. Muat ulang lalu coba lagi.',
    }
  }

  // 5. Delete the deposit row last. On failure put the goal and the ledger row
  // back (best effort, same style as recordGoalDeposit's rollbacks).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: depositDeleteErr } = await (supabase.from('savings_goal_deposits') as any)
    .delete()
    .eq('id', deposit.id)
    .eq('user_id', user.id)
  if (depositDeleteErr) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase.from('savings_goals') as any)
      .update({ current_amount: goal.current_amount, status: goal.status })
      .eq('id', goal.id)
      .eq('user_id', user.id)
    await restoreGoalDepositLedger(supabase, user.id, linked)
    return { error: friendlyDbError(depositDeleteErr, depositDeleteErr.message) }
  }

  revalidatePath('/goals')
  revalidatePath('/dashboard')
  revalidatePath('/accounts')
  revalidatePath('/transactions')
  revalidatePath('/reports')
  revalidatePath('/net-worth')

  return { success: true, newAmount: newGoalAmount, status: newStatus }
}
