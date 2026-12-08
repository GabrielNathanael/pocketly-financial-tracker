'use client'

import React, { useState, useEffect, useRef } from 'react'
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
import { DynamicIcon } from '@/components/ui/dynamic-icon'
import { AVAILABLE_ICONS } from '@/lib/constants/default-categories'
import { Category, GoalStatus, SavingsGoal } from '@/types/database'
import { DEFAULT_CURRENCY, getCurrencyOptions } from '@/lib/constants/currencies'
import { createSavingsGoal, updateSavingsGoal, type GoalListItem } from '@/actions/goals'
import { useLanguage } from '@/lib/i18n/language-context'
import { cn } from '@/lib/utils/cn'
import { format, addMonths } from 'date-fns'
import { AlertCircle, AlignLeft } from 'lucide-react'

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
  // Drafts are scoped per item so an edit/create draft never leaks into a
  // different record (mirrors TransactionForm's transaction-edit:<id> key).
  const formKey = `goal:${editItem?.id ?? 'new'}`

  const [name, setName] = useDraftState(formKey, 'name', '')
  const [targetAmount, setTargetAmount] = useDraftState(formKey, 'targetAmount', '')
  const [initialSaved, setInitialSaved] = useDraftState(formKey, 'initialSaved', '')
  const [currency, setCurrency] = useDraftState<string>(formKey, 'currency', DEFAULT_CURRENCY)
  const currencyOptions = getCurrencyOptions([currency, editItem?.currency])
  const [targetDate, setTargetDate] = useDraftState(formKey, 'targetDate', format(addMonths(new Date(), 6), 'yyyy-MM-dd'))
  const [icon, setIcon] = useDraftState(formKey, 'icon', 'Target')
  const [status, setStatus] = useDraftState<GoalStatus>(formKey, 'status', 'in_progress')
  const [notes, setNotes] = useDraftState(formKey, 'notes', '')
  const [showMemo, setShowMemo] = useDraftState(formKey, 'showMemo', false)

  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [confirmCurrencyChange, setConfirmCurrencyChange] = useState(false)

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
        if (!hasFormDraft(formKey, 'targetDate')) setTargetDate(format(addMonths(new Date(), 6), 'yyyy-MM-dd'))
        if (!hasFormDraft(formKey, 'icon')) setIcon('Target')
        if (!hasFormDraft(formKey, 'status')) setStatus('in_progress')
        if (!hasFormDraft(formKey, 'notes')) setNotes('')
        if (!hasFormDraft(formKey, 'showMemo')) setShowMemo(false)
      }
      setErrorMsg(null)
      setConfirmCurrencyChange(false)
    })
  }, [formKey, editItem, isOpen, setName, setTargetAmount, setInitialSaved, setCurrency, setTargetDate, setIcon, setStatus, setNotes, setShowMemo])

  const originalCurrency = editItem?.currency || DEFAULT_CURRENCY
  const isCurrencyChange = !!editItem && currency !== originalCurrency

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
        })
        if (res.error) {
          setErrorMsg(res.error)
          return
        }
        if ("data" in res && res.data) savedGoal = res.data as SavingsGoal
      }

      clearFormDraft(formKey)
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
                  ? 'gloss-strong border border-primary/20'
                  : 'glass-soft text-foreground-secondary hover:text-foreground'
              )}
            >
              <AlignLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Memo</span>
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
          <SearchableSelect
            value={currency}
            onValueChange={(v) => {
              setCurrency(v)
              if (v === originalCurrency) setConfirmCurrencyChange(false)
            }}
            options={currencyOptions.map((c) => ({ value: c.code, label: c.label }))}
            placeholder={t.common.currency}
            searchPlaceholder={t.common.currency}
            triggerClassName="w-full text-xs font-bold h-9"
          />
          {isCurrencyChange && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 flex flex-col gap-2">
              <p className="text-[11px] text-amber-700 dark:text-amber-300">
                {language === 'en'
                  ? 'Changing currency will NOT convert amounts. The numeric value stays the same. Confirm you understand.'
                  : 'Mengubah mata uang TIDAK akan mengonversi nominal. Nilai angka tetap sama. Konfirmasi bahwa Anda memahami.'}
              </p>
              <label className="flex items-start gap-2 text-[11px] text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmCurrencyChange}
                  onChange={(e) => setConfirmCurrencyChange(e.target.checked)}
                  className="mt-0.5"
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

        {/* Icon Picker */}
        <div className="flex flex-col gap-2 p-3 sm:p-4 rounded-2xl glass-soft">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.categories.iconLabel}
          </span>

          <div className="grid grid-cols-6 sm:grid-cols-8 gap-2 max-h-36 overflow-y-auto p-0.5">
            {AVAILABLE_ICONS.map((ic) => (
              <button
                key={ic}
                type="button"
                onClick={() => setIcon(ic)}
                className={cn(
                  'p-2 rounded-lg border flex items-center justify-center transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-ring',
                  icon === ic
                    ? 'gloss-strong border-primary/30'
                    : 'glass-soft text-foreground'
                )}
              >
                <DynamicIcon name={ic} className="w-4 h-4" />
              </button>
            ))}
          </div>
        </div>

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
            className="text-xs font-bold !gloss-strong cursor-pointer"
          >
            {loading ? t.common.loading : t.common.save}
          </Button>
        </div>
      </form>
    </BottomSheet>
  )
}
