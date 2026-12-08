'use client'

import React, { useState } from 'react'
import { BottomSheet } from '@/components/ui/bottom-sheet'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Account } from '@/types/database'
import { adjustAccountBalance } from '@/actions/accounts'
import { formatCurrency } from '@/lib/utils/currency'
import { usePrivacyMode, maskCurrency } from '@/lib/storage/privacy-mode'
import { MoneyValue } from '@/components/ui/money-display'
import { useLanguage } from '@/lib/i18n/language-context'
import { Scale, CheckCircle2, AlertCircle } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils/cn'

interface AdjustBalanceModalProps {
  isOpen: boolean
  onClose: () => void
  account: Account
  onSuccess?: () => void
}

export function AdjustBalanceModal({
  isOpen,
  onClose,
  account,
  onSuccess,
}: AdjustBalanceModalProps) {
  const { t, language } = useLanguage()
  const isPrivate = usePrivacyMode()
  const currentBal = Number(account.current_balance) || 0
  const [actualBalanceInput, setActualBalanceInput] = useState<string>('')
  const [notes, setNotes] = useState<string>('')
  const [isLoading, setIsLoading] = useState<boolean>(false)
  const [error, setError] = useState<string | null>(null)

  const targetAmount = parseFloat(actualBalanceInput)
  const hasValidInput = !isNaN(targetAmount)
  const delta = hasValidInput ? targetAmount - currentBal : 0

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!hasValidInput) {
      setError(t.accounts.invalidAmountError)
      return
    }

    if (Math.abs(delta) < 0.0001) {
      setError(t.accounts.balanceAlreadyEqualError)
      return
    }

    setIsLoading(true)
    setError(null)

    try {
      const res = await adjustAccountBalance({
        accountId: account.id,
        newRealBalance: targetAmount,
        notes: notes.trim() || null,
        language,
      })

      if (res.error) {
        setError(res.error)
        toast.error(t.accounts.adjustFailed, { description: res.error })
      } else {
        toast.success(t.accounts.adjustSuccess, {
          description: `${account.name}: ${maskCurrency(formatCurrency(targetAmount, account.currency), isPrivate)}`,
        })
        onSuccess?.()
        onClose()
      }
    } catch (err) {
      const msg = (err as Error).message
      setError(msg)
      toast.error(t.accounts.adjustFailed, { description: msg })
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title={t.accounts.adjustBalanceModalTitle}
      className="max-w-sm"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <p className="text-xs text-foreground-secondary">
          {t.accounts.adjustBalanceDesc}
        </p>

        {error && (
          <div className="p-3 rounded-xl bg-destructive-muted border border-destructive/20 text-destructive text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Current Recorded Balance */}
        <div className="glass-soft p-3.5 rounded-xl flex items-center justify-between gap-3">
          <div className="flex flex-col gap-0.5 min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.accounts.recordedBalanceLabel}
            </span>
            <span className="text-xs text-foreground font-medium truncate">
              {account.name}
            </span>
          </div>
          <MoneyValue
            amount={currentBal}
            currency={account.currency}
            truncate
            className="text-sm sm:text-base font-bold text-foreground text-right min-w-0"
          />
        </div>

        {/* Actual Real Physical Balance Input */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-bold text-foreground">
            {t.accounts.actualBalanceLabel} ({account.currency}) *
          </label>
          <Input
            type="number"
            step="any"
            placeholder="0"
            value={actualBalanceInput}
            onChange={(e) => {
              setActualBalanceInput(e.target.value)
              setError(null)
            }}
            currency={account.currency}
            className="font-mono text-base font-bold"
            autoFocus
          />
        </div>

        {/* Live Delta Preview */}
        {hasValidInput && Math.abs(delta) >= 0.0001 && (
          <div
            className={cn(
              'p-3 rounded-xl border flex items-center justify-between gap-2 text-xs font-mono tnum',
              delta > 0
                ? 'bg-success-muted border-success/20 text-success'
                : 'bg-destructive-muted border-destructive/20 text-destructive'
            )}
          >
            <div className="flex items-center gap-1.5 font-sans font-bold shrink-0">
              <Scale className="w-3.5 h-3.5" />
              <span>{t.accounts.discrepancyDeltaLabel}</span>
            </div>
            <MoneyValue
              amount={delta}
              currency={account.currency}
              showSign
              truncate
              className="font-bold text-right min-w-0"
            />
          </div>
        )}

        {/* Notes (Optional) */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-foreground-secondary">
            {t.accounts.reasonNoteLabel}
          </label>
          <Input
            type="text"
            placeholder={t.accounts.adjustNotesPlaceholder}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="text-xs"
          />
        </div>

        {/* Actions */}
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onClose}
            disabled={isLoading}
            className="cursor-pointer"
          >
            {t.common.cancel}
          </Button>
          <Button
            type="submit"
            size="sm"
            disabled={isLoading || !hasValidInput || Math.abs(delta) < 0.0001}
            className="cursor-pointer font-bold gap-1.5"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{t.common.save}</span>
          </Button>
        </div>
      </form>
    </BottomSheet>
  )
}
