/**
 * Savings-challenge schedule math (backlog item 8).
 *
 * A challenge goal deposits a structured amount each period: `startAmount`
 * in period 0, then `stepAmount` (signed, may be negative for descending
 * plans) is added per period. Every period amount must stay > 0 — enforced
 * by `goalChallengeConfigSchema` in `@/lib/validations/goal` on write.
 *
 * Pure functions only — no server imports — so this module is safe to use
 * from both client components and server actions.
 */

import { getCurrencyMinorUnit } from '@/lib/utils/currency-minor-unit'
import { instantToDateStringInTimeZone } from '@/lib/utils/date'

export interface GoalChallengeConfig {
  frequency: 'weekly' | 'daily'
  /** Amount for period 0. Must be > 0. */
  startAmount: number
  /** Signed amount added per period (may be negative for descending, may be 0). */
  stepAmount: number
  /** Total number of periods. */
  periods: number
}

const MS_PER_DAY = 86_400_000

function clampIndex(config: GoalChallengeConfig, index: number): number {
  const periods = Math.trunc(config.periods)
  if (!Number.isFinite(periods) || periods <= 0) return 0
  if (!Number.isFinite(index)) return 0
  return Math.min(Math.max(Math.trunc(index), 0), periods - 1)
}

/** Amount scheduled for a single period (index clamped to 0..periods-1). */
export function challengePeriodAmount(config: GoalChallengeConfig, index: number): number {
  return config.startAmount + clampIndex(config, index) * config.stepAmount
}

/** Total of every period in the schedule. */
export function challengeTotal(config: GoalChallengeConfig): number {
  return challengeExpectedThrough(config, config.periods - 1)
}

/** Cumulative amount expected through `indexInclusive` (clamped). */
export function challengeExpectedThrough(config: GoalChallengeConfig, indexInclusive: number): number {
  const last = clampIndex(config, indexInclusive)
  const count = last + 1
  // Arithmetic-series sum of periods 0..last.
  return count * config.startAmount + config.stepAmount * ((last * count) / 2)
}

/**
 * Current period index based on calendar days elapsed since creation:
 * only the date-only part of `createdAtIso` is used, against today's
 * calendar date (`now`, default `new Date()`). Weekly challenges advance
 * every 7 days, daily ones every day. Result clamped to 0..periods-1.
 */
export function challengeCurrentIndex(
  config: GoalChallengeConfig,
  createdAtIso: string,
  now: Date = new Date(),
): number {
  const start = parseDateOnly(createdAtIso)
  if (!start) return 0
  // Calendar-date components of "today" (local), so time-of-day and DST
  // never shift the day count.
  const todayMs = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  const days = Math.round((todayMs - start) / MS_PER_DAY)
  const raw = config.frequency === 'weekly' ? Math.floor(days / 7) : days
  return clampIndex(config, raw)
}

/**
 * Named challenge patterns built on the linear schedule above. A preset is a
 * *method* (how deposits are scheduled), independent of the goal's purpose
 * (vacation, emergency fund, ...), which stays a free-form goal name.
 */
export type ChallengePresetId =
  | 'weekly52Up'
  | 'weekly52Down'
  | 'daily365'
  | 'weeklyFlat'
  | 'custom'

export const CHALLENGE_PRESET_IDS: ChallengePresetId[] = [
  'weekly52Up',
  'weekly52Down',
  'daily365',
  'weeklyFlat',
  'custom',
]

/**
 * Currency-denominated step sizes for the named presets. IDR needs much
 * larger nominal steps than USD/SGD for the same classic totals
 * (e.g. the 52-week challenge ends at 1.378 units of the currency).
 */
export function challengePresetUnits(currencyCode: string): {
  weeklyStep: number
  dailyStep: number
  weeklyFlat: number
} {
  const code = String(currencyCode || 'IDR').trim().toUpperCase()
  if (code === 'IDR') return { weeklyStep: 10000, dailyStep: 100, weeklyFlat: 25000 }
  // Scale preset steps to the currency's minor unit so amounts survive
  // rounding: zero-decimal currencies (JPY/VND/KRW) need integer steps,
  // three-decimal ones (KWD/BHD) need coarser steps than USD-like units.
  const minor = getCurrencyMinorUnit(code)
  if (minor === 0) return { weeklyStep: 1000, dailyStep: 10, weeklyFlat: 25000 }
  if (minor >= 3) return { weeklyStep: 10, dailyStep: 0.1, weeklyFlat: 250 }
  return { weeklyStep: 1, dailyStep: 0.01, weeklyFlat: 25 }
}

