'use client'

import React, { useEffect, useRef, useState } from 'react'
import { BottomSheet } from '@/components/ui/bottom-sheet'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select'
import { DynamicIcon } from '@/components/ui/dynamic-icon'
import { Budget, EnrichedBudget, Category } from '@/types/database'
import { setBudget, deleteBudget, getCategoryBudgetHistory } from '@/actions/budgets'
import { formatCurrency } from '@/lib/utils/currency'
import { getCurrencyOptions, normalizeCurrencyCode } from '@/lib/constants/currencies'
import { SearchableSelect } from '@/components/ui/searchable-select'
// currency is a dynamic ISO code string
import { useLanguage } from '@/lib/i18n/language-context'
import { Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { clearFormDraft, useDraftState } from '@/lib/storage/form-draft'

interface BudgetFormModalProps {
  isOpen: boolean
  onClose: () => void
  budget?: EnrichedBudget | null
  categories?: Category[]
  periodStartDate: string
  /** Saved budget row on save; null on delete. Undefined = caller refreshes. */
  onSuccess?: (saved?: Budget | null) => void
}

export function BudgetFormModal({
  isOpen,
  onClose,
  budget,
  categories = [],
  periodStartDate,
  onSuccess,
}: BudgetFormModalProps) {
  const { t } = useLanguage()
  // Drafts are scoped per budget target (category + currency + period) so a
  // draft for one budget never overwrites another (mirrors
  // TransactionForm's transaction-edit:<id> key).
  const formKey = `budget:${budget?.category_id || 'new'}-${budget?.currency || 'IDR'}-${periodStartDate}`

  const isEditing = !!budget && !budget.id.startsWith('virtual-') && (budget.amount || 0) > 0
  const modalTitle = budget?.category?.name
    ? `${t.budgets.modalTitle}: ${budget.category.name}`
    : t.budgets.modalTitle

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title={modalTitle}
      className="max-w-sm"
    >
      <BudgetForm
        key={formKey}
        formKey={formKey}
        budget={budget}
        categories={categories}
        periodStartDate={periodStartDate}
        isEditing={isEditing}
        onClose={onClose}
        onSuccess={onSuccess}
      />
    </BottomSheet>
  )
}

interface BudgetFormProps {
  formKey: string
  budget?: EnrichedBudget | null
  categories: Category[]
  periodStartDate: string
  isEditing: boolean
  onClose: () => void
  onSuccess?: (saved?: Budget | null) => void
}

