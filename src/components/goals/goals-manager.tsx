'use client'

import React, { useState, useMemo } from 'react'
import Link from 'next/link'
import { Account, Category, SavingsGoal } from '@/types/database'
import { formatCurrency, convertAmountSafe, roundMoney, ForexRatesMap } from '@/lib/utils/currency'
import { DEFAULT_CURRENCY } from '@/lib/constants/currencies'
import { usePreferredCurrency } from '@/lib/storage/preferred-currency'
import { usePrivacyMode, maskCurrency } from '@/lib/storage/privacy-mode'
import { useLanguage } from '@/lib/i18n/language-context'
import { FxAsOfNote, MoneyValue, MoneyWithConversion } from '@/components/ui/money-display'
import { updateSavingsGoal, deleteSavingsGoal, type GoalListItem } from '@/actions/goals'
import { GoalFormModal } from '@/components/goals/goal-form-modal'
import { GoalDepositModal } from '@/components/goals/goal-deposit-modal'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DynamicIcon } from '@/components/ui/dynamic-icon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { EmptyState } from '@/components/ui/empty-state'
import { type MascotMood } from '@/components/ui/mascot'
import { cn } from '@/lib/utils/cn'
import { SegmentedSwitch } from '@/components/ui/segmented-switch'
import { parseISO, differenceInCalendarMonths, format } from 'date-fns'
import { diffDateStrings, instantToDateStringInTimeZone, zonedTodayLocalNoon } from '@/lib/utils/date'
import { useTimeZone, useTodayDateStringInTimeZone } from '@/lib/timezone/timezone-context'
import { id as idLocale, enUS } from 'date-fns/locale'
import { toast } from 'sonner'
import {
  Plus,
  PiggyBank,
  Search,
  Calendar,
  Sparkles,
  Trophy,
  Target,
  TrendingUp,
  Percent,
  Edit2,
  Trash2,
  PauseCircle,
  PlayCircle,
  Repeat,
} from 'lucide-react'
import {
  challengeCurrentIndex,
  challengeNextDue,
  challengePeriodStates,
  isValidChallengeConfig,
  sampleChallengePeriodStates,
  type GoalChallengeConfig,
} from '@/lib/goals/challenge'

interface GoalsManagerProps {
  savingsGoals: GoalListItem[]
  accounts: Account[]
  categories: Category[]
  rates?: ForexRatesMap
  ratesAsOf?: string | null
}

type TabType = 'all' | 'in_progress' | 'completed' | 'paused'

