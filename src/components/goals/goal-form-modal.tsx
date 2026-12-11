'use client'

import React, { useState, useEffect, useRef, useMemo } from 'react'
import {
  useDraftState,
  clearFormDraft,
  hasFormDraft,
} from '@/lib/storage/form-draft'
import { BottomSheet } from '@/components/ui/bottom-sheet'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DatePicker } from '@/components/ui/date-picker'
import { SearchableSelect } from '@/components/ui/searchable-select'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { DynamicIcon } from '@/components/ui/dynamic-icon'
import { SegmentedSwitch } from '@/components/ui/segmented-switch'
import { AVAILABLE_ICONS, AVAILABLE_ICON_GROUPS } from '@/lib/constants/default-categories'
import { Category, GoalStatus, SavingsGoal } from '@/types/database'
import { DEFAULT_CURRENCY, getCurrencyOptions } from '@/lib/constants/currencies'
import { createSavingsGoal, updateSavingsGoal, type GoalListItem } from '@/actions/goals'
import { useLanguage } from '@/lib/i18n/language-context'
import { cn } from '@/lib/utils/cn'
import { formatCurrency, roundMoney } from '@/lib/utils/currency'
import {
  challengePeriodAmount,
  challengePresetConfig,
  challengeTotal,
  type ChallengePresetId,
  type GoalChallengeConfig,
} from '@/lib/goals/challenge'
import { format, addMonths, addWeeks, addDays, parseISO, differenceInCalendarMonths } from 'date-fns'
import { zonedTodayLocalNoon } from '@/lib/utils/date'
import { useTimeZone, useTodayDateStringInTimeZone } from '@/lib/timezone/timezone-context'
import { AlertCircle, AlignLeft, Search } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

/** Create-mode goal kind: a free-form goal, or a goal driven by a savings-challenge schedule. */
type GoalMode = 'regular' | 'challenge'

type ChallengeFrequency = GoalChallengeConfig['frequency']

// Recently picked goal icons, surfaced first in the icon picker popover.
const RECENT_ICONS_STORAGE_KEY = 'pocketly_recent_goal_icons'
const RECENT_ICONS_LIMIT = 12

function loadRecentGoalIcons(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_ICONS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (entry): entry is string =>
        typeof entry === 'string' && AVAILABLE_ICONS.includes(entry),
    )
  } catch {
    return []
  }
}

/** "ShoppingCart" -> "shopping cart", so search matches spaced keywords too. */
function iconSearchTokens(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
}

interface GoalFormModalProps {
  isOpen: boolean
  onClose: () => void
  categories?: Category[]
  editItem?: GoalListItem | null
  /** Saved goal row (create/update) so callers can patch local state. */
  onSuccess?: (saved?: SavingsGoal | null) => void
}

