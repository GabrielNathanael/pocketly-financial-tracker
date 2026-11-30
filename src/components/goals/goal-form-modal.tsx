'use client'

import React, { useState, useEffect } from 'react'
import {
  useDraftState,
  clearFormDraft,
  clearDraftOnClose,
  hasFormDraft,
} from '@/lib/storage/form-draft'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DatePicker } from '@/components/ui/date-picker'
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select'
import { DynamicIcon } from '@/components/ui/dynamic-icon'
import { AVAILABLE_ICONS } from '@/lib/constants/default-categories'
import { Category, CurrencyCode, GoalStatus, EnrichedSavingsGoal } from '@/types/database'
import { createSavingsGoal, updateSavingsGoal } from '@/actions/goals'
import { useLanguage } from '@/lib/i18n/language-context'
import { cn } from '@/lib/utils/cn'
import { format, addMonths } from 'date-fns'
import { AlertCircle, AlignLeft } from 'lucide-react'

interface GoalFormModalProps {
  isOpen: boolean
  onClose: () => void
  categories?: Category[]
  editItem?: EnrichedSavingsGoal | null
  onSuccess?: () => void
}

const CURRENCY_LIST = [
  { code: 'IDR', name: 'Rupiah Indonesia' },
  { code: 'USD', name: 'US Dollar' },
  { code: 'SGD', name: 'Singapore Dollar' },
]

const GOAL_COLORS = [
  '#0D9488',
  '#0F172A',
  '#3B82F6',
  '#8B5CF6',
  '#E11D48',
  '#F59E0B',
  '#10B981',
  '#EC4899',
]

