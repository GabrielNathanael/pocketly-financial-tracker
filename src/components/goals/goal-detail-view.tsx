'use client'

import React, { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { deleteSavingsGoal, updateSavingsGoal } from '@/actions/goals'
import { Account, Category, EnrichedSavingsGoalDeposit } from '@/types/database'
import type { GoalListItem } from '@/actions/goals'
import { formatCurrency, roundMoney, type ForexRatesMap } from '@/lib/utils/currency'
import { diffDateStrings, formatDate, instantToDateStringInTimeZone, zonedTodayLocalNoon } from '@/lib/utils/date'
import { useTimeZone, useTodayDateStringInTimeZone } from '@/lib/timezone/timezone-context'
import { useLanguage } from '@/lib/i18n/language-context'
import { usePreferredCurrency } from '@/lib/storage/preferred-currency'
import { FxAsOfNote, MoneyValue, MoneyWithConversion } from '@/components/ui/money-display'
import { cn } from '@/lib/utils/cn'
import { DynamicIcon } from '@/components/ui/dynamic-icon'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { GoalFormModal } from '@/components/goals/goal-form-modal'
import { GoalDepositModal } from '@/components/goals/goal-deposit-modal'
import { Mascot } from '@/components/ui/mascot'
import {
  challengeCurrentIndex,
  challengeExpectedThrough,
  challengeNextDue,
  challengePeriodAmount,
  challengePeriodDateIso,
  challengePeriodStates,
  classifyChallengePattern,
  isValidChallengeConfig,
  type ChallengePatternKind,
  type ChallengePeriodState,
} from '@/lib/goals/challenge'
import { parseISO, differenceInCalendarMonths } from 'date-fns'
import {
  ArrowLeft,
  ArrowDownLeft,
  ArrowUpRight,
  Ban,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  PiggyBank,
  Edit2,
  History,
  Loader2,
  MoreVertical,
  PauseCircle,
  PlayCircle,
  Repeat,
  Target,
  Trash2,
} from 'lucide-react'

interface GoalDetailViewProps {
  goal: GoalListItem
  recentDeposits?: EnrichedSavingsGoalDeposit[]
  totalDepositsCount?: number
  accounts: Account[]
  categories: Category[]
  rates?: ForexRatesMap
  ratesAsOf?: string | null
}

export function GoalDetailView({
  goal: goalProp,
  recentDeposits = [],
  totalDepositsCount = 0,
  accounts,
  categories,
  rates,
  ratesAsOf,
}: GoalDetailViewProps) {
  const router = useRouter()
  const timeZone = useTimeZone()
  const todayStr = useTodayDateStringInTimeZone()
  const todayNoon = useMemo(() => zonedTodayLocalNoon(timeZone), [timeZone])
  const { t, language } = useLanguage()
  const displayCurrency = usePreferredCurrency()

  const [depositOpen, setDepositOpen] = useState(false)
  const [depositInitialAmount, setDepositInitialAmount] = useState<string | undefined>(undefined)
  const [editOpen, setEditOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [cancelChallengeOpen, setCancelChallengeOpen] = useState(false)
  const [isActionsOpen, setIsActionsOpen] = useState(false)
  const [busy, setBusy] = useState<'pause' | 'delete' | 'cancel' | null>(null)

  // Local copy so toggle/deposit/edit patch instantly from action
  // results; reset whenever fresh server props arrive.
  const [goalState, setGoalState] = useState(goalProp)
  const [prevGoalProp, setPrevGoalProp] = useState(goalProp)
  if (goalProp !== prevGoalProp) {
    setPrevGoalProp(goalProp)
    setGoalState(goalProp)
  }
  const goal = goalState

  const targetAmt = Number(goal.target_amount)
  const currentAmt = Number(goal.current_amount)
  const remainingAmt = Math.max(0, targetAmt - currentAmt)
  const progressPct = targetAmt > 0 ? Math.min(100, Math.round((currentAmt / targetAmt) * 1000) / 10) : 0
  const isCompleted = goal.status === 'completed' || currentAmt >= targetAmt
  const isPaused = goal.status === 'paused'
  const showConverted = goal.currency !== displayCurrency

  const today = todayNoon
  let daysUntil = 0
  let monthsLeft = 1
  let monthlyNeeded = 0
  if (goal.target_date) {
    try {
      const targetDate = parseISO(goal.target_date)
      daysUntil = diffDateStrings(todayStr, goal.target_date.slice(0, 10))
      monthsLeft = Math.max(1, differenceInCalendarMonths(targetDate, today))
      if (remainingAmt > 0) monthlyNeeded = remainingAmt / monthsLeft
    } catch {
      // ignore
    }
  }

  const weeklyPace = roundMoney((monthlyNeeded * 12) / 52, goal.currency)
  const dailyPace = roundMoney((monthlyNeeded * 12) / 365, goal.currency)
  const showWeeklyDailyPace = !isCompleted && monthlyNeeded > 0

  // Dynamic completion forecast from recent actual deposits (Regular mode only).
  const projectedCompletion = useMemo(() => {
    if (isCompleted || goal.challenge_config || remainingAmt <= 0 || recentDeposits.length === 0) {
      return null
    }
    let netTotal = 0
    let earliestDate: string | null = null
    for (const dep of recentDeposits) {
      const amt = Math.abs(Number(dep.amount) || 0)
      const isWithdraw = dep.type === 'withdraw' || Number(dep.amount) < 0
      netTotal += isWithdraw ? -amt : amt
      const d = dep.deposit_date ? dep.deposit_date.slice(0, 10) : null
      if (d && (!earliestDate || d < earliestDate)) earliestDate = d
    }
    if (netTotal <= 0 || !earliestDate) return null
    const spanDays = Math.max(30, diffDateStrings(earliestDate, todayStr))
    const avgPerDay = netTotal / spanDays
    if (!(avgPerDay > 0)) return null
    const daysNeeded = Math.ceil(remainingAmt / avgPerDay)
    const etaDate = new Date(todayNoon.getTime() + daysNeeded * 86_400_000)
    const etaIso = `${etaDate.getFullYear()}-${String(etaDate.getMonth() + 1).padStart(2, '0')}-${String(etaDate.getDate()).padStart(2, '0')}`
    return {
      etaIso,
      avgMonthly: avgPerDay * 30,
    }
  }, [isCompleted, goal.challenge_config, remainingAmt, recentDeposits, todayStr, todayNoon])

  // Savings challenge (item 8): current-period schedule from challenge_config.
  const challengeConfig = goal.challenge_config ?? null
  const challengePeriodsTotal = challengeConfig ? Math.trunc(challengeConfig.periods) : 0
  const challengeConfigValid = isValidChallengeConfig(challengeConfig)
  const challengeAnchorIso =
    goal.challenge_start_date ?? instantToDateStringInTimeZone(goal.created_at, timeZone)
  // While paused the schedule is evaluated as of the pause moment; resume
  // shifts the anchor forward so it stays frozen.
  const challengeEffectiveNow =
    goal.status === 'paused' && goal.paused_at
      ? (() => {
          const [py, pm, pd] = instantToDateStringInTimeZone(goal.paused_at, timeZone).split('-').map(Number)
          return new Date(py, pm - 1, pd, 12, 0, 0, 0)
        })()
      : todayNoon

  let challengeData: {
    index: number
    dueThisPeriod: number
    expectedCumulative: number
    upcoming: { index: number; amount: number; dateIso: string | null }[]
    states: ChallengePeriodState[]
    patternKind: ChallengePatternKind
  } | null = null
  if (challengeConfigValid && challengeConfig) {
    const rawIndex = challengeCurrentIndex(challengeConfig, challengeAnchorIso, challengeEffectiveNow)
    if (Number.isFinite(rawIndex)) {
      // Clamp to the final period so completed goals stay on the last period.
      const challengeIndex = Math.min(Math.max(Math.trunc(rawIndex), 0), challengePeriodsTotal - 1)
      const dueThisPeriod = challengePeriodAmount(challengeConfig, challengeIndex)
      const expectedCumulative = challengeExpectedThrough(challengeConfig, challengeIndex)
      if (Number.isFinite(dueThisPeriod) && Number.isFinite(expectedCumulative)) {
        const upcoming = Array.from(
          { length: Math.min(3, challengePeriodsTotal - challengeIndex) },
          (_, i) => {
            const idx = challengeIndex + i
            return {
              index: idx,
              amount: challengePeriodAmount(challengeConfig, idx),
              dateIso: challengePeriodDateIso(challengeConfig, challengeAnchorIso, idx),
            }
          },
        ).filter((p) => Number.isFinite(p.amount))
        challengeData = {
          index: challengeIndex,
          dueThisPeriod,
          expectedCumulative,
          upcoming,
          states: challengePeriodStates(challengeConfig, challengeAnchorIso, currentAmt, challengeEffectiveNow),
          patternKind: goal.challenge_preset ?? classifyChallengePattern(challengeConfig),
        }
      }
    }
  }
  const challengeDiff = challengeData ? currentAmt - challengeData.expectedCumulative : 0
  const challengeNext =
    challengeData && challengeConfig
      ? challengeNextDue(challengeConfig, challengeAnchorIso, currentAmt, challengeEffectiveNow)
      : null
  // Behind schedule: prefill the full shortfall through the current period.
  // On/ahead: prefill what the next uncovered period needs.
  const challengeDepositAmount = challengeNext
    ? roundMoney(challengeDiff < 0 ? -challengeDiff : challengeNext.remaining, goal.currency)
    : 0
  const challengeDepositLabel = challengeNext?.isCurrent
    ? t.goals.challengeDepositThisPeriod
    : t.goals.challengeDepositNextPeriod
  const challengePatternLabel = !challengeData
    ? null
    : challengeData.patternKind === 'weekly52Up'
      ? t.goals.challengePreset52UpLabel
      : challengeData.patternKind === 'weekly52Down'
        ? t.goals.challengePreset52DownLabel
        : challengeData.patternKind === 'daily365'
          ? t.goals.challengePresetDaily365Label
          : challengeData.patternKind === 'weeklyFlat'
            ? t.goals.challengePresetFlatLabel
            : t.goals.challengePresetCustomLabel
  const challengeSegmentClass = (state: ChallengePeriodState['state']) =>
    state === 'completed'
      ? 'celestial-bar-success'
      : state === 'current'
        ? 'celestial-bar-primary'
        : state === 'overdue'
          ? 'celestial-bar-destructive opacity-70'
          : 'celestial-bar-track'

  const handleTogglePause = async () => {
    setBusy('pause')
    try {
      const res = await updateSavingsGoal(goal.id, {
        status: isPaused ? 'in_progress' : 'paused',
      })
      if (res.error) {
        toast.error(res.error)
        return
      }
      if ("data" in res && res.data) {
        const saved = res.data
        setGoalState((prev) => ({
          ...prev,
          status: saved.status,
          challenge_start_date: saved.challenge_start_date ?? prev.challenge_start_date,
          target_date: saved.target_date ?? prev.target_date,
          paused_at: saved.paused_at ?? null,
        }))
      }
      toast.success(isPaused ? t.goals.resumeSuccess : t.goals.pauseSuccess)
    } catch {
      toast.error(t.goals.errorUpdateStatus)
    } finally {
      setBusy(null)
    }
  }

  // Convert a challenge goal back to a regular goal: clears schedule +
  // preset + start anchor (server present-null semantics) while keeping
  // money, target, deadline, and history untouched.
  const handleCancelChallenge = async () => {
    setBusy('cancel')
    try {
      const res = await updateSavingsGoal(goal.id, { challengeConfig: null })
      if (res.error) {
        toast.error(res.error)
        return
      }
      if ("data" in res && res.data) {
        const saved = res.data
        setGoalState((prev) => ({
          ...prev,
          challenge_config: saved.challenge_config ?? null,
          challenge_preset: saved.challenge_preset ?? null,
          challenge_start_date: saved.challenge_start_date ?? null,
          paused_at: saved.paused_at ?? null,
          target_date: saved.target_date ?? prev.target_date,
          target_amount: saved.target_amount ?? prev.target_amount,
          status: saved.status ?? prev.status,
        }))
      } else {
        router.refresh()
      }
      setCancelChallengeOpen(false)
      toast.success(t.goals.challengeCancelSuccess)
    } catch {
      toast.error(t.goals.errorUnexpected)
    } finally {
      setBusy(null)
    }
  }

  const handleDelete = async () => {
    setBusy('delete')
    try {
      const res = await deleteSavingsGoal(goal.id)
      if (res.error) {
        toast.error(res.error)
        return
      }
      toast.success(t.goals.deleteSuccess)
      router.push('/goals')
    } catch {
      toast.error(t.goals.errorDeleteGoal)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <Link
          href="/goals"
          className="h-10 w-10 flex items-center justify-center rounded-xl glass-soft text-foreground-secondary hover:text-foreground transition-colors shrink-0 focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={t.common.back}
          title={t.common.back}
        >
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <div className="flex items-center gap-2 shrink-0">
          <Link
            href={`/goals/${goal.id}/history`}
            className="h-10 w-10 rounded-xl glass-soft text-foreground-secondary hover:text-foreground transition-colors shrink-0 flex items-center justify-center focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t.goals.viewFullHistory}
            title={t.goals.viewFullHistory}
          >
            <History className="w-4 h-4" />
          </Link>
          <Popover open={isActionsOpen} onOpenChange={setIsActionsOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                disabled={busy !== null}
                aria-label={language === 'en' ? 'More actions' : 'Aksi lainnya'}
                className="h-10 w-10 p-0 cursor-pointer rounded-xl flex items-center justify-center shrink-0"
              >
                <MoreVertical className="w-4 h-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" side="bottom" sideOffset={8} className="w-56 p-2">
              <div className="flex flex-col gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => { setIsActionsOpen(false); setEditOpen(true) }}
                  className="w-full h-9 justify-start gap-2 rounded-xl cursor-pointer text-xs"
                >
                  <Edit2 className="w-4 h-4" />
                  {t.common.edit}
                </Button>
                {!isCompleted && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => { setIsActionsOpen(false); void handleTogglePause() }}
                    className="w-full h-9 justify-start gap-2 rounded-xl cursor-pointer text-xs"
                  >
                    {busy === 'pause' ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : isPaused ? (
                      <PlayCircle className="w-4 h-4" />
                    ) : (
                      <PauseCircle className="w-4 h-4" />
                    )}
                    {isPaused ? t.goals.resumeLabel : t.goals.pauseLabel}
                  </Button>
                )}
                <Button
                  variant="danger"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => { setIsActionsOpen(false); setDeleteOpen(true) }}
                  className="w-full h-9 justify-start gap-2 rounded-xl cursor-pointer text-xs"
                >
                  {busy === 'delete' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                  {t.common.delete}
                </Button>
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      {ratesAsOf && showConverted && (
        <FxAsOfNote asOf={ratesAsOf} className="-mt-2 block" />
      )}

      {/* Hero */}
      <div className="p-4 sm:p-5 rounded-2xl glass-soft flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-12 h-12 rounded-xl flex items-center justify-center shrink-0 shadow-xs glass-soft text-foreground-secondary">
              <DynamicIcon name={goal.icon || 'Target'} className="w-6 h-6" />
            </div>
            <div className="flex flex-col gap-1 min-w-0">
              <h1 className="text-base sm:text-lg font-bold tracking-tight text-foreground break-words leading-snug">
                {goal.name}
              </h1>
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className={cn(
                    'px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider shrink-0 flex items-center gap-1',
                    isCompleted
                      ? 'celestial-success-chip border'
                      : isPaused
                        ? 'glass-soft text-foreground-secondary'
                        : 'celestial-primary-chip',
                  )}
                >
                  {isCompleted ? (
                    <><CheckCircle2 className="w-3 h-3" /><span>{t.goals.statusCompleted}</span></>
                  ) : isPaused ? (
                    <><PauseCircle className="w-3 h-3" /><span>{t.goals.statusPaused}</span></>
                  ) : (
                    <><Clock className="w-3 h-3" /><span>{t.goals.statusActive}</span></>
                  )}
                </span>
              </div>
              {goal.category && (
                <span className="text-xs text-foreground-secondary flex items-center gap-1 mt-0.5">
                  <DynamicIcon name={goal.category.icon || 'Tag'} className="w-3.5 h-3.5" />
                  <span>{goal.category.name}</span>
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-col items-end shrink-0">
            <div className="flex items-center gap-1.5">
              {isCompleted && (
                <Mascot mood="trophy" interactive={false} showTip={false} className="w-12 h-12 object-contain shrink-0" />
              )}
              <span className="text-xl sm:text-2xl font-black font-mono tracking-tight text-foreground">
                {progressPct}%
              </span>
            </div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.goals.overallProgress}
            </span>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="flex flex-col gap-1.5">
          {challengeData ? (
            <div className="flex flex-col gap-1.5">
              <div
                aria-label={t.goals.challengeSectionTitle}
                className="flex flex-wrap gap-1"
              >
                {challengeData.states.map((segment) => (
                  <span
                    key={segment.index}
                    title={`${formatCurrency(segment.amount, goal.currency)}${segment.dateIso ? ` ${formatDate(segment.dateIso, 'd MMM yyyy', language)}` : ''}`}
                    className={cn(
                      'rounded-[4px]',
                      challengeData.states.length <= 60
                        ? 'h-3 flex-1'
                        : 'h-2.5 w-2.5',
                      challengeSegmentClass(segment.state)
                    )}
                  />
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[11px] font-semibold text-foreground-secondary">
                <span>
                  {t.goals.challengePeriod
                    .replace('{current}', String(challengeData.index + 1))
                    .replace('{total}', String(challengePeriodsTotal))}
                </span>
                <span className="font-mono font-bold text-foreground">
                  {t.goals.challengeDueThisPeriod} {formatCurrency(challengeData.dueThisPeriod, goal.currency)}
                </span>
              </div>
            </div>
          ) : (
            <div className="h-3 w-full rounded-full celestial-bar-track overflow-hidden p-0.5">
              <div
                className="h-full rounded-full celestial-bar-success transition-all duration-700 ease-out"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          )}
          <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between text-xs font-mono font-bold">
            <div className="flex flex-col min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                {t.goals.totalSaved}
              </span>
              <MoneyWithConversion
                amount={currentAmt}
                currency={goal.currency}
                displayCurrency={displayCurrency}
                rates={rates}
                amountClassName="text-sm sm:text-base font-bold text-success break-words [overflow-wrap:anywhere]"
                approxClassName="text-[10px] font-normal text-foreground-secondary break-words [overflow-wrap:anywhere]"
                className="min-w-0"
              />
            </div>
            <div className="flex flex-col min-w-0 sm:items-end">
              <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                {t.goals.targetAmountLabel}
              </span>
              <MoneyWithConversion
                amount={targetAmt}
                currency={goal.currency}
                displayCurrency={displayCurrency}
                rates={rates}
                amountClassName="text-sm sm:text-base font-bold text-foreground-secondary break-words [overflow-wrap:anywhere]"
                approxClassName="text-[10px] font-normal text-foreground-secondary break-words [overflow-wrap:anywhere]"
                className="min-w-0 sm:items-end"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Target / Schedule info */}
      <div className="flex flex-col gap-2.5">
        <div className="rounded-2xl glass divide-y divide-border/60">
        <div className="px-3 py-3 sm:px-3.5 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.goals.remainingNeededLabel}
          </span>
          <MoneyWithConversion
            amount={remainingAmt}
            currency={goal.currency}
            displayCurrency={displayCurrency}
            rates={rates}
            amountClassName="text-xs sm:text-sm font-bold font-mono text-foreground break-words [overflow-wrap:anywhere]"
            approxClassName="text-[10px] font-mono text-foreground-secondary break-words [overflow-wrap:anywhere]"
            className="min-w-0 sm:items-end"
          />
        </div>

        <div className="px-3 py-3 sm:px-3.5 flex items-center justify-between">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.goals.targetDateDetailLabel}
          </span>
          <div className="flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-foreground-secondary" />
            <span className="text-xs sm:text-sm font-bold font-mono text-foreground">
              {goal.target_date ? formatDate(goal.target_date, 'd MMM yyyy', language) : '-'}
            </span>
          </div>
        </div>

        {!challengeData && (
        <div className="px-3 py-3 sm:px-3.5 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.goals.estMonthlySavingLabel}
          </span>
          <div className="flex flex-col min-w-0 sm:items-end">
            {isCompleted || monthlyNeeded <= 0 ? (
              <span className="text-xs sm:text-sm font-bold font-mono text-success break-words [overflow-wrap:anywhere]">
                {isCompleted ? t.goals.targetReachedLabel : '-'}
              </span>
            ) : (
              <MoneyWithConversion
                amount={monthlyNeeded}
                currency={goal.currency}
                displayCurrency={displayCurrency}
                rates={rates}
                amountClassName="text-xs sm:text-sm font-bold font-mono text-success break-words [overflow-wrap:anywhere]"
                approxClassName="text-[10px] font-mono text-foreground-secondary break-words [overflow-wrap:anywhere]"
                className="min-w-0 sm:items-end"
              />
            )}
          </div>
        </div>

        )}

        {showWeeklyDailyPace && !challengeData && (
          <>
            <div className="px-3 py-3 sm:px-3.5 grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1 min-w-0">
                <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.goals.paceWeeklyLabel}
                </span>
                <MoneyWithConversion
                  amount={weeklyPace}
                  currency={goal.currency}
                  displayCurrency={displayCurrency}
                  rates={rates}
                  amountClassName="text-xs sm:text-sm font-bold font-mono text-success break-words [overflow-wrap:anywhere]"
                  approxClassName="text-[10px] font-mono text-foreground-secondary break-words [overflow-wrap:anywhere]"
                  className="min-w-0"
                />
              </div>
              <div className="flex flex-col gap-1 min-w-0">
                <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.goals.paceDailyLabel}
                </span>
                <MoneyWithConversion
                  amount={dailyPace}
                  currency={goal.currency}
                  displayCurrency={displayCurrency}
                  rates={rates}
                  amountClassName="text-xs sm:text-sm font-bold font-mono text-success break-words [overflow-wrap:anywhere]"
                  approxClassName="text-[10px] font-mono text-foreground-secondary break-words [overflow-wrap:anywhere]"
                  className="min-w-0"
                />
              </div>
            </div>
          </>
        )}
        {!isCompleted && !challengeData && projectedCompletion && (
          <div className="px-3 py-3 sm:px-3.5 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-col min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                {t.goals.projectedCompletionLabel}
              </span>
              <span className="text-[10px] text-foreground-secondary">
                {t.goals.avgPrefixLabel}
                <MoneyValue amount={projectedCompletion.avgMonthly} currency={goal.currency} className="font-mono" />
                /{t.goals.monthShort}
              </span>
            </div>
            <span className="text-xs sm:text-sm font-bold font-mono text-primary">
              {formatDate(projectedCompletion.etaIso, 'MMM yyyy', language)}
            </span>
          </div>
        )}
        </div>

        {!isCompleted && !challengeData && goal.target_date && (
          <div
            className={cn(
              'p-2 rounded-lg text-xs leading-relaxed flex items-center gap-2 glass-soft',
              daysUntil < 0
                ? 'text-destructive'
                : 'text-foreground-secondary',
            )}
          >
            {daysUntil < 0 ? <Clock className="w-3.5 h-3.5 shrink-0" /> : <Target className="w-3.5 h-3.5 shrink-0" />}
            <span>
              {daysUntil < 0
                ? t.goals.overdueTarget.replace('{days}', String(Math.abs(daysUntil)))
                : t.goals.daysRemaining.replace('{days}', String(daysUntil))}
            </span>
          </div>
        )}
      </div>

      {/* Savings challenge schedule */}
      {challengeData && (
        <div className="p-4 sm:p-5 rounded-2xl glass ring-1 ring-primary/30 flex flex-col gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg glass-soft border border-primary/20 text-primary flex items-center justify-center shrink-0">
              <Repeat className="w-4 h-4" />
            </span>
            <div className="flex flex-col min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h3 className="text-sm font-bold text-foreground">{t.goals.challengeSectionTitle}</h3>
                {challengePatternLabel && (
                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-md celestial-primary-chip">
                    {challengePatternLabel}
                  </span>
                )}
              </div>
              <p className="text-xs text-foreground-secondary">
                {t.goals.challengePeriod
                  .replace('{current}', String(challengeData.index + 1))
                  .replace('{total}', String(challengePeriodsTotal))}
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-2.5">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                {t.goals.challengeDueThisPeriod}
              </span>
              <div className="flex flex-col min-w-0 sm:items-end">
                <MoneyWithConversion
                  amount={challengeData.dueThisPeriod}
                  currency={goal.currency}
                  displayCurrency={displayCurrency}
                  rates={rates}
                  amountClassName="text-xs sm:text-sm font-bold font-mono text-success break-words [overflow-wrap:anywhere]"
                  approxClassName="text-[10px] font-mono text-foreground-secondary break-words [overflow-wrap:anywhere]"
                  className="min-w-0 sm:items-end"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                {t.goals.challengeExpectedCumulative}
              </span>
              <div className="flex flex-col min-w-0 sm:items-end">
                <MoneyWithConversion
                  amount={challengeData.expectedCumulative}
                  currency={goal.currency}
                  displayCurrency={displayCurrency}
                  rates={rates}
                  amountClassName="text-xs sm:text-sm font-bold font-mono text-foreground break-words [overflow-wrap:anywhere]"
                  approxClassName="text-[10px] font-mono text-foreground-secondary break-words [overflow-wrap:anywhere]"
                  className="min-w-0 sm:items-end"
                />
              </div>
            </div>
          </div>

          <p
            className={cn(
              'text-xs font-bold break-words [overflow-wrap:anywhere]',
              challengeDiff >= 0 ? 'text-success' : 'text-destructive',
            )}
          >
            {challengeDiff > 0
              ? t.goals.challengeAhead.replace('{amount}', formatCurrency(challengeDiff, goal.currency))
              : challengeDiff < 0
                ? t.goals.challengeBehind.replace('{amount}', formatCurrency(-challengeDiff, goal.currency))
                : `${t.goals.challengeDueThisPeriod} ${formatCurrency(challengeData.dueThisPeriod, goal.currency)}`}
          </p>

          {challengeData.upcoming.length > 0 && (
            <div className="flex flex-col gap-1.5 pt-2 border-t border-border/60">
              <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                {t.goals.challengeUpcomingTitle}
              </span>
              {challengeData.upcoming.map((period) => (
                <div
                  key={period.index}
                  className="flex items-center justify-between gap-2 text-xs"
                >
                  <span className="text-foreground-secondary">
                    {t.goals.challengePeriod
                      .replace('{current}', String(period.index + 1))
                      .replace('{total}', String(challengePeriodsTotal))}
                  </span>
                  {period.dateIso && (
                    <span className="text-foreground-secondary">
                      {formatDate(period.dateIso, 'd MMM yyyy', language)}
                    </span>
                  )}
                  <span className="font-mono font-bold text-foreground">
                    {formatCurrency(period.amount, goal.currency)}
                  </span>
                </div>
              ))}
            </div>
          )}

          <Button
            variant="ghost"
            size="sm"
            disabled={busy !== null}
            onClick={() => setCancelChallengeOpen(true)}
            className="w-full h-9 py-0 cursor-pointer text-xs justify-center rounded-xl text-destructive hover:bg-destructive/12 hover:text-destructive"
          >
            <Ban className="w-3.5 h-3.5" />
            {t.goals.challengeCancelBtn}
          </Button>
        </div>
      )}

      {/* Actions: schedule-aware primary CTA for challenge goals, generic for regular goals */}
      <div className="pt-3 border-t border-border w-full">
        {challengeData && !isCompleted && !isPaused && challengeDepositAmount > 0 ? (
          <Button
            size="sm"
            disabled={busy !== null}
            onClick={() => {
              setDepositInitialAmount(String(challengeDepositAmount))
              setDepositOpen(true)
            }}
            className="w-full min-w-0 h-10 py-0 cursor-pointer text-xs font-bold !glass-soft rounded-xl flex items-center justify-center gap-1.5 shadow-sm"
          >
            <Repeat className="w-4 h-4 shrink-0" />
            <span className="truncate">{challengeDepositLabel}</span>
            <span className="font-mono shrink-0">{formatCurrency(challengeDepositAmount, goal.currency)}</span>
          </Button>
        ) : challengeData ? (
          <Button
            variant="outline"
            size="sm"
            disabled={busy !== null}
            onClick={() => {
              setDepositInitialAmount(undefined)
              setDepositOpen(true)
            }}
            className="w-full min-w-0 h-10 py-0 cursor-pointer text-xs rounded-xl flex items-center justify-center gap-1.5"
          >
            <PiggyBank className="w-4 h-4 shrink-0" />
            <span className="truncate">{t.goals.depositWithdrawBtn}</span>
          </Button>
        ) : (
          <Button
            variant={isPaused ? 'outline' : 'primary'}
            disabled={busy !== null}
            onClick={() => {
              setDepositInitialAmount(undefined)
              setDepositOpen(true)
            }}
            className={cn(
              'w-full min-w-0 h-10 cursor-pointer text-xs font-bold rounded-xl flex items-center justify-center gap-1.5',
              !isPaused && '!glass-soft shadow-sm'
            )}
          >
            <PiggyBank className="w-4 h-4 shrink-0" />
            <span className="truncate">{t.goals.depositWithdrawBtn}</span>
          </Button>
        )}
      </div>

      {/* Recent activity preview (both Regular & Challenge modes) */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-foreground-secondary">
            {t.goals.recentActivityTitle}
            {totalDepositsCount > 0 && (
              <span className="ml-1.5 font-mono text-foreground-secondary/80">({totalDepositsCount})</span>
            )}
          </h2>
          <Link
            href={`/goals/${goal.id}/history`}
            className="inline-flex items-center gap-0.5 text-xs font-semibold text-primary hover:underline"
          >
            <span>{t.goals.viewAllLink}</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {recentDeposits.length === 0 ? (
          <div className="rounded-2xl glass-soft p-4 text-center text-xs text-foreground-secondary">
            {t.goals.emptyRecentActivity}
          </div>
        ) : (
          <div className="rounded-2xl glass divide-y divide-border/60 overflow-hidden">
            {recentDeposits.map((dep) => {
              const depAmount = Number(dep.amount)
              const isWithdrawal = dep.type === 'withdraw' || depAmount < 0
              const absAmount = Math.abs(depAmount)
              const depDate = dep.deposit_date ? dep.deposit_date.slice(0, 10) : ''
              return (
                <div key={dep.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={cn(
                        'w-7 h-7 rounded-lg glass-soft flex items-center justify-center shrink-0',
                        isWithdrawal ? 'text-destructive' : 'text-success',
                      )}
                    >
                      {isWithdrawal ? (
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      ) : (
                        <ArrowDownLeft className="w-3.5 h-3.5" />
                      )}
                    </span>
                    <div className="flex flex-col min-w-0">
                      <span className="text-xs font-semibold text-foreground font-mono">
                        {depDate ? formatDate(depDate, 'd MMM yyyy', language) : '-'}
                      </span>
                      <span className="text-[10px] text-foreground-secondary truncate">
                        {dep.account?.name || (isWithdrawal ? t.goals.withdrawalTypeLabel : t.goals.depositTypeLabel)}
                      </span>
                    </div>
                  </div>
                  <MoneyValue
                    amount={isWithdrawal ? -absAmount : absAmount}
                    currency={goal.currency}
                    showSign={!isWithdrawal}
                    className={cn(
                      'text-xs font-mono font-bold tnum shrink-0',
                      isWithdrawal ? 'text-destructive' : 'text-success',
                    )}
                  />
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* Input modals */}
      <GoalDepositModal
        isOpen={depositOpen}
        onClose={() => setDepositOpen(false)}
        goal={goal}
        accounts={accounts}
        initialAmount={depositInitialAmount}
        onSuccess={(result) => {
          if (result) {
            setGoalState((prev) => ({
              ...prev,
              current_amount: result.newAmount,
              status: result.status,
            }))
          } else {
            router.refresh()
          }
        }}
      />

      <GoalFormModal
        isOpen={editOpen}
        onClose={() => setEditOpen(false)}
        categories={categories}
        editItem={goal}
        onSuccess={(saved) => {
          toast.success(t.goals.saveSuccess)
          if (saved) {
            const category = categories.find((c) => c.id === saved.category_id)
            setGoalState((prev) => ({
              ...prev,
              ...saved,
              category: category
                ? { name: category.name, icon: category.icon ?? null }
                : prev.category,
            }))
          } else {
            router.refresh()
          }
        }}
      />

      <ConfirmDialog
        isOpen={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={async () => {
          setDeleteOpen(false)
          await handleDelete()
        }}
        title={t.common.delete}
        message={t.goals.deleteConfirm}
        isLoading={busy === 'delete'}
        variant="danger"
      />

      <ConfirmDialog
        isOpen={cancelChallengeOpen}
        onClose={() => setCancelChallengeOpen(false)}
        onConfirm={async () => {
          await handleCancelChallenge()
        }}
        title={t.goals.challengeCancelConfirmTitle}
        message={t.goals.challengeCancelConfirmMsg}
        isLoading={busy === 'cancel'}
      />
    </div>
  )
}