export function GoalFormModal({
  isOpen,
  onClose,
  editItem,
  onSuccess,
}: GoalFormModalProps) {
  const { t, language } = useLanguage()
  const timeZone = useTimeZone()
  const todayStr = useTodayDateStringInTimeZone()
  const todayNoon = useMemo(() => zonedTodayLocalNoon(timeZone), [timeZone])
  // Drafts are scoped per item so an edit/create draft never leaks into a
  // different record (mirrors TransactionForm's transaction-edit:<id> key).
  const formKey = `goal:${editItem?.id ?? 'new'}`

  const [name, setName] = useDraftState(formKey, 'name', '')
  const [targetAmount, setTargetAmount] = useDraftState(formKey, 'targetAmount', '')
  const [initialSaved, setInitialSaved] = useDraftState(formKey, 'initialSaved', '')
  const [currency, setCurrency] = useDraftState<string>(formKey, 'currency', DEFAULT_CURRENCY)
  const currencyOptions = getCurrencyOptions([currency, editItem?.currency])
  const [targetDate, setTargetDate] = useDraftState(formKey, 'targetDate', format(addMonths(todayNoon, 6), 'yyyy-MM-dd'))
  const [icon, setIcon] = useDraftState(formKey, 'icon', 'Target')
  const [status, setStatus] = useDraftState<GoalStatus>(formKey, 'status', 'in_progress')
  const [notes, setNotes] = useDraftState(formKey, 'notes', '')
  const [showMemo, setShowMemo] = useDraftState(formKey, 'showMemo', false)

  const [loading, setLoading] = useState(false)
  const [iconPickerOpen, setIconPickerOpen] = useState(false)
  const [iconSearch, setIconSearch] = useState('')
  const [recentIcons, setRecentIcons] = useState<string[]>([])

  useEffect(() => {
    queueMicrotask(() => setRecentIcons(loadRecentGoalIcons()))
  }, [])
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [confirmCurrencyChange, setConfirmCurrencyChange] = useState(false)

  // Transient create-mode goal-kind/challenge state and the planning-only
  // pace assumption. Plain useState (not draft-persisted); reset in the
  // init effect below whenever a new goal/item is opened. The actual
  // schedule is (re)applied when challenge mode or a preset is picked, so
  // currency-aware preset values always reflect the current currency.
  const [goalMode, setGoalMode] = useState<GoalMode>('regular')
  const [activePreset, setActivePreset] = useState<ChallengePresetId>('weekly52Up')
  const [challengeFrequency, setChallengeFrequency] = useState<ChallengeFrequency>(
    challengePresetConfig('weekly52Up', DEFAULT_CURRENCY).frequency
  )
  const [challengeStartAmount, setChallengeStartAmount] = useState(
    String(challengePresetConfig('weekly52Up', DEFAULT_CURRENCY).startAmount)
  )
  const [challengeStepAmount, setChallengeStepAmount] = useState(
    String(challengePresetConfig('weekly52Up', DEFAULT_CURRENCY).stepAmount)
  )
  const [challengePeriods, setChallengePeriods] = useState(
    String(challengePresetConfig('weekly52Up', DEFAULT_CURRENCY).periods)
  )
  const [annualReturnPct, setAnnualReturnPct] = useState('')

  const initKeyRef = useRef<string>('')

  useEffect(() => {
    const initKey = `${isOpen ? '1' : '0'}:${editItem?.id ?? 'new'}`
    const isNewInit = initKeyRef.current !== initKey
    initKeyRef.current = initKey
    // Only seed defaults when the open/item target actually changed.
    // Re-runs from new editItem object identities (e.g. router.refresh())
    // must not reset in-progress edits to fresh.
    if (!isNewInit) return
    queueMicrotask(() => {
      if (editItem) {
        if (!hasFormDraft(formKey, 'name')) setName(editItem.name)
        if (!hasFormDraft(formKey, 'targetAmount')) setTargetAmount(String(editItem.target_amount))
        if (!hasFormDraft(formKey, 'initialSaved')) setInitialSaved(String(editItem.current_amount))
        if (!hasFormDraft(formKey, 'currency')) setCurrency(editItem.currency || DEFAULT_CURRENCY)
        if (!hasFormDraft(formKey, 'targetDate')) setTargetDate(editItem.target_date.split('T')[0])
        if (!hasFormDraft(formKey, 'icon')) setIcon(editItem.icon || 'Target')
        if (!hasFormDraft(formKey, 'status')) setStatus(editItem.status)
        if (!hasFormDraft(formKey, 'notes')) setNotes(editItem.notes || '')
        if (!hasFormDraft(formKey, 'showMemo')) setShowMemo(!!editItem.notes)
      } else {
        if (!hasFormDraft(formKey, 'name')) setName('')
        if (!hasFormDraft(formKey, 'targetAmount')) setTargetAmount('')
        if (!hasFormDraft(formKey, 'initialSaved')) setInitialSaved('')
        if (!hasFormDraft(formKey, 'currency')) setCurrency(DEFAULT_CURRENCY)
        if (!hasFormDraft(formKey, 'targetDate')) setTargetDate(format(addMonths(todayNoon, 6), 'yyyy-MM-dd'))
        if (!hasFormDraft(formKey, 'icon')) setIcon('Target')
        if (!hasFormDraft(formKey, 'status')) setStatus('in_progress')
        if (!hasFormDraft(formKey, 'notes')) setNotes('')
        if (!hasFormDraft(formKey, 'showMemo')) setShowMemo(false)
      }
      setErrorMsg(null)
      setConfirmCurrencyChange(false)
      setIconSearch('')
      setIconPickerOpen(false)
      setGoalMode('regular')
      setActivePreset('weekly52Up')
      const defaultPreset = challengePresetConfig('weekly52Up', DEFAULT_CURRENCY)
      setChallengeFrequency(defaultPreset.frequency)
      setChallengeStartAmount(String(defaultPreset.startAmount))
      setChallengeStepAmount(String(defaultPreset.stepAmount))
      setChallengePeriods(String(defaultPreset.periods))
      setAnnualReturnPct('')
    })
  }, [formKey, editItem, isOpen, setName, setTargetAmount, setInitialSaved, setCurrency, setTargetDate, setIcon, setStatus, setNotes, setShowMemo, setGoalMode, setActivePreset, setIconSearch, setIconPickerOpen, setChallengeFrequency, setChallengeStartAmount, setChallengeStepAmount, setChallengePeriods, setAnnualReturnPct, todayNoon])

  const originalCurrency = editItem?.currency || DEFAULT_CURRENCY
  const isCurrencyChange = !!editItem && currency !== originalCurrency

  const isChallengeActive = !editItem && goalMode === 'challenge'
  // Editing an existing challenge goal: target/deadline stay derived from the
  // stored schedule, so those fields are hidden instead of free-editable.
  const isChallengeEdit = !!editItem?.challenge_config

  // Fill target amount/date from a challenge schedule. While challenge mode
  // is active the target fields are locked to these derived values; editing
  // the pattern (preset or custom fields) re-applies them.
  const applyChallengeSchedule = (config: GoalChallengeConfig, currencyCode: string = currency) => {
    const total = challengeTotal(config)
    if (!Number.isFinite(total)) return
    const endDate =
      config.frequency === 'weekly'
        ? addWeeks(todayNoon, config.periods)
        : addDays(todayNoon, config.periods)
    setTargetAmount(String(roundMoney(total, currencyCode)))
    setTargetDate(format(endDate, 'yyyy-MM-dd'))
  }

  const setChallengeConfigState = (config: GoalChallengeConfig) => {
    setChallengeFrequency(config.frequency)
    setChallengeStartAmount(String(config.startAmount))
    setChallengeStepAmount(String(config.stepAmount))
    setChallengePeriods(String(config.periods))
  }

  // Apply a named preset for the given currency: presets are denominated in
  // that currency (IDR steps are far larger than USD/SGD steps), so picking
  // a preset or changing currency in preset mode re-derives the schedule.
  const applyPresetConfig = (preset: ChallengePresetId, currencyCode: string) => {
    const config = challengePresetConfig(preset, currencyCode)
    setChallengeConfigState(config)
    applyChallengeSchedule(config, currencyCode)
  }

  const updateChallengeSchedule = (
    patch: Partial<{
      frequency: ChallengeFrequency
      startAmount: string
      stepAmount: string
      periods: string
    }>
  ) => {
    const nextFrequency = patch.frequency ?? challengeFrequency
    const nextStartAmount = patch.startAmount ?? challengeStartAmount
    const nextStepAmount = patch.stepAmount ?? challengeStepAmount
    const nextPeriods = patch.periods ?? challengePeriods
    if (patch.frequency !== undefined) setChallengeFrequency(patch.frequency)
    if (patch.startAmount !== undefined) setChallengeStartAmount(patch.startAmount)
    if (patch.stepAmount !== undefined) setChallengeStepAmount(patch.stepAmount)
    if (patch.periods !== undefined) setChallengePeriods(patch.periods)

    const startAmount = parseFloat(nextStartAmount)
    const stepAmount = parseFloat(nextStepAmount)
    const periods = parseInt(nextPeriods, 10)
    if (
      !Number.isFinite(startAmount) ||
      !Number.isFinite(stepAmount) ||
      !Number.isInteger(periods) ||
      periods < 1
    ) {
      return
    }
    applyChallengeSchedule({ frequency: nextFrequency, startAmount, stepAmount, periods })
  }

  const handleSelectMode = (mode: GoalMode) => {
    setGoalMode(mode)
    if (mode !== 'challenge') return
    // Entering challenge mode derives target/date from the active pattern.
    // The goal's purpose (name/icon) stays user-defined.
    applyPresetConfig(activePreset, currency)
  }

  const handleSelectPreset = (preset: ChallengePresetId) => {
    setActivePreset(preset)
    applyPresetConfig(preset, currency)
  }

  const handleCurrencyChange = (v: string) => {
    setCurrency(v)
    if (v === originalCurrency) setConfirmCurrencyChange(false)
    // Named presets are denominated in the selected currency, so re-derive
    // the schedule. Custom amounts are user-entered numbers and stay as-is.
    if (isChallengeActive && activePreset !== 'custom') {
      applyPresetConfig(activePreset, v)
    }
  }

  const updateFlatChallengeAmount = (value: string) => {
    setChallengeStartAmount(value)
    const startAmount = parseFloat(value)
    if (!Number.isFinite(startAmount) || startAmount <= 0) return
    applyChallengeSchedule({ frequency: 'weekly', startAmount, stepAmount: 0, periods: 52 })
  }

  const handlePickIcon = (picked: string) => {
    setIcon(picked)
    const nextRecents = [
      picked,
      ...recentIcons.filter((entry) => entry !== picked),
    ].slice(0, RECENT_ICONS_LIMIT)
    setRecentIcons(nextRecents)
    try {
      window.localStorage.setItem(RECENT_ICONS_STORAGE_KEY, JSON.stringify(nextRecents))
    } catch {
      // Storage unavailable: recents just stay in-memory for this session.
    }
    setIconPickerOpen(false)
  }

  // Search matches the icon name (camelCase-split) and its group label in
  // both languages, mirroring the category form's icon picker.
  const filteredIconGroups = useMemo(() => {
    const q = iconSearch.trim().toLowerCase()
    if (!q) return AVAILABLE_ICON_GROUPS
    return AVAILABLE_ICON_GROUPS.map((group) => ({
      ...group,
      icons: group.icons.filter(
        (entry) =>
          iconSearchTokens(entry).includes(q) ||
          entry.toLowerCase().includes(q) ||
          group.label.en.toLowerCase().includes(q) ||
          group.label.id.toLowerCase().includes(q),
      ),
    })).filter((group) => group.icons.length > 0)
  }, [iconSearch])

  const renderIconChoice = (entry: string) => (
    <button
      key={entry}
      type="button"
      aria-label={entry}
      aria-pressed={icon === entry}
      onClick={() => handlePickIcon(entry)}
      className={cn(
        'p-2.5 rounded-lg border flex items-center justify-center transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-ring',
        icon === entry
          ? 'gloss-strong border-primary/30'
          : 'glass-soft text-foreground hover:text-foreground'
      )}
    >
      <DynamicIcon name={entry} className="w-5 h-5" />
    </button>
  )

  const challengePresets: { id: ChallengePresetId; label: string; desc: string }[] = [
    { id: 'weekly52Up', label: t.goals.challengePreset52UpLabel, desc: t.goals.challengePreset52UpDesc },
    { id: 'weekly52Down', label: t.goals.challengePreset52DownLabel, desc: t.goals.challengePreset52DownDesc },
    { id: 'daily365', label: t.goals.challengePresetDaily365Label, desc: t.goals.challengePresetDaily365Desc },
    { id: 'weeklyFlat', label: t.goals.challengePresetFlatLabel, desc: t.goals.challengePresetFlatDesc },
    { id: 'custom', label: t.goals.challengePresetCustomLabel, desc: t.goals.challengePresetCustomDesc },
  ]
  const activePresetDesc = challengePresets.find((preset) => preset.id === activePreset)?.desc

  // Pattern preview (first / last / total) from the current schedule state.
  const challengePreviewConfig: GoalChallengeConfig = {
    frequency: challengeFrequency,
    startAmount: parseFloat(challengeStartAmount),
    stepAmount: parseFloat(challengeStepAmount),
    periods: parseInt(challengePeriods, 10),
  }
  const isChallengePreviewValid =
    Number.isFinite(challengePreviewConfig.startAmount) &&
    Number.isFinite(challengePreviewConfig.stepAmount) &&
    Number.isInteger(challengePreviewConfig.periods) &&
    challengePreviewConfig.periods >= 1
  const challengePreviewFirst = isChallengePreviewValid
    ? challengePeriodAmount(challengePreviewConfig, 0)
    : null
  const challengePreviewLast = isChallengePreviewValid
    ? challengePeriodAmount(challengePreviewConfig, challengePreviewConfig.periods - 1)
    : null
  const challengePreviewTotal = isChallengePreviewValid
    ? challengeTotal(challengePreviewConfig)
    : null
  const challengeEndDateLabel =
    targetDate && Number.isFinite(parseISO(targetDate).getTime())
      ? format(parseISO(targetDate), language === 'en' ? 'MMM d, yyyy' : 'd MMM yyyy')
      : '—'


  // Pace preview (create + edit). In edit mode `initialSaved` is seeded from
  // the goal's current amount even though its field is hidden.
  const paceTargetAmount = parseFloat(targetAmount)
  const paceInitialSaved = initialSaved ? parseFloat(initialSaved) : 0
  const paceTargetDate = targetDate ? parseISO(targetDate) : null
  const isPaceDateValid =
    !!paceTargetDate && Number.isFinite(paceTargetDate.getTime())
  const showPacePreview =
    isPaceDateValid && Number.isFinite(paceTargetAmount) && paceTargetAmount > 0

  let paceMonthly = 0
  let paceWeekly = 0
  let paceDaily = 0
  if (showPacePreview && paceTargetDate) {
    const monthsLeft = Math.max(1, differenceInCalendarMonths(paceTargetDate, todayNoon))
    const initial = Number.isFinite(paceInitialSaved) ? paceInitialSaved : 0
    const parsedReturn = parseFloat(annualReturnPct)
    const r = (Number.isFinite(parsedReturn) ? parsedReturn : 0) / 100 / 12
    const growth = Math.pow(1 + r, monthsLeft)
    const gap = Math.max(0, paceTargetAmount - initial * growth)
    const monthly = r > 0 ? (gap * r) / (growth - 1) : gap / monthsLeft
    paceMonthly = roundMoney(monthly, currency)
    paceWeekly = roundMoney((monthly * 12) / 52, currency)
    paceDaily = roundMoney((monthly * 12) / 365, currency)
  }

  // Current schedule from the pattern/custom inputs, or null when invalid.
  // Linear amounts are monotonic, so checking both endpoints covers every period.
  const buildChallengeConfig = (): GoalChallengeConfig | null => {
    const candidate: GoalChallengeConfig = {
      frequency: challengeFrequency,
      startAmount: parseFloat(challengeStartAmount),
      stepAmount: parseFloat(challengeStepAmount),
      periods: parseInt(challengePeriods, 10),
    }
    if (
      !Number.isFinite(candidate.startAmount) ||
      !Number.isFinite(candidate.stepAmount) ||
      !Number.isInteger(candidate.periods) ||
      candidate.periods < 1
    ) {
      return null
    }
    const lastAmount = challengePeriodAmount(candidate, candidate.periods - 1)
    if (!(candidate.startAmount > 0) || !(lastAmount > 0)) return null
    return candidate
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg(null)

    const numTarget = parseFloat(targetAmount)
    const numInitial = initialSaved ? parseFloat(initialSaved) : 0

    if (!name.trim()) {
      setErrorMsg(t.goals.errorNameRequired)
      return
    }

    let challengeConfig: GoalChallengeConfig | null = null
    if (isChallengeActive) {
      const candidate = buildChallengeConfig()
      if (!candidate) {
        setErrorMsg(t.goals.challengeErrorInvalid)
        return
      }
      challengeConfig = candidate
    }

    if (isNaN(numTarget) || numTarget <= 0) {
      setErrorMsg(t.goals.errorTargetAmount)
      return
    }
    if (isCurrencyChange && !confirmCurrencyChange) {
      setErrorMsg(
        language === 'en'
          ? 'Please confirm that you understand changing currency will NOT convert amounts.'
          : 'Harap konfirmasi bahwa Anda memahami perubahan mata uang TIDAK akan mengonversi nominal.'
      )
      return
    }

    setLoading(true)
    try {
      let savedGoal: SavingsGoal | null = null
      if (editItem) {
        const res = await updateSavingsGoal(editItem.id, {
          name: name.trim(),
          targetAmount: numTarget,
          currency,
          targetDate,
          icon,
          status,
          notes: showMemo && notes.trim() ? notes.trim() : null,
          confirmCurrencyChange: isCurrencyChange ? confirmCurrencyChange : undefined,
        })
        if (res.error) {
          setErrorMsg(res.error)
          return
        }
        if ("data" in res && res.data) savedGoal = res.data as SavingsGoal
      } else {
        const res = await createSavingsGoal({
          name: name.trim(),
          targetAmount: numTarget,
          initialSaved: numInitial,
          currency,
          targetDate,
          icon,
          status,
          notes: showMemo && notes.trim() ? notes.trim() : null,
          ...(challengeConfig
            ? {
                challengeConfig,
                challengePreset: activePreset,
                challengeStartDate: todayStr,
              }
            : {}),
        })
        if (res.error) {
          setErrorMsg(res.error)
          return
        }
        if ("data" in res && res.data) savedGoal = res.data as SavingsGoal
      }

      clearFormDraft(formKey)
      if (!editItem) {
        window.dispatchEvent(
          new CustomEvent("pocky:react", { detail: { mood: "happy" } }),
        )
      }
      onSuccess?.(savedGoal)
      onClose()
    } catch {
      setErrorMsg(t.goals.errorUnexpected)
    } finally {
      setLoading(false)
    }
  }

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title={editItem ? t.goals.modalEditTitle : t.goals.modalAddTitle}
      className="max-w-md"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        {/* Error Alert Banner */}
        {errorMsg && (
          <div role="alert" className="p-3 rounded-lg bg-destructive-muted border border-destructive/20 flex items-center gap-2 text-xs text-destructive">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Goal Mode switcher (create only): free-form goal vs scheduled savings challenge */}
        {!editItem && (
          <SegmentedSwitch
            ariaLabel={t.goals.goalModeLabel}
            layout="grid"
            paddingPx={2}
            gapPx={0}
            value={goalMode}
            onChange={(v) => handleSelectMode(v as GoalMode)}
            containerClassName="glass rounded-lg w-full"
            buttonClassName="rounded-md text-xs py-1.5"
            indicatorClassName="gloss-strong rounded-md shadow-2xs"
            options={[
              { value: 'regular', label: t.goals.goalModeRegularLabel, ariaLabel: t.goals.goalModeRegularLabel },
              { value: 'challenge', label: t.goals.goalModeChallengeLabel, ariaLabel: t.goals.goalModeChallengeLabel },
            ]}
          />
        )}

        {/* Goal Name Input with Memo Trigger */}
        <div className="flex flex-col gap-1.5">
          <label htmlFor="goal-name" className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.goals.nameLabel} <span className="text-destructive">*</span>
          </label>
          <div className="flex items-center gap-2">
            <Popover
              open={iconPickerOpen}
              onOpenChange={(open) => {
                setIconPickerOpen(open)
                if (!open) setIconSearch('')
              }}
            >
              <PopoverTrigger asChild>
                <button
                  type="button"
                  title={t.categories.iconLabel}
                  aria-label={t.categories.iconLabel}
                  className="h-9 w-9 shrink-0 rounded-lg border glass-soft flex items-center justify-center cursor-pointer text-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <DynamicIcon name={icon} className="w-5 h-5" />
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-[min(20rem,calc(100vw-2rem))] p-3 overflow-hidden">
                <div className="flex flex-col gap-2.5">
                  <Input
                    type="text"
                    placeholder={t.categories.searchIcons}
                    value={iconSearch}
                    onChange={(e) => setIconSearch(e.target.value)}
                    leftIcon={<Search className="w-3.5 h-3.5" />}
                    className="text-xs"
                  />
                  <div className="flex flex-col gap-3 max-h-[46vh] overflow-y-auto pr-0.5">
                    {!iconSearch.trim() && recentIcons.length > 0 && (
                      <div className="flex flex-col gap-1.5">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary px-0.5">
                          {t.goals.recentIconsLabel}
                        </span>
                        <div className="grid grid-cols-6 gap-1.5">
                          {recentIcons.map((entry) => renderIconChoice(entry))}
                        </div>
                      </div>
                    )}
                    {filteredIconGroups.length === 0 ? (
                      <div className="py-4 text-center text-xs text-foreground-secondary">
                        {t.categories.noIconsMatch}
                      </div>
                    ) : (
                      filteredIconGroups.map((group) => (
                        <div key={group.id} className="flex flex-col gap-1.5">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary px-0.5">
                            {language === 'en' ? group.label.en : group.label.id}
                          </span>
                          <div className="grid grid-cols-6 gap-1.5">
                            {group.icons.map((entry) => renderIconChoice(entry))}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </PopoverContent>
            </Popover>
            <Input
              id="goal-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t.goals.namePlaceholder}
              required
              className="text-xs flex-1"
            />
            <button
              type="button"
              onClick={() => setShowMemo(!showMemo)}
              title={t.goals.memoNoteLabel}
              aria-label={t.goals.memoNoteLabel}
              aria-expanded={showMemo}
              className={cn(
                'h-9 px-3 rounded-lg border transition-colors cursor-pointer shrink-0 flex items-center justify-center gap-1.5 text-xs font-medium',
                showMemo
                  ? 'gloss-strong border border-primary/20'
                  : 'glass-soft text-foreground-secondary hover:text-foreground'
              )}
            >
              <AlignLeft className="w-3.5 h-3.5" />
              <span>Memo</span>
            </button>
          </div>
        </div>

        {/* Expandable Memo Drawer */}
        {showMemo && (
          <div className="p-3 rounded-2xl glass-soft animate-in fade-in duration-150">
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={t.goals.memoPlaceholder}
              className="glass-soft w-full p-2 rounded-lg text-xs text-foreground placeholder:text-foreground-secondary focus:outline-none"
            />
          </div>
        )}

        {/* Currency Selector (picked before the amounts that use it) */}
        <div className="flex flex-col gap-1.5">
          <label className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.common.currency}
          </label>
          <SearchableSelect
            value={currency}
            onValueChange={handleCurrencyChange}
            options={currencyOptions.map((c) => ({ value: c.code, label: c.label }))}
            placeholder={t.common.currency}
            searchPlaceholder={t.common.currency}
            triggerClassName="w-full text-xs font-bold h-9"
          />
          {isCurrencyChange && (
            <div className="rounded-lg border border-warning/30 bg-warning-muted p-3 flex flex-col gap-2">
              <p className="text-[11px] text-foreground">
                {language === 'en'
                  ? 'Changing currency will NOT convert amounts. The numeric value stays the same. Confirm you understand.'
                  : 'Mengubah mata uang TIDAK akan mengonversi nominal. Nilai angka tetap sama. Konfirmasi bahwa Anda memahami.'}
              </p>
              <label className="flex items-start gap-2 text-[11px] text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmCurrencyChange}
                  onChange={(e) => setConfirmCurrencyChange(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--token-primary)]"
                />
                <span>
                  {language === 'en'
                    ? 'I understand this currency change does not convert amounts.'
                    : 'Saya paham perubahan mata uang ini tidak mengonversi nominal.'}
                </span>
              </label>
            </div>
          )}
        </div>

        {/* Savings Challenge pattern picker (create only, challenge mode active) */}
        {isChallengeActive && (
          <div className="flex flex-col gap-3 p-3 sm:p-4 rounded-2xl glass-soft">
            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                {t.goals.challengePresetLabel}
              </label>
              <Select
                value={activePreset}
                onValueChange={(v) => handleSelectPreset(v as ChallengePresetId)}
              >
                <SelectTrigger className="w-full text-xs font-bold h-9">
                  <SelectValue placeholder={t.goals.challengePresetLabel} />
                </SelectTrigger>
                <SelectContent>
                  {challengePresets.map((preset) => (
                    <SelectItem key={preset.id} value={preset.id}>
                      {preset.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {activePresetDesc && (
                <span className="text-[11px] leading-snug text-foreground-secondary">
                  {activePresetDesc}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="flex flex-col gap-0.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.goals.challengePreviewFirstLabel}
                </span>
                <span className="text-xs font-mono font-bold text-foreground">
                  {challengePreviewFirst !== null ? formatCurrency(challengePreviewFirst, currency) : '—'}
                </span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.goals.challengePreviewLastLabel}
                </span>
                <span className="text-xs font-mono font-bold text-foreground">
                  {challengePreviewLast !== null ? formatCurrency(challengePreviewLast, currency) : '—'}
                </span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.goals.challengePreviewTotalLabel}
                </span>
                <span className="text-xs font-mono font-bold text-foreground">
                  {challengePreviewTotal !== null ? formatCurrency(challengePreviewTotal, currency) : '—'}
                </span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.goals.challengePreviewEndLabel}
                </span>
                <span className="text-xs font-mono font-bold text-foreground">
                  {challengeEndDateLabel}
                </span>
              </div>
            </div>
            {activePreset === 'weeklyFlat' && (
              <div className="flex flex-col gap-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.goals.challengeFlatAmountLabel}
                </label>
                <Input
                  type="number"
                  step="any"
                  value={challengeStartAmount}
                  onChange={(e) => updateFlatChallengeAmount(e.target.value)}
                  currency={currency}
                  placeholder="0"
                  className="text-xs font-mono"
                />
              </div>
            )}
            {activePreset === 'custom' && (
              <>
                <div className="flex flex-col gap-1.5">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                    {t.goals.challengeFrequencyLabel}
                  </label>
                  <Select
                    value={challengeFrequency}
                    onValueChange={(v) =>
                      updateChallengeSchedule({ frequency: v as ChallengeFrequency })
                    }
                  >
                    <SelectTrigger className="w-full text-xs font-bold h-9">
                      <SelectValue placeholder={t.goals.challengeFrequencyLabel} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="weekly">
                        {t.goals.challengeFrequencyWeekly}
                      </SelectItem>
                      <SelectItem value="daily">
                        {t.goals.challengeFrequencyDaily}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col gap-2">
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                      {t.goals.challengeStartAmountLabel}
                    </label>
                    <Input
                      type="number"
                      step="any"
                      value={challengeStartAmount}
                      onChange={(e) => updateChallengeSchedule({ startAmount: e.target.value })}
                      currency={currency}
                      placeholder="0"
                      className="text-xs font-mono"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                      {t.goals.challengeStepAmountLabel}
                    </label>
                    <Input
                      type="number"
                      step="any"
                      value={challengeStepAmount}
                      onChange={(e) => updateChallengeSchedule({ stepAmount: e.target.value })}
                      currency={currency}
                      placeholder="0"
                      className="text-xs font-mono"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                      {t.goals.challengePeriodsLabel}
                    </label>
                    <Input
                      type="number"
                      step="1"
                      min="1"
                      numberMode="decimal"
                      numberDecimalScale={0}
                      value={challengePeriods}
                      onChange={(e) => updateChallengeSchedule({ periods: e.target.value })}
                      placeholder="52"
                      className="text-xs font-mono"
                    />
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* Target Amount (regular goals only; challenge goals derive it from the schedule) */}
        {!isChallengeActive && !isChallengeEdit && (
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.goals.targetAmountLabel} <span className="text-destructive">*</span>
            </label>
            <Input
              type="number"
              step="any"
              value={targetAmount}
              onChange={(e) => setTargetAmount(e.target.value)}
              currency={currency}
              placeholder="0"
              required
              className="text-xs font-mono font-bold"
            />
          </div>
        )}

        {/* Initial Saved Amount (Only for new goals) */}
        {!editItem && (
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.goals.initialSavedLabel}
            </label>
            <Input
              type="number"
              step="any"
              value={initialSaved}
              onChange={(e) => setInitialSaved(e.target.value)}
              currency={currency}
              placeholder="0"
              className="text-xs font-mono"
            />
            <p className="text-[10px] text-foreground-secondary">{t.goals.initialSavedHint}</p>
          </div>
        )}

        {/* Target Date (regular goals only; challenge goals derive it from the schedule) */}
        {!isChallengeActive && !isChallengeEdit && (
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.goals.targetDateLabel} <span className="text-destructive">*</span>
            </label>
            <DatePicker
              value={targetDate}
              onChange={setTargetDate}
              placeholder={t.goals.targetDateLabel}
            />
          </div>
        )}

        {/* Pace Preview (create + edit; annual return is planning-only, not persisted).
            Hidden in challenge mode, where the pattern itself dictates the pace. */}
        {showPacePreview && !isChallengeActive && !isChallengeEdit && (
          <div className="flex flex-col gap-3 p-3 sm:p-4 rounded-2xl glass-soft">
            <span className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.goals.pacePreviewTitle}
            </span>
            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
                {t.goals.paceAnnualReturnLabel}
              </label>
              <Input
                type="number"
                step="any"
                min="0"
                numberMode="decimal"
                value={annualReturnPct}
                onChange={(e) => setAnnualReturnPct(e.target.value)}
                placeholder="0"
                className="text-xs font-mono"
              />
              <span className="text-[11px] text-foreground-secondary">
                {t.goals.pacePlanningOnlyNote}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="flex flex-col gap-0.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.goals.paceMonthlyLabel}
                </span>
                <span className="text-xs font-mono font-bold text-foreground">
                  {formatCurrency(paceMonthly, currency)}
                </span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.goals.paceWeeklyLabel}
                </span>
                <span className="text-xs font-mono font-bold text-foreground">
                  {formatCurrency(paceWeekly, currency)}
                </span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.goals.paceDailyLabel}
                </span>
                <span className="text-xs font-mono font-bold text-foreground">
                  {formatCurrency(paceDaily, currency)}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="pt-3 border-t border-border flex items-center justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onClose}
            className="text-xs cursor-pointer"
          >
            {t.common.cancel}
          </Button>
          <Button
            type="submit"
            size="sm"
            disabled={loading}
            isLoading={loading}
            className="h-9 text-xs font-bold cursor-pointer"
          >
            {t.common.save}
          </Button>
        </div>
      </form>
    </BottomSheet>
  )
}