/** Linear schedule for a named preset in the given currency. */
export function challengePresetConfig(
  preset: ChallengePresetId,
  currencyCode: string,
): GoalChallengeConfig {
  const units = challengePresetUnits(currencyCode)
  switch (preset) {
    case 'weekly52Down':
      return {
        frequency: 'weekly',
        startAmount: 52 * units.weeklyStep,
        stepAmount: -units.weeklyStep,
        periods: 52,
      }
    case 'daily365':
      return {
        frequency: 'daily',
        startAmount: units.dailyStep,
        stepAmount: units.dailyStep,
        periods: 365,
      }
    case 'weeklyFlat':
      return { frequency: 'weekly', startAmount: units.weeklyFlat, stepAmount: 0, periods: 52 }
    case 'custom':
    case 'weekly52Up':
      return {
        frequency: 'weekly',
        startAmount: units.weeklyStep,
        stepAmount: units.weeklyStep,
        periods: 52,
      }
  }
}

export type ChallengePeriodStateKind = 'completed' | 'current' | 'overdue' | 'upcoming'

export interface ChallengePeriodState {
  index: number
  amount: number
  cumulative: number
  dateIso: string | null
  state: ChallengePeriodStateKind
}

/**
 * Per-period status for tracker visualizations (segmented boxes/squares,
 * like the cross-off charts of printed challenges): a period counts as
 * completed once deposits cover its cumulative expected amount, the
 * calendar-current uncovered period is `current`, earlier uncovered
 * periods are `overdue`, and the rest are `upcoming`.
 */
export function challengePeriodStates(
  config: GoalChallengeConfig,
  createdAtIso: string,
  currentAmount: number,
  now?: Date,
): ChallengePeriodState[] {
  const periods = Math.trunc(config.periods)
  if (!Number.isFinite(periods) || periods < 1) return []
  const currentIndex = challengeCurrentIndex(config, createdAtIso, now)
  return Array.from({ length: periods }, (_, index) => {
    const cumulative = challengeExpectedThrough(config, index)
    const state: ChallengePeriodStateKind =
      cumulative <= currentAmount
        ? 'completed'
        : index === currentIndex
          ? 'current'
          : index < currentIndex
            ? 'overdue'
            : 'upcoming'
    return {
      index,
      amount: challengePeriodAmount(config, index),
      cumulative,
      dateIso: challengePeriodDateIso(config, createdAtIso, index),
      state,
    }
  })
}

/**
 * Evenly sampled subset of period states (first/last preserved) for compact
 * card trackers where one segment per period would overflow.
 */
export function sampleChallengePeriodStates(
  states: ChallengePeriodState[],
  maxSegments = 52,
): ChallengePeriodState[] {
  if (states.length <= maxSegments) return states
  if (maxSegments <= 1) return states.slice(0, maxSegments)
  const sampled: ChallengePeriodState[] = []
  let lastIndex = -1
  for (let i = 0; i < maxSegments; i++) {
    const idx = Math.round((i * (states.length - 1)) / (maxSegments - 1))
    if (idx !== lastIndex) {
      sampled.push(states[idx])
      lastIndex = idx
    }
  }
  return sampled
}

export type ChallengePatternKind =
  | 'weekly52Up'
  | 'weekly52Down'
  | 'daily365'
  | 'weeklyFlat'
  | 'custom'

/** Classify a stored config back into its named preset shape, when it matches one. */
export function classifyChallengePattern(config: GoalChallengeConfig): ChallengePatternKind {
  const { frequency, startAmount, stepAmount, periods } = config
  if (frequency === 'daily' && periods === 365 && startAmount === stepAmount) {
    return 'daily365'
  }
  if (frequency === 'weekly' && periods === 52) {
    if (stepAmount === 0) return 'weeklyFlat'
    if (stepAmount > 0 && startAmount === stepAmount) return 'weekly52Up'
    if (stepAmount < 0 && startAmount === -52 * stepAmount) return 'weekly52Down'
  }
  return 'custom'
}