function BudgetForm({
  formKey,
  budget,
  categories,
  periodStartDate,
  isEditing,
  onClose,
  onSuccess,
}: BudgetFormProps) {
  const { t, language } = useLanguage()
  const isPersistedBudget = !!budget && !budget.id.startsWith('virtual-') && !budget.id.startsWith('carried-')
  const originalCurrency = normalizeCurrencyCode(budget?.currency) || budget?.currency || 'IDR'

  const [categoryId, setCategoryId] = useDraftState<string>(
    formKey,
    'categoryId',
    budget?.category_id || categories[0]?.id || '',
  )
  const [currency, setCurrency] = useDraftState<string>(
    formKey,
    'currency',
    budget?.currency || 'IDR',
  )
  const currencyOptions = getCurrencyOptions([currency, budget?.currency])
  const [amount, setAmount] = useDraftState<string>(
    formKey,
    'amount',
    budget?.amount ? String(budget.amount) : '',
  )
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmCurrencyChange, setConfirmCurrencyChange] = useState(false)
  const isCurrencyChange = isPersistedBudget && normalizeCurrencyCode(currency) !== originalCurrency

  // Suggested limit: median actual spend of the last 3 periods for this
  // category+currency, from the same history data as the history page.
  // Stored keyed by category+currency so switching fields never shows a
  // stale suggestion (and avoids synchronous setState in the effect).
  const [suggestionState, setSuggestionState] = useState<{
    key: string
    value: number | null
  }>({ key: '', value: null })
  const suggestionKey = `${categoryId}|${currency}`
  const suggestedAmount =
    suggestionState.key === suggestionKey ? suggestionState.value : null
  // Session cache per category+currency: toggling fields back and forth
  // (or reopening the form) previously re-ran the history action every
  // time. Failures are not cached, so the next change retries.
  const suggestionCacheRef = useRef(new Map<string, number | null>())
  useEffect(() => {
    if (!categoryId || !currency) return
    const cached = suggestionCacheRef.current.get(suggestionKey)
    if (cached !== undefined) {
      setSuggestionState({ key: suggestionKey, value: cached })
      return
    }
    let cancelled = false
    getCategoryBudgetHistory(categoryId, currency, 3)
      .then((hist) => {
        if (cancelled) return
        const values = hist.map((h) => h.actualSpent).filter((v) => v > 0)
        if (values.length === 0) {
          suggestionCacheRef.current.set(suggestionKey, null)
          setSuggestionState({ key: suggestionKey, value: null })
          return
        }
        const sorted = [...values].sort((a, b) => a - b)
        const mid = Math.floor(sorted.length / 2)
        const median =
          sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
        suggestionCacheRef.current.set(suggestionKey, median)
        setSuggestionState({ key: suggestionKey, value: median })
      })
      .catch(() => {
        if (!cancelled) setSuggestionState({ key: suggestionKey, value: null })
      })
    return () => {
      cancelled = true
    }
  }, [categoryId, currency, suggestionKey])

  const expenseCategories = categories.filter((c) => c.type === 'expense')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!categoryId) {
      setError(t.budgets.selectExpenseCategoryError || 'Pilih kategori pengeluaran')
      return
    }

    const numericAmount = parseFloat(amount)
    if (isNaN(numericAmount) || numericAmount < 0) {
      setError(t.budgets.validAmountError || 'Masukkan nominal batas anggaran yang valid (>= 0)')
      return
    }

    if (isCurrencyChange && !confirmCurrencyChange) {
      setError(
        language === 'en'
          ? 'Please confirm that you understand changing currency will NOT convert amounts.'
          : 'Harap konfirmasi bahwa Anda memahami perubahan mata uang TIDAK akan mengonversi nominal.'
      )
      return
    }

    setIsLoading(true)
    setError(null)

    try {
      const res = await setBudget({
        categoryId,
        currency,
        amount: numericAmount,
        periodStartDate,
        budgetId: isPersistedBudget ? budget?.id : undefined,
        confirmCurrencyChange: isCurrencyChange ? confirmCurrencyChange : undefined,
      })

      if (res.error) {
        setError(res.error)
      } else {
        clearFormDraft(formKey)
        toast.success(t.budgets.saveSuccess)
        onSuccess?.("data" in res && res.data ? res.data : null)
        onClose()
      }
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setIsLoading(false)
    }
  }

  const handleDelete = async () => {
    if (!budget?.id || budget.id.startsWith('virtual-')) {
      onClose()
      return
    }

    setIsLoading(true)
    try {
      const res = await deleteBudget(budget.id)
      if (res.error) {
        setError(res.error)
      } else {
        clearFormDraft(formKey)
        toast.success(t.budgets.deleteSuccess)
        onSuccess?.(null)
        onClose()
      }
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      {/* Category Selector (if creating without predefined category) */}
      {!budget?.category && expenseCategories.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.common.category}
          </label>
          <Select value={categoryId} onValueChange={setCategoryId}>
            <SelectTrigger className="w-full">
              <SelectValue placeholder={t.common.category} />
            </SelectTrigger>
            <SelectContent>
              {expenseCategories.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  <div className="flex items-center gap-2">
                    <DynamicIcon name={c.icon || 'Tag'} className="w-3.5 h-3.5 text-destructive" />
                    <span>{c.name}</span>
                  </div>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {/* Currency Selector */}
      <div className="flex flex-col gap-1.5">
        <label className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
          {t.common.currency}
        </label>
        <SearchableSelect
          value={currency}
          onValueChange={(v) => {
            setCurrency(v)
            if (normalizeCurrencyCode(v) === originalCurrency) setConfirmCurrencyChange(false)
          }}
          options={currencyOptions.map((c) => ({ value: c.code, label: c.label }))}
          placeholder={t.common.currency}
          searchPlaceholder={t.common.currency}
        />
        {isCurrencyChange && (
          <div className="rounded-lg border border-warning/30 bg-warning-muted p-3 flex flex-col gap-2">
            <p className="text-[11px] text-warning">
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

      {/* Amount Input */}
      <Input
        label={`${t.budgets.modalCapLabel || 'Batas Anggaran Bulanan'} (${currency})`}
        type="number"
        step="any"
        placeholder="0"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
        currency={currency}
        required
        autoFocus
        className="font-mono font-bold text-sm tnum"
      />

      {suggestedAmount != null && suggestedAmount > 0 && (
        <div className="rounded-lg glass-soft p-2.5 flex items-center justify-between gap-2">
          <span className="text-[11px] text-foreground-secondary">
            {t.budgets.suggestedAverage}:{' '}
            <span className="font-mono font-bold text-foreground tnum">
              {formatCurrency(suggestedAmount, currency)}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setAmount(String(Math.round(suggestedAmount * 100) / 100))}
            className="px-2 py-1 rounded-md glass text-[11px] font-bold cursor-pointer shrink-0"
          >
            {t.budgets.useSuggestion}
          </button>
        </div>
      )}

      {error && <p className="text-xs font-semibold text-destructive">{error}</p>}

      <div className="flex items-center gap-2 pt-2">
        {isEditing && (
          <Button
            type="button"
            variant="danger"
            onClick={handleDelete}
            disabled={isLoading}
            className="p-2.5"
            title={t.common.delete}
          >
            <Trash2 className="w-4 h-4" />
          </Button>
        )}
        <Button type="button" variant="outline" onClick={onClose} className="flex-1">
          {t.common.cancel}
        </Button>
        <Button type="submit" isLoading={isLoading} className="flex-1">
          {t.budgets.saveLimit}
        </Button>
      </div>
    </form>
  )
}