export function GoalsManager({
  savingsGoals: savingsGoalsProp,
  accounts,
  categories,
  rates,
  ratesAsOf,
}: GoalsManagerProps) {
  const { t, language } = useLanguage()
  const timeZone = useTimeZone()
  const todayStr = useTodayDateStringInTimeZone()
  const todayNoon = useMemo(() => zonedTodayLocalNoon(timeZone), [timeZone])
  const displayCurrency = usePreferredCurrency()
  const isPrivate = usePrivacyMode()
  const dateFnsLocale = language === 'id' ? idLocale : enUS

  const [activeTab, setActiveTab] = useState<TabType>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [formModalOpen, setFormModalOpen] = useState(false)
  const [depositModalOpen, setDepositModalOpen] = useState(false)
  const [depositInitialAmount, setDepositInitialAmount] = useState<string | undefined>(undefined)
  const [selectedGoal, setSelectedGoal] = useState<GoalListItem | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)

  // Local list so toggle/delete/save/deposit can patch from action
  // results instead of waiting for a route refresh. Reset on fresh props.
  const [savingsGoalsState, setSavingsGoalsState] = useState(savingsGoalsProp)
  const [prevSavingsGoalsProp, setPrevSavingsGoalsProp] = useState(savingsGoalsProp)
  if (savingsGoalsProp !== prevSavingsGoalsProp) {
    setPrevSavingsGoalsProp(savingsGoalsProp)
    setSavingsGoalsState(savingsGoalsProp)
  }
  const savingsGoals = savingsGoalsState

  const today = todayNoon

  // Calculate Scorecard Aggregates
  const { totalTargetCapital, totalSavedCapital, overallProgressPct, completedGoalsCount, hasMissingGoalRate } = useMemo(() => {
    let targetSum = 0
    let savedSum = 0
    let completedCount = 0

    let hasMissingRate = false

    savingsGoals.forEach((goal) => {
      const goalCurrency = goal.currency || DEFAULT_CURRENCY
      const convertedTarget = convertAmountSafe(
        goal.target_amount,
        goalCurrency,
        displayCurrency,
        rates
      )
      const convertedSaved = convertAmountSafe(
        goal.current_amount,
        goalCurrency,
        displayCurrency,
        rates
      )

      if (convertedTarget === null || convertedSaved === null) {
        hasMissingRate = true
      } else {
        targetSum += convertedTarget
        savedSum += convertedSaved
      }

      if (goal.status === 'completed' || goal.current_amount >= goal.target_amount) {
        completedCount += 1
      }
    })

    const overallPct = targetSum > 0 ? Math.min(100, Math.round((savedSum / targetSum) * 1000) / 10) : 0

    return {
      totalTargetCapital: targetSum,
      totalSavedCapital: savedSum,
      overallProgressPct: overallPct,
      completedGoalsCount: completedCount,
      hasMissingGoalRate: hasMissingRate,
    }
  }, [savingsGoals, displayCurrency, rates])

  // Filtered Goals
  const filteredGoals = useMemo(() => {
    return savingsGoals.filter((goal) => {
      if (activeTab === 'in_progress') {
        if (goal.status !== 'in_progress') return false
      } else if (activeTab === 'completed') {
        if (goal.status !== 'completed' && goal.current_amount < goal.target_amount) return false
      } else if (activeTab === 'paused') {
        if (goal.status !== 'paused') return false
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase()
        const matchesName = goal.name.toLowerCase().includes(q)
        const matchesCat = goal.category?.name.toLowerCase().includes(q) || false
        if (!matchesName && !matchesCat) return false
      }

      return true
    })
  }, [savingsGoals, activeTab, searchQuery])

  // Empty state copy differs per tab (and for search): "nothing completed
  // yet" is progress, not an invitation to create another goal.
  const goalsEmptyState: {
    icon: string
    title: string
    description: string
    action: boolean
    mascot: MascotMood
    mascotSize?: 'sm' | 'md'
  } = searchQuery.trim()
    ? {
        icon: 'Search',
        title: t.goals.emptySearchTitle,
        description: t.goals.emptySearchDesc,
        action: false,
        mascot: 'search',
      }
    : activeTab === 'in_progress'
      ? {
          icon: 'Target',
          title: t.goals.emptyInProgressTitle,
          description: t.goals.emptyInProgressDesc,
          action: true,
          mascot: 'idle',
        }
      : activeTab === 'completed'
        ? {
            icon: 'CheckCircle2',
            title: t.goals.emptyCompletedTitle,
            description: t.goals.emptyCompletedDesc,
            action: false,
            mascot: 'idle',
            mascotSize: 'sm',
          }
        : activeTab === 'paused'
          ? {
              icon: 'PauseCircle',
              title: t.goals.emptyPausedTitle,
              description: t.goals.emptyPausedDesc,
              action: false,
              mascot: 'proud',
            }
          : {
              icon: 'Target',
              title: t.goals.emptyTitle,
              description: t.goals.emptyDesc,
              action: true,
              mascot: 'happy',
            }

  // Handle Toggle Pause/Resume
  const handleToggleStatus = async (goal: GoalListItem) => {
    const isPaused = goal.status === 'paused'
    const newStatus = isPaused ? 'in_progress' : 'paused'
    try {
      const res = await updateSavingsGoal(goal.id, { status: newStatus })
      if (res.error) {
        toast.error(res.error)
      } else {
        if ("data" in res && res.data) {
          const saved = res.data
          setSavingsGoalsState((current) =>
            current.map((g) =>
              g.id === goal.id
                ? {
                    ...g,
                    status: saved.status,
                    challenge_start_date: saved.challenge_start_date ?? g.challenge_start_date,
                    target_date: saved.target_date ?? g.target_date,
                    paused_at: saved.paused_at ?? null,
                  }
                : g,
            ),
          )
        }
        toast.success(
          isPaused ? t.goals.resumeSuccess : t.goals.pauseSuccess
        )
      }
    } catch {
      toast.error(t.goals.errorUpdateStatus)
    }
  }

  // Handle Delete Goal
  const handleConfirmDelete = async () => {
    if (!deletingId) return
    setIsDeleting(true)
    try {
      const res = await deleteSavingsGoal(deletingId)
      if (res.error) {
        toast.error(res.error)
      } else {
        setSavingsGoalsState((current) => current.filter((g) => g.id !== deletingId))
        toast.success(t.goals.deleteSuccess)
      }
    } catch {
      toast.error(t.goals.errorDeleteGoal)
    } finally {
      setIsDeleting(false)
      setDeletingId(null)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
            {t.nav.goals}
          </h1>
          <p className="text-sm text-foreground-secondary mt-1">
            {t.goals.subtitle}
          </p>
          {ratesAsOf && (
            <FxAsOfNote asOf={ratesAsOf} className="mt-1 block" />
          )}
        </div>

        <Button
          onClick={() => {
            setSelectedGoal(null)
            setFormModalOpen(true)
          }}
          size="sm"
          aria-label={t.goals.addBtn}
          title={t.goals.addBtn}
          className="h-11 gap-1.5 rounded-full px-4 text-sm font-bold !glass-soft shrink-0 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span className="hidden sm:inline">{t.goals.addBtn}</span>
        </Button>
      </div>

      {/* Scorecard (4 Metric Cards) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        {/* Card 1: Total Target */}
        <div className="p-3 sm:p-3.5 rounded-xl glass flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between gap-1 min-h-5.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary leading-tight">
              {t.goals.totalTarget}
            </span>
            <Target className="w-3.5 h-3.5 text-foreground shrink-0" />
          </div>
          <div className="min-w-0">
            <MoneyValue
              compact
              amount={totalTargetCapital}
              currency={displayCurrency}
              className="text-sm sm:text-base font-bold text-foreground tracking-tight block"
            />
            <span className="text-[10px] text-foreground-secondary mt-0.5 block truncate">
              {savingsGoals.length} {t.goals.milestonesLabel}
            </span>
          </div>
        </div>

        {/* Card 2: Total Saved */}
        <div className="p-3 sm:p-3.5 rounded-xl glass flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between gap-1 min-h-5.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary leading-tight">
              {t.goals.totalSaved}
            </span>
            <PiggyBank className="w-3.5 h-3.5 text-success shrink-0" />
          </div>
          <div className="min-w-0">
            <MoneyValue
              compact
              amount={totalSavedCapital}
              currency={displayCurrency}
              className="text-sm sm:text-base font-bold text-success tracking-tight block"
            />
            <span className="text-[10px] text-foreground-secondary mt-0.5 block truncate">
              {t.goals.allocatedFundsLabel}
            </span>
          </div>
        </div>

        {/* Card 3: Overall Progress */}
        <div className="p-3 sm:p-3.5 rounded-xl glass flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between gap-1 min-h-5.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary leading-tight">
              {t.goals.overallProgress}
            </span>
            <Percent className="w-3.5 h-3.5 text-success shrink-0" />
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-bold font-mono text-foreground tracking-tight tnum">
              {overallProgressPct}%
            </h3>
            <div className="w-full celestial-bar-track h-1.5 rounded-full overflow-hidden mt-1">
              <div
                className="celestial-bar-success h-full rounded-full transition-all duration-500"
                style={{ width: `${overallProgressPct}%` }}
              />
            </div>
          </div>
        </div>

        {/* Card 4: Goals Achieved */}
        <div className="p-3 sm:p-3.5 rounded-xl glass flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between gap-1 min-h-5.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary leading-tight">
              {t.goals.completedCount}
            </span>
            <Trophy className="w-3.5 h-3.5 text-success shrink-0" />
          </div>
          <div>
            <div className="flex items-baseline gap-1">
              <span className="text-sm sm:text-base font-bold font-mono tracking-tight text-foreground">
                {completedGoalsCount}
              </span>
              <span className="text-[11px] font-medium text-foreground-secondary">
                / {savingsGoals.length}
              </span>
            </div>
            <span className="text-[10px] font-bold text-success mt-0.5 flex items-center gap-1">
              <Sparkles className="w-2.5 h-2.5" />
              {completedGoalsCount > 0
                ? t.goals.goalsReachedLabel
                : t.goals.inJourneyLabel}
            </span>
          </div>
        </div>
      </div>
      {hasMissingGoalRate && (
        <p className="text-[11px] text-foreground-secondary">
          {language === 'en'
            ? 'Some rates unavailable — totals may be partial.'
            : 'Sebagian kurs tidak tersedia — total mungkin parsial.'}
        </p>
      )}

      {/* Filter Tabs without Truncation & Search */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        {/* Segmented Tabs: 2x2 grid on mobile; single row of 4 from sm up. */}
        <SegmentedSwitch
          ariaLabel={t.common.filter}
          layout="grid"
          gridColumnsClassName="grid-cols-2 sm:grid-cols-4"
          paddingPx={4}
          gapPx={4}
          containerClassName="glass-soft rounded-xl w-full sm:w-auto sm:min-w-0 sm:flex-1"
          buttonClassName="px-2 sm:px-3 py-1.5 min-h-10 text-xs min-w-0 leading-tight sm:whitespace-nowrap sm:overflow-hidden"
          options={[
            {
              value: 'all',
              label: t.goals.tabAll,
              ariaLabel: t.goals.tabAll,
              title: t.goals.tabAll,
            },
            {
              value: 'in_progress',
              label: t.goals.tabInProgress,
              ariaLabel: t.goals.tabInProgress,
              title: t.goals.tabInProgress,
              activeClassName: 'text-success',
            },
            {
              value: 'completed',
              label: t.goals.tabCompleted,
              ariaLabel: t.goals.tabCompleted,
              title: t.goals.tabCompleted,
              activeClassName: 'text-success',
            },
            {
              value: 'paused',
              label: t.goals.tabPaused,
              ariaLabel: t.goals.tabPaused,
              title: t.goals.tabPaused,
              activeClassName: 'text-foreground',
            },
          ]}
          value={activeTab}
          onChange={(value) => setActiveTab(value as TabType)}
        />

        {/* Search Bar */}
        <div className="relative w-full sm:w-56 lg:w-64 shrink-0">
          <Search className="z-10 absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-foreground-secondary pointer-events-none" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t.common.search}
            className="pl-9 h-9 text-xs"
          />
        </div>
      </div>

      {/* Goals Cards Grid */}
      {filteredGoals.length === 0 ? (
        <EmptyState
          icon={goalsEmptyState.icon}
          title={goalsEmptyState.title}
          description={goalsEmptyState.description}
          mascot={goalsEmptyState.mascot}
          mascotSize={goalsEmptyState.mascotSize}
          actionLabel={
            goalsEmptyState.action ? t.goals.addBtn : undefined
          }
          onAction={
            goalsEmptyState.action
              ? () => {
                  setSelectedGoal(null)
                  setFormModalOpen(true)
                }
              : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredGoals.map((goal) => {
            const targetAmt = Number(goal.target_amount)
            const currentAmt = Number(goal.current_amount)
            const progressPct = targetAmt > 0 ? Math.min(100, Math.round((currentAmt / targetAmt) * 1000) / 10) : 0
            const isCompleted = goal.status === 'completed' || currentAmt >= targetAmt

            // Date calculations
            let daysUntil = 0
            let monthsUntil = 1
            try {
              const targetDate = parseISO(goal.target_date)
              daysUntil = diffDateStrings(todayStr, goal.target_date.slice(0, 10))
              monthsUntil = Math.max(1, differenceInCalendarMonths(targetDate, today))
            } catch {
              // ignore
            }

            // Monthly pace calculator
            const remainingAmt = Math.max(0, targetAmt - currentAmt)
            const monthlyPace = remainingAmt / monthsUntil

            // Savings-challenge goals get their own card treatment (segmented
            // per-period tracker + schedule status instead of smooth pace bar).
            const challengeConfig: GoalChallengeConfig | null = goal.challenge_config ?? null
            const isChallengeGoal = isValidChallengeConfig(challengeConfig)
            const challengeAnchorIso =
              goal.challenge_start_date ?? instantToDateStringInTimeZone(goal.created_at, timeZone)
            // While paused the schedule is evaluated as of the pause moment;
            // resume shifts the anchor forward so it stays frozen.
            const challengeEffectiveNow =
              goal.status === 'paused' && goal.paused_at
                ? (() => {
                    const [py, pm, pd] = instantToDateStringInTimeZone(goal.paused_at, timeZone).split('-').map(Number)
                    return new Date(py, pm - 1, pd, 12, 0, 0, 0)
                  })()
                : todayNoon
            const challengeStates =
              isChallengeGoal && challengeConfig
                ? challengePeriodStates(challengeConfig, challengeAnchorIso, currentAmt, challengeEffectiveNow)
                : []
            const challengeSegments = sampleChallengePeriodStates(challengeStates, 52)
            const challengeIndex =
              isChallengeGoal && challengeConfig
                ? challengeCurrentIndex(challengeConfig, challengeAnchorIso, challengeEffectiveNow)
                : 0
            const challengeNext =
              isChallengeGoal && challengeConfig
                ? challengeNextDue(challengeConfig, challengeAnchorIso, currentAmt, challengeEffectiveNow)
                : null
            const challengeDiff = isChallengeGoal
              ? currentAmt - (challengeStates[challengeIndex]?.cumulative ?? currentAmt)
              : 0
            // Behind schedule: prefill the full shortfall through the current
            // period. On/ahead: prefill what the next uncovered period needs.
            const challengeDepositAmount = challengeNext
              ? roundMoney(
                  challengeDiff < 0 ? -challengeDiff : challengeNext.remaining,
                  goal.currency
                )
              : 0
            const challengeSegmentClass = (state: string) =>
              state === 'completed'
                ? 'celestial-bar-success'
                : state === 'current'
                  ? 'celestial-bar-primary'
                  : state === 'overdue'
                    ? 'celestial-bar-destructive opacity-70'
                    : 'celestial-bar-track'

            return (
              <div
                key={goal.id}
                className={cn(
                  'p-4 sm:p-5 rounded-2xl flex flex-col justify-between gap-4 transition-all',
                  goal.status === 'paused'
                    ? 'glass-soft'
                    : isCompleted
                      ? 'glass ring-1 ring-success/30'
                      : isChallengeGoal
                        ? 'glass ring-1 ring-primary/30 hover:ring-primary/40'
                        : 'glass hover:ring-1 hover:ring-border-strong'
                )}
              >
                {/* Card Click Area (Top & Middle) */}
                <Link
                  href={`/goals/${goal.id}`}
                  className="cursor-pointer flex flex-col gap-4"
                >
                  {/* Card Top: Icon, Name, Category & Badges */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 glass-soft border border-transparent text-foreground-secondary">
                        <DynamicIcon name={goal.icon || 'Target'} className="w-5 h-5" />
                      </div>

                      <div className="flex flex-col min-w-0">
                        <div className="flex items-start gap-1.5">
                          <span
                            title={goal.name}
                            className="text-sm font-bold text-foreground min-w-0 line-clamp-2 break-words"
                          >
                            {goal.name}
                          </span>
                          {isCompleted && (
                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-md celestial-success-chip border flex items-center gap-0.5 shrink-0">
                              <Trophy className="w-2.5 h-2.5" />
                              {t.goals.statusCompleted}
                            </span>
                          )}
                          {goal.status === 'paused' && (
                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-md glass-soft text-foreground-secondary shrink-0">
                              {t.goals.statusPaused}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-foreground-secondary">
                          {goal.category && (
                            <span className="truncate">{goal.category.name}</span>
                          )}
                          <span className="flex items-center gap-1.5 shrink-0">
                            <Calendar className="w-3 h-3 text-foreground-secondary" />
                            <span>{format(parseISO(goal.target_date), 'dd MMM yyyy', { locale: dateFnsLocale })}</span>
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Countdown Badge */}
                    {!isCompleted && goal.status !== 'paused' && !isChallengeGoal && (
                      <span
                        className={cn(
                          'text-[10px] font-bold font-mono px-2 py-0.5 rounded-md shrink-0 border',
                          daysUntil < 0
                            ? 'celestial-destructive-chip'
                            : 'glass-soft text-foreground'
                        )}
                      >
                        {daysUntil < 0
                          ? t.goals.overdueTarget.replace('{days}', String(Math.abs(daysUntil)))
                          : t.goals.daysRemaining.replace('{days}', String(daysUntil))}
                      </span>
                    )}
                  </div>

                  {/* Card Middle: Progress Bar & Amounts */}
                  <div className="flex flex-col gap-2.5">
                    {/* Amount Balance Numbers */}
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between">
                      <div className="flex flex-col min-w-0">
                        <span className="text-[10px] uppercase font-bold tracking-wider text-foreground-secondary truncate">
                          {t.goals.totalSaved}
                        </span>
                        <MoneyWithConversion
                          amount={currentAmt}
                          currency={goal.currency}
                          displayCurrency={displayCurrency}
                          rates={rates}
                          amountClassName="text-base sm:text-lg font-bold font-mono text-success tnum break-words [overflow-wrap:anywhere]"
                          approxClassName="text-[10px] font-mono text-foreground-secondary tnum break-words [overflow-wrap:anywhere]"
                          className="min-w-0"
                        />
                      </div>

                      <div className="flex flex-col min-w-0 sm:items-end">
                        <span className="text-[10px] uppercase font-bold tracking-wider text-foreground-secondary truncate">
                          {t.goals.targetAmountLabel}
                        </span>
                        <MoneyWithConversion
                          amount={targetAmt}
                          currency={goal.currency}
                          displayCurrency={displayCurrency}
                          rates={rates}
                          amountClassName="text-xs sm:text-sm font-bold font-mono text-foreground-secondary tnum break-words [overflow-wrap:anywhere]"
                          approxClassName="text-[10px] font-mono text-foreground-secondary tnum break-words [overflow-wrap:anywhere]"
                          className="min-w-0 sm:items-end"
                        />
                      </div>
                    </div>

                    {/* Progress Track: segmented per-period tracker for challenge
                        goals, smooth bar for regular goals */}
                    {isChallengeGoal ? (
                      <div className="flex flex-col gap-1.5">
                        <div className="flex gap-[3px]" aria-hidden="true">
                          {challengeSegments.map((segment) => (
                            <span
                              key={segment.index}
                              title={formatCurrency(segment.amount, goal.currency)}
                              className={cn(
                                'h-2.5 flex-1 rounded-[3px]',
                                challengeSegmentClass(segment.state)
                              )}
                            />
                          ))}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[11px]">
                          <span className="font-semibold text-foreground-secondary">
                            {t.goals.challengePeriod
                              .replace('{current}', String(challengeIndex + 1))
                              .replace('{total}', String(challengeStates.length))}
                          </span>
                          <span className="font-mono font-bold text-foreground">
                            {progressPct}%
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2.5">
                        <div className="h-2.5 w-full rounded-full celestial-bar-track overflow-hidden p-0.5">
                          <div
                            className="h-full rounded-full celestial-bar-success transition-all duration-500 ease-out"
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                        <span className="text-xs font-mono font-bold text-foreground shrink-0">
                          {progressPct}%
                        </span>
                      </div>
                    )}

                    {/* Smart Pace Recommendation Banner */}
                    <div
                      className={cn(
                        'p-2 rounded-lg text-xs leading-relaxed flex items-center gap-2 glass-soft',
                        isCompleted
                          ? 'text-success font-bold'
                          : isChallengeGoal && challengeDiff < 0
                            ? 'text-destructive font-bold'
                            : 'text-foreground-secondary'
                      )}
                    >
                      {isCompleted ? (
                        <>
                          <Sparkles className="w-3.5 h-3.5 text-success shrink-0" />
                          <span>{t.goals.goalReached}</span>
                        </>
                      ) : isChallengeGoal ? (
                        <>
                          <Repeat className="w-3.5 h-3.5 text-primary shrink-0" />
                          <span className="min-w-0 font-semibold">
                            {challengeDiff < 0
                              ? t.goals.challengeBehind.replace('{amount}', formatCurrency(-challengeDiff, goal.currency))
                              : challengeDiff > 0
                                ? t.goals.challengeAhead.replace('{amount}', formatCurrency(challengeDiff, goal.currency))
                                : t.goals.challengeOnTrackLabel}
                          </span>
                        </>
                      ) : (
                        <>
                          <TrendingUp className="w-3.5 h-3.5 text-success shrink-0" />
                          {(() => {
                            const formattedAmount = formatCurrency(monthlyPace, goal.currency)
                            const msg = t.goals.monthlyNeeded
                              .replace('{amount}', '\0')
                              .replace('{months}', String(monthsUntil))
                            const [before, after = ''] = msg.split('\0')
                            return (
                              <span className="min-w-0">
                                {before}
                                <MoneyValue amount={monthlyPace} currency={goal.currency} className="font-semibold break-words [overflow-wrap:anywhere]" />
                                {after}
                                {(() => {
                                  if (goal.currency === displayCurrency || !rates) return null
                                  const convertedMonthlyPace = convertAmountSafe(monthlyPace, goal.currency, displayCurrency, rates)
                                  if (convertedMonthlyPace === null) return null
                                  return (
                                    <span className="block break-words [overflow-wrap:anywhere]">
                                      ≈ <MoneyValue amount={convertedMonthlyPace} currency={displayCurrency} className="text-inherit" />
                                    </span>
                                  )
                                })()}
                              </span>
                            )
                          })()}
                        </>
                      )}
                    </div>
                  </div>
                </Link>

                {/* Card Bottom Actions */}
                <div className="pt-2 border-t border-border flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {/* Toggle Status (Pause/Resume) */}
                    {!isCompleted && (
                      <button
                        type="button"
                        onClick={() => handleToggleStatus(goal)}
                        aria-label={goal.status === 'paused' ? t.goals.resumeLabel : t.goals.pauseLabel}
                        aria-pressed={goal.status === 'paused'}
                        className="h-10 w-10 flex items-center justify-center rounded-lg text-foreground-secondary hover:text-foreground hover:glass-soft transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-ring"
                        title={goal.status === 'paused' ? t.goals.resumeLabel : t.goals.pauseLabel}
                      >
                        {goal.status === 'paused' ? (
                          <PlayCircle className="w-4 h-4 text-success" />
                        ) : (
                          <PauseCircle className="w-4 h-4" />
                        )}
                      </button>
                    )}

                    {/* Edit Button */}
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedGoal(goal)
                        setFormModalOpen(true)
                      }}
                      aria-label={t.common.edit}
                      className="h-10 w-10 flex items-center justify-center rounded-lg text-foreground-secondary hover:text-foreground hover:glass-soft transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-ring"
                      title={t.common.edit}
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>

                    {/* Delete Button */}
                    <button
                      type="button"
                      onClick={() => setDeletingId(goal.id)}
                      aria-label={t.common.delete}
                      className="h-10 w-10 flex items-center justify-center rounded-lg text-foreground-secondary hover:text-destructive hover:bg-destructive/12 transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-ring"
                      title={t.common.delete}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Deposit CTA: schedule-aware for challenge goals, generic otherwise */}
                  {isChallengeGoal && !isCompleted && goal.status !== 'paused' && challengeDepositAmount > 0 ? (
                    <Button
                      size="sm"
                      onClick={() => {
                        setSelectedGoal(goal)
                        setDepositInitialAmount(String(challengeDepositAmount))
                        setDepositModalOpen(true)
                      }}
                      className="text-xs font-bold gap-1.5 cursor-pointer h-8 px-2.5 !glass-soft shrink-0"
                      aria-label={`${challengeNext?.isCurrent ? t.goals.challengeDepositThisPeriod : t.goals.challengeDepositNextPeriod} ${formatCurrency(challengeDepositAmount, goal.currency)}`}
                      title={`${challengeNext?.isCurrent ? t.goals.challengeDepositThisPeriod : t.goals.challengeDepositNextPeriod} ${formatCurrency(challengeDepositAmount, goal.currency)}`}
                    >
                      <Repeat className="w-3.5 h-3.5 shrink-0" />
                      <span className="font-mono">{formatCurrency(challengeDepositAmount, goal.currency)}</span>
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      onClick={() => {
                        setSelectedGoal(goal)
                        setDepositInitialAmount(undefined)
                        setDepositModalOpen(true)
                      }}
                      className="text-xs font-bold gap-1.5 cursor-pointer h-8 px-3 !glass-soft"
                    >
                      <PiggyBank className="w-3.5 h-3.5" />
                      <span>{t.goals.depositWithdrawBtn}</span>
                    </Button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Goal Form Modal */}
      <GoalFormModal
        isOpen={formModalOpen}
        onClose={() => {
          setFormModalOpen(false)
          setSelectedGoal(null)
        }}
        categories={categories}
        editItem={selectedGoal}
        onSuccess={(saved?: SavingsGoal | null) => {
          toast.success(t.goals.saveSuccess)
          if (saved) {
            const category = categories.find((c) => c.id === saved.category_id)
            setSavingsGoalsState((current) => {
              const item: GoalListItem = {
                ...saved,
                category: category
                  ? { name: category.name, icon: category.icon ?? null }
                  : current.find((g) => g.id === saved.id)?.category ?? null,
              }
              const exists = current.some((g) => g.id === saved.id)
              const next = exists
                ? current.map((g) => (g.id === saved.id ? item : g))
                : [...current, item]
              return next.sort((a, b) => b.created_at.localeCompare(a.created_at))
            })
          }
        }}
      />

      {/* Deposit / Withdraw Modal */}
      <GoalDepositModal
        isOpen={depositModalOpen}
        onClose={() => {
          setDepositModalOpen(false)
          setDepositInitialAmount(undefined)
          setSelectedGoal(null)
        }}
        goal={selectedGoal}
        accounts={accounts}
        initialAmount={depositInitialAmount}
        onSuccess={(result) => {
          if (result && selectedGoal) {
            const goalId = selectedGoal.id
            setSavingsGoalsState((current) =>
              current.map((g) =>
                g.id === goalId
                  ? { ...g, current_amount: result.newAmount, status: result.status }
                  : g,
              ),
            )
          }
        }}
      />

      {/* Delete Confirmation Dialog */}
      <ConfirmDialog
        isOpen={Boolean(deletingId)}
        onClose={() => setDeletingId(null)}
        onConfirm={handleConfirmDelete}
        title={t.common.delete}
        message={t.goals.deleteConfirm}
        isLoading={isDeleting}
        variant="danger"
      />
    </div>
  )
}
