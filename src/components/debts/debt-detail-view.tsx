'use client'

import React, { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { EnrichedDebtWithPayments } from '@/actions/debts'
import { Account } from '@/types/database'
import { type ForexRatesMap } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DebtForm } from '@/components/debts/debt-form'
import { clearDraftOnClose } from '@/lib/storage/form-draft'
import { DebtPaymentModal } from '@/components/debts/debt-payment-modal'
import { deleteDebt } from '@/actions/debts'
import { useLanguage } from '@/lib/i18n/language-context'
import { usePreferredCurrency } from '@/lib/storage/preferred-currency'
import { FxAsOfNote, MoneyValue, MoneyWithConversion } from '@/components/ui/money-display'
import { toast } from 'sonner'
import {
  ArrowLeft,
  ArrowDownRight,
  ArrowUpRight,
  Plus,
  Trash2,
  Calendar,
  Edit2,
  FileText,
  History,
} from 'lucide-react'

interface DebtDetailViewProps {
  debt: EnrichedDebtWithPayments
  accounts: Account[]
  rates?: ForexRatesMap
  ratesAsOf?: string | null
}

export function DebtDetailView({ debt, accounts, rates, ratesAsOf }: DebtDetailViewProps) {
  const router = useRouter()
  const { t, language } = useLanguage()
  const displayCurrency = usePreferredCurrency()
  const [isEditOpen, setIsEditOpen] = useState(false)
  const [isPaymentOpen, setIsPaymentOpen] = useState(false)
  const [showDeleteDebtConfirm, setShowDeleteDebtConfirm] = useState(false)
  const [deleteTransactions, setDeleteTransactions] = useState(false)
  const [isDeletingDebt, setIsDeletingDebt] = useState(false)

  const isDebt = debt.type === 'debt'
  const rawInitial = Number(debt.initial_amount)
  const rawRemaining = Number(debt.remaining_amount)
  const hasValidAmounts = Number.isFinite(rawInitial) && Number.isFinite(rawRemaining)
  const initialAmount = hasValidAmounts ? rawInitial : 0
  const remainingAmount = hasValidAmounts ? rawRemaining : 0
  const isPaid = debt.status === 'paid' || (hasValidAmounts && rawRemaining <= 0)
  const totalPaid = hasValidAmounts ? Math.min(initialAmount, Math.max(0, initialAmount - remainingAmount)) : 0
  const progress =
    hasValidAmounts && initialAmount > 0
      ? (totalPaid / initialAmount) * 100
      : (isPaid ? 100 : 0)
  const showConverted = debt.currency !== displayCurrency

  const handleDeleteDebt = async () => {
    setIsDeletingDebt(true)
    setShowDeleteDebtConfirm(false)
    try {
      const res = await deleteDebt(debt.id, { deleteTransactions })
      if (res?.error) {
        toast.error(t.debts.deleteDebtFailed, { description: res.error })
      } else {
        toast.success(t.debts.deleteDebtSuccess)
        router.push('/debts')
      }
    } catch (err) {
      const msg = (err as Error).message
      toast.error(t.common.error, { description: msg })
    } finally {
      setIsDeletingDebt(false)
    }
  }

  return (
    <div className="flex flex-col gap-4 sm:gap-5 max-w-xl mx-auto w-full px-0.5">
      {/* Top Navigation */}
      <div className="flex items-center justify-between gap-3">
        <Link
          href="/debts"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground-secondary hover:text-foreground transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t.debts.backToDebts}</span>
        </Link>
        <Link
          href={`/debts/${debt.id}/history`}
          title={t.debts.viewFullHistory}
          aria-label={t.debts.viewFullHistory}
          className="h-9 w-9 flex items-center justify-center rounded-xl glass-soft text-foreground-secondary hover:text-foreground transition-colors shrink-0"
        >
          <History className="w-4 h-4" />
        </Link>
      </div>
      {ratesAsOf && showConverted && (
        <FxAsOfNote asOf={ratesAsOf} className="-mt-2 block" />
      )}

      {/* Main Debt Overview Card */}
      <div className="p-4 sm:p-6 rounded-2xl glass-strong flex flex-col gap-4 sm:gap-5">
        {/* Header with Type & Status */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 glass-soft ${
              isDebt ? 'text-destructive' : 'text-success'
            }`}>
              {isDebt ? (
                <ArrowDownRight className="w-5 h-5" />
              ) : (
                <ArrowUpRight className="w-5 h-5" />
              )}
            </div>
            <div className="flex flex-col min-w-0">
              <h1 className="text-base sm:text-lg font-bold text-foreground truncate">
                {debt.counterparty_name}
              </h1>
              <span className="text-[10px] uppercase font-bold tracking-wider text-foreground-secondary">
                {isDebt ? t.debts.debtType : t.debts.receivableType}
              </span>
            </div>
          </div>

          <Badge variant={isPaid ? 'success' : isDebt ? 'danger' : 'success'} className="shrink-0">
            {isPaid ? t.debts.paidStatus : t.debts.activeStatus}
          </Badge>
        </div>

        {/* Progress Bar & Summary */}
        <div className="flex flex-col gap-1.5">
          <div className="w-full bg-surface-muted h-2 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                isPaid ? 'bg-success' : isDebt ? 'bg-destructive' : 'bg-success'
              }`}
              style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
            />
          </div>
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 text-[11px] font-mono text-foreground-secondary">
            <div className="flex flex-col min-w-0">
              <span>{progress.toFixed(0)}% {t.debts.settledPct}</span>
              <MoneyValue
                amount={totalPaid}
                currency={debt.currency}
                className="break-words [overflow-wrap:anywhere]"
              />
            </div>
            {debt.due_date && (
              <span className="flex items-center gap-1 shrink-0">
                <Calendar className="w-3 h-3" /> {t.debts.dueOn} {formatDate(debt.due_date, 'd MMM yyyy', language)}
              </span>
            )}
          </div>
        </div>

        {/* Amount Stack */}
        <div className="flex flex-col gap-2.5 pt-2 sm:pt-3 border-t border-border font-mono tnum text-xs">
          <div className="p-3 sm:p-3.5 rounded-xl glass">
            <span className="text-[10px] font-sans text-foreground-secondary uppercase tracking-wider block">
              {t.debts.remainingTagihan}
            </span>
            <MoneyWithConversion
              amount={debt.remaining_amount}
              currency={debt.currency}
              displayCurrency={displayCurrency}
              rates={rates}
              amountClassName={`text-sm sm:text-base font-bold tracking-tight ${
                isPaid ? 'text-foreground-secondary' : isDebt ? 'text-destructive' : 'text-success'
              }`}
              approxClassName="block text-[10px] font-mono text-foreground-secondary"
              className="min-w-0"
            />
          </div>

          <div className="p-3 sm:p-3.5 rounded-xl glass">
            <span className="text-[10px] font-sans text-foreground-secondary uppercase tracking-wider block">
              {t.debts.principalLabel}
            </span>
            <MoneyValue
              amount={debt.initial_amount}
              currency={debt.currency}
              className="text-sm sm:text-base font-bold text-foreground tracking-tight"
            />
          </div>
        </div>

        {/* Terms Notes */}
        {debt.notes && (
          <div className="p-3 rounded-xl glass-soft text-xs text-foreground-secondary flex items-start gap-2.5">
            <FileText className="w-4 h-4 text-foreground-secondary shrink-0 mt-0.5" />
            <div className="flex flex-col min-w-0">
              <span className="font-bold text-[10px] uppercase tracking-wider text-foreground-secondary">
                {t.debts.termsLabel}
              </span>
              <span className="mt-0.5 leading-relaxed wrap-break-word">{debt.notes}</span>
            </div>
          </div>
        )}

        {/* Action Buttons: primary action on its own row, secondary actions below */}
        <div className="flex flex-col gap-2 pt-2 border-t border-border">
          {!isPaid && (
            <Button
              onClick={() => setIsPaymentOpen(true)}
              className="h-10 w-full rounded-xl gap-1.5 min-w-0 text-xs px-3 font-bold"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>{t.debts.recordPayment}</span>
            </Button>
          )}

          <div className={`grid gap-2 ${isPaid ? 'grid-cols-2' : 'grid-cols-3'}`}>
            <Button
              variant="outline"
              onClick={() => setIsEditOpen(true)}
              className="h-10 w-full rounded-xl gap-1.5 min-w-0 text-xs px-3"
            >
              <Edit2 className="w-3.5 h-3.5 shrink-0" />
              <span>{t.common.edit}</span>
            </Button>

            <Button
              variant="outline"
              onClick={() => {
                setDeleteTransactions(true)
                setShowDeleteDebtConfirm(true)
              }}
              className="h-10 w-full rounded-xl min-w-0 text-xs px-3"
              title={t.debts.deleteAndRollback}
            >
              <span>{t.debts.rollbackShort}</span>
            </Button>

            <Button
              variant="danger"
              onClick={() => {
                setDeleteTransactions(false)
                setShowDeleteDebtConfirm(true)
              }}
              className="h-10 w-full rounded-xl min-w-0 text-xs px-3 justify-center"
              title={t.common.delete}
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
            </Button>
          </div>
        </div>
      </div>

      {/* Edit Debt Modal */}
      <Modal
        isOpen={isEditOpen}
        onClose={clearDraftOnClose(`debt:${debt.id}`, () => setIsEditOpen(false))}
        title={t.debts.editModalTitle}
        maxWidth="md"
      >
        <DebtForm
          initialData={debt}
          onSuccess={() => {
            setIsEditOpen(false)
            router.refresh()
          }}
        />
      </Modal>

      {/* Payment Create Modal */}
      <DebtPaymentModal
        isOpen={isPaymentOpen}
        onClose={() => setIsPaymentOpen(false)}
        debt={debt}
        accounts={accounts}
        onSuccess={() => {
          setIsPaymentOpen(false)
          router.refresh()
        }}
      />

      {/* Delete Debt Confirm Dialog */}
      <ConfirmDialog
        isOpen={showDeleteDebtConfirm}
        onClose={() => setShowDeleteDebtConfirm(false)}
        onConfirm={handleDeleteDebt}
        title={t.debts.deleteConfirmTitle || 'Hapus Catatan Utang/Piutang'}
        message={deleteTransactions ? t.debts.deleteRollbackConfirmMsg : t.debts.deleteKeepConfirmMsg}
        isLoading={isDeletingDebt}
      />
    </div>
  )
}
