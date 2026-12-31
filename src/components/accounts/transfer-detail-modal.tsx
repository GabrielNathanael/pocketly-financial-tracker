'use client'

import React, { useState } from 'react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { AccountMutation } from '@/actions/accounts'
import { deleteTransfer } from '@/actions/transfers'
import { formatNaturalForexRate } from '@/lib/utils/currency'
import {
  formatDate,
  formatInstantInTimeZone,
  instantToDateStringInTimeZone,
} from '@/lib/utils/date'
import { useTimeZone } from '@/lib/timezone/timezone-context'
import { useLanguage } from '@/lib/i18n/language-context'
import { MoneyValue } from '@/components/ui/money-display'
import { ArrowRightLeft, ArrowUpRight, ArrowDownRight, Calendar, FileText, CheckCircle2, Pencil, Trash2 } from 'lucide-react'
import { toast } from 'sonner'

interface TransferDetailModalProps {
  isOpen: boolean
  onClose: () => void
  mutation: AccountMutation | null
  currentAccountName: string
  onSuccess?: () => void
  /** Opens the edit sheet for this transfer (icon affordance, no text button). */
  onEdit?: () => void
}

export function TransferDetailModal({
  isOpen,
  onClose,
  mutation,
  currentAccountName,
  onSuccess,
  onEdit,
}: TransferDetailModalProps) {
  const { t, language } = useLanguage()
  const timeZone = useTimeZone()
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)

  if (!isOpen || !mutation) return null
  const exchangeRateAsOf = (mutation as AccountMutation & { exchangeRateAsOf?: string | null }).exchangeRateAsOf
  const exchangeRateSource = (mutation as AccountMutation & { exchangeRateSource?: string | null }).exchangeRateSource

  const handleDelete = async () => {
    setIsDeleting(true)
    try {
      const res = await deleteTransfer(mutation.id)
      if (res?.error) {
        toast.error(t.transfer.deleteFailed, {
          description: res.error,
        })
      } else {
        toast.success(t.transfer.deleteSuccess)
        setShowDeleteConfirm(false)
        onClose()
        // Parent (account detail) refreshes via onSuccess — a second
        // router.refresh() here re-ran the page queries redundantly.
        onSuccess?.()
      }
    } finally {
      setIsDeleting(false)
    }
  }

  const isOutgoing = mutation.type === 'transfer_out'
  const counterparty = mutation.counterpartyOrCategory || t.transfer.unknownAccount
  const fromName = isOutgoing ? currentAccountName : counterparty
  const toName = isOutgoing ? counterparty : currentAccountName

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={mutation.isCross ? t.transfer.forexDetailTitle : t.transfer.detailTitle}
      maxWidth="sm"
    >
      <div className="flex flex-col gap-4">
        {/* Hero Amount & Status */}
        <div className="glass-soft p-4 rounded-xl flex flex-col items-center justify-center text-center gap-1.5 relative">
          {onEdit && (
            <button
              type="button"
              onClick={onEdit}
              aria-label={t.common.edit}
              title={t.common.edit}
              className="absolute right-3 top-3 flex h-7 w-7 items-center justify-center rounded-full glass-soft text-foreground-secondary transition-colors hover:text-foreground"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
          )}
          <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full celestial-success-chip border text-[10px] font-bold uppercase tracking-wider">
            <CheckCircle2 className="w-3 h-3" />
            <span>{t.transfer.completed}</span>
          </div>
          <MoneyValue
            amount={mutation.amount}
            currency={mutation.currency}
            className="text-2xl font-bold text-foreground tracking-tight mt-1 break-words max-w-full"
          />
          <span className="text-xs text-foreground-secondary">
            {mutation.title}
          </span>
        </div>

        {/* Transfer Route Card */}
        <div className="glass p-3.5 rounded-xl flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <div className="w-7 h-7 rounded-lg celestial-destructive-chip border flex items-center justify-center shrink-0">
                <ArrowDownRight className="w-4 h-4" />
              </div>
              <div className="flex flex-col min-w-0">
                <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.transfer.sourceLabel}
                </span>
                <span className="text-xs font-bold text-foreground truncate">
                  {fromName}
                </span>
              </div>
            </div>

            <ArrowRightLeft className="w-4 h-4 text-foreground-secondary shrink-0" />

            <div className="flex items-center gap-2 text-right min-w-0 flex-1 justify-end">
              <div className="flex flex-col min-w-0">
                <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                  {t.transfer.destLabel}
                </span>
                <span className="text-xs font-bold text-foreground truncate">
                  {toName}
                </span>
              </div>
              <div className="w-7 h-7 rounded-lg celestial-success-chip border flex items-center justify-center shrink-0">
                <ArrowUpRight className="w-4 h-4" />
              </div>
            </div>
          </div>

          {/* Cross Currency Exchange Details */}
          {mutation.isCross && mutation.exchangeRateUsed && mutation.counterpartyCurrency && (
            <div className="pt-2.5 border-t border-border flex flex-col gap-1.5 text-xs">
              <div className="flex items-center justify-between gap-2 text-foreground-secondary">
                <span className="shrink-0">{t.transfer.exchangeRateDetailLabel}</span>
                <span className="font-mono font-bold text-foreground text-right break-words min-w-0">
                  {formatNaturalForexRate(
                    mutation.type === 'transfer_out' ? mutation.currency : mutation.counterpartyCurrency,
                    mutation.type === 'transfer_out' ? mutation.counterpartyCurrency : mutation.currency,
                    mutation.exchangeRateUsed
                  ).formattedText}
                </span>
              </div>
              {/* Incoming transfers already show the received amount in the
                  hero (amount is in the destination currency), so this row
                  is only meaningful for outgoing cross-currency transfers. */}
              {mutation.type === 'transfer_out' && mutation.receivedAmount != null && (
                <div className="flex items-center justify-between gap-2 text-foreground-secondary">
                  <span className="shrink-0">{t.transfer.receivedAmountLabel}</span>
                  <MoneyValue
                    amount={mutation.receivedAmount}
                    currency={mutation.counterpartyCurrency}
                    className="font-bold text-success text-right break-words min-w-0"
                  />
                </div>
              )}
              {(exchangeRateAsOf || exchangeRateSource) && (
                <div className="flex flex-col items-start gap-0.5 text-[10px] text-foreground-secondary sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                  <span className="truncate max-w-full">{exchangeRateSource ? `Source: ${exchangeRateSource}` : 'Rate snapshot'}</span>
                  {exchangeRateAsOf && (
                    <span className="font-mono sm:shrink-0">{new Date(exchangeRateAsOf).toLocaleString()}</span>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Fee applies to same-currency transfers too, so it lives outside
              the cross-currency block above. */}
          {mutation.feeAmount != null && mutation.feeAmount > 0 && (
            <div className="flex items-center justify-between gap-2 border-t border-border pt-2.5 text-xs text-foreground-secondary">
              <span className="shrink-0">{t.transfer.historyFee}</span>
              <MoneyValue
                amount={mutation.feeAmount}
                currency={mutation.feeCurrency ?? mutation.currency}
                className="font-bold text-foreground text-right break-words min-w-0"
              />
            </div>
          )}
        </div>

        {/* Metadata Details */}
        <div className="glass p-3.5 rounded-xl flex flex-col gap-2.5 text-xs">
          <div className="flex items-center justify-between text-foreground-secondary">
            <div className="flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5" />
              <span>{t.transfer.dateLabel}</span>
            </div>
            <span className="flex items-center gap-1.5 font-medium text-foreground">
              <span>
                {formatDate(
                  instantToDateStringInTimeZone(mutation.date, timeZone),
                  'dd MMM yyyy',
                  language,
                )}
              </span>
              <span className="font-mono text-foreground-secondary">
                {formatInstantInTimeZone(
                  mutation.createdAt ?? mutation.date,
                  timeZone,
                  {
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: language === 'en',
                  },
                  language === 'en' ? 'en-US' : 'id-ID',
                )}
              </span>
            </span>
          </div>

          {mutation.description && (
            <div className="flex items-start justify-between gap-3 pt-2 border-t border-border text-foreground-secondary">
              <div className="flex items-center gap-1.5 shrink-0">
                <FileText className="w-3.5 h-3.5" />
                <span>{t.transfer.noteDetailLabel ?? t.transfer.noteLabel}</span>
              </div>
              <span className="font-medium text-right text-foreground leading-relaxed break-all">
                {mutation.description}
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onClose}
            className="flex-1 cursor-pointer font-bold"
          >
            {t.common.close}
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            onClick={() => setShowDeleteConfirm(true)}
            className="flex-1 cursor-pointer font-bold gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{t.common.delete}</span>
          </Button>
        </div>
      </div>
      <ConfirmDialog
        isOpen={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={handleDelete}
        isLoading={isDeleting}
        title={t.transfer.deleteConfirmTitle}
        message={t.transfer.deleteConfirmMessage}
      />
    </Modal>
  )
}