export function GoalFormModal({
  isOpen,
  onClose,
  editItem,
  onSuccess,
}: GoalFormModalProps) {
  const { t } = useLanguage()
  const handleClose = clearDraftOnClose('goal', onClose)

  const [name, setName] = useDraftState('goal', 'name', '')
  const [targetAmount, setTargetAmount] = useDraftState('goal', 'targetAmount', '')
  const [initialSaved, setInitialSaved] = useDraftState('goal', 'initialSaved', '')
  const [currency, setCurrency] = useDraftState<CurrencyCode>('goal', 'currency', 'IDR')
  const [targetDate, setTargetDate] = useDraftState('goal', 'targetDate', format(addMonths(new Date(), 6), 'yyyy-MM-dd'))
  const [icon, setIcon] = useDraftState('goal', 'icon', 'Target')
  const [color, setColor] = useDraftState('goal', 'color', '#0D9488')
  const [status, setStatus] = useDraftState<GoalStatus>('goal', 'status', 'in_progress')
  const [notes, setNotes] = useDraftState('goal', 'notes', '')
  const [showMemo, setShowMemo] = useDraftState('goal', 'showMemo', false)

  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  useEffect(() => {
    queueMicrotask(() => {
      if (editItem) {
        if (!hasFormDraft('goal', 'name')) setName(editItem.name)
        if (!hasFormDraft('goal', 'targetAmount')) setTargetAmount(String(editItem.target_amount))
        if (!hasFormDraft('goal', 'initialSaved')) setInitialSaved(String(editItem.current_amount))
        if (!hasFormDraft('goal', 'currency')) setCurrency(editItem.currency)
        if (!hasFormDraft('goal', 'targetDate')) setTargetDate(editItem.target_date.split('T')[0])
        if (!hasFormDraft('goal', 'icon')) setIcon(editItem.icon || 'Target')
        if (!hasFormDraft('goal', 'color')) setColor(editItem.color || '#0D9488')
        if (!hasFormDraft('goal', 'status')) setStatus(editItem.status)
        if (!hasFormDraft('goal', 'notes')) setNotes(editItem.notes || '')
        if (!hasFormDraft('goal', 'showMemo')) setShowMemo(!!editItem.notes)
      } else {
        if (!hasFormDraft('goal', 'name')) setName('')
        if (!hasFormDraft('goal', 'targetAmount')) setTargetAmount('')
        if (!hasFormDraft('goal', 'initialSaved')) setInitialSaved('')
        if (!hasFormDraft('goal', 'currency')) setCurrency('IDR')
        if (!hasFormDraft('goal', 'targetDate')) setTargetDate(format(addMonths(new Date(), 6), 'yyyy-MM-dd'))
        if (!hasFormDraft('goal', 'icon')) setIcon('Target')
        if (!hasFormDraft('goal', 'color')) setColor('#0D9488')
        if (!hasFormDraft('goal', 'status')) setStatus('in_progress')
        if (!hasFormDraft('goal', 'notes')) setNotes('')
        if (!hasFormDraft('goal', 'showMemo')) setShowMemo(false)
      }
      setErrorMsg(null)
    })
  }, [editItem, isOpen, setName, setTargetAmount, setInitialSaved, setCurrency, setTargetDate, setIcon, setColor, setStatus, setNotes, setShowMemo])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg(null)

    const numTarget = parseFloat(targetAmount)
    const numInitial = initialSaved ? parseFloat(initialSaved) : 0

    if (!name.trim()) {
      setErrorMsg(t.goals.errorNameRequired)
      return
    }
    if (isNaN(numTarget) || numTarget <= 0) {
      setErrorMsg(t.goals.errorTargetAmount)
      return
    }

    setLoading(true)
    try {
      if (editItem) {
        const res = await updateSavingsGoal(editItem.id, {
          name: name.trim(),
          targetAmount: numTarget,
          currency,
          targetDate,
          icon,
          color,
          status,
          notes: showMemo && notes.trim() ? notes.trim() : null,
        })
        if (res.error) {
          setErrorMsg(res.error)
          return
        }
      } else {
        const res = await createSavingsGoal({
          name: name.trim(),
          targetAmount: numTarget,
          initialSaved: numInitial,
          currency,
          targetDate,
          icon,
          color,
          status,
          notes: showMemo && notes.trim() ? notes.trim() : null,
        })
        if (res.error) {
          setErrorMsg(res.error)
          return
        }
      }

      clearFormDraft('goal')
      onSuccess?.()
      onClose()
    } catch {
      setErrorMsg(t.goals.errorUnexpected)
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={editItem ? t.goals.modalEditTitle : t.goals.modalAddTitle}
      maxWidth="md"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        {/* Error Alert Banner */}
        {errorMsg && (
          <div className="p-3 rounded-lg bg-destructive-muted border border-destructive/20 flex items-center gap-2 text-xs text-destructive">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Goal Name Input with Memo Trigger */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-foreground">
            {t.goals.nameLabel} <span className="text-destructive">*</span>
          </label>
          <div className="flex items-center gap-2">
            <Input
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
              className={cn(
                'h-9 px-3 rounded-lg border transition-colors cursor-pointer shrink-0 flex items-center justify-center gap-1.5 text-xs font-medium',
                showMemo
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-canvas dark:bg-surface-subtle text-foreground-secondary hover:text-foreground border-border'
              )}
            >
              <AlignLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Memo</span>
            </button>
          </div>
        </div>

        {/* Expandable Memo Drawer */}
        {showMemo && (
          <div className="p-3 rounded-xl bg-canvas dark:bg-surface-subtle border border-border animate-in fade-in duration-150">
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={t.goals.memoPlaceholder}
              className="w-full p-2 rounded-lg bg-surface border border-border text-xs text-foreground placeholder:text-foreground-muted focus:outline-none"
            />
          </div>
        )}

        {/* Target Amount */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-foreground">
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

        {/* Currency Selector */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-foreground">
            {t.common.currency}
          </label>
          <Select value={currency} onValueChange={(val) => setCurrency(val as CurrencyCode)}>
            <SelectTrigger className="w-full text-xs font-bold">
              <SelectValue>{currency}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {CURRENCY_LIST.map((c) => (
                <SelectItem key={c.code} value={c.code}>
                  {c.code} - {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Initial Saved Amount (Only for new goals) */}
        {!editItem && (
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-foreground">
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
          </div>
        )}

        {/* Target Date */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-foreground">
            {t.goals.targetDateLabel} <span className="text-destructive">*</span>
          </label>
          <DatePicker
            value={targetDate}
            onChange={setTargetDate}
            placeholder={t.goals.targetDateLabel}
          />
        </div>

        {/* Icon Picker Grid & Color Theme (Matching Category Form Style) */}
        <div className="flex flex-col gap-2 p-3 rounded-xl bg-canvas dark:bg-surface-subtle border border-border">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.categories.iconLabel} & {t.goals.colorThemeLabel}
          </span>

          {/* Icon Picker Grid matching Category Form */}
          <div className="grid grid-cols-6 sm:grid-cols-8 gap-2 max-h-36 overflow-y-auto p-0.5">
            {AVAILABLE_ICONS.map((ic) => (
              <button
                key={ic}
                type="button"
                onClick={() => setIcon(ic)}
                className={cn(
                  'p-2 rounded-lg border flex items-center justify-center transition-colors cursor-pointer',
                  icon === ic
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-surface text-foreground hover:bg-surface-subtle dark:hover:bg-surface-muted'
                )}
              >
                <DynamicIcon name={ic} className="w-4 h-4" />
              </button>
            ))}
          </div>

          {/* Color palette */}
          <div className="flex items-center gap-2 pt-2 border-t border-border">
            {GOAL_COLORS.map((col) => (
              <button
                key={col}
                type="button"
                onClick={() => setColor(col)}
                style={{ backgroundColor: col }}
                className={cn(
                  'w-5 h-5 rounded-full transition-all cursor-pointer shrink-0',
                  color === col ? 'ring-2 ring-offset-2 ring-ring scale-110' : 'opacity-80 hover:opacity-100'
                )}
              />
            ))}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="pt-3 border-t border-border flex items-center justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleClose}
            className="text-xs cursor-pointer"
          >
            {t.common.cancel}
          </Button>
          <Button
            type="submit"
            size="sm"
            disabled={loading}
            className="text-xs font-bold bg-primary text-primary-foreground cursor-pointer"
          >
            {loading ? t.common.loading : t.common.save}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