/** Shared validity check for a stored challenge config (all views/actions). */
export function isValidChallengeConfig(
  config: GoalChallengeConfig | null | undefined,
): config is GoalChallengeConfig {
  if (!config) return false
  if (config.frequency !== 'weekly' && config.frequency !== 'daily') return false
  if (!Number.isFinite(config.startAmount) || !Number.isFinite(config.stepAmount)) return false
  const periods = Math.trunc(config.periods)
  if (!Number.isFinite(periods) || periods < 1) return false
  return (
    config.startAmount > 0 &&
    config.startAmount + (periods - 1) * config.stepAmount > 0
  )
}

export interface ChallengeNextDue {
  index: number
  /** Scheduled amount of this period. */
  amount: number
  /** Cumulative expected amount through this period. */
  cumulative: number
  /** Remaining amount to reach this period's cumulative threshold. */
  remaining: number
  dateIso: string | null
  /** True when this is the calendar-current (or an overdue) period, false when prepaid ahead. */
  isCurrent: boolean
}

/**
 * First period not yet covered by deposits — the amount a schedule-aware
 * deposit CTA should prefill. `remaining` is what is still needed to reach
 * that period's cumulative threshold (partial payments count).
 */
export function challengeNextDue(
  config: GoalChallengeConfig,
  createdAtIso: string,
  currentAmount: number,
  now?: Date,
): ChallengeNextDue | null {
  const states = challengePeriodStates(config, createdAtIso, currentAmount, now)
  const next = states.find((state) => state.state !== 'completed')
  if (!next) return null
  return {
    index: next.index,
    amount: next.amount,
    cumulative: next.cumulative,
    remaining: next.cumulative - currentAmount,
    dateIso: next.dateIso,
    isCurrent: next.state === 'current' || next.state === 'overdue',
  }
}

/**
 * Calendar date (YYYY-MM-DD) on which `index` starts, counting from the
 * date-only part of `createdAtIso`: period 0 starts on the creation date.
 */
export function challengePeriodDateIso(
  config: GoalChallengeConfig,
  createdAtIso: string,
  index: number,
): string | null {
  const start = parseDateOnly(createdAtIso)
  if (start === null) return null
  const stepDays = config.frequency === 'weekly' ? 7 : 1
  const ms = start + clampIndex(config, index) * stepDays * MS_PER_DAY
  return new Date(ms).toISOString().slice(0, 10)
}

export interface GoalDueInfoInput {
  target_date: string | null
  target_amount: number | string
  current_amount: number | string
  challenge_config?: GoalChallengeConfig | null
  challenge_start_date?: string | null
  created_at?: string | null
  status?: string | null
  paused_at?: string | null
}

/**
 * Single source of truth for "when is this goal next due, and how much is
 * needed": challenge goals surface their next uncovered period (with the
 * behind-schedule shortfall when payments lag), regular goals their final
 * deadline with the full remaining amount. Shared by Due Center and the
 * dashboard banner so the two surfaces cannot drift apart.
 */
export function goalNextDueInfo(
  goal: GoalDueInfoInput,
  now?: Date,
  timeZone?: string,
): { dueDateStr: string | null; amount: number } {
  const remainingAmount = Math.max(0, Number(goal.target_amount) - Number(goal.current_amount))
  const config = goal.challenge_config
  if (!isValidChallengeConfig(config)) {
    return { dueDateStr: goal.target_date, amount: remainingAmount }
  }
  // Fallback anchor (legacy goals without challenge_start_date) is the
  // creation instant's calendar day IN THE EFFECTIVE TIMEZONE, not its
  // UTC slice.
  const anchor =
    goal.challenge_start_date ??
    (goal.created_at ? instantToDateStringInTimeZone(goal.created_at, timeZone ?? 'UTC') : '')
  const effectiveNow =
    goal.status === 'paused' && goal.paused_at ? new Date(goal.paused_at) : now
  const next = anchor ? challengeNextDue(config, anchor, Number(goal.current_amount), effectiveNow) : null
  if (!next) return { dueDateStr: goal.target_date, amount: remainingAmount }
  const idx = anchor ? challengeCurrentIndex(config, anchor, effectiveNow) : 0
  const expected = challengeExpectedThrough(config, idx)
  const behind = expected - Number(goal.current_amount)
  return {
    dueDateStr: next.dateIso ?? goal.target_date,
    amount: behind > 0 ? behind : next.remaining,
  }
}

/** Parse the date-only (YYYY-MM-DD) part of an ISO string to UTC millis, or null. */
function parseDateOnly(iso: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '')
  if (!match) return null
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return Number.isNaN(ms) ? null : ms
}
